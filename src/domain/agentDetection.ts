import type { AgentDefinition } from './agents';
import { basename } from './paths';
import { descendantsOf, type ProcessIndex, type ProcessInfo } from './processes';

export function argv0(args: string): string {
  return args.trim().split(/\s+/)[0] ?? '';
}

export function firstSubcommand(args: string): string | undefined {
  const tokens = args.trim().split(/\s+/).slice(1);
  return tokens.find((t) => t !== '' && !t.startsWith('-'));
}

function matchesDefinition(proc: ProcessInfo, def: AgentDefinition): boolean {
  const names = [basename(proc.comm), basename(argv0(proc.args))];
  const nameMatch = def.processNames.some((n) => names.includes(n));
  if (nameMatch) {
    const sub = firstSubcommand(proc.args);
    // Headless subcommands (e.g. `opencode serve`) are not a terminal agent.
    return !(sub !== undefined && def.ignoreSubcommands.includes(sub));
  }
  // Wrapper launchers (`node …/cli.js`) have no usable name, only arguments.
  return def.argsPatterns.some((p) => new RegExp(p).test(proc.args));
}

export function matchAgent(proc: ProcessInfo, defs: readonly AgentDefinition[]): AgentDefinition | undefined {
  return defs.find((def) => matchesDefinition(proc, def));
}

export function detectAgentsUnderShell(
  index: ProcessIndex,
  shellPid: number,
  defs: readonly AgentDefinition[],
): { agent: AgentDefinition; pid: number }[] {
  const found: { agent: AgentDefinition; pid: number }[] = [];
  const seen = new Set<string>();
  // descendantsOf is BFS with the shell first, so the first hit per agent is
  // the shallowest.
  for (const proc of descendantsOf(index, shellPid)) {
    const agent = matchAgent(proc, defs);
    if (!agent || seen.has(agent.id)) continue;
    seen.add(agent.id);
    found.push({ agent, pid: proc.pid });
  }
  return found;
}
