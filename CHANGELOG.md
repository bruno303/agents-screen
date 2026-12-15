# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.0]

### Added

- Worktree Agents view: projects (own list plus workspace folders) with their primary checkout and linked worktrees.
- Open a terminal in a project or worktree, open in a new window, copy path, reveal in the file manager.
- Detection of terminals running `claude` or `opencode` (configurable), listed under their worktree, with focus on click, an Activity Bar badge and a diagnostics command.
- Create and remove worktrees from the view through the built-in Git extension.
- Smoke test in a real VS Code (`npm run test:e2e`) and a CI matrix over Linux and macOS, VS Code 1.141.0 and stable.
