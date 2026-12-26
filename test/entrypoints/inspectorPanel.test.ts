import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import type { WorktreeContents } from '../../src/application/ports';
import type { InspectWorktree, WorktreeInspection } from '../../src/application/useCases/inspectWorktree';
import { summarizeChanges, type ChangedFile } from '../../src/domain/changes';
import { HEAD_SCHEME, HeadContentProvider, InspectorPanel } from '../../src/entrypoints/vscode/inspectorPanel';
import { inspectorHtml } from '../../src/entrypoints/vscode/inspectorHtml';
import { MemoryLogger } from '../helpers/fakes';
import { VSCODE_EVENTS, setWindowFocused, vscodeStub, type StubWebviewPanel } from '../helpers/vscodeState';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function inspection(changes: ChangedFile[] = [{ path: 'src/mod.ts', kind: 'modified', staged: false, stats: { added: 2, removed: 1 } }]): WorktreeInspection {
  return { changes, totals: summarizeChanges(changes) };
}

const createdPanels: InspectorPanel[] = [];

function setup() {
  const logger = new MemoryLogger();
  const execute = vi.fn((_path: string): Promise<WorktreeInspection> => Promise.resolve(inspection()));
  const inspect = { execute } as unknown as InspectWorktree;
  const panel = new InspectorPanel(inspect, logger);
  createdPanels.push(panel);
  return { panel, inspect, execute, logger };
}

function webviewPanel(index = 0): StubWebviewPanel {
  const panel = vscodeStub().webviewPanels[index];
  if (!panel) throw new Error(`Expected a webview panel at index ${index}`);
  return panel;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const panel of createdPanels) panel.dispose();
  createdPanels.length = 0;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('HeadContentProvider', () => {
  it('reads HEAD content using the URI query as worktree and the path without its leading slash', async () => {
    const fileAtHead = vi.fn((_worktree: string, _relativePath: string): Promise<string | undefined> => Promise.resolve('old content'));
    const contents = { changes: vi.fn(() => Promise.resolve([])), fileAtHead } as unknown as WorktreeContents;
    const provider = new HeadContentProvider(contents);
    const uri = vscode.Uri.from({ scheme: HEAD_SCHEME, path: '/src/file.ts', query: '/repo/wt' });

    await expect(provider.provideTextDocumentContent(uri)).resolves.toBe('old content');
    expect(fileAtHead).toHaveBeenCalledWith('/repo/wt', 'src/file.ts');
  });

  it('returns an empty string when the file has no content at HEAD', async () => {
    const fileAtHead = vi.fn((_worktree: string, _relativePath: string): Promise<string | undefined> => Promise.resolve(undefined));
    const contents = { changes: vi.fn(() => Promise.resolve([])), fileAtHead } as unknown as WorktreeContents;
    const provider = new HeadContentProvider(contents);
    const uri = vscode.Uri.from({ scheme: HEAD_SCHEME, path: '/src/missing.ts', query: '/repo/wt' });

    await expect(provider.provideTextDocumentContent(uri)).resolves.toBe('');
    expect(fileAtHead).toHaveBeenCalledWith('/repo/wt', 'src/missing.ts');
  });
});

describe('InspectorPanel', () => {
  describe('lifecycle and loading', () => {
    it('show creates a configured webview panel, renders HTML, sets the title and posts the inspection', async () => {
      const { panel, execute } = setup();
      const data = inspection();
      execute.mockResolvedValueOnce(data);

      panel.show('/w/app', 'feature');

      const stub = webviewPanel();
      expect(vscodeStub().webviewPanels).toHaveLength(1);
      expect(stub.viewType).toBe('worktreeAgents.inspector');
      expect(stub.showOptions).toEqual({ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
      expect(stub.options).toEqual({ enableScripts: true, retainContextWhenHidden: true });
      expect(stub.webview.options).toEqual({ enableScripts: true });
      expect(stub.title).toBe('Changes: feature');
      const nonce = /'nonce-([^']+)'/.exec(stub.webview.html)?.[1] ?? '';
      expect(nonce).not.toBe('');
      expect(stub.webview.html).toBe(inspectorHtml(nonce, stub.webview.cspSource));
      expect(stub.webview.html).toContain("default-src 'none'");
      expect(stub.webview.html).toContain(stub.webview.cspSource);

      await flushMicrotasks();
      expect(execute).toHaveBeenCalledWith('/w/app');
      expect(stub.postedMessages).toEqual([{ type: 'data', label: 'feature', ...data }]);
    });

    it('show on an open panel reveals it beside without focus, updates the title and loads again', async () => {
      const { panel, execute } = setup();
      panel.show('/w/one', 'one');
      await flushMicrotasks();
      const stub = webviewPanel();
      execute.mockClear();

      panel.show('/w/two', 'two');
      await flushMicrotasks();

      expect(vscodeStub().webviewPanels).toHaveLength(1);
      expect(stub.revealCalls).toEqual([{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }]);
      expect(stub.title).toBe('Changes: two');
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledWith('/w/two');
      expect(stub.postedMessages).toHaveLength(2);
      expect(stub.postedMessages[1]).toEqual({ type: 'data', label: 'two', ...inspection() });
    });

    it('follow does nothing when no panel is open', async () => {
      const { panel, execute } = setup();

      panel.follow('/w/one', 'one');
      await flushMicrotasks();

      expect(vscodeStub().webviewPanels).toHaveLength(0);
      expect(execute).not.toHaveBeenCalled();
    });

    it('follow does nothing when the path is already the target', async () => {
      const { panel, execute } = setup();
      panel.show('/w/one', 'one');
      await flushMicrotasks();
      const stub = webviewPanel();
      execute.mockClear();

      panel.follow('/w/one', 'renamed');
      await flushMicrotasks();

      expect(stub.title).toBe('Changes: one');
      expect(execute).not.toHaveBeenCalled();
      expect(stub.postedMessages).toHaveLength(1);
    });

    it('follow retargets an open panel, clears the current inspection and posts the new data', async () => {
      const { panel, execute } = setup();
      execute.mockResolvedValueOnce(inspection([{ path: 'old.ts', kind: 'modified', staged: false }]));
      panel.show('/w/one', 'one');
      await flushMicrotasks();
      const stub = webviewPanel();

      const gate = deferred<WorktreeInspection>();
      const next = inspection([{ path: 'new.ts', kind: 'added', staged: true }]);
      execute.mockReturnValueOnce(gate.promise);

      panel.follow('/w/two', 'two');
      expect(stub.title).toBe('Changes: two');
      expect(execute).toHaveBeenLastCalledWith('/w/two');

      // The old changes were cleared while loading, so a click from the previous worktree is ignored.
      stub.fireDidReceiveMessage({ type: 'openChange', path: 'old.ts' });
      await flushMicrotasks();
      expect(vscodeStub().showTextDocumentCalls).toEqual([]);
      expect(vscodeStub().executed).toEqual([]);

      gate.resolve(next);
      await flushMicrotasks();
      expect(stub.postedMessages.at(-1)).toEqual({ type: 'data', label: 'two', ...next });
    });

    it('load skips without a panel or target and skips concurrent calls while already loading', async () => {
      const { panel, execute } = setup();
      setWindowFocused(true);
      await flushMicrotasks();
      expect(execute).not.toHaveBeenCalled();

      const gate = deferred<WorktreeInspection>();
      execute.mockReturnValueOnce(gate.promise);
      panel.show('/w/one', 'one');
      expect(execute).toHaveBeenCalledTimes(1);

      const stub = webviewPanel();
      stub.fireDidReceiveMessage({ type: 'refresh' });
      setWindowFocused(true);
      stub.fireDidChangeViewState({ visible: true });
      await flushMicrotasks();
      expect(execute).toHaveBeenCalledTimes(1);

      gate.resolve(inspection());
      await flushMicrotasks();
      expect(stub.postedMessages).toHaveLength(1);
    });

    it('discards a stale in-flight result and automatically loads the new target', async () => {
      const { panel, execute } = setup();
      const staleGate = deferred<WorktreeInspection>();
      execute.mockReturnValueOnce(staleGate.promise);
      panel.show('/w/one', 'one');
      const stub = webviewPanel();

      panel.show('/w/two', 'two');
      expect(execute).toHaveBeenCalledTimes(1);

      staleGate.resolve(inspection([{ path: 'old.ts', kind: 'modified', staged: false }]));
      await flushMicrotasks();
      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute).toHaveBeenLastCalledWith('/w/two');
      expect(stub.postedMessages).toEqual([{ type: 'data', label: 'two', ...inspection() }]);
    });

    it('ignores a stale failure and automatically loads the new target', async () => {
      const { panel, execute, logger } = setup();
      const staleGate = deferred<WorktreeInspection>();
      execute.mockReturnValueOnce(staleGate.promise);
      panel.show('/w/one', 'one');
      const stub = webviewPanel();

      panel.show('/w/two', 'two');
      staleGate.reject(new Error('old failed'));
      await flushMicrotasks();

      expect(logger.warns).toEqual([]);
      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute).toHaveBeenLastCalledWith('/w/two');
      expect(stub.postedMessages).toEqual([{ type: 'data', label: 'two', ...inspection() }]);
    });

    async function expectLoadFailure(thrown: unknown, message: string): Promise<void> {
      const { panel, execute, logger } = setup();
      execute.mockRejectedValueOnce(thrown);

      panel.show('/w/one', 'one');
      await flushMicrotasks();

      const stub = webviewPanel();
      expect(logger.warns).toEqual([`Changes panel failed for /w/one: ${message}`]);
      expect(stub.postedMessages).toEqual([{ type: 'data', label: 'one', error: message }]);
    }

    it('logs a warning and posts the error when load throws an Error', async () => {
      await expectLoadFailure(new Error('git failed'), 'git failed');
    });

    it('logs a warning and posts the error when load throws a non-Error', async () => {
      await expectLoadFailure('plain failure', 'plain failure');
    });

    it('loads when the window becomes focused while a target is shown', async () => {
      const { panel, execute } = setup();
      panel.show('/w/one', 'one');
      await flushMicrotasks();
      const stub = webviewPanel();
      execute.mockClear();

      setWindowFocused(false);
      await flushMicrotasks();
      expect(execute).not.toHaveBeenCalled();

      setWindowFocused(true);
      await flushMicrotasks();
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledWith('/w/one');
      expect(stub.postedMessages).toHaveLength(2);
    });

    it('loads when the panel becomes visible but not when it is hidden', async () => {
      const { panel, execute } = setup();
      panel.show('/w/one', 'one');
      await flushMicrotasks();
      const stub = webviewPanel();
      execute.mockClear();

      stub.fireDidChangeViewState({ visible: false });
      await flushMicrotasks();
      expect(execute).not.toHaveBeenCalled();

      stub.fireDidChangeViewState({ visible: true });
      await flushMicrotasks();
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledWith('/w/one');
    });

    it('polls every 4000 ms only while the panel is visible and the window is focused', async () => {
      const { panel, execute } = setup();
      panel.show('/w/one', 'one');
      await flushMicrotasks();
      const stub = webviewPanel();
      execute.mockClear();

      await vi.advanceTimersByTimeAsync(3999);
      expect(execute).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(execute).toHaveBeenCalledTimes(1);

      execute.mockClear();
      setWindowFocused(false);
      await vi.advanceTimersByTimeAsync(4000);
      expect(execute).not.toHaveBeenCalled();

      execute.mockClear();
      setWindowFocused(true);
      await flushMicrotasks();
      expect(execute).toHaveBeenCalledTimes(1);
      execute.mockClear();
      stub.fireDidChangeViewState({ visible: false });
      await vi.advanceTimersByTimeAsync(4000);
      expect(execute).not.toHaveBeenCalled();

      execute.mockClear();
      stub.fireDidChangeViewState({ visible: true });
      await flushMicrotasks();
      expect(execute).toHaveBeenCalledTimes(1);
      execute.mockClear();
      await vi.advanceTimersByTimeAsync(4000);
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('onDidDispose clears panel, current and timer, and a later show opens a fresh panel', async () => {
      const { panel, execute } = setup();
      execute.mockResolvedValueOnce(inspection([{ path: 'old.ts', kind: 'modified', staged: false }]));
      panel.show('/w/one', 'one');
      await flushMicrotasks();
      const first = webviewPanel(0);
      expect(vi.getTimerCount()).toBe(1);

      first.dispose();
      expect(first.disposed).toBe(true);
      expect(vi.getTimerCount()).toBe(0);

      const gate = deferred<WorktreeInspection>();
      execute.mockReturnValueOnce(gate.promise);
      panel.show('/w/two', 'two');
      expect(vscodeStub().webviewPanels).toHaveLength(2);
      const second = webviewPanel(1);
      expect(second.disposed).toBe(false);
      expect(second.title).toBe('Changes: two');
      expect(vi.getTimerCount()).toBe(1);

      // The previous inspection was cleared: its old path is ignored while the new load is pending.
      second.fireDidReceiveMessage({ type: 'openChange', path: 'old.ts' });
      await flushMicrotasks();
      expect(vscodeStub().showTextDocumentCalls).toEqual([]);
      expect(vscodeStub().executed).toEqual([]);

      gate.resolve(inspection());
      await flushMicrotasks();
      expect(second.postedMessages).toEqual([{ type: 'data', label: 'two', ...inspection() }]);
    });

    it('dispose clears the interval, disposes the panel and its subscriptions', async () => {
      const { panel, execute } = setup();
      expect(vscodeStub().listenerCount(VSCODE_EVENTS.windowState)).toBe(1);
      panel.show('/w/one', 'one');
      await flushMicrotasks();
      const stub = webviewPanel(0);
      expect(vi.getTimerCount()).toBe(1);

      panel.dispose();

      expect(stub.disposed).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
      expect(vscodeStub().listenerCount(VSCODE_EVENTS.windowState)).toBe(0);

      execute.mockClear();
      setWindowFocused(true);
      await vi.advanceTimersByTimeAsync(4000);
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe('webview messages', () => {
    it('reloads on ready and refresh messages', async () => {
      const { panel, execute } = setup();
      panel.show('/w/one', 'one');
      await flushMicrotasks();
      const stub = webviewPanel();
      execute.mockClear();

      stub.fireDidReceiveMessage({ type: 'ready' });
      await flushMicrotasks();
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenLastCalledWith('/w/one');

      stub.fireDidReceiveMessage({ type: 'refresh' });
      await flushMicrotasks();
      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute).toHaveBeenLastCalledWith('/w/one');
      expect(stub.postedMessages).toHaveLength(3);
    });

    it('ignores openChange when there is no current inspection or when the path is not listed', async () => {
      const { panel, execute } = setup();
      const gate = deferred<WorktreeInspection>();
      execute.mockReturnValueOnce(gate.promise);
      panel.show('/w/app', 'app');
      const stub = webviewPanel();

      stub.fireDidReceiveMessage({ type: 'openChange', path: 'src/a.ts' });
      await flushMicrotasks();
      expect(vscodeStub().showTextDocumentCalls).toEqual([]);
      expect(vscodeStub().executed).toEqual([]);

      gate.resolve(inspection([{ path: 'src/a.ts', kind: 'modified', staged: false }]));
      await flushMicrotasks();

      stub.fireDidReceiveMessage({ type: 'openChange', path: 'src/other.ts' });
      await flushMicrotasks();
      expect(vscodeStub().showTextDocumentCalls).toEqual([]);
      expect(vscodeStub().executed).toEqual([]);

      stub.fireDidReceiveMessage({ type: 'openChange', path: 'src/a.ts' });
      await flushMicrotasks();
      expect(vscodeStub().executed).toHaveLength(1);
    });

    it('opens untracked and added files with preview true', async () => {
      const { panel, execute } = setup();
      execute.mockResolvedValueOnce(inspection([
        { path: 'src/new.ts', kind: 'untracked', staged: false },
        { path: 'src/added.ts', kind: 'added', staged: true },
      ]));
      panel.show('/w/app', 'app');
      await flushMicrotasks();
      const stub = webviewPanel();

      stub.fireDidReceiveMessage({ type: 'openChange', path: 'src/new.ts' });
      await flushMicrotasks();
      stub.fireDidReceiveMessage({ type: 'openChange', path: 'src/added.ts' });
      await flushMicrotasks();

      expect(vscodeStub().showTextDocumentCalls).toEqual([
        { uri: { scheme: 'file', fsPath: '/w/app/src/new.ts' }, options: { preview: true } },
        { uri: { scheme: 'file', fsPath: '/w/app/src/added.ts' }, options: { preview: true } },
      ]);
      expect(vscodeStub().executed).toEqual([]);
    });

    it('opens a deleted file from HEAD with preview true', async () => {
      const { panel, execute } = setup();
      execute.mockResolvedValueOnce(inspection([{ path: 'src/gone.ts', kind: 'deleted', staged: false }]));
      panel.show('/w/app', 'app');
      await flushMicrotasks();
      const stub = webviewPanel();

      stub.fireDidReceiveMessage({ type: 'openChange', path: 'src/gone.ts' });
      await flushMicrotasks();

      expect(vscodeStub().showTextDocumentCalls).toEqual([
        { uri: { scheme: HEAD_SCHEME, path: '/src/gone.ts', query: '/w/app' }, options: { preview: true } },
      ]);
      expect(vscodeStub().executed).toEqual([]);
    });

    it('diffs modified, renamed and conflicted files against HEAD with preview true', async () => {
      const { panel, execute } = setup();
      execute.mockResolvedValueOnce(inspection([
        { path: 'src/mod.ts', kind: 'modified', staged: false },
        { path: 'src/new-name.ts', kind: 'renamed', staged: true, from: 'src/old-name.ts' },
        { path: 'src/conflict.ts', kind: 'conflicted', staged: false },
      ]));
      panel.show('/w/app', 'app');
      await flushMicrotasks();
      const stub = webviewPanel();

      for (const path of ['src/mod.ts', 'src/new-name.ts', 'src/conflict.ts']) {
        stub.fireDidReceiveMessage({ type: 'openChange', path });
        await flushMicrotasks();
      }

      expect(vscodeStub().executed).toEqual([
        {
          id: 'vscode.diff',
          args: [
            { scheme: HEAD_SCHEME, path: '/src/mod.ts', query: '/w/app' },
            { scheme: 'file', fsPath: '/w/app/src/mod.ts' },
            'src/mod.ts (HEAD ↔ Working Tree)',
            { preview: true },
          ],
        },
        {
          id: 'vscode.diff',
          args: [
            { scheme: HEAD_SCHEME, path: '/src/old-name.ts', query: '/w/app' },
            { scheme: 'file', fsPath: '/w/app/src/new-name.ts' },
            'src/new-name.ts (HEAD ↔ Working Tree)',
            { preview: true },
          ],
        },
        {
          id: 'vscode.diff',
          args: [
            { scheme: HEAD_SCHEME, path: '/src/conflict.ts', query: '/w/app' },
            { scheme: 'file', fsPath: '/w/app/src/conflict.ts' },
            'src/conflict.ts (HEAD ↔ Working Tree)',
            { preview: true },
          ],
        },
      ]);
      expect(vscodeStub().showTextDocumentCalls).toEqual([]);
    });

    async function expectMessageFailure(thrown: unknown, message: string): Promise<void> {
      const { panel, execute, logger } = setup();
      execute.mockResolvedValueOnce(inspection([{ path: 'src/a.ts', kind: 'untracked', staged: false }]));
      panel.show('/w/app', 'app');
      await flushMicrotasks();
      const stub = webviewPanel();
      vi.spyOn(vscode.window, 'showTextDocument').mockRejectedValueOnce(thrown);

      stub.fireDidReceiveMessage({ type: 'openChange', path: 'src/a.ts' });
      await flushMicrotasks();

      expect(logger.errors).toEqual([`Changes panel action failed: ${message}`]);
      expect(vscodeStub().messages).toEqual([`Worktree Agents: ${message}`]);
    }

    it('logs and shows an error when message handling throws an Error', async () => {
      await expectMessageFailure(new Error('cannot open'), 'cannot open');
    });

    it('logs and shows an error when message handling throws a non-Error', async () => {
      await expectMessageFailure('plain failure', 'plain failure');
    });
  });
});
