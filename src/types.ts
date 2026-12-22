export type PresetKey = 'mvc' | 'react-node' | 'spring-boot' | 'custom';

export interface StructureRule {
  /** Directory path relative to repo root (POSIX-style, e.g., "src/controllers") */
  path: string;
  /** Plain-English explanation of what belongs in this folder */
  description: string;
  /** Optional filename substrings or patterns that hint a file belongs here */
  fileHints?: string[];
  /** Allowed file extensions (e.g., [".ts", ".js"]) */
  extensions?: string[];
}

export interface StructureBlueprint {
  version: string;
  preset: PresetKey;
  projectName?: string;
  description: string;
  /** Directories required or allowed by the team architecture */
  directories: StructureRule[];
  /** Root-level files allowed without triggering misplaced-file warnings */
  allowedRootFiles: string[];
  /** Folder/file names to skip during validation */
  ignore: string[];
}

export interface MisplacedFileWarning {
  /** Relative POSIX path of the misplaced file */
  filePath: string;
  /** Plain-English reason why it was flagged */
  reason: string;
  /** Suggested target directory or full path preview */
  suggestedTarget: string;
  /** Short plain-English explanation of the suggested folder */
  suggestedDescription: string;
}

export interface StructureValidationResult {
  hasBlueprint: boolean;
  blueprintPath: string;
  presetName?: string;
  missingDirectories: string[];
  warnings: MisplacedFileWarning[];
  checkedFileCount: number;
  error?: string;
}

export type SecretSeverity = 'critical' | 'high';

export interface SecretFinding {
  /** Relative POSIX path */
  filePath: string;
  /** 1-based line number (undefined for whole-file matches like .env) */
  line?: number;
  /** Rule identifier */
  ruleId: string;
  /** Plain-English description */
  message: string;
  /** Redacted preview snippet */
  snippet: string;
  severity: SecretSeverity;
  /** True when the entire file is an environment file (e.g., .env) */
  isEnvFile: boolean;
}

export interface SecretScanResult {
  findings: SecretFinding[];
  scannedFileCount: number;
  hasCriticalOrHigh: boolean;
}

export interface GitRepoStatus {
  hasWorkspace: boolean;
  workspaceName: string;
  isGitRepo: boolean;
  currentBranch: string;
  isDetachedHead: boolean;
  hasRemote: boolean;
  remoteName?: string;
  uncommittedCount: number;
  stagedCount: number;
  untrackedCount: number;
  conflictedFiles: string[];
  behind: number;
  ahead: number;
  isOnProtectedBranch: boolean;
  error?: string;
}

export interface MemberContributionSummary {
  author: string;
  commits: number;
  topFolders: string[];
  lastCommitDate: string;
}

export interface StaleBranchSummary {
  branch: string;
  daysOld: number;
}

export interface ContributionHealthSummary {
  totalCommits: number;
  members: MemberContributionSummary[];
  staleBranches: StaleBranchSummary[];
}

export interface SidebarState {
  git: GitRepoStatus;
  structure: StructureValidationResult;
  secrets: SecretScanResult;
  contributions: ContributionHealthSummary;
  /** True when the GroupGit git pre-commit hook is installed in this repository */
  commitGuardInstalled: boolean;
  lastUpdated: string;
}
