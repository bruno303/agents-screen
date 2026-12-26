import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface GitRun { code: number; stdout: string; stderr: string }

/** Runs git with the user/system configuration isolated from the host. */
export function git(args: string[], cwd: string): GitRun {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  });
  // spawnSync leaves stdout/stderr undefined when the spawn fails (e.g. git
  // missing) even though its types declare string, so no-unnecessary-condition
  // is a false positive here.
  return {
    code: result.status ?? 1,
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    stdout: result.stdout ?? '',
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    stderr: result.stderr ?? (result.error ? result.error.message : ''),
  };
}

export function mustGit(args: string[], cwd: string): string {
  const result = git(args, cwd);
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

const COMMIT_AUTHOR = ['-c', 'user.email=test@example.com', '-c', 'user.name=Worktree Test'];

export interface Fixture {
  /** Temp directory holding everything, already resolved through realpath. */
  root: string;
  main: string;
  dispose: () => void;
}

function makeRoot(): string {
  // realpath so expectations hold on macOS where tmpdir is a symlink.
  return realpathSync(mkdtempSync(join(tmpdir(), 'wa-test-')));
}

function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  mustGit(['init', '-q', '-b', 'main'], dir);
  writeFileSync(join(dir, 'README.md'), '# fixture\n');
  mustGit(['add', '.'], dir);
  mustGit([...COMMIT_AUTHOR, 'commit', '-q', '-m', 'init'], dir);
}

function fixture(root: string, main: string): Fixture {
  return { root, main, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

export interface LinkedFixture extends Fixture { worktree: string }

/** `<root>/main` plus `<root>/wt-feature` on branch `feature`. */
export function createPrimaryWithLinked(dirName = 'main'): LinkedFixture {
  const root = makeRoot();
  const main = join(root, dirName);
  initRepo(main);
  const worktree = join(root, 'wt-feature');
  mustGit(['worktree', 'add', '-q', '-b', 'feature', worktree], main);
  return { ...fixture(root, main), worktree };
}

export function createDetachedHead(): Fixture {
  const root = makeRoot();
  const main = join(root, 'main');
  initRepo(main);
  mustGit(['checkout', '-q', '--detach'], main);
  return fixture(root, main);
}

export function createLockedWorktree(): LinkedFixture {
  const f = createPrimaryWithLinked();
  mustGit(['worktree', 'lock', '--reason', 'testing', f.worktree], f.main);
  return f;
}

/** The linked worktree's folder is deleted, so git reports it prunable. */
export function createPrunableWorktree(): LinkedFixture {
  const f = createPrimaryWithLinked();
  rmSync(f.worktree, { recursive: true, force: true });
  return f;
}

/** `<root>/repo.git` is bare, with `<root>/wt-main` checked out from it. */
export function createBareWithWorktree(): LinkedFixture {
  const root = makeRoot();
  const seed = join(root, 'seed');
  initRepo(seed);
  const main = join(root, 'repo.git');
  mustGit(['clone', '-q', '--bare', seed, main], root);
  const worktree = join(root, 'wt-main');
  mustGit(['worktree', 'add', '-q', worktree, 'main'], main);
  return { ...fixture(root, main), worktree };
}

export function createPathWithSpaces(): LinkedFixture {
  const root = makeRoot();
  const main = join(root, 'my project');
  initRepo(main);
  const worktree = join(root, 'my worktree');
  mustGit(['worktree', 'add', '-q', '-b', 'feature', worktree], main);
  return { ...fixture(root, main), worktree };
}

export interface SymlinkFixture extends Fixture { link: string }

/** `link` is a symlink to the repository at `main`. */
export function createSymlinkedRepo(): SymlinkFixture {
  const root = makeRoot();
  const main = join(root, 'real-repo');
  initRepo(main);
  const link = join(root, 'link-to-repo');
  symlinkSync(main, link);
  return { ...fixture(root, main), link };
}

export function createTempDir(prefix = 'wa-test-'): { path: string; dispose: () => void } {
  const path = mkdtempSync(join(tmpdir(), prefix));
  return { path, dispose: () => rmSync(path, { recursive: true, force: true }) };
}
