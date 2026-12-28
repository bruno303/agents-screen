import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const SCRIPT = resolve(ROOT, 'scripts', 'agent-check.sh');

function run(...args: string[]) {
  return spawnSync('bash', [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
}

const tempDirs: string[] = [];

function tempLintFile(): string {
  const dir = mkdtempSync(join(ROOT, 'test', 'agent-check-'));
  tempDirs.push(dir);
  const file = join(dir, 'lint-error.ts');
  writeFileSync(file, 'const unused = 1;\n');
  return file;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('scripts/agent-check.sh', () => {
  it('ignores files outside src and test', () => {
    const result = run('--file', 'README.md');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('ignores missing files', () => {
    const result = run('--file', 'src/does-not-exist.ts');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('exits 0 when --file has no paths', () => {
    const result = run('--file');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('accepts valid source and test files', () => {
    for (const file of ['src/domain/agents.ts', 'test/domain/agents.test.ts']) {
      const result = run('--file', file);
      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
    }
  });

  it('reports ESLint errors for the given file', () => {
    const file = tempLintFile();
    const result = run('--file', file);
    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('no-unused-vars');
  });
});
