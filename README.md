# Worktree Agents

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=bruno303_agents-screen&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=bruno303_agents-screen)

A VS Code extension (Linux and macOS) that approximates Orca's sidebar: several git projects, each with its primary checkout and linked worktrees, and the terminals open in those worktrees, listed under the worktree they run in: a terminal running a coding agent (`claude`, `opencode`) shows as that agent, any other terminal as a plain terminal.

## Features

- A **Worktree Agents** view in the Activity Bar listing projects and their worktrees (primary first).
- Projects come from your own list (`Add Project...`) plus the folders of the open workspace.
- Every terminal whose directory is inside a listed project's worktree appears under that worktree. Terminals running `claude` or `opencode` show as agents; the others have a terminal icon. Clicking one focuses it. The Activity Bar badge counts agents only. Terminals outside every worktree are not shown.
- **Create** a worktree from the `+` button on a project: choose **New branch** (branch name, then base ref) or **Existing branch** (a free local branch or a remote branch; branches already checked out in a worktree and remote branches that already have a local branch are not offered, and a remote branch creates a local tracking branch). **Remove** linked worktrees from their context menu. Both go through the built-in Git extension, so `git.worktreeIncludeFiles`, `git.worktreeSymlinkFolders` and `runOn: worktreeCreated` tasks apply; the Git extension must be enabled. Removing a worktree with uncommitted changes (untracked files included) asks first, before any teardown runs, and only then forces the removal. Removing a linked worktree closes the terminals linked to it before deletion, controlled by `closeTerminalsOnRemove` in `scripts.json`. The remove prompt can also delete the worktree's local branch (see `deleteBranchOnRemove` in `scripts.json`, falling back to `worktreeAgents.deleteBranchOnRemove`): git's safe `branch -d` runs first, a branch with unmerged commits is deleted only after a second confirmation (a squash-merged branch looks unmerged to git), and the default branch (`origin/HEAD`, `main`, `master`, `trunk` or `init.defaultBranch`) is always kept.
- **Start Agent Here** (the play button on a project or worktree row) opens a terminal in that worktree — a project row targets its primary worktree — and runs the agent's `launchCommand` (or a `launchCommands` override) in it (see [Agent detection](#agent-detection)). With a single launchable agent it starts directly; with more than one a QuickPick titled `Start Agent` asks which one. The terminal follows `terminalLocation` and the `maximizePanelOnOpen` policy like **Open Terminal Here**. After creating a worktree the notification also offers **Start Agent**. When no agent has a `launchCommand`, the command reports `Worktree Agents: No launch command is configured. Set "launchCommand" on an agent in scripts.json ("agents") or in worktreeAgents.agents.` and opens no terminal; when some entries have invalid configuration while another is launchable, it shows a warning with those errors and continues. The agent shows up through the regular detection.
- Agent rows carry the agent's logo (Claude Code, OpenCode). Project, worktree and agent icons are colored from the theme. The label turns **green with a `●` badge while the agent is working** and gray while it is idle.
- **Show Changes** (the diff button on a worktree row) opens a panel beside the editor with the files that worktree changed: status, `+added −removed` per file and in total. Click a file to diff it against HEAD. The panel follows the selected worktree.
- **Setup and teardown scripts**, terminal location, poll interval, branch deletion, agents and launch commands: all configured in the extension's own `scripts.json` file (see below). Values there override VS Code settings, which remain as fallback.
- Per project or worktree: open a terminal there, open in a new window, copy the path, reveal in the file manager.

## Requirements

- VS Code `^1.141.0` on Linux or macOS (Windows is not supported).
- `git` on the machine; a trusted workspace (the extension is disabled in Restricted Mode).
- The built-in Git extension enabled, for creating and removing worktrees.

## Usage

1. Open the Worktree Agents view and choose **Add Project...** (or the `+` button); pick one or more git repositories.
2. Expand a project to see its worktrees. Use the terminal button on a project or worktree to **Open Terminal Here**; `terminalLocation` (in `scripts.json`, or the `worktreeAgents.terminalLocation` setting fallback) chooses the panel or an editor tab. The play button on the same rows is **Start Agent Here**: it opens such a terminal and starts the agent's `launchCommand` (or `launchCommands` override) in it.
3. Right-click a project to remove it. Projects that come from the workspace folders are removed by closing the folder.

## Trying it by hand

`bash scripts/make-fixture.sh` creates `.fixtures/demo/{main,wt-a,wt-b}`; the launch configuration "Run Extension (demo fixture)" opens `main` in a new window.

## Configuration file (`scripts.json`)

All extension configuration lives in one file on your machine, never in a project, so a repository cannot ship commands for the extension to run. Values in this file override the equivalent VS Code settings; VS Code settings remain as a fallback for older setups:

- `$XDG_CONFIG_HOME/worktree-agents/scripts.json` when `XDG_CONFIG_HOME` is an absolute path, else `~/.config/worktree-agents/scripts.json` (Linux and macOS).
- Run **Worktree Agents: Edit Setup/Teardown Scripts** (the gear button in the view's title bar, or the Command Palette) to open it; it is created from a template when missing. The file is validated against a schema while you edit and re-read on each operation.

```json
{
  "terminalLocation": "panel",
  "pollIntervalMs": 3000,
  "deleteBranchOnRemove": "ask",
  "agents": [
    { "id": "claude", "label": "Claude Code", "processNames": ["claude"], "ignoreSubcommands": [], "argsPatterns": [], "launchCommand": "claude" },
    { "id": "opencode", "label": "OpenCode", "processNames": ["opencode"], "ignoreSubcommands": ["serve", "web"], "argsPatterns": [], "launchCommand": "opencode" }
  ],
  "default": {
    "setup": [],
    "teardown": [],
    "closeTerminalsOnRemove": true,
    "maximizePanelOnOpen": false,
    "launchCommands": {}
  },
  "projects": {
    "~/code/my-repo": {
      "setup": ["cp \"$PRIMARY_PATH/.env\" .env", "npm ci"],
      "teardown": ["docker compose down -v"],
      "closeTerminalsOnRemove": false,
      "maximizePanelOnOpen": true,
      "launchCommands": { "claude": "claude --continue" }
    }
  }
}
```

- Top-level `terminalLocation` (`panel` or `editor`), `pollIntervalMs` (at least 1000), `deleteBranchOnRemove` (`ask`, `always` or `never`) and `agents` override `worktreeAgents.terminalLocation`, `worktreeAgents.pollIntervalMs`, `worktreeAgents.deleteBranchOnRemove` and `worktreeAgents.agents`. Without the file, or when it is invalid, those settings (and their built-in defaults) remain in effect and the error is logged once.
- `agents` uses the same fields as `worktreeAgents.agents`: `id`, `label`, `processNames`, `ignoreSubcommands`, `argsPatterns` and optional `launchCommand`. When present it replaces the VS Code agent definitions; when absent, `worktreeAgents.agents` (or the built-in definitions) is used.
- `projects` is keyed by the path of the project's primary checkout (`~/` and symlinks are resolved). A phase set for a project replaces the `default` one; `[]` switches it off for that project.
- `launchCommands` maps an agent id to the command **Start Agent Here** types into the terminal. A project entry overrides `default.launchCommands`, which overrides the agent's own `launchCommand`. It can vary the command per project while keeping one shared agent definition.
- `closeTerminalsOnRemove` decides whether removing a linked worktree closes the terminals linked to it before deletion: `true` closes them, `false` leaves them open. A project entry overrides `default`, which overrides the built-in `true`; a missing or invalid `scripts.json` also falls back to `true`. A linked terminal is one whose effective working directory is inside the worktree (the shell process cwd, the shell integration cwd, or the directory it was created in), plus terminals running agents assigned to that worktree. The list is captured when the removal starts, before the confirmation modal; terminals opened afterwards and terminals in other VS Code windows are not included.
- `maximizePanelOnOpen` decides whether **Open Terminal Here** maximizes the panel: `true` maximizes it, `false` (the built-in default) leaves its size alone. This also covers the **Open Terminal** button offered after creating a worktree. A project entry overrides `default`, which overrides `false`. It applies only when the effective terminal location is `panel`; editor tabs are never affected. Focusing an existing agent terminal never changes the panel size. With a top or bottom panel whose alignment is not `center`, VS Code cannot maximize the panel and shows a warning. If you moved the Terminal view to a side bar, leave this off: it maximizes whatever is in the panel (Problems, Output and so on), not the terminal.
- Commands run in order in the worktree folder, in a visible terminal-backed VS Code task (no `tasks.json` needed), with `WORKTREE_PATH`, `PRIMARY_PATH` and `BRANCH` (not set for a detached worktree) in the environment. The first failing command stops the rest.
- **Setup** starts as soon as the worktree is created and does not block the view; a failure shows a warning. **Teardown** runs before removal and the removal waits for it. If it fails, or the file is invalid, nothing is removed until you choose **Remove Anyway**. The built-in Git extension's `runOn: worktreeCreated` tasks keep working alongside.

## Agent detection

Every few seconds (`pollIntervalMs` in `scripts.json`, falling back to `worktreeAgents.pollIntervalMs`, at least 1000, only while the window is focused and a terminal exists) the extension takes a `ps` snapshot and looks at the descendants of each terminal's shell. A process is an agent when the basename of its command name or of its first argument equals one of an agent's `processNames` and its first subcommand is not in `ignoreSubcommands` (so `opencode serve` is not a terminal agent), or when its command line matches an `argsPatterns` regular expression. The agent's working directory (`/proc` on Linux, `lsof` on macOS; shell integration or the terminal's creation directory as fallbacks) decides the worktree; the deepest containing worktree wins. An agent whose directory is outside every worktree stays under the worktree of its terminal's shell. Terminals with neither inside a worktree are not shown. If a directory lookup fails, the last known directories are used.

Agent definitions live in `scripts.json` under `agents`, or in the `worktreeAgents.agents` setting fallback. Add a launcher that hides the real binary, for example a Node wrapper:

```json
{
  "agents": [
    { "id": "claude", "label": "Claude Code", "processNames": ["claude"], "ignoreSubcommands": [], "argsPatterns": ["/claude-code/cli\\.js"] }
  ]
}
```

### Starting an agent

The optional `launchCommand` on an agent definition (in `scripts.json` `agents` or the `worktreeAgents.agents` fallback) is what **Start Agent Here** runs in the worktree's terminal. The built-in definitions default to `claude` and `opencode`; a custom entry without a `launchCommand` is still used for detection but is not offered to start. `launchCommands` in `default` and `projects` overrides the command by agent id, so the same agent can use a different command per project. When no agent has a launch command, the command reports that no launch command is configured; when some entries have invalid configuration while another is launchable, it shows a warning with those errors and still starts the valid agent. The value is passed to the terminal's shell untouched, so it may carry arguments or a wrapper:

```json
{
  "agents": [
    { "id": "claude", "label": "Claude Code", "processNames": ["claude"], "ignoreSubcommands": [], "argsPatterns": [], "launchCommand": "claude --continue" },
    { "id": "opencode", "label": "OpenCode", "processNames": ["opencode"], "ignoreSubcommands": ["serve", "web"], "argsPatterns": [], "launchCommand": "\"$HOME/bin/my-opencode\"" }
  ],
  "default": { "launchCommands": { "claude": "claude --continue" } },
  "projects": {
    "~/code/my-repo": { "launchCommands": { "claude": "claude --model opus" } }
  }
}
```

There is no PATH pre-check: a command the shell cannot resolve only surfaces as the terminal's `command not found`. A value that is not a non-empty string logs a configuration warning (once), keeps the agent detection-only, and surfaces as a warning when **Start Agent Here** runs with another launchable agent.

Limits: agents inside tmux, screen, ssh or docker are not descendants of the terminal's shell and are not detected; terminals belong to one VS Code window, so other windows are not aggregated.

Run **Worktree Agents: Show Diagnostics** to print the platform, the process adapters, the git version, the effective agent definitions and the last detection (per terminal: shell pid, matches with redacted command lines, resolved directory) to the output channel. Use it to find out why a terminal is not detected.

### Working and idle

Whether an agent is busy cannot be queried, so it is inferred: on each poll the extension compares the CPU time used by the agent process and its children (tools, builds) with the previous poll. At least 3% CPU, or a child process exiting, counts as working; anything else is idle. The first poll after an agent appears shows no status because there is nothing to compare with. Polling pauses while the window is unfocused, so the status can be stale until you return to it. Linux reads `/proc/<pid>/stat`; macOS uses `ps -o cputime`.

## Changes panel

Counts come from `git diff HEAD --numstat`, so staged and unstaged changes are merged into one number per file. Untracked files are counted by reading them (all lines count as added); binary files, files over 1 MB and untracked files beyond the first 300 show no size. Extensions cannot add views to the secondary side bar, so the panel opens in an editor column; drag that group wherever you like.

## VS Code settings (fallback)

Values in `scripts.json` override these; they remain as fallback for setups that configure the extension through VS Code settings.

| Setting | Default | Description |
|---|---|---|
| `worktreeAgents.terminalLocation` | `panel` | Where terminals opened from the view are created (`panel` or `editor`). |
| `worktreeAgents.agents` | Claude Code, OpenCode | Agent definitions: `id`, `label`, `processNames`, `ignoreSubcommands`, `argsPatterns`, plus the optional `launchCommand` **Start Agent Here** runs. |
| `worktreeAgents.pollIntervalMs` | `3000` | How often terminals are inspected for agents (minimum 1000). |
| `worktreeAgents.deleteBranchOnRemove` | `ask` | `ask` adds a **Remove + Delete Branch** button to the prompt, `always` deletes the branch after every removal, `never` keeps it. |

## Limits

- Windows is not supported.
- Agents inside tmux, screen, ssh or docker are not detected.
- Terminals belong to one VS Code window; other windows are not aggregated.
- The extension is disabled in untrusted workspaces (Restricted Mode).
- Creating and removing worktrees needs the built-in Git extension.

## Troubleshooting

If a terminal running an agent is not listed, run **Worktree Agents: Show Diagnostics** and read the output channel: it shows each terminal's shell pid, the matched processes and where the working directory came from. A launcher that hides the real binary needs an `argsPatterns` entry. A terminal that is not detected as an agent still appears under its worktree as a plain terminal, so a missing agent shows up there instead of disappearing.

## Development

- Press F5 ("Run Extension") to start an extension host; `bash scripts/make-fixture.sh` builds a demo repository.
- `npm ci && npm run ci` runs lint, typecheck, knip and tests.
- `npm run test:coverage` runs the unit tests with V8 coverage over all of `src` and writes `coverage/lcov.info` for SonarCloud.
- `npm run test:e2e` runs the smoke test in a real VS Code (downloads VS Code; needs a display, on Linux for example `xvfb-run -a npm run test:e2e`). Set `VSCODE_VERSION` to pick a version.
- `npm run package` builds the `.vsix`; install it with `code --install-extension vscode-worktree-agents-0.2.0.vsix`.
