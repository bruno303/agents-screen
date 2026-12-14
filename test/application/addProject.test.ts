import { describe, expect, it } from 'vitest';
import { NotAGitRepositoryError } from '../../src/application/errors';
import { AddProject } from '../../src/application/useCases/addProject';
import { FakeGit, FakePaths, FakeStore, wt } from '../helpers/fakes';

function setup(stored: string[] = [], links: Record<string, string> = {}) {
  const git = new FakeGit();
  const store = new FakeStore(stored);
  const paths = new FakePaths(links);
  return { git, store, uc: new AddProject({ git, store, paths }) };
}

describe('AddProject', () => {
  it('adds the repo root when a subfolder is picked', async () => {
    const { git, store, uc } = setup();
    git.repos.set('/r/app/src', [wt('/r/app', { isPrimary: true })]);
    expect(await uc.execute('/r/app/src')).toEqual({ projectPath: '/r/app', added: true });
    expect(store.paths).toEqual(['/r/app']);
  });

  it('adds the primary when a linked worktree is picked', async () => {
    const { git, store, uc } = setup();
    git.repos.set('/r/app-feat', [wt('/r/app', { isPrimary: true }), wt('/r/app-feat')]);
    const res = await uc.execute('/r/app-feat');
    expect(res.projectPath).toBe('/r/app');
    expect(store.paths).toEqual(['/r/app']);
  });

  it('is a no-op for a duplicate reached through a symlink', async () => {
    const { git, store, uc } = setup(['/link/app'], { '/link/app': '/r/app' });
    git.repos.set('/r/app', [wt('/r/app', { isPrimary: true })]);
    expect(await uc.execute('/r/app')).toEqual({ projectPath: '/r/app', added: false });
    expect(store.paths).toEqual(['/link/app']);
  });

  it('rejects a folder that is not a repository', async () => {
    const { store, uc } = setup();
    await expect(uc.execute('/tmp/x')).rejects.toBeInstanceOf(NotAGitRepositoryError);
    expect(store.paths).toEqual([]);
  });
});
