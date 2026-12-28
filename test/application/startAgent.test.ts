import { describe, expect, it } from 'vitest';
import { AgentNotLaunchableError, PrunableWorktreeError } from '../../src/application/errors';
import { OpenWorktreeTerminal } from '../../src/application/useCases/openWorktreeTerminal';
import { StartAgent } from '../../src/application/useCases/startAgent';
import { FakeSettings, FakeTerminals, policyReturning, wt } from '../helpers/fakes';

const project = { path: '/r/app', realPath: '/r/app', source: 'registry' as const };

function settingsWithLaunchCommands() {
  const settings = new FakeSettings();
  settings.agentDefs = [
    { id: 'detect-only', label: 'Detect Only', processNames: ['d'], ignoreSubcommands: [], argsPatterns: [] },
    { id: 'claude', label: 'Claude Code', processNames: ['claude'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude' },
    { id: 'opencode', label: 'OpenCode', processNames: ['opencode'], ignoreSubcommands: ['serve'], argsPatterns: [], launchCommand: 'opencode' },
  ];
  return settings;
}

function useCase() {
  const terminals = new FakeTerminals();
  const { policy, calls } = policyReturning(true);
  const start = new StartAgent({
    settings: settingsWithLaunchCommands(),
    openTerminal: new OpenWorktreeTerminal({ terminals, settings: new FakeSettings(), policy }),
  });
  return { start, terminals, calls };
}

describe('StartAgent', () => {
  it('launchable lists only agents with a launchCommand, in order', async () => {
    const { start } = useCase();
    expect((await start.launchable()).map((a) => a.id)).toEqual(['claude', 'opencode']);
  });

  it('resolves launchable agents for the project path', async () => {
    const settings = settingsWithLaunchCommands();
    const start = new StartAgent({
      settings,
      openTerminal: new OpenWorktreeTerminal({ terminals: new FakeTerminals(), settings, policy: policyReturning(false).policy }),
    });
    await start.execute({ project, worktree: wt('/r/app-feat', { branch: 'feat' }), agentId: 'claude' });
    expect(settings.agentPaths).toEqual(['/r/app']);
  });

  it('exposes settings parse errors', async () => {
    const settings = settingsWithLaunchCommands();
    settings.configErrors = ['agents[1]: "launchCommand" must be a non-empty string.'];
    const start = new StartAgent({
      settings,
      openTerminal: new OpenWorktreeTerminal({ terminals: new FakeTerminals(), settings, policy: policyReturning(false).policy }),
    });
    expect(await start.agentErrors()).toEqual(['agents[1]: "launchCommand" must be a non-empty string.']);
  });

  it('launches the agent command through OpenWorktreeTerminal and returns the agent', async () => {
    const { start, terminals, calls } = useCase();
    const agent = await start.execute({ project, worktree: wt('/r/app-feat', { branch: 'feat' }), agentId: 'claude' });
    expect(agent.id).toBe('claude');
    expect(terminals.opened).toEqual([{ name: 'app · feat', cwd: '/r/app-feat', location: 'panel', maximizePanel: true, command: 'claude' }]);
    expect(calls).toEqual(['/r/app']);
  });

  it('throws AgentNotLaunchableError for an unknown id and opens nothing', async () => {
    const { start, terminals } = useCase();
    await expect(start.execute({ project, worktree: wt('/r/app-feat'), agentId: 'nope' })).rejects.toThrow(new AgentNotLaunchableError('nope'));
    expect(terminals.opened).toEqual([]);
  });

  it('throws AgentNotLaunchableError for a detection-only agent and opens nothing', async () => {
    const { start, terminals } = useCase();
    await expect(start.execute({ project, worktree: wt('/r/app-feat'), agentId: 'detect-only' })).rejects.toThrow(AgentNotLaunchableError);
    expect(terminals.opened).toEqual([]);
  });

  it('propagates the prunable-worktree refusal without opening a terminal', async () => {
    const { start, terminals } = useCase();
    await expect(start.execute({ project, worktree: wt('/gone', { prunable: true }), agentId: 'claude' })).rejects.toThrow(PrunableWorktreeError);
    expect(terminals.opened).toEqual([]);
  });
});
