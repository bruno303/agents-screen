import { describe, expect, it } from 'vitest';
import { CreateWorktree, InvalidBranchNameError } from '../../src/application/useCases/createWorktree';
import { FakeGit, FakeWriter } from '../helpers/fakes';

function setup() {
  const git = new FakeGit();
  const writer = new FakeWriter();
  return { git, writer, useCase: new CreateWorktree({ git, writer }) };
}

describe('CreateWorktree', () => {
  it('creates the worktree and returns its path', async () => {
    const { writer, useCase } = setup();
    const path = await useCase.execute({ repoPath: '/p/app', branch: 'feat/x', base: 'origin/main' });
    expect(path).toBe('/p/app.worktrees/feat-x');
    expect(writer.created).toEqual([{ repoPath: '/p/app', branch: 'feat/x', base: 'origin/main' }]);
  });

  it('rejects an invalid branch name with the validator message and never calls the writer', async () => {
    const { git, writer, useCase } = setup();
    git.invalidNames.set('bad name', 'Branch already exists');
    const failure = await useCase.execute({ repoPath: '/p/app', branch: 'bad name', base: 'main' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(InvalidBranchNameError);
    expect((failure as Error).message).toBe('Branch already exists');
    expect(writer.created).toEqual([]);
  });

  it('surfaces a writer failure unchanged', async () => {
    const { writer, useCase } = setup();
    writer.error = new Error('A worktree already exists at that location');
    await expect(useCase.execute({ repoPath: '/p/app', branch: 'x', base: 'main' })).rejects.toThrow('A worktree already exists');
  });
});
