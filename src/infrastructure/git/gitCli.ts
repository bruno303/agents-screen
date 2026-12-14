import { realpath as fsRealpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { GitCommandError, NotAGitRepositoryError } from '../../application/errors';
import type { GitGateway } from '../../application/ports';
import { parseWorktreePorcelain, toWorktrees, type Worktree } from '../../domain/worktree';
import { runFile, type RunFile } from '../exec/runFile';

const GIT_TIMEOUT_MS = 10_000;
const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  // Read-only listing must not take index locks that could race the user's git.
  GIT_OPTIONAL_LOCKS: '0',
  // Error text is matched below, so it must not be localised.
  LC_ALL: 'C',
};

export class GitCliGateway implements GitGateway {
  constructor(
    private readonly gitPath: () => string,
    private readonly run: RunFile = runFile,
    private readonly realpath: (path: string) => Promise<string> = fsRealpath,
  ) {}

  async listWorktrees(path: string): Promise<Worktree[]> {
    if (!isAbsolute(path)) {
      throw new GitCommandError(`Path must be absolute: ${path}`, '', undefined);
    }

    const result = await this.run(this.gitPath(), ['-C', path, 'worktree', 'list', '--porcelain'], {
      timeoutMs: GIT_TIMEOUT_MS,
      env: GIT_ENV,
    });

    if (result.code !== 0) {
      if (result.code === 128 && /not a git repository/i.test(result.stderr)) {
        throw new NotAGitRepositoryError(path);
      }
      throw new GitCommandError(
        `git worktree list failed (exit ${result.code}): ${result.stderr.trim()}`,
        result.stderr,
        result.code,
      );
    }

    const entries = parseWorktreePorcelain(result.stdout);
    const resolved = new Map<string, string>();
    await Promise.all(
      entries.map(async (entry) => {
        resolved.set(entry.path, await this.realpath(entry.path).catch(() => entry.path));
      }),
    );
    return toWorktrees(entries, (p) => resolved.get(p) ?? p);
  }
}
