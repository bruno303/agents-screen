import { describe, expect, it } from 'vitest';
import { SidebarService } from '../../src/application/sidebarService';
import { DetectAgentTerminals } from '../../src/application/useCases/detectAgentTerminals';
import {
  FakeCpuTimeReader, FakeCwdResolver, FakeGit, FakePaths, FakeProcessSnapshot, FakeSettings, FakeStore, FakeTerminalGateway, FakeWorkspace, MemoryLogger, wt,
} from '../helpers/fakes';

function setup() {
  const git = new FakeGit();
  git.repos.set('/r/app', [wt('/r/app', { isPrimary: true }), wt('/r/app/nested', { branch: 'nested' })]);
  const terminals = new FakeTerminalGateway([{ id: 'terminal-1', name: 'zsh', shellPid: 100 }]);
  const processes = new FakeProcessSnapshot([
    { pid: 100, ppid: 1, comm: 'zsh', args: 'zsh' },
    { pid: 101, ppid: 100, comm: 'claude', args: 'claude' },
  ]);
  const cwds = new FakeCwdResolver(new Map([[101, '/r/app/nested/src']]));
  const logger = new MemoryLogger();
  const paths = new FakePaths();
  const detect = new DetectAgentTerminals({ terminals, processes, cwds, cpu: new FakeCpuTimeReader(), paths, settings: new FakeSettings(), logger });
  const service = new SidebarService({ store: new FakeStore(['/r/app']), workspace: new FakeWorkspace(), git, paths, logger, detect });
  let changes = 0;
  service.onDidChange(() => { changes++; });
  return { service, terminals, processes, cwds, logger, changes: () => changes };
}

function primaryAndNested(model: ReturnType<SidebarService['current']>) {
  const project = model.projects[0];
  if (project === undefined) throw new Error('expected a project');
  const [primary, nested] = project.worktrees;
  if (primary === undefined || nested === undefined) throw new Error('expected two worktrees');
  return { primary, nested };
}

describe('SidebarService agents', () => {
  it('assigns an agent to the deepest worktree containing its cwd', async () => {
    const { service } = setup();
    await service.refreshWorktrees();
    await service.refreshAgents();
    const model = service.current();
    expect(model.agentCount).toBe(1);
    const { primary, nested } = primaryAndNested(model);
    expect(primary.agents).toEqual([]);
    expect(nested.agents.map((a) => a.agentId)).toEqual(['claude']);
  });

  it('drops an agent outside every worktree and leaves it out of the badge count', async () => {
    const { service, cwds } = setup();
    cwds.cwds.set(101, '/elsewhere');
    await service.refreshWorktrees();
    await service.refreshAgents();
    const { primary, nested } = primaryAndNested(service.current());
    expect(primary.agents).toEqual([]);
    expect(nested.agents).toEqual([]);
    expect(service.current().agentCount).toBe(0);
  });

  it('keeps agents found before the first worktree load', async () => {
    const { service } = setup();
    await service.refreshAgents();
    expect(service.current().agentCount).toBe(0);
    await service.refreshWorktrees();
    expect(service.current().agentCount).toBe(1);
  });

  it('lists a non-agent terminal in its worktree without counting it', async () => {
    const { service, terminals, processes, cwds } = setup();
    terminals.terminals.push({ id: 'terminal-2', name: 'npm', shellPid: 200 });
    processes.processes.push({ pid: 200, ppid: 1, comm: 'zsh', args: 'zsh' });
    cwds.cwds.set(200, '/r/app/nested/src');
    await service.refreshWorktrees();
    await service.refreshAgents();
    const { primary, nested } = primaryAndNested(service.current());
    expect(primary.terminals).toEqual([]);
    expect(nested.terminals.map((t) => [t.terminalId, t.cwd, t.cwdSource])).toEqual([['terminal-2', '/r/app/nested/src', 'process']]);
    expect(nested.agents.map((a) => a.terminalId)).toEqual(['terminal-1']);
    expect(service.current().agentCount).toBe(1);
  });

  it('keeps the last good generic terminals when detection fails', async () => {
    const { service, terminals, processes, cwds } = setup();
    terminals.terminals.push({ id: 'terminal-2', name: 'npm', shellPid: 200 });
    processes.processes.push({ pid: 200, ppid: 1, comm: 'zsh', args: 'zsh' });
    cwds.cwds.set(200, '/r/app/nested/src');
    await service.refreshWorktrees();
    await service.refreshAgents();
    processes.error = new Error('ps timed out');
    await service.refreshAgents();
    expect(primaryAndNested(service.current()).nested.terminals.map((t) => t.terminalId)).toEqual(['terminal-2']);
    expect(service.current().agentCount).toBe(1);
  });

  it('keeps the last good agent list when detection fails', async () => {
    const { service, processes, logger, changes } = setup();
    await service.refreshWorktrees();
    await service.refreshAgents();
    const before = changes();
    processes.error = new Error('ps timed out');
    await service.refreshAgents();
    expect(service.current().agentCount).toBe(1);
    expect(changes()).toBe(before);
    expect(logger.errors.some((e) => e.includes('ps timed out'))).toBe(true);
    expect(service.lastTrace()).toBeDefined();
  });

  it('fires a change only when the model differs', async () => {
    const { service, terminals, processes, changes } = setup();
    await service.refreshWorktrees();
    await service.refreshAgents();
    const after = changes();
    await service.refreshAgents();
    expect(changes()).toBe(after);

    processes.processes = processes.processes.filter((p) => p.pid !== 101);
    await service.refreshAgents();
    expect(changes()).toBe(after + 1);
    expect(service.current().agentCount).toBe(0);
    expect(terminals.focused).toEqual([]);
  });

  it('coalesces overlapping agent refreshes into one trailing run', async () => {
    const { service, processes } = setup();
    await service.refreshWorktrees();
    const runs = [service.refreshAgents(), service.refreshAgents(), service.refreshAgents()];
    await Promise.all(runs);
    expect(processes.calls).toBe(2);
  });

  it('exposes the last trace', async () => {
    const { service } = setup();
    expect(service.lastTrace()).toBeUndefined();
    await service.refreshAgents();
    expect(service.lastTrace()?.terminals[0]?.matches[0]?.agentId).toBe('claude');
  });

  it('ignores refreshAgents when no detector is configured', async () => {
    const logger = new MemoryLogger();
    const service = new SidebarService({ store: new FakeStore(), workspace: new FakeWorkspace(), git: new FakeGit(), paths: new FakePaths(), logger });
    await service.refreshAgents();
    expect(service.current().agentCount).toBe(0);
  });
});
