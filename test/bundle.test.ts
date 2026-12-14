import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Loads the *built* bundle (dist/extension.js) in a sandbox that provides a
 * stubbed `vscode` module. Unit tests import the TypeScript sources, where
 * node_modules is available; only this test catches artifacts that fail
 * outside the repository, such as a dependency esbuild could not follow.
 */
const BUNDLE = resolve(process.cwd(), 'dist/extension.js');
const STUB = resolve(process.cwd(), 'test/helpers/vscodeStub.cjs');

interface StubState {
  outputChannels: string[];
  treeViews: { id: string; options: unknown }[];
  executed: { id: string; args: unknown[] }[];
  messages: string[];
}

interface BundleModule {
  activate(context: unknown): void;
  deactivate(): void;
}

let sandbox: string;
let bundle: BundleModule;
let stub: StubState;

beforeAll(() => {
  if (!existsSync(BUNDLE)) {
    throw new Error(`${BUNDLE} is missing - run "npm run build" before the tests`);
  }

  sandbox = mkdtempSync(join(tmpdir(), 'wa-bundle-'));
  const vscodeModule = join(sandbox, 'node_modules', 'vscode');
  mkdirSync(vscodeModule, { recursive: true });
  writeFileSync(
    join(vscodeModule, 'package.json'),
    JSON.stringify({ name: 'vscode', version: '0.0.0', main: 'index.js' }),
  );
  copyFileSync(STUB, join(vscodeModule, 'index.js'));

  mkdirSync(join(sandbox, 'dist'), { recursive: true });
  copyFileSync(BUNDLE, join(sandbox, 'dist', 'extension.js'));

  const requireFromSandbox = createRequire(join(sandbox, 'entry.js'));
  bundle = requireFromSandbox(join(sandbox, 'dist', 'extension.js')) as BundleModule;
  stub = (globalThis as unknown as { __vscodeStub: StubState }).__vscodeStub;
});

afterAll(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

describe('built extension bundle', () => {
  it('exports activate and deactivate', () => {
    expect(typeof bundle.activate).toBe('function');
    expect(typeof bundle.deactivate).toBe('function');
  });

  it('activates, creating the output channel and the projects view', () => {
    const context = { subscriptions: [] as unknown[] };

    expect(() => {
      bundle.activate(context);
    }).not.toThrow();

    expect(stub.outputChannels).toContain('Worktree Agents');
    expect(stub.treeViews.map((view) => view.id)).toEqual(['worktreeAgents.projects']);
    expect(context.subscriptions).toHaveLength(2);
  });
});
