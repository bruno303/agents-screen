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
    if (!isNonEmptyString(raw.id)) {
      errors.push(`${where}: "id" must be a non-empty string.`);
      return;
    }
    if (ids.has(raw.id)) {
      errors.push(`${where}: duplicate id "${raw.id}".`);
      return;
    }
    if (!isNonEmptyString(raw.label)) {
      errors.push(`${where}: "label" must be a non-empty string.`);
      return;
    }
    const processNames = stringArray(raw.processNames);
    if (!processNames || processNames.length === 0 || !processNames.every(isNonEmptyString)) {
      errors.push(`${where}: "processNames" must be a non-empty array of non-empty strings.`);
      return;
    }
    const ignoreSubcommands = raw.ignoreSubcommands === undefined ? [] : stringArray(raw.ignoreSubcommands);
    if (!ignoreSubcommands) {
      errors.push(`${where}: "ignoreSubcommands" must be an array of strings.`);
      return;
    }
    const argsPatterns = raw.argsPatterns === undefined ? [] : stringArray(raw.argsPatterns);
    if (!argsPatterns) {
      errors.push(`${where}: "argsPatterns" must be an array of strings.`);
      return;
    }
    for (const pattern of argsPatterns) {
      try {
        new RegExp(pattern);
      } catch {
        errors.push(`${where}: invalid regular expression "${pattern}".`);
        return;
      }
    }
    // A bad launchCommand keeps the agent detectable; it just cannot be launched.
    let launchCommand: string | undefined;
    if (raw.launchCommand !== undefined) {
      if (isNonEmptyString(raw.launchCommand)) launchCommand = raw.launchCommand.trim();
      else errors.push(`${where}: "launchCommand" must be a non-empty string.`);
    }
    ids.add(raw.id);
    agents.push({
      id: raw.id,
      label: raw.label,
      processNames,
      ignoreSubcommands,
      argsPatterns,
      ...(launchCommand === undefined ? {} : { launchCommand }),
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
