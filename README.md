# GroupGit: Team Git Made Safe for University Projects

GroupGit is a free, open-source VS Code extension for student software teams. It replaces confusing Git commands with plain-English buttons and keeps your project folders tidy. It also stops passwords and API keys from being committed, walks you through merge conflicts, and packages your final submission.

**100% local.** GroupGit has no servers, accounts, telemetry or paid APIs. Everything runs on your machine with your own Git.

---

## Why GroupGit?

Group projects usually go wrong in the same few ways:

| Problem | How GroupGit helps |
|---|---|
| Someone pushes straight to `main` and breaks it | **Share with Team** always pushes your work to your own `feature/<name>-<task>` branch. |
| A `.env` file or API key ends up on GitHub | The **Secret Leak Guard** and the git **Commit Guard** block the commit before it happens. |
| Everyone puts files in different folders | The **Folder Blueprint** defines one agreed layout and checks it before each commit. |
| A pull fails with "divergent branches" | **Get Latest Updates** merges safely, even when you and a teammate both committed. |
| Merge conflict markers look like gibberish | The **Conflict Resolver** shows both versions side by side, with one-click choices. |
| "I committed the wrong thing, help!" | The **Time Machine** offers only the undo options that are safe right now, including throwing away a file's unsaved edits (with a backup). |
| Two people rewrite the same file and only find out at merge time | A **heads-up** appears as soon as a teammate pushes changes to a file you are editing. |
| The deadline sneaks up on the team | A **submission countdown** in the sidebar, with a reminder to run Prepare Submission in the last 3 days. |
| The submission zip contains `node_modules` and secrets | The **Submission Drop** checks the project first, then builds a clean `.zip`. |
| "What did *you* actually build?" in the viva | The **Viva Cheat Sheet** lists every file and commit you wrote. |

---

## Getting started

1. Install **GroupGit** from the Extensions view (`Ctrl+Shift+X`).
2. Make sure [Git](https://git-scm.com/downloads) is installed and on your `PATH`.
3. Open your project folder in VS Code.
4. Click the **GroupGit** icon in the Activity Bar. New to Git? Run **GroupGit: Open Getting Started Guide** for a two-minute walkthrough.
5. Then do one of these:
   - **Starting a new project?** Click **Smart New Repo Setup Wizard**. It creates the folders, `.gitignore`, `README.md` and blueprint, then gives you an invite message to paste into the team chat.
   - **Already have a Git repo?** Click **Create Folder Blueprint** to agree on a folder layout. Then use **Get Latest Updates**, **Save My Work** and **Share with Team** as your daily workflow.
   - **Folder isn't a Git repo yet?** Click **Quick Git Init**.

> First push: after the wizard, connect your GitHub/GitLab repository once with
> `git remote add origin <url>` and `git push -u origin main`. After that, GroupGit's buttons handle everything.

---

## Features

### The sidebar at a glance

- **Health strip**: four pills show sync status, secret alerts, folder layout and Commit Guard. Click one to jump to its section.
- **Next step card**: tells you, in plain English, the single most useful thing to do now (resolve a conflict, fix a secret, get updates, save, share or open a pull request), with a button that does it. Underneath, a small **Get latest → Save → Share** track shows where you are in the everyday loop.
- **Beginner guide**: a 1-minute "New to Git?" section explains the three buttons and the words *commit*, *branch*, *pull request* and *conflict*. Click **Got it** to hide it; **Help** in the footer brings it back.
- **Clear feedback**: while something runs, a progress bar and a plain message ("Uploading your work to GitHub…") show what is happening. Motion respects your OS reduced-motion setting.
- **Unsaved changes**: every changed file with a coloured M/A/D/U letter. Click one to see what changed since your last save. Hover a file for quick buttons: **open** it, or **throw away** its edits (a backup is kept; Undo brings them back).
- **Teammate heads-up**: when a file you are changing (unsaved, or saved but not shared yet) was also changed on a teammate's pushed branch, a banner names who, which file and which branch, and the file gets a small people icon. Talk before you both edit the same lines, and a conflict never happens.
- **Submission countdown**: set the due date (**Set Submission Deadline**, or the calendar row under Tools) and a chip shows "Due in 5 days". In the last 3 days it turns amber, then red, and offers **Prepare Submission**.
- **Conflicts come first**: while a merge conflict is open, Get Latest, Save and Share pause (hover them to see why) and the Next step card opens the Conflict Resolver. Undo stays available.
- **Recent activity** and **Team Health**: the latest commits, **who is working on what** (each active branch on GitHub with its author and last update; click to copy the name), and each member's share of commits as a bar.
- **One action at a time**: while an action runs, its button shows a spinner and the others are disabled, so a double-click can never create two commits or two pushes.
- **Status bar**: branch, ↓behind / ↑ahead, unsaved count and alerts are always visible. It turns red for conflicts or secrets. Click it to open the sidebar; hide it with the `groupgit.showStatusBar` setting.
- **Links**: **Open Pull Request** and **Open on Web** work for GitHub, GitLab, Bitbucket and Azure DevOps remotes. Credentials in the remote URL are never shown.

### The daily workflow: Safe Sync

The sidebar replaces Git jargon with four buttons:

- **Get Latest Updates** fetches and merges your team's newest work (`git pull --no-rebase`). Untracked files never block it. If your branch doesn't exist on the remote yet, it tells you to share first instead of showing a raw Git error.
  - Got unsaved edits? Pick **Keep My Edits & Update**: GroupGit sets them aside (`git stash`), downloads, and puts them back. If your edits overlap a teammate's, the Conflict Resolver opens and a backup stays in the stash. If the team's work clashes with commits you already saved, GroupGit undoes the attempt so your folder is exactly as before.
  - Every few minutes GroupGit quietly checks GitHub and tells you when teammates push (`groupgit.autoFetchMinutes`). It never asks for a password in the background.
- **Save My Work** walks you through three short steps:
  1. **Choose files**: everything is ticked; untick anything you want to keep for a later save.
  2. **Safety checks**: secrets, files over 100 MB (GitHub rejects them), very large files, junk such as `node_modules`, `__pycache__` or `.DS_Store` (one click adds them to `.gitignore`), and the folder blueprint.
  3. **Message**: GroupGit suggests one from the files you changed (for example `docs: update README` or `feat: add login`). Press Enter or edit it.
- **See what changed**: click any file under **Unsaved Changes** to compare it with your last save side by side. Deleted files show what was removed.
- **Share with Team** creates `feature/<your-name>-<task>` from your latest work and pushes it.
  - If you accidentally committed on `main`, those commits move to the feature branch and local `main` is reset to match the team.
  - It never overwrites an existing branch that has different history; it picks a free name such as `-2` instead.
  - Afterwards it drafts a Markdown pull-request summary. **Copy Summary & Open PR** copies it and opens the new pull request page in one click.
- **Undo Last Mistake** opens the Time Machine (see below).
- **Tidy up after a merge**: when your branch disappears from GitHub (its Pull Request was merged), the sidebar offers **Tidy Up & Back to main**. It switches to `main`, downloads the merged work and deletes the finished branch. If GitHub squashed the commits, it asks before deleting.
- **Switch or create a branch** with the branch button at the top of the sidebar. Teammates' branches on GitHub are listed too; new branches are named `feature/<you>-<task>`.

### Secret Leak Guard

- Detects:
  - `.env` files
  - MongoDB, PostgreSQL, MySQL and Redis connection strings that contain passwords
  - AWS, GitHub, OpenAI, Google and Stripe keys
  - private keys (RSA, EC, OpenSSH, encrypted and PGP)
- Templates such as `.env.example`, `.env.sample` and `.env.template` are allowed.
- One click adds `.env` to `.gitignore` and generates a safe `.env.example` with the values removed.
- **Share with Team** re-checks every commit you're about to upload, not just pending changes.

### Commit Guard (git pre-commit hook)

GroupGit's own buttons always check for secrets. The Commit Guard also protects commits made from VS Code's Source Control panel, the terminal, or any other Git app.

- It is installed automatically by the Setup Wizard and Quick Git Init, or manually with **Install Commit Guard**.
- It never replaces an existing hook from another tool, such as Husky.
- If a real false positive occurs, you can bypass it once with `git commit --no-verify`.

### Folder Blueprint Enforcer

- Choose a preset: **MVC**, **React + Node Full-Stack**, **Java Spring Boot**, or **Custom Starter Blueprint**.
- The layout is saved to `.groupgit/structure.json`. Commit that file so the whole team shares it.
- **Check Folder Structure** lists misplaced files and says in plain English where each one belongs.

### Guided Merge Conflict Resolver

- Finds every conflicted file and shows **your version** and **your teammate's version** side by side.
- For each conflict, choose **Keep mine**, **Keep teammate's** or **Keep both**, and see a live preview of the result. **Keep all mine / Keep all teammate's** decide everything at once, and **Edit manually** opens the file next to the panel.
- Click **Apply & Stage**. If the file was edited since the panel opened, GroupGit refuses to overwrite it and offers to reload.
- Understands diff3/zdiff3 conflict style and keeps your file's CRLF/LF line endings.

### "Undo Last Mistake" Time Machine

The Time Machine shows only the options that are safe right now:

| Option | What it does |
|---|---|
| Undo last unpushed commit | `git reset --soft HEAD~1`. Your changes stay in the editor. Only offered for a commit that is on no remote branch, so a save your team already has is never uncommitted. |
| Reverse a pushed commit | `git revert` creates a new commit, so teammates' history is never rewritten. Handles merge commits. |
| Undo a bad pull | Offered only while the pull is your latest action, so later work is never lost. |
| Recover deleted files | Restores tracked files you deleted by mistake. |
| Throw away unsaved edits to a file | Puts one file back to your last save. The edits are kept as a backup (`git stash`), not deleted. |
| Bring back thrown-away edits | Restores that backup. Refuses if the file has newer unsaved edits, so nothing is overwritten. |

### One-Click Local Project Migrator

Moves an existing messy project into the team blueprint:

- Shows a dry-run preview table of every file before anything is copied.
- Keeps subfolders.
- Never overwrites. A clashing name is renamed safely, for example `file-1.js`.
- Skips `.env` secrets, hidden config files, and files that are already in the right place.

### Smart New Repo Setup Wizard

Creates the folder layout, `.gitignore`, `README.md` and `.groupgit/structure.json`. It also initializes the `main` branch, installs the Commit Guard, and produces a copyable invite message for WhatsApp or other team chats.

### Submission Drop & Pre-Flight Checker

- **Pre-flight checks:**
  - a missing `.gitignore`
  - tracked `node_modules/`, `dist/` or `.env` files
  - hardcoded secrets
  - feature branches that haven't been merged
- Exports a clean `.zip` that follows your `.gitignore`. The zip is built in, so no external tools are needed.
- Optionally tags the release `v1.0-submission` and pushes the tag, so your lecturer can see exactly what was submitted.

### Auto-Generated README & Personal Viva Cheat Sheet

- **README.md:** generated from your folder structure and `git log`. If a README already exists, GroupGit asks first and offers to save it as `README.generated.md` instead.
- **VIVA_PREP.md:** a personal sheet listing every file, commit and feature *you* built, to help you prepare for your viva or oral exam.

### Team Health Dashboard

Shows who is working on what right now (branches on the remote with a commit in the last 30 days), commits per member, the folders each person mainly works in, and reminders about branches with no activity for more than 7 days.

---

## Commands

All commands are in the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`). Type **GroupGit** to find them.

| Command | What it does |
|---|---|
| `GroupGit: Refresh Status` | Reloads the sidebar |
| `GroupGit: Get Latest Updates (Pull)` | Safely merges the team's latest work |
| `GroupGit: Save My Work (Commit)` | Runs the checks, then commits |
| `GroupGit: Share with Team (Push Feature Branch)` | Pushes your work to a feature branch |
| `GroupGit: Generate Folder Blueprint (structure.json)` | Creates the team folder layout |
| `GroupGit: Check Folder Structure` | Lists misplaced files |
| `GroupGit: Scan for .env & Secrets` | Scans the workspace for secrets |
| `GroupGit: Guided Merge Conflict Resolver` | Opens the side-by-side resolver |
| `GroupGit: One-Click Local Project Migrator` | Moves files into the blueprint |
| `GroupGit: Undo Last Mistake (Time Machine)` | Offers the safe undo options |
| `GroupGit: Smart New Repo Setup Wizard` | Scaffolds a new team project |
| `GroupGit: Prepare Submission Drop (.zip + Pre-Flight)` | Checks the project and exports a `.zip` |
| `GroupGit: Generate README.md or Personal Viva Cheat Sheet` | Generates the docs |
| `GroupGit: Install Commit Guard (blocks secrets in every commit)` | Installs the pre-commit hook |
| `GroupGit: Open Pull Request for Current Branch` | Opens the new-PR page for your pushed feature branch |
| `GroupGit: Open Repository in Browser` | Opens the remote repository's web page |
| `GroupGit: Switch or Create Branch` | Switch to your or a teammate's branch, or start a new `feature/...` branch |
| `GroupGit: Tidy Up After Merge` | Back to `main`, download the merged work, delete the finished branch |
| `GroupGit: Open Getting Started Guide` | Opens the step-by-step walkthrough |
| `GroupGit: Set Submission Deadline` | Sets (or clears) the due date for the sidebar countdown |

### Settings

| Setting | Default | What it does |
|---|---|---|
| `groupgit.showStatusBar` | `true` | Show branch, sync and safety status in the status bar |
| `groupgit.autoFetchMinutes` | `5` | How often to check GitHub for teammates' new commits and notify you (`0` = off) |
| `groupgit.protectedBranches` | `["main", "master", "production", "release"]` | Branches nobody commits to directly; **Share** moves work to a feature branch first |
| `groupgit.submissionDeadline` | `""` | Due date, `YYYY-MM-DD` (end of that day) or `YYYY-MM-DD HH:MM`. Set it in Workspace settings so the whole team sees the same date |

---

## Requirements

- VS Code **1.85** or newer
- Git **2.x** installed and available on your `PATH`
- Works on Windows, macOS and Linux

## Privacy

GroupGit runs entirely on your computer. It sends no data anywhere, collects no telemetry, and needs no account. It talks only to your own Git remote: a read-only `git fetch` when you refresh the sidebar, and pushes/pulls only when you click **Get Latest Updates**, **Share with Team** or **Create & Push Tag**.

## Known limitations

- The first push of `main` to a new remote is done manually (see [Getting started](#getting-started)).
- Secret detection uses patterns, so it catches common key formats but can't guarantee it finds every secret. Always keep real secrets in `.env`.
- Blueprint presets and secret patterns are built in (not configurable yet).
- Pull Request status (open, approved, merged) is not shown in the sidebar yet; GroupGit detects a merge when the branch is deleted on GitHub.
- When **Save My Work** saves only some files, anything you had already staged yourself (outside GroupGit) stays staged but is not part of that save.
- The teammate heads-up uses what GroupGit last downloaded from GitHub (every few minutes, or when you click Refresh), and only checks the 15 most recently updated branches.
- When you open a subfolder of a repository, **Save My Work** still saves changes in the whole repository (shown as `../...` in the changes list), and the folder blueprint applies only to the opened folder.

---

## Development

```bash
npm install          # install dependencies
npm run typecheck    # strict TypeScript check
npm run compile      # build dist/extension.js (use "npm run watch" while editing)
npm test             # activation, webview, link and integration tests on real temp Git repos
```

Press **F5** in VS Code to launch an **Extension Development Host** with GroupGit loaded.

### Project layout

```
src/
  extension.ts            command registration and sidebar message handling
  types.ts                shared types
  deadline.ts             submission deadline parsing and countdown text
  ui/sidebarProvider.ts   sidebar webview host (loads media/sidebar.js + sidebar.css)
  git/gitService.ts       pull / commit / share logic
  git/remoteLinks.ts      remote URL -> web / pull request links (credentials stripped)
  git/commitSuggest.ts    suggested commit type and message from the changed files
  git/rollback.ts         Time Machine
  security/secretGuard.ts secret detection, .gitignore and .env.example helpers
  security/hookInstaller.ts  pre-commit Commit Guard
  security/fileGuard.ts   files too big for GitHub, very large files, generated junk
  structure/              blueprint presets and validator
  conflicts/resolver.ts   conflict parser and resolver webview
  migrator/migrator.ts    project migrator
  wizard/setupWizard.ts   new repo wizard
  submission/packager.ts  pre-flight checks, zip writer, submission tag
  docs/docGenerator.ts    README and viva cheat sheet generator
  analytics/contributions.ts  team health dashboard
media/sidebar.js, .css    sidebar markup, behaviour and styling (VS Code theme variables only)
media/walkthrough/        Getting Started walkthrough pages
test/                     test runner, VS Code mock, activation, webview, link, feature and integration tests
scripts/generate-icon.js  regenerates media/icon.png (npm run icon)
```

### Packaging & publishing

```bash
npm run vsce:package                          # builds groupgit-1.0.0.vsix (production bundle)
code --install-extension groupgit-1.0.0.vsix  # smoke-test the package locally
npx @vscode/vsce@3.2.2 login <publisher-id>
npm run vsce:publish
```

`vsce` is pinned to 3.2.2 because newer releases need Node.js 22.12 or newer.

## Contributing

Issues and pull requests are welcome. Please run `npm run typecheck` and `npm test` before opening a PR.

## License

[MIT](LICENSE)
