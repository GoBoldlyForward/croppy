/*!
 * croppy — drop-in image cropper for <input type="file">
 *
 * Replaces a file input with an upload + crop UI. On every change the input's
 * files list is swapped for the processed image (fill / fit / resize) using
 * the chosen output format + quality.
 *
 *   <input type="file" name="avatar" data-croppy
 *          data-ui="dropzone"         dropzone (default) | button
 *          data-mode="fill"           fill | fit | resize
 *          data-shape="square"        square | portrait | landscape
 *          data-width="600"           optional — overrides shape
 *          data-height="600"
 *          data-crop="center"         center (default) | interactive  (fill only)
 *          data-format="image/png"    image/png (default) | image/jpeg | image/webp
 *          data-quality="0.9"         0..1 — applies to jpeg / webp
 *          data-samples='[{"src":"…","name":"…","thumb":"…"}, …]'>
 *
 * Auto-attaches on DOMContentLoaded. Re-scan with Croppy.initAll().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Croppy = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SHAPES = {
    square:    { w: 600, h: 600 },
    portrait:  { w: 600, h: 750 },
    landscape: { w: 800, h: 450 },
  };
  const MODES   = ['fill', 'fit', 'resize'];
  const FORMATS = ['image/png', 'image/jpeg', 'image/webp'];

  const Croppy = {
    init,
    initAll,
    instances: new WeakMap(),
  };

  function initAll(scope) {
    (scope || document).querySelectorAll('input[type="file"][data-croppy]').forEach(init);
  }
  function init(input) {
    if (Croppy.instances.has(input)) return Croppy.instances.get(input);
    const inst = new Instance(input);
    Croppy.instances.set(input, inst);
    return inst;
  }

  // ───────────────────────────────────────────────────────────────────────
  //  Instance
  // ───────────────────────────────────────────────────────────────────────
  class Instance {
    constructor(input) {
      this.input = input;
      this.uiMode  = input.dataset.ui === 'button' ? 'button' : 'dropzone';
      this.mode    = pickFrom(input.dataset.mode, MODES, 'fill');
      this.shape   = SHAPES[input.dataset.shape] ? input.dataset.shape : 'square';
      this.customW = parseInt(input.dataset.width, 10)  || null;
      this.customH = parseInt(input.dataset.height, 10) || null;
      this.cropUI  = input.dataset.crop === 'interactive' ? 'interactive' : 'center';
      this.format  = pickFrom(input.dataset.format, FORMATS, 'image/png');
      this.quality = clamp(parseFloat(input.dataset.quality), 0.1, 1.0, 0.92);
      this.samples = parseSamples(input.dataset.samples);

      this.image    = null;    // ImageBitmap (or Image) of source
      this.fileName = null;
      this.crop     = null;    // {x,y,w,h} in source-pixel coords (interactive only)
      this.canvas   = document.createElement('canvas');
      this.ctx      = this.canvas.getContext('2d');

      // interactive-crop drag state
      this._drag = null;       // {kind: 'move'|'nw'|'ne'|'sw'|'se', startX, startY, initCrop}

      this.mount();
    }

    // ───── geometry ─────
    get target() {
      if (this.customW && this.customH) return { w: this.customW, h: this.customH };
      return SHAPES[this.shape];
    }
    get hasCustom()      { return !!(this.customW && this.customH); }
    get isInteractive()  { return this.cropUI === 'interactive' && this.mode === 'fill'; }
    get qualityApplies() { return this.format === 'image/jpeg' || this.format === 'image/webp'; }

    // ───── mount ─────
    mount() {
      const root = document.createElement('div');
      root.className = 'cy-root cy-root--ui-' + this.uiMode;
      root.dataset.cyMode = this.mode;
      root.innerHTML = `
        <div class="cy-stage" data-cy-stage>
          ${this.uiMode === 'button' ? this._buttonTemplate() : this._dropTemplate()}
          <div class="cy-workspace" data-cy-workspace hidden></div>
        </div>
        ${this.samples.length ? this._samplesTemplate() : ''}
        <div class="cy-toolbar" data-cy-toolbar hidden></div>
      `;
      this.input.parentNode.insertBefore(root, this.input);
      root.appendChild(this.input);
      this.input.classList.add('cy-input--hidden');

      this.root      = root;
      this.stage     = root.querySelector('[data-cy-stage]');
      this.picker    = root.querySelector('[data-cy-picker]');
      this.workspace = root.querySelector('[data-cy-workspace]');
      this.toolbar   = root.querySelector('[data-cy-toolbar]');

      this._buildToolbar();
      this._bindPicker();
      this._bindSamples();
      this._bindNativeInput();
      this._applyAccentMode();
    }

    _dropTemplate() {
      return `
        <div class="cy-drop" data-cy-picker>
          <div class="cy-drop__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="5" width="18" height="14" rx="2"/>
              <circle cx="8.5" cy="10.5" r="1.5"/>
              <path d="M21 16l-5-5-9 9"/>
            </svg>
          </div>
          <p class="cy-drop__primary">Drop an image or <button type="button" class="cy-drop__pick" data-cy-pick>browse</button></p>
          <p class="cy-drop__hint">PNG, JPG, WebP, GIF</p>
        </div>
      `;
    }

    _buttonTemplate() {
      return `
        <div class="cy-button-wrap" data-cy-picker>
          <button type="button" class="cy-button" data-cy-pick>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/>
              <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            <span>Choose image</span>
          </button>
        </div>
      `;
    }

    _samplesTemplate() {
      const tiles = this.samples.map((s, i) => `
        <button type="button" class="cy-sample" data-cy-sample="${i}" title="${escapeHtml(s.name || 'Sample ' + (i + 1))}">
          <img src="${escapeHtml(s.thumb || s.src)}" alt="${escapeHtml(s.name || '')}" loading="lazy">
          <span class="cy-sample__name">${escapeHtml(s.name || 'Sample ' + (i + 1))}</span>
        </button>
      `).join('');
      return `
        <div class="cy-samples" data-cy-samples>
          <span class="cy-samples__label">Or pick a sample:</span>
          <div class="cy-samples__row">${tiles}</div>
        </div>
      `;
    }

    _buildToolbar() {
      const modeChips = MODES.map((m) => `
        <button type="button" role="radio" data-cy-mode-btn="${m}" class="cy-chip${m === this.mode ? ' is-active' : ''}">${m}</button>
      `).join('');
      const shapeChips = Object.keys(SHAPES).map((s) => `
        <button type="button" role="radio" data-cy-shape-btn="${s}" class="cy-chip${s === this.shape ? ' is-active' : ''}">${s}</button>
      `).join('');
      const formatChips = FORMATS.map((f) => `
        <button type="button" role="radio" data-cy-format-btn="${f}" class="cy-chip${f === this.format ? ' is-active' : ''}">${f.split('/')[1].toUpperCase()}</button>
      `).join('');

      this.toolbar.innerHTML = `
        <div class="cy-group">
          <span class="cy-group__label">Mode</span>
          <div class="cy-chips" role="radiogroup" aria-label="Crop mode">${modeChips}</div>
        </div>

        <div class="cy-group" data-cy-shape-group ${this.hasCustom ? 'hidden' : ''}>
          <span class="cy-group__label">Shape</span>
          <div class="cy-chips" role="radiogroup" aria-label="Shape">${shapeChips}</div>
        </div>

        <div class="cy-group" data-cy-coords-group hidden>
          <span class="cy-group__label">Crop</span>
          <div class="cy-coords">
            ${['x','y','w','h'].map((k) => `<label class="cy-coord"><span>${k}</span><input type="number" data-cy-coord="${k}" min="0" step="1"></label>`).join('')}
          </div>
        </div>

        <div class="cy-group">
          <span class="cy-group__label">Format</span>
          <div class="cy-chips" role="radiogroup" aria-label="Output format">${formatChips}</div>
        </div>

        <div class="cy-group" data-cy-quality-group>
          <span class="cy-group__label">Quality</span>
          <input type="range" min="0.1" max="1" step="0.05" value="${this.quality}" data-cy-quality class="cy-range">
          <span class="cy-quality-val" data-cy-quality-val>${Math.round(this.quality * 100)}</span>
        </div>

        <div class="cy-group cy-group--push">
          <span class="cy-meta" data-cy-meta></span>
          <button type="button" class="cy-btn cy-btn--ghost" data-cy-clear>Reset</button>
        </div>
      `;

      this.metaEl    = this.toolbar.querySelector('[data-cy-meta]');
      this.coordsGrp = this.toolbar.querySelector('[data-cy-coords-group]');
      this.qualityGrp = this.toolbar.querySelector('[data-cy-quality-group]');
      this.coordInputs = {};
      ['x','y','w','h'].forEach((k) => {
        this.coordInputs[k] = this.toolbar.querySelector(`[data-cy-coord="${k}"]`);
      });

      this._bindToolbar();
      this._updateQualityVisibility();
    }

    _bindToolbar() {
      this.toolbar.querySelectorAll('[data-cy-mode-btn]').forEach((b) =>
        b.addEventListener('click', () => this.setMode(b.dataset.cyModeBtn))
      );
      this.toolbar.querySelectorAll('[data-cy-shape-btn]').forEach((b) =>
        b.addEventListener('click', () => this.setShape(b.dataset.cyShapeBtn))
      );
      this.toolbar.querySelectorAll('[data-cy-format-btn]').forEach((b) =>
        b.addEventListener('click', () => this.setFormat(b.dataset.cyFormatBtn))
      );
      const q = this.toolbar.querySelector('[data-cy-quality]');
      q.addEventListener('input', () => {
        this.quality = parseFloat(q.value);
        this.toolbar.querySelector('[data-cy-quality-val]').textContent = Math.round(this.quality * 100);
        if (this.image) this.render();
      });
      Object.entries(this.coordInputs).forEach(([k, inp]) => {
        inp.addEventListener('change', () => this._coordsFromInputs());
      });
      this.toolbar.querySelector('[data-cy-clear]').addEventListener('click', () => this.reset());
    }

    _bindPicker() {
      const click = (e) => {
        if (e.target.closest('[data-cy-pick]') || e.currentTarget === this.picker) {
          this.input.click();
        }
      };
      this.picker.querySelector('[data-cy-pick]').addEventListener('click', () => this.input.click());
      if (this.uiMode === 'dropzone') {
        this.picker.addEventListener('click', (e) => {
          if (e.target.closest('[data-cy-pick]')) return;
          this.input.click();
        });
        ['dragenter', 'dragover'].forEach((ev) =>
          this.picker.addEventListener(ev, (e) => { e.preventDefault(); this.picker.classList.add('is-over'); })
        );
        ['dragleave', 'drop'].forEach((ev) =>
          this.picker.addEventListener(ev, (e) => { e.preventDefault(); this.picker.classList.remove('is-over'); })
        );
        this.picker.addEventListener('drop', (e) => {
          const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
          if (file) this.loadFile(file);
        });
      }
    }

    _bindSamples() {
      const node = this.root.querySelector('[data-cy-samples]');
      if (!node) return;
      node.querySelectorAll('[data-cy-sample]').forEach((btn) => {
        btn.addEventListener('click', () => this.loadSample(this.samples[parseInt(btn.dataset.cySample, 10)]));
      });
    }

    _bindNativeInput() {
      this.input.addEventListener('change', () => {
        if (this.input._cyProcessed) { this.input._cyProcessed = false; return; }
        const file = this.input.files && this.input.files[0];
        if (file) this.loadFile(file);
      });
    }

    // ───── state setters ─────
    setMode(mode) {
      if (!MODES.includes(mode) || mode === this.mode) return;
      this.mode = mode;
      this.root.dataset.cyMode = mode;
      this._activate('[data-cy-mode-btn]', 'cyModeBtn', mode);
      this._applyAccentMode();
      this._refreshLayout();
    }
    setShape(shape) {
      if (!SHAPES[shape] || shape === this.shape) return;
      this.shape = shape;
      this._activate('[data-cy-shape-btn]', 'cyShapeBtn', shape);
      // changing aspect — reset crop frame
      if (this.image) this._initCropFrame();
      this._refreshLayout();
    }
    setFormat(fmt) {
      if (!FORMATS.includes(fmt) || fmt === this.format) return;
      this.format = fmt;
      this._activate('[data-cy-format-btn]', 'cyFormatBtn', fmt);
      this._updateQualityVisibility();
      if (this.image) this.render();
    }
    _activate(sel, prop, val) {
      this.toolbar.querySelectorAll(sel).forEach((b) =>
        b.classList.toggle('is-active', b.dataset[prop] === val)
      );
    }
    _updateQualityVisibility() {
      this.qualityGrp.hidden = !this.qualityApplies;
    }
    _applyAccentMode() {
      this.root.classList.toggle('cy-root--fit', this.mode === 'fit');
    }

    // ───── load + render ─────
    async loadFile(file) {
      if (!file || !file.type || !file.type.startsWith('image/')) return;
      this.fileName = file.name || 'image';
      let bitmap;
      try {
        bitmap = await (window.createImageBitmap
          ? createImageBitmap(file, { imageOrientation: 'from-image' })
          : loadImageElement(file));
      } catch (_e) {
        bitmap = await loadImageElement(file);
      }
      this.image = bitmap;
      this._initCropFrame();
      this._showWorkspace();
      this._refreshLayout();
    }

    async loadSample(sample) {
      if (!sample || !sample.src) return;
      try {
        const res  = await fetch(sample.src);
        const blob = await res.blob();
        const file = new File([blob], (sample.name || 'sample') + '.' + (blob.type.split('/')[1] || 'png'), { type: blob.type });
        await this.loadFile(file);
      } catch (e) {
        console.warn('[croppy] sample load failed', e);
      }
    }

    reset() {
      this.image    = null;
      this.fileName = null;
      this.crop     = null;
      this.workspace.innerHTML = '';
      this.workspace.hidden = true;
      this.picker.hidden = false;
      this.toolbar.hidden = true;
      try { this.input.value = ''; } catch (_e) {}
    }

    _showWorkspace() {
      this.picker.hidden = true;
      this.workspace.hidden = false;
      this.toolbar.hidden = false;
    }

    // Decide whether to show preview-only OR interactive cropper, then render.
    _refreshLayout() {
      if (!this.image) return;
      this.workspace.innerHTML = '';
      if (this.isInteractive) this._mountInteractiveCropper();
      else this._mountPreviewOnly();
      this.coordsGrp.hidden = !this.isInteractive;
      this.render();
    }

    _mountPreviewOnly() {
      this.workspace.classList.remove('cy-workspace--interactive');
      this.previewWrap = document.createElement('div');
      this.previewWrap.className = 'cy-preview';
      this.workspace.appendChild(this.previewWrap);
    }

    _mountInteractiveCropper() {
      this.workspace.classList.add('cy-workspace--interactive');
      this.workspace.innerHTML = `
        <div class="cy-source" data-cy-source>
          <canvas data-cy-source-canvas></canvas>
          <div class="cy-cropframe" data-cy-cropframe>
            <span class="cy-handle cy-handle--nw" data-cy-handle="nw"></span>
            <span class="cy-handle cy-handle--ne" data-cy-handle="ne"></span>
            <span class="cy-handle cy-handle--sw" data-cy-handle="sw"></span>
            <span class="cy-handle cy-handle--se" data-cy-handle="se"></span>
          </div>
        </div>
        <div class="cy-preview cy-preview--small"></div>
      `;
      this.sourceWrap   = this.workspace.querySelector('[data-cy-source]');
      this.sourceCanvas = this.workspace.querySelector('[data-cy-source-canvas]');
      this.cropFrame    = this.workspace.querySelector('[data-cy-cropframe]');
      this.previewWrap  = this.workspace.querySelector('.cy-preview');

      this._drawSource();
      this._bindCropFrame();
    }

    _initCropFrame() {
      if (!this.image) { this.crop = null; return; }
      const iw = this.image.width, ih = this.image.height;
      const t  = this.target;
      const ar = t.w / t.h;
      // Largest centered rect with target aspect inside source.
      let w, h;
      if (iw / ih > ar) { h = ih; w = h * ar; }
      else              { w = iw; h = w / ar; }
      this.crop = {
        x: Math.round((iw - w) / 2),
        y: Math.round((ih - h) / 2),
        w: Math.round(w),
        h: Math.round(h),
      };
    }

    _drawSource() {
      if (!this.image) return;
      const wrapRect = this.sourceWrap.getBoundingClientRect();
      const maxW = Math.max(120, wrapRect.width  || 600);
      const maxH = Math.max(120, wrapRect.height || 400);
      const iw = this.image.width, ih = this.image.height;
      const k  = Math.min(maxW / iw, maxH / ih);
      const sw = Math.round(iw * k);
      const sh = Math.round(ih * k);
      this._sourceScale = k;
      this.sourceCanvas.width  = sw;
      this.sourceCanvas.height = sh;
      const sctx = this.sourceCanvas.getContext('2d');
      sctx.clearRect(0, 0, sw, sh);
      sctx.drawImage(this.image, 0, 0, sw, sh);
      this._positionCropFrame();
    }

    _positionCropFrame() {
      if (!this.crop || !this.cropFrame) return;
      const k = this._sourceScale;
      this.cropFrame.style.left   = (this.crop.x * k) + 'px';
      this.cropFrame.style.top    = (this.crop.y * k) + 'px';
      this.cropFrame.style.width  = (this.crop.w * k) + 'px';
      this.cropFrame.style.height = (this.crop.h * k) + 'px';
      this._coordsToInputs();
    }

    _coordsToInputs() {
      if (!this.crop) return;
      Object.entries(this.crop).forEach(([k, v]) => {
        if (this.coordInputs[k] && document.activeElement !== this.coordInputs[k]) {
          this.coordInputs[k].value = v;
        }
      });
    }

    _coordsFromInputs() {
      if (!this.crop || !this.image) return;
      const iw = this.image.width, ih = this.image.height;
      const t  = this.target;
      const ar = t.w / t.h;
      const next = {
        x: clampInt(this.coordInputs.x.value, 0, iw - 1, this.crop.x),
        y: clampInt(this.coordInputs.y.value, 0, ih - 1, this.crop.y),
        w: clampInt(this.coordInputs.w.value, 10, iw,    this.crop.w),
        h: clampInt(this.coordInputs.h.value, 10, ih,    this.crop.h),
      };
      // Preserve aspect (width drives height).
      next.h = Math.round(next.w / ar);
      // Clamp into bounds.
      next.x = Math.min(next.x, iw - next.w);
      next.y = Math.min(next.y, ih - next.h);
      this.crop = next;
      this._positionCropFrame();
      this.render();
    }

    _bindCropFrame() {
      const start = (e) => {
        const handle = e.target.closest('[data-cy-handle]');
        const kind = handle ? handle.dataset.cyHandle : 'move';
        this._drag = {
          kind,
          startX: e.clientX,
          startY: e.clientY,
          init: Object.assign({}, this.crop),
        };
        this.cropFrame.setPointerCapture && this.cropFrame.setPointerCapture(e.pointerId);
        e.preventDefault();
      };
      const move = (e) => {
        if (!this._drag) return;
        const k = this._sourceScale;
        const dx = (e.clientX - this._drag.startX) / k;
        const dy = (e.clientY - this._drag.startY) / k;
        this._applyDrag(dx, dy);
        this._positionCropFrame();
        this._renderOutputOnly();
      };
      const end = () => {
        if (!this._drag) return;
        this._drag = null;
        this.render();    // commit (update file blob too)
      };
      this.cropFrame.addEventListener('pointerdown', start);
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    }

    _applyDrag(dx, dy) {
      const init = this._drag.init;
      const iw = this.image.width, ih = this.image.height;
      const t  = this.target;
      const ar = t.w / t.h;
      let { x, y, w, h } = init;

      if (this._drag.kind === 'move') {
        x = clampN(init.x + dx, 0, iw - w);
        y = clampN(init.y + dy, 0, ih - h);
      } else {
        // Corner resize, aspect locked. Pin the OPPOSITE corner.
        const right  = init.x + init.w;
        const bottom = init.y + init.h;
        const pin = {
          nw: { x: right,  y: bottom },
          ne: { x: init.x, y: bottom },
          sw: { x: right,  y: init.y },
          se: { x: init.x, y: init.y },
        }[this._drag.kind];
        // Desired new opposite point under cursor:
        let cx, cy;
        if (this._drag.kind === 'nw') { cx = init.x + dx; cy = init.y + dy; }
        if (this._drag.kind === 'ne') { cx = right  + dx; cy = init.y + dy; }
        if (this._drag.kind === 'sw') { cx = init.x + dx; cy = bottom + dy; }
        if (this._drag.kind === 'se') { cx = right  + dx; cy = bottom + dy; }
        let nw = Math.abs(cx - pin.x);
        let nh = Math.abs(cy - pin.y);
        // Lock to aspect: take the larger projection.
        if (nw / nh > ar) nw = nh * ar; else nh = nw / ar;
        // Re-derive box from pin + new size.
        x = Math.min(pin.x, pin.x - Math.sign(pin.x - cx) * nw);
        y = Math.min(pin.y, pin.y - Math.sign(pin.y - cy) * nh);
        w = nw;
        h = nh;
        // Clamp inside source.
        if (x < 0)        { w += x; h = w / ar; x = 0; }
        if (y < 0)        { h += y; w = h * ar; y = 0; }
        if (x + w > iw)   { w = iw - x; h = w / ar; }
        if (y + h > ih)   { h = ih - y; w = h * ar; }
        if (w < 10)       { w = 10; h = w / ar; }
      }
      this.crop = {
        x: Math.round(x), y: Math.round(y),
        w: Math.round(w), h: Math.round(h),
      };
    }

    // Just paint the small output thumbnail — fast path during drag.
    _renderOutputOnly() {
      this._drawOutputCanvas();
      this._showPreview();
    }

    // Full render: output canvas → preview img → file swap.
    render() {
      if (!this.image) return;
      this._drawOutputCanvas();
      this._showPreview();
      this._swapInputFiles();
    }

    _drawOutputCanvas() {
      const { w, h } = this.target;
      const iw = this.image.width, ih = this.image.height;

      // Resolve source rect: explicit crop in interactive fill, else full image.
      const useCrop = this.isInteractive && this.crop;
      const sx = useCrop ? this.crop.x : 0;
      const sy = useCrop ? this.crop.y : 0;
      const sw = useCrop ? this.crop.w : iw;
      const sh = useCrop ? this.crop.h : ih;

      let cw, ch, dx = 0, dy = 0, dw, dh;
      if (this.mode === 'resize') {
        const k = Math.min(w / sw, h / sh, 1);
        cw = Math.round(sw * k); ch = Math.round(sh * k);
        dw = cw; dh = ch;
      } else if (this.mode === 'fit') {
        cw = w; ch = h;
        const k = Math.min(w / sw, h / sh);
        dw = sw * k; dh = sh * k;
        dx = (w - dw) / 2; dy = (h - dh) / 2;
      } else { // fill
        cw = w; ch = h;
        if (useCrop) {
          // Source already matches target aspect; scale straight in.
          dw = w; dh = h;
        } else {
          const k = Math.max(w / sw, h / sh);
          dw = sw * k; dh = sh * k;
          dx = (w - dw) / 2; dy = (h - dh) / 2;
        }
      }
      this.canvas.width = cw;
      this.canvas.height = ch;
      this.ctx.clearRect(0, 0, cw, ch);
      if (this.mode === 'fit') {
        const accent = getComputedStyle(this.root).getPropertyValue('--croppy-accent').trim() || '#0284c7';
        this.ctx.fillStyle = accent;
        this.ctx.fillRect(0, 0, cw, ch);
      }
      this.ctx.drawImage(this.image, sx, sy, sw, sh, dx, dy, dw, dh);
    }

    _showPreview() {
      const cw = this.canvas.width, ch = this.canvas.height;
      const url = this.canvas.toDataURL('image/png');
      this.previewWrap.innerHTML = '';
      const frame = document.createElement('div');
      frame.className = 'cy-preview__frame';
      frame.style.aspectRatio = `${cw} / ${ch}`;
      const img = document.createElement('img');
      img.alt = '';
      img.src = url;
      frame.appendChild(img);
      this.previewWrap.appendChild(frame);
    }

    _swapInputFiles() {
      const fmt     = this.format;
      const quality = this.qualityApplies ? this.quality : undefined;
      this.canvas.toBlob((blob) => {
        if (!blob) return;
        const name = renameFor(this.fileName, fmt);
        const file = new File([blob], name, { type: fmt });
        try {
          const dt = new DataTransfer();
          dt.items.add(file);
          this.input._cyProcessed = true;
          this.input.files = dt.files;
          this._updateMeta(blob.size);
        } catch (e) {
          this.input.dataset.cyDataurl = this.canvas.toDataURL(fmt, quality);
          this._updateMeta(null);
        }
      }, fmt, quality);
    }

    _updateMeta(bytes) {
      const { w, h } = { w: this.canvas.width, h: this.canvas.height };
      const size = bytes == null ? '' : ' · ' + humanBytes(bytes);
      this.metaEl.textContent = `${w} × ${h}${size}`;
    }
  }

  // ───────────────────────────────────────────────────────────────────────
  //  Helpers
  // ───────────────────────────────────────────────────────────────────────
  function pickFrom(v, list, dflt) { return list.includes(v) ? v : dflt; }
  function clamp(v, lo, hi, dflt) {
    const n = parseFloat(v);
    if (Number.isNaN(n)) return dflt;
    return Math.min(hi, Math.max(lo, n));
  }
  function clampN(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function clampInt(v, lo, hi, dflt) {
    const n = parseInt(v, 10);
    if (Number.isNaN(n)) return dflt;
    return Math.min(hi, Math.max(lo, n));
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  }
  function humanBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }
  function renameFor(originalName, mimeType) {
    const ext = (mimeType.split('/')[1] || 'png').replace('jpeg', 'jpg');
    if (!originalName) return `image.${ext}`;
    const base = originalName.replace(/\.[^.]+$/, '');
    return `${base}.${ext}`;
  }
  function isSafeSampleUrl(u) {
    if (typeof u !== 'string' || !u) return false;
    return /^(https?:|data:image\/|blob:|\/|\.\/|\.\.\/)/i.test(u);
  }
  function parseSamples(raw) {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((s) => s && isSafeSampleUrl(s.src)) // drop unsafe URLs
          .map((s) => ({
            src: s.src,
            name: s.name || '',
            thumb: isSafeSampleUrl(s.thumb) ? s.thumb : s.src,
          }));
      }
    } catch (_e) { /* fall through to whitespace split */ }
    return raw.split(/\s+/).filter(isSafeSampleUrl).map((src, i) => ({ // drop unsafe URLs
      src, name: 'Sample ' + (i + 1), thumb: src,
    }));
  }
  function loadImageElement(file) {
    return new Promise((res, rej) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload  = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = (e) => { URL.revokeObjectURL(url); rej(e); };
      img.src = url;
    });
  }

  // Boot
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => initAll());
    } else {
      initAll();
    }
  }
  return Croppy;
});
