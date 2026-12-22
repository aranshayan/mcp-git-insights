import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";
import { connect, type Harness } from "./helpers.js";

let dir: string;
let h: Harness;
const env = { ...process.env, GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.test", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@example.test", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env }).toString();

/** A repo-configured program that only leaves a marker file behind. */
function marker(name: string): string {
  const script = join(dir, ".git", name);
  writeFileSync(script, `#!/bin/sh\ntouch "${dir}/RAN-${name}"\ncat "$@"\n`);
  chmodSync(script, 0o755);
  return `"${script}"`;
}

beforeAll(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "mcp-git-hard-")));
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "one\n");
  writeFileSync(join(dir, "b.txt"), "one\n");
  writeFileSync(join(dir, ".gitattributes"), "a.txt diff=x filter=y\nb.txt filter=odd=name\n");
  git("add", ".");
  git("commit", "-qm", "init");
  git("config", "diff.x.textconv", marker("textconv"));
  git("config", "filter.y.clean", marker("clean"));
  git("config", "filter.y.required", "true");
  git("config", "filter.odd=name.clean", marker("oddclean"));
  writeFileSync(join(dir, "a.txt"), "two\n");
  writeFileSync(join(dir, "b.txt"), "two\n");
  h = await connect(createServer([dir]));
});

afterAll(async () => {
  await h?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("repository config cannot execute commands", () => {
  it("runs nothing from blame, diff, show, log or summary", async () => {
    for (const [name, args] of [
      ["git_blame", { path: "a.txt" }],
      ["git_diff", {}],
      ["git_diff", { base: "HEAD" }],
      ["git_show", {}],
      ["git_log", {}],
      ["repo_summary", {}],
    ] as const) {
      expect((await h.call(name, { ...args })).isError, name).toBe(false);
    }
    for (const m of ["textconv", "clean", "oddclean"]) expect(existsSync(join(dir, `RAN-${m}`)), m).toBe(false);
  });
});

describe("git_diff without revisions", () => {
  it("includes staged changes", async () => {
    git("-c", "filter.y.clean=", "-c", "filter.y.required=false", "add", "a.txt");
    expect((await h.call("git_diff")).text).toContain("diff --git a/a.txt");
  });
});

describe("git data outside the allowed root", () => {
  it("is refused for .git files and alternates", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "mcp-git-escape-")));
    const [outside, root] = [join(base, "outside"), join(base, "root")];
    const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env }).toString().trim();
    for (const d of [outside, join(root, "pointer"), join(root, "borrower")]) mkdirSync(d, { recursive: true });
    run(outside, "init", "-q", "-b", "main");
    run(outside, "commit", "-qm", "private", "--allow-empty");
    writeFileSync(join(root, "pointer", ".git"), `gitdir: ${join(outside, ".git")}\n`);
    run(join(root, "borrower"), "init", "-q", "-b", "main");
    writeFileSync(join(root, "borrower", ".git", "objects", "info", "alternates"), `${join(outside, ".git", "objects")}\n`);
    run(join(root, "borrower"), "update-ref", "refs/heads/main", run(outside, "rev-parse", "HEAD"));

    const h2 = await connect(createServer([root]));
    for (const repo of ["pointer", "borrower"]) {
      const res = await h2.call("git_log", { repo: join(root, repo) });
      expect(res.isError, repo).toBe(true);
      expect(res.text).toContain("outside the allowed roots");
    }
    await h2.close();
    rmSync(base, { recursive: true, force: true });
  });
});
