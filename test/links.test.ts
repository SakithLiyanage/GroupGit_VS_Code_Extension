// Remote link helpers + the new status details shown in the sidebar (changed files, tracking,
// recent commits, pull request link), run against real temporary Git repositories.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { GitService } from '../src/git/gitService';
import { buildPullRequestUrl, detectHost, toWebUrl } from '../src/git/remoteLinks';
import { TimeMachineService } from '../src/git/rollback';
import { scanForSecrets } from '../src/security/secretGuard';

let failures = 0;
function check(name: string, cond: boolean, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`);
  if (!cond) failures++;
}
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function write(dir: string, rel: string, content: string) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

async function main() {
  // ---------- toWebUrl ----------
  const cases: Array<[string, string | undefined]> = [
    ['https://github.com/team/proj.git', 'https://github.com/team/proj'],
    ['https://github.com/team/proj', 'https://github.com/team/proj'],
    ['git@github.com:team/proj.git', 'https://github.com/team/proj'],
    ['ssh://git@gitlab.com/group/sub/proj.git', 'https://gitlab.com/group/sub/proj'],
    ['ssh://git@bitbucket.org:7999/team/proj.git', 'https://bitbucket.org/team/proj'],
    ['https://ghp_SECRETTOKEN123@github.com/team/proj.git', 'https://github.com/team/proj'],
    ['https://user:p4ss@git.example.edu:8443/team/proj.git', 'https://git.example.edu:8443/team/proj'],
    ['/home/me/remote.git', undefined],
    ['C:\\repos\\remote.git', undefined],
    ['file:///tmp/remote.git', undefined],
    ['', undefined],
  ];
  for (const [input, expected] of cases) {
    const got = toWebUrl(input);
    check(`toWebUrl(${input || '""'})`, got === expected, String(got));
  }
  check('credentials never leak', !String(toWebUrl('https://ghp_SECRETTOKEN123@github.com/a/b.git')).includes('SECRET'));

  // ---------- PR links ----------
  check('detect github', detectHost('https://github.com/a/b') === 'github');
  check('detect gitlab', detectHost('https://gitlab.com/a/b') === 'gitlab');
  check(
    'github compare link',
    buildPullRequestUrl('https://github.com/a/b', 'feature/alice-nav', 'main') ===
      'https://github.com/a/b/compare/main...feature%2Falice-nav?expand=1'
  );
  check(
    'gitlab MR link',
    buildPullRequestUrl('https://gitlab.com/a/b', 'feature/x', 'main').startsWith(
      'https://gitlab.com/a/b/-/merge_requests/new?merge_request%5Bsource_branch%5D=feature%2Fx'
    )
  );

  // ---------- Real repository: changed files, tracking, recent commits, PR URL ----------
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gglinks-'));
  try {
    const remote = path.join(base, 'remote.git');
    git(base, 'init', '--bare', '-b', 'main', remote);
    const repo = path.join(base, 'repo');
    git(base, 'clone', remote, repo);
    git(repo, 'config', 'user.name', 'Alice');
    git(repo, 'config', 'user.email', 'a@example.com');
    git(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    write(repo, 'a.txt', 'a\n');
    write(repo, 'gone.txt', 'x\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'feat: first');
    git(repo, 'push', '-u', 'origin', 'main');

    // Fetch from GitHub-looking URL, but push to the local bare repo.
    git(repo, 'remote', 'set-url', 'origin', 'https://github.com/team/proj.git');
    git(repo, 'remote', 'set-url', '--push', 'origin', remote);

    const svc = new GitService(repo);
    write(repo, 'a.txt', 'changed\n');
    write(repo, 'src/new.ts', 'export {}\n');
    fs.unlinkSync(path.join(repo, 'gone.txt'));
    let status = await svc.getStatus();
    const kinds = Object.fromEntries(status.changedFiles.map((f) => [f.path, f.kind]));
    check('changed: modified', kinds['a.txt'] === 'modified', JSON.stringify(kinds));
    check('changed: deleted', kinds['gone.txt'] === 'deleted');
    check('changed: untracked', kinds['src/new.ts'] === 'untracked' || kinds['src/'] === 'untracked');
    check('tracking on main', status.tracking === 'origin/main', String(status.tracking));
    check('no PR link on main', (await svc.getPullRequestUrl(status)) === undefined);

    const commits = await svc.getRecentCommits(5);
    check('recent commits', commits.length === 1 && commits[0].message === 'feat: first' && commits[0].author === 'Alice', JSON.stringify(commits));
    check('web url strips .git', (await svc.getRemoteWebUrl('origin')) === 'https://github.com/team/proj');
    check('base branch main', (await svc.getRemoteBaseBranch('origin')) === 'main');

    git(repo, 'checkout', '-b', 'feature/alice-nav');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-m', 'feat: nav');
    status = await svc.getStatus();
    check('unpushed branch has no tracking', !status.tracking, String(status.tracking));
    check('no PR link before push', (await svc.getPullRequestUrl(status)) === undefined);

    git(repo, 'push', '-u', 'origin', 'feature/alice-nav');
    status = await svc.getStatus();
    const pr = await svc.getPullRequestUrl(status);
    check(
      'PR link after push',
      pr === 'https://github.com/team/proj/compare/main...feature%2Falice-nav?expand=1',
      String(pr)
    );

    const empty = path.join(base, 'empty');
    fs.mkdirSync(empty);
    git(empty, 'init', '-b', 'main');
    check('recent commits empty repo', (await new GitService(empty).getRecentCommits()).length === 0);
    const plain = path.join(base, 'plain');
    fs.mkdirSync(plain);
    const plainStatus = await new GitService(plain).getStatus();
    check('non-repo has empty changedFiles', plainStatus.changedFiles.length === 0 && !plainStatus.isGitRepo);

    // ---------- VS Code opened on a SUBFOLDER of the repository ----------
    const mono = path.join(base, 'mono');
    fs.mkdirSync(mono);
    git(mono, 'init', '-b', 'main');
    git(mono, 'config', 'user.name', 'Alice');
    git(mono, 'config', 'user.email', 'a@example.com');
    write(mono, 'frontend/app.js', 'v1\n');
    write(mono, 'frontend/keep.js', 'k\n');
    write(mono, 'backend/server.js', 'v1\n');
    git(mono, 'add', '.');
    git(mono, 'commit', '-m', 'init');

    const front = path.join(mono, 'frontend');
    const fsvc = new GitService(front);
    write(mono, 'frontend/app.js', 'v2\n');
    write(mono, 'frontend/config.js', 'const api_key = "abcdefghijklmnop123456";\n');
    write(mono, 'backend/server.js', 'v2\n');
    let fstatus = await fsvc.getStatus();
    const fpaths = fstatus.changedFiles.map((f) => f.path).sort();
    check('subfolder: paths relative to opened folder', JSON.stringify(fpaths) === JSON.stringify(['../backend/server.js', 'app.js', 'config.js']), JSON.stringify(fpaths));
    const pending = await fsvc.getPendingChangeFiles();
    check('subfolder: pending files exist on disk', pending.every((p) => fs.existsSync(path.join(front, p))), JSON.stringify(pending));
    const scan = await scanForSecrets(front, pending);
    check('subfolder: secret found at the right path', scan.findings.some((f) => f.filePath === 'config.js'), JSON.stringify(scan.findings.map((f) => f.filePath)));
    check('subfolder: secret not ignored', (await fsvc.filterNotIgnored(['config.js'])).length === 1);

    fs.unlinkSync(path.join(front, 'config.js'));
    const saved = await fsvc.saveMyWork('feat: both folders');
    fstatus = await fsvc.getStatus();
    check('subfolder: save commits the whole repo', saved.ok && fstatus.uncommittedCount === 0, saved.summary + ' left=' + fstatus.uncommittedCount);

    fs.unlinkSync(path.join(front, 'keep.js'));
    const tm = new TimeMachineService(front);
    const restore = (await tm.getCheckpoints()).find((c) => c.kind === 'restore-deleted-file');
    check('subfolder: deleted file offered', !!restore, String(restore?.target));
    if (restore) {
      await tm.executeCheckpoint(restore);
    }
    check('subfolder: deleted file restored', fs.existsSync(path.join(front, 'keep.js')));

    // A merge conflict on a file inside the subfolder is reported relative to it.
    git(mono, 'checkout', '-b', 'other');
    write(mono, 'frontend/app.js', 'theirs\n');
    git(mono, 'commit', '-am', 'theirs');
    git(mono, 'checkout', 'main');
    write(mono, 'frontend/app.js', 'mine\n');
    git(mono, 'commit', '-am', 'mine');
    try { git(mono, 'merge', 'other'); } catch { /* conflict expected */ }
    fstatus = await fsvc.getStatus();
    check('subfolder: conflict path relative', JSON.stringify(fstatus.conflictedFiles) === JSON.stringify(['app.js']), JSON.stringify(fstatus.conflictedFiles));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }

  console.log(`\n${failures === 0 ? 'ALL PASSED' : failures + ' FAILURE(S)'}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
