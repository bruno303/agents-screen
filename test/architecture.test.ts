import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  collectSources,
  findRuntimeImportCycles,
  importsOf,
  isRelative,
  resolveRelativePath,
  resolveSourcePath,
  type SourceFile,
} from './helpers/sourceImports';

type Layer = 'domain' | 'application' | 'infrastructure' | 'entrypoints';

const LAYER_PATTERN = /^src\/(domain|application|infrastructure|entrypoints)(?:\/|$)/;
const COMPOSITION_ROOT = 'src/entrypoints/extension.ts';
const INFRASTRUCTURE_APPLICATION_ALLOWED = new Set(['src/application/ports', 'src/application/errors']);

function layerOf(path: string): Layer | undefined {
  return LAYER_PATTERN.exec(path)?.[1] as Layer | undefined;
}

function infrastructurePackageOf(path: string): string | undefined {
  return /^src\/infrastructure\/([^/]+)\//.exec(path)?.[1];
}

function withoutTsExtension(path: string): string {
  return path.endsWith('.ts') ? path.slice(0, -3) : path;
}

function violationFor(path: string, specifier: string): string | undefined {
  const layer = layerOf(path);
  if (layer === undefined) {
    return undefined;
  }

  if (!isRelative(specifier)) {
    // Domain and application stay free of vscode, node:* and any package.
    return layer === 'domain' || layer === 'application'
      ? `${path}: ${layer} must not import '${specifier}'`
      : undefined;
  }

  const target = resolveRelativePath(path, specifier);
  const targetLayer = layerOf(target);
  if (targetLayer === undefined) {
    return `${path}: import '${specifier}' resolves outside a known layer (${target})`;
  }

  if (layer === 'domain' && targetLayer !== 'domain') {
    return `${path}: domain must not import '${specifier}' (${target})`;
  }
  if (layer === 'application' && targetLayer !== 'domain' && targetLayer !== 'application') {
    return `${path}: application must not import '${specifier}' (${target})`;
  }
  if (layer === 'infrastructure') {
    if (targetLayer === 'entrypoints') {
      return `${path}: infrastructure must not import '${specifier}' (${target})`;
    }
    if (targetLayer === 'application' && !INFRASTRUCTURE_APPLICATION_ALLOWED.has(withoutTsExtension(target))) {
      return `${path}: infrastructure may only import application ports/errors, not '${specifier}' (${target})`;
    }
    if (targetLayer === 'infrastructure') {
      const sourcePackage = infrastructurePackageOf(path);
      const targetPackage = infrastructurePackageOf(target);
      if (sourcePackage !== undefined && targetPackage !== sourcePackage && targetPackage !== 'exec') {
        const destination = targetPackage === undefined ? target : `infrastructure/${targetPackage}`;
        return `${path}: infrastructure package '${sourcePackage}' may only import itself or infrastructure/exec, not ${destination}`;
      }
    }
  }
  if (layer === 'entrypoints' && path !== COMPOSITION_ROOT && targetLayer === 'infrastructure') {
    return `${path}: only ${COMPOSITION_ROOT} may import infrastructure ('${specifier}')`;
  }
  return undefined;
}

export function findViolations(files: SourceFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    for (const imported of importsOf(file)) {
      const violation = violationFor(file.path, imported.specifier);
      if (violation !== undefined) {
        violations.push(violation);
      }
    }
  }
  return violations;
}

export function findUnresolvedImports(files: SourceFile[]): string[] {
  const paths = new Set(files.map((file) => file.path));
  const violations: string[] = [];
  for (const file of files) {
    if (layerOf(file.path) === undefined) {
      continue;
    }
    for (const imported of importsOf(file)) {
      if (!isRelative(imported.specifier)) {
        continue;
      }
      if (resolveSourcePath(file.path, imported.specifier, paths) === undefined) {
        violations.push(`${file.path}: import '${imported.specifier}' does not resolve to a source file`);
      }
    }
  }
  return violations;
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

  it('reports an infrastructure file importing application internals', () => {
    const files = [
      { path: 'src/infrastructure/a.ts', source: "import { AddProject } from '../application/useCases/addProject';" },
      { path: 'src/infrastructure/b.ts', source: "import { SidebarService } from '../application/sidebarService';" },
    ];
    expect(findViolations(files)).toHaveLength(2);
  });

  it('accepts infrastructure importing application ports and errors', () => {
    const files = [
      {
        path: 'src/infrastructure/a.ts',
        source: "import type { GitGateway } from '../application/ports';\nimport { GitCommandError } from '../application/errors';",
      },
    ];
    expect(findViolations(files)).toEqual([]);
  });

  it('reports infrastructure packages importing another adapter package', () => {
    const files = [
      {
        path: 'src/infrastructure/git/a.ts',
        source: "import type { GitExtensionApi } from '../vscode/gitExtension';",
      },
      { path: 'src/infrastructure/exec/a.ts', source: "import { x } from '../git/gitCli';" },
    ];
    expect(findViolations(files)).toHaveLength(2);
  });

  it('accepts infrastructure packages importing themselves and exec', () => {
    const files = [
      {
        path: 'src/infrastructure/git/a.ts',
        source: "import { b } from './b';\nimport { runFile } from '../exec/runFile';",
      },
      { path: 'src/infrastructure/process/a.ts', source: "import { runFile } from '../exec/runFile';" },
      { path: 'src/infrastructure/vscode/a.ts', source: "import { b } from './b';" },
    ];
    expect(findViolations(files)).toEqual([]);
  });

  it('reports a non-root entrypoint importing infrastructure', () => {
    const files = [
      { path: 'src/entrypoints/vscode/a.ts', source: "import { x } from '../../infrastructure/x';" },
    ];
    expect(findViolations(files)).toHaveLength(1);
  });

  it('reports imports that leave src', () => {
    const files = [
      { path: 'src/domain/a.ts', source: "import { x } from '../../test/helpers/fakes';" },
      { path: 'src/entrypoints/vscode/a.ts', source: "import { x } from '../../../test/helpers/fakes';" },
    ];
    expect(findViolations(files)).toHaveLength(2);
  });

  it('ignores import-like text in comments and strings', () => {
    const files = [
      {
        path: 'src/domain/a.ts',
        source: "// import * as vscode from 'vscode';\nconst text = \"require('node:fs')\";\nexport const value = text;",
      },
    ];
    expect(findViolations(files)).toEqual([]);
  });

  it('reports TypeScript import equals require', () => {
    const files = [{ path: 'src/domain/a.ts', source: "import fs = require('node:fs');" }];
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
      {
        path: 'src/entrypoints/vscode/a.ts',
        source: "import * as vscode from 'vscode';\nimport { w } from '../../application/useCases/w';\nimport { d } from '../../domain/d';\nimport { t } from './treeNodes';",
      },
      { path: 'src/entrypoints/extension.ts', source: "import * as vscode from 'vscode';\nimport { x } from '../infrastructure/x';" },
    ];
    expect(findViolations(files)).toEqual([]);
  });
});

describe('source import extraction', () => {
  it('extracts static, type, re-export, dynamic and require imports', () => {
    const imported = importsOf({
      path: 'src/application/a.ts',
      source: `
        // import { ignored } from './commented';
        const text = "import { ignored } from './in-string'";
        import type { A } from '../domain/a';
        import { b } from './b';
        export * from '../domain/c';
        export type { D } from '../domain/d';
        const e = import('./e');
        const f = require('./f');
        import g = require('./g');
      `,
    });

    expect(imported).toEqual(
      expect.arrayContaining([
        { specifier: '../domain/a', typeOnly: true },
        { specifier: './b', typeOnly: false },
        { specifier: '../domain/c', typeOnly: false },
        { specifier: '../domain/d', typeOnly: true },
        { specifier: './e', typeOnly: false },
        { specifier: './f', typeOnly: false },
        { specifier: './g', typeOnly: false },
      ]),
    );
    expect(imported.map((item) => item.specifier)).toHaveLength(7);
  });
});

describe('internal import graph', () => {
  it('reports a relative import that does not resolve to a file', () => {
    const files = [
      { path: 'src/domain/a.ts', source: "import { b } from './missing';" },
      { path: 'src/domain/b.ts', source: '' },
    ];
    expect(findUnresolvedImports(files)).toContainEqual(expect.stringContaining("./missing"));
  });

  it('accepts relative imports that resolve to a file', () => {
    const files = [
      { path: 'src/domain/a.ts', source: "import { b } from './b';" },
      { path: 'src/domain/b.ts', source: '' },
    ];
    expect(findUnresolvedImports(files)).toEqual([]);
  });

  it('reports a runtime import cycle', () => {
    const files = [
      { path: 'src/application/a.ts', source: "import { b } from './b';" },
      { path: 'src/application/b.ts', source: "import { a } from './a';" },
    ];
    expect(findRuntimeImportCycles(files)).toHaveLength(1);
  });

  it('ignores type-only import cycles', () => {
    const files = [
      { path: 'src/application/a.ts', source: "import type { B } from './b';" },
      { path: 'src/application/b.ts', source: "import type { A } from './a';" },
    ];
    expect(findRuntimeImportCycles(files)).toEqual([]);
  });
});

describe('the real src tree', () => {
  const sources = collectSources(resolve(process.cwd(), 'src'));

  it('respects the dependency direction and layer boundaries', () => {
    expect(findViolations(sources)).toEqual([]);
  });

  it('has no unresolved relative imports', () => {
    expect(findUnresolvedImports(sources)).toEqual([]);
  });

  it('has no runtime import cycles', () => {
    expect(findRuntimeImportCycles(sources)).toEqual([]);
  });
});
