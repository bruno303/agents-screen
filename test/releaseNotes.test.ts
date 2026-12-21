import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve(process.cwd(), 'scripts', 'release-notes.mjs');

const CHANGELOG = `# Changelog

Intro.

## [Unreleased]

### Added

- Upcoming change.

## [0.2.0] - 2026-12-20

### Added

- Versioned feature.

### Fixed

- Versioned fix.

## [0.1.0]

- Initial release.
`;

const VERSION_020_SECTION = `### Added

- Versioned feature.

### Fixed

- Versioned fix.`;

const UNRELEASED_SECTION = `### Added

- Upcoming change.`;

const tempDirs: string[] = [];

function tempChangelog(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'release-notes-'));
  tempDirs.push(dir);
  writeFileSync(join(dir, 'CHANGELOG.md'), content);
  return dir;
}

function run(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

function expectFailure(result: ReturnType<typeof run>) {
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).not.toBe('');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('release-notes.mjs', () => {
  it('extracts only the matching versioned section', () => {
    const dir = tempChangelog(CHANGELOG);
    const result = run(dir, '0.2.0');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`${VERSION_020_SECTION}\n`);
    expect(result.stderr).toBe('');
  });

  it('falls back to Unreleased when the version section is missing', () => {
    const dir = tempChangelog(CHANGELOG);
    const result = run(dir, '0.3.0');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`${UNRELEASED_SECTION}\n`);
  });

  it('renames Unreleased when preparing a new version', () => {
    const dir = tempChangelog(CHANGELOG);
    const result = run(dir, '0.3.0', '--prepare');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`${UNRELEASED_SECTION}\n`);

    const updated = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8');
    expect(updated).toMatch(/^## \[0\.3\.0\] - \d{4}-\d{2}-\d{2}$/m);
    const restored = updated.replace(/^## \[0\.3\.0\] - \d{4}-\d{2}-\d{2}$/m, '## [Unreleased]');
    expect(restored).toBe(CHANGELOG);
  });

  it('does not rewrite the file when preparing an existing version', () => {
    const dir = tempChangelog(CHANGELOG);
    const result = run(dir, '0.2.0', '--prepare');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`${VERSION_020_SECTION}\n`);
    expect(readFileSync(join(dir, 'CHANGELOG.md'), 'utf8')).toBe(CHANGELOG);
  });

  it('fails on an empty section', () => {
    const versionDir = tempChangelog(`# Changelog\n\n## [0.3.0]\n\n## [0.2.0]\n\n- Old.\n`);
    expectFailure(run(versionDir, '0.3.0'));

    const unreleasedDir = tempChangelog(`# Changelog\n\n## [Unreleased]\n\n## [0.2.0]\n\n- Old.\n`);
    expectFailure(run(unreleasedDir, '0.3.0'));
  });

  it('fails when no version or Unreleased section exists', () => {
    const dir = tempChangelog(`# Changelog\n\n## [0.2.0]\n\n- Old.\n`);
    expectFailure(run(dir, '0.3.0'));
    expectFailure(run(dir, '0.3.0', '--prepare'));
  });

  it('fails when CHANGELOG.md is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-notes-'));
    tempDirs.push(dir);
    expectFailure(run(dir, '0.2.0'));
  });

  it('fails on missing or invalid version arguments', () => {
    const dir = tempChangelog(CHANGELOG);
    expectFailure(run(dir));
    expectFailure(run(dir, ''));
    for (const version of ['v0.2.0', '0.2', '0.2.0-beta.1']) {
      expectFailure(run(dir, version));
    }
  });

  it('fails on unknown flags', () => {
    const dir = tempChangelog(CHANGELOG);
    expectFailure(run(dir, '0.2.0', '--unknown'));
  });
});
