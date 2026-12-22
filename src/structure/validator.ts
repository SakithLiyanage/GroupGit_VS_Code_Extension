import * as fs from 'fs';
import * as path from 'path';
import {
  MisplacedFileWarning,
  PresetKey,
  StructureBlueprint,
  StructureRule,
  StructureValidationResult,
} from '../types';
import { STRUCTURE_PRESETS } from './presets';

export const BLUEPRINT_RELATIVE_PATH = '.groupgit/structure.json';

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

/**
 * Generates .groupgit/structure.json from a preset and optionally scaffolds empty directories.
 */
export async function generateBlueprint(
  workspaceRoot: string,
  presetKey: PresetKey,
  createFolders = false
): Promise<string> {
  const preset = STRUCTURE_PRESETS[presetKey];
  const blueprint: StructureBlueprint = {
    ...preset,
    projectName: path.basename(workspaceRoot),
  };

  const groupGitDir = path.join(workspaceRoot, '.groupgit');
  await fs.promises.mkdir(groupGitDir, { recursive: true });

  const targetPath = path.join(workspaceRoot, BLUEPRINT_RELATIVE_PATH);
  await fs.promises.writeFile(targetPath, JSON.stringify(blueprint, null, 2) + '\n', 'utf8');

  if (createFolders) {
    for (const dir of blueprint.directories) {
      const fullDir = path.join(workspaceRoot, ...dir.path.split('/'));
      await fs.promises.mkdir(fullDir, { recursive: true });
    }
  }

  return targetPath;
}

/**
 * Loads and parses .groupgit/structure.json if present.
 */
export async function loadBlueprint(workspaceRoot: string): Promise<{
  blueprint?: StructureBlueprint;
  error?: string;
}> {
  const fullPath = path.join(workspaceRoot, BLUEPRINT_RELATIVE_PATH);
  if (!fs.existsSync(fullPath)) {
    return {};
  }

  try {
    const raw = await fs.promises.readFile(fullPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StructureBlueprint>;
    if (!Array.isArray(parsed.directories)) {
      return { error: '.groupgit/structure.json is missing a valid "directories" array.' };
    }
    return {
      blueprint: {
        version: parsed.version ?? '1.0',
        preset: parsed.preset ?? 'custom',
        projectName: parsed.projectName,
        description: parsed.description ?? '',
        directories: parsed.directories,
        allowedRootFiles: Array.isArray(parsed.allowedRootFiles) ? parsed.allowedRootFiles : [],
        ignore: Array.isArray(parsed.ignore) ? parsed.ignore : ['.git', 'node_modules', 'dist'],
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { error: `Could not read .groupgit/structure.json: ${message}` };
  }
}

/**
 * Recursively lists workspace files while respecting ignored folders.
 */
async function collectWorkspaceFiles(
  workspaceRoot: string,
  ignoreSet: Set<string>,
  currentRelDir = '',
  results: string[] = []
): Promise<string[]> {
  const fullDir = currentRelDir ? path.join(workspaceRoot, currentRelDir) : workspaceRoot;
  let entries: fs.Dirent[];

  try {
    entries = await fs.promises.readdir(fullDir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (ignoreSet.has(entry.name)) {
      continue;
    }

    const relPath = currentRelDir ? `${currentRelDir}/${entry.name}` : entry.name;

    if (entry.isDirectory()) {
      await collectWorkspaceFiles(workspaceRoot, ignoreSet, relPath, results);
    } else if (entry.isFile()) {
      results.push(relPath);
    }
  }

  return results;
}

/**
 * Infers the best matching blueprint folder for a misplaced file using filename hints and extensions.
 */
function suggestDestination(relFilePath: string, rules: StructureRule[]): StructureRule {
  const baseName = path.posix.basename(relFilePath).toLowerCase();
  const ext = path.posix.extname(baseName);

  let bestRule = rules[0];
  let bestScore = -1;

  for (const rule of rules) {
    let score = 0;

    if (rule.fileHints) {
      for (const hint of rule.fileHints) {
        if (baseName.includes(hint.toLowerCase())) {
          score += 5;
        }
      }
    }

    if (rule.extensions && ext) {
      if (rule.extensions.some((allowedExt) => baseName.endsWith(allowedExt.toLowerCase()))) {
        score += 2;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
    }
  }

  return bestRule;
}

/**
 * Validates workspace files (or a specific list of changed files) against .groupgit/structure.json.
 */
export async function validateWorkspaceStructure(
  workspaceRoot: string,
  specificFiles?: string[]
): Promise<StructureValidationResult> {
  const blueprintFullPath = path.join(workspaceRoot, BLUEPRINT_RELATIVE_PATH);
  const { blueprint, error } = await loadBlueprint(workspaceRoot);

  if (error) {
    return {
      hasBlueprint: true,
      blueprintPath: blueprintFullPath,
      missingDirectories: [],
      warnings: [],
      checkedFileCount: 0,
      error,
    };
  }

  if (!blueprint) {
    return {
      hasBlueprint: false,
      blueprintPath: blueprintFullPath,
      missingDirectories: [],
      warnings: [],
      checkedFileCount: 0,
    };
  }

  const normalizedDirs = blueprint.directories.map((d) => ({
    ...d,
    path: toPosix(d.path).replace(/^\/+|\/+$/g, ''),
  }));

  const missingDirectories: string[] = [];
  for (const dir of normalizedDirs) {
    const absDir = path.join(workspaceRoot, ...dir.path.split('/'));
    if (!fs.existsSync(absDir)) {
      missingDirectories.push(dir.path);
    }
  }

  const ignoreSet = new Set<string>([
    '.git',
    '.groupgit',
    'node_modules',
    ...blueprint.ignore.map((i) => i.replace(/^\/+|\/+$/g, '')),
  ]);

  const allowedRootSet = new Set<string>(
    blueprint.allowedRootFiles.map((f) => f.toLowerCase())
  );

  const filesToCheck = specificFiles
    ? specificFiles
        .map(toPosix)
        .filter((f) => {
          const parts = f.split('/');
          return !parts.some((p) => ignoreSet.has(p));
        })
    : await collectWorkspaceFiles(workspaceRoot, ignoreSet);

  const warnings: MisplacedFileWarning[] = [];

  for (const relFile of filesToCheck) {
    const normalizedFile = toPosix(relFile).replace(/^\/+/, '');
    const isRootFile = !normalizedFile.includes('/');

    if (isRootFile) {
      if (allowedRootSet.has(normalizedFile.toLowerCase())) {
        continue;
      }
      // Allow hidden config files like .eslintrc.json, .prettierrc
      if (normalizedFile.startsWith('.') && !normalizedFile.startsWith('.env')) {
        continue;
      }
    }

    const matchesAllowedDir = normalizedDirs.some(
      (dir) => normalizedFile === dir.path || normalizedFile.startsWith(`${dir.path}/`)
    );

    if (!matchesAllowedDir && normalizedDirs.length > 0) {
      const suggestion = suggestDestination(normalizedFile, normalizedDirs);
      const fileName = path.posix.basename(normalizedFile);
      const currentFolder = isRootFile ? 'the project root' : `"${path.posix.dirname(normalizedFile)}/"`;

      warnings.push({
        filePath: normalizedFile,
        reason: `"${fileName}" is in ${currentFolder}, which is outside your team's agreed folders.`,
        suggestedTarget: `${suggestion.path}/${fileName}`,
        suggestedDescription: suggestion.description,
      });
    }
  }

  return {
    hasBlueprint: true,
    blueprintPath: blueprintFullPath,
    presetName: blueprint.preset,
    missingDirectories,
    warnings,
    checkedFileCount: filesToCheck.length,
  };
}
