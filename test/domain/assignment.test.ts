import { describe, expect, it } from 'vitest';
import { assignToWorktree } from '../../src/domain/assignment';

const w = (realPath: string) => ({ realPath });

describe('assignToWorktree', () => {
  it('nested worktree wins over its parent', () => {
    const list = [w('/r'), w('/r/wt')];
    expect(assignToWorktree('/r/wt/src', list)).toBe(list[1]);
    expect(assignToWorktree('/r/other', list)).toBe(list[0]);
  });
  it('does not confuse /r/wt with /r/wt2', () => {
    const list = [w('/r/wt'), w('/r/wt2')];
    expect(assignToWorktree('/r/wt2/x', list)).toBe(list[1]);
    expect(assignToWorktree('/r/wt3', list)).toBeUndefined();
  });
  it('ties keep the first', () => {
    const list = [w('/r'), w('/r/')];
    expect(assignToWorktree('/r', list)).toBe(list[0]);
  });
  it('returns undefined when nothing matches', () => {
    expect(assignToWorktree('/x', [w('/r')])).toBeUndefined();
  });
});
