import { describe, expect, it } from 'vitest';
import { RemovalPolicy } from '../../src/application/useCases/removalPolicy';
import { FakePaths, FakeScriptConfig } from '../helpers/fakes';

function setup(text: string | undefined, paths: Record<string, string> = {}) {
  const config = new FakeScriptConfig(text);
  return { config, useCase: new RemovalPolicy({ config, paths: new FakePaths(paths), home: '/home/me' }) };
}

describe('RemovalPolicy', () => {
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
});
