// The stages of work in the latest request: researching, planning, building,
// testing and shipping. Each step the agent takes is read as one of them, and a
// run of steps in the same stage becomes one stage on the map, like a part of a
// brain lighting up while it works. Stages are inferred from recorded steps;
// they are a reading of the activity, not something the agent declared.
import type { PlanItem, TrailEvent } from './graph'

export type Phase = 'research' | 'plan' | 'build' | 'test' | 'ship'
export interface Stage { key: string; phase: Phase; turn: string; eventIds: string[]; status: 'running' | 'completed' | 'failed' }

export const phases: Record<Phase, { rgb: string }> = {
  research: { rgb: '30,225,255' },
  plan: { rgb: '255,215,50' },
  build: { rgb: '255,170,40' },
  test: { rgb: '70,255,120' },
  ship: { rgb: '120,170,255' },
}
// Stages stop counting past this many in one request; the earliest drop off.
const LIMIT = 10
// A thought this long reads as working out a plan.
const PLAN_THOUGHT = 400

const shipCommand = /\b(?:robocopy|Copy-Item|xcopy|deploy|publish|release|git (?:push|commit|tag|merge)|npm publish|Setup\.ps1)\b/i
const testCommand = /\b(?:tests?|pytest|vitest|jest|playwright|eslint|lint|tsc|typecheck|cargo (?:test|check|build|clippy)|go (?:test|vet)|(?:npm|pnpm|yarn) (?:run )?build|vite build|screenshot|verify|validate)\b/i
const lookCommand = /^(?:ls|dir|Get-ChildItem|cat|type|Get-Content|head|tail|find|grep|rg|Select-String|git (?:log|status|diff|show|blame)|wc|tree|which|where|Get-Item|Test-Path)\b|^(?:list|show|read|count|search|find|inspect|tally|check (?:the )?(?:state|status)|look)\b/i
const planTool = /^(?:TodoWrite|update_plan|ExitPlanMode|EnterPlanMode|TaskCreate|TaskUpdate|exit_plan_mode|update_steps)$/
const testTool = /screenshot|play_scene|simulate|output_log|errors|validate|console|network_requests|run_test|preflight|audit/i
const buildTool = /^(?:execute|save|create|set|apply|insert|delete|rename|import|export|replace|start)_/i

// The stage one step belongs to, or null when it says nothing about the stage.
export function phaseOf(event: TrailEvent): Phase | null {
  if (event.kind === 'thought') return (event.fullText || event.text || '').length >= PLAN_THOUGHT ? 'plan' : null
  if (event.kind !== 'tool') return null
  const tool = event.tool || ''
  if (planTool.test(tool)) return 'plan'
  if (event.group === 'file') return event.change === 'edit' ? 'build' : 'research'
  if (event.group === 'search' || event.group === 'web' || event.group === 'agent') return 'research'
  if (event.group === 'shell') {
    const command = event.detail || event.target || ''
    if (shipCommand.test(command)) return 'ship'
    if (testCommand.test(command) || testCommand.test(event.target || '')) return 'test'
    return lookCommand.test(command) || lookCommand.test(event.target || '') ? 'research' : null
  }
  if (event.group === 'tool') {
    if (testTool.test(tool)) return 'test'
    if (buildTool.test(tool)) return 'build'
    return 'research'
  }
  return null
}

// Stages of the latest request that has any, read from the main agent's steps.
// A single look-around while building or testing stays in that stage; research
// takes over after two such steps in a row.
export function stagesOf(trail: TrailEvent[], working: boolean): Stage[] {
  const turns: Stage[][] = []
  let stages: Stage[] = [], turn = '', pending: TrailEvent | null = null
  const open = (phase: Phase, events: TrailEvent[]) => { stages.push({ key: `stage:${turn}:${stages.length}`, phase, turn, eventIds: events.map(event => event.id), status: 'completed' }) }
  for (const event of trail) {
    if (event.actorId && event.actorId !== 'main') continue
    if (event.kind === 'ask') { if (stages.length) turns.push(stages); stages = []; turn = event.id; pending = null; continue }
    const phase = phaseOf(event), current = stages[stages.length - 1]
    if (!phase) { if (current) current.eventIds.push(event.id); continue }
    if (current?.phase === phase) { current.eventIds.push(event.id); pending = null; continue }
    // Thinking while building or testing does not start a plan.
    if (event.kind === 'thought' && current && current.phase !== 'research') { current.eventIds.push(event.id); continue }
    if (phase === 'research' && current && current.phase !== 'plan' && !pending) { pending = event; current.eventIds.push(event.id); continue }
    const carried = phase === 'research' ? pending : null
    pending = null
    if (carried && current) current.eventIds = current.eventIds.filter(id => id !== carried.id)
    open(phase, carried ? [carried, event] : [event])
  }
  if (stages.length) turns.push(stages)
  const latest = (turns[turns.length - 1] || []).slice(-LIMIT)
  const events = new Map(trail.map(event => [event.id, event]))
  for (const stage of latest) {
    const checks = stage.eventIds.map(id => events.get(id)!).filter(event => event.kind === 'tool' && phaseOf(event) === stage.phase)
    if (checks[checks.length - 1]?.status === 'failed') stage.status = 'failed'
  }
  const last = latest[latest.length - 1]
  if (last && working && last.status !== 'failed' && turns[turns.length - 1] === stages) last.status = 'running'
  return latest
}

// The task list the agent declared itself, as it stands now: the latest whole list,
// with single tasks added and changed after it. Task IDs come from recorded results.
// Null when there is none, or when every task was done before your latest message.
export function planOf(trail: TrailEvent[]): PlanItem[] | null {
  let items: (PlanItem & { id: string })[] = [], changed = -1, asked = -1
  trail.forEach((event, index) => {
    if (event.actorId && event.actorId !== 'main') return
    if (event.kind === 'ask') asked = index
    if (event.kind !== 'tool' || event.status === 'failed') return
    if (event.plan) { items = event.plan.map((item, i) => ({ ...item, id: `plan-${i}` })); changed = index }
    const task = event.task
    if (!task) return
    if (task.op === 'create') items.push({ id: task.id || `unresolved:${event.id}`, text: task.text || '', status: task.status || 'pending', ...(task.active ? { active: task.active } : {}) })
    const found = items.find(item => item.id === task.id)
    if (task.op === 'delete') items = items.filter(item => item !== found)
    if (task.op === 'update' && found) Object.assign(found, { ...(task.status ? { status: task.status } : {}), ...(task.text ? { text: task.text } : {}), ...(task.active ? { active: task.active } : {}) })
    changed = index
  })
  if (!items.length || items.every(item => item.status === 'completed') && changed < asked) return null
  return items.map(({ text, status, active }) => ({ text, status, ...(active ? { active } : {}) }))
}

// A step that failed again and again in the latest request: the same tool on the
// same command or file. Recorded fact, not a judgement: `failures` counts the failed
// tries in a row, and `recovered` says a later try of the same step passed.
export interface Loop { key: string; eventIds: string[]; failures: number; recovered: boolean }
// Failing this many times in a row makes a loop.
const LOOP_AT = 2
const stepKey = (event: TrailEvent) => `${event.tool || ''}\n${event.detail || event.path || event.target || ''}`

export function loopsOf(trail: TrailEvent[]): Loop[] {
  const runs = new Map<string, Loop>(), loops: Loop[] = []
  for (const event of trail) {
    if (event.actorId && event.actorId !== 'main') continue
    if (event.kind === 'ask') { runs.clear(); loops.length = 0; continue }
    if (event.kind !== 'tool' || event.status === 'running') continue
    const key = stepKey(event), run = runs.get(key)
    if (event.status === 'failed') {
      if (run && !run.recovered) { run.failures++; run.eventIds.push(event.id); if (run.failures === LOOP_AT) loops.push(run) }
      else runs.set(key, { key, eventIds: [event.id], failures: 1, recovered: false })
    } else if (run && !run.recovered) {
      run.eventIds.push(event.id)
      if (run.failures >= LOOP_AT) run.recovered = true
      else runs.delete(key)
    }
  }
  return loops
}
