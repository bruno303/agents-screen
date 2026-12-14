// Pure constants so tests and the manifest check can share them without
// importing `vscode`.
export const CONFIG_SECTION = 'worktreeAgents';
export const TERMINAL_LOCATION_KEY = 'terminalLocation';
export const TERMINAL_LOCATION_SETTING = `${CONFIG_SECTION}.${TERMINAL_LOCATION_KEY}`;
export const DEFAULT_TERMINAL_LOCATION = 'panel';
export const PROJECTS_STATE_KEY = 'worktreeAgents.projects.v1';
