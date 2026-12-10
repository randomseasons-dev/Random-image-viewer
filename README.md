# Random Image Viewer

Simple picture & video viewer for Windows. Made with minimalism in mind. Can play videos inside the app. Also include a simple picture editor. 

- Folder tree on the left, thumbnails in the middle, preview on the right (drag the dividers to resize; the picture always fills the preview).
- Ribbon: Layout (Thumbnails + size slider — or **Shift + mouse wheel** over the files — List, Details), Sort by (name, dates, size, type, dimensions, asc/desc), **pic data** (green = show dimensions / size / type on every picture, also in fullscreen), Fullscreen, **Settings** (9 soft colour themes).
- Fullscreen: `Esc` exits, `←` / `→` previous / next. Right-click → **Default display size**: fit whole picture, original size, fit height or fit width (remembered). **`+` / `-` or Shift + mouse wheel zoom** 25 %–300 % of the picture's real size (the % shown is the true size); while zoomed the arrow keys (or dragging) move around a picture bigger than the screen, **Space** goes back to the default size, then the arrows change pictures again. PageUp / PageDown always change pictures. Video controls and cursor hide after 3 s without mouse movement.
- **Right-click the preview or the fullscreen picture:** Copy, Move (cut), Edit, Image properties (name, folder, type, dimensions, size, dates).
- **Delete** sends the selected files (or the picture shown in fullscreen) to the Recycle Bin. Mouse side buttons = back / forward through the folders opened in the folder tree (fullscreen: previous / next).
- **Camera RAW** files (Canon, Nikon, Sony, Fuji, Olympus, Panasonic, Pentax, Samsung, DNG and more) show like any picture; **Edit** opens **Develop** first (exposure, temperature, tint, highlights, shadows, contrast, saturation, noise reduction on the real raw data) → Save as JPEG or Continue in editor.
- **Drag files** out of the file list to Explorer, the desktop or other apps (copies), or onto a folder in the tree / a folder tile (moves; hold Ctrl to copy).
- Explorer actions: Ctrl+click / Shift+click / Ctrl+A multi-select, **Ctrl+C / Ctrl+X / Ctrl+V** copy and move files (shared with Windows Explorer's clipboard), right-click menu, **Shuffle** (random order, also in the ribbon; click again to reshuffle).
- **Editor** (right-click → Edit, or Ctrl+E): rectangle / free (lasso) / line (polygon) selection in one button (hover for the others; Ctrl+C or right-click copies just the selected area), crop, shapes (rectangle, oval, line, arrow with border / fill / opacity), **clone stamp** (S; Alt+click picks where to copy from), 40 filters with sample buttons, a strength slider and hold-to-compare, Curves / Levels / Color mixer / Color balance panels and a grey-spot white balance, brush, mosaic brush and mosaic-selection, fill, text, color adjust (exposure, brightness, contrast, highlights, shadows, saturation, vibrance, warmth, tint), **layers** (add, hide, opacity, reorder, merge) with **masks** (paint black to hide, white to show), **move tool** (V) and Ctrl+C / Ctrl+V to duplicate an area and drag it, a built-in explorer to drag other pictures in as layers (also from Windows Explorer), **Resize** (picture size, or canvas size with a 3×3 anchor), rotate / flip in one hover button, hand tool on the top bar, Ctrl+Z / Ctrl+Y always undo / redo, zoom/pan, ▴ arrow hides the options bar. Fast on big pictures. Save copy (`name_edited.ext`) or overwrite.
- Video player: play/pause, ±5 s / ±10 s, seek bar, speed, volume, and an **A–B loop**: press **A** at the loop start, then **B** at the loop end — the section A→B repeats until you press B again or ✕.

## Formats

- Pictures: JPG, PNG, APNG, GIF, WebP, AVIF, BMP, ICO, SVG (shown by the webview) and TIFF, TGA, DDS, HDR, EXR, QOI, PNM/PBM/PGM/PPM/PAM, farbfeld (decoded in Rust).
- Videos: MP4, M4V, WebM, MOV, MKV, OGV, 3GP — whatever codecs WebView2 can play (H.264, VP8/VP9, AV1; HEVC only with the Windows HEVC extension). AVI / WMV / FLV are not supported.

## Keys

| Key | Action |
|---|---|
| Arrows / Home / End | move selection (Shift = extend) |
| Fullscreen: ← → / mouse wheel | previous / next |
| Fullscreen: PageUp / PageDown, Home / End | jump 10 back / forward, first / last |
| Fullscreen: `+` / `-` or Shift + wheel, Space | zoom in / out (25–300 % of real size), back to the default size |
| Alt+Enter | picture / video properties |
| Fullscreen, zoomed: arrows | move around a picture bigger than the screen |
| Shift + mouse wheel (file list) | thumbnail size |
| Delete | move to the Recycle Bin |
| Mouse back / forward buttons | back / forward (fullscreen: previous / next) |
| Ctrl+C / Ctrl+X / Ctrl+V, Ctrl+A | copy / cut / paste files, select all |
| Ctrl+E | edit picture |
| Enter / double-click | open folder / fullscreen |
| Backspace, Alt+↑ | parent folder |
| Alt+← / Alt+→ | back / forward |
| F11 | fullscreen, F5 refresh |
| Space / K (video) | play / pause |
| J / L, Shift+← / Shift+→ | −10 / +10 s, −5 / +5 s |
| `[` / `]` / `\` | loop A / loop B / clear loop |
| M | mute |

The installer asks whether to open all supported picture types with the app (Windows then shows its Default apps page: click **Set default**).

## Build

```
npm install
CARGO_BUILD_JOBS=2 npx tauri build
```
