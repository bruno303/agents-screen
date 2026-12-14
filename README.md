# Worktree Agents

A VS Code extension (Linux and macOS) that approximates Orca's sidebar: several git projects, each with its primary checkout and linked worktrees, and the terminals in which a coding agent (`claude`, `opencode`) is running, listed under the worktree they run in.

## Features so far

- A **Worktree Agents** view in the Activity Bar listing projects and their worktrees (primary first).
- Projects come from your own list (`Add Project...`) plus the folders of the open workspace.
- Terminals running `claude` or `opencode` appear under the worktree they run in; clicking one focuses it. The Activity Bar icon shows how many there are.
- **Create** a worktree from the `+` button on a project (branch name, then base ref) and **remove** linked worktrees from their context menu. Both go through the built-in Git extension, so `git.worktreeIncludeFiles`, `git.worktreeSymlinkFolders` and `runOn: worktreeCreated` tasks apply; the Git extension must be enabled. Removing a dirty worktree shows the Git extension's own Force Delete prompt; agent terminals in a removed worktree are not closed.
- Per project or worktree: open a terminal there, open in a new window, copy the path, reveal in the file manager.

## Requirements

- VS Code `^1.141.0` on Linux or macOS (Windows is not supported).
- `git` on the machine; a trusted workspace (the extension is disabled in Restricted Mode).

## Usage

1. Open the Worktree Agents view and choose **Add Project...** (or the `+` button); pick one or more git repositories.
2. Expand a project to see its worktrees. Use the terminal button on a project or worktree to **Open Terminal Here**; `worktreeAgents.terminalLocation` chooses the panel or an editor tab.
3. Right-click a project to remove it. Projects that come from the workspace folders are removed by closing the folder.

## Trying it by hand

`bash scripts/make-fixture.sh` creates `.fixtures/demo/{main,wt-a,wt-b}`; the launch configuration "Run Extension (demo fixture)" opens `main` in a new window.

## Agent detection

Every few seconds (`worktreeAgents.pollIntervalMs`, at least 1000, only while the window is focused and a terminal exists) the extension takes a `ps` snapshot and looks at the descendants of each terminal's shell. A process is an agent when the basename of its command name or of its first argument equals one of an agent's `processNames` and its first subcommand is not in `ignoreSubcommands` (so `opencode serve` is not a terminal agent), or when its command line matches an `argsPatterns` regular expression. The agent's working directory (`/proc` on Linux, `lsof` on macOS; shell integration or the terminal's creation directory as fallbacks) decides the worktree; the deepest containing worktree wins, and agents outside every worktree are listed under **Other agent terminals**.

Add a launcher that hides the real binary, for example a Node wrapper, in `settings.json`:

```json
"worktreeAgents.agents": [
  { "id": "claude", "label": "Claude Code", "processNames": ["claude"], "ignoreSubcommands": [], "argsPatterns": ["/claude-code/cli\\.js"] }
]
```

Limits: agents inside tmux, screen, ssh or docker are not descendants of the terminal's shell and are not detected; terminals belong to one VS Code window, so other windows are not aggregated; no working/idle status is shown.

Run **Worktree Agents: Show Diagnostics** to print the platform, the process adapters, the git version, the effective agent definitions and the last detection (per terminal: shell pid, matches with redacted command lines, resolved directory) to the output channel. Use it to find out why a terminal is not detected.
