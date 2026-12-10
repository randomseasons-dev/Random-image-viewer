// Camera RAW files.
// Viewing: the JPEG picture the camera stores inside every raw file (fast).
// Develop: the real raw data is decoded once (16-bit), then white balance / exposure / tones / noise
// are applied on it for a small preview, and at full size for "Save as JPEG" / "Continue in editor".

use image::{DynamicImage, ImageBuffer, Rgb};
use rawler::decoders::RawDecodeParams;
use std::fs::File;
use std::io::Read;
use std::sync::Mutex;
use tauri::ipc::Response;

pub const EXTS: &[&str] = &[
    "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "raf", "orf", "rw2", "dng", "pef", "srw", "3fr", "iiq", "mos",
    "mef", "erf", "kdc", "dcr", "mrw",
];

pub fn is_raw(path: &str) -> bool {
    let l = path.to_lowercase();
    l.rsplit_once('.').is_some_and(|(_, e)| EXTS.contains(&e))
}

// orientation from the raw file's own TIFF header (most raw formats are TIFF based)
fn orientation(path: &str) -> u8 {
    let mut buf = Vec::with_capacity(65536);
    if File::open(path).and_then(|f| f.take(65536).read_to_end(&mut buf)).is_err() {
        return 1;
    }
    match buf.get(0..2) {
        Some(b"II") | Some(b"MM") => crate::tiff_orientation(&buf).map(|o| o as u8).filter(|o| (1..=8).contains(o)).unwrap_or(1),
        _ => 1,
    }
}

fn orient(mut img: DynamicImage, path: &str) -> DynamicImage {
    if let Some(o) = image::metadata::Orientation::from_exif(orientation(path)) {
        img.apply_orientation(o);
    }
    img
}

/// The picture to show: big embedded JPEG (`full`) or the smaller preview (thumbnails).
pub fn load(path: &str, full: bool) -> Result<DynamicImage, String> {
    let p = RawDecodeParams::default();
    let img = if full {
        rawler::analyze::extract_full_pixels(path, &p)
    } else {
        rawler::analyze::extract_preview_pixels(path, &p)
    }
    .map_err(|e| format!("Can't read this raw file: {e}"))?;
    Ok(orient(img, path))
}

// ---------------- develop ----------------

struct Dev {
    path: String,
    w: usize,
    h: usize,
    full: Vec<u16>,  // sRGB 16-bit, RGB
    small: Vec<u16>, // <= 1600 px copy for the live preview
    sw: usize,
    sh: usize,
}
static DEV: Mutex<Option<Dev>> = Mutex::new(None);

#[derive(serde::Deserialize, Clone, Copy, Default)]
pub struct Params {
    exposure: f32,   // -3..3 EV
    temp: f32,       // -100..100
    tint: f32,       // -100..100
    highlights: f32, // -100..100
    shadows: f32,
    contrast: f32,
    saturation: f32,
    noise: f32, // 0..100
}

fn decode(path: &str) -> Result<Dev, String> {
    let raw = rawler::decode_file(path).map_err(|e| format!("Can't decode this raw file: {e}"))?;
    let inter = rawler::imgop::develop::RawDevelop::default()
        .develop_intermediate(&raw)
        .map_err(|e| format!("Can't develop this raw file: {e}"))?;
    let img = inter.to_dynamic_image().ok_or("Can't develop this raw file")?;
    let img = orient(DynamicImage::ImageRgb16(img.to_rgb16()), path).to_rgb16();
    let (w, h) = (img.width() as usize, img.height() as usize);
    let k = (1600.0 / w.max(h) as f32).min(1.0);
    let small = if k < 1.0 {
        DynamicImage::ImageRgb16(img.clone()).resize(((w as f32) * k) as u32, ((h as f32) * k) as u32, image::imageops::FilterType::Triangle).to_rgb16()
    } else {
        img.clone()
    };
    let (sw, sh) = (small.width() as usize, small.height() as usize);
    Ok(Dev { path: path.into(), w, h, full: img.into_raw(), small: small.into_raw(), sw, sh })
}

fn lin_lut() -> &'static [f32] {
    static L: std::sync::OnceLock<Vec<f32>> = std::sync::OnceLock::new();
    L.get_or_init(|| {
        (0..65536)
            .map(|i| {
                let v = i as f32 / 65535.0;
                if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
            })
            .collect()
    })
}
fn to_srgb(v: f32) -> f32 {
    if v <= 0.0031308 { v * 12.92 } else { 1.055 * v.max(0.0).powf(1.0 / 2.4) - 0.055 }
}

// box blur of one channel (radius r), in place, separable
fn box_blur(ch: &mut [f32], w: usize, h: usize, r: usize) {
    if r == 0 {
        return;
    }
    let mut tmp = vec![0f32; ch.len()];
    let n = (2 * r + 1) as f32;
    for y in 0..h {
        let row = &ch[y * w..(y + 1) * w];
        let mut s: f32 = (0..=r).map(|i| row[i.min(w - 1)]).sum::<f32>() + row[0] * r as f32;
        for x in 0..w {
            tmp[y * w + x] = s / n;
            let add = row[(x + r + 1).min(w - 1)];
            let sub = row[x.saturating_sub(r)];
            s += add - sub;
        }
    }
    for x in 0..w {
        let mut s: f32 = (0..=r).map(|i| tmp[i.min(h - 1) * w + x]).sum::<f32>() + tmp[x] * r as f32;
        for y in 0..h {
            ch[y * w + x] = s / n;
            let add = tmp[(y + r + 1).min(h - 1) * w + x];
            let sub = tmp[y.saturating_sub(r) * w + x];
            s += add - sub;
        }
    }
}

/// Applies the develop settings; returns RGBA 8-bit.
fn render(src: &[u16], w: usize, h: usize, p: &Params) -> Vec<u8> {
    let lut = lin_lut();
    let n = w * h;
    let t = p.temp / 100.0;
    let tn = p.tint / 100.0;
    let ev = 2f32.powf(p.exposure);
    let (mr, mg, mb) = ((1.0 + t * 0.35) * ev, (1.0 - tn * 0.3) * ev, (1.0 - t * 0.35) * ev);
    // linear light, white balance + exposure, as Y Cb Cr so noise can be smoothed per part
    let mut yy = vec![0f32; n];
    let mut cb = vec![0f32; n];
    let mut cr = vec![0f32; n];
    for i in 0..n {
        let r = lut[src[i * 3] as usize] * mr;
        let g = lut[src[i * 3 + 1] as usize] * mg;
        let b = lut[src[i * 3 + 2] as usize] * mb;
        let y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        yy[i] = y;
        cb[i] = b - y;
        cr[i] = r - y;
    }
    if p.noise > 0.0 {
        let k = p.noise / 100.0;
        let scale = w.max(h) as f32 / 1600.0;
        // colour noise: strong smoothing; brightness noise: gentle mix with a small blur
        let rc = ((1.0 + 5.0 * k) * scale).round().max(1.0) as usize;
        box_blur(&mut cb, w, h, rc);
        box_blur(&mut cr, w, h, rc);
        let mut by = yy.clone();
        box_blur(&mut by, w, h, ((1.0 * scale).round() as usize).max(1));
        let m = k * 0.6;
        for i in 0..n {
            yy[i] += (by[i] - yy[i]) * m;
        }
    }
    let hi = p.highlights / 100.0;
    let sh = p.shadows / 100.0;
    let cf = 1.0 + p.contrast / 100.0 * 0.8;
    let sat = 1.0 + p.saturation / 100.0;
    let mut out = vec![255u8; n * 4];
    for i in 0..n {
        let y = yy[i];
        let mut c = [cr[i] + y, y - (0.2126 * cr[i] + 0.0722 * cb[i]) / 0.7152, cb[i] + y];
        // tones on the gamma curve: highlights pull bright parts back (values above 1 are recovered), shadows lift dark parts
        for v in c.iter_mut() {
            let mut s = to_srgb(*v);
            if hi != 0.0 && s > 0.5 {
                let x = s - 0.5;
                s = if hi < 0.0 { 0.5 + x / (1.0 + x * (-hi) * 2.5) } else { 0.5 + x * (1.0 + hi * 0.5) };
            }
            if sh != 0.0 && s < 0.6 {
                let wgt = 1.0 - s / 0.6;
                s += sh * 0.3 * wgt * wgt;
            }
            *v = (s - 0.5) * cf + 0.5;
        }
        if sat != 1.0 {
            let l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
            for v in c.iter_mut() {
                *v = l + (*v - l) * sat;
            }
        }
        for k in 0..3 {
            out[i * 4 + k] = (c[k] * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
        }
    }
    out
}

fn with_header(w: usize, h: usize, mut px: Vec<u8>) -> Response {
    let mut b = Vec::with_capacity(8 + px.len());
    b.extend_from_slice(&(w as u32).to_le_bytes());
    b.extend_from_slice(&(h as u32).to_le_bytes());
    b.append(&mut px);
    Response::new(b)
}

/// Decodes the raw file for developing; returns [width, height].
#[tauri::command]
pub async fn develop_open(path: String) -> Result<(usize, usize), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut g = DEV.lock().unwrap();
        if let Some(d) = g.as_ref().filter(|d| d.path == path) {
            return Ok((d.w, d.h));
        }
        *g = None; // free the previous one first (memory)
        let d = decode(&path)?;
        let r = (d.w, d.h);
        *g = Some(d);
        Ok(r)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Small preview with the settings: 8-byte header (w, h) + RGBA.
#[tauri::command]
pub async fn develop_preview(params: Params) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let g = DEV.lock().unwrap();
        let d = g.as_ref().ok_or("nothing to develop")?;
        Ok(with_header(d.sw, d.sh, render(&d.small, d.sw, d.sh, &params)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Full size with the settings: 8-byte header (w, h) + RGBA.
#[tauri::command]
pub async fn develop_full(params: Params) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let g = DEV.lock().unwrap();
        let d = g.as_ref().ok_or("nothing to develop")?;
        Ok(with_header(d.w, d.h, render(&d.full, d.w, d.h, &params)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Saves the full-size result as a JPEG next to the raw file (never overwrites); returns its path.
#[tauri::command]
pub async fn develop_save(params: Params) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let g = DEV.lock().unwrap();
        let d = g.as_ref().ok_or("nothing to develop")?;
        let rgba = render(&d.full, d.w, d.h, &params);
        let rgb: Vec<u8> = rgba.chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).collect();
        let img: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_raw(d.w as u32, d.h as u32, rgb).ok_or("bad size")?;
        let src = std::path::Path::new(&d.path);
        let dir = src.parent().ok_or("bad path")?;
        let name = format!("{}.jpg", src.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default());
        let target = crate::files::free_name(dir, &name, "");
        let f = File::create(&target).map_err(|e| e.to_string())?;
        image::codecs::jpeg::JpegEncoder::new_with_quality(std::io::BufWriter::new(f), 93)
            .encode_image(&img)
            .map_err(|e| e.to_string())?;
        Ok(target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn develop_close() {
    *DEV.lock().unwrap() = None;
}
