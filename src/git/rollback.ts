import simpleGit, { SimpleGit } from 'simple-git';
import * as vscode from 'vscode';

export type RollbackActionKind =
  | 'soft-reset-local'
  | 'revert-pushed'
  | 'undo-pull'
  | 'restore-deleted-file';

export interface SafeCheckpoint {
  id: string;
  kind: RollbackActionKind;
  title: string;
  subtitle: string;
  detail: string;
  /** Target commit hash or file path depending on kind */
  target: string;
  isSafeNonDestructive: boolean;
}

export class TimeMachineService {
  private readonly git: SimpleGit;

  constructor(workspaceRoot: string) {
    this.git = simpleGit({ baseDir: workspaceRoot });
  }

  /**
   * Builds a friendly visual timeline of safe undo options:
   * - Deleted tracked files (restore from HEAD)
   * - Bad pull (reflog ORIG_HEAD recovery)
   * - Recent commits (unpushed -> soft reset keeping code; pushed -> non-destructive git revert)
   */
  public async getCheckpoints(): Promise<SafeCheckpoint[]> {
    const isRepo = await this.git.checkIsRepo();
    if (!isRepo) {
      return [];
    }

    const checkpoints: SafeCheckpoint[] = [];

    // 1. Recoverable deleted tracked files
    const status = await this.git.status();
    for (const file of status.deleted) {
      checkpoints.push({
        id: `restore:${file}`,
        kind: 'restore-deleted-file',
        title: `Recover deleted file: ${file}`,
        subtitle: 'Restores the file cleanly from your last commit (HEAD)',
        detail: '100% safe — only restores this single deleted file.',
        target: file,
        isSafeNonDestructive: true,
      });
    }

    // 2. Recent pull detection via reflog.
    // Only offered when the pull/merge is the MOST RECENT thing that moved HEAD. If the student
    // committed (or reset) afterwards, resetting to ORIG_HEAD would silently drop that later work,
    // and ORIG_HEAD may no longer even point at the pre-pull state.
    try {
      const reflogRaw = await this.git.raw(['reflog', '-n', '1', '--format=%h|%gs']);
      const latest = reflogRaw.split(/\r?\n/).filter(Boolean)[0];
      const isPullLatest = latest !== undefined && /^[^|]+\|(pull|merge)\b/i.test(latest);
      // Decide from output: simple-git does not throw on a silent non-zero exit.
      const hasOrigHead = await this.git
        .raw(['rev-parse', '--verify', '--quiet', 'ORIG_HEAD'])
        .then((out) => /^[0-9a-f]{40,64}$/i.test(out.trim()))
        .catch(() => false);
      if (isPullLatest && hasOrigHead && status.files.length === 0) {
        const [hash, action] = latest.split('|');
        checkpoints.push({
          id: `undo-pull:${hash}`,
          kind: 'undo-pull',
          title: `Undo recent pull/merge (${hash})`,
          subtitle: action || 'Revert working branch back to pre-pull state (ORIG_HEAD)',
          detail: 'Uses ORIG_HEAD to step back before your last pull. Your teammates are unaffected.',
          target: 'ORIG_HEAD',
          isSafeNonDestructive: true,
        });
      }
    } catch {
      // Empty repo without commits has no reflog yet
    }

    // 3. Determine which commits are unpushed vs pushed
    const unpushedHashes = new Set<string>();
    try {
      const unpushedRaw = await this.git.raw(['log', '@{u}..HEAD', '--format=%H']);
      unpushedRaw
        .split(/\r?\n/)
        .map((h) => h.trim())
        .filter(Boolean)
        .forEach((h) => unpushedHashes.add(h));
    } catch {
      // No upstream configured yet — treat all local commits as unpushed
      try {
        const allLocal = await this.git.raw(['log', '-n', '6', '--format=%H']);
        allLocal
          .split(/\r?\n/)
          .map((h) => h.trim())
          .filter(Boolean)
          .forEach((h) => unpushedHashes.add(h));
      } catch {
        // No commits yet
      }
    }

    // 4. Recent commits
    try {
      const log = await this.git.log({ maxCount: 6 });
      for (let idx = 0; idx < log.all.length; idx++) {
        const commit = log.all[idx];
        const shortHash = commit.hash.slice(0, 7);
        const isUnpushed = unpushedHashes.has(commit.hash);

        if (idx === 0 && isUnpushed) {
          checkpoints.push({
            id: `soft-reset:${commit.hash}`,
            kind: 'soft-reset-local',
            title: `Undo last local save: "${commit.message}"`,
            subtitle: `${shortHash} • Unpushed commit — keeps all your code edits intact`,
            detail:
              'Runs git reset --soft HEAD~1. Uncommits your last save without deleting any code.',
            target: commit.hash,
            isSafeNonDestructive: true,
          });
        } else {
          checkpoints.push({
            id: `revert:${commit.hash}`,
            kind: 'revert-pushed',
            title: `Safely reverse commit: "${commit.message}"`,
            subtitle: `${shortHash} by ${commit.author_name} • Non-destructive git revert`,
            detail:
              'Creates a new undo commit so teammates never get history conflicts.',
            target: commit.hash,
            isSafeNonDestructive: true,
          });
        }
      }
    } catch {
      // Empty repo (no commits yet)
    }

    return checkpoints;
  }

  /**
   * Executes the selected safe rollback action.
   */
  public async executeCheckpoint(checkpoint: SafeCheckpoint): Promise<string> {
    switch (checkpoint.kind) {
      case 'restore-deleted-file':
        await this.git.checkout(['HEAD', '--', checkpoint.target]);
        return `Recovered deleted file "${checkpoint.target}" from last commit.`;

      case 'soft-reset-local': {
        // Check if repo has a parent commit
        const count = Number((await this.git.raw(['rev-list', '--count', 'HEAD'])).trim());
        if (count <= 1) {
          throw new Error('Cannot soft-reset the very first commit in the repository.');
        }
        await this.git.reset(['--soft', 'HEAD~1']);
        return 'Undid your last local save. All your code changes are still safely in your editor!';
      }

      case 'revert-pushed': {
        const dirty = (await this.git.status()).files.some(
          (f) => !(f.index === '?' && f.working_dir === '?')
        );
        if (dirty) {
          throw new Error('Save or discard your current edits first; Git cannot revert over unsaved changes.');
        }
        // Merge commits need a "mainline" parent, otherwise git revert refuses.
        const parents = (await this.git.raw(['rev-list', '--parents', '-n', '1', checkpoint.target]))
          .trim()
          .split(/\s+/);
        const args = ['revert', '--no-edit'];
        if (parents.length > 2) {
          args.push('-m', '1');
        }
        args.push(checkpoint.target);
        try {
          await this.git.raw(args);
        } catch (err) {
          // Leave the repo clean instead of half-reverted with conflicts.
          await this.git.raw(['revert', '--abort']).catch(() => undefined);
          throw new Error(
            `This commit cannot be reversed automatically because later changes overlap with it. (${err instanceof Error ? err.message : String(err)})`
          );
        }
        return `Created a safe undo commit reversing ${checkpoint.target.slice(0, 7)}. Teammates' history stays intact.`;
      }

      case 'undo-pull': {
        const latest = (await this.git.raw(['reflog', '-n', '1', '--format=%gs'])).trim();
        if (!/^(pull|merge)\b/i.test(latest)) {
          throw new Error('Something else happened after the pull, so undoing it is no longer safe.');
        }
        await this.git.reset(['--merge', 'ORIG_HEAD']);
        return 'Rolled back your last pull cleanly to ORIG_HEAD.';
      }
    }
  }
}

/**
 * Interactive "Undo Last Mistake" Time Machine picker with plain-English confirmation.
 */
export async function runUndoTimeMachine(
  workspaceRoot: string,
  onComplete?: () => Promise<void>
): Promise<void> {
  const service = new TimeMachineService(workspaceRoot);
  const checkpoints = await service.getCheckpoints();

  if (checkpoints.length === 0) {
    vscode.window.showInformationMessage(
      'Time Machine: No recent commits, pulls, or deleted files to undo yet.'
    );
    return;
  }

  const picked = await vscode.window.showQuickPick(
    checkpoints.map((cp) => ({
      label: cp.title,
      description: cp.subtitle,
      detail: cp.detail,
      checkpoint: cp,
    })),
    {
      title: 'GroupGit Time Machine — Undo Last Mistake',
      placeHolder: 'Pick a safe action to undo (teammates will never be broken)',
      matchOnDescription: true,
      matchOnDetail: true,
    }
  );

  if (!picked) {
    return;
  }

  const confirm = await vscode.window.showWarningMessage(
    `Confirm Undo: ${picked.checkpoint.title}\n${picked.checkpoint.detail}`,
    { modal: true },
    'Yes, Undo Safely'
  );

  if (confirm !== 'Yes, Undo Safely') {
    return;
  }

  try {
    const summary = await service.executeCheckpoint(picked.checkpoint);
    vscode.window.showInformationMessage(summary);
    if (onComplete) {
      await onComplete();
    }
  } catch (err) {
    vscode.window.showErrorMessage(
      `Time Machine could not undo: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
