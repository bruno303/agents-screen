# Worktree Agents

A VS Code extension (Linux and macOS) that approximates Orca's sidebar: several git projects, each with its primary checkout and linked worktrees, and the terminals in which a coding agent (`claude`, `opencode`) is running, listed under the worktree they run in.

Status: under construction. Agent detection, and creating and removing worktrees, are not implemented yet.

## Features so far

- A **Worktree Agents** view in the Activity Bar listing projects and their worktrees (primary first).
- Projects come from your own list (`Add Project...`) plus the folders of the open workspace.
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
