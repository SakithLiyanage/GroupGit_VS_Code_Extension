import * as fs from 'fs';
import * as path from 'path';

/** GitHub rejects any single file over 100 MB. */
export const GITHUB_FILE_LIMIT = 100 * 1024 * 1024;
/** Above this a file is allowed but slows every clone for the whole team. */
export const LARGE_FILE_WARNING = 25 * 1024 * 1024;

export interface FileProblem {
  /** Folder-relative path as Git reported it (folders end with "/") */
  path: string;
  kind: 'too-big' | 'large' | 'junk';
  /** Plain-English reason shown to the student */
  detail: string;
  /** The .gitignore line that keeps it out of future saves */
  ignoreEntry: string;
}

/** Folders that are generated or installed, never source code. */
const JUNK_DIRS: Record<string, string> = {
  node_modules: 'installed packages (npm install recreates them)',
  __pycache__: 'Python cache files',
  '.venv': 'a Python virtual environment',
  venv: 'a Python virtual environment',
  '.pytest_cache': 'test cache files',
  '.next': 'Next.js build output',
  '.gradle': 'Gradle cache files',
  '.vs': 'Visual Studio settings for one computer',
};

/** Single files that only belong to one computer. */
const JUNK_FILES: Array<[RegExp, string, string]> = [
  [/(^|\/)\.DS_Store$/, '.DS_Store', 'a macOS folder settings file'],
  [/(^|\/)Thumbs\.db$/i, 'Thumbs.db', 'a Windows thumbnail cache'],
  [/\.pyc$/i, '*.pyc', 'compiled Python'],
  [/\.class$/i, '*.class', 'compiled Java'],
  [/(^|\/)npm-debug\.log/i, 'npm-debug.log*', 'an npm error log'],
];

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

/**
 * Finds files that should not be saved: too big for GitHub, large enough to slow the team
 * down, or generated/personal junk such as node_modules. Paths outside the opened folder
 * ("../") are skipped because this folder's .gitignore cannot cover them.
 */
export async function findProblemFiles(workspaceRoot: string, relPaths: string[]): Promise<FileProblem[]> {
  const problems: FileProblem[] = [];
  const seenIgnore = new Set<string>();

  for (const raw of relPaths) {
    const rel = raw.replace(/\\/g, '/');
    if (rel.startsWith('../')) {
      continue;
    }

    const segments = rel.replace(/\/+$/, '').split('/');
    const junkDir = segments.find((seg) => Object.prototype.hasOwnProperty.call(JUNK_DIRS, seg));
    if (junkDir) {
      const entry = `${junkDir}/`;
      if (!seenIgnore.has(entry)) {
        seenIgnore.add(entry);
        problems.push({ path: rel, kind: 'junk', detail: `${junkDir}/ holds ${JUNK_DIRS[junkDir]}`, ignoreEntry: entry });
      }
      continue;
    }
    const junkFile = JUNK_FILES.find(([re]) => re.test(rel));
    if (junkFile) {
      const [, entry, what] = junkFile;
      if (!seenIgnore.has(entry)) {
        seenIgnore.add(entry);
        problems.push({ path: rel, kind: 'junk', detail: `${rel} is ${what}`, ignoreEntry: entry });
      }
      continue;
    }

    try {
      const stat = await fs.promises.stat(path.join(workspaceRoot, ...segments));
      if (!stat.isFile()) {
        continue;
      }
      if (stat.size > GITHUB_FILE_LIMIT) {
        problems.push({ path: rel, kind: 'too-big', detail: `${rel} is ${megabytes(stat.size)}: GitHub rejects files over 100 MB`, ignoreEntry: rel });
      } else if (stat.size > LARGE_FILE_WARNING) {
        problems.push({ path: rel, kind: 'large', detail: `${rel} is ${megabytes(stat.size)}: it will slow down every download for your team`, ignoreEntry: rel });
      }
    } catch {
      // Deleted or unreadable: nothing to check
    }
  }
  return problems;
}

/** True when a path is covered by one of the problems' .gitignore entries. */
export function isCoveredBy(relPath: string, problems: FileProblem[]): boolean {
  const rel = relPath.replace(/\\/g, '/');
  const segments = rel.replace(/\/+$/, '').split('/');
  return problems.some((p) => {
    if (p.ignoreEntry.endsWith('/')) {
      return segments.includes(p.ignoreEntry.slice(0, -1));
    }
    if (p.ignoreEntry.startsWith('*.')) {
      return rel.toLowerCase().endsWith(p.ignoreEntry.slice(1).toLowerCase());
    }
    if (p.ignoreEntry.endsWith('*')) {
      return segments[segments.length - 1].startsWith(p.ignoreEntry.slice(0, -1));
    }
    return rel === p.ignoreEntry || segments[segments.length - 1] === p.ignoreEntry;
  });
}
