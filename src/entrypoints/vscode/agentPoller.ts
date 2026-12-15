import * as vscode from 'vscode';
import type { Settings, TerminalGateway } from '../../application/ports';
import type { SidebarService } from '../../application/sidebarService';

const DEBOUNCE_MS = 250;

// A setTimeout chain rather than setInterval so a slow `ps` can never overlap
// the next tick. Polling is skipped while the window is unfocused or no
// terminal exists, because nothing can change then.
export class AgentPoller implements vscode.Disposable {
  private timer: NodeJS.Timeout | undefined;
  private debounce: NodeJS.Timeout | undefined;
  private running = false;
  private disposed = false;
  private readonly subscriptions: { dispose(): void }[];

  constructor(
    private readonly service: SidebarService,
    private readonly terminals: TerminalGateway,
    private readonly settings: Settings,
  ) {
    this.subscriptions = [
      terminals.onDidChange(() => { this.request(); }),
      vscode.window.onDidChangeWindowState((state) => { if (state.focused) this.request(); }),
      settings.onDidChange(() => { this.reschedule(); }),
    ];
    this.request();
    this.schedule();
  }

  private request(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = undefined;
      void this.service.refreshAgents();
    }, DEBOUNCE_MS);
  }

  private schedule(): void {
    if (this.disposed) return;
    this.timer = setTimeout(() => { void this.tick(); }, this.settings.pollIntervalMs());
  }

  // While a tick runs there is no pending timer; it reads the new interval when it reschedules.
  private reschedule(): void {
    if (this.running || this.disposed) return;
    if (this.timer) clearTimeout(this.timer);
    this.schedule();
  }

  private async tick(): Promise<void> {
    this.timer = undefined;
    this.running = true;
    try {
      if (vscode.window.state.focused && this.terminals.count() > 0) await this.service.refreshAgents();
    } finally {
      this.running = false;
      this.schedule();
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
    for (const s of this.subscriptions) s.dispose();
  }
}
