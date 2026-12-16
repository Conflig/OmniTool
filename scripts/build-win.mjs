// Packs the Windows installer and portable exe. The output folder comes from OMNITOOL_BUILD_DIR when it is set,
// else `dist`. Jakub keeps it outside OneDrive (2026-12-14): the repo lives in OneDrive, and
// ~900 MB of exes and unpacked app files in dist/ kept OneDrive busy and the PC slow.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
const out = process.env.OMNITOOL_BUILD_DIR || 'dist';
console.log(`electron-builder output: ${out}`);
const r = spawnSync(process.execPath, [createRequire(import.meta.url).resolve('electron-builder/cli.js'), '--win', '--publish', 'never', `-c.directories.output=${out}`], {
  stdio: 'inherit'
});
process.exit(r.status ?? 1);
