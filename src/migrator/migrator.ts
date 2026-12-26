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
        if (mode === 'move') {
          const confirm = await vscode.window.showWarningMessage(
            `Move ${plan.length} file(s) out of "${path.basename(sourceFolder)}"?`,
            { modal: true, detail: 'The original files will be removed from the source folder. Copy is safer if you are unsure.' },
            'Move Files'
          );
          if (confirm !== 'Move Files') {
            void panel.webview.postMessage({ type: 'reset' });
            return;
          }
        }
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
          void panel.webview.postMessage({ type: 'reset' });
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

export function buildMigratorHtml(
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
    :root {
      --border: var(--vscode-widget-border, var(--vscode-panel-border, rgba(127,127,127,0.3)));
      --muted: var(--vscode-descriptionForeground);
      --warn: var(--vscode-charts-yellow, #d7ba7d);
      --surface: var(--vscode-editorWidget-background, rgba(127,127,127,0.06));
    }
    * { box-sizing: border-box; }
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 22px 26px;
      max-width: 1180px;
      margin: 0 auto;
    }
    h1 { font-size: 19px; font-weight: 600; margin: 0 0 6px 0; }
    .sub { color: var(--muted); margin-bottom: 14px; font-size: 13px; line-height: 1.5; }
    .stats { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; }
    .stat { padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); min-width: 120px; }
    .stat b { display: block; font-size: 18px; }
    .stat span { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .3px; }
    .toolbar { display: flex; gap: 8px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
    button {
      padding: 8px 14px;
      border-radius: 6px;
      border: 1px solid transparent;
      cursor: pointer;
      font-weight: 600;
      font-family: inherit;
      font-size: 12px;
    }
    button:disabled { opacity: .5; cursor: default; }
    .btn-primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .btn-primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
    .btn-secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    .btn-secondary:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
    .table-wrap { border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td {
      text-align: left;
      padding: 8px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    tbody tr:last-child td { border-bottom: none; }
    tbody tr:hover { background: var(--vscode-list-hoverBackground); }
    th { font-size: 11px; text-transform: uppercase; letter-spacing: .3px; color: var(--muted); background: var(--surface); position: sticky; top: 0; }
    code { font-family: var(--vscode-editor-font-family); word-break: break-all; }
    .muted { color: var(--muted); }
    .pill-warn {
      display: inline-block;
      margin-left: 6px;
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      color: var(--warn);
      background: color-mix(in srgb, var(--warn) 15%, transparent);
    }
    button { transition: background .15s ease, transform .08s ease; }
    button:active:not(:disabled) { transform: scale(.97); }
    .stat { animation: rise .35s cubic-bezier(.2,.8,.2,1) both; }
    .stat:nth-child(2) { animation-delay: .05s; }
    .stat:nth-child(3) { animation-delay: .1s; }
    .table-wrap { animation: rise .4s cubic-bezier(.2,.8,.2,1) .1s both; }
    tbody tr { transition: background .12s ease; }
    @keyframes rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
  </style>
</head>
<body>
  <h1>Migration preview</h1>
  <div class="sub">
    Nothing has changed yet. Review where each file from <code>${esc(sourceFolder)}</code> will go, then choose Copy or Move.
    Subfolders are kept; .env secrets, hidden config files and files already in place are skipped automatically.
  </div>

  <div class="stats">
    <div class="stat"><b>${plan.length}</b><span>files mapped</span></div>
    <div class="stat"><b>${collisions}</b><span>renamed to avoid overwrite</span></div>
  </div>

  <div class="toolbar">
    <button class="btn-primary" id="copyBtn">Copy into Blueprint (recommended)</button>
    <button class="btn-secondary" id="moveBtn">Move into Blueprint</button>
    <button class="btn-secondary" id="cancelBtn">Cancel</button>
  </div>

  <div class="table-wrap">
  <table>
    <thead>
      <tr>
        <th>Original file</th>
        <th>Goes to</th>
        <th>Why</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const buttons = ['copyBtn', 'moveBtn', 'cancelBtn'].map((id) => document.getElementById(id));
    function lock(label, btn) {
      buttons.forEach((b) => (b.disabled = true));
      btn.dataset.label = btn.textContent;
      btn.textContent = label;
    }
    document.getElementById('copyBtn').addEventListener('click', (e) => { lock('Copying…', e.currentTarget); vscode.postMessage({ type: 'execute', mode: 'copy' }); });
    document.getElementById('moveBtn').addEventListener('click', (e) => { lock('Moving…', e.currentTarget); vscode.postMessage({ type: 'execute', mode: 'move' }); });
    document.getElementById('cancelBtn').addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'reset') {
        buttons.forEach((b) => { b.disabled = false; if (b.dataset.label) { b.textContent = b.dataset.label; delete b.dataset.label; } });
      }
    });
  </script>
</body>
</html>`;
}
