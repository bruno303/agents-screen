import { assignToWorktree } from '../../domain/assignment';
import type { CwdResolver, PathResolver, TerminalGateway } from '../ports';
import { pickTerminalCwd } from '../terminalCwd';

export interface FindWorktreeTerminalsOptions {
  // All known worktrees, so a terminal inside a nested worktree belongs to the deepest one.
  knownWorktreePaths?: readonly string[];
  // Agent terminals already assigned to this worktree in the sidebar model.
  agentTerminalIds?: readonly string[];
}

export class FindWorktreeTerminals {
  constructor(
    private readonly deps: {
      terminals: Pick<TerminalGateway, 'list'>;
      cwds: CwdResolver;
      paths: PathResolver;
    },
  ) {}

  async execute(worktreeRealPath: string, { knownWorktreePaths = [], agentTerminalIds = [] }: FindWorktreeTerminalsOptions = {}): Promise<string[]> {
    const { terminals, cwds, paths } = this.deps;
    const list = await terminals.list();
    const pids = [...new Set(list.map((terminal) => terminal.shellPid).filter((pid) => pid !== undefined))];
    let resolved = new Map<number, string>();
    if (pids.length > 0) {
      try {
        resolved = await cwds.cwdOf(pids);
      } catch {
        // Without process cwds the terminal-provided paths are still usable.
      }
    }
    const candidates = [...new Set([worktreeRealPath, ...knownWorktreePaths])].map((realPath) => ({ realPath }));
    const ids = new Set<string>();
    for (const terminal of list) {
      const fromProcess = terminal.shellPid === undefined ? undefined : resolved.get(terminal.shellPid);
      const { cwd } = await pickTerminalCwd(fromProcess, terminal, paths);
      if (cwd === undefined) continue;
      const owner = assignToWorktree(cwd, candidates);
      if (owner?.realPath === worktreeRealPath) ids.add(terminal.id);
    }
    for (const id of agentTerminalIds) ids.add(id);
    return [...ids];
  }
}
