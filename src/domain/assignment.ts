import { isInside, trimTrailingSlashes } from './paths';

export function assignToWorktree<T extends { realPath: string }>(cwd: string, worktrees: readonly T[]): T | undefined {
  let best: T | undefined;
  let bestLength = -1;
  for (const wt of worktrees) {
    if (!isInside(wt.realPath, cwd)) continue;
    const length = trimTrailingSlashes(wt.realPath).length;
    // Strict comparison keeps the first of equally specific candidates.
    if (length > bestLength) {
      best = wt;
      bestLength = length;
    }
  }
  return best;
}
