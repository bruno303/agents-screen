import { describe, expect, it, vi } from 'vitest';
import { ConfigFileSettings } from '../../src/application/configFileSettings';
import { DEFAULT_AGENTS } from '../../src/domain/agents';
import { FakePaths, FakeScriptConfig, FakeSettings, MemoryLogger } from '../helpers/fakes';

function setup(text: string | undefined, paths: Record<string, string> = {}) {
  const file = new FakeScriptConfig(text);
  const fallback = new FakeSettings();
  const logger = new MemoryLogger();
  const settings = new ConfigFileSettings({ file, paths: new FakePaths(paths), home: '/home/me', fallback, logger });
  return { settings, fallback, file, logger };
}

describe('ConfigFileSettings', () => {
  it('falls back to VS Code settings when the file is missing or invalid', async () => {
    const fallback = new FakeSettings();
    fallback.location = 'editor';
    fallback.pollMs = 5000;
    fallback.deletePolicy = 'always';
    fallback.agentDefs = [{ id: 'x', label: 'X', processNames: ['x'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'x' }];
    const missing = new ConfigFileSettings({ file: new FakeScriptConfig(undefined), paths: new FakePaths(), home: '/home/me', fallback, logger: new MemoryLogger() });

    expect(await missing.terminalLocation()).toBe('editor');
    expect(await missing.pollIntervalMs()).toBe(5000);
    expect(await missing.deleteBranchOnRemove()).toBe('always');
    expect(await missing.agents('/p/app')).toEqual(fallback.agentDefs);

    const logger = new MemoryLogger();
    const invalid = new ConfigFileSettings({ file: new FakeScriptConfig('{ nope'), paths: new FakePaths(), home: '/home/me', fallback, logger });
    expect(await invalid.terminalLocation()).toBe('editor');
    expect(await invalid.agents()).toEqual(fallback.agentDefs);
    expect(await invalid.agentErrors()).toEqual([expect.stringContaining('Not valid JSON')]);
    expect(await invalid.agentErrors()).toEqual([expect.stringContaining('Not valid JSON')]);
    expect(logger.warns).toHaveLength(1);
  });

  it('lets the file override terminal, poll, branch, agents and launch commands', async () => {
    const text = JSON.stringify({
      terminalLocation: 'editor',
      pollIntervalMs: 4000,
      deleteBranchOnRemove: 'never',
      agents: [
        { id: 'claude', label: 'Claude Code', processNames: ['claude'], launchCommand: 'claude' },
        { id: 'codex', label: 'Codex', processNames: ['codex'], launchCommand: 'codex' },
      ],
      default: { launchCommands: { codex: 'codex --default' } },
      projects: {
        '~/code/app': { launchCommands: { claude: 'claude --project', codex: 'codex --project' } },
      },
    });
    const { settings } = setup(text, { '/p/app': '/real/app', '/home/me/code/app': '/real/app' });

    expect(await settings.terminalLocation()).toBe('editor');
    expect(await settings.pollIntervalMs()).toBe(4000);
    expect(await settings.deleteBranchOnRemove()).toBe('never');
    expect((await settings.agents('/real/app')).map((a) => [a.id, a.launchCommand])).toEqual([
      ['claude', 'claude --project'],
      ['codex', 'codex --project'],
    ]);
    expect((await settings.agents('/other')).map((a) => [a.id, a.launchCommand])).toEqual([
      ['claude', 'claude'],
      ['codex', 'codex --default'],
    ]);
    expect(await settings.agentErrors('/real/app')).toEqual([]);
  });

  it('applies file launch commands on top of fallback VS Code agents', async () => {
    const text = JSON.stringify({ default: { launchCommands: { claude: 'claude --file' } } });
    const { settings, fallback } = setup(text);
    fallback.agentDefs = [...DEFAULT_AGENTS];

    expect((await settings.agents('/p/app')).find((a) => a.id === 'claude')?.launchCommand).toBe('claude --file');
    expect((await settings.agents('/p/app')).find((a) => a.id === 'opencode')?.launchCommand).toBe('opencode');
  });

  it('reports fallback agent errors when the file does not define agents', async () => {
    const { settings, fallback } = setup(JSON.stringify({}));
    fallback.configErrors = ['agents[0]: "launchCommand" must be a non-empty string.'];
    expect(await settings.agentErrors('/p/app')).toEqual(['agents[0]: "launchCommand" must be a non-empty string.']);
  });

  it('keeps valid config agents and other settings when one agent entry is invalid', async () => {
    const text = JSON.stringify({
      terminalLocation: 'editor',
      agents: [
        { id: 'claude', label: 'Claude Code', processNames: ['claude'], launchCommand: '/home/me/bin/claude' },
        { id: 'broken', label: 'Broken', processNames: ['broken'], launchCommand: '   ' },
      ],
    });
    const { settings } = setup(text);
    expect(await settings.terminalLocation()).toBe('editor');
    expect((await settings.agents()).map((a) => a.id)).toEqual(['claude', 'broken']);
    expect((await settings.agents()).find((a) => a.id === 'claude')?.launchCommand).toBe('/home/me/bin/claude');
    expect(await settings.agentErrors()).toEqual(['agents[1]: "launchCommand" must be a non-empty string.']);
  });

  it('notifies on config file and VS Code setting changes until the last listener disposes', () => {
    const { settings, fallback, file } = setup(JSON.stringify({}));
    const listener = vi.fn();
    const subscription = settings.onDidChange(listener);

    file.fire();
    fallback.fire();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(file.listenerCount()).toBe(1);

    subscription.dispose();
    file.fire();
    fallback.fire();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(file.listenerCount()).toBe(0);
  });
});
