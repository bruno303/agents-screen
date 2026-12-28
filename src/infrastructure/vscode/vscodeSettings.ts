import * as vscode from 'vscode';
import type { DeleteBranchPolicy, Disposable, Logger, Settings, TerminalLocation } from '../../application/ports';
import { parseAgentDefinitions, type AgentDefinition } from '../../domain/agents';
import {
  AGENTS_KEY, AGENTS_SETTING, CONFIG_SECTION, DEFAULT_DELETE_BRANCH_POLICY, DELETE_BRANCH_KEY, DEFAULT_POLL_INTERVAL_MS, DEFAULT_TERMINAL_LOCATION, MIN_POLL_INTERVAL_MS,
  POLL_INTERVAL_KEY, POLL_INTERVAL_SETTING, TERMINAL_LOCATION_KEY, TERMINAL_LOCATION_SETTING,
} from './settingKeys';

export class VscodeSettings implements Settings {
  // agents() runs on every poll; without this a bad setting would flood the log.
  private readonly reported = new Set<string>();

  constructor(private readonly logger?: Logger) {}

  terminalLocation(): Promise<TerminalLocation> {
    const value = vscode.workspace.getConfiguration(CONFIG_SECTION).get<unknown>(TERMINAL_LOCATION_KEY);
    return Promise.resolve(value === 'editor' || value === 'panel' ? value : DEFAULT_TERMINAL_LOCATION);
  }

  agents(): Promise<AgentDefinition[]> {
    return Promise.resolve(this.parseAgents().agents);
  }

  agentErrors(): Promise<string[]> {
    return Promise.resolve(this.parseAgents().errors);
  }

  private parseAgents(): ReturnType<typeof parseAgentDefinitions> {
    const value = vscode.workspace.getConfiguration(CONFIG_SECTION).get<unknown>(AGENTS_KEY);
    const parsed = parseAgentDefinitions(value);
    for (const error of parsed.errors) {
      if (this.reported.has(error)) continue;
      this.reported.add(error);
      this.logger?.warn(error);
    }
    return parsed;
  }

  deleteBranchOnRemove(): Promise<DeleteBranchPolicy> {
    const value = vscode.workspace.getConfiguration(CONFIG_SECTION).get<unknown>(DELETE_BRANCH_KEY);
    return Promise.resolve(value === 'ask' || value === 'always' || value === 'never' ? value : DEFAULT_DELETE_BRANCH_POLICY);
  }

  pollIntervalMs(): Promise<number> {
    const value = vscode.workspace.getConfiguration(CONFIG_SECTION).get<unknown>(POLL_INTERVAL_KEY);
    const n = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_POLL_INTERVAL_MS;
    return Promise.resolve(Math.max(MIN_POLL_INTERVAL_MS, n));
  }

  onDidChange(listener: () => void): Disposable {
    return vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration(TERMINAL_LOCATION_SETTING) ||
        event.affectsConfiguration(AGENTS_SETTING) ||
        event.affectsConfiguration(POLL_INTERVAL_SETTING)
      ) listener();
    });
  }
}
