import { strict as assert } from 'node:assert';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { TestApi } from '../../../src/entrypoints/extension';

const EXTENSION_ID = 'bruno-oliveira-812.vscode-worktree-agents';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// Runs in a window opened without a workspace folder, where a task left on
// VS Code's default cwd would try to resolve ${workspaceFolder} and fail.
export async function run(): Promise<void> {
  const folders = vscode.workspace.workspaceFolders;
  assert.ok(!folders || folders.length === 0, 'a workspace folder is open in the no-workspace window');

  const extension = vscode.extensions.getExtension<TestApi>(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} is not installed in the test host`);
  const testApi = await extension.activate();
  assert.ok(testApi, 'TestApi is only exported under ExtensionMode.Test');

  const fixture = env('WA_E2E_FIXTURE');
  const cwd = join(fixture, 'main');
  const marker = join(fixture, 'no-workspace-marker');
  try {
    const result = await testApi.runScript({
      cwd,
      env: { BRANCH: 'e2e/no-workspace' },
      commands: [`printf '%s' "$BRANCH" > "${marker}"`],
    });
    assert.equal(result.exitCode, 0);
    assert.equal(readFileSync(marker, 'utf8'), 'e2e/no-workspace');
  } finally {
    rmSync(marker, { force: true });
  }
}
