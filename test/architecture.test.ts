import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

interface SourceFile {
  path: string;
  source: string;
}

const IMPORT_PATTERNS = [
  /\bimport\s+(?:type\s+)?[^'";]*?\sfrom\s*['"]([^'"]+)['"]/g,
  /\bexport\s+(?:type\s+)?[^'";]*?\sfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

function importSpecifiers(source: string): string[] {
  const found = new Set<string>();
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      found.add(match[1]);
    }
  }
  return [...found];
}

function layerOf(path: string): string | undefined {
  return /^src\/(domain|application|infrastructure|entrypoints)\//.exec(path)?.[1];
}

// Relative specifiers are resolved against the importing file so that
// `../infrastructure/x` from the domain is seen for what it is.
function resolveRelative(from: string, specifier: string): string {
  return posix.normalize(posix.join(posix.dirname(from), specifier));
}

function isExternal(specifier: string): boolean {
  return !specifier.startsWith('.');
}

function violationFor(path: string, specifier: string): string | undefined {
  const layer = layerOf(path);
  if (layer === undefined || layer === 'entrypoints') {
    return undefined;
  }

  if (isExternal(specifier)) {
    // Domain and application stay free of vscode, node:* and any package.
    return layer === 'infrastructure' ? undefined : `${path}: ${layer} must not import '${specifier}'`;
  }

  const target = resolveRelative(path, specifier);
  const targetLayer = layerOf(`${target}/`);
  const allowed: Record<string, string[]> = {
    domain: ['domain'],
    application: ['domain', 'application'],
    infrastructure: ['domain', 'application', 'infrastructure'],
  };
  if (targetLayer === undefined || !allowed[layer].includes(targetLayer)) {
    return `${path}: ${layer} must not import '${specifier}' (${target})`;
  }
  return undefined;
}

export function findViolations(files: SourceFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    for (const specifier of importSpecifiers(file.source)) {
      const violation = violationFor(file.path, specifier);
      if (violation !== undefined) {
        violations.push(violation);
      }
    }
  }
  return violations;
}

function collectSources(directory: string): SourceFile[] {
  const root = resolve(process.cwd());
  const result: SourceFile[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      result.push(...collectSources(full));
    } else if (entry.name.endsWith('.ts')) {
      result.push({
        path: relative(root, full).split(sep).join('/'),
        source: readFileSync(full, 'utf8'),
      });
    }
  }
  return result;
}

describe('architecture guard', () => {
  it('reports a domain file importing vscode', () => {
    const files = [{ path: 'src/domain/a.ts', source: "import * as vscode from 'vscode';" }];
    expect(findViolations(files)).toHaveLength(1);
  });

  it('reports a domain file importing node:fs', () => {
    const files = [{ path: 'src/domain/a.ts', source: "import { readFileSync } from 'node:fs';" }];
    expect(findViolations(files)).toHaveLength(1);
  });

  it('reports a domain file importing infrastructure', () => {
    const files = [{ path: 'src/domain/a.ts', source: "export { x } from '../infrastructure/x';" }];
    expect(findViolations(files)).toHaveLength(1);
  });

  it('reports an application file importing infrastructure, require or dynamic import', () => {
    const files = [
      { path: 'src/application/a.ts', source: "import { x } from '../infrastructure/x';" },
      { path: 'src/application/b.ts', source: "const y = require('../entrypoints/y');" },
      { path: 'src/application/c.ts', source: "const z = await import('node:path');" },
    ];
    expect(findViolations(files)).toHaveLength(3);
  });

  it('reports an infrastructure file importing entrypoints', () => {
    const files = [{ path: 'src/infrastructure/a.ts', source: "import { x } from '../entrypoints/x';" }];
    expect(findViolations(files)).toHaveLength(1);
  });

  it('accepts the allowed edges', () => {
    const files = [
      { path: 'src/domain/a.ts', source: "import { b } from './b';" },
      { path: 'src/application/a.ts', source: "import { w } from '../domain/w';\nimport { p } from './ports';" },
      {
        path: 'src/infrastructure/a.ts',
        source: "import * as vscode from 'vscode';\nimport { x } from 'node:fs';\nimport { p } from '../application/ports';\nimport { d } from '../domain/d';\nimport { i } from './i';",
      },
      { path: 'src/entrypoints/extension.ts', source: "import * as vscode from 'vscode';\nimport { x } from '../infrastructure/x';" },
    ];
    expect(findViolations(files)).toEqual([]);
  });

  it('holds for the real src tree', () => {
    expect(findViolations(collectSources(resolve(process.cwd(), 'src')))).toEqual([]);
  });
});
