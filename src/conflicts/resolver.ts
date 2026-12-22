import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import simpleGit from 'simple-git';
import * as vscode from 'vscode';

export type ConflictChoice = 'mine' | 'theirs' | 'both';

export interface ConflictBlock {
  index: number;
  startLine: number;
  endLine: number;
  mineLabel: string;
  theirsLabel: string;
  mineContent: string;
  theirsContent: string;
  mineLineCount: number;
  theirsLineCount: number;
}

export interface ParsedConflictFile {
  relPath: string;
  absPath: string;
  blocks: ConflictBlock[];
  segments: Array<{ type: 'text'; content: string } | { type: 'conflict'; blockIndex: number }>;
  /** Original line ending of the file, preserved when writing the resolved result */
  eol: '\n' | '\r\n';
}

/**
 * Parses standard Git merge conflict markers (<<<<<<<, =======, >>>>>>>) from file text.
 */
export function parseConflictContent(
  relPath: string,
  absPath: string,
  raw: string
): ParsedConflictFile {
  const lines = raw.split(/\r?\n/);
  const blocks: ConflictBlock[] = [];
  const segments: ParsedConflictFile['segments'] = [];

  let textBuffer: string[] = [];
  let i = 0;

  const flushText = () => {
    if (textBuffer.length > 0) {
      segments.push({ type: 'text', content: textBuffer.join('\n') });
      textBuffer = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('<<<<<<<')) {
      const startLine = i + 1;
      const mineLabel = line.replace(/^<<<<<<<\s*/, '').trim() || 'My Version (HEAD)';
      const mineLines: string[] = [];
      const theirsLines: string[] = [];
      let theirsLabel = "Teammate's Version";
      // 'base' is the common-ancestor section that diff3/zdiff3 conflict styles add between
      // "|||||||" and "=======". It belongs to neither side, so it is skipped.
      let state: 'mine' | 'base' | 'theirs' = 'mine';
      let closed = false;

      let j = i + 1;
      while (j < lines.length) {
        const cur = lines[j];
        if (state === 'mine' && cur.startsWith('|||||||')) {
          state = 'base';
        } else if ((state === 'mine' || state === 'base') && cur.startsWith('=======')) {
          state = 'theirs';
        } else if (state === 'base') {
          // skip common-ancestor lines
        } else if (state === 'theirs' && cur.startsWith('>>>>>>>')) {
          theirsLabel = cur.replace(/^>>>>>>>\s*/, '').trim() || "Teammate's Version";
          closed = true;
          break;
        } else if (state === 'mine') {
          mineLines.push(cur);
        } else {
          theirsLines.push(cur);
        }
        j++;
      }

      if (closed) {
        flushText();
        const blockIndex = blocks.length;
        blocks.push({
          index: blockIndex,
          startLine,
          endLine: j + 1,
          mineLabel,
          theirsLabel,
          mineContent: mineLines.join('\n'),
          theirsContent: theirsLines.join('\n'),
          mineLineCount: mineLines.length,
          theirsLineCount: theirsLines.length,
        });
        segments.push({ type: 'conflict', blockIndex });
        i = j + 1;
        continue;
      }
    }

    textBuffer.push(line);
    i++;
  }

  flushText();
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  return { relPath, absPath, blocks, segments, eol };
}

/**
 * Reconstructs file content after user selects a choice for each conflict block.
 */
export function applyConflictChoices(
  parsed: ParsedConflictFile,
  choices: Record<number, ConflictChoice>
): string {
  const parts: string[] = [];

  for (const seg of parsed.segments) {
    if (seg.type === 'text') {
      parts.push(seg.content);
    } else {
      const block = parsed.blocks[seg.blockIndex];
      const choice = choices[seg.blockIndex] ?? 'mine';
      // A side with zero lines must contribute nothing (not an empty line).
      const pieces: string[] = [];
      if ((choice === 'mine' || choice === 'both') && block.mineLineCount > 0) {
        pieces.push(block.mineContent);
      }
      if ((choice === 'theirs' || choice === 'both') && block.theirsLineCount > 0) {
        pieces.push(block.theirsContent);
      }
      if (pieces.length > 0) {
        parts.push(pieces.join('\n'));
      }
    }
  }

  return parts.join('\n').replace(/\n/g, parsed.eol);
}

/**
 * Opens the Guided Merge Conflict Resolver Webview panel for a conflicted file.
 */
export async function openConflictResolverPanel(
  workspaceRoot: string,
  relFilePath: string,
  onResolved?: () => Promise<void>
): Promise<void> {
  const normalizedRel = relFilePath.replace(/\\/g, '/');
  const absPath = path.join(workspaceRoot, ...normalizedRel.split('/'));

  if (!fs.existsSync(absPath)) {
    vscode.window.showErrorMessage(`Conflicted file not found: ${normalizedRel}`);
    return;
  }

  const raw = await fs.promises.readFile(absPath, 'utf8');
  const parsed = parseConflictContent(normalizedRel, absPath, raw);

  if (parsed.blocks.length === 0) {
    const choice = await vscode.window.showInformationMessage(
      `No conflict markers (<<<<<<<) remain in "${normalizedRel}". Mark it as resolved and stage?`,
      'Mark Resolved & Stage',
      'Cancel'
    );
    if (choice === 'Mark Resolved & Stage') {
      await simpleGit({ baseDir: workspaceRoot }).add(normalizedRel);
      vscode.window.showInformationMessage(`Staged resolved file "${normalizedRel}".`);
      if (onResolved) {
        await onResolved();
      }
    }
    return;
  }

  const panel = vscode.window.createWebviewPanel(
    'groupgit.conflictResolver',
    `Resolve Conflicts: ${path.posix.basename(normalizedRel)}`,
    vscode.ViewColumn.Active,
    { enableScripts: true }
  );

  panel.webview.html = buildResolverHtml(panel.webview, parsed);

  panel.webview.onDidReceiveMessage(
    async (msg: { type: string; choices?: Record<string, ConflictChoice> }) => {
      if (msg.type !== 'applyAndStage' || !msg.choices) {
        return;
      }

      const numericChoices: Record<number, ConflictChoice> = {};
      for (const block of parsed.blocks) {
        const picked = msg.choices[String(block.index)];
        if (!picked) {
          vscode.window.showWarningMessage(
            `Please choose an option for Conflict #${block.index + 1} before staging.`
          );
          return;
        }
        numericChoices[block.index] = picked;
      }

      try {
        const resolvedText = applyConflictChoices(parsed, numericChoices);
        await fs.promises.writeFile(absPath, resolvedText, 'utf8');
        await simpleGit({ baseDir: workspaceRoot }).add(normalizedRel);

        vscode.window.showInformationMessage(
          `Resolved ${parsed.blocks.length} conflict(s) in "${normalizedRel}" and staged the file!`
        );
        panel.dispose();
        if (onResolved) {
          await onResolved();
        }
      } catch (err) {
        vscode.window.showErrorMessage(
          `Failed to save resolved file: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildResolverHtml(
  webview: vscode.Webview,
  parsed: ParsedConflictFile
): string {
  const nonce = crypto.randomBytes(16).toString('hex');

  const cardsHtml = parsed.blocks
    .map(
      (b) => `
    <div class="conflict-card" data-block="${b.index}">
      <div class="conflict-header">
        <span>Conflict #${b.index + 1} (Lines ${b.startLine}–${b.endLine})</span>
        <span class="status-pill" id="pill-${b.index}">Choose an option</span>
      </div>
      <div class="side-by-side">
        <div class="pane mine">
          <div class="pane-title">My Version (${escapeHtml(b.mineLabel)})</div>
          <pre>${escapeHtml(b.mineContent || '(empty)')}</pre>
        </div>
        <div class="pane theirs">
          <div class="pane-title">Teammate's Version (${escapeHtml(b.theirsLabel)})</div>
          <pre>${escapeHtml(b.theirsContent || '(empty)')}</pre>
        </div>
      </div>
      <div class="actions">
        <button class="choice-btn" data-index="${b.index}" data-choice="mine">Keep My Version</button>
        <button class="choice-btn" data-index="${b.index}" data-choice="theirs">Keep Teammate's Version</button>
        <button class="choice-btn" data-index="${b.index}" data-choice="both">Combine Both</button>
      </div>
    </div>`
    )
    .join('\n');

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <title>Guided Merge Conflict Resolver</title>
  <style>
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 18px 22px;
      max-width: 1100px;
      margin: 0 auto;
    }
    h1 { font-size: 18px; margin: 0 0 6px 0; }
    .subtitle { color: var(--vscode-descriptionForeground); margin-bottom: 18px; font-size: 13px; }
    .conflict-card {
      border: 1px solid var(--vscode-panel-border, rgba(127,127,127,0.3));
      border-radius: 8px;
      margin-bottom: 16px;
      overflow: hidden;
      background: var(--vscode-sideBar-background);
    }
    .conflict-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 14px;
      font-weight: 600;
      border-bottom: 1px solid var(--vscode-panel-border, rgba(127,127,127,0.25));
    }
    .status-pill {
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 10px;
      background: rgba(204, 167, 0, 0.2);
      color: var(--vscode-editorWarning-foreground, #cca700);
    }
    .status-pill.ready {
      background: rgba(56, 138, 52, 0.2);
      color: var(--vscode-testing-iconPassed, #388a34);
    }
    .side-by-side {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1px;
      background: var(--vscode-panel-border, rgba(127,127,127,0.25));
    }
    .pane {
      background: var(--vscode-editor-background);
      padding: 10px 12px;
      overflow-x: auto;
    }
    .pane-title {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      margin-bottom: 6px;
      color: var(--vscode-descriptionForeground);
    }
    .pane.mine .pane-title { color: var(--vscode-gitDecoration-addedResourceForeground, #73c991); }
    .pane.theirs .pane-title { color: var(--vscode-textLink-foreground, #3794ff); }
    pre {
      margin: 0;
      font-family: var(--vscode-editor-font-family);
      font-size: 12px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .actions {
      display: flex;
      gap: 8px;
      padding: 10px 14px;
      flex-wrap: wrap;
    }
    .choice-btn {
      padding: 6px 12px;
      border-radius: 4px;
      border: 1px solid var(--vscode-panel-border, rgba(127,127,127,0.35));
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      cursor: pointer;
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
    }
    .choice-btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
    .choice-btn.selected {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border-color: var(--vscode-focusBorder);
    }
    .footer-bar {
      position: sticky;
      bottom: 0;
      background: var(--vscode-editor-background);
      border-top: 1px solid var(--vscode-panel-border, rgba(127,127,127,0.3));
      padding: 12px 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .primary-btn {
      padding: 9px 16px;
      border-radius: 4px;
      border: none;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      font-weight: 600;
      font-size: 13px;
      cursor: pointer;
    }
    .primary-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .primary-btn:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
  </style>
</head>
<body>
  <h1>Guided Merge Conflict Resolver</h1>
  <div class="subtitle">File: <code>${escapeHtml(parsed.relPath)}</code> — Pick which version to keep for each conflict, then click <strong>Mark Resolved &amp; Stage</strong>.</div>

  ${cardsHtml}

  <div class="footer-bar">
    <span id="progressText">0 of ${parsed.blocks.length} conflict(s) decided</span>
    <button id="applyBtn" class="primary-btn" disabled>Mark Resolved &amp; Stage</button>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const total = ${parsed.blocks.length};
    const choices = {};
    const labels = {
      mine: 'Keeping My Version',
      theirs: "Keeping Teammate's Version",
      both: 'Combining Both',
    };

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.choice-btn');
      if (!btn) return;
      const idx = btn.getAttribute('data-index');
      const choice = btn.getAttribute('data-choice');
      choices[idx] = choice;

      document.querySelectorAll('.choice-btn[data-index="' + idx + '"]').forEach((el) => {
        el.classList.toggle('selected', el === btn);
      });

      const pill = document.getElementById('pill-' + idx);
      if (pill) {
        pill.textContent = labels[choice];
        pill.classList.add('ready');
      }

      const count = Object.keys(choices).length;
      document.getElementById('progressText').textContent = count + ' of ' + total + ' conflict(s) decided';
      document.getElementById('applyBtn').disabled = count < total;
    });

    document.getElementById('applyBtn').addEventListener('click', () => {
      vscode.postMessage({ type: 'applyAndStage', choices });
    });
  </script>
</body>
</html>`;
}
