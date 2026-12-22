// Test runner: bundles each test/*.test.ts with esbuild (swapping `vscode` for a mock) and runs it
// with an isolated Git configuration so the developer's global settings cannot affect results.
const esbuild = require('esbuild');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const testDir = __dirname;
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'groupgit-tests-'));
const emptyGitConfig = path.join(outDir, 'empty.gitconfig');
fs.writeFileSync(emptyGitConfig, '');

const tests = fs.readdirSync(testDir).filter((f) => f.endsWith('.test.ts')).sort();
let failed = 0;

for (const file of tests) {
  const outfile = path.join(outDir, file.replace(/\.ts$/, '.js'));
  esbuild.buildSync({
    entryPoints: [path.join(testDir, file)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    alias: { vscode: path.join(testDir, 'vscode-mock.js') },
    logLevel: 'warning',
  });

  console.log(`\n=== ${file} ===`);
  const result = spawnSync(process.execPath, [outfile], {
    stdio: 'inherit',
    cwd: path.join(testDir, '..'),
    env: { ...process.env, GIT_CONFIG_GLOBAL: emptyGitConfig, GIT_CONFIG_NOSYSTEM: '1' },
  });
  if (result.status !== 0) {
    failed++;
  }
}

fs.rmSync(outDir, { recursive: true, force: true });
console.log(`\n${failed === 0 ? 'All test files passed.' : `${failed} test file(s) failed.`}`);
process.exit(failed === 0 ? 0 : 1);
