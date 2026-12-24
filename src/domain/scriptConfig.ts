// Worktree behavior for one project lives in one user-level file, never in a project, so
// opening a repository can never make the extension run code the repo ships.

export type ScriptPhase = 'setup' | 'teardown';

// A phase that is absent falls back to the default; an empty list switches it off.
export interface WorktreeConfigEntry { setup?: string[]; teardown?: string[]; closeTerminalsOnRemove?: boolean; maximizePanelOnOpen?: boolean }

export const DEFAULT_CLOSE_TERMINALS_ON_REMOVE = true;
export const DEFAULT_MAXIMIZE_PANEL_ON_OPEN = false;
export interface ProjectConfig { path: string; config: WorktreeConfigEntry }
export interface WorktreeConfig { defaults: WorktreeConfigEntry; projects: ProjectConfig[] }

export type WorktreeConfigParse = { config: WorktreeConfig } | { error: string };

// Shown the first time the file is opened for editing. The placeholder path
// matches no repository, so the sample cannot run anything by accident.
export const WORKTREE_CONFIG_TEMPLATE = `{
  "default": { "setup": [], "teardown": [], "closeTerminalsOnRemove": true, "maximizePanelOnOpen": false },
  "projects": {
    "/path/to/your/repo": { "setup": ["npm ci"], "teardown": [] }
  }
}
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseConfigEntry(value: unknown, where: string): WorktreeConfigEntry | string {
  if (!isRecord(value)) return `${where} must be an object with "setup", "teardown", "closeTerminalsOnRemove" and/or "maximizePanelOnOpen"`;
  const config: WorktreeConfigEntry = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'closeTerminalsOnRemove' || key === 'maximizePanelOnOpen') {
      if (typeof entry !== 'boolean') return `${where}.${key} must be true or false`;
      config[key] = entry;
      continue;
    }
    if (key !== 'setup' && key !== 'teardown') {
      return `${where}: unknown key "${key}" (expected "setup", "teardown", "closeTerminalsOnRemove" or "maximizePanelOnOpen")`;
    }
    if (!Array.isArray(entry) || entry.some((command) => typeof command !== 'string' || command.trim() === '')) {
      return `${where}.${key} must be a list of non-empty command strings`;
    }
    config[key] = entry as string[];
  }
  return config;
}

export function parseWorktreeConfig(text: string): WorktreeConfigParse {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { error: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!isRecord(raw)) return { error: 'The top level must be an object' };

  let defaults: WorktreeConfigEntry = {};
  const projects: ProjectConfig[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (key === '$schema') continue;
    if (key === 'default') {
      const parsed = parseConfigEntry(value, '"default"');
      if (typeof parsed === 'string') return { error: parsed };
      defaults = parsed;
    } else if (key === 'projects') {
      if (!isRecord(value)) return { error: '"projects" must be an object keyed by repository path' };
      for (const [path, entry] of Object.entries(value)) {
        const parsed = parseConfigEntry(entry, `"projects"."${path}"`);
        if (typeof parsed === 'string') return { error: parsed };
        projects.push({ path, config: parsed });
      }
    } else {
      return { error: `Unknown top-level key "${key}" (expected "default" or "projects")` };
    }
  }
  return { config: { defaults, projects } };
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
