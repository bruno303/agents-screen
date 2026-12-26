import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface E2eFixture {
  root: string;
  main: string;
  worktree: string;
  fakebin: string;
  hold: string;
  // Stands in for XDG_CONFIG_HOME so the run never reads or writes the developer's own scripts.json.
  configHome: string;
  dispose: () => void;
}

function git(args: string[], cwd: string): string {
  // Isolated config and a fixed author keep the host's git settings (hooks,
  // signing, default branch) out of the fixture.
  const result = spawnSync('git', ['-c', 'user.email=e2e@example.com', '-c', 'user.name=E2E', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout;
}

export function createE2eFixture(): E2eFixture {
  // realpath: macOS tmpdir is a symlink and the extension compares real paths.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'wa-e2e-')));
  const main = join(root, 'main');
  const worktree = join(root, 'wt-feature');
  mkdirSync(main);
  git(['init', '-q', '-b', 'main'], main);
  writeFileSync(join(main, 'README.md'), '# e2e fixture\n');
  git(['add', '.'], main);
  git(['commit', '-q', '-m', 'init'], main);
  git(['worktree', 'add', '-q', '-b', 'feature', worktree], main);
  git(['branch', 'e2e-local'], main);
  // A fake origin whose refs exist locally, so remote-branch flows never touch the network.
  const sha = git(['rev-parse', 'main'], main).trim();
  git(['remote', 'add', 'origin', 'https://example.invalid/x.git'], main);
  git(['update-ref', 'refs/remotes/origin/e2e-remote', sha], main);

  // The agent matcher looks at process names, so the fakes are symlinks to
  // node named like the real agents (a uutils `sleep` refuses to be renamed).
  const fakebin = join(root, 'fakebin');
  mkdirSync(fakebin);
  symlinkSync(process.execPath, join(fakebin, 'claude'));
  symlinkSync(process.execPath, join(fakebin, 'opencode'));
  const hold = join(root, 'hold.js');
  writeFileSync(hold, 'setInterval(() => {}, 1000);\n');

  const configHome = join(root, 'config');
  mkdirSync(configHome);

  return {
    root,
    main,
    worktree,
    fakebin,
    hold,
    configHome,
    dispose: () => {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
