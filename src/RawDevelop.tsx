import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Item } from "./lib";
import { IClose } from "./icons";

// Develop a camera RAW file: settings work on the real raw data, then save a JPEG or keep editing.
const SLIDERS = [
  ["exposure", "Exposure", -3, 3, 0.05, " EV"],
  ["temp", "Temperature", -100, 100, 1, ""],
  ["tint", "Tint", -100, 100, 1, ""],
  ["highlights", "Highlights", -100, 100, 1, ""],
  ["shadows", "Shadows", -100, 100, 1, ""],
  ["contrast", "Contrast", -100, 100, 1, ""],
  ["saturation", "Saturation", -100, 100, 1, ""],
  ["noise", "Noise reduction", 0, 100, 1, ""],
] as const;
type Key = (typeof SLIDERS)[number][0];
type Params = Record<Key, number>;
const ZERO = Object.fromEntries(SLIDERS.map(([k]) => [k, 0])) as Params;

function toImage(buf: ArrayBuffer) {
  const v = new DataView(buf);
  const w = v.getUint32(0, true), h = v.getUint32(4, true);
  return new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h);
}

type Props = { item: Item; onClose: () => void; onSaved: (path: string) => void; onEdit: (c: HTMLCanvasElement) => void };

export default function RawDevelop({ item, onClose, onSaved, onEdit }: Props) {
  const [p, setP] = useState<Params>(ZERO);
  const [state, setState] = useState<"open" | "ready" | "busy" | "error">("open");
  const [msg, setMsg] = useState("Reading the raw file…");
  const [size, setSize] = useState<[number, number] | null>(null);
  const [hold, setHold] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef<{ img: ImageData; plain?: ImageData } | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    invoke<[number, number]>("develop_open", { path: item.path })
      .then((s) => {
        setSize(s);
        setState("ready");
        setMsg("");
      })
      .catch((e) => {
        setState("error");
        setMsg(String(e));
      });
    return () => {
      invoke("develop_close");
    };
  }, [item.path]);

  const paint = (img: ImageData) => {
    const c = canvas.current;
    if (!c) return;
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d")!.putImageData(img, 0, 0);
  };

  // live preview (small copy), newest request wins
  useEffect(() => {
    if (state !== "ready" && state !== "busy") return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const buf = await invoke<ArrayBuffer>("develop_preview", { params: p });
        if (n !== seq.current) return;
        const img = toImage(buf);
        shown.current = { ...shown.current, img };
        if (!hold) paint(img);
      } catch (e) {
        setMsg(String(e));
      }
    }, 40);
    return () => clearTimeout(t);
  }, [p, state]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Compare": hold to see the camera's default look
  const compare = async (on: boolean) => {
    setHold(on);
    if (!on) return shown.current && paint(shown.current.img);
    if (!shown.current?.plain) {
      const img = toImage(await invoke<ArrayBuffer>("develop_preview", { params: ZERO }));
      shown.current = { img: shown.current?.img ?? img, plain: img };
    }
    paint(shown.current.plain!);
  };

  const save = async () => {
    setState("busy");
    setMsg("Saving the JPEG…");
    try {
      const path = await invoke<string>("develop_save", { params: p });
      setMsg(`Saved: ${path.split("\\").pop()}`);
      onSaved(path);
    } catch (e) {
      setMsg(`Save failed: ${e}`);
    }
    setState("ready");
  };

  const edit = async () => {
    setState("busy");
    setMsg("Developing at full size…");
    try {
      const img = toImage(await invoke<ArrayBuffer>("develop_full", { params: p }));
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      c.getContext("2d")!.putImageData(img, 0, 0);
      onEdit(c);
    } catch (e) {
      setMsg(String(e));
      setState("ready");
    }
  };

  // keys: Esc closes, the viewer behind must not react
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);

  const ready = state === "ready";
  return (
    <div className="editor raw-dev">
      <div className="ed-top">
        <span className="ed-title" title={item.path}>Develop RAW — {item.name}</span>
        {size && <span className="ed-size">{size[0]} × {size[1]}</span>}
        <span className="ed-msg">{msg}</span>
        <button className="primary" disabled={!ready} onClick={save} title="Save as a JPEG next to the raw file">Save as JPEG</button>
        <button disabled={!ready} onClick={edit} title="Open the developed picture in the editor">Continue in editor</button>
        <button className="ed-close" onClick={onClose} title="Close (Esc)"><IClose /></button>
      </div>
      <div className="ed-body">
        <div className="ed-canvas raw-view">
          {state === "open" && <div className="stage-empty">Reading the raw file…</div>}
          {state === "error" && <div className="stage-empty">{msg}</div>}
          <canvas ref={canvas} className="raw-canvas" />
        </div>
        <div className="raw-side">
          {SLIDERS.map(([k, label, min, max, step, unit]) => (
            <label key={k} onDoubleClick={() => setP({ ...p, [k]: 0 })} title="Double-click to reset">
              <span>{label}<b>{p[k] > 0 && k !== "noise" ? "+" : ""}{k === "exposure" ? p[k].toFixed(2) : p[k]}{unit}</b></span>
              <input type="range" min={min} max={max} step={step} value={p[k]} disabled={state === "open" || state === "error"}
                onChange={(e) => setP({ ...p, [k]: +e.target.value })} />
            </label>
          ))}
          <div className="raw-btns">
            <button disabled={!ready} onPointerDown={() => compare(true)} onPointerUp={() => compare(false)}
              onPointerLeave={() => hold && compare(false)} title="Hold to see the picture without your changes">Compare (hold)</button>
            <button disabled={!ready} onClick={() => setP(ZERO)}>Reset</button>
          </div>
          <div className="ed-hint">Settings work on the full raw data, so bright and dark parts can be brought back much better than on a JPEG.</div>
        </div>
      </div>
    </div>
  );
}
