import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { ChangeKind, SidebarState } from '../types';

/**
 * Messages the sidebar webview sends to the extension. The markup and script live in
 * media/sidebar.js and media/sidebar.css; every data-action="..." used there must be handled
 * in extension.ts (checked by test/activation.test.ts).
 */
export type SidebarMessage =
  | { type: 'refresh' }
  | { type: 'getLatestUpdates' }
  | { type: 'saveMyWork' }
  | { type: 'shareWithTeam' }
  | { type: 'generateBlueprint' }
  | { type: 'initRepo' }
  | { type: 'openFile'; filePath: string; line?: number }
  | { type: 'fixSecretEnv'; filePath: string }
  | { type: 'resolveConflict'; filePath?: string }
  | { type: 'migrateProject' }
  | { type: 'undoLastAction' }
  | { type: 'newRepoWizard' }
  | { type: 'submissionDrop' }
  | { type: 'generateDocs' }
  | { type: 'installCommitGuard' }
  | { type: 'openPullRequest' }
  | { type: 'openRemote' }
  | { type: 'openScm' }
  | { type: 'openBlueprint' }
  | { type: 'openDiff'; filePath: string; kind?: ChangeKind }
  | { type: 'switchBranch' }
  | { type: 'cleanupMergedBranch' }
  | { type: 'openWalkthrough' }
  | { type: 'discardFile'; filePath: string }
  | { type: 'setDeadline' }
  | { type: 'copyText'; text: string };

export class GroupGitSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'groupgit.mainView';

  private view?: vscode.WebviewView;
  private currentState?: SidebarState;
  private busyAction?: string;
  private refreshing = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly onMessageHandler: (msg: SidebarMessage) => Promise<void>
  ) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')],
    };

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (message: SidebarMessage) => {
      await this.onMessageHandler(message);
    });

    webviewView.onDidDispose(() => {
      this.view = undefined;
    });

    this.postAll();
  }

  public updateState(state: SidebarState): void {
    this.currentState = state;
    this.post({ type: 'state', payload: state });
  }

  /** Marks one action as running (spinner on its button, other actions disabled). */
  public setBusy(action: string | undefined): void {
    this.busyAction = action;
    this.post({ type: 'busy', action: action ?? null });
  }

  public setRefreshing(value: boolean): void {
    this.refreshing = value;
    this.post({ type: 'refreshing', value });
  }

  private postAll(): void {
    this.post({ type: 'busy', action: this.busyAction ?? null });
    this.post({ type: 'refreshing', value: this.refreshing });
    if (this.currentState) {
      this.post({ type: 'state', payload: this.currentState });
    }
  }

  private post(message: unknown): void {
    if (this.view) {
      void this.view.webview.postMessage(message);
    }
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'sidebar.css'));
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'sidebar.js'));

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>GroupGit</title>
</head>
<body>
  <div class="topbar" aria-hidden="true"></div>
  <div id="root">
    <div class="skeleton"><div></div><div></div><div></div></div>
  </div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
