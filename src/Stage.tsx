import { useCallback, useEffect, useRef, useState } from "react";
import { Item, Meta, fmtDate, fullSrc, infoShort, thumbSrc } from "./lib";
import VideoPlayer from "./VideoPlayer";
import { IBack, IClose, IFolder, IFull, IFwd } from "./icons";

type Props = {
  item: Item | null;
  meta?: Meta;
  picData: boolean;
  fs: boolean;
  index: number;
  total: number;
  px: number;
  gen: number;
  onPrev: () => void;
  onNext: () => void;
  onToggleFs: () => void;
  onMeta: (path: string, m: Meta) => void;
  onWheel: (dy: number) => void;
  onContext: (e: React.MouseEvent) => void;
  notice: string;
  /** fullscreen default display size */
  fit: FitMode;
  /** set by Stage: fullscreen key handler, returns true when it used the key (zoom / pan) */
  keysRef: React.MutableRefObject<((e: KeyboardEvent) => boolean) | null>;
};

export type FitMode = "fit" | "original" | "fitH" | "fitW";

// fullscreen zoom = TRUE ratio to the picture's own pixels (100 % = one picture pixel per screen pixel).
// Limits come from the picture, never the screen: 25 % .. 300 %; the default size (Space) is always allowed.
const STEPS = Array.from({ length: 12 }, (_, i) => (i + 1) * 0.25);
type Zoom = { r: number | null; x: number | null; y: number | null }; // null = default size / default position
const DEFAULT: Zoom = { r: null, x: null, y: null };

function StageImage({ item, px, gen, onMeta, style }: { item: Item; px: number; gen: number; onMeta: Props["onMeta"]; style?: React.CSSProperties }) {
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState(false);
  const sized = style ? " sized" : "";
  return (
    <>
      {!loaded && !err && <img className={"stage-img ph" + sized} style={style} src={thumbSrc(item, px, gen)} draggable={false} />}
      <img className={"stage-img" + sized + (loaded ? "" : " loading")} style={style} src={fullSrc(item)} draggable={false}
        onLoad={(e) => {
          setLoaded(true);
          onMeta(item.path, { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight });
        }}
        onError={() => setErr(true)} />
      {err && <div className="stage-empty">Can't display this file.</div>}
    </>
  );
}

export default function Stage(p: Props) {
  const { item, fs } = p;
  const [ui, setUi] = useState(true);
  const [zoom, setZoom] = useState<Zoom>(DEFAULT);
  const [dragging, setDragging] = useState(false);
  const [box, setBox] = useState({ W: 0, H: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const hover = useRef(false);
  const timer = useRef(0);

  // fullscreen: controls + cursor hide after 3 s without mouse movement
  const poke = useCallback(() => {
    setUi(true);
    clearTimeout(timer.current);
    if (fs) timer.current = window.setTimeout(() => !hover.current && setUi(false), 3000);
  }, [fs]);
  useEffect(() => {
    hover.current = false;
    poke();
    return () => clearTimeout(timer.current);
  }, [poke]);
  const onHover = useCallback((h: boolean) => {
    hover.current = h;
    if (!h) poke();
  }, [poke]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ W: el.clientWidth, H: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // back to the default size when the picture, fullscreen or the default size changes
  useEffect(() => setZoom(DEFAULT), [item?.path, fs, p.fit]);

  // ----- geometry (CSS px) -----
  const dpr = window.devicePixelRatio || 1;
  const { W, H } = box;
  const nw = p.meta?.w ?? 0, nh = p.meta?.h ?? 0;
  const geo = fs && item?.kind === "image" && nw > 0 && nh > 0 && W > 0 && H > 0;
  const defScale = !geo ? 1 : p.fit === "original" ? 1 / dpr : p.fit === "fitH" ? H / nh : p.fit === "fitW" ? W / nw : Math.min(W / nw, H / nh);
  const view = (z: Zoom) => {
    const scale = z.r !== null ? z.r / dpr : defScale;
    const dw = nw * scale, dh = nh * scale;
    const mx = Math.max(0, (dw - W) / 2), my = Math.max(0, (dh - H) / 2);
    // default position: Fit width starts at the top, Fit height at the left, otherwise centred
    const x0 = z.x ?? (z.r === null && p.fit === "fitH" ? mx : 0);
    const y0 = z.y ?? (z.r === null && p.fit === "fitW" ? my : 0);
    return { scale, dw, dh, mx, my, x: Math.max(-mx, Math.min(mx, x0)), y: Math.max(-my, Math.min(my, y0)) };
  };
  const v = view(zoom);
  const ratio = v.scale * dpr;
  const bigger = geo && (v.dw > W + 0.5 || v.dh > H + 0.5);

  // zoom to true ratio r, keeping the point (cx, cy) (from the stage centre) where it is
  const zoomTo = (r: number, cx = 0, cy = 0) => {
    if (!geo) return;
    const a = view(zoom);
    const k = r / dpr / a.scale;
    setZoom({ r, x: (a.x - cx) * k + cx, y: (a.y - cy) * k + cy });
    poke();
  };
  const zoomStep = (dir: 1 | -1, cx = 0, cy = 0) => {
    const next = dir > 0 ? STEPS.find((z) => z > ratio + 1e-6) : [...STEPS].reverse().find((z) => z < ratio - 1e-6);
    if (next !== undefined) zoomTo(next, cx, cy);
  };

  p.keysRef.current = (e: KeyboardEvent) => {
    if (!fs || item?.kind !== "image") return false;
    const k = e.key;
    if (k === "+" || k === "=" || e.code === "NumpadAdd") {
      zoomStep(1);
      return true;
    }
    if (k === "-" || k === "_" || e.code === "NumpadSubtract") {
      zoomStep(-1);
      return true;
    }
    if (k === " ") {
      setZoom(DEFAULT);
      poke();
      return true;
    }
    // arrows change pictures at the default size (even when it is bigger than the screen);
    // after zooming they only move the picture, where it is bigger than the screen
    if (k.startsWith("Arrow") && zoom.r !== null) {
      const dx = Math.max(60, W * 0.1), dy = Math.max(60, H * 0.1);
      const mv: Record<string, [number, number]> = { ArrowLeft: [dx, 0], ArrowRight: [-dx, 0], ArrowUp: [0, dy], ArrowDown: [0, -dy] };
      const m = mv[k];
      if (m) setZoom((c) => {
        const a = view(c);
        return { ...c, x: a.x + (v.dw > W ? m[0] : 0), y: a.y + (v.dh > H ? m[1] : 0) };
      });
      return true;
    }
    return false;
  };

  // drag a picture that is bigger than the screen
  const onPointerDown = (e: React.PointerEvent) => {
    if (!bigger || e.button !== 0 || !(e.target as HTMLElement).classList.contains("stage-img")) return;
    const el = e.currentTarget as HTMLElement;
    const x0 = e.clientX, y0 = e.clientY;
    const a = view(zoom);
    const start = { ...zoom, x: a.x, y: a.y };
    el.setPointerCapture(e.pointerId);
    setDragging(true);
    const move = (ev: PointerEvent) => setZoom({ ...start, x: start.x + ev.clientX - x0, y: start.y + ev.clientY - y0 });
    const up = () => {
      setDragging(false);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!fs || (e.target as HTMLElement).closest(".vp-controls")) return;
    if (e.shiftKey && item?.kind === "image") {
      // Shift + wheel = zoom around the mouse (Windows turns Shift+wheel into a sideways scroll)
      const d = e.deltaY || e.deltaX;
      const r = e.currentTarget.getBoundingClientRect();
      if (d) zoomStep(d < 0 ? 1 : -1, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
      return;
    }
    p.onWheel(e.deltaY);
  };

  const imgStyle: React.CSSProperties | undefined = geo
    ? { left: (W - v.dw) / 2 + v.x, top: (H - v.dh) / 2 + v.y, width: v.dw, height: v.dh }
    : undefined;
  const showUi = !fs || ui;
  const media = item && item.kind !== "dir";

  return (
    <div ref={stageRef} className={"stage" + (fs ? " fs" : "") + (showUi ? "" : " idle") + (bigger ? " pannable" : "") + (dragging ? " dragging" : "")}
      onMouseMove={poke} onPointerDown={onPointerDown}
      onContextMenu={(e) => media && !(e.target as HTMLElement).closest(".vp-controls, .fs-top, .fs-nav") && p.onContext(e)}
      onWheel={onWheel}
      onDoubleClick={(e) => item?.kind === "image" && (e.target as HTMLElement).classList.contains("stage-img") && p.onToggleFs()}>
      {!item && <div className="stage-empty">Select a picture or video</div>}
      {item?.kind === "dir" && (
        <div className="stage-empty"><IFolder size={96} /><div>{item.name}</div></div>
      )}
      {item?.kind === "image" && (
        <div className="stage-zoom">
          <StageImage key={item.path} item={item} px={p.px} gen={p.gen} onMeta={p.onMeta} style={imgStyle} />
        </div>
      )}
      {item?.kind === "video" && (
        <VideoPlayer key={item.path} item={item} showUi={showUi} fs={fs} onMeta={p.onMeta} onToggleFs={p.onToggleFs} onHover={onHover} />
      )}

      {p.picData && media && (
        <div className="stage-pd">
          <div className="stage-pd-name">{item.name}</div>
          <div>{infoShort(item, p.meta)}</div>
          <div>Modified {fmtDate(item.modified)}</div>
        </div>
      )}

      {!fs && media && (
        <button className="stage-fsbtn" title="Fullscreen (F11)" onClick={p.onToggleFs}><IFull /></button>
      )}
      {fs && p.notice && <div className="fs-toast">{p.notice}</div>}
      {fs && (
        <>
          <div className={"fs-top" + (showUi ? "" : " hide")} onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
            <span className="fs-count">{p.index + 1} / {p.total}{geo ? ` · ${Math.round(ratio * 100)}%` : ""}</span>
            <button title="Exit fullscreen (Esc)" onClick={p.onToggleFs}><IClose /></button>
          </div>
          {p.total > 1 && (
            <>
              <button className={"fs-nav l" + (showUi ? "" : " hide")} title="Previous (←)" onClick={p.onPrev}
                onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}><IBack size={36} /></button>
              <button className={"fs-nav r" + (showUi ? "" : " hide")} title="Next (→)" onClick={p.onNext}
                onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}><IFwd size={36} /></button>
            </>
          )}
        </>
      )}
    </div>
  );
}
