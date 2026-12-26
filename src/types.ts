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

export type ChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';

export interface ChangedFile {
  /** Relative POSIX path */
  path: string;
  kind: ChangeKind;
  /** Previous path of a renamed file */
  from?: string;
}

export interface RecentCommit {
  hash: string;
  message: string;
  author: string;
  relativeDate: string;
}

export interface GitRepoStatus {
  hasWorkspace: boolean;
  workspaceName: string;
  isGitRepo: boolean;
  currentBranch: string;
  isDetachedHead: boolean;
  hasRemote: boolean;
  remoteName?: string;
  /** Remote branch the current branch tracks (e.g. origin/feature/x); undefined if never pushed */
  tracking?: string;
  uncommittedCount: number;
  stagedCount: number;
  untrackedCount: number;
  conflictedFiles: string[];
  /** Files with unsaved (uncommitted) changes, capped for display */
  changedFiles: ChangedFile[];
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
  /** Last few commits on the current branch, newest first */
  recentCommits: RecentCommit[];
  /** Browser link to the repository (credentials stripped), when a remote is connected */
  remoteWebUrl?: string;
  /** Browser link that opens a new pull request for the current feature branch */
  pullRequestUrl?: string;
  /** Set when the current branch was merged/deleted on the remote and can be tidied up */
  cleanup?: MergedBranchInfo;
  /** Recently active branches on the remote: who is working on what */
  teamBranches: TeamBranch[];
  /** Files you are changing that a teammate also changed on a pushed branch */
  overlaps: TeammateOverlap[];
  /** Submission deadline countdown (the `groupgit.submissionDeadline` setting) */
  deadline?: DeadlineInfo;
  lastUpdated: string;
}

/** A branch on the remote with its latest commit's author and age. */
export interface TeamBranch {
  branch: string;
  author: string;
  relativeDate: string;
  /** Unix seconds of the latest commit */
  timestamp: number;
  /** True for the branch the current branch tracks */
  isYours: boolean;
}

/** A teammate's pushed branch that changed some of the files you are working on. */
export interface TeammateOverlap {
  branch: string;
  author: string;
  relativeDate: string;
  /** Folder-relative paths changed on both sides */
  files: string[];
}

export interface DeadlineInfo {
  /** The setting value, e.g. "2027-01-15" or "2027-01-15 17:00" */
  value: string;
  /** "Due in 5 days", "Due in 3 hours", "Overdue by 2 days" */
  label: string;
  /** "Fri, 15 Jan, 17:00" */
  dueText: string;
  tone: 'info' | 'warn' | 'danger';
  overdue: boolean;
}

/** A feature branch whose remote copy is gone (usually: its Pull Request was merged). */
export interface MergedBranchInfo {
  branch: string;
  /** The team's main branch to switch back to (e.g. "main") */
  base: string;
}
