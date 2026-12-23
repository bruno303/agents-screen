import { DEFAULT_MAXIMIZE_PANEL_ON_OPEN, maximizePanelOnOpenFor } from '../../domain/scriptConfig';
import type { PathResolver, ScriptConfigSource } from '../ports';
import { resolveWorktreeConfig } from '../worktreeConfig';

export class TerminalPolicy {
  constructor(private readonly deps: { config: ScriptConfigSource; paths: PathResolver; home: string }) {}

  async maximizePanelOnOpen(repoPath: string): Promise<boolean> {
    const resolved = await resolveWorktreeConfig(this.deps, repoPath);
    if ('error' in resolved) return DEFAULT_MAXIMIZE_PANEL_ON_OPEN;
    return maximizePanelOnOpenFor(resolved.config, resolved.project);
  }
}
