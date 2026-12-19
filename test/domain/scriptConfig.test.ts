import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandsFor, expandHome, parseScriptConfig, scriptEnv, scriptFile, SCRIPT_CONFIG_TEMPLATE, type ScriptConfig } from '../../src/domain/scriptConfig';

function parsed(value: unknown): ScriptConfig {
  const result = parseScriptConfig(JSON.stringify(value));
  if ('error' in result) throw new Error(result.error);
  return result.config;
}

describe('parseScriptConfig', () => {
  it('reads defaults and per-project phases', () => {
    const config = parsed({ $schema: 'x', default: { setup: ['a'] }, projects: { '/r': { teardown: ['b', 'c'] } } });
    expect(config.defaults).toEqual({ setup: ['a'] });
    expect(config.projects).toEqual([{ path: '/r', scripts: { teardown: ['b', 'c'] } }]);
  });

  it('accepts an empty object and the shipped template', () => {
    expect(parsed({})).toEqual({ defaults: {}, projects: [] });
    expect('config' in parseScriptConfig(SCRIPT_CONFIG_TEMPLATE)).toBe(true);
  });

  it.each([
    ['not json', '{ nope', 'Not valid JSON'],
    ['an array at the top', '[]', 'top level'],
    ['an unknown top-level key', '{"setup":["a"]}', 'Unknown top-level key "setup"'],
    ['an unknown phase', '{"default":{"setpu":["a"]}}', 'unknown key "setpu"'],
    ['a string instead of a list', '{"default":{"setup":"npm ci"}}', '"default".setup must be a list'],
    ['an empty command', '{"default":{"setup":["  "]}}', 'non-empty command strings'],
    ['projects as a list', '{"projects":[]}', '"projects" must be an object'],
    ['a project that is not an object', '{"projects":{"/r":["a"]}}', '"projects"."/r"'],
  ])('rejects %s', (_name, text, message) => {
    const result = parseScriptConfig(text);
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
