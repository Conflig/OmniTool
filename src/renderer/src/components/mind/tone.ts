// Theme tone: the Mind's base amber identity can turn toward the theme's own colour (the Vista
// theme's aurora green). Only colours passed through tint() change, so red (failure), cyan (needs
// input), teal (apps), violet (compacted), magenta (dials) and the stage colours keep their
// meaning in every theme. The renderer eases `mix` from 0 (amber, untouched) to 1 over 0.8 s.

// Degrees of hue the amber turns at full mix: amber 40° lands near 150°, an aurora green that
// stays short of teal (~172°, apps) and cyan (~190°, needs input).
export const TONE_SHIFT = 110

let mix = 0
export const toneMix = () => mix
export function setToneMix(value: number) { mix = Math.max(0, Math.min(1, value)) }

const turn = (r: number, g: number, b: number): [number, number, number] => {
  // Rotate in HSL so lightness and saturation stay: pale gold stays pale, deep orange stays deep.
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  if (!d) return [r * 255, g * 255, b * 255]
  const s = d / (1 - Math.abs(2 * l - 1))
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h = ((h * 60 + TONE_SHIFT) % 360 + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2
  const [a, e, f] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [(a + m) * 255, (e + m) * 255, (f + m) * 255]
}

// The first r,g,b triple in a CSS colour ('rgba(255,150,20,.8)', 'rgb(...)' or a bare
// '255,190,80'), turned toward the theme tone by `amount` (the current mix by default).
// At mix 0 the very same string comes back, so the amber look is exactly the original.
const cache = new Map<string, string>()
export function tint(css: string, amount = mix) {
  if (amount <= 0) return css
  const k = Math.round(amount * 40) / 40, key = `${k}|${css}`
  let out = cache.get(key)
  if (out === undefined) {
    out = css.replace(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/, (_, r, g, b) => {
      // Crossfade the colour itself (not the hue), so the in-between is a blend, not a rainbow.
      const to = turn(+r, +g, +b)
      return [+r, +g, +b].map((v, i) => Math.round(v + (to[i] - v) * k)).join(',')
    })
    // Strokes with a per-frame alpha would grow this without end.
    if (cache.size > 4000) cache.clear()
    cache.set(key, out)
  }
  return out
}
