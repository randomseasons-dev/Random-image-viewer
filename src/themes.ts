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

// soft, muted colours: every part a related shade, nothing loud
const LIST: (Theme & { note: string })[] = [
  {
    id: "graphite", name: "Graphite", note: "Soft charcoal, quiet blue",
    ribbon: "#26282c", tree: "#222427", bg: "#1c1d20", preview: "#131416",
    status: "#2a2c31", statusText: "#b4b8be", accent: "#7f9bbd", text: "#e3e4e6", muted: "#9a9ea5", line: "#35383d",
    btn: "#2f3237", btnHover: "#393c42", menu: "#2a2c31", notice: "#c9d3a6",
  },
  {
    id: "linen", name: "Linen", light: true, note: "Warm paper, clay accents",
    ribbon: "#ebe5da", tree: "#f2ede5", bg: "#f8f5f0", preview: "#2d2a26",
    status: "#ddd4c6", statusText: "#4d463d", accent: "#a87c5f", text: "#2f2a25", muted: "#7c7266", line: "#ddd5c9",
    btn: "#fbf9f5", btnHover: "#efe8dd", menu: "#fbf9f5", notice: "#6d5a3f",
  },
  {
    id: "mist", name: "Mist", light: true, note: "Pale grey-green, calm",
    ribbon: "#e2e7e3", tree: "#ebefec", bg: "#f5f7f5", preview: "#272b29",
    status: "#d3dbd5", statusText: "#3f4b44", accent: "#6a8b7a", text: "#26302b", muted: "#6e7b74", line: "#d2dad5",
    btn: "#fafbfa", btnHover: "#e6ebe8", menu: "#fafbfa", notice: "#4f6a5b",
  },
  {
    id: "sage", name: "Sage", note: "Deep olive greens",
    ribbon: "#2c322c", tree: "#272c27", bg: "#202420", preview: "#151815",
    status: "#333a33", statusText: "#c3ccbf", accent: "#93ab8d", text: "#e2e6dd", muted: "#9aa596", line: "#3b433b",
    btn: "#353d35", btnHover: "#3f483f", menu: "#2c322c", notice: "#d8c99b",
  },
  {
    id: "clay", name: "Clay", note: "Terracotta and warm brown",
    ribbon: "#352b26", tree: "#2f2622", bg: "#27201d", preview: "#191412",
    status: "#3f322c", statusText: "#dccabd", accent: "#c48e70", text: "#eee3d9", muted: "#ad998b", line: "#463832",
    btn: "#41342e", btnHover: "#4c3d36", menu: "#352b26", notice: "#c6d1a0",
  },
  {
    id: "slate", name: "Slate", note: "Blue-grey stone",
    ribbon: "#283039", tree: "#242b33", bg: "#1e232a", preview: "#14171c",
    status: "#2f3843", statusText: "#bfc8d3", accent: "#8ea7c3", text: "#dfe4ea", muted: "#96a0ac", line: "#37404b",
    btn: "#323b46", btnHover: "#3c4652", menu: "#283039", notice: "#c9d3a6",
  },
  {
    id: "dusk", name: "Dusk", note: "Muted plum evening",
    ribbon: "#2f2a35", tree: "#2a2530", bg: "#231f28", preview: "#17141b",
    status: "#372f3f", statusText: "#d2c8db", accent: "#ab95ba", text: "#e8e2ec", muted: "#a499ac", line: "#3f3747",
    btn: "#3a3341", btnHover: "#453d4d", menu: "#2f2a35", notice: "#e0c9a3",
  },
  {
    id: "coffee", name: "Coffee", note: "Dark roast with cream",
    ribbon: "#2f2822", tree: "#2a241f", bg: "#221d19", preview: "#161310",
    status: "#3a312a", statusText: "#dccfbf", accent: "#c4a47e", text: "#ede4d8", muted: "#ab9e8e", line: "#433a32",
    btn: "#3b332c", btnHover: "#463d35", menu: "#2f2822", notice: "#b9d0a4",
  },
  {
    id: "oat", name: "Oat", light: true, note: "Soft beige and moss",
    ribbon: "#e5dfd1", tree: "#ece7dc", bg: "#f4f1ea", preview: "#2b2925",
    status: "#d6cfbd", statusText: "#4a4537", accent: "#7f8a5e", text: "#2c2a22", muted: "#777162", line: "#d8d1c2",
    btn: "#f9f7f2", btnHover: "#ebe5d8", menu: "#f9f7f2", notice: "#5f6a3f",
  },
];

// older theme names -> the closest new one
const OLD: Record<string, string> = {
  daylight: "linen", midnight: "slate", forest: "sage", sunset: "clay", arctic: "mist", grape: "dusk", ocean: "slate", espresso: "coffee",
};
export const themeId = (id: string) => (LIST.some((t) => t.id === id) ? id : OLD[id] ?? "graphite");

export const THEMES = LIST.map((t) => ({ id: t.id, name: t.name, note: t.note }));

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
    "--on-accent": t.light ? "#ffffff" : "#16181b",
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
