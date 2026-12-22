# GroupGit — Team Git Made Safe for University Projects

Free, open-source, 100% local-first VS Code extension built for university software engineering teams. Zero external servers, zero paid APIs.

---

## Complete Feature Set (All 3 Milestones Implemented)

### Milestone 1: Core MVP
- **Architecture / Folder Blueprint Enforcer** (`src/structure/validator.ts`, `src/structure/presets.ts`): Generates `.groupgit/structure.json` presets (`MVC`, `React + Node`, `Spring Boot`, `Custom`), validates files before commits, and previews where misplaced files belong in plain English.
- **Safe Sync Sidebar** (`src/git/gitService.ts`, `src/ui/sidebarProvider.ts`): Replaces Git jargon with **Get Latest Updates** (`git pull --no-rebase`, safe even when you and a teammate both committed), **Save My Work** (pre-commit guard + guided commit helper), and **Share with Team** (auto-creates `feature/<username>-<task>` from your latest work so `main` stays safe; commits accidentally made on `main` are moved onto the feature branch and local `main` is reset to match the team).
- **Automatic `.env` & Secret Leak Guard** (`src/security/secretGuard.ts`): Blocks commits containing `.env` files, MongoDB/SQL/Redis URIs, AWS/GitHub/OpenAI/Google/Stripe keys, or private keys; offers 1-click `.gitignore` protection and `.env.example` generation. "Share with Team" also re-checks the commits you are about to upload.
- **Commit Guard (git pre-commit hook)** (`src/security/hookInstaller.ts`): The checks above run automatically inside GroupGit's buttons. To also block secrets in commits made from VS Code's Source Control panel, the terminal, or any other Git app, GroupGit installs a small `pre-commit` hook (automatically in the Setup Wizard and Quick Git Init, or via **Install Commit Guard**). It never overwrites an existing hook from another tool such as Husky.

### Milestone 2: Collaboration & Safety
- **Guided Merge Conflict Resolver** (`src/conflicts/resolver.ts`): Detects conflicted files, parses `<<<<<<<` / `=======` / `>>>>>>>` markers (including diff3/zdiff3 `|||||||` sections, preserving CRLF/LF line endings), and opens a side-by-side Webview with **Keep My Version**, **Keep Teammate's Version**, **Combine Both**, and **Mark Resolved & Stage**.
- **One-Click Local Project Migrator** (`src/migrator/migrator.ts`): Maps any local folder against `.groupgit/structure.json`, previews every file copy/move in a dry-run table, keeps subfolders, auto-renames filename collisions safely (never overwrites), skips `.env` secrets, hidden config and files already in place, and migrates in one batch.
- **"Undo Last Mistake" Time Machine** (`src/git/rollback.ts`): Safe pick-list of undo options for unpushed local commits (`git reset --soft HEAD~1`), reversing pushed commits non-destructively (`git revert`), undoing a bad pull (`ORIG_HEAD`, only offered while the pull is your latest action so later work is never lost), or recovering deleted tracked files.

### Milestone 3: Project Lifecycle, Docs & Submission
- **Smart "New Repo" Project Setup Wizard** (`src/wizard/setupWizard.ts`): Scaffolds the team folder layout, `.gitignore`, `README.md`, `.groupgit/structure.json`, initializes `main`, and generates a copyable 1-step clone invite formatted for WhatsApp/team chats.
- **One-Click "Submission Drop" & Pre-Flight Checker** (`src/submission/packager.ts`): Audits `.gitignore`, tracked `node_modules/`/`dist/`/`.env`, hardcoded secrets, and unmerged feature branches; exports a clean `.zip` archive that follows your `.gitignore` (zero external zip dependencies) and optionally creates and pushes Git tag `v1.0-submission`.
- **Auto-Generated `README.md` & Personal Viva Cheat Sheet** (`src/docs/docGenerator.ts`): Parses local `git log` and folder structure to generate a clean `README.md` (asks before replacing an existing one) or personal `VIVA_PREP.md` listing every file, commit, and feature the current user built.
- **Contribution Health Dashboard & PR Helper** (`src/analytics/contributions.ts`): Displays per-member commit counts, top folders owned, and stale branch reminders (>7 days) in the sidebar, and auto-drafts a clean Markdown Pull Request summary after **Share with Team**.

---

## Command Palette Reference (`Ctrl+Shift+P` / `Cmd+Shift+P`)
- `GroupGit: Get Latest Updates (Pull)`
- `GroupGit: Save My Work (Commit)`
- `GroupGit: Share with Team (Push Feature Branch)`
- `GroupGit: Generate Folder Blueprint (structure.json)`
- `GroupGit: Check Folder Structure`
- `GroupGit: Scan for .env & Secrets`
- `GroupGit: Guided Merge Conflict Resolver`
- `GroupGit: One-Click Local Project Migrator`
- `GroupGit: Undo Last Mistake (Time Machine)`
- `GroupGit: Smart New Repo Setup Wizard`
- `GroupGit: Prepare Submission Drop (.zip + Pre-Flight)`
- `GroupGit: Generate README.md or Personal Viva Cheat Sheet`
- `GroupGit: Install Commit Guard (blocks secrets in every commit)`

---

## Local Development & Testing (`F5`)
1. Install dependencies:
   ```bash
   npm install
   ```
2. Type-check and compile:
   ```bash
   npm run typecheck
   npm run compile
   ```
   (Use `npm run watch` for automatic rebuilds while editing.)
3. Run the automated tests (activation smoke test + integration tests against real temporary Git repositories):
   ```bash
   npm test
   ```
4. Press **`F5`** in VS Code to open the **Extension Development Host**.
5. Open any folder or Git repository in the Extension Development Host and click the **GroupGit** icon in the Activity Bar.

---

## Packaging & Publishing to VS Code Marketplace (`vsce`)
1. Verify strict TypeScript types and create the minified production bundle:
   ```bash
   npm run typecheck
   npm run package
   ```
2. Package into a `.vsix` file (runs the production build automatically; `vsce` is pinned to 3.2.2 because newer releases need Node.js 22.12+):
   ```bash
   npm run vsce:package
   ```
3. Install and smoke-test the `.vsix` locally:
   ```bash
   code --install-extension groupgit-1.0.0.vsix
   ```
4. Publish to the VS Code Marketplace:
   ```bash
   npx @vscode/vsce@3.2.2 login <your-publisher-id>
   npm run vsce:publish
   ```
