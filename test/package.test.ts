import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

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
  'media/worktree-agents.svg',
  'package.json',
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
    expect(types).toBe('1.140.0');
    expect(compareVersions(types, manifest.engines.vscode)).toBeLessThanOrEqual(0);
  });

  it('declares capabilities and no runtime dependencies', () => {
    expect(manifest.capabilities.virtualWorkspaces).toBe(false);
    expect(manifest.capabilities.untrustedWorkspaces.supported).toBe(false);
    expect(manifest.dependencies).toBeUndefined();
  });

  it('has the standard scripts', () => {
    for (const script of [
      'vscode:prepublish',
      'build',
      'watch',
      'typecheck',
      'lint',
      'lint:fix',
      'test',
      'test:watch',
      'ci',
      'package',
    ]) {
      expect(manifest.scripts[script], script).toBeTruthy();
    }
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
