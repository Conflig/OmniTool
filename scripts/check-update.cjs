const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-test-update-'));
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), 'src/main/releaseUpdate.ts',
  '--module', 'commonjs', '--outDir', temp, '--target', 'es2022', '--esModuleInterop', '--strict', '--skipLibCheck']);
const { selectRelease, verifyInstaller, latest, download } = require(path.join(temp, 'releaseUpdate'));
async function test() {
  if (process.argv[2] === '--live') {
    const gh = process.argv[3];
    const release = await latest(gh, '0.0.0');
    console.log('Latest', release.version);
    await download(gh, temp, release);
    console.log('Downloaded and verified', release.name, release.digest);
    return;
  }
  const digest = 'sha256:' + require('node:crypto').createHash('sha256').update('abc').digest('hex');
  const asset = {name:'OmniTool-Setup-1.10.0.exe', state:'uploaded', size:3, digest};
  const data = {tag_name:'v1.10.0', assets:[asset], body:'Changes'};
  assert.equal(selectRelease(data, '1.9.9').notes, 'Changes');
  assert.equal(selectRelease(data, '1.10.0'), null);
  assert.equal(selectRelease(data, '2.0.0'), null);
  for (const patch of [{prerelease:true}, {draft:true}, {tag_name:'v1.9.2-beta'}, {assets:[]},
    {assets:[{...asset,digest:null}]}, {assets:[{...asset,name:'OmniTool-Portable-1.10.0.exe'}]}]) {
    assert.throws(() => selectRelease({...data,...patch},'1.1.0'));
  }
  const file = path.join(temp,'payload');
  fs.writeFileSync(file, 'abc');
  await verifyInstaller(file, 3, digest);
  await assert.rejects(verifyInstaller(file, 4, digest), /size/);
  fs.writeFileSync(file, 'xyz');
  await assert.rejects(verifyInstaller(file, 3, digest), /checksum/);
  assert.match(fs.readFileSync('electron-builder.yml','utf8'), /runAfterFinish: true/);
  console.log('Passed version ordering, stable installer selection, download integrity and setup launch configuration.');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
