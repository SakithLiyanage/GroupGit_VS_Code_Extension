// Minimal stand-in for the `vscode` module so extension code can run under plain Node in tests.
// Anything not modelled explicitly returns a harmless chainable no-op.
const anyProxy = new Proxy(function () {}, {
  get: (_t, key) => (key === 'then' ? undefined : anyProxy), // never look like a Promise
  apply: () => anyProxy,
  construct: () => anyProxy,
});

const calls = { commands: [], webviewProviders: [] };
const disposable = { dispose() {} };

module.exports = {
  __calls: calls,
  commands: {
    registerCommand: (id) => {
      calls.commands.push(id);
      return disposable;
    },
    executeCommand: async () => undefined,
  },
  window: new Proxy(
    {
      registerWebviewViewProvider: (id) => {
        calls.webviewProviders.push(id);
        return disposable;
      },
    },
    { get: (t, k) => (k in t ? t[k] : anyProxy) }
  ),
  workspace: new Proxy(
    { workspaceFolders: undefined },
    { get: (t, k) => (k in t ? t[k] : () => disposable) }
  ),
  env: anyProxy,
  Uri: anyProxy,
  ProgressLocation: { Notification: 15 },
  ViewColumn: { Active: -1 },
  Position: anyProxy,
  Range: anyProxy,
  Selection: anyProxy,
};
