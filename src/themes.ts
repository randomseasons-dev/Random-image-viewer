// App colour themes: every part of the window gets its own colour (ribbon, folder tree, files,
// preview, status bar, accent), so a theme is never one flat tone.

type Theme = {
  id: string;
  name: string;
  light?: boolean;
  ribbon: string;
  tree: string;
  bg: string; // file list
  preview: string;
  status: string;
  statusText: string;
  accent: string;
  text: string;
  muted: string;
  line: string;
  btn: string; // buttons / dropdowns
  btnHover: string;
  menu: string;
  notice: string;
};

const LIST: Theme[] = [
  {
    id: "graphite", name: "Graphite", ribbon: "#1f2227", tree: "#1c1f24", bg: "#17191d", preview: "#0f1012",
    status: "#1f2227", statusText: "#959ca7", accent: "#3d8bfd", text: "#e4e7eb", muted: "#959ca7", line: "#343941",
    btn: "#272b31", btnHover: "#323740", menu: "#262a30", notice: "#9be3b8",
  },
  {
    id: "daylight", name: "Daylight", light: true, ribbon: "#e6eef9", tree: "#f6f3ec", bg: "#ffffff", preview: "#2b2f36",
    status: "#2f6fdb", statusText: "#e8f0ff", accent: "#2f6fdb", text: "#1d2329", muted: "#66707c", line: "#d3d9e1",
    btn: "#ffffff", btnHover: "#e9eef5", menu: "#ffffff", notice: "#ffffff",
  },
  {
    id: "midnight", name: "Midnight", ribbon: "#151d3a", tree: "#10162d", bg: "#0b1022", preview: "#05070f",
    status: "#222d63", statusText: "#c3ccf5", accent: "#6c8cff", text: "#dfe6ff", muted: "#8a95c0", line: "#263056",
    btn: "#1d2648", btnHover: "#28335e", menu: "#18203f", notice: "#a6f0c6",
  },
  {
    id: "forest", name: "Forest", ribbon: "#1e3126", tree: "#2a3322", bg: "#151c17", preview: "#0b0f0c",
    status: "#3b5b2e", statusText: "#e4f0d8", accent: "#5cbf7f", text: "#e3eee5", muted: "#97ad9c", line: "#34473a",
    btn: "#283a2e", btnHover: "#33493a", menu: "#22302a", notice: "#e8f59a",
  },
  {
    id: "sunset", name: "Sunset", ribbon: "#3b1f2d", tree: "#2c1a24", bg: "#1f1418", preview: "#120b0e",
    status: "#c2563a", statusText: "#fff1ea", accent: "#ff7a45", text: "#f6e8e2", muted: "#bb998f", line: "#4b2d38",
    btn: "#45262f", btnHover: "#55303b", menu: "#341f27", notice: "#ffe08a",
  },
  {
    id: "arctic", name: "Arctic", light: true, ribbon: "#d9eff6", tree: "#eef7fa", bg: "#f9fcfd", preview: "#1d2a30",
    status: "#0e7c9c", statusText: "#e3f6fb", accent: "#0e8fb3", text: "#13303a", muted: "#5e7a84", line: "#c6dce3",
    btn: "#ffffff", btnHover: "#e3f1f5", menu: "#ffffff", notice: "#ffffff",
  },
  {
    id: "grape", name: "Grape", ribbon: "#2b1f40", tree: "#221933", bg: "#19131f", preview: "#0d0912",
    status: "#4a2d6e", statusText: "#eadcff", accent: "#b17cff", text: "#ece4f7", muted: "#a493bd", line: "#3d2f55",
    btn: "#33264a", btnHover: "#40305c", menu: "#2a1f3b", notice: "#ffb3e1",
  },
  {
    id: "ocean", name: "Ocean", ribbon: "#0f3340", tree: "#123a40", bg: "#0c1f26", preview: "#051014",
    status: "#13606f", statusText: "#d9f7f4", accent: "#2ec4b6", text: "#dcf3f2", muted: "#86aab0", line: "#1f4752",
    btn: "#18414d", btnHover: "#1f505e", menu: "#123540", notice: "#ffd27a",
  },
  {
    id: "espresso", name: "Espresso", ribbon: "#3a2a1f", tree: "#2e231b", bg: "#1d1814", preview: "#0f0c0a",
    status: "#6b4a2b", statusText: "#f5e6d3", accent: "#e0a04a", text: "#f1e7dc", muted: "#b39f8a", line: "#4a3a2d",
    btn: "#3f3025", btnHover: "#4d3b2d", menu: "#33271f", notice: "#bfe6a0",
  },
];

export const THEMES = LIST.map((t) => ({ id: t.id, name: t.name, swatch: [t.ribbon, t.tree, t.bg, t.status, t.accent] }));

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

export function applyTheme(id: string) {
  const t = LIST.find((x) => x.id === id) ?? LIST[0];
  const v: Record<string, string> = {
    "--ribbon": t.ribbon,
    "--tree": t.tree,
    "--panel": t.ribbon,
    "--panel2": t.btn,
    "--bg": t.bg,
    "--preview": t.preview,
    "--status": t.status,
    "--status-text": t.statusText,
    "--accent": t.accent,
    "--text": t.text,
    "--muted": t.muted,
    "--line": t.line,
    "--btn-hover": t.btnHover,
    "--menu": t.menu,
    "--notice": t.notice,
    "--sel": rgba(t.accent, t.light ? 0.18 : 0.24),
    "--sel-line": rgba(t.accent, 0.75),
    "--hover": t.light ? "rgba(0, 0, 0, 0.05)" : "rgba(255, 255, 255, 0.06)",
    "--scroll": t.light ? "#b9c2cc" : rgba(t.text, 0.22),
  };
  const r = document.documentElement.style;
  for (const k in v) r.setProperty(k, v[k]);
  r.setProperty("color-scheme", t.light ? "light" : "dark");
  document.documentElement.dataset.theme = t.id;
}
