import type { AgentDefinition } from '../domain/agents';
import {
  agentsFor, deleteBranchOnRemoveFor, pollIntervalMsFor, terminalLocationFor,
  type WorktreeConfig, type WorktreeConfigEntry,
} from '../domain/scriptConfig';
import type { DeleteBranchPolicy, Disposable, Logger, PathResolver, ScriptConfigSource, Settings, TerminalLocation } from './ports';
import { resolveWorktreeConfig } from './worktreeConfig';

// The extension's own config file wins; VS Code settings stay as the fallback for older setups.
export class ConfigFileSettings implements Settings {
  private readonly reported = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private subscriptions: Disposable[] | undefined;

  constructor(private readonly deps: {
    file: ScriptConfigSource;
    paths: PathResolver;
    home: string;
    fallback: Settings;
    logger: Logger;
  }) {}

  async terminalLocation(): Promise<TerminalLocation> {
    const resolved = await this.resolve();
    const fallback = await this.deps.fallback.terminalLocation();
    return 'error' in resolved ? fallback : terminalLocationFor(resolved.config, fallback);
  }

  async agents(repoPath?: string): Promise<AgentDefinition[]> {
    const resolved = await this.resolve(repoPath);
    if ('error' in resolved) return this.deps.fallback.agents(repoPath);
    const fallback = resolved.config.agents === undefined ? await this.deps.fallback.agents(repoPath) : [];
    return agentsFor(resolved.config, fallback, resolved.project);
  }

  async agentErrors(repoPath?: string): Promise<string[]> {
    const resolved = await this.resolve(repoPath);
    if ('error' in resolved) return [resolved.error, ...(await this.deps.fallback.agentErrors(repoPath))];
    if (resolved.config.agentErrors !== undefined) return resolved.config.agentErrors;
    return resolved.config.agents === undefined ? await this.deps.fallback.agentErrors(repoPath) : [];
  }

  async pollIntervalMs(): Promise<number> {
    const resolved = await this.resolve();
    const fallback = await this.deps.fallback.pollIntervalMs();
    return 'error' in resolved ? fallback : pollIntervalMsFor(resolved.config, fallback);
  }

  async deleteBranchOnRemove(): Promise<DeleteBranchPolicy> {
    const resolved = await this.resolve();
    const fallback = await this.deps.fallback.deleteBranchOnRemove();
    return 'error' in resolved ? fallback : deleteBranchOnRemoveFor(resolved.config, fallback);
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    if (this.subscriptions === undefined) {
      const notify = (): void => { for (const active of [...this.listeners]) active(); };
      this.subscriptions = [this.deps.fallback.onDidChange(notify), this.deps.file.onDidChange(notify)];
    }
    return {
      dispose: () => {
        this.listeners.delete(listener);
        if (this.listeners.size === 0 && this.subscriptions !== undefined) {
          for (const subscription of this.subscriptions) subscription.dispose();
          this.subscriptions = undefined;
        }
      },
    };
  }

  private async resolve(repoPath?: string): Promise<{ config: WorktreeConfig; project: WorktreeConfigEntry | undefined } | { error: string }> {
    const resolved = await resolveWorktreeConfig({ config: this.deps.file, paths: this.deps.paths, home: this.deps.home }, repoPath);
    if ('error' in resolved && !this.reported.has(resolved.error)) {
      this.reported.add(resolved.error);
      this.deps.logger.warn(resolved.error);
    }
    return resolved;
  }
}
