import { describe, expect, it } from 'vitest';
import type { WorktreeContents } from '../../src/application/ports';
import { InspectWorktree } from '../../src/application/useCases/inspectWorktree';
import type { ChangedFile } from '../../src/domain/changes';

const contents = (changes: ChangedFile[]): WorktreeContents => ({
  changes: () => Promise.resolve(changes),
  fileAtHead: () => Promise.resolve(undefined),
});

describe('InspectWorktree', () => {
  it('returns the changes with their totals', async () => {
    const changes: ChangedFile[] = [
      { path: 'a.ts', kind: 'modified', staged: false, stats: { added: 3, removed: 1 } },
      { path: 'b.png', kind: 'added', staged: true },
      { path: 'c.ts', kind: 'untracked', staged: false, stats: { added: 10, removed: 0 } },
    ];
    const r = await new InspectWorktree({ contents: contents(changes) }).execute('/w');
    expect(r.changes).toEqual(changes);
    expect(r.totals).toEqual({ files: 3, added: 13, removed: 1 });
  });
});
