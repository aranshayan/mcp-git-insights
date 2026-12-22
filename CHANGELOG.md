# Changelog

## Unreleased

- A repository whose Git data is stored outside the allowed roots (through a `.git` file, symlink or alternates) is now refused. Linked worktrees need their main repository inside a root too.
- Hardened how `git` is run so that a repository's own config cannot make it execute commands. Upgrade if you inspect repositories you did not clone yourself.
- `git_diff` without revisions now includes staged changes.

## 0.1.1

- Published from GitHub Actions with npm trusted publishing, so the package now carries a provenance statement linking it to this repository and commit. No code changes.

## 0.1.0

Initial release: repo_summary, git_log, git_show, git_diff, git_blame, changelog.

Also in this first release:

- New `code_owners` tool: authors ranked by commits and lines changed under a path, with their first and last change, optionally since a date. Emails are used to group one person's name spellings and are never returned. ([#2](https://github.com/aranshayan/mcp-git-insights/issues/2))
