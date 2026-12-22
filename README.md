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
| "I committed the wrong thing, help!" | The **Time Machine** offers only the undo options that are safe right now. |
| The submission zip contains `node_modules` and secrets | The **Submission Drop** checks the project first, then builds a clean `.zip`. |
| "What did *you* actually build?" in the viva | The **Viva Cheat Sheet** lists every file and commit you wrote. |

---

## Getting started

1. Install **GroupGit** from the Extensions view (`Ctrl+Shift+X`).
2. Make sure [Git](https://git-scm.com/downloads) is installed and on your `PATH`.
3. Open your project folder in VS Code.
4. Click the **GroupGit** icon in the Activity Bar.
5. Then do one of these:
   - **Starting a new project?** Click **Smart New Repo Setup Wizard**. It creates the folders, `.gitignore`, `README.md` and blueprint, then gives you an invite message to paste into the team chat.
   - **Already have a Git repo?** Click **Create Folder Blueprint** to agree on a folder layout. Then use **Get Latest Updates**, **Save My Work** and **Share with Team** as your daily workflow.
   - **Folder isn't a Git repo yet?** Click **Quick Git Init**.

> First push: after the wizard, connect your GitHub/GitLab repository once with
> `git remote add origin <url>` and `git push -u origin main`. After that, GroupGit's buttons handle everything.

---

## Features

### The daily workflow: Safe Sync

The sidebar's **Safe Sync** card shows your current branch and replaces Git jargon with four buttons:

- **Get Latest Updates** fetches and merges your team's newest work (`git pull --no-rebase`). Untracked files never block it. If your branch doesn't exist on the remote yet, it tells you to share first instead of showing a raw Git error.
- **Save My Work** runs the secret and folder checks, then helps you write a commit message.
- **Share with Team** creates `feature/<your-name>-<task>` from your latest work and pushes it.
  - If you accidentally committed on `main`, those commits move to the feature branch and local `main` is reset to match the team.
  - It never overwrites an existing branch that has different history; it picks a free name such as `-2` instead.
  - Afterwards it drafts a Markdown pull-request summary you can paste into GitHub.
- **Undo Last Mistake** opens the Time Machine (see below).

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
- For each conflict, choose **Keep My Version**, **Keep Teammate's Version** or **Combine Both**, then click **Mark Resolved & Stage**.
- Understands diff3/zdiff3 conflict style and keeps your file's CRLF/LF line endings.

### "Undo Last Mistake" Time Machine

The Time Machine shows only the options that are safe right now:

| Option | What it does |
|---|---|
| Undo last unpushed commit | `git reset --soft HEAD~1`. Your changes stay in the editor. |
| Reverse a pushed commit | `git revert` creates a new commit, so teammates' history is never rewritten. Handles merge commits. |
| Undo a bad pull | Offered only while the pull is your latest action, so later work is never lost. |
| Recover deleted files | Restores tracked files you deleted by mistake. |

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

Shows commits per member, the folders each person mainly works in, and reminders about branches with no activity for more than 7 days.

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

---

## Requirements

- VS Code **1.85** or newer
- Git **2.x** installed and available on your `PATH`
- Works on Windows, macOS and Linux

## Privacy

GroupGit runs entirely on your computer. It sends no data anywhere, collects no telemetry, and needs no account. It talks only to your own Git remote, and only when you click **Get Latest Updates**, **Share with Team** or **Push Tag**.

## Known limitations

- The first push of `main` to a new remote is done manually (see [Getting started](#getting-started)).
- Secret detection uses patterns, so it catches common key formats but can't guarantee it finds every secret. Always keep real secrets in `.env`.
- There are no user settings yet. Blueprint presets and secret patterns are built in.

---

## Development

```bash
npm install          # install dependencies
npm run typecheck    # strict TypeScript check
npm run compile      # build dist/extension.js (use "npm run watch" while editing)
npm test             # activation smoke test + integration tests on real temp Git repos
```

Press **F5** in VS Code to launch an **Extension Development Host** with GroupGit loaded.

### Project layout

```
src/
  extension.ts            command registration and sidebar message handling
  types.ts                shared types
  ui/sidebarProvider.ts   sidebar webview
  git/gitService.ts       pull / commit / share logic
  git/rollback.ts         Time Machine
  security/secretGuard.ts secret detection, .gitignore and .env.example helpers
  security/hookInstaller.ts  pre-commit Commit Guard
  structure/              blueprint presets and validator
  conflicts/resolver.ts   conflict parser and resolver webview
  migrator/migrator.ts    project migrator
  wizard/setupWizard.ts   new repo wizard
  submission/packager.ts  pre-flight checks, zip writer, submission tag
  docs/docGenerator.ts    README and viva cheat sheet generator
  analytics/contributions.ts  team health dashboard
test/                     test runner, VS Code mock, activation and integration tests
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
