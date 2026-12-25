/**
 * Typed view of the mutable state exposed by `test/helpers/vscodeStub.cjs`.
 *
 * Tests read and program the stub through `vscodeStub()` instead of casting
 * `globalThis.__vscodeStub` at every access.
 */

export interface StubDisposable {
  dispose(): void;
  readonly disposed?: boolean;
}

export interface StubUri {
  scheme: string;
  fsPath: string;
  path?: string;
  query?: string;
  fragment?: string;
  authority?: string;
}

export interface StubWorkspaceFolder {
  uri: StubUri;
  name?: string;
  index?: number;
}

export interface StubTerminal {
  name?: string;
  creationOptions?: Record<string, unknown>;
  processId?: Promise<number | undefined>;
  exitStatus?: unknown;
  showCalls?: unknown[];
  show?(preserveFocus?: boolean): void;
  dispose?(): void;
  [key: string]: unknown;
}

export interface StubInputs extends Record<string, unknown> {
  branch?: string;
  base?: string;
  mode?: string;
  existingBranch?: string;
  confirm?: string;
  infoAction?: string;
  warningAction?: string;
  openDialog?: StubUri[];
}

export interface StubTreeDataProvider {
  getChildren(element?: unknown): unknown[];
  getTreeItem(element: unknown): unknown;
  getParent?(element: unknown): unknown;
  [key: string]: unknown;
}

export interface StubTreeViewOptions {
  treeDataProvider: StubTreeDataProvider;
  showCollapseAll?: boolean;
  [key: string]: unknown;
}

export interface StubViewBadge {
  value: number;
  tooltip: string;
}

export interface StubTreeView {
  id: string;
  options: StubTreeViewOptions;
  visible: boolean;
  badge?: StubViewBadge;
  disposed: boolean;
  revealCalls: { node: unknown; options?: unknown }[];
  onDidChangeVisibility(listener: (event: { visible: boolean }) => unknown): StubDisposable;
  onDidChangeSelection(listener: (event: { selection: unknown[] }) => unknown): StubDisposable;
  reveal(node: unknown, options?: unknown): Promise<void>;
  fireDidChangeSelection(selection: unknown[]): void;
  fireDidChangeVisibility(visible?: boolean): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

export interface StubWebview {
  html: string;
  cspSource: string;
  options?: unknown;
  postedMessages: unknown[];
  onDidReceiveMessage(listener: (message: unknown) => unknown): StubDisposable;
  postMessage(message: unknown): Promise<boolean>;
  asWebviewUri(uri: StubUri): StubUri;
  fireDidReceiveMessage(message: unknown): void;
}

export interface StubWebviewPanel {
  viewType: string;
  title: string;
  visible: boolean;
  active: boolean;
  disposed: boolean;
  options?: unknown;
  showOptions?: unknown;
  webview: StubWebview;
  postedMessages: unknown[];
  revealCalls: { viewColumn?: unknown; preserveFocus?: unknown }[];
  reveal(viewColumn?: unknown, preserveFocus?: unknown): void;
  onDidChangeViewState(
    listener: (event: { webviewPanel: StubWebviewPanel; visible: boolean; active: boolean }) => unknown,
  ): StubDisposable;
  onDidDispose(listener: () => unknown): StubDisposable;
  fireDidReceiveMessage(message: unknown): void;
  fireDidChangeViewState(viewState?: { visible?: boolean; active?: boolean; [key: string]: unknown }): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

export interface StubTextDocumentContentProvider {
  provideTextDocumentContent(uri: StubUri): unknown;
  [key: string]: unknown;
}

export interface StubExtension {
  isActive?: boolean;
  exports?: unknown;
  [key: string]: unknown;
}

export interface StubFileDecorationProvider {
  provideFileDecoration(uri: StubUri, token?: unknown): unknown;
  [key: string]: unknown;
}

export interface StubProcessExecution {
  process: string;
  args: string[];
  options: Record<string, unknown>;
}

export interface StubTask {
  definition: Record<string, unknown>;
  scope: number;
  name: string;
  source: string;
  execution: StubProcessExecution;
  presentationOptions: Record<string, unknown>;
  problemMatchers?: unknown[];
}

export interface StubTaskExecution {
  task: StubTask;
  terminated: boolean;
  terminate(): void;
}

export type StubExecuteTaskHook = (task: StubTask, execution: StubTaskExecution) => void | Promise<void>;

export interface StubShowTextDocumentCall {
  uri: StubUri;
  options?: unknown;
}

export type StubCommandHook = (id: string, args: unknown[]) => unknown;

export interface VscodeStubState {
  outputChannels: string[];
  outputLines: Record<string, string[]>;
  treeViews: StubTreeView[];
  executed: { id: string; args: unknown[] }[];
  messages: string[];
  commands: Map<string, unknown>;
  contexts: Record<string, unknown>;
  workspaceFolders: StubWorkspaceFolder[] | undefined;
  terminals: StubTerminal[];
  createdTerminals: StubTerminal[];
  terminalProcessId: Promise<number | undefined>;
  commandHook: StubCommandHook | undefined;
  actions: string[];
  inputs: StubInputs;
  subscriptions: Record<string, Set<unknown> | undefined>;
  configuration: Map<string, unknown>;
  textDocumentContentProviders: Map<string, StubTextDocumentContentProvider>;
  extensions: Map<string, StubExtension>;
  clipboardWrites: string[];
  openDialog: StubUri[] | undefined;
  showTextDocumentCalls: StubShowTextDocumentCall[];
  webviewPanels: StubWebviewPanel[];
  fileDecorationProviders: StubFileDecorationProvider[];
  tasks: StubTask[];
  taskExecutions: StubTaskExecution[];
  executeTaskHook: StubExecuteTaskHook | undefined;
  statusBarMessages: string[];
  windowState: { focused: boolean };
  reset(): void;
  fireEvent(name: string, payload?: unknown): void;
  listenerCount(name: string): number;
}

export interface VscodeStubGlobal {
  __vscodeStub?: VscodeStubState;
}

export function vscodeStub(): VscodeStubState {
  const state = (globalThis as typeof globalThis & VscodeStubGlobal).__vscodeStub;
  if (!state) throw new Error('The vscode stub is not loaded; import "vscode" before reading its state.');
  return state;
}

export const VSCODE_EVENTS = {
  windowState: 'onDidChangeWindowState',
  openTerminal: 'onDidOpenTerminal',
  closeTerminal: 'onDidCloseTerminal',
  terminalShellIntegration: 'onDidChangeTerminalShellIntegration',
  startTerminalShellExecution: 'onDidStartTerminalShellExecution',
  endTerminalShellExecution: 'onDidEndTerminalShellExecution',
  workspaceFolders: 'onDidChangeWorkspaceFolders',
  configuration: 'onDidChangeConfiguration',
  endTaskProcess: 'onDidEndTaskProcess',
  endTask: 'onDidEndTask',
} as const;

export type VscodeEventName = (typeof VSCODE_EVENTS)[keyof typeof VSCODE_EVENTS];

export function fireVscodeEvent(name: VscodeEventName, payload?: unknown): void {
  vscodeStub().fireEvent(name, payload);
}

export function fireTaskEndProcess(execution: Pick<StubTaskExecution, 'task'>, exitCode: number | undefined): void {
  fireVscodeEvent(VSCODE_EVENTS.endTaskProcess, { execution, exitCode });
}

export function fireTaskEnd(execution: Pick<StubTaskExecution, 'task'>): void {
  fireVscodeEvent(VSCODE_EVENTS.endTask, { execution });
}

export function setWindowFocused(focused: boolean): void {
  vscodeStub().windowState.focused = focused;
  fireVscodeEvent(VSCODE_EVENTS.windowState, { focused });
}
