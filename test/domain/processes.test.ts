import { describe, expect, it } from 'vitest';
import { buildProcessIndex, descendantsOf, redactArgs, type ProcessInfo } from '../../src/domain/processes';

const proc = (pid: number, ppid: number): ProcessInfo => ({ pid, ppid, comm: 'c', args: 'c' });
const pids = (l: ProcessInfo[]) => l.map((p) => p.pid);

describe('process index', () => {
  it('get and childrenOf', () => {
    const idx = buildProcessIndex([proc(1, 0), proc(2, 1), proc(3, 1)]);
    expect(idx.get(2)?.pid).toBe(2);
    expect(idx.get(9)).toBeUndefined();
    expect(pids(idx.childrenOf(1))).toEqual([2, 3]);
    expect(idx.childrenOf(3)).toEqual([]);
  });
});

describe('descendantsOf', () => {
  it('is BFS with root first', () => {
    const idx = buildProcessIndex([proc(1, 0), proc(2, 1), proc(3, 2), proc(4, 1)]);
    expect(pids(descendantsOf(idx, 1))).toEqual([1, 2, 4, 3]);
  });
  it('respects maxDepth', () => {
    const idx = buildProcessIndex([proc(1, 0), proc(2, 1), proc(3, 2), proc(4, 3)]);
    expect(pids(descendantsOf(idx, 1, { maxDepth: 2, maxNodes: 100 }))).toEqual([1, 2, 3]);
  });
  it('respects maxNodes', () => {
    const idx = buildProcessIndex([proc(1, 0), proc(2, 1), proc(3, 1), proc(4, 1)]);
    expect(pids(descendantsOf(idx, 1, { maxDepth: 8, maxNodes: 2 }))).toEqual([1, 2]);
  });
  it('survives a ppid cycle and self parent', () => {
    const idx = buildProcessIndex([proc(1, 2), proc(2, 1), proc(3, 3), proc(4, 2)]);
    expect(pids(descendantsOf(idx, 1))).toEqual([1, 2, 4]);
    expect(pids(descendantsOf(idx, 3))).toEqual([3]);
  });
  it('tolerates a missing root', () => {
    const idx = buildProcessIndex([proc(2, 1)]);
    expect(pids(descendantsOf(idx, 1))).toEqual([2]);
  });
});

describe('redactArgs', () => {
  it('truncates', () => {
    const out = redactArgs('a'.repeat(300));
    expect(out.length).toBeLessThanOrEqual(161);
    expect(redactArgs('a'.repeat(300), 10)).toBe('a'.repeat(10) + '…');
  });
  it('masks option values', () => {
    expect(redactArgs('cli --token abc123 --key=k1 --password p --other v')).toBe('cli --token *** --key=*** --password *** --other v');
  });
  it('masks sk- tokens', () => {
    expect(redactArgs('cli sk-ant-abcdef123456')).toBe('cli sk-***');
  });
});
