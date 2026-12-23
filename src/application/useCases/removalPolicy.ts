import { closeTerminalsOnRemoveFor, DEFAULT_CLOSE_TERMINALS_ON_REMOVE } from '../../domain/scriptConfig';
import type { PathResolver, ScriptConfigSource } from '../ports';
import { resolveWorktreeConfig } from '../worktreeConfig';

export class RemovalPolicy {
  constructor(private readonly deps: { config: ScriptConfigSource; paths: PathResolver; home: string }) {}

  async closeTerminalsOnRemove(repoPath: string): Promise<boolean> {
    const resolved = await resolveWorktreeConfig(this.deps, repoPath);
    if ('error' in resolved) return DEFAULT_CLOSE_TERMINALS_ON_REMOVE;
    return closeTerminalsOnRemoveFor(resolved.config, resolved.project);
  }
}
