import * as fs from 'fs';
import * as path from 'path';
import simpleGit from 'simple-git';

const HOOK_MARKER = '# groupgit-pre-commit-guard';

/**
 * POSIX shell pre-commit hook (runs in Git for Windows' bundled sh too).
 * Blocks commits made from ANY tool (VS Code Source Control, terminal, other GUIs)
 * that stage real .env files or add lines matching well-known secret formats.
 */
const HOOK_SCRIPT = `#!/bin/sh
${HOOK_MARKER} v1
# Installed by the GroupGit VS Code extension. Delete this file to remove the guard.

env_files=$(git diff --cached --name-only --diff-filter=ACMR \\
  | grep -E '(^|/)\\.env(\\.[^/]*)?$' \\
  | grep -viE '\\.(example|sample|template|dist)$')

if [ -n "$env_files" ]; then
  echo "" >&2
  echo "GroupGit blocked this commit: environment file(s) are staged:" >&2
  echo "$env_files" | sed 's/^/    /' >&2
  echo "Fix: add them to .gitignore and run: git rm --cached <file>" >&2
  echo "" >&2
  exit 1
fi

secret_hits=$(git diff --cached -U0 --diff-filter=ACMR \\
  | grep -E '^\\+' | grep -vE '^\\+\\+\\+' \\
  | grep -cE \\
    -e '-----BEGIN ([A-Z]+ )?PRIVATE KEY' \\
    -e '(^|[^A-Za-z0-9])(AKIA|ASIA)[0-9A-Z]{16}' \\
    -e '(^|[^A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36,}' \\
    -e '(^|[^A-Za-z0-9_-])sk-(proj-)?[A-Za-z0-9_-]{24,}' \\
    -e '(^|[^A-Za-z0-9])AIza[0-9A-Za-z_-]{35}' \\
    -e '(^|[^A-Za-z0-9])(sk|rk)_(live|test)_[0-9a-zA-Z]{24,}' \\
    -e '(mongodb(\\+srv)?|postgres(ql)?|mysql|mariadb|redis)://[^/ :@]+:[^/ @]+@')

if [ "\${secret_hits:-0}" -gt 0 ]; then
  echo "" >&2
  echo "GroupGit blocked this commit: $secret_hits staged line(s) look like API keys, tokens," >&2
  echo "private keys or database passwords. Move them into your local .env file." >&2
  echo "Run 'GroupGit: Scan for .env & Secrets' in VS Code to see exactly where." >&2
  echo "(Only if this is a false alarm: git commit --no-verify)" >&2
  echo "" >&2
  exit 1
fi

exit 0
`;

export type HookInstallResult = 'installed' | 'updated' | 'already-installed' | 'foreign-hook' | 'not-a-repo';

async function resolveHookPath(workspaceRoot: string): Promise<string | undefined> {
  const git = simpleGit({ baseDir: workspaceRoot });
  if (!(await git.checkIsRepo())) {
    return undefined;
  }
  // Respects core.hooksPath and worktrees.
  const hooksDir = (await git.raw(['rev-parse', '--git-path', 'hooks'])).trim();
  const absHooksDir = path.isAbsolute(hooksDir) ? hooksDir : path.join(workspaceRoot, hooksDir);
  return path.join(absHooksDir, 'pre-commit');
}

export async function isPreCommitGuardInstalled(workspaceRoot: string): Promise<boolean> {
  try {
    const hookPath = await resolveHookPath(workspaceRoot);
    if (!hookPath || !fs.existsSync(hookPath)) {
      return false;
    }
    return (await fs.promises.readFile(hookPath, 'utf8')).includes(HOOK_MARKER);
  } catch {
    return false;
  }
}

/**
 * Installs (or refreshes) the GroupGit pre-commit hook. Never overwrites a hook written by
 * another tool (e.g. Husky): returns 'foreign-hook' instead.
 */
export async function installPreCommitGuard(workspaceRoot: string): Promise<HookInstallResult> {
  const hookPath = await resolveHookPath(workspaceRoot);
  if (!hookPath) {
    return 'not-a-repo';
  }

  let result: HookInstallResult = 'installed';
  if (fs.existsSync(hookPath)) {
    const existing = await fs.promises.readFile(hookPath, 'utf8');
    if (!existing.includes(HOOK_MARKER)) {
      return 'foreign-hook';
    }
    if (existing === HOOK_SCRIPT) {
      return 'already-installed';
    }
    result = 'updated';
  }

  await fs.promises.mkdir(path.dirname(hookPath), { recursive: true });
  await fs.promises.writeFile(hookPath, HOOK_SCRIPT, { encoding: 'utf8', mode: 0o755 });
  try {
    await fs.promises.chmod(hookPath, 0o755);
  } catch {
    // chmod is a no-op on Windows; Git for Windows runs hooks regardless.
  }
  return result;
}
