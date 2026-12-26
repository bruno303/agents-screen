import { describe, expect, it } from 'vitest';
import type { RunFile } from '../../src/infrastructure/exec/runFile';
import { parsePsComm, parsePsCommand, PsProcessSnapshotProvider } from '../../src/infrastructure/process/psSnapshot';

// Captured from the Linux dev host (procps).
const LINUX_COMM = [
  '  460121  459300 claude',
  ' 2324590       1 opencode',
  ' 2326770 2324590 opencode-pty',
  '',
].join('\n');
const LINUX_COMMAND = [
  '  460121 claude --plugin-dir /x/plugin --dangerously-skip-permissions',
  ' 2324590 /home/bruno/.opencode/bin/opencode serve --service',
  ' 2326770 opencode-pty daemon',
  '',
].join('\n');

// Hand-authored from the documented BSD ps format; not captured on a Mac.
const MAC_COMM = ['  501     1 /usr/libexec/launchd', '12345   501 /Users/me/.local/bin/claude', ''].join('\n');
const MAC_COMMAND = ['  501 /sbin/launchd', '12345 claude --resume', ''].join('\n');

const ok = (stdout: string) => ({ code: 0, stdout, stderr: '' });

describe('ps parsers', () => {
  it('parses comm rows keeping spaces in the name', () => {
    expect(parsePsComm(LINUX_COMM)).toEqual([
      { pid: 460121, ppid: 459300, comm: 'claude' },
      { pid: 2324590, ppid: 1, comm: 'opencode' },
      { pid: 2326770, ppid: 2324590, comm: 'opencode-pty' },
    ]);
    expect(parsePsComm('  1 0 Some App Name\n')[0]?.comm).toBe('Some App Name');
  });

  it('parses command rows by pid', () => {
    const map = parsePsCommand(LINUX_COMMAND);
    expect(map.get(2324590)).toBe('/home/bruno/.opencode/bin/opencode serve --service');
    expect(map.size).toBe(3);
  });

  it('skips lines that do not start with the expected integers', () => {
    expect(parsePsComm('garbage\n  x 1 y\n  1 z w\n  5\n')).toEqual([]);
    expect(parsePsCommand('garbage\n  x y\n').size).toBe(0);
  });
});

describe('PsProcessSnapshotProvider', () => {
  const runner = (comm: string, command: string): RunFile => (_f, args) =>
    Promise.resolve(ok(args.includes('pid=,ppid=,comm=') ? comm : command));

  it('joins the two outputs by pid', async () => {
    const list = await new PsProcessSnapshotProvider(runner(LINUX_COMM, LINUX_COMMAND)).snapshot();
    expect(list).toContainEqual({ pid: 460121, ppid: 459300, comm: 'claude', args: 'claude --plugin-dir /x/plugin --dangerously-skip-permissions' });
    expect(list).toHaveLength(3);
  });

  it('joins macOS style output', async () => {
    const list = await new PsProcessSnapshotProvider(runner(MAC_COMM, MAC_COMMAND)).snapshot();
    expect(list.find((p) => p.pid === 12345)).toEqual({ pid: 12345, ppid: 501, comm: '/Users/me/.local/bin/claude', args: 'claude --resume' });
  });

  it('falls back to comm when args are missing', async () => {
    const list = await new PsProcessSnapshotProvider(runner(LINUX_COMM, '')).snapshot();
    expect(list[0]?.args).toBe('claude');
  });

  it('uses portable flags and a timeout', async () => {
    const seen: { args: string[]; timeoutMs: number }[] = [];
    const run: RunFile = (_f, args, o) => { seen.push({ args, timeoutMs: o.timeoutMs }); return Promise.resolve(ok('')); };
    await new PsProcessSnapshotProvider(run).snapshot();
    expect(seen.map((s) => s.args.slice(0, 2))).toEqual([['-A', '-ww'], ['-A', '-ww']]);
    expect(seen.every((s) => s.timeoutMs === 5000)).toBe(true);
  });

  it('rejects when ps fails', async () => {
    const run: RunFile = () => Promise.resolve({ code: 1, stdout: '', stderr: 'boom' });
    await expect(new PsProcessSnapshotProvider(run).snapshot()).rejects.toThrow(/boom/);
  });
});
