import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const UNRELEASED_HEADING = /^## \[Unreleased\]/;
const CHANGELOG = 'CHANGELOG.md';

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function trimBlankLines(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === '') {
    start += 1;
  }
  while (end > start && lines[end - 1].trim() === '') {
    end -= 1;
  }
  return lines.slice(start, end);
}

function findSection(lines, headingPattern) {
  const headingIndex = lines.findIndex((line) => headingPattern.test(line));
  if (headingIndex === -1) {
    return null;
  }
  let end = headingIndex + 1;
  while (end < lines.length && !lines[end].startsWith('## [')) {
    end += 1;
  }
  const content = trimBlankLines(lines.slice(headingIndex + 1, end)).join('\n');
  return { headingIndex, content };
}

const [version, ...flags] = process.argv.slice(2);
if (version === undefined) {
  fail('Usage: release-notes.mjs <version> [--prepare]');
}
if (!VERSION_PATTERN.test(version)) {
  fail(`Invalid version: ${JSON.stringify(version)} (expected X.Y.Z)`);
}
const unknownFlags = flags.filter((flag) => flag !== '--prepare');
if (unknownFlags.length > 0) {
  fail(`Unknown arguments: ${unknownFlags.join(' ')}`);
}
const prepare = flags.includes('--prepare');

let raw;
try {
  raw = readFileSync(CHANGELOG, 'utf8');
} catch {
  fail(`${CHANGELOG} not found`);
}

const lines = raw.split('\n');
const versionHeading = new RegExp(`^## \\[${escapeRegExp(version)}\\]`);
let section = findSection(lines, versionHeading);
let rewrite = false;

if (!section) {
  section = findSection(lines, UNRELEASED_HEADING);
  if (section && prepare) {
    const date = new Date().toISOString().slice(0, 10);
    lines[section.headingIndex] = `## [${version}] - ${date}`;
    rewrite = true;
  }
}

if (!section) {
  fail(`No section for ${version} or [Unreleased] in ${CHANGELOG}`);
}
if (section.content.trim() === '') {
  fail(`Section for ${version} is empty`);
}
if (rewrite) {
  writeFileSync(CHANGELOG, lines.join('\n'));
}

process.stdout.write(`${section.content}\n`);
