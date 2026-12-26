import { ChangedFile } from '../types';

export interface CommitSuggestion {
  /** Conventional commit type: feat, fix, style, refactor, test, docs or chore */
  type: string;
  /** Short plain-English description, e.g. "update login and navbar" */
  description: string;
}

const DOC = /(\.(md|mdx|txt|rst|adoc)$)|(^|\/)docs?\//i;
const STYLE = /\.(css|scss|sass|less|styl)$/i;
const TEST = /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[a-z0-9]+$/i;
const CONFIG =
  /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|tsconfig[^/]*\.json|\.gitignore|\.gitattributes|\.editorconfig|\.env\.example|dockerfile|docker-compose[^/]*\.ya?ml|requirements[^/]*\.txt|pom\.xml|build\.gradle|[^/]*\.config\.[a-z]+|\.[^/]+rc(\.[a-z]+)?)$|(^|\/)\.(github|vscode|groupgit)\//i;

function baseName(p: string): string {
  const clean = p.replace(/\/+$/, '');
  const name = clean.slice(clean.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function listNames(names: string[]): string {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more files`;
}

/**
 * Guesses a commit type and description from the files being saved. Only a starting point:
 * the student can always change it, but most saves no longer start from an empty box.
 */
export function suggestCommitMessage(files: ChangedFile[]): CommitSuggestion {
  if (files.length === 0) {
    return { type: 'chore', description: 'update project files' };
  }
  const paths = files.map((f) => f.path.replace(/\\/g, '/'));
  const every = (re: RegExp) => paths.every((p) => re.test(p));

  const allNew = files.every((f) => f.kind === 'added' || f.kind === 'untracked');
  const allDeleted = files.every((f) => f.kind === 'deleted');
  const allRenamed = files.every((f) => f.kind === 'renamed');

  let type: string;
  if (every(TEST)) type = 'test';
  else if (every(DOC)) type = 'docs';
  else if (every(STYLE)) type = 'style';
  else if (every(CONFIG)) type = 'chore';
  else if (allDeleted || allRenamed) type = 'refactor';
  else if (files.some((f) => f.kind === 'added' || f.kind === 'untracked')) type = 'feat';
  else type = 'fix';

  const verb = allNew ? 'add' : allDeleted ? 'remove' : allRenamed ? 'move' : 'update';
  const names = Array.from(new Set(paths.map(baseName).filter(Boolean)));
  let description = `${verb} ${listNames(names)}`;
  if (description.length > 90) {
    description = `${verb} ${names.length} files`;
  }
  return { type, description };
}
