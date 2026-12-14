// Display settings of the Mind view. They are kept in OmniTool's settings (HubConfig.mind),
// so they survive restarts. Ported from the MIT-licensed constellation plugin.
// `glow`: how bright the map draws (10-100). `labels`: label size in pixels.
// `motion`: full, calm (reduced motion) or static (no animation, a still overview).
// `shapes`: whether the map may change shape with the work (the file tree while looking
// through files, the web while searching), always shows the task tree, or never changes.
// `vitals`: whether the computer's CPU, GPU and RAM dials show on the map.
export interface MindPreferences { glow: number; labels: number; motion: 'full' | 'calm' | 'static'; shapes: 'auto' | 'tree' | 'constellation'; vitals: boolean; caseOnly: boolean }
export const defaultMindPreferences: MindPreferences = { glow: 65, labels: 12, motion: 'full', shapes: 'auto', vitals: true, caseOnly: false }
