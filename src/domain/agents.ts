export interface AgentDefinition {
  id: string;
  label: string;
  processNames: string[];
  ignoreSubcommands: string[];
  argsPatterns: string[];
  // Command typed into a new terminal to start the agent; absent means detection-only.
  launchCommand?: string;
}

export const DEFAULT_AGENTS: readonly AgentDefinition[] = [
  { id: 'claude', label: 'Claude Code', processNames: ['claude'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude' },
  // `serve` and `web` run a headless server, not an agent in the terminal.
  { id: 'opencode', label: 'OpenCode', processNames: ['opencode'], ignoreSubcommands: ['serve', 'web'], argsPatterns: [], launchCommand: 'opencode' },
];

function defaults(): AgentDefinition[] {
  return DEFAULT_AGENTS.map((a) => ({
    ...a,
    processNames: [...a.processNames],
    ignoreSubcommands: [...a.ignoreSubcommands],
    argsPatterns: [...a.argsPatterns],
  }));
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '';
}

function stringArray(v: unknown): string[] | undefined {
  return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : undefined;
}

function parseRequiredProcessNames(value: unknown): string[] | undefined {
  const list = stringArray(value);
  return list !== undefined && list.length > 0 && list.every(isNonEmptyString) ? list : undefined;
}

function parseOptionalStringArray(value: unknown, field: string, where: string): { value: string[] } | { error: string } {
  if (value === undefined) return { value: [] };
  const list = stringArray(value);
  return list === undefined
    ? { error: `${where}: "${field}" must be an array of strings.` }
    : { value: list };
}

function patternError(patterns: readonly string[], where: string): string | undefined {
  for (const pattern of patterns) {
    try {
      new RegExp(pattern);
    } catch {
      return `${where}: invalid regular expression "${pattern}".`;
    }
  }
  return undefined;
}

type AgentBase = Omit<AgentDefinition, 'launchCommand'>;

function parseAgentBase(raw: Record<string, unknown>, where: string, ids: Set<string>): { base: AgentBase } | { error: string } {
  if (!isNonEmptyString(raw.id)) return { error: `${where}: "id" must be a non-empty string.` };
  if (ids.has(raw.id)) return { error: `${where}: duplicate id "${raw.id}".` };
  if (!isNonEmptyString(raw.label)) return { error: `${where}: "label" must be a non-empty string.` };

  const processNames = parseRequiredProcessNames(raw.processNames);
  if (processNames === undefined) {
    return { error: `${where}: "processNames" must be a non-empty array of non-empty strings.` };
  }
  const ignore = parseOptionalStringArray(raw.ignoreSubcommands, 'ignoreSubcommands', where);
  if ('error' in ignore) return ignore;
  const patterns = parseOptionalStringArray(raw.argsPatterns, 'argsPatterns', where);
  if ('error' in patterns) return patterns;

  const regexError = patternError(patterns.value, where);
  if (regexError !== undefined) return { error: regexError };

  return {
    base: {
      id: raw.id,
      label: raw.label,
      processNames,
      ignoreSubcommands: ignore.value,
      argsPatterns: patterns.value,
    },
  };
}

// A bad launchCommand keeps the agent detectable; it just cannot be launched.
function parseLaunchCommand(value: unknown, where: string): { command?: string; error?: string } {
  if (value === undefined) return {};
  if (isNonEmptyString(value)) return { command: value.trim() };
  return { error: `${where}: "launchCommand" must be a non-empty string.` };
}

export function parseAgentDefinitions(value: unknown): { agents: AgentDefinition[]; errors: string[] } {
  if (!Array.isArray(value)) {
    return { agents: defaults(), errors: ['worktreeAgents.agents must be an array; using defaults.'] };
  }

  const agents: AgentDefinition[] = [];
  const errors: string[] = [];
  const ids = new Set<string>();

  value.forEach((item: unknown, index) => {
    const where = `agents[${index}]`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      errors.push(`${where}: must be an object.`);
      return;
    }
    const raw = item as Record<string, unknown>;
    const parsed = parseAgentBase(raw, where, ids);
    if ('error' in parsed) {
      errors.push(parsed.error);
      return;
    }

    const launch = parseLaunchCommand(raw.launchCommand, where);
    if (launch.error !== undefined) errors.push(launch.error);
    ids.add(parsed.base.id);
    agents.push({
      ...parsed.base,
      ...(launch.command === undefined ? {} : { launchCommand: launch.command }),
    });
  });

  if (agents.length === 0) {
    return { agents: defaults(), errors };
  }
  return { agents, errors };
}

export type LaunchableAgent = AgentDefinition & { launchCommand: string };

export function launchableAgents(agents: readonly AgentDefinition[]): LaunchableAgent[] {
  // Parsed agents are already trimmed; re-trim so hand-built definitions cannot leak whitespace.
  const isLaunchable = (a: AgentDefinition): a is LaunchableAgent =>
    typeof a.launchCommand === 'string' && a.launchCommand.trim() !== '';
  return agents.filter(isLaunchable).map((a) => ({ ...a, launchCommand: a.launchCommand.trim() }));
}
