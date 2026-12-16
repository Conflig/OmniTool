// Run from the repo root. Compile into a fresh temp directory and use fictional projects only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'omnitool-wiki-'));
const skill = path.resolve('.claude/skills/workspace-wiki');
const root = path.join(temp, 'Project A');
function write(rel, data) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
}
function build(...args) {
  return execFileSync(process.env.PYTHON || 'python',
    [path.join(skill, 'scripts/build_wiki.py'), '--config', path.join(root, 'wiki.config.json'), ...args],
    { encoding: 'utf8', windowsHide: true });
}
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), 'src/main/wikiEditor.ts',
  'src/main/projectPaths.ts', 'src/main/globalSkills.ts', 'src/renderer/src/utils/markdown.ts',
  '--module', 'commonjs', '--outDir', temp, '--target', 'es2022', '--esModuleInterop', '--strict', '--skipLibCheck']);
const { readWikiArticle, saveWikiArticle, parseWikiProposal, wikiArticlePath } = require(path.join(temp, 'main/wikiEditor'));
const paths = require(path.join(temp, 'main/projectPaths'));
const { linkGlobalSkills } = require(path.join(temp, 'main/globalSkills'));
const { renderMarkdownToHtml } = require(path.join(temp, 'renderer/src/utils/markdown'));

async function run() {
  const project = { rootPath: root, id: 'one' };
  const page = path.join(root, 'wiki/docs/wiki/Demo.html');
  const href = paths.pathToOmniFileUrl(page) + '#demo';
  assert.equal(paths.urlToLocalPath(href), page);
  assert.match(renderMarkdownToHtml('[Read](Demo.md)', { baseUrl: href }), /href="omnitool-file:.*Demo.md"/);
  write('skills/sample/SKILL.md', '# Sample');
  const links = linkGlobalSkills({ globalDir: path.join(root, 'skills'), dryRun: true,
    claudeSkillsDir: path.join(temp, 'mock1'), agentsSkillsDir: path.join(temp, 'mock2') });
  assert.deepEqual(links.skillNames, ['sample']);
  assert(!fs.existsSync(path.join(temp, 'mock1')) && !fs.existsSync(path.join(temp, 'mock2')));

  write('wiki.config.json', fs.readFileSync(path.join(skill, 'templates/wiki.config.json')));
  write('docs/Overview.md', '# Example');
  write('docs/PLAN.md', '# Internal plan');
  write('docs/features/detail.md', '# Internal notes');
  write('docs/unfinished/demo.md', '# Temporary reminder');
  write('docs/wiki/Demo.md', '# Demo\r\n\r\nOriginal.\r\n');
  write('docs/assets/a.txt', 'test asset');
  write('docs/assets/b.txt', 'another asset');
  write('docs/resources/art.resources.json', JSON.stringify({format:'resources',title:'Art',
    sourceRoot:path.join(root, 'docs/assets'), assets:[{id:'one',title:'Example',sources:['a.txt']}]}));
  const result = build();
  assert.match(result, /BROKEN links: 0/);
  const index = fs.readFileSync(path.join(root, 'wiki/search-index.js'), 'utf8');
  assert.match(index, /Demo/);
  assert.doesNotMatch(index, /Internal plan|Internal notes|Temporary reminder/);
  const inventory = fs.readFileSync(path.join(root, 'wiki/resources/_files.html'), 'utf8');
  assert.match(inventory, /b\.txt/);
  assert.doesNotMatch(inventory, /a\.txt/);
  assert.match(fs.readFileSync(path.join(root, 'wiki/resources/art.html'), 'utf8'), /a\.txt/);
  const source = async rel => JSON.parse(build('--page-source', rel));
  assert.equal(await source('index.html'), null);
  assert.equal(await source('resources/_files.html'), null);
  assert.equal(await source('docs/unfinished/demo.html'), null);
  assert.equal(wikiArticlePath(project, 'https://example.org/'), null);
  assert.equal(wikiArticlePath(project, paths.pathToOmniFileUrl(path.join(root, 'docs/PLAN.md'))), null);
  const article = await readWikiArticle(project, href, source);
  assert.equal(article.file, fs.realpathSync.native(path.join(root, 'docs/wiki/Demo.md')));
  const proposal = parseWikiProposal(JSON.stringify({result:JSON.stringify({markdown:'# Demo\n\nUpdated.',issues:['Check']} )}));
  assert.throws(() => parseWikiProposal('{"result":"no article"}'));
  assert.equal(fs.readFileSync(article.file, 'utf8'), article.original);
  assert.throws(() => saveWikiArticle({...project, id:'other'}, article, proposal));
  saveWikiArticle(project, article, proposal);
  assert.equal(fs.readFileSync(article.file, 'utf8'), '# Demo\r\n\r\nUpdated.\r\n');
  assert.throws(() => saveWikiArticle(project, article, proposal), /changed/);
  write('docs/assets/new.txt', 'new asset');
  build();
  assert.match(fs.readFileSync(page, 'utf8'), /Updated\./);
  assert.match(fs.readFileSync(path.join(root, 'wiki/resources/_files.html'), 'utf8'), /new\.txt/);
  assert.match(build('--check'), /Wiki is current/);
  console.log('Passed: reader selection, resource discovery, page mapping, preview, scoped save, stale draft and rebuild.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
