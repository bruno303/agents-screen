import { describe, expect, it } from 'vitest';
import { DetectAgentTerminals } from '../../src/application/useCases/detectAgentTerminals';
import type { ProcessInfo } from '../../src/domain/processes';
import { FakeCpuTimeReader, FakeCwdResolver, FakePaths, FakeProcessSnapshot, FakeSettings, FakeTerminalGateway, MemoryLogger } from '../helpers/fakes';

const p = (pid: number, ppid: number, comm: string, args = comm): ProcessInfo => ({ pid, ppid, comm, args });

function setup(opts: {
  terminals: ConstructorParameters<typeof FakeTerminalGateway>[0];
  processes?: ProcessInfo[];
  cwds?: [number, string][];
  cpu?: FakeCpuTimeReader;
  paths?: Record<string, string>;
}) {
  const terminals = new FakeTerminalGateway(opts.terminals);
  const processes = new FakeProcessSnapshot(opts.processes ?? []);
  const cwds = new FakeCwdResolver(new Map(opts.cwds ?? []));
  const uc = new DetectAgentTerminals({
    terminals, processes, cwds, cpu: opts.cpu ?? new FakeCpuTimeReader(), paths: new FakePaths(opts.paths), settings: new FakeSettings(), logger: new MemoryLogger(),
  });
  return { uc, processes, cwds };
}

describe('DetectAgentTerminals', () => {
  it('lists terminals without a shell pid as others without running ps', async () => {
    const cwds = new FakeCwdResolver();
    const processes = new FakeProcessSnapshot([]);
    const uc = new DetectAgentTerminals({
      terminals: new FakeTerminalGateway([{ id: 't1', name: 'bash', creationCwd: '/cr' }]),
      processes, cwds, cpu: new FakeCpuTimeReader(), paths: new FakePaths(), settings: new FakeSettings(), logger: new MemoryLogger(),
    });
    const { detected, others } = await uc.execute();
    expect(detected).toEqual([]);
    expect(others).toEqual([{ terminalId: 't1', terminalName: 'bash', cwd: '/cr', cwdSource: 'creation-options' }]);
    expect(processes.calls).toBe(0);
    expect(cwds.calls).toEqual([]);
  });

  it('does nothing without terminals', async () => {
    const { uc, processes } = setup({ terminals: [] });
    const result = await uc.execute();
    expect(result.detected).toEqual([]);
    expect(result.others).toEqual([]);
    expect(processes.calls).toBe(0);
  });

  it('handles terminals without a pid next to others', async () => {
    const { uc } = setup({
      terminals: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b', shellPid: 10 }],
      processes: [p(10, 1, 'bash'), p(11, 10, 'claude')],
      cwds: [[11, '/w']],
    });
    const { detected, others } = await uc.execute();
    expect(detected).toEqual([
      { terminalId: 'b', terminalName: 'b', agentId: 'claude', agentLabel: 'Claude Code', pid: 11, cwd: '/w', cwdSource: 'process' },
    ]);
    expect(others).toEqual([{ terminalId: 'a', terminalName: 'a', cwdSource: 'none' }]);
  });

  it('resolves generic terminal cwd by shell pid in the same lookup as the agents', async () => {
    const { uc, cwds } = setup({
      terminals: [{ id: 'agent', name: 'agent', shellPid: 10 }, { id: 'shell', name: 'shell', shellPid: 20 }],
      processes: [p(10, 1, 'zsh'), p(11, 10, 'claude'), p(20, 1, 'zsh')],
      cwds: [[11, '/w/agent'], [20, '/w/shell']],
    });
    const { detected, others } = await uc.execute();
    expect(cwds.calls).toEqual([[11, 10, 20]]);
    expect(detected.map((d) => [d.terminalId, d.cwd])).toEqual([['agent', '/w/agent']]);
    expect(others).toEqual([{ terminalId: 'shell', terminalName: 'shell', cwd: '/w/shell', cwdSource: 'process' }]);
  });

  it('a terminal with an agent is never also listed as other', async () => {
    const { uc } = setup({
      terminals: [{ id: 'a', name: 'a', shellPid: 10 }, { id: 'b', name: 'b', shellPid: 20 }],
      processes: [p(10, 1, 'zsh'), p(11, 10, 'claude'), p(20, 1, 'zsh')],
      cwds: [[11, '/w']],
    });
    const { detected, others } = await uc.execute();
    expect(detected.map((d) => d.terminalId)).toEqual(['a']);
    expect(others.map((o) => o.terminalId)).toEqual(['b']);
  });

  it('falls back to shell integration and creation options for generic terminals when cwd lookup fails', async () => {
    const cwds = new FakeCwdResolver();
    cwds.cwdOf = () => Promise.reject(new Error('lsof failed'));
    const logger = new MemoryLogger();
    const uc = new DetectAgentTerminals({
      terminals: new FakeTerminalGateway([
        { id: 'si', name: 'si', shellPid: 10, shellIntegrationCwd: '/si' },
        { id: 'cr', name: 'cr', shellPid: 20, creationCwd: '/cr' },
      ]),
      processes: new FakeProcessSnapshot([p(10, 1, 'zsh'), p(20, 1, 'zsh')]),
      cwds, cpu: new FakeCpuTimeReader(), paths: new FakePaths({ '/si': '/real/si' }), settings: new FakeSettings(), logger,
    });
    const { others } = await uc.execute();
    expect(others).toEqual([
      { terminalId: 'si', terminalName: 'si', cwd: '/real/si', cwdSource: 'shell-integration' },
      { terminalId: 'cr', terminalName: 'cr', cwd: '/cr', cwdSource: 'creation-options' },
    ]);
    expect(logger.warns.some((w) => w.includes('lsof failed'))).toBe(true);
  });

  it('fills the trace cwd for generic terminals', async () => {
    const { uc } = setup({
      terminals: [{ id: 'shell', name: 'shell', shellPid: 20 }],
      processes: [p(20, 1, 'zsh')],
      cwds: [[20, '/w/shell']],
    });
    const { trace } = await uc.execute();
    expect(trace.terminals[0]).toMatchObject({ id: 'shell', cwd: '/w/shell', cwdSource: 'process', matches: [] });
  });

  it('does not run cpu lookups when there are no agents', async () => {
    const cpu = new FakeCpuTimeReader();
    let lookups = 0;
    cpu.cpuSecondsOf = () => { lookups++; return Promise.resolve(new Map<number, number>()); };
    const uc = new DetectAgentTerminals({
      terminals: new FakeTerminalGateway([{ id: 'a', name: 'a', shellPid: 10 }]),
      processes: new FakeProcessSnapshot([p(10, 1, 'zsh')]),
      cwds: new FakeCwdResolver(), cpu, paths: new FakePaths(), settings: new FakeSettings(), logger: new MemoryLogger(),
    });
    await uc.execute();
    expect(lookups).toBe(0);
  });

  it('falls back from process cwd to shell integration, creation options, then none', async () => {
    const { uc, cwds } = setup({
      terminals: [
        { id: 't1', name: 't1', shellPid: 10, shellIntegrationCwd: '/si', creationCwd: '/cr' },
        { id: 't2', name: 't2', shellPid: 20, creationCwd: '/cr2' },
        { id: 't3', name: 't3', shellPid: 30 },
        { id: 't4', name: 't4', shellPid: 40, shellIntegrationCwd: '/si4' },
      ],
      processes: [
        p(10, 1, 'bash'), p(11, 10, 'claude'),
        p(20, 1, 'bash'), p(21, 20, 'claude'),
        p(30, 1, 'bash'), p(31, 30, 'claude'),
        p(40, 1, 'bash'), p(41, 40, 'claude'),
      ],
      cwds: [[41, '/proc41']],
      paths: { '/si': '/real/si', '/cr2': '/real/cr2' },
    });
    const { detected } = await uc.execute();
    expect(cwds.calls).toHaveLength(1);
    expect(detected.map((d) => [d.terminalId, d.cwd, d.cwdSource])).toEqual([
      ['t1', '/real/si', 'shell-integration'],
      ['t2', '/real/cr2', 'creation-options'],
      ['t3', undefined, 'none'],
      ['t4', '/proc41', 'process'],
    ]);
    const third = detected[2];
    if (third === undefined) throw new Error('expected a third detected terminal');
    expect('cwd' in third).toBe(false);
  });

  it('reports one entry per terminal and agent across terminals', async () => {
    const { uc } = setup({
      terminals: [{ id: 'a', name: 'a', shellPid: 10 }, { id: 'b', name: 'b', shellPid: 20 }],
      processes: [p(10, 1, 'zsh'), p(11, 10, 'claude'), p(12, 10, 'opencode'), p(20, 1, 'zsh'), p(21, 20, 'opencode')],
      cwds: [[11, '/x'], [12, '/x'], [21, '/y']],
    });
    const { detected, trace } = await uc.execute();
    expect(detected.map((d) => `${d.terminalId}:${d.agentId}`)).toEqual(['a:claude', 'a:opencode', 'b:opencode']);
    expect(trace.processCount).toBe(5);
    expect(trace.terminals[0]?.descendantCount).toBe(3);
  });

  it('propagates snapshot errors', async () => {
    const { uc, processes } = setup({ terminals: [{ id: 'a', name: 'a', shellPid: 10 }] });
    processes.error = new Error('ps failed');
    await expect(uc.execute()).rejects.toThrow('ps failed');
  });

  it('never puts unredacted secrets in the trace', async () => {
    const { uc } = setup({
      terminals: [{ id: 'a', name: 'a', shellPid: 10 }],
      processes: [p(10, 1, 'bash'), p(11, 10, 'claude', 'claude --token hunter2 --key=abc sk-ABCDEFGHIJKL123')],
    });
    const { trace } = await uc.execute();
    const text = JSON.stringify(trace);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('abc ');
    expect(text).not.toContain('ABCDEFGHIJKL123');
    expect(trace.terminals[0]?.matches[0]?.args).toContain('--token ***');
  });
  it('reports activity from CPU time of the agent and its children across polls', async () => {
    const cpu = new FakeCpuTimeReader(new Map([[11, 1], [12, 1]]));
    const { uc } = setup({
      terminals: [{ id: 't', name: 't', shellPid: 10 }],
      processes: [p(10, 1, 'bash'), p(11, 10, 'claude'), p(12, 11, 'node')],
      cwds: [[11, '/w']],
      cpu,
    });
    expect((await uc.execute()).detected[0]?.activity).toBeUndefined();
    await new Promise((r) => setTimeout(r, 1100));
    cpu.seconds = new Map([[11, 1], [12, 2]]);
    expect((await uc.execute()).detected[0]?.activity).toBe('working');
  });

  it('still detects agents when the CPU lookup fails', async () => {
    const cpu = new FakeCpuTimeReader();
    cpu.cpuSecondsOf = () => Promise.reject(new Error('boom'));
    const { uc } = setup({
      terminals: [{ id: 't', name: 't', shellPid: 10 }],
      processes: [p(10, 1, 'bash'), p(11, 10, 'claude')],
      cwds: [[11, '/w']],
      cpu,
    });
    expect((await uc.execute()).detected).toHaveLength(1);
  });
  it('reports the shell cwd of an agent that runs elsewhere', async () => {
    const { uc } = setup({
      terminals: [{ id: 't', name: 't', shellPid: 10 }],
      processes: [p(10, 1, 'bash'), p(11, 10, 'claude')],
      cwds: [[10, '/w'], [11, '/tmp']],
    });
    expect((await uc.execute()).detected[0]).toMatchObject({ cwd: '/tmp', shellCwd: '/w' });
  });

  it('reuses the last known cwds when a later lookup fails', async () => {
    const { uc, cwds } = setup({
      terminals: [{ id: 'a', name: 'a', shellPid: 10 }, { id: 'b', name: 'b', shellPid: 20 }],
      processes: [p(10, 1, 'bash'), p(11, 10, 'claude'), p(20, 1, 'bash')],
      cwds: [[10, '/s'], [11, '/w'], [20, '/g']],
    });
    await uc.execute();
    cwds.cwdOf = () => Promise.reject(new Error('lsof timed out'));
    const { detected, others } = await uc.execute();
    expect(detected[0]?.cwd).toBe('/w');
    expect(others[0]?.cwd).toBe('/g');
  });
});
