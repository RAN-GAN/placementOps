import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChallengeManifest } from './api';

export type SpawnPhase = 'creating' | 'booting' | 'indexing';

interface CodingLabSpawnLoaderProps {
  challenge: ChallengeManifest;
  phase: SpawnPhase;
}

const GRID_W = 24;
const GRID_H = 16;
const SCENE_DURATION_MS = 3000;

const PALETTE: Record<string, string> = {
  w: '#f4f4f6', // crisp white / steam / highlight
  s: '#9494a3', // slate / metal
  d: '#3f3f4c', // dark slate / chassis
  k: '#26262f', // deep shadow / frame
  b: '#8ab4ff', // accent blue
  c: '#38bdf8', // sky cyan / droplets
  g: '#34d399', // emerald / leaves / ok LED
  l: '#86efac', // mint highlight
  y: '#fbbf24', // amber / bloom / spark
  o: '#fb923c', // terracotta / warm coral
  r: '#f87171', // ladybug / red balloon
  p: '#c084fc', // soft lavender / balloon
  n: '#8c5a3c', // wood / soil / pot shade
  m: '#5a3824', // dark soil / coffee
  t: '#2dd4bf', // teal container
};

interface SceneDef {
  id: string;
  caption: string;
  sub: string;
  glow: string; // subtle rgb glow matching the scene mood
  accentHex: string;
  rows: string[];
}

// Each scene is authored on an exact 24x16 grid.
// '.' = empty cell
const SCENES: SceneDef[] = [
  {
    id: 'bugs',
    caption: 'Sprinkling bugs',
    sub: 'Carefully placing realistic chaos in the codebase',
    glow: '248, 113, 113',
    accentHex: '#f87171',
    rows: [
      '........................', // 0
      '....d.d.................', // 1
      '.....d..................', // 2
      '........................', // 3
      '.........d...d..........', // 4
      '..........ddd...........', // 5
      '........rrrrrrr.........', // 6
      '.......rwrkrkrrr........', // 7
      '......drkrrkrkrrd.......', // 8
      '.......rrkrrkrrr........', // 9
      '......drkrkrrkrrd.......', // 10
      '.......rrrkrrkrr........', // 11
      '........rrrrrrr.........', // 12
      '.......d..d.d..d........', // 13
      '....kkkkd.k.k.dkkkk.....', // 14
      '........................', // 15
    ],
  },
  {
    id: 'balloons',
    caption: 'Blowing balloons',
    sub: 'Inflating fresh ports and floating containers',
    glow: '138, 180, 255',
    accentHex: '#8ab4ff',
    rows: [
      '........................', // 0
      '......rrr...............', // 1
      '.....rwrrr.....bbb......', // 2
      '.....rrrrr....bwbbb.....', // 3
      '.....rrrrr....bbbbb.....', // 4
      '......rrr..yy..bbb......', // 5
      '.......r..ywyy..b.......', // 6
      '.......s..yyyy..s.......', // 7
      '......s....yy....s......', // 8
      '.......s...y....s.......', // 9
      '........s..s...s........', // 10
      '.........s..s.s.........', // 11
      '..........s.ss..........', // 12
      '...........ss...........', // 13
      '...........s............', // 14
      '........................', // 15
    ],
  },
  {
    id: 'plants',
    caption: 'Watering the plants',
    sub: 'Growing clean workspaces from tiny seeds',
    glow: '52, 211, 153',
    accentHex: '#34d399',
    rows: [
      '........................', // 0
      '...bbbb.................', // 1
      '..bbwbbb................', // 2
      '..bbbbbbbbb.............', // 3
      '...bbbbbb.bb............', // 4
      '....bbbb..b.............', // 5
      '...........c............', // 6
      '............c...........', // 7
      '.............c...g......', // 8
      '..............gg.g.gg...', // 9
      '...............g.ggg....', // 10
      '................gg......', // 11
      '..............ooooooo...', // 12
      '..............onnnono...', // 13
      '...............onono....', // 14
      '...............nnnnn....', // 15
    ],
  },
  {
    id: 'containers',
    caption: 'Stacking containers',
    sub: 'Snapping isolated services neatly together',
    glow: '56, 189, 248',
    accentHex: '#38bdf8',
    rows: [
      '........................', // 0
      '........................', // 1
      '..........w.w...........', // 2
      '...........w............', // 3
      '......tttttttt..........', // 4
      '......twtwtwtt..........', // 5
      '......tttttttt..........', // 6
      '....bbbbbbbbbbbb........', // 7
      '....bwbwbwbwbwbb........', // 8
      '....bbbbbbbbbbbb........', // 9
      '..cccccccccccccccc......', // 10
      '..cwcwcwcwcwcwcwcc......', // 11
      '..cckccccccccckccc......', // 12
      '.dddddddddddddddddd.....', // 13
      '.dssssssssssssssssd.....', // 14
      '........................', // 15
    ],
  },
  {
    id: 'espresso',
    caption: 'Brewing espresso',
    sub: 'Waking up the runtime with double-shot logs',
    glow: '251, 146, 60',
    accentHex: '#fb923c',
    rows: [
      '........................', // 0
      '.......w...w............', // 1
      '......w...w.............', // 2
      '.......w...w............', // 3
      '........................', // 4
      '.....wwwwwwww...........', // 5
      '.....wmmmmmmww..........', // 6
      '.....wmmmmmmw.w...dddd..', // 7
      '.....wosssosw.w...dgbd..', // 8
      '.....wosssosww....dybd..', // 9
      '.....wooooosw.....dddd..', // 10
      '......wwwwww......dkkd..', // 11
      '....ssssssssss....dggd..', // 12
      '.....dddddddd.....dddd..', // 13
      '........................', // 14
      '........................', // 15
    ],
  },
  {
    id: 'semicolons',
    caption: 'Placing semicolons',
    sub: 'Making sure the right bugs stay broken',
    glow: '192, 132, 252',
    accentHex: '#c084fc',
    rows: [
      '........................', // 0
      '........................', // 1
      '.....ss..........ss.....', // 2
      '....s....pppp......s....', // 3
      '....s...pwwwwp.....s....', // 4
      '...s....pwwwwp......s...', // 5
      '...s.....pppp.......s...', // 6
      '....s..............s....', // 7
      '....s....pppp......s....', // 8
      '.....s..pwwwwp....s.....', // 9
      '.........pwwp...........', // 10
      '..........pp............', // 11
      '.........pp.............', // 12
      '........pp..............', // 13
      '........................', // 14
      '........................', // 15
    ],
  },
  {
    id: 'hamsters',
    caption: 'Winding up the wheel',
    sub: 'Getting test runners up to cruising speed',
    glow: '251, 191, 36',
    accentHex: '#fbbf24',
    rows: [
      '........................', // 0
      '..........yyyy..........', // 1
      '........yyddddyy........', // 2
      '.......yd..yy..dy.......', // 3
      '......yd...yy...dy......', // 4
      '......yd.w.yy.w.dy......', // 5
      '.....ydd..yyyy..ddy.....', // 6
      '.....yyyyyywwyyyyyy.....', // 7
      '.....ydd..yyyy..ddy.....', // 8
      '......yd.w.yy.w.dy......', // 9
      '......yd...yy...dy......', // 10
      '.......yd..yy..dy.......', // 11
      '........yyddddyy........', // 12
      '..........yyyy..........', // 13
      '........................', // 14
      '........................', // 15
    ],
  },
  {
    id: 'lock',
    caption: 'Hiding the answer key',
    sub: 'Sealing locked tests behind the lab wall',
    glow: '52, 211, 153',
    accentHex: '#34d399',
    rows: [
      '........................', // 0
      '..........ssss..........', // 1
      '.........swwwws.........', // 2
      '........sw....ws........', // 3
      '........sw....ws........', // 4
      '........sw....ws........', // 5
      '.......yyyyyyyyyy.......', // 6
      '.......ywwwwwwwwy.......', // 7
      '.......yyyykkyyyy.......', // 8
      '.......yyykkkkyyy.......', // 9
      '.......yyyykkyyyy.......', // 10
      '.......yyyykkyyyy.......', // 11
      '.......yooooooooy.......', // 12
      '........yyyyyyyy........', // 13
      '........................', // 14
      '........................', // 15
    ],
  },
];

interface TargetPixel {
  x: number;
  y: number;
  color: string;
  rgb: [number, number, number];
}

interface Particle {
  x: number;
  y: number;
  tx: number;
  ty: number;
  vx: number;
  vy: number;
  color: [number, number, number];
  targetColor: [number, number, number];
  alpha: number;
  targetAlpha: number;
  delay: number;
  active: boolean;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function parseScene(scene: SceneDef): TargetPixel[] {
  const out: TargetPixel[] = [];
  for (let y = 0; y < GRID_H; y++) {
    const row = scene.rows[y] || '';
    for (let x = 0; x < GRID_W; x++) {
      const ch = row[x];
      if (!ch || ch === '.') continue;
      const hex = PALETTE[ch];
      if (!hex) continue;
      out.push({ x, y, color: hex, rgb: hexToRgb(hex) });
    }
  }
  return out;
}

const PARSED_SCENES = SCENES.map(parseScene);
const MAX_PIXELS = Math.max(...PARSED_SCENES.map((s) => s.length)) + 16;

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const PHASES: { key: SpawnPhase; label: string }[] = [
  { key: 'creating', label: 'Session' },
  { key: 'booting', label: 'Containers' },
  { key: 'indexing', label: 'Workspace' },
];

const PHASE_TARGET_BLOCKS: Record<SpawnPhase, number> = {
  creating: 5,
  booting: 17,
  indexing: 23,
};

export const CodingLabSpawnLoader: React.FC<CodingLabSpawnLoaderProps> = ({
  challenge,
  phase,
}) => {
  const [sceneIdx, setSceneIdx] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [typedLen, setTypedLen] = useState(0);
  const [litBlocks, setLitBlocks] = useState(3);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneIdxRef = useRef(0);
  const sceneStartedAtRef = useRef(performance.now());
  const particlesRef = useRef<Particle[]>([]);
  const sparksRef = useRef<Spark[]>([]);
  const reducedMotionRef = useRef(false);

  const scene = SCENES[sceneIdx];

  // Respect prefers-reduced-motion
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = mq.matches;
    const onChange = (ev: MediaQueryListEvent) => {
      reducedMotionRef.current = ev.matches;
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Elapsed timer
  useEffect(() => {
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  // Auto-cycle whimsical scenes
  useEffect(() => {
    const id = window.setInterval(() => {
      setSceneIdx((prev) => (prev + 1) % SCENES.length);
    }, SCENE_DURATION_MS);
    return () => window.clearInterval(id);
  }, []);

  // Smooth typewriter effect per scene
  useEffect(() => {
    if (reducedMotionRef.current) {
      setTypedLen(scene.caption.length);
      return;
    }
    setTypedLen(0);
    let i = 0;
    const id = window.setInterval(() => {
      i += 1;
      setTypedLen(i);
      if (i >= scene.caption.length) {
        window.clearInterval(id);
      }
    }, 34);
    return () => window.clearInterval(id);
  }, [scene.caption]);

  // Creeping segmented pixel progress bar synced with real phase
  useEffect(() => {
    const ceiling = PHASE_TARGET_BLOCKS[phase];
    const id = window.setInterval(() => {
      setLitBlocks((prev) => {
        if (prev < ceiling) return prev + 1;
        return prev;
      });
    }, phase === 'indexing' ? 160 : phase === 'creating' ? 280 : 1400);
    return () => window.clearInterval(id);
  }, [phase]);

  // Assign particle targets whenever sceneIdx changes
  const assignScene = (nextIdx: number, scatter = true) => {
    const targets = PARSED_SCENES[nextIdx];
    const list = particlesRef.current;

    // Shuffle target indices slightly so morphing feels organic
    const order = targets.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = (i * 37 + nextIdx * 13) % (i + 1);
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }

    for (let i = 0; i < MAX_PIXELS; i++) {
      const p = list[i];
      if (i < targets.length) {
        const t = targets[order[i]];
        p.tx = t.x;
        p.ty = t.y;
        p.targetColor = t.rgb;
        p.targetAlpha = 1;
        p.active = true;
        p.delay = reducedMotionRef.current ? 0 : (t.x * 0.01 + t.y * 0.012 + (i % 7) * 0.018);
        if (scatter && !reducedMotionRef.current) {
          const angle = ((i * 2.39996) + nextIdx) % (Math.PI * 2);
          const kick = 0.65 + (i % 5) * 0.16;
          p.vx += Math.cos(angle) * kick;
          p.vy += Math.sin(angle) * kick - 0.35;
        }
        if (reducedMotionRef.current) {
          p.x = t.x;
          p.y = t.y;
          p.color = t.rgb;
          p.alpha = 1;
        }
      } else {
        p.active = false;
        p.targetAlpha = 0;
        p.delay = 0;
        // Drift unused pixels softly outward like dust
        p.tx = p.x < GRID_W / 2 ? -2 : GRID_W + 2;
        p.ty = p.y - 2.5;
        if (reducedMotionRef.current) {
          p.alpha = 0;
        }
      }
    }
    sceneIdxRef.current = nextIdx;
    sceneStartedAtRef.current = performance.now();
  };

  useEffect(() => {
    if (particlesRef.current.length === 0) return;
    assignScene(sceneIdx, true);
  }, [sceneIdx]);

  // Burst helper for interactive poke + ambient sparks
  const emitBurst = (gx: number, gy: number, count: number, color: string) => {
    if (reducedMotionRef.current) return;
    const sparks = sparksRef.current;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 1.6 + Math.random() * 4.2;
      sparks.push({
        x: gx,
        y: gy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 0.8,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.4,
        color,
        size: Math.random() > 0.45 ? 1 : 0.6,
      });
    }
  };

  // Main Canvas Animation Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Initialize particles starting scattered around the grid so first mount assembles!
    if (particlesRef.current.length === 0) {
      particlesRef.current = Array.from({ length: MAX_PIXELS }, (_, i) => {
        const angle = (i / MAX_PIXELS) * Math.PI * 2 * 3;
        const r = 6 + (i % 6) * 2.2;
        return {
          x: GRID_W / 2 + Math.cos(angle) * r,
          y: GRID_H / 2 + Math.sin(angle) * r * 0.75,
          tx: GRID_W / 2,
          ty: GRID_H / 2,
          vx: 0,
          vy: 0,
          color: [138, 180, 255] as [number, number, number],
          targetColor: [138, 180, 255] as [number, number, number],
          alpha: 0,
          targetAlpha: 0,
          delay: 0,
          active: false,
        };
      });
      assignScene(sceneIdxRef.current, false);
    }

    let rafId = 0;
    let lastTs = performance.now();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(240, Math.floor(rect.width));
      const h = Math.max(160, Math.floor(rect.height));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const drawCell = (
      cellX: number,
      cellY: number,
      color: string,
      alpha: number,
      cellSize: number,
      ox: number,
      oy: number,
      gap: number,
    ) => {
      if (alpha <= 0.01) return;
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      const px = ox + cellX * cellSize + gap * 0.5;
      const py = oy + cellY * cellSize + gap * 0.5;
      const s = cellSize - gap;
      ctx.fillStyle = color;
      ctx.fillRect(px, py, s, s);
      // Tiny crisp top bevel for tactile LED/pixel-brick feel
      if (s >= 6) {
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(px, py, s, Math.max(1, s * 0.16));
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const sceneElapsed = (now - sceneStartedAtRef.current) / 1000;
      const tSec = now / 1000;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.width / dpr;
      const height = canvas.height / dpr;

      ctx.clearRect(0, 0, width, height);

      const cellSize = Math.floor(Math.min((width - 24) / GRID_W, (height - 20) / GRID_H));
      const gap = cellSize >= 10 ? 2 : 1;
      const ox = Math.floor((width - cellSize * GRID_W) / 2);
      const oy = Math.floor((height - cellSize * GRID_H) / 2);

      // Subtle background pixel matrix (unlit cells)
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#131318';
      for (let gy = 0; gy < GRID_H; gy++) {
        for (let gx = 0; gx < GRID_W; gx++) {
          ctx.fillRect(
            ox + gx * cellSize + gap * 0.5,
            oy + gy * cellSize + gap * 0.5,
            cellSize - gap,
            cellSize - gap,
          );
        }
      }

      // Faint animated ambient shimmer row for bugs / code background
      const activeId = SCENES[sceneIdxRef.current].id;
      if (!reducedMotionRef.current) {
        if (activeId === 'bugs') {
          // Tiny falling bug-sprinkle pixels from top-right
          for (let i = 0; i < 6; i++) {
            const dropX = (3 + i * 3.7 + Math.sin(tSec * 2 + i) * 0.4) % GRID_W;
            const dropY = ((tSec * (2.6 + (i % 3) * 0.7) + i * 2.9) % (GRID_H + 1)) - 1;
            const col = i % 3 === 0 ? '#fbbf24' : i % 3 === 1 ? '#f87171' : '#34d399';
            drawCell(dropX, dropY, col, 0.42, cellSize, ox, oy, gap);
          }
          // Subtle blinking stray code dashes on far edges
          const pulse = Math.sin(tSec * 5) > 0 ? 0.25 : 0.1;
          drawCell(19, 4, '#8ab4ff', pulse, cellSize, ox, oy, gap);
          drawCell(20, 4, '#8ab4ff', pulse, cellSize, ox, oy, gap);
          drawCell(21, 4, '#8ab4ff', pulse, cellSize, ox, oy, gap);
          drawCell(19, 6, '#34d399', pulse, cellSize, ox, oy, gap);
          drawCell(20, 6, '#34d399', pulse, cellSize, ox, oy, gap);
          drawCell(2, 10, '#9494a3', pulse, cellSize, ox, oy, gap);
          drawCell(3, 10, '#9494a3', pulse, cellSize, ox, oy, gap);
        } else if (activeId === 'plants') {
          // Animated falling water droplets from the watering can spout
          for (let i = 0; i < 5; i++) {
            const prog = (tSec * 2.3 + i * 0.2) % 1;
            const dx = 10.5 + prog * 3.4;
            const dy = 5 + prog * 7.2;
            drawCell(dx, dy, prog > 0.5 ? '#8ab4ff' : '#38bdf8', 0.9 - prog * 0.4, cellSize, ox, oy, gap);
          }
          // Tiny sunny flower bloom appearing after ~1.1s of watering
          if (sceneElapsed > 0.95) {
            const bloom = Math.min(1, (sceneElapsed - 0.95) * 2.2);
            drawCell(16, 7, '#fbbf24', bloom, cellSize, ox, oy, gap);
            drawCell(15, 7, '#f4f4f6', bloom * 0.8, cellSize, ox, oy, gap);
            drawCell(17, 7, '#f4f4f6', bloom * 0.8, cellSize, ox, oy, gap);
            drawCell(16, 6, '#f4f4f6', bloom * 0.8, cellSize, ox, oy, gap);
          }
        } else if (activeId === 'balloons') {
          // Twinkling party confetti pixels drifting upward
          for (let i = 0; i < 5; i++) {
            const cx = (2 + i * 4.8) % GRID_W;
            const cy = GRID_H - ((tSec * (1.8 + (i % 2) * 0.6) + i * 3.3) % (GRID_H + 2));
            const col = i % 3 === 0 ? '#c084fc' : i % 3 === 1 ? '#34d399' : '#fbbf24';
            drawCell(cx, cy, col, 0.5, cellSize, ox, oy, gap);
          }
        } else if (activeId === 'containers') {
          // Rising little puff pixels above the dock
          for (let i = 0; i < 4; i++) {
            const prog = (tSec * 1.4 + i * 0.25) % 1;
            drawCell(9 + (i % 2) * 3 + Math.sin(tSec * 3 + i) * 0.4, 3 - prog * 3, '#f4f4f6', (1 - prog) * 0.45, cellSize, ox, oy, gap);
          }
        } else if (activeId === 'espresso') {
          // Cozy blinking server LED + rising steam wisps
          const blink = Math.floor(tSec * 4) % 2 === 0;
          drawCell(19, 8, blink ? '#34d399' : '#163a2c', 0.9, cellSize, ox, oy, gap);
          drawCell(20, 9, blink ? '#fbbf24' : '#8ab4ff', 0.9, cellSize, ox, oy, gap);
          for (let i = 0; i < 3; i++) {
            const prog = (tSec * 1.3 + i * 0.33) % 1;
            drawCell(6 + i * 2 + Math.sin(tSec * 3 + i) * 0.5, 4 - prog * 3.5, '#f4f4f6', (1 - prog) * 0.55, cellSize, ox, oy, gap);
          }
        } else if (activeId === 'semicolons') {
          // Corner sparkles snapping around the semicolon
          const sp = Math.sin(tSec * 6) > 0.2 ? 0.9 : 0.2;
          drawCell(7, 2, '#fbbf24', sp, cellSize, ox, oy, gap);
          drawCell(16, 12, '#8ab4ff', 1 - sp + 0.15, cellSize, ox, oy, gap);
          drawCell(15, 3, '#34d399', sp * 0.7, cellSize, ox, oy, gap);
        } else if (activeId === 'hamsters') {
          // Spark energy pixels flying off the spinning wheel
          for (let i = 0; i < 4; i++) {
            const a = tSec * 4.5 + i * (Math.PI / 2);
            drawCell(11.5 + Math.cos(a) * 6.8, 7 + Math.sin(a) * 6.2, '#fbbf24', 0.65, cellSize, ox, oy, gap);
          }
        } else if (activeId === 'lock') {
          // Subtle emerald scanline glint across the lock
          const glint = (tSec * 8) % (GRID_W + 4) - 2;
          if (glint >= 7 && glint <= 16) {
            drawCell(Math.floor(glint), 7, '#ffffff', 0.55, cellSize, ox, oy, gap);
            drawCell(Math.floor(glint), 8, '#ffffff', 0.35, cellSize, ox, oy, gap);
          }
        }
      }

      // Compute gentle whole-scene motion offsets per scene
      const bobY = reducedMotionRef.current
        ? 0
        : activeId === 'balloons'
          ? Math.sin(tSec * 2.8) * 0.55
          : activeId === 'bugs'
            ? Math.sin(tSec * 12) * 0.08
            : activeId === 'containers'
              ? Math.sin(tSec * 2.4) * 0.18
              : activeId === 'hamsters'
                ? Math.sin(tSec * 16) * 0.1
                : activeId === 'lock'
                  ? Math.sin(tSec * 2.2) * 0.16
                  : 0;

      // Update & draw pixel particles
      const particles = particlesRef.current;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!reducedMotionRef.current) {
          if (p.delay > 0) {
            p.delay -= dt;
          } else {
            // Subtle per-pixel life on active scene
            let extraX = 0;
            let extraY = bobY;
            if (p.active) {
              if (activeId === 'balloons') {
                const group = p.tx < 9 ? 0 : p.tx < 15 ? 1 : 2;
                extraY = Math.sin(tSec * 2.5 + group * 1.6) * 0.48;
                extraX = Math.cos(tSec * 1.6 + group * 1.1) * 0.12;
              } else if (activeId === 'bugs' && p.ty >= 13) {
                // Wiggling ladybug legs
                extraY = Math.sin(tSec * 16 + p.tx * 2) * 0.25;
              } else if (activeId === 'plants' && p.tx >= 14 && p.ty <= 11) {
                // Gentle breeze on the sprout leaves
                extraX = Math.sin(tSec * 3.1 + p.ty * 0.5) * 0.16;
              } else if (activeId === 'hamsters') {
                // Wheel shimmer bob
                const dx = p.tx - 11.5;
                const dy = p.ty - 7;
                const angle = Math.sin(tSec * 6) * 0.08;
                extraX = dx * (Math.cos(angle) - 1) - dy * Math.sin(angle);
                extraY = dx * Math.sin(angle) + dy * (Math.cos(angle) - 1);
              }
            }

            const spring = p.active ? 14 : 6.5;
            const damping = p.active ? 0.72 : 0.86;
            p.vx = (p.vx + (p.tx + extraX - p.x) * spring * dt) * damping;
            p.vy = (p.vy + (p.ty + extraY - p.y) * spring * dt) * damping;
            p.x += p.vx;
            p.y += p.vy;

            const cLerp = Math.min(1, dt * 8.5);
            p.color[0] += (p.targetColor[0] - p.color[0]) * cLerp;
            p.color[1] += (p.targetColor[1] - p.color[1]) * cLerp;
            p.color[2] += (p.targetColor[2] - p.color[2]) * cLerp;
            p.alpha += (p.targetAlpha - p.alpha) * Math.min(1, dt * 9);
          }
        }

        if (p.alpha > 0.02) {
          const r = Math.round(p.color[0]);
          const g = Math.round(p.color[1]);
          const b = Math.round(p.color[2]);
          drawCell(p.x, p.y, `rgb(${r},${g},${b})`, p.alpha, cellSize, ox, oy, gap);
        }
      }

      // Update & draw interactive burst sparks
      const sparks = sparksRef.current;
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.life += dt;
        if (sp.life >= sp.maxLife) {
          sparks.splice(i, 1);
          continue;
        }
        sp.vy += 9 * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        const a = 1 - sp.life / sp.maxLife;
        ctx.globalAlpha = a;
        ctx.fillStyle = sp.color;
        const sz = Math.max(2, (cellSize - gap) * sp.size);
        ctx.fillRect(ox + sp.x * cellSize, oy + sp.y * cellSize, sz, sz);
      }

      ctx.globalAlpha = 1;
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  const handleCanvasPoke = (e: React.MouseEvent<HTMLButtonElement>) => {
    const canvas = canvasRef.current;
    const nextIdx = (sceneIdx + 1) % SCENES.length;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
      emitBurst(relX * GRID_W, relY * GRID_H, 16, SCENES[nextIdx].accentHex);
    }
    setSceneIdx(nextIdx);
  };

  const serviceCount = useMemo(() => Object.keys(challenge.services || {}).length, [challenge.services]);
  const phaseIndex = PHASES.findIndex((p) => p.key === phase);
  const displayedCaption = scene.caption.slice(0, typedLen);

  return (
    <div
      className="relative flex-1 min-h-0 w-full flex flex-col items-center justify-center overflow-hidden bg-canvas px-4 py-8"
      role="status"
      aria-live="polite"
      aria-label={`Starting ${challenge.title}: ${scene.caption}`}
    >
      {/* Subtle blueprint dot-grid atmosphere */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage: 'radial-gradient(#22222b 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />

      {/* Soft ambient tint glow that shifts gently with the active scene */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-[480px] h-[340px] rounded-full blur-[90px] opacity-20 transition-colors duration-700"
        style={{ backgroundColor: `rgb(${scene.glow})` }}
      />

      <div className="relative z-10 w-full max-w-[460px] flex flex-col gap-4">
        {/* Stage Card */}
        <div className="rounded-sheet border border-hair-strong bg-panel/95 shadow-2xl overflow-hidden backdrop-blur-sm">
          {/* Terminal-style Chrome Header */}
          <div className="h-9 px-3.5 border-b border-hair flex items-center justify-between gap-3 bg-card/60">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <span className="w-2 h-2 rounded-sm bg-hair-strong" />
              <span className="w-2 h-2 rounded-sm bg-hair-strong" />
              <span
                className="w-2 h-2 rounded-sm transition-colors duration-500"
                style={{ backgroundColor: scene.accentHex }}
              />
            </div>
            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3 flex items-center gap-1.5">
              <span
                className="inline-block w-1.5 h-1.5 rounded-none animate-pulse"
                style={{ backgroundColor: scene.accentHex }}
              />
              Spawning lab
            </div>
            <div className="font-mono text-[10.5px] text-ink-3 tabular-nums">
              {formatElapsed(elapsed)}
            </div>
          </div>

          {/* Interactive Pixel Diorama Canvas */}
          <div className="p-3 bg-[#09090c]">
            <button
              type="button"
              onClick={handleCanvasPoke}
              title="Click to poke the pixels & jump to the next scene"
              className="group relative block w-full aspect-[3/2] rounded-control border border-hair bg-[#0a0a0c] overflow-hidden cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            >
              <canvas
                ref={canvasRef}
                className="block w-full h-full"
              />
              <span className="pointer-events-none absolute bottom-2 right-2.5 font-mono text-[9.5px] tracking-[0.04em] text-ink-4 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                click to poke ✦
              </span>
            </button>
          </div>

          {/* Whimsical Status Line + Scene Dots */}
          <div className="px-4 pt-3 pb-4 border-t border-hair bg-panel space-y-3">
            <div className="min-h-[42px] text-center">
              <div className="font-mono text-[14px] font-medium text-ink tracking-[-0.01em] flex items-center justify-center">
                <span>{displayedCaption}</span>
                <span
                  aria-hidden="true"
                  className="ml-0.5 inline-block w-[7px] h-[14px] align-middle animate-pulse"
                  style={{ backgroundColor: scene.accentHex }}
                />
              </div>
              <p className="mt-1 text-[11.5px] text-ink-3">{scene.sub}</p>
            </div>

            {/* Segmented Pixel-Brick Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex gap-[3px]" aria-hidden="true">
                {Array.from({ length: 24 }, (_, idx) => {
                  const isDone = idx < litBlocks;
                  const isHead = idx === litBlocks;
                  return (
                    <span
                      key={idx}
                      className={`h-[7px] flex-1 rounded-[1px] transition-all duration-300 ${
                        isHead ? 'animate-pulse' : ''
                      }`}
                      style={{
                        backgroundColor: isDone
                          ? scene.accentHex
                          : isHead
                            ? `rgba(${scene.glow}, 0.55)`
                            : '#1a1a22',
                      }}
                    />
                  );
                })}
              </div>

              {/* Honest Real-World Lifecycle Steps */}
              <div className="flex items-center justify-between pt-1">
                {PHASES.map((step, i) => {
                  const done = i < phaseIndex;
                  const active = i === phaseIndex;
                  return (
                    <div
                      key={step.key}
                      className={`flex items-center gap-1.5 font-mono text-[10px] tracking-[0.04em] transition-colors ${
                        active ? 'text-ink' : done ? 'text-ok' : 'text-ink-4'
                      }`}
                    >
                      <span
                        className="inline-block w-[6px] h-[6px] rounded-[1px]"
                        style={{
                          backgroundColor: done
                            ? '#34d399'
                            : active
                              ? scene.accentHex
                              : '#2a2a35',
                        }}
                      />
                      {step.label}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Clickable Scene Selector Dots */}
            <div className="pt-1 flex items-center justify-center gap-1.5">
              {SCENES.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    emitBurst(GRID_W / 2, GRID_H / 2, 10, s.accentHex);
                    setSceneIdx(idx);
                  }}
                  title={s.caption}
                  aria-label={`Show animation: ${s.caption}`}
                  className={`h-1.5 rounded-[1px] transition-all duration-200 ${
                    idx === sceneIdx ? 'w-4' : 'w-1.5 opacity-45 hover:opacity-90'
                  }`}
                  style={{
                    backgroundColor: idx === sceneIdx ? s.accentHex : '#4b4b58',
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Challenge Metadata Footer */}
        <div className="flex flex-col items-center gap-1 text-center">
          <div className="flex items-center gap-2 text-[12px] text-ink-2">
            <span className="font-medium text-ink">{challenge.title}</span>
            <span className="text-ink-4">·</span>
            <span className="font-mono text-[10.5px] uppercase text-ink-3">{challenge.language}</span>
            <span className="text-ink-4">·</span>
            <span className="font-mono text-[10.5px] text-ink-3">
              {serviceCount} {serviceCount === 1 ? 'service' : 'services'}
            </span>
          </div>
          {elapsed >= 12 && (
            <p className="text-[11px] text-ink-4">
              First-time Docker builds can take a minute while layers warm up — hang tight.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
