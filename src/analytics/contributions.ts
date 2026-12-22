import simpleGit from 'simple-git';
import { SecretScanResult, StructureValidationResult } from '../types';

export interface MemberContribution {
  author: string;
  commits: number;
  topFolders: string[];
  lastCommitDate: string;
}

export interface StaleBranchAlert {
  branch: string;
  daysOld: number;
}

export interface ContributionHealth {
  totalCommits: number;
  members: MemberContribution[];
  staleBranches: StaleBranchAlert[];
}

const STALE_DAYS_THRESHOLD = 7;
/** Enough for any university project's full history while keeping refresh fast. */
const MAX_LOG_COMMITS = 5000;

/**
 * Parses local git log to build lightweight contribution analytics & stale branch reminders.
 */
export async function getContributionHealth(
  workspaceRoot: string
): Promise<ContributionHealth> {
  const git = simpleGit({ baseDir: workspaceRoot });
  if (!(await git.checkIsRepo())) {
    return { totalCommits: 0, members: [], staleBranches: [] };
  }

  const authorCommits = new Map<string, { commits: number; lastDate: string; folders: Map<string, number> }>();
  let totalCommits = 0;

  try {
    // Format: ===COMMIT|<author>|<iso-date> followed by changed file names
    const raw = await git.raw([
      'log',
      '-n',
      String(MAX_LOG_COMMITS),
      '--name-only',
      '--pretty=format:===COMMIT|%an|%ad',
      '--date=short',
    ]);

    let currentAuthor = '';
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      if (trimmed.startsWith('===COMMIT|')) {
        const [, author, dateStr] = trimmed.split('|');
        currentAuthor = author || 'Unknown';
        totalCommits++;
        const existing = authorCommits.get(currentAuthor);
        if (!existing) {
          authorCommits.set(currentAuthor, {
            commits: 1,
            lastDate: dateStr || '',
            folders: new Map(),
          });
        } else {
          existing.commits++;
        }
      } else if (currentAuthor) {
        const entry = authorCommits.get(currentAuthor);
        if (entry) {
          const topFolder = trimmed.includes('/') ? trimmed.split('/')[0] : '(root)';
          entry.folders.set(topFolder, (entry.folders.get(topFolder) ?? 0) + 1);
        }
      }
    }
  } catch {
    // Empty repository with 0 commits
  }

  // Exact total, even if history is longer than the analysed window.
  try {
    const count = Number((await git.raw(['rev-list', '--count', 'HEAD'])).trim());
    if (Number.isFinite(count)) {
      totalCommits = count;
    }
  } catch {
    // No commits yet
  }

  const members: MemberContribution[] = Array.from(authorCommits.entries())
    .map(([author, data]) => {
      const topFolders = Array.from(data.folders.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([f]) => f);
      return {
        author,
        commits: data.commits,
        topFolders,
        lastCommitDate: data.lastDate,
      };
    })
    .sort((a, b) => b.commits - a.commits);

  // Detect stale local feature branches (> 7 days since last commit)
  const staleBranches: StaleBranchAlert[] = [];
  try {
    const branchRaw = await git.raw([
      'for-each-ref',
      '--format=%(refname:short)|%(committerdate:unix)',
      'refs/heads/',
    ]);
    const nowSec = Math.floor(Date.now() / 1000);
    for (const line of branchRaw.split(/\r?\n/).filter(Boolean)) {
      const [branch, unixStr] = line.split('|');
      if (!branch || branch === 'main' || branch === 'master') {
        continue;
      }
      const ts = Number(unixStr);
      if (!Number.isNaN(ts) && ts > 0) {
        const daysOld = Math.floor((nowSec - ts) / 86400);
        if (daysOld > STALE_DAYS_THRESHOLD) {
          staleBranches.push({ branch, daysOld });
        }
      }
    }
  } catch {
    // Ignore if no refs yet
  }

  return { totalCommits, members, staleBranches };
}

/**
 * Auto-drafts a clean Markdown Pull Request summary after pushing via "Share with Team".
 */
export async function draftPullRequestSummary(
  workspaceRoot: string,
  branchName: string,
  structure: StructureValidationResult,
  secrets: SecretScanResult
): Promise<string> {
  const git = simpleGit({ baseDir: workspaceRoot });
  let changedFiles: string[] = [];
  let recentCommits: string[] = [];

  try {
    const branches = await git.branchLocal();
    const base = branches.all.includes('main')
      ? 'main'
      : branches.all.includes('master')
        ? 'master'
        : undefined;

    if (base && base !== branchName) {
      const diffRaw = await git.raw(['diff', '--name-only', `${base}...HEAD`]);
      changedFiles = diffRaw.split(/\r?\n/).filter(Boolean);

      const logRaw = await git.raw(['log', `${base}..HEAD`, '--pretty=format:- %s (%h)']);
      recentCommits = logRaw.split(/\r?\n/).filter(Boolean);
    } else {
      const log = await git.log({ maxCount: 5 });
      recentCommits = log.all.map((c) => `- ${c.message} (${c.hash.slice(0, 7)})`);
    }
  } catch {
    // Best-effort diff/log
  }

  const structureStatus = !structure.hasBlueprint
    ? 'No `.groupgit/structure.json` blueprint configured'
    : structure.warnings.length === 0
      ? `Passed (${structure.presetName} blueprint — 0 misplaced files)`
      : `${structure.warnings.length} misplaced file warning(s)`;

  const secretStatus =
    secrets.findings.length === 0
      ? 'Passed (0 exposed `.env` files or hardcoded secrets)'
      : `${secrets.findings.length} secret alert(s) need attention`;

  return [
    `## Pull Request: \`${branchName}\``,
    '',
    '### What Changed',
    recentCommits.length > 0 ? recentCommits.join('\n') : '- Describe your changes here',
    '',
    `### Changed Files (${changedFiles.length})`,
    changedFiles.length > 0
      ? changedFiles.slice(0, 25).map((f) => `- \`${f}\``).join('\n')
      : '- (Same base or initial push)',
    '',
    '### GroupGit Automated Checks',
    `- **Folder Blueprint Check:** ${structureStatus}`,
    `- **Secret Leak Guard:** ${secretStatus}`,
    '',
    '### Reviewer Checklist',
    '- [ ] Code runs locally without errors',
    '- [ ] Files follow team folder blueprint',
    '- [ ] No secrets or debug logs left behind',
    '',
    '_Drafted automatically by **GroupGit**._',
  ].join('\n');
}
