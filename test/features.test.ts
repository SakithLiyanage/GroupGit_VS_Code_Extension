// Beginner features: suggested commit messages, the big/junk file guard, saving only some files,
// Get Latest that keeps unsaved edits, tidying up after a merge, the branch picker and the Time
// Machine (pushed vs local saves, throwing away and bringing back unsaved edits). Git
// behaviour runs against real temporary repositories with a local bare "GitHub".
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { suggestCommitMessage } from '../src/git/commitSuggest';
import { GitService, quietGitEnv, setProtectedBranches } from '../src/git/gitService';
import { findProblemFiles, isCoveredBy } from '../src/security/fileGuard';
import { TimeMachineService } from '../src/git/rollback';
import { describeDeadline, parseDeadline } from '../src/deadline';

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
function read(dir: string, rel: string): string {
  return fs.readFileSync(path.join(dir, rel), 'utf8').replace(/\r\n/g, '\n');
}
function clone(base: string, remote: string, name: string, user: string): string {
  const dir = path.join(base, name);
  git(base, 'clone', remote, dir);
  git(dir, 'config', 'user.name', user);
  git(dir, 'config', 'user.email', `${user.toLowerCase()}@example.com`);
  git(dir, 'config', 'core.autocrlf', 'false');
  return dir;
}

async function main() {
  // ---------- Suggested commit messages ----------
  const s1 = suggestCommitMessage([{ path: 'src/views/login.html', kind: 'untracked' }]);
  check('new file -> feat: add login', s1.type === 'feat' && s1.description === 'add login', JSON.stringify(s1));
  const s2 = suggestCommitMessage([{ path: 'README.md', kind: 'modified' }, { path: 'docs/setup.md', kind: 'modified' }]);
  check('docs only -> docs', s2.type === 'docs' && s2.description === 'update README and setup', JSON.stringify(s2));
  const s3 = suggestCommitMessage([{ path: 'public/css/site.css', kind: 'modified' }]);
  check('css only -> style', s3.type === 'style', JSON.stringify(s3));
  const s4 = suggestCommitMessage([{ path: 'test/auth.test.js', kind: 'modified' }]);
  check('tests only -> test', s4.type === 'test', JSON.stringify(s4));
  const s5 = suggestCommitMessage([{ path: 'package.json', kind: 'modified' }, { path: '.gitignore', kind: 'modified' }]);
  check('config only -> chore', s5.type === 'chore', JSON.stringify(s5));
  const s6 = suggestCommitMessage([{ path: 'src/a.js', kind: 'modified' }]);
  check('edited code -> fix: update a', s6.type === 'fix' && s6.description === 'update a', JSON.stringify(s6));
  const s7 = suggestCommitMessage([{ path: 'old.js', kind: 'deleted' }]);
  check('deleted -> remove', s7.description === 'remove old', JSON.stringify(s7));
  const many = suggestCommitMessage(['a', 'b', 'c', 'd', 'e'].map((n) => ({ path: `src/${n}.js`, kind: 'modified' as const })));
  check('many files are summarised', many.description === 'update a, b and 3 more files', many.description);
  check('suggestion always fits the 100 character limit', suggestCommitMessage(Array.from({ length: 40 }, (_, i) => ({ path: `src/a-very-long-file-name-number-${i}.js`, kind: 'modified' as const }))).description.length <= 90);

  // ---------- Submission deadline ----------
  const now = new Date(2027, 0, 10, 12, 0); // Sun 10 Jan 2027, noon (local time)
  check('deadline: date only means end of that day', parseDeadline('2027-01-15')?.date.getHours() === 23);
  check('deadline: date and time', parseDeadline('2027-01-15 17:30')?.date.getMinutes() === 30 && !!parseDeadline('2027-01-15T17:30'));
  check('deadline: impossible dates rejected', !parseDeadline('2027-02-30') && !parseDeadline('2027-01-15 25:00') && !parseDeadline('15/01/2027') && !parseDeadline('soon'));
  check('deadline: empty = none', describeDeadline('', now) === undefined && describeDeadline(undefined, now) === undefined && describeDeadline('nope', now) === undefined);
  const far = describeDeadline('2027-01-25', now);
  check('deadline: far away is calm', far?.label === 'Due in 16 days' && far.tone === 'info', JSON.stringify(far));
  const soon = describeDeadline('2027-01-12', now);
  check('deadline: 3 days or less warns', soon?.label === 'Due in 3 days' && soon.tone === 'warn', JSON.stringify(soon));
  const today = describeDeadline('2027-01-10 17:00', now);
  check('deadline: same day counts hours', today?.label === 'Due in 5 hours' && today.tone === 'danger', JSON.stringify(today));
  check('deadline: last hour', describeDeadline('2027-01-10 12:30', now)?.label === 'Due in under an hour');
  const late = describeDeadline('2027-01-08', now);
  check('deadline: overdue by days', late?.overdue === true && late.label === 'Overdue by 1 day' && late.tone === 'danger', JSON.stringify(late));
  check('deadline: overdue by hours', describeDeadline('2027-01-10 09:00', now)?.label === 'Overdue by 3 hours');
  check('deadline: singular day', describeDeadline('2027-01-11', now)?.label === 'Due in 2 days' && describeDeadline('2027-01-11 11:00', now)?.label === 'Due in 23 hours');

  // ---------- Quiet background environment ----------
  const saved = { EDITOR: process.env.EDITOR, GIT_ASKPASS: process.env.GIT_ASKPASS };
  process.env.EDITOR = 'vim';
  process.env.GIT_ASKPASS = '/x/askpass';
  const env = quietGitEnv();
  check('background git never prompts', env.GIT_TERMINAL_PROMPT === '0');
  check('background git drops variables simple-git refuses', !('EDITOR' in env) && !('GIT_ASKPASS' in env) && 'PATH' in env === ('PATH' in process.env));
  process.env.EDITOR = saved.EDITOR;
  process.env.GIT_ASKPASS = saved.GIT_ASKPASS;
  if (saved.EDITOR === undefined) delete process.env.EDITOR;
  if (saved.GIT_ASKPASS === undefined) delete process.env.GIT_ASKPASS;

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ggfeat-'));
  try {
    // ---------- File guard ----------
    const fg = path.join(base, 'fg');
    write(fg, 'src/app.js', 'ok\n');
    write(fg, 'node_modules/left-pad/index.js', 'x\n');
    write(fg, '.DS_Store', 'x');
    fs.mkdirSync(path.join(fg, 'media'), { recursive: true });
    const bigPath = path.join(fg, 'media', 'demo.mp4');
    fs.writeFileSync(bigPath, '');
    fs.truncateSync(bigPath, 30 * 1024 * 1024); // sparse: fast to create
    const hugePath = path.join(fg, 'media', 'raw.mov');
    fs.writeFileSync(hugePath, '');
    fs.truncateSync(hugePath, 101 * 1024 * 1024);
    const problems = await findProblemFiles(fg, ['src/app.js', 'node_modules/', 'node_modules/left-pad/index.js', '.DS_Store', 'media/demo.mp4', 'media/raw.mov', '../outside/x.bin']);
    const kinds = problems.map((p) => `${p.kind}:${p.ignoreEntry}`).sort();
    check(
      'file guard finds junk, large and too-big files once each',
      JSON.stringify(kinds) === JSON.stringify(['junk:.DS_Store', 'junk:node_modules/', 'large:media/demo.mp4', 'too-big:media/raw.mov']),
      JSON.stringify(kinds)
    );
    check('normal source files pass the file guard', !problems.some((p) => p.path === 'src/app.js'));
    check('covered: anything inside node_modules', isCoveredBy('node_modules/a/b.js', problems) && isCoveredBy('pkg/node_modules/x.js', problems));
    check('not covered: normal files', !isCoveredBy('src/app.js', problems) && !isCoveredBy('src/node_modules_info.md', problems));

    // ---------- Repositories: "GitHub" (bare), Alice and Bob ----------
    const remote = path.join(base, 'remote.git');
    git(base, 'init', '--bare', '-b', 'main', remote);
    const alice = clone(base, remote, 'alice', 'Alice');
    git(alice, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    write(alice, 'a.txt', 'line1\nline2\n');
    write(alice, 'b.txt', 'b\n');
    write(alice, 'old-name.txt', 'rename me\n');
    git(alice, 'add', '.');
    git(alice, 'commit', '-m', 'feat: first');
    git(alice, 'push', '-u', 'origin', 'main');
    const bob = clone(base, remote, 'bob', 'Bob');
    const aliceGit = new GitService(alice);

    // ---------- Before/after content ----------
    write(alice, 'a.txt', 'line1 changed\nline2\n');
    const head = await aliceGit.getHeadContent('a.txt');
    check('diff view gets the last saved version, final newline included', head === 'line1\nline2\n', JSON.stringify(head));
    // With Windows-style checkouts the saved version uses the same CRLF endings as the file on disk.
    git(alice, 'config', 'core.autocrlf', 'true');
    const crlf = await aliceGit.getHeadContent('a.txt');
    git(alice, 'config', 'core.autocrlf', 'false');
    check('saved version follows the checkout\'s line endings', crlf === 'line1\r\nline2\r\n', JSON.stringify(crlf));
    check('missing files have no saved version', (await aliceGit.getHeadContent('nope/missing.txt')) === undefined);
    write(alice, 'brand-new.txt', 'new\n');
    check('new files have no saved version', (await aliceGit.getHeadContent('brand-new.txt')) === undefined);

    // ---------- Save only some files ----------
    write(alice, 'b.txt', 'b changed\n');
    const partial = await aliceGit.saveMyWork('fix: update a', ['a.txt']);
    check('partial save succeeds', partial.ok, partial.summary);
    const committed = git(alice, 'show', '--name-only', '--format=', 'HEAD').split(/\r?\n/).filter(Boolean);
    check('partial save commits only the chosen file', JSON.stringify(committed) === JSON.stringify(['a.txt']), JSON.stringify(committed));
    const left = (await aliceGit.getStatus()).changedFiles.map((f) => f.path).sort();
    check('unchosen files stay unsaved', JSON.stringify(left) === JSON.stringify(['b.txt', 'brand-new.txt']), JSON.stringify(left));
    git(alice, 'add', '-A');
    git(alice, 'commit', '-m', 'chore: rest');

    // Rename: the old path travels with the new one.
    git(alice, 'mv', 'old-name.txt', 'new-name.txt');
    const renamed = (await aliceGit.getStatus()).changedFiles.find((f) => f.kind === 'renamed');
    check('renamed files remember their old path', renamed?.path === 'new-name.txt' && renamed?.from === 'old-name.txt', JSON.stringify(renamed));
    const renameSave = await aliceGit.saveMyWork('refactor: move file', ['new-name.txt', 'old-name.txt']);
    check('saving a rename leaves nothing behind', renameSave.ok && (await aliceGit.getStatus()).uncommittedCount === 0, renameSave.summary);
    git(alice, 'push');

    // ---------- Get Latest while keeping unsaved edits ----------
    git(bob, 'pull');
    write(bob, 'c.txt', 'from bob\n');
    git(bob, 'add', '.');
    git(bob, 'commit', '-m', 'feat: c');
    git(bob, 'push');

    write(alice, 'b.txt', 'alice unsaved edit\n');
    const blocked = await aliceGit.getLatestUpdates();
    check('plain Get Latest still refuses with unsaved edits', !blocked.ok && /unsaved/.test(blocked.summary), blocked.summary);
    const kept = await aliceGit.getLatestUpdates({ keepEdits: true });
    check('Get Latest can keep unsaved edits', kept.ok && /kept/.test(kept.summary), kept.summary);
    check('team file arrived', fs.existsSync(path.join(alice, 'c.txt')));
    check('unsaved edit is back', read(alice, 'b.txt') === 'alice unsaved edit\n');
    check('no stash left behind on success', git(alice, 'stash', 'list') === '');

    // Overlap between Alice's unsaved edit and Bob's pushed change.
    git(bob, 'pull');
    write(bob, 'b.txt', 'bob version\n');
    git(bob, 'commit', '-am', 'fix: b');
    git(bob, 'push');
    const overlap = await aliceGit.getLatestUpdates({ keepEdits: true });
    check('overlapping unsaved edit becomes a conflict to resolve', !overlap.ok && overlap.hasConflicts && overlap.conflictedFiles.includes('b.txt'), overlap.summary);
    check('a backup of the edits is kept in the stash', git(alice, 'stash', 'list') !== '');
    // Resolve by keeping Alice's version and clean up for the next scenario.
    write(alice, 'b.txt', 'alice unsaved edit\n');
    git(alice, 'add', 'b.txt');
    git(alice, 'reset', '-q');
    git(alice, 'stash', 'drop');
    git(alice, 'commit', '-qam', 'fix: keep my b');

    // Clash between Alice's SAVED commit and Bob's: nothing must change in her folder.
    git(bob, 'pull', '--no-rebase', '--no-edit');
    write(bob, 'a.txt', 'bob line1\nline2\n');
    git(bob, 'commit', '-am', 'fix: bob a');
    git(bob, 'push');
    write(alice, 'a.txt', 'alice saved line1\nline2\n');
    git(alice, 'commit', '-am', 'fix: alice a');
    write(alice, 'c.txt', 'alice unsaved c\n');
    const clash = await aliceGit.getLatestUpdates({ keepEdits: true });
    check('clash with saved work is reported without conflicts', !clash.ok && !clash.hasConflicts && /Save My Work/.test(clash.summary), clash.summary);
    check('merge was undone', !fs.existsSync(path.join(alice, '.git', 'MERGE_HEAD')));
    check('unsaved edit restored after the undone merge', read(alice, 'c.txt') === 'alice unsaved c\n');
    check('saved work untouched', read(alice, 'a.txt') === 'alice saved line1\nline2\n');
    // Bring Alice back in line with the team for the next scenario.
    git(alice, 'checkout', '--', 'c.txt');
    git(alice, 'reset', '-q', '--hard', 'origin/main');
    git(alice, 'pull', '-q');

    // ---------- Tidy up after a merge ----------
    git(alice, 'checkout', '-q', '-b', 'feature/alice-login');
    write(alice, 'login.txt', 'login\n');
    git(alice, 'add', '.');
    git(alice, 'commit', '-qm', 'feat: login');
    git(alice, 'push', '-q', '-u', 'origin', 'feature/alice-login');
    check('no tidy-up while the branch is on GitHub', (await aliceGit.getMergedBranchInfo(await aliceGit.getStatus())) === undefined);

    git(bob, 'fetch', '-q');
    git(bob, 'checkout', '-q', 'main');
    git(bob, 'pull', '-q', '--no-rebase', '--no-edit');
    git(bob, 'merge', '-q', '--no-edit', 'origin/feature/alice-login');
    git(bob, 'push', '-q');
    git(bob, 'push', '-q', 'origin', '--delete', 'feature/alice-login');

    await aliceGit.fetchQuietly();
    const info = await aliceGit.getMergedBranchInfo(await aliceGit.getStatus());
    check('merged + deleted branch is detected', info?.branch === 'feature/alice-login' && info?.base === 'main', JSON.stringify(info));
    const tidy = await aliceGit.cleanupMergedBranch(info!);
    check('tidy up succeeds and deletes the branch', tidy.ok && tidy.deleted, tidy.summary);
    check('back on main with the merged work', (await aliceGit.getStatus()).currentBranch === 'main' && fs.existsSync(path.join(alice, 'login.txt')));
    check('finished branch removed', !git(alice, 'branch', '--list', 'feature/alice-login'));

    // A branch GitHub "squashed": Git cannot prove it merged, so it is kept unless forced.
    git(alice, 'checkout', '-q', '-b', 'feature/alice-squash');
    write(alice, 'squash.txt', 'x\n');
    git(alice, 'add', '.');
    git(alice, 'commit', '-qm', 'feat: squash');
    git(alice, 'push', '-q', '-u', 'origin', 'feature/alice-squash');
    git(bob, 'push', '-q', 'origin', '--delete', 'feature/alice-squash');
    await aliceGit.fetchQuietly();
    const sq = await aliceGit.getMergedBranchInfo(await aliceGit.getStatus());
    const keptBranch = await aliceGit.cleanupMergedBranch(sq!);
    check('unproven merge keeps the branch', keptBranch.ok && !keptBranch.deleted && !!git(alice, 'branch', '--list', 'feature/alice-squash'), keptBranch.summary);
    const forced = await aliceGit.cleanupMergedBranch(sq!, true);
    check('forced tidy up deletes it', forced.ok && forced.deleted && !git(alice, 'branch', '--list', 'feature/alice-squash'), forced.summary);

    // ---------- Branch picker ----------
    git(bob, 'checkout', '-q', '-b', 'feature/bob-nav');
    git(bob, 'push', '-q', '-u', 'origin', 'feature/bob-nav');
    await aliceGit.fetchQuietly();
    const list = await aliceGit.listBranches();
    check('branch list shows teammates\' remote branches', list.remoteOnly.includes('feature/bob-nav') && !list.remoteOnly.includes('main'), JSON.stringify(list));
    await aliceGit.switchBranch('feature/bob-nav', list.remoteName);
    const onBob = await aliceGit.getStatus();
    check('switching to a remote branch tracks it', onBob.currentBranch === 'feature/bob-nav' && onBob.tracking === 'origin/feature/bob-nav', JSON.stringify(onBob.tracking));
    await aliceGit.createBranch('feature/alice-next');
    check('new branch created and checked out', (await aliceGit.getStatus()).currentBranch === 'feature/alice-next');

    // ---------- Protected branches setting ----------
    git(alice, 'checkout', '-q', '-b', 'develop');
    check('develop is not protected by default', !(await aliceGit.getStatus()).isOnProtectedBranch);
    setProtectedBranches(['develop', 'main']);
    check('setting makes develop protected', (await aliceGit.getStatus()).isOnProtectedBranch);
    setProtectedBranches([]);
    git(alice, 'checkout', '-q', 'main');
    check('empty setting falls back to the defaults', (await aliceGit.getStatus()).isOnProtectedBranch);

    // ---------- Time Machine: pushed vs local saves ----------
    git(alice, 'reset', '-q', '--hard', 'origin/main');
    git(alice, 'checkout', '-q', '-b', 'feature/alice-fresh');
    const tm = new TimeMachineService(alice);
    let cps = await tm.getCheckpoints();
    check(
      'never-pushed branch: a save already on GitHub is not offered as "undo local save"',
      !cps.some((c) => c.kind === 'soft-reset-local') && cps.some((c) => c.kind === 'revert-pushed'),
      cps.map((c) => c.kind).join(',')
    );
    write(alice, 'fresh.txt', 'fresh\n');
    git(alice, 'add', '.');
    git(alice, 'commit', '-qm', 'feat: fresh');
    cps = await tm.getCheckpoints();
    const soft = cps.find((c) => c.kind === 'soft-reset-local');
    check('never-pushed branch: the new local save can be undone', !!soft && soft.title.includes('feat: fresh'), soft?.title);

    // ---------- Time Machine: throw away / bring back unsaved edits ----------
    const savedA = read(alice, 'a.txt');
    write(alice, 'a.txt', 'oops, broke it\n');
    write(alice, 'scratch.txt', 'new untracked file\n');
    cps = await tm.getCheckpoints();
    const discard = cps.find((c) => c.kind === 'discard-file-edits' && c.target === 'a.txt');
    check('edited file can be thrown away', !!discard, cps.map((c) => c.id).join(','));
    check('new (untracked) files are not offered for throwing away', !cps.some((c) => c.kind === 'discard-file-edits' && c.target === 'scratch.txt'));
    const discardMsg = await tm.executeCheckpoint(discard!);
    check('throw away puts the file back to its last save', read(alice, 'a.txt') === savedA, discardMsg);
    check('throw away leaves other files alone', read(alice, 'scratch.txt') === 'new untracked file\n');
    check('thrown-away edits are kept as a backup', git(alice, 'stash', 'list').includes('groupgit-backup: a.txt'));
    cps = await tm.getCheckpoints();
    const restore = cps.find((c) => c.kind === 'restore-discarded-edits');
    check('Time Machine offers to bring the edits back', !!restore && restore.title.endsWith('a.txt'), restore?.title);

    write(alice, 'a.txt', 'another edit\n');
    let refused = '';
    try {
      await tm.executeCheckpoint(restore!);
    } catch (err) {
      refused = String(err);
    }
    check('bring back refuses to overwrite newer unsaved edits', /new unsaved edits/.test(refused), refused);
    check('the backup survives a refused bring back', git(alice, 'stash', 'list').includes('groupgit-backup: a.txt'));
    git(alice, 'checkout', '--', 'a.txt');

    const restoreMsg = await tm.executeCheckpoint(restore!);
    check('bring back restores the edits', read(alice, 'a.txt') === 'oops, broke it\n', restoreMsg);
    check('the backup is removed once restored', git(alice, 'stash', 'list') === '');
    let gone = '';
    try {
      await tm.executeCheckpoint(restore!);
    } catch (err) {
      gone = String(err);
    }
    check('a used backup cannot be applied twice', /no longer exists/.test(gone), gone);

    // From a subfolder of the repository the root-relative path still works.
    write(alice, 'sub/inner.txt', 'v1\n');
    git(alice, 'add', '.');
    git(alice, 'commit', '-qm', 'chore: sub');
    write(alice, 'sub/inner.txt', 'v2\n');
    const subTm = new TimeMachineService(path.join(alice, 'sub'));
    const subDiscard = (await subTm.getCheckpoints()).find((c) => c.kind === 'discard-file-edits' && c.target === 'sub/inner.txt');
    check('subfolder: edited file offered', !!subDiscard);
    await subTm.executeCheckpoint(subDiscard!);
    check('subfolder: edits thrown away', read(alice, 'sub/inner.txt') === 'v1\n');

    // ---------- Who is working on what + "a teammate changed files you are editing" ----------
    // Alice still has an unsaved edit to a.txt (brought back above) and an unpushed save (fresh.txt).
    git(bob, 'fetch', '-q');
    git(bob, 'checkout', '-q', '-b', 'feature/bob-a', 'origin/main');
    write(bob, 'a.txt', 'bob rewrote line1\nline2\n');
    write(bob, 'fresh.txt', 'bob also made fresh\n');
    git(bob, 'add', '.');
    git(bob, 'commit', '-qm', 'fix: bob a');
    git(bob, 'push', '-q', '-u', 'origin', 'feature/bob-a');
    // A branch nobody touched for two months is not "being worked on".
    git(bob, 'checkout', '-q', '-b', 'feature/bob-old', 'origin/main');
    write(bob, 'a.txt', 'ancient\n');
    execFileSync('git', ['commit', '-qam', 'old work'], {
      cwd: bob,
      env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T10:00:00', GIT_AUTHOR_DATE: '2020-01-01T10:00:00' },
    });
    git(bob, 'push', '-q', '-u', 'origin', 'feature/bob-old');

    await aliceGit.fetchQuietly();
    let st = await aliceGit.getStatus();
    const team = await aliceGit.getTeamBranches(st);
    const bobA = team.find((b) => b.branch === 'feature/bob-a');
    check('team branches list a teammate\'s active branch', bobA?.author === 'Bob' && /ago/.test(bobA.relativeDate), JSON.stringify(team.map((b) => b.branch)));
    check('team branches skip long-inactive branches', !team.some((b) => b.branch === 'feature/bob-old'));
    check('team branches skip origin/HEAD', !team.some((b) => b.branch === 'HEAD' || b.branch === ''));
    check('team branches are newest first', team[0]?.branch === 'feature/bob-a', team[0]?.branch);

    const overlaps = await aliceGit.getTeammateOverlaps(st, team);
    const ov = overlaps.find((o) => o.branch === 'feature/bob-a');
    check('overlap: unsaved edit + teammate change on the same file', !!ov && ov.files.includes('a.txt') && ov.author === 'Bob', JSON.stringify(overlaps));
    check('overlap: unpushed save + teammate change on the same file', !!ov && ov.files.includes('fresh.txt'), JSON.stringify(ov?.files));
    check('overlap: branches that changed nothing of yours are silent', !overlaps.some((o) => o.branch === 'feature/bob-nav'));
    check('overlap: files only one side changed are not listed', !ov?.files.includes('b.txt'));

    const subGit = new GitService(path.join(alice, 'sub'));
    const subOv = await subGit.getTeammateOverlaps(await subGit.getStatus(), team);
    check('overlap: paths are relative to an opened subfolder', !!subOv.find((o) => o.files.includes('../a.txt')), JSON.stringify(subOv));

    // Once Bob's work is merged into Alice's branch, it no longer counts as an overlap.
    git(alice, 'stash', '-q');
    git(alice, 'merge', '-q', '-X', 'ours', '--no-edit', 'origin/feature/bob-a');
    git(alice, 'stash', 'pop', '-q');
    st = await aliceGit.getStatus();
    const afterMerge = await aliceGit.getTeammateOverlaps(st, await aliceGit.getTeamBranches(st));
    check('overlap: merged-in branches report nothing', !afterMerge.some((o) => o.branch === 'feature/bob-a'), JSON.stringify(afterMerge));

    git(alice, 'push', '-q', '-u', 'origin', 'feature/alice-fresh');
    st = await aliceGit.getStatus();
    check('your own pushed branch is marked as yours', !!(await aliceGit.getTeamBranches(st)).find((b) => b.branch === 'feature/alice-fresh' && b.isYours));
    check('repo-relative path from a subfolder', (await subGit.toRepoRelative('inner.txt')) === 'sub/inner.txt');

    // Nothing changed locally: no overlap work at all.
    git(alice, 'checkout', '-q', '--', '.');
    git(alice, 'clean', '-qfd');
    st = await aliceGit.getStatus();
    check('overlap: nothing to compare when you have no changes', (await aliceGit.getTeammateOverlaps(st, await aliceGit.getTeamBranches(st))).length === 0);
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
