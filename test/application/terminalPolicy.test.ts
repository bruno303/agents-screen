import { describe, expect, it } from 'vitest';
import { TerminalPolicy } from '../../src/application/useCases/terminalPolicy';
import { FakePaths, FakeScriptConfig } from '../helpers/fakes';

function setup(text: string | undefined, paths: Record<string, string> = {}) {
  const config = new FakeScriptConfig(text);
  return { config, useCase: new TerminalPolicy({ config, paths: new FakePaths(paths), home: '/home/me' }) };
}

describe('TerminalPolicy', () => {
  it('defaults maximizePanelOnOpen to false without configuration', async () => {
    expect(await setup(JSON.stringify({})).useCase.maximizePanelOnOpen('/p/app')).toBe(false);
  });

  it('reads maximizePanelOnOpen from the default entry', async () => {
    expect(await setup(JSON.stringify({ default: { maximizePanelOnOpen: true } })).useCase.maximizePanelOnOpen('/p/app')).toBe(true);
  });

  it('lets a project override the default in both directions', async () => {
    const off = JSON.stringify({ default: { maximizePanelOnOpen: true }, projects: { '/p/app': { maximizePanelOnOpen: false } } });
    expect(await setup(off).useCase.maximizePanelOnOpen('/p/app')).toBe(false);
    const on = JSON.stringify({ default: { maximizePanelOnOpen: false }, projects: { '/p/app': { maximizePanelOnOpen: true } } });
    expect(await setup(on).useCase.maximizePanelOnOpen('/p/app')).toBe(true);
  });

  it('defaults maximizePanelOnOpen to false when the file is missing, invalid or unreadable', async () => {
    expect(await setup(undefined).useCase.maximizePanelOnOpen('/p/app')).toBe(false);
    expect(await setup('{ nope').useCase.maximizePanelOnOpen('/p/app')).toBe(false);
    const unreadable = setup(undefined);
    unreadable.config.readError = new Error('EACCES');
    expect(await unreadable.useCase.maximizePanelOnOpen('/p/app')).toBe(false);
  });
});
