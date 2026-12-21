import process from 'node:process';
import { compareVersions, formatVersion, isVersion, parseVersion } from './version-format.mjs';

const TAG_PATTERN = /^v\d+\.\d+\.\d+$/;

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function requireVersion(value, label) {
  if (!isVersion(value)) {
    fail(`Invalid ${label}: ${JSON.stringify(value)} (expected X.Y.Z)`);
  }
  return parseVersion(value);
}

const args = process.argv.slice(2);
if (args.length < 2 || args.length > 3) {
  fail('Usage: release-version.mjs <latest-tag> <fallback-version> [<requested-version>]');
}

const [latestTag, fallback, requested = ''] = args;

const fallbackParts = requireVersion(fallback, 'fallback version');
let latestParts = null;
let latestText = '';
if (latestTag !== '') {
  if (!TAG_PATTERN.test(latestTag)) {
    fail(`Invalid latest tag: ${JSON.stringify(latestTag)} (expected vX.Y.Z)`);
  }
  latestText = latestTag.slice(1);
  latestParts = requireVersion(latestText, 'base version');
}

// A manual bump in package.json must not let an automatic release publish an
// older version than the repo advertises.
const packageIsAhead = latestParts === null || compareVersions(fallbackParts, latestParts) > 0;
const base = packageIsAhead ? fallbackParts : latestParts;
const baseText = packageIsAhead ? fallback : latestText;

if (requested !== '') {
  const next = requireVersion(requested, 'requested version');
  if (compareVersions(next, base) <= 0) {
    fail(`Requested version ${requested} must be greater than ${baseText}`);
  }
  process.stdout.write(`${requested}\n`);
} else {
  process.stdout.write(`${formatVersion([base[0], base[1], base[2] + 1])}\n`);
}
