import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { Logger, WorktreeContents } from '../../application/ports';
import type { InspectWorktree, WorktreeInspection } from '../../application/useCases/inspectWorktree';
import type { ChangedFile } from '../../domain/changes';
import { inspectorHtml } from './inspectorHtml';

export const HEAD_SCHEME = 'worktree-agents-head';
const REFRESH_MS = 4000;

type FromWebview = { type: 'ready' } | { type: 'refresh' } | { type: 'openChange'; path: string };

function headUri(worktree: string, relativePath: string): vscode.Uri {
  return vscode.Uri.from({ scheme: HEAD_SCHEME, path: `/${relativePath}`, query: worktree });
}

// Serves `git show HEAD:<path>` so a change can be diffed without the Git extension knowing this worktree.
export class HeadContentProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly contents: WorktreeContents) {}

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    return (await this.contents.fileAtHead(uri.query, uri.path.slice(1))) ?? '';
  }
}

// One panel beside the editor, showing what the selected worktree changed and
// how large each change is. A secondary side bar cannot be contributed by an
// extension, so an editor column is the only way to land on the right.
export class InspectorPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private target: { path: string; label: string } | undefined;
  private current: WorktreeInspection | undefined;
  private loading = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly inspect: InspectWorktree,
    private readonly logger: Logger,
  ) {
    this.subscriptions.push(vscode.window.onDidChangeWindowState((s) => { if (s.focused) void this.load(); }));
  }

  show(path: string, label: string): void {
    this.target = { path, label };
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
      this.panel.title = `Changes: ${label}`;
    } else {
      this.create();
    }
    void this.load();
  }

  // Selecting another worktree retargets an open panel but never opens one.
  follow(path: string, label: string): void {
    if (!this.panel || this.target?.path === path) return;
    this.target = { path, label };
    this.panel.title = `Changes: ${label}`;
    this.current = undefined;
    void this.load();
  }

  private create(): void {
    const panel = vscode.window.createWebviewPanel('worktreeAgents.inspector', 'Changes', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    const nonce = randomBytes(16).toString('base64');
    panel.webview.html = inspectorHtml(nonce, panel.webview.cspSource);
    panel.title = `Changes: ${this.target?.label ?? ''}`;
    panel.webview.onDidReceiveMessage((msg: FromWebview) => { void this.onMessage(msg); });
    panel.onDidChangeViewState(() => { if (panel.visible) void this.load(); });
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.current = undefined;
      if (this.timer) clearInterval(this.timer);
      this.timer = undefined;
    });
    this.panel = panel;
    this.timer = setInterval(() => {
      if (panel.visible && vscode.window.state.focused) void this.load();
    }, REFRESH_MS);
  }

  private async load(): Promise<void> {
    const { panel, target } = this;
    if (!panel || !target || this.loading) return;
    this.loading = true;
    try {
      const inspection = await this.inspect.execute(target.path);
      // The user may have picked another worktree while git was running.
      if (this.target !== target) return;
      this.current = inspection;
      void panel.webview.postMessage({ type: 'data', label: target.label, ...inspection });
    } catch (error) {
      if (this.target !== target) return;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Changes panel failed for ${target.path}: ${message}`);
      void panel.webview.postMessage({ type: 'data', label: target.label, error: message });
    } finally {
      this.loading = false;
      if (this.target !== target) void this.load();
    }
  }

  private async onMessage(msg: FromWebview): Promise<void> {
    try {
      if (msg.type === 'ready' || msg.type === 'refresh') {
        await this.load();
        return;
      }
      const target = this.target;
      if (!target || !this.current) return;
      // Only paths the panel itself listed are opened; the webview is not trusted with arbitrary ones.
      const change = this.current.changes.find((c) => c.path === msg.path);
      if (change) await this.openChange(target.path, change);
    } catch (error) {
      this.logger.error(`Changes panel action failed: ${error instanceof Error ? error.message : String(error)}`);
      void vscode.window.showErrorMessage(`Worktree Agents: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async openChange(worktree: string, change: ChangedFile): Promise<void> {
    const file = vscode.Uri.file(join(worktree, change.path));
    if (change.kind === 'untracked' || change.kind === 'added') {
      await vscode.window.showTextDocument(file, { preview: true });
    } else if (change.kind === 'deleted') {
      await vscode.window.showTextDocument(headUri(worktree, change.path), { preview: true });
    } else {
      const before = headUri(worktree, change.from ?? change.path);
      await vscode.commands.executeCommand('vscode.diff', before, file, `${change.path} (HEAD ↔ Working Tree)`, { preview: true });
    }
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.panel?.dispose();
    for (const s of this.subscriptions) s.dispose();
  }
}
