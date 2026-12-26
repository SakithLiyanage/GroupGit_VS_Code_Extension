import * as path from 'path';
import simpleGit, { SimpleGit, StatusResult } from 'simple-git';
import { ChangedFile, ChangeKind, GitRepoStatus, MergedBranchInfo, RecentCommit, TeamBranch, TeammateOverlap } from '../types';
import { buildPullRequestUrl, toWebUrl } from './remoteLinks';

export const DEFAULT_PROTECTED_BRANCHES = ['main', 'master', 'production', 'release'];
let protectedBranches = new Set(DEFAULT_PROTECTED_BRANCHES);

/** Branches GroupGit never commits to directly (the `groupgit.protectedBranches` setting). */
export function setProtectedBranches(names: readonly string[] | undefined): void {
  const clean = (names ?? []).map((n) => String(n).trim().toLowerCase()).filter(Boolean);
  protectedBranches = new Set(clean.length > 0 ? clean : DEFAULT_PROTECTED_BRANCHES);
}
/** Remote branches older than this are not "being worked on" any more. */
const ACTIVE_BRANCH_DAYS = 30;
/** At most this many remote branches are listed and checked for overlapping edits. */
const MAX_TEAM_BRANCHES = 15;
/** The sidebar lists at most this many changed files (the count stays exact). */
const MAX_CHANGED_FILES_LISTED = 200;

/**
 * Environment for background Git calls: never prompt for a password. simple-git refuses to run
 * with editor/pager/askpass/ssh/config-path variables set, so those are left out (a background
 * fetch that needs them simply fails quietly; the buttons still use the normal environment).
 */
const UNSAFE_ENV = /^(editor|pager|prefix|git_askpass|ssh_askpass|git_editor|git_pager|git_ssh|git_ssh_command|git_exec_path|git_external_diff|git_proxy_command|git_template_dir|git_sequence_editor|git_config.*)$/i;
export function quietGitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !UNSAFE_ENV.test(key.trim())) {
      env[key] = value;
    }
  }
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}

/** Status for a folder that is not (or not yet) a Git repository. */
export function emptyGitStatus(hasWorkspace: boolean, workspaceName: string, error?: string): GitRepoStatus {
  return {
    hasWorkspace,
    workspaceName,
    isGitRepo: false,
    currentBranch: '',
    isDetachedHead: false,
    hasRemote: false,
    uncommittedCount: 0,
    stagedCount: 0,
    untrackedCount: 0,
    conflictedFiles: [],
    changedFiles: [],
    behind: 0,
    ahead: 0,
    isOnProtectedBranch: false,
    ...(error ? { error } : {}),
  };
}

function classifyChange(index: string, workingDir: string, conflicted: boolean): ChangeKind {
  if (conflicted) return 'conflicted';
  if (index === '?' && workingDir === '?') return 'untracked';
  if (index === 'D' || workingDir === 'D') return 'deleted';
  if (index === 'R' || workingDir === 'R') return 'renamed';
  if (index === 'A') return 'added';
  return 'modified';
}

export interface PullOutcome {
  ok: boolean;
  hasConflicts: boolean;
  conflictedFiles: string[];
  summary: string;
}

export interface CommitOutcome {
  ok: boolean;
  commitHash?: string;
  summary: string;
}

export interface ShareOutcome {
  ok: boolean;
  branchName: string;
  createdNewBranch: boolean;
  pushedToRemote: boolean;
  summary: string;
}

export interface StashedPullOptions {
  /** Park unsaved edits (git stash), pull, then put them back. */
  keepEdits?: boolean;
}

export interface CleanupOutcome {
  ok: boolean;
  /** False when Git could not prove the branch was merged (e.g. a squash merge on GitHub). */
  deleted: boolean;
  summary: string;
}

export interface BranchList {
  current: string;
  local: string[];
  /** Remote branches (without the remote prefix) that have no local copy yet. */
  remoteOnly: string[];
  remoteName?: string;
}

export class GitService {
  private readonly git: SimpleGit;
  private readonly workspaceRoot: string;

  /** Folder of the workspace inside the repository ("" at the root, "frontend/" in a subfolder). */
  private prefixPromise?: Promise<string>;

  constructor(workspaceRoot: string) {
    this.workspaceRoot = workspaceRoot;
    this.git = simpleGit({
      baseDir: workspaceRoot,
      binary: 'git',
      maxConcurrentProcesses: 4,
      trimmed: true,
    });
  }

  private repoPrefix(): Promise<string> {
    if (!this.prefixPromise) {
      this.prefixPromise = this.git
        .raw(['rev-parse', '--show-prefix'])
        .then((out) => out.trim().replace(/\\/g, '/'))
        .catch(() => '');
    }
    return this.prefixPromise;
  }

  /**
   * Git reports paths relative to the repository root. Everything else in GroupGit (opening
   * files, scanning, the resolver) works relative to the opened folder, which may be a subfolder
   * of the repository. Converts root-relative paths to folder-relative ones ("../x" if outside).
   */
  private async toWorkspaceRelative(paths: string[]): Promise<string[]> {
    const prefix = (await this.repoPrefix()).replace(/\/+$/, '');
    return paths.map((p) => {
      const posix = p.replace(/\\/g, '/');
      return prefix ? path.posix.relative(prefix, posix) : posix;
    });
  }

  /** Folder-relative paths (as shown in the sidebar) to `:(top)` pathspecs Git accepts from anywhere. */
  private async toTopPathspecs(paths: string[]): Promise<string[]> {
    const prefix = (await this.repoPrefix()).replace(/\/+$/, '');
    return paths.map((p) => {
      const posix = p.replace(/\\/g, '/');
      const fromRoot = path.posix.normalize(prefix ? path.posix.join(prefix, posix) : posix).replace(/\/+$/, '');
      return `:(top)${fromRoot}`;
    });
  }

  /**
   * The last saved (HEAD) version of a file, exactly as Git would write it to disk, or undefined
   * if it is new or unreadable. Not trimmed (a trimmed copy loses the final newline, which shows as
   * a fake change on the last line of every diff), and `--filters` applies the same line-ending
   * conversion as the working copy, so Windows CRLF checkouts do not differ on every line.
   */
  public async getHeadContent(relPath: string): Promise<string | undefined> {
    try {
      const [spec] = await this.toTopPathspecs([relPath]);
      const fromRoot = spec.slice(':(top)'.length);
      const untrimmed = simpleGit({ baseDir: this.workspaceRoot, binary: 'git', trimmed: false });
      return await untrimmed.raw(['cat-file', '--filters', `HEAD:${fromRoot}`]);
    } catch {
      return undefined;
    }
  }

  /**
   * Returns comprehensive, beginner-friendly repository status while gracefully handling edge cases.
   */
  public async getStatus(): Promise<GitRepoStatus> {
    const workspaceName = path.basename(this.workspaceRoot);

    try {
      const isRepo = await this.git.checkIsRepo();
      if (!isRepo) {
        return emptyGitStatus(true, workspaceName);
      }

      const status: StatusResult = await this.git.status();
      const remotes = await this.git.getRemotes(false);
      const hasRemote = remotes.length > 0;
      const remoteName = hasRemote
        ? remotes.find((r) => r.name === 'origin')?.name ?? remotes[0].name
        : undefined;

      const isDetachedHead =
        status.detached || status.current === 'HEAD' || !status.current;
      const currentBranch = isDetachedHead
        ? 'Detached HEAD'
        : status.current ?? 'main';

      const uncommittedCount = status.files.length;
      const stagedCount = status.staged.length;
      const untrackedCount = status.not_added.length;
      const conflictedSet = new Set(status.conflicted);
      const listed = status.files.slice(0, MAX_CHANGED_FILES_LISTED);
      const listedPaths = await this.toWorkspaceRelative(listed.map((f) => f.path));
      const fromPaths = await this.toWorkspaceRelative(listed.map((f) => f.from ?? ''));
      const changedFiles: ChangedFile[] = listed.map((f, i) => ({
        path: listedPaths[i],
        kind: classifyChange(f.index, f.working_dir, conflictedSet.has(f.path)),
        ...(f.from && f.from !== f.path ? { from: fromPaths[i] } : {}),
      }));
      const conflictedFiles = await this.toWorkspaceRelative(status.conflicted);

      return {
        hasWorkspace: true,
        workspaceName,
        isGitRepo: true,
        currentBranch,
        isDetachedHead,
        hasRemote,
        remoteName,
        tracking: status.tracking ?? undefined,
        uncommittedCount,
        stagedCount,
        untrackedCount,
        conflictedFiles,
        changedFiles,
        behind: status.behind,
        ahead: status.ahead,
        isOnProtectedBranch: !isDetachedHead && protectedBranches.has(currentBranch.toLowerCase()),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return emptyGitStatus(true, workspaceName, `Git check failed: ${message}`);
    }
  }

  /**
   * Returns all modified, staged, and untracked (non-ignored) relative file paths.
   */
  public async getPendingChangeFiles(): Promise<string[]> {
    try {
      const isRepo = await this.git.checkIsRepo();
      if (!isRepo) {
        return [];
      }
      const status = await this.git.status();
      const fileSet = new Set<string>();
      for (const f of status.files) {
        // Skip deleted files from secret/structure scans
        if (f.working_dir !== 'D' && f.index !== 'D') {
          fileSet.add(f.path);
        }
      }
      return await this.toWorkspaceRelative(Array.from(fileSet));
    } catch {
      return [];
    }
  }

  /**
   * Filters out paths that are ignored by .gitignore (and not already tracked).
   */
  public async filterNotIgnored(relPaths: string[]): Promise<string[]> {
    if (relPaths.length === 0) {
      return [];
    }
    try {
      const isRepo = await this.git.checkIsRepo();
      if (!isRepo) {
        return relPaths;
      }
      const ignored = await this.git.checkIgnore(relPaths);
      const ignoredSet = new Set(ignored.map((p) => p.replace(/\\/g, '/')));
      return relPaths.filter((p) => !ignoredSet.has(p.replace(/\\/g, '/')));
    } catch {
      return relPaths;
    }
  }

  /**
   * Number of modified/staged/deleted tracked files (untracked new files excluded).
   */
  public async getTrackedChangeCount(): Promise<number> {
    try {
      const status = await this.git.status();
      return status.files.filter((f) => !(f.index === '?' && f.working_dir === '?')).length;
    } catch {
      return 0;
    }
  }

  // NOTE: simple-git does not reject when git exits non-zero without writing to stderr
  // (e.g. `rev-parse --verify --quiet`, `merge-base --is-ancestor`). These helpers therefore
  // decide from command OUTPUT, never from "did it throw".

  private async resolveCommit(ref: string): Promise<string | undefined> {
    try {
      const out = (await this.git.raw(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim();
      return /^[0-9a-f]{40,64}$/i.test(out) ? out : undefined;
    } catch {
      return undefined;
    }
  }

  private async refExists(ref: string): Promise<boolean> {
    return (await this.resolveCommit(ref)) !== undefined;
  }

  private async isAncestor(ancestor: string, descendant: string): Promise<boolean> {
    const a = await this.resolveCommit(ancestor);
    const d = await this.resolveCommit(descendant);
    if (!a || !d) {
      return false;
    }
    try {
      const mergeBase = (await this.git.raw(['merge-base', a, d])).trim();
      return mergeBase === a;
    } catch {
      return false;
    }
  }

  private async getUpstreamOf(branch: string): Promise<string | undefined> {
    try {
      const upstream = (
        await this.git.raw(['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${branch}@{u}`])
      ).trim();
      return upstream || undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Files changed by local commits that have not been pushed yet (what "Share" would upload).
   * Returns undefined when it cannot be determined (caller should then scan everything).
   */
  public async getUnpushedChangedFiles(): Promise<string[] | undefined> {
    try {
      const status = await this.getStatus();
      if (!status.isGitRepo || status.isDetachedHead) {
        return undefined;
      }
      let base = await this.getUpstreamOf(status.currentBranch);
      if (!base && status.remoteName) {
        for (const candidate of ['main', 'master']) {
          if (await this.refExists(`refs/remotes/${status.remoteName}/${candidate}`)) {
            base = `${status.remoteName}/${candidate}`;
            break;
          }
        }
      }
      if (!base) {
        return undefined;
      }
      const raw = await this.git.raw(['diff', '--name-only', '--diff-filter=ACMR', `${base}...HEAD`]);
      return await this.toWorkspaceRelative(raw.split(/\r?\n/).map((f) => f.trim()).filter(Boolean));
    } catch {
      return undefined;
    }
  }

  /** Last few commits on HEAD, newest first. Empty for a repository without commits. */
  public async getRecentCommits(count = 5): Promise<RecentCommit[]> {
    try {
      const raw = await this.git.raw(['log', '-n', String(count), '--format=%h%x1f%s%x1f%an%x1f%ar']);
      return raw
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const [hash, message, author, relativeDate] = line.split('\x1f');
          return { hash, message: message ?? '', author: author ?? '', relativeDate: relativeDate ?? '' };
        });
    } catch {
      return [];
    }
  }

  /** Browser address of the remote repository, with any credentials removed. */
  public async getRemoteWebUrl(remoteName: string): Promise<string | undefined> {
    try {
      const url = (await this.git.raw(['remote', 'get-url', remoteName])).trim();
      return toWebUrl(url);
    } catch {
      return undefined;
    }
  }

  /** The team's main branch on the remote: origin/HEAD if known, else main, else master. */
  public async getRemoteBaseBranch(remoteName: string): Promise<string> {
    try {
      const head = (
        await this.git.raw(['symbolic-ref', '--quiet', '--short', `refs/remotes/${remoteName}/HEAD`])
      ).trim();
      if (head.startsWith(`${remoteName}/`)) {
        return head.slice(remoteName.length + 1);
      }
    } catch {
      // origin/HEAD is not set (common for repositories created with git init + push)
    }
    for (const candidate of ['main', 'master']) {
      if (await this.refExists(`refs/remotes/${remoteName}/${candidate}`)) {
        return candidate;
      }
    }
    return 'main';
  }

  /**
   * Link that opens a new pull request for the current branch, or undefined when there is
   * nothing to open (no remote, main/detached HEAD, or the branch was never pushed).
   */
  public async getPullRequestUrl(status: GitRepoStatus): Promise<string | undefined> {
    if (!status.isGitRepo || !status.remoteName || status.isDetachedHead || status.isOnProtectedBranch) {
      return undefined;
    }
    if (!(await this.refExists(`refs/remotes/${status.remoteName}/${status.currentBranch}`))) {
      return undefined;
    }
    const webUrl = await this.getRemoteWebUrl(status.remoteName);
    if (!webUrl) {
      return undefined;
    }
    const base = await this.getRemoteBaseBranch(status.remoteName);
    if (base === status.currentBranch) {
      return undefined;
    }
    return buildPullRequestUrl(webUrl, status.currentBranch, base);
  }

  /**
   * Fetches latest remote metadata safely without altering working tree.
   */
  public async fetchQuietly(): Promise<void> {
    try {
      const remotes = await this.git.getRemotes(false);
      if (remotes.length > 0) {
        // Background fetches must never open a password prompt; --prune lets us notice branches
        // that were deleted on GitHub after their Pull Request was merged.
        await simpleGit({ baseDir: this.workspaceRoot, binary: 'git', trimmed: true })
          .env(quietGitEnv())
          .fetch(['--prune']);
      }
    } catch {
      // Offline or auth error should not crash sidebar refresh
    }
  }

  /**
   * Action 1: Get Latest Updates (git pull with dirty-tree & conflict protection).
   */
  public async getLatestUpdates(options: StashedPullOptions = {}): Promise<PullOutcome> {
    const repoStatus = await this.getStatus();

    if (!repoStatus.isGitRepo) {
      return {
        ok: false,
        hasConflicts: false,
        conflictedFiles: [],
        summary: 'This folder is not a Git repository yet.',
      };
    }

    if (!repoStatus.hasRemote || !repoStatus.remoteName) {
      return {
        ok: false,
        hasConflicts: false,
        conflictedFiles: [],
        summary: 'No GitHub/remote repository is connected yet. Add a remote (origin) first.',
      };
    }

    if (repoStatus.isDetachedHead) {
      return {
        ok: false,
        hasConflicts: false,
        conflictedFiles: [],
        summary:
          'You are in Detached HEAD mode. Use "Share with Team" to create a safe feature branch first.',
      };
    }

    if (repoStatus.conflictedFiles.length > 0) {
      return {
        ok: false,
        hasConflicts: true,
        conflictedFiles: repoStatus.conflictedFiles,
        summary: `You already have ${repoStatus.conflictedFiles.length} unresolved conflict(s). Resolve them before pulling.`,
      };
    }

    // Only edits to tracked files can be overwritten by a pull. Brand-new (untracked) files
    // are left alone by Git, and if one would clash Git refuses safely with a clear message.
    const trackedChanges = await this.getTrackedChangeCount();
    if (trackedChanges > 0 && !options.keepEdits) {
      return {
        ok: false,
        hasConflicts: false,
        conflictedFiles: [],
        summary: `You have ${trackedChanges} unsaved change(s). Click "Save My Work" before getting updates so nothing is overwritten.`,
      };
    }

    try {
      await this.git.fetch(repoStatus.remoteName);
      const remoteRef = `refs/remotes/${repoStatus.remoteName}/${repoStatus.currentBranch}`;
      const remoteBranchExists = await this.refExists(remoteRef);
      if (!remoteBranchExists) {
        return {
          ok: false,
          hasConflicts: false,
          conflictedFiles: [],
          summary: `"${repoStatus.currentBranch}" does not exist on ${repoStatus.remoteName} yet, so there is nothing to download. Click "Share with Team" to upload it first.`,
        };
      }

      if (trackedChanges > 0) {
        return await this.pullKeepingEdits(repoStatus.remoteName, repoStatus.currentBranch);
      }

      // --no-rebase: always merge. Without it, Git 2.33+ refuses to pull whenever you and a
      // teammate both committed ("Need to specify how to reconcile divergent branches").
      const pullResult = await this.git.pull(repoStatus.remoteName, repoStatus.currentBranch, {
        '--no-rebase': null,
        '--no-edit': null,
      });
      const changed = pullResult.files.length;
      return {
        ok: true,
        hasConflicts: false,
        conflictedFiles: [],
        summary:
          changed === 0
            ? `Already up to date on "${repoStatus.currentBranch}".`
            : `Updated ${changed} file(s) from "${repoStatus.remoteName}/${repoStatus.currentBranch}".`,
      };
    } catch (err) {
      const postStatus = await this.git.status();
      if (postStatus.conflicted.length > 0) {
        const conflicted = await this.toWorkspaceRelative(postStatus.conflicted);
        return {
          ok: false,
          hasConflicts: true,
          conflictedFiles: conflicted,
          summary: `Merge conflict detected in ${conflicted.length} file(s): ${conflicted.join(', ')}.`,
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        hasConflicts: false,
        conflictedFiles: [],
        summary: `Could not get latest updates: ${message}`,
      };
    }
  }

  /**
   * Pull while the student has unsaved edits: park them (git stash), pull, put them back.
   * If the team's commits clash with the student's saved commits, the merge is undone and the
   * edits restored, so the working folder ends exactly as it started.
   */
  private async pullKeepingEdits(remoteName: string, branch: string): Promise<PullOutcome> {
    const before = (await this.git.raw(['stash', 'list'])).split(/\r?\n/).filter(Boolean).length;
    await this.git.raw(['stash', 'push', '-m', 'groupgit: edits parked during Get Latest']);
    const after = (await this.git.raw(['stash', 'list'])).split(/\r?\n/).filter(Boolean).length;
    const stashed = after > before;

    let changed = 0;
    try {
      const pullResult = await this.git.pull(remoteName, branch, { '--no-rebase': null, '--no-edit': null });
      changed = pullResult.files.length;
    } catch (err) {
      const conflicted = (await this.git.status()).conflicted;
      if (conflicted.length > 0) {
        await this.git.raw(['merge', '--abort']).catch(() => undefined);
      }
      if (stashed) {
        await this.git.raw(['stash', 'pop']).catch(() => undefined);
      }
      if (conflicted.length > 0) {
        return {
          ok: false,
          hasConflicts: false,
          conflictedFiles: [],
          summary:
            "Your team's changes clash with work you already saved. Nothing was changed: click \"Save My Work\" first, then \"Get Latest\" again to pick what to keep.",
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, hasConflicts: false, conflictedFiles: [], summary: `Could not get latest updates: ${message}` };
    }

    if (stashed) {
      // simple-git does not always reject when `stash pop` hits a conflict (Git exits non-zero
      // without stderr), so decide from the result: conflicts, or the stash still being there.
      await this.git.raw(['stash', 'pop']).catch(() => undefined);
      const popped = (await this.git.raw(['stash', 'list'])).split(/\r?\n/).filter(Boolean).length === before;
      const conflictedNow = (await this.git.status()).conflicted;
      if (!popped || conflictedNow.length > 0) {
        const conflicted = await this.toWorkspaceRelative(conflictedNow);
        if (conflicted.length > 0) {
          return {
            ok: false,
            hasConflicts: true,
            conflictedFiles: conflicted,
            summary: `Updated from the team, but your unsaved edits overlap their changes in ${conflicted.join(', ')}. Pick what to keep (a backup of your edits stays in Git's stash).`,
          };
        }
        return {
          ok: false,
          hasConflicts: false,
          conflictedFiles: [],
          summary: 'Updated from the team, but your unsaved edits could not be put back automatically. They are kept safely in Git\'s stash (run "git stash pop").',
        };
      }
    }
    return {
      ok: true,
      hasConflicts: false,
      conflictedFiles: [],
      summary:
        (changed === 0 ? `Already up to date on "${branch}".` : `Updated ${changed} file(s) from "${remoteName}/${branch}".`) +
        ' Your unsaved edits were kept.',
    };
  }

  /**
   * Action 2: Save My Work (stage changes and commit locally).
   * @param files folder-relative paths to save; omitted = everything.
   */
  public async saveMyWork(commitMessage: string, files?: string[]): Promise<CommitOutcome> {
    const repoStatus = await this.getStatus();

    if (!repoStatus.isGitRepo) {
      return { ok: false, summary: 'This folder is not a Git repository yet.' };
    }

    if (repoStatus.conflictedFiles.length > 0) {
      return {
        ok: false,
        summary: 'Resolve merge conflicts before saving your work.',
      };
    }

    if (repoStatus.uncommittedCount === 0) {
      return {
        ok: false,
        summary: 'Everything is already saved — no uncommitted changes found.',
      };
    }

    try {
      // -A stages the whole repository (also when the opened folder is a subfolder), matching
      // the change count shown in the sidebar and checked by the secret guard.
      let result;
      if (files && files.length > 0) {
        // Only the chosen files: stage them, then commit exactly those paths (anything else that
        // happened to be staged stays staged but is not part of this save).
        const specs = await this.toTopPathspecs(files);
        // One at a time: the old name of a renamed file no longer exists, and `git add` would
        // reject the whole list because of it. The commit below still records its removal.
        for (const spec of specs) {
          await this.git.raw(['add', '-A', '--', spec]).catch(() => undefined);
        }
        result = await this.git.commit(commitMessage, specs);
      } else {
        await this.git.raw(['add', '-A']);
        result = await this.git.commit(commitMessage);
      }
      return {
        ok: true,
        commitHash: result.commit,
        summary: `Saved your work (${result.commit ? result.commit.slice(0, 7) : 'committed'}): "${commitMessage}".`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        summary: `Could not save work: ${message}`,
      };
    }
  }

  /**
   * Reads the configured git user.name and converts it into a clean branch slug.
   */
  public async getSanitizedUsername(): Promise<string> {
    try {
      const rawName = (await this.git.getConfig('user.name')).value ?? 'student';
      const slug = rawName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      return slug || 'student';
    } catch {
      return 'student';
    }
  }

  /**
   * Builds a safe feature branch name: feature/<username>-<task>
   */
  public static formatFeatureBranchName(username: string, taskInput: string): string {
    const cleanUser = username
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'student';
    const cleanTask = taskInput
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'updates';
    return `feature/${cleanUser}-${cleanTask}`;
  }

  /**
   * Action 3: Share with Team (auto-creates feature/<user>-<task> if on main/detached, then pushes).
   */
  public async shareWithTeam(taskSlug?: string): Promise<ShareOutcome> {
    const repoStatus = await this.getStatus();

    if (!repoStatus.isGitRepo) {
      return {
        ok: false,
        branchName: '',
        createdNewBranch: false,
        pushedToRemote: false,
        summary: 'This folder is not a Git repository yet.',
      };
    }

    let targetBranch = repoStatus.currentBranch;
    let createdNewBranch = false;
    let mainResetNote = '';

    try {
      if (repoStatus.isOnProtectedBranch || repoStatus.isDetachedHead) {
        const protectedBranch = repoStatus.isDetachedHead ? undefined : repoStatus.currentBranch;
        const username = await this.getSanitizedUsername();
        const baseName = GitService.formatFeatureBranchName(username, taskSlug ?? 'work');
        const branches = await this.git.branchLocal();

        // The feature branch must ALWAYS start from the current HEAD so the commits the student
        // just saved travel with it. Reusing an existing branch is only safe when it can be
        // fast-forwarded to HEAD; otherwise pick a fresh name instead of dropping their work.
        targetBranch = baseName;
        if (branches.all.includes(baseName)) {
          if (await this.isAncestor(baseName, 'HEAD')) {
            await this.git.raw(['checkout', '-B', baseName, 'HEAD']);
          } else {
            let n = 2;
            while (branches.all.includes(`${baseName}-${n}`)) {
              n++;
            }
            targetBranch = `${baseName}-${n}`;
            await this.git.checkoutLocalBranch(targetBranch);
            createdNewBranch = true;
          }
        } else {
          await this.git.checkoutLocalBranch(targetBranch);
          createdNewBranch = true;
        }

        // Commits made directly on main now live on the feature branch. Move local main back to
        // the team's version so it never silently diverges from origin/main.
        if (protectedBranch) {
          const upstream = await this.getUpstreamOf(protectedBranch);
          // Safe: everything on local main is contained in HEAD (the feature branch was just
          // created from it), so pointing main at its upstream cannot lose any commit.
          if (upstream && !(await this.isAncestor(protectedBranch, upstream))) {
            await this.git.raw(['branch', '-f', protectedBranch, upstream]);
            mainResetNote = ` Your new commits were moved off "${protectedBranch}" onto this branch, so "${protectedBranch}" matches the team again.`;
          }
        }
      }

      if (!repoStatus.hasRemote || !repoStatus.remoteName) {
        return {
          ok: true,
          branchName: targetBranch,
          createdNewBranch,
          pushedToRemote: false,
          summary: createdNewBranch
            ? `Switched to safe branch "${targetBranch}". No remote is connected yet, so changes stay local.`
            : `Ready on branch "${targetBranch}", but no remote repository is connected to push to.`,
        };
      }

      await this.git.push(['-u', repoStatus.remoteName, targetBranch]);
      return {
        ok: true,
        branchName: targetBranch,
        createdNewBranch,
        pushedToRemote: true,
        summary: `Shared "${targetBranch}" to ${repoStatus.remoteName}. Open a Pull Request on GitHub when ready for review!${mainResetNote}`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        branchName: targetBranch,
        createdNewBranch,
        pushedToRemote: false,
        summary: `Could not share branch "${targetBranch}": ${message}`,
      };
    }
  }

  /**
   * The current feature branch, when its copy on the remote has disappeared. On GitHub that
   * almost always means its Pull Request was merged and the branch deleted.
   */
  public async getMergedBranchInfo(status: GitRepoStatus): Promise<MergedBranchInfo | undefined> {
    if (!status.isGitRepo || status.isDetachedHead || status.isOnProtectedBranch || !status.remoteName) {
      return undefined;
    }
    try {
      const out = (
        await this.git.raw([
          'for-each-ref',
          '--format=%(upstream:short)%09%(upstream:track)',
          `refs/heads/${status.currentBranch}`,
        ])
      ).trim();
      const [upstream, track] = out.split('\t');
      if (!upstream || track !== '[gone]') {
        return undefined;
      }
      const base = await this.getRemoteBaseBranch(status.remoteName);
      if (base === status.currentBranch) {
        return undefined;
      }
      return { branch: status.currentBranch, base };
    } catch {
      return undefined;
    }
  }

  /**
   * After a merge: switch to the team's main branch, download it, and delete the finished
   * branch. Uses the safe delete; `force` is only for branches GitHub squash-merged.
   */
  public async cleanupMergedBranch(info: MergedBranchInfo, force = false): Promise<CleanupOutcome> {
    const status = await this.getStatus();
    if (!status.isGitRepo || !status.remoteName) {
      return { ok: false, deleted: false, summary: 'No remote repository is connected.' };
    }
    if (status.uncommittedCount > 0 && status.currentBranch === info.branch) {
      return { ok: false, deleted: false, summary: 'You have unsaved changes on this branch. Save or undo them first.' };
    }
    const remote = status.remoteName;
    try {
      if (status.currentBranch !== info.base) {
        const local = await this.git.branchLocal();
        if (local.all.includes(info.base)) {
          await this.git.raw(['checkout', info.base]);
        } else {
          await this.git.raw(['checkout', '-b', info.base, '--track', `${remote}/${info.base}`]);
        }
      }
      let pullNote = '';
      try {
        await this.git.raw(['pull', '--ff-only', remote, info.base]);
      } catch {
        pullNote = ` Could not fast-forward "${info.base}" automatically; use Get Latest.`;
      }
      try {
        await this.git.raw(['branch', force ? '-D' : '-d', info.branch]);
      } catch {
        return {
          ok: true,
          deleted: false,
          summary: `Switched to "${info.base}". Git cannot prove "${info.branch}" is fully merged (GitHub may have squashed it), so it was kept.${pullNote}`,
        };
      }
      return {
        ok: true,
        deleted: true,
        summary: `All tidy: you are on "${info.base}" with the latest team work, and "${info.branch}" was removed.${pullNote}`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, deleted: false, summary: `Could not tidy up: ${message}` };
    }
  }

  /** Local branches plus remote branches that have no local copy yet. */
  public async listBranches(): Promise<BranchList> {
    const local = await this.git.branchLocal();
    const remotes = await this.git.getRemotes(false);
    const remoteName = remotes.find((r) => r.name === 'origin')?.name ?? remotes[0]?.name;
    let remoteOnly: string[] = [];
    if (remoteName) {
      try {
        const raw = await this.git.raw(['for-each-ref', '--format=%(refname:short)', `refs/remotes/${remoteName}`]);
        remoteOnly = raw
          .split(/\r?\n/)
          .map((r) => r.trim())
          .filter((r) => r && r !== `${remoteName}/HEAD` && r !== remoteName)
          .map((r) => r.slice(remoteName.length + 1))
          .filter((b) => b && !local.all.includes(b));
      } catch {
        remoteOnly = [];
      }
    }
    return { current: local.current, local: local.all, remoteOnly, remoteName };
  }

  /**
   * Branches on the remote with a commit in the last 30 days, newest first: who is working on
   * what. Uses only already-fetched data (no network).
   */
  public async getTeamBranches(status: GitRepoStatus): Promise<TeamBranch[]> {
    const remote = status.remoteName;
    if (!status.isGitRepo || !remote) {
      return [];
    }
    try {
      const raw = await this.git.raw([
        'for-each-ref',
        '--sort=-committerdate',
        '--format=%(refname:short)%09%(authorname)%09%(committerdate:relative)%09%(committerdate:unix)',
        `refs/remotes/${remote}`,
      ]);
      const cutoff = Date.now() / 1000 - ACTIVE_BRANCH_DAYS * 86400;
      const out: TeamBranch[] = [];
      for (const line of raw.split(/\r?\n/)) {
        const [ref, author, relativeDate, unix] = line.split('\t');
        if (!ref || ref === remote || ref === `${remote}/HEAD` || !ref.startsWith(`${remote}/`)) {
          continue;
        }
        const timestamp = Number(unix);
        if (!Number.isFinite(timestamp) || timestamp < cutoff) {
          continue;
        }
        out.push({
          branch: ref.slice(remote.length + 1),
          author: author ?? '',
          relativeDate: relativeDate ?? '',
          timestamp,
          isYours: ref === status.tracking,
        });
        if (out.length >= MAX_TEAM_BRANCHES) {
          break;
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  /**
   * Files you are changing (unsaved edits plus saves not on any remote yet) that were also changed
   * on a pushed branch since it split from yours. Catches "we are both editing login.html" before
   * it turns into a merge conflict. Branches already merged into yours report nothing.
   */
  public async getTeammateOverlaps(status: GitRepoStatus, branches: TeamBranch[]): Promise<TeammateOverlap[]> {
    if (!status.isGitRepo || status.isDetachedHead || !status.remoteName || branches.length === 0) {
      return [];
    }
    const mine = new Set<string>();
    try {
      for (const f of (await this.git.status()).files) {
        mine.add(f.path);
        if (f.from) mine.add(f.from);
      }
    } catch {
      return [];
    }
    try {
      const raw = await this.git.raw(['log', 'HEAD', '--not', '--remotes', '--name-only', '--format=']);
      raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((f) => mine.add(f));
    } catch {
      // No commits yet
    }
    if (mine.size === 0) {
      return [];
    }
    const overlaps: TeammateOverlap[] = [];
    for (const b of branches) {
      let raw: string;
      try {
        // Three dots: only what changed on THAT branch since it split from HEAD.
        raw = await this.git.raw(['diff', '--name-only', '--no-renames', `HEAD...${status.remoteName}/${b.branch}`]);
      } catch {
        continue;
      }
      const shared = raw.split(/\r?\n/).map((l) => l.trim()).filter((f) => f && mine.has(f));
      if (shared.length > 0) {
        overlaps.push({ branch: b.branch, author: b.author, relativeDate: b.relativeDate, files: await this.toWorkspaceRelative(shared) });
      }
    }
    return overlaps;
  }

  /** Folder-relative path (as shown in the sidebar) to the path from the repository root. */
  public async toRepoRelative(relPath: string): Promise<string> {
    const [spec] = await this.toTopPathspecs([relPath]);
    return spec.slice(':(top)'.length);
  }

  /** Switches branch. Remote-only branches get a local copy that tracks the remote. */
  public async switchBranch(name: string, remoteName?: string): Promise<void> {
    const local = await this.git.branchLocal();
    if (local.all.includes(name) || !remoteName) {
      await this.git.raw(['checkout', name]);
    } else {
      await this.git.raw(['checkout', '-b', name, '--track', `${remoteName}/${name}`]);
    }
  }

  /** Creates a new branch from the current commit and switches to it (unsaved edits come along). */
  public async createBranch(name: string): Promise<void> {
    await this.git.raw(['checkout', '-b', name]);
  }

  /** Stops tracking paths (files or folders) without deleting them from disk. */
  public async untrackPaths(relPaths: string[]): Promise<void> {
    if (relPaths.length === 0) {
      return;
    }
    try {
      const specs = await this.toTopPathspecs(relPaths);
      await this.git.raw(['rm', '-r', '--cached', '--ignore-unmatch', '--quiet', '--', ...specs]);
    } catch {
      // Untracked paths: nothing to do
    }
  }

  /**
   * Helper: removes a tracked secret file from the git index without deleting the local file.
   */
  public async untrackFile(relPath: string): Promise<void> {
    try {
      await this.git.rm(['--cached', '--ignore-unmatch', relPath]);
    } catch {
      // File may never have been tracked; safe to ignore
    }
  }

  /**
   * Helper: initializes a brand-new git repository on `main`.
   */
  public async initRepo(): Promise<void> {
    await this.git.init(['-b', 'main']);
  }
}
