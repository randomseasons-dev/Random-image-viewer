// Advanced colour tools of the editor's Color adjust: Curves, Levels, Color mixer, Color balance.
// They come on top of the simple sliders and never repeat them.

export type CurvePts = [number, number][]; // x, y in 0..255, sorted by x, ends at x = 0 and x = 255
export type Channel = "rgb" | "r" | "g" | "b";
export type Adv = {
  curve: Record<Channel, CurvePts>;
  levels: { inB: number; gamma: number; inW: number; outB: number; outW: number };
  mixer: { h: number[]; s: number[]; l: number[] }; // 8 colours, -100..100
  balance: { sh: number[]; mid: number[]; hi: number[] }; // cyan-red, magenta-green, yellow-blue, -100..100
};

export const MIX_COLORS: [string, string][] = [
  ["Red", "#d9534f"], ["Orange", "#e8913a"], ["Yellow", "#e5c84a"], ["Green", "#5fae5a"],
  ["Aqua", "#4fb6b4"], ["Blue", "#4f7fd0"], ["Purple", "#8a62c9"], ["Magenta", "#c75aa8"],
];
const MIX_HUES = [0, 30, 60, 120, 180, 240, 270, 300];

const line = (): CurvePts => [[0, 0], [255, 255]];
export const ADV_ZERO: Adv = {
  curve: { rgb: line(), r: line(), g: line(), b: line() },
  levels: { inB: 0, gamma: 1, inW: 255, outB: 0, outW: 255 },
  mixer: { h: Array(8).fill(0), s: Array(8).fill(0), l: Array(8).fill(0) },
  balance: { sh: [0, 0, 0], mid: [0, 0, 0], hi: [0, 0, 0] },
};
export const freshAdv = (): Adv => JSON.parse(JSON.stringify(ADV_ZERO));

const isLine = (c: CurvePts) => c.length === 2 && c[0][0] === 0 && c[0][1] === 0 && c[1][0] === 255 && c[1][1] === 255;
export const curvesOn = (a: Adv) => !(["rgb", "r", "g", "b"] as Channel[]).every((k) => isLine(a.curve[k]));
export const levelsOn = (a: Adv) => {
  const l = a.levels;
  return l.inB !== 0 || l.inW !== 255 || l.gamma !== 1 || l.outB !== 0 || l.outW !== 255;
};
export const mixerOn = (a: Adv) => [...a.mixer.h, ...a.mixer.s, ...a.mixer.l].some((v) => v !== 0);
export const balanceOn = (a: Adv) => [...a.balance.sh, ...a.balance.mid, ...a.balance.hi].some((v) => v !== 0);
export const advActive = (a: Adv) => curvesOn(a) || levelsOn(a) || mixerOn(a) || balanceOn(a);

/** Smooth curve through the points (monotone cubic, no overshoot) as a 256-entry table */
export function curveLut(pts: CurvePts): Float32Array {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  const n = p.length;
  const out = new Float32Array(256);
  const d: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  let k = 0;
  for (let x = 0; x < 256; x++) {
    if (x <= p[0][0]) {
      out[x] = p[0][1];
      continue;
    }
    if (x >= p[n - 1][0]) {
      out[x] = p[n - 1][1];
      continue;
    }
    while (k < n - 2 && x > p[k + 1][0]) k++;
    const h = p[k + 1][0] - p[k][0];
    const t = (x - p[k][0]) / h;
    const t2 = t * t, t3 = t2 * t;
    out[x] =
      (2 * t3 - 3 * t2 + 1) * p[k][1] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * p[k + 1][1] + (t3 - t2) * h * m[k + 1];
  }
  for (let x = 0; x < 256; x++) out[x] = Math.max(0, Math.min(255, out[x]));
  return out;
}

export type Prep = { lut: Uint8Array[] | null; mix: Adv["mixer"] | null; bal: Adv["balance"] | null };

export function prepAdv(a: Adv): Prep | null {
  if (!advActive(a)) return null;
  let lut: Uint8Array[] | null = null;
  if (curvesOn(a) || levelsOn(a)) {
    const L = a.levels;
    const base = curveLut(a.curve.rgb);
    lut = (["r", "g", "b"] as Channel[]).map((c) => {
      const ch = curveLut(a.curve[c]);
      const t = new Uint8Array(256);
      for (let v = 0; v < 256; v++) {
        let x = Math.max(0, Math.min(1, (v - L.inB) / Math.max(1, L.inW - L.inB)));
        x = Math.pow(x, 1 / L.gamma);
        const y = L.outB + x * (L.outW - L.outB);
        t[v] = Math.round(ch[Math.round(base[Math.round(Math.max(0, Math.min(255, y)))])]);
      }
      return t;
    });
  }
  return { lut, mix: mixerOn(a) ? a.mixer : null, bal: balanceOn(a) ? a.balance : null };
}

function rgb2hsl(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hue2(p: number, q: number, t: number) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}
function hsl2rgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, t = (((h % 360) + 360) % 360) / 360;
  return [hue2(p, q, t + 1 / 3), hue2(p, q, t), hue2(p, q, t - 1 / 3)];
}

/** Applies the prepared tools to RGBA pixels in place */
export function applyAdv(d: Uint8ClampedArray, pr: Prep) {
  const { lut, mix, bal } = pr;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2];
    if (lut) {
      r = lut[0][r];
      g = lut[1][g];
      b = lut[2][b];
    }
    if (bal) {
      const L = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const ws = Math.max(0, 1 - L * 2), wh = Math.max(0, L * 2 - 1), wm = 1 - Math.abs(L * 2 - 1);
      r += (bal.sh[0] * ws + bal.mid[0] * wm + bal.hi[0] * wh) * 0.4;
      g += (bal.sh[1] * ws + bal.mid[1] * wm + bal.hi[1] * wh) * 0.4;
      b += (bal.sh[2] * ws + bal.mid[2] * wm + bal.hi[2] * wh) * 0.4;
    }
    if (mix) {
      const [h, s, l] = rgb2hsl(Math.max(0, Math.min(255, r)) / 255, Math.max(0, Math.min(255, g)) / 255, Math.max(0, Math.min(255, b)) / 255);
      if (s > 0.02) {
        // between the two nearest colour centres
        let k = 7;
        for (let j = 0; j < 8; j++) if (h >= MIX_HUES[j]) k = j;
        const n = (k + 1) % 8;
        const span = ((MIX_HUES[n] - MIX_HUES[k] + 360) % 360) || 60;
        const t = ((h - MIX_HUES[k] + 360) % 360) / span;
        const at = (a: number[]) => a[k] * (1 - t) + a[n] * t;
        const w = Math.min(1, s * 2.5); // greys stay as they are
        const nh = h + at(mix.h) * 0.3 * w;
        const ns = Math.max(0, Math.min(1, s * (1 + (at(mix.s) / 100) * w)));
        const nl = Math.max(0, Math.min(1, l + (at(mix.l) / 100) * 0.3 * w * (1 - Math.abs(2 * l - 1))));
        [r, g, b] = hsl2rgb(nh, ns, nl).map((v) => v * 255) as [number, number, number];
      }
    }
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
  }
}

/** brightness histogram (+ per channel) of RGBA pixels */
export function histogram(d: Uint8ClampedArray) {
  const h = { l: new Uint32Array(256), r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256) };
  const step = Math.max(4, Math.floor(d.length / 4 / 400000) * 4);
  for (let i = 0; i < d.length; i += step) {
    h.r[d[i]]++;
    h.g[d[i + 1]]++;
    h.b[d[i + 2]]++;
    h.l[Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2])]++;
  }
  return h;
}
export type Hist = ReturnType<typeof histogram>;
