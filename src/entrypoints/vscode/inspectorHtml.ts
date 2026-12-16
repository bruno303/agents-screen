// The webview document. Everything dynamic reaches the DOM through
// textContent, so file names can never be interpreted as markup.
export function inspectorHtml(nonce: string, cspSource: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">
  body { padding: 0; margin: 0; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
  header { display: flex; align-items: center; gap: 8px; padding: 6px 10px 0; }
  header .title { flex: 1; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  header button { background: none; border: none; color: var(--vscode-foreground); cursor: pointer; opacity: .7; font-size: 1.1em; }
  header button:hover { opacity: 1; }
  .summary { padding: 6px 10px 8px; border-bottom: 1px solid var(--vscode-panel-border); display: flex; gap: 10px; align-items: baseline; }
  .summary .files { opacity: .8; }
  .plus { color: var(--vscode-gitDecoration-addedResourceForeground, #3fb950); }
  .minus { color: var(--vscode-gitDecoration-deletedResourceForeground, #f85149); }
  main { padding: 4px 0; }
  .row { display: flex; align-items: center; gap: 6px; padding: 2px 10px; cursor: pointer; white-space: nowrap; }
  .row:hover { background: var(--vscode-list-hoverBackground); }
  .badge { width: 1.4em; text-align: center; font-weight: 700; flex: none; }
  .name { flex: 1; overflow: hidden; text-overflow: ellipsis; }
  .name .dirpart { opacity: .6; margin-left: 6px; }
  .size { display: flex; align-items: center; gap: 6px; flex: none; font-variant-numeric: tabular-nums; }
  .bar { display: inline-flex; gap: 1px; }
  .bar i { width: 6px; height: 10px; background: var(--vscode-panel-border); }
  .bar i.p { background: var(--vscode-gitDecoration-addedResourceForeground, #3fb950); }
  .bar i.m { background: var(--vscode-gitDecoration-deletedResourceForeground, #f85149); }
  .muted { opacity: .65; padding: 8px 10px; }
  .k-modified { color: var(--vscode-gitDecoration-modifiedResourceForeground); }
  .k-added, .k-untracked { color: var(--vscode-gitDecoration-untrackedResourceForeground); }
  .k-deleted { color: var(--vscode-gitDecoration-deletedResourceForeground); }
  .k-renamed { color: var(--vscode-gitDecoration-renamedResourceForeground, var(--vscode-gitDecoration-modifiedResourceForeground)); }
  .k-conflicted { color: var(--vscode-gitDecoration-conflictingResourceForeground); }
</style>
</head>
<body>
<header><span class="title" id="title"></span><button id="refresh" title="Refresh">⟳</button></header>
<div class="summary" id="summary"></div>
<main id="main"></main>
<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  let lastJson = '';
  const BADGE = { modified: 'M', added: 'A', deleted: 'D', renamed: 'R', untracked: 'U', conflicted: '!' };
  const BAR_CELLS = 5;

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // Five cells split between additions and deletions, like the summary on a pull request.
  function bar(added, removed) {
    const box = el('span', 'bar');
    const total = added + removed;
    let plus = total === 0 ? 0 : Math.round((added / total) * BAR_CELLS);
    // A change on either side always shows at least one cell.
    if (added > 0 && removed > 0) plus = Math.min(BAR_CELLS - 1, Math.max(1, plus));
    const minus = removed > 0 ? BAR_CELLS - plus : 0;
    for (let i = 0; i < BAR_CELLS; i++) box.appendChild(el('i', i < plus ? 'p' : i < plus + minus ? 'm' : ''));
    return box;
  }

  function render(msg) {
    const main = $('main');
    const summary = $('summary');
    main.replaceChildren();
    summary.replaceChildren();
    $('title').textContent = msg.label || 'Changes';
    if (msg.error) { main.appendChild(el('div', 'muted', msg.error)); return; }
    const t = msg.totals;
    summary.appendChild(el('span', 'files', t.files + (t.files === 1 ? ' file' : ' files')));
    summary.appendChild(el('span', 'plus', '+' + t.added));
    summary.appendChild(el('span', 'minus', '−' + t.removed));
    if (msg.changes.length === 0) main.appendChild(el('div', 'muted', 'No changes.'));
    for (const c of msg.changes) {
      const row = el('div', 'row k-' + c.kind);
      row.appendChild(el('span', 'badge', BADGE[c.kind] || '?'));
      const slash = c.path.lastIndexOf('/');
      const name = el('span', 'name', slash < 0 ? c.path : c.path.slice(slash + 1));
      if (slash >= 0) name.appendChild(el('span', 'dirpart', c.path.slice(0, slash)));
      row.appendChild(name);
      const size = el('span', 'size');
      if (c.stats) {
        size.appendChild(el('span', 'plus', '+' + c.stats.added));
        size.appendChild(el('span', 'minus', '−' + c.stats.removed));
        size.appendChild(bar(c.stats.added, c.stats.removed));
      } else {
        size.appendChild(el('span', 'muted', 'binary'));
      }
      row.appendChild(size);
      row.title = c.path + (c.staged ? ' (staged)' : '');
      row.addEventListener('click', () => vscode.postMessage({ type: 'openChange', path: c.path }));
      main.appendChild(row);
    }
  }

  $('refresh').addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg.type !== 'data') return;
    // Polling re-sends identical data; skipping it keeps the scroll position.
    const json = JSON.stringify(msg);
    if (json === lastJson) return;
    lastJson = json;
    render(msg);
  });
  vscode.postMessage({ type: 'ready' });
})();
</script>
</body>
</html>`;
}
