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
};

globalThis.__vscodeStub = state;

const disposable = { dispose() {} };

module.exports = {
  window: {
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
      state.treeViews.push({ id, options });
      return { ...disposable };
    },
  },
  commands: {
    registerCommand() {
      return disposable;
    },
    async executeCommand(id, ...args) {
      state.executed.push({ id, args });
      return undefined;
    },
  },
};
