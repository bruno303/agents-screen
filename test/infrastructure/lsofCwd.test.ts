import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RunFile } from '../../src/infrastructure/exec/runFile';
import { LsofCwdResolver, parseLsofCwd } from '../../src/infrastructure/process/lsofCwd';

const hasLsof = spawnSync('lsof', ['-v']).error === undefined;

describe('parseLsofCwd', () => {
  it('pairs p and n lines, ignoring the f field', () => {
    expect(parseLsofCwd('p10\nfcwd\nn/a/b\np11\nfcwd\nn/c d\n')).toEqual(new Map([[10, '/a/b'], [11, '/c d']]));
  });

  it('ignores garbage and names without a pid', () => {
    expect(parseLsofCwd('n/orphan\npx\nn/nope\n').size).toBe(0);
  });
});

describe('LsofCwdResolver', () => {
  it('accepts a non-zero exit when stdout has data and omits missing pids', async () => {
    const run: RunFile = () => Promise.resolve({ code: 1, stdout: 'p10\nn/a\n', stderr: '' });
    expect(await new LsofCwdResolver(run).cwdOf([10, 11])).toEqual(new Map([[10, '/a']]));
  });

  it('returns empty on failure without data and makes no call for no pids', async () => {
    let calls = 0;
    const run: RunFile = () => { calls++; return Promise.resolve({ code: 1, stdout: '', stderr: 'x' }); };
    expect((await new LsofCwdResolver(run).cwdOf([1])).size).toBe(0);
    await new LsofCwdResolver(run).cwdOf([]);
    expect(calls).toBe(1);
  });

  it.skipIf(!hasLsof)('runs the real lsof', async () => {
    const map = await new LsofCwdResolver().cwdOf([process.pid]);
    expect(map.get(process.pid)).toBe(realpathSync(process.cwd()));
  });
});
