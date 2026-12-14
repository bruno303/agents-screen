export interface WorktreeEntry {
  path: string;
  head?: string;
  branch?: string;
  detached: boolean;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
}

export interface Worktree extends WorktreeEntry {
  realPath: string;
  isPrimary: boolean;
}

const BRANCH_PREFIX = 'refs/heads/';

function emptyEntry(path: string): WorktreeEntry {
  return { path, detached: false, bare: false, locked: false, prunable: false };
}

export function parseWorktreePorcelain(stdout: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | undefined;

  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    if (line === '') {
      if (current) {
        entries.push(current);
        current = undefined;
      }
      continue;
    }

    const separator = line.indexOf(' ');
    const key = separator === -1 ? line : line.slice(0, separator);
    const value = separator === -1 ? '' : line.slice(separator + 1);

    if (key === 'worktree') {
      // A new record without a blank separator still starts a new entry.
      if (current) entries.push(current);
      current = emptyEntry(value);
      continue;
    }
    if (!current) continue;

    switch (key) {
      case 'HEAD':
        current.head = value;
        break;
      case 'branch':
        current.branch = value.startsWith(BRANCH_PREFIX) ? value.slice(BRANCH_PREFIX.length) : value;
        break;
      case 'detached':
        current.detached = true;
        break;
      case 'bare':
        current.bare = true;
        break;
      case 'locked':
        current.locked = true;
        break;
      case 'prunable':
        current.prunable = true;
        break;
      default:
        break;
    }
  }

  if (current) entries.push(current);
  return entries;
}

export function toWorktrees(entries: readonly WorktreeEntry[], realPathOf: (path: string) => string): Worktree[] {
  return entries.map((entry, index) => ({
    ...entry,
    realPath: realPathOf(entry.path),
    isPrimary: index === 0,
  }));
}

export function worktreeLabel(w: Worktree): string {
  if (w.branch) return w.branch;
  if (w.detached && w.head) return `(detached ${w.head.slice(0, 7)})`;
  if (w.bare) return '(bare)';
  return '(unborn)';
}

export function isRemovable(w: Worktree): boolean {
  return !w.isPrimary && !w.bare;
}
