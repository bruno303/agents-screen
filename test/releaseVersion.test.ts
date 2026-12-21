import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = resolve(process.cwd(), 'scripts', 'release-version.mjs');

function run(...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

function expectFailure(result: ReturnType<typeof run>) {
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).not.toBe('');
}

describe('release-version.mjs', () => {
  it('bumps the patch of the fallback when there is no tag', () => {
    const result = run('', '0.2.0');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('0.2.1\n');
    expect(result.stderr).toBe('');
  });

  it('bumps the patch numerically', () => {
    const result = run('v0.2.9', '0.2.0');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('0.2.10\n');
  });

  it('bumps the patch of the latest tag', () => {
    const result = run('v1.2.3', '0.2.0');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('1.2.4\n');
  });

  it('bumps the patch of package.json when it is ahead of the latest tag', () => {
    const result = run('v0.3.0', '0.4.0');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('0.4.1\n');
  });

  it('rejects an explicit version below the highest of tag and package.json', () => {
    expectFailure(run('v0.3.0', '0.4.0', '0.3.1'));
    expectFailure(run('v0.3.0', '0.4.0', '0.4.0'));
    const result = run('v0.3.0', '0.4.0', '0.4.1');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('0.4.1\n');
  });

  it('accepts an explicit requested version greater than the base', () => {
    const result = run('v0.2.0', '0.2.0', '0.3.0');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('0.3.0\n');
  });

  it('accepts an explicit requested version with no tag', () => {
    const result = run('', '0.2.0', '0.2.1');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('0.2.1\n');
  });

  it('treats an empty requested version as omitted', () => {
    const result = run('', '0.2.0', '');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('0.2.1\n');
  });

  it('fails when the requested version is equal to the base', () => {
    expectFailure(run('', '0.2.0', '0.2.0'));
  });

  it('fails when the requested version is lower than the base', () => {
    expectFailure(run('v0.2.1', '0.2.0', '0.2.0'));
  });

  it('fails on invalid requested versions', () => {
    for (const requested of ['v0.3.0', '0.3', '0.3.0-beta.1']) {
      expectFailure(run('v0.2.0', '0.2.0', requested));
    }
  });

  it('fails on invalid non-empty latest tags', () => {
    for (const tag of ['0.2.0', 'v0.2', 'release-v1.0.0']) {
      expectFailure(run(tag, '0.2.0'));
    }
  });

  it('fails on invalid fallback versions', () => {
    for (const fallback of ['v0.2.0', '0.2', '']) {
      expectFailure(run('', fallback));
    }
  });

  it('fails on missing arguments', () => {
    expectFailure(run());
    expectFailure(run(''));
  });
});
