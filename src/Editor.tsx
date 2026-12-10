import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Item, fullSrc, isRaw, load, save } from "./lib";
import { IClose } from "./icons";
import { FILTERS, mix, runFilter } from "./filters";
import { Adv, Hist, advActive, applyAdv, freshAdv, histogram, prepAdv } from "./tone";
import AdjustPanel, { PANELS, PanelKind } from "./AdjustPanels";

type Tool = "rect" | "lasso" | "poly" | "crop" | "shape" | "brush" | "clone" | "mosaic" | "text" | "adjust" | "filter" | "hand";
type SelMode = "rect" | "lasso" | "poly";
type ShapeKind = "rect" | "oval" | "line" | "arrow";
type Shape = { kind: ShapeKind; a: Pt; b: Pt; stroke: string | null; width: number; fill: string | null; alpha: number };
type Pt = { x: number; y: number };
type Rect = { x: number; y: number; w: number; h: number };
type Adj = Record<(typeof ADJ)[number][0], number>;

const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
// selection icons are dotted, so they don't look like the rectangle shape tool
const ISelRect = () => <Svg><rect x="3.5" y="5.5" width="17" height="13" strokeDasharray="2.6 2.4" /></Svg>;
const ILasso = () => (
  <Svg><ellipse cx="12.5" cy="9.5" rx="8" ry="5.5" strokeDasharray="2.6 2.4" /><path d="M7.5 13.5c-1.6 1.4-1.4 3.4.3 4 1.4.5 2.2 1.6 1.6 3" /></Svg>
);
const IPoly = () => <Svg><path d="M4 18 6.5 6l8-2.5L20 11l-5.5 8.5z" strokeDasharray="2.6 2.4" /><circle cx="4" cy="18" r="1.3" fill="currentColor" /></Svg>;
const IClone = () => (
  <Svg><path d="M9 3h6v4.5c0 1 .8 1.5 1.8 1.5H19v4H5V9h2.2C8.2 9 9 8.5 9 7.5z" /><path d="M5 16h14v2.5H5z" /><path d="M7 21h10" /></Svg>
);
const IFilter = () => <Svg><circle cx="9" cy="9" r="5.5" /><circle cx="15" cy="9" r="5.5" /><circle cx="12" cy="14.5" r="5.5" /></Svg>;

const SEL_MODES: [SelMode, () => React.ReactElement, string, string][] = [
  ["rect", ISelRect, "Rectangle select", "M"],
  ["lasso", ILasso, "Free select (lasso)", "L"],
  ["poly", IPoly, "Line select (polygon) — click points, double-click / Enter to close", "P"],
];
const TOOLS: [Tool, React.ReactNode, string, string][] = [
  ["crop", "⛶", "Crop", "C"],
  ["brush", "🖌", "Brush", "B"],
  ["clone", <IClone />, "Clone stamp — Alt+click to pick where to copy from, then paint", "S"],
  ["mosaic", "▦", "Mosaic brush", "X"],
  ["text", "T", "Text", "T"],
  ["adjust", "◐", "Color adjust", "A"],
  ["filter", <IFilter />, "Filters", "F"],
  ["hand", "✋", "Pan (or hold Space / middle mouse)", "H"],
];
const SHAPES: [ShapeKind, string, string][] = [
  ["rect", "▭", "Rectangle (Shift = square)"],
  ["oval", "◯", "Oval (Shift = circle)"],
  ["line", "╱", "Line (Shift = straight angles)"],
  ["arrow", "➔", "Arrow (Shift = straight angles)"],
];

function drawShape(g: CanvasRenderingContext2D, sh: Shape) {
  const { a, b } = sh;
  g.save();
  g.globalAlpha = sh.alpha;
  g.lineWidth = sh.width;
  g.lineJoin = "round";
  g.lineCap = "round";
  if (sh.stroke) g.strokeStyle = sh.stroke;
  if (sh.kind === "line" || sh.kind === "arrow") {
    g.strokeStyle = sh.stroke ?? sh.fill ?? "#000";
    g.fillStyle = g.strokeStyle;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const head = Math.max(12, sh.width * 4);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const end = sh.kind === "arrow" && len > head ? { x: b.x - Math.cos(ang) * head * 0.8, y: b.y - Math.sin(ang) * head * 0.8 } : b;
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(end.x, end.y);
    g.stroke();
    if (sh.kind === "arrow") {
      g.beginPath();
      g.moveTo(b.x, b.y);
      g.lineTo(b.x - Math.cos(ang - 0.45) * head, b.y - Math.sin(ang - 0.45) * head);
      g.lineTo(b.x - Math.cos(ang + 0.45) * head, b.y - Math.sin(ang + 0.45) * head);
      g.closePath();
      g.fill();
    }
  } else {
    const r = normRect(a, b);
    const path = new Path2D();
    if (sh.kind === "rect") path.rect(r.x, r.y, r.w, r.h);
    else path.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
    if (sh.fill) {
      g.fillStyle = sh.fill;
      g.fill(path);
    }
    if (sh.stroke && sh.width > 0) g.stroke(path);
  }
  g.restore();
}

const ADJ = [
  ["exposure", "Exposure"],
  ["brightness", "Brightness"],
  ["contrast", "Contrast"],
  ["highlights", "Highlights"],
  ["shadows", "Shadows"],
  ["saturation", "Saturation"],
  ["vibrance", "Vibrance"],
  ["warmth", "Warmth"],
  ["tint", "Tint"],
] as const;
const ADJ_ZERO = Object.fromEntries(ADJ.map(([k]) => [k, 0])) as Adj;
const adjActive = (a: Adj) => ADJ.some(([k]) => a[k] !== 0);

const SAVE_TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", jpe: "image/jpeg", jfif: "image/jpeg", png: "image/png", webp: "image/webp" };

function newCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
const ctx2d = (c: HTMLCanvasElement) => c.getContext("2d", { willReadFrequently: false })!;
function cloneCanvas(src: HTMLCanvasElement) {
  const c = newCanvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
}
const polyPath = (pts: Pt[]) => {
  const p = new Path2D();
  pts.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y)));
  p.closePath();
  return p;
};
const rectPts = (r: Rect): Pt[] => [
  { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h },
];
const normRect = (a: Pt, b: Pt): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
function bbox(pts: Pt[]): Rect {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Color adjustments, per pixel (sliders -100..100) */
function adjustPixels(src: Uint8ClampedArray, dst: Uint8ClampedArray, a: Adj) {
  const ex = Math.pow(2, a.exposure / 50);
  const br = (a.brightness / 100) * 0.35;
  const cf = Math.tan(((a.contrast / 100) * 0.5 + 1) * (Math.PI / 4));
  const sh = (a.shadows / 100) * 0.35;
  const hi = (a.highlights / 100) * 0.35;
  const sat = 1 + a.saturation / 100;
  const vib = a.vibrance / 100;
  const wr = (a.warmth / 100) * 0.12;
  const tn = (a.tint / 100) * 0.12;
  for (let i = 0; i < src.length; i += 4) {
    let r = (src[i] / 255) * ex + br;
    let g = (src[i + 1] / 255) * ex + br;
    let b = (src[i + 2] / 255) * ex + br;
    if (sh || hi) {
      const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      let d = 0;
      if (sh) {
        const w = Math.max(0, 1 - L * 2);
        d += sh * w * w;
      }
      if (hi) {
        const w = Math.max(0, L * 2 - 1);
        d += hi * w * w;
      }
      r += d;
      g += d;
      b += d;
    }
    if (cf !== 1) {
      r = (r - 0.5) * cf + 0.5;
      g = (g - 0.5) * cf + 0.5;
      b = (b - 0.5) * cf + 0.5;
    }
    if (wr || tn) {
      r += wr;
      b -= wr;
      g -= tn;
    }
    if (sat !== 1 || vib) {
      const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      let s = sat;
      if (vib > 0) s *= 1 + vib * (1 - Math.min(1, Math.max(r, g, b) - Math.min(r, g, b)));
      else if (vib < 0) s *= 1 + vib;
      r = L + (r - L) * s;
      g = L + (g - L) * s;
      b = L + (b - L) * s;
    }
    dst[i] = r * 255;
    dst[i + 1] = g * 255;
    dst[i + 2] = b * 255;
    dst[i + 3] = src[i + 3];
  }
}

/** Whole image pixelated with blocks of `block` px (blocks aligned to 0,0) */
function pixelated(src: HTMLCanvasElement, block: number) {
  const small = newCanvas(Math.ceil(src.width / block), Math.ceil(src.height / block));
  const s = ctx2d(small);
  s.imageSmoothingEnabled = true;
  s.imageSmoothingQuality = "high";
  s.drawImage(src, 0, 0, small.width * block, small.height * block, 0, 0, small.width, small.height);
  // edge blocks hang over the image: draw the source stretched so they average real pixels
  const out = newCanvas(src.width, src.height);
  const o = ctx2d(out);
  o.imageSmoothingEnabled = false;
  o.drawImage(small, 0, 0, small.width * block, small.height * block);
  return out;
}

type Props = { item: Item; initial?: HTMLCanvasElement | null; onClose: () => void; onSaved: (path: string) => void };

export default function Editor({ item, initial, onClose, onSaved }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLCanvasElement>(null);
  const doc = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [err, setErr] = useState("");
  const [tool, setToolState] = useState<Tool>("rect");
  const [selMode, setSelMode] = useState<SelMode>(() => load("ed.selMode", "rect"));
  const [fly, setFlyState] = useState<"sel" | "shape" | null>(null);
  const flyT = useRef(0);
  const setFly = (f: "sel" | "shape" | null) => {
    clearTimeout(flyT.current);
    setFlyState(f);
  };
  const flyLater = () => {
    clearTimeout(flyT.current);
    flyT.current = window.setTimeout(() => setFlyState(null), 220);
  };
  const [cbrush, setCbrush] = useState(() => load("ed.cbrush", 60));
  const [chard, setChard] = useState(() => load("ed.chard", 50));
  const [aligned, setAligned] = useState(() => load("ed.aligned", true));
  const [cloneSet, setCloneSet] = useState(false);
  const [optsHidden, setOptsHidden] = useState(() => load("ed.optsHidden", false));
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [adv, setAdv] = useState<Adv>(freshAdv);
  const [panel, setPanel] = useState<PanelKind | null>(null);
  const [hist, setHist] = useState<Hist | null>(null);
  const [picking, setPicking] = useState(false);
  const [shapeKind, setShapeKind] = useState<ShapeKind>(() => load("ed.shape", "rect"));
  const [shBorder, setShBorder] = useState(() => load("ed.shBorder", true));
  const [shWidth, setShWidth] = useState(() => load("ed.shWidth", 8));
  const [shFill, setShFill] = useState(() => load("ed.shFill", false));
  const [fillColor, setFillColor] = useState(() => load("ed.fillColor", "#ffd60a"));
  const [filterId, setFilterId] = useState<string | null>(null);
  const [strength, setStrength] = useState(() => load("ed.strength", 100));
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState("");
  const [color, setColor] = useState(() => load("ed.color", "#ff3b30"));
  const [brush, setBrush] = useState(() => load("ed.brush", 24));
  const [opacity, setOpacity] = useState(() => load("ed.opacity", 100));
  const [block, setBlock] = useState(() => load("ed.block", 16));
  const [mbrush, setMbrush] = useState(() => load("ed.mbrush", 80));
  const [fontSize, setFontSize] = useState(() => load("ed.font", 48));
  const [bold, setBold] = useState(() => load("ed.bold", true));
  const [outline, setOutline] = useState(() => load("ed.outline", true));
  const [adj, setAdj] = useState<Adj>(ADJ_ZERO);
  const [sel, setSel] = useState<Pt[] | null>(null);
  const [crop, setCrop] = useState<Rect | null>(null);
  const [text, setText] = useState<{ x: number; y: number; value: string } | null>(null);
  const [undoN, setUndoN] = useState(0);
  const [redoN, setRedoN] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState("");
  const [confirm, setConfirm] = useState<"close" | "overwrite" | null>(null);
  const [zoomPct, setZoomPct] = useState(100);

  const vt = useRef({ scale: 1, ox: 0, oy: 0 });
  const undo = useRef<HTMLCanvasElement[]>([]);
  const redo = useRef<HTMLCanvasElement[]>([]);
  const st = useRef({ sel, crop, tool, adj, adv, color, brush, cbrush, chard, aligned, opacity, block, mbrush, filterId, strength });
  st.current = { sel, crop, tool, adj, adv, color, brush, cbrush, chard, aligned, opacity, block, mbrush, filterId, strength };
  const cloneSrc = useRef<Pt | null>(null);
  const cloneOff = useRef<Pt | null>(null);
  const cloneSnap = useRef<HTMLCanvasElement | null>(null);
  const dabC = useRef<HTMLCanvasElement | null>(null);
  const draft = useRef<{ kind: "rect" | "lasso" | "poly" | "crop"; pts: Pt[]; hover?: Pt } | null>(null);
  const shapeDraft = useRef<Shape | null>(null);
  const filtCache = useRef<{ id: string; src: ImageData; data: ImageData } | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const drag = useRef<{ mode: string; start: Pt; last: Pt; sx: number; sy: number; ox: number; oy: number; orig?: Rect } | null>(null);
  const stroke = useRef<HTMLCanvasElement | null>(null);
  const mosaicSrc = useRef<HTMLCanvasElement | null>(null);
  const mouse = useRef<Pt | null>(null);
  const space = useRef(false);
  const preview = useRef<{ src: ImageData; out: HTMLCanvasElement } | null>(null);
  const antsOff = useRef(0);

  useEffect(() => save("ed.color", color), [color]);
  useEffect(() => save("ed.brush", brush), [brush]);
  useEffect(() => save("ed.opacity", opacity), [opacity]);
  useEffect(() => save("ed.block", block), [block]);
  useEffect(() => save("ed.mbrush", mbrush), [mbrush]);
  useEffect(() => save("ed.font", fontSize), [fontSize]);
  useEffect(() => save("ed.bold", bold), [bold]);
  useEffect(() => save("ed.outline", outline), [outline]);
  useEffect(() => save("ed.selMode", selMode), [selMode]);
  useEffect(() => save("ed.shape", shapeKind), [shapeKind]);
  useEffect(() => save("ed.shBorder", shBorder), [shBorder]);
  useEffect(() => save("ed.shWidth", shWidth), [shWidth]);
  useEffect(() => save("ed.shFill", shFill), [shFill]);
  useEffect(() => save("ed.fillColor", fillColor), [fillColor]);
  useEffect(() => save("ed.strength", strength), [strength]);
  useEffect(() => save("ed.cbrush", cbrush), [cbrush]);
  useEffect(() => save("ed.chard", chard), [chard]);
  useEffect(() => save("ed.aligned", aligned), [aligned]);
  useEffect(() => save("ed.optsHidden", optsHidden), [optsHidden]);

  // ---------- drawing ----------
  // The picture is drawn into a screen-sized cache only after an edit, zoom or pan. Mouse moves, brush
  // strokes and the moving selection outline just copy that cache and draw the small things on top.
  const raf = useRef(0);
  const cache = useRef<HTMLCanvasElement | null>(null);
  const cacheOk = useRef(false);
  const sStroke = useRef<HTMLCanvasElement | null>(null); // brush / clone stroke at screen size
  const small = useRef<{ ver: number; k: number; c: HTMLCanvasElement } | null>(null);
  const docVer = useRef(0);
  const comparing = useRef(false);
  const checker = useRef<CanvasPattern | null>(null);

  // zoomed out: draw from a smaller copy of the picture (drawing a huge picture every time is slow)
  const pickSrc = (d: HTMLCanvasElement, want: number) => {
    if (want >= 0.5) return d;
    let sm = small.current;
    if (!sm || sm.ver !== docVer.current || sm.k < want) {
      const k = Math.min(0.5, want * 2);
      const c = newCanvas(d.width * k, d.height * k);
      const g = ctx2d(c);
      g.imageSmoothingQuality = "high";
      g.drawImage(d, 0, 0, c.width, c.height);
      sm = { ver: docVer.current, k, c };
      small.current = sm;
    }
    return sm.c;
  };
  const checkerFor = (g: CanvasRenderingContext2D) => {
    if (!checker.current) {
      const t = newCanvas(20, 20);
      const tg = ctx2d(t);
      tg.fillStyle = "#3a3a3a";
      tg.fillRect(0, 0, 20, 20);
      tg.fillStyle = "#4a4a4a";
      tg.fillRect(0, 0, 10, 10);
      tg.fillRect(10, 10, 10, 10);
      checker.current = g.createPattern(t, "repeat");
    }
    return checker.current!;
  };
  const strokeTransform = (g: CanvasRenderingContext2D) => {
    const dpr = window.devicePixelRatio || 1;
    const { scale, ox, oy } = vt.current;
    g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
  };

  const buildCache = (c: HTMLCanvasElement) => {
    if (!cache.current) cache.current = document.createElement("canvas");
    const k = cache.current;
    if (k.width !== c.width || k.height !== c.height) {
      k.width = c.width;
      k.height = c.height;
    }
    cacheOk.current = true;
    const g = k.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#141518";
    g.fillRect(0, 0, k.width, k.height);
    const d = doc.current;
    if (!d) return;
    const dpr = window.devicePixelRatio || 1;
    const { scale, ox, oy } = vt.current;
    const { sel, tool, adj, adv, filterId } = st.current;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.save();
    g.translate(ox, oy);
    g.fillStyle = checkerFor(g);
    g.fillRect(0, 0, d.width * scale, d.height * scale);
    g.scale(scale, scale);
    g.imageSmoothingEnabled = scale < 2;
    g.imageSmoothingQuality = "high";
    g.drawImage(pickSrc(d, scale * dpr), 0, 0, d.width, d.height);
    const pv = (tool === "adjust" && (adjActive(adj) || advActive(adv))) || (tool === "filter" && !!filterId);
    if (pv && preview.current && !comparing.current) {
      g.save();
      if (sel) g.clip(polyPath(sel));
      g.drawImage(preview.current.out, 0, 0, d.width, d.height);
      g.restore();
    }
    g.restore();
    // a stroke in progress while zooming: redo its screen copy
    if (stroke.current && sStroke.current) {
      const sg = sStroke.current.getContext("2d")!;
      if (sStroke.current.width !== c.width || sStroke.current.height !== c.height) {
        sStroke.current.width = c.width;
        sStroke.current.height = c.height;
      }
      sg.setTransform(1, 0, 0, 1, 0, 0);
      sg.clearRect(0, 0, c.width, c.height);
      strokeTransform(sg);
      sg.drawImage(stroke.current, 0, 0);
    }
  };

  // after painting straight into the picture (mosaic brush): refresh just that part of the cache
  const updateCacheRect = (r: Rect) => {
    const k = cache.current;
    const d = doc.current;
    if (!k || !d || !cacheOk.current) return;
    const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
    const w = Math.min(d.width, Math.ceil(r.x + r.w)) - x, h = Math.min(d.height, Math.ceil(r.y + r.h)) - y;
    if (w < 1 || h < 1) return;
    const g = k.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    const { scale, ox, oy } = vt.current;
    g.save();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.beginPath();
    g.rect(ox + x * scale, oy + y * scale, w * scale, h * scale);
    g.clip();
    g.translate(ox, oy);
    g.fillStyle = checkerFor(g);
    g.fillRect(x * scale, y * scale, w * scale, h * scale);
    g.scale(scale, scale);
    g.imageSmoothingEnabled = scale < 2;
    g.drawImage(d, x, y, w, h, x, y, w, h);
    g.restore();
  };

  const draw = useCallback(() => {
    raf.current = 0;
    const c = viewRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = c.clientWidth;
    const ch = c.clientHeight;
    if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) {
      c.width = Math.round(cw * dpr);
      c.height = Math.round(ch * dpr);
      cacheOk.current = false;
    }
    if (!cacheOk.current) buildCache(c);
    const g = c.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(cache.current!, 0, 0);
    const d = doc.current;
    if (!d) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { scale, ox, oy } = vt.current;
    const { sel, crop, tool, opacity } = st.current;

    if (stroke.current && sStroke.current) {
      g.save();
      if (sel) {
        g.translate(ox, oy);
        g.scale(scale, scale);
        g.clip(polyPath(sel));
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = opacity / 100;
      g.drawImage(sStroke.current, 0, 0);
      g.restore();
    }
    if (shapeDraft.current) {
      g.save();
      g.translate(ox, oy);
      g.scale(scale, scale);
      drawShape(g, shapeDraft.current);
      g.restore();
    }

    const S = (p: Pt) => ({ x: ox + p.x * scale, y: oy + p.y * scale });
    const ants = (pts: Pt[], close: boolean, extra?: Pt) => {
      if (!pts.length) return;
      g.beginPath();
      const all = extra ? [...pts, extra] : pts;
      all.forEach((p, i) => {
        const s = S(p);
        if (i) g.lineTo(s.x, s.y);
        else g.moveTo(s.x, s.y);
      });
      if (close) g.closePath();
      g.lineWidth = 1;
      g.setLineDash([]);
      g.strokeStyle = "#000";
      g.stroke();
      g.setLineDash([5, 5]);
      g.lineDashOffset = -antsOff.current;
      g.strokeStyle = "#fff";
      g.stroke();
      g.setLineDash([]);
    };

    // crop: dim outside
    const cr = draft.current?.kind === "crop" && draft.current.pts.length === 2 ? normRect(draft.current.pts[0], draft.current.pts[1]) : crop;
    if (cr) {
      const a = S({ x: cr.x, y: cr.y });
      g.save();
      g.fillStyle = "rgba(0,0,0,0.55)";
      g.beginPath();
      g.rect(ox, oy, d.width * scale, d.height * scale);
      g.rect(a.x, a.y, cr.w * scale, cr.h * scale);
      g.fill("evenodd");
      g.strokeStyle = "#fff";
      g.lineWidth = 1.5;
      g.strokeRect(a.x, a.y, cr.w * scale, cr.h * scale);
      g.strokeStyle = "rgba(255,255,255,0.35)";
      g.lineWidth = 1;
      for (let k = 1; k < 3; k++) {
        g.beginPath();
        g.moveTo(a.x + (cr.w * scale * k) / 3, a.y);
        g.lineTo(a.x + (cr.w * scale * k) / 3, a.y + cr.h * scale);
        g.moveTo(a.x, a.y + (cr.h * scale * k) / 3);
        g.lineTo(a.x + cr.w * scale, a.y + (cr.h * scale * k) / 3);
        g.stroke();
      }
      g.fillStyle = "#fff";
      g.font = "12px Segoe UI";
      g.fillText(`${Math.round(cr.w)} × ${Math.round(cr.h)}`, a.x + 4, a.y - 6 > 12 ? a.y - 6 : a.y + 16);
      g.restore();
    }

    if (sel) ants(sel, true);
    const dr = draft.current;
    if (dr?.kind === "rect" && dr.pts.length === 2) ants(rectPts(normRect(dr.pts[0], dr.pts[1])), true);
    if (dr?.kind === "lasso") ants(dr.pts, false);
    if (dr?.kind === "poly") {
      ants(dr.pts, false, dr.hover);
      const f = S(dr.pts[0]);
      g.strokeStyle = "#ffd60a";
      g.strokeRect(f.x - 4, f.y - 4, 8, 8);
    }

    const ring = (p: Pt, r: number, dashed = false) => {
      const q = S(p);
      g.beginPath();
      g.arc(q.x, q.y, Math.max(1, r), 0, Math.PI * 2);
      g.setLineDash(dashed ? [4, 3] : []);
      g.strokeStyle = "#000";
      g.lineWidth = 3;
      g.stroke();
      g.strokeStyle = "#fff";
      g.lineWidth = 1;
      g.stroke();
      g.setLineDash([]);
    };
    // brush cursor
    const m = mouse.current;
    if (m && (tool === "brush" || tool === "mosaic" || tool === "clone")) {
      const size = tool === "brush" ? st.current.brush : tool === "clone" ? st.current.cbrush : st.current.mbrush;
      ring(m, (size / 2) * scale);
    }
    // clone source: where the paint is copied from
    if (tool === "clone" && cloneSrc.current) {
      const off = cloneOff.current;
      const at = off && m && (drag.current?.mode === "clone" || st.current.aligned) ? { x: m.x + off.x, y: m.y + off.y } : cloneSrc.current;
      ring(at, (st.current.cbrush / 2) * scale, true);
      const q = S(at);
      g.strokeStyle = "#fff";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(q.x - 6, q.y);
      g.lineTo(q.x + 6, q.y);
      g.moveTo(q.x, q.y - 6);
      g.lineTo(q.x, q.y + 6);
      g.stroke();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const redrawOverlay = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(draw);
  }, [draw]);
  const redraw = useCallback(() => {
    cacheOk.current = false;
    redrawOverlay();
  }, [redrawOverlay]);

  useEffect(() => redraw(), [sel, tool, adj, adv, filterId, strength, redraw]);
  useEffect(() => redrawOverlay(), [crop, opacity, brush, mbrush, cbrush, redrawOverlay]);

  // marching ants
  useEffect(() => {
    if (!sel && tool !== "poly") return;
    const t = setInterval(() => {
      antsOff.current = (antsOff.current + 1) % 10;
      redrawOverlay();
    }, 90);
    return () => clearInterval(t);
  }, [sel, tool, redrawOverlay]);

  const fit = useCallback(() => {
    const c = viewRef.current;
    const d = doc.current;
    if (!c || !d) return;
    const s = Math.min((c.clientWidth - 40) / d.width, (c.clientHeight - 40) / d.height, 4);
    vt.current = { scale: s, ox: (c.clientWidth - d.width * s) / 2, oy: (c.clientHeight - d.height * s) / 2 };
    setZoomPct(Math.round(s * 100));
    redraw();
  }, [redraw]);

  const zoomAt = (factor: number, cx: number, cy: number) => {
    const v = vt.current;
    const s = Math.max(0.02, Math.min(32, v.scale * factor));
    vt.current = { scale: s, ox: cx - ((cx - v.ox) * s) / v.scale, oy: cy - ((cy - v.oy) * s) / v.scale };
    setZoomPct(Math.round(s * 100));
    redraw();
  };
  const zoom100 = () => {
    const c = viewRef.current!;
    zoomAt(1 / vt.current.scale, c.clientWidth / 2, c.clientHeight / 2);
  };

  useEffect(() => {
    const ro = new ResizeObserver(() => redraw());
    if (viewRef.current) ro.observe(viewRef.current);
    return () => ro.disconnect();
  }, [redraw]);

  // ---------- load ----------
  useEffect(() => {
    if (initial) {
      doc.current = initial;
      setSize({ w: initial.width, h: initial.height });
      setBlock((b) => (b ? b : Math.max(8, Math.round(Math.min(initial.width, initial.height) / 60))));
      setDirty(true);
      fit();
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    const src = fullSrc(item);
    img.src = src + (src.includes("?") ? "&" : "?") + "e=" + Date.now();
    img.decode()
      .then(() => {
        const w = img.naturalWidth || 1024;
        const h = img.naturalHeight || 1024;
        const c = newCanvas(w, h);
        ctx2d(c).drawImage(img, 0, 0, w, h);
        doc.current = c;
        setSize({ w, h });
        setBlock((b) => (b ? b : Math.max(8, Math.round(Math.min(w, h) / 60))));
        fit();
      })
      .catch(() => setErr("Can't open this picture for editing."));
  }, [item, initial, fit]);

  // ---------- history ----------
  const maxUndo = () => {
    const d = doc.current;
    return d ? Math.max(3, Math.min(30, Math.floor(400e6 / (d.width * d.height * 4)))) : 10;
  };
  const pushUndo = () => {
    if (!doc.current) return;
    undo.current.push(cloneCanvas(doc.current));
    if (undo.current.length > maxUndo()) undo.current.shift();
    docVer.current++;
    redo.current = [];
    setUndoN(undo.current.length);
    setRedoN(0);
    setDirty(true);
    setMsg("");
  };
  const replaceDoc = (c: HTMLCanvasElement) => {
    const dimsChanged = !doc.current || c.width !== doc.current.width || c.height !== doc.current.height;
    doc.current = c;
    docVer.current++;
    preview.current = null;
    setSize({ w: c.width, h: c.height });
    if (dimsChanged) {
      setSel(null);
      setCrop(null);
      fit();
    }
    redraw();
  };
  const doUndo = () => {
    const p = undo.current.pop();
    if (!p || !doc.current) return;
    redo.current.push(doc.current);
    replaceDoc(p);
    setUndoN(undo.current.length);
    setRedoN(redo.current.length);
    setDirty(true);
  };
  const doRedo = () => {
    const n = redo.current.pop();
    if (!n || !doc.current) return;
    undo.current.push(doc.current);
    replaceDoc(n);
    setUndoN(undo.current.length);
    setRedoN(redo.current.length);
    setDirty(true);
  };

  // ---------- operations ----------
  const transform = (kind: "left" | "right" | "fliph" | "flipv") => {
    const d = doc.current;
    if (!d) return;
    commitAdjust();
    pushUndo();
    const rot = kind === "left" || kind === "right";
    const c = newCanvas(rot ? d.height : d.width, rot ? d.width : d.height);
    const g = ctx2d(c);
    if (kind === "right") g.setTransform(0, 1, -1, 0, d.height, 0);
    else if (kind === "left") g.setTransform(0, -1, 1, 0, 0, d.width);
    else if (kind === "fliph") g.setTransform(-1, 0, 0, 1, d.width, 0);
    else g.setTransform(1, 0, 0, -1, 0, d.height);
    g.drawImage(d, 0, 0);
    setSel(null);
    setCrop(null);
    replaceDoc(c);
    fit();
  };

  const cropTo = (r: Rect) => {
    const d = doc.current;
    if (!d) return;
    const x = Math.max(0, Math.round(r.x));
    const y = Math.max(0, Math.round(r.y));
    const w = Math.min(d.width - x, Math.round(r.w));
    const h = Math.min(d.height - y, Math.round(r.h));
    if (w < 1 || h < 1) return;
    pushUndo();
    const c = newCanvas(w, h);
    ctx2d(c).drawImage(d, x, y, w, h, 0, 0, w, h);
    setCrop(null);
    setSel(null);
    replaceDoc(c);
    fit();
  };

  const mosaicSelection = () => {
    const d = doc.current;
    if (!d || !sel) return;
    pushUndo();
    const pix = pixelated(d, block);
    const g = ctx2d(d);
    g.save();
    g.clip(polyPath(sel));
    g.drawImage(pix, 0, 0);
    g.restore();
    redraw();
  };

  const fillSelection = () => {
    const d = doc.current;
    if (!d || !sel) return;
    pushUndo();
    const g = ctx2d(d);
    g.save();
    g.fillStyle = color;
    g.globalAlpha = opacity / 100;
    g.fill(polyPath(sel));
    g.restore();
    redraw();
  };

  const selectAll = () => {
    const d = doc.current;
    if (d) setSel(rectPts({ x: 0, y: 0, w: d.width, h: d.height }));
  };

  // adjust preview: work on a screen-sized copy, apply full size on commit
  const buildPreview = () => {
    const d = doc.current;
    if (!d) return;
    const s = Math.min(1, 1600 / Math.max(d.width, d.height));
    const c = newCanvas(d.width * s, d.height * s);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(d, 0, 0, c.width, c.height);
    preview.current = { src: g.getImageData(0, 0, c.width, c.height), out: c };
  };
  const histOf = useRef<ImageData | null>(null);
  useEffect(() => {
    if (tool !== "adjust" || !doc.current) return;
    if (!preview.current) buildPreview();
    const p = preview.current!;
    if (histOf.current !== p.src) {
      histOf.current = p.src;
      setHist(histogram(p.src.data));
    }
    const out = new ImageData(p.src.width, p.src.height);
    adjustPixels(p.src.data, out.data, adj);
    const pr = prepAdv(adv);
    if (pr) applyAdv(out.data, pr);
    p.out.getContext("2d")!.putImageData(out, 0, 0);
    redraw();
  }, [adj, adv, tool, size, redraw]);

  const commitAdjust = () => {
    const d = doc.current;
    const a = st.current.adj;
    const av = st.current.adv;
    if (!d || !(adjActive(a) || advActive(av))) return;
    pushUndo();
    const g = d.getContext("2d", { willReadFrequently: true })!;
    const data = g.getImageData(0, 0, d.width, d.height);
    const out = new ImageData(d.width, d.height);
    adjustPixels(data.data, out.data, a);
    const pr = prepAdv(av);
    if (pr) applyAdv(out.data, pr);
    const s = st.current.sel;
    if (s) {
      const t = newCanvas(d.width, d.height);
      ctx2d(t).putImageData(out, 0, 0);
      g.save();
      g.clip(polyPath(s));
      g.drawImage(t, 0, 0);
      g.restore();
    } else g.putImageData(out, 0, 0);
    preview.current = null;
    setAdj(ADJ_ZERO);
    setAdv(freshAdv());
    redraw();
  };
  const resetAdjust = () => {
    setAdj(ADJ_ZERO);
    setAdv(freshAdv());
  };

  // white balance from a spot that should be grey: sets Warmth and Tint
  const pickGrey = (p: Pt) => {
    const d = doc.current;
    if (!d) return;
    const x = Math.max(0, Math.min(d.width - 5, Math.round(p.x) - 2)), y = Math.max(0, Math.min(d.height - 5, Math.round(p.y) - 2));
    const px = d.getContext("2d", { willReadFrequently: true })!.getImageData(x, y, 5, 5).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < px.length; i += 4) {
      r += px[i];
      g += px[i + 1];
      b += px[i + 2];
    }
    const n = (px.length / 4) * 255;
    r /= n;
    g /= n;
    b /= n;
    const cl = (v: number) => Math.max(-100, Math.min(100, Math.round(v)));
    setAdj((a) => ({ ...a, warmth: cl((((b - r) / 2) / 0.12) * 100), tint: cl(((g - (r + b) / 2) / 0.12) * 100) }));
    setPicking(false);
    setMsg("White balance set from that spot (Warmth / Tint)");
  };

  // filters: preview on the screen-sized copy, apply at full size (only the selection, if any)
  useEffect(() => {
    if (tool !== "filter" || !doc.current) return;
    if (!filterId) return redraw();
    if (!preview.current) buildPreview();
    const p = preview.current!;
    let fc = filtCache.current;
    if (!fc || fc.id !== filterId || fc.src !== p.src) {
      fc = { id: filterId, src: p.src, data: runFilter(filterId, p.src) };
      filtCache.current = fc;
    }
    p.out.getContext("2d")!.putImageData(mix(p.src, fc.data, strength / 100), 0, 0);
    redraw();
  }, [filterId, strength, tool, size, redraw]);

  // each filter button shows that filter on a tiny copy of the picture (made once per visit / edit)
  useEffect(() => {
    if (tool !== "filter" || !doc.current) return;
    const d = doc.current;
    const tw = 120, th = 72;
    const c = newCanvas(tw, th);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    const k = Math.max(tw / d.width, th / d.height);
    const sw = tw / k, sh = th / k;
    g.imageSmoothingQuality = "high";
    g.drawImage(pickSrc(d, k), (d.width - sw) / 2, (d.height - sh) / 2, sw, sh, 0, 0, tw, th);
    const src = g.getImageData(0, 0, tw, th);
    const o = newCanvas(tw, th);
    const og = ctx2d(o);
    const out: Record<string, string> = {};
    for (const [id] of FILTERS) {
      og.putImageData(runFilter(id, src), 0, 0);
      out[id] = o.toDataURL("image/jpeg", 0.8);
    }
    setSamples(out);
  }, [tool, undoN, size]); // eslint-disable-line react-hooks/exhaustive-deps

  const commitFilter = () => {
    const d = doc.current;
    const { filterId: id, strength: k, sel: s } = st.current;
    if (!d || !id || k <= 0) return;
    pushUndo();
    const g = d.getContext("2d", { willReadFrequently: true })!;
    const data = g.getImageData(0, 0, d.width, d.height);
    const out = mix(data, runFilter(id, data), k / 100);
    if (s) {
      const t = newCanvas(d.width, d.height);
      ctx2d(t).putImageData(out, 0, 0);
      g.save();
      g.clip(polyPath(s));
      g.clearRect(0, 0, d.width, d.height);
      g.drawImage(t, 0, 0);
      g.restore();
    } else g.putImageData(out, 0, 0);
    preview.current = null;
    filtCache.current = null;
    setFilterId(null);
    redraw();
  };
  const applyFilter = () => {
    setBusy("Applying filter…");
    // let the message paint before the (possibly slow) full-size work
    setTimeout(() => {
      try {
        commitFilter();
      } finally {
        setBusy("");
      }
    }, 30);
  };

  // copy the selected area (cut to its shape, transparent outside) or the whole picture
  const copyImage = async (onlySel: boolean) => {
    const d = doc.current;
    if (!d) return;
    const s = onlySel ? st.current.sel : null;
    let out = d;
    if (s) {
      const b = bbox(s);
      const x = Math.max(0, Math.floor(b.x)), y = Math.max(0, Math.floor(b.y));
      const w = Math.min(d.width, Math.ceil(b.x + b.w)) - x, h = Math.min(d.height, Math.ceil(b.y + b.h)) - y;
      if (w < 1 || h < 1) return;
      out = newCanvas(w, h);
      const g = ctx2d(out);
      g.translate(-x, -y);
      g.clip(polyPath(s));
      g.drawImage(d, 0, 0);
    }
    try {
      const blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/png"));
      if (!blob) throw new Error("encode failed");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setMsg(s ? `Copied the selected area (${out.width} × ${out.height})` : "Copied the whole picture");
    } catch (e) {
      setMsg(`Copy failed: ${e}`);
    }
  };

  const commitText = () => {
    const d = doc.current;
    const t = text;
    setText(null);
    if (!d || !t || !t.value.trim()) return;
    pushUndo();
    const g = ctx2d(d);
    g.save();
    g.font = `${bold ? "bold " : ""}${fontSize}px "Segoe UI", sans-serif`;
    g.textBaseline = "top";
    g.fillStyle = color;
    g.globalAlpha = opacity / 100;
    g.lineJoin = "round";
    g.strokeStyle = "#000";
    g.lineWidth = Math.max(2, fontSize / 8);
    t.value.split("\n").forEach((line, i) => {
      const y = t.y + i * fontSize * 1.2;
      if (outline) g.strokeText(line, t.x, y);
      g.fillText(line, t.x, y);
    });
    g.restore();
    redraw();
  };

  const setTool = (t: Tool) => {
    if (t === "rect" || t === "lasso" || t === "poly") setSelMode(t);
    setFly(null);
    setPicking(false);
    if (t !== "adjust") setPanel(null);
    if (t === tool) return;
    if (tool === "adjust") commitAdjust();
    if (tool === "filter") commitFilter();
    filtCache.current = null;
    preview.current = null;
    if (text) commitText();
    draft.current = null;
    if (t !== "crop") setCrop(null);
    setToolState(t);
  };

  // ---------- pointer ----------
  const toImg = (e: { clientX: number; clientY: number }): Pt => {
    const r = viewRef.current!.getBoundingClientRect();
    const { scale, ox, oy } = vt.current;
    return { x: (e.clientX - r.left - ox) / scale, y: (e.clientY - r.top - oy) / scale };
  };
  const clampPt = (p: Pt): Pt => {
    const d = doc.current!;
    return { x: Math.max(0, Math.min(d.width, p.x)), y: Math.max(0, Math.min(d.height, p.y)) };
  };

  const brushLine = (a: Pt, b: Pt) => {
    const s = stroke.current;
    if (!s) return;
    const g = ctx2d(s);
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineWidth = brush;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.stroke();
    const ss = sStroke.current;
    if (ss) {
      const h = ss.getContext("2d")!;
      strokeTransform(h);
      h.strokeStyle = color;
      h.lineWidth = brush;
      h.lineCap = "round";
      h.lineJoin = "round";
      h.beginPath();
      h.moveTo(a.x, a.y);
      h.lineTo(b.x, b.y);
      h.stroke();
    }
  };

  // clone stamp: one soft round dab copied from the source offset
  const cloneDab = (p: Pt) => {
    const s = stroke.current, snap = cloneSnap.current, off = cloneOff.current;
    if (!s || !snap || !off) return;
    const r = cbrush / 2;
    const size = Math.ceil(r * 2) + 2;
    let t = dabC.current;
    if (!t || t.width !== size) {
      t = newCanvas(size, size);
      dabC.current = t;
    }
    const tg = ctx2d(t);
    const x0 = p.x - size / 2, y0 = p.y - size / 2;
    tg.globalCompositeOperation = "copy";
    tg.drawImage(snap, x0 + off.x, y0 + off.y, size, size, 0, 0, size, size);
    tg.globalCompositeOperation = "destination-in";
    const gr = tg.createRadialGradient(size / 2, size / 2, r * Math.min(0.98, chard / 100), size / 2, size / 2, r);
    gr.addColorStop(0, "rgba(0,0,0,1)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    tg.fillStyle = gr;
    tg.fillRect(0, 0, size, size);
    tg.globalCompositeOperation = "source-over";
    ctx2d(s).drawImage(t, x0, y0);
    const ss = sStroke.current;
    if (ss) {
      const h = ss.getContext("2d")!;
      strokeTransform(h);
      h.drawImage(t, x0, y0);
    }
  };
  const cloneLine = (a: Pt, b: Pt) => {
    const step = Math.max(1, cbrush / 8);
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 1; k <= n; k++) cloneDab({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  };
  const screenStroke = () => {
    const v = viewRef.current!;
    sStroke.current = newCanvas(v.width, v.height);
  };

  const mosaicAt = (a: Pt, b: Pt) => {
    const d = doc.current;
    const pix = mosaicSrc.current;
    if (!d || !pix) return;
    const g = ctx2d(d);
    const r = mbrush / 2;
    const s = st.current.sel;
    g.save();
    if (s) g.clip(polyPath(s));
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / Math.max(1, r / 3)));
    const done = new Set<number>();
    const cols = Math.ceil(d.width / block);
    for (let k = 0; k <= steps; k++) {
      const cx = a.x + ((b.x - a.x) * k) / steps;
      const cy = a.y + ((b.y - a.y) * k) / steps;
      const x0 = Math.max(0, Math.floor((cx - r) / block));
      const x1 = Math.floor((cx + r) / block);
      const y0 = Math.max(0, Math.floor((cy - r) / block));
      const y1 = Math.floor((cy + r) / block);
      for (let by = y0; by <= y1; by++)
        for (let bx = x0; bx <= x1; bx++) {
          const id = by * cols + bx;
          if (done.has(id)) continue;
          const mx = (bx + 0.5) * block;
          const my = (by + 0.5) * block;
          if (Math.hypot(mx - cx, my - cy) > r + block * 0.35) continue;
          done.add(id);
          g.drawImage(pix, bx * block, by * block, block, block, bx * block, by * block, block, block);
        }
    }
    g.restore();
    const pad = r + block * 2;
    updateCacheRect({ x: Math.min(a.x, b.x) - pad, y: Math.min(a.y, b.y) - pad, w: Math.abs(b.x - a.x) + pad * 2, h: Math.abs(b.y - a.y) + pad * 2 });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = doc.current;
    if (!d) return;
    setCtxMenu(null);
    setFly(null);
    if (text) {
      commitText();
      return;
    }
    const p = toImg(e);
    if (picking && e.button === 0) {
      pickGrey(p);
      return;
    }
    const panning = e.button === 1 || space.current || tool === "hand";
    if (e.button !== 0 && !panning) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const base = { start: p, last: p, sx: e.clientX, sy: e.clientY, ox: vt.current.ox, oy: vt.current.oy };
    if (panning) {
      drag.current = { mode: "pan", ...base };
      return;
    }
    switch (tool) {
      case "rect":
        draft.current = { kind: "rect", pts: [clampPt(p), clampPt(p)] };
        drag.current = { mode: "rect", ...base };
        break;
      case "lasso":
        draft.current = { kind: "lasso", pts: [clampPt(p)] };
        drag.current = { mode: "lasso", ...base };
        break;
      case "poly": {
        const dr = draft.current;
        if (dr?.kind === "poly") {
          const f = dr.pts[0];
          const near = Math.hypot(f.x - p.x, f.y - p.y) * vt.current.scale < 9;
          if (near && dr.pts.length >= 3) {
            setSel(dr.pts);
            draft.current = null;
          } else dr.pts.push(clampPt(p));
        } else draft.current = { kind: "poly", pts: [clampPt(p)] };
        break;
      }
      case "crop":
        if (crop && p.x > crop.x && p.x < crop.x + crop.w && p.y > crop.y && p.y < crop.y + crop.h) {
          drag.current = { mode: "cropmove", ...base, orig: crop };
        } else {
          draft.current = { kind: "crop", pts: [clampPt(p), clampPt(p)] };
          drag.current = { mode: "crop", ...base };
        }
        break;
      case "brush":
        pushUndo();
        stroke.current = newCanvas(d.width, d.height);
        screenStroke();
        brushLine(p, p);
        drag.current = { mode: "brush", ...base };
        break;
      case "clone":
        if (e.altKey) {
          e.preventDefault();
          cloneSrc.current = clampPt(p);
          cloneOff.current = null;
          setCloneSet(true);
          setMsg("Copy-from point set — now paint where it should go");
          break;
        }
        if (!cloneSrc.current) {
          setMsg("Alt+click on the picture first, to pick where to copy from");
          break;
        }
        if (!aligned || !cloneOff.current) cloneOff.current = { x: cloneSrc.current.x - p.x, y: cloneSrc.current.y - p.y };
        pushUndo();
        cloneSnap.current = undo.current[undo.current.length - 1];
        stroke.current = newCanvas(d.width, d.height);
        screenStroke();
        cloneDab(p);
        drag.current = { mode: "clone", ...base };
        break;
      case "mosaic":
        pushUndo();
        mosaicSrc.current = pixelated(d, block);
        mosaicAt(p, p);
        drag.current = { mode: "mosaic", ...base };
        break;
      case "text":
        e.preventDefault(); // keep the mouse click from taking the focus away from the new text box
        setText({ x: p.x, y: p.y, value: "" });
        break;
      case "shape":
        shapeDraft.current = {
          kind: shapeKind, a: clampPt(p), b: clampPt(p), alpha: opacity / 100,
          stroke: shBorder || shapeKind === "line" || shapeKind === "arrow" ? color : null, width: shWidth,
          fill: shFill && (shapeKind === "rect" || shapeKind === "oval") ? fillColor : null,
        };
        if (!shapeDraft.current.stroke && !shapeDraft.current.fill) shapeDraft.current.stroke = color;
        drag.current = { mode: "shape", ...base };
        break;
      case "adjust":
        break;
    }
    redrawOverlay();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!doc.current) return;
    const p = toImg(e);
    mouse.current = p;
    const dg = drag.current;
    const dr = draft.current;
    if (dg) {
      if (dg.mode === "pan") {
        vt.current = { ...vt.current, ox: dg.ox + e.clientX - dg.sx, oy: dg.oy + e.clientY - dg.sy };
      } else if ((dg.mode === "rect" || dg.mode === "crop") && dr) {
        dr.pts[1] = clampPt(p);
      } else if (dg.mode === "lasso" && dr) {
        const l = dr.pts[dr.pts.length - 1];
        if (Math.hypot(l.x - p.x, l.y - p.y) * vt.current.scale > 2) dr.pts.push(clampPt(p));
      } else if (dg.mode === "cropmove" && dg.orig) {
        const d = doc.current;
        const o = dg.orig;
        setCrop({
          ...o,
          x: Math.max(0, Math.min(d.width - o.w, o.x + p.x - dg.start.x)),
          y: Math.max(0, Math.min(d.height - o.h, o.y + p.y - dg.start.y)),
        });
      } else if (dg.mode === "shape" && shapeDraft.current) {
        const sd = shapeDraft.current;
        let q = p;
        if (e.shiftKey) {
          const dx = p.x - sd.a.x, dy = p.y - sd.a.y;
          if (sd.kind === "rect" || sd.kind === "oval") {
            const m = Math.max(Math.abs(dx), Math.abs(dy));
            q = { x: sd.a.x + Math.sign(dx || 1) * m, y: sd.a.y + Math.sign(dy || 1) * m };
          } else {
            const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
            const len = Math.hypot(dx, dy);
            q = { x: sd.a.x + Math.cos(ang) * len, y: sd.a.y + Math.sin(ang) * len };
          }
        }
        sd.b = q;
      } else if (dg.mode === "brush") {
        brushLine(dg.last, p);
      } else if (dg.mode === "clone") {
        cloneLine(dg.last, p);
      } else if (dg.mode === "mosaic") {
        mosaicAt(dg.last, p);
      }
      dg.last = p;
    } else if (dr?.kind === "poly") {
      dr.hover = p;
    }
    if (dg?.mode === "pan") redraw();
    else redrawOverlay();
  };

  const onPointerUp = () => {
    const dg = drag.current;
    const dr = draft.current;
    drag.current = null;
    if (!dg) return;
    if (dg.mode === "rect" && dr) {
      const r = normRect(dr.pts[0], dr.pts[1]);
      setSel(r.w * vt.current.scale > 3 && r.h * vt.current.scale > 3 ? rectPts(r) : null);
      draft.current = null;
    } else if (dg.mode === "lasso" && dr) {
      setSel(dr.pts.length > 2 ? dr.pts : null);
      draft.current = null;
    } else if (dg.mode === "crop" && dr) {
      const r = normRect(dr.pts[0], dr.pts[1]);
      setCrop(r.w > 2 && r.h > 2 ? r : null);
      draft.current = null;
    } else if ((dg.mode === "brush" || dg.mode === "clone") && stroke.current && doc.current) {
      const g = ctx2d(doc.current);
      const s = st.current.sel;
      g.save();
      if (s) g.clip(polyPath(s));
      g.globalAlpha = opacity / 100;
      g.drawImage(stroke.current, 0, 0);
      g.restore();
      stroke.current = null;
      sStroke.current = null;
      cloneSnap.current = null;
    } else if (dg.mode === "mosaic") {
      mosaicSrc.current = null;
    } else if (dg.mode === "shape" && shapeDraft.current && doc.current) {
      const sd = shapeDraft.current;
      shapeDraft.current = null;
      if (Math.hypot(sd.b.x - sd.a.x, sd.b.y - sd.a.y) * vt.current.scale > 3) {
        pushUndo();
        drawShape(ctx2d(doc.current), sd);
      }
    }
    docVer.current++;
    redraw();
  };

  const onDoubleClick = () => {
    const dr = draft.current;
    if (dr?.kind === "poly" && dr.pts.length >= 3) {
      setSel(dr.pts);
      draft.current = null;
      redraw();
    }
  };

  // ---------- save ----------
  const encode = async (mime: string) => {
    const d = doc.current!;
    let src = d;
    if (mime === "image/jpeg") {
      src = newCanvas(d.width, d.height);
      const g = ctx2d(src);
      g.fillStyle = "#fff";
      g.fillRect(0, 0, d.width, d.height);
      g.drawImage(d, 0, 0);
    }
    const blob = await new Promise<Blob | null>((res) => src.toBlob(res, mime, 0.92));
    if (!blob) throw new Error("encode failed");
    return new Uint8Array(await blob.arrayBuffer());
  };

  const doSave = async (overwrite: boolean) => {
    if (!doc.current) return;
    commitAdjust();
    commitFilter();
    if (text) commitText();
    setConfirm(null);
    const raw = isRaw(item);
    const keep = raw ? "image/jpeg" : SAVE_TYPES[item.ext];
    const mime = keep ?? "image/png";
    const dot = item.path.lastIndexOf(".");
    const stem = dot > item.path.lastIndexOf("\\") ? item.path.slice(0, dot) : item.path;
    const target = overwrite && !raw ? item.path : `${stem}_edited.${raw ? "jpg" : keep ? item.ext : "png"}`;
    try {
      setMsg("Saving…");
      const bytes = await encode(mime);
      const saved = await invoke<string>("save_image", bytes, {
        headers: { "x-path": encodeURIComponent(target), "x-unique": overwrite ? "0" : "1" },
      });
      setDirty(false);
      setMsg(`Saved: ${saved.split("\\").pop()}`);
      onSaved(saved);
    } catch (e) {
      setMsg(`Save failed: ${e}`);
    }
  };

  const tryClose = () => {
    if (dirty) setConfirm("close");
    else onClose();
  };

  // ---------- keys ----------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const typing = t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range") || t.tagName === "SELECT";
    if (typing) return; // (the viewer behind ignores keys typed into fields)
    e.stopPropagation(); // the viewer behind must not react
    const k = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    if (k === " ") space.current = true;
    if (ctrl && k === "z" && !e.shiftKey) doUndo();
    else if (ctrl && (k === "y" || (k === "z" && e.shiftKey))) doRedo();
    else if (ctrl && k === "a") selectAll();
    else if (ctrl && k === "c") copyImage(true);
    else if (ctrl && k === "d") setSel(null);
    else if (ctrl && k === "s") doSave(false);
    else if (ctrl && (k === "0")) fit();
    else if (ctrl && (k === "1")) zoom100();
    else if (k === "enter") {
      const dr = draft.current;
      if (dr?.kind === "poly" && dr.pts.length >= 3) {
        setSel(dr.pts);
        draft.current = null;
      } else if (tool === "crop" && crop) cropTo(crop);
      else if (tool === "adjust") commitAdjust();
      else if (tool === "filter") applyFilter();
    } else if (k === "escape") {
      if (ctxMenu || fly || picking) {
        setCtxMenu(null);
        setFly(null);
        setPicking(false);
      } else if (panel) setPanel(null);
      else if (confirm) setConfirm(null);
      else if (tool === "filter" && filterId) setFilterId(null);
      else if (draft.current) draft.current = null;
      else if (crop) setCrop(null);
      else if (sel) setSel(null);
      else tryClose();
    } else if (k === "delete" && sel) fillSelection();
    else if (k === "[") (tool === "mosaic" ? setMbrush : tool === "clone" ? setCbrush : setBrush)((v: number) => Math.max(2, Math.round(v / 1.2)));
    else if (k === "]") (tool === "mosaic" ? setMbrush : tool === "clone" ? setCbrush : setBrush)((v: number) => Math.min(1000, Math.round(v * 1.2)));
    else if (!ctrl && !e.altKey) {
      if (k === "u") setTool("shape");
      else {
        const hit = [...SEL_MODES, ...TOOLS].find((x) => x[3].toLowerCase() === k);
        if (!hit) return;
        setTool(hit[0]);
      }
    } else return;
    e.preventDefault();
    redraw();
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keyRef.current(e);
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") space.current = false;
      e.stopPropagation();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, []);

  // the new text box takes the keyboard (after the click that made it has finished)
  const textOpen = !!text;
  useEffect(() => {
    if (!textOpen) return;
    const t = setTimeout(() => textRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [textOpen]);

  // ---------- render ----------
  const adjOn = adjActive(adj) || advActive(adv);
  // hold to see the picture without the filter / adjustment
  const compareBtn = (disabled: boolean) => (
    <button disabled={disabled} title="Hold to see the picture without it"
      onPointerDown={() => { comparing.current = true; redraw(); }}
      onPointerUp={() => { comparing.current = false; redraw(); }}
      onPointerLeave={() => { if (comparing.current) { comparing.current = false; redraw(); } }}>Compare (hold)</button>
  );
  const textScreen = text ? { x: vt.current.ox + text.x * vt.current.scale, y: vt.current.oy + text.y * vt.current.scale } : null;
  const canOverwrite = !!SAVE_TYPES[item.ext] && !isRaw(item);

  return (
    <div className="editor">
      <div className="ed-top">
        <span className="ed-title" title={item.path}>Edit — {item.name}</span>
        <span className="ed-size">{size.w} × {size.h}</span>
        <button onClick={doUndo} disabled={!undoN} title="Undo (Ctrl+Z)">↶ Undo</button>
        <button onClick={doRedo} disabled={!redoN} title="Redo (Ctrl+Y)">↷ Redo</button>
        <span className="ed-sep" />
        <button onClick={() => transform("left")} title="Rotate left">⟲ 90°</button>
        <button onClick={() => transform("right")} title="Rotate right">⟳ 90°</button>
        <button onClick={() => transform("fliph")} title="Flip horizontal">⇋ Flip</button>
        <button onClick={() => transform("flipv")} title="Flip vertical">⇵ Flip</button>
        <span className="ed-sep" />
        <button onClick={fit} title="Fit (Ctrl+0)">Fit</button>
        <button onClick={zoom100} title="100% (Ctrl+1)">100%</button>
        <span className="ed-zoom">{zoomPct}%</span>
        <span className="ed-msg">{msg}</span>
        {confirm === "overwrite" ? (
          <span className="ed-confirm">Replace the original file?
            <button className="danger" onClick={() => doSave(true)}>Overwrite</button>
            <button onClick={() => setConfirm(null)}>Cancel</button>
          </span>
        ) : confirm === "close" ? (
          <span className="ed-confirm">Discard unsaved changes?
            <button className="danger" onClick={onClose}>Discard</button>
            <button onClick={() => setConfirm(null)}>Keep editing</button>
          </span>
        ) : (
          <>
            <button className="primary" onClick={() => doSave(false)} title="Save as a new file next to the original (Ctrl+S)">Save copy</button>
            <button onClick={() => setConfirm("overwrite")} disabled={!canOverwrite}
              title={canOverwrite ? "Overwrite the original file" : "This format can only be saved as a PNG copy"}>Overwrite</button>
          </>
        )}
        <button className="ed-close" onClick={tryClose} title="Close (Esc)"><IClose /></button>
      </div>

      <div className={"ed-opts" + (optsHidden ? " hidden" : "")}>
        <button className="ed-hide" onClick={() => setOptsHidden(!optsHidden)}
          title={optsHidden ? "Show the options" : "Hide the options to see more of the picture"}>{optsHidden ? "▾" : "▴"}</button>
        {!optsHidden && <>
        {tool === "clone" && (
          <>
            <label>Size <input type="range" min={2} max={600} value={cbrush} onChange={(e) => setCbrush(+e.target.value)} /> <b>{cbrush}px</b></label>
            <label>Hardness <input type="range" min={0} max={100} value={chard} onChange={(e) => setChard(+e.target.value)} /> <b>{chard}%</b></label>
            <label>Opacity <input type="range" min={5} max={100} value={opacity} onChange={(e) => setOpacity(+e.target.value)} /> <b>{opacity}%</b></label>
            <label title="On: the copy-from point moves along with every stroke. Off: each stroke starts again from the same point.">
              <input type="checkbox" checked={aligned} onChange={(e) => setAligned(e.target.checked)} /> Aligned</label>
            <span className="ed-hint">{cloneSet ? "Paint to copy · Alt+click = new copy-from point · [ ] size" : "Alt+click where to copy from, then paint"}</span>
          </>
        )}
        {(tool === "brush" || tool === "text") && (
          <>
            <label>Color <input type="color" value={color} onChange={(e) => setColor(e.target.value)} /></label>
            <label>Opacity <input type="range" min={5} max={100} value={opacity} onChange={(e) => setOpacity(+e.target.value)} /> <b>{opacity}%</b></label>
          </>
        )}
        {tool === "brush" && (
          <label>Size <input type="range" min={1} max={400} value={brush} onChange={(e) => setBrush(+e.target.value)} /> <b>{brush}px</b></label>
        )}
        {tool === "mosaic" && (
          <>
            <label>Brush <input type="range" min={10} max={1000} value={mbrush} onChange={(e) => setMbrush(+e.target.value)} /> <b>{mbrush}px</b></label>
            <label>Block <input type="range" min={3} max={120} value={block} onChange={(e) => setBlock(+e.target.value)} /> <b>{block}px</b></label>
          </>
        )}
        {tool === "text" && (
          <>
            <label>Size <input type="range" min={8} max={400} value={fontSize} onChange={(e) => setFontSize(+e.target.value)} /> <b>{fontSize}px</b></label>
            <label><input type="checkbox" checked={bold} onChange={(e) => setBold(e.target.checked)} /> Bold</label>
            <label><input type="checkbox" checked={outline} onChange={(e) => setOutline(e.target.checked)} /> Outline</label>
            <span className="ed-hint">Click on the picture, type, Enter to place (Shift+Enter = new line)</span>
          </>
        )}
        {tool === "crop" && (
          <>
            <span className="ed-hint">{crop ? `${Math.round(crop.w)} × ${Math.round(crop.h)} — drag inside to move` : "Drag a rectangle to crop"}</span>
            <button className="primary" disabled={!crop} onClick={() => crop && cropTo(crop)}>Apply crop (Enter)</button>
            <button disabled={!crop} onClick={() => setCrop(null)}>Cancel</button>
          </>
        )}
        {(tool === "rect" || tool === "lasso" || tool === "poly") && !sel && (
          <span className="ed-hint">
            {tool === "rect" ? "Drag to select a rectangle" : tool === "lasso" ? "Hold the mouse and draw around an area" : "Click points to draw lines; double-click, Enter or click the first point to close"}
            {" "}· Ctrl+A select all · Ctrl+C copy
          </span>
        )}
        {tool === "shape" && (
          <>
            <span className="ed-shapes">
              {SHAPES.map(([k, icon, title]) => (
                <button key={k} className={shapeKind === k ? "on" : ""} title={title} onClick={() => setShapeKind(k)}>{icon}</button>
              ))}
            </span>
            <label><input type="checkbox" checked={shBorder || shapeKind === "line" || shapeKind === "arrow"}
              disabled={shapeKind === "line" || shapeKind === "arrow"} onChange={(e) => setShBorder(e.target.checked)} /> {shapeKind === "line" || shapeKind === "arrow" ? "Line" : "Border"}</label>
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} title="Border / line color" />
            <label>Width <input type="range" min={1} max={120} value={shWidth} onChange={(e) => setShWidth(+e.target.value)} /> <b>{shWidth}px</b></label>
            {(shapeKind === "rect" || shapeKind === "oval") && (
              <>
                <label><input type="checkbox" checked={shFill} onChange={(e) => setShFill(e.target.checked)} /> Fill</label>
                <input type="color" value={fillColor} onChange={(e) => setFillColor(e.target.value)} title="Fill color" />
              </>
            )}
            <label>Opacity <input type="range" min={5} max={100} value={opacity} onChange={(e) => setOpacity(+e.target.value)} /> <b>{opacity}%</b></label>
            <span className="ed-hint">Drag on the picture · Shift = square / circle / straight</span>
          </>
        )}
        {tool === "filter" && (
          <div className="ed-filter-box">
            <div className="ed-filters">
              {FILTERS.map(([id, name]) => (
                <button key={id} className={"ed-fbtn" + (filterId === id ? " on" : "")} title={name}
                  style={samples[id] ? { backgroundImage: `url(${samples[id]})` } : undefined}
                  onClick={() => setFilterId(filterId === id ? null : id)}><span>{name}</span></button>
              ))}
            </div>
            <div className="ed-filter-row">
              <label>Strength <input type="range" min={0} max={100} value={strength} onChange={(e) => setStrength(+e.target.value)} /> <b>{strength}%</b></label>
              <button className="primary" disabled={!filterId || !strength || !!busy} onClick={applyFilter}>Apply (Enter)</button>
              {compareBtn(!filterId)}
              <button disabled={!filterId} onClick={() => setFilterId(null)}>Cancel</button>
              <span className="ed-hint">{busy || (sel ? "Only the selected area" : "Pick a filter to preview it")}</span>
            </div>
          </div>
        )}
        {tool === "adjust" && (
          <div className="ed-adj">
            {ADJ.map(([k, label]) => (
              <label key={k} onDoubleClick={() => setAdj({ ...adj, [k]: 0 })} title="Double-click to reset">
                <span>{label}</span>
                <input type="range" min={-100} max={100} value={adj[k]} onChange={(e) => setAdj({ ...adj, [k]: +e.target.value })} />
                <b>{adj[k] > 0 ? "+" : ""}{adj[k]}</b>
              </label>
            ))}
            <div className="ed-adj-btns">
              <button className="primary" disabled={!adjOn} onClick={commitAdjust}>Apply (Enter)</button>
              <button disabled={!adjOn} onClick={resetAdjust}>Reset</button>
              {compareBtn(!adjOn)}
              <button className={picking ? "on" : ""} onClick={() => setPicking(!picking)}
                title="Click a spot in the picture that should be grey or white: Warmth and Tint are set from it">⌖ Grey spot</button>
              <span className="ed-sep" />
              {PANELS.map(([k, name]) => (
                <button key={k} className={"ed-panel-btn" + (panel === k ? " on" : "")} onClick={() => setPanel(panel === k ? null : k)}>{name}</button>
              ))}
              {sel && <span className="ed-hint">Only the selected area</span>}
            </div>
          </div>
        )}
        {tool === "hand" && <span className="ed-hint">Drag to move · mouse wheel to zoom</span>}
        {sel && tool !== "adjust" && tool !== "filter" && tool !== "shape" && (
          <span className="ed-selacts">
            <span className="ed-hint">Selection:</span>
            <button onClick={() => copyImage(true)} title="Copy only the selected area (Ctrl+C)">Copy</button>
            <button onClick={mosaicSelection} title="Pixelate the selected area (block size from the Mosaic tool)">Mosaic</button>
            <button onClick={fillSelection} title="Fill with the brush color (Delete)">Fill <i className="swatch" style={{ background: color }} /></button>
            <button onClick={() => cropTo(bbox(sel))}>Crop to selection</button>
            <button onClick={() => setSel(null)} title="Ctrl+D">Deselect</button>
          </span>
        )}
        </>}
      </div>

      <div className="ed-body">
        <div className="ed-tools">
          <div className="ed-group" onMouseEnter={() => setFly("sel")} onMouseLeave={flyLater}>
            {(() => {
              const m = SEL_MODES.find((x) => x[0] === selMode)!;
              const on = tool === "rect" || tool === "lasso" || tool === "poly";
              return (
                <button className={on ? "on" : ""} onClick={() => setTool(selMode)}>
                  <span className="ed-ti">{m[1]()}</span>
                  <span className="ed-more">▸</span>
                </button>
              );
            })()}
            {fly === "sel" && (
              <div className="ed-flyout-wrap">
                <div className="ed-flyout">
                  {SEL_MODES.map(([m, Icon, title, key]) => (
                    <button key={m} className={tool === m ? "on" : ""} onClick={() => setTool(m)}>
                      <span className="ed-ti"><Icon /></span>{title.split(" — ")[0]}<kbd>{key}</kbd>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="ed-group" onMouseEnter={() => setFly("shape")} onMouseLeave={flyLater}>
            <button className={tool === "shape" ? "on" : ""} onClick={() => setTool("shape")}>
              <span className="ed-ti ed-glyph">{SHAPES.find((x) => x[0] === shapeKind)![1]}</span>
              <span className="ed-more">▸</span>
            </button>
            {fly === "shape" && (
              <div className="ed-flyout-wrap">
                <div className="ed-flyout">
                  {SHAPES.map(([k, icon, title]) => (
                    <button key={k} className={tool === "shape" && shapeKind === k ? "on" : ""}
                      onClick={() => { setShapeKind(k); setTool("shape"); setFly(null); }}>
                      <span className="ed-ti ed-glyph">{icon}</span>{title.split(" (")[0]}<kbd>U</kbd>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          {TOOLS.map(([t, icon, title, key]) => (
            <button key={t} className={tool === t ? "on" : ""} title={`${title} (${key})`} onClick={() => setTool(t)}>
              <span className="ed-ti">{icon}</span>
            </button>
          ))}
        </div>
        <div className="ed-canvas" ref={wrapRef}>
          <canvas ref={viewRef} className={"ed-view tool-" + tool + (picking ? " picking" : "")}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onPointerLeave={() => { mouse.current = null; redrawOverlay(); }}
            onDoubleClick={onDoubleClick}
            onWheel={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              if (doc.current) setCtxMenu({ x: e.clientX, y: e.clientY });
            }} />
          {text && textScreen && (
            <textarea ref={textRef} className="ed-text" autoFocus value={text.value}
              style={{
                left: textScreen.x, top: textScreen.y, color, fontSize: fontSize * vt.current.scale,
                fontWeight: bold ? 700 : 400, WebkitTextStroke: outline ? `${Math.max(0.5, (fontSize / 16) * vt.current.scale)}px #000` : undefined,
              }}
              onChange={(e) => setText({ ...text, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  commitText();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setText(null);
                }
              }} />
          )}
          {err && <div className="stage-empty">{err}</div>}
        </div>
        {tool === "adjust" && panel && (
          <AdjustPanel kind={panel} adv={adv} setAdv={setAdv} hist={hist} onClose={() => setPanel(null)} />
        )}
        {ctxMenu && (
          <div className="menu-veil ed-menu" onMouseDown={() => setCtxMenu(null)} onContextMenu={(e) => { e.preventDefault(); setCtxMenu(null); }}>
            <div className="menu" style={{ left: Math.min(ctxMenu.x, window.innerWidth - 230), top: Math.min(ctxMenu.y, window.innerHeight - 170) }}
              onMouseDown={(e) => e.stopPropagation()}>
              {sel && <button onClick={() => { setCtxMenu(null); copyImage(true); }}>Copy selected area<kbd>Ctrl+C</kbd></button>}
              <button onClick={() => { setCtxMenu(null); copyImage(false); }}>Copy whole picture{!sel && <kbd>Ctrl+C</kbd>}</button>
              <hr />
              <button onClick={() => { setCtxMenu(null); selectAll(); }}>Select all<kbd>Ctrl+A</kbd></button>
              {sel && <button onClick={() => { setCtxMenu(null); setSel(null); }}>Deselect<kbd>Ctrl+D</kbd></button>}
              {sel && <button onClick={() => { setCtxMenu(null); cropTo(bbox(sel)); }}>Crop to selection</button>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
