import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Entry, Item, Meta, Place, SortKey, View, bucket, fmtDur, fmtSize, infoShort, isRaw, load, normPath, parentOf, save, shuffleRank, toItem } from "./lib";
import { clearVideoQueue } from "./videoThumbs";
import Tree from "./Tree";
import FileView from "./FileView";
import Stage, { FitMode } from "./Stage";
import { THEMES, applyTheme, themeId } from "./themes";
import Editor from "./Editor";
import RawDevelop from "./RawDevelop";
import { IBack, IEdit, IFull, IFwd, IInfo, IRefresh, ISettings, IShuffle, ISortAsc, ISortDesc, IUp } from "./icons";
import "./App.css";

const SORTS: [SortKey, string][] = [
  ["name", "Name"],
  ["modified", "Date modified"],
  ["created", "Date created"],
  ["size", "Size"],
  ["type", "Type"],
  ["dims", "Dimensions"],
  ["shuffle", "Shuffled"],
];
type ClipFiles = { paths: string[]; cut: boolean };
const FITS: [FitMode, string][] = [
  ["fit", "Fit whole picture"],
  ["original", "Original size (100%)"],
  ["fitH", "Fit height"],
  ["fitW", "Fit width"],
];

// little picture shown under the cursor while dragging files out
async function dragIcon(n: number): Promise<number[]> {
  const c = document.createElement("canvas");
  c.width = c.height = 72;
  const g = c.getContext("2d")!;
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#3d8bfd";
  g.fillStyle = accent;
  g.beginPath();
  g.roundRect(6, 10, 54, 54, 9);
  g.fill();
  g.fillStyle = "#fff";
  g.fillRect(19, 22, 28, 30);
  g.fillStyle = accent;
  g.beginPath();
  g.moveTo(22, 48); g.lineTo(30, 36); g.lineTo(36, 44); g.lineTo(40, 39); g.lineTo(44, 48); g.closePath();
  g.fill();
  if (n > 1) {
    g.fillStyle = "#e5484d";
    g.beginPath();
    g.arc(56, 16, 14, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#fff";
    g.font = "bold 14px Segoe UI";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(n > 99 ? "99+" : String(n), 56, 16.5);
  }
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  return blob ? Array.from(new Uint8Array(await blob.arrayBuffer())) : [];
}
type Menu = { x: number; y: number; item: Item | null; canPaste: boolean; stage?: boolean };
const APP_LABEL = `Random Image Viewer ${__APP_VERSION__.replace(/\.0$/, "")}`;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function Splitter({ onDrag }: { onDrag: (dx: number, done: boolean) => void }) {
  return (
    <div className="splitter"
      onPointerDown={(e) => {
        const x0 = e.clientX;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        el.classList.add("drag");
        const move = (ev: PointerEvent) => onDrag(ev.clientX - x0, false);
        const up = (ev: PointerEvent) => {
          onDrag(ev.clientX - x0, true);
          el.classList.remove("drag");
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerup", up);
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
      }} />
  );
}

function PropsDialog({ item, meta, onClose }: { item: Item; meta?: Meta; onClose: () => void }) {
  const [dims, setDims] = useState<[number, number] | null>(meta?.w && meta.h ? [meta.w, meta.h] : null);
  useEffect(() => {
    if (dims || item.kind !== "image") return;
    invoke<([number, number] | null)[]>("get_dims", { paths: [item.path] }).then((r) => r[0] && setDims(r[0]));
  }, [item, dims]);
  const full = (ms: number) => (ms ? new Date(ms).toLocaleString() : "-");
  const rows: [string, string][] = [
    ["Type", `${item.ext.toUpperCase()} ${item.kind === "image" ? "picture" : "video"}`],
    ["Location", parentOf(item.path)],
    ["Dimensions", dims ? `${dims[0]} × ${dims[1]} px (${((dims[0] * dims[1]) / 1e6).toFixed(1)} MP)` : "-"],
    ...(item.kind === "video" && meta?.dur ? [["Length", fmtDur(meta.dur)] as [string, string]] : []),
    ["Size", `${fmtSize(item.size)} (${item.size.toLocaleString()} bytes)`],
    ["Created", full(item.created)],
    ["Modified", full(item.modified)],
  ];
  return (
    <div className="dlg-veil" onMouseDown={onClose}>
      <div className="dlg" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dlg-title">{item.name}</div>
        <table className="props">
          <tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody>
        </table>
        <div className="dlg-btns">
          <button onClick={() => invoke("reveal", { path: item.path })}>Show in Explorer</button>
          <button onClick={() => navigator.clipboard?.writeText(item.path)}>Copy path</button>
          <button className="primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [places, setPlaces] = useState<Place[]>([]);
  const [cwd, setCwd] = useState<string | null>(null);
  const [addr, setAddr] = useState("");
  const [entries, setEntries] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [gen, setGen] = useState(0);
  const [meta, setMeta] = useState<Record<string, Meta>>({});
  const [selPath, setSelPath] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [view, setView] = useState<View>(() => load("view", "thumbs"));
  const [thumb, setThumb] = useState<number>(() => load("thumb", 160));
  const [sortKey, setSortKey] = useState<SortKey>(() => load("sortKey", "name"));
  const [sortDesc, setSortDesc] = useState<boolean>(() => load("sortDesc", false));
  const [picData, setPicData] = useState<boolean>(() => load("picData", false));
  const [fs, setFs] = useState(false);
  const [treeW, setTreeW] = useState<number>(() => load("treeW", 230));
  const [prevW, setPrevW] = useState<number>(() => load("prevW", 520));
  const [sels, setSels] = useState<Set<string>>(new Set());
  const [cutSet, setCutSet] = useState<Set<string>>(new Set());
  const [seed, setSeed] = useState(() => (Math.random() * 2 ** 32) >>> 0);
  const [editItem, setEditItem] = useState<Item | null>(null);
  const [devItem, setDevItem] = useState<Item | null>(null);
  const editStart = useRef<HTMLCanvasElement | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [notice, setNotice] = useState("");
  const [props, setProps] = useState<Item | null>(null);
  const [fsFit, setFsFit] = useState<FitMode>(() => load("fsFit", "fit"));
  const [theme, setTheme] = useState<string>(() => themeId(load("theme", "graphite")));
  const [settings, setSettings] = useState(false);
  const anchor = useRef<string | null>(null);
  const stageKeys = useRef<((e: KeyboardEvent) => boolean) | null>(null);

  const genRef = useRef(0);
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;
  const hist = useRef<{ back: string[]; fwd: string[] }>({ back: [], fwd: [] });
  const filesRef = useRef<HTMLDivElement>(null);
  const placesRef = useRef<Place[]>([]);
  const dropRef = useRef<(paths: string[], pos: { x: number; y: number }) => void>(() => {});
  const sideRef = useRef<(b: number) => void>(() => {});
  const dragOut = useRef<string[] | null>(null);

  useEffect(() => save("view", view), [view]);
  useEffect(() => save("thumb", thumb), [thumb]);
  useEffect(() => save("sortKey", sortKey), [sortKey]);
  useEffect(() => save("sortDesc", sortDesc), [sortDesc]);
  useEffect(() => save("picData", picData), [picData]);
  useEffect(() => save("fsFit", fsFit), [fsFit]);
  useEffect(() => {
    applyTheme(theme);
    save("theme", theme);
  }, [theme]);

  const selectPaths = useCallback((paths: string[], focus?: string) => {
    setSels(new Set(paths));
    const f = focus ?? paths[0] ?? null;
    setSelPath(f);
    anchor.current = f;
  }, []);

  // ---------- folder loading ----------
  const loadDir = useCallback(async (path: string, select?: string | string[]) => {
    const g = ++genRef.current;
    clearVideoQueue();
    setLoading(true);
    setError("");
    try {
      await invoke("set_gen", { g });
      let items: Item[];
      if (path === "") {
        items = placesRef.current
          .filter((p) => p.kind === "drive")
          .map((p) => ({ name: p.name, path: p.path, is_dir: true, size: 0, created: 0, modified: 0, ext: "", kind: "dir" }));
      } else {
        const list = await invoke<Entry[]>("list_dir", { path });
        items = list.map(toItem).filter((x): x is Item => x !== null);
      }
      if (genRef.current !== g) return;
      setGen(g);
      setEntries(items);
      setMeta({});
      selectPaths(select === undefined ? [] : typeof select === "string" ? [select] : select);
      setFilter("");
    } catch (e) {
      if (genRef.current !== g) return;
      setError(String(e));
      setEntries([]);
    } finally {
      if (genRef.current === g) {
        setLoading(false);
        setCwd(path);
        setAddr(path);
        if (path) save("cwd", path);
      }
    }
  }, [selectPaths]);

  const go = useCallback((path: string, select?: string) => {
    const cur = cwdRef.current;
    if (cur !== null && cur !== path) {
      hist.current.back.push(cur);
      hist.current.fwd = [];
    }
    loadDir(path, select);
  }, [loadDir]);

  const openPath = useCallback(async (raw: string) => {
    const p = normPath(raw);
    if (!p || p.toLowerCase() === "this pc") return go("");
    const k = await invoke<string>("path_kind", { path: p });
    if (k === "dir") go(p);
    else if (k === "file") go(parentOf(p), p);
    else setError(`Not found: ${p}`);
  }, [go]);

  const back = () => {
    const h = hist.current;
    const p = h.back.pop();
    if (p === undefined || cwd === null) return;
    h.fwd.push(cwd);
    loadDir(p);
  };
  const fwd = () => {
    const h = hist.current;
    const p = h.fwd.pop();
    if (p === undefined || cwd === null) return;
    h.back.push(cwd);
    loadDir(p);
  };
  const up = () => cwd && go(parentOf(cwd), cwd);
  // mouse side buttons in the browser: back / forward only through the folders opened in the folder tree
  const treeH = useRef<{ list: string[]; i: number }>({ list: [], i: -1 });
  const goTree = (path: string) => {
    const h = treeH.current;
    if (h.i < 0 && cwdRef.current !== null && cwdRef.current !== path) {
      h.list = [cwdRef.current];
      h.i = 0;
    }
    if (h.list[h.i] !== path) {
      h.list = [...h.list.slice(0, h.i + 1), path];
      h.i = h.list.length - 1;
    }
    go(path);
  };
  const treeStep = (d: number) => {
    const h = treeH.current;
    const j = h.i + d;
    if (j < 0 || j >= h.list.length) return;
    h.i = j;
    go(h.list[j]);
  };
  const refresh = () => cwd !== null && loadDir(cwd, [...sels]);

  // startup: command-line file/folder, else last folder, else Pictures
  useEffect(() => {
    (async () => {
      const pl = await invoke<Place[]>("get_places");
      placesRef.current = pl;
      setPlaces(pl);
      const arg = await invoke<string | null>("startup_path");
      const last = load<string>("cwd", "");
      if (arg) return openPath(arg);
      if (last && (await invoke<string>("path_kind", { path: last })) === "dir") return loadDir(last);
      const pics = pl.find((p) => p.name === "Pictures");
      loadDir(pics ? pics.path : "");
    })();
    const un = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "drop" && e.payload.paths.length) dropRef.current(e.payload.paths, e.payload.position);
    });
    // side buttons come from Windows directly (the webview doesn't pass them on)
    const unSide = listen<string>("side-button", (e) => sideRef.current(e.payload === "back" ? 3 : 4));
    const unDrag = listen<boolean>("drag-done", () => {
      dragOut.current = null;
    });
    // another picture double-clicked in Explorer while the app is open
    const unOpen = listen<string>("open-path", (e) => openPath(e.payload));
    return () => {
      un.then((f) => f());
      unOpen.then((f) => f());
      unSide.then((f) => f());
      unDrag.then((f) => f());
    };
  }, [loadDir, openPath]);

  // ---------- meta (dimensions / length) ----------
  const updateMeta = useCallback((path: string, m: Meta) => {
    setMeta((cur) => {
      const o = cur[path];
      if (o && o.w === (m.w ?? o.w) && o.h === (m.h ?? o.h) && o.dur === (m.dur ?? o.dur)) return cur;
      return { ...cur, [path]: { ...o, ...m } };
    });
  }, []);

  const needDims = picData || view === "details" || sortKey === "dims";
  const metaRef = useRef(meta);
  metaRef.current = meta;
  useEffect(() => {
    if (!needDims) return;
    const imgs = entries.filter((e) => e.kind === "image" && !metaRef.current[e.path]?.w);
    if (!imgs.length) return;
    let stop = false;
    (async () => {
      for (let i = 0; i < imgs.length && !stop; i += 100) {
        const chunk = imgs.slice(i, i + 100);
        const r = await invoke<([number, number] | null)[]>("get_dims", { paths: chunk.map((c) => c.path) });
        if (stop) return;
        setMeta((cur) => {
          const n = { ...cur };
          chunk.forEach((c, j) => {
            const d = r[j];
            if (d && !n[c.path]?.w) n[c.path] = { ...n[c.path], w: d[0], h: d[1] };
          });
          return n;
        });
      }
    })();
    return () => {
      stop = true;
    };
  }, [entries, needDims]);

  // ---------- sorting / filtering ----------
  const dimsMeta = sortKey === "dims" ? meta : null;
  const sorted = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = f ? entries.filter((e) => e.name.toLowerCase().includes(f)) : [...entries];
    const area = (e: Item) => (dimsMeta?.[e.path]?.w ?? 0) * (dimsMeta?.[e.path]?.h ?? 0);
    const sign = sortDesc ? -1 : 1;
    return list.sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      let c = 0;
      if (sortKey === "size") c = a.size - b.size;
      else if (sortKey === "modified") c = a.modified - b.modified;
      else if (sortKey === "created") c = a.created - b.created;
      else if (sortKey === "type") c = collator.compare(a.ext, b.ext);
      else if (sortKey === "dims") c = area(a) - area(b);
      else if (sortKey === "shuffle") return shuffleRank(a.path, seed) - shuffleRank(b.path, seed);
      if (c === 0) c = collator.compare(a.name, b.name);
      return c * sign;
    });
  }, [entries, filter, sortKey, sortDesc, dimsMeta, seed]);

  const media = useMemo(() => sorted.filter((i) => i.kind !== "dir"), [sorted]);
  const sel = useMemo(() => sorted.find((i) => i.path === selPath) ?? null, [sorted, selPath]);
  const mediaIdx = sel ? media.indexOf(sel) : -1;

  // ---------- actions ----------
  const setFullscreen = useCallback(async (on: boolean) => {
    setFs(on);
    try {
      await getCurrentWindow().setFullscreen(on);
    } catch {
      /* window stays as is */
    }
  }, []);

  const toggleFs = () => {
    if (fs) return setFullscreen(false);
    if (!sel || sel.kind === "dir") {
      if (!media.length) return;
      selectPaths([media[0].path]);
    }
    setFullscreen(true);
  };

  // d = +-1 wraps around; bigger jumps stop at the ends
  const step = (d: number) => {
    if (!media.length) return;
    const n = media.length;
    const i = mediaIdx < 0 ? 0 : Math.abs(d) === 1 ? (mediaIdx + d + n) % n : Math.max(0, Math.min(n - 1, mediaIdx + d));
    selectPaths([media[i].path]);
  };

  const wheelAt = useRef(0);
  const onStageWheel = (dy: number) => {
    const now = performance.now();
    if (now - wheelAt.current < 120 || Math.abs(dy) < 1) return;
    wheelAt.current = now;
    step(dy > 0 ? 1 : -1);
  };

  const onOpen = useCallback((it: Item) => {
    if (it.kind === "dir") go(it.path);
    else {
      selectPaths([it.path]);
      setFullscreen(true);
    }
  }, [go, setFullscreen, selectPaths]);

  // ---------- selection: click, Ctrl+click, Shift+click ----------
  const sortedRef = useRef<Item[]>([]);
  sortedRef.current = sorted;
  const selsRef = useRef(sels);
  selsRef.current = sels;
  const rangeTo = (path: string, add: boolean) => {
    const list = sortedRef.current;
    const a = list.findIndex((i) => i.path === anchor.current);
    const b = list.findIndex((i) => i.path === path);
    if (a < 0 || b < 0) return new Set([path]);
    const r = new Set(add ? selsRef.current : []);
    for (let k = Math.min(a, b); k <= Math.max(a, b); k++) r.add(list[k].path);
    return r;
  };
  const onPick = useCallback((path: string, e: React.MouseEvent) => {
    if (e.button === 2) {
      if (!selsRef.current.has(path)) selectPaths([path]);
      else setSelPath(path);
      return;
    }
    if (e.button !== 0) return;
    if (e.shiftKey) {
      setSels(rangeTo(path, e.ctrlKey));
      setSelPath(path);
    } else if (e.ctrlKey) {
      const n = new Set(selsRef.current);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      setSels(n);
      setSelPath(path);
      anchor.current = path;
    } else if (selsRef.current.has(path) && selsRef.current.size > 1) {
      // like Explorer: a plain click inside a multi-selection collapses it on release (unless it was dragged)
      setSelPath(path);
      anchor.current = path;
      collapseTo.current = path;
    } else selectPaths([path]);
  }, [selectPaths]);
  const collapseTo = useRef<string | null>(null);
  const onBlank = useCallback(() => selectPaths([]), [selectPaths]);

  // ---------- clipboard (shared with Windows Explorer) ----------
  const plural = (n: number) => `${n} item${n === 1 ? "" : "s"}`;
  // only: these items (preview / fullscreen menu), else the selection
  const copySel = async (cut: boolean, only?: string[]) => {
    const paths = only ?? sorted.filter((i) => sels.has(i.path)).map((i) => i.path);
    if (!paths.length) return;
    try {
      await invoke("clipboard_set", { paths, cut });
      setCutSet(cut ? new Set(paths) : new Set());
      setNotice(`${cut ? "Cut" : "Copied"} ${plural(paths.length)}`);
    } catch (e) {
      setNotice(`Clipboard error: ${e}`);
    }
  };
  const paste = async () => {
    if (!cwd) return setNotice("Open a folder to paste into");
    const c = await invoke<ClipFiles>("clipboard_files");
    if (!c.paths.length) return setNotice("No files on the clipboard");
    const dest = cwd;
    setNotice(`${c.cut ? "Moving" : "Copying"} ${plural(c.paths.length)}…`);
    try {
      const made = await invoke<string[]>("paste_files", { dest, paths: c.paths, mv: c.cut });
      if (c.cut) setCutSet(new Set());
      setNotice(`${c.cut ? "Moved" : "Copied"} ${plural(made.length)}`);
      if (cwdRef.current === dest) loadDir(dest, made);
    } catch (e) {
      setNotice(String(e));
      if (cwdRef.current === dest) loadDir(dest);
    }
  };

  // Delete key: to the Recycle Bin (like Explorer), then select the next item
  const deleting = useRef(false);
  const del = async () => {
    const targets = fs ? (sel && sel.kind !== "dir" ? [sel] : []) : sorted.filter((i) => sels.has(i.path));
    if (!targets.length || deleting.current) return;
    deleting.current = true;
    const list = fs ? media : sorted;
    const gone = new Set(targets.map((t) => t.path));
    const last = Math.max(...targets.map((t) => list.indexOf(t)));
    const next = list.slice(last + 1).find((i) => !gone.has(i.path)) ?? [...list.slice(0, last)].reverse().find((i) => !gone.has(i.path));
    try {
      const done = new Set(await invoke<string[]>("recycle", { paths: [...gone] }));
      if (!done.size) return setNotice("Nothing deleted");
      setEntries((cur) => cur.filter((i) => !done.has(i.path)));
      setCutSet((cur) => new Set([...cur].filter((x) => !done.has(x))));
      const keep = targets.filter((t) => !done.has(t.path)).map((t) => t.path);
      if (keep.length) selectPaths(keep);
      else if (next) selectPaths([next.path]);
      else {
        selectPaths([]);
        if (fs) setFullscreen(false);
      }
      setNotice(`Moved ${plural(done.size)} to the Recycle Bin` + (keep.length ? ` (${keep.length} could not be deleted)` : ""));
    } catch (e) {
      setNotice(String(e));
    } finally {
      deleting.current = false;
    }
  };

  // drag files: press on an item and move 6 px -> real Windows drag (other apps, Explorer, or our own folders)
  const press = useRef<{ x: number; y: number; path: string } | null>(null);
  const onFilesMouseDown = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-path]");
    press.current = e.button === 0 && el ? { x: e.clientX, y: e.clientY, path: el.dataset.path! } : null;
  };
  const onFilesMouseMove = async (e: React.MouseEvent) => {
    const pr = press.current;
    if (!pr || !(e.buttons & 1) || Math.hypot(e.clientX - pr.x, e.clientY - pr.y) < 6) return;
    press.current = null;
    collapseTo.current = null;
    const list = sortedRef.current;
    const paths = selsRef.current.has(pr.path) ? list.filter((i) => selsRef.current.has(i.path)).map((i) => i.path) : [pr.path];
    dragOut.current = paths;
    try {
      await invoke("start_drag", { paths, icon: await dragIcon(paths.length) });
    } catch (err) {
      dragOut.current = null;
      setNotice(`Drag failed: ${err}`);
    }
  };

  const folderAt = (x: number, y: number): string | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const tn = el?.closest<HTMLElement>("[data-dir]");
    if (tn?.dataset.dir) return tn.dataset.dir;
    const fi = el?.closest<HTMLElement>("[data-path]");
    const it = fi && sortedRef.current.find((i) => i.path === fi.dataset.path);
    return it && it.kind === "dir" ? it.path : null;
  };
  const same = (a: string, b: string) => normPath(a).toLowerCase() === normPath(b).toLowerCase();
  dropRef.current = async (paths, pos) => {
    const dpr = window.devicePixelRatio || 1;
    // the editor is open: it asks whether to add the picture as a layer
    if (editItem) {
      window.dispatchEvent(new CustomEvent("pv-editor-drop", { detail: { paths, x: pos.x / dpr, y: pos.y / dpr } }));
      return;
    }
    if (devItem) return;
    const internal = dragOut.current !== null;
    const dest = folderAt(pos.x / dpr, pos.y / dpr);
    if (!dest) {
      if (!internal) openPath(paths[0]);
      return;
    }
    const todo = paths.filter((p) => !same(p, dest) && !same(parentOf(p), dest));
    if (!todo.length) return;
    // our own files: move (Ctrl = copy); files from other apps: copy
    const mv = internal && !(await invoke<boolean>("ctrl_down"));
    setNotice(`${mv ? "Moving" : "Copying"} ${plural(todo.length)}…`);
    let made: string[] = [];
    try {
      made = await invoke<string[]>("paste_files", { dest, paths: todo, mv });
      setNotice(`${mv ? "Moved" : "Copied"} ${plural(made.length)} to ${dest}`);
    } catch (err) {
      setNotice(String(err));
    }
    const cur = cwdRef.current;
    if (cur !== null) loadDir(cur, same(cur, dest) ? made : []);
  };

  const shuffle = () => {
    setSeed((Math.random() * 2 ** 32) >>> 0);
    setSortKey("shuffle");
  };
  const edit = (it: Item | null) => {
    if (it?.kind !== "image") return;
    editStart.current = null;
    if (isRaw(it)) setDevItem(it);
    else setEditItem(it);
  };

  const openMenu = useCallback(async (path: string | null, e: React.MouseEvent) => {
    const it = path ? sortedRef.current.find((i) => i.path === path) ?? null : null;
    const pos = { x: e.clientX, y: e.clientY };
    let canPaste = false;
    try {
      canPaste = (await invoke<ClipFiles>("clipboard_files")).paths.length > 0;
    } catch {
      /* no clipboard */
    }
    setMenu({ ...pos, item: it, canPaste });
  }, []);

  // right-click on the preview / fullscreen picture
  const openStageMenu = (e: React.MouseEvent) => {
    if (!sel || sel.kind === "dir") return;
    setMenu({ x: e.clientX, y: e.clientY, item: sel, canPaste: false, stage: true });
  };

  const onSort = useCallback((k: SortKey) => {
    setSortKey((cur) => {
      if (cur === k) setSortDesc((d) => !d);
      else setSortDesc(false);
      return k;
    });
  }, []);

  // grid columns, for ↑/↓
  const columns = () => {
    const cells = filesRef.current?.querySelectorAll<HTMLElement>("[data-path]");
    if (!cells || cells.length < 2) return 1;
    const top = cells[0].offsetTop;
    let n = 1;
    while (n < cells.length && cells[n].offsetTop === top) n++;
    return n;
  };

  const moveSel = (d: number, extend = false) => {
    if (!sorted.length) return;
    const i = sel ? sorted.indexOf(sel) : -1;
    const j = i < 0 ? 0 : Math.max(0, Math.min(sorted.length - 1, i + d));
    if (extend && anchor.current) {
      setSels(rangeTo(sorted[j].path, false));
      setSelPath(sorted[j].path);
    } else selectPaths([sorted[j].path]);
  };

  // ---------- keyboard ----------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented || editItem || devItem) return;
    if (settings) {
      if (e.key === "Escape") setSettings(false);
      return;
    }
    if (props) {
      if (e.key === "Escape" || e.key === "Enter") setProps(null);
      e.preventDefault();
      return;
    }
    const t = e.target as HTMLElement;
    if (t.tagName === "SELECT" || t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && (t as HTMLInputElement).type === "text")) return;
    if (menu) {
      if (e.key === "Escape") setMenu(null);
      return;
    }
    if (fs) {
      if (stageKeys.current?.(e)) {
        e.preventDefault();
        return;
      }
      if (e.key === "Escape" || e.key === "F11") setFullscreen(false);
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "PageDown") step(10);
      else if (e.key === "PageUp") step(-10);
      else if (e.key === "Home" && media.length) selectPaths([media[0].path]);
      else if (e.key === "End" && media.length) selectPaths([media[media.length - 1].path]);
      else if (e.key === "Delete") del();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && sel) copySel(false, [sel.path]);
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x" && sel) copySel(true, [sel.path]);
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") edit(sel);
      else if (e.altKey && e.key === "Enter" && sel) setProps(sel);
      else if (e.key === "BrowserBack") step(-1);
      else if (e.key === "BrowserForward") step(1);
      else return;
      e.preventDefault();
      return;
    }
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (ctrl && k === "c") copySel(false);
    else if (ctrl && k === "x") copySel(true);
    else if (ctrl && k === "v") paste();
    else if (ctrl && k === "a") {
      setSels(new Set(sorted.map((i) => i.path)));
      anchor.current = sorted[0]?.path ?? null;
    } else if (ctrl && k === "e") edit(sel);
    else if (e.altKey && e.key === "ArrowLeft") back();
    else if (e.altKey && e.key === "ArrowRight") fwd();
    else if (e.altKey && e.key === "ArrowUp") up();
    else if (e.key === "ArrowRight") moveSel(1, e.shiftKey);
    else if (e.key === "ArrowLeft") moveSel(-1, e.shiftKey);
    else if (e.key === "ArrowDown") moveSel(view === "details" ? 1 : columns(), e.shiftKey);
    else if (e.key === "ArrowUp") moveSel(view === "details" ? -1 : -columns(), e.shiftKey);
    else if (e.key === "Home") moveSel(-1e9, e.shiftKey);
    else if (e.key === "End") moveSel(1e9, e.shiftKey);
    else if (e.altKey && e.key === "Enter" && sel && sel.kind !== "dir") setProps(sel);
    else if (e.key === "Enter" && sel) onOpen(sel);
    else if (e.key === "Backspace") up();
    else if (e.key === "F11") toggleFs();
    else if (e.key === "F5") refresh();
    else if (e.key === "Delete") del();
    else if (e.key === "BrowserBack") back();
    else if (e.key === "BrowserForward") fwd();
    else return;
    e.preventDefault();
  };
  // mouse side buttons: back / forward (fullscreen: previous / next picture)
  const sideAt = useRef(0);
  sideRef.current = (b: number) => {
    const now = performance.now();
    if (now - sideAt.current < 250) return; // the same click can arrive twice (Windows + page)
    sideAt.current = now;
    if (editItem || devItem || menu || props || settings) return;
    if (fs) step(b === 3 ? -1 : 1);
    else treeStep(b === 3 ? -1 : 1);
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    // buttons 3/4 = side buttons; the webview would otherwise try a page history step
    const side = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.type === "mouseup") sideRef.current(e.button);
    };
    // clicked buttons/sliders must not keep focus (Space/arrows belong to the viewer); text boxes keep it
    const blur = () => {
      const a = document.activeElement as HTMLElement | null;
      const typing = a && (a.tagName === "TEXTAREA" || a.tagName === "SELECT" || (a.tagName === "INPUT" && ["text", "color", "number"].includes((a as HTMLInputElement).type)));
      if (a && a !== document.body && !typing) a.blur();
      // a plain click inside a multi-selection that was not dragged: keep just that item
      if (collapseTo.current) {
        selectPaths([collapseTo.current]);
        collapseTo.current = null;
      }
    };
    // no browser menu, except in text fields
    const ctx = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!(t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && (t as HTMLInputElement).type === "text"))) e.preventDefault();
    };
    window.addEventListener("keydown", h);
    window.addEventListener("mousedown", side);
    window.addEventListener("mouseup", side);
    window.addEventListener("auxclick", side);
    window.addEventListener("mouseup", blur);
    window.addEventListener("contextmenu", ctx);
    return () => {
      window.removeEventListener("keydown", h);
      window.removeEventListener("mousedown", side);
      window.removeEventListener("mouseup", side);
      window.removeEventListener("auxclick", side);
      window.removeEventListener("mouseup", blur);
      window.removeEventListener("contextmenu", ctx);
    };
  }, []);

  // Shift + mouse wheel over the file list = thumbnail size
  const thumbRef = useRef(thumb);
  thumbRef.current = thumb;
  const viewRef = useRef(view);
  viewRef.current = view;
  const paneFiles = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = paneFiles.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.shiftKey || viewRef.current !== "thumbs") return;
      e.preventDefault();
      const d = e.deltaY || e.deltaX;
      if (!d) return;
      const t = thumbRef.current;
      const r8 = (v: number) => Math.round(v / 8) * 8;
      const n = d < 0 ? Math.max(t + 8, r8(t * 1.12)) : Math.min(t - 8, r8(t / 1.12));
      setThumb(Math.max(64, Math.min(800, n)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  // ---------- render ----------
  const px = bucket(view === "thumbs" ? thumb * (window.devicePixelRatio || 1) : 128);
  const nPics = media.filter((m) => m.kind === "image").length;
  const nVids = media.length - nPics;

  return (
    <div className="app">
      <div className="ribbon">
        <div className="navrow">
          <button className="nb" title="Back (Alt+←)" onClick={back}><IBack /></button>
          <button className="nb" title="Forward (Alt+→)" onClick={fwd}><IFwd /></button>
          <button className="nb" title="Up (Backspace)" onClick={up} disabled={!cwd}><IUp /></button>
          <button className="nb" title="Refresh (F5)" onClick={refresh}><IRefresh /></button>
          <input className="addr" value={addr === "" && cwd === "" ? "This PC" : addr} spellCheck={false}
            onChange={(e) => setAddr(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                openPath(addr);
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                setAddr(cwd ?? "");
                e.currentTarget.blur();
              }
            }} />
          <input className="filter" placeholder="Filter by name" value={filter} spellCheck={false}
            onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (setFilter(""), e.currentTarget.blur())} />
        </div>
        <div className="groups">
          <div className="group">
            <div className="gbody">
              <select value={view} onChange={(e) => { setView(e.target.value as View); e.currentTarget.blur(); }}
                title="Thumbnail size: Shift + mouse wheel over the files">
                <option value="thumbs">Thumbnails</option>
                <option value="list">List</option>
                <option value="details">Details</option>
              </select>
              <input type="range" className="size" min={64} max={800} step={8} value={thumb} disabled={view !== "thumbs"}
                onChange={(e) => setThumb(+e.target.value)} title="Thumbnail size (Shift + mouse wheel)" />
              <span className="sizev">{thumb}px</span>
            </div>
            <div className="glabel">Layout</div>
          </div>
          <div className="group">
            <div className="gbody">
              <select value={sortKey} onChange={(e) => {
                const k = e.target.value as SortKey;
                if (k === "shuffle") shuffle();
                else setSortKey(k);
                e.currentTarget.blur();
              }}>
                {SORTS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
              </select>
              <button className="rb" title={sortDesc ? "Descending" : "Ascending"} onClick={() => setSortDesc(!sortDesc)}
                disabled={sortKey === "shuffle"}>
                {sortDesc ? <ISortDesc /> : <ISortAsc />}
                <span>{sortDesc ? "Desc" : "Asc"}</span>
              </button>
              <button className={"rb" + (sortKey === "shuffle" ? " active" : "")} onClick={shuffle} title="Random order (click again to reshuffle)">
                <IShuffle /><span>Shuffle</span>
              </button>
            </div>
            <div className="glabel">Sort by</div>
          </div>
          <div className="group">
            <div className="gbody">
              <button className={"rb picdata " + (picData ? "on" : "off")} onClick={() => setPicData(!picData)}
                title="Show picture properties on every picture">
                <IInfo /><span>pic data</span>
              </button>
            </div>
            <div className="glabel">Show</div>
          </div>
          <div className="group">
            <div className="gbody">
              <button className="rb" onClick={toggleFs} disabled={!media.length} title="Fullscreen (F11 / double-click)">
                <IFull /><span>Fullscreen</span>
              </button>
              <button className="rb" onClick={() => edit(sel)} disabled={sel?.kind !== "image"} title="Edit the selected picture (Ctrl+E)">
                <IEdit /><span>Edit</span>
              </button>
            </div>
            <div className="glabel">View</div>
          </div>
          <div className="group">
            <div className="gbody">
              <button className="rb" onClick={() => setSettings(true)} title="Settings: app theme">
                <ISettings /><span>Settings</span>
              </button>
            </div>
            <div className="glabel">App</div>
          </div>
        </div>
      </div>

      <div className="main">
        <div className="pane-tree" style={{ width: treeW }}>
          <Tree places={places} cwd={cwd ?? ""} onOpen={goTree} />
        </div>
        <Splitter onDrag={(dx, done) => {
          const w = Math.max(140, Math.min(600, load<number>("treeW", 230) + dx));
          setTreeW(w);
          if (done) save("treeW", w);
        }} />
        <div className="pane-files" ref={paneFiles} onMouseDownCapture={onFilesMouseDown} onMouseMove={onFilesMouseMove}>
          {error && <div className="error">{error}</div>}
          <FileView items={sorted} meta={meta} view={view} thumb={thumb} gen={gen} picData={picData} selPath={selPath}
            sels={sels} cut={cutSet} onBlank={onBlank} onContext={openMenu}
            sortKey={sortKey} sortDesc={sortDesc} onSort={onSort} onSelect={onPick} onOpen={onOpen} onMeta={updateMeta}
            scrollRef={filesRef} empty={loading ? "Loading…" : filter ? "No matches" : "No pictures or videos here"} />
        </div>
        <Splitter onDrag={(dx, done) => {
          const max = window.innerWidth - treeW - 220;
          const w = Math.max(220, Math.min(max, load<number>("prevW", 520) - dx));
          setPrevW(w);
          if (done) save("prevW", w);
        }} />
        <div className="pane-preview" style={{ width: prevW }}>
          <Stage item={sel} meta={sel ? meta[sel.path] : undefined} picData={picData} fs={fs} index={mediaIdx} total={media.length}
            px={px} gen={gen} onPrev={() => step(-1)} onNext={() => step(1)} onToggleFs={toggleFs} onMeta={updateMeta}
            onWheel={onStageWheel} keysRef={stageKeys} onContext={openStageMenu} notice={notice} fit={fsFit} />
        </div>
      </div>

      <div className="status">
        <span>{loading ? "Loading…" : `${sorted.length} items`}{sels.size > 1 ? ` · ${sels.size} selected` : ""}</span>
        <span>{nPics} pictures · {nVids} videos · {sorted.length - media.length} folders</span>
        {sel && sel.kind !== "dir" && <span className="status-sel">{sel.name} — {infoShort(sel, meta[sel.path])}</span>}
        {sel && sel.kind === "dir" && <span className="status-sel">{sel.name}</span>}
        {notice && <span className="status-notice">{notice}</span>}
        <span className="status-r">{media.length ? fmtSize(media.reduce((s, m) => s + m.size, 0)) : ""}</span>
        <span className="status-app">{APP_LABEL}</span>
      </div>

      {menu && (
        <div className="menu-veil" onMouseDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}>
          <div className="menu" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - 330) }}
            onMouseDown={(e) => e.stopPropagation()} onClick={() => setMenu(null)}>
            {menu.stage && menu.item && <>
              <button onClick={() => copySel(false, [menu.item!.path])}>Copy<kbd>Ctrl+C</kbd></button>
              <button onClick={() => copySel(true, [menu.item!.path])}>Move (cut)<kbd>Ctrl+X</kbd></button>
              <button onClick={() => edit(menu.item)} disabled={menu.item.kind !== "image"}>Edit<kbd>Ctrl+E</kbd></button>
              <hr />
              <button onClick={() => setProps(menu.item)}>{menu.item.kind === "image" ? "Image" : "Video"} properties<kbd>Alt+Enter</kbd></button>
              {fs && menu.item.kind === "image" && <>
                <hr />
                <div className="menu-label">Default display size</div>
                {FITS.map(([k, label]) => (
                  <button key={k} className={fsFit === k ? "checked" : ""} onClick={() => setFsFit(k)}>
                    <span className="mcheck">{fsFit === k ? "✓" : ""}</span>{label}
                  </button>
                ))}
              </>}
            </>}
            {!menu.stage && <>
            {menu.item?.kind === "dir" && <button onClick={() => go(menu.item!.path)}>Open</button>}
            {menu.item && menu.item.kind !== "dir" && <button onClick={() => onOpen(menu.item!)}>View fullscreen</button>}
            {menu.item?.kind === "image" && <button onClick={() => edit(menu.item)}>Edit<kbd>Ctrl+E</kbd></button>}
            {menu.item && <hr />}
            {menu.item && <button onClick={() => copySel(true)}>Cut<kbd>Ctrl+X</kbd></button>}
            {menu.item && <button onClick={() => copySel(false)}>Copy<kbd>Ctrl+C</kbd></button>}
            {menu.item && <button onClick={del}>Delete<kbd>Del</kbd></button>}
            <button onClick={paste} disabled={!menu.canPaste || !cwd}>Paste<kbd>Ctrl+V</kbd></button>
            <hr />
            <button onClick={shuffle}>Shuffle</button>
            {menu.item && <button onClick={() => invoke("reveal", { path: menu.item!.path })}>Show in Explorer</button>}
            {menu.item && menu.item.kind !== "dir" && <button onClick={() => setProps(menu.item)}>Properties<kbd>Alt+Enter</kbd></button>}
            <button onClick={refresh}>Refresh<kbd>F5</kbd></button>
            </>}
          </div>
        </div>
      )}

      {settings && (
        <div className="dlg-veil" onMouseDown={() => setSettings(false)}>
          <div className="dlg settings" onMouseDown={(e) => e.stopPropagation()}>
            <div className="dlg-title">Settings</div>
            <div className="set-label">Theme</div>
            <div className="themes">
              {THEMES.map((t) => (
                <button key={t.id} className={"theme-card" + (theme === t.id ? " on" : "")} onClick={() => setTheme(t.id)}>
                  <span className="theme-name">{t.name}</span>
                  <span className="theme-note">{t.note}</span>
                </button>
              ))}
            </div>
            <div className="dlg-btns">
              <button className="primary" onClick={() => setSettings(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {props && <PropsDialog item={props} meta={meta[props.path]} onClose={() => setProps(null)} />}

      {devItem && (
        <RawDevelop key={devItem.path} item={devItem} onClose={() => setDevItem(null)}
          onSaved={(p) => cwdRef.current !== null && loadDir(cwdRef.current, [p])}
          onEdit={(c) => {
            editStart.current = c;
            setEditItem(devItem);
            setDevItem(null);
          }} />
      )}

      {editItem && (
        <Editor key={editItem.path} item={editItem} initial={editStart.current} onClose={() => setEditItem(null)}
          places={places} gen={gen}
          onOpenOther={(it) => {
            editStart.current = null;
            setEditItem(null);
            if (isRaw(it)) setDevItem(it);
            else setTimeout(() => setEditItem(it), 0);
          }}
          onSaved={(p) => cwdRef.current !== null && loadDir(cwdRef.current, p)} />
      )}
    </div>
  );
}
