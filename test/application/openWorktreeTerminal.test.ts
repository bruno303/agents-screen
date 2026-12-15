import { describe, expect, it } from 'vitest';
import { PrunableWorktreeError } from '../../src/application/errors';
import { OpenWorktreeTerminal } from '../../src/application/useCases/openWorktreeTerminal';
import { FakeSettings, FakeTerminals, wt } from '../helpers/fakes';

const project = { path: '/r/app', realPath: '/r/app', source: 'registry' as const };

describe('OpenWorktreeTerminal', () => {
  it('opens a terminal named after project and worktree in the configured location', () => {
    const terminals = new FakeTerminals();
    const settings = new FakeSettings();
    settings.location = 'editor';
    new OpenWorktreeTerminal({ terminals, settings }).execute({ project, worktree: wt('/r/app-feat', { branch: 'feat' }) });
    expect(terminals.opened).toEqual([{ name: 'app · feat', cwd: '/r/app-feat', location: 'editor' }]);
  });

  it('refuses a prunable worktree', () => {
    const terminals = new FakeTerminals();
    const uc = new OpenWorktreeTerminal({ terminals, settings: new FakeSettings() });
    expect(() => uc.execute({ project, worktree: wt('/gone', { prunable: true }) })).toThrow(PrunableWorktreeError);
    expect(terminals.opened).toEqual([]);
  });
});
