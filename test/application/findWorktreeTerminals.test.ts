import { describe, expect, it } from 'vitest';
import { FindWorktreeTerminals } from '../../src/application/useCases/findWorktreeTerminals';
import { FakeCwdResolver, FakePaths, FakeTerminalGateway } from '../helpers/fakes';

function setup(opts: {
  terminals: ConstructorParameters<typeof FakeTerminalGateway>[0];
  cwds?: [number, string][];
  paths?: Record<string, string>;
}) {
  const terminals = new FakeTerminalGateway(opts.terminals);
  const cwds = new FakeCwdResolver(new Map(opts.cwds ?? []));
  const uc = new FindWorktreeTerminals({ terminals, cwds, paths: new FakePaths(opts.paths) });
  return { uc, cwds };
}

describe('FindWorktreeTerminals', () => {
  it('selects terminals whose shell process cwd is inside the worktree root or a subdirectory', async () => {
    const { uc, cwds } = setup({
      terminals: [
        { id: 'root', name: 'root', shellPid: 10 },
        { id: 'nested', name: 'nested', shellPid: 20 },
        { id: 'outside', name: 'outside', shellPid: 30 },
      ],
      cwds: [[10, '/p/wt'], [20, '/p/wt/packages/app'], [30, '/p/other']],
    });
    expect(await uc.execute('/p/wt')).toEqual(['root', 'nested']);
    expect(cwds.calls).toEqual([[10, 20, 30]]);
  });

  it('falls back to shell integration cwd when the shell pid is absent or unresolved', async () => {
    const { uc } = setup({
      terminals: [
        { id: 'no-pid', name: 'a', shellIntegrationCwd: '/p/wt/a' },
        { id: 'unresolved', name: 'b', shellPid: 10, shellIntegrationCwd: '/p/wt/b' },
        { id: 'resolved', name: 'c', shellPid: 20, shellIntegrationCwd: '/p/wt/c' },
      ],
      cwds: [[20, '/p/elsewhere']],
    });
    expect(await uc.execute('/p/wt')).toEqual(['no-pid', 'unresolved']);
  });

  it('falls back to creation cwd when shell integration is absent', async () => {
    const { uc } = setup({
      terminals: [
        { id: 'created', name: 'a', shellPid: 10, creationCwd: '/p/wt/a' },
        { id: 'integration', name: 'b', shellPid: 20, shellIntegrationCwd: '/p/elsewhere', creationCwd: '/p/wt/b' },
      ],
      cwds: [],
    });
    expect(await uc.execute('/p/wt')).toEqual(['created']);
  });

  it('canonicalizes fallback cwds before matching a symlinked worktree path', async () => {
    const { uc } = setup({
      terminals: [
        { id: 'si', name: 'a', shellIntegrationCwd: '/symlink/wt/sub' },
        { id: 'cr', name: 'b', creationCwd: '/symlink/wt' },
      ],
      paths: {
        '/symlink/wt': '/real/wt',
        '/symlink/wt/sub': '/real/wt/sub',
      },
    });
    expect(await uc.execute('/real/wt')).toEqual(['si', 'cr']);
  });

  it('omits terminals outside the worktree or without any cwd', async () => {
    const { uc } = setup({
      terminals: [
        { id: 'outside', name: 'a', shellIntegrationCwd: '/p/wt-other' },
        { id: 'none', name: 'b' },
        { id: 'inside', name: 'c', shellPid: 10 },
      ],
      cwds: [[10, '/p/wt']],
    });
    expect(await uc.execute('/p/wt')).toEqual(['inside']);
  });

  it('still uses terminal-provided cwds when the cwd lookup fails', async () => {
    const { uc, cwds } = setup({
      terminals: [
        { id: 'si', name: 'a', shellPid: 10, shellIntegrationCwd: '/p/wt/a' },
        { id: 'cr', name: 'b', shellPid: 20, creationCwd: '/p/wt/b' },
        { id: 'none', name: 'c', shellPid: 30 },
      ],
    });
    cwds.cwdOf = async () => { throw new Error('lsof failed'); };
    expect(await uc.execute('/p/wt')).toEqual(['si', 'cr']);
  });

  it('returns each terminal id once even with duplicate snapshots', async () => {
    const { uc } = setup({
      terminals: [
        { id: 'dup', name: 'a', shellIntegrationCwd: '/p/wt/a' },
        { id: 'dup', name: 'a', shellIntegrationCwd: '/p/wt/b' },
      ],
    });
    expect(await uc.execute('/p/wt')).toEqual(['dup']);
  });

  it('includes agent terminal ids and deduplicates them against linked terminals', async () => {
    const { uc } = setup({ terminals: [{ id: 'linked', name: 'a', shellIntegrationCwd: '/p/wt' }] });
    expect(await uc.execute('/p/wt', { agentTerminalIds: ['linked', 'agent'] })).toEqual(['linked', 'agent']);
  });

  it('leaves a terminal to the deepest worktree when worktrees are nested', async () => {
    const { uc } = setup({
      terminals: [
        { id: 'outer', name: 'a', shellIntegrationCwd: '/p/wt/sub' },
        { id: 'inner', name: 'b', shellIntegrationCwd: '/p/wt/nested' },
      ],
    });
    expect(await uc.execute('/p/wt', { knownWorktreePaths: ['/p/wt', '/p/wt/nested'] })).toEqual(['outer']);
    expect(await uc.execute('/p/wt/nested', { knownWorktreePaths: ['/p/wt', '/p/wt/nested'] })).toEqual(['inner']);
  });
});
