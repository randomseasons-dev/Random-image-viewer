// Picture filters for the editor. Each one turns a picture into its fully-filtered look;
// the editor then mixes it with the original by the strength slider.

export const FILTERS: [string, string][] = [
  ["grayscale", "Black & white"],
  ["noir", "Noir"],
  ["sepia", "Sepia"],
  ["vintage", "Vintage"],
  ["polaroid", "Polaroid"],
  ["fade", "Faded"],
  ["warm", "Warm"],
  ["cool", "Cool"],
  ["vivid", "Vivid"],
  ["lomo", "Lomo"],
  ["cross", "Cross process"],
  ["duotone", "Duotone"],
  ["invert", "Invert"],
  ["posterize", "Posterize"],
  ["solarize", "Solarize"],
  ["vignette", "Vignette"],
  ["grain", "Film grain"],
  ["blur", "Blur"],
  ["glow", "Soft glow"],
  ["sharpen", "Sharpen"],
  ["emboss", "Emboss"],
  ["edges", "Edges"],
  ["sketch", "Pencil sketch"],
  ["pixelate", "Pixelate"],
];

type Px = [number, number, number];
const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
const curve = (v: number, c: number) => clamp((v - 128) * c + 128); // contrast around mid grey
const sat = (r: number, g: number, b: number, s: number): Px => {
  const l = lum(r, g, b);
  return [l + (r - l) * s, l + (g - l) * s, l + (b - l) * s];
};
const sepiaPx = (r: number, g: number, b: number): Px => [
  r * 0.393 + g * 0.769 + b * 0.189,
  r * 0.349 + g * 0.686 + b * 0.168,
  r * 0.272 + g * 0.534 + b * 0.131,
];

// colour-only filters
const POINT: Record<string, (r: number, g: number, b: number) => Px> = {
  grayscale: (r, g, b) => {
    const l = lum(r, g, b);
    return [l, l, l];
  },
  noir: (r, g, b) => {
    const l = curve(lum(r, g, b), 1.6);
    return [l, l, l];
  },
  sepia: sepiaPx,
  vintage: (r, g, b) => {
    const [a, c, d] = sepiaPx(r, g, b);
    return [a * 0.6 + r * 0.4 + 18, c * 0.6 + g * 0.4 + 10, d * 0.6 + b * 0.4 + 8].map((v) => curve(v, 0.85)) as Px;
  },
  polaroid: (r, g, b) => [curve(r * 1.05 + 10, 0.92), curve(g * 1.02 + 6, 0.92), curve(b * 0.9 + 16, 0.92)],
  fade: (r, g, b) => sat(curve(r, 0.78) + 22, curve(g, 0.78) + 22, curve(b, 0.78) + 22, 0.7),
  warm: (r, g, b) => [r * 1.08 + 12, g * 1.02 + 4, b * 0.85],
  cool: (r, g, b) => [r * 0.88, g * 1.0 + 3, b * 1.1 + 14],
  vivid: (r, g, b) => sat(curve(r, 1.12), curve(g, 1.12), curve(b, 1.12), 1.55),
  cross: (r, g, b) => [curve(r, 1.3) + 8, curve(g, 1.15) + 6, b * 0.75 + 40],
  duotone: (r, g, b) => {
    const t = lum(r, g, b) / 255;
    return [30 + (255 - 30) * t, 26 + (126 - 26) * t, 79 + (95 - 79) * t];
  },
  invert: (r, g, b) => [255 - r, 255 - g, 255 - b],
  posterize: (r, g, b) => [r, g, b].map((v) => Math.round(v / 85) * 85) as Px,
  solarize: (r, g, b) => [r, g, b].map((v) => (v > 128 ? 255 - v : v)) as Px,
};

function convolve(src: ImageData, k: number[], bias = 0, gray = false) {
  const { width: w, height: h, data: s } = src;
  const out = new ImageData(w, h);
  const o = out.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (let ky = -1; ky <= 1; ky++) {
        const yy = Math.min(h - 1, Math.max(0, y + ky));
        for (let kx = -1; kx <= 1; kx++) {
          const xx = Math.min(w - 1, Math.max(0, x + kx));
          const i = (yy * w + xx) * 4;
          const f = k[(ky + 1) * 3 + kx + 1];
          r += s[i] * f;
          g += s[i + 1] * f;
          b += s[i + 2] * f;
        }
      }
      const i = (y * w + x) * 4;
      if (gray) {
        const l = lum(r, g, b) + bias;
        o[i] = o[i + 1] = o[i + 2] = l;
      } else {
        o[i] = r + bias;
        o[i + 1] = g + bias;
        o[i + 2] = b + bias;
      }
      o[i + 3] = s[i + 3];
    }
  return out;
}

function sobel(src: ImageData, invert: boolean) {
  const { width: w, height: h, data: s } = src;
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = lum(s[i * 4], s[i * 4 + 1], s[i * 4 + 2]);
  const out = new ImageData(w, h);
  const o = out.data;
  const at = (x: number, y: number) => L[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1) + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
      const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1) + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
      const m = Math.min(255, Math.hypot(gx, gy) * (invert ? 1.4 : 1));
      const i = (y * w + x) * 4;
      o[i] = o[i + 1] = o[i + 2] = invert ? 255 - m : m;
      o[i + 3] = s[i + 3];
    }
  return out;
}

// via a canvas (blur, glow, pixelate)
function viaCanvas(src: ImageData, draw: (g: CanvasRenderingContext2D, c: HTMLCanvasElement) => void) {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.putImageData(src, 0, 0);
  draw(g, c);
  return g.getImageData(0, 0, c.width, c.height);
}
const copyCanvas = (c: HTMLCanvasElement) => {
  const d = document.createElement("canvas");
  d.width = c.width;
  d.height = c.height;
  d.getContext("2d")!.drawImage(c, 0, 0);
  return d;
};

/** Full-strength filter of `src`. Sizes (blur radius, grain, blocks) follow the picture size. */
export function runFilter(id: string, src: ImageData): ImageData {
  const { width: w, height: h, data: s } = src;
  const big = Math.max(w, h);
  const point = POINT[id];
  if (point) {
    const out = new ImageData(w, h);
    const o = out.data;
    for (let i = 0; i < s.length; i += 4) {
      const v = point(s[i], s[i + 1], s[i + 2]);
      o[i] = v[0];
      o[i + 1] = v[1];
      o[i + 2] = v[2];
      o[i + 3] = s[i + 3];
    }
    return out;
  }
  if (id === "vignette" || id === "lomo" || id === "grain") {
    const out = new ImageData(w, h);
    const o = out.data;
    const cx = w / 2, cy = h / 2, rr = Math.hypot(cx, cy);
    const cell = Math.max(1, Math.round(big / 1400)); // grain size follows the picture
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        let r = s[i], g = s[i + 1], b = s[i + 2];
        if (id === "lomo") [r, g, b] = sat(curve(r, 1.25), curve(g, 1.25), curve(b, 1.25), 1.35);
        if (id === "grain") {
          const gx = (x / cell) | 0, gy = (y / cell) | 0;
          let n = (gx * 374761393 + gy * 668265263) ^ 0x5bd1e995;
          n = Math.imul(n ^ (n >>> 13), 1274126177);
          const d = (((n ^ (n >>> 16)) & 255) / 255 - 0.5) * 70;
          r += d;
          g += d;
          b += d;
        } else {
          const t = Math.hypot(x - cx, y - cy) / rr;
          const f = 1 - Math.pow(Math.max(0, t - 0.35) / 0.65, 2) * (id === "lomo" ? 0.85 : 0.75);
          r *= f;
          g *= f;
          b *= f;
        }
        o[i] = r;
        o[i + 1] = g;
        o[i + 2] = b;
        o[i + 3] = s[i + 3];
      }
    return out;
  }
  switch (id) {
    case "sharpen":
      return convolve(src, [0, -1, 0, -1, 5, -1, 0, -1, 0]);
    case "emboss":
      return convolve(src, [-2, -1, 0, -1, 1, 1, 0, 1, 2], 0, true);
    case "edges":
      return sobel(src, false);
    case "sketch":
      return sobel(src, true);
    case "blur":
      return viaCanvas(src, (g, c) => {
        const copy = copyCanvas(c);
        g.filter = `blur(${Math.max(1, big / 250)}px)`;
        g.drawImage(copy, 0, 0);
      });
    case "glow":
      return viaCanvas(src, (g, c) => {
        const copy = copyCanvas(c);
        g.filter = `blur(${Math.max(2, big / 120)}px) brightness(1.1)`;
        g.globalCompositeOperation = "screen";
        g.globalAlpha = 0.65;
        g.drawImage(copy, 0, 0);
      });
    case "pixelate":
      return viaCanvas(src, (g, c) => {
        const b = Math.max(4, Math.round(big / 90));
        const small = document.createElement("canvas");
        small.width = Math.ceil(c.width / b);
        small.height = Math.ceil(c.height / b);
        small.getContext("2d")!.drawImage(c, 0, 0, small.width, small.height);
        g.imageSmoothingEnabled = false;
        g.clearRect(0, 0, c.width, c.height);
        g.drawImage(small, 0, 0, small.width * b, small.height * b);
      });
  }
  return src;
}

/** out = original + (filtered - original) * strength (0..1) */
export function mix(orig: ImageData, filt: ImageData, k: number): ImageData {
  const out = new ImageData(orig.width, orig.height);
  const a = orig.data, b = filt.data, o = out.data;
  for (let i = 0; i < a.length; i += 4) {
    o[i] = a[i] + (b[i] - a[i]) * k;
    o[i + 1] = a[i + 1] + (b[i + 1] - a[i + 1]) * k;
    o[i + 2] = a[i + 2] + (b[i + 2] - a[i + 2]) * k;
    o[i + 3] = a[i + 3];
  }
  return out;
}
