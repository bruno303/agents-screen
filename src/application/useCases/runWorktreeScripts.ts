import { closeTerminalsOnRemoveFor, commandsFor, DEFAULT_CLOSE_TERMINALS_ON_REMOVE, expandHome, parseScriptConfig, scriptEnv, type ScriptConfig, type ScriptPhase, type ScriptSet } from '../../domain/scriptConfig';
import type { Logger, PathResolver, ScriptConfigSource, ScriptRunner } from '../ports';

export type ScriptsOutcome =
  | { status: 'none' }
  | { status: 'ok'; commands: number }
  | { status: 'failed'; reason: string }
  | { status: 'invalidConfig'; message: string };

interface Resolved { config: ScriptConfig; project: ScriptSet | undefined }

export class RunWorktreeScripts {
  constructor(private readonly deps: { config: ScriptConfigSource; runner: ScriptRunner; paths: PathResolver; home: string; logger: Logger }) {}

  // How many commands a phase would run, so a prompt can announce them; 0 when there are none or the file is unusable.
  async count(phase: ScriptPhase, repoPath: string): Promise<number> {
    const resolved = await this.resolve(repoPath);
    return 'error' in resolved ? 0 : commandsFor(resolved.config, resolved.project, phase).length;
  }

  async closeTerminalsOnRemove(repoPath: string): Promise<boolean> {
    const resolved = await this.resolve(repoPath);
    if ('error' in resolved) return DEFAULT_CLOSE_TERMINALS_ON_REMOVE;
    return closeTerminalsOnRemoveFor(resolved.config, resolved.project);
  }

  async execute({ phase, repoPath, worktreePath, branch }: { phase: ScriptPhase; repoPath: string; worktreePath: string; branch?: string }): Promise<ScriptsOutcome> {
    const resolved = await this.resolve(repoPath);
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

  private async resolve(repoPath: string): Promise<Resolved | { error: string }> {
    let text: string | undefined;
    try {
      text = await this.deps.config.readText();
    } catch (e) {
      return { error: `Cannot read ${this.deps.config.location()}: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (text === undefined) return { config: { defaults: {}, projects: [] }, project: undefined };

    const parsed = parseScriptConfig(text);
    if ('error' in parsed) return { error: `${this.deps.config.location()}: ${parsed.error}` };

    // Keys are matched on real paths so a symlinked or "~/" spelling still finds its project.
    const wanted = new Set([repoPath, await this.deps.paths.realpath(repoPath)]);
    for (const entry of parsed.config.projects) {
      const key = expandHome(entry.path, this.deps.home);
      if (wanted.has(key) || wanted.has(await this.deps.paths.realpath(key))) return { config: parsed.config, project: entry.scripts };
    }
    return { config: parsed.config, project: undefined };
  }
}
