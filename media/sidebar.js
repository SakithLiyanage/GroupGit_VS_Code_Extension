// GroupGit sidebar webview. Receives { type: 'state' | 'busy' | 'refreshing' } messages from the
// extension and posts back { type: <action>, ...extra }. Every data-action="..." below must be
// handled in src/extension.ts (test/activation.test.ts checks this).
(function () {
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const ui = {
    open: saved.open || { changes: true, secrets: true, structure: false, activity: false, team: false, tools: true },
    hideGuide: !!saved.hideGuide,
  };

  let state = null;
  let busyAction = null;
  let firstRender = true;
  let lastHeroKey = null;
  let toastTimer = null;
  const later = typeof setTimeout === 'function' ? setTimeout : function () { return 0; };
  const cancel = typeof clearTimeout === 'function' ? clearTimeout : function () { return undefined; };

  /** What the user sees while an action runs, in plain words. */
  const BUSY_LABEL = {
    getLatestUpdates: 'Downloading your team\u2019s changes\u2026',
    saveMyWork: 'Saving your work\u2026',
    shareWithTeam: 'Uploading your work to GitHub\u2026',
    undoLastAction: 'Opening the Time Machine\u2026',
    generateBlueprint: 'Setting up the folder blueprint\u2026',
    initRepo: 'Turning on Git for this folder\u2026',
    fixSecretEnv: 'Protecting your secret file\u2026',
    resolveConflict: 'Opening the Conflict Resolver\u2026',
    migrateProject: 'Scanning files to organize\u2026',
    newRepoWizard: 'Running the Setup Wizard\u2026',
    submissionDrop: 'Preparing your submission\u2026',
    generateDocs: 'Writing your docs\u2026',
    installCommitGuard: 'Installing the Commit Guard\u2026',
    switchBranch: 'Switching branches\u2026',
    cleanupMergedBranch: 'Tidying up after your merge\u2026',
    discardFile: 'Throwing away those edits (a backup is kept)\u2026',
  };

  // ---------- Icons (24px stroke icons, currentColor) ----------
  const ICONS = {
    download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
    save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3"/><path d="M8 21v-7h8v7"/>',
    upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
    shieldCheck: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    folder: '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
    branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10"/><path d="M18 9a6 6 0 0 1-6 6H6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14a6 6 0 0 1 3.5 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    pr: '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v8"/><path d="M18 16V9a2 2 0 0 0-2-2h-4"/><path d="m14 5-2 2 2 2"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    check: '<path d="M5 12l5 5L20 7"/>',
    checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4"/><path d="M12 17h.01"/>',
    alertCircle: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    wand: '<path d="M15 4V2"/><path d="M15 10V8"/><path d="M11 6h2"/><path d="M17 6h2"/><path d="M3 21 14 10"/>',
    book: '<path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z"/><path d="M20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z"/>',
    archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9"/><path d="M10 13h4"/>',
    move: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
    merge: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 7v10"/><path d="M6 7a8 8 0 0 0 10 5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>',
    sync: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/>',
    sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><path d="m6 6 2 2M16 16l2 2M6 18l2-2M16 8l2-2"/>',
    gitInit: '<circle cx="12" cy="12" r="3"/><path d="M12 3v6M12 15v6"/>',
    scm: '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="9" r="2"/><path d="M6 8v8"/><path d="M18 11c0 4-6 3-10 6"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M8 3v4M16 3v4"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
    fileOpen: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/><path d="M9 14h6M12 11v6"/>',
  };

  function icon(name, cls) {
    return '<span class="icon i-' + name + (cls ? ' ' + cls : '') + '" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg></span>';
  }

  // ---------- Utilities ----------
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function plural(n, word, pluralWord) {
    return n + ' ' + (n === 1 ? word : pluralWord || word + 's');
  }
  function send(type, extra) {
    vscode.postMessage(Object.assign({ type: type }, extra || {}));
  }
  function persist() {
    vscode.setState({ open: ui.open, hideGuide: ui.hideGuide });
  }
  function splitPath(p) {
    const i = p.lastIndexOf('/');
    return i === -1 ? { name: p, dir: '' } : { name: p.slice(i + 1), dir: p.slice(0, i) };
  }
  const dis = () => (busyAction ? 'disabled' : '');
  const running = (action) => (busyAction === action ? ' running' : '');

  // ---------- Derived status ----------
  function health(s) {
    const g = s.git;
    const sync = !g.isGitRepo
      ? { tone: 'warn', icon: 'alertCircle', label: 'No Git' }
      : g.conflictedFiles.length > 0
        ? { tone: 'danger', icon: 'merge', label: 'Conflict' }
        : !g.hasRemote
          ? { tone: 'warn', icon: 'sync', label: 'Local' }
          : g.behind > 0
            ? { tone: 'warn', icon: 'download', label: g.behind + ' behind' }
            : { tone: 'ok', icon: 'checkCircle', label: 'Synced' };
    const secrets = s.secrets.findings.length > 0
      ? { tone: 'danger', icon: 'alert', label: plural(s.secrets.findings.length, 'alert') }
      : { tone: 'ok', icon: 'shieldCheck', label: 'Secrets' };
    const st = s.structure;
    const structure = st.error
      ? { tone: 'danger', icon: 'alert', label: 'Blueprint' }
      : !st.hasBlueprint
        ? { tone: 'na', icon: 'folder', label: 'Folders' }
        : st.warnings.length > 0
          ? { tone: 'warn', icon: 'folder', label: 'Move ' + st.warnings.length }
          : { tone: 'ok', icon: 'folder', label: 'Folders' };
    const guard = !g.isGitRepo
      ? { tone: 'na', icon: 'lock', label: 'Guard' }
      : s.commitGuardInstalled
        ? { tone: 'ok', icon: 'lock', label: 'Guard on' }
        : { tone: 'warn', icon: 'lock', label: 'Guard off' };
    return { sync: sync, secrets: secrets, structure: structure, guard: guard };
  }

  /** The single most useful thing to do right now, in plain English. */
  function nextStep(s) {
    const g = s.git;
    if (!g.isGitRepo) {
      return {
        tone: 'info', eyebrow: 'Get started', title: 'Set up Git for this project',
        text: 'The wizard creates your team folders, a safe .gitignore, a README and the commit guard.',
        button: '<button class="btn block' + running('newRepoWizard') + '" data-action="newRepoWizard" ' + dis() + '>' + icon('wand') + 'Run Setup Wizard</button>',
      };
    }
    if (g.conflictedFiles.length > 0) {
      return {
        tone: 'danger', eyebrow: 'Action needed', title: 'Resolve ' + plural(g.conflictedFiles.length, 'merge conflict'),
        text: 'You and a teammate edited the same lines. Pick which version to keep for each one.',
        button: '<button class="btn block" data-resolve="' + esc(g.conflictedFiles[0]) + '" ' + dis() + '>' + icon('merge') + 'Open Conflict Resolver</button>',
      };
    }
    if (s.secrets.findings.length > 0) {
      return {
        tone: 'danger', eyebrow: 'Action needed', title: 'Fix ' + plural(s.secrets.findings.length, 'secret alert'),
        text: 'Passwords or API keys would be uploaded to GitHub. See the Secret Leak Guard below.',
        button: '<button class="btn block secondary" data-jump="secrets">' + icon('shield') + 'Show Secret Alerts</button>',
      };
    }
    if (s.cleanup && g.uncommittedCount === 0) {
      return {
        tone: 'ok', eyebrow: 'Merged', title: 'Your branch was merged \u2014 tidy up',
        text: '"' + esc(s.cleanup.branch) + '" is gone from GitHub, which usually means your Pull Request was merged. Switch back to ' + esc(s.cleanup.base) + ', download it and remove the finished branch.',
        button: '<button class="btn block' + running('cleanupMergedBranch') + '" data-action="cleanupMergedBranch" ' + dis() + '>' + icon('sparkle') + 'Tidy Up &amp; Back to ' + esc(s.cleanup.base) + '</button>',
      };
    }
    if (g.hasRemote && g.behind > 0) {
      return {
        tone: 'warn', step: g.uncommittedCount > 0 ? 'save' : 'pull', eyebrow: 'Recommended', title: 'Your team pushed ' + plural(g.behind, 'new commit'),
        text: g.uncommittedCount > 0
          ? 'Save your work first, then download their changes. (Get Latest can also keep your unsaved edits for you.)'
          : 'Download their changes before you continue coding.',
        button: g.uncommittedCount > 0
          ? '<button class="btn block' + running('saveMyWork') + '" data-action="saveMyWork" ' + dis() + '>' + icon('save') + 'Save My Work</button>'
          : '<button class="btn block' + running('getLatestUpdates') + '" data-action="getLatestUpdates" ' + dis() + '>' + icon('download') + 'Get Latest Updates</button>',
      };
    }
    if (g.uncommittedCount > 0) {
      return {
        tone: 'info', step: 'save', eyebrow: 'Next step', title: 'Save ' + plural(g.uncommittedCount, 'changed file'),
        text: 'GroupGit checks for secrets and misplaced files, then saves a snapshot on this computer.',
        button: '<button class="btn block' + running('saveMyWork') + '" data-action="saveMyWork" ' + dis() + '>' + icon('save') + 'Save My Work</button>',
      };
    }
    // ahead > 0: saved commits not uploaded. No tracking branch: this branch was never pushed.
    const neverPushed = g.hasRemote && !g.tracking && !g.isDetachedHead && s.recentCommits.length > 0;
    if (g.ahead > 0 || neverPushed) {
      return {
        tone: 'info', step: 'share', eyebrow: 'Next step', title: g.ahead > 0 ? 'Share ' + plural(g.ahead, 'saved commit') : 'Share this branch with your team',
        text: g.hasRemote
          ? 'Upload your work on a feature branch so teammates can review it.'
          : 'Connect a GitHub remote to share. Your work is safely saved locally.',
        button: '<button class="btn block' + running('shareWithTeam') + '" data-action="shareWithTeam" ' + (dis() || (!g.hasRemote ? 'disabled' : '')) + '>' + icon('upload') + 'Share with Team</button>',
      };
    }
    if (s.pullRequestUrl) {
      return {
        tone: 'ok', eyebrow: 'Ready for review', title: 'Open a Pull Request',
        text: 'Your branch "' + esc(g.currentBranch) + '" is on GitHub. Ask a teammate to review and merge it.',
        button: '<button class="btn block" data-action="openPullRequest">' + icon('pr') + 'Open Pull Request</button>',
      };
    }
    return {
      tone: 'ok', eyebrow: 'All good', title: 'You are all caught up',
      text: g.hasRemote ? 'Everything is saved and in sync with your team.' : 'Everything is saved locally.',
      button: '',
    };
  }

  // ---------- Rendering ----------
  function section(id, iconName, title, badge, body) {
    return '<details class="section" id="sec-' + id + '" data-section="' + id + '"' + (ui.open[id] ? ' open' : '') + '>' +
      '<summary>' + icon('chevron', 'chev') + icon(iconName) + '<span class="title">' + title + '</span>' + (badge || '') + '</summary>' +
      '<div class="section-body">' + body + '</div></details>';
  }

  function chip(tone, text) {
    return '<span class="chip ' + tone + '"><span class="txt">' + esc(text) + '</span></span>';
  }

  function renderHeader(s) {
    const g = s.git;
    let branch = '';
    if (g.isGitRepo) {
      branch = '<button class="chip" data-copy="' + esc(g.currentBranch) + '" title="Copy branch name">' + icon('branch', 'icon-sm') + '<span class="txt">' + esc(g.currentBranch) + '</span></button>';
      if (g.isOnProtectedBranch) branch += chip('warn', 'protected');
      if (g.hasRemote && g.ahead > 0) branch += '<span class="chip" title="Saved commits not shared yet">' + icon('upload', 'icon-sm') + g.ahead + '</span>';
      if (g.hasRemote && g.behind > 0) branch += '<span class="chip warn" title="Commits your team pushed">' + icon('download', 'icon-sm') + g.behind + '</span>';
    } else {
      branch = chip('warn', 'Not a Git repository');
    }
    if (s.deadline) {
      branch += '<button class="chip ' + s.deadline.tone + '" data-action="setDeadline" title="' + esc('Submission due ' + s.deadline.dueText + '. Click to change.') + '">' + icon('calendar', 'icon-sm') + '<span class="txt">' + esc(s.deadline.label) + '</span></button>';
    }
    return '<div class="header">' +
      '<div class="header-main"><div class="project" title="' + esc(g.workspaceName) + '">' + esc(g.workspaceName || 'Workspace') + '</div>' +
      '<div class="branch-row">' + branch + '</div></div>' +
      (g.isGitRepo ? '<button class="icon-btn" data-action="switchBranch" ' + dis() + ' title="Switch or create a branch" aria-label="Switch or create a branch">' + icon('branch') + '</button>' : '') +
      '<button class="icon-btn refresh-btn" data-action="refresh" title="Refresh (also checks GitHub for team updates)" aria-label="Refresh">' + icon('refresh') + '</button>' +
      '</div>';
  }

  function renderHealth(s) {
    const h = health(s);
    const pill = (key, target, title) =>
      '<button class="health-pill ' + h[key].tone + '" data-jump="' + target + '" title="' + esc(title) + '">' + icon(h[key].icon) + '<span class="label">' + esc(h[key].label) + '</span></button>';
    return '<div class="health" role="group" aria-label="Project health">' +
      pill('sync', 'changes', 'Sync with team') +
      pill('secrets', 'secrets', 'Secret Leak Guard') +
      pill('structure', 'structure', 'Folder Blueprint') +
      pill('guard', 'secrets', 'Commit Guard (blocks secrets in every commit)') +
      '</div>';
  }

  /** The everyday loop (Get latest → Save → Share) with where the user is in it. */
  function renderFlow(s, active) {
    const g = s.git;
    if (!g.isGitRepo || g.conflictedFiles.length > 0 || s.secrets.findings.length > 0) return '';
    const neverPushed = g.hasRemote && !g.tracking && !g.isDetachedHead && s.recentCommits.length > 0;
    const steps = [
      { id: 'pull', label: 'Get latest', state: !g.hasRemote ? 'off' : g.behind > 0 ? 'todo' : 'done', tip: 'Download what your team pushed' },
      { id: 'save', label: 'Save', state: g.uncommittedCount > 0 ? 'todo' : 'done', tip: 'Snapshot your changes on this computer' },
      { id: 'share', label: 'Share', state: !g.hasRemote ? 'off' : g.ahead > 0 || neverPushed ? 'todo' : 'done', tip: 'Upload your snapshots for review' },
    ];
    return '<ol class="flow" aria-label="Your workflow">' + steps.map((st, i) => {
      const cls = st.id === active ? 'active' : st.state;
      const mark = cls === 'done' ? icon('check', 'icon-sm') : String(i + 1);
      const status = cls === 'done' ? 'done' : cls === 'active' ? 'do this now' : cls === 'off' ? 'needs a GitHub remote' : 'to do';
      return '<li class="step ' + cls + '" title="' + esc(st.tip + ' (' + status + ')') + '"><span class="dot">' + mark + '</span><span class="lbl">' + st.label + '</span></li>';
    }).join('') + '</ol>';
  }

  function renderNext(s) {
    const n = nextStep(s);
    const ic = n.tone === 'ok' ? 'checkCircle' : n.tone === 'danger' ? 'alert' : 'sparkle';
    // Animate the card only when the recommendation actually changes, not on every refresh.
    const key = n.tone + '|' + n.title;
    const changed = lastHeroKey !== null && key !== lastHeroKey ? ' changed' : '';
    lastHeroKey = key;
    return '<div class="next ' + n.tone + changed + '">' +
      '<div class="next-eyebrow">' + icon(ic, 'icon-sm') + esc(n.eyebrow) + '</div>' +
      '<div class="next-title">' + n.title + '</div>' +
      '<div class="next-text">' + n.text + '</div>' + n.button + renderFlow(s, n.step) + '</div>';
  }

  function renderBusy() {
    if (!busyAction) return '';
    return '<div class="busy-strip" role="status"><span class="spinner" aria-hidden="true"></span><span>' +
      esc(BUSY_LABEL[busyAction] || 'Working\u2026') + '</span></div>';
  }

  function renderBanners(s) {
    const g = s.git;
    let out = '';
    if (g.error) {
      out += '<div class="banner danger">' + icon('alertCircle') + '<div class="banner-body"><strong>Git problem</strong><div class="small">' + esc(g.error) + '</div><div class="small muted">Make sure Git is installed and on your PATH, then refresh.</div></div></div>';
    }
    if (!g.isGitRepo && !g.error) {
      out += '<div class="banner info">' + icon('gitInit') + '<div class="banner-body">This folder is not tracked by Git yet.' +
        '<div class="banner-actions"><button class="btn sm secondary' + running('initRepo') + '" data-action="initRepo" ' + dis() + '>Quick Git Init</button></div></div></div>';
    }
    if (g.isGitRepo && g.conflictedFiles.length > 1) {
      out += '<div class="banner danger">' + icon('merge') + '<div class="banner-body"><strong>Conflicted files</strong><div class="list mt">' +
        g.conflictedFiles.map((cf) => '<button class="row" data-resolve="' + esc(cf) + '" ' + dis() + '><span class="kind conflicted">C</span><span class="grow name">' + esc(cf) + '</span></button>').join('') +
        '</div></div></div>';
    }
    if (g.isDetachedHead) {
      out += '<div class="banner">' + icon('alert') + '<div class="banner-body">You are not on a branch (detached HEAD). "Share with Team" moves your work onto a safe personal branch.</div></div>';
    } else if (g.isGitRepo && g.isOnProtectedBranch && g.uncommittedCount + g.ahead > 0) {
      out += '<div class="banner info">' + icon('branch') + '<div class="banner-body">You are working on <strong>' + esc(g.currentBranch) + '</strong>. "Share with Team" creates a personal feature branch automatically, so main stays safe.</div></div>';
    }
    const overlaps = s.overlaps || [];
    if (g.isGitRepo && g.conflictedFiles.length === 0 && overlaps.length > 0) {
      const names = (files) => files.slice(0, 2).map((f) => '<code>' + esc(splitPath(f).name) + '</code>').join(', ') + (files.length > 2 ? ' and ' + (files.length - 2) + ' more' : '');
      out += '<div class="banner overlap-banner">' + icon('users') + '<div class="banner-body"><strong>Heads-up: a teammate changed files you are editing</strong>' +
        '<ul class="overlap-list">' + overlaps.slice(0, 3).map((o) =>
          '<li><strong>' + esc(o.author) + '</strong> changed ' + names(o.files) + ' on <button class="branch-link" data-copy="' + esc(o.branch) + '" title="Copy branch name">' + esc(o.branch) + '</button> <span class="muted">\u00b7 ' + esc(o.relativeDate) + '</span></li>'
        ).join('') + (overlaps.length > 3 ? '<li class="muted">\u2026and ' + (overlaps.length - 3) + ' more branch(es)</li>' : '') + '</ul>' +
        '<div class="small muted">Talk to them before you both change the same lines. Once their work is on main, Get Latest brings it in.</div>' +
        (g.behind > 0 ? '<div class="banner-actions"><button class="btn sm' + running('getLatestUpdates') + '" data-action="getLatestUpdates" ' + dis() + '>' + icon('download', 'icon-sm') + 'Get Latest Now</button></div>' : '') +
        '</div></div>';
    }
    if (s.deadline && s.deadline.tone !== 'info') {
      out += '<div class="banner ' + (s.deadline.tone === 'danger' ? 'danger' : '') + '">' + icon('calendar') + '<div class="banner-body"><strong>Submission ' + esc(s.deadline.label.charAt(0).toLowerCase() + s.deadline.label.slice(1)) + '</strong> <span class="muted">(' + esc(s.deadline.dueText) + ')</span>' +
        '<div class="small muted">' + (s.deadline.overdue ? 'If you still need to hand in, check the project and build a clean .zip now.' : 'Check for secrets and leftover files, then build a clean .zip and tag the final version.') + '</div>' +
        '<div class="banner-actions"><button class="btn sm' + running('submissionDrop') + '" data-action="submissionDrop" ' + dis() + '>' + icon('archive', 'icon-sm') + 'Prepare Submission</button></div></div></div>';
    }
    if (g.isGitRepo && !g.hasRemote) {
      out += '<div class="banner info">' + icon('globe') + '<div class="banner-body">No GitHub remote connected yet. You can still save locally. Run the Setup Wizard to connect one.</div></div>';
    }
    return out;
  }

  function renderTiles(s) {
    const g = s.git;
    // While a merge conflict is open, Get Latest / Save / Share would only be refused: pause them
    // and say why, so the Conflict Resolver is the one obvious thing to do.
    const conflict = g.conflictedFiles.length > 0;
    const repoDis = !g.isGitRepo || busyAction ? 'disabled' : '';
    const syncDis = !g.isGitRepo || conflict || busyAction ? 'disabled' : '';
    const pullDis = !g.isGitRepo || !g.hasRemote || conflict || busyAction ? 'disabled' : '';
    const badge = (n, cls) => (g.isGitRepo && n > 0 ? '<span class="count ' + (cls || '') + '">' + (n > 99 ? '99+' : n) + '</span>' : '');
    const primary = (cond) => (cond && !conflict ? ' primary' : '');
    const why = (text) => (conflict ? 'Resolve the merge conflict first' : text);

    const tiles =
      '<div class="tiles">' +
      '<button class="tile' + primary(g.behind > 0 && g.uncommittedCount === 0) + running('getLatestUpdates') + '" data-action="getLatestUpdates" ' + pullDis + ' title="' + why('Download teammates\u2019 latest changes safely') + '">' +
        badge(g.behind, 'warn') + '<span class="tile-icon">' + icon('download') + '</span><span class="tile-title">Get Latest</span><span class="tile-sub">Download team changes</span></button>' +
      '<button class="tile' + primary(g.uncommittedCount > 0) + running('saveMyWork') + '" data-action="saveMyWork" ' + syncDis + ' title="' + why('Check secrets &amp; structure, then commit locally') + '">' +
        badge(g.uncommittedCount) + '<span class="tile-icon">' + icon('save') + '</span><span class="tile-title">Save Work</span><span class="tile-sub">Snapshot on this PC</span></button>' +
      '<button class="tile' + primary(g.ahead > 0 && g.uncommittedCount === 0) + running('shareWithTeam') + '" data-action="shareWithTeam" ' + syncDis + ' title="' + why('Push a feature branch and draft a PR summary') + '">' +
        badge(g.ahead) + '<span class="tile-icon">' + icon('upload') + '</span><span class="tile-title">Share</span><span class="tile-sub">Upload for review</span></button>' +
      '<button class="tile' + running('undoLastAction') + '" data-action="undoLastAction" ' + repoDis + ' title="Safely undo a save, a bad pull, a deleted file or unsaved edits">' +
        '<span class="tile-icon">' + icon('undo') + '</span><span class="tile-title">Undo</span><span class="tile-sub">Fix a mistake</span></button>' +
      '</div>';

    let links = '';
    if (s.pullRequestUrl) links += '<button class="link" data-action="openPullRequest">' + icon('pr') + 'Open Pull Request</button>';
    if (s.remoteWebUrl) links += '<button class="link" data-action="openRemote">' + icon('external') + 'Open on Web</button>';
    if (g.isGitRepo) links += '<button class="link" data-action="openScm">' + icon('scm') + 'Source Control</button>';

    return tiles + (links ? '<div class="links">' + links + '</div>' : '');
  }

  const KIND_LETTER = { modified: 'M', added: 'A', deleted: 'D', renamed: 'R', untracked: 'U', conflicted: 'C' };
  const KIND_LABEL = { modified: 'Modified', added: 'Added', deleted: 'Deleted', renamed: 'Renamed', untracked: 'New file', conflicted: 'Conflict' };

  function renderChanges(s) {
    const g = s.git;
    if (!g.isGitRepo) return '';
    const files = g.changedFiles || [];
    let body;
    if (g.uncommittedCount === 0) {
      body = '<div class="empty ok">' + icon('checkCircle') + 'No unsaved changes. Everything is committed.</div>';
    } else {
      const shown = files.slice(0, 30);
      // Who else changed each file (from the teammate overlap check).
      const touchedBy = {};
      (s.overlaps || []).forEach((o) => o.files.forEach((f) => {
        (touchedBy[f] = touchedBy[f] || []).push(o.author + ' on ' + o.branch);
      }));
      body = '<div class="list">' + shown.map((f) => {
        const p = splitPath(f.path);
        const attrs = f.kind === 'conflicted'
          ? 'data-resolve="' + esc(f.path) + '" ' + dis()
          : 'data-diff="' + esc(f.path) + '" data-kind="' + f.kind + '"';
        const hint = f.kind === 'untracked' || f.kind === 'added' ? 'click to open' : f.kind === 'deleted' ? 'click to see what was removed' : 'click to see what changed';
        const others = touchedBy[f.path];
        const overlap = others ? '<span class="overlap" title="' + esc('Also changed by ' + others.join(', ')) + '">' + icon('users', 'icon-sm') + '</span>' : '';
        // Hover actions: open the file itself, and throw away its edits (modified files only).
        let actions = '';
        if (f.kind !== 'deleted' && f.kind !== 'conflicted') {
          actions += '<button class="mini-btn" data-open="' + esc(f.path) + '" data-line="1" title="Open file" aria-label="' + esc('Open ' + p.name) + '">' + icon('fileOpen') + '</button>';
        }
        if (f.kind === 'modified') {
          actions += '<button class="mini-btn danger" data-discard="' + esc(f.path) + '" ' + dis() + ' title="Throw away edits (a backup is kept)" aria-label="' + esc('Throw away edits to ' + p.name) + '">' + icon('trash') + '</button>';
        }
        return '<div class="row-wrap' + (actions ? ' has-actions' : '') + '"><button class="row" ' + attrs + ' title="' + esc(KIND_LABEL[f.kind] + ': ' + f.path + ' (' + hint + ')') + '">' +
          '<span class="kind ' + f.kind + '">' + KIND_LETTER[f.kind] + '</span>' +
          '<span class="grow ellipsis"><span class="name">' + esc(p.name) + '</span>' + (p.dir ? '<span class="dir">' + esc(p.dir) + '</span>' : '') + '</span>' + overlap + '</button>' +
          (actions ? '<span class="row-actions">' + actions + '</span>' : '') + '</div>';
      }).join('') + '</div>';
      body = '<div class="small muted hint">' + icon('edit', 'icon-sm') + 'Click a file to see what changed. Hover it to open it or throw away its edits.</div>' + body;
      if (g.uncommittedCount > shown.length) {
        body += '<button class="more" data-action="openScm">+' + (g.uncommittedCount - shown.length) + ' more in Source Control</button>';
      }
    }
    const badge = g.uncommittedCount > 0 ? chip('', String(g.uncommittedCount)) : chip('ok', 'clean');
    return section('changes', 'file', 'Unsaved Changes', badge, body);
  }

  function renderSecrets(s) {
    const g = s.git;
    const f = s.secrets.findings;
    let body;
    if (f.length === 0) {
      body = '<div class="empty ok">' + icon('shieldCheck') + 'No exposed .env files or API keys in ' + plural(s.secrets.scannedFileCount, 'file') + '.</div>';
    } else {
      body = f.slice(0, 25).map((x) =>
        '<div class="item ' + (x.severity === 'critical' ? 'danger' : '') + '">' +
          '<button class="item-title" data-open="' + esc(x.filePath) + '" data-line="' + (x.line || 1) + '">' + esc(x.filePath) + (x.line ? ':' + x.line : '') + '</button>' +
          '<div class="item-meta">' + esc(x.message) + '<span class="sev ' + esc(x.severity) + '">' + esc(x.severity) + '</span></div>' +
          (x.isEnvFile
            ? '<div class="banner-actions"><button class="btn sm' + running('fixSecretEnv') + '" data-fix-env="' + esc(x.filePath) + '" ' + dis() + '>' + icon('shield', 'icon-sm') + 'Protect file</button><span class="small muted">adds to .gitignore + creates .env.example</span></div>'
            : '<div class="mono-box">' + esc(x.snippet) + '</div><div class="item-meta">Move this value into your .env file and read it from there.</div>') +
        '</div>').join('');
      if (f.length > 25) body += '<div class="small muted mt">…and ' + (f.length - 25) + ' more alert(s).</div>';
    }
    if (g.isGitRepo) {
      body += s.commitGuardInstalled
        ? '<div class="empty ok mt">' + icon('lock') + 'Commit Guard active: every commit is checked, even from the terminal.</div>'
        : '<div class="banner mt">' + icon('lock') + '<div class="banner-body">Commits made outside GroupGit (Source Control, terminal) are not checked yet.' +
          '<div class="banner-actions"><button class="btn sm' + running('installCommitGuard') + '" data-action="installCommitGuard" ' + dis() + '>Install Commit Guard</button></div></div></div>';
    }
    const badge = f.length === 0 ? chip('ok', 'clean') : chip('danger', String(f.length));
    return section('secrets', 'shield', 'Secret Leak Guard', badge, body);
  }

  function renderStructure(s) {
    const st = s.structure;
    let badge;
    let body;
    if (st.error) {
      badge = chip('danger', 'error');
      body = '<div class="banner danger">' + icon('alertCircle') + '<div class="banner-body">' + esc(st.error) +
        '<div class="banner-actions"><button class="btn sm secondary" data-action="openBlueprint">' + icon('edit', 'icon-sm') + 'Edit structure.json</button></div></div></div>';
    } else if (!st.hasBlueprint) {
      badge = chip('', 'not set');
      body = '<div class="muted small">Agree on one folder layout so everyone puts files in the same place. GroupGit warns before saving a misplaced file.</div>' +
        '<button class="btn block secondary mt' + running('generateBlueprint') + '" data-action="generateBlueprint" ' + dis() + '>' + icon('folder') + 'Create Folder Blueprint</button>' +
        '<div class="small muted mt">Presets: MVC, React + Node, Spring Boot, or Custom.</div>';
    } else if (st.warnings.length === 0) {
      badge = chip('ok', 'aligned');
      body = '<div class="empty ok">' + icon('checkCircle') + 'All ' + plural(st.checkedFileCount, 'file') + ' follow the <strong>' + esc(st.presetName) + '</strong> blueprint.</div>' +
        (st.missingDirectories.length > 0 ? '<div class="small muted">Not created yet: ' + esc(st.missingDirectories.join(', ')) + '</div>' : '') +
        '<button class="more" data-action="openBlueprint">Edit blueprint</button>';
    } else {
      badge = chip('warn', String(st.warnings.length));
      const shown = st.warnings.slice(0, 12);
      body = shown.map((w) =>
        '<div class="item">' +
          '<button class="item-title" data-open="' + esc(w.filePath) + '" data-line="1">' + esc(w.filePath) + '</button>' +
          '<div class="item-meta">' + esc(w.reason) + '</div>' +
          '<div class="mono-box"><span class="arrow">→</span>' + esc(w.suggestedTarget) + '</div>' +
          '<div class="item-meta">' + esc(w.suggestedDescription) + '</div>' +
        '</div>').join('');
      if (st.warnings.length > 12) body += '<div class="small muted mt">…and ' + (st.warnings.length - 12) + ' more misplaced file(s).</div>';
      body += '<div class="banner-actions"><button class="btn sm secondary' + running('migrateProject') + '" data-action="migrateProject" ' + dis() + '>' + icon('move', 'icon-sm') + 'Organize with Migrator</button>' +
        '<button class="btn sm secondary" data-action="openBlueprint">' + icon('edit', 'icon-sm') + 'Edit blueprint</button></div>';
    }
    return section('structure', 'folder', 'Folder Blueprint', badge, body);
  }

  function renderActivity(s) {
    if (!s.git.isGitRepo) return '';
    const c = s.recentCommits || [];
    const body = c.length === 0
      ? '<div class="empty">' + icon('clock') + 'No commits yet. Click "Save Work" to make the first one.</div>'
      : '<div class="timeline">' + c.map((x) =>
          '<div class="commit"><div class="msg" title="' + esc(x.message) + '">' + esc(x.message) + '</div>' +
          '<div class="meta"><button class="hash" data-copy="' + esc(x.hash) + '" title="Copy commit id">' + esc(x.hash) + '</button> ' + esc(x.author) + ' · ' + esc(x.relativeDate) + '</div></div>'
        ).join('') + '</div>';
    return section('activity', 'clock', 'Recent Activity', c.length ? chip('', String(c.length)) : '', body);
  }

  function renderWorkingOn(s) {
    const branches = (s.teamBranches || []).slice(0, 6);
    if (branches.length === 0) return '';
    return '<div class="sub-head">' + icon('branch', 'icon-sm') + 'Working on now</div><div class="list">' +
      branches.map((b) =>
        '<button class="row team-branch" data-copy="' + esc(b.branch) + '" title="' + esc('Copy branch name: ' + b.branch) + '">' +
          '<span class="avatar" aria-hidden="true">' + esc((b.author || '?').trim().charAt(0).toUpperCase()) + '</span>' +
          '<span class="grow ellipsis"><span class="name">' + esc(b.author || 'Unknown') + '</span><span class="dir">' + esc(b.branch) + '</span></span>' +
          (b.isYours ? chip('', 'yours') : '<span class="when">' + esc(b.relativeDate.replace(/ ago$/, '')) + '</span>') +
        '</button>'
      ).join('') + '</div>';
  }

  function renderTeam(s) {
    const c = s.contributions;
    if (!s.git.isGitRepo) return '';
    let body;
    if (!c || c.members.length === 0) {
      body = '<div class="empty">' + icon('users') + 'No commit history yet.</div>';
    } else {
      const max = Math.max.apply(null, c.members.map((m) => m.commits));
      const total = c.members.reduce((a, m) => a + m.commits, 0) || 1;
      body = c.members.slice(0, 8).map((m) =>
        '<div class="member"><div class="member-top"><span class="who" title="' + esc(m.author) + '">' + esc(m.author) + '</span>' +
          '<span class="num">' + plural(m.commits, 'commit') + ' · ' + Math.round((m.commits / total) * 100) + '%</span></div>' +
          '<div class="bar"><span data-width="' + Math.max(3, Math.round((m.commits / max) * 100)) + '"></span></div>' +
          '<div class="meta">' + esc(m.topFolders.join(', ') || 'no files') + ' · last ' + esc(m.lastCommitDate) + '</div></div>'
      ).join('');
      if (c.members.length > 8) body += '<div class="small muted">+' + (c.members.length - 8) + ' more contributor(s)</div>';
      if (c.staleBranches.length > 0) {
        body += '<div class="banner mt">' + icon('clock') + '<div class="banner-body"><strong>Stale branches</strong> (no commits for a week): ' +
          c.staleBranches.map((b) => '<code>' + esc(b.branch) + '</code> ' + b.daysOld + 'd').join(', ') +
          '<div class="small muted">Merge them or delete them so work is not forgotten.</div></div></div>';
      }
    }
    body = renderWorkingOn(s) + (s.teamBranches && s.teamBranches.length ? '<div class="sub-head">' + icon('users', 'icon-sm') + 'Contributions</div>' : '') + body;
    return section('team', 'users', 'Team Health', chip('', plural(c ? c.totalCommits : 0, 'commit')), body);
  }

  /** Plain-English Git primer for first-time users. Hidden for good with "Got it". */
  function renderGuide(s) {
    if (ui.hideGuide) return '';
    if (ui.open.guide === undefined) ui.open.guide = !s.git.isGitRepo || (s.recentCommits || []).length < 3;
    const step = (n, ic, title, text) =>
      '<li class="guide-step"><span class="guide-num">' + n + '</span><span class="grow"><span class="guide-title">' + icon(ic, 'icon-sm') + title + '</span><span class="guide-text">' + text + '</span></span></li>';
    const word = (w, d) => '<div class="term"><dt>' + w + '</dt><dd>' + d + '</dd></div>';
    const body =
      '<div class="small muted">Working in a team every day is just three buttons:</div>' +
      '<ol class="guide-steps">' +
        step(1, 'download', 'Get Latest', 'Download what your teammates uploaded. Do this before you start coding.') +
        step(2, 'save', 'Save Work', 'Take a snapshot (a <em>commit</em>) of your changes on this computer. Save often.') +
        step(3, 'upload', 'Share', 'Upload your snapshots to GitHub on your own branch, then open a Pull Request so a teammate can check it.') +
      '</ol>' +
      '<dl class="terms">' +
        word('Commit', 'A saved snapshot of your project, with a short note about what changed.') +
        word('Branch', 'Your own copy of the project to work on, so <code>main</code> stays safe.') +
        word('Pull Request', 'Asking the team to review your branch and add it to <code>main</code>.') +
        word('Conflict', 'You and a teammate changed the same lines. GroupGit lets you pick which to keep.') +
      '</dl>' +
      '<div class="tip">' + icon('undo', 'icon-sm') + '<span>Made a mistake? <strong>Undo</strong> opens the Time Machine. Nothing is lost.</span></div>' +
      '<div class="banner-actions"><button class="btn sm" data-action="openWalkthrough">' + icon('book', 'icon-sm') + 'Step-by-step walkthrough</button>' +
      '<button class="btn sm secondary" data-ui="hideGuide">Got it, hide this</button></div>';
    return section('guide', 'book', 'New to Git? Quick guide', chip('', '1 min'), body);
  }

  function renderTools(s) {
    const row = (action, ic, title, sub) =>
      '<button class="row tool' + running(action) + '" data-action="' + action + '" ' + dis() + '><span class="tool-icon">' + icon(ic) + '</span><span class="grow"><span class="tool-title">' + title + '</span><span class="tool-sub">' + sub + '</span></span></button>';
    const body = '<div class="list">' +
      row('switchBranch', 'branch', 'Switch or Create Branch', 'Move to a teammate\u2019s branch or start a new task') +
      row('newRepoWizard', 'wand', 'New Repo Setup Wizard', 'Scaffold folders and copy a team invite message') +
      row('migrateProject', 'move', 'Migrate Local Folder', 'Organize a messy folder into your blueprint') +
      row('generateDocs', 'book', 'README &amp; Viva Cheat Sheet', 'Generate README.md or your personal VIVA_PREP.md') +
      row('submissionDrop', 'archive', 'Prepare Submission', 'Pre-flight audit, clean .zip and a v1.0 tag') +
      row('setDeadline', 'calendar', 'Submission Deadline', s.deadline ? esc(s.deadline.label + ' \u00b7 ' + s.deadline.dueText) : 'Set a due date to get a countdown and reminder') +
      (ui.hideGuide
        ? '<button class="row tool" data-ui="showGuide"><span class="tool-icon">' + icon('book') + '</span><span class="grow"><span class="tool-title">Beginner Guide</span><span class="tool-sub">Show the 1-minute Git guide again</span></span></button>'
        : '') +
      '</div>';
    return section('tools', 'box', 'Project &amp; Submission Tools', '', body);
  }

  function render() {
    const root = document.getElementById('root');
    const s = state;
    if (!s) return;
    if (!s.git.hasWorkspace) {
      root.innerHTML = '<div class="next"><div class="next-eyebrow">' + icon('folder', 'icon-sm') + 'No folder open</div>' +
        '<div class="next-title">Open your project folder</div><div class="next-text">GroupGit works on the folder you open in VS Code (File → Open Folder).</div></div>';
      return;
    }
    document.body.classList.toggle('busy', !!busyAction);
    if (firstRender) {
      // Staggered entrance only on the first paint; later refreshes update in place without motion.
      firstRender = false;
      document.body.classList.toggle('intro', true);
      later(() => document.body.classList.toggle('intro', false), 900);
    }
    root.innerHTML =
      renderHeader(s) +
      renderBusy() +
      renderHealth(s) +
      renderBanners(s) +
      renderNext(s) +
      renderTiles(s) +
      renderChanges(s) +
      renderSecrets(s) +
      renderStructure(s) +
      renderActivity(s) +
      renderTeam(s) +
      renderGuide(s) +
      renderTools(s) +
      '<div class="footer"><span>' + icon('clock', 'icon-sm') + 'Updated ' + esc(s.lastUpdated) + '</span>' +
      (ui.hideGuide ? '<span class="sep">·</span><button class="more inline" data-ui="showGuide">Help</button>' : '') + '</div>';

    // Inline style attributes are blocked by the CSP; set bar widths through the DOM instead.
    root.querySelectorAll('[data-width]').forEach((el) => {
      el.style.width = el.getAttribute('data-width') + '%';
    });
  }

  // ---------- Events ----------
  document.addEventListener('toggle', (e) => {
    const el = e.target;
    if (el && el.matches && el.matches('details[data-section]')) {
      ui.open[el.getAttribute('data-section')] = el.open;
      persist();
    }
  }, true);

  function toast(text) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.innerHTML = icon('check', 'icon-sm') + '<span>' + esc(text) + '</span>';
    el.classList.add('show');
    cancel(toastTimer);
    toastTimer = later(() => el.classList.remove('show'), 1800);
  }

  function openSection(id) {
    const sec = document.getElementById('sec-' + id);
    if (!sec) return;
    if (!sec.open) sec.classList.add('opening');
    sec.open = true;
    ui.open[id] = true;
    persist();
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    sec.classList.remove('flash');
    void sec.offsetWidth; // restart the animation
    sec.classList.add('flash');
  }

  document.addEventListener('click', (event) => {
    // Opening a section by hand gets a short reveal animation (re-renders do not replay it).
    const summary = event.target.closest('details.section > summary');
    if (summary && !summary.parentElement.open) summary.parentElement.classList.add('opening');

    const target = event.target.closest('[data-action], [data-open], [data-diff], [data-discard], [data-fix-env], [data-resolve], [data-jump], [data-copy], [data-ui]');
    if (!target || target.disabled) return;

    const uiAction = target.getAttribute('data-ui');
    if (uiAction === 'hideGuide' || uiAction === 'showGuide') {
      ui.hideGuide = uiAction === 'hideGuide';
      if (!ui.hideGuide) ui.open.guide = true;
      persist();
      render();
      if (ui.hideGuide) toast('Guide hidden. Find it again under Tools.');
      else openSection('guide');
      return;
    }

    const action = target.getAttribute('data-action');
    if (action) {
      send(action);
      return;
    }
    const diffPath = target.getAttribute('data-diff');
    if (diffPath) {
      send('openDiff', { filePath: diffPath, kind: target.getAttribute('data-kind') || undefined });
      return;
    }
    const discardPath = target.getAttribute('data-discard');
    if (discardPath) {
      send('discardFile', { filePath: discardPath });
      return;
    }
    const openPath = target.getAttribute('data-open');
    if (openPath) {
      send('openFile', { filePath: openPath, line: Number(target.getAttribute('data-line') || '1') });
      return;
    }
    const envPath = target.getAttribute('data-fix-env');
    if (envPath) {
      send('fixSecretEnv', { filePath: envPath });
      return;
    }
    const resolvePath = target.getAttribute('data-resolve');
    if (resolvePath) {
      send('resolveConflict', { filePath: resolvePath });
      return;
    }
    const copy = target.getAttribute('data-copy');
    if (copy) {
      send('copyText', { text: copy });
      toast('Copied ' + copy);
      return;
    }
    const jump = target.getAttribute('data-jump');
    if (jump) openSection(jump);
  });

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg) return;
    if (msg.type === 'state') {
      state = msg.payload;
      render();
    } else if (msg.type === 'busy') {
      busyAction = msg.action || null;
      render();
    } else if (msg.type === 'refreshing') {
      document.body.classList.toggle('refreshing', !!msg.value);
    }
  });

  send('refresh');
})();
