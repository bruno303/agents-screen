import { summarizeChanges, type ChangedFile, type ChangeTotals } from '../../domain/changes';
import type { WorktreeContents } from '../ports';

export interface WorktreeInspection {
  changes: ChangedFile[];
  totals: ChangeTotals;
}

export class InspectWorktree {
  constructor(private readonly deps: { contents: WorktreeContents }) {}

  async execute(worktreePath: string): Promise<WorktreeInspection> {
    const changes = await this.deps.contents.changes(worktreePath);
    return { changes, totals: summarizeChanges(changes) };
  }
}
