import 'vscode';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENTS } from '../../src/domain/agents';
import { VscodeSettings } from '../../src/infrastructure/vscode/vscodeSettings';
import {
  AGENTS_SETTING, DELETE_BRANCH_SETTING, POLL_INTERVAL_SETTING, TERMINAL_LOCATION_SETTING,
} from '../../src/infrastructure/vscode/settingKeys';
import { MemoryLogger } from '../helpers/fakes';
import { VSCODE_EVENTS, fireVscodeEvent, vscodeStub } from '../helpers/vscodeState';

function setSetting(key: string, value: unknown): void {
  vscodeStub().configuration.set(key, value);
}

function configurationEvent(...affected: string[]): { affectsConfiguration(setting: string): boolean } {
  return { affectsConfiguration: (setting: string) => affected.includes(setting) };
}

describe('VscodeSettings', () => {
  describe('terminalLocation', () => {
    it('reads panel and editor', async () => {
      setSetting(TERMINAL_LOCATION_SETTING, 'panel');
      expect(await new VscodeSettings().terminalLocation()).toBe('panel');
      setSetting(TERMINAL_LOCATION_SETTING, 'editor');
      expect(await new VscodeSettings().terminalLocation()).toBe('editor');
    });

    it('falls back to panel for invalid or missing values', async () => {
      expect(await new VscodeSettings().terminalLocation()).toBe('panel');
      setSetting(TERMINAL_LOCATION_SETTING, 'sidebar');
      expect(await new VscodeSettings().terminalLocation()).toBe('panel');
    });
  });

  describe('deleteBranchOnRemove', () => {
    it('reads ask, always and never', async () => {
      for (const policy of ['ask', 'always', 'never']) {
        setSetting(DELETE_BRANCH_SETTING, policy);
        expect(await new VscodeSettings().deleteBranchOnRemove()).toBe(policy);
      }
    });

    it('falls back to ask for invalid or missing values', async () => {
      expect(await new VscodeSettings().deleteBranchOnRemove()).toBe('ask');
      setSetting(DELETE_BRANCH_SETTING, 'sometimes');
      expect(await new VscodeSettings().deleteBranchOnRemove()).toBe('ask');
    });
  });

  describe('pollIntervalMs', () => {
    it('returns a valid configured value', async () => {
      setSetting(POLL_INTERVAL_SETTING, 5000);
      expect(await new VscodeSettings().pollIntervalMs()).toBe(5000);
    });

    it('uses the default for missing, non-number, NaN and Infinity', async () => {
      expect(await new VscodeSettings().pollIntervalMs()).toBe(3000);
      for (const value of ['5000', Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        setSetting(POLL_INTERVAL_SETTING, value);
        expect(await new VscodeSettings().pollIntervalMs()).toBe(3000);
      }
    });

    it('clamps values below 1000 up to 1000', async () => {
      setSetting(POLL_INTERVAL_SETTING, 100);
      expect(await new VscodeSettings().pollIntervalMs()).toBe(1000);
      setSetting(POLL_INTERVAL_SETTING, 0);
      expect(await new VscodeSettings().pollIntervalMs()).toBe(1000);
    });
  });

  describe('agents', () => {
    it('parses valid custom definitions', async () => {
      const custom = [
        { id: 'codex', label: 'Codex', processNames: ['codex'], ignoreSubcommands: ['login'], argsPatterns: ['--model'] },
      ];
      setSetting(AGENTS_SETTING, custom);

      expect(await new VscodeSettings().agents()).toEqual(custom);
    });

    it('returns defaults and warns once when the value is invalid', async () => {
      setSetting(AGENTS_SETTING, 'not-an-array');
      const logger = new MemoryLogger();
      const settings = new VscodeSettings(logger);

      expect(await settings.agents()).toEqual(DEFAULT_AGENTS);
      expect(await settings.agents()).toEqual(DEFAULT_AGENTS);
      expect(logger.warns).toEqual(['worktreeAgents.agents must be an array; using defaults.']);
    });

    it('works when the logger is omitted', async () => {
      setSetting(AGENTS_SETTING, 'not-an-array');
      expect(await new VscodeSettings().agents()).toEqual(DEFAULT_AGENTS);
    });

    it('parses a trimmed launchCommand and trims it', async () => {
      const custom = [
        { id: 'codex', label: 'Codex', processNames: ['codex'], ignoreSubcommands: [], argsPatterns: [], launchCommand: ' codex exec ' },
      ];
      setSetting(AGENTS_SETTING, custom);

      expect(await new VscodeSettings().agents()).toEqual([
        { id: 'codex', label: 'Codex', processNames: ['codex'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'codex exec' },
      ]);
    });

    it('keeps an agent with an invalid launchCommand detection-only and warns once', async () => {
      const custom = [
        { id: 'claude', label: 'Claude Code', processNames: ['claude'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude' },
        { id: 'broken', label: 'Broken', processNames: ['broken'], ignoreSubcommands: [], argsPatterns: [], launchCommand: '   ' },
      ];
      setSetting(AGENTS_SETTING, custom);
      const logger = new MemoryLogger();
      const settings = new VscodeSettings(logger);

      const agents = await settings.agents();
      expect(agents).toEqual([
        { id: 'claude', label: 'Claude Code', processNames: ['claude'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude' },
        { id: 'broken', label: 'Broken', processNames: ['broken'], ignoreSubcommands: [], argsPatterns: [] },
      ]);
      expect(await settings.agents()).toEqual(agents);
      expect(logger.warns).toEqual(['agents[1]: "launchCommand" must be a non-empty string.']);
    });

    it('exposes agent parse errors without logging them twice', async () => {
      setSetting(AGENTS_SETTING, [
        { id: 'claude', label: 'Claude Code', processNames: ['claude'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude' },
        { id: 'broken', label: 'Broken', processNames: ['broken'], ignoreSubcommands: [], argsPatterns: [], launchCommand: '' },
      ]);
      const logger = new MemoryLogger();
      const settings = new VscodeSettings(logger);

      expect(await settings.agentErrors()).toEqual(['agents[1]: "launchCommand" must be a non-empty string.']);
      expect(await settings.agentErrors()).toEqual(['agents[1]: "launchCommand" must be a non-empty string.']);
      expect(logger.warns).toEqual(['agents[1]: "launchCommand" must be a non-empty string.']);
    });
  });

  describe('onDidChange', () => {
    it('notifies for terminal location, agents and poll interval settings', () => {
      const listener = vi.fn();
      const disposable = new VscodeSettings().onDidChange(listener);

      fireVscodeEvent(VSCODE_EVENTS.configuration, configurationEvent(TERMINAL_LOCATION_SETTING));
      fireVscodeEvent(VSCODE_EVENTS.configuration, configurationEvent(AGENTS_SETTING));
      fireVscodeEvent(VSCODE_EVENTS.configuration, configurationEvent(POLL_INTERVAL_SETTING));
      expect(listener).toHaveBeenCalledTimes(3);

      disposable.dispose();
    });

    it('ignores unrelated and delete-branch settings and stops after disposal', () => {
      const listener = vi.fn();
      const disposable = new VscodeSettings().onDidChange(listener);

      fireVscodeEvent(VSCODE_EVENTS.configuration, configurationEvent(DELETE_BRANCH_SETTING));
      fireVscodeEvent(VSCODE_EVENTS.configuration, configurationEvent('editor.fontSize'));
      expect(listener).not.toHaveBeenCalled();

      disposable.dispose();
      fireVscodeEvent(VSCODE_EVENTS.configuration, configurationEvent(TERMINAL_LOCATION_SETTING));
      fireVscodeEvent(VSCODE_EVENTS.configuration, configurationEvent(AGENTS_SETTING));
      fireVscodeEvent(VSCODE_EVENTS.configuration, configurationEvent(POLL_INTERVAL_SETTING));
      expect(listener).not.toHaveBeenCalled();
    });
  });
});
