# Changelog

## 1.1.1

### Fixed
- Submission Drop could put files listed in `.gitignore` (for example `secrets.json` or `venv/`) into
  the zip when the project folder has more than one name, as on macOS (`/var` is a link to
  `/private/var`), with Windows short folder names, or when opened through a symlink or junction.

## 1.1.0

### New
- **See what changed**: click a file in Unsaved Changes for a side-by-side view against your last save.
- **Choose what to save**: Save My Work lists the changed files (all ticked) so some can wait for a later save.
- **Suggested commit messages** from the changed files (type and description), ready to accept with Enter.
- **Big file & junk guard**: blocks files over GitHub's 100 MB limit, warns about very large files, and offers to
  add `node_modules`, caches and `.DS_Store` to `.gitignore`.
- **Get Latest keeps unsaved edits** (stash, pull, restore). Clashes with saved work are undone so nothing changes.
- **Team update alerts**: background fetch every few minutes (`groupgit.autoFetchMinutes`), never prompting for passwords.
- **Tidy Up After Merge**: back to main, download, delete the finished branch (asks first for squash merges).
- **Switch or Create Branch** picker, including teammates' branches on the remote.
- **Getting Started walkthrough** (six steps) and a link to it from the sidebar guide.
- **Time Machine: throw away unsaved edits** to one file (back to the last save), with a backup that
  **Bring back thrown-away edits** restores.
- **Teammate heads-up**: warns when a file you are changing was also changed on a teammate's pushed
  branch (who, which file, which branch), before it turns into a merge conflict.
- **Who's working on what** in Team Health: active branches on GitHub with author and last update.
- **Quick file buttons** in Unsaved Changes: open the file, or throw away its edits (backed up, undoable).
- **Submission countdown**: `groupgit.submissionDeadline` setting and **Set Submission Deadline**
  command; the sidebar shows "Due in N days" and, in the last 3 days, a Prepare Submission reminder.
- `groupgit.protectedBranches` setting.
- While a merge conflict is open, the Get Latest, Save and Share tiles pause and say why; Undo stays available.
- CI runs on Windows, macOS and Linux.
- Redesigned sidebar: health strip, a plain-English "Next step" card, action tiles with count badges,
  collapsible sections (remembered between sessions), unsaved-changes list, recent activity timeline
  and contribution bars.
- Beginner-friendly sidebar: a Get latest → Save → Share track on the Next step card showing where you are,
  a plain-English progress message while an action runs ("Saving your work…"), and a 1-minute
  "New to Git?" guide with a mini glossary (hide it with "Got it"; it comes back from Tools or Help).
- Smooth, subtle motion: a progress bar along the top while working, entrance and section-open animations,
  hover lift on tiles, a "Copied" toast, and a pulse on the recommended action. All motion is turned off
  when the OS asks for reduced motion. The resolver and migrator panels animate in too.
- Status bar item with branch, behind/ahead, unsaved files and alerts (`groupgit.showStatusBar`).
- Open Pull Request / Open on Web for GitHub, GitLab, Bitbucket and Azure DevOps; "Copy Summary & Open PR"
  after sharing.
- Conflict resolver: live result preview, Keep all mine / Keep all teammate's, Edit manually.
- Submission Drop: one follow-up with Create & Push Tag, Create Tag Locally and Show ZIP.
- Commit types `refactor` and `test`; the step titles show how many files will be saved.

### Fixed
- Double-clicking a button could start the same commit or push twice; actions now run one at a time.
- Save My Work asked for a commit message before saying there was nothing to save.
- A slow refresh could overwrite newer status; a missing Git install could leave the sidebar on "Loading".
- Unanswered notifications no longer keep the sidebar busy: blocking decisions are modal dialogs and
  optional follow-ups don't block.
- The conflict resolver no longer overwrites a file edited by hand after the panel opened, and can't be applied twice.
- Moving files with the migrator now asks for confirmation; its buttons lock while it runs.
- The sidebar refreshes after commits, checkouts and pulls made outside GroupGit.
- Opening a subfolder of a repository now works: changed files, secret checks, conflicts and the Time
  Machine use the right paths, and Save My Work stages the whole repository.
- The zip test now uses Windows' own tar when run from Git Bash.
- On a branch that was never pushed, the Time Machine offered to "undo" a save that was already on
  GitHub (for example main's latest commit). Only saves on no remote branch are offered now.
- The health strip cut off "1 to move" at the default sidebar width (now "Move 1"), and count badges
  showed on folders that are not Git repositories.
- The before/after view dropped the file's final newline (a fake change on the last line of every
  diff) and could differ on every line in Windows CRLF checkouts.
- The before/after view kept showing the old "last save" after a new save, pull or branch switch.

## 1.0.0

Initial release: Safe Sync sidebar, Folder Blueprint enforcer, Secret Leak Guard, Commit Guard
pre-commit hook, Guided Merge Conflict Resolver, Local Project Migrator, Undo Time Machine,
New Repo Setup Wizard, Submission Drop, README / Viva generator and Contribution Health dashboard.