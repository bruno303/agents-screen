import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileScriptConfigSource, scriptConfigPath } from '../../src/infrastructure/fs/fileScriptConfigSource';
import { createTempDir } from '../helpers/gitFixture';

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()?.(); });
function tmp(): string {
  const dir = createTempDir('wa-scripts-');
  disposers.push(dir.dispose);
  return dir.path;
}

describe('scriptConfigPath', () => {
  it('falls back to ~/.config when XDG_CONFIG_HOME is unset, as on macOS', () => {
    expect(scriptConfigPath({}, '/Users/me')).toBe('/Users/me/.config/worktree-agents/scripts.json');
  });

  it('honours an absolute XDG_CONFIG_HOME and ignores a relative one', () => {
    expect(scriptConfigPath({ XDG_CONFIG_HOME: '/x/cfg' }, '/home/me')).toBe('/x/cfg/worktree-agents/scripts.json');
    expect(scriptConfigPath({ XDG_CONFIG_HOME: 'cfg' }, '/home/me')).toBe('/home/me/.config/worktree-agents/scripts.json');
  });
});

describe('FileScriptConfigSource', () => {
  it('reads undefined for a missing file and the text once it exists', async () => {
    const path = join(tmp(), 'worktree-agents', 'scripts.json');
    const source = new FileScriptConfigSource(path);
    expect(await source.readText()).toBeUndefined();
    await source.ensureExists('{}\n');
    expect(await source.readText()).toBe('{}\n');
    expect(source.location()).toBe(path);
  });

  it('creates missing folders but never overwrites an existing file', async () => {
    const dir = tmp();
    const path = join(dir, 'a', 'b', 'scripts.json');
    const source = new FileScriptConfigSource(path);
    await source.ensureExists('first');
    writeFileSync(path, 'mine');
    expect(await source.ensureExists('second')).toBe(path);
    expect(readFileSync(path, 'utf8')).toBe('mine');
  });

  it('surfaces a read error that is not "missing"', async () => {
    const dir = tmp();
    mkdirSync(join(dir, 'scripts.json'));
    await expect(new FileScriptConfigSource(join(dir, 'scripts.json')).readText()).rejects.toThrow();
  });

  it('notifies on file changes until disposed', async () => {
    const dir = tmp();
    const path = join(dir, 'scripts.json');
    const source = new FileScriptConfigSource(path);
    const listener = vi.fn();
    const subscription = source.onDidChange(listener);
    writeFileSync(path, '{}');
    const deadline = Date.now() + 3000;
    while (listener.mock.calls.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(listener).toHaveBeenCalled();
    const count = listener.mock.calls.length;
    subscription.dispose();
    writeFileSync(path, '{"default":{}}');
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(listener.mock.calls).toHaveLength(count);
  });
});
