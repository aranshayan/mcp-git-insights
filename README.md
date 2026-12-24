# mcp-git-insights

[![CI](https://github.com/aranshayan/mcp-git-insights/actions/workflows/ci.yml/badge.svg)](https://github.com/aranshayan/mcp-git-insights/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@aranshayan/mcp-git-insights)](https://www.npmjs.com/package/@aranshayan/mcp-git-insights)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Read-only Git history and code archaeology for [MCP](https://modelcontextprotocol.io) clients.** Ask "who changed this and why?", "who should review this folder?", "what shipped since v1.4?", "summarise this branch" — without giving the model a shell.

- **Cannot modify anything.** Only read commands are ever run, with `--no-ext-diff --no-textconv`, no pager, no prompts, no system config. Commands a repository's own config could trigger (filters, hooks, fsmonitor, signature checks) are switched off, and no transport is allowed.
- **Sandboxed to folders you choose.** `--root` (repeatable). Symlinks are resolved, so a link pointing outside the root is refused.
- **Injection-proof arguments.** Refs and dates cannot start with `-`; paths go after `--` and must stay inside the repo; free-text filters use the attached `--author=…` form.
- **Credentials redacted** from remote URLs.
- Uses your installed `git`. No native dependencies. Node.js 22+. Tested in CI on Linux, macOS and Windows with Node 22 and 24.

## Quick start

```json
{
  "mcpServers": {
    "git": { "command": "npx", "args": ["-y", "@aranshayan/mcp-git-insights", "--root", "/path/to/your/projects"] }
  }
}
```

Claude Code: `claude mcp add git -- npx -y @aranshayan/mcp-git-insights --root "$PWD"`

## Tools

| Tool | Description |
| --- | --- |
| `repo_summary` | Branch, HEAD, tracking, dirty file count, remotes, recent commits, top contributors. |
| `git_log` | Commits filtered by ref/range, path (with `follow`), author, dates, message text. |
| `git_show` | One commit with stats and patch (size-capped). |
| `git_diff` | Between two revisions or working tree; `stat_only` for overview. |
| `git_blame` | Per-line author/date/commit for up to 200 lines. |
| `changelog` | Release notes grouped by Conventional Commit type, breaking changes first. |
| `code_owners` | Who knows a file or folder best: authors ranked by commits and lines changed, with first and last change dates. |

All tools are annotated `readOnlyHint`. Commit messages and file contents are untrusted input for the model.

## Limits

- **Time and size per call.** Each git command is stopped after 20 seconds. Output is read up to 8 MB; past that it is cut off without a note, so on very large repositories narrow `git_log` and `changelog` with a path, a ref range or dates.
- **Per-tool defaults and caps.** `git_show` and `git_diff` cap output at `max_chars` (default `30,000`, range `1,000`–`200,000`) and say so when they cut. `git_log` defaults to `30` commits (max `200`), `git_blame` returns at most `200` lines per call (starting from `start_line`, default `1`), and `code_owners` defaults to `10` authors (max `50`) across the newest `max_commits` (default `2,000`, max `20,000`). `repo_summary` and `changelog` walk the full requested range without a commit cap (subject to the 20-second timeout and 8 MB output limit).
- **Binary files** are not shown. Diffs only report that they changed, because external diff and textconv drivers are turned off on purpose.
- **Linked worktrees and shared clones** are refused unless the Git data they use is also inside a `--root`.
- **Repository-local filters** are disabled, so in a repo that configured git-lfs only locally, LFS files may show as modified.
- **Submodules** are not entered, and submodule changes are ignored (`--ignore-submodules=all`) by `git_diff` and `repo_summary`; all tools operate only on the parent repository.
- **Shallow clones** only have the history that was fetched. `git_log`, `git_blame` and `changelog` stop at the shallow boundary, so release notes from an older tag can be incomplete or fail to find the tag.
- **`changelog`** relies on Conventional Commit prefixes (`feat:`, `fix:` ...). Commits without one are listed under "Other changes", and merge commits are skipped.

## Tests

`npm test` builds throw-away repositories and checks every tool, option-injection attempts (`--output=…`), path traversal, symlink escape, non-repos, and the built CLI over stdio.

## License

[MIT](LICENSE)
