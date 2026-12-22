import * as fs from 'fs';
import * as path from 'path';
import simpleGit from 'simple-git';
import * as vscode from 'vscode';
import { loadBlueprint } from '../structure/validator';

interface DetectedStack {
  technologies: string[];
  runCommands: string[];
}

function detectTechStack(workspaceRoot: string): DetectedStack {
  const technologies: string[] = [];
  const runCommands: string[] = [];

  const pkgPath = path.join(workspaceRoot, 'package.json');
  if (fs.existsSync(pkgPath)) {
    technologies.push('Node.js');
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (allDeps.react) technologies.push('React');
      if (allDeps.next) technologies.push('Next.js');
      if (allDeps.express) technologies.push('Express');
      if (allDeps.typescript) technologies.push('TypeScript');
      if (allDeps.mongoose || allDeps.mongodb) technologies.push('MongoDB');
      if (allDeps.prisma) technologies.push('Prisma');
      if (allDeps.tailwindcss) technologies.push('Tailwind CSS');

      runCommands.push('npm install');
      if (pkg.scripts?.dev) runCommands.push('npm run dev');
      else if (pkg.scripts?.start) runCommands.push('npm start');
      else if (pkg.scripts?.compile) runCommands.push('npm run compile');
    } catch {
      runCommands.push('npm install');
    }
  }

  if (fs.existsSync(path.join(workspaceRoot, 'pom.xml'))) {
    technologies.push('Java', 'Maven / Spring Boot');
    runCommands.push('mvn spring-boot:run');
  } else if (fs.existsSync(path.join(workspaceRoot, 'build.gradle'))) {
    technologies.push('Java', 'Gradle');
    runCommands.push('./gradlew bootRun');
  }

  if (fs.existsSync(path.join(workspaceRoot, 'requirements.txt'))) {
    technologies.push('Python');
    runCommands.push('pip install -r requirements.txt');
  }

  if (technologies.length === 0) {
    technologies.push('General Software Project');
  }
  if (runCommands.length === 0) {
    runCommands.push('# Add your project start command here');
  }

  return { technologies, runCommands };
}

function buildTopLevelTree(workspaceRoot: string): string {
  const ignored = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.next', 'target', '__pycache__']);
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(workspaceRoot, { withFileTypes: true });
  } catch {
    return '';
  }

  const lines: string[] = [`${path.basename(workspaceRoot)}/`];
  const sorted = entries
    .filter((e) => !ignored.has(e.name))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));

  for (const entry of sorted) {
    lines.push(`├── ${entry.name}${entry.isDirectory() ? '/' : ''}`);
  }
  return lines.join('\n');
}

/**
 * Auto-generates a clean team README.md from folder layout, tech stack, and git log.
 */
export async function generateTeamReadme(
  workspaceRoot: string,
  outputFileName = 'README.md'
): Promise<string> {
  const projectName = path.basename(workspaceRoot);
  const stack = detectTechStack(workspaceRoot);
  const tree = buildTopLevelTree(workspaceRoot);
  const { blueprint } = await loadBlueprint(workspaceRoot);

  const contributors = new Map<string, number>();
  const git = simpleGit({ baseDir: workspaceRoot });
  if (await git.checkIsRepo()) {
    try {
      const log = await git.log({ maxCount: 5000 });
      for (const c of log.all) {
        const name = c.author_name || 'Unknown';
        contributors.set(name, (contributors.get(name) ?? 0) + 1);
      }
    } catch {
      // Empty repo
    }
  }

  const contributorLines =
    contributors.size > 0
      ? Array.from(contributors.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([name, count]) => `- **${name}** — ${count} commit(s)`)
          .join('\n')
      : '- No commits recorded yet.';

  const blueprintSection = blueprint
    ? [
        '## Team Architecture Blueprint',
        `Preset: **${blueprint.preset}** — ${blueprint.description}`,
        '',
        '| Directory | Responsibility |',
        '| --- | --- |',
        ...blueprint.directories.map((d) => `| \`${d.path}/\` | ${d.description} |`),
      ].join('\n')
    : '';

  const content = [
    `# ${projectName}`,
    '',
    '## Tech Stack',
    stack.technologies.map((t) => `- ${t}`).join('\n'),
    '',
    '## Project Structure',
    '```text',
    tree,
    '```',
    '',
    blueprintSection,
    blueprintSection ? '' : undefined,
    '## Getting Started',
    '```bash',
    ...stack.runCommands,
    '```',
    '',
    '## Contributors',
    contributorLines,
    '',
    '---',
    '_Generated locally by **GroupGit**._',
  ]
    .filter((line) => line !== undefined)
    .join('\n') + '\n';

  const readmePath = path.join(workspaceRoot, outputFileName);
  await fs.promises.writeFile(readmePath, content, 'utf8');
  return readmePath;
}

/**
 * Generates a Personal Viva Cheat Sheet (VIVA_PREP.md) summarizing the current student's commits and files.
 */
export async function generatePersonalVivaSheet(workspaceRoot: string): Promise<string> {
  const git = simpleGit({ baseDir: workspaceRoot });
  const isRepo = await git.checkIsRepo();
  if (!isRepo) {
    throw new Error('This folder is not a Git repository yet.');
  }

  const userName = ((await git.getConfig('user.name')).value ?? '').trim();
  const userEmail = ((await git.getConfig('user.email')).value ?? '').trim();

  if (!userName && !userEmail) {
    throw new Error(
      'Git user.name and user.email are not set. Run git config user.name "Your Name" first.'
    );
  }

  const log = await git.log({ maxCount: 5000 });
  const myCommits = log.all.filter((c) => {
    const matchEmail =
      userEmail && c.author_email.toLowerCase() === userEmail.toLowerCase();
    const matchName =
      userName && c.author_name.toLowerCase() === userName.toLowerCase();
    return Boolean(matchEmail || matchName);
  });

  const touchedFiles = new Map<string, number>();
  const commitBullets: string[] = [];

  for (const commit of myCommits) {
    const shortHash = commit.hash.slice(0, 7);
    const dateStr = commit.date ? commit.date.slice(0, 10) : '';
    commitBullets.push(`- **${dateStr}** (\`${shortHash}\`): ${commit.message}`);

    try {
      const filesRaw = await git.raw([
        'diff-tree',
        '--root', // include files added by the very first commit
        '--no-commit-id',
        '--name-only',
        '-r',
        commit.hash,
      ]);
      filesRaw
        .split(/\r?\n/)
        .map((f) => f.trim())
        .filter(Boolean)
        .forEach((f) => {
          touchedFiles.set(f, (touchedFiles.get(f) ?? 0) + 1);
        });
    } catch {
      // Ignore root commit diff-tree issues
    }
  }

  const sortedFiles = Array.from(touchedFiles.entries()).sort((a, b) => b[1] - a[1]);
  const topFolders = new Set(
    sortedFiles.map((f) => (f[0].includes('/') ? f[0].split('/')[0] : '(root)'))
  );

  const displayUser = userName || userEmail;
  const content = [
    `# Personal Viva Cheat Sheet — ${displayUser}`,
    '',
    `> Project: **${path.basename(workspaceRoot)}** | Generated: ${new Date().toLocaleDateString()}`,
    '',
    '## Summary of My Contributions',
    `- **Total Commits:** ${myCommits.length}`,
    `- **Unique Files Worked On:** ${sortedFiles.length}`,
    `- **Key Areas / Folders Owned:** ${topFolders.size > 0 ? Array.from(topFolders).join(', ') : 'None yet'}`,
    '',
    '## Files I Built or Modified',
    sortedFiles.length > 0
      ? sortedFiles.map(([file, count]) => `- \`${file}\` (touched in ${count} commit(s))`).join('\n')
      : '- No personal commits found matching your Git identity yet.',
    '',
    '## Features & Commit Timeline (My Work)',
    commitBullets.length > 0
      ? commitBullets.join('\n')
      : '- Commit your changes with **Save My Work** and re-run this generator.',
    '',
    '## Quick Viva Talking Points',
    `1. **What part did you build?** Focus on \`${Array.from(topFolders).slice(0, 3).join('`, `') || 'your assigned modules'}\` across ${sortedFiles.length} file(s).`,
    '2. **How did your team collaborate safely?** Worked on personal `feature/<name>-<task>` branches, validated folder architecture via `.groupgit/structure.json`, and guarded secrets before committing.',
    '3. **Walkthrough tip:** Open your top 3 most-edited files above so you can explain their logic clearly during Q&A.',
    '',
  ].join('\n');

  const outPath = path.join(workspaceRoot, 'VIVA_PREP.md');
  await fs.promises.writeFile(outPath, content, 'utf8');
  return outPath;
}

/**
 * Interactive picker to generate README.md or Personal Viva Cheat Sheet.
 */
export async function runDocsGenerator(workspaceRoot: string): Promise<void> {
  const picked = await vscode.window.showQuickPick(
    [
      {
        label: 'Generate / Update Team README.md',
        description: 'Tech stack, folder tree, run steps, and contributor list',
        id: 'readme',
      },
      {
        label: 'Generate Personal Viva Cheat Sheet (VIVA_PREP.md)',
        description: 'Every file, commit, and feature you personally built',
        id: 'viva',
      },
    ],
    {
      title: 'GroupGit: Documentation & Viva Generator',
      placeHolder: 'Choose what to generate from local git history',
    }
  );

  if (!picked) {
    return;
  }

  try {
    let filePath: string;
    if (picked.id === 'readme') {
      let outputName = 'README.md';
      if (fs.existsSync(path.join(workspaceRoot, outputName))) {
        const choice = await vscode.window.showWarningMessage(
          'README.md already exists. Replacing it will erase everything your team wrote in it.',
          { modal: true },
          'Save as README.generated.md',
          'Replace README.md'
        );
        if (!choice) {
          return;
        }
        if (choice === 'Save as README.generated.md') {
          outputName = 'README.generated.md';
        }
      }
      filePath = await generateTeamReadme(workspaceRoot, outputName);
    } else {
      filePath = await generatePersonalVivaSheet(workspaceRoot);
    }
    const doc = await vscode.workspace.openTextDocument(filePath);
    await vscode.window.showTextDocument(doc);
    vscode.window.showInformationMessage(`Generated ${path.basename(filePath)}!`);
  } catch (err) {
    vscode.window.showErrorMessage(
      `Could not generate document: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
