import { describe, expect, it } from 'vitest';
import { PrunableWorktreeError } from '../../src/application/errors';
import { OpenWorktreeTerminal } from '../../src/application/useCases/openWorktreeTerminal';
import type { TerminalPolicy } from '../../src/application/useCases/terminalPolicy';
import { FakeSettings, FakeTerminals, wt } from '../helpers/fakes';

const project = { path: '/r/app', realPath: '/r/app', source: 'registry' as const };

function policyReturning(value: boolean) {
  const calls: string[] = [];
  const policy: Pick<TerminalPolicy, 'maximizePanelOnOpen'> = {
    maximizePanelOnOpen(repoPath: string) { calls.push(repoPath); return Promise.resolve(value); },
  };
  return { policy, calls };
}

describe('OpenWorktreeTerminal', () => {
  it('opens a terminal named after project and worktree in the configured location', async () => {
    const terminals = new FakeTerminals();
    const settings = new FakeSettings();
    settings.location = 'editor';
    await new OpenWorktreeTerminal({ terminals, settings, policy: policyReturning(false).policy })
      .execute({ project, worktree: wt('/r/app-feat', { branch: 'feat' }) });
    expect(terminals.opened).toEqual([{ name: 'app · feat', cwd: '/r/app-feat', location: 'editor', maximizePanel: false }]);
  });

  it('passes maximizePanel true for the panel when the policy says so', async () => {
    const terminals = new FakeTerminals();
    const { policy, calls } = policyReturning(true);
    await new OpenWorktreeTerminal({ terminals, settings: new FakeSettings(), policy }).execute({ project, worktree: wt('/r/app-feat') });
    expect(calls).toEqual(['/r/app']);
    expect(terminals.opened).toEqual([expect.objectContaining({ location: 'panel', maximizePanel: true })]);
  });

  it('passes maximizePanel false for the panel when the policy says so', async () => {
    const terminals = new FakeTerminals();
    const { policy, calls } = policyReturning(false);
    await new OpenWorktreeTerminal({ terminals, settings: new FakeSettings(), policy }).execute({ project, worktree: wt('/r/app-feat') });
    expect(calls).toEqual(['/r/app']);
    expect(terminals.opened).toEqual([expect.objectContaining({ location: 'panel', maximizePanel: false })]);
  });

  it('never maximizes or consults the policy for the editor', async () => {
    const terminals = new FakeTerminals();
    const settings = new FakeSettings();
    settings.location = 'editor';
    const { policy, calls } = policyReturning(true);
    await new OpenWorktreeTerminal({ terminals, settings, policy }).execute({ project, worktree: wt('/r/app-feat') });
    expect(calls).toEqual([]);
    expect(terminals.opened).toEqual([expect.objectContaining({ location: 'editor', maximizePanel: false })]);
  });

  it('refuses a prunable worktree', async () => {
    const terminals = new FakeTerminals();
    const { policy, calls } = policyReturning(true);
    const uc = new OpenWorktreeTerminal({ terminals, settings: new FakeSettings(), policy });
    await expect(uc.execute({ project, worktree: wt('/gone', { prunable: true }) })).rejects.toThrow(PrunableWorktreeError);
    expect(terminals.opened).toEqual([]);
    expect(calls).toEqual([]);
  });
});
