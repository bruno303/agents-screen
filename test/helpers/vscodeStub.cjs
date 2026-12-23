/**
 * Minimal CommonJS stub of the `vscode` module.
 *
 * `test/bundle.test.ts` copies this file into a temporary sandbox as
 * `node_modules/vscode/index.js` so the *built* bundle can be loaded outside
 * an extension host. Loading the artifact catches unresolved requires that
 * the TypeScript sources hide. Later tasks extend it as the UI grows.
 */
'use strict';

const state = {
  outputChannels: [],
  treeViews: [],
  executed: [],
  messages: [],
  commands: new Map(),
  contexts: {},
  workspaceFolders: undefined,
  terminals: [],
  inputs: {},
  // event name -> live listener registrations, so tests can prove disposal
  subscriptions: {},
  reset() {
    this.outputChannels.length = 0;
    this.treeViews.length = 0;
    this.executed.length = 0;
    this.messages.length = 0;
    this.commands.clear();
    this.contexts = {};
    this.workspaceFolders = undefined;
    this.terminals.length = 0;
    this.inputs = {};
    this.subscriptions = {};
  },
};

globalThis.__vscodeStub = state;

const disposable = { dispose() {} };
const noEvent = () => disposable;

function trackedEvent(name) {
  return (listener) => {
    const set = (state.subscriptions[name] ??= new Set());
    set.add(listener);
    return { dispose: () => set.delete(listener) };
  };
}

class EventEmitter {
  constructor() {
    this.listeners = new Set();
    this.event = (listener) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
  }
  fire(value) {
    for (const listener of [...this.listeners]) listener(value);
  }
  dispose() {
    this.listeners.clear();
  }
}

class TreeItem {
  constructor(label, collapsibleState) {
    this.label = label;
    this.collapsibleState = collapsibleState;
  }
}

class ThemeColor {
  constructor(id) {
    this.id = id;
  }
}

class ThemeIcon {
  constructor(id, color) {
    this.id = id;
    this.color = color;
  }
}

module.exports = {
  EventEmitter,
  TreeItem,
  ThemeIcon,
  ThemeColor,
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
  ViewColumn: { Active: -1, Beside: -2, One: 1 },
  TerminalLocation: { Panel: 1, Editor: 2 },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
  Uri: {
    file: (fsPath) => ({ scheme: 'file', fsPath }),
    from: (parts) => ({ ...parts }),
    joinPath: (base, ...segments) => ({ ...base, fsPath: [base.fsPath, ...segments].join('/') }),
  },
  window: {
    state: { focused: true },
    createOutputChannel(name) {
      state.outputChannels.push(name);
      return {
        name,
        appendLine(message) {
          state.messages.push(message);
        },
        show() {},
        dispose() {},
      };
    },
    get terminals() {
      return state.terminals;
    },
    onDidOpenTerminal: trackedEvent('onDidOpenTerminal'),
    onDidCloseTerminal: trackedEvent('onDidCloseTerminal'),
    onDidChangeTerminalShellIntegration: trackedEvent('onDidChangeTerminalShellIntegration'),
    onDidStartTerminalShellExecution: trackedEvent('onDidStartTerminalShellExecution'),
    onDidEndTerminalShellExecution: trackedEvent('onDidEndTerminalShellExecution'),
    createTreeView(id, options) {
      const view = { id, options, visible: true, badge: undefined, onDidChangeVisibility: noEvent, onDidChangeSelection: noEvent, dispose() {} };
      state.treeViews.push(view);
      return view;
    },
    onDidChangeWindowState: trackedEvent('onDidChangeWindowState'),
    registerFileDecorationProvider: () => disposable,
    createWebviewPanel: () => ({ webview: {}, dispose() {} }),
    showOpenDialog: async () => undefined,
    // Tests script the answers in state.inputs; undefined means the user cancelled.
    // Quick picks are matched by title: mode pick, existing-branch pick, then base ref.
    showInputBox: async () => state.inputs.branch,
    showQuickPick: async (items, options) => {
      let wanted;
      switch (options?.title) {
        case 'New worktree':
          wanted = state.inputs.mode;
          break;
        case 'Check out an existing branch':
          wanted = state.inputs.existingBranch;
          break;
        default:
          wanted = state.inputs.base;
      }
      return wanted === undefined ? undefined : items.find((i) => i.label === wanted);
    },
    withProgress: async (_options, task) => task(),
    showInformationMessage: async (message) => {
      state.messages.push(message);
    },
    showWarningMessage: async (message, ...rest) => {
      state.messages.push(message);
      return state.inputs.confirm === undefined ? undefined : rest.find((r) => r === state.inputs.confirm);
    },
    showErrorMessage: async (message) => {
      state.messages.push(message);
    },
    createTerminal() {
      return { show() {} };
    },
  },
  workspace: {
    get workspaceFolders() {
      return state.workspaceFolders;
    },
    registerTextDocumentContentProvider: () => disposable,
    onDidChangeWorkspaceFolders: noEvent,
    onDidChangeConfiguration: noEvent,
    getConfiguration() {
      return { get: () => undefined };
    },
  },
  extensions: {
    getExtension: () => undefined,
  },
  env: {
    clipboard: { writeText: async () => {} },
  },
  commands: {
    registerCommand(id, handler) {
      state.commands.set(id, handler);
      return { dispose: () => state.commands.delete(id) };
    },
    async executeCommand(id, ...args) {
      state.executed.push({ id, args });
      if (id === 'setContext') state.contexts[args[0]] = args[1];
      return undefined;
    },
  },
};
