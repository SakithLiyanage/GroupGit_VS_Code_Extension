// Webview checks: every generated inline script must be valid JavaScript (template-literal escaping
// mistakes break the whole panel), and the sidebar must render every kind of project state.
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import { buildResolverHtml, parseConflictContent } from '../src/conflicts/resolver';
import { buildMigratorHtml } from '../src/migrator/migrator';
import { SidebarState } from '../src/types';

let failures = 0;
function check(name: string, cond: boolean, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`);
  if (!cond) failures++;
}

function inlineScripts(html: string): string[] {
  return Array.from(html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g), (m) => m[1]);
}
function parses(code: string): string {
  try {
    new vm.Script(code);
    return '';
  } catch (err) {
    return String(err);
  }
}

const fakeWebview = { cspSource: 'vscode-resource:' } as never;
const projectRoot = fs.existsSync(path.join(process.cwd(), 'package.json')) ? process.cwd() : path.join(__dirname, '..');

// ---------- Conflict resolver ----------
const conflict = [
  'top',
  '<<<<<<< HEAD',
  'const title = "mine </script> \u2028";',
  '=======',
  "const title = 'theirs';",
  '>>>>>>> feature/bob',
  'middle',
  '<<<<<<< HEAD',
  '=======',
  'only theirs',
  '>>>>>>> feature/bob',
].join('\n');
const parsed = parseConflictContent('src/app.js', '/x/src/app.js', conflict);
const resolverHtml = buildResolverHtml(fakeWebview, parsed);
const resolverScripts = inlineScripts(resolverHtml);
check('resolver has one inline script', resolverScripts.length === 1);
const resolverErr = parses(resolverScripts[0] ?? '');
check('resolver script is valid JS', resolverErr === '', resolverErr);
check('resolver script cannot be closed early by file content', !/<\/script>/i.test(resolverScripts[0] ?? ''));
check('resolver escapes file content in markup', resolverHtml.includes('mine &lt;/script&gt;'));
check('resolver shows empty side clearly', resolverHtml.includes('your side removed these lines'));

// ---------- Migrator ----------
const migratorHtml = buildMigratorHtml(fakeWebview, 'C:\\old "project"', [
  {
    sourceAbsPath: '/a/x.js',
    sourceRelPath: 'x<y>.js',
    targetAbsPath: '/b/src/x.js',
    safeTargetRelPath: 'src/x.js',
    hasCollision: true,
    reason: 'controller',
  } as never,
]);
const migErr = parses(inlineScripts(migratorHtml)[0] ?? '');
check('migrator script is valid JS', migErr === '', migErr);
check('migrator escapes paths', migratorHtml.includes('x&lt;y&gt;.js') && migratorHtml.includes('&quot;project&quot;'));

// ---------- Sidebar (media/sidebar.js) in a tiny fake DOM ----------
const sidebarJs = fs.readFileSync(path.join(projectRoot, 'media/sidebar.js'), 'utf8');
const sideErr = parses(sidebarJs);
check('sidebar.js is valid JS', sideErr === '', sideErr);

const posted: Array<Record<string, unknown>> = [];
let messageHandler: ((e: { data: unknown }) => void) | undefined;
const root = {
  innerHTML: '',
  querySelectorAll: () => [] as unknown[],
};
const sandbox = {
  acquireVsCodeApi: () => ({
    getState: () => undefined,
    setState: () => undefined,
    postMessage: (m: Record<string, unknown>) => posted.push(m),
  }),
  document: {
    getElementById: (id: string) => (id === 'root' ? root : null),
    addEventListener: () => undefined,
    body: { classList: { toggle: () => undefined } },
  },
  window: {
    addEventListener: (type: string, fn: (e: { data: unknown }) => void) => {
      if (type === 'message') messageHandler = fn;
    },
  },
};
vm.runInNewContext(sidebarJs, sandbox);
check('sidebar asks for a refresh on load', posted.some((m) => m.type === 'refresh'));

function baseState(): SidebarState {
  return {
    git: {
      hasWorkspace: true,
      workspaceName: 'team-project',
      isGitRepo: true,
      currentBranch: 'main',
      isDetachedHead: false,
      hasRemote: true,
      remoteName: 'origin',
      tracking: 'origin/main',
      uncommittedCount: 0,
      stagedCount: 0,
      untrackedCount: 0,
      conflictedFiles: [],
      changedFiles: [],
      behind: 0,
      ahead: 0,
      isOnProtectedBranch: true,
    },
    structure: { hasBlueprint: false, blueprintPath: '', missingDirectories: [], warnings: [], checkedFileCount: 0 },
    secrets: { findings: [], scannedFileCount: 12, hasCriticalOrHigh: false },
    contributions: { totalCommits: 3, members: [{ author: 'Alice <x>', commits: 3, topFolders: ['src'], lastCommitDate: '2026-12-01' }], staleBranches: [] },
    commitGuardInstalled: true,
    recentCommits: [{ hash: 'abc1234', message: 'feat: <b>nav</b>', author: 'Alice', relativeDate: '2 hours ago' }],
    remoteWebUrl: 'https://github.com/team/proj',
    teamBranches: [],
    overlaps: [],
    lastUpdated: '10:00:00',
  };
}

function renderWith(mutate: (s: SidebarState) => void): string {
  const s = baseState();
  mutate(s);
  messageHandler!({ data: { type: 'state', payload: s } });
  return root.innerHTML;
}

const scenarios: Array<[string, (s: SidebarState) => void, string]> = [
  ['all caught up', () => undefined, 'You are all caught up'],
  ['unsaved changes', (s) => { s.git.uncommittedCount = 2; s.git.changedFiles = [{ path: 'src/a.ts', kind: 'modified' }, { path: 'b.ts', kind: 'untracked' }]; }, 'Save 2 changed files'],
  ['behind team', (s) => { s.git.behind = 3; }, 'Your team pushed 3 new commits'],
  ['ahead', (s) => { s.git.ahead = 1; s.git.isOnProtectedBranch = false; s.git.currentBranch = 'feature/a'; }, 'Share 1 saved commit'],
  ['never pushed', (s) => { s.git.tracking = undefined; s.git.isOnProtectedBranch = false; s.git.currentBranch = 'feature/a'; }, 'Share this branch'],
  ['pr ready', (s) => { s.git.isOnProtectedBranch = false; s.git.currentBranch = 'feature/a'; s.pullRequestUrl = 'https://github.com/team/proj/compare/main...feature%2Fa'; }, 'Open a Pull Request'],
  ['conflicts', (s) => { s.git.conflictedFiles = ['a.js', 'b.js']; }, 'Resolve 2 merge conflicts'],
  ['secrets', (s) => { s.secrets.findings = [{ filePath: '.env', ruleId: 'env-file', message: 'env', snippet: '.env', severity: 'critical', isEnvFile: true }]; }, 'Fix 1 secret alert'],
  ['not a repo', (s) => { s.git.isGitRepo = false; s.recentCommits = []; }, 'Set up Git for this project'],
  ['git error', (s) => { s.git.isGitRepo = false; s.git.error = 'Git check failed: spawn git ENOENT'; }, 'Git problem'],
  ['blueprint warnings', (s) => { s.structure = { hasBlueprint: true, blueprintPath: '', presetName: 'mvc', missingDirectories: [], warnings: [{ filePath: 'x.js', reason: 'r', suggestedTarget: 'src/x.js', suggestedDescription: 'd' }], checkedFileCount: 4 }; }, 'Organize with Migrator'],
  ['blueprint error', (s) => { s.structure = { hasBlueprint: true, blueprintPath: '', missingDirectories: [], warnings: [], checkedFileCount: 0, error: 'bad json' }; }, 'Edit structure.json'],
];
for (const [name, mutate, expected] of scenarios) {
  let html = '';
  let err = '';
  try {
    html = renderWith(mutate);
  } catch (e) {
    err = String(e);
  }
  check(`sidebar renders: ${name}`, !err && html.includes(expected), err || (html.includes(expected) ? '' : `missing "${expected}"`));
}

const escaped = renderWith(() => undefined);
check('sidebar escapes commit messages', escaped.includes('feat: &lt;b&gt;nav&lt;/b&gt;') && !escaped.includes('<b>nav</b>'));
check('sidebar escapes author names', escaped.includes('Alice &lt;x&gt;'));
check('sidebar uses no inline style attributes (blocked by CSP)', !/\sstyle="/.test(escaped));

messageHandler!({ data: { type: 'busy', action: 'saveMyWork' } });
const busyHtml = renderWith((s) => { s.git.uncommittedCount = 1; });
check('busy state marks running button', /class="tile primary running" data-action="saveMyWork"/.test(busyHtml));
check('busy state disables other buttons', /data-action="undoLastAction" disabled/.test(busyHtml));
messageHandler!({ data: { type: 'busy', action: null } });
check('busy state shows a plain-English progress message', busyHtml.includes('Saving your work'));

const flowHtml = renderWith((s) => { s.git.uncommittedCount = 1; s.git.changedFiles = [{ path: 'a.ts', kind: 'modified' }]; });
check('workflow track highlights the current step', /class="step done"[^]*Get latest[^]*class="step active"[^]*Save[^]*class="step done"[^]*Share/.test(flowHtml));
check('beginner guide is shown for new projects', flowHtml.includes('New to Git? Quick guide') && flowHtml.includes('data-ui="hideGuide"'));
const conflictHtml = renderWith((s) => { s.git.conflictedFiles = ['a.js']; });
check('workflow track is hidden while conflicts need fixing', !conflictHtml.includes('class="flow"'));
check('Save and Share pause while a conflict is open', /data-action="saveMyWork" disabled/.test(conflictHtml) && /data-action="shareWithTeam" disabled/.test(conflictHtml));
check('paused tiles say why', conflictHtml.includes('Resolve the merge conflict first'));
check('Undo stays available during a conflict', !/data-action="undoLastAction" disabled/.test(conflictHtml));
check('no tile is highlighted as the next step during a conflict', !/class="tile primary/.test(conflictHtml));
const noRepoHtml = renderWith((s) => { s.git.isGitRepo = false; s.git.behind = 2; s.git.ahead = 1; });
check('no count badges outside a Git repository', !noRepoHtml.includes('class="count'));
const moveHtml = renderWith((s) => { s.structure.hasBlueprint = true; s.structure.warnings = [{ filePath: 'x.js', reason: 'r', suggestedTarget: 's/x.js', suggestedDescription: 'd' }]; });
check('health label fits the strip', moveHtml.includes('>Move 1<'));

// ---------- Per-file actions, teammate heads-up, who's working on what, deadline ----------
const filesHtml = renderWith((s) => {
  s.git.uncommittedCount = 4;
  s.git.changedFiles = [
    { path: 'src/a.js', kind: 'modified' },
    { path: 'src/new.js', kind: 'untracked' },
    { path: 'old.js', kind: 'deleted' },
    { path: 'x.js', kind: 'conflicted' },
  ];
});
check('modified files can be thrown away from the list', filesHtml.includes('data-discard="src/a.js"'));
check('only modified files offer throw away', (filesHtml.match(/data-discard=/g) || []).length === 1);
check('changed files can be opened directly', filesHtml.includes('data-open="src/a.js"') && filesHtml.includes('data-open="src/new.js"'));
check('deleted files have no open button', !filesHtml.includes('data-open="old.js"'));
check('no buttons nested inside buttons', !/<button[^>]*class="row"[^>]*>(?:(?!<\/button>).)*<button/s.test(filesHtml));
check('throw-away button is disabled while busy', (() => {
  messageHandler!({ data: { type: 'busy', action: 'saveMyWork' } });
  const html = root.innerHTML;
  messageHandler!({ data: { type: 'busy', action: null } });
  return /data-discard="src\/a.js" disabled/.test(html);
})());

const overlapHtml = renderWith((s) => {
  s.git.uncommittedCount = 1;
  s.git.behind = 1;
  s.git.changedFiles = [{ path: 'src/login.js', kind: 'modified' }];
  s.overlaps = [{ branch: 'feature/<bob>-nav', author: 'Bob <script>', relativeDate: '2 hours ago', files: ['src/login.js', 'b.js', 'c.js'] }];
});
check('heads-up banner names the teammate', overlapHtml.includes('Heads-up') && overlapHtml.includes('Bob &lt;script&gt;'));
check('heads-up escapes branch names', overlapHtml.includes('feature/&lt;bob&gt;-nav') && !overlapHtml.includes('<bob>'));
check('heads-up summarises long file lists', overlapHtml.includes('and 1 more'));
check('heads-up offers Get Latest when behind', /Get Latest Now/.test(overlapHtml));
check('overlapping file is marked in the list', overlapHtml.includes('class="overlap"'));
const overlapConflict = renderWith((s) => { s.git.conflictedFiles = ['a.js']; s.overlaps = [{ branch: 'b', author: 'Bob', relativeDate: 'now', files: ['a.js'] }]; });
check('heads-up waits while a conflict is open', !overlapConflict.includes('Heads-up'));

const teamHtml = renderWith((s) => {
  s.teamBranches = [
    { branch: 'feature/bob-nav', author: 'Bob', relativeDate: '3 hours ago', timestamp: 1, isYours: false },
    { branch: 'main', author: 'Alice', relativeDate: '1 day ago', timestamp: 0, isYours: true },
  ];
});
check('team shows who is working on what', teamHtml.includes('Working on now') && teamHtml.includes('feature/bob-nav') && teamHtml.includes('>3 hours<'));
check('your own branch is labelled', teamHtml.includes('>yours<'));
check('no "working on" list without remote branches', !renderWith(() => undefined).includes('Working on now'));

const soonHtml = renderWith((s) => { s.deadline = { value: '2027-01-02', label: 'Due in 2 days', dueText: 'Sat, 2 Jan', tone: 'warn', overdue: false }; });
check('deadline countdown chip in the header', /class="chip warn" data-action="setDeadline"/.test(soonHtml) && soonHtml.includes('Due in 2 days'));
check('deadline close: reminder to prepare the submission', soonHtml.includes('Submission due in 2 days') && soonHtml.includes('data-action="submissionDrop"'));
const farHtml = renderWith((s) => { s.deadline = { value: '2027-03-01', label: 'Due in 60 days', dueText: 'Mon, 1 Mar', tone: 'info', overdue: false }; });
check('deadline far away: chip only, no reminder banner', farHtml.includes('Due in 60 days') && !farHtml.includes('Submission due in'));
check('deadline can be set from Tools', renderWith(() => undefined).includes('data-action="setDeadline"'));
const noRemoteHtml = renderWith((s) => { s.git.hasRemote = false; s.git.tracking = undefined; s.remoteWebUrl = undefined; });
check('workflow track dims steps that need a remote', (noRemoteHtml.match(/class="step off"/g) || []).length === 2);


const tidyHtml = renderWith((s) => { s.git.currentBranch = 'feature/a'; s.git.isOnProtectedBranch = false; s.cleanup = { branch: 'feature/a', base: 'main' }; });
check('merged branch shows the tidy-up card', tidyHtml.includes('data-action="cleanupMergedBranch"') && tidyHtml.includes('Back to main'));
const tidyDirty = renderWith((s) => { s.cleanup = { branch: 'feature/a', base: 'main' }; s.git.uncommittedCount = 1; s.git.changedFiles = [{ path: 'x.ts', kind: 'modified' }]; });
check('tidy-up waits until work is saved', !tidyDirty.includes('data-action="cleanupMergedBranch"'));
const diffHtml = renderWith((s) => { s.git.uncommittedCount = 2; s.git.changedFiles = [{ path: 'src/a.ts', kind: 'modified' }, { path: 'gone.ts', kind: 'deleted' }]; });
check('changed files open a before/after view', diffHtml.includes('data-diff="src/a.ts" data-kind="modified"'));
check('deleted files can be inspected too', diffHtml.includes('data-diff="gone.ts" data-kind="deleted"') && !/data-diff="gone.ts"[^>]*disabled/.test(diffHtml));
check('header offers the branch picker', diffHtml.includes('data-action="switchBranch"'));
check('guide links to the walkthrough', diffHtml.includes('data-action="openWalkthrough"'));

const noWs = renderWith((s) => { s.git.hasWorkspace = false; });
check('sidebar renders: no folder open', noWs.includes('Open your project folder'));

console.log(`\n${failures === 0 ? 'ALL PASSED' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
