import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENTS } from '../src/domain/agents';
import { AGENTS_SETTING, CONFIG_SECTION, DEFAULT_DELETE_BRANCH_POLICY, DELETE_BRANCH_SETTING, POLL_INTERVAL_SETTING, TERMINAL_LOCATION_SETTING } from '../src/infrastructure/vscode/settingKeys';

/**
 * `vsce` ships every file that .vscodeignore does not exclude, so adding a dev
 * file silently widens the published package. This test pins the manifest
 * invariants and the published file list.
 */
const VSCE = resolve(process.cwd(), 'node_modules', '@vscode', 'vsce', 'vsce');

const EXPECTED_FILES = [
  'CHANGELOG.md',
  'LICENSE',
  'README.md',
  'dist/extension.js',
  'media/agents/claude.svg',
  'media/agents/opencode.svg',
  'media/icon.png',
  'media/worktree-agents.svg',
  'package.json',
  'schemas/scripts.schema.json',
].sort();

interface Manifest {
  name: string;
  publisher: string;
  version: string;
  main: string;
  extensionKind: string[];
  engines: { vscode: string };
  capabilities: { virtualWorkspaces: boolean; untrustedWorkspaces: { supported: unknown } };
  dependencies?: unknown;
  scripts: Record<string, string>;
  devDependencies: Record<string, string>;
  contributes: {
    commands: { command: string; category?: string }[];
    menus: Record<string, { command: string; when?: string; group?: string }[]>;
    viewsWelcome: { contents: string; when?: string }[];
    jsonValidation: { fileMatch: string; url: string }[];
    configuration: {
      properties: Record<string, {
        default?: unknown;
        minimum?: number;
        items?: {
          required?: string[];
          additionalProperties?: boolean;
          properties?: Record<string, { type?: string; minLength?: number; description?: string }>;
        };
      }>;
    };
  };
}

const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as Manifest;

function numericParts(version: string): number[] {
  return version
    .replace(/^[^\d]*/, '')
    .split('.')
    .map((part) => Number.parseInt(part, 10));
}

function compareVersions(a: string, b: string): number {
  const left = numericParts(a);
  const right = numericParts(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

function publishedFiles(): string[] {
  const result = spawnSync(process.execPath, [VSCE, 'ls', '--no-dependencies'], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });

  if (result.status !== 0) {
    throw new Error(`vsce ls failed: ${result.stderr || result.stdout}`);
  }

  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .sort();
}

describe('manifest invariants', () => {
  it('has the expected identity', () => {
    expect(manifest.name).toBe('vscode-worktree-agents');
    expect(manifest.publisher).toBe('bruno-oliveira-812');
    expect(manifest.engines.vscode).toBe('^1.141.0');
    expect(manifest.main).toBe('./dist/extension.js');
    expect(manifest.extensionKind).toEqual(['workspace']);
  });

  it('pins @types/vscode exactly and not newer than the engine floor', () => {
    const types = manifest.devDependencies['@types/vscode'];
    if (types === undefined) throw new Error('expected @types/vscode in devDependencies');
    expect(types).toBe('1.140.0');
    expect(compareVersions(types, manifest.engines.vscode)).toBeLessThanOrEqual(0);
  });

  it('declares capabilities and no runtime dependencies', () => {
    expect(manifest.capabilities.virtualWorkspaces).toBe(false);
    expect(manifest.capabilities.untrustedWorkspaces.supported).toBe(false);
    expect(manifest.dependencies).toBeUndefined();
  });

  it('keeps the E2E tooling out of the published package', () => {
    expect(manifest.devDependencies['@vscode/test-electron']).toBeTruthy();
    expect(publishedFiles().filter((file) => file.startsWith('dist-e2e/') || file.startsWith('test/'))).toEqual([]);
  });

  it('validates the scripts file against the shipped schema', () => {
    const [validation] = manifest.contributes.jsonValidation;
    expect(validation?.fileMatch).toBe('**/worktree-agents/scripts.json');
    expect(existsSync(resolve(process.cwd(), validation?.url ?? ''))).toBe(true);
    expect(publishedFiles()).toContain('schemas/scripts.schema.json');
  });

  it('offers the scripts editor in the palette and as a button in the view title', () => {
    expect(manifest.contributes.commands.map((c) => c.command)).toContain('worktreeAgents.editScripts');
    const entry = manifest.contributes.menus['view/title']?.find((i) => i.command === 'worktreeAgents.editScripts');
    expect(entry?.group).toMatch(/^navigation/);
    expect(manifest.contributes.menus.commandPalette).not.toContainEqual({ command: 'worktreeAgents.editScripts', when: 'false' });
  });

  it('has the standard scripts', () => {
    for (const script of [
      'vscode:prepublish',
      'build',
      'watch',
      'typecheck',
      'lint',
      'lint:fix',
      'knip',
      'test',
      'test:coverage',
      'test:watch',
      'ci',
      'package',
      'build:e2e',
      'test:e2e',
    ]) {
      expect(manifest.scripts[script], script).toBeTruthy();
    }
  });
});

const KNOWN_CONTEXT_KEYS = new Set([
  'view',
  'viewItem',
  'worktreeAgents.hasProjects',
  'worktreeAgents.unsupportedPlatform',
]);

function whenKeys(when: string): string[] {
  // Regex literals (/.../) and `== value` operands are values, not keys.
  const withoutValues = when.replace(/\/(?:\\.|[^/\\])+\//g, '').replace(/(?:==|!=)\s*[\w.]+/g, '');
  return withoutValues.match(/[A-Za-z][A-Za-z0-9_.]*/g)?.filter((token) => !['true', 'false'].includes(token)) ?? [];
}

describe('contributions agree with the code', () => {
  const declared = new Set(manifest.contributes.commands.map((c) => c.command));

  it('gives every command the Worktree Agents category and prefix', () => {
    for (const command of manifest.contributes.commands) {
      expect(command.command.startsWith(`${CONFIG_SECTION}.`)).toBe(true);
      expect(command.category).toBe('Worktree Agents');
    }
  });

  it('only references declared commands in menus and welcome views', () => {
    for (const [menu, items] of Object.entries(manifest.contributes.menus)) {
      for (const item of items) {
        expect(declared.has(item.command), `${menu}: ${item.command}`).toBe(true);
      }
    }
    for (const welcome of manifest.contributes.viewsWelcome) {
      for (const match of welcome.contents.matchAll(/\(command:([^)]+)\)/g)) {
        const command = match[1];
        if (command === undefined) throw new Error('expected a command in the welcome view contents');
        expect(declared.has(command), command).toBe(true);
      }
    }
  });

  it('uses only known context keys in when clauses', () => {
    const clauses = [
      ...Object.values(manifest.contributes.menus).flat().map((item) => item.when),
      ...manifest.contributes.viewsWelcome.map((welcome) => welcome.when),
    ].filter((when): when is string => when !== undefined);
    for (const when of clauses) {
      for (const key of whenKeys(when)) {
        expect(KNOWN_CONTEXT_KEYS.has(key), `${key} in "${when}"`).toBe(true);
      }
    }
  });

  it('hides focusTerminal from the palette and offers diagnostics in the view overflow', () => {
    expect(manifest.contributes.menus.commandPalette).toContainEqual({ command: 'worktreeAgents.focusTerminal', when: 'false' });
    const entry = manifest.contributes.menus['view/title']?.find((item) => item.command === 'worktreeAgents.diagnostics');
    expect(entry).toBeDefined();
    expect(entry?.group).not.toMatch(/^navigation/);
    expect(declared.has('worktreeAgents.diagnostics')).toBe(true);
  });

  it('offers create on projects and remove on linked worktrees, both hidden from the palette', () => {
    const items = manifest.contributes.menus['view/item/context'];
    if (items === undefined) throw new Error('expected a view/item/context menu');
    const create = items.find((i) => i.command === 'worktreeAgents.createWorktree' && i.group?.startsWith('inline'));
    expect(create?.when).toContain('viewItem =~ /^project\\./');
    const remove = items.find((i) => i.command === 'worktreeAgents.removeWorktree');
    expect(remove?.when).toContain('viewItem == worktree.linked');
    for (const command of ['worktreeAgents.createWorktree', 'worktreeAgents.removeWorktree']) {
      expect(declared.has(command)).toBe(true);
      expect(manifest.contributes.menus.commandPalette).toContainEqual({ command, when: 'false' });
    }
  });

  it('offers startAgent inline and in the context menu on projects and non-missing worktrees', () => {
    const items = manifest.contributes.menus['view/item/context'];
    if (items === undefined) throw new Error('expected a view/item/context menu');
    expect(declared.has('worktreeAgents.startAgent')).toBe(true);
    expect(manifest.contributes.menus.commandPalette).toContainEqual({ command: 'worktreeAgents.startAgent', when: 'false' });

    const inline = items.filter((i) => i.command === 'worktreeAgents.startAgent' && i.group?.startsWith('inline'));
    expect(inline).toHaveLength(1);
    expect(inline[0]?.when).toContain('viewItem =~ /^project\\./');
    expect(inline[0]?.when).toContain('viewItem =~ /^worktree\\.(primary|linked)$/');

    const context = items.filter((i) => i.command === 'worktreeAgents.startAgent' && !i.group?.startsWith('inline'));
    expect(context).toHaveLength(2);
    for (const entry of context) expect(entry.group).toMatch(/^1_open/);
    const whens = context.map((i) => i.when ?? '');
    expect(whens.some((when) => when.includes('viewItem =~ /^project\\./'))).toBe(true);
    expect(whens.some((when) => when.includes('viewItem =~ /^worktree\\.(primary|linked)$/'))).toBe(true);
  });

  it('declares launchCommand as an optional agent property and defaults it for the built-ins', () => {
    const prop = manifest.contributes.configuration.properties[AGENTS_SETTING];
    if (prop === undefined) throw new Error('expected the agents setting');
    const items = prop.items;
    if (items === undefined) throw new Error('expected the agents items schema');
    expect(items.additionalProperties).toBe(false);
    expect(items.required).toEqual(['id', 'label', 'processNames']);
    expect(items.properties?.launchCommand).toEqual({
      type: 'string',
      minLength: 1,
      description: 'Command typed into the terminal to start this agent. Agents without it are detected but not offered by Start Agent Here.',
    });
    const defaults = prop.default as { id: string; launchCommand?: string }[] | undefined;
    if (!Array.isArray(defaults)) throw new Error('expected the agents default array');
    for (const agent of defaults) {
      if (agent.id === 'claude') expect(agent.launchCommand).toBe('claude');
      if (agent.id === 'opencode') expect(agent.launchCommand).toBe('opencode');
    }
  });

  it('declares exactly the settings the code reads', () => {
    expect(Object.keys(manifest.contributes.configuration.properties).sort()).toEqual(
      [TERMINAL_LOCATION_SETTING, AGENTS_SETTING, POLL_INTERVAL_SETTING, DELETE_BRANCH_SETTING].sort(),
    );
  });

  it('defaults deleteBranchOnRemove to the code default', () => {
    expect(manifest.contributes.configuration.properties[DELETE_BRANCH_SETTING]?.default).toBe(DEFAULT_DELETE_BRANCH_POLICY);
  });

  it('defaults worktreeAgents.agents to DEFAULT_AGENTS', () => {
    expect(manifest.contributes.configuration.properties[AGENTS_SETTING]?.default).toEqual(DEFAULT_AGENTS);
  });

  it('bounds the poll interval at 1000 ms', () => {
    const prop = manifest.contributes.configuration.properties[POLL_INTERVAL_SETTING];
    if (prop === undefined) throw new Error('expected the poll interval setting');
    expect(prop.default).toBe(3000);
    expect(prop.minimum).toBe(1000);
  });
});

describe('published package contents', () => {
  it('has the vsce CLI available', () => {
    expect(existsSync(VSCE)).toBe(true);
  });

  it('contains exactly the intended files', () => {
    expect(publishedFiles()).toEqual(EXPECTED_FILES);
  });
});
