import * as path from 'path';
import simpleGit, { SimpleGit, StatusResult } from 'simple-git';
import { GitRepoStatus } from '../types';

const PROTECTED_BRANCHES = new Set(['main', 'master', 'production', 'release']);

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

export class GitService {
  private readonly git: SimpleGit;
  private readonly workspaceRoot: string;

  constructor(workspaceRoot: string) {
    this.workspaceRoot = workspaceRoot;
    this.git = simpleGit({
      baseDir: workspaceRoot,
      binary: 'git',
      maxConcurrentProcesses: 4,
      trimmed: true,
    });
  }

  /**
   * Returns comprehensive, beginner-friendly repository status while gracefully handling edge cases.
   */
  public async getStatus(): Promise<GitRepoStatus> {
    const workspaceName = path.basename(this.workspaceRoot);

    try {
      const isRepo = await this.git.checkIsRepo();
      if (!isRepo) {
        return {
          hasWorkspace: true,
          workspaceName,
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
        };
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

      return {
        hasWorkspace: true,
        workspaceName,
        isGitRepo: true,
        currentBranch,
        isDetachedHead,
        hasRemote,
        remoteName,
        uncommittedCount,
        stagedCount,
        untrackedCount,
        conflictedFiles: status.conflicted,
        behind: status.behind,
        ahead: status.ahead,
        isOnProtectedBranch: PROTECTED_BRANCHES.has(currentBranch.toLowerCase()),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        hasWorkspace: true,
        workspaceName,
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
        error: `Git check failed: ${message}`,
      };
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
      return Array.from(fileSet);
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
      return raw.split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
    } catch {
      return undefined;
    }
  }

  /**
   * Fetches latest remote metadata safely without altering working tree.
   */
  public async fetchQuietly(): Promise<void> {
    try {
      const remotes = await this.git.getRemotes(false);
      if (remotes.length > 0) {
        await this.git.fetch();
      }
    } catch {
      // Offline or auth error should not crash sidebar refresh
    }
  }

  /**
   * Action 1: Get Latest Updates (git pull with dirty-tree & conflict protection).
   */
  public async getLatestUpdates(): Promise<PullOutcome> {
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
    if (trackedChanges > 0) {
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
        return {
          ok: false,
          hasConflicts: true,
          conflictedFiles: postStatus.conflicted,
          summary: `Merge conflict detected in ${postStatus.conflicted.length} file(s): ${postStatus.conflicted.join(', ')}.`,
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
   * Action 2: Save My Work (stage all changes and commit locally).
   */
  public async saveMyWork(commitMessage: string): Promise<CommitOutcome> {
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
      await this.git.add('.');
      const result = await this.git.commit(commitMessage);
      return {
        ok: true,
        commitHash: result.commit,
        summary: `Saved work cleanly (${result.commit || 'committed'}): "${commitMessage}".`,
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
