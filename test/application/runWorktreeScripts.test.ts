import { describe, expect, it } from 'vitest';
import { RunWorktreeScripts } from '../../src/application/useCases/runWorktreeScripts';
import { FakePaths, FakeScriptConfig, FakeScriptRunner, MemoryLogger } from '../helpers/fakes';

function setup(text: string | undefined, paths: Record<string, string> = {}) {
  const config = new FakeScriptConfig(text);
  const runner = new FakeScriptRunner();
  const logger = new MemoryLogger();
  return { config, runner, logger, useCase: new RunWorktreeScripts({ config, runner, paths: new FakePaths(paths), home: '/home/me', logger }) };
}
const request = { phase: 'setup' as const, repoPath: '/p/app', worktreePath: '/p/wt', branch: 'feat' };

describe('RunWorktreeScripts', () => {
  it('does nothing without a config file', async () => {
    const { runner, useCase } = setup(undefined);
    expect(await useCase.execute(request)).toEqual({ status: 'none' });
    expect(runner.runs).toEqual([]);
  });

  it('runs the default commands for a project without its own entry', async () => {
    const { runner, useCase } = setup(JSON.stringify({ default: { setup: ['npm ci', 'npm run build'] } }));
    expect(await useCase.execute(request)).toEqual({ status: 'ok', commands: 2 });
    expect(runner.runs[0]).toMatchObject({ title: 'Setup: feat', cwd: '/p/wt', commands: ['npm ci', 'npm run build'] });
  });

  it('prefers the project entry, matched through ~ and symlinks', async () => {
    const text = JSON.stringify({ default: { setup: ['d'] }, projects: { '~/code/app': { setup: ['mine'] } } });
    const { runner, useCase } = setup(text, { '/p/app': '/real/app', '/home/me/code/app': '/real/app' });
    await useCase.execute(request);
    expect(runner.runs[0]?.commands).toEqual(['mine']);
  });

  it('does not run another project\'s commands', async () => {
    const { runner, useCase } = setup(JSON.stringify({ projects: { '/p/other': { setup: ['x'] } } }));
    expect(await useCase.execute(request)).toEqual({ status: 'none' });
    expect(runner.runs).toEqual([]);
  });

  it('reports a non-zero exit, a stopped run and a runner error as failures', async () => {
    const { runner, useCase } = setup(JSON.stringify({ default: { setup: ['x'] } }));
    runner.result = { exitCode: 2 };
    expect(await useCase.execute(request)).toEqual({ status: 'failed', reason: 'it exited with code 2' });
    runner.result = { exitCode: undefined };
    expect(await useCase.execute(request)).toEqual({ status: 'failed', reason: 'it was stopped before finishing' });
    runner.error = new Error('no task support');
    expect(await useCase.execute(request)).toEqual({ status: 'failed', reason: 'no task support' });
  });

  it('reports an invalid or unreadable file with its location', async () => {
    const bad = setup('{ nope');
    const invalid = await bad.useCase.execute(request);
    expect(invalid.status === 'invalidConfig' && invalid.message).toContain('/cfg/scripts.json');
    expect(bad.runner.runs).toEqual([]);

    const unreadable = setup(undefined);
    unreadable.config.readError = new Error('EACCES');
    const outcome = await unreadable.useCase.execute(request);
    expect(outcome.status === 'invalidConfig' && outcome.message).toContain('EACCES');
  });

  it('counts the commands of a phase, and 0 for a broken file', async () => {
    expect(await setup(JSON.stringify({ default: { teardown: ['a', 'b'] } })).useCase.count('teardown', '/p/app')).toBe(2);
    expect(await setup('{ nope').useCase.count('teardown', '/p/app')).toBe(0);
  });

  it('resolves closeTerminalsOnRemove by project, default, ~ and symlinks', async () => {
    expect(await setup(JSON.stringify({ default: { closeTerminalsOnRemove: false } })).useCase.closeTerminalsOnRemove('/p/app')).toBe(false);
    expect(await setup(JSON.stringify({ default: { closeTerminalsOnRemove: true }, projects: { '/p/app': { closeTerminalsOnRemove: false } } })).useCase.closeTerminalsOnRemove('/p/app')).toBe(false);
    const linked = setup(
      JSON.stringify({ default: { closeTerminalsOnRemove: true }, projects: { '~/code/app': { closeTerminalsOnRemove: false } } }),
      { '/p/app': '/real/app', '/home/me/code/app': '/real/app' },
    );
    expect(await linked.useCase.closeTerminalsOnRemove('/p/app')).toBe(false);
  });

  it('defaults closeTerminalsOnRemove to true when the file is missing, invalid or unreadable', async () => {
    expect(await setup(undefined).useCase.closeTerminalsOnRemove('/p/app')).toBe(true);
    expect(await setup('{ nope').useCase.closeTerminalsOnRemove('/p/app')).toBe(true);
    const unreadable = setup(undefined);
    unreadable.config.readError = new Error('EACCES');
    expect(await unreadable.useCase.closeTerminalsOnRemove('/p/app')).toBe(true);
  });

  it('omits BRANCH for a detached worktree', async () => {
    const { runner, useCase } = setup(JSON.stringify({ default: { setup: ['x'] } }));
    await useCase.execute({ phase: 'setup', repoPath: '/p/app', worktreePath: '/p/wt' });
    expect(runner.runs[0]).toMatchObject({ title: 'Setup: /p/wt', env: { WORKTREE_PATH: '/p/wt', PRIMARY_PATH: '/p/app' } });
    expect(runner.runs[0]?.env.BRANCH).toBeUndefined();
  });
});
