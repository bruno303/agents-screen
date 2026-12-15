import { describe, expect, it } from 'vitest';
import { isRemovable, parseWorktreePorcelain, toWorktrees, worktreeLabel, type Worktree } from '../../src/domain/worktree';

const base = { detached: false, bare: false, locked: false, prunable: false };

describe('parseWorktreePorcelain', () => {
  it('parses entries in git order', () => {
    const out = [
      'worktree /r',
      'HEAD abcdef1234567890',
      'branch refs/heads/main',
      '',
      'worktree /r-wt',
      'HEAD 1234567890abcdef',
      'detached',
      '',
    ].join('\n');
    expect(parseWorktreePorcelain(out)).toEqual([
      { ...base, path: '/r', head: 'abcdef1234567890', branch: 'main' },
      { ...base, path: '/r-wt', head: '1234567890abcdef', detached: true },
    ]);
  });
  it('keeps non-heads refs as given', () => {
    expect(parseWorktreePorcelain('worktree /r\nbranch refs/remotes/o/x\n')[0].branch).toBe('refs/remotes/o/x');
  });
  it('handles bare, locked and prunable with and without reasons', () => {
    const out = 'worktree /b\nbare\n\nworktree /l\nlocked\n\nworktree /l2\nlocked why not\n\nworktree /p\nprunable gitdir file points to non-existent location\n';
    const [b, l, l2, p] = parseWorktreePorcelain(out);
    expect(b.bare).toBe(true);
    expect(l.locked).toBe(true);
    expect(l2.locked).toBe(true);
    expect(p.prunable).toBe(true);
    expect(p.locked).toBe(false);
  });
  it('keeps paths with spaces', () => {
    expect(parseWorktreePorcelain('worktree /my repo/wt one\nHEAD abc\n')[0].path).toBe('/my repo/wt one');
  });
  it('handles CRLF and missing trailing newline', () => {
    const r = parseWorktreePorcelain('worktree /r\r\nHEAD abc\r\nbranch refs/heads/x\r\n\r\nworktree /s\r\nbare');
    expect(r).toHaveLength(2);
    expect(r[0].path).toBe('/r');
    expect(r[0].branch).toBe('x');
    expect(r[1].bare).toBe(true);
  });
  it('returns [] for empty output', () => {
    expect(parseWorktreePorcelain('')).toEqual([]);
    expect(parseWorktreePorcelain('\n\n')).toEqual([]);
  });
});

describe('toWorktrees, label, removable', () => {
  const entries = parseWorktreePorcelain('worktree /r\nHEAD abcdef1234\nbranch refs/heads/main\n\nworktree /w\nHEAD 1234567890\ndetached\n');
  const wts = toWorktrees(entries, (p) => '/real' + p);
  it('marks first as primary and resolves realPath', () => {
    expect(wts.map((w) => w.isPrimary)).toEqual([true, false]);
    expect(wts[1].realPath).toBe('/real/w');
  });
  it('labels', () => {
    expect(worktreeLabel(wts[0])).toBe('main');
    expect(worktreeLabel(wts[1])).toBe('(detached 1234567)');
    expect(worktreeLabel({ ...wts[0], branch: undefined, bare: true })).toBe('(bare)');
    expect(worktreeLabel({ ...wts[0], branch: undefined, head: undefined })).toBe('(unborn)');
  });
  it('isRemovable', () => {
    expect(isRemovable(wts[0])).toBe(false);
    expect(isRemovable(wts[1])).toBe(true);
    const bare: Worktree = { ...wts[1], bare: true };
    expect(isRemovable(bare)).toBe(false);
  });
});
