import { isInside } from '../../domain/paths';
import type { CwdResolver, PathResolver, TerminalGateway } from '../ports';
import { pickTerminalCwd } from '../terminalCwd';

export class FindWorktreeTerminals {
  constructor(
    private readonly deps: {
      terminals: Pick<TerminalGateway, 'list'>;
      cwds: CwdResolver;
      paths: PathResolver;
    },
  ) {}

  async execute(worktreeRealPath: string): Promise<string[]> {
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
    const ids = new Set<string>();
    for (const terminal of list) {
      const fromProcess = terminal.shellPid === undefined ? undefined : resolved.get(terminal.shellPid);
      const { cwd } = await pickTerminalCwd(fromProcess, terminal, paths);
      if (cwd !== undefined && isInside(worktreeRealPath, cwd)) ids.add(terminal.id);
    }
    return [...ids];
  }
}
