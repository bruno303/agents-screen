import { readFile, realpath as fsRealpath, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { GitCommandError, NotAGitRepositoryError } from '../../application/errors';
import type { BranchDeletion, GitGateway, RepoRefs, WorktreeContents } from '../../application/ports';
import { parseNumstat, parseStatusPorcelain, type ChangedFile, type LineStats } from '../../domain/changes';
import { parseWorktreePorcelain, toWorktrees, type Worktree } from '../../domain/worktree';
import { runFile, type RunFile, type RunResult } from '../exec/runFile';

const GIT_TIMEOUT_MS = 10_000;
const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  // Read-only listing must not take index locks that could race the user's git.
  GIT_OPTIONAL_LOCKS: '0',
  // Error text is matched below, so it must not be localised.
  LC_ALL: 'C',
};

// A large monorepo lists hundreds of thousands of paths.
const LISTING_MAX_BUFFER = 64 * 1024 * 1024;

// Reading every untracked file of a repo that forgot to ignore node_modules would stall the panel.
const MAX_UNTRACKED_COUNTED = 300;
const MAX_COUNTED_BYTES = 1024 * 1024;

async function countLines(path: string): Promise<LineStats | undefined> {
  try {
    if ((await stat(path)).size > MAX_COUNTED_BYTES) return undefined;
    const text = await readFile(path, 'utf8');
    if (text.includes('\0')) return undefined;
    const newlines = text.split('\n').length - 1;
    return { added: text === '' ? 0 : newlines + (text.endsWith('\n') ? 0 : 1), removed: 0 };
  } catch {
    return undefined;
  }
}

export class GitCliGateway implements GitGateway, WorktreeContents {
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

  async listRefs(repoPath: string): Promise<RepoRefs> {
    const result = await this.git(repoPath, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']);
    if (result.code !== 0) throw this.failure('git for-each-ref', result);

    const localBranches: string[] = [];
    const remoteBranches: string[] = [];
    for (const ref of result.stdout.split('\n').map((l) => l.trim()).filter((l) => l !== '')) {
      if (ref.startsWith('refs/heads/')) localBranches.push(ref.slice('refs/heads/'.length));
      else if (ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')) remoteBranches.push(ref.slice('refs/remotes/'.length));
    }

    const defaultRef = await this.defaultRef(repoPath, localBranches, remoteBranches);
    return defaultRef === undefined ? { localBranches, remoteBranches } : { localBranches, remoteBranches, defaultRef };
  }

  async validateBranchName(repoPath: string, name: string): Promise<string | undefined> {
    if (name.trim() === '') return 'Enter a branch name';
    // A leading dash would be parsed as an option by the git calls below.
    if (name.startsWith('-')) return 'A branch name cannot start with "-"';

    const format = await this.git(repoPath, ['check-ref-format', '--branch', name]);
    if (format.code !== 0) return `"${name}" is not a valid branch name`;

    const exists = await this.git(repoPath, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]);
    if (exists.code === 0) return 'Branch already exists';
    return undefined;
  }

  async deleteBranch(repoPath: string, branch: string, options: { force: boolean }): Promise<BranchDeletion> {
    // `--` keeps a branch name from being read as an option.
    const result = await this.git(repoPath, ['branch', options.force ? '-D' : '-d', '--', branch]);
    if (result.code === 0) return { status: 'deleted' };
    if (/not fully merged/i.test(result.stderr)) return { status: 'notMerged' };
    return { status: 'failed', message: result.stderr.trim() || `git branch exited with ${result.code}` };
  }

  async hasChanges(worktreePath: string): Promise<boolean> {
    // Explicit, because status.showUntrackedFiles=no hides files that `git worktree remove` still refuses to delete.
    const result = await this.git(worktreePath, ['status', '--porcelain', '--untracked-files=normal'], LISTING_MAX_BUFFER);
    if (result.code !== 0) throw this.failure('git status', result);
    return result.stdout.trim() !== '';
  }

  async changes(worktreePath: string): Promise<ChangedFile[]> {
    const [status, numstat] = await Promise.all([
      this.git(worktreePath, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], LISTING_MAX_BUFFER),
      // Fails before the first commit; every file is then untracked or added and has no baseline to count against.
      this.git(worktreePath, ['diff', 'HEAD', '--numstat', '-z', '--no-ext-diff'], LISTING_MAX_BUFFER),
    ]);
    if (status.code !== 0) throw this.failure('git status', status);
    const stats = numstat.code === 0 ? parseNumstat(numstat.stdout) : new Map<string, LineStats>();
    const changes = parseStatusPorcelain(status.stdout);
    let counted = 0;
    return Promise.all(
      changes.map(async (change) => {
        let found = stats.get(change.path);
        // Untracked files are invisible to git diff, so count their lines directly.
        if (!found && change.kind === 'untracked' && counted++ < MAX_UNTRACKED_COUNTED) {
          found = await countLines(join(worktreePath, change.path));
        }
        return found ? { ...change, stats: found } : change;
      }),
    );
  }

  async fileAtHead(worktreePath: string, relativePath: string): Promise<string | undefined> {
    const result = await this.git(worktreePath, ['show', `HEAD:${relativePath}`], LISTING_MAX_BUFFER);
    return result.code === 0 ? result.stdout : undefined;
  }

  private async defaultRef(repoPath: string, local: string[], remote: string[]): Promise<string | undefined> {
    const head = await this.git(repoPath, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
    const resolved = head.code === 0 ? head.stdout.trim() : '';
    if (resolved !== '') return resolved;
    const configured = await this.git(repoPath, ['config', '--get', 'init.defaultBranch']);
    // Names that only make sense without a remote HEAD to ask; a configured name leads because the user chose it.
    const names = [configured.code === 0 ? configured.stdout.trim() : '', 'main', 'master', 'trunk'].filter((n) => n !== '');
    return names.map((n) => `origin/${n}`).find((r) => remote.includes(r)) ?? names.find((b) => local.includes(b));
  }

  private git(repoPath: string, args: string[], maxBuffer?: number): Promise<RunResult> {
    if (!isAbsolute(repoPath)) {
      throw new GitCommandError(`Path must be absolute: ${repoPath}`, '', undefined);
    }
    return this.run(this.gitPath(), ['-C', repoPath, ...args], { timeoutMs: GIT_TIMEOUT_MS, env: GIT_ENV, ...(maxBuffer === undefined ? {} : { maxBuffer }) });
  }

  private failure(what: string, result: RunResult): GitCommandError {
    return new GitCommandError(`${what} failed (exit ${result.code}): ${result.stderr.trim()}`, result.stderr, result.code);
  }
}
