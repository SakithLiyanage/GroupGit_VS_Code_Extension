import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { isEnvSecretFile } from '../security/secretGuard';
import { loadBlueprint } from '../structure/validator';
import { StructureBlueprint, StructureRule } from '../types';

export interface MigrationPlanItem {
  sourceAbsPath: string;
  sourceRelPath: string;
  targetRelPath: string;
  targetAbsPath: string;
  hasCollision: boolean;
  safeTargetRelPath: string;
  reason: string;
}

const SKIP_DIRS = new Set([
  '.git',
  '.groupgit',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  'target',
  '__pycache__',
  '.venv',
]);

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

function samePath(a: string, b: string): boolean {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

async function walkFiles(
  rootDir: string,
  relDir = '',
  results: string[] = []
): Promise<string[]> {
  const fullDir = relDir ? path.join(rootDir, relDir) : rootDir;
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(fullDir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    // Hidden files/folders (.vscode, .github, .gitignore, .eslintrc, ...) are tool config, not
    // app code, and would be misfiled into source folders. .env files are skipped here as well.
    if (entry.name.startsWith('.')) {
      continue;
    }
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await walkFiles(rootDir, rel, results);
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

function matchRuleForFile(
  relSourcePath: string,
  rules: StructureRule[]
): { rule: StructureRule; reason: string; subPath: string } {
  const lowerPath = relSourcePath.toLowerCase();
  const baseName = path.posix.basename(relSourcePath);
  const lowerBase = baseName.toLowerCase();
  const ext = path.posix.extname(lowerBase);

  let bestRule = rules[0];
  let bestScore = -1;
  let bestReason = `Default blueprint folder (${rules[0].path})`;
  let bestSubPath = baseName;

  for (const rule of rules) {
    let score = 0;
    let reason = '';
    let subPath = baseName;
    const normalizedRulePath = toPosix(rule.path).replace(/^\/+|\/+$/g, '').toLowerCase();
    const ruleFolderLeaf = path.posix.basename(normalizedRulePath);

    // Prefer a match on the full blueprint path (e.g. "src/controllers/"), then on its leaf
    // folder name. Everything below the matched folder is kept, so "controllers/admin/x.js"
    // becomes "src/controllers/admin/x.js" and relative imports keep working.
    const candidates = [normalizedRulePath, ruleFolderLeaf];
    for (const folder of candidates) {
      const marker = `${folder}/`;
      let at = -1;
      if (lowerPath.startsWith(marker)) {
        at = 0;
      } else {
        const idx = lowerPath.indexOf(`/${marker}`);
        if (idx !== -1) {
          at = idx + 1;
        }
      }
      if (at !== -1) {
        score += 8;
        reason = `Folder name matches "${folder}"`;
        subPath = relSourcePath.slice(at + marker.length);
        break;
      }
    }

    if (rule.fileHints) {
      for (const hint of rule.fileHints) {
        if (lowerBase.includes(hint.toLowerCase())) {
          score += 5;
          reason = reason || `Filename matches hint "${hint}"`;
        }
      }
    }

    if (rule.extensions && ext) {
      if (rule.extensions.some((e) => lowerBase.endsWith(e.toLowerCase()))) {
        score += 2;
        reason = reason || `File extension ${ext} belongs in ${rule.path}`;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
      bestReason = reason || rule.description;
      bestSubPath = subPath;
    }
  }

  return { rule: bestRule, reason: bestReason, subPath: bestSubPath };
}

function computeCollisionSafeRelPath(
  workspaceRoot: string,
  desiredRelPath: string,
  reservedSet: Set<string>,
  sourceAbsPath: string
): { hasCollision: boolean; safeRelPath: string; alreadyInPlace: boolean } {
  const normalized = toPosix(desiredRelPath);
  const absDesired = path.join(workspaceRoot, ...normalized.split('/'));

  if (samePath(absDesired, sourceAbsPath)) {
    reservedSet.add(normalized.toLowerCase());
    return { hasCollision: false, safeRelPath: normalized, alreadyInPlace: true };
  }

  const exists = fs.existsSync(absDesired) || reservedSet.has(normalized.toLowerCase());

  if (!exists) {
    reservedSet.add(normalized.toLowerCase());
    return { hasCollision: false, safeRelPath: normalized, alreadyInPlace: false };
  }

  const dir = path.posix.dirname(normalized);
  const ext = path.posix.extname(normalized);
  const stem = path.posix.basename(normalized, ext);

  let counter = 1;
  while (counter < 1000) {
    const candidate = `${dir}/${stem}_migrated_${counter}${ext}`;
    const absCandidate = path.join(workspaceRoot, ...candidate.split('/'));
    if (!fs.existsSync(absCandidate) && !reservedSet.has(candidate.toLowerCase())) {
      reservedSet.add(candidate.toLowerCase());
      return { hasCollision: true, safeRelPath: candidate, alreadyInPlace: false };
    }
    counter++;
  }

  throw new Error(`Could not find a free file name for "${normalized}".`);
}

/**
 * Builds a dry-run migration plan mapping every file in sourceFolder to .groupgit/structure.json.
 */
export async function buildMigrationPlan(
  workspaceRoot: string,
  sourceFolder: string,
  blueprint: StructureBlueprint
): Promise<MigrationPlanItem[]> {
  const files = await walkFiles(sourceFolder);
  const allowedRoots = new Set(blueprint.allowedRootFiles.map((f) => f.toLowerCase()));
  // When organizing the open project in place, root-level files (package.json, pom.xml,
  // README.md, ...) are project configuration and must stay where they are.
  const sourceIsWorkspaceRoot = samePath(sourceFolder, workspaceRoot);
  const reserved = new Set<string>();
  const plan: MigrationPlanItem[] = [];

  for (const relSource of files) {
    const sourceAbs = path.join(sourceFolder, ...relSource.split('/'));
    const baseName = path.posix.basename(relSource);

    if (sourceIsWorkspaceRoot && !relSource.includes('/')) {
      continue;
    }

    // Skip .env secret files during migration for safety
    if (isEnvSecretFile(baseName)) {
      continue;
    }

    let desiredRel: string;
    let reason: string;

    if (!relSource.includes('/') && allowedRoots.has(baseName.toLowerCase())) {
      desiredRel = baseName;
      reason = 'Allowed root configuration/documentation file';
    } else {
      const matched = matchRuleForFile(relSource, blueprint.directories);
      const targetDir = toPosix(matched.rule.path).replace(/^\/+|\/+$/g, '');
      desiredRel = `${targetDir}/${matched.subPath}`;
      reason = matched.reason;
    }

    const { hasCollision, safeRelPath, alreadyInPlace } = computeCollisionSafeRelPath(
      workspaceRoot,
      desiredRel,
      reserved,
      sourceAbs
    );

    if (alreadyInPlace) {
      // Already exactly where the blueprint wants it: nothing to copy or move.
      continue;
    }

    plan.push({
      sourceAbsPath: sourceAbs,
      sourceRelPath: relSource,
      targetRelPath: desiredRel,
      targetAbsPath: path.join(workspaceRoot, ...safeRelPath.split('/')),
      hasCollision,
      safeTargetRelPath: safeRelPath,
      reason,
    });
  }

  return plan;
}

/**
 * Executes a migration plan (copy or move) cleanly in one batch.
 */
export async function applyMigrationPlan(
  plan: MigrationPlanItem[],
  mode: 'copy' | 'move'
): Promise<number> {
  let migratedCount = 0;

  for (const item of plan) {
    if (samePath(item.sourceAbsPath, item.targetAbsPath)) {
      continue;
    }
    await fs.promises.mkdir(path.dirname(item.targetAbsPath), { recursive: true });
    // COPYFILE_EXCL: fail instead of ever overwriting a file that appeared after the preview.
    await fs.promises.copyFile(
      item.sourceAbsPath,
      item.targetAbsPath,
      fs.constants.COPYFILE_EXCL
    );
    if (mode === 'move') {
      await fs.promises.unlink(item.sourceAbsPath);
    }
    migratedCount++;
  }

  return migratedCount;
}

/**
 * Interactive One-Click Local Project Migrator flow with Webview dry-run preview.
 */
export async function runProjectMigrator(
  workspaceRoot: string,
  onComplete?: () => Promise<void>
): Promise<void> {
  const { blueprint, error } = await loadBlueprint(workspaceRoot);
  if (error || !blueprint) {
    vscode.window.showWarningMessage(
      error ??
        'Create a .groupgit/structure.json blueprint first so GroupGit knows where files belong.'
    );
    return;
  }
  if (blueprint.directories.length === 0) {
    vscode.window.showWarningMessage(
      '.groupgit/structure.json has no folders in "directories", so there is nowhere to migrate files to.'
    );
    return;
  }

  const pickedFolders = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: 'Select Messy Project Folder to Migrate',
    title: 'GroupGit: Choose Local Folder to Organize into Blueprint',
  });

  if (!pickedFolders || pickedFolders.length === 0) {
    return;
  }

  const sourceFolder = pickedFolders[0].fsPath;
  const plan = await buildMigrationPlan(workspaceRoot, sourceFolder, blueprint);

  if (plan.length === 0) {
    vscode.window.showInformationMessage(
      'Nothing to migrate: the selected folder has no files, or every file is already in its blueprint folder.'
    );
    return;
  }

  const panel = vscode.window.createWebviewPanel(
    'groupgit.migratorPreview',
    `Migration Preview (${plan.length} files)`,
    vscode.ViewColumn.Active,
    { enableScripts: true }
  );

  panel.webview.html = buildMigratorHtml(panel.webview, sourceFolder, plan);

  panel.webview.onDidReceiveMessage(
    async (msg: { type: string; mode?: 'copy' | 'move' }) => {
      if (msg.type === 'cancel') {
        panel.dispose();
        return;
      }
      if (msg.type === 'execute') {
        const mode = msg.mode === 'move' ? 'move' : 'copy';
        try {
          const count = await applyMigrationPlan(plan, mode);
          vscode.window.showInformationMessage(
            `Migrated ${count} file(s) (${mode === 'copy' ? 'copied safely' : 'moved'}) into your team blueprint!`
          );
          panel.dispose();
          if (onComplete) {
            await onComplete();
          }
        } catch (err) {
          vscode.window.showErrorMessage(
            `Migration failed: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }
  );
}

function esc(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildMigratorHtml(
  webview: vscode.Webview,
  sourceFolder: string,
  plan: MigrationPlanItem[]
): string {
  const nonce = crypto.randomBytes(16).toString('hex');
  const collisions = plan.filter((p) => p.hasCollision).length;

  const rows = plan
    .map(
      (item) => `
      <tr>
        <td><code>${esc(item.sourceRelPath)}</code></td>
        <td>
          <code>${esc(item.safeTargetRelPath)}</code>
          ${
            item.hasCollision
              ? '<span class="pill-warn">Renamed to avoid overwrite</span>'
              : ''
          }
        </td>
        <td class="muted">${esc(item.reason)}</td>
      </tr>`
    )
    .join('\n');

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <title>Local Project Migrator Preview</title>
  <style>
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 18px 22px;
      max-width: 1100px;
      margin: 0 auto;
    }
    h1 { font-size: 18px; margin: 0 0 6px 0; }
    .sub { color: var(--vscode-descriptionForeground); margin-bottom: 14px; font-size: 13px; }
    .toolbar { display: flex; gap: 10px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
    button {
      padding: 8px 14px;
      border-radius: 4px;
      border: none;
      cursor: pointer;
      font-weight: 600;
      font-family: inherit;
      font-size: 12px;
    }
    .btn-primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .btn-primary:hover { background: var(--vscode-button-hoverBackground); }
    .btn-secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td {
      text-align: left;
      padding: 8px 10px;
      border-bottom: 1px solid var(--vscode-panel-border, rgba(127,127,127,0.25));
      vertical-align: top;
    }
    th { font-size: 11px; text-transform: uppercase; color: var(--vscode-descriptionForeground); }
    code { font-family: var(--vscode-editor-font-family); word-break: break-all; }
    .muted { color: var(--vscode-descriptionForeground); }
    .pill-warn {
      display: inline-block;
      margin-left: 6px;
      padding: 1px 6px;
      border-radius: 8px;
      font-size: 10px;
      background: rgba(204,167,0,0.2);
      color: var(--vscode-editorWarning-foreground, #cca700);
    }
  </style>
</head>
<body>
  <h1>One-Click Local Project Migrator (Dry-Run Preview)</h1>
  <div class="sub">
    Source: <code>${esc(sourceFolder)}</code> &bull;
    <strong>${plan.length}</strong> file(s) mapped &bull;
    <strong>${collisions}</strong> collision(s) auto-renamed safely. Subfolders are kept; .env secrets, hidden config files and files already in place are skipped automatically.
  </div>

  <div class="toolbar">
    <button class="btn-primary" id="copyBtn">Copy Files into Blueprint (Recommended)</button>
    <button class="btn-secondary" id="moveBtn">Move Files into Blueprint</button>
    <button class="btn-secondary" id="cancelBtn">Cancel</button>
  </div>

  <table>
    <thead>
      <tr>
        <th>Original File</th>
        <th>Blueprint Destination</th>
        <th>Why</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('copyBtn').addEventListener('click', () => vscode.postMessage({ type: 'execute', mode: 'copy' }));
    document.getElementById('moveBtn').addEventListener('click', () => vscode.postMessage({ type: 'execute', mode: 'move' }));
    document.getElementById('cancelBtn').addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));
  </script>
</body>
</html>`;
}
