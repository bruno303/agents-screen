import { describe, expect, it } from 'vitest';
import { GitCommandError } from '../../src/application/errors';
import { SidebarService } from '../../src/application/sidebarService';
import { FakeGit, FakePaths, FakeStore, FakeWorkspace, MemoryLogger, wt } from '../helpers/fakes';

function setup(registry: string[] = [], folders: string[] = []) {
  const git = new FakeGit();
  const store = new FakeStore(registry);
  const workspace = new FakeWorkspace(folders);
  const logger = new MemoryLogger();
  const service = new SidebarService({ store, workspace, git, paths: new FakePaths(), logger });
  return { git, store, workspace, logger, service };
}
const repo = (p: string, ...linked: string[]) => [
  wt(p, { isPrimary: true }),
  ...linked.map((l) => {
    const branch = l.split('/').pop();
    if (branch === undefined) throw new Error(`expected a branch name in ${l}`);
    return wt(l, { branch });
  }),
];

describe('SidebarService', () => {
  it('merges registry and workspace projects and dedupes by primary', async () => {
    const { git, service } = setup(['/r/a'], ['/r/a', '/r/b']);
    git.repos.set('/r/a', repo('/r/a'));
    git.repos.set('/r/b', repo('/r/b'));
    await service.refreshWorktrees();
    expect(service.current().projects.map((p) => [p.project.path, p.project.source])).toEqual([['/r/a', 'registry'], ['/r/b', 'workspace']]);
    expect(service.hasProjects()).toBe(true);
  });

  it('collapses a workspace folder that is a linked worktree of a registered repo', async () => {
    const { git, service } = setup(['/r/a'], ['/r/a-feat']);
    git.repos.set('/r/a', repo('/r/a', '/r/a-feat'));
    git.repos.set('/r/a-feat', repo('/r/a', '/r/a-feat'));
    await service.refreshWorktrees();
    const projects = service.current().projects;
    expect(projects).toHaveLength(1);
    expect(projects[0]?.project.source).toBe('registry');
  });

  it('isolates a failing project', async () => {
    const { git, service, logger } = setup(['/r/a', '/r/b']);
    git.repos.set('/r/a', repo('/r/a'));
    git.failures.set('/r/b', new GitCommandError('boom', 'stderr', 128));
    await service.refreshWorktrees();
    const [a, b] = service.current().projects;
    if (a === undefined || b === undefined) throw new Error('expected two projects');
    expect(a.error).toBeUndefined();
    expect(a.worktrees).toHaveLength(1);
    expect(b.error).toBe('boom');
    expect(logger.warns.length).toBe(1);
  });

  it('skips a non-repo workspace folder silently', async () => {
    const { service, logger } = setup([], ['/tmp/x']);
    await service.refreshWorktrees();
    expect(service.current().projects).toEqual([]);
    expect(service.hasProjects()).toBe(false);
    expect(logger.warns).toEqual([]);
  });

  it('turns a non-repo registry entry into an error node', async () => {
    const { service } = setup(['/gone']);
    await service.refreshWorktrees();
    expect(service.current().projects[0]?.error).toBe('Not a git repository');
  });

  it('fires a change event only when the model changes', async () => {
    const { git, service } = setup(['/r/a']);
    git.repos.set('/r/a', repo('/r/a'));
    let fired = 0;
    service.onDidChange(() => { fired++; });
    await service.refreshWorktrees();
    await service.refreshWorktrees();
    expect(fired).toBe(1);
    git.repos.set('/r/a', repo('/r/a', '/r/a-x'));
    await service.refreshWorktrees();
    expect(fired).toBe(2);
  });

  it('coalesces concurrent refreshes into one trailing run', async () => {
    const { git, service } = setup(['/r/a']);
    git.repos.set('/r/a', repo('/r/a'));
    let release!: () => void;
    git.gate = new Promise<void>((r) => { release = r; });
    const runs = [service.refreshWorktrees(), service.refreshWorktrees(), service.refreshWorktrees()];
    release();
    await Promise.all(runs);
    expect(git.calls).toHaveLength(2);
  });

  it('never exceeds 4 git calls in flight', async () => {
    const paths = Array.from({ length: 10 }, (_, i) => `/r/p${i}`);
    const { git, service } = setup(paths);
    for (const p of paths) git.repos.set(p, repo(p));
    git.delayMs = 5;
    await service.refreshWorktrees();
    expect(git.maxInFlight).toBe(4);
    expect(service.current().projects).toHaveLength(10);
  });

  it('logs unexpected errors instead of throwing', async () => {
    const { store, service, logger } = setup();
    store.list = () => Promise.reject(new Error('store down'));
    await expect(service.refreshWorktrees()).resolves.toBeUndefined();
    expect(logger.errors[0]).toContain('store down');
  });
});
