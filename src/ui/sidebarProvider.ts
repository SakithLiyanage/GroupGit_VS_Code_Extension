import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { SidebarState } from '../types';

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
  | { type: 'installCommitGuard' };

export class GroupGitSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'groupgit.mainView';

  private view?: vscode.WebviewView;
  private currentState?: SidebarState;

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
      localResourceRoots: [this.extensionUri],
    };

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (message: SidebarMessage) => {
      await this.onMessageHandler(message);
    });

    if (this.currentState) {
      void webviewView.webview.postMessage({
        type: 'state',
        payload: this.currentState,
      });
    }
  }

  public updateState(state: SidebarState): void {
    this.currentState = state;
    if (this.view) {
      void this.view.webview.postMessage({
        type: 'state',
        payload: state,
      });
    }
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('hex');

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GroupGit</title>
  <style>
    :root {
      --card-bg: var(--vscode-sideBarSectionHeader-background, rgba(127,127,127,0.08));
      --border: var(--vscode-panel-border, rgba(127,127,127,0.25));
      --muted: var(--vscode-descriptionForeground);
      --danger: var(--vscode-errorForeground, #f14c4c);
      --warn: var(--vscode-editorWarning-foreground, #cca700);
      --ok: var(--vscode-testing-iconPassed, #388a34);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 10px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-sideBar-background);
      line-height: 1.4;
    }
    .card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 10px;
      margin-bottom: 10px;
    }
    .card-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
      font-weight: 600;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: var(--muted);
    }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 10px;
      font-size: 11px;
      font-weight: 600;
    }
    .badge-ok { background: rgba(56, 138, 52, 0.2); color: var(--ok); }
    .badge-warn { background: rgba(204, 167, 0, 0.2); color: var(--warn); }
    .badge-danger { background: rgba(241, 76, 76, 0.2); color: var(--danger); }
    .status-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      margin-bottom: 8px;
    }
    .stat-box {
      background: var(--vscode-editor-background);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 6px 8px;
    }
    .stat-label { font-size: 10px; color: var(--muted); text-transform: uppercase; }
    .stat-value { font-size: 13px; font-weight: 600; word-break: break-word; }
    .btn {
      width: 100%;
      padding: 8px 10px;
      margin-bottom: 6px;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
      text-align: left;
      display: flex;
      flex-direction: column;
      gap: 2px;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    .btn:last-child { margin-bottom: 0; }
    .btn:hover:not(:disabled) {
      background: var(--vscode-button-hoverBackground);
    }
    .btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .btn-secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    .btn-secondary:hover:not(:disabled) {
      background: var(--vscode-button-secondaryHoverBackground);
    }
    .btn-small {
      width: auto;
      padding: 4px 8px;
      margin: 4px 0 0 0;
      font-size: 11px;
    }
    .btn-sub {
      font-size: 11px;
      font-weight: 400;
      opacity: 0.85;
    }
    .banner {
      padding: 7px 9px;
      border-radius: 4px;
      margin-bottom: 8px;
      font-size: 12px;
      border-left: 3px solid var(--warn);
      background: rgba(204, 167, 0, 0.12);
    }
    .banner-danger {
      border-left-color: var(--danger);
      background: rgba(241, 76, 76, 0.14);
    }
    .item {
      padding: 7px;
      margin-bottom: 6px;
      border-radius: 4px;
      background: var(--vscode-editor-background);
      border: 1px solid var(--border);
      font-size: 12px;
    }
    .item:last-child { margin-bottom: 0; }
    .item-title {
      font-weight: 600;
      cursor: pointer;
      color: var(--vscode-textLink-foreground);
      word-break: break-all;
    }
    .item-title:hover { text-decoration: underline; }
    .item-meta { color: var(--muted); font-size: 11px; margin-top: 2px; }
    .arrow-preview {
      margin-top: 4px;
      padding: 3px 6px;
      border-radius: 3px;
      background: rgba(127,127,127,0.12);
      font-family: var(--vscode-editor-font-family);
      font-size: 11px;
      word-break: break-all;
    }
    .member-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-weight: 600;
      font-size: 12px;
    }
    .empty { color: var(--muted); font-size: 12px; }
    .footer { text-align: center; font-size: 10px; color: var(--muted); margin-top: 4px; }
  </style>
</head>
<body>
  <div id="root"><div class="empty">Loading GroupGit...</div></div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();

    function send(type, extra = {}) {
      vscode.postMessage({ type, ...extra });
    }

    function esc(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function render(state) {
      const root = document.getElementById('root');
      if (!state || !state.git.hasWorkspace) {
        root.innerHTML = '<div class="card"><div class="empty">Open a project folder in VS Code to use GroupGit.</div></div>';
        return;
      }

      const { git, structure, secrets, contributions } = state;

      // 1. Safe Sync Card
      let gitBanner = '';
      if (!git.isGitRepo) {
        gitBanner = \`
          <div class="banner">
            This folder is not a Git repository yet.
            <div>
              <button class="btn btn-small" data-action="newRepoWizard">Run New Repo Setup Wizard</button>
              <button class="btn btn-secondary btn-small" data-action="initRepo">Quick Git Init</button>
            </div>
          </div>\`;
      } else {
        if (git.conflictedFiles.length > 0) {
          const conflictButtons = git.conflictedFiles
            .map((cf) => \`<button class="btn btn-small" data-resolve="\${esc(cf)}">Resolve: \${esc(cf)}</button>\`)
            .join(' ');
          gitBanner += \`
            <div class="banner banner-danger">
              <strong>Merge conflict in \${git.conflictedFiles.length} file(s)!</strong>
              <div style="margin-top:4px;">\${conflictButtons}</div>
            </div>\`;
        }
        if (git.isDetachedHead) {
          gitBanner += \`<div class="banner">Detached HEAD state. Click "Share with Team" to move onto a safe personal branch.</div>\`;
        } else if (git.isOnProtectedBranch) {
          gitBanner += \`<div class="banner">You are on <strong>\${esc(git.currentBranch)}</strong>. "Share with Team" will auto-create a personal feature branch so main stays safe.</div>\`;
        }
        if (!git.hasRemote) {
          gitBanner += \`<div class="banner">No remote (GitHub) connected yet. You can still save locally.</div>\`;
        } else if (git.behind > 0) {
          gitBanner += \`<div class="banner">Your branch is <strong>\${git.behind} commit(s) behind</strong> your team. Click "Get Latest Updates".</div>\`;
        }
      }

      const syncDisabled = !git.isGitRepo ? 'disabled' : '';
      const pullDisabled = (!git.isGitRepo || !git.hasRemote) ? 'disabled' : '';

      const syncCard = \`
        <div class="card">
          <div class="card-header">
            <span>Safe Sync</span>
            <span class="badge \${git.isGitRepo ? 'badge-ok' : 'badge-warn'}">\${git.isGitRepo ? esc(git.currentBranch) : 'No Git'}</span>
          </div>
          \${gitBanner}
          \${git.isGitRepo ? \`
          <div class="status-grid">
            <div class="stat-box">
              <div class="stat-label">Unsaved Files</div>
              <div class="stat-value">\${git.uncommittedCount}</div>
            </div>
            <div class="stat-box">
              <div class="stat-label">Behind Team</div>
              <div class="stat-value">\${git.hasRemote ? (git.behind > 0 ? git.behind + ' behind' : 'Up to date') : 'Local only'}</div>
            </div>
          </div>\` : ''}
          <button class="btn btn-secondary" data-action="getLatestUpdates" \${pullDisabled}>
            <span>Get Latest Updates</span>
            <span class="btn-sub">Download teammates' latest changes safely</span>
          </button>
          <button class="btn" data-action="saveMyWork" \${syncDisabled}>
            <span>Save My Work</span>
            <span class="btn-sub">Check secrets & structure, then commit locally</span>
          </button>
          <button class="btn" data-action="shareWithTeam" \${syncDisabled}>
            <span>Share with Team</span>
            <span class="btn-sub">Push feature branch + auto-draft PR summary</span>
          </button>
          <button class="btn btn-secondary" data-action="undoLastAction" \${syncDisabled}>
            <span>Undo Last Action (Time Machine)</span>
            <span class="btn-sub">Safely undo a commit, bad pull, or deleted file</span>
          </button>
        </div>\`;

      // 2. Secret Leak Guard Card
      const secretBadge = secrets.findings.length === 0
        ? '<span class="badge badge-ok">Clean</span>'
        : \`<span class="badge badge-danger">\${secrets.findings.length} Alert(s)</span>\`;

      let secretBody = '';
      if (secrets.findings.length === 0) {
        secretBody = '<div class="empty">No exposed .env files or hardcoded API keys detected.</div>';
      } else {
        secretBody = secrets.findings.map((f) => \`
          <div class="item">
            <div class="item-title" data-open="\${esc(f.filePath)}" data-line="\${f.line ?? 1}">\${esc(f.filePath)}\${f.line ? ':' + f.line : ''}</div>
            <div class="item-meta">\${esc(f.message)}</div>
            \${f.isEnvFile
              ? \`<button class="btn btn-small" data-fix-env="\${esc(f.filePath)}">Protect (.gitignore + .env.example)</button>\`
              : \`<div class="arrow-preview">\${esc(f.snippet)}</div>\`}
          </div>\`).join('');
      }

      const guardBanner = git.isGitRepo && !state.commitGuardInstalled
        ? \`<div class="banner" style="margin-top:8px;">
            Commits made outside GroupGit (VS Code Source Control, terminal) are not checked yet.
            <div><button class="btn btn-small" data-action="installCommitGuard">Install Commit Guard</button></div>
          </div>\`
        : '';

      const secretCard = \`
        <div class="card">
          <div class="card-header">
            <span>Secret Leak Guard</span>
            \${secretBadge}
          </div>
          \${secretBody}
          \${guardBanner}
        </div>\`;

      // 3. Architecture / Folder Blueprint Card
      let structureBadge = '<span class="badge badge-warn">Not Set</span>';
      let structureBody = '';

      if (structure.error) {
        structureBadge = '<span class="badge badge-danger">Config Error</span>';
        structureBody = \`<div class="banner banner-danger">\${esc(structure.error)}</div>\`;
      } else if (!structure.hasBlueprint) {
        structureBody = \`
          <div class="empty" style="margin-bottom:8px;">No <code>.groupgit/structure.json</code> blueprint found. Pick a preset so your whole team uses the same folders.</div>
          <button class="btn btn-secondary" data-action="generateBlueprint">
            <span>Create Folder Blueprint</span>
            <span class="btn-sub">MVC, React + Node, Spring Boot, or Custom</span>
          </button>\`;
      } else if (structure.warnings.length === 0) {
        structureBadge = '<span class="badge badge-ok">Aligned</span>';
        structureBody = \`
          <div class="empty">All \${structure.checkedFileCount} file(s) follow the <strong>\${esc(structure.presetName)}</strong> blueprint.</div>
          \${structure.missingDirectories.length > 0
            ? \`<div class="item-meta" style="margin-top:6px;">Not created yet: \${esc(structure.missingDirectories.join(', '))}</div>\`
            : ''}\`;
      } else {
        structureBadge = \`<span class="badge badge-warn">\${structure.warnings.length} Misplaced</span>\`;
        const shown = structure.warnings.slice(0, 12);
        structureBody = shown.map((w) => \`
          <div class="item">
            <div class="item-title" data-open="\${esc(w.filePath)}" data-line="1">\${esc(w.filePath)}</div>
            <div class="item-meta">\${esc(w.reason)}</div>
            <div class="arrow-preview">Suggested: \${esc(w.suggestedTarget)}</div>
            <div class="item-meta">\${esc(w.suggestedDescription)}</div>
          </div>\`).join('');
        if (structure.warnings.length > 12) {
          structureBody += \`<div class="empty">...and \${structure.warnings.length - 12} more misplaced file(s).</div>\`;
        }
      }

      const structureCard = \`
        <div class="card">
          <div class="card-header">
            <span>Folder Blueprint</span>
            \${structureBadge}
          </div>
          \${structureBody}
        </div>\`;

      // 4. Lifecycle, Migration & Submission Tools Card (M2 + M3)
      const toolsCard = \`
        <div class="card">
          <div class="card-header">
            <span>Project &amp; Submission Tools</span>
          </div>
          <button class="btn btn-secondary" data-action="migrateProject">
            <span>Migrate Local Folder</span>
            <span class="btn-sub">Organize a messy folder into your blueprint in 1 batch</span>
          </button>
          <button class="btn btn-secondary" data-action="newRepoWizard">
            <span>New Repo Setup Wizard</span>
            <span class="btn-sub">Scaffold layout + copy WhatsApp/team clone invite</span>
          </button>
          <button class="btn btn-secondary" data-action="generateDocs">
            <span>README &amp; Viva Cheat Sheet</span>
            <span class="btn-sub">Auto-generate README.md or personal VIVA_PREP.md</span>
          </button>
          <button class="btn" data-action="submissionDrop">
            <span>Prepare Submission Drop</span>
            <span class="btn-sub">Pre-flight audit + clean .zip + optional v1.0 tag</span>
          </button>
        </div>\`;

      // 5. Contribution Health Dashboard Card (M3)
      let healthBody = '<div class="empty">No commit history yet.</div>';
      if (contributions && contributions.members.length > 0) {
        const staleHtml = contributions.staleBranches.length > 0
          ? \`<div class="banner">Stale branch(es): \${contributions.staleBranches.map((b) => esc(b.branch) + ' (' + b.daysOld + 'd)').join(', ')}</div>\`
          : '';
        const memberHtml = contributions.members.slice(0, 6).map((m) => \`
          <div class="item">
            <div class="member-row">
              <span>\${esc(m.author)}</span>
              <span class="badge badge-ok">\${m.commits} commit\${m.commits === 1 ? '' : 's'}</span>
            </div>
            <div class="item-meta">Folders: \${esc(m.topFolders.join(', ') || 'none')} &bull; Last: \${esc(m.lastCommitDate)}</div>
          </div>\`).join('');
        healthBody = staleHtml + memberHtml;
      }

      const healthCard = \`
        <div class="card">
          <div class="card-header">
            <span>Team Health</span>
            <span class="badge badge-ok">\${contributions ? contributions.totalCommits : 0} commits</span>
          </div>
          \${healthBody}
        </div>\`;

      root.innerHTML = syncCard + secretCard + structureCard + toolsCard + healthCard + \`<div class="footer">Updated \${esc(state.lastUpdated)}</div>\`;
    }

    document.addEventListener('click', (event) => {
      const target = event.target.closest('[data-action], [data-open], [data-fix-env], [data-resolve]');
      if (!target) return;

      const action = target.getAttribute('data-action');
      if (action) {
        send(action);
        return;
      }
      const openPath = target.getAttribute('data-open');
      if (openPath) {
        const line = Number(target.getAttribute('data-line') || '1');
        send('openFile', { filePath: openPath, line });
        return;
      }
      const envPath = target.getAttribute('data-fix-env');
      if (envPath) {
        send('fixSecretEnv', { filePath: envPath });
        return;
      }
      const resolvePath = target.getAttribute('data-resolve');
      if (resolvePath) {
        send('resolveConflict', { filePath: resolvePath });
      }
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg && msg.type === 'state') {
        render(msg.payload);
      }
    });

    send('refresh');
  </script>
</body>
</html>`;
  }
}
