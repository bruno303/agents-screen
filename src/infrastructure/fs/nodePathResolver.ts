import { realpath } from 'node:fs/promises';
import type { PathResolver } from '../../application/ports';

export class NodePathResolver implements PathResolver {
  async realpath(path: string): Promise<string> {
    try {
      return await realpath(path);
    } catch {
      // A deleted worktree folder has no real path but must still be listed.
      return path;
    }
  }
}
