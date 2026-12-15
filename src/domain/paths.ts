// POSIX string operations only: the domain must not touch node:path, and
// Windows is unsupported.

export function trimTrailingSlashes(p: string): string {
  const trimmed = p.replace(/\/+$/, '');
  if (trimmed === '' && p.startsWith('/')) {
    return '/';
  }
  return trimmed;
}

export function basename(p: string): string {
  const segments = p.split('/').filter((s) => s !== '');
  return segments.length === 0 ? '' : segments[segments.length - 1];
}

export function isInside(parent: string, child: string): boolean {
  const base = trimTrailingSlashes(parent);
  const target = trimTrailingSlashes(child);
  if (base === target) {
    return true;
  }
  // The root already ends with a slash, so it must not get a second one.
  const prefix = base === '/' ? '/' : base + '/';
  return target.startsWith(prefix);
}

export function shortenHome(p: string, home: string): string {
  const h = trimTrailingSlashes(home);
  if (h === '' || h === '/') {
    return p;
  }
  if (p === h) {
    return '~';
  }
  return p.startsWith(h + '/') ? '~' + p.slice(h.length) : p;
}
