// Integration tests: run the real extension logic against real temporary Git repositories.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { GitService } from '../src/git/gitService';
import { TimeMachineService } from '../src/git/rollback';
import { parseConflictContent, applyConflictChoices } from '../src/conflicts/resolver';
import { buildMigrationPlan } from '../src/migrator/migrator';
import { createCleanSubmissionZip } from '../src/submission/packager';
import { installPreCommitGuard } from '../src/security/hookInstaller';
import { isEnvSecretFile, scanForSecrets } from '../src/security/secretGuard';
import { STRUCTURE_PRESETS } from '../src/structure/presets';

let failures = 0;
function check(name: string, cond: boolean, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`);
  if (!cond) failures++;
}
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ggtest-'));
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function gitTry(cwd: string, ...args: string[]): { ok: boolean; out: string } {
  try { return { ok: true, out: git(cwd, ...args) }; }
  catch (e: any) { return { ok: false, out: String(e.stderr || e.message) }; }
}

function write(dir: string, rel: string, content: string) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

async function main() {
  // ---------- setup remote + 2 clones ----------
  const remote = path.join(base, 'remote.git');
  git(base, 'init', '--bare', '-b', 'main', remote);
  const alice = path.join(base, 'alice');
  git(base, 'clone', remote, alice);
  git(alice, 'config', 'user.name', 'alice'); git(alice, 'config', 'user.email', 'a@x.com');
  git(alice, 'checkout', '-b', 'main');
  write(alice, 'a.txt', 'one\n');
  git(alice, 'add', '.'); git(alice, 'commit', '-m', 'init'); git(alice, 'push', '-u', 'origin', 'main');

  const bob = path.join(base, 'bob');
  git(base, 'clone', remote, bob);
  git(bob, 'config', 'user.name', 'bob'); git(bob, 'config', 'user.email', 'b@x.com');

  // divergent: alice pushes, bob commits locally
  write(alice, 'alice.txt', 'hi\n'); git(alice, 'add', '.'); git(alice, 'commit', '-m', 'alice work'); git(alice, 'push');
  write(bob, 'bob.txt', 'hi\n'); git(bob, 'add', '.'); git(bob, 'commit', '-m', 'bob work');
  // untracked file must not block pull anymore
  write(bob, 'scratch-notes.txt', 'temp\n');

  const bobSvc = new GitService(bob);
  const pull = await bobSvc.getLatestUpdates();
  check('Bug3: pull works on divergent branches', pull.ok, pull.summary);
  check('Bug3: untracked file did not block pull', !pull.summary.includes('unsaved'));
  check('Bug3: alice.txt arrived', fs.existsSync(path.join(bob, 'alice.txt')));
  fs.unlinkSync(path.join(bob, 'scratch-notes.txt'));

  // ---------- Bug1: undo-pull only when pull is the latest action ----------
  const tm = new TimeMachineService(bob);
  let cps = await tm.getCheckpoints();
  check('Bug1: undo-pull offered right after pull', cps.some((c) => c.kind === 'undo-pull'));
  write(bob, 'later.txt', 'later\n'); git(bob, 'add', '.'); git(bob, 'commit', '-m', 'later work');
  cps = await tm.getCheckpoints();
  check('Bug1: undo-pull NOT offered after a later commit', !cps.some((c) => c.kind === 'undo-pull'));

  // revert of merge commit works
  const mergeHash = git(bob, 'rev-parse', 'HEAD~1');
  const parents = git(bob, 'rev-list', '--parents', '-n', '1', mergeHash).split(' ').length;
  check('setup: HEAD~1 is merge commit', parents === 3);
  const msg = await tm.executeCheckpoint({ id: 'x', kind: 'revert-pushed', title: '', subtitle: '', detail: '', target: mergeHash, isSafeNonDestructive: true });
  check('merge commit revert works (-m 1)', msg.includes('safe undo'), msg);
  check('later.txt kept after revert', fs.existsSync(path.join(bob, 'later.txt')));
  git(bob, 'push');

  // ---------- Bug2: share from main ----------
  git(alice, 'pull', '--no-rebase');
  // existing stale feature branch for alice, not ancestor of HEAD
  git(alice, 'checkout', '-b', 'feature/alice-login');
  write(alice, 'old.txt', 'old\n'); git(alice, 'add', '.'); git(alice, 'commit', '-m', 'old branch work');
  git(alice, 'checkout', 'main');
  write(alice, 'login.txt', 'new login\n'); git(alice, 'add', '.'); git(alice, 'commit', '-m', 'new login work on main');
  const newWork = git(alice, 'rev-parse', 'HEAD');
  const aliceSvc = new GitService(alice);
  const share = await aliceSvc.shareWithTeam('login');
  check('Bug2: share ok', share.ok, share.summary);
  check('Bug2: uses fresh name when old branch diverged', share.branchName === 'feature/alice-login-2', share.branchName);
  const remoteHas = gitTry(alice, 'merge-base', '--is-ancestor', newWork, `origin/${share.branchName}`).ok;
  check('Bug2: new commit is on pushed branch', remoteHas);
  check('Bug2: local main reset to origin/main', git(alice, 'rev-parse', 'main') === git(alice, 'rev-parse', 'origin/main'));
  check('Bug2: old branch untouched', git(alice, 'log', '-1', '--format=%s', 'feature/alice-login') === 'old branch work');

  // fast-forwardable existing branch is reused
  git(alice, 'checkout', 'main');
  git(alice, 'branch', 'feature/alice-nav');
  write(alice, 'nav.txt', 'nav\n'); git(alice, 'add', '.'); git(alice, 'commit', '-m', 'nav work');
  const navWork = git(alice, 'rev-parse', 'HEAD');
  const share2 = await aliceSvc.shareWithTeam('nav');
  check('Bug2: reuses fast-forwardable branch', share2.ok && share2.branchName === 'feature/alice-nav', share2.branchName + ' ' + share2.summary);
  check('Bug2: reused branch contains new commit', git(alice, 'rev-parse', 'feature/alice-nav') === navWork);

  // pull on branch that is not on remote yet -> friendly message
  git(alice, 'checkout', '-b', 'feature/alice-unpushed');
  const pull2 = await aliceSvc.getLatestUpdates();
  check('pull on unpushed branch gives friendly message', !pull2.ok && pull2.summary.includes('does not exist on'), pull2.summary);

  // ---------- Bug5: diff3 + CRLF ----------
  const raw = 'top\r\n<<<<<<< HEAD\r\nmine\r\n||||||| base\r\noriginal\r\n=======\r\ntheirs\r\n>>>>>>> feature\r\nbottom\r\n';
  const parsed = parseConflictContent('f.txt', 'f.txt', raw);
  check('Bug5: diff3 parsed as 1 block', parsed.blocks.length === 1);
  const outMine = applyConflictChoices(parsed, { 0: 'mine' });
  check('Bug5: mine excludes base section', outMine === 'top\r\nmine\r\nbottom\r\n', JSON.stringify(outMine));
  check('Bug5: both = mine+theirs, CRLF kept', applyConflictChoices(parsed, { 0: 'both' }) === 'top\r\nmine\r\ntheirs\r\nbottom\r\n');
  const emptySide = parseConflictContent('g', 'g', 'a\n<<<<<<< HEAD\n=======\nx\n>>>>>>> b\nz\n');
  check('empty side adds no blank line', applyConflictChoices(emptySide, { 0: 'mine' }) === 'a\nz\n', JSON.stringify(applyConflictChoices(emptySide, { 0: 'mine' })));

  // ---------- Bug6: migrator ----------
  const ws = path.join(base, 'ws');
  const bp = { ...STRUCTURE_PRESETS['mvc'] };
  const ctrlDir = bp.directories[0].path; // src/controllers
  write(ws, `${ctrlDir}/admin/userController.js`, 'x');
  write(ws, 'package.json', '{}');
  write(ws, '.vscode/settings.json', '{}');
  write(ws, 'misc/controllers/admin/orderController.js', 'y');
  const planInPlace = await buildMigrationPlan(ws, ws, bp as any);
  check('Bug6: in-place files not touched', !planInPlace.some((p) => p.sourceRelPath.endsWith('admin/userController.js')), JSON.stringify(planInPlace.map(p=>p.sourceRelPath)));
  check('Bug6: root config + .vscode not moved', !planInPlace.some((p) => p.sourceRelPath === 'package.json' || p.sourceRelPath.startsWith('.vscode')));
  const moved = planInPlace.find((p) => p.sourceRelPath.endsWith('orderController.js'));
  check('Bug6: subfolders preserved', moved?.safeTargetRelPath === `${ctrlDir}/admin/orderController.js`, moved?.safeTargetRelPath);

  // ---------- zip respects .gitignore ----------
  const zp = path.join(base, 'zipws');
  fs.mkdirSync(zp);
  git(zp, 'init', '-b', 'main');
  write(zp, '.gitignore', 'venv/\nsecrets.json\n');
  write(zp, 'app.py', 'print(1)\n');
  write(zp, 'venv/lib/x.py', 'junk');
  write(zp, 'secrets.json', '{"k":1}');
  write(zp, '.env', 'A=1');
  const zipOut = path.join(base, 'out.zip');
  const n = await createCleanSubmissionZip(zp, zipOut);
  // Use Windows' own bsdtar: under Git Bash, GNU tar comes first on PATH and reads "C:" as a host.
  const winTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const listing = (
    process.platform === 'win32'
      ? execFileSync(winTar, ['-tf', zipOut], { encoding: 'utf8' })
      : execFileSync('unzip', ['-Z1', zipOut], { encoding: 'utf8' })
  ).split(/\r?\n/).filter(Boolean).sort();
  check('zip honors .gitignore and skips .env', JSON.stringify(listing) === JSON.stringify(['.gitignore', 'app.py']), JSON.stringify(listing) + ' n=' + n);
  const ex = path.join(base, 'unz'); fs.mkdirSync(ex);
  if (process.platform === 'win32') {
    execFileSync(winTar, ['-xf', zipOut, '-C', ex]);
  } else {
    execFileSync('unzip', ['-q', zipOut, '-d', ex]);
  }
  check('zip extracts with correct content', fs.readFileSync(path.join(ex, 'app.py'), 'utf8') === 'print(1)\n');
  const year = fs.statSync(path.join(ex, 'app.py')).mtime.getFullYear();
  check('zip stores real file dates', year >= 2024, String(year));

  // The same project opened through a second name for its folder (macOS /var -> /private/var,
  // Windows 8.3 short names, symlinked or junctioned folders) must still follow .gitignore.
  const alias = path.join(base, 'zipws-alias');
  fs.symlinkSync(zp, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const aliasOut = path.join(base, 'alias.zip');
  await createCleanSubmissionZip(alias, aliasOut);
  const aliasListing = (
    process.platform === 'win32'
      ? execFileSync(winTar, ['-tf', aliasOut], { encoding: 'utf8' })
      : execFileSync('unzip', ['-Z1', aliasOut], { encoding: 'utf8' })
  ).split(/\r?\n/).filter(Boolean).sort();
  check('zip via a symlinked/aliased folder still honors .gitignore', JSON.stringify(aliasListing) === JSON.stringify(['.gitignore', 'app.py']), JSON.stringify(aliasListing));

  // ---------- commit guard hook ----------
  const hk = path.join(base, 'hook');
  fs.mkdirSync(hk);
  git(hk, 'init', '-b', 'main'); git(hk, 'config', 'user.name', 'h'); git(hk, 'config', 'user.email', 'h@x.com');
  check('hook installs', (await installPreCommitGuard(hk)) === 'installed');
  check('hook re-install is idempotent', (await installPreCommitGuard(hk)) === 'already-installed');
  write(hk, 'ok.js', 'const task = "task-management-dashboard-component-list";\n');
  git(hk, 'add', '.');
  check('hook allows normal commit (no false positive on task-...)', gitTry(hk, 'commit', '-m', 'ok').ok);
  write(hk, '.env', 'SECRET=1\n'); git(hk, 'add', '-f', '.env');
  const envTry = gitTry(hk, 'commit', '-m', 'env');
  check('hook blocks .env commit', !envTry.ok && envTry.out.includes('environment file'), envTry.out.slice(0, 120));
  git(hk, 'rm', '--cached', '-q', '.env');
  write(hk, 'cfg.js', 'const k = "AKIA' + 'ABCDEFGHIJKLMNOP";\n'); git(hk, 'add', 'cfg.js');
  const keyTry = gitTry(hk, 'commit', '-m', 'key');
  check('hook blocks AWS key commit', !keyTry.ok && keyTry.out.includes('look like API keys'), keyTry.out.slice(0, 120));
  write(hk, 'cfg.js', 'const k = process.env.AWS_KEY;\n'); git(hk, 'add', 'cfg.js');
  write(hk, '.env.example', 'A=\n'); git(hk, 'add', '.env.example');
  check('hook allows .env.example + clean code', gitTry(hk, 'commit', '-m', 'clean').ok);

  // ---------- secret guard helpers ----------
  check('isEnvSecretFile', isEnvSecretFile('.env') && isEnvSecretFile('a/.env.local') && !isEnvSecretFile('.env.local.example') && !isEnvSecretFile('.env.sample'));
  write(hk, 'k.pem', '-----BEGIN ENCRYPTED PRIVATE KEY-----\nabc\n');
  const sc = await scanForSecrets(hk, ['k.pem']);
  check('scanner detects ENCRYPTED PRIVATE KEY', sc.findings.some((f) => f.ruleId === 'private-key'));

  console.log(`\n${failures === 0 ? 'ALL PASSED' : failures + ' FAILURE(S)'}`);
  fs.rmSync(base, { recursive: true, force: true });
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
