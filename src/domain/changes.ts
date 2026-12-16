export type ChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';

export interface LineStats { added: number; removed: number }

export interface ChangedFile {
  path: string;
  kind: ChangeKind;
  staged: boolean;
  // Where a renamed file came from.
  from?: string;
  // Absent for binary files and files too large to count.
  stats?: LineStats;
}

function kindOf(x: string, y: string): ChangeKind {
  if (x === '?' && y === '?') return 'untracked';
  // Unmerged states: both sides touched, or one side added/deleted by them.
  if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) return 'conflicted';
  const code = x !== ' ' ? x : y;
  if (code === 'A') return 'added';
  if (code === 'D') return 'deleted';
  if (code === 'R' || code === 'C') return 'renamed';
  return 'modified';
}

// Parses `git status --porcelain=v1 -z`: "XY path" entries, where a rename or
// copy is followed by one more NUL-separated field holding the old path.
export function parseStatusPorcelain(stdout: string): ChangedFile[] {
  const fields = stdout.split('\0');
  const result: ChangedFile[] = [];
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i];
    if (entry.length < 4 || entry[2] !== ' ') continue;
    const x = entry[0];
    const y = entry[1];
    const file: ChangedFile = { path: entry.slice(3), kind: kindOf(x, y), staged: x !== ' ' && x !== '?' };
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      const from = fields[++i];
      if (from) file.from = from;
    }
    result.push(file);
  }
  return result.sort((a, b) => a.path.localeCompare(b.path));
}

// Parses `git diff --numstat -z`: "added<TAB>removed<TAB>path" entries, where a
// rename has an empty path followed by the old and new paths. Binary files
// print "-" for both counts and are left out.
export function parseNumstat(stdout: string): Map<string, LineStats> {
  const result = new Map<string, LineStats>();
  const fields = stdout.split('\0');
  for (let i = 0; i < fields.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(fields[i]);
    if (!m) continue;
    let path = m[3];
    if (path === '') {
      path = fields[i + 2] ?? '';
      i += 2;
    }
    if (m[1] !== '-' && m[2] !== '-' && path !== '') result.set(path, { added: Number(m[1]), removed: Number(m[2]) });
  }
  return result;
}

export interface ChangeTotals { files: number; added: number; removed: number }

export function summarizeChanges(changes: readonly ChangedFile[]): ChangeTotals {
  let added = 0;
  let removed = 0;
  for (const c of changes) {
    added += c.stats?.added ?? 0;
    removed += c.stats?.removed ?? 0;
  }
  return { files: changes.length, added, removed };
}
