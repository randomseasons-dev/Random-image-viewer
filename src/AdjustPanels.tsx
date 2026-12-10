import { useRef, useState } from "react";
import { Adv, Channel, CurvePts, Hist, MIX_COLORS, curveLut, freshAdv } from "./tone";
import { IClose } from "./icons";

export type PanelKind = "curves" | "levels" | "mixer" | "balance";
export const PANELS: [PanelKind, string][] = [
  ["curves", "Curves"],
  ["levels", "Levels"],
  ["mixer", "Color mixer"],
  ["balance", "Color balance"],
];

type Props = { kind: PanelKind; adv: Adv; setAdv: (a: Adv) => void; hist: Hist | null; onClose: () => void };

const histPath = (h: Uint32Array, W: number, H: number) => {
  let mx = 1;
  for (let i = 2; i < 254; i++) mx = Math.max(mx, h[i]);
  let d = `M0 ${H}`;
  for (let i = 0; i < 256; i++) d += ` L${(i / 255) * W} ${H - Math.min(1, h[i] / mx) * H}`;
  return d + ` L${W} ${H} Z`;
};

function Curves({ adv, setAdv, hist }: Omit<Props, "kind" | "onClose">) {
  const [ch, setCh] = useState<Channel>("rgb");
  const box = useRef<SVGSVGElement>(null);
  const S = 240;
  const pts = adv.curve[ch];
  const setPts = (p: CurvePts) => setAdv({ ...adv, curve: { ...adv.curve, [ch]: p } });
  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * 255), Math.round((1 - (e.clientY - r.top) / r.height) * 255)] as [number, number];
  };
  const down = (e: React.PointerEvent, idx?: number) => {
    e.stopPropagation();
    e.preventDefault();
    let list = pts.map((p) => [...p] as [number, number]);
    let i = idx;
    if (i === undefined) {
      const [x, y] = at(e);
      if (x <= 0 || x >= 255) return;
      list.push([x, Math.max(0, Math.min(255, y))]);
      list.sort((a, b) => a[0] - b[0]);
      i = list.findIndex((p) => p[0] === x);
      setPts(list);
    }
    const end = i === 0 || i === list.length - 1;
    const el = box.current!;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const [x, y] = at(ev);
      const out = !end && (y < -30 || y > 285);
      const lo = i! > 0 ? list[i! - 1][0] + 1 : 0, hi = i! < list.length - 1 ? list[i! + 1][0] - 1 : 255;
      const nx = end ? list[i!][0] : Math.max(lo, Math.min(hi, x));
      const next = list.map((p, k) => (k === i ? ([nx, Math.max(0, Math.min(255, y))] as [number, number]) : p));
      setPts(out ? next.filter((_, k) => k !== i) : next);
      list = next;
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  const lut = curveLut(pts);
  let path = "";
  for (let x = 0; x < 256; x += 3) path += `${x ? "L" : "M"}${(x / 255) * S} ${S - (lut[x] / 255) * S} `;
  path += `L${S} ${S - (lut[255] / 255) * S}`;
  const color = { rgb: "var(--text)", r: "#e06c6c", g: "#6cbf6c", b: "#6c9be0" }[ch];
  const h = hist ? { rgb: hist.l, r: hist.r, g: hist.g, b: hist.b }[ch] : null;
  return (
    <>
      <div className="ap-row">
        {(["rgb", "r", "g", "b"] as Channel[]).map((k) => (
          <button key={k} className={ch === k ? "on" : ""} onClick={() => setCh(k)}>{k === "rgb" ? "All" : k.toUpperCase()}</button>
        ))}
        <button onClick={() => setPts([[0, 0], [255, 255]])}>Reset</button>
      </div>
      <svg ref={box} className="ap-curve" width={S} height={S} viewBox={`0 0 ${S} ${S}`} onPointerDown={(e) => down(e)}>
        {h && <path d={histPath(h, S, S)} className="ap-hist" />}
        {[1, 2, 3].map((k) => (
          <g key={k} className="ap-grid">
            <line x1={(S * k) / 4} y1={0} x2={(S * k) / 4} y2={S} />
            <line x1={0} y1={(S * k) / 4} x2={S} y2={(S * k) / 4} />
          </g>
        ))}
        <line x1={0} y1={S} x2={S} y2={0} className="ap-diag" />
        <path d={path} fill="none" stroke={color} strokeWidth={2} />
        {pts.map(([x, y], i) => (
          <circle key={i} cx={(x / 255) * S} cy={S - (y / 255) * S} r={5} className="ap-pt" onPointerDown={(e) => down(e, i)}
            onDoubleClick={() => i > 0 && i < pts.length - 1 && setPts(pts.filter((_, k) => k !== i))} />
        ))}
      </svg>
      <div className="ed-hint">Click to add a point, drag to shape. Drag a point off the box or double-click it to remove.</div>
    </>
  );
}

function Range({ label, v, min, max, step = 1, onChange, fmt }: { label: string; v: number; min: number; max: number; step?: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <label className="ap-slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => onChange(+e.target.value)} />
      <b>{fmt ? fmt(v) : v > 0 && min < 0 ? `+${v}` : v}</b>
    </label>
  );
}

function Levels({ adv, setAdv, hist }: Omit<Props, "kind" | "onClose">) {
  const L = adv.levels;
  const set = (k: keyof Adv["levels"], v: number) => setAdv({ ...adv, levels: { ...L, [k]: v } });
  const W = 260, H = 90;
  return (
    <>
      <svg className="ap-levels" width={W} height={H}>
        {hist && <path d={histPath(hist.l, W, H)} className="ap-hist" />}
        <line x1={(L.inB / 255) * W} y1={0} x2={(L.inB / 255) * W} y2={H} className="ap-mark" />
        <line x1={(L.inW / 255) * W} y1={0} x2={(L.inW / 255) * W} y2={H} className="ap-mark" />
      </svg>
      <Range label="Black point" v={L.inB} min={0} max={L.inW - 2} onChange={(v) => set("inB", v)} />
      <Range label="Midtones" v={Math.round(Math.log2(L.gamma) * 100)} min={-200} max={200} onChange={(v) => set("gamma", Math.pow(2, v / 100))}
        fmt={() => L.gamma.toFixed(2)} />
      <Range label="White point" v={L.inW} min={L.inB + 2} max={255} onChange={(v) => set("inW", v)} />
      <Range label="Output black" v={L.outB} min={0} max={L.outW - 1} onChange={(v) => set("outB", v)} />
      <Range label="Output white" v={L.outW} min={L.outB + 1} max={255} onChange={(v) => set("outW", v)} />
      <div className="ap-row"><button onClick={() => setAdv({ ...adv, levels: freshAdv().levels })}>Reset</button></div>
    </>
  );
}

function Mixer({ adv, setAdv }: Omit<Props, "kind" | "onClose" | "hist">) {
  const [part, setPart] = useState<"h" | "s" | "l">("s");
  const M = adv.mixer;
  return (
    <>
      <div className="ap-row">
        {([["h", "Hue"], ["s", "Saturation"], ["l", "Brightness"]] as const).map(([k, n]) => (
          <button key={k} className={part === k ? "on" : ""} onClick={() => setPart(k)}>{n}</button>
        ))}
        <button onClick={() => setAdv({ ...adv, mixer: freshAdv().mixer })}>Reset</button>
      </div>
      {MIX_COLORS.map(([name, c], i) => (
        <label key={name} className="ap-slider">
          <span><i className="ap-dot" style={{ background: c }} />{name}</span>
          <input type="range" min={-100} max={100} value={M[part][i]}
            onChange={(e) => {
              const arr = [...M[part]];
              arr[i] = +e.target.value;
              setAdv({ ...adv, mixer: { ...M, [part]: arr } });
            }} />
          <b>{M[part][i] > 0 ? "+" : ""}{M[part][i]}</b>
        </label>
      ))}
    </>
  );
}

function Balance({ adv, setAdv }: Omit<Props, "kind" | "onClose" | "hist">) {
  const [tone, setTone] = useState<"sh" | "mid" | "hi">("mid");
  const B = adv.balance;
  const names: [string, string][] = [["Cyan", "Red"], ["Magenta", "Green"], ["Yellow", "Blue"]];
  return (
    <>
      <div className="ap-row">
        {([["sh", "Shadows"], ["mid", "Midtones"], ["hi", "Highlights"]] as const).map(([k, n]) => (
          <button key={k} className={tone === k ? "on" : ""} onClick={() => setTone(k)}>{n}</button>
        ))}
        <button onClick={() => setAdv({ ...adv, balance: freshAdv().balance })}>Reset</button>
      </div>
      {names.map(([a, b], i) => (
        <label key={a} className="ap-slider ap-bal">
          <span>{a}</span>
          <input type="range" min={-100} max={100} value={B[tone][i]}
            onChange={(e) => {
              const arr = [...B[tone]];
              arr[i] = +e.target.value;
              setAdv({ ...adv, balance: { ...B, [tone]: arr } });
            }} />
          <span>{b}</span>
          <b>{B[tone][i] > 0 ? "+" : ""}{B[tone][i]}</b>
        </label>
      ))}
    </>
  );
}

/** Floating panel: drag it by its title */
export default function AdjustPanel(p: Props) {
  const [pos, setPos] = useState(() => ({ x: Math.max(80, window.innerWidth - 360), y: 140 }));
  const title = PANELS.find((x) => x[0] === p.kind)![1];
  const drag = (e: React.PointerEvent) => {
    const x0 = e.clientX - pos.x, y0 = e.clientY - pos.y;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) =>
      setPos({ x: Math.max(0, Math.min(window.innerWidth - 120, ev.clientX - x0)), y: Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - y0)) });
    const up = () => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up);
  };
  return (
    <div className="ap" style={{ left: pos.x, top: pos.y }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="ap-title" onPointerDown={drag}>
        <span>{title}</span>
        <button onPointerDown={(e) => e.stopPropagation()} onClick={p.onClose} title="Close"><IClose size={14} /></button>
      </div>
      <div className="ap-body">
        {p.kind === "curves" && <Curves adv={p.adv} setAdv={p.setAdv} hist={p.hist} />}
        {p.kind === "levels" && <Levels adv={p.adv} setAdv={p.setAdv} hist={p.hist} />}
        {p.kind === "mixer" && <Mixer adv={p.adv} setAdv={p.setAdv} />}
        {p.kind === "balance" && <Balance adv={p.adv} setAdv={p.setAdv} />}
      </div>
    </div>
  );
}
