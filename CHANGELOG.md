# Changelog

## 0.2.0 — 2026-05-23

- **UI mode** — choose `dropzone` (default, full width) or compact `button` via `data-ui`.
- **Samples picker** — pass `data-samples` JSON; clicking a thumbnail loads it through the same pipeline as a real upload.
- **Interactive crop frame** — opt in with `data-crop="interactive"` (fill mode). Drag the frame to pan, drag the corners to resize (aspect-locked to target), or type x/y/w/h in the toolbar.
- **Output format + quality** — `data-format` picks PNG / JPEG / WebP; `data-quality` controls the encoder (lossy formats only). Live quality slider in the toolbar.
- **EXIF rotation** — loads through `createImageBitmap({ imageOrientation: 'from-image' })`, falls back to `<img>`.

## 0.1.0 — 2026-05-23

- Initial release.
- Auto-attaches to `<input type="file" data-croppy>`.
- `data-mode`: `fill` (center-crop), `fit` (letterbox in accent color), `resize` (scale only).
- `data-shape`: `square` / `portrait` / `landscape` presets, or exact `data-width` + `data-height`.
- Replaces `input.files` on render so normal form submit posts the processed image.
- Themable via `--croppy-accent` CSS variables.
