import { watchFile, unwatchFile, type Stats } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import type { Disposable, ScriptConfigSource } from '../../application/ports';

// XDG_CONFIG_HOME is rarely set on macOS; ~/.config is the shared fallback on both platforms,
// and the one place a dotfiles repo can carry along.
export function scriptConfigPath(env: NodeJS.ProcessEnv, home: string): string {
  const xdg = env.XDG_CONFIG_HOME;
  const base = xdg !== undefined && isAbsolute(xdg) ? xdg : join(home, '.config');
  return join(base, 'worktree-agents', 'scripts.json');
}

function isMissing(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ENOENT';
}

export class FileScriptConfigSource implements ScriptConfigSource {
  constructor(private readonly path: string) {}

  location(): string {
    return this.path;
  }

  async readText(): Promise<string | undefined> {
    try {
      return await readFile(this.path, 'utf8');
    } catch (e) {
      if (isMissing(e)) return undefined;
      throw e;
    }
  }

  async ensureExists(template: string): Promise<string> {
    await mkdir(dirname(this.path), { recursive: true });
    // `wx` fails when the file exists, so a second click can never wipe the user's scripts.
    await writeFile(this.path, template, { flag: 'wx' }).catch((e: unknown) => {
      if (!(typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'EEXIST')) throw e;
    });
    return this.path;
  }

  onDidChange(listener: () => void): Disposable {
    const changed = (current: Stats, previous: Stats): void => {
      if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size || current.ino !== previous.ino) listener();
    };
    // watchFile also works before the file exists, so creating it later is picked up.
    watchFile(this.path, { interval: 500, persistent: false }, changed);
    let disposed = false;
    return {
      dispose: () => {
        if (disposed) return;
        disposed = true;
        unwatchFile(this.path, changed);
      },
    };
  }
}
