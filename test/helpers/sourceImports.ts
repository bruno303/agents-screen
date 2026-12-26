import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

export interface SourceFile {
  path: string;
  source: string;
}

export interface SourceImport {
  specifier: string;
  typeOnly: boolean;
}

function addImport(target: Map<string, SourceImport>, specifier: string, typeOnly: boolean): void {
  const existing = target.get(specifier);
  if (existing === undefined || (existing.typeOnly && !typeOnly)) {
    target.set(specifier, { specifier, typeOnly });
  }
}

export function importsOf(file: SourceFile): SourceImport[] {
  const source = ts.createSourceFile(file.path, file.source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const imports = new Map<string, SourceImport>();

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      addImport(imports, node.moduleSpecifier.text, node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      addImport(imports, node.moduleSpecifier.text, node.isTypeOnly);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      addImport(imports, node.moduleReference.expression.text, node.isTypeOnly);
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      const argument = node.arguments[0];
      if ((isDynamicImport || isRequire) && argument !== undefined && ts.isStringLiteral(argument)) {
        addImport(imports, argument.text, false);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  return [...imports.values()];
}

export function isRelative(specifier: string): boolean {
  return specifier.startsWith('.');
}

export function resolveRelativePath(from: string, specifier: string): string {
  return posix.normalize(posix.join(posix.dirname(from), specifier));
}

export function resolveSourcePath(
  from: string,
  specifier: string,
  files: ReadonlySet<string>,
): string | undefined {
  const base = resolveRelativePath(from, specifier);
  const candidates = [base, `${base}.ts`, posix.join(base, 'index.ts')];
  return candidates.find((candidate) => files.has(candidate));
}

export function collectSources(directory: string): SourceFile[] {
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

export function findRuntimeImportCycles(files: SourceFile[]): string[][] {
  const paths = new Set(files.map((file) => file.path));
  const graph = new Map<string, string[]>();

  for (const file of files) {
    const dependencies: string[] = [];
    for (const imported of importsOf(file)) {
      if (imported.typeOnly || !isRelative(imported.specifier)) {
        continue;
      }
      const target = resolveSourcePath(file.path, imported.specifier, paths);
      if (target !== undefined) {
        dependencies.push(target);
      }
    }
    graph.set(file.path, dependencies);
  }

  const state = new Map<string, 'visiting' | 'visited'>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  const visit = (path: string): void => {
    state.set(path, 'visiting');
    stack.push(path);

    for (const target of graph.get(path) ?? []) {
      const targetState = state.get(target);
      if (targetState === 'visiting') {
        const start = stack.indexOf(target);
        cycles.push([...stack.slice(start), target]);
      } else if (targetState === undefined) {
        visit(target);
      }
    }

    stack.pop();
    state.set(path, 'visited');
  };

  for (const file of files) {
    if (state.get(file.path) === undefined) {
      visit(file.path);
    }
  }

  return cycles;
}
