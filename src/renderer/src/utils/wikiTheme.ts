// The wiki's colours for each OmniTool theme. The Wiki tab sends these to the wiki page
// ({type:"omnitool-theme"}, see .claude/skills/workspace-wiki/SKILL.md "Theme from OmniTool").
// They are written out per theme instead of read from themes.css because several OmniTool
// variables are gradients, which a wiki page cannot use as a colour. Values come from each
// theme's own palette in themes.css: text, cards, borders and accent, checked for readable text
// and links that stand out from body text.
import type { ThemeId } from '@shared/types';

export type WikiVars = Record<
  '--bg' | '--paper' | '--fg' | '--muted' | '--link' | '--visited' | '--border' | '--border-soft' | '--head' | '--code' | '--accent' | '--box' | '--th' | '--broken' | '--side' | '--mark' | '--task',
  string
>;

const THEMES: Record<string, WikiVars> = {
  // Dark, quiet, neutral greys with warm accents.
  antigravity: {
    '--bg': '#0b0b0c', '--paper': '#131316', '--fg': '#ececef', '--muted': '#9898a0', '--link': '#e8a868', '--visited': '#c99be8',
    '--border': '#2e2e35', '--border-soft': '#212126', '--head': '#18181c', '--code': '#1b1b20', '--accent': '#e89b54', '--box': '#16161a',
    '--th': '#1e1e23', '--broken': '#e56b6f', '--side': '#111113', '--mark': '#5a4214', '--task': '#1f1a10'
  },
  // Vista: the aurora teal-green page with white glass cards and blue links.
  vista: {
    '--bg': '#0d4a56', '--paper': '#f7fcfe', '--fg': '#142634', '--muted': '#395568', '--link': '#0b6fb0', '--visited': '#5a3fb0',
    '--border': '#8eb3c9', '--border-soft': '#cfe3ee', '--head': '#e4f3f9', '--code': '#eaf4f9', '--accent': '#1c9665', '--box': '#eef7fb',
    '--th': '#d6ebf4', '--broken': '#d13448', '--side': '#e9f5fa', '--mark': '#d9f5b0', '--task': '#f2fbe8'
  },
  // Y2K Chrome: dark steel-blue panels with cyan links.
  'y2k-chrome': {
    '--bg': '#0a1018', '--paper': '#111b29', '--fg': '#ecf4ff', '--muted': '#9cb3ce', '--link': '#38e8ff', '--visited': '#b48cff',
    '--border': '#355070', '--border-soft': '#1f3047', '--head': '#182638', '--code': '#0b121c', '--accent': '#38e8ff', '--box': '#142132',
    '--th': '#1c2d42', '--broken': '#ff5c77', '--side': '#0e1622', '--mark': '#0f4d5c', '--task': '#13283a'
  },
  // Dark Slate: calm blue-grey with blue links.
  'dark-slate': {
    '--bg': '#0d1017', '--paper': '#151a24', '--fg': '#eef2f8', '--muted': '#9aa7bd', '--link': '#6cb6ff', '--visited': '#b49bff',
    '--border': '#2e3a4f', '--border-soft': '#222b3a', '--head': '#1a2030', '--code': '#0f131b', '--accent': '#4ea8ff', '--box': '#181e2a',
    '--th': '#1f2737', '--broken': '#f85971', '--side': '#11151e', '--mark': '#4a3a12', '--task': '#1d2230'
  },
  // Y2K Ice: light frosted blue-white with deep blue links.
  'y2k-ice': {
    '--bg': '#e5edf7', '--paper': '#ffffff', '--fg': '#102033', '--muted': '#374e68', '--link': '#0062a8', '--visited': '#5b32b8',
    '--border': '#9cb2cc', '--border-soft': '#d4e0ee', '--head': '#edf3fb', '--code': '#e8eff8', '--accent': '#0077cc', '--box': '#f1f6fc',
    '--th': '#dde7f3', '--broken': '#d93654', '--side': '#dce6f2', '--mark': '#fff2b0', '--task': '#f3f8ff'
  }
};

export function wikiThemeVars(theme: ThemeId | string): WikiVars {
  return THEMES[theme] || THEMES.antigravity;
}
