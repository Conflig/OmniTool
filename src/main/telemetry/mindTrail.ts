// The steps the Mind view draws, read from an agent's own transcript (Claude Code .jsonl,
// Codex rollout-*.jsonl, Antigravity transcript.jsonl): each prompt, each tool call with the
// file, search, command or site it touched, each readable thought and each reply, in order.
// Tool calls carry the prompt they answered (`turn`) so the view can link a question to its
// files. File steps say whether they read or edited the file; edits carry the lines they added
// and removed.
//
// Ported from the MIT-licensed constellation plugin (see THIRD_PARTY_NOTICES.md). Strictly
// read-only and Electron-free, so it can be tested with plain Node on real transcripts.
import path from 'node:path';
import type { MindPlanItem, MindTrailEvent, MindTrailGroup } from '../../shared/types';

type Rec = Record<string, any>;
type Agent = 'claude' | 'codex' | 'antigravity';
type Step = Partial<MindTrailEvent> & { tool: string; group: MindTrailGroup };

// A thought step keeps its full text for the inspector, within reason.
const THOUGHT_LIMIT = 20000;
const oneLine = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// ---- Transcript helpers ----

// Codex writes an agent message's parts as `Text`, its user messages as `text`.
export const textParts = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.filter((part) => ['text', 'input_text', 'output_text'].includes(String(part?.type).toLowerCase())).map((part) => part.text || '').join('\n')
      : '';

// A Codex reasoning item's readable text: its content, text or summary, each a string or a list
// of parts. Encrypted reasoning has an empty summary and gives ''. Never call string methods on
// these fields directly: an array there once made every Codex chat unreadable.
export const reasoningText = (item: Rec | null | undefined): string =>
  [item?.content, item?.text, item?.summary, item?.summary_text, item?.raw_content]
    .map((value) => (typeof value === 'string' ? value : Array.isArray(value) ? value.map((part) => (typeof part === 'string' ? part : part?.text || part?.thinking || '')).join('\n') : ''))
    .find((text) => text.trim())?.trim() || '';

// A bracketed paste is recorded inside matching <pasted_content id="…"> tags; show the text.
export function unwrapPastes(text: string): string {
  return text.replace(/<pasted_content id="([^"\n]{1,40})">\n?([\s\S]*?)\n?<\/pasted_content id="\1">/g, '$2').trim();
}

// Text the CLI itself put in the user's turn (task notifications, slash command echoes,
// injected instructions and environment). The Mind view does not draw these as prompts.
export function systemEvent(text: string, origin?: Rec): boolean {
  const value = text.trim();
  if (/^(?:<local-command-caveat>|# AGENTS\.md instructions for |<environment_context>|<user_instructions>|<external_codex_apps_open_page>|<ADDITIONAL_METADATA>|<USER_SETTINGS_CHANGE>)/.test(value)) return true;
  if (/^<(?:task-notification|command-(?:name|message)|bash-input|local-command-stdout|bash-stdout|bash-stderr)>/.test(value)) return true;
  if (/^(?:The following is a <SYSTEM_MESSAGE>|<SYSTEM_MESSAGE>)/.test(value)) return true;
  if ((origin?.kind && origin.kind !== 'human') || /^<(?:system-reminder|relay|wake|project_claude_message)[\s>]/.test(value)) return true;
  return false;
}

// A Claude Code rewind keeps the session file: the new prompt gets the same parent as the prompt
// it replaces, and what was written from that prompt on is no longer part of the conversation.
export function activeBranch(records: Rec[]): Rec[] {
  const prompts = new Map<unknown, number>();
  const rewound = new Set<number>();
  records.forEach((item, index) => {
    if (item.type !== 'user' || item.isSidechain || item.isMeta || !('parentUuid' in item)) return;
    if (Array.isArray(item.message?.content) && item.message.content.some((part: Rec) => part.type === 'tool_result')) return;
    const parent = item.parentUuid ?? null;
    if (prompts.has(parent)) for (let earlier = prompts.get(parent)!; earlier < index; earlier++) if (records[earlier].uuid && !records[earlier].isSidechain) rewound.add(earlier);
    prompts.set(parent, index);
  });
  return rewound.size ? records.filter((_, index) => !rewound.has(index)) : records;
}

// ---- Steps ----

const editTools = /^(Edit|MultiEdit|Write|NotebookEdit|edit_file|write_file)$/;
const lineCount = (text: unknown) => {
  const value = String(text ?? '').replace(/\n$/, '');
  return value ? value.split('\n').length : 0;
};

// Lines an edit adds and removes, judged from its input. Lines shared at the start and end are not counted.
function lineDiff(before: unknown, after: unknown) {
  const a = before ? String(before).split('\n') : [];
  const b = after ? String(after).split('\n') : [];
  let start = 0;
  let end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { added: b.length - start - end, removed: a.length - start - end };
}

function inputChange(tool: string, input: Rec) {
  if (tool === 'MultiEdit' && Array.isArray(input.edits))
    return input.edits.reduce((sum: { added: number; removed: number }, edit: Rec) => {
      const diff = lineDiff(edit?.old_string, edit?.new_string);
      return { added: sum.added + diff.added, removed: sum.removed + diff.removed };
    }, { added: 0, removed: 0 });
  if (tool === 'Edit') return lineDiff(input.old_string, input.new_string);
  if (tool === 'Write') return { added: lineCount(input.content), removed: 0 };
  return { added: input.edit_mode === 'delete' ? 0 : lineCount(input.new_source), removed: 0 };
}

// Claude Code records the real diff with the result; it replaces the estimate from the input.
// Records are slimmed on read (mindFeed.ts): a hunk keeps only each line's first character.
function patchChange(hunks: Rec[]) {
  const lines: string[] = hunks.flatMap((hunk) => (Array.isArray(hunk?.lines) ? hunk.lines : []));
  return { added: lines.filter((line) => String(line).startsWith('+')).length, removed: lines.filter((line) => String(line).startsWith('-')).length };
}

function codexPatchFiles(patch: string) {
  const files: { path: string; added: number; removed: number }[] = [];
  let file: { path: string; added: number; removed: number } | null = null;
  for (const line of patch.split('\n')) {
    const head = line.match(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/);
    if (head) {
      file = { path: head[1].trim(), added: 0, removed: 0 };
      files.push(file);
      continue;
    }
    if (!file || line.startsWith('***')) continue;
    if (line.startsWith('+')) file.added++;
    else if (line.startsWith('-')) file.removed++;
  }
  return files;
}

// A command as a person would read it: its first line without the shell wrapper or a leading
// `cd … &&`, and long paths cut to their last part.
export function readableCommand(command: unknown): string {
  let text = String(command).split('\n')[0].trim();
  text = text
    .replace(/^"?[\w:\\/. -]*?(?:pwsh|powershell|bash|sh|cmd)(?:\.exe)?"?\s+(?:-(?:NoProfile|NonInteractive|lc|c|Command)\s+|\/c\s+)+/i, '')
    .replace(/^(['"])(.*)\1$/, '$2');
  for (let before = ''; before !== text; ) {
    before = text;
    text = text.replace(/^(?:cd|Set-Location)\s+("[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/i, '');
  }
  return text.replace(/(?<![^\s=])(["']?)(?:[^\s"'\\/]*[\\/]){2,}([^\s"'\\/]*)\1/g, (_p, quote, last) => `${quote}…/${last}${quote}`);
}

// Codex orchestration scripts: describe them without evaluating the JavaScript or inventing intent.
function scriptLabel(name: string, input: Rec): { target: string; detail: string } | null {
  const tool = String(name).split('__').pop()!.split('.').pop()!;
  const source = input.code ?? input.command ?? input.cmd;
  if (!['exec', 'js'].includes(tool) || typeof source !== 'string') return null;
  const code = source.slice(0, 32000);
  const explicit =
    [input.description, input.title].find((value) => typeof value === 'string' && value.trim()) ||
    code.split(/\r?\n/).slice(0, 8).map((line) => line.match(/^\s*\/\/\s*(?:MAP):\s*(.+)$/i)?.[1]).find(Boolean);
  if (explicit) return { target: String(explicit).trim().replace(/\s+/g, ' ').slice(0, 120), detail: 'Activity description supplied by the agent' };
  const labels: string[] = [];
  const add = (label: string) => { if (!labels.includes(label)) labels.push(label); };
  if (/\btools\.exec_command\s*\(/.test(code)) {
    const commands = [...code.matchAll(/(?:["']?cmd["']?)\s*:\s*["']([^\r\n]*)/g)].map((match) => match[1]);
    for (const command of commands) {
      if (/^(?:Get-Content|cat|head|tail)\b/.test(command)) add('Read project files');
      else if (/^(?:rg|grep|Select-String)\b/.test(command)) add('Search project files');
      else if (/^git\s+(?:status|diff|log|show)\b/.test(command)) add('Review project changes');
      else if (/^(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|lint|typecheck)\b/.test(command)) add('Run project checks');
      else if (/^(?:npm|pnpm|yarn)\s+(?:run\s+)?build\b/.test(command)) add('Build the project');
      else add('Run local project commands');
    }
    if (!commands.length) add('Run local project commands');
  }
  if (/\btools\.apply_patch\s*\(/.test(code)) add('Update project files');
  if (/\btools\.view_image\s*\(/.test(code)) add('Inspect an image');
  if (/\btools\.web__run\s*\(/.test(code)) add('Look up reference information');
  if (/\btools\.(?:write_stdin|wait)\s*\(/.test(code)) add('Check progress of running work');
  return {
    target: labels.length > 2 ? `${labels[0]} and ${labels.length - 1} other actions` : labels.join(' and ') || 'Run tools for this step',
    detail: 'Activity label inferred from recorded tool calls'
  };
}

// Antigravity's shortened transcript.jsonl serializes every arg value as a JSON string.
// Unwrap only when every entry is a string that parses cleanly as JSON.
export function antigravityArgs(raw: unknown): Rec {
  let obj: unknown = raw;
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj); } catch { return {}; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const entries = Object.entries(obj as Rec);
  if (!entries.length || !entries.every(([, value]) => typeof value === 'string')) return obj as Rec;
  try {
    return Object.fromEntries(entries.map(([key, value]) => [key, JSON.parse(value as string)]));
  } catch {
    return obj as Rec;
  }
}

export function antigravityToolResult(records: Rec[], plannerIndex: number, stepIndex: number | null | undefined, toolIndex: number): Rec | null {
  if (stepIndex != null) {
    const target = stepIndex + 1 + toolIndex;
    for (let j = plannerIndex + 1; j < records.length; j++) {
      const r = records[j];
      if (r.type === 'GENERIC' && r.step_index === target) return r;
    }
  }
  const fallback = records[plannerIndex + 1 + toolIndex];
  return fallback?.type === 'GENERIC' && (stepIndex == null || fallback.step_index == null) ? fallback : null;
}

export function antigravityFailed(result: Rec | null, toolName: string): boolean {
  if (!result) return false;
  if (result.status === 'ERROR') return true;
  if (toolName === 'run_command') return /^(?:(?:Created|Completed) At:[^\r\n]*\r?\n)*Command exited with code [1-9]\d*/.test(String(result.content || '').slice(0, 400));
  return false;
}

// A search's results (title and address, at most ten) and a fetch's HTTP status and size.
function webLinks(result: Rec | undefined): { title: string; url: string }[] {
  if (!Array.isArray(result?.results)) return [];
  const links: { title: string; url: string }[] = [];
  for (const block of result!.results)
    for (const item of Array.isArray(block?.content) ? block.content : []) {
      if (typeof item?.url !== 'string' || links.some((link) => link.url === item.url)) continue;
      links.push({ title: oneLine(item.title || item.url, 120), url: item.url.slice(0, 400) });
      if (links.length === 10) return links;
    }
  return links;
}
const webFacts = (result: Rec | undefined) =>
  Number.isFinite(result?.code) ? { http: { code: Number(result!.code), bytes: Number.isFinite(result!.bytes) ? Number(result!.bytes) : 0 } } : {};

// A step that goes through an MCP server keeps its usual shape and also carries the server,
// so the map can draw it as an app link.
function trailTool(name: string, input: Rec, agent: Agent): Step[] {
  let server = /^mcp__(.+?)__/.exec(String(name || ''))?.[1];
  let toolName = name;
  let toolInput = input;
  if (!server && (name === 'call_mcp_tool' || name === 'list_resources' || name === 'read_resource' || String(name).startsWith('mcp_'))) {
    if (name === 'call_mcp_tool') {
      server = input?.ServerName;
      toolName = input?.ToolName || name;
      toolInput = input?.Arguments || {};
    } else if (name === 'list_resources' || name === 'read_resource') {
      server = input?.ServerName;
    } else {
      const parts = String(name).slice(4).split('_');
      server = parts[0];
      toolName = parts.slice(1).join('_') || name;
    }
  }
  const steps = trailStep(toolName, toolInput && typeof toolInput === 'object' ? toolInput : {}, agent);
  if (!server) return steps;
  const app = String(server).replace(/^(?:plugin|claude)_/, '').slice(0, 40);
  return steps.map((step) => ({ ...step, mcp: app, ...(step.group === 'tool' ? { group: 'mcp' as const } : {}) }));
}

function trailStep(name: string, input: Rec, agent: Agent): Step[] {
  const tool = String(name || 'Tool').split('__').pop()!.slice(0, 60);
  const script = agent === 'codex' ? scriptLabel(name, input) : null;
  if (script) {
    const source = String(input.code ?? input.command ?? input.cmd);
    return [{ tool, group: 'shell', ...script, technical: source.slice(0, 4000) }];
  }
  const rawFile = input.file_path || input.notebook_path || (agent === 'antigravity' ? input.Path || input.path : null);
  const file = typeof rawFile === 'string' ? rawFile.replace(/^["']|["']$/g, '').trim() : null;
  if (typeof file === 'string' && file) {
    let diff: { added: number; removed: number } | null = null;
    if (tool === 'edit_file') {
      diff = Array.isArray(input.Edits)
        ? input.Edits.reduce((sum: { added: number; removed: number }, edit: Rec) => {
            const d = lineDiff(edit?.Target, edit?.Replacement);
            return { added: sum.added + d.added, removed: sum.removed + d.removed };
          }, { added: 0, removed: 0 })
        : lineDiff(input.Target, input.Replacement);
    } else if (tool === 'write_file') diff = { added: lineCount(input.Content), removed: 0 };
    const image = /\.(png|jpe?g|webp|gif|bmp)$/i.test(file) && !editTools.test(tool);
    return [{
      tool, group: image ? 'image' : 'file', target: path.basename(file), path: file,
      ...(editTools.test(tool) ? { change: 'edit' as const, ...(diff || inputChange(tool, input)) } : image ? {} : { change: 'read' as const })
    }];
  }
  if (agent === 'codex' && typeof input.patch === 'string') {
    const files = codexPatchFiles(input.patch);
    if (files.length)
      return files.slice(0, 12).map((f) => ({ tool, group: 'file' as const, target: path.basename(f.path), path: f.path, change: 'edit' as const, added: f.added, removed: f.removed }));
  }
  if (input.pattern || (input.query && !input.url) || tool === 'search_web')
    return [{ tool, group: /search/i.test(tool) && !input.pattern ? 'web' : 'search', target: oneLine(input.pattern || input.query || 'Search', 120) }];
  if (input.url) {
    let host = String(input.url);
    try { host = new URL(host).host; } catch { /* Keep the text. */ }
    return [{ tool, group: 'web', target: oneLine(host, 120), url: String(input.url).slice(0, 400) }];
  }
  const command = Array.isArray(input.command) ? input.command.join(' ') : input.command || input.cmd || (agent === 'antigravity' ? input.CommandLine : null);
  // Claude Code asks for a short description of every command; that is the name people read.
  if (command) {
    const readable = oneLine(readableCommand(command), 160);
    const said = input.description || input.toolSummary;
    const description = typeof said === 'string' && said.trim();
    return [{ tool, group: 'shell', target: oneLine(description || readable, 120), ...(description ? { detail: readable } : {}) }];
  }
  // The agent's own task list: a whole list (TodoWrite, Codex update_plan) or one task at a time.
  const item = (text: unknown, status: unknown, active?: unknown): MindPlanItem => ({
    text: oneLine(text || '', 140),
    status: status === 'completed' || status === 'in_progress' ? status : 'pending',
    ...(active ? { active: oneLine(active, 140) } : {})
  });
  if (tool === 'TodoWrite' && Array.isArray(input.todos))
    return [{ tool, group: 'tool', target: 'Update task list', plan: input.todos.slice(0, 30).map((todo: Rec) => item(todo.content, todo.status, todo.activeForm)) }];
  if (tool === 'update_plan' && Array.isArray(input.plan))
    return [{ tool, group: 'tool', target: 'Update plan', plan: input.plan.slice(0, 30).map((step: Rec) => item(step.step, step.status)) }];
  if (tool === 'update_steps' && Array.isArray(input.steps))
    return [{ tool, group: 'tool', target: 'Update task list', plan: input.steps.slice(0, 30).map((step: Rec) => item(step?.title, step?.status === 'done' ? 'completed' : step?.status)) }];
  if (tool === 'TaskCreate' && input.subject)
    return [{ tool, group: 'tool', target: oneLine(`Add task · ${input.subject}`, 120), task: { op: 'create', ...item(input.subject, 'pending', input.activeForm) } }];
  if (tool === 'TaskUpdate' && input.taskId !== undefined)
    return [{
      tool, group: 'tool', target: `Update task ${input.taskId}`,
      task: {
        op: input.status === 'deleted' ? 'delete' : 'update', id: String(input.taskId),
        ...(input.status && input.status !== 'deleted' ? { status: item('', input.status).status } : {}),
        ...(input.subject ? { text: oneLine(input.subject, 140) } : {}),
        ...(input.activeForm ? { active: oneLine(input.activeForm, 140) } : {})
      }
    }];
  if (/^(Agent|Task)$|(?:^|\.)spawn_agent$|^invoke_subagent$/.test(tool))
    return [{ tool, group: 'agent', target: oneLine(input.Role || input.TypeName || input.description || input.task_name || input.message || 'Agent', 120) }];
  if (tool === 'run_workflow' || tool === 'Workflow') return [{ tool, group: 'agent', target: oneLine(input.Description || input.description || 'Workflow', 120) }];
  if (tool === 'send_message') return [{ tool, group: 'agent', target: oneLine(`Message · ${input.Recipient || 'Agent'}`, 120) }];
  return [{ tool, group: 'tool', target: oneLine(input.description || input.skill || input.action || tool, 120) }];
}

/**
 * The steps of one transcript, oldest first, at most `limit`. `sidechain`: the file is a Claude
 * helper's own transcript (every record is marked as a side chain there).
 */
export function mindTrail(records: Rec[], agent: Agent, limit = 240, sidechain = false): MindTrailEvent[] {
  if (agent === 'claude') records = activeBranch(records);
  const trail: MindTrailEvent[] = [];
  const tools = new Map<string, MindTrailEvent>();
  const replies = new Map<string, MindTrailEvent>();
  const bgTasks = new Map<string, { callId: string; toolName: string }>();
  let turn: string | null = null;
  const ask = (id: string, text: string, at: string) => {
    turn = id;
    trail.push({ id, kind: 'ask', at, text: oneLine(text, 240) });
  };
  const call = (id: string, name: string, input: Rec, at: string) =>
    trailTool(name, input || {}, agent).forEach((step, index) => {
      const event: MindTrailEvent = { id: index ? `${id}:${index}` : id, kind: 'tool', at, status: 'running', ...step, ...(turn ? { turn } : {}) };
      trail.push(event);
      tools.set(event.id, event);
    });
  const done = (id: string, failed: boolean, at: string, result?: Rec, resultText?: string) => {
    for (const [k, event] of tools)
      if (k === id || k.startsWith(`${id}:`)) {
        Object.assign(event, { status: failed ? 'failed' : 'completed', at: at || event.at });
        if (event.task?.op === 'create' && !failed) {
          const taskId = result?.task?.id ?? result?.taskId ?? result?.id ?? /\bTask #(\d+)\b/.exec(resultText || '')?.[1];
          if (typeof taskId === 'string' || typeof taskId === 'number') event.task.id = String(taskId).slice(0, 100);
        }
        const hunks = result?.structuredPatch;
        if (event.change === 'edit' && !failed && Array.isArray(hunks) && hunks.length) Object.assign(event, patchChange(hunks));
        if (event.group === 'web' && result) {
          const links = webLinks(result);
          Object.assign(event, links.length ? { links } : {}, webFacts(result));
        }
      }
  };
  const thought = (key: string, text: string, at: string) => {
    const event: MindTrailEvent = { id: key, kind: 'thought', at, text: oneLine(text, 240), fullText: text.slice(0, THOUGHT_LIMIT), ...(turn ? { turn } : {}) };
    if (replies.has(key)) Object.assign(replies.get(key)!, event);
    else { replies.set(key, event); trail.push(event); }
  };
  const reply = (key: string, text: string, at: string) => {
    const event: MindTrailEvent = { id: key, kind: 'reply', at, text: oneLine(text, 240) };
    if (replies.has(key)) Object.assign(replies.get(key)!, event);
    else { replies.set(key, event); trail.push(event); }
  };
  for (const [index, record] of records.entries()) {
    if ((record.isSidechain && !sidechain) || record.isMeta) continue;
    const at: string = record.timestamp || record.created_at || '';
    if (agent === 'claude' && (record.type === 'user' || record.type === 'assistant')) {
      const content = record.message?.content;
      if (record.type === 'user') {
        const results = Array.isArray(content) ? content.filter((part: Rec) => part.type === 'tool_result') : [];
        // The record's toolUseResult belongs to its result only when it holds just one.
        if (results.length) {
          for (const part of results) done(part.tool_use_id, !!part.is_error, at, results.length === 1 ? record.toolUseResult : undefined, typeof part.content === 'string' ? part.content.slice(0, 200) : '');
          continue;
        }
        const text = unwrapPastes(textParts(content));
        // A helper's own transcript starts with the brief it was given; that is its first request.
        if (text.trim() && !systemEvent(text, sidechain ? undefined : record.origin)) ask(record.uuid || `ask-${trail.length}`, text, at);
        continue;
      }
      for (const part of Array.isArray(content) ? content : []) {
        if (part.type === 'tool_use' && typeof part.id === 'string') call(part.id, part.name, part.input, at);
        if ((part.type === 'thinking' || part.type === 'reasoning') && (part.thinking || part.text)?.trim())
          thought(`${record.message?.id || record.uuid}:thought`, (part.thinking || part.text).trim(), at);
        // Streaming revisions of one reply share its message ID.
        if (part.type === 'text' && part.text?.trim()) reply(`${record.message?.id || record.uuid}:text`, part.text, at);
      }
    }
    // A message queued while Claude worked and handed to it mid-turn.
    const queued = record.attachment;
    if (agent === 'claude' && record.type === 'attachment' && queued?.type === 'queued_command' && typeof queued.prompt === 'string' && queued.prompt.trim() && !systemEvent(queued.prompt))
      ask(record.uuid || `ask-${trail.length}`, unwrapPastes(queued.prompt), at);
    const p = record.payload;
    if (agent === 'codex' && record.type === 'event_msg' && p?.type === 'item_completed') {
      const entry = p.item;
      const text = textParts(entry?.content);
      if (entry?.type === 'UserMessage' && text.trim() && !systemEvent(text)) ask(entry.id || `ask-${at}-${trail.length}`, text, at);
      if (entry?.type === 'Reasoning' || entry?.type === 'Thought') {
        const t = reasoningText(entry);
        if (t) trail.push({ id: entry.id || `thought-${at}-${trail.length}`, kind: 'thought', at, text: oneLine(t, 240), fullText: t.slice(0, THOUGHT_LIMIT), ...(turn ? { turn } : {}) });
      }
      if (entry?.type === 'AgentMessage' && text.trim()) trail.push({ id: entry.id || `reply-${at}-${trail.length}`, kind: 'reply', at, text: oneLine(text, 240) });
      // Commands launched inside functions.exec have their own recorded results.
      if (entry?.type === 'CommandExecution' && typeof entry.id === 'string') {
        if (!tools.has(entry.id)) call(entry.id, 'exec_command', { command: entry.command }, at);
        if (entry.status === 'completed' || entry.status === 'failed') done(entry.id, entry.status === 'failed' || (typeof entry.exit_code === 'number' && entry.exit_code !== 0), at);
      }
    }
    if (agent === 'codex' && record.type === 'event_msg' && p?.type === 'user_message' && typeof p.message === 'string' && !systemEvent(p.message)) ask(`ask-${at}-${trail.length}`, p.message, at);
    if (agent === 'codex' && record.type === 'event_msg' && p?.type === 'agent_message' && typeof p.message === 'string') trail.push({ id: `reply-${at}-${trail.length}`, kind: 'reply', at, text: oneLine(p.message, 240) });
    if (agent === 'codex' && record.type === 'response_item' && (p?.type === 'reasoning' || p?.type === 'thought')) {
      const t = reasoningText(p);
      if (t) trail.push({ id: `thought-${at}-${trail.length}`, kind: 'thought', at, text: oneLine(t, 240), fullText: t.slice(0, THOUGHT_LIMIT), ...(turn ? { turn } : {}) });
    }
    if (agent === 'codex' && record.type === 'response_item' && (p?.type === 'function_call' || p?.type === 'custom_tool_call') && typeof p.call_id === 'string') {
      let input = p.input ?? p.arguments;
      if (typeof input === 'string') {
        try { input = JSON.parse(input); } catch { input = p.name === 'apply_patch' ? { patch: input } : { command: input }; }
      }
      call(p.call_id, p.name, input && typeof input === 'object' ? input : {}, at);
    }
    if (agent === 'codex' && record.type === 'response_item' && (p?.type === 'function_call_output' || p?.type === 'custom_tool_call_output')) done(p.call_id, false, at);
    if (agent === 'antigravity') {
      if (record.type === 'USER_INPUT') {
        const raw = String(record.content || '');
        const match = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(raw);
        const text = unwrapPastes(match ? match[1].trim() : raw.trim());
        if (text && !systemEvent(text)) ask(record.step_index != null ? `agy-${record.step_index}` : `ask-${trail.length}`, text, at);
      } else if (record.type === 'PLANNER_RESPONSE') {
        if (typeof record.thinking === 'string' && record.thinking.trim()) thought(`agy-${record.step_index}:thought`, record.thinking.trim(), at);
        if (typeof record.content === 'string' && record.content.trim()) reply(`agy-${record.step_index}:text`, record.content, at);
        if (Array.isArray(record.tool_calls))
          for (const [i, toolCall] of record.tool_calls.entries()) {
            const input = antigravityArgs(toolCall.args);
            const callId = `${record.step_index}:${i}`;
            const res = antigravityToolResult(records, index, record.step_index, i);
            call(callId, toolCall.name, input, at);
            if (res) {
              if (res.status === 'RUNNING') {
                const taskMatch = /task id:\s*([^\s"'<>]+)/i.exec(String(res.content || ''));
                if (taskMatch) bgTasks.set(taskMatch[1], { callId, toolName: toolCall.name });
              } else done(callId, antigravityFailed(res, toolCall.name), res.created_at || at, res);
            }
          }
      } else if (record.type === 'SYSTEM_MESSAGE' && typeof record.content === 'string') {
        const fin = /Task id "([^"]+)" finished/i.exec(record.content);
        const bg = fin && bgTasks.get(fin[1]);
        if (bg) {
          done(bg.callId, bg.toolName === 'run_command' && /Command exited with code [1-9]\d*/.test(record.content.slice(0, 600)), at);
          bgTasks.delete(fin![1]);
        }
      }
    }
  }
  return trail.slice(-limit);
}

/**
 * Context fill from the latest recorded request: Claude's last reply usage (input + cache
 * creation + cache reads; its window is not recorded: 200k, or 1M once a chat went past 200k),
 * Codex's last token_count (its window is recorded). Null when nothing was recorded.
 */
export function mindContext(records: Rec[], agent: Agent): { used: number; window: number; estimated: boolean } | null {
  let tokens: number | null = null;
  let window: number | null = null;
  let peak = 0;
  for (const record of records) {
    if (record.isSidechain) continue;
    if (agent === 'claude') {
      if (record.type === 'system' && record.subtype === 'compact_boundary') {
        const meta = record.compactMetadata || {};
        peak = Math.max(peak, Number(meta.preTokens) || 0);
        tokens = meta.postTokens ?? null;
      }
      const usage = record.type === 'assistant' ? record.message?.usage : null;
      if (usage) {
        tokens = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
        peak = Math.max(peak, tokens!);
      }
    } else if (agent === 'codex') {
      const p = record.payload;
      if (record.type === 'event_msg' && p?.type === 'token_count' && p.info) {
        tokens = p.info.last_token_usage?.input_tokens ?? tokens;
        window = p.info.model_context_window || window;
      }
    } else if (record.type === 'PLANNER_RESPONSE' && (typeof record.input_tokens === 'number' || typeof record.cache_read_tokens === 'number')) {
      tokens = (record.input_tokens || 0) + (record.cache_read_tokens || 0);
    }
  }
  if (tokens === null) return null;
  if (agent === 'claude') window = peak > 200000 ? 1000000 : 200000;
  return { used: tokens, window: window || 256000, estimated: agent !== 'codex' || !window };
}

/** Tokens a helper spent, from its own transcript, each API call counted once by its id. */
export function claudeUsage(records: Rec[]): { fresh: number; cached: number; output: number; calls: number } | null {
  const seen = new Set<string>();
  let fresh = 0, cached = 0, output = 0;
  for (const record of records) {
    const usage = record.type === 'assistant' ? record.message?.usage : null;
    const id = record.message?.id;
    if (!usage || !id || seen.has(id)) continue;
    seen.add(id);
    fresh += (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
    cached += usage.cache_read_input_tokens || 0;
    output += usage.output_tokens || 0;
  }
  return seen.size ? { fresh, cached, output, calls: seen.size } : null;
}

/**
 * A Claude Code record cut down to what the Mind reads, so long transcripts stay small in memory:
 * tool results lose their text, thinking and text stay (they are the readable reasoning and
 * replies), a recorded patch keeps only each line's +/- marker.
 */
export function slimClaudeRecord(record: Rec): Rec | null {
  const keep = record.type === 'user' || record.type === 'assistant' || (record.type === 'system' && record.subtype === 'compact_boundary') ||
    (record.type === 'attachment' && record.attachment?.type === 'queued_command') || record.type === 'ai-title';
  if (!keep) return null;
  const message = record.message;
  const content = Array.isArray(message?.content)
    ? message.content.flatMap((part: Rec) =>
        part?.type === 'tool_result'
          ? [{ type: 'tool_result', tool_use_id: part.tool_use_id, is_error: part.is_error, content: typeof part.content === 'string' ? part.content.slice(0, 200) : '' }]
          : part?.type === 'tool_use'
            ? [{ type: 'tool_use', id: part.id, name: part.name, input: slimInput(part.input) }]
            : part?.type === 'text' || part?.type === 'thinking'
              ? [{ type: part.type, text: typeof part.text === 'string' ? part.text.slice(0, THOUGHT_LIMIT) : undefined, thinking: typeof part.thinking === 'string' ? part.thinking.slice(0, THOUGHT_LIMIT) : undefined }]
              : [])
    : typeof message?.content === 'string'
      ? message.content.slice(0, 4000)
      : message?.content;
  const r = record.toolUseResult;
  const toolUseResult = r && typeof r === 'object'
    ? {
        agentId: r.agentId, status: r.status, code: r.code, bytes: r.bytes, taskId: r.taskId, id: typeof r.id === 'string' || typeof r.id === 'number' ? r.id : undefined,
        task: r.task?.id !== undefined ? { id: r.task.id } : undefined,
        structuredPatch: Array.isArray(r.structuredPatch) ? r.structuredPatch.map((h: Rec) => ({ lines: Array.isArray(h?.lines) ? h.lines.map((l: unknown) => String(l).charAt(0)) : [] })) : undefined,
        results: Array.isArray(r.results) ? r.results.map((b: Rec) => ({ content: Array.isArray(b?.content) ? b.content.slice(0, 10).map((i: Rec) => ({ title: i?.title, url: i?.url })) : [] })) : undefined
      }
    : undefined;
  const out: Rec = {
    type: record.type, subtype: record.subtype, uuid: record.uuid, isSidechain: record.isSidechain, isMeta: record.isMeta,
    timestamp: record.timestamp, origin: record.origin, compactMetadata: record.compactMetadata, attachment: record.attachment?.type === 'queued_command' ? record.attachment : undefined,
    aiTitle: record.aiTitle, toolUseResult,
    ...(message ? { message: { id: message.id, model: message.model, usage: message.usage, content } } : {})
  };
  // activeBranch() tells rewinds apart by whether a record has a parent link at all.
  if ('parentUuid' in record) out.parentUuid = record.parentUuid;
  return out;
}

function slimInput(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  // Edit inputs are needed whole for their line counts; other long strings are cut.
  return Object.fromEntries(
    Object.entries(input as Rec).map(([k, v]) =>
      [k, typeof v === 'string' ? v.slice(0, ['old_string', 'new_string', 'content', 'new_source'].includes(k) ? 200000 : 4000) : v])
  );
}
