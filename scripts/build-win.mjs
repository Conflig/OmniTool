// Packs the portable Windows exe. The output folder comes from OMNITOOL_BUILD_DIR when it is set,
// else `dist`. Jakub keeps it outside OneDrive (2026-12-14): the repo lives in OneDrive, and
// ~900 MB of exes and unpacked app files in dist/ kept OneDrive busy and the PC slow.
import { spawnSync } from 'node:child_process';
const out = process.env.OMNITOOL_BUILD_DIR || 'dist';
console.log(`electron-builder output: ${out}`);
const r = spawnSync('npx', ['electron-builder', '--win', 'portable', `-c.directories.output=${out}`], {
  stdio: 'inherit',
  shell: true
});
process.exit(r.status ?? 1);
