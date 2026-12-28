import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsFor, closeTerminalsOnRemoveFor, commandsFor, DEFAULT_CLOSE_TERMINALS_ON_REMOVE, DEFAULT_MAXIMIZE_PANEL_ON_OPEN, deleteBranchOnRemoveFor, expandHome, maximizePanelOnOpenFor, parseWorktreeConfig, pollIntervalMsFor, scriptEnv, scriptFile, terminalLocationFor, WORKTREE_CONFIG_TEMPLATE, type WorktreeConfig } from '../../src/domain/scriptConfig';

function parsed(value: unknown): WorktreeConfig {
  const result = parseWorktreeConfig(JSON.stringify(value));
  if ('error' in result) throw new Error(result.error);
  return result.config;
}

describe('parseWorktreeConfig', () => {
  it('reads defaults and per-project phases', () => {
    const config = parsed({ $schema: 'x', default: { setup: ['a'] }, projects: { '/r': { teardown: ['b', 'c'] } } });
    expect(config.defaults).toEqual({ setup: ['a'] });
    expect(config.projects).toEqual([{ path: '/r', config: { teardown: ['b', 'c'] } }]);
  });

  it('accepts an empty object and the shipped template', () => {
    expect(parsed({})).toEqual({ defaults: {}, projects: [] });
    expect('config' in parseWorktreeConfig(WORKTREE_CONFIG_TEMPLATE)).toBe(true);
  });

  it('reads closeTerminalsOnRemove for default and projects', () => {
    const config = parsed({ default: { closeTerminalsOnRemove: false }, projects: { '/r': { closeTerminalsOnRemove: true } } });
    expect(config.defaults.closeTerminalsOnRemove).toBe(false);
    expect(config.projects).toEqual([{ path: '/r', config: { closeTerminalsOnRemove: true } }]);
  });

  it('ships a minimal template that does not override VS Code settings', () => {
    const config = parsed(JSON.parse(WORKTREE_CONFIG_TEMPLATE));
    expect(config.defaults).toEqual({ setup: [], teardown: [], closeTerminalsOnRemove: true, maximizePanelOnOpen: false });
    expect(config.terminalLocation).toBeUndefined();
    expect(config.pollIntervalMs).toBeUndefined();
    expect(config.deleteBranchOnRemove).toBeUndefined();
    expect(config.agents).toBeUndefined();
    expect(WORKTREE_CONFIG_TEMPLATE).toContain('"closeTerminalsOnRemove": true');
    expect(WORKTREE_CONFIG_TEMPLATE).toContain('"maximizePanelOnOpen": false');
  });

  it('reads terminal, poll, branch, agent and launch-command overrides', () => {
    const config = parsed({
      terminalLocation: 'editor',
      pollIntervalMs: 5000,
      deleteBranchOnRemove: 'always',
      agents: [{ id: 'x', label: 'X', processNames: ['x'], launchCommand: 'x' }],
      default: { launchCommands: { x: ' x --default ' } },
      projects: { '/r': { launchCommands: { x: 'x --project' } } },
    });
    expect(config.terminalLocation).toBe('editor');
    expect(config.pollIntervalMs).toBe(5000);
    expect(config.deleteBranchOnRemove).toBe('always');
    expect(config.agents).toEqual([{ id: 'x', label: 'X', processNames: ['x'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'x' }]);
    expect(config.defaults.launchCommands).toEqual({ x: 'x --default' });
    expect(config.projects).toEqual([{ path: '/r', config: { launchCommands: { x: 'x --project' } } }]);
  });

  it('keeps valid agents and records entry errors without rejecting the file', () => {
    const config = parsed({
      terminalLocation: 'editor',
      agents: [
        { id: 'claude', label: 'Claude Code', processNames: ['claude'], launchCommand: '/home/me/bin/claude' },
        { id: 'broken', label: 'Broken', processNames: ['broken'], launchCommand: ' ' },
      ],
    });
    expect(config.terminalLocation).toBe('editor');
    expect(config.agents?.find((a) => a.id === 'claude')?.launchCommand).toBe('/home/me/bin/claude');
    expect(config.agents?.find((a) => a.id === 'broken')?.launchCommand).toBeUndefined();
    expect(config.agentErrors).toEqual(['agents[1]: "launchCommand" must be a non-empty string.']);
  });

  it('reads maximizePanelOnOpen for default and projects', () => {
    const config = parsed({ default: { maximizePanelOnOpen: true }, projects: { '/r': { maximizePanelOnOpen: false } } });
    expect(config.defaults.maximizePanelOnOpen).toBe(true);
    expect(config.projects).toEqual([{ path: '/r', config: { maximizePanelOnOpen: false } }]);
  });

  it.each([
    ['not json', '{ nope', 'Not valid JSON'],
    ['an array at the top', '[]', 'top level'],
    ['an unknown top-level key', '{"setup":["a"]}', 'Unknown top-level key "setup"'],
    ['an unknown phase', '{"default":{"setpu":["a"]}}', 'unknown key "setpu"'],
    ['a string instead of a list', '{"default":{"setup":"npm ci"}}', '"default".setup must be a list'],
    ['a non-boolean default switch', '{"default":{"closeTerminalsOnRemove":"yes"}}', '"default".closeTerminalsOnRemove must be true or false'],
    ['a non-boolean project switch', '{"projects":{"/r":{"closeTerminalsOnRemove":1}}}', '"projects"."/r".closeTerminalsOnRemove must be true or false'],
    ['a non-boolean maximize switch', '{"default":{"maximizePanelOnOpen":"yes"}}', '"default".maximizePanelOnOpen must be true or false'],
    ['a non-boolean project maximize switch', '{"projects":{"/r":{"maximizePanelOnOpen":0}}}', '"projects"."/r".maximizePanelOnOpen must be true or false'],
    ['an unknown key in the allowed list hint', '{"default":{"maximize":true}}', 'expected "setup", "teardown", "closeTerminalsOnRemove", "maximizePanelOnOpen" or "launchCommands"'],
    ['an empty command', '{"default":{"setup":["  "]}}', 'non-empty command strings'],
    ['a non-object launchCommands', '{"default":{"launchCommands":[]}}', 'must be an object mapping agent ids to commands'],
    ['a blank launchCommand value', '{"default":{"launchCommands":{"claude":"  "}}}', 'must be a non-empty command string'],
    ['an invalid terminalLocation', '{"terminalLocation":"sidebar"}', '"terminalLocation" must be "panel" or "editor"'],
    ['an invalid pollIntervalMs', '{"pollIntervalMs":500}', '"pollIntervalMs" must be a number >= 1000'],
    ['a non-numeric pollIntervalMs', '{"pollIntervalMs":"3000"}', '"pollIntervalMs" must be a number >= 1000'],
    ['an invalid deleteBranchOnRemove', '{"deleteBranchOnRemove":"sometimes"}', '"deleteBranchOnRemove" must be "ask", "always" or "never"'],
    ['a non-array agents value', '{"agents":{}}', '"agents" must be an array of agent definitions'],
    ['projects as a list', '{"projects":[]}', '"projects" must be an object'],
    ['a project that is not an object', '{"projects":{"/r":["a"]}}', '"projects"."/r"'],
  ])('rejects %s', (_name, text, message) => {
    const result = parseWorktreeConfig(text);
    expect('error' in result && result.error).toContain(message);
  });
});

describe('commandsFor', () => {
  const config = parsed({ default: { setup: ['d1'], teardown: ['d2'] } });

  it('uses the default for a phase the project does not define', () => {
    expect(commandsFor(config, { setup: ['p'] }, 'setup')).toEqual(['p']);
    expect(commandsFor(config, { setup: ['p'] }, 'teardown')).toEqual(['d2']);
  });

  it('lets an empty list switch a phase off for one project', () => {
    expect(commandsFor(config, { teardown: [] }, 'teardown')).toEqual([]);
  });

  it('is empty without any configuration', () => {
    expect(commandsFor(parsed({}), undefined, 'setup')).toEqual([]);
  });
});

describe('closeTerminalsOnRemoveFor', () => {
  it('prefers the project value over the default and the built-in true', () => {
    const config = parsed({ default: { closeTerminalsOnRemove: true } });
    expect(DEFAULT_CLOSE_TERMINALS_ON_REMOVE).toBe(true);
    expect(closeTerminalsOnRemoveFor(config, { closeTerminalsOnRemove: false })).toBe(false);
  });

  it('falls back to the default when the project omits it', () => {
    expect(closeTerminalsOnRemoveFor(parsed({ default: { closeTerminalsOnRemove: false } }), {})).toBe(false);
  });

  it('falls back to true when both omit it', () => {
    expect(closeTerminalsOnRemoveFor(parsed({}), undefined)).toBe(true);
  });
});

describe('maximizePanelOnOpenFor', () => {
  it('prefers the project value over the default and the built-in false', () => {
    const config = parsed({ default: { maximizePanelOnOpen: false } });
    expect(DEFAULT_MAXIMIZE_PANEL_ON_OPEN).toBe(false);
    expect(maximizePanelOnOpenFor(parsed({ default: { maximizePanelOnOpen: false } }), { maximizePanelOnOpen: true })).toBe(true);
    expect(maximizePanelOnOpenFor(parsed({ default: { maximizePanelOnOpen: true } }), { maximizePanelOnOpen: false })).toBe(false);
    expect(maximizePanelOnOpenFor(config, { maximizePanelOnOpen: false })).toBe(false);
  });

  it('falls back to the default when the project omits it', () => {
    expect(maximizePanelOnOpenFor(parsed({ default: { maximizePanelOnOpen: true } }), {})).toBe(true);
  });

  it('falls back to false when both omit it', () => {
    expect(maximizePanelOnOpenFor(parsed({}), undefined)).toBe(false);
  });
});

describe('terminalLocationFor / pollIntervalMsFor / deleteBranchOnRemoveFor', () => {
  it('prefers the config file value and falls back otherwise', () => {
    expect(terminalLocationFor(parsed({ terminalLocation: 'editor' }), 'panel')).toBe('editor');
    expect(terminalLocationFor(parsed({}), 'panel')).toBe('panel');
    expect(pollIntervalMsFor(parsed({ pollIntervalMs: 5000 }), 3000)).toBe(5000);
    expect(pollIntervalMsFor(parsed({}), 3000)).toBe(3000);
    expect(deleteBranchOnRemoveFor(parsed({ deleteBranchOnRemove: 'always' }), 'ask')).toBe('always');
    expect(deleteBranchOnRemoveFor(parsed({}), 'ask')).toBe('ask');
  });
});

describe('agentsFor', () => {
  const fallback = [{ id: 'claude', label: 'Claude Code', processNames: ['claude'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'claude' }];

  it('uses fallback agents and applies project over default launch commands', () => {
    const config = parsed({
      default: { launchCommands: { claude: 'claude --default' } },
      projects: { '/r': { launchCommands: { claude: 'claude --project' } } },
    });
    expect(agentsFor(config, fallback, undefined)[0]?.launchCommand).toBe('claude --default');
    expect(agentsFor(config, fallback, { launchCommands: { claude: 'claude --project' } })[0]?.launchCommand).toBe('claude --project');
  });

  it('replaces fallback agents with config agents and keeps project overrides', () => {
    const config = parsed({
      agents: [{ id: 'codex', label: 'Codex', processNames: ['codex'], launchCommand: 'codex' }],
      projects: { '/r': { launchCommands: { codex: 'codex --fast' } } },
    });
    expect(agentsFor(config, fallback, { launchCommands: { codex: 'codex --fast' } })).toEqual([
      { id: 'codex', label: 'Codex', processNames: ['codex'], ignoreSubcommands: [], argsPatterns: [], launchCommand: 'codex --fast' },
    ]);
  });
});

describe('helpers', () => {
  it('expands only a leading ~', () => {
    expect(expandHome('~/code/app', '/home/me')).toBe('/home/me/code/app');
    expect(expandHome('~', '/home/me')).toBe('/home/me');
    expect(expandHome('/srv/~/x', '/home/me')).toBe('/srv/~/x');
    expect(expandHome('~other/x', '/home/me')).toBe('~other/x');
  });

  it('omits BRANCH for a detached worktree', () => {
    expect(scriptEnv({ worktreePath: '/w', primaryPath: '/p' })).toEqual({ WORKTREE_PATH: '/w', PRIMARY_PATH: '/p' });
    expect(scriptEnv({ worktreePath: '/w', primaryPath: '/p', branch: 'b' }).BRANCH).toBe('b');
  });

  it('builds a script that stops at the first failure and keeps quotes, ${} and odd values intact', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wa-script-'));
    try {
      const marker = join(dir, 'out');
      const script = scriptFile({
        cwd: dir,
        env: { BRANCH: "it's ${cwd} $HOME" },
        commands: [`cwd=mine; printf '%s|%s|%s' 'a b' "\${cwd}" "$BRANCH" > out`, 'false', 'touch never'],
      });
      const result = spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(readFileSync(marker, 'utf8')).toBe("a b|mine|it's ${cwd} $HOME");
      expect(existsSync(join(dir, 'never'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails instead of running in the wrong folder when cwd is missing', () => {
    const result = spawnSync('/bin/sh', ['-c', scriptFile({ cwd: '/nonexistent/wa', env: {}, commands: ['touch ran'] })], { encoding: 'utf8' });
    expect(result.status).not.toBe(0);
  });
});
