import * as vscode from 'vscode';
import type { Disposable, TerminalGateway, TerminalOpener, TerminalSnapshot } from '../../application/ports';

const PROCESS_ID_TIMEOUT_MS = 500;
// A new shell can take a while to start; the wait only bounds the maximize path.
const TERMINAL_READY_TIMEOUT_MS = 5000;

type OpenRequest = Parameters<TerminalOpener['open']>[0];

function withTimeout<T>(value: Thenable<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { resolve(undefined); }, ms);
    Promise.resolve(value).then(
      (v) => { clearTimeout(timer); resolve(v); },
      () => { clearTimeout(timer); resolve(undefined); },
    );
  });
}

export class VscodeTerminals implements TerminalOpener, TerminalGateway {
  // Terminals have no id of their own; the id only needs to be stable for the session.
  private readonly ids = new WeakMap<vscode.Terminal, string>();
  private counter = 0;
  // Opens run one at a time: the panel commands below are toggles, so two interleaved
  // sequences would undo each other. A failed open must not block the ones queued after it.
  private queue: Promise<void> = Promise.resolve();

  open(request: OpenRequest): Promise<void> {
    const run = this.queue.then(() => this.openNow(request));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async openNow(request: OpenRequest): Promise<void> {
    const terminal = vscode.window.createTerminal({
      name: request.name,
      cwd: request.cwd,
      location: request.location === 'editor' ? vscode.TerminalLocation.Editor : vscode.TerminalLocation.Panel,
    });
    try {
      if (request.maximizePanel && request.location === 'panel') {
        // show() is fire-and-forget: the renderer creates the terminal instance first and only
        // then opens the panel. Waiting for the shell here makes sure a previous open's late show
        // cannot reopen the panel between closePanel and the toggle below.
        await withTimeout(terminal.processId, TERMINAL_READY_TIMEOUT_MS);
        // Extensions cannot read whether the panel is maximized, and toggling from a hidden
        // panel always maximizes it. Closing first makes the sequence the same every time.
        await vscode.commands.executeCommand('workbench.action.closePanel');
        await vscode.commands.executeCommand('workbench.action.toggleMaximizedPanel');
      }
    } finally {
      terminal.show();
    }
    // Only a fully successful open types into the shell: a rejected panel command above
    // unwinds before this line, so no half-typed command is left in a failing terminal.
    if (request.command !== undefined) terminal.sendText(request.command, true);
  }

  async list(): Promise<TerminalSnapshot[]> {
    const live = vscode.window.terminals.filter((t) => t.exitStatus === undefined);
    return Promise.all(live.map(async (terminal) => {
      const snapshot: TerminalSnapshot = { id: this.idOf(terminal), name: terminal.name };
      const shellPid = await withTimeout(terminal.processId, PROCESS_ID_TIMEOUT_MS);
      if (shellPid !== undefined) snapshot.shellPid = shellPid;
      const integrationCwd = terminal.shellIntegration?.cwd?.fsPath;
      if (integrationCwd !== undefined) snapshot.shellIntegrationCwd = integrationCwd;
      const creationCwd = creationCwdOf(terminal);
      if (creationCwd !== undefined) snapshot.creationCwd = creationCwd;
      return snapshot;
    }));
  }

  focus(terminalId: string): boolean {
    const terminal = this.liveById(terminalId);
    if (!terminal) return false;
    terminal.show(false);
    return true;
  }

  count(): number {
    return vscode.window.terminals.length;
  }

  dispose(terminalId: string): void {
    this.liveById(terminalId)?.dispose();
  }

  onDidChange(listener: () => void): Disposable {
    const notify = (): void => { listener(); };
    const subscriptions = [
      vscode.window.onDidOpenTerminal(notify),
      vscode.window.onDidCloseTerminal(notify),
      vscode.window.onDidChangeTerminalShellIntegration(notify),
      vscode.window.onDidStartTerminalShellExecution(notify),
      vscode.window.onDidEndTerminalShellExecution(notify),
    ];
    return { dispose: () => { for (const s of subscriptions) s.dispose(); } };
  }

  private liveById(terminalId: string): vscode.Terminal | undefined {
    return vscode.window.terminals.find((t) => t.exitStatus === undefined && this.idOf(t) === terminalId);
  }

  private idOf(terminal: vscode.Terminal): string {
    let id = this.ids.get(terminal);
    if (id === undefined) {
      this.counter += 1;
      id = `terminal-${this.counter}`;
      this.ids.set(terminal, id);
    }
    return id;
  }
}

function creationCwdOf(terminal: vscode.Terminal): string | undefined {
  const cwd = (terminal.creationOptions as vscode.TerminalOptions).cwd;
  if (cwd === undefined) return undefined;
  return typeof cwd === 'string' ? cwd : cwd.fsPath;
}
