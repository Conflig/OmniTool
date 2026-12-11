import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveWorkerDetail, SessionSummary, ThemeId, VendorId } from '@shared/types';

type V3 = [number, number, number];
interface Projected {
  x: number;
  y: number;
  z: number;
  scale: number;
}

export interface MindAgentNode {
  key: string;
  id: string;
  vendor: VendorId;
  name: string;
  rawTitle?: string;
  modelLabel: string;
  role: 'foreground' | 'subagent' | 'guardian';
  status: 'working' | 'waiting' | 'idle';
  tokPerSec: number;
  speedKind: 'exact' | 'rolling' | 'idle';
  tpm: number;
  ttftMs: number | null;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  contextUsed: number | null;
  contextMax: number | null;
  thinkingText: string;
  thinkingSource: string;
  currentToolOrFile: string;
  updatedAt: number;
  isLiveWorker: boolean;
}

interface PositionedNode {
  data: MindAgentNode;
  pos: V3;
  rgb: string;
  satPos: V3 | null;
  satLabel: string | null;
}

const TAU = Math.PI * 2;
const FOV = 3.2;

const VENDOR_RGB: Record<VendorId, string> = {
  claude: '232,155,84',
  codex: '52,199,138',
  antigravity: '183,139,250'
};

const rgba = (rgb: string, a: number) => `rgba(${rgb},${Math.max(0, Math.min(1, a))})`;

function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

// Deterministic particle swarm for the central Project Core (adapted from MIND constellation.ts)
const CORE_SWARM = (() => {
  let seed = 13;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: 130 }, () => {
    const axis = norm([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]);
    const helper: V3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm([
      axis[1] * helper[2] - axis[2] * helper[1],
      axis[2] * helper[0] - axis[0] * helper[2],
      axis[0] * helper[1] - axis[1] * helper[0]
    ]);
    const v: V3 = [
      axis[1] * u[2] - axis[2] * u[1],
      axis[2] * u[0] - axis[0] * u[2],
      axis[0] * u[1] - axis[1] * u[0]
    ];
    const r = 0.04 + Math.pow(rnd(), 1.65) * 0.21;
    const w = ((0.45 + rnd() * 0.65) / (r * 9 + 0.25)) * (rnd() < 0.5 ? 1 : -1);
    return { u, v, r, ph: rnd() * TAU, w, s: 0.7 + rnd() * 1.1 };
  });
})();

const MINI_SWARM = (() => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: 34 }, () => {
    const axis = norm([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]);
    const helper: V3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm([
      axis[1] * helper[2] - axis[2] * helper[1],
      axis[2] * helper[0] - axis[0] * helper[2],
      axis[0] * helper[1] - axis[1] * helper[0]
    ]);
    const v: V3 = [
      axis[1] * u[2] - axis[2] * u[1],
      axis[2] * u[0] - axis[0] * u[2],
      axis[0] * u[1] - axis[1] * u[0]
    ];
    const r = 0.015 + Math.pow(rnd(), 1.7) * 0.085;
    const w = ((0.5 + rnd() * 0.6) / (r * 13 + 0.2)) * (rnd() < 0.5 ? 1 : -1);
    return { u, v, r, ph: rnd() * TAU, w, s: 0.6 + rnd() * 0.9 };
  });
})();

function tracePath(ctx: CanvasRenderingContext2D, pts: Projected[], close = false) {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
    else ctx.lineTo(pts[i].x, pts[i].y);
  }
  if (close) ctx.closePath();
}

function drawCoreGlass(
  ctx: CanvasRenderingContext2D,
  project: (p: V3) => Projected,
  time: number,
  light: number,
  rgb: string
) {
  const faces: { points: Projected[]; alpha: number }[] = [];
  const rims: Projected[][] = [];
  for (let petal = 0; petal < 3; petal++) {
    const angle = (petal * TAU) / 3 + time * 0.04;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const edge: Projected[] = [];
    const pt = (u: number, outer: boolean): Projected => {
      const r = (0.31 + 0.065 * Math.sin(u * 2 + petal)) * (outer ? 1 : 0.7);
      const x = Math.cos(u) * r;
      const y = Math.sin(u) * (outer ? 0.52 : 0.45);
      const z = Math.sin(u * 2) * 0.14 + (outer ? 0 : 0.045);
      return project([x * ca + z * sa, y, -x * sa + z * ca]);
    };
    const steps = 44;
    for (let i = 0; i < steps; i++) {
      const u = (i / steps) * TAU;
      const next = ((i + 1) / steps) * TAU;
      const points = [pt(u, true), pt(next, true), pt(next, false), pt(u, false)];
      faces.push({ points, alpha: 0.02 + 0.048 * Math.pow(Math.abs(Math.cos(u + angle)), 5) });
      edge.push(points[0]);
    }
    edge.push(edge[0]);
    rims.push(edge);
  }
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  faces.sort((a, b) => b.points[0].z - a.points[0].z);
  for (const f of faces) {
    tracePath(ctx, f.points, true);
    ctx.fillStyle = rgba(rgb, f.alpha * light);
    ctx.fill();
  }
  for (const rim of rims) {
    tracePath(ctx, rim);
    ctx.strokeStyle = rgba(rgb, 0.34 * light);
    ctx.lineWidth = 0.9;
    ctx.stroke();
    tracePath(ctx, rim.slice(6, 20));
    ctx.strokeStyle = rgba(rgb, 0.75 * light);
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }
  ctx.restore();
}

function drawFacetedCrystal(
  ctx: CanvasRenderingContext2D,
  project: (p: V3) => Projected,
  at: V3,
  rgb: string,
  strength: number,
  time: number,
  size: number
) {
  const verts3: V3[] = [
    [0, 0.145 * size, 0],
    [0, -0.145 * size, 0],
    ...Array.from({ length: 4 }, (_, i): V3 => {
      const a = (i / 4) * TAU + time * 0.25;
      return [Math.cos(a) * 0.105 * size, 0, Math.sin(a) * 0.105 * size];
    })
  ];
  const v = verts3.map((p) => project([at[0] + p[0], at[1] + p[1], at[2] + p[2]]));
  const faces = Array.from({ length: 8 }, (_, i) => [
    v[i % 2],
    v[2 + (i >> 1)],
    v[2 + (((i >> 1) + 1) % 4)]
  ]);
  faces.sort((a, b) => b[0].z + b[1].z + b[2].z - (a[0].z + a[1].z + a[2].z));
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  for (const f of faces) {
    tracePath(ctx, f, true);
    ctx.fillStyle = rgba(rgb, 0.12 * strength);
    ctx.fill();
    ctx.strokeStyle = rgba(rgb, 0.65 * strength);
    ctx.lineWidth = 0.85;
    ctx.stroke();
  }
  ctx.restore();
}

function shortLabel(s: string, max = 28): string {
  const clean = (s || '').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

interface ProjectMindViewProps {
  projectName: string;
  theme: ThemeId;
  workers: ActiveWorkerDetail[];
  sessions: SessionSummary[];
  totalTokPerSec: number;
  totalTpm: number;
  onOpenChat: (vendor: VendorId, sessionId: string, title?: string) => void;
  onSwitchToCards: () => void;
}

export default function ProjectMindView({
  projectName,
  theme,
  workers,
  sessions,
  totalTokPerSec,
  totalTpm,
  onOpenChat,
  onSwitchToCards
}: ProjectMindViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  // Combine live workers + recent project sessions into one unified project constellation
  const nodes = useMemo<MindAgentNode[]>(() => {
    const map = new Map<string, MindAgentNode>();
    const sessionLookup = new Map<string, SessionSummary>();
    for (const s of sessions) {
      sessionLookup.set(`${s.vendor}:${s.id}`, s);
    }

    for (const w of workers) {
      const key = `${w.vendor}:${w.id}`;
      const matchSession = sessionLookup.get(key);
      map.set(key, {
        key,
        id: w.id,
        vendor: w.vendor,
        name: w.name,
        rawTitle: matchSession?.rawTitle || w.name,
        modelLabel: w.modelLabel,
        role: w.role,
        status: w.status,
        tokPerSec: w.tokPerSec,
        speedKind: w.speedKind,
        tpm: w.tpm,
        ttftMs: w.ttftMs,
        inputTokens: w.inputTokens,
        outputTokens: w.outputTokens,
        thinkingTokens: w.thinkingTokens,
        contextUsed: w.contextUsed,
        contextMax: w.contextMax,
        thinkingText: w.thinkingText,
        thinkingSource: w.thinkingSource,
        currentToolOrFile: w.currentToolOrFile,
        updatedAt: w.updatedAt,
        isLiveWorker: true
      });
    }

    // Add recent project chats (up to 12 total nodes) so the project constellation stays informative
    for (const s of sessions) {
      if (map.size >= 12) break;
      const key = `${s.vendor}:${s.id}`;
      if (map.has(key)) continue;
      map.set(key, {
        key,
        id: s.id,
        vendor: s.vendor,
        name: s.title,
        rawTitle: s.rawTitle || s.title,
        modelLabel: s.model,
        role: s.workerRole || 'foreground',
        status: s.status,
        tokPerSec: s.tokPerSec,
        speedKind: s.speedKind,
        tpm: Math.round(s.tokPerSec * 60),
        ttftMs: null,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        contextUsed: null,
        contextMax: null,
        thinkingText: 'Session is currently idle. Click Open & Dock to resume this agent inside OmniTool.',
        thinkingSource: 'idle',
        currentToolOrFile: s.lastActivity || 'Idle',
        updatedAt: s.updatedAt,
        isLiveWorker: false
      });
    }

    return Array.from(map.values()).sort((a, b) => {
      const aScore = a.status === 'working' ? 3 : a.status === 'waiting' ? 2 : a.isLiveWorker ? 1 : 0;
      const bScore = b.status === 'working' ? 3 : b.status === 'waiting' ? 2 : b.isLiveWorker ? 1 : 0;
      if (bScore !== aScore) return bScore - aScore;
      return b.updatedAt - a.updatedAt;
    });
  }, [workers, sessions]);

  // Lay out all project agents on clean 3D spherical orbits around the Project Core
  const positioned = useMemo<PositionedNode[]>(() => {
    const count = nodes.length;
    return nodes.map((node, i) => {
      // Group subtly by vendor sector while keeping even spacing around the sphere
      const baseAngle = count > 0 ? (i / count) * TAU - Math.PI / 2 : 0;
      const isSub = node.role !== 'foreground';
      const isWorking = node.status === 'working';
      const radius = isWorking ? 1.18 : isSub ? 1.56 : 1.38;
      const elevation = count <= 1 ? 0.08 : Math.sin(i * 1.9 + 0.5) * 0.42;

      const pos: V3 = [
        Math.cos(baseAngle) * radius,
        elevation,
        Math.sin(baseAngle) * radius
      ];

      const hasStep =
        node.currentToolOrFile &&
        node.currentToolOrFile !== 'Ready' &&
        node.currentToolOrFile !== 'Idle';
      let satPos: V3 | null = null;
      if (hasStep) {
        const out = norm(pos);
        satPos = [
          pos[0] + out[0] * 0.42 + Math.cos(baseAngle + 1.2) * 0.14,
          pos[1] + 0.18,
          pos[2] + out[2] * 0.42 + Math.sin(baseAngle + 1.2) * 0.14
        ];
      }

      return {
        data: node,
        pos,
        rgb: VENDOR_RGB[node.vendor],
        satPos,
        satLabel: hasStep ? shortLabel(node.currentToolOrFile, 30) : null
      };
    });
  }, [nodes]);

  const workingCount = nodes.filter((n) => n.status === 'working').length;
  const waitingCount = nodes.filter((n) => n.status === 'waiting').length;
  const projectMood: 'working' | 'waiting' | 'idle' =
    workingCount > 0 ? 'working' : waitingCount > 0 ? 'waiting' : 'idle';

  const selectedNode = useMemo(
    () => nodes.find((n) => n.key === selectedKey) || null,
    [nodes, selectedKey]
  );

  // Camera + hit target refs (kept out of React state for silky 60fps rendering)
  const camRef = useRef({
    yaw: 0.35,
    pitch: 0.24,
    zoom: 1.0,
    targetYaw: 0.35,
    targetPitch: 0.24,
    targetZoom: 1.0,
    dragging: false,
    moved: false,
    lastX: 0,
    lastY: 0,
    lastInputAt: 0
  });
  const hitTargetsRef = useRef<Array<{ key: string; x: number; y: number; r: number }>>([]);
  const hoveredRef = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const positionedRef = useRef<PositionedNode[]>(positioned);
  const moodRef = useRef(projectMood);
  const projectNameRef = useRef(projectName);
  const themeRef = useRef<ThemeId>(theme);

  useEffect(() => {
    hoveredRef.current = hoveredKey;
  }, [hoveredKey]);
  useEffect(() => {
    selectedRef.current = selectedKey;
  }, [selectedKey]);
  useEffect(() => {
    positionedRef.current = positioned;
  }, [positioned]);
  useEffect(() => {
    moodRef.current = projectMood;
  }, [projectMood]);
  useEffect(() => {
    projectNameRef.current = projectName;
  }, [projectName]);
  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  const resetCamera = () => {
    camRef.current.targetYaw = 0.35;
    camRef.current.targetPitch = 0.24;
    camRef.current.targetZoom = 1.0;
    camRef.current.lastInputAt = performance.now();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = 800;
    let height = 500;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(300, Math.floor(rect.width));
      height = Math.max(300, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const startMs = performance.now();

    const frame = (nowMs: number) => {
      rafId = requestAnimationFrame(frame);
      if (document.visibilityState === 'hidden') return;

      const time = (nowMs - startMs) / 1000;
      const cam = camRef.current;
      const mood = moodRef.current;
      const items = positionedRef.current;

      // Gentle auto-orbit when user isn't dragging
      if (!cam.dragging && nowMs - cam.lastInputAt > 3500) {
        cam.targetYaw += mood === 'working' ? 0.0024 : 0.0011;
      }

      cam.yaw += (cam.targetYaw - cam.yaw) * 0.1;
      cam.pitch += (cam.targetPitch - cam.pitch) * 0.1;
      cam.zoom += (cam.targetZoom - cam.zoom) * 0.12;

      const cy = Math.cos(cam.yaw);
      const sy = Math.sin(cam.yaw);
      const cp = Math.cos(cam.pitch);
      const sp = Math.sin(cam.pitch);
      const cx = width * 0.5;
      const cyMid = height * 0.5;
      const baseScale = Math.min(width, height) * 0.36 * cam.zoom;

      const project = (p: V3): Projected => {
        const x1 = p[0] * cy + p[2] * sy;
        const z1 = -p[0] * sy + p[2] * cy;
        const y2 = p[1] * cp - z1 * sp;
        const z2 = p[1] * sp + z1 * cp;
        const persp = FOV / Math.max(0.6, FOV - z2);
        return {
          x: cx + x1 * baseScale * persp,
          y: cyMid - y2 * baseScale * persp,
          z: z2,
          scale: baseScale * persp
        };
      };

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const isVista = themeRef.current === 'vista';

      if (isVista) {
        // Authentic Windows Vista Aurora Wallpaper canvas background
        const bgGrad = ctx.createLinearGradient(0, 0, width, height);
        bgGrad.addColorStop(0, '#042732');
        bgGrad.addColorStop(0.32, '#094e5c');
        bgGrad.addColorStop(0.64, '#0f7e82');
        bgGrad.addColorStop(0.86, '#2bb18f');
        bgGrad.addColorStop(1, '#7ce068');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);

        // Sweeping luminous Frutiger Aero Aurora Borealis silk ribbons
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const ribbons = [
          { yBase: height * 0.72, amp: 46, freq: 0.0042, speed: 0.35, rgb: '165,248,108', alpha: 0.22, thick: 54 },
          { yBase: height * 0.62, amp: 58, freq: 0.0034, speed: -0.26, rgb: '72,235,216', alpha: 0.2, thick: 68 },
          { yBase: height * 0.34, amp: 38, freq: 0.0048, speed: 0.2, rgb: '58,215,245', alpha: 0.14, thick: 46 }
        ];
        for (const rb of ribbons) {
          ctx.beginPath();
          for (let x = 0; x <= width; x += 24) {
            const y =
              rb.yBase +
              Math.sin(x * rb.freq + time * rb.speed) * rb.amp -
              (x / width) * height * 0.18;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = rgba(rb.rgb, rb.alpha);
          ctx.lineWidth = rb.thick;
          ctx.lineCap = 'round';
          ctx.stroke();

          ctx.strokeStyle = rgba('230,255,235', rb.alpha * 0.55);
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // Pure obsidian background matching Antigravity theme
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, width, height);
      }

      // Subtle atmospheric radial vignette behind the core
      const coreRgb = isVista
        ? mood === 'working'
          ? '158,250,115'
          : mood === 'waiting'
            ? '255,192,74'
            : '112,242,238'
        : mood === 'working'
          ? '245,168,66'
          : mood === 'waiting'
            ? '96,210,255'
            : '212,212,220';
      const bgGlow = ctx.createRadialGradient(cx, cyMid, 0, cx, cyMid, Math.min(width, height) * 0.45);
      bgGlow.addColorStop(0, rgba(coreRgb, isVista ? 0.24 : mood === 'working' ? 0.09 : 0.045));
      bgGlow.addColorStop(0.55, rgba(coreRgb, isVista ? 0.06 : 0.015));
      bgGlow.addColorStop(1, isVista ? 'rgba(6,53,66,0)' : 'rgba(9,9,11,0)');
      ctx.fillStyle = bgGlow;
      ctx.fillRect(0, 0, width, height);

      // 1. Subtle 3D outer orbital guide rings around the Project Core
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const ringSpeed = mood === 'working' ? 0.42 : 0.1;
      for (let rIdx = 0; rIdx < 2; rIdx++) {
        const rr = rIdx === 0 ? 1.18 : 1.5;
        const tiltX = rIdx === 0 ? 0.22 : -0.32;
        const pts: Projected[] = [];
        for (let i = 0; i <= 72; i++) {
          const a = (i / 72) * TAU + time * ringSpeed * (rIdx === 0 ? 1 : -0.7);
          const px = Math.cos(a) * rr;
          const pz = Math.sin(a) * rr;
          const py = Math.sin(a) * rr * tiltX;
          pts.push(project([px, py, pz]));
        }
        tracePath(ctx, pts);
        ctx.strokeStyle = rgba(isVista ? '210,255,250' : '212,212,220', isVista ? (rIdx === 0 ? 0.2 : 0.12) : rIdx === 0 ? 0.08 : 0.045);
        ctx.lineWidth = isVista ? 1.0 : 0.8;
        ctx.stroke();
      }
      ctx.restore();

      // 2. Central Project Core: swirling 3D particle swarm + glass petals + heart glow
      const breath = mood === 'working' ? 1 + Math.sin(time * 2.4) * 0.12 : 1 + Math.sin(time * 1.1) * 0.04;
      const coreSpin = time * (mood === 'working' ? 2.1 : 0.55);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const p of CORE_SWARM) {
        const place = (ph: number) => {
          const co = Math.cos(ph) * p.r * breath;
          const si = Math.sin(ph) * p.r * breath;
          return project([
            p.u[0] * co + p.v[0] * si,
            p.u[1] * co + p.v[1] * si,
            p.u[2] * co + p.v[2] * si
          ]);
        };
        const ph = p.ph + p.w * coreSpin;
        const now = place(ph);
        const was = place(ph - p.w * 0.08);
        ctx.beginPath();
        ctx.moveTo(was.x, was.y);
        ctx.lineTo(now.x, now.y);
        ctx.strokeStyle = rgba(coreRgb, mood === 'working' ? 0.42 : 0.24);
        ctx.lineWidth = p.s * 0.65;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(now.x, now.y, p.s * 0.85, 0, TAU);
        ctx.fillStyle = rgba(coreRgb, mood === 'working' ? 0.72 : 0.42);
        ctx.fill();
      }

      const centerP = project([0, 0, 0]);
      const heartR = Math.max(16, centerP.scale * 0.24 * breath);
      const heartGlow = ctx.createRadialGradient(centerP.x, centerP.y, 0, centerP.x, centerP.y, heartR * 2.1);
      heartGlow.addColorStop(0, rgba('255,250,240', mood === 'working' ? 0.7 : 0.35));
      heartGlow.addColorStop(0.24, rgba(coreRgb, mood === 'working' ? 0.45 : 0.2));
      heartGlow.addColorStop(0.6, rgba(coreRgb, 0.1));
      heartGlow.addColorStop(1, rgba(coreRgb, 0));
      ctx.fillStyle = heartGlow;
      ctx.fillRect(centerP.x - heartR * 2.1, centerP.y - heartR * 2.1, heartR * 4.2, heartR * 4.2);
      ctx.restore();

      drawCoreGlass(ctx, project, time, mood === 'working' ? 0.85 : 0.48, coreRgb);

      // 3. Braided strands + Agent Constellations sorted back-to-front
      const sorted = items
        .map((item) => ({ item, proj: project(item.pos) }))
        .sort((a, b) => a.proj.z - b.proj.z);

      const nextHits: Array<{ key: string; x: number; y: number; r: number }> = [];

      for (const { item, proj } of sorted) {
        const { data, pos, rgb, satPos, satLabel } = item;
        const isWorking = data.status === 'working';
        const isWaiting = data.status === 'waiting';
        const isSel = selectedRef.current === data.key;
        const isHov = hoveredRef.current === data.key;
        const strength = isSel || isHov ? 1.15 : isWorking ? 1.0 : isWaiting ? 0.85 : data.isLiveWorker ? 0.62 : 0.38;

        // Braided 3-strand neural filaments from Project Core -> Agent Node
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const strandCount = isWorking || isSel || isHov ? 3 : 1;
        const curve = (t: number, strand: number): Projected => {
          const bend = Math.sin(t * Math.PI);
          const phase = t * TAU + (strand * TAU) / 3;
          return project([
            pos[0] * t + Math.sin(phase) * bend * 0.032,
            pos[1] * t + Math.sin(t * TAU) * 0.09 + Math.cos(phase) * bend * 0.036,
            pos[2] * t + bend * 0.12
          ]);
        };

        for (let sIdx = 0; sIdx < strandCount; sIdx++) {
          const pts = Array.from({ length: 33 }, (_, i) => curve(i / 32, sIdx));
          tracePath(ctx, pts);
          ctx.lineWidth = sIdx === 0 ? 3.5 : 1.6;
          ctx.strokeStyle = rgba(rgb, 0.04 * strength);
          ctx.stroke();

          tracePath(ctx, pts);
          ctx.lineWidth = sIdx === 0 ? 1.05 : 0.6;
          ctx.strokeStyle = rgba(rgb, (isWorking ? 0.48 : 0.28) * strength);
          ctx.stroke();

          if (isWorking) {
            for (let k = 0; k < 2; k++) {
              const sp = curve((time * 0.24 + k * 0.5 + sIdx * 0.11) % 1, sIdx);
              ctx.beginPath();
              ctx.arc(sp.x, sp.y, 1.9, 0, TAU);
              ctx.fillStyle = rgba(rgb, 0.92 * strength);
              ctx.fill();
            }
          }
        }

        // Agent node halo
        const nodeR = Math.max(10, proj.scale * (isWorking ? 0.12 : 0.09));
        const nGlow = ctx.createRadialGradient(proj.x, proj.y, 0, proj.x, proj.y, nodeR * 2.2);
        nGlow.addColorStop(0, rgba(rgb, (isWorking ? 0.34 : 0.18) * strength));
        nGlow.addColorStop(1, rgba(rgb, 0));
        ctx.fillStyle = nGlow;
        ctx.fillRect(proj.x - nodeR * 2.2, proj.y - nodeR * 2.2, nodeR * 4.4, nodeR * 4.4);

        // Working mini-swarm around active agents
        if (isWorking) {
          const mSpin = time * 2.3;
          const mBreath = 1 + Math.sin(time * 2.6 + pos[0]) * 0.14;
          for (const mp of MINI_SWARM) {
            const ph = mp.ph + mp.w * mSpin;
            const co = Math.cos(ph) * mp.r * mBreath;
            const si = Math.sin(ph) * mp.r * mBreath;
            const pNow = project([
              pos[0] + mp.u[0] * co + mp.v[0] * si,
              pos[1] + mp.u[1] * co + mp.v[1] * si,
              pos[2] + mp.u[2] * co + mp.v[2] * si
            ]);
            ctx.beginPath();
            ctx.arc(pNow.x, pNow.y, mp.s * 0.75, 0, TAU);
            ctx.fillStyle = rgba(rgb, 0.65 * strength);
            ctx.fill();
          }
        }

        // Subtle tilted orbit ring around the crystal
        const ringPts = Array.from({ length: 49 }, (_, i) => {
          const a = (i / 48) * TAU + time * (isWorking ? 0.6 : 0.12);
          const rr = data.role === 'foreground' ? 0.18 : 0.13;
          return project([
            pos[0] + Math.cos(a) * rr,
            pos[1] + Math.sin(a) * rr * 0.35,
            pos[2] + Math.sin(a) * rr * 0.7
          ]);
        });
        tracePath(ctx, ringPts);
        ctx.lineWidth = isSel || isHov ? 1.2 : 0.65;
        ctx.strokeStyle = rgba(rgb, (isSel || isHov ? 0.75 : 0.32) * strength);
        ctx.stroke();

        // Active tool/file satellite branching off the agent node
        if (satPos && (isWorking || isSel || isHov)) {
          const sProj = project(satPos);
          ctx.beginPath();
          ctx.moveTo(proj.x, proj.y);
          ctx.lineTo(sProj.x, sProj.y);
          ctx.strokeStyle = rgba(rgb, 0.35 * strength);
          ctx.lineWidth = 0.85;
          ctx.stroke();

          if (isWorking) {
            const tPulse = (time * 0.6) % 1;
            const px = proj.x + (sProj.x - proj.x) * tPulse;
            const py = proj.y + (sProj.y - proj.y) * tPulse;
            ctx.beginPath();
            ctx.arc(px, py, 1.6, 0, TAU);
            ctx.fillStyle = rgba('255,255,255', 0.85);
            ctx.fill();
          }

          ctx.beginPath();
          ctx.arc(sProj.x, sProj.y, 3.2, 0, TAU);
          ctx.fillStyle = rgba(rgb, 0.85);
          ctx.fill();

          if (satLabel) {
            ctx.save();
            ctx.globalCompositeOperation = 'source-over';
            ctx.font = '10px Consolas, monospace';
            ctx.fillStyle = 'rgba(212,212,220,0.78)';
            ctx.fillText(satLabel, sProj.x + 7, sProj.y + 3);
            ctx.restore();
          }
        }
        ctx.restore();

        // Faceted 3D crystal at the agent node
        drawFacetedCrystal(
          ctx,
          project,
          pos,
          rgb,
          strength,
          time,
          data.role === 'foreground' ? (isWorking ? 1.05 : 0.86) : 0.65
        );

        // Selection ring highlight
        if (isSel || isHov) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(proj.x, proj.y, Math.max(16, nodeR * 1.15), 0, TAU);
          ctx.strokeStyle = rgba(rgb, isSel ? 0.9 : 0.55);
          ctx.lineWidth = 1.25;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.restore();
        }

        // Crisp clean label under node
        ctx.save();
        ctx.font = `${isSel || isHov || isWorking ? 600 : 500} 11.5px "Segoe UI", Inter, sans-serif`;
        const label = shortLabel(data.name, 24);
        const sub = isWorking
          ? `${data.modelLabel} · ${data.tokPerSec} tok/s`
          : data.modelLabel;
        ctx.textAlign = 'center';
        ctx.fillStyle = isSel || isHov || isWorking ? '#f4f4f6' : 'rgba(212,212,220,0.72)';
        ctx.fillText(label, proj.x, proj.y + nodeR + 15);
        ctx.font = '10px Consolas, monospace';
        ctx.fillStyle = rgba(rgb, isSel || isHov || isWorking ? 0.92 : 0.6);
        ctx.fillText(sub, proj.x, proj.y + nodeR + 28);
        ctx.restore();

        nextHits.push({ key: data.key, x: proj.x, y: proj.y, r: Math.max(22, nodeR + 10) });
      }

      // Core project label
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '600 11px "Segoe UI", Inter, sans-serif';
      ctx.fillStyle = 'rgba(236,236,239,0.72)';
      ctx.fillText(projectNameRef.current || 'Project Core', centerP.x, centerP.y + heartR + 18);
      ctx.restore();

      hitTargetsRef.current = nextHits;
      ctx.restore();
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const findHitAt = (clientX: number, clientY: number): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    // Check front-most first
    const hits = hitTargetsRef.current;
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      if (Math.hypot(x - h.x, y - h.y) <= h.r) return h.key;
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cam = camRef.current;
    cam.dragging = true;
    cam.moved = false;
    cam.lastX = e.clientX;
    cam.lastY = e.clientY;
    cam.lastInputAt = performance.now();
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cam = camRef.current;
    if (cam.dragging) {
      const dx = e.clientX - cam.lastX;
      const dy = e.clientY - cam.lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) cam.moved = true;
      cam.targetYaw += dx * 0.008;
      cam.targetPitch = Math.max(-1.15, Math.min(1.15, cam.targetPitch + dy * 0.008));
      cam.lastX = e.clientX;
      cam.lastY = e.clientY;
      cam.lastInputAt = performance.now();
      return;
    }
    const hit = findHitAt(e.clientX, e.clientY);
    if (hit !== hoveredKey) setHoveredKey(hit);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cam = camRef.current;
    const wasMoved = cam.moved;
    cam.dragging = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    if (!wasMoved) {
      const hit = findHitAt(e.clientX, e.clientY);
      setSelectedKey((prev) => (hit ? (prev === hit ? null : hit) : null));
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const cam = camRef.current;
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    cam.targetZoom = Math.max(0.55, Math.min(2.2, cam.targetZoom * factor));
    cam.lastInputAt = performance.now();
  };

  return (
    <div className="mind-stage-shell">
      {/* Top minimal HUD overlay */}
      <div className="mind-hud-top">
        <div className="mind-hud-left">
          <span className={`mind-mood-dot ${projectMood}`} />
          <strong style={{ color: '#ececef', fontSize: 12.5 }}>{projectName || 'Project Mind'}</strong>
          <span className="mind-hud-meta">
            {workingCount > 0
              ? `${workingCount} active · ${totalTokPerSec} tok/s · ${totalTpm} TPM`
              : `${nodes.length} agent${nodes.length === 1 ? '' : 's'} in project · Idle`}
          </span>
        </div>
        <div className="mind-hud-actions">
          <button className="mini-btn" onClick={resetCamera} title="Reset 3D camera">
            Reset View
          </button>
          <button className="mini-btn" onClick={onSwitchToCards} title="Switch to classic cards + oscilloscope">
            Cards View
          </button>
        </div>
      </div>

      {/* Interactive 3D Constellation Canvas */}
      <div ref={containerRef} className="mind-canvas-wrap">
        <canvas
          ref={canvasRef}
          style={{ cursor: hoveredKey ? 'pointer' : 'grab', display: 'block' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            camRef.current.dragging = false;
            setHoveredKey(null);
          }}
          onDoubleClick={resetCamera}
          onWheel={handleWheel}
        />

        {nodes.length === 0 && (
          <div className="mind-empty-hint">
            No active or recent agents in this project yet. Launch Claude, Codex, or Antigravity above to light up the constellation.
          </div>
        )}

        {/* Floating Clean Inspector when a node is clicked */}
        {selectedNode && (
          <div className="mind-inspector-card">
            <div className="mind-inspector-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <span className={`vendor-tag ${selectedNode.vendor}`}>{selectedNode.vendor}</span>
                <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {selectedNode.name}
                </strong>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button
                  className="mini-btn"
                  onClick={() => onOpenChat(selectedNode.vendor, selectedNode.id, selectedNode.rawTitle || selectedNode.name)}
                >
                  Open &amp; Dock ◫
                </button>
                <button className="icon-mini-btn" onClick={() => setSelectedKey(null)} title="Close inspector">
                  ✕
                </button>
              </div>
            </div>

            <div className="mind-inspector-meta">
              <span>{selectedNode.modelLabel}</span>
              <span>•</span>
              <span>{selectedNode.status}</span>
              {selectedNode.tokPerSec > 0 && (
                <>
                  <span>•</span>
                  <span>{selectedNode.tokPerSec} tok/s</span>
                </>
              )}
              {selectedNode.ttftMs ? (
                <>
                  <span>•</span>
                  <span>TTFT {selectedNode.ttftMs}ms</span>
                </>
              ) : null}
              {selectedNode.contextUsed && selectedNode.contextMax ? (
                <>
                  <span>•</span>
                  <span>
                    Ctx {Math.round((selectedNode.contextUsed / selectedNode.contextMax) * 100)}%
                  </span>
                </>
              ) : null}
            </div>

            <div className="mind-inspector-step">Step: {selectedNode.currentToolOrFile}</div>

            <div className="mind-inspector-thought">{selectedNode.thinkingText}</div>
          </div>
        )}

        {/* Bottom quick agent pills + interaction hint */}
        <div className="mind-hud-bottom">
          <div className="mind-node-pills">
            {nodes.slice(0, 8).map((n) => (
              <button
                key={n.key}
                className={`mind-node-pill ${selectedKey === n.key ? 'active' : ''}`}
                onClick={() => setSelectedKey((prev) => (prev === n.key ? null : n.key))}
              >
                <span className={`mind-vendor-dot ${n.vendor}`} />
                <span>{shortLabel(n.name, 20)}</span>
                {n.status === 'working' && <span className="mind-pill-live">●</span>}
              </button>
            ))}
          </div>
          <span className="mind-hint-text">Drag to orbit · Scroll to zoom · Click node to inspect</span>
        </div>
      </div>
    </div>
  );
}
