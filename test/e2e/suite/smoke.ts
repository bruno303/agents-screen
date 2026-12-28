import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFile, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { AgentTerminal, ProjectNode, WorktreeNode } from '../../../src/domain/sidebarModel';
import type { TestApi } from '../../../src/entrypoints/extension';

const EXTENSION_ID = 'bruno-oliveira-812.vscode-worktree-agents';

export interface E2eTest { name: string; fn: () => Promise<void> }

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function runGit(args: string[]): Promise<void> {
  return new Promise((resolve) => {
    execFile('git', args, { timeout: 10_000, maxBuffer: 1024 * 1024 }, () => {
      resolve();
    });
  });
}

async function waitFor<T>(what: string, probe: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await sleep(500);
  }
}

let api: TestApi | undefined;
let openedTerminal: vscode.Terminal | undefined;

async function activate(): Promise<TestApi> {
  if (api) return api;
  const extension = vscode.extensions.getExtension<TestApi>(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} is not installed in the test host`);
  const exports = await extension.activate();
  assert.ok(exports, 'TestApi is only exported under ExtensionMode.Test');
  api = exports;
  return exports;
}

function fixtureProject(testApi: TestApi): ProjectNode {
  const main = realpathSync(join(env('WA_E2E_FIXTURE'), 'main'));
  const project = testApi.model().projects.find((p) => p.project.realPath === main);
  assert.ok(project, `fixture project ${main} is not in the model`);
  return project;
}

function featureWorktree(testApi: TestApi): WorktreeNode {
  const node = fixtureProject(testApi).worktrees.find((w) => w.worktree.path.endsWith('wt-feature'));
  assert.ok(node, 'wt-feature is not in the model');
  return node;
}

function claudeAgent(testApi: TestApi, terminalId: string): AgentTerminal | undefined {
  return featureWorktree(testApi).agents.find((a) => a.agentLabel === 'Claude Code' && a.terminalId === terminalId);
}

function scriptsConfigPath(): string {
  return join(env('XDG_CONFIG_HOME'), 'worktree-agents', 'scripts.json');
}

function writeScriptsConfig(config: object): void {
  mkdirSync(join(env('XDG_CONFIG_HOME'), 'worktree-agents'), { recursive: true });
  writeFileSync(scriptsConfigPath(), JSON.stringify(config));
}

let rowsSeq = 0;

// There is no API for the panel size. The pty size of a terminal follows the panel, so `stty size` reports it.
// Resizes are asynchronous: the command is re-sent every second until the marker file shows up.
async function rowsOf(terminal: vscode.Terminal): Promise<number> {
  const marker = join(env('WA_E2E_FIXTURE'), `rows-${++rowsSeq}`);
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    terminal.sendText(`stty size > "${marker}"`);
    const until = Date.now() + 1_000;
    while (Date.now() < until) {
      const text = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : '';
      if (text !== '') {
        rmSync(marker, { force: true });
        const rows = Number(text.split(/\s+/)[0]);
        assert.ok(Number.isInteger(rows) && rows > 0, `unexpected stty output: ${text}`);
        return rows;
      }
      await sleep(100);
    }
  }
  throw new Error('Timed out measuring the terminal rows');
}

const MAXIMIZED_ROW_DELTA = 10;

// The panel has no maximized-state API, and the toggle is applied asynchronously: wait for an
// observable pty height change so a slow transition is never mistaken for a completed one.
async function togglePanelHeight(reference: vscode.Terminal, before: number): Promise<number | undefined> {
  await vscode.commands.executeCommand('workbench.action.toggleMaximizedPanel');
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await sleep(400);
    const rows = await rowsOf(reference);
    if (Math.abs(rows - before) >= MAXIMIZED_ROW_DELTA) return rows;
  }
  return undefined;
}

// Leaves the panel visible and not maximized, verifying each transition through the reference terminal.
async function restoredRows(reference: vscode.Terminal): Promise<number> {
  reference.show();
  await sleep(500);
  let rows = await rowsOf(reference);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const toggled = await togglePanelHeight(reference, rows);
    if (toggled === undefined) continue;
    // Started maximized and the toggle restored it.
    if (toggled < rows) return toggled;
    // Started restored, so toggle back and confirm the height settles at the restored state.
    const restored = await togglePanelHeight(reference, toggled);
    if (restored !== undefined && restored < toggled) return restored;
    rows = restored ?? toggled;
  }
  throw new Error(`could not put the panel in the restored state (last measured ${rows} rows)`);
}

function createReference(): vscode.Terminal {
  return vscode.window.createTerminal({ name: 'maximize e2e reference', location: vscode.TerminalLocation.Panel });
}

async function waitForMaximized(terminal: vscode.Terminal, small: number): Promise<number> {
  let last = small;
  try {
    return await waitFor('the panel to be maximized', async () => {
      last = await rowsOf(terminal);
      return last >= small + MAXIMIZED_ROW_DELTA ? last : undefined;
    }, 30_000);
  } catch (error) {
    throw new Error(`the panel did not maximize: restored height ${small} rows, last measured ${last} rows`, { cause: error });
  }
}

// Opens from the wt-feature row, the same way a user clicks the terminal button. Concurrent opens
// are fired together, so the new terminals are counted rather than matched one command at a time.
async function openFromView(testApi: TestApi, count = 1): Promise<vscode.Terminal[]> {
  const node = testApi.worktreeNode(featureWorktree(testApi).worktree.path);
  assert.ok(node, 'no tree node for wt-feature');
  const before = new Set(vscode.window.terminals);
  await Promise.all(Array.from({ length: count }, () => vscode.commands.executeCommand('worktreeAgents.openTerminal', node)));
  return waitFor('the opened terminals', () => {
    const fresh = vscode.window.terminals.filter((t) => !before.has(t));
    return Promise.resolve(fresh.length >= count ? fresh : undefined);
  });
}

async function cleanupMaximize(terminals: vscode.Terminal[]): Promise<void> {
  for (const terminal of terminals) {
    if (vscode.window.terminals.includes(terminal)) terminal.dispose();
  }
  rmSync(scriptsConfigPath(), { force: true });
  await vscode.workspace.getConfiguration('worktreeAgents').update('terminalLocation', undefined, vscode.ConfigurationTarget.Global);
}

export const tests: E2eTest[] = [
  {
    name: 'every contributed command is registered',
    fn: async () => {
      await activate();
      const extension = vscode.extensions.getExtension(EXTENSION_ID);
      const commands = (extension?.packageJSON as { contributes: { commands: { command: string }[] } }).contributes.commands;
      const registered = new Set(await vscode.commands.getCommands(true));
      for (const { command } of commands) assert.ok(registered.has(command), `${command} is not registered`);
    },
  },
  {
    name: 'the workspace project lists the primary first and wt-feature second',
    fn: async () => {
      const testApi = await activate();
      await testApi.refreshAll();
      const project = fixtureProject(testApi);
      assert.equal(project.project.source, 'workspace');
      assert.equal(project.worktrees.length, 2);
      const [primary, second] = project.worktrees;
      assert.ok(primary, 'the primary worktree is missing');
      assert.ok(second, 'the wt-feature worktree is missing');
      assert.equal(primary.worktree.isPrimary, true);
      assert.ok(second.worktree.path.endsWith('wt-feature'));
    },
  },
  {
    name: 'Open Terminal Here opens a terminal in the worktree',
    fn: async () => {
      const testApi = await activate();
      const worktree = featureWorktree(testApi).worktree;
      const node = testApi.worktreeNode(worktree.path);
      assert.ok(node, 'no tree node for wt-feature');
      const before = new Set(vscode.window.terminals);
      await vscode.commands.executeCommand('worktreeAgents.openTerminal', node);
      const terminal = await waitFor('the new terminal', () => Promise.resolve(vscode.window.terminals.find((t) => !before.has(t))));
      const cwd = (terminal.creationOptions as vscode.TerminalOptions).cwd;
      const cwdPath = typeof cwd === 'string' ? cwd : cwd?.fsPath;
      assert.equal(cwdPath && realpathSync(cwdPath), worktree.realPath);
      openedTerminal = terminal;
    },
  },
  {
    name: 'an agent started in the terminal is detected, focusable and removed on exit',
    fn: async () => {
      const testApi = await activate();
      const terminal = openedTerminal;
      assert.ok(terminal, 'the previous test did not open a terminal');
      // Absolute paths, no shell variables, and no dependence on shell integration.
      terminal.sendText(`"${join(env('WA_E2E_FAKEBIN'), 'claude')}" "${env('WA_E2E_HOLD')}"`);

      const agent = await waitFor('a Claude Code agent under wt-feature', async () => {
        await testApi.refreshAgents();
        return featureWorktree(testApi).agents.find((a) => a.agentLabel === 'Claude Code');
      });

      await vscode.commands.executeCommand('worktreeAgents.focusTerminal', agent.terminalId);
      await waitFor('the terminal to be active', () => Promise.resolve(vscode.window.activeTerminal === terminal ? true : undefined), 5_000);
      assert.ok(claudeAgent(testApi, agent.terminalId));

      terminal.sendText('\u0003', false);
      await waitFor('the agent to disappear', async () => {
        await testApi.refreshAgents();
        return claudeAgent(testApi, agent.terminalId) ? undefined : true;
      });
    },
  },
  {
    // One launchable agent means no QuickPick: the command starts the single agent directly.
    // The launch command runs in a fresh terminal in the worktree, so the detector must list it.
    name: 'Start Agent Here opens a worktree terminal and runs the configured launch command',
    fn: async () => {
      const testApi = await activate();
      const config = vscode.workspace.getConfiguration('worktreeAgents');
      const previous = config.inspect('agents')?.globalValue;
      const launchCommand = `"${join(env('WA_E2E_FAKEBIN'), 'claude')}" "${env('WA_E2E_HOLD')}"`;
      await config.update('agents', [
        { id: 'claude', label: 'Claude Code', processNames: ['claude'], ignoreSubcommands: [], argsPatterns: [], launchCommand },
      ], vscode.ConfigurationTarget.Global);
      const worktree = featureWorktree(testApi).worktree;
      const node = testApi.worktreeNode(worktree.path);
      assert.ok(node, 'no tree node for wt-feature');
      await testApi.refreshAgents();
      const known = new Set(featureWorktree(testApi).agents.map((a) => a.terminalId));
      const before = new Set(vscode.window.terminals);
      let started: vscode.Terminal | undefined;
      try {
        await vscode.commands.executeCommand('worktreeAgents.startAgent', node);
        started = await waitFor('the terminal opened by Start Agent Here', () =>
          Promise.resolve(vscode.window.terminals.find((t) => !before.has(t))));
        const cwd = (started.creationOptions as vscode.TerminalOptions).cwd;
        const cwdPath = typeof cwd === 'string' ? cwd : cwd?.fsPath;
        assert.equal(cwdPath && realpathSync(cwdPath), worktree.realPath);

        const agent = await waitFor('the Claude Code agent started by Start Agent Here', async () => {
          await testApi.refreshAgents();
          return featureWorktree(testApi).agents.find((a) => a.agentLabel === 'Claude Code' && !known.has(a.terminalId));
        });
        assert.ok(claudeAgent(testApi, agent.terminalId), 'the agent row is not listed under wt-feature');
      } finally {
        // Stop the fake agent before disposing so no hold process outlives the terminal.
        started?.sendText('\u0003', false);
        await sleep(500);
        if (started && vscode.window.terminals.includes(started)) started.dispose();
        await config.update('agents', previous, vscode.ConfigurationTarget.Global);
      }
    },
  },
  {
    name: 'a terminal without an agent is listed as generic, focusable, and moves to agents while claude runs in it',
    fn: async () => {
      const testApi = await activate();
      const feature = featureWorktree(testApi).worktree;
      const node = testApi.worktreeNode(feature.path);
      assert.ok(node, 'no tree node for wt-feature');
      await testApi.refreshAgents();
      const known = new Set(featureWorktree(testApi).terminals.map((t) => t.terminalId));
      const outsideName = `e2e-outside-${Date.now()}`;
      let genericTerminal: vscode.Terminal | undefined;
      let outsideTerminal: vscode.Terminal | undefined;
      try {
        const beforeOpen = new Set(vscode.window.terminals);
        await vscode.commands.executeCommand('worktreeAgents.openTerminal', node);
        genericTerminal = await waitFor('the new terminal in wt-feature', () => Promise.resolve(vscode.window.terminals.find((t) => !beforeOpen.has(t))));
        const row = await waitFor('the generic row for the new terminal', async () => {
          await testApi.refreshAgents();
          return featureWorktree(testApi).terminals.find((t) => !known.has(t.terminalId));
        });
        assert.equal(featureWorktree(testApi).terminals.filter((t) => t.terminalId === row.terminalId).length, 1, 'the terminal is listed more than once');
        assert.ok(!featureWorktree(testApi).agents.some((a) => a.terminalId === row.terminalId), 'a plain shell is listed as an agent');

        // Outside every worktree, so it must not appear anywhere in the model.
        outsideTerminal = vscode.window.createTerminal({ name: outsideName, cwd: env('WA_E2E_FIXTURE') });
        await outsideTerminal.processId;
        await testApi.refreshAgents();
        const listed = testApi.model().projects.flatMap((p) => p.worktrees).flatMap((w) => w.terminals);
        assert.ok(!listed.some((t) => t.terminalName === outsideName), 'a terminal outside every worktree is listed');

        await vscode.commands.executeCommand('worktreeAgents.focusTerminal', row.terminalId);
        await waitFor('the generic terminal to be active', () => Promise.resolve(vscode.window.activeTerminal === genericTerminal ? true : undefined), 5_000);

        genericTerminal.sendText(`"${join(env('WA_E2E_FAKEBIN'), 'claude')}" "${env('WA_E2E_HOLD')}"`);
        await waitFor('the claude agent to take over the terminal', async () => {
          await testApi.refreshAgents();
          return claudeAgent(testApi, row.terminalId);
        });
        assert.ok(!featureWorktree(testApi).terminals.some((t) => t.terminalId === row.terminalId), 'the agent terminal is still listed as generic');

        genericTerminal.sendText('\u0003', false);
        await waitFor('the terminal to return to the generic list', async () => {
          await testApi.refreshAgents();
          const model = featureWorktree(testApi);
          const generic = model.terminals.some((t) => t.terminalId === row.terminalId);
          return generic && !claudeAgent(testApi, row.terminalId) ? true : undefined;
        });
      } finally {
        for (const terminal of [genericTerminal, outsideTerminal]) {
          if (terminal && vscode.window.terminals.includes(terminal)) terminal.dispose();
        }
      }
    },
  },
  {
    name: 'create and remove a worktree through the Git extension',
    fn: async () => {
      const testApi = await activate();
      const main = fixtureProject(testApi).project.path;
      const created = await testApi.createWorktree(main, { kind: 'newBranch', branch: 'e2e/new', base: 'main' });
      await testApi.refreshAll();
      const createdReal = realpathSync(created);
      assert.ok(fixtureProject(testApi).worktrees.some((w) => w.worktree.realPath === createdReal), 'created worktree is not listed');

      const result = await testApi.removeWorktree(main, created, { deleteBranch: true });
      await testApi.refreshAll();
      assert.ok(!fixtureProject(testApi).worktrees.some((w) => w.worktree.realPath === createdReal), 'removed worktree is still listed');
      assert.deepEqual(result.branch, { branch: 'e2e/new', status: 'deleted' });
      const branches = spawnSync('git', ['-C', main, 'branch', '--list', 'e2e/new'], { encoding: 'utf8' }).stdout.trim();
      assert.equal(branches, '', 'the branch was not deleted');
    },
  },
  {
    name: 'removing a worktree closes its linked terminals and keeps outside terminals open',
    fn: async () => {
      const testApi = await activate();
      const main = fixtureProject(testApi).project.path;
      const created = await testApi.createWorktree(main, { kind: 'newBranch', branch: 'e2e/close-terminals', base: 'main' });
      await testApi.refreshAll();
      const createdNode = testApi.worktreeNode(created);
      assert.ok(createdNode?.kind === 'worktree', 'no tree node for the created worktree');
      const createdTerminals: vscode.Terminal[] = [];
      let outsideTerminal: vscode.Terminal | undefined;
      try {
        const beforeFirst = new Set(vscode.window.terminals);
        await vscode.commands.executeCommand('worktreeAgents.openTerminal', createdNode);
        const agentTerminal = await waitFor('the first terminal in the created worktree', () => Promise.resolve(vscode.window.terminals.find((t) => !beforeFirst.has(t))));
        createdTerminals.push(agentTerminal);
        agentTerminal.sendText(`"${join(env('WA_E2E_FAKEBIN'), 'claude')}" "${env('WA_E2E_HOLD')}"`);
        await waitFor('a Claude Code agent under the created worktree', async () => {
          await testApi.refreshAgents();
          const node = testApi.worktreeNode(created);
          return node?.kind === 'worktree' && node.worktree.agents.some((a) => a.agentLabel === 'Claude Code') ? true : undefined;
        });

        const beforeSecond = new Set(vscode.window.terminals);
        await vscode.commands.executeCommand('worktreeAgents.openTerminal', testApi.worktreeNode(created));
        const secondTerminal = await waitFor('the second terminal in the created worktree', () => Promise.resolve(vscode.window.terminals.find((t) => !beforeSecond.has(t))));
        createdTerminals.push(secondTerminal);

        const mainNode = testApi.worktreeNode(main);
        assert.ok(mainNode, 'no tree node for the primary worktree');
        const beforeOutside = new Set(vscode.window.terminals);
        await vscode.commands.executeCommand('worktreeAgents.openTerminal', mainNode);
        outsideTerminal = await waitFor('the outside terminal in the primary worktree', () => Promise.resolve(vscode.window.terminals.find((t) => !beforeOutside.has(t))));

        await testApi.removeWorktree(main, created, { deleteBranch: true, closeTerminals: true });

        await waitFor('the created worktree terminals to close', () =>
          Promise.resolve(createdTerminals.every((t) => !vscode.window.terminals.includes(t)) ? true : undefined));
        assert.ok(vscode.window.terminals.includes(outsideTerminal), 'the outside terminal was closed');
        await waitFor('the created worktree folder to be removed', () => Promise.resolve(existsSync(created) ? undefined : true));
      } finally {
        for (const terminal of [...createdTerminals, ...(outsideTerminal ? [outsideTerminal] : [])]) {
          if (vscode.window.terminals.includes(terminal)) terminal.dispose();
        }
        await runGit(['-C', main, 'worktree', 'remove', '--force', created]);
        await runGit(['-C', main, 'branch', '-D', 'e2e/close-terminals']);
      }
    },
  },
  {
    name: 'creating from a branch already checked out in another worktree is rejected',
    fn: async () => {
      const testApi = await activate();
      const main = fixtureProject(testApi).project.path;
      await assert.rejects(
        testApi.createWorktree(main, { kind: 'existingBranch', branch: 'feature' }),
        /already checked out/,
      );
    },
  },
  {
    name: 'create and remove a worktree on a free existing local branch',
    fn: async () => {
      const testApi = await activate();
      const main = fixtureProject(testApi).project.path;
      let created: string | undefined;
      try {
        created = await testApi.createWorktree(main, { kind: 'existingBranch', branch: 'e2e-local' });
        await testApi.refreshAll();
        const createdReal = realpathSync(created);
        assert.ok(fixtureProject(testApi).worktrees.some((w) => w.worktree.realPath === createdReal), 'created worktree is not listed');
        const branch = spawnSync('git', ['-C', created, 'branch', '--show-current'], { encoding: 'utf8' }).stdout.trim();
        assert.equal(branch, 'e2e-local');
      } finally {
        if (created !== undefined && existsSync(created)) {
          await testApi.removeWorktree(main, created, { deleteBranch: true });
        }
        spawnSync('git', ['-C', main, 'branch', '-D', 'e2e-local']);
        await testApi.refreshAll();
      }
    },
  },
  {
    name: 'create and remove a worktree tracking a remote branch',
    fn: async () => {
      const testApi = await activate();
      const main = fixtureProject(testApi).project.path;
      let created: string | undefined;
      try {
        const configured = spawnSync('git', ['-C', main, 'config', 'branch.autoSetupMerge', 'false'], { encoding: 'utf8' });
        assert.equal(configured.status, 0, configured.stderr);
        created = await testApi.createWorktree(main, { kind: 'trackingBranch', branch: 'e2e-remote', remoteRef: 'origin/e2e-remote' });
        await testApi.refreshAll();
        const createdReal = realpathSync(created);
        assert.ok(fixtureProject(testApi).worktrees.some((w) => w.worktree.realPath === createdReal), 'created worktree is not listed');
        const local = spawnSync('git', ['-C', main, 'branch', '--list', 'e2e-remote'], { encoding: 'utf8' }).stdout.trim();
        assert.ok(local.includes('e2e-remote'), 'the local branch was not created');
        const branch = spawnSync('git', ['-C', created, 'branch', '--show-current'], { encoding: 'utf8' }).stdout.trim();
        assert.equal(branch, 'e2e-remote');
        const upstream = spawnSync('git', ['-C', created, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], { encoding: 'utf8' }).stdout.trim();
        assert.equal(upstream, 'origin/e2e-remote');
      } finally {
        if (created !== undefined && existsSync(created)) {
          await testApi.removeWorktree(main, created, { deleteBranch: true });
        }
        spawnSync('git', ['-C', main, 'branch', '-D', 'e2e-remote']);
        await testApi.refreshAll();
      }
    },
  },
  {
    // Through the real Git extension and a real Task: the teardown of the user's config must not run for a removal
    // that is still waiting for the user to accept losing uncommitted work.
    name: 'a dirty worktree is refused before its teardown runs, and removed with it once forced',
    fn: async () => {
      const testApi = await activate();
      const main = fixtureProject(testApi).project.path;
      const marker = join(env('WA_E2E_FIXTURE'), 'teardown-marker');
      const configDir = join(env('XDG_CONFIG_HOME'), 'worktree-agents');
      mkdirSync(configDir, { recursive: true });
      writeFileSync(join(configDir, 'scripts.json'), JSON.stringify({ default: { teardown: [`printf '%s' "$BRANCH" > "${marker}"`] } }));
      try {
        const created = await testApi.createWorktree(main, { kind: 'newBranch', branch: 'e2e/dirty', base: 'main' });
        writeFileSync(join(created, 'unsaved.txt'), 'work in progress\n');

        await assert.rejects(testApi.removeWorktree(main, created), { name: 'DirtyWorktreeError' });
        assert.ok(existsSync(created), 'the worktree was removed without confirmation');
        assert.ok(!existsSync(marker), 'the teardown ran before the user confirmed');

        await testApi.removeWorktree(main, created, { force: true });
        assert.ok(!existsSync(created), 'the forced removal left the worktree behind');
        assert.equal(readFileSync(marker, 'utf8'), 'e2e/dirty');
      } finally {
        rmSync(join(configDir, 'scripts.json'), { force: true });
        spawnSync('git', ['-C', main, 'branch', '-D', 'e2e/dirty']);
      }
    },
  },
  {
    // The only proof that a Task built in code, with no tasks.json, runs, reports its exit code and gets the env.
    name: 'setup and teardown scripts run as tasks and report their exit code',
    fn: async () => {
      const testApi = await activate();
      const cwd = join(env('WA_E2E_FIXTURE'), 'main');
      const marker = join(cwd, '.e2e-script-marker');

      const ok = await testApi.runScript({ cwd, env: { BRANCH: 'e2e/branch' }, commands: [`printf '%s' "$BRANCH" > "${marker}"`] });
      assert.equal(ok.exitCode, 0);
      assert.equal(readFileSync(marker, 'utf8'), 'e2e/branch');

      const failed = await testApi.runScript({ cwd, env: {}, commands: ['exit 3', `rm -f "${marker}"`] });
      assert.equal(failed.exitCode, 3);
      assert.ok(existsSync(marker), 'a command after the failing one still ran');
      spawnSync('rm', ['-f', marker]);
    },
  },
  {
    // User commands must reach /bin/sh untouched: VS Code would otherwise rewrite ${cwd} and drop the quotes around 'a b'.
    name: 'script commands are not altered by task quoting or variable substitution',
    fn: async () => {
      const testApi = await activate();
      const cwd = join(env('WA_E2E_FIXTURE'), 'main');
      const marker = join(cwd, '.e2e-quoting-marker');

      const run = await testApi.runScript({
        cwd,
        env: { BRANCH: "it's ${cwd}" },
        commands: [`cwd=mine; printf '%s|%s|%s' 'a b' "\${cwd}" "$BRANCH" > "${marker}"`],
      });
      assert.equal(run.exitCode, 0);
      assert.equal(readFileSync(marker, 'utf8'), "a b|mine|it's ${cwd}");
      spawnSync('rm', ['-f', marker]);
    },
  },
  {
    // VS Code would reject or rewrite a task cwd that is missing or contains ${...}; the task starts in homedir()
    // and the script cd's to the real worktree path itself.
    name: 'scripts run from homedir when the worktree path is missing or looks like a VS Code variable',
    fn: async () => {
      const testApi = await activate();
      const fixture = env('WA_E2E_FIXTURE');

      const missing = await testApi.runScript({ cwd: join(fixture, 'missing-worktree'), env: {}, commands: ['pwd'] });
      assert.notEqual(missing.exitCode, undefined, 'the task did not start for a missing worktree folder');
      assert.notEqual(missing.exitCode, 0);

      const weird = join(fixture, 'wt-${env:HOME}');
      const marker = join(fixture, 'weird-cwd-marker');
      mkdirSync(weird, { recursive: true });
      try {
        const run = await testApi.runScript({ cwd: weird, env: { MARKER: marker }, commands: ['pwd > "$MARKER"'] });
        assert.equal(run.exitCode, 0);
        assert.equal(readFileSync(marker, 'utf8').trim(), weird);
      } finally {
        rmSync(weird, { recursive: true, force: true });
        rmSync(marker, { force: true });
      }
    },
  },
  {
    name: 'opening from the view does not maximize the panel without maximizePanelOnOpen',
    fn: async () => {
      const testApi = await activate();
      const reference = createReference();
      const created = [reference];
      try {
        const small = await restoredRows(reference);
        const [opened] = await openFromView(testApi);
        assert.ok(opened, 'no terminal was opened');
        created.push(opened);
        await sleep(2000);
        const rows = await rowsOf(opened);
        assert.ok(rows <= small + 3, `the panel grew to ${rows} rows (small is ${small})`);
      } finally {
        await cleanupMaximize(created);
      }
    },
  },
  {
    name: 'with default true, opening from the view maximizes a restored panel',
    fn: async () => {
      const testApi = await activate();
      const reference = createReference();
      const created = [reference];
      try {
        writeScriptsConfig({ default: { maximizePanelOnOpen: true } });
        const small = await restoredRows(reference);
        const [opened] = await openFromView(testApi);
        assert.ok(opened, 'no terminal was opened');
        created.push(opened);
        await waitForMaximized(opened, small);
      } finally {
        await cleanupMaximize(created);
      }
    },
  },
  {
    name: 'opening another terminal while the panel is maximized keeps it maximized',
    fn: async () => {
      const testApi = await activate();
      const reference = createReference();
      const created = [reference];
      try {
        writeScriptsConfig({ default: { maximizePanelOnOpen: true } });
        const small = await restoredRows(reference);
        const [first] = await openFromView(testApi);
        assert.ok(first, 'no first terminal was opened');
        created.push(first);
        await waitForMaximized(first, small);

        const [second] = await openFromView(testApi);
        assert.ok(second, 'no second terminal was opened');
        created.push(second);
        await waitForMaximized(second, small);
        await sleep(2000);
        const rows = await rowsOf(second);
        assert.ok(rows >= small + MAXIMIZED_ROW_DELTA, `the second open toggled the panel back to ${rows} rows (small is ${small})`);
      } finally {
        await cleanupMaximize(created);
      }
    },
  },
  {
    name: 'with default true, opening from the view maximizes the panel when it was closed',
    fn: async () => {
      const testApi = await activate();
      const reference = createReference();
      const created = [reference];
      try {
        writeScriptsConfig({ default: { maximizePanelOnOpen: true } });
        const small = await restoredRows(reference);
        await vscode.commands.executeCommand('workbench.action.closePanel');
        await sleep(1000);
        const [opened] = await openFromView(testApi);
        assert.ok(opened, 'no terminal was opened');
        created.push(opened);
        await waitForMaximized(opened, small);
      } finally {
        await cleanupMaximize(created);
      }
    },
  },
  {
    name: 'focusing an existing agent terminal does not maximize the panel',
    fn: async () => {
      const testApi = await activate();
      const reference = createReference();
      const created = [reference];
      try {
        // Started without the option, so the agent exists before the setting is turned on.
        const [opened] = await openFromView(testApi);
        assert.ok(opened, 'no terminal was opened');
        created.push(opened);
        opened.sendText(`"${join(env('WA_E2E_FAKEBIN'), 'claude')}" "${env('WA_E2E_HOLD')}"`);
        const agent = await waitFor('a Claude Code agent under wt-feature', async () => {
          await testApi.refreshAgents();
          return featureWorktree(testApi).agents.find((a) => a.agentLabel === 'Claude Code');
        });

        writeScriptsConfig({ default: { maximizePanelOnOpen: true } });
        const small = await restoredRows(reference);
        await vscode.commands.executeCommand('worktreeAgents.focusTerminal', agent.terminalId);
        await sleep(2000);
        const rows = await rowsOf(reference);
        assert.ok(rows <= small + 3, `focusing the agent grew the panel to ${rows} rows (small is ${small})`);
        opened.sendText('\u0003', false);
      } finally {
        await cleanupMaximize(created);
      }
    },
  },
  {
    name: 'a project set to false overrides default true',
    fn: async () => {
      const testApi = await activate();
      const reference = createReference();
      const created = [reference];
      try {
        const main = realpathSync(join(env('WA_E2E_FIXTURE'), 'main'));
        writeScriptsConfig({ default: { maximizePanelOnOpen: true }, projects: { [main]: { maximizePanelOnOpen: false } } });
        const small = await restoredRows(reference);
        const [opened] = await openFromView(testApi);
        assert.ok(opened, 'no terminal was opened');
        created.push(opened);
        await sleep(2000);
        const rows = await rowsOf(opened);
        assert.ok(rows <= small + 3, `the panel grew to ${rows} rows (small is ${small})`);
      } finally {
        await cleanupMaximize(created);
      }
    },
  },
  {
    name: 'with terminalLocation editor the panel is not maximized',
    fn: async () => {
      const testApi = await activate();
      const reference = createReference();
      const created = [reference];
      try {
        await vscode.workspace.getConfiguration('worktreeAgents').update('terminalLocation', 'editor', vscode.ConfigurationTarget.Global);
        writeScriptsConfig({ default: { maximizePanelOnOpen: true } });
        const small = await restoredRows(reference);
        const [opened] = await openFromView(testApi);
        assert.ok(opened, 'no terminal was opened');
        created.push(opened);
        assert.equal((opened.creationOptions as vscode.TerminalOptions).location, vscode.TerminalLocation.Editor);
        await sleep(2000);
        const rows = await rowsOf(reference);
        assert.ok(rows <= small + 3, `the panel grew to ${rows} rows (small is ${small})`);
      } finally {
        await cleanupMaximize(created);
      }
    },
  },
  {
    name: 'two concurrent opens leave the panel maximized',
    fn: async () => {
      const testApi = await activate();
      const reference = createReference();
      const created = [reference];
      try {
        writeScriptsConfig({ default: { maximizePanelOnOpen: true } });
        const small = await restoredRows(reference);
        const opened = await openFromView(testApi, 2);
        created.push(...opened);
        const last = opened[opened.length - 1];
        assert.ok(last, 'no terminal was opened');
        await waitForMaximized(last, small);
        await sleep(2000);
        const rows = await rowsOf(last);
        assert.ok(rows >= small + MAXIMIZED_ROW_DELTA, `the panel ended at ${rows} rows after two opens (small is ${small})`);
      } finally {
        await cleanupMaximize(created);
      }
    },
  },
];
