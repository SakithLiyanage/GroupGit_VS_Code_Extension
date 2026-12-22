import * as path from 'path';
import * as vscode from 'vscode';
import {
  draftPullRequestSummary,
  getContributionHealth,
} from './analytics/contributions';
import { openConflictResolverPanel } from './conflicts/resolver';
import { runDocsGenerator } from './docs/docGenerator';
import { GitService } from './git/gitService';
import {
  HookInstallResult,
  installPreCommitGuard,
  isPreCommitGuardInstalled,
} from './security/hookInstaller';
import { runUndoTimeMachine } from './git/rollback';
import { runProjectMigrator } from './migrator/migrator';
import {
  addToGitignore,
  generateEnvExample,
  scanForSecrets,
} from './security/secretGuard';
import { PRESET_QUICK_PICK_ITEMS } from './structure/presets';
import {
  BLUEPRINT_RELATIVE_PATH,
  generateBlueprint,
  validateWorkspaceStructure,
} from './structure/validator';
import { runSubmissionDrop } from './submission/packager';
import { SecretFinding, SidebarState } from './types';
import { GroupGitSidebarProvider, SidebarMessage } from './ui/sidebarProvider';
import { runNewRepoWizard } from './wizard/setupWizard';

function getWorkspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

export function activate(context: vscode.ExtensionContext): void {
  const sidebarProvider = new GroupGitSidebarProvider(
    context.extensionUri,
    async (msg: SidebarMessage) => {
      switch (msg.type) {
        case 'refresh':
          await refreshState(true);
          break;
        case 'getLatestUpdates':
          await handleGetLatestUpdates();
          break;
        case 'saveMyWork':
          await handleSaveMyWork();
          break;
        case 'shareWithTeam':
          await handleShareWithTeam();
          break;
        case 'generateBlueprint':
          await handleGenerateBlueprint();
          break;
        case 'initRepo':
          await handleInitRepo();
          break;
        case 'openFile':
          await openWorkspaceFile(msg.filePath, msg.line);
          break;
        case 'fixSecretEnv':
          await handleProtectEnvFile(msg.filePath);
          break;
        case 'resolveConflict':
          await handleResolveConflicts(msg.filePath);
          break;
        case 'migrateProject':
          await handleMigrateProject();
          break;
        case 'undoLastAction':
          await handleUndoLastAction();
          break;
        case 'newRepoWizard':
          await handleNewRepoWizard();
          break;
        case 'submissionDrop':
          await handleSubmissionDrop();
          break;
        case 'generateDocs':
          await handleGenerateDocs();
          break;
        case 'installCommitGuard':
          await handleInstallCommitGuard();
          break;
      }
    }
  );

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      GroupGitSidebarProvider.viewType,
      sidebarProvider
    )
  );

  async function refreshState(fetchRemote = false): Promise<SidebarState> {
    const workspaceRoot = getWorkspaceRoot();
    const now = new Date().toLocaleTimeString();

    if (!workspaceRoot) {
      const emptyState: SidebarState = {
        git: {
          hasWorkspace: false,
          workspaceName: '',
          isGitRepo: false,
          currentBranch: '',
          isDetachedHead: false,
          hasRemote: false,
          uncommittedCount: 0,
          stagedCount: 0,
          untrackedCount: 0,
          conflictedFiles: [],
          behind: 0,
          ahead: 0,
          isOnProtectedBranch: false,
        },
        structure: {
          hasBlueprint: false,
          blueprintPath: BLUEPRINT_RELATIVE_PATH,
          missingDirectories: [],
          warnings: [],
          checkedFileCount: 0,
        },
        secrets: {
          findings: [],
          scannedFileCount: 0,
          hasCriticalOrHigh: false,
        },
        contributions: {
          totalCommits: 0,
          members: [],
          staleBranches: [],
        },
        commitGuardInstalled: false,
        lastUpdated: now,
      };
      sidebarProvider.updateState(emptyState);
      return emptyState;
    }

    const gitService = new GitService(workspaceRoot);
    if (fetchRemote) {
      await gitService.fetchQuietly();
    }

    const [gitStatus, structureResult, rawSecrets, contributions, commitGuardInstalled] =
      await Promise.all([
        gitService.getStatus(),
        validateWorkspaceStructure(workspaceRoot),
        scanForSecrets(workspaceRoot),
        getContributionHealth(workspaceRoot),
        isPreCommitGuardInstalled(workspaceRoot),
      ]);

    const activeFiles = await gitService.filterNotIgnored(
      Array.from(new Set(rawSecrets.findings.map((f) => f.filePath)))
    );
    const activeSet = new Set(activeFiles);
    const filteredFindings = rawSecrets.findings.filter((f) =>
      activeSet.has(f.filePath)
    );

    const state: SidebarState = {
      git: gitStatus,
      structure: structureResult,
      secrets: {
        findings: filteredFindings,
        scannedFileCount: rawSecrets.scannedFileCount,
        hasCriticalOrHigh: filteredFindings.length > 0,
      },
      contributions,
      commitGuardInstalled,
      lastUpdated: now,
    };

    sidebarProvider.updateState(state);
    return state;
  }

  async function openWorkspaceFile(relPath: string, line = 1): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      return;
    }
    const uri = vscode.Uri.file(path.join(root, ...relPath.split('/')));
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(doc);
      const pos = new vscode.Position(Math.max(0, line - 1), 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos));
    } catch (err) {
      vscode.window.showErrorMessage(`Could not open ${relPath}: ${String(err)}`);
    }
  }

  async function handleInitRepo(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      return;
    }
    const gitService = new GitService(root);
    try {
      await gitService.initRepo();
      const hook = await installPreCommitGuard(root);
      vscode.window.showInformationMessage(
        `GroupGit initialized a new Git repository on "main".${hook === 'installed' ? ' The pre-commit secret guard is active.' : ''}`
      );
      await refreshState();
    } catch (err) {
      vscode.window.showErrorMessage(`Could not initialize Git: ${String(err)}`);
    }
  }

  async function handleGenerateBlueprint(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('Open a workspace folder first.');
      return;
    }

    const picked = await vscode.window.showQuickPick(
      PRESET_QUICK_PICK_ITEMS.map((item) => ({
        label: item.label,
        description: item.description,
        presetKey: item.key,
      })),
      {
        placeHolder: 'Choose your team folder architecture preset',
        title: 'GroupGit: Generate Folder Blueprint',
      }
    );

    if (!picked) {
      return;
    }

    const scaffoldChoice = await vscode.window.showQuickPick(
      [
        { label: 'Create blueprint + empty folders', createFolders: true },
        { label: 'Create blueprint file only (.groupgit/structure.json)', createFolders: false },
      ],
      {
        placeHolder: 'Should GroupGit create the missing folders for you too?',
      }
    );

    if (!scaffoldChoice) {
      return;
    }

    const filePath = await generateBlueprint(
      root,
      picked.presetKey,
      scaffoldChoice.createFolders
    );
    vscode.window.showInformationMessage(
      `Created ${BLUEPRINT_RELATIVE_PATH} (${picked.label}). Commit it so your whole team shares the same blueprint!`
    );
    const doc = await vscode.workspace.openTextDocument(filePath);
    await vscode.window.showTextDocument(doc);
    await refreshState();
  }

  async function handleProtectEnvFile(envRelPath: string): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      return;
    }
    const gitService = new GitService(root);
    await addToGitignore(root, envRelPath);
    await gitService.untrackFile(envRelPath);
    const examplePath = await generateEnvExample(root, envRelPath);
    const exampleRel = path.relative(root, examplePath).replace(/\\/g, '/');

    vscode.window.showInformationMessage(
      `Protected "${envRelPath}": added to .gitignore and generated safe template "${exampleRel}".`
    );
    await refreshState();
  }

  /**
   * mode 'commit': checks the files about to be saved (uncommitted changes).
   * mode 'share': checks the files changed by local commits that are about to be uploaded.
   */
  async function runPreCommitSecretGuard(
    root: string,
    mode: 'commit' | 'share' = 'commit'
  ): Promise<boolean> {
    const gitService = new GitService(root);
    let candidates: string[] | undefined;
    if (mode === 'commit') {
      const pendingFiles = await gitService.getPendingChangeFiles();
      if (pendingFiles.length === 0) {
        return true; // nothing to commit, nothing to leak
      }
      candidates = pendingFiles;
    } else {
      // undefined = cannot tell what will be pushed (no upstream/remote main) -> scan everything
      candidates = await gitService.getUnpushedChangedFiles();
      if (candidates && candidates.length === 0) {
        return true;
      }
    }
    const scanResult = await scanForSecrets(root, candidates);

    const notIgnored = await gitService.filterNotIgnored(
      Array.from(new Set(scanResult.findings.map((f) => f.filePath)))
    );
    const activeSet = new Set(notIgnored);
    const blockingFindings: SecretFinding[] = scanResult.findings.filter((f) =>
      activeSet.has(f.filePath)
    );

    if (blockingFindings.length === 0) {
      return true;
    }

    const envFindings = blockingFindings.filter((f) => f.isEnvFile);
    const codeFindings = blockingFindings.filter((f) => !f.isEnvFile);

    if (mode === 'share') {
      // The secret is already inside a saved commit. Protecting the file now would not remove it
      // from that commit, so pushing would still leak it. The commit must be undone first.
      const first = blockingFindings[0];
      const choice = await vscode.window.showErrorMessage(
        `GroupGit blocked sharing: ${blockingFindings.length} secret alert(s) are in work you are about to upload (e.g., ${first.message}). ` +
          'Use "Undo Last Mistake" to uncommit that save, remove the secret, then Save and Share again.',
        'Open Time Machine',
        'Open File',
        'Cancel'
      );
      if (choice === 'Open Time Machine') {
        await handleUndoLastAction();
      } else if (choice === 'Open File') {
        await openWorkspaceFile(first.filePath, first.line ?? 1);
      }
      return false;
    }

    if (envFindings.length > 0) {
      const envList = envFindings.map((f) => f.filePath).join(', ');
      const choice = await vscode.window.showErrorMessage(
        `GroupGit blocked this action: ${envList} would leak private environment secrets.`,
        'Auto-Fix (.gitignore + .env.example)',
        'Open File',
        'Cancel'
      );

      if (choice === 'Auto-Fix (.gitignore + .env.example)') {
        for (const f of envFindings) {
          await handleProtectEnvFile(f.filePath);
        }
        if (codeFindings.length === 0) {
          return true;
        }
      } else if (choice === 'Open File') {
        await openWorkspaceFile(envFindings[0].filePath, 1);
        return false;
      } else {
        return false;
      }
    }

    if (codeFindings.length > 0) {
      const first = codeFindings[0];
      const choice = await vscode.window.showErrorMessage(
        `GroupGit blocked this action: ${codeFindings.length} hardcoded secret(s) detected (e.g., ${first.message}). Move secrets to a .env file before saving.`,
        'Open First Secret',
        'Cancel'
      );
      if (choice === 'Open First Secret') {
        await openWorkspaceFile(first.filePath, first.line ?? 1);
      }
      return false;
    }

    return true;
  }

  async function runPreCommitStructureCheck(root: string): Promise<boolean> {
    const gitService = new GitService(root);
    const pendingFiles = await gitService.getPendingChangeFiles();
    const validation = await validateWorkspaceStructure(
      root,
      pendingFiles.length > 0 ? pendingFiles : undefined
    );

    if (!validation.hasBlueprint || validation.warnings.length === 0) {
      return true;
    }

    const preview = validation.warnings
      .slice(0, 3)
      .map((w) => `${w.filePath} -> ${w.suggestedTarget}`)
      .join(' | ');

    const choice = await vscode.window.showWarningMessage(
      `Folder Blueprint Warning: ${validation.warnings.length} file(s) look misplaced (${preview}).`,
      'Stop & Fix Folders',
      'Save Anyway'
    );

    return choice === 'Save Anyway';
  }

  async function handleResolveConflicts(targetFile?: string): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      return;
    }
    const gitService = new GitService(root);
    const status = await gitService.getStatus();

    if (!status.isGitRepo) {
      vscode.window.showWarningMessage('This folder is not a Git repository yet.');
      return;
    }

    if (targetFile) {
      await openConflictResolverPanel(root, targetFile, async () => {
        await refreshState(false);
      });
      return;
    }

    if (status.conflictedFiles.length === 0) {
      vscode.window.showInformationMessage('No merge conflicts detected in your repository!');
      return;
    }

    const chosen =
      status.conflictedFiles.length === 1
        ? status.conflictedFiles[0]
        : await vscode.window.showQuickPick(status.conflictedFiles, {
            title: 'GroupGit: Select Conflicted File to Resolve',
            placeHolder: 'Pick a file with merge conflicts',
          });

    if (chosen) {
      await openConflictResolverPanel(root, chosen, async () => {
        await refreshState(false);
      });
    }
  }

  async function handleGetLatestUpdates(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      return;
    }
    const gitService = new GitService(root);
    const outcome = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'GroupGit: Getting latest team updates...',
      },
      async () => gitService.getLatestUpdates()
    );

    if (outcome.ok) {
      vscode.window.showInformationMessage(outcome.summary);
    } else if (outcome.hasConflicts) {
      const choice = await vscode.window.showErrorMessage(
        outcome.summary,
        'Open Guided Conflict Resolver'
      );
      if (choice === 'Open Guided Conflict Resolver' && outcome.conflictedFiles[0]) {
        await handleResolveConflicts(outcome.conflictedFiles[0]);
      }
    } else {
      vscode.window.showWarningMessage(outcome.summary);
    }

    await refreshState();
  }

  /** Returns true only when a commit was actually created. */
  async function handleSaveMyWork(): Promise<boolean> {
    const root = getWorkspaceRoot();
    if (!root) {
      return false;
    }

    const secretsOk = await runPreCommitSecretGuard(root, 'commit');
    if (!secretsOk) {
      await refreshState();
      return false;
    }

    const structureOk = await runPreCommitStructureCheck(root);
    if (!structureOk) {
      await refreshState();
      return false;
    }

    const changeType = await vscode.window.showQuickPick(
      [
        { label: 'feat', description: 'Added a new feature or page' },
        { label: 'fix', description: 'Fixed a bug or issue' },
        { label: 'style', description: 'Updated UI, CSS, or formatting' },
        { label: 'docs', description: 'Updated README or documentation' },
        { label: 'chore', description: 'Setup, config, or folder cleanup' },
      ],
      {
        title: 'Save My Work (Step 1 of 2)',
        placeHolder: 'What kind of change did you make?',
      }
    );

    if (!changeType) {
      return false;
    }

    const description = await vscode.window.showInputBox({
      title: 'Save My Work (Step 2 of 2)',
      prompt: 'Briefly describe what you changed in plain English',
      placeHolder: 'e.g., add login form validation',
      validateInput: (val) =>
        val.trim().length < 3 ? 'Enter at least 3 characters describing your work.' : null,
    });

    if (!description) {
      return false;
    }

    const commitMessage = `${changeType.label}: ${description.trim()}`;
    const gitService = new GitService(root);
    const outcome = await gitService.saveMyWork(commitMessage);

    if (outcome.ok) {
      vscode.window.showInformationMessage(outcome.summary);
    } else {
      vscode.window.showWarningMessage(outcome.summary);
    }

    await refreshState();
    return outcome.ok;
  }

  async function handleShareWithTeam(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      return;
    }

    const gitService = new GitService(root);
    let status = await gitService.getStatus();

    if (!status.isGitRepo) {
      vscode.window.showWarningMessage('This folder is not a Git repository yet.');
      return;
    }

    if (status.conflictedFiles.length > 0) {
      vscode.window.showWarningMessage('Resolve your merge conflicts before sharing with your team.');
      return;
    }

    if (status.uncommittedCount > 0) {
      const saveFirst = await vscode.window.showWarningMessage(
        `You have ${status.uncommittedCount} unsaved file(s). Save them first before sharing with your team?`,
        'Save My Work First',
        'Share Committed Work Only',
        'Cancel'
      );
      if (saveFirst === 'Cancel' || !saveFirst) {
        return;
      }
      if (saveFirst === 'Save My Work First') {
        // Save runs its own secret + structure checks. If it is cancelled or fails, stop here
        // instead of sharing without the work the student expected to upload.
        const saved = await handleSaveMyWork();
        if (!saved) {
          return;
        }
        status = await gitService.getStatus();
      }
    }

    // Check what will actually be uploaded: the files changed by unpushed commits.
    const secretsOk = await runPreCommitSecretGuard(root, 'share');
    if (!secretsOk) {
      await refreshState();
      return;
    }

    let taskSlug: string | undefined;
    if (status.isOnProtectedBranch || status.isDetachedHead) {
      const username = await gitService.getSanitizedUsername();
      const input = await vscode.window.showInputBox({
        title: 'Create Safe Feature Branch',
        prompt: `You are on "${status.currentBranch}". GroupGit will create "feature/${username}-<task>" so main stays safe.`,
        placeHolder: 'e.g., login-page, navbar-fix, user-api',
        validateInput: (val) =>
          val.trim().length < 2 ? 'Enter a short task name (at least 2 characters).' : null,
      });
      if (!input) {
        return;
      }
      taskSlug = input;
    }

    const outcome = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'GroupGit: Sharing your branch with team...',
      },
      async () => gitService.shareWithTeam(taskSlug)
    );

    const latestState = await refreshState();

    if (outcome.ok) {
      const prSummary = await draftPullRequestSummary(
        root,
        outcome.branchName,
        latestState.structure,
        latestState.secrets
      );

      const action = await vscode.window.showInformationMessage(
        outcome.summary,
        'Copy PR Summary',
        'Open PR Summary'
      );

      if (action === 'Copy PR Summary') {
        await vscode.env.clipboard.writeText(prSummary);
        vscode.window.showInformationMessage(
          'Copied Pull Request summary to clipboard! Paste it directly into GitHub.'
        );
      } else if (action === 'Open PR Summary') {
        const doc = await vscode.workspace.openTextDocument({
          content: prSummary,
          language: 'markdown',
        });
        await vscode.window.showTextDocument(doc);
      }
    } else {
      vscode.window.showErrorMessage(outcome.summary);
    }
  }

  async function handleMigrateProject(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('Open a workspace folder first.');
      return;
    }
    await runProjectMigrator(root, async () => {
      await refreshState(false);
    });
  }

  async function handleUndoLastAction(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('Open a workspace folder first.');
      return;
    }
    await runUndoTimeMachine(root, async () => {
      await refreshState(false);
    });
  }

  async function handleNewRepoWizard(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('Open an empty or existing workspace folder first.');
      return;
    }
    await runNewRepoWizard(root, async () => {
      await refreshState(false);
    });
  }

  async function handleSubmissionDrop(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('Open a workspace folder first.');
      return;
    }
    await runSubmissionDrop(root, async () => {
      await refreshState(false);
    });
  }

  async function handleInstallCommitGuard(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('Open a workspace folder first.');
      return;
    }
    let result: HookInstallResult;
    try {
      result = await installPreCommitGuard(root);
    } catch (err) {
      vscode.window.showErrorMessage(
        `Could not install the commit guard: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }
    const messages: Record<HookInstallResult, string> = {
      installed:
        'Commit guard installed. Commits from VS Code Source Control, the terminal or any Git app are now blocked if they contain .env files or API keys.',
      updated: 'Commit guard updated to the latest version.',
      'already-installed': 'The GroupGit commit guard is already installed in this repository.',
      'foreign-hook':
        'This repository already has a pre-commit hook from another tool (for example Husky). GroupGit left it untouched; add a secret check to that hook instead.',
      'not-a-repo': 'This folder is not a Git repository yet. Initialize Git first.',
    };
    if (result === 'foreign-hook' || result === 'not-a-repo') {
      vscode.window.showWarningMessage(messages[result]);
    } else {
      vscode.window.showInformationMessage(messages[result]);
    }
    await refreshState(false);
  }

  async function handleGenerateDocs(): Promise<void> {
    const root = getWorkspaceRoot();
    if (!root) {
      vscode.window.showWarningMessage('Open a workspace folder first.');
      return;
    }
    await runDocsGenerator(root);
    await refreshState(false);
  }

  // Register all Command Palette commands (Milestones 1, 2, and 3)
  context.subscriptions.push(
    vscode.commands.registerCommand('groupgit.refresh', () => refreshState(true)),
    vscode.commands.registerCommand('groupgit.generateStructure', handleGenerateBlueprint),
    vscode.commands.registerCommand('groupgit.validateStructure', async () => {
      const state = await refreshState();
      if (!state.structure.hasBlueprint) {
        vscode.window.showInformationMessage(
          'No .groupgit/structure.json found. Run "GroupGit: Generate Folder Blueprint" first.'
        );
      } else if (state.structure.warnings.length === 0) {
        vscode.window.showInformationMessage('All files match your team folder blueprint!');
      } else {
        vscode.window.showWarningMessage(
          `Found ${state.structure.warnings.length} misplaced file(s). Open the GroupGit sidebar for suggestions.`
        );
      }
    }),
    vscode.commands.registerCommand('groupgit.scanSecrets', async () => {
      const state = await refreshState();
      if (state.secrets.findings.length === 0) {
        vscode.window.showInformationMessage('Secret Leak Guard: No exposed secrets found.');
      } else {
        vscode.window.showErrorMessage(
          `Secret Leak Guard: Found ${state.secrets.findings.length} secret alert(s). Open the GroupGit sidebar to fix.`
        );
      }
    }),
    vscode.commands.registerCommand('groupgit.getLatestUpdates', handleGetLatestUpdates),
    vscode.commands.registerCommand('groupgit.saveMyWork', handleSaveMyWork),
    vscode.commands.registerCommand('groupgit.shareWithTeam', handleShareWithTeam),
    vscode.commands.registerCommand('groupgit.resolveConflicts', () => handleResolveConflicts()),
    vscode.commands.registerCommand('groupgit.migrateProject', handleMigrateProject),
    vscode.commands.registerCommand('groupgit.undoLastAction', handleUndoLastAction),
    vscode.commands.registerCommand('groupgit.newRepoWizard', handleNewRepoWizard),
    vscode.commands.registerCommand('groupgit.submissionDrop', handleSubmissionDrop),
    vscode.commands.registerCommand('groupgit.generateDocs', handleGenerateDocs),
    vscode.commands.registerCommand('groupgit.installCommitGuard', handleInstallCommitGuard)
  );

  // Auto-refresh on file saves or workspace changes (debounced)
  let refreshTimer: NodeJS.Timeout | undefined;
  const scheduleRefresh = () => {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
    }
    refreshTimer = setTimeout(() => {
      void refreshState(false);
    }, 600);
  };

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(scheduleRefresh),
    vscode.workspace.onDidCreateFiles(scheduleRefresh),
    vscode.workspace.onDidDeleteFiles(scheduleRefresh),
    vscode.workspace.onDidRenameFiles(scheduleRefresh)
  );

  void refreshState(false);
}

export function deactivate(): void {
  // Pure local-first extension: no background servers to tear down.
}
