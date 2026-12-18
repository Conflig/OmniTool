// Standalone regression tests. No vendor processes, real config, accounts or home folders.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'omnitool-stability-'));
const root = path.join(temp, 'Project');
const modules = ['integrationHealth', 'claudeDesktopSessions', 'antigravityProjects', 'configMerge', 'projectSkills', 'terminalLaunch',
  'telemetry/claudeWatcher', 'telemetry/antigravityWatcher', 'telemetry/mindFeed', 'telemetry/quotaWindows', 'usageNotes'];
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
  assert.equal(paths.stripExtendedWinPrefix('\\\\E:\\Projects\\OmniTool'), 'E:\\Projects\\OmniTool');
  assert.equal(paths.fileUriToFsPath('file://E:/Projects/OmniTool'), 'E:/Projects/OmniTool');
  assert.equal(paths.fileUriToFsPath('file:///f%3A/GameDev/snow-1'), 'f:/GameDev/snow-1');
  assert.equal(paths.urlToLocalPath('file://E:/Projects/OmniTool'), 'E:\\Projects\\OmniTool');
  assert.equal(paths.urlToLocalPath('file://e%3A/Projects/OmniTool'), 'e:\\Projects\\OmniTool');
  assert(paths.pathsMatchProject('\\\\E:\\Projects\\OmniTool\\src', 'E:\\Projects\\OmniTool'));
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
assert(!terminalArgs({ vendor: 'antigravity', projectPath: root }).includes('--dangerously-skip-permissions'));
assert(terminalArgs({ vendor: 'antigravity', projectPath: root, antigravityTurbo: true }).includes('--dangerously-skip-permissions'));
assert(terminalArgs({ vendor: 'antigravity', projectPath: root, antigravityTurbo: true }).includes('--remote-control'));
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

// Antigravity subagents, malformed file:// URIs, Project Mind helper linking, and project registry checks
const { DatabaseSync } = require('node:sqlite');
const { pollAntigravityTelemetry } = main('telemetry/antigravityWatcher');
const { buildMindSnapshot } = main('telemetry/mindFeed');
const {
  findRegisteredAntigravityProject,
  resolveAntigravityProjectDisplayName,
  lookupAntigravityConversationTitle
} = main('antigravityProjects');

function pbVarint(n) {
  const out = [];
  let v = n >>> 0;
  while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
  out.push(v);
  return Buffer.from(out);
}
function pbBytes(fieldNo, buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8');
  return Buffer.concat([pbVarint((fieldNo << 3) | 2), pbVarint(b.length), b]);
}

const agyMock = path.join(temp, 'agy-mock');
const agyDir = path.join(agyMock, 'antigravity');
fs.mkdirSync(agyDir, { recursive: true });
const sumDb = new DatabaseSync(path.join(agyDir, 'conversation_summaries.db'));
sumDb.exec(`
  CREATE TABLE conversation_summaries (
    conversation_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    preview TEXT NOT NULL DEFAULT '',
    workspace_uris TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '',
    not_fully_idle NUMERIC NOT NULL DEFAULT 0,
    last_modified_time TEXT NOT NULL,
    agent_name TEXT NOT NULL DEFAULT '',
    parent_conversation_id TEXT NOT NULL DEFAULT '',
    nesting_depth INTEGER NOT NULL DEFAULT 0,
    last_user_input_step_index INTEGER NOT NULL DEFAULT -1,
    raw_summary BLOB
  );
  CREATE TABLE conversation_parents (
    conversation_id TEXT PRIMARY KEY,
    parent_id TEXT NOT NULL
  );
`);
const agyUriTwoSlash = JSON.stringify(['file://' + root.replace(/\\/g, '/').replace(/^\/+/, '')]);
const isoNow = new Date(now).toISOString();
const wfRawSummary = pbBytes(17, Buffer.concat([
  pbBytes(4, pbBytes(1, 'self')),
  pbBytes(6, 'agy-parent'),
  pbBytes(12, pbBytes(1, Buffer.concat([pbBytes(1, 'agy-parent'), pbBytes(4, 'fix-a:world')])))
]));
const ins = sumDb.prepare(`
  INSERT INTO conversation_summaries
  (conversation_id, title, preview, workspace_uris, status, not_fully_idle, last_modified_time,
   agent_name, parent_conversation_id, nesting_depth, last_user_input_step_index, raw_summary)
  VALUES (?, ?, ?, ?, 'CASCADE_RUN_STATUS_IDLE', ?, ?, ?, ?, ?, ?, ?)
`);
ins.run('agy-parent', 'Main Parent Chat', 'Build terrain', agyUriTwoSlash, 0, isoNow, '', '', 0, 2, null);
ins.run('agy-child-sub', '', '', agyUriTwoSlash, 1, isoNow, 'image-generator', 'agy-parent', 1, -1, null);
ins.run('agy-child-wf', '', 'ENVIRONMENT NOTE', agyUriTwoSlash, 1, isoNow, 'self', '', 0, -1, wfRawSummary);
ins.run('agy-child-edge', '', '', agyUriTwoSlash, 0, isoNow, '', '', 0, -1, null);
sumDb.prepare('INSERT INTO conversation_parents (conversation_id, parent_id) VALUES (?, ?)').run('agy-child-edge', 'agy-parent');
sumDb.close();

for (const cid of ['agy-parent', 'agy-child-sub', 'agy-child-wf']) {
  write(path.join(agyDir, 'brain', cid, '.system_generated', 'logs', 'transcript.jsonl'),
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: isoNow, content: '<USER_REQUEST>Work on ' + cid + '</USER_REQUEST>' }) + '\n' +
    JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: isoNow, model: 'gemini-4-carbon', content: 'Done ' + cid }) + '\n');
}

const agyPoll = pollAntigravityTelemetry(agyDir, null, [root], { includeDefaultDirs: false });
assert.equal(agyPoll.sessions.length, 4);
const fgSessions = agyPoll.sessions.filter(paths.isForegroundChatSession);
assert.deepEqual(fgSessions.map(s => s.id), ['agy-parent']);
const subById = Object.fromEntries(agyPoll.sessions.map(s => [s.id, s]));
assert.equal(subById['agy-child-sub'].isSubagent, true);
assert.equal(subById['agy-child-sub'].parentId, 'agy-parent');
assert.equal(subById['agy-child-wf'].isSubagent, true);
assert.equal(subById['agy-child-wf'].parentId, 'agy-parent');
assert.equal(subById['agy-child-wf'].title, 'fix-a:world');
assert.equal(subById['agy-child-edge'].isSubagent, true);
assert.equal(subById['agy-child-edge'].parentId, 'agy-parent');

// Subagents working alone must not inflate foreground usage-alert working chat counts
const subWorkingSnap = {
  sessions: agyPoll.sessions,
  quotas: { antigravity: { geminiFiveHour: { available: true, usedPercent: 95, resetsAtIso: null } } }
};
assert.equal(usageAlerts(subWorkingSnap, now).length, 0);

// Project Mind keeps the parent foreground agent and attaches spawned Antigravity children as linked helpers
const mind = buildMindSnapshot('proj-1', {
  timestamp: now,
  activeProjectPath: root,
  isDemoData: false,
  totalTokPerSec: 0,
  totalTpm: 0,
  sparklineHistory: [],
  modelTallies: [],
  tickerLine: '',
  sessions: agyPoll.sessions,
  workers: agyPoll.workers,
  quotas: {
    claude: { updatedAt: null, fiveHour: { label: '', usedPercent: 0, resetsAtIso: null, available: false }, sevenDay: { label: '', usedPercent: 0, resetsAtIso: null, available: false }, sourceNote: '' },
    codex: { updatedAt: null, planType: null, fiveHour: { label: '', usedPercent: 0, resetsAtIso: null, available: false }, weekly: { label: '', usedPercent: 0, resetsAtIso: null, available: false }, sourceNote: '' },
    antigravity: agyPoll.quota
  }
}, true);
assert.deepEqual(mind.agents.filter(a => a.role === 'foreground').map(a => a.sessionId), ['agy-parent']);
assert.deepEqual(
  mind.agents.filter(a => a.role === 'subagent').map(a => `${a.parentKey}->${a.sessionId}`).sort(),
  ['antigravity:agy-parent->agy-child-sub', 'antigravity:agy-parent->agy-child-wf']
);

// Antigravity Desktop project registry lookup (valid 3-slash preferred over malformed 2-slash duplicate)
const workRepo = path.join(temp, 'snow-1');
fs.mkdirSync(workRepo, { recursive: true });
write(path.join(agyMock, 'config', 'projects', 'dup-bad.json'), {
  id: 'dup-bad',
  name: 'snow-bad',
  projectResources: { resources: [{ folderUri: 'file://' + workRepo.replace(/\\/g, '/').replace(/^\/+/, '') }] }
});
write(path.join(agyMock, 'config', 'projects', 'good.json'), {
  id: 'good',
  name: 'snow-1',
  projectResources: { resources: [{ gitFolder: { folderUri: 'file:///' + workRepo.replace(/\\/g, '/').replace(/^\/+/, '') } }] }
});
const regProj = findRegisteredAntigravityProject(workRepo, { geminiDir: agyMock, agyDataDir: agyDir, includeDefaults: false });
assert.equal(regProj.registered, true);
assert.equal(regProj.projectId, 'good');
assert.equal(
  resolveAntigravityProjectDisplayName({ name: 'SNOW', rootPath: root, workDir: workRepo }, workRepo, {
    geminiDir: agyMock,
    agyDataDir: agyDir,
    includeDefaults: false
  }),
  'snow-1'
);
assert.equal(
  lookupAntigravityConversationTitle('agy-parent', { geminiDir: agyMock, agyDataDir: agyDir, includeDefaults: false }),
  'Main Parent Chat'
);

console.log('Passed project safety, paths, skills, chat order, handoffs, Claude isolation, Antigravity subagents & project sync, usage, tails and compatibility checks.');
