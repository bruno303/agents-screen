# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- **Start Agent Here** (the play button on project and worktree rows): opens a terminal in that worktree — a project row targets its primary one — and runs the agent's `launchCommand` there. With more than one launchable agent a QuickPick titled `Start Agent` asks which one; with none configured a clear error is shown. The optional `launchCommand` on agent definitions defaults to `claude` and `opencode` for the built-in definitions; entries without it stay detection-only. `launchCommands` in `scripts.json` `default` and per-project entries overrides the command by agent id. Creating a worktree now also offers **Start Agent** next to **Open Terminal** in the notification.
- The extension's own user file (`scripts.json`) is now the primary configuration for `terminalLocation`, `pollIntervalMs`, `deleteBranchOnRemove`, agent definitions (`agents`) and per-project launch commands, in addition to setup/teardown scripts and terminal policies. VS Code settings remain as fallback when the file omits or has an invalid value.
- Terminals open in a listed worktree that run no agent are listed under that worktree with a terminal icon. Clicking one focuses it. They do not count in the Activity Bar badge.
- Creating a worktree from an existing branch: choose **Existing branch** to pick a free local branch or a remote branch (which creates a local tracking branch). Branches checked out in another worktree are not offered and are rejected with a clear error.
- Removing a worktree closes the terminals linked to it before deletion. This is controlled by `closeTerminalsOnRemove` in `scripts.json` `default` and per-project entries (default `true`).
- `maximizePanelOnOpen` in `scripts.json` `default` and per-project entries (default `false`): when `true`, **Open Terminal Here** and the **Open Terminal** button offered after creating a worktree maximize the panel, for `worktreeAgents.terminalLocation` `panel` only. Focusing an existing terminal does not change the panel size.
- Project-level verification hooks for Claude Code and OpenCode: `scripts/agent-check.sh` lints changed files on edits and runs `npm run ci` as a full gate, wired through `.claude/settings.json` and `.opencode/plugins/agent-check/index.ts`. Edits outside `src/`/`test/` and read-only tools are ignored.

### Changed

- Static analysis now uses typescript-eslint's `strictTypeChecked` rules, the `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns`, `noUncheckedSideEffectImports` and `verbatimModuleSyntax` compiler options, and `knip` for unused files, exports and dependencies. CI runs all three checks even when one fails.
- CI now runs the unit tests with coverage and publishes the analysis and LCOV report to SonarCloud. Entrypoints and VS Code adapters are now covered by unit tests, and SonarCloud coverage no longer excludes source files.
- Agent terminals outside every listed worktree are no longer shown, and the **Other agent terminals** group is removed.
- Architecture tests now enforce Clean Architecture dependency direction, layer boundaries, infrastructure subpackage boundaries and acyclic runtime imports.

### Fixed

- Setup and teardown scripts now run when no project or folder is open in VS Code.

## [0.3.0] - 2026-12-21

### Added

- Removing a worktree can delete its local branch too: a **Remove + Delete Branch** button, or `worktreeAgents.deleteBranchOnRemove` (`ask`, `always`, `never`). Git's safe delete is tried first; a branch with unmerged commits is only deleted after a second confirmation, and the default branch is never deleted. The default branch is also recognised as `trunk` or `init.defaultBranch`, not only `main` and `master`.
- Setup and teardown scripts: commands run after a worktree is created and before it is removed, read from one user-level file, `~/.config/worktree-agents/scripts.json` (or `$XDG_CONFIG_HOME/worktree-agents/scripts.json`), never from a project. **Worktree Agents: Edit Setup/Teardown Scripts** opens the file, creating it from a template. A failing teardown stops the removal until you confirm, and a worktree with uncommitted changes is confirmed before any teardown runs.

## [0.2.0]

### Added

- Theme-colored icons for projects, worktrees and agents.
- Claude Code and OpenCode logos on agent rows.
- Working/idle status for each agent, shown as label color and a badge. It is inferred from the CPU time of the agent and its child processes (`/proc` on Linux, `ps` on macOS), so treat it as a heuristic.
- **Show Changes** on worktree rows: a panel beside the editor listing the files a worktree changed, with added and removed line counts per file and in total. Clicking a file opens a diff against HEAD. The panel follows the selected worktree.
- Marketplace icon and gallery banner.

## [0.1.0]

### Added

- Worktree Agents view: projects (own list plus workspace folders) with their primary checkout and linked worktrees.
- Open a terminal in a project or worktree, open in a new window, copy path, reveal in the file manager.
- Detection of terminals running `claude` or `opencode` (configurable), listed under their worktree, with focus on click, an Activity Bar badge and a diagnostics command.
- Create and remove worktrees from the view through the built-in Git extension.
- Smoke test in a real VS Code (`npm run test:e2e`) and a CI matrix over Linux and macOS, VS Code 1.141.0 and stable.
