import { describe, expect, it } from 'vitest';
import { parseNumstat, parseStatusPorcelain, summarizeChanges } from '../../src/domain/changes';

describe('parseStatusPorcelain', () => {
  it('classifies the common states and sorts by path', () => {
    const out = [' M src/b.ts', 'A  src/a.ts', ' D gone.txt', '?? new file.txt', 'UU merge.txt', ''].join('\0');
    expect(parseStatusPorcelain(out)).toEqual([
      { path: 'gone.txt', kind: 'deleted', staged: false },
      { path: 'merge.txt', kind: 'conflicted', staged: true },
      { path: 'new file.txt', kind: 'untracked', staged: false },
      { path: 'src/a.ts', kind: 'added', staged: true },
      { path: 'src/b.ts', kind: 'modified', staged: false },
    ]);
  });

  it('reads the old path that follows a rename', () => {
    expect(parseStatusPorcelain(['R  new.ts', 'old.ts', ' M x.ts', ''].join('\0'))).toEqual([
      { path: 'new.ts', kind: 'renamed', staged: true, from: 'old.ts' },
      { path: 'x.ts', kind: 'modified', staged: false },
    ]);
  });

  it('returns nothing for a clean tree', () => {
    expect(parseStatusPorcelain('')).toEqual([]);
  });
});

describe('parseNumstat', () => {
  it('maps counts by path, skips binaries and reads the new name of a rename', () => {
    const out = ['3\t1\tsrc/a.ts', '-\t-\timg.png', '0\t0\t', 'old.ts', 'new.ts', '5\t0\twith space.txt', ''].join('\0');
    expect(parseNumstat(out)).toEqual(new Map([
      ['src/a.ts', { added: 3, removed: 1 }],
      ['new.ts', { added: 0, removed: 0 }],
      ['with space.txt', { added: 5, removed: 0 }],
    ]));
  });
});

describe('summarizeChanges', () => {
  it('adds up the counted lines', () => {
    expect(summarizeChanges([
      { path: 'a', kind: 'modified', staged: false, stats: { added: 2, removed: 3 } },
      { path: 'b', kind: 'added', staged: true },
    ])).toEqual({ files: 2, added: 2, removed: 3 });
  });
});
