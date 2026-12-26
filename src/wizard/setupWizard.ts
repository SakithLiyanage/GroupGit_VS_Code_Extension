import * as fs from 'fs';
import * as path from 'path';
import simpleGit from 'simple-git';
import * as vscode from 'vscode';
import { PRESET_QUICK_PICK_ITEMS, STRUCTURE_PRESETS } from '../structure/presets';
import { installPreCommitGuard } from '../security/hookInstaller';
import { generateBlueprint } from '../structure/validator';
import { PresetKey } from '../types';

function buildGitignoreTemplate(preset: PresetKey): string {
  const base = [
    '# Dependencies & builds',
    'node_modules/',
    'dist/',
    'build/',
    'out/',
    '.next/',
    'coverage/',
    '',
    '# Environment & secrets (Protected by GroupGit)',
    '.env',
    '.env.*',
    '!.env.example',
    '',
    '# OS & editor files',
    '.DS_Store',
    'Thumbs.db',
    '*.log',
  ];

  if (preset === 'spring-boot') {
    base.push('', '# Java / Maven / Gradle', 'target/', '.gradle/', '*.jar', '*.war', '*.class', '.idea/');
  } else if (preset === 'custom') {
    base.push('', '# Python / Virtualenvs', '__pycache__/', '.venv/', '*.pyc');
  }

  return base.join('\n') + '\n';
}

function buildStarterReadme(projectName: string, preset: PresetKey): string {
  const blueprint = STRUCTURE_PRESETS[preset];
  const folderRows = blueprint.directories
    .map((d) => `| \`${d.path}/\` | ${d.description} |`)
    .join('\n');

  return `# ${projectName}

> Scaffolded with **GroupGit** (${preset.toUpperCase()} blueprint).

## Team Folder Structure

| Folder | Purpose |
| --- | --- |
${folderRows}

## Quick Team Setup
1. Clone this repository and open it in **VS Code**.
2. Install the **GroupGit** extension.
3. Click **Get Latest Updates** before coding, **Save My Work** to commit safely, and **Share with Team** to push your feature branch.
`;
}

function buildTeamInviteMessage(
  projectName: string,
  presetLabel: string,
  repoUrl: string
): string {
  const cloneTarget = repoUrl.trim() || '<PASTE_GITHUB_REPO_URL_HERE>';
  return [
    `Hey team! I set up our *${projectName}* repo with the *${presetLabel}* folder structure.`,
    '',
    '1-Step Setup:',
    '```',
    `git clone ${cloneTarget}`,
    '```',
    'Then open the folder in VS Code with the *GroupGit* extension:',
    '- Click "Get Latest Updates" before coding',
    '- Click "Save My Work" to commit safely',
    '- Click "Share with Team" to push your own feature branch (never breaks main!)',
  ].join('\n');
}

/**
 * Interactive Smart "New Repo" Project Setup Wizard.
 */
export async function runNewRepoWizard(
  workspaceRoot: string,
  onComplete?: () => Promise<void>
): Promise<void> {
  const defaultName = path.basename(workspaceRoot);

  const projectName = await vscode.window.showInputBox({
    title: 'GroupGit Setup Wizard (Step 1 of 3)',
    prompt: 'What is your team project name?',
    value: defaultName,
    validateInput: (v) => (v.trim().length < 2 ? 'Enter a project name.' : null),
  });
  if (!projectName) {
    return;
  }

  const pickedPreset = await vscode.window.showQuickPick(
    PRESET_QUICK_PICK_ITEMS.map((item) => ({
      label: item.label,
      description: item.description,
      presetKey: item.key,
    })),
    {
      title: 'GroupGit Setup Wizard (Step 2 of 3)',
      placeHolder: 'Pick the agreed folder layout for your team',
    }
  );
  if (!pickedPreset) {
    return;
  }

  const repoUrl = await vscode.window.showInputBox({
    title: 'GroupGit Setup Wizard (Step 3 of 3)',
    prompt: 'Optional: Paste your GitHub repository URL for the team chat invite message',
    placeHolder: 'https://github.com/your-team/project.git (press Enter to skip)',
  });
  if (repoUrl === undefined) {
    return;
  }

  // 1. Generate .groupgit/structure.json and scaffold directories
  await generateBlueprint(workspaceRoot, pickedPreset.presetKey, true);

  // Add .gitkeep to empty scaffolded folders so Git tracks the layout
  const blueprint = STRUCTURE_PRESETS[pickedPreset.presetKey];
  for (const dir of blueprint.directories) {
    const absDir = path.join(workspaceRoot, ...dir.path.split('/'));
    const contents = await fs.promises.readdir(absDir);
    if (contents.length === 0) {
      await fs.promises.writeFile(path.join(absDir, '.gitkeep'), '', 'utf8');
    }
  }

  // 2. Create .gitignore if missing
  const gitignorePath = path.join(workspaceRoot, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    await fs.promises.writeFile(
      gitignorePath,
      buildGitignoreTemplate(pickedPreset.presetKey),
      'utf8'
    );
  }

  // 3. Create starter README.md if missing
  const readmePath = path.join(workspaceRoot, 'README.md');
  if (!fs.existsSync(readmePath)) {
    await fs.promises.writeFile(
      readmePath,
      buildStarterReadme(projectName.trim(), pickedPreset.presetKey),
      'utf8'
    );
  }

  // 4. Initialize Git repo on main if not already a Git repo
  const git = simpleGit({ baseDir: workspaceRoot });
  const isRepo = await git.checkIsRepo();
  if (!isRepo) {
    await git.init(['-b', 'main']);
  }

  // Block .env files / API keys in commits made from ANY tool, not only GroupGit's buttons.
  try {
    await installPreCommitGuard(workspaceRoot);
  } catch {
    // Non-fatal: the user can install it later from the sidebar or Command Palette.
  }

  if (repoUrl.trim()) {
    const remotes = await git.getRemotes(false);
    if (!remotes.some((r) => r.name === 'origin')) {
      try {
        await git.addRemote('origin', repoUrl.trim());
      } catch {
        // Ignore invalid remote URLs
      }
    }
  }

  const inviteMsg = buildTeamInviteMessage(
    projectName.trim(),
    pickedPreset.label,
    repoUrl
  );

  if (onComplete) {
    await onComplete();
  }

  // Not awaited: an unanswered notification must not keep the sidebar busy.
  void vscode.window
    .showInformationMessage(
      `Project "${projectName.trim()}" is set up! Share the 1-step invite message in WhatsApp / Discord?`,
      'Copy Team Invite Message',
      'Open Invite Preview'
    )
    .then(async (action) => {
      if (action === 'Copy Team Invite Message') {
        await vscode.env.clipboard.writeText(inviteMsg);
        vscode.window.showInformationMessage('Copied 1-step setup message to clipboard!');
      } else if (action === 'Open Invite Preview') {
        const doc = await vscode.workspace.openTextDocument({
          content: inviteMsg,
          language: 'markdown',
        });
        await vscode.window.showTextDocument(doc);
      }
    });
}
