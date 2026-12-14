import * as vscode from 'vscode';
import type { SidebarService } from '../../application/sidebarService';

const DEBOUNCE_MS = 300;
const PERIODIC_MS = 30_000;

// Worktrees change outside VS Code (terminal git), so besides event triggers
// there is a slow poll, but only while someone can actually see the view.
export class RefreshScheduler implements vscode.Disposable {
  private timer: NodeJS.Timeout | undefined;
  private readonly periodic: NodeJS.Timeout;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly service: SidebarService,
    private readonly view: { readonly visible: boolean; onDidChangeVisibility: vscode.Event<{ visible: boolean }> },
  ) {
    this.subscriptions.push(
      view.onDidChangeVisibility((e) => { if (e.visible) this.request(); }),
      vscode.window.onDidChangeWindowState((state) => { if (state.focused) this.request(); }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => { this.request(); }),
    );
    this.periodic = setInterval(() => {
      if (this.view.visible && vscode.window.state.focused) this.request();
    }, PERIODIC_MS);
    this.request();
  }

  request(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.runNow();
    }, DEBOUNCE_MS);
  }

  // Bypasses the debounce; used by the explicit Refresh command and tests.
  async runNow(): Promise<void> {
    await this.service.refreshWorktrees();
    await vscode.commands.executeCommand('setContext', 'worktreeAgents.hasProjects', this.service.hasProjects());
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    clearInterval(this.periodic);
    for (const s of this.subscriptions) s.dispose();
  }
}
