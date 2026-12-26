// Minimal stand-in for the `vscode` module so extension code can run under plain Node in tests.
// Anything not modelled explicitly returns a harmless chainable no-op.
const anyProxy = new Proxy(function () {}, {
  get: (_t, key) => (key === 'then' ? undefined : anyProxy), // never look like a Promise
  apply: () => anyProxy,
  construct: () => anyProxy,
  set: () => true, // e.g. statusBarItem.text = '...'
});

const calls = { commands: [], webviewProviders: [], contentProviders: {} };

class EventEmitter {
  constructor() {
    this.listeners = [];
    this.event = (listener) => {
      this.listeners.push(listener);
      return { dispose: () => (this.listeners = this.listeners.filter((l) => l !== listener)) };
    };
  }
  fire(value) {
    for (const l of this.listeners) l(value);
  }
  dispose() {
    this.listeners = [];
  }
}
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
    {
      workspaceFolders: undefined,
      textDocuments: [],
      registerTextDocumentContentProvider: (scheme, provider) => {
        calls.contentProviders[scheme] = provider;
        return disposable;
      },
      getConfiguration: () => ({ get: (_key, fallback) => fallback }),
    },
    { get: (t, k) => (k in t ? t[k] : () => disposable) }
  ),
  EventEmitter,
  env: anyProxy,
  Uri: anyProxy,
  ProgressLocation: { Notification: 15 },
  ViewColumn: { Active: -1, Beside: -2 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  TextEditorRevealType: { InCenter: 2 },
  ThemeColor: anyProxy,
  MarkdownString: anyProxy,
  RelativePattern: anyProxy,
  Position: anyProxy,
  Range: anyProxy,
  Selection: anyProxy,
};
