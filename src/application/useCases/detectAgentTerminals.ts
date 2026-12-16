import { detectAgentsUnderShell } from '../../domain/agentDetection';
import { buildProcessIndex, descendantsOf, redactArgs, type ProcessIndex } from '../../domain/processes';
import type { AgentTerminal } from '../../domain/sidebarModel';
import { ActivityTracker, type AgentActivity } from '../../domain/agentActivity';
import type { CpuTimeReader, CwdResolver, Logger, PathResolver, ProcessSnapshotProvider, Settings, TerminalGateway } from '../ports';

export interface TerminalTrace {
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

  async execute(): Promise<{ detected: AgentTerminal[]; trace: DetectionTrace }> {
    const started = Date.now();
    const { terminals, processes, cwds, paths, settings, logger } = this.deps;
    const list = await terminals.list();
    if (!list.some((t) => t.shellPid !== undefined)) {
      return { detected: [], trace: { at: started, processCount: 0, durationMs: 0, terminals: [] } };
    }

    // A failure here propagates so the caller keeps the previous agent list.
    const snapshot = await processes.snapshot();
    const index = buildProcessIndex(snapshot);
    const defs = settings.agents();

    const perTerminal = list.map((terminal) => ({
      terminal,
      matches: terminal.shellPid === undefined ? [] : detectAgentsUnderShell(index, terminal.shellPid, defs),
    }));

    const pids = [...new Set(perTerminal.flatMap((t) => t.matches.map((m) => m.pid)))];
    let resolved = new Map<number, string>();
    if (pids.length > 0) {
      try {
        resolved = await cwds.cwdOf(pids);
      } catch (error) {
        // Detection is still useful without cwds: fall back to terminal-provided paths.
        logger.warn(`cwd lookup failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const activities = await this.observeActivity(index, perTerminal.flatMap((t) => t.matches.map((m) => m.pid)));

    const detected: AgentTerminal[] = [];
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

      for (const match of matches) {
        const found = await this.pickCwd(resolved.get(match.pid), terminal, paths);
        const activity = activities.get(match.pid);
        detected.push({
          terminalId: terminal.id,
          terminalName: terminal.name,
          agentId: match.agent.id,
          agentLabel: match.agent.label,
          pid: match.pid,
          ...(activity === undefined ? {} : { activity }),
          ...(found.cwd === undefined ? {} : { cwd: found.cwd }),
          cwdSource: found.source,
        });
        if (trace.cwd === undefined && found.cwd !== undefined) {
          trace.cwd = found.cwd;
          trace.cwdSource = found.source;
        }
      }
      traces.push(trace);
    }

    return { detected, trace: { at: started, processCount: snapshot.length, durationMs: Date.now() - started, terminals: traces } };
  }

  // An agent counts as busy when it or any child it spawned (tools, builds) used CPU.
  private async observeActivity(index: ProcessIndex, agentPids: number[]): Promise<Map<number, AgentActivity>> {
    const result = new Map<number, AgentActivity>();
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

  private async pickCwd(
    fromProcess: string | undefined,
    terminal: { shellIntegrationCwd?: string; creationCwd?: string },
    paths: PathResolver,
  ): Promise<{ cwd?: string; source: AgentTerminal['cwdSource'] }> {
    if (fromProcess !== undefined) return { cwd: fromProcess, source: 'process' };
    if (terminal.shellIntegrationCwd !== undefined) {
      return { cwd: await paths.realpath(terminal.shellIntegrationCwd), source: 'shell-integration' };
    }
    if (terminal.creationCwd !== undefined) {
      return { cwd: await paths.realpath(terminal.creationCwd), source: 'creation-options' };
    }
    return { source: 'none' };
  }
}
