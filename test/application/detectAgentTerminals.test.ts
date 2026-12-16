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
  it('does not take a snapshot when no terminal has a shell pid', async () => {
    const { uc, processes } = setup({ terminals: [{ id: 't1', name: 'bash' }] });
    expect((await uc.execute()).detected).toEqual([]);
    expect(processes.calls).toBe(0);
  });

  it('does nothing without terminals', async () => {
    const { uc, processes } = setup({ terminals: [] });
    expect((await uc.execute()).detected).toEqual([]);
    expect(processes.calls).toBe(0);
  });

  it('skips terminals without a pid but handles others', async () => {
    const { uc } = setup({
      terminals: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b', shellPid: 10 }],
      processes: [p(10, 1, 'bash'), p(11, 10, 'claude')],
      cwds: [[11, '/w']],
    });
    const { detected } = await uc.execute();
    expect(detected).toEqual([
      { terminalId: 'b', terminalName: 'b', agentId: 'claude', agentLabel: 'Claude Code', pid: 11, cwd: '/w', cwdSource: 'process' },
    ]);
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
    expect('cwd' in detected[2]).toBe(false);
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
    expect(trace.terminals[0].descendantCount).toBe(3);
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
    expect(trace.terminals[0].matches[0].args).toContain('--token ***');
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
    cpu.cpuSecondsOf = async () => { throw new Error('boom'); };
    const { uc } = setup({
      terminals: [{ id: 't', name: 't', shellPid: 10 }],
      processes: [p(10, 1, 'bash'), p(11, 10, 'claude')],
      cwds: [[11, '/w']],
      cpu,
    });
    expect((await uc.execute()).detected).toHaveLength(1);
  });
});
