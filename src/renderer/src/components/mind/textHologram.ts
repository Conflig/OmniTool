// A file's text in the Mind view, drawn as glowing characters instead of points:
// what an edit added and removed, as Git shows it, or a whole file the agent
// created or read. Rows decode out of glyphs, columns of the text's own characters
// drip down out of it like rain, removed lines keep crumbling sideways, and when it
// leaves the text breaks apart horizontally and streams into its node. Only recorded text is shown.

export interface FileChange {
  path: string; tool?: string
  // `current`: the file as it is on disk now, for a file the agent only read.
  // `page`: the text the agent took from a web page, as recorded.
  mode: 'created' | 'changed' | 'written' | 'deleted' | 'current' | 'page'
  hunks: { oldStart: number; newStart: number; lines: string[] }[]
  truncated?: boolean; estimated?: boolean; failed?: boolean; binary?: boolean
}
// `@` is the gap between two hunks.
export interface TextLine { kind: ' ' | '+' | '-' | '@'; text: string; old: number | null; now: number | null }
export interface TextShowing {
  key: string; lines: TextLine[]; title: string; sub: string; start: number; hold: number; leave: number | null
  // Where it streams when leaving; pinned ones stay until closed.
  target: (() => [number, number] | null) | null; done?: () => void; pinned: boolean
  scroll: number; scrollGoal: number; seen: Map<number, number>
}
export interface TextBox { x: number; y: number; w: number; h: number }

const FONT = 11, LH = 15, GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜ0123456789<>{}[]=+*:;'
// Added lines are rain green, removed ones a dim, struck-through amber: red means failure in Mind, never a removal.
const INK = { '+': '90,255,160', '-': '190,165,140', ' ': '255,214,120', '@': '255,165,50' }
const BAR = { '+': 'rgba(0,255,110,.13)', '-': 'rgba(150,120,95,.12)' }
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const hash = (n: number) => { const v = Math.sin(n * 12.9898) * 43758.5453; return v - Math.floor(v) }
const glyph = (n: number) => GLYPHS[Math.floor(hash(n) * GLYPHS.length)]

// Flattens hunks into numbered rows, with a gap row between hunks that are not adjacent.
export function textLines(change: FileChange): TextLine[] {
  const rows: TextLine[] = []
  change.hunks.forEach((hunk, index) => {
    let old = hunk.oldStart || null, now = hunk.newStart || null
    if (index || (hunk.oldStart > 1 || hunk.newStart > 1)) rows.push({ kind: '@', text: now ? `⋯ line ${now}` : '⋯', old: null, now: null })
    for (const line of hunk.lines) {
      const kind = (['+', '-'].includes(line[0]) ? line[0] : ' ') as TextLine['kind'], text = line.slice(1).replace(/\t/g, '  ')
      rows.push({ kind, text, old: kind === '+' ? null : old, now: kind === '-' ? null : now })
      if (kind !== '+' && old) old++
      if (kind !== '-' && now) now++
    }
  })
  return rows
}
export const changeCounts = (lines: TextLine[]) => ({ added: lines.filter(line => line.kind === '+').length, removed: lines.filter(line => line.kind === '-').length })

// The panel's size for this box; short changes get a short panel.
export function textRect(s: TextShowing, box: TextBox) {
  const rows = Math.max(1, Math.min(s.lines.length, Math.floor((box.h - 44) / LH)))
  const h = rows * LH + 44
  return { x: box.x, y: box.y, w: box.w, h, rows }
}

// Scrolls a pinned or standing panel by wheel steps; it holds still while you read.
export function scrollText(s: TextShowing, box: TextBox, delta: number) {
  const { rows } = textRect(s, box)
  s.scrollGoal = clamp(s.scrollGoal + delta / LH, 0, Math.max(0, s.lines.length - rows))
}

// Draws the panel on the overlay; returns false once it has finished leaving.
export function drawTextHologram(g: CanvasRenderingContext2D, s: TextShowing, now: number, box: TextBox, reduced: boolean) {
  const leaving = s.leave === null ? 0 : clamp((now - s.leave) / 1.3, 0, 1)
  if (leaving >= 1) return false
  const appear = reduced ? 1 : clamp((now - s.start) / .5, 0, 1)
  const { x, y, w, h, rows } = textRect(s, box)
  s.scroll += (s.scrollGoal - s.scroll) * (reduced ? 1 : .25)
  g.save()
  g.font = `${FONT}px 'JetBrains Mono', Consolas, monospace`; g.textBaseline = 'middle'; g.textAlign = 'left'
  const cw = g.measureText('M').width || 6.6
  const numbered = s.lines.some(line => line.old || line.now), gutter = numbered ? cw * 10 + 6 : cw * 2 + 6
  const cols = Math.max(8, Math.floor((w - gutter - 14) / cw))
  const body = { x: x + gutter, y: y + 24, h: rows * LH }
  const fade = appear * (1 - leaving), mixed = s.lines.some(line => line.kind !== '+')

  // The glass the text stands on.
  g.globalAlpha = .62 * fade; g.fillStyle = '#070503'; g.fillRect(x, y, w, h)

  // Rows: each decodes out of glyphs the first time it scrolls into view.
  const first = Math.floor(s.scroll), offset = (s.scroll - first) * LH
  g.save(); g.beginPath(); g.rect(x, body.y - 2, w, body.h + 4); g.clip()
  const glitch = !reduced && Math.random() < .07 ? Math.floor(Math.random() * rows) : -1
  for (let r = 0; r <= rows; r++) {
    const index = first + r, line = s.lines[index]
    if (!line) break
    if (!s.seen.has(index)) s.seen.set(index, Math.max(now, s.start) + (now - s.start < .6 ? r * .025 : 0))
    const ry = body.y + r * LH - offset + LH / 2, ink = INK[line.kind]
    // A row breaks up from a staggered moment as the panel leaves.
    const go = clamp(leaving * 1.8 - hash(index * 3.1) * .8, 0, 1)
    // A file that is all new needs no bars; they mark changes among unchanged lines.
    if ((line.kind === '+' || line.kind === '-') && mixed) { g.globalAlpha = fade * (1 - go); g.fillStyle = BAR[line.kind]; g.fillRect(x + 2, ry - LH / 2, w - 4, LH) }
    g.globalAlpha = .45 * fade * (1 - go); g.fillStyle = `rgb(${INK[' ']})`
    if (numbered) { g.textAlign = 'right'; g.fillText(line.old ? String(line.old) : '', x + cw * 4.5, ry); g.fillText(line.now ? String(line.now) : '', x + cw * 9, ry); g.textAlign = 'left' }
    g.globalAlpha = .9 * fade * (1 - go); g.fillStyle = `rgb(${ink})`
    if (line.kind !== ' ' && line.kind !== '@') g.fillText(line.kind === '-' ? '−' : '+', body.x - cw * 1.4, ry)
    const text = line.text.length > cols ? `${line.text.slice(0, cols - 1)}…` : line.text
    const decode = now - s.seen.get(index)!, shift = r === glitch ? (Math.random() - .5) * 16 : 0
    const settled = reduced || decode > .3 + text.length * .004
    if (line.kind === '@') { g.globalAlpha = .55 * fade * (1 - go); g.fillText(text, body.x, ry) }
    else if (settled && !go && line.kind !== '-' && r !== glitch) {
      if (line.kind === '+' && !reduced) { g.shadowColor = `rgba(${ink},.8)`; g.shadowBlur = 6 }
      g.fillText(text, body.x, ry); g.shadowBlur = 0
    } else {
      // Character by character: decoding, crumbling (removed lines) or breaking apart sideways.
      const tx = s.target && go ? s.target() : null
      for (let c = 0; c < text.length; c++) {
        const ch = text[c]
        if (ch === ' ') continue
        const n = index * 977 + c, local = decode - c * .004
        if (!reduced && local < 0) continue
        let cx = body.x + c * cw + shift, cy = ry, a = .9, shown = ch
        if (!reduced && local < .3) { shown = glyph(n + Math.floor(now * 20)); a = 1 }
        if (line.kind === '-' && !reduced) {
          const phase = (now * .35 + hash(n)) % 1
          if (phase > .9) { const k = (phase - .9) / .1; cx += k * 22; a *= 1 - k; shown = glyph(n + Math.floor(now * 12)) }
          a *= .65
        }
        if (go) {
          const k = clamp(go * 1.4 - hash(n * 1.7) * .4, 0, 1), dir = tx ? Math.sign(tx[0] - cx) || 1 : 1
          cx += dir * k * k * (60 + hash(n * 2.3) * 260)
          if (tx && k > .4) { const m = (k - .4) / .6; cx += (tx[0] - cx) * m * m; cy += (tx[1] - cy) * m * m }
          a *= 1 - k * .6
          if (k > .1 && hash(n + Math.floor(now * 15)) > .4) shown = glyph(n + Math.floor(now * 15))
        }
        // Breaking characters stay bright while the glass behind them fades.
        g.globalAlpha = a * appear * (1 - leaving ** 3)
        g.fillStyle = local < .3 && !reduced ? 'rgb(225,255,235)' : `rgb(${ink})`
        g.fillText(shown, cx, cy)
      }
      if (line.kind === '-' && !go) {
        g.globalAlpha = .4 * fade; g.strokeStyle = `rgb(${ink})`; g.lineWidth = 1
        g.beginPath(); g.moveTo(body.x, ry + .5); g.lineTo(body.x + text.length * cw, ry + .5); g.stroke()
      }
    }
  }
  // Rain made of the text itself: a column of the real characters slips down out of the rows,
  // speeding up as it falls, and fades. Each drop picks a new place every time it falls.
  if (!reduced && !leaving && now - s.start > 1) {
    for (let j = 0, drops = Math.max(4, Math.floor(cols / 6)); j < drops; j++) {
      const period = 2.4 + hash(j + 3) * 2.6, t = now + hash(j + 11) * period, cycle = Math.floor(t / period), u = (t % period) / period
      const r0 = Math.floor(hash(j * 13 + cycle * 7.1) * rows), c = Math.floor(hash(j * 5 + cycle * 3.3) * cols)
      if (!s.lines[first + r0]?.text[c]?.trim()) continue
      const head = body.y + r0 * LH - offset + LH / 2 + u * u * (body.h - r0 * LH + LH)
      for (let k = 0; k < 8; k++) {
        const line = s.lines[first + r0 - k], ch = line?.text[c]
        if (!line || line.kind === '@' || !ch?.trim()) continue
        g.globalAlpha = (k ? .3 * (1 - k / 8) : .6) * (1 - u) * fade; g.fillStyle = `rgb(${INK[line.kind]})`
        g.fillText(ch, body.x + c * cw, head - k * LH * .8)
      }
    }
  }
  g.restore()

  // A scan line, the scroll position, corner brackets, the caption and a close mark.
  if (!reduced) {
    const scan = y + ((now * .35) % 1) * h
    g.globalAlpha = .1 * fade; g.fillStyle = 'rgb(90,255,170)'; g.fillRect(x, scan, w, 2)
  }
  if (s.lines.length > rows) {
    const track = body.h, thumb = Math.max(18, track * rows / s.lines.length), at = body.y + (track - thumb) * s.scroll / Math.max(1, s.lines.length - rows)
    g.globalAlpha = .5 * fade; g.fillStyle = '#ffa033'; g.fillRect(x + w - 4, at, 2, thumb)
  }
  const frame = fade
  g.globalAlpha = .55 * frame; g.strokeStyle = '#ffa033'; g.lineWidth = 1
  const k = 10, fx0 = x - 4, fy0 = y - 4, fx1 = x + w + 4, fy1 = y + h + 4
  g.beginPath()
  g.moveTo(fx0, fy0 + k); g.lineTo(fx0, fy0); g.lineTo(fx0 + k, fy0)
  g.moveTo(fx1 - k, fy0); g.lineTo(fx1, fy0); g.lineTo(fx1, fy0 + k)
  g.moveTo(fx0, fy1 - k); g.lineTo(fx0, fy1); g.lineTo(fx0 + k, fy1)
  g.moveTo(fx1 - k, fy1); g.lineTo(fx1, fy1); g.lineTo(fx1, fy1 - k)
  g.stroke()
  g.globalAlpha = .9 * frame; g.fillStyle = '#ffdf94'; g.font = `500 10px 'JetBrains Mono', Consolas, monospace`
  const room = Math.floor((w - 40) / 6.2)
  g.fillText(s.title.length > room ? `${s.title.slice(0, room - 1)}…` : s.title, x + 8, y + 9)
  g.globalAlpha = .6 * frame; g.fillStyle = '#c9a57a'
  g.fillText(s.sub.length > room ? `${s.sub.slice(0, room - 1)}…` : s.sub, x + 8, y + h - 10)
  if (s.pinned) { g.globalAlpha = .8 * frame; g.fillStyle = '#ffdf94'; g.textAlign = 'right'; g.fillText('×', x + w - 8, y + 9) }
  g.restore()
  return true
}
