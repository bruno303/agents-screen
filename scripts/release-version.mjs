import process from 'node:process';

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const TAG_PATTERN = /^v\d+\.\d+\.\d+$/;

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function parseVersion(value, label) {
  if (!VERSION_PATTERN.test(value)) {
    fail(`Invalid ${label}: ${JSON.stringify(value)} (expected X.Y.Z)`);
  }
  return value.split('.').map((part) => Number.parseInt(part, 10));
}

function compareVersions(a, b) {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) {
      return a[index] - b[index];
    }
  }
  return 0;
}

const args = process.argv.slice(2);
if (args.length < 2 || args.length > 3) {
  fail('Usage: release-version.mjs <latest-tag> <fallback-version> [<requested-version>]');
}

const [latestTag, fallback, requested = ''] = args;

parseVersion(fallback, 'fallback version');

let baseText = fallback;
if (latestTag !== '') {
  if (!TAG_PATTERN.test(latestTag)) {
    fail(`Invalid latest tag: ${JSON.stringify(latestTag)} (expected vX.Y.Z)`);
  }
  baseText = latestTag.slice(1);
}

const base = parseVersion(baseText, 'base version');

if (requested !== '') {
  const next = parseVersion(requested, 'requested version');
  if (compareVersions(next, base) <= 0) {
    fail(`Requested version ${requested} must be greater than ${baseText}`);
  }
  process.stdout.write(`${requested}\n`);
} else {
  process.stdout.write(`${base[0]}.${base[1]}.${base[2] + 1}\n`);
}
