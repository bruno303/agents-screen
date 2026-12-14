export interface ProcessInfo {
  pid: number;
  ppid: number;
  comm: string;
  args: string;
}

export interface ProcessIndex {
  get(pid: number): ProcessInfo | undefined;
  childrenOf(pid: number): ProcessInfo[];
}

export interface TraversalLimits {
  maxDepth: number;
  maxNodes: number;
}

export function buildProcessIndex(list: readonly ProcessInfo[]): ProcessIndex {
  const byPid = new Map<number, ProcessInfo>();
  const children = new Map<number, ProcessInfo[]>();
  for (const proc of list) {
    byPid.set(proc.pid, proc);
  }
  for (const proc of byPid.values()) {
    // A process that is its own parent would loop the traversal.
    if (proc.ppid === proc.pid) continue;
    const siblings = children.get(proc.ppid);
    if (siblings) siblings.push(proc);
    else children.set(proc.ppid, [proc]);
  }
  return {
    get: (pid) => byPid.get(pid),
    childrenOf: (pid) => children.get(pid) ?? [],
  };
}

// Returns pids in BFS order, root first. The root need not exist in the index
// (the shell may have exited between the two snapshots).
export function descendantsOf(
  index: ProcessIndex,
  rootPid: number,
  limits: TraversalLimits = { maxDepth: 8, maxNodes: 400 },
): ProcessInfo[] {
  const result: ProcessInfo[] = [];
  const visited = new Set<number>([rootPid]);
  const root = index.get(rootPid);
  if (root) result.push(root);

  let frontier = [rootPid];
  for (let depth = 0; depth < limits.maxDepth && frontier.length > 0; depth++) {
    const next: number[] = [];
    for (const pid of frontier) {
      for (const child of index.childrenOf(pid)) {
        if (visited.has(child.pid)) continue;
        if (result.length >= limits.maxNodes) return result;
        visited.add(child.pid);
        result.push(child);
        next.push(child.pid);
      }
    }
    frontier = next;
  }
  return result;
}

const SECRET_OPTION = /(--(?:token|key|secret|password)(?:=|\s+))(\S+)/gi;
const SK_TOKEN = /\bsk-[A-Za-z0-9_-]{8,}/g;

export function redactArgs(args: string, maxLength = 160): string {
  const masked = args.replace(SECRET_OPTION, '$1***').replace(SK_TOKEN, 'sk-***');
  return masked.length > maxLength ? masked.slice(0, maxLength) + '…' : masked;
}
