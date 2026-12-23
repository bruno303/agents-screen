import { commandsFor, scriptEnv, type ScriptPhase } from '../../domain/scriptConfig';
import type { Logger, PathResolver, ScriptConfigSource, ScriptRunner } from '../ports';
import { resolveWorktreeConfig } from '../worktreeConfig';

export type ScriptsOutcome =
  | { status: 'none' }
  | { status: 'ok'; commands: number }
  | { status: 'failed'; reason: string }
  | { status: 'invalidConfig'; message: string };

export class RunWorktreeScripts {
  constructor(private readonly deps: { config: ScriptConfigSource; runner: ScriptRunner; paths: PathResolver; home: string; logger: Logger }) {}

  // How many commands a phase would run, so a prompt can announce them; 0 when there are none or the file is unusable.
  async count(phase: ScriptPhase, repoPath: string): Promise<number> {
    const resolved = await resolveWorktreeConfig(this.deps, repoPath);
    return 'error' in resolved ? 0 : commandsFor(resolved.config, resolved.project, phase).length;
  }

  async execute({ phase, repoPath, worktreePath, branch }: { phase: ScriptPhase; repoPath: string; worktreePath: string; branch?: string }): Promise<ScriptsOutcome> {
    const resolved = await resolveWorktreeConfig(this.deps, repoPath);
    if ('error' in resolved) return { status: 'invalidConfig', message: resolved.error };

    const commands = commandsFor(resolved.config, resolved.project, phase);
    if (commands.length === 0) return { status: 'none' };

    const title = `${phase === 'setup' ? 'Setup' : 'Teardown'}: ${branch ?? worktreePath}`;
    this.deps.logger.info(`${title}: running ${commands.length} command(s) in ${worktreePath}`);
    try {
      const run = await this.deps.runner.run({ title, cwd: worktreePath, env: scriptEnv({ worktreePath, primaryPath: repoPath, ...(branch === undefined ? {} : { branch }) }), commands });
      if (run.exitCode === 0) return { status: 'ok', commands: commands.length };
      const reason = run.exitCode === undefined ? 'it was stopped before finishing' : `it exited with code ${run.exitCode}`;
      this.deps.logger.warn(`${title}: ${reason}`);
      return { status: 'failed', reason };
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      this.deps.logger.warn(`${title}: ${reason}`);
      return { status: 'failed', reason };
    }
  }
}
