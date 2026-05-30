# croppy

Drop-in image cropper for `<input type="file">`. Pick a mode (fill / fit / resize), a shape, optionally drag a crop frame — the form submits the **processed** image (cropped, resized, and re-encoded to JPEG / WebP if you ask). No build step, no dependencies.

## Install

```bash
npm install @goboldlyforward/croppy
```

…or drop the files in directly:

```html
<link rel="stylesheet" href="path/to/croppy.css">
<script src="path/to/croppy.js"></script>
```

## Usage

Add `data-croppy` to any `<input type="file">`. The plugin auto-mounts on `DOMContentLoaded`.

```html
<form action="/upload" method="post" enctype="multipart/form-data">
  <input type="file" name="avatar"
         data-croppy
         data-mode="fill"
         data-shape="square"
         data-format="image/jpeg"
         data-quality="0.85"
         accept="image/*">
  <button>Save</button>
</form>
```

The original `<input>` stays in the DOM; its `files` list is replaced at pick time, so the form posts the processed image under the input's original `name`. No custom submit handler needed.

## Configuration

All options are HTML `data-*` attributes on the input.

| Attribute | Values | Default | Notes |
| --- | --- | --- | --- |
| `data-ui` | `dropzone` \| `button` | `dropzone` | Full-width drop target, or compact button. |
| `data-mode` | `fill` \| `fit` \| `resize` | `fill` | See *Modes* below. |
| `data-shape` | `square` \| `portrait` \| `landscape` | `square` | Presets: 600×600 / 600×750 / 800×450. |
| `data-width`, `data-height` | integer pixels | — | Both override `data-shape` for exact dimensions. |
| `data-crop` | `center` \| `interactive` | `center` | Interactive shows a draggable crop frame (fill mode only). |
| `data-format` | `image/png` \| `image/jpeg` \| `image/webp` | `image/png` | Output MIME type. |
| `data-quality` | `0.1` … `1.0` | `0.92` | JPEG / WebP only. |
| `data-samples` | JSON array of `{src, name, thumb}` | — | Render a sample-picker strip below the picker. |

### Modes

| Mode | What it does | Output size |
| --- | --- | --- |
| `fill` | Cover the box. Crops what doesn't fit. | Exact target. |
| `fit` | Contain inside the box. Bars fill the rest in the plugin's accent color. | Exact target. |
| `resize` | Scale to fit under the max. No bars, no crop. | At most target; aspect preserved. |

### Samples

The samples picker accepts JSON or space-separated URLs:

```html
<input type="file" data-croppy
       data-samples='[
         {"name":"Sunset",  "src":"/img/sunset.jpg"},
         {"name":"Portrait","src":"/img/portrait.jpg"}
       ]'>
```

Each entry can optionally include `thumb` (separate thumbnail URL). Clicking a sample fetches it and runs it through the same pipeline as a real upload.

### Theming

Set `--croppy-accent` (and optionally `--croppy-accent-soft`) on `.cy-root` or any ancestor:

```css
.cy-root {
  --croppy-accent:      #0284c7;
  --croppy-accent-soft: rgba(2, 132, 199, 0.10);
}
```

The accent is used for the fit-mode letterbox bars, active chips, the interactive crop frame, and focus rings.

## JavaScript API

```js
// Manual init (after injecting new inputs)
Croppy.initAll(scope);
Croppy.init(inputElement);

// Drive an instance
const inst = Croppy.instances.get(inputElement);
inst.setMode('fit');
inst.setShape('landscape');
inst.setFormat('image/webp');
inst.quality = 0.7; inst.render();
inst.loadSample({ src: '/img/x.jpg', name: 'X' });

// Read the current crop rect (interactive fill only)
inst.crop;  // { x, y, w, h } in source-pixel coords, or null
```

## What's good to know

- **EXIF rotation** is applied via `createImageBitmap({ imageOrientation: 'from-image' })`, so iPhone uploads come in upright.
- **Form submit** carries the latest render — `new FormData(form)` works as-is.
- **No deps**, **no build step**, **vanilla JS**, **MIT**.

## Browser support

Modern evergreen browsers — Chrome / Edge 81+, Firefox 77+, Safari 13.1+ (for `createImageBitmap` with EXIF). Falls back gracefully to `<img>`-based loading without EXIF correction.

## License

MIT © Go Boldly Forward.
