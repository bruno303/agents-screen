import { projectName, type Project } from '../../domain/project';
import { worktreeLabel, type Worktree } from '../../domain/worktree';
import { PrunableWorktreeError } from '../errors';
import type { Settings, TerminalOpener } from '../ports';
import type { TerminalPolicy } from './terminalPolicy';

export class OpenWorktreeTerminal {
  constructor(private readonly deps: { terminals: TerminalOpener; settings: Settings; policy: Pick<TerminalPolicy, 'maximizePanelOnOpen'> }) {}

  async execute({ project, worktree, command }: { project: Project; worktree: Worktree; command?: string }): Promise<void> {
    // A prunable worktree's directory is gone; a terminal there would fail confusingly.
    if (worktree.prunable) throw new PrunableWorktreeError(worktree.path);
    const location = await this.deps.settings.terminalLocation();
    // The editor has no panel to maximize, so the policy is not consulted for it.
    const maximizePanel = location === 'panel' && await this.deps.policy.maximizePanelOnOpen(project.path);
    await this.deps.terminals.open({
      name: `${projectName(project)} · ${worktreeLabel(worktree)}`,
      cwd: worktree.path,
      location,
      maximizePanel,
      ...(command === undefined ? {} : { command }),
    });
  }
}
