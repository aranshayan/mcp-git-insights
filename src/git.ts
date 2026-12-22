import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

export class GitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitError";
  }
}

const SAFE_REF = /^[A-Za-z0-9_./~^@{}:+-]+$/;
const SAFE_DATE = /^[A-Za-z0-9 :.,+_-]+$/;

/** Refs/revisions may not start with "-" (option injection) or contain shell-ish characters. */
export function assertRef(ref: string, label = "ref"): string {
  if (!ref || ref.startsWith("-") || !SAFE_REF.test(ref)) {
    throw new GitError(`Invalid ${label}: "${ref.slice(0, 80)}".`);
  }
  return ref;
}

export function assertDate(value: string, label: string): string {
  if (value.startsWith("-") || !SAFE_DATE.test(value)) throw new GitError(`Invalid ${label}: "${value.slice(0, 80)}".`);
  return value;
}

export interface RunOptions {
  maxBytes?: number;
  timeoutMs?: number;
}

const BASE_ENV = (): Record<string, string> => ({
  PATH: process.env.PATH ?? "",
  HOME: process.env.HOME ?? "",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_CONFIG_NOSYSTEM: "1",
  // Reading history must never reach the network (a partial clone would otherwise lazy-fetch,
  // using transport commands taken from the repository's own config).
  GIT_ALLOW_PROTOCOL: "none",
  GIT_NO_LAZY_FETCH: "1",
  LC_ALL: "C",
});

/**
 * Overrides that switch off every command the repository's *own* config could make git run.
 * Filters defined in the user's global config (git-lfs, for example) are left alone.
 * Passed through GIT_CONFIG_KEY_n / VALUE_n so that a driver name containing "=" cannot
 * slip past, as it would with `-c key=value`.
 */
async function hardeningEnv(cwd: string): Promise<Record<string, string>> {
  const listing = await new Promise<string>((resolve, reject) => {
    execFile(
      "git",
      ["config", "--show-scope", "--includes", "--null", "--name-only", "--get-regexp", "^filter\\..*\\.(clean|smudge|process|required)$"],
      { cwd, timeout: 10_000, env: BASE_ENV(), encoding: "utf8" },
      (err, stdout) => {
        const e = err as { code?: string | number | null } | null;
        // Exit status 1 means "no matching keys".
        if (!e || e.code === 1) return resolve(stdout);
        reject(new GitError(e.code === "ENOENT" ? "git is not installed or not on PATH." : "Could not read the repository's git config."));
      },
    );
  });

  const overrides: Array<[string, string]> = [
    ["core.hooksPath", "/dev/null"],
    ["core.fsmonitor", "false"],
    ["log.showSignature", "false"],
    ["diff.submodule", "short"],
  ];
  const fields = listing.split("\0");
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const scope = fields[i];
    const key = fields[i + 1]!;
    if (scope !== "local" && scope !== "worktree") continue;
    overrides.push([key, key.endsWith(".required") ? "false" : ""]);
  }

  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(overrides.length) };
  overrides.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

export async function runGit(cwd: string, args: string[], opts: RunOptions = {}): Promise<string> {
  const hardening = await hardeningEnv(cwd);
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-c", "core.pager=cat", "-c", "core.fsmonitor=false", "-c", "core.quotepath=off", "-c", "protocol.ext.allow=never", ...args],
      {
        cwd,
        maxBuffer: opts.maxBytes ?? 8 * 1024 * 1024,
        timeout: opts.timeoutMs ?? 20_000,
        env: { ...BASE_ENV(), ...hardening },
        encoding: "utf8",
      },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: string | number };
        if (e.code === "ENOENT") return reject(new GitError("git is not installed or not on PATH."));
        if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve(stdout); // output cap reached
        if (e.killed) return reject(new GitError("git command timed out."));
        reject(new GitError((stderr || e.message).trim().split("\n").slice(0, 3).join(" ").slice(0, 400)));
      },
    );
  });
}

const within = (root: string, target: string): boolean => {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/** Resolves `input` to a git top-level directory that lies inside one of the allowed roots. */
export async function resolveRepo(input: string | undefined, roots: string[]): Promise<string> {
  const realRoots = await Promise.all(roots.map((r) => realpath(r)));
  let candidate: string;
  try {
    candidate = await realpath(path.resolve(input ?? realRoots[0]!));
  } catch {
    throw new GitError(`Path not found: ${input}`);
  }
  if (!realRoots.some((r) => within(r, candidate))) {
    throw new GitError(`Path is outside the allowed roots (${realRoots.join(", ")}).`);
  }
  const top = (await runGit(candidate, ["rev-parse", "--show-toplevel"]).catch(() => {
    throw new GitError(`Not a git repository: ${candidate}`);
  })).trim();
  const realTop = await realpath(top);
  if (!realRoots.some((r) => within(r, realTop))) {
    throw new GitError("Repository root is outside the allowed roots.");
  }
  await assertStorageInside(realTop, realRoots);
  return realTop;
}

/**
 * The working tree being inside a root is not enough: a `.git` file, a symlink or
 * `objects/info/alternates` can make git read history that is stored somewhere else.
 */
async function assertStorageInside(repo: string, realRoots: string[]): Promise<void> {
  const refuse = () => new GitError("The repository keeps its Git data outside the allowed roots.");
  const inside = async (dir: string): Promise<string> => {
    const real = await realpath(dir).catch(() => {
      throw refuse();
    });
    if (!realRoots.some((r) => within(r, real))) throw refuse();
    return real;
  };
  const [gitDir = "", commonDir = ""] = (await runGit(repo, ["rev-parse", "--git-dir", "--git-common-dir"])).split("\n");
  await inside(path.resolve(repo, gitDir));
  const common = await inside(path.resolve(repo, commonDir));

  // Alternates can chain, so follow each one. Paths are relative to the object directory naming them.
  const queue = [await inside(path.join(common, "objects"))];
  const seen = new Set(queue);
  for (let objects = queue.pop(); objects; objects = queue.pop()) {
    const list = await readFile(path.join(objects, "info", "alternates"), "utf8").catch(() => "");
    for (const line of list.split("\n")) {
      if (!line || line.startsWith("#")) continue;
      const next = await inside(path.resolve(objects, line));
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
}

/** Validates a repo-relative path and returns it in POSIX form. */
export async function safeRelPath(repo: string, p: string): Promise<string> {
  const abs = path.resolve(repo, p);
  if (!within(repo, abs)) throw new GitError(`Path escapes the repository: ${p}`);
  return path.relative(repo, abs).split(path.sep).join("/");
}

export function redactUrl(url: string): string {
  return url.replace(/(\w+:\/\/)[^@/\s]+@/, "$1***@");
}
