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
      `No conflict markers (<<<<<<<) remain in "${normalizedRel}".`,
      { modal: true, detail: 'Mark the file as resolved and stage it so you can save your work?' },
      'Mark Resolved & Stage'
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
    `Resolve: ${path.posix.basename(normalizedRel)}`,
    vscode.ViewColumn.Active,
    { enableScripts: true, retainContextWhenHidden: true }
  );

  panel.webview.html = buildResolverHtml(panel.webview, parsed);

  panel.webview.onDidReceiveMessage(
    async (msg: { type: string; choices?: Record<string, ConflictChoice> }) => {
      if (msg.type === 'openInEditor') {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absPath));
        await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
        return;
      }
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
          void panel.webview.postMessage({ type: 'applyFailed' });
          return;
        }
        numericChoices[block.index] = picked;
      }

      try {
        // The file may have been edited by hand since the panel opened; never overwrite that.
        const current = await fs.promises.readFile(absPath, 'utf8');
        if (current !== raw) {
          void panel.webview.postMessage({ type: 'applyFailed' });
          const reopen = await vscode.window.showWarningMessage(
            `"${normalizedRel}" changed since this resolver opened.`,
            { modal: true, detail: 'Reload the resolver so your choices apply to the latest version of the file.' },
            'Reload Resolver'
          );
          if (reopen === 'Reload Resolver') {
            panel.dispose();
            await openConflictResolverPanel(workspaceRoot, relFilePath, onResolved);
          }
          return;
        }
        const resolvedText = applyConflictChoices(parsed, numericChoices);
        await fs.promises.writeFile(absPath, resolvedText, 'utf8');
        await simpleGit({ baseDir: workspaceRoot }).add(normalizedRel);

        vscode.window.showInformationMessage(
          `Resolved ${parsed.blocks.length} conflict(s) in "${normalizedRel}" and staged the file. Click "Save My Work" to finish the merge.`
        );
        panel.dispose();
        if (onResolved) {
          await onResolved();
        }
      } catch (err) {
        void panel.webview.postMessage({ type: 'applyFailed' });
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

/** JSON that is safe to embed inside a <script> element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildResolverHtml(
  webview: vscode.Webview,
  parsed: ParsedConflictFile
): string {
  const nonce = crypto.randomBytes(16).toString('hex');
  const blockData = parsed.blocks.map((b) => ({
    mine: b.mineLineCount > 0 ? b.mineContent : null,
    theirs: b.theirsLineCount > 0 ? b.theirsContent : null,
  }));

  const cardsHtml = parsed.blocks
    .map(
      (b) => `
    <section class="card" data-block="${b.index}">
      <header class="card-head">
        <div>
          <div class="card-title">Conflict ${b.index + 1} of ${parsed.blocks.length}</div>
          <div class="card-sub">Lines ${b.startLine}–${b.endLine}</div>
        </div>
        <span class="pill" id="pill-${b.index}">Choose an option</span>
      </header>
      <div class="sides">
        <div class="pane mine">
          <div class="pane-title"><span class="dot"></span>Your version <span class="ref">${escapeHtml(b.mineLabel)}</span></div>
          <pre>${b.mineLineCount > 0 ? escapeHtml(b.mineContent) : '<span class="nothing">(nothing: your side removed these lines)</span>'}</pre>
        </div>
        <div class="pane theirs">
          <div class="pane-title"><span class="dot"></span>Teammate's version <span class="ref">${escapeHtml(b.theirsLabel)}</span></div>
          <pre>${b.theirsLineCount > 0 ? escapeHtml(b.theirsContent) : '<span class="nothing">(nothing: their side removed these lines)</span>'}</pre>
        </div>
      </div>
      <div class="actions" role="radiogroup" aria-label="Choose a version for conflict ${b.index + 1}">
        <button class="choice" data-index="${b.index}" data-choice="mine" role="radio" aria-checked="false">Keep mine</button>
        <button class="choice" data-index="${b.index}" data-choice="theirs" role="radio" aria-checked="false">Keep teammate's</button>
        <button class="choice" data-index="${b.index}" data-choice="both" role="radio" aria-checked="false">Keep both</button>
      </div>
      <div class="preview" id="preview-${b.index}" hidden>
        <div class="pane-title">Result</div>
        <pre></pre>
      </div>
    </section>`
    )
    .join('\n');

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <title>Guided Merge Conflict Resolver</title>
  <style>
    :root {
      --border: var(--vscode-widget-border, var(--vscode-panel-border, rgba(127,127,127,0.3)));
      --muted: var(--vscode-descriptionForeground);
      --mine: var(--vscode-charts-green, #4caf50);
      --theirs: var(--vscode-charts-blue, #3794ff);
      --ok: var(--vscode-charts-green, #4caf50);
      --warn: var(--vscode-charts-yellow, #d7ba7d);
      --surface: var(--vscode-editorWidget-background, rgba(127,127,127,0.06));
    }
    * { box-sizing: border-box; }
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      margin: 0;
      padding: 22px 26px 0;
    }
    .wrap { max-width: 1180px; margin: 0 auto; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; margin-bottom: 18px; }
    h1 { font-size: 19px; font-weight: 600; margin: 0 0 4px; }
    .subtitle { color: var(--muted); font-size: 13px; }
    .subtitle code { font-family: var(--vscode-editor-font-family); }
    .toolbar { display: flex; gap: 6px; flex-wrap: wrap; }
    .help {
      display: flex; gap: 10px; align-items: flex-start;
      padding: 10px 12px; margin-bottom: 16px; border-radius: 8px; font-size: 12.5px;
      border: 1px solid color-mix(in srgb, var(--theirs) 35%, transparent);
      background: color-mix(in srgb, var(--theirs) 8%, transparent);
    }
    .card {
      border: 1px solid var(--border);
      border-radius: 10px;
      margin-bottom: 16px;
      overflow: hidden;
      background: var(--surface);
      transition: border-color .15s ease;
    }
    .card.done { border-color: color-mix(in srgb, var(--ok) 55%, var(--border)); }
    .card-head { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--border); }
    .card-title { font-weight: 600; }
    .card-sub { color: var(--muted); font-size: 11.5px; }
    .pill { font-size: 11px; font-weight: 600; padding: 2px 9px; border-radius: 999px; color: var(--warn); background: color-mix(in srgb, var(--warn) 15%, transparent); white-space: nowrap; }
    .pill.ready { color: var(--ok); background: color-mix(in srgb, var(--ok) 15%, transparent); }
    .sides { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: var(--border); }
    @media (max-width: 700px) { .sides { grid-template-columns: 1fr; } }
    .pane, .preview { background: var(--vscode-editor-background); padding: 10px 14px; overflow-x: auto; min-width: 0; }
    .pane.mine { box-shadow: inset 3px 0 0 var(--mine); }
    .pane.theirs { box-shadow: inset 3px 0 0 var(--theirs); }
    .pane-title { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .3px; margin-bottom: 6px; color: var(--muted); }
    .pane.mine .pane-title { color: var(--mine); }
    .pane.theirs .pane-title { color: var(--theirs); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
    .ref { font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--muted); font-family: var(--vscode-editor-font-family); }
    pre { margin: 0; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size, 12px); white-space: pre-wrap; word-break: break-word; line-height: 1.5; }
    .nothing { color: var(--muted); font-style: italic; }
    .preview { border-top: 1px dashed var(--border); }
    .actions { display: flex; gap: 6px; padding: 10px 14px; flex-wrap: wrap; border-top: 1px solid var(--border); }
    button {
      font: inherit; font-size: 12px; font-weight: 600;
      padding: 6px 13px; border-radius: 6px; cursor: pointer;
      border: 1px solid var(--border);
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    button:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
    button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
    .choice[aria-checked="true"] { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-color: var(--vscode-focusBorder); }
    .ghost { background: transparent; }
    .footer {
      position: sticky; bottom: 0;
      display: flex; justify-content: space-between; align-items: center; gap: 12px;
      padding: 12px 0 16px; margin-top: 4px;
      background: var(--vscode-editor-background);
      border-top: 1px solid var(--border);
    }
    .progress { display: flex; align-items: center; gap: 10px; font-size: 12.5px; color: var(--muted); }
    .bar { width: 140px; height: 5px; border-radius: 999px; background: color-mix(in srgb, var(--vscode-foreground) 10%, transparent); overflow: hidden; }
    .bar > span { display: block; height: 100%; width: 0; background: var(--ok); transition: width .25s ease; }
    .primary { padding: 8px 18px; font-size: 13px; border: none; background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
    button:disabled { opacity: .45; cursor: default; }
    button { transition: background .15s ease, border-color .15s ease, transform .08s ease; }
    button:active:not(:disabled) { transform: scale(.97); }
    .card { animation: rise .35s cubic-bezier(.2,.8,.2,1) both; }
    .card:nth-of-type(2) { animation-delay: .05s; }
    .card:nth-of-type(3) { animation-delay: .1s; }
    .card:nth-of-type(n+4) { animation-delay: .15s; }
    .card.done { animation: rise .35s cubic-bezier(.2,.8,.2,1) both, glow .9s ease .05s; }
    .help { animation: rise .3s ease both; }
    .pill { transition: color .2s ease, background .2s ease; }
    @keyframes rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
    @keyframes glow { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ok) 45%, transparent); } 100% { box-shadow: 0 0 0 8px transparent; } }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <div>
        <h1>Resolve merge conflicts</h1>
        <div class="subtitle"><code>${escapeHtml(parsed.relPath)}</code> · ${parsed.blocks.length} conflict(s)</div>
      </div>
      <div class="toolbar">
        <button class="ghost" id="allMine">Keep all mine</button>
        <button class="ghost" id="allTheirs">Keep all teammate's</button>
        <button class="ghost" id="openEditor" title="Open the file next to this panel and edit the markers yourself">Edit manually</button>
      </div>
    </div>

    <div class="help">
      <div>You and a teammate changed the same lines. For each conflict, pick the version to keep, or keep both when the
      changes add different things. Then click <strong>Apply &amp; Stage</strong>, and <strong>Save My Work</strong> to finish.</div>
    </div>

    ${cardsHtml}

    <div class="footer">
      <div class="progress"><div class="bar"><span id="bar"></span></div><span id="progressText">0 of ${parsed.blocks.length} decided</span></div>
      <button id="applyBtn" class="primary" disabled>Apply &amp; Stage</button>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const blocks = ${scriptJson(blockData)};
    const total = blocks.length;
    const choices = {};
    const labels = { mine: 'Keeping yours', theirs: "Keeping teammate's", both: 'Keeping both' };
    const applyBtn = document.getElementById('applyBtn');

    function resultText(i, choice) {
      const b = blocks[i];
      const parts = [];
      if ((choice === 'mine' || choice === 'both') && b.mine !== null) parts.push(b.mine);
      if ((choice === 'theirs' || choice === 'both') && b.theirs !== null) parts.push(b.theirs);
      return parts.length ? parts.join('\\n') : '(these lines will be removed)';
    }

    function choose(idx, choice) {
      choices[idx] = choice;
      document.querySelectorAll('.choice[data-index="' + idx + '"]').forEach((el) => {
        el.setAttribute('aria-checked', String(el.getAttribute('data-choice') === choice));
      });
      const pill = document.getElementById('pill-' + idx);
      pill.textContent = labels[choice];
      pill.classList.add('ready');
      document.querySelector('.card[data-block="' + idx + '"]').classList.add('done');
      const preview = document.getElementById('preview-' + idx);
      preview.hidden = false;
      preview.querySelector('pre').textContent = resultText(Number(idx), choice);
      update();
    }

    function update() {
      const count = Object.keys(choices).length;
      document.getElementById('progressText').textContent = count + ' of ' + total + ' decided';
      document.getElementById('bar').style.width = Math.round((count / total) * 100) + '%';
      applyBtn.disabled = count < total;
    }

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.choice');
      if (btn) choose(btn.getAttribute('data-index'), btn.getAttribute('data-choice'));
    });
    document.getElementById('allMine').addEventListener('click', () => blocks.forEach((_, i) => choose(String(i), 'mine')));
    document.getElementById('allTheirs').addEventListener('click', () => blocks.forEach((_, i) => choose(String(i), 'theirs')));
    document.getElementById('openEditor').addEventListener('click', () => vscode.postMessage({ type: 'openInEditor' }));

    applyBtn.addEventListener('click', () => {
      applyBtn.disabled = true;
      applyBtn.textContent = 'Applying…';
      vscode.postMessage({ type: 'applyAndStage', choices });
    });

    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'applyFailed') {
        applyBtn.textContent = 'Apply & Stage';
        update();
      }
    });
  </script>
</body>
</html>`;
}
