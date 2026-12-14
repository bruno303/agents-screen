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
  reset() {
    this.outputChannels.length = 0;
    this.treeViews.length = 0;
    this.executed.length = 0;
    this.messages.length = 0;
    this.commands.clear();
    this.contexts = {};
    this.workspaceFolders = undefined;
  },
};

globalThis.__vscodeStub = state;

const disposable = { dispose() {} };
const noEvent = () => disposable;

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

class ThemeIcon {
  constructor(id) {
    this.id = id;
  }
}

module.exports = {
  EventEmitter,
  TreeItem,
  ThemeIcon,
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
  TerminalLocation: { Panel: 1, Editor: 2 },
  Uri: { file: (fsPath) => ({ scheme: 'file', fsPath }) },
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
    createTreeView(id, options) {
      const view = { id, options, visible: true, onDidChangeVisibility: noEvent, dispose() {} };
      state.treeViews.push(view);
      return view;
    },
    onDidChangeWindowState: noEvent,
    showOpenDialog: async () => undefined,
    showInformationMessage: async (message) => {
      state.messages.push(message);
    },
    showWarningMessage: async (message) => {
      state.messages.push(message);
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
