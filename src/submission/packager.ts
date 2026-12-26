import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import simpleGit from 'simple-git';
import * as vscode from 'vscode';
import { isEnvSecretFile, scanForSecrets } from '../security/secretGuard';

export interface PreFlightCheckItem {
  label: string;
  passed: boolean;
  detail: string;
}

export interface PreFlightReport {
  checks: PreFlightCheckItem[];
  unmergedBranches: string[];
  allPassed: boolean;
}

const EXCLUDED_ZIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  'target',
  'coverage',
  '__pycache__',
  '.venv',
  '.cache',
]);

const EXCLUDED_ZIP_FILES = new Set(['.DS_Store', 'Thumbs.db']);

const SUBMISSION_TAG = 'v1.0-submission';

/**
 * Pure Node.js CRC32 table for zero-dependency standard ZIP packaging.
 */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  nameBuf: Buffer;
  crc: number;
  compressed: Buffer;
  uncompressedSize: number;
  offset: number;
  dosTime: number;
  dosDate: number;
}

/** Converts a JS date into the MS-DOS time/date pair stored in ZIP headers. */
function toDosDateTime(d: Date): { dosTime: number; dosDate: number } {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    dosTime: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    dosDate: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function isExcludedFromZip(relPath: string): boolean {
  const parts = relPath.split('/');
  const name = parts[parts.length - 1];
  const lower = name.toLowerCase();
  return (
    parts.slice(0, -1).some((p) => EXCLUDED_ZIP_DIRS.has(p)) ||
    EXCLUDED_ZIP_FILES.has(name) ||
    lower.endsWith('.vsix') ||
    lower.endsWith('.zip') ||
    isEnvSecretFile(relPath)
  );
}

/**
 * Files Git considers part of the project: tracked files plus new files that are NOT ignored.
 * This makes the zip honor .gitignore (venv/, .idea/, logs, local secrets.json, ...).
 */
async function listProjectFilesViaGit(workspaceRoot: string): Promise<string[] | undefined> {
  const git = simpleGit({ baseDir: workspaceRoot });
  try {
    if (!(await git.checkIsRepo())) {
      return undefined;
    }
    // Only use the Git listing when the workspace IS the repository root, otherwise paths would be
    // relative to a different folder. Ask Git (empty prefix = at the root) instead of comparing
    // folder names: the same folder can have several names (macOS /var -> /private/var, Windows
    // 8.3 short names, symlinks, junctions), and a wrong "no" here put ignored files in the zip.
    const prefix = (await git.raw(['rev-parse', '--show-prefix'])).trim();
    if (prefix !== '') {
      return undefined;
    }
    const raw = await git.raw(['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    const unique = new Set(raw.split('\0').filter(Boolean));
    return Array.from(unique).filter((rel) =>
      // --cached also lists tracked files deleted from disk; skip them.
      fs.existsSync(path.join(workspaceRoot, ...rel.split('/')))
    );
  } catch {
    return undefined;
  }
}

/**
 * Builds a clean standard .zip archive from workspace files (zero external dependencies).
 */
export async function createCleanSubmissionZip(
  workspaceRoot: string,
  outputZipPath: string
): Promise<number> {
  const relFiles: string[] = [];

  async function walk(relDir = ''): Promise<void> {
    // Fallback for folders that are not Git repositories.
    const absDir = relDir ? path.join(workspaceRoot, relDir) : workspaceRoot;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!EXCLUDED_ZIP_DIRS.has(entry.name)) {
          await walk(relDir ? `${relDir}/${entry.name}` : entry.name);
        }
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (
          EXCLUDED_ZIP_FILES.has(entry.name) ||
          lower.endsWith('.vsix') ||
          lower.endsWith('.zip') ||
          (lower === '.env' || (lower.startsWith('.env.') && lower !== '.env.example'))
        ) {
          continue;
        }
        relFiles.push(relDir ? `${relDir}/${entry.name}` : entry.name);
      }
    }
  }

  const gitFiles = await listProjectFilesViaGit(workspaceRoot);
  if (gitFiles) {
    relFiles.push(...gitFiles.filter((f) => !isExcludedFromZip(f)));
  } else {
    await walk();
  }

  // Never pack the output archive into itself.
  const outputRel = path.relative(workspaceRoot, outputZipPath).split(path.sep).join('/');
  const filesToPack = relFiles.filter((f) => f !== outputRel && !isExcludedFromZip(f)).sort();
  if (filesToPack.length > 0xffff) {
    throw new Error('Too many files for a standard .zip (max 65,535). Check your .gitignore.');
  }

  const chunks: Buffer[] = [];
  const centralEntries: ZipEntry[] = [];
  let offset = 0;

  for (const relPath of filesToPack) {
    const absPath = path.join(workspaceRoot, ...relPath.split('/'));
    const raw = await fs.promises.readFile(absPath);
    const { dosTime, dosDate } = toDosDateTime((await fs.promises.stat(absPath)).mtime);
    const compressed = zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(relPath, 'utf8');
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // Deflate compression
    localHeader.writeUInt16LE(dosTime, 10); // Mod time
    localHeader.writeUInt16LE(dosDate, 12); // Mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field len

    chunks.push(localHeader, nameBuf, compressed);
    centralEntries.push({
      nameBuf,
      crc,
      compressed,
      uncompressedSize: raw.length,
      offset,
      dosTime,
      dosDate,
    });
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralStart = offset;
  for (const entry of centralEntries) {
    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0); // Central directory header signature
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdHeader.writeUInt16LE(8, 10); // Deflate
    cdHeader.writeUInt16LE(entry.dosTime, 12);
    cdHeader.writeUInt16LE(entry.dosDate, 14);
    cdHeader.writeUInt32LE(entry.crc, 16);
    cdHeader.writeUInt32LE(entry.compressed.length, 20);
    cdHeader.writeUInt32LE(entry.uncompressedSize, 24);
    cdHeader.writeUInt16LE(entry.nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(0, 38);
    cdHeader.writeUInt32LE(entry.offset, 42);

    chunks.push(cdHeader, entry.nameBuf);
    offset += cdHeader.length + entry.nameBuf.length;
  }

  const centralSize = offset - centralStart;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centralEntries.length, 8);
  eocd.writeUInt16LE(centralEntries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralStart, 16);
  eocd.writeUInt16LE(0, 20);
  chunks.push(eocd);

  const archive = Buffer.concat(chunks);
  if (archive.length > 0xffffffff) {
    throw new Error('Submission is larger than 4 GB, which a standard .zip cannot hold. Check your .gitignore.');
  }
  await fs.promises.writeFile(outputZipPath, archive);
  return filesToPack.length;
}

/**
 * Runs complete submission pre-flight checks.
 */
export async function runPreFlightChecks(workspaceRoot: string): Promise<PreFlightReport> {
  const checks: PreFlightCheckItem[] = [];
  const git = simpleGit({ baseDir: workspaceRoot });
  const isRepo = await git.checkIsRepo();

  // 1. .gitignore check
  const hasGitignore = fs.existsSync(path.join(workspaceRoot, '.gitignore'));
  checks.push({
    label: '.gitignore file present',
    passed: hasGitignore,
    detail: hasGitignore
      ? '.gitignore exists in project root.'
      : 'Missing .gitignore! Add one to prevent tracking node_modules or .env.',
  });

  // 2. Tracked junk / secret files check
  let trackedBadFiles: string[] = [];
  if (isRepo) {
    try {
      const trackedRaw = await git.raw(['ls-files']);
      const tracked = trackedRaw.split(/\r?\n/).filter(Boolean);
      trackedBadFiles = tracked.filter((f) => {
        const lower = f.toLowerCase();
        const base = path.posix.basename(lower);
        return (
          lower.startsWith('node_modules/') ||
          lower.includes('/node_modules/') ||
          lower.startsWith('dist/') ||
          lower.includes('/dist/') ||
          isEnvSecretFile(base)
        );
      });
    } catch {
      // Empty repo
    }
  }
  checks.push({
    label: 'No tracked node_modules/, dist/, or .env',
    passed: trackedBadFiles.length === 0,
    detail:
      trackedBadFiles.length === 0
        ? 'No junk or .env files are tracked in Git.'
        : `Found ${trackedBadFiles.length} tracked junk/env file(s): ${trackedBadFiles.slice(0, 5).join(', ')}`,
  });

  // 3. Hardcoded secrets check
  const secretScan = await scanForSecrets(workspaceRoot);
  let activeFindings = secretScan.findings;
  if (isRepo && activeFindings.length > 0) {
    try {
      const ignored = await git.checkIgnore(activeFindings.map((f) => f.filePath));
      const ignoredSet = new Set(ignored.map((p) => p.replace(/\\/g, '/')));
      activeFindings = activeFindings.filter((f) => !ignoredSet.has(f.filePath));
    } catch {
      // Keep findings
    }
  }
  checks.push({
    label: 'Zero exposed secrets or API keys',
    passed: activeFindings.length === 0,
    detail:
      activeFindings.length === 0
        ? 'Secret Leak Guard passed cleanly.'
        : `${activeFindings.length} secret alert(s) found (e.g., ${activeFindings[0].filePath}).`,
  });

  // 4. Unmerged feature branches check
  const unmergedBranches: string[] = [];
  if (isRepo) {
    try {
      const branches = await git.branchLocal();
      const baseBranch = branches.all.includes('main')
        ? 'main'
        : branches.all.includes('master')
          ? 'master'
          : branches.current;
      if (baseBranch) {
        const rawUnmerged = await git.raw(['branch', '--no-merged', baseBranch]);
        rawUnmerged
          .split(/\r?\n/)
          .map((b) => b.replace(/^\*?\s*/, '').trim())
          .filter(Boolean)
          .forEach((b) => unmergedBranches.push(b));
      }
    } catch {
      // No commits yet
    }
  }
  checks.push({
    label: 'All feature branches merged into main',
    passed: unmergedBranches.length === 0,
    detail:
      unmergedBranches.length === 0
        ? 'No unmerged local feature branches.'
        : `Unmerged branch(es): ${unmergedBranches.join(', ')}`,
  });

  return {
    checks,
    unmergedBranches,
    allPassed: checks.every((c) => c.passed),
  };
}

/**
 * Interactive One-Click "Submission Drop" flow.
 */
export async function runSubmissionDrop(
  workspaceRoot: string,
  onComplete?: () => Promise<void>
): Promise<void> {
  const report = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'GroupGit: Running submission pre-flight checks...',
    },
    async () => runPreFlightChecks(workspaceRoot)
  );

  const summaryLines = report.checks.map(
    (c) => `${c.passed ? '[PASS]' : '[WARN]'} ${c.label} — ${c.detail}`
  );

  const proceedLabel = report.allPassed
    ? 'Export Clean .zip'
    : 'Export Clean .zip Anyway';

  const decision = await vscode.window.showInformationMessage(
    `Submission Pre-Flight (${report.checks.filter((c) => c.passed).length}/${report.checks.length} passed):\n` +
      summaryLines.join('\n'),
    { modal: true },
    proceedLabel,
    'Cancel'
  );

  if (decision !== proceedLabel) {
    return;
  }

  const projectName = path.basename(workspaceRoot);
  const defaultUri = vscode.Uri.file(
    path.join(path.dirname(workspaceRoot), `${projectName}-submission.zip`)
  );

  const saveUri = await vscode.window.showSaveDialog({
    defaultUri,
    filters: { 'ZIP Archive': ['zip'] },
    saveLabel: 'Export Clean Submission ZIP',
    title: 'GroupGit: Save Clean Submission Archive',
  });

  if (!saveUri) {
    return;
  }

  let fileCount: number;
  try {
    fileCount = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'GroupGit: Packaging clean submission .zip...',
      },
      async () => createCleanSubmissionZip(workspaceRoot, saveUri.fsPath)
    );
  } catch (err) {
    vscode.window.showErrorMessage(
      `Could not create the submission .zip: ${err instanceof Error ? err.message : String(err)}`
    );
    return;
  }

  if (onComplete) {
    await onComplete();
  }

  const git = simpleGit({ baseDir: workspaceRoot });
  const isRepo = await git.checkIsRepo();
  const remotes = isRepo ? await git.getRemotes(false) : [];
  const remote = remotes.find((r) => r.name === 'origin')?.name ?? remotes[0]?.name;

  const actions = ['Show ZIP'];
  if (isRepo) {
    actions.unshift(remote ? 'Create & Push Tag' : 'Create Tag', ...(remote ? ['Create Tag Locally'] : []));
  }

  // Not awaited: these follow-ups are optional and must not keep the sidebar busy.
  void vscode.window
    .showInformationMessage(
      `Submission ready: ${fileCount} clean files packed into "${path.basename(saveUri.fsPath)}" (no .git, node_modules or secrets).` +
        (isRepo ? ` Tag this snapshot as "${SUBMISSION_TAG}" so the team knows exactly what was submitted?` : ''),
      ...actions
    )
    .then(async (choice) => {
      if (choice === 'Show ZIP') {
        await vscode.commands.executeCommand('revealFileInOS', saveUri);
        return;
      }
      if (!choice) {
        return;
      }
      try {
        await git.addAnnotatedTag(SUBMISSION_TAG, 'Submission snapshot created by GroupGit');
      } catch (err) {
        vscode.window.showWarningMessage(
          `Could not create tag "${SUBMISSION_TAG}" (does it already exist?): ${err instanceof Error ? err.message : String(err)}`
        );
        return;
      }
      if (choice === 'Create & Push Tag' && remote) {
        try {
          await git.push(remote, `refs/tags/${SUBMISSION_TAG}`);
          vscode.window.showInformationMessage(`Created and pushed tag ${SUBMISSION_TAG} to ${remote}.`);
        } catch (pushErr) {
          vscode.window.showWarningMessage(
            `Tag created locally, but pushing it failed: ${pushErr instanceof Error ? pushErr.message : String(pushErr)}`
          );
        }
      } else {
        vscode.window.showInformationMessage(
          `Created tag ${SUBMISSION_TAG} on this computer only. Teammates cannot see it until it is pushed.`
        );
      }
      if (onComplete) {
        await onComplete();
      }
    });
}
