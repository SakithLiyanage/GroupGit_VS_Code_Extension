import * as fs from 'fs';
import * as path from 'path';
import { SecretFinding, SecretScanResult, SecretSeverity } from '../types';

interface SecretPattern {
  id: string;
  label: string;
  regex: RegExp;
  severity: SecretSeverity;
}

const MAX_SCAN_FILE_BYTES = 512 * 1024; // 512 KB

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  '.next',
  'coverage',
  '__pycache__',
  '.venv',
]);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.ico',
  '.webp',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.vsix',
  '.exe',
  '.dll',
  '.so',
  '.woff',
  '.woff2',
  '.ttf',
  '.mp4',
  '.mp3',
]);

const SECRET_PATTERNS: SecretPattern[] = [
  {
    id: 'mongodb-uri',
    label: 'MongoDB connection URI with credentials',
    regex: /mongodb(?:\+srv)?:\/\/[^/\s:@'"]+:[^/\s@'"]+@[^\s'"]+/gi,
    severity: 'critical',
  },
  {
    id: 'sql-uri',
    label: 'Database connection URI with password',
    regex: /(?:postgres(?:ql)?|mysql|mariadb|redis):\/\/[^/\s:@'"]+:[^/\s@'"]+@[^\s'"]+/gi,
    severity: 'critical',
  },
  {
    id: 'aws-access-key',
    label: 'AWS Access Key ID',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    severity: 'critical',
  },
  {
    id: 'github-token',
    label: 'GitHub Personal Access Token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g,
    severity: 'critical',
  },
  {
    id: 'openai-key',
    label: 'OpenAI / AI API Key',
    regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/g,
    severity: 'critical',
  },
  {
    id: 'google-api-key',
    label: 'Google API Key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    severity: 'high',
  },
  {
    id: 'stripe-key',
    label: 'Stripe Secret Key',
    regex: /\b(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{24,}\b/g,
    severity: 'critical',
  },
  {
    id: 'private-key',
    label: 'Private Cryptographic Key',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g,
    severity: 'critical',
  },
  {
    id: 'generic-secret-assignment',
    label: 'Hardcoded API key, token, or password',
    regex:
      /\b(?:api[_-]?key|secret[_-]?key|auth[_-]?token|access[_-]?token|db[_-]?password|jwt[_-]?secret)\b\s*[:=]\s*['"`](?!your_|placeholder|changeme|example|<)([A-Za-z0-9_\-./+=]{12,})['"`]/gi,
    severity: 'high',
  },
];

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

/**
 * True for real environment files (.env, .env.local, .env.production, ...).
 * Template files such as .env.example or .env.local.sample are safe to commit.
 */
export function isEnvSecretFile(relPath: string): boolean {
  const base = path.posix.basename(toPosix(relPath)).toLowerCase();
  if (base !== '.env' && !base.startsWith('.env.')) {
    return false;
  }
  return !/\.(example|sample|template|dist)$/.test(base);
}

function redactSnippet(line: string): string {
  const trimmed = line.trim();
  if (trimmed.length <= 16) {
    return '***REDACTED***';
  }
  return `${trimmed.slice(0, 12)}...***REDACTED***`;
}

async function collectFilesForScan(
  workspaceRoot: string,
  relDir = '',
  out: string[] = []
): Promise<string[]> {
  const absDir = relDir ? path.join(workspaceRoot, relDir) : workspaceRoot;
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(absDir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) {
      continue;
    }
    const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await collectFilesForScan(workspaceRoot, relPath, out);
    } else if (entry.isFile()) {
      out.push(relPath);
    }
  }
  return out;
}

/**
 * Scans workspace files (or a specific list of modified/untracked files) for .env files and hardcoded secrets.
 */
export async function scanForSecrets(
  workspaceRoot: string,
  candidateFiles?: string[]
): Promise<SecretScanResult> {
  const files = candidateFiles
    ? candidateFiles.map(toPosix)
    : await collectFilesForScan(workspaceRoot);

  const findings: SecretFinding[] = [];
  let scannedFileCount = 0;

  for (const relPath of files) {
    const normalized = toPosix(relPath).replace(/^\/+/, '');
    const parts = normalized.split('/');
    if (parts.some((p) => IGNORED_DIRS.has(p))) {
      continue;
    }

    const absPath = path.join(workspaceRoot, ...parts);
    if (!fs.existsSync(absPath)) {
      continue;
    }

    const ext = path.posix.extname(normalized).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) {
      continue;
    }

    // Check if this is an actual .env file
    if (isEnvSecretFile(normalized)) {
      scannedFileCount++;
      findings.push({
        filePath: normalized,
        ruleId: 'env-file',
        message: `Environment file "${normalized}" contains private settings and must not be committed.`,
        snippet: normalized,
        severity: 'critical',
        isEnvFile: true,
      });
      continue;
    }

    // Skip template/example files from regex scanning
    const baseName = path.posix.basename(normalized).toLowerCase();
    if (baseName.endsWith('.example') || baseName.endsWith('.sample')) {
      continue;
    }

    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(absPath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_SCAN_FILE_BYTES) {
      continue;
    }

    let content: string;
    try {
      content = await fs.promises.readFile(absPath, 'utf8');
    } catch {
      continue;
    }

    scannedFileCount++;
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      for (const pattern of SECRET_PATTERNS) {
        pattern.regex.lastIndex = 0;
        if (pattern.regex.test(lineText)) {
          findings.push({
            filePath: normalized,
            line: i + 1,
            ruleId: pattern.id,
            message: `${pattern.label} detected in "${normalized}" on line ${i + 1}.`,
            snippet: redactSnippet(lineText),
            severity: pattern.severity,
            isEnvFile: false,
          });
          break; // One finding per line is enough to alert clearly
        }
      }
    }
  }

  return {
    findings,
    scannedFileCount,
    hasCriticalOrHigh: findings.length > 0,
  };
}

/**
 * Adds a file pattern to .gitignore if not already present.
 */
export async function addToGitignore(
  workspaceRoot: string,
  entry: string
): Promise<boolean> {
  const gitignorePath = path.join(workspaceRoot, '.gitignore');
  const normalizedEntry = toPosix(entry).replace(/^\/+/, '');

  let existing = '';
  if (fs.existsSync(gitignorePath)) {
    existing = await fs.promises.readFile(gitignorePath, 'utf8');
  }

  const lines = existing.split(/\r?\n/).map((l) => l.trim());
  if (lines.includes(normalizedEntry)) {
    return false;
  }

  const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
  const addition = `${prefix}# Protected by GroupGit\n${normalizedEntry}\n`;
  await fs.promises.writeFile(gitignorePath, existing + addition, 'utf8');
  return true;
}

/**
 * Generates a safe .env.example template with placeholder values from an existing .env file.
 */
export async function generateEnvExample(
  workspaceRoot: string,
  envRelPath: string
): Promise<string> {
  const absEnvPath = path.join(workspaceRoot, ...toPosix(envRelPath).split('/'));
  const dir = path.dirname(absEnvPath);
  const examplePath = path.join(dir, '.env.example');

  const raw = await fs.promises.readFile(absEnvPath, 'utf8');
  const sanitizedLines = raw.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      return line;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) {
      return line;
    }
    const key = line.slice(0, eqIndex).trim();
    return `${key}=your_${key.toLowerCase()}_here`;
  });

  const header = '# Auto-generated by GroupGit — safe to commit. Fill real values in your local .env file.\n';
  await fs.promises.writeFile(examplePath, header + sanitizedLines.join('\n') + '\n', 'utf8');
  return examplePath;
}
