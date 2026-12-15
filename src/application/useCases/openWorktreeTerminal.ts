import { projectName, type Project } from '../../domain/project';
import { worktreeLabel, type Worktree } from '../../domain/worktree';
import { PrunableWorktreeError } from '../errors';
import type { Settings, TerminalOpener } from '../ports';

export class OpenWorktreeTerminal {
  constructor(private readonly deps: { terminals: TerminalOpener; settings: Settings }) {}

  execute({ project, worktree }: { project: Project; worktree: Worktree }): void {
    // A prunable worktree's directory is gone; a terminal there would fail confusingly.
    if (worktree.prunable) throw new PrunableWorktreeError(worktree.path);
    this.deps.terminals.open({
      name: `${projectName(project)} · ${worktreeLabel(worktree)}`,
      cwd: worktree.path,
      location: this.deps.settings.terminalLocation(),
    });
  }
}
