// Worktree behavior for one project lives in one user-level file, never in a project, so
// opening a repository can never make the extension run code the repo ships.
import { parseAgentDefinitions, type AgentDefinition } from './agents';

export type ScriptPhase = 'setup' | 'teardown';
export type TerminalLocationSetting = 'panel' | 'editor';
export type DeleteBranchPolicySetting = 'ask' | 'always' | 'never';

// A phase that is absent falls back to the default; an empty list switches it off.
export interface WorktreeConfigEntry {
  setup?: string[];
  teardown?: string[];
  closeTerminalsOnRemove?: boolean;
  maximizePanelOnOpen?: boolean;
  // Agent id -> command typed into the terminal; overrides the agent's own launchCommand.
  launchCommands?: Record<string, string>;
}

export const DEFAULT_CLOSE_TERMINALS_ON_REMOVE = true;
export const DEFAULT_MAXIMIZE_PANEL_ON_OPEN = false;
const MIN_POLL_INTERVAL_MS = 1000;
interface ProjectConfig { path: string; config: WorktreeConfigEntry }
export interface WorktreeConfig {
  defaults: WorktreeConfigEntry;
  projects: ProjectConfig[];
  terminalLocation?: TerminalLocationSetting;
  pollIntervalMs?: number;
  deleteBranchOnRemove?: DeleteBranchPolicySetting;
  agents?: AgentDefinition[];
}

export type WorktreeConfigParse = { config: WorktreeConfig } | { error: string };

// Shown the first time the file is opened for editing. The placeholder path
// matches no repository, so the sample cannot run anything by accident.
export const WORKTREE_CONFIG_TEMPLATE = `{
  "terminalLocation": "panel",
  "pollIntervalMs": 3000,
  "deleteBranchOnRemove": "ask",
  "agents": [
    { "id": "claude", "label": "Claude Code", "processNames": ["claude"], "ignoreSubcommands": [], "argsPatterns": [], "launchCommand": "claude" },
    { "id": "opencode", "label": "OpenCode", "processNames": ["opencode"], "ignoreSubcommands": ["serve", "web"], "argsPatterns": [], "launchCommand": "opencode" }
  ],
  "default": { "setup": [], "teardown": [], "closeTerminalsOnRemove": true, "maximizePanelOnOpen": false, "launchCommands": {} },
  "projects": {
    "/path/to/your/repo": { "setup": ["npm ci"], "teardown": [], "launchCommands": { "claude": "claude --continue" } }
  }
}
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLaunchCommands(value: unknown, where: string): Record<string, string> | string {
  if (!isRecord(value)) return `${where}.launchCommands must be an object mapping agent ids to commands`;
  const commands: Record<string, string> = {};
  for (const [agentId, command] of Object.entries(value)) {
    if (agentId.trim() === '' || typeof command !== 'string' || command.trim() === '') {
      return `${where}.launchCommands.${agentId} must be a non-empty command string`;
    }
    commands[agentId.trim()] = command.trim();
  }
  return commands;
}

function parseConfigEntryValue(config: WorktreeConfigEntry, key: string, entry: unknown, where: string): string | undefined {
  if (key === 'closeTerminalsOnRemove' || key === 'maximizePanelOnOpen') {
    if (typeof entry !== 'boolean') return `${where}.${key} must be true or false`;
    config[key] = entry;
    return undefined;
  }
  if (key === 'setup' || key === 'teardown') {
    if (!Array.isArray(entry) || entry.some((command) => typeof command !== 'string' || command.trim() === '')) {
      return `${where}.${key} must be a list of non-empty command strings`;
    }
    config[key] = entry as string[];
    return undefined;
  }
  if (key === 'launchCommands') {
    const parsed = parseLaunchCommands(entry, where);
    if (typeof parsed === 'string') return parsed;
    config.launchCommands = parsed;
    return undefined;
  }
  return `${where}: unknown key "${key}" (expected "setup", "teardown", "closeTerminalsOnRemove", "maximizePanelOnOpen" or "launchCommands")`;
}

function parseConfigEntry(value: unknown, where: string): WorktreeConfigEntry | string {
  if (!isRecord(value)) return `${where} must be an object with "setup", "teardown", "closeTerminalsOnRemove", "maximizePanelOnOpen" and/or "launchCommands"`;
  const config: WorktreeConfigEntry = {};
  for (const [key, entry] of Object.entries(value)) {
    const error = parseConfigEntryValue(config, key, entry, where);
    if (error !== undefined) return error;
  }
  return config;
}

type Parsed<T> = { value: T } | { error: string };

function parseTerminalLocation(value: unknown): Parsed<TerminalLocationSetting> {
  return value === 'panel' || value === 'editor' ? { value } : { error: '"terminalLocation" must be "panel" or "editor"' };
}

function parsePollInterval(value: unknown): Parsed<number> {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN_POLL_INTERVAL_MS
    ? { value }
    : { error: `"pollIntervalMs" must be a number >= ${MIN_POLL_INTERVAL_MS}` };
}

function parseDeleteBranchPolicy(value: unknown): Parsed<DeleteBranchPolicySetting> {
  return value === 'ask' || value === 'always' || value === 'never'
    ? { value }
    : { error: '"deleteBranchOnRemove" must be "ask", "always" or "never"' };
}

function parseAgents(value: unknown): Parsed<AgentDefinition[]> {
  if (!Array.isArray(value)) return { error: '"agents" must be an array of agent definitions' };
  const parsed = parseAgentDefinitions(value);
  return parsed.errors.length > 0 ? { error: `"agents": ${parsed.errors.join(' ')}` } : { value: parsed.agents };
}

function parseProjects(value: unknown): Parsed<ProjectConfig[]> {
  if (!isRecord(value)) return { error: '"projects" must be an object keyed by repository path' };
  const projects: ProjectConfig[] = [];
  for (const [path, entry] of Object.entries(value)) {
    const parsed = parseConfigEntry(entry, `"projects"."${path}"`);
    if (typeof parsed === 'string') return { error: parsed };
    projects.push({ path, config: parsed });
  }
  return { value: projects };
}

function applyParsed<T>(parsed: Parsed<T>, set: (value: T) => void): string | undefined {
  if ('error' in parsed) return parsed.error;
  set(parsed.value);
  return undefined;
}

const TOP_LEVEL_FIELDS: Record<string, (config: WorktreeConfig, value: unknown) => string | undefined> = {
  terminalLocation: (config, value) => applyParsed(parseTerminalLocation(value), (parsed) => { config.terminalLocation = parsed; }),
  pollIntervalMs: (config, value) => applyParsed(parsePollInterval(value), (parsed) => { config.pollIntervalMs = parsed; }),
  deleteBranchOnRemove: (config, value) => applyParsed(parseDeleteBranchPolicy(value), (parsed) => { config.deleteBranchOnRemove = parsed; }),
  agents: (config, value) => applyParsed(parseAgents(value), (parsed) => { config.agents = parsed; }),
};

function applyTopLevel(config: WorktreeConfig, key: string, value: unknown): string | undefined {
  if (key === '$schema') return undefined;
  if (key === 'default') {
    const parsed = parseConfigEntry(value, '"default"');
    if (typeof parsed === 'string') return parsed;
    config.defaults = parsed;
    return undefined;
  }
  if (key === 'projects') {
    const parsed = parseProjects(value);
    if ('error' in parsed) return parsed.error;
    config.projects = parsed.value;
    return undefined;
  }
  const setField = TOP_LEVEL_FIELDS[key];
  return setField === undefined
    ? `Unknown top-level key "${key}" (expected "default", "projects", "terminalLocation", "pollIntervalMs", "deleteBranchOnRemove" or "agents")`
    : setField(config, value);
}

export function parseWorktreeConfig(text: string): WorktreeConfigParse {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { error: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!isRecord(raw)) return { error: 'The top level must be an object' };

  const config: WorktreeConfig = { defaults: {}, projects: [] };
  for (const [key, value] of Object.entries(raw)) {
    const error = applyTopLevel(config, key, value);
    if (error !== undefined) return { error };
  }
  return { config };
}

export function expandHome(path: string, home: string): string {
  if (path === '~') return home;
  return path.startsWith('~/') ? `${home.replace(/\/+$/, '')}/${path.slice(2)}` : path;
}

export function commandsFor(config: WorktreeConfig, project: WorktreeConfigEntry | undefined, phase: ScriptPhase): string[] {
  return project?.[phase] ?? config.defaults[phase] ?? [];
}

export function closeTerminalsOnRemoveFor(config: WorktreeConfig, project: WorktreeConfigEntry | undefined): boolean {
  return project?.closeTerminalsOnRemove ?? config.defaults.closeTerminalsOnRemove ?? DEFAULT_CLOSE_TERMINALS_ON_REMOVE;
}

export function maximizePanelOnOpenFor(config: WorktreeConfig, project: WorktreeConfigEntry | undefined): boolean {
  return project?.maximizePanelOnOpen ?? config.defaults.maximizePanelOnOpen ?? DEFAULT_MAXIMIZE_PANEL_ON_OPEN;
}

export function terminalLocationFor(config: WorktreeConfig, fallback: TerminalLocationSetting): TerminalLocationSetting {
  return config.terminalLocation ?? fallback;
}

export function pollIntervalMsFor(config: WorktreeConfig, fallback: number): number {
  return config.pollIntervalMs ?? fallback;
}

export function deleteBranchOnRemoveFor(config: WorktreeConfig, fallback: DeleteBranchPolicySetting): DeleteBranchPolicySetting {
  return config.deleteBranchOnRemove ?? fallback;
}

export function agentsFor(
  config: WorktreeConfig,
  fallback: readonly AgentDefinition[],
  project: WorktreeConfigEntry | undefined,
): AgentDefinition[] {
  const base = config.agents ?? fallback;
  const overrides = { ...config.defaults.launchCommands, ...project?.launchCommands };
  return base.map((agent) => {
    const launchCommand = overrides[agent.id];
    return launchCommand === undefined ? agent : { ...agent, launchCommand };
  });
}

export function scriptEnv(request: { worktreePath: string; primaryPath: string; branch?: string }): Record<string, string> {
  const env: Record<string, string> = { WORKTREE_PATH: request.worktreePath, PRIMARY_PATH: request.primaryPath };
  if (request.branch !== undefined) env.BRANCH = request.branch;
  return env;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

// The whole run as one sh script. cwd and env go inside it, not into the task: VS Code rewrites
// ${...} and re-quotes everything it is handed, and none of that may touch a user's commands.
// `set -e` stops at the first failing command, so a later step never runs on a broken earlier one.
export function scriptFile(request: { cwd: string; env: Record<string, string>; commands: readonly string[] }): string {
  const exports = Object.entries(request.env).map(([name, value]) => `export ${name}=${shellQuote(value)}`);
  return ['set -e', `cd ${shellQuote(request.cwd)}`, ...exports, ...request.commands, ''].join('\n');
}
