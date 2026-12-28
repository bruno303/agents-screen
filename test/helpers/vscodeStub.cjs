/**
 * Minimal CommonJS stub of the `vscode` module.
 *
 * `test/bundle.test.ts` copies this file into a temporary sandbox as
 * `node_modules/vscode/index.js` so the *built* bundle can be loaded outside
 * an extension host. Loading the artifact catches unresolved requires that
 * the TypeScript sources hide. Vitest also aliases `vscode` to this module so
 * source tests can import the real TypeScript modules directly.
 */
'use strict';

const state = {
  outputChannels: [],
  outputLines: {},
  treeViews: [],
  executed: [],
  messages: [],
  commands: new Map(),
  contexts: {},
  workspaceFolders: undefined,
  terminals: [],
  createdTerminals: [],
  terminalProcessId: Promise.resolve(1234),
  commandHook: undefined,
  actions: [],
  inputs: {},
  // event name -> live listener registrations, so tests can prove disposal
  subscriptions: {},
  configuration: new Map(),
  textDocumentContentProviders: new Map(),
  extensions: new Map(),
  clipboardWrites: [],
  openDialog: undefined,
  showTextDocumentCalls: [],
  webviewPanels: [],
  fileDecorationProviders: [],
  tasks: [],
  taskExecutions: [],
  executeTaskHook: undefined,
  statusBarMessages: [],
  windowState: { focused: true },
  reset() {
    this.outputChannels.length = 0;
    this.outputLines = {};
    this.treeViews.length = 0;
    this.executed.length = 0;
    this.messages.length = 0;
    this.commands.clear();
    this.contexts = {};
    this.workspaceFolders = undefined;
    this.terminals.length = 0;
    this.createdTerminals.length = 0;
    this.terminalProcessId = Promise.resolve(1234);
    this.commandHook = undefined;
    this.actions.length = 0;
    this.inputs = {};
    this.subscriptions = {};
    this.configuration.clear();
    this.textDocumentContentProviders.clear();
    this.extensions.clear();
    this.clipboardWrites.length = 0;
    this.openDialog = undefined;
    this.showTextDocumentCalls.length = 0;
    this.webviewPanels.length = 0;
    this.fileDecorationProviders.length = 0;
    this.tasks.length = 0;
    this.taskExecutions.length = 0;
    this.executeTaskHook = undefined;
    this.statusBarMessages.length = 0;
    this.windowState = { focused: true };
  },
  fireEvent(name, payload) {
    const listeners = this.subscriptions[name];
    if (!listeners) return;
    for (const listener of [...listeners]) listener(payload);
  },
  listenerCount(name) {
    return this.subscriptions[name]?.size ?? 0;
  },
};

globalThis.__vscodeStub = state;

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

class FileDecoration {
  constructor(badge, tooltip, color) {
    this.badge = badge;
    this.tooltip = tooltip;
    this.color = color;
  }
}

class ThemeIcon {
  constructor(id, color) {
    this.id = id;
    this.color = color;
  }
}

class ProcessExecution {
  constructor(process, argsOrOptions, options) {
    this.process = process;
    if (Array.isArray(argsOrOptions) || argsOrOptions === undefined) {
      this.args = argsOrOptions ?? [];
      this.options = options ?? {};
    } else {
      this.args = [];
      this.options = argsOrOptions;
    }
  }
}

class Task {
  constructor(definition, scope, name, source, execution, problemMatchers) {
    this.definition = definition;
    this.scope = scope;
    this.name = name;
    this.source = source;
    this.execution = execution;
    if (problemMatchers !== undefined) this.problemMatchers = problemMatchers;
    this.presentationOptions = {};
  }
}

function createTreeView(id, options) {
  const visibilityEmitter = new EventEmitter();
  const selectionEmitter = new EventEmitter();
  const view = {
    id,
    options,
    visible: true,
    badge: undefined,
    disposed: false,
    revealCalls: [],
    onDidChangeVisibility: (listener) => visibilityEmitter.event(listener),
    onDidChangeSelection: (listener) => selectionEmitter.event(listener),
    reveal(node, revealOptions) {
      view.revealCalls.push({ node, options: revealOptions });
      return Promise.resolve();
    },
    fireDidChangeSelection(selection) {
      selectionEmitter.fire({ selection });
    },
    fireDidChangeVisibility(visible) {
      if (typeof visible === 'boolean') view.visible = visible;
      visibilityEmitter.fire({ visible: view.visible });
    },
    setVisible(visible) {
      view.visible = visible;
      visibilityEmitter.fire({ visible });
    },
    dispose() {
      if (view.disposed) return;
      view.disposed = true;
      visibilityEmitter.dispose();
      selectionEmitter.dispose();
    },
  };
  state.treeViews.push(view);
  return view;
}

function createWebviewPanel(viewType, title, showOptions, options) {
  const messageEmitter = new EventEmitter();
  const viewStateEmitter = new EventEmitter();
  const disposeEmitter = new EventEmitter();
  const postedMessages = [];
  const webviewOptions = options === undefined ? undefined : { ...options };
  if (webviewOptions) {
    delete webviewOptions.retainContextWhenHidden;
    delete webviewOptions.enableFindWidget;
  }
  const webview = {
    html: '',
    cspSource: 'vscode-webview:',
    options: webviewOptions,
    postedMessages,
    onDidReceiveMessage: (listener) => messageEmitter.event(listener),
    postMessage(message) {
      postedMessages.push(message);
      return Promise.resolve(true);
    },
    asWebviewUri(uri) {
      return uri;
    },
    fireDidReceiveMessage(message) {
      messageEmitter.fire(message);
    },
  };
  const panel = {
    viewType,
    title,
    visible: true,
    active: true,
    disposed: false,
    options,
    showOptions,
    revealCalls: [],
    webview,
    postedMessages,
    reveal(viewColumn, preserveFocus) {
      panel.revealCalls.push({ viewColumn, preserveFocus });
    },
    onDidChangeViewState: (listener) => viewStateEmitter.event(listener),
    onDidDispose: (listener) => disposeEmitter.event(listener),
    fireDidReceiveMessage(message) {
      messageEmitter.fire(message);
    },
    fireDidChangeViewState(viewState) {
      if (viewState && typeof viewState.visible === 'boolean') panel.visible = viewState.visible;
      viewStateEmitter.fire({ webviewPanel: panel, visible: panel.visible, active: panel.active, ...viewState });
    },
    setVisible(visible) {
      panel.visible = visible;
      panel.active = visible;
      viewStateEmitter.fire({ webviewPanel: panel, visible, active: panel.active });
    },
    dispose() {
      if (panel.disposed) return;
      panel.disposed = true;
      panel.visible = false;
      disposeEmitter.fire();
      disposeEmitter.dispose();
      messageEmitter.dispose();
      viewStateEmitter.dispose();
    },
  };
  state.webviewPanels.push(panel);
  return panel;
}

module.exports = {
  EventEmitter,
  TreeItem,
  ThemeIcon,
  ThemeColor,
  FileDecoration,
  ProcessExecution,
  Task,
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
  ViewColumn: { Active: -1, Beside: -2, One: 1 },
  TerminalLocation: { Panel: 1, Editor: 2 },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
  TaskScope: { Global: 1, Workspace: 2 },
  TaskRevealKind: { Always: 1, Silent: 2, Never: 3 },
  TaskPanelKind: { Shared: 1, Dedicated: 2, New: 3 },
  Uri: {
    file: (fsPath) => ({ scheme: 'file', fsPath }),
    from: (parts) => ({ ...parts }),
    joinPath: (base, ...segments) => ({ ...base, fsPath: [base.fsPath, ...segments].join('/') }),
  },
  window: {
    get state() {
      return state.windowState;
    },
    createOutputChannel(name) {
      state.outputChannels.push(name);
      const outputLines = (state.outputLines[name] ??= []);
      return {
        name,
        appendLine(message) {
          outputLines.push(message);
        },
        show() {},
        dispose() {},
      };
    },
    get terminals() {
      return state.terminals;
    },
    setStatusBarMessage(message) {
      state.statusBarMessages.push(message);
      return { dispose() {} };
    },
    onDidOpenTerminal: trackedEvent('onDidOpenTerminal'),
    onDidCloseTerminal: trackedEvent('onDidCloseTerminal'),
    onDidChangeTerminalShellIntegration: trackedEvent('onDidChangeTerminalShellIntegration'),
    onDidStartTerminalShellExecution: trackedEvent('onDidStartTerminalShellExecution'),
    onDidEndTerminalShellExecution: trackedEvent('onDidEndTerminalShellExecution'),
    createTreeView,
    onDidChangeWindowState: trackedEvent('onDidChangeWindowState'),
    registerFileDecorationProvider(provider) {
      state.fileDecorationProviders.push(provider);
      let disposed = false;
      return {
        get disposed() {
          return disposed;
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          const index = state.fileDecorationProviders.indexOf(provider);
          if (index >= 0) state.fileDecorationProviders.splice(index, 1);
        },
      };
    },
    createWebviewPanel,
    showOpenDialog: async () => state.openDialog ?? state.inputs.openDialog,
    showTextDocument: async (uri, options) => {
      state.showTextDocumentCalls.push(options === undefined ? { uri } : { uri, options });
      return undefined;
    },
    // Tests script the answers in state.inputs; undefined means the user cancelled.
    // Quick picks are matched by title: mode pick, existing-branch pick, agent pick, then base ref.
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
        case 'Start Agent':
          wanted = state.inputs.agent;
          break;
        default:
          wanted = state.inputs.base;
      }
      return wanted === undefined ? undefined : items.find((i) => i.label === wanted);
    },
    withProgress: async (_options, task) => task(),
    showInformationMessage: async (message, ...rest) => {
      state.messages.push(message);
      const wanted = state.inputs.infoAction;
      return wanted === undefined ? undefined : rest.find((r) => r === wanted);
    },
    showWarningMessage: async (message, ...rest) => {
      state.messages.push(message);
      const wanted = state.inputs.confirm ?? state.inputs.warningAction;
      return wanted === undefined ? undefined : rest.find((r) => r === wanted);
    },
    showErrorMessage: async (message) => {
      state.messages.push(message);
    },
    createTerminal(options) {
      const terminal = {
        name: options?.name,
        creationOptions: options,
        get processId() {
          return state.terminalProcessId;
        },
        showCalls: [],
        sendTextCalls: [],
        show(preserveFocus) {
          terminal.showCalls.push(preserveFocus);
          state.actions.push(`show:${terminal.name}`);
        },
        sendText(text, shouldExecute) {
          terminal.sendTextCalls.push({ text, execute: shouldExecute });
          state.actions.push(`sendText:${text}`);
        },
        dispose() {},
      };
      state.createdTerminals.push(terminal);
      return terminal;
    },
  },
  workspace: {
    get workspaceFolders() {
      return state.workspaceFolders;
    },
    registerTextDocumentContentProvider(scheme, provider) {
      state.textDocumentContentProviders.set(scheme, provider);
      return {
        dispose: () => {
          if (state.textDocumentContentProviders.get(scheme) === provider) {
            state.textDocumentContentProviders.delete(scheme);
          }
        },
      };
    },
    onDidChangeWorkspaceFolders: trackedEvent('onDidChangeWorkspaceFolders'),
    onDidChangeConfiguration: trackedEvent('onDidChangeConfiguration'),
    getConfiguration(section) {
      return {
        get(key) {
          const fullKey = section ? `${section}.${key}` : key;
          return state.configuration.get(fullKey);
        },
      };
    },
  },
  extensions: {
    getExtension: (id) => state.extensions.get(id),
  },
  env: {
    clipboard: {
      writeText: async (text) => {
        state.clipboardWrites.push(text);
      },
    },
  },
  tasks: {
    async executeTask(task) {
      const execution = {
        task,
        terminated: false,
        terminate() {
          execution.terminated = true;
        },
      };
      state.tasks.push(task);
      state.taskExecutions.push(execution);
      if (state.executeTaskHook) await state.executeTaskHook(task, execution);
      return execution;
    },
    onDidEndTaskProcess: trackedEvent('onDidEndTaskProcess'),
    onDidEndTask: trackedEvent('onDidEndTask'),
  },
  commands: {
    registerCommand(id, handler) {
      state.commands.set(id, handler);
      return { dispose: () => state.commands.delete(id) };
    },
    async executeCommand(id, ...args) {
      state.executed.push({ id, args });
      state.actions.push(`command:${id}`);
      if (id === 'setContext') state.contexts[args[0]] = args[1];
      const override = state.commandHook?.(id, args);
      if (override !== undefined) return await override;
      return undefined;
    },
  },
};
