// Pure constants so tests and the manifest check can share them without
// importing `vscode`.
export const CONFIG_SECTION = 'worktreeAgents';
export const TERMINAL_LOCATION_KEY = 'terminalLocation';
export const TERMINAL_LOCATION_SETTING = `${CONFIG_SECTION}.${TERMINAL_LOCATION_KEY}`;
export const DEFAULT_TERMINAL_LOCATION = 'panel';
export const AGENTS_KEY = 'agents';
export const AGENTS_SETTING = `${CONFIG_SECTION}.${AGENTS_KEY}`;
export const POLL_INTERVAL_KEY = 'pollIntervalMs';
export const POLL_INTERVAL_SETTING = `${CONFIG_SECTION}.${POLL_INTERVAL_KEY}`;
export const DEFAULT_POLL_INTERVAL_MS = 3000;
export const MIN_POLL_INTERVAL_MS = 1000;
export const PROJECTS_STATE_KEY = 'worktreeAgents.projects.v1';
export const DELETE_BRANCH_KEY = 'deleteBranchOnRemove';
export const DELETE_BRANCH_SETTING = `${CONFIG_SECTION}.${DELETE_BRANCH_KEY}`;
export const DEFAULT_DELETE_BRANCH_POLICY = 'ask';
