import { detectAgentsUnderShell } from '../../domain/agentDetection';
import { buildProcessIndex, descendantsOf, redactArgs, type ProcessIndex } from '../../domain/processes';
import type { AgentTerminal, GenericTerminal } from '../../domain/sidebarModel';
import { ActivityTracker, type AgentActivity } from '../../domain/agentActivity';
import type { CpuTimeReader, CwdResolver, Logger, PathResolver, ProcessSnapshotProvider, Settings, TerminalGateway } from '../ports';
import { pickTerminalCwd } from '../terminalCwd';

interface TerminalTrace {
  id: string;
  name: string;
  shellPid?: number;
  descendantCount: number;
  matches: { agentId: string; pid: number; args: string }[];
  cwd?: string;
  cwdSource: AgentTerminal['cwdSource'];
}

export interface DetectionTrace {
  at: number;
  processCount: number;
  durationMs: number;
  terminals: TerminalTrace[];
}

export class DetectAgentTerminals {
  private readonly activity = new ActivityTracker();
  private lastCwds = new Map<number, string>();

  constructor(
    private readonly deps: {
      terminals: TerminalGateway;
      processes: ProcessSnapshotProvider;
      cwds: CwdResolver;
      cpu: CpuTimeReader;
      paths: PathResolver;
      settings: Settings;
      logger: Logger;
    },
  ) {}

  async execute(): Promise<{ detected: AgentTerminal[]; others: GenericTerminal[]; trace: DetectionTrace }> {
    const started = Date.now();
    const { terminals, processes, cwds, paths, settings, logger } = this.deps;
    const list = await terminals.list();
    // Terminals without a shell pid cannot be matched, but they are still listed,
    // so the process table is only read when there is something to look up.
    const hasShellPid = list.some((t) => t.shellPid !== undefined);

    // A failure here propagates so the caller keeps the previous lists.
    const snapshot = hasShellPid ? await processes.snapshot() : [];
    const index = buildProcessIndex(snapshot);
    const defs = await settings.agents();

    const perTerminal = list.map((terminal) => ({
      terminal,
      matches: terminal.shellPid === undefined ? [] : detectAgentsUnderShell(index, terminal.shellPid, defs),
    }));

    const agentPids = perTerminal.flatMap((t) => t.matches.map((m) => m.pid));
    // The shell locates generic terminals, and agents that run outside every worktree.
    const shellPids = list.flatMap((t) => (t.shellPid === undefined ? [] : [t.shellPid]));
    const pids = [...new Set([...agentPids, ...shellPids])];
    let resolved = new Map<number, string>();
    if (pids.length > 0) {
      try {
        resolved = await cwds.cwdOf(pids);
        this.lastCwds = resolved;
      } catch (error) {
        // Rows outside a worktree are hidden, so a transient failure must not move them: reuse the last answer.
        // Pids never resolved still fall back to terminal-provided paths.
        resolved = this.lastCwds;
        logger.warn(`cwd lookup failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const activities = await this.observeActivity(index, agentPids);

    const detected: AgentTerminal[] = [];
    const others: GenericTerminal[] = [];
    const traces: TerminalTrace[] = [];
    for (const { terminal, matches } of perTerminal) {
      const trace: TerminalTrace = {
        id: terminal.id,
        name: terminal.name,
        descendantCount: terminal.shellPid === undefined ? 0 : descendantsOf(index, terminal.shellPid).length,
        matches: matches.map((m) => ({ agentId: m.agent.id, pid: m.pid, args: redactArgs(index.get(m.pid)?.args ?? '') })),
        cwdSource: 'none',
      };
      if (terminal.shellPid !== undefined) trace.shellPid = terminal.shellPid;

      const shell = await pickTerminalCwd(terminal.shellPid === undefined ? undefined : resolved.get(terminal.shellPid), terminal, paths);
      if (matches.length === 0) {
        others.push({
          terminalId: terminal.id,
          terminalName: terminal.name,
          ...(shell.cwd === undefined ? {} : { cwd: shell.cwd }),
          cwdSource: shell.source,
        });
        if (shell.cwd !== undefined) trace.cwd = shell.cwd;
        trace.cwdSource = shell.source;
      }

      for (const match of matches) {
        const found = await pickTerminalCwd(resolved.get(match.pid), terminal, paths);
        const activity = activities.get(match.pid);
        detected.push({
          terminalId: terminal.id,
          terminalName: terminal.name,
          agentId: match.agent.id,
          agentLabel: match.agent.label,
          pid: match.pid,
          ...(activity === undefined ? {} : { activity }),
          ...(found.cwd === undefined ? {} : { cwd: found.cwd }),
          ...(shell.cwd === undefined || shell.cwd === found.cwd ? {} : { shellCwd: shell.cwd }),
          cwdSource: found.source,
        });
        if (trace.cwd === undefined && found.cwd !== undefined) {
          trace.cwd = found.cwd;
          trace.cwdSource = found.source;
        }
      }
      traces.push(trace);
    }

    return { detected, others, trace: { at: started, processCount: snapshot.length, durationMs: Date.now() - started, terminals: traces } };
  }

  // An agent counts as busy when it or any child it spawned (tools, builds) used CPU.
  private async observeActivity(index: ProcessIndex, agentPids: number[]): Promise<Map<number, AgentActivity>> {
    const result = new Map<number, AgentActivity>();
    if (agentPids.length === 0) {
      this.activity.retain([]);
      return result;
    }
    const trees = new Map(agentPids.map((pid) => [pid, descendantsOf(index, pid).map((p) => p.pid)]));
    let cpu = new Map<number, number>();
    try {
      cpu = await this.deps.cpu.cpuSecondsOf([...new Set([...trees.values()].flat())]);
    } catch (error) {
      this.deps.logger.warn(`cpu lookup failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const now = Date.now();
    for (const [pid, tree] of trees) {
      if (!cpu.has(pid)) continue;
      const total = tree.reduce((sum, p) => sum + (cpu.get(p) ?? 0), 0);
      const activity = this.activity.observe(pid, total, now);
      if (activity !== undefined) result.set(pid, activity);
    }
    this.activity.retain(agentPids);
    return result;
  }
}
