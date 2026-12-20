import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

// The extension reads $XDG_CONFIG_HOME/worktree-agents/scripts.json, so without this a test that removes
// a worktree would run whatever teardown the developer running it has configured.
const configHome = mkdtempSync(join(tmpdir(), 'wa-config-'));
process.env.XDG_CONFIG_HOME = configHome;

afterAll(() => {
  rmSync(configHome, { recursive: true, force: true });
});
