import simpleGit, { SimpleGit } from 'simple-git';
import * as vscode from 'vscode';

export type RollbackActionKind =
  | 'soft-reset-local'
  | 'revert-pushed'
  | 'undo-pull'
  | 'restore-deleted-file'
  | 'discard-file-edits'
  | 'restore-discarded-edits';

/** Stash message prefix for edits thrown away with the Time Machine (so they can come back). */
export const DISCARD_BACKUP_PREFIX = 'groupgit-backup: ';
/** At most this many "throw away my edits" entries are listed. */
const MAX_DISCARD_ENTRIES = 8;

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

    // 1b. Edits thrown away earlier with the Time Machine: offer to bring them back.
    try {
      const stashes = await this.git.raw(['stash', 'list', '--format=%H%x1f%gs%x1f%cr']);
      for (const line of stashes.split(/\r?\n/).filter(Boolean)) {
        const [hash, subject, when] = line.split('\x1f');
        const at = subject?.indexOf(DISCARD_BACKUP_PREFIX) ?? -1;
        if (!hash || at === -1) {
          continue;
        }
        const file = subject.slice(at + DISCARD_BACKUP_PREFIX.length).trim();
        checkpoints.push({
          id: `restore-edits:${hash}`,
          kind: 'restore-discarded-edits',
          title: `Bring back thrown-away edits to: ${file}`,
          subtitle: `Thrown away ${when ?? 'earlier'}`,
          detail: 'Puts your edits back into the file exactly as they were. The backup is then removed.',
          target: hash,
          isSafeNonDestructive: true,
        });
      }
    } catch {
      // No stash yet
    }

    // 1c. Unsaved edits to tracked files: throw them away, keeping a backup in Git's stash.
    // New (A), renamed (R) and deleted files are left out: "back to the last save" is unclear there.
    const conflicted = new Set(status.conflicted);
    const editable = status.files.filter(
      (f) =>
        !conflicted.has(f.path) &&
        /^[ M]$/.test(f.index) &&
        /^[ M]$/.test(f.working_dir) &&
        !(f.index === ' ' && f.working_dir === ' ')
    );
    for (const file of editable.slice(0, MAX_DISCARD_ENTRIES)) {
      checkpoints.push({
        id: `discard:${file.path}`,
        kind: 'discard-file-edits',
        title: `Throw away my unsaved edits to: ${file.path}`,
        subtitle: 'Puts the file back to how it was at your last save',
        detail: 'Your edits are kept in a backup. Pick "Bring back thrown-away edits" here to restore them.',
        target: file.path,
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

    // 3. Determine which commits are unpushed vs pushed. "Unpushed" means: on no remote branch
    // at all. Comparing with @{u} alone is wrong for a new branch that was never pushed: its
    // newest commit may already be on origin/main, and "uncommitting" it would desync from the team.
    // Without any remote, every commit is local.
    const unpushedHashes = new Set<string>();
    try {
      const unpushedRaw = await this.git.raw(['log', '-n', '50', '--format=%H', 'HEAD', '--not', '--remotes']);
      unpushedRaw
        .split(/\r?\n/)
        .map((h) => h.trim())
        .filter(Boolean)
        .forEach((h) => unpushedHashes.add(h));
    } catch {
      // No commits yet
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
        // status paths are relative to the repository root; ":(top)" makes the pathspec match
        // that even when VS Code has a subfolder of the repository open.
        await this.git.checkout(['HEAD', '--', `:(top)${checkpoint.target}`]);
        return `Recovered deleted file "${checkpoint.target}" from last commit.`;

      case 'discard-file-edits': {
        // `git stash push -- <file>` puts the file back to its last save AND keeps the edits,
        // so this "throw away" can always be undone from the Time Machine.
        const countStashes = async () =>
          (await this.git.raw(['stash', 'list'])).split(/\r?\n/).filter(Boolean).length;
        const before = await countStashes();
        await this.git.raw([
          'stash',
          'push',
          '-m',
          `${DISCARD_BACKUP_PREFIX}${checkpoint.target}`,
          '--',
          `:(top)${checkpoint.target}`,
        ]);
        if ((await countStashes()) <= before) {
          throw new Error(`"${checkpoint.target}" has no unsaved edits to throw away.`);
        }
        return `Threw away your edits to "${checkpoint.target}". Changed your mind? Open the Time Machine and pick "Bring back thrown-away edits".`;
      }

      case 'restore-discarded-edits': {
        const list = await this.git.raw(['stash', 'list', '--format=%H%x1f%gd%x1f%gs']);
        const entry = list
          .split(/\r?\n/)
          .map((l) => l.split('\x1f'))
          .find(([hash]) => hash === checkpoint.target);
        if (!entry) {
          throw new Error('That backup no longer exists.');
        }
        const [, ref, subject] = entry;
        const at = subject.indexOf(DISCARD_BACKUP_PREFIX);
        const file = at === -1 ? '' : subject.slice(at + DISCARD_BACKUP_PREFIX.length).trim();
        if (file && (await this.git.status()).files.some((f) => f.path === file)) {
          throw new Error(
            `"${file}" has new unsaved edits. Save them (or throw them away) first, then bring the old edits back.`
          );
        }
        // simple-git does not always reject when `stash apply` hits a conflict, so decide from status.
        await this.git.raw(['stash', 'apply', checkpoint.target]);
        if ((await this.git.status()).conflicted.length > 0) {
          return `Your old edits overlap later saved changes in "${file}". Pick what to keep with the Conflict Resolver (the backup is kept until then).`;
        }
        await this.git.raw(['stash', 'drop', ref]);
        return `Brought back your edits to "${file}".`;
      }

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
      'Time Machine: No recent saves, pulls, edits or deleted files to undo yet.'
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
