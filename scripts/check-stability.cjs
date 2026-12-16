// Standalone regression tests. No vendor processes, real config, accounts or home folders.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'omnitool-stability-'));
const root = path.join(temp, 'Project');
const modules = ['integrationHealth', 'claudeDesktopSessions', 'configMerge', 'projectSkills', 'terminalLaunch',
  'telemetry/claudeWatcher', 'telemetry/quotaWindows', 'usageNotes'];
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), ...modules.map(m => 'src/main/' + m + '.ts'),
  'src/renderer/src/utils/chatOrder.ts', '--outDir', temp, '--module', 'commonjs', '--target', 'es2022',
  '--esModuleInterop', '--strict', '--skipLibCheck'], { stdio: 'inherit' });
const main = name => require(path.join(temp, 'main', name));
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
const paths = main('projectPaths');
if (process.platform === 'win32') {
  const unc = '\\\\files\\team\\A #1\\index.html';
  assert.equal(paths.urlToLocalPath(paths.pathToOmniFileUrl(unc)), unc);
}
const { mergeProjectsFromDisk, newProjectMergeState } = main('configMerge');
const a = { id: 'one', rootPath: root };
const b = { id: 'two', rootPath: path.join(temp, 'Other') };
const disk = { projects: [a, b] };
const stale = { projects: [a], activeProjectId: a.id };
const state = newProjectMergeState(disk);
assert.deepEqual(mergeProjectsFromDisk(stale, disk, state), [b]);
state.removed.add(a.id);
mergeProjectsFromDisk(stale, disk, state);
assert.deepEqual(stale.projects, [b]);
assert.equal(stale.activeProjectId, b.id);

const skill = (dir, name) => path.join(root, dir, 'skills', name, 'SKILL.md');
write(skill('.claude', 'demo'), 'sample');
write(skill('.agents', 'clash'), 'mine');
write(skill('.claude', 'clash'), 'other');
const { syncProjectSkills } = main('projectSkills');
assert.equal(syncProjectSkills(root).ok, false);
assert.equal(fs.readFileSync(skill('.agents', 'demo'), 'utf8'), 'sample');
assert.equal(fs.readFileSync(skill('.agents', 'clash'), 'utf8'), 'mine');
assert(!fs.lstatSync(path.join(root, '.agents', 'skills')).isSymbolicLink());

const { orderedChats, moveChat } = require(path.join(temp, 'renderer/src/utils/chatOrder'));
const rows = ['b','c','a'].map(id => ({ id, vendor: 'claude' }));
const order = { rows: ['claude:a','claude:b','claude:c'], pins: ['claude:c'] };
assert.deepEqual(orderedChats(rows, order).map(s => s.id), ['c','a','b']);
assert.deepEqual(orderedChats(rows, moveChat(order, 'claude:b', 'claude:a')).map(s => s.id), ['c','b','a']);
const { terminalArgs } = main('terminalLaunch');
for (const vendor of ['codex', 'claude']) {
  const prompt = "Read the file named 'test & example'";
  assert(terminalArgs({ vendor, projectPath: root, prompt }).includes(prompt));
}
const file = path.join(temp, 'tail.jsonl');
const { readRecentCompleteJsonlLines: tail } = main('telemetry/jsonlTail');
write(file, '{"n":1}\n{"n":2}');
assert.deepEqual(tail(file), [{n:1}]);
assert.equal(tail(file), tail(file));
fs.appendFileSync(file, '\n');
assert.equal(tail(file).length, 2);

const { readClaudeScope } = main('claudeDesktopSessions');
const { pollClaudeTelemetry } = main('telemetry/claudeWatcher');
const desktop = path.join(temp, 'Desktop');
const config = path.join(desktop, 'config.json');
const account = id => write(config, { lastKnownAccountUuid: id, lastActiveOrgUuid: 'org-' + id });
const now = Date.now();
for (const id of ['one','two','nocwd']) {
  const owner = id === 'nocwd' ? 'one' : id;
  write(path.join(desktop, 'claude-code-sessions', owner, 'org-' + owner, 'local_' + id + '.json'),
    { sessionId: 'local_' + id, cliSessionId: id, title: 'Test ' + id });
  const reply = (n) => JSON.stringify({ type: 'assistant', cwd: id === 'nocwd' ? undefined : root,
    message: { id: 'reply-' + n, usage: { input_tokens: n, cache_read_input_tokens: 10 } } });
  write(path.join(temp,'projects','Project',id + '.jsonl'), reply(800) + '\n' + reply(40) + '\n');
}
write(path.join(desktop, 'plan-usage-history.json'), { samples: [
  { org:'org-one', t:now-5, u:{fh:95,sd:20} }, { org:'org-two', t:now, u:{fh:0,sd:48} },
  { org:'org-one', t:now-10, u:{fh:98,sd:80} }] });
const poll = () => pollClaudeTelemetry(temp, [root], readClaudeScope([desktop]));
account('one');
const first = poll();
assert.deepEqual(first.sessions.map(s => s.id), ['one']);
assert.equal(first.workers[0].contextUsed, 50);
assert.equal(first.quota.fiveHour.usedPercent, 95);
const { usageAlerts } = main('usageNotes');
const snapshot = { profileKey:'one', sessions:[{vendor:'claude',status:'working'}], quotas:{ claude:first.quota } };
assert.equal(usageAlerts(snapshot,now).length, 1);
assert.equal(usageAlerts(snapshot,now + 3600000).length, 0);
account('two');
const second = poll();
assert.deepEqual(second.sessions.map(s => s.id), ['two']);
assert.equal(second.quota.fiveHour.available, true);
assert.equal(second.quota.fiveHour.usedPercent, 0);
write(config, '{');
assert.equal(poll().sessions.length, 0);
assert.equal(poll().quota.fiveHour.available, false);
assert.equal(main('telemetry/quotaWindows').settleWindow({ available:true, resetsAtIso:new Date(now-1).toISOString() }, now).available, false);

const { readBaseline, classify, recordChecks } = main('integrationHealth');
const check = (v, issues=[], broken=false) => classify('codex', v, readBaseline(temp), issues, broken);
assert.equal(check('1').state, 'Unverified');
recordChecks(temp, [check('1')]);
assert.equal(check('2').state, 'Updated');
recordChecks(temp, [check('2')], {vendor:'codex',version:'1'});
assert.equal(check('2').state, 'Updated');
recordChecks(temp, [check('2')], {vendor:'codex',version:'2'});
assert.equal(check('2').state, 'Verified');
assert.equal(check('2',['schema']).state, 'Degraded');
assert.equal(check('3',['launch'],true).state, 'Broken');
console.log('Passed project safety, paths, skills, chat order, handoffs, Claude isolation, usage, tails and compatibility checks.');
