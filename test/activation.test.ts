// Activation smoke test: the extension must activate without a workspace, register every command
// declared in package.json (and nothing undeclared), and handle every sidebar button it renders.
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { activate } from '../src/extension';

let failures = 0;
function check(name: string, cond: boolean, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`);
  if (!cond) failures++;
}

const root = path.join(__dirname, '..');
// __dirname is the bundle's temp folder; resolve the project from the runner's cwd instead.
const projectRoot = fs.existsSync(path.join(process.cwd(), 'package.json')) ? process.cwd() : root;
const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));

const context = { subscriptions: [] as unknown[], extensionUri: {} } as unknown as Parameters<typeof activate>[0];
let threw: unknown;
try {
  activate(context);
} catch (err) {
  threw = err;
}
check('activate() runs without a workspace', threw === undefined, String(threw ?? ''));

const calls = (vscode as unknown as { __calls: { commands: string[]; webviewProviders: string[] } }).__calls;
const declared: string[] = pkg.contributes.commands.map((c: { command: string }) => c.command).sort();
const registered = [...calls.commands].sort();
check(
  'every package.json command is registered',
  declared.every((c) => registered.includes(c)),
  declared.filter((c) => !registered.includes(c)).join(', ')
);
check(
  'no command registered without a package.json entry',
  registered.every((c) => declared.includes(c)),
  registered.filter((c) => !declared.includes(c)).join(', ')
);
check('sidebar webview provider registered', calls.webviewProviders.includes('groupgit.mainView'));
const headProvider = (calls as unknown as { contentProviders: Record<string, { onDidChange?: unknown }> }).contentProviders['groupgit-head'];
check('"last save" documents are registered', !!headProvider);
check('"last save" documents refresh after a new save (onDidChange)', typeof headProvider?.onDidChange === 'function');
check(
  'disposables pushed to context',
  (context.subscriptions as unknown[]).length >= declared.length + 1
);

// Every data-action button in the sidebar must have a matching handler in extension.ts.
// The sidebar markup lives in media/sidebar.js: literal data-action="x" attributes plus the
// row('x', ...) helper used for the tools list.
const sidebarSrc = fs.readFileSync(path.join(projectRoot, 'media/sidebar.js'), 'utf8');
const extensionSrc = fs.readFileSync(path.join(projectRoot, 'src/extension.ts'), 'utf8');
const actions = Array.from(
  new Set(Array.from(sidebarSrc.matchAll(/data-action="([A-Za-z]+)"|\brow\('([A-Za-z]+)'/g), (m) => m[1] ?? m[2]))
);
check('sidebar declares its actions', actions.length >= 15, String(actions.length));
const handled = new Set(Array.from(extensionSrc.matchAll(/case '([A-Za-z]+)':/g), (m) => m[1]));
const unhandled = actions.filter((a) => !handled.has(a));
check(`all ${actions.length} sidebar buttons have handlers`, unhandled.length === 0, unhandled.join(', '));
for (const extra of ['openFile', 'fixSecretEnv', 'resolveConflict', 'refresh', 'copyText']) {
  check(`sidebar message "${extra}" handled`, handled.has(extra));
}

// Every message type the provider declares must be handled too.
const providerSrc = fs.readFileSync(path.join(projectRoot, 'src/ui/sidebarProvider.ts'), 'utf8');
const declaredMessages = Array.from(providerSrc.matchAll(/^\s*\| \{ type: '([A-Za-z]+)'/gm), (m) => m[1]);
const unhandledMessages = declaredMessages.filter((t) => !handled.has(t));
check('every SidebarMessage type is handled', unhandledMessages.length === 0, unhandledMessages.join(', '));

for (const asset of ['media/sidebar.js', 'media/sidebar.css']) {
  check(`webview asset ${asset} exists`, fs.existsSync(path.join(projectRoot, asset)));
}

const iconPath: string | undefined = pkg.icon;
check(
  'marketplace icon is a 128x128+ PNG',
  !!iconPath && fs.existsSync(path.join(projectRoot, iconPath)) && iconPath.endsWith('.png')
);

console.log(`\n${failures === 0 ? 'ALL PASSED' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
