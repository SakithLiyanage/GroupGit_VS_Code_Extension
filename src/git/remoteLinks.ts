/**
 * Pure helpers that turn a Git remote URL into browser links (repo page, pull request page).
 * No Git or VS Code calls here, so they are easy to test.
 */

/**
 * Converts a remote URL (https, ssh:// or scp-style git@host:owner/repo) into the repository's
 * web address. Any user name, password or token in the URL is always dropped.
 * Returns undefined for local paths and URLs it cannot understand.
 */
export function toWebUrl(remoteUrl: string): string | undefined {
  const raw = remoteUrl.trim();
  if (!raw) {
    return undefined;
  }

  let host: string;
  let repoPath: string;

  // scp-like syntax: git@github.com:owner/repo.git
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(raw);
  if (scp && !/^[a-z]+:\/\//i.test(raw) && !/^[a-zA-Z]:[\\/]/.test(raw)) {
    host = scp[1];
    repoPath = scp[2];
  } else {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return undefined;
    }
    if (!['http:', 'https:', 'ssh:', 'git:'].includes(parsed.protocol)) {
      return undefined;
    }
    host = parsed.hostname;
    // Keep a custom port only for web protocols; SSH ports (e.g. 22, 7999) are not web ports.
    if (parsed.port && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
      host += `:${parsed.port}`;
    }
    repoPath = parsed.pathname;
  }

  repoPath = repoPath.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
  if (!host || !repoPath || !repoPath.includes('/')) {
    return undefined;
  }
  return `https://${host}/${repoPath}`;
}

export type RemoteHost = 'github' | 'gitlab' | 'bitbucket' | 'azure' | 'other';

export function detectHost(webUrl: string): RemoteHost {
  const host = webUrl.replace(/^https:\/\//, '').split('/')[0].toLowerCase();
  if (host.includes('github')) return 'github';
  if (host.includes('gitlab')) return 'gitlab';
  if (host.includes('bitbucket')) return 'bitbucket';
  if (host.includes('dev.azure.com') || host.includes('visualstudio.com')) return 'azure';
  return 'other';
}

/** Link that opens the "new pull request" page for `branch` against `base`. */
export function buildPullRequestUrl(webUrl: string, branch: string, base: string): string {
  const b = encodeURIComponent(branch);
  const t = encodeURIComponent(base);
  switch (detectHost(webUrl)) {
    case 'gitlab':
      return `${webUrl}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${b}&merge_request%5Btarget_branch%5D=${t}`;
    case 'bitbucket':
      return `${webUrl}/pull-requests/new?source=${b}&dest=${t}`;
    case 'azure':
      return `${webUrl}/pullrequestcreate?sourceRef=${b}&targetRef=${t}`;
    default:
      // GitHub, Gitea, Forgejo and most others use the compare page.
      return `${webUrl}/compare/${t}...${b}?expand=1`;
  }
}
