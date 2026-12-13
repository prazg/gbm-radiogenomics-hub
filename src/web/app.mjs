import {
  parseNifti1,
  parseNifti1Async,
  extractOrthogonalSlices,
  renderSliceToRGBA,
  synthesizeGbmCaseVolumes
} from './core/nifti.mjs';

import {
  filterContentByAudience,
  queryCohorts,
  generateCohortManifest,
  rankBenchmarks,
  computeSpatialDoseProfile,
  simulateRadiogenomicSensitivity,
  filterObservatory
} from './core/engines.mjs';

const DATA_PATHS = {
  audiences: './data/audiences.json',
  volumeManifest: './data/volumes/manifest.json',
  visualReference: './data/visual-reference.json',
  pathwayStages: './data/pathway-stages.json',
  cohorts: './data/cohorts.json',
  benchmarks: './data/benchmarks.json',
  spatialHabitats: './data/spatial-habitats.json',
  observatory: './data/observatory.json'
};

const MODULE_LABELS = {
  'visual-hub': '01. 3D MRI & Visual Hub',
  pathway: '02. 6-Stage Pathway',
  cohorts: '03. Cohort Harmonizer',
  benchmarks: '04. Benchmark Leaderboard',
  spatial: '05. Spatial & Dosiomics',
  sandbox: '06. Sensitivity & SHAP',
  observatory: '07. Living Observatory'
};

const HABITAT_LABELS = {
  0: 'Parenchyma / Background',
  1: '1: Necrotic Core',
  2: '2: Enhancing Rim (MVP)',
  3: '3: Infiltrative FLAIR Edema'
};

const state = {
  audience: 'all',
  datasets: {
    audiences: [],
    volumeManifest: [],
    visualReference: [],
    pathwayStages: [],
    cohorts: [],
    benchmarks: [],
    spatialHabitats: [],
    observatory: []
  },
  viewer: {
    caseId: '',
    isCustomVolume: false,
    customFileName: '',
    sequence: 't1c',
    colormap: 'auto',
    showSeg: true,
    segOpacity: 0.42,
    showIsodose: false,
    coords: { x: 24, y: 28, z: 20 },
    windowCenter: 50,
    windowWidth: 100,
    activeVolume: null,
    segVolume: null,
    doseVolume: null,
    axisOrientation: {
      axialFlipX: false,
      axialFlipY: false,
      coronalFlipX: false,
      coronalFlipZ: false,
      sagittalFlipY: false,
      sagittalFlipZ: false
    },
    viewportRects: {}
  },
  pathwayIndex: 0,
  spatial: {
    selectedZoneId: 'enhancing-rim',
    boostGy: 60,
    standardGy: 46,
    fractions: 30
  }
};

const volumeCache = new Map();
const offscreenCanvases = {};
let toastTimer = null;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message) {
  const el = document.getElementById('app-status-toast');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3400);
}

function normalizeRelativeAssetUrl(rawPath) {
  if (!rawPath) return '';
  if (/^https?:\/\//i.test(rawPath)) return rawPath;
  if (rawPath.startsWith('./')) return rawPath;
  return `./${rawPath.replace(/^\/+/, '')}`;
}

function normalizeSequenceKey(raw) {
  const s = String(raw || 't1c').toLowerCase();
  if (s.includes('rcbv') || s.includes('dsc') || s.includes('perf')) return 'rcbv';
  if (s.includes('adc') || s.includes('dwi') || s.includes('diff')) return 'adc';
  if (s.includes('flair')) return 'flair';
  if (s.includes('t2') && !s.includes('t1')) return 't2';
  return 't1c';
}

function detectSliceOrientation() {
  try {
    const probeData = new Float32Array([0, 1, 10, 11, 100, 101, 110, 111]);
    const probeVol = { dims: [2, 2, 2], voxelSize: [1, 1, 1], datatype: 16, data: probeData, min: 0, max: 111 };
    const slices = extractOrthogonalSlices(probeVol, { x: 0, y: 0, z: 0 });
    state.viewer.axisOrientation = {
      axialFlipX: (slices.axial.values[0] % 10) === 1,
      axialFlipY: Math.floor((slices.axial.values[0] % 100) / 10) === 1,
      coronalFlipX: (slices.coronal.values[0] % 10) === 1,
      coronalFlipZ: slices.coronal.values[0] >= 100,
      sagittalFlipY: Math.floor((slices.sagittal.values[0] % 100) / 10) === 1,
      sagittalFlipZ: slices.sagittal.values[0] >= 100
    };
  } catch {
    state.viewer.axisOrientation = {
      axialFlipX: false,
      axialFlipY: false,
      coronalFlipX: false,
      coronalFlipZ: false,
      sagittalFlipY: false,
      sagittalFlipZ: false
    };
  }
}

/**
 * Projects RAS voxel coordinates (+x = Right, +y = Anterior, +z = Superior)
 * onto radiological PACS canvas display indices matching viewport markers:
 *   - Axial:    Left = R (+x), Right = L (-x), Top = A (+y), Bottom = P (-y)
 *   - Coronal:  Left = R (+x), Right = L (-x), Top = S (+z), Bottom = I (-z)
 *   - Sagittal: Left = A (+y), Right = P (-y), Top = S (+z), Bottom = I (-z)
 */
export function projectVoxelToRadiologicalCanvas(plane, coords, dims, rawOrientation = {}) {
  const [nx, ny, nz] = dims;
  const x = clampCoord(coords.x, nx);
  const y = clampCoord(coords.y, ny);
  const z = clampCoord(coords.z, nz);

  if (plane === 'axial') {
    return {
      displayCol: nx - 1 - x,
      displayRow: ny - 1 - y,
      sliceWidth: nx,
      sliceHeight: ny,
      flipH: !rawOrientation.axialFlipX,
      flipV: !rawOrientation.axialFlipY
    };
  }
  if (plane === 'coronal') {
    return {
      displayCol: nx - 1 - x,
      displayRow: nz - 1 - z,
      sliceWidth: nx,
      sliceHeight: nz,
      flipH: !rawOrientation.coronalFlipX,
      flipV: !rawOrientation.coronalFlipZ
    };
  }
  if (plane === 'sagittal') {
    return {
      displayCol: ny - 1 - y,
      displayRow: nz - 1 - z,
      sliceWidth: ny,
      sliceHeight: nz,
      flipH: !rawOrientation.sagittalFlipY,
      flipV: !rawOrientation.sagittalFlipZ
    };
  }
  throw new Error(`Unsupported orthogonal plane: ${plane}`);
}

/**
 * Inverse mapping from radiological PACS canvas display column/row back to RAS voxel coordinates.
 */
export function unprojectRadiologicalCanvasToVoxel(plane, displayCol, displayRow, dims, _rawOrientation = {}) {
  const [nx, ny, nz] = dims;
  if (plane === 'axial') {
    return {
      x: nx - 1 - clampCoord(displayCol, nx),
      y: ny - 1 - clampCoord(displayRow, ny)
    };
  }
  if (plane === 'coronal') {
    return {
      x: nx - 1 - clampCoord(displayCol, nx),
      z: nz - 1 - clampCoord(displayRow, nz)
    };
  }
  if (plane === 'sagittal') {
    return {
      y: ny - 1 - clampCoord(displayCol, ny),
      z: nz - 1 - clampCoord(displayRow, nz)
    };
  }
  throw new Error(`Unsupported orthogonal plane: ${plane}`);
}

async function fetchJsonSafe(relUrl, fallback = []) {
  try {
    const response = await fetch(relUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${relUrl}`);
    return await response.json();
  } catch (err) {
    console.warn(`[GBM Hub] Could not fetch ${relUrl}:`, err.message);
    return fallback;
  }
}

function ensureParsedVolume(volOrBytes) {
  if (!volOrBytes) return null;
  if (volOrBytes.dims && volOrBytes.data) return volOrBytes;
  if (volOrBytes instanceof Uint8Array || volOrBytes instanceof ArrayBuffer) {
    return parseNifti1(volOrBytes);
  }
  return null;
}

async function loadCaseSequenceVolume(caseObj, seqKey) {
  if (!caseObj) return null;
  const cacheKey = `${caseObj.id}:${seqKey}`;
  if (volumeCache.has(cacheKey)) {
    return volumeCache.get(cacheKey);
  }

  const rawUrl = caseObj.sequences?.[seqKey];
  if (rawUrl) {
    try {
      const resp = await fetch(normalizeRelativeAssetUrl(rawUrl));
      if (resp.ok) {
        const buf = await resp.arrayBuffer();
        const parsed = await parseNifti1Async(buf);
        volumeCache.set(cacheKey, parsed);
        return parsed;
      }
    } catch (err) {
      console.warn(`[GBM Hub] Falling back to procedural NIfTI synthesis for ${cacheKey}:`, err.message);
    }
  }

  // Fallback to deterministic procedural synthesis if static volume file isn't present
  try {
    const synthBundle = synthesizeGbmCaseVolumes(caseObj.id);
    if (synthBundle && typeof synthBundle === 'object') {
      for (const [k, rawVol] of Object.entries(synthBundle)) {
        const parsedVol = ensureParsedVolume(rawVol);
        if (parsedVol) {
          volumeCache.set(`${caseObj.id}:${k.toLowerCase()}`, parsedVol);
        }
      }
      if (volumeCache.has(cacheKey)) {
        return volumeCache.get(cacheKey);
      }
    }
  } catch (err) {
    console.warn('[GBM Hub] Procedural fallback unavailable:', err.message);
  }
  return null;
}

function configureWindowLevelForVolume(vol) {
  if (!vol) return;
  const min = Number.isFinite(vol.min) ? vol.min : 0;
  const max = Number.isFinite(vol.max) && vol.max > min ? vol.max : min + 1;
  const range = max - min;
  const center = min + range * 0.5;
  const width = range;

  state.viewer.windowCenter = center;
  state.viewer.windowWidth = width;

  const wcInput = document.getElementById('window-center');
  const wwInput = document.getElementById('window-width');
  if (wcInput && wwInput) {
    const step = Math.max(Number((range / 200).toPrecision(3)), 0.001);
    wcInput.min = String(min - range * 0.25);
    wcInput.max = String(max + range * 0.25);
    wcInput.step = String(step);
    wcInput.value = String(center);

    wwInput.min = String(Math.max(step, range * 0.02));
    wwInput.max = String(range * 2.0);
    wwInput.step = String(step);
    wwInput.value = String(width);
  }
  updateWindowLevelLabels();
}

function updateWindowLevelLabels() {
  const wcVal = document.getElementById('window-center-val');
  const wwVal = document.getElementById('window-width-val');
  const fmt = (n) => (Math.abs(n) >= 20 ? n.toFixed(0) : n.toFixed(2));
  if (wcVal) wcVal.textContent = fmt(state.viewer.windowCenter);
  if (wwVal) wwVal.textContent = fmt(state.viewer.windowWidth);
}

function resolveEffectiveColormap() {
  if (state.viewer.colormap !== 'auto') return state.viewer.colormap;
  if (state.viewer.sequence === 'rcbv') return 'hot';
  if (state.viewer.sequence === 'adc') return 'cool';
  return 'grayscale';
}

function clampCoord(val, maxExclusive) {
  return Math.max(0, Math.min(maxExclusive - 1, Math.round(val)));
}

function syncSliceSliders() {
  const vol = state.viewer.activeVolume;
  if (!vol) return;
  const [nx, ny, nz] = vol.dims;
  state.viewer.coords.x = clampCoord(state.viewer.coords.x, nx);
  state.viewer.coords.y = clampCoord(state.viewer.coords.y, ny);
  state.viewer.coords.z = clampCoord(state.viewer.coords.z, nz);

  const sx = document.getElementById('slider-x');
  const sy = document.getElementById('slider-y');
  const sz = document.getElementById('slider-z');
  if (sx) {
    sx.max = String(nx - 1);
    sx.value = String(state.viewer.coords.x);
  }
  if (sy) {
    sy.max = String(ny - 1);
    sy.value = String(state.viewer.coords.y);
  }
  if (sz) {
    sz.max = String(nz - 1);
    sz.value = String(state.viewer.coords.z);
  }

  const lx = document.getElementById('label-slice-x');
  const ly = document.getElementById('label-slice-y');
  const lz = document.getElementById('label-slice-z');
  if (lx) lx.textContent = `X = ${state.viewer.coords.x} / ${nx - 1}`;
  if (ly) ly.textContent = `Y = ${state.viewer.coords.y} / ${ny - 1}`;
  if (lz) lz.textContent = `Z = ${state.viewer.coords.z} / ${nz - 1}`;
}

function getVoxelAt(vol, x, y, z) {
  if (!vol || !vol.data || !vol.dims) return null;
  const [nx, ny, nz] = vol.dims;
  if (x < 0 || x >= nx || y < 0 || y >= ny || z < 0 || z >= nz) return null;
  return vol.data[x + y * nx + z * nx * ny];
}

function drawSliceOnCanvas(plane, canvasEl, rendered, spacingH, spacingV, projection) {
  if (!canvasEl || !rendered || !projection) return;
  const ctx = canvasEl.getContext('2d');
  const cw = canvasEl.width;
  const ch = canvasEl.height;

  if (!offscreenCanvases[plane]) {
    offscreenCanvases[plane] = document.createElement('canvas');
  }
  const off = offscreenCanvases[plane];
  off.width = rendered.width;
  off.height = rendered.height;
  const offCtx = off.getContext('2d');
  const imgData = new ImageData(
    rendered.rgba instanceof Uint8ClampedArray ? rendered.rgba : new Uint8ClampedArray(rendered.rgba),
    rendered.width,
    rendered.height
  );
  offCtx.putImageData(imgData, 0, 0);

  ctx.fillStyle = '#02040a';
  ctx.fillRect(0, 0, cw, ch);

  const pad = 12;
  const physW = rendered.width * (spacingH || 1);
  const physH = rendered.height * (spacingV || 1);
  const scale = Math.min((cw - pad * 2) / physW, (ch - pad * 2) / physH);
  const drawW = physW * scale;
  const drawH = physH * scale;
  const drawX = (cw - drawW) * 0.5;
  const drawY = (ch - drawH) * 0.5;

  const { displayCol, displayRow, flipH = false, flipV = false } = projection;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.translate(drawX + (flipH ? drawW : 0), drawY + (flipV ? drawH : 0));
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  ctx.drawImage(off, 0, 0, drawW, drawH);
  ctx.restore();

  state.viewer.viewportRects[plane] = {
    drawX,
    drawY,
    drawW,
    drawH,
    sliceW: rendered.width,
    sliceH: rendered.height
  };

  // Draw crisp crosshair lines with open center reticle
  const px = drawX + ((displayCol + 0.5) / rendered.width) * drawW;
  const py = drawY + ((displayRow + 0.5) / rendered.height) * drawH;
  const gap = 7;

  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 3]);

  ctx.beginPath();
  ctx.moveTo(drawX, py);
  ctx.lineTo(Math.max(drawX, px - gap), py);
  ctx.moveTo(Math.min(drawX + drawW, px + gap), py);
  ctx.lineTo(drawX + drawW, py);

  ctx.moveTo(px, drawY);
  ctx.lineTo(px, Math.max(drawY, py - gap));
  ctx.moveTo(px, Math.min(drawY + drawH, py + gap));
  ctx.lineTo(px, drawY + drawH);
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
  ctx.beginPath();
  ctx.arc(px, py, 3.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function renderAllOrthogonalViews() {
  const vol = state.viewer.activeVolume;
  if (!vol) return;

  syncSliceSliders();
  const { coords } = state.viewer;
  const [dx, dy, dz] = vol.voxelSize || [1, 1, 1];

  const mainSlices = extractOrthogonalSlices(vol, coords);
  const hasMatchingSeg =
    state.viewer.showSeg &&
    state.viewer.segVolume &&
    state.viewer.segVolume.dims.every((d, i) => d === vol.dims[i]);
  const segSlices = hasMatchingSeg ? extractOrthogonalSlices(state.viewer.segVolume, coords) : null;

  const hasMatchingDose =
    state.viewer.showIsodose &&
    state.viewer.doseVolume &&
    state.viewer.doseVolume.dims.every((d, i) => d === vol.dims[i]);
  const doseSlices = hasMatchingDose ? extractOrthogonalSlices(state.viewer.doseVolume, coords) : null;

  const colormap = resolveEffectiveColormap();
  const commonOpts = {
    min: vol.min,
    max: vol.max,
    windowCenter: state.viewer.windowCenter,
    windowWidth: state.viewer.windowWidth,
    colormap,
    segOpacity: state.viewer.segOpacity,
    showIsodose: Boolean(hasMatchingDose)
  };

  const axialRGBA = renderSliceToRGBA(mainSlices.axial, {
    ...commonOpts,
    segSlice: segSlices ? segSlices.axial : null,
    doseSlice: doseSlices ? doseSlices.axial : null
  });
  const coronalRGBA = renderSliceToRGBA(mainSlices.coronal, {
    ...commonOpts,
    segSlice: segSlices ? segSlices.coronal : null,
    doseSlice: doseSlices ? doseSlices.coronal : null
  });
  const sagittalRGBA = renderSliceToRGBA(mainSlices.sagittal, {
    ...commonOpts,
    segSlice: segSlices ? segSlices.sagittal : null,
    doseSlice: doseSlices ? doseSlices.sagittal : null
  });

  const orient = state.viewer.axisOrientation;
  const axialProj = projectVoxelToRadiologicalCanvas('axial', coords, vol.dims, orient);
  const coronalProj = projectVoxelToRadiologicalCanvas('coronal', coords, vol.dims, orient);
  const sagittalProj = projectVoxelToRadiologicalCanvas('sagittal', coords, vol.dims, orient);

  drawSliceOnCanvas('axial', document.getElementById('canvas-axial'), axialRGBA, dx, dy, axialProj);
  drawSliceOnCanvas('coronal', document.getElementById('canvas-coronal'), coronalRGBA, dx, dz, coronalProj);
  drawSliceOnCanvas('sagittal', document.getElementById('canvas-sagittal'), sagittalRGBA, dy, dz, sagittalProj);

  updateVoxelReadout();
}

function updateVoxelReadout() {
  const vol = state.viewer.activeVolume;
  if (!vol) return;
  const { x, y, z } = state.viewer.coords;
  const [dx, dy, dz] = vol.voxelSize || [1, 1, 1];
  const val = getVoxelAt(vol, x, y, z);

  const coordsEl = document.getElementById('readout-coords');
  const dimsEl = document.getElementById('readout-dims');
  const intensityEl = document.getElementById('readout-intensity');
  const habitatEl = document.getElementById('readout-habitat');
  const doseEl = document.getElementById('readout-dose');

  if (coordsEl) coordsEl.textContent = `(${x}, ${y}, ${z})`;
  if (dimsEl) {
    dimsEl.textContent = `${vol.dims.join('×')} @ ${dx.toFixed(1)}×${dy.toFixed(1)}×${dz.toFixed(1)} mm`;
  }
  if (intensityEl) {
    const seqLabel = state.viewer.isCustomVolume ? 'Custom' : state.viewer.sequence.toUpperCase();
    intensityEl.textContent = val !== null && val !== undefined
      ? `${Number(val).toFixed(2)} (${seqLabel})`
      : '—';
  }
  if (habitatEl) {
    if (state.viewer.segVolume && state.viewer.segVolume.dims.every((d, i) => d === vol.dims[i])) {
      const segVal = Math.round(getVoxelAt(state.viewer.segVolume, x, y, z) || 0);
      habitatEl.textContent = HABITAT_LABELS[segVal] || `Label ${segVal}`;
    } else {
      habitatEl.textContent = state.viewer.isCustomVolume ? 'Custom Volume (No Mask)' : 'Not Loaded';
    }
  }
  if (doseEl) {
    if (state.viewer.doseVolume && state.viewer.doseVolume.dims.every((d, i) => d === vol.dims[i])) {
      const doseGy = Number(getVoxelAt(state.viewer.doseVolume, x, y, z) || 0);
      doseEl.textContent = `${doseGy.toFixed(1)} Gy`;
    } else {
      doseEl.textContent = '—';
    }
  }
}

async function selectExemplarCase(caseId, options = {}) {
  const manifest = state.datasets.volumeManifest;
  const caseObj = manifest.find((c) => c.id === caseId) || manifest[0];
  if (!caseObj) return;

  state.viewer.isCustomVolume = false;
  state.viewer.customFileName = '';
  state.viewer.caseId = caseObj.id;

  if (options.sequence) {
    state.viewer.sequence = normalizeSequenceKey(options.sequence);
  }
  if (typeof options.showSeg === 'boolean') {
    state.viewer.showSeg = options.showSeg;
    const segToggle = document.getElementById('toggle-seg');
    if (segToggle) segToggle.checked = options.showSeg;
  }
  if (typeof options.showIsodose === 'boolean') {
    state.viewer.showIsodose = options.showIsodose;
    const isoToggle = document.getElementById('toggle-isodose');
    if (isoToggle) isoToggle.checked = options.showIsodose;
  }

  const caseSelect = document.getElementById('case-select');
  if (caseSelect) caseSelect.value = caseObj.id;

  const returnBtn = document.getElementById('btn-return-exemplar');
  if (returnBtn) returnBtn.hidden = true;
  const customStatus = document.getElementById('custom-nifti-status');
  if (customStatus) customStatus.textContent = '';

  syncSequenceButtons();
  renderCaseMetadata(caseObj);

  const [mainVol, segVol, doseVol] = await Promise.all([
    loadCaseSequenceVolume(caseObj, state.viewer.sequence),
    loadCaseSequenceVolume(caseObj, 'seg'),
    loadCaseSequenceVolume(caseObj, 'rtdose')
  ]);

  state.viewer.activeVolume = mainVol;
  state.viewer.segVolume = segVol;
  state.viewer.doseVolume = doseVol;

  if (options.coords) {
    state.viewer.coords = { ...options.coords };
  } else if (caseObj.defaultCoords) {
    state.viewer.coords = { ...caseObj.defaultCoords };
  } else if (mainVol) {
    state.viewer.coords = {
      x: Math.floor(mainVol.dims[0] / 2),
      y: Math.floor(mainVol.dims[1] / 2),
      z: Math.floor(mainVol.dims[2] / 2)
    };
  }

  configureWindowLevelForVolume(mainVol);
  renderAllOrthogonalViews();
}

function renderCaseMetadata(caseObj) {
  const whoEl = document.getElementById('case-who-diagnosis');
  const bioEl = document.getElementById('case-biomarkers');
  const pearlEl = document.getElementById('case-clinical-pearl');
  const bxEl = document.getElementById('biopsy-targets');

  if (whoEl) whoEl.textContent = caseObj.whoDiagnosis || caseObj.title;
  if (bioEl) {
    const entries = Object.entries(caseObj.biomarkers || {});
    bioEl.innerHTML = entries
      .map(([k, v]) => `<span class="bio-chip"><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</span>`)
      .join('');
  }
  if (pearlEl) {
    pearlEl.textContent = caseObj.clinicalPearl || '';
    pearlEl.hidden = !caseObj.clinicalPearl;
  }
  if (bxEl) {
    const targets = caseObj.biopsyTargets || [];
    bxEl.innerHTML = targets
      .map(
        (t) =>
          `<button type="button" class="btn btn-xs btn-secondary" data-bx-x="${t.x}" data-bx-y="${t.y}" data-bx-z="${t.z}" data-bx-zone="${escapeHtml(t.zoneId || '')}">
            ${escapeHtml(t.label)}
          </button>`
      )
      .join('');
    bxEl.querySelectorAll('button[data-bx-x]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.viewer.coords = {
          x: Number(btn.dataset.bxX),
          y: Number(btn.dataset.bxY),
          z: Number(btn.dataset.bxZ)
        };
        state.viewer.showSeg = true;
        const segCheckbox = document.getElementById('toggle-seg');
        if (segCheckbox) segCheckbox.checked = true;
        renderAllOrthogonalViews();
        showToast(`Crosshair jumped to stereotactic target (${state.viewer.coords.x}, ${state.viewer.coords.y}, ${state.viewer.coords.z})`);
      });
    });
  }
}

function syncSequenceButtons() {
  document.querySelectorAll('#sequence-switcher .seg-btn').forEach((btn) => {
    const active = btn.dataset.seq === state.viewer.sequence && !state.viewer.isCustomVolume;
    btn.classList.toggle('is-active', active);
  });
}

async function handleCustomNiftiFile(file) {
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const parsed = await parseNifti1Async(buf);
    state.viewer.isCustomVolume = true;
    state.viewer.customFileName = file.name;
    state.viewer.activeVolume = parsed;
    state.viewer.segVolume = null;
    state.viewer.doseVolume = null;
    state.viewer.coords = {
      x: Math.floor(parsed.dims[0] / 2),
      y: Math.floor(parsed.dims[1] / 2),
      z: Math.floor(parsed.dims[2] / 2)
    };

    const statusEl = document.getElementById('custom-nifti-status');
    if (statusEl) {
      statusEl.textContent = `Loaded ${file.name} (${parsed.dims.join('×')})`;
    }
    const returnBtn = document.getElementById('btn-return-exemplar');
    if (returnBtn) returnBtn.hidden = false;

    const whoEl = document.getElementById('case-who-diagnosis');
    if (whoEl) whoEl.textContent = `Local User Volume: ${file.name}`;
    const bioEl = document.getElementById('case-biomarkers');
    if (bioEl) {
      bioEl.innerHTML = `
        <span class="bio-chip">Dims: ${parsed.dims.join('×')}</span>
        <span class="bio-chip">Range: [${parsed.min.toFixed(2)}, ${parsed.max.toFixed(2)}]</span>
        <span class="bio-chip">Datatype: ${parsed.datatype}</span>
      `;
    }
    const pearlEl = document.getElementById('case-clinical-pearl');
    if (pearlEl) {
      pearlEl.textContent = 'Parsed 100% locally in browser memory; zero network transfer occurred.';
      pearlEl.hidden = false;
    }

    syncSequenceButtons();
    configureWindowLevelForVolume(parsed);
    renderAllOrthogonalViews();
    showToast(`Loaded local NIfTI volume: ${file.name}`);
  } catch (err) {
    showToast(`Failed to parse NIfTI file: ${err.message}`);
  }
}

function bindCanvasNavigation() {
  const planes = ['axial', 'coronal', 'sagittal'];
  for (const plane of planes) {
    const canvas = document.getElementById(`canvas-${plane}`);
    if (!canvas) continue;

    let dragging = false;
    const updateFromEvent = (ev) => {
      const vol = state.viewer.activeVolume;
      const rectInfo = state.viewer.viewportRects[plane];
      if (!vol || !rectInfo) return;

      const bounds = canvas.getBoundingClientRect();
      const scaleX = canvas.width / bounds.width;
      const scaleY = canvas.height / bounds.height;
      const px = (ev.clientX - bounds.left) * scaleX;
      const py = (ev.clientY - bounds.top) * scaleY;

      const u = (px - rectInfo.drawX) / rectInfo.drawW;
      const v = (py - rectInfo.drawY) / rectInfo.drawH;
      if (u < 0 || u > 1 || v < 0 || v > 1) return;

      const displayCol = clampCoord(Math.floor(u * rectInfo.sliceW), rectInfo.sliceW);
      const displayRow = clampCoord(Math.floor(v * rectInfo.sliceH), rectInfo.sliceH);
      const nextAxes = unprojectRadiologicalCanvasToVoxel(
        plane,
        displayCol,
        displayRow,
        vol.dims,
        state.viewer.axisOrientation
      );
      Object.assign(state.viewer.coords, nextAxes);
      renderAllOrthogonalViews();
    };

    canvas.addEventListener('pointerdown', (ev) => {
      dragging = true;
      canvas.setPointerCapture(ev.pointerId);
      updateFromEvent(ev);
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (dragging) updateFromEvent(ev);
    });
    canvas.addEventListener('pointerup', () => {
      dragging = false;
    });
    canvas.addEventListener('pointercancel', () => {
      dragging = false;
    });
  }
}

/* ========================================================================= */
/* Audience Role Switcher & Quick-Start Banner                               */
/* ========================================================================= */
function renderAudienceBanner() {
  const badgeEl = document.getElementById('audience-banner-badge');
  const titleEl = document.getElementById('audience-banner-title');
  const taglineEl = document.getElementById('audience-banner-tagline');
  const jumpsEl = document.getElementById('audience-primary-jumps');
  const listEl = document.getElementById('audience-takeaways-list');

  const navLinks = document.querySelectorAll('#module-nav-links .nav-link');

  if (state.audience === 'all') {
    if (badgeEl) badgeEl.textContent = 'All Roles • Multidisciplinary View';
    if (titleEl) titleEl.textContent = 'Unified Glioblastoma Radiogenomics Workstation';
    if (taglineEl) {
      taglineEl.textContent =
        'Bridging multiparametric MRI phenotypes, spatial intratumoral transcriptomics, radiotherapy dosiomics, and leakage-free deep learning validation across the WHO CNS5 glioblastoma care continuum.';
    }
    if (jumpsEl) {
      jumpsEl.innerHTML = Object.entries(MODULE_LABELS)
        .map(([id, label]) => `<a href="#${id}" class="btn btn-xs btn-ghost">${escapeHtml(label)}</a>`)
        .join('');
    }
    if (listEl) {
      listEl.innerHTML = [
        'Explore 3D multiparametric MRI cases with habitat segmentation, RT isodose contours, or local NIfTI files.',
        'Audit multi-center generalization gaps and patient-level leakage hygiene across canonical GBM tasks.',
        'Harmonize TCIA, GDC, CPTAC, Ivy-GAP, and GLASS cohorts into ready-to-run manifest & Python scripts.'
      ]
        .map((item) => `<li>${escapeHtml(item)}</li>`)
        .join('');
    }
    navLinks.forEach((link) => {
      link.classList.remove('is-primary-module', 'is-dimmed-module');
    });
    return;
  }

  const aud = state.datasets.audiences.find((a) => a.id === state.audience);
  if (!aud) return;

  if (badgeEl) badgeEl.textContent = aud.shortLabel || aud.id;
  if (titleEl) titleEl.textContent = aud.title;
  if (taglineEl) taglineEl.textContent = aud.tagline;

  const primaries = aud.primaryModules || [];
  if (jumpsEl) {
    jumpsEl.innerHTML = primaries
      .map(
        (modId) =>
          `<a href="#${escapeHtml(modId)}" class="btn btn-xs btn-primary">Jump to ${escapeHtml(MODULE_LABELS[modId] || modId)}</a>`
      )
      .join('');
  }
  if (listEl) {
    listEl.innerHTML = (aud.keyTakeaways || [])
      .map((t) => `<li>${escapeHtml(t)}</li>`)
      .join('');
  }

  navLinks.forEach((link) => {
    const mod = link.dataset.module;
    const isPrimary = primaries.includes(mod);
    link.classList.toggle('is-primary-module', isPrimary);
    link.classList.toggle('is-dimmed-module', !isPrimary);
  });
}

function renderAudiencePills(audiences = []) {
  return (audiences || [])
    .map((role) => `<span class="role-tag role-${escapeHtml(role)}">${escapeHtml(role)}</span>`)
    .join('');
}

/* ========================================================================= */
/* Section 1B: Visual Phenotype Reference Cards                              */
/* ========================================================================= */
function renderVisualReferenceCards() {
  const grid = document.getElementById('visual-reference-grid');
  const countEl = document.getElementById('visual-ref-count');
  if (!grid) return;

  const filtered = filterContentByAudience(state.datasets.visualReference, state.audience);
  if (countEl) countEl.textContent = `${filtered.length} imaging sign${filtered.length === 1 ? '' : 's'}`;

  grid.innerHTML = filtered
    .map((card) => {
      const genomics = Array.isArray(card.associatedGenomics)
        ? card.associatedGenomics.join(', ')
        : card.associatedGenomics;
      return `
        <article class="ref-card">
          <div>
            <div class="card-top-meta">
              <span class="badge badge-role">${escapeHtml(card.primaryModality)}</span>
              <div class="section-audience-tags">${renderAudiencePills(card.audiences)}</div>
            </div>
            <h4>${escapeHtml(card.signName)}</h4>
            <div class="ref-detail-list">
              <div><strong>Genomic Association:</strong> ${escapeHtml(genomics)}</div>
              <div><strong>Diagnostic Accuracy:</strong> ${escapeHtml(card.sensitivitySpecificityNote)}</div>
              <div><strong>Clinical Action:</strong> ${escapeHtml(card.clinicalAction)}</div>
            </div>
          </div>
          <button
            type="button"
            class="btn btn-sm btn-secondary btn-load-sign"
            data-case-id="${escapeHtml(card.linkedCaseId)}"
            data-seq="${escapeHtml(card.preferredSequence)}"
          >
            Load Sign in 3D Viewer (${escapeHtml(card.preferredSequence)})
          </button>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('.btn-load-sign').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await selectExemplarCase(btn.dataset.caseId, {
        sequence: btn.dataset.seq,
        showSeg: true
      });
      document.getElementById('visual-hub')?.scrollIntoView({ behavior: 'smooth' });
      showToast(`Loaded "${btn.dataset.caseId}" (${btn.dataset.seq}) in 3-Plane Viewer`);
    });
  });
}

/* ========================================================================= */
/* Section 2: 6-Stage Patient-Pathway Navigator                              */
/* ========================================================================= */
function renderPathwaySection() {
  const stages = state.datasets.pathwayStages;
  const stepper = document.getElementById('pathway-stepper');
  const detail = document.getElementById('pathway-detail');
  if (!stepper || !detail || !stages.length) return;

  state.pathwayIndex = Math.max(0, Math.min(stages.length - 1, state.pathwayIndex));
  const activeStage = stages[state.pathwayIndex];

  stepper.innerHTML = stages
    .map((st, idx) => {
      const isRoleMatch =
        state.audience === 'all' || (st.audiences || []).includes(state.audience);
      return `
        <button
          type="button"
          role="tab"
          aria-selected="${idx === state.pathwayIndex}"
          class="stage-step-btn ${idx === state.pathwayIndex ? 'is-active' : ''}"
          data-stage-idx="${idx}"
          style="${!isRoleMatch ? 'opacity:0.62' : ''}"
        >
          <span class="step-num">STAGE 0${escapeHtml(st.stageNumber || idx + 1)}</span>
          <span class="step-title">${escapeHtml(st.title)}</span>
        </button>
      `;
    })
    .join('');

  stepper.querySelectorAll('.stage-step-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.pathwayIndex = Number(btn.dataset.stageIdx);
      renderPathwaySection();
    });
  });

  const formatListOrText = (val) => {
    if (Array.isArray(val)) {
      return `<ul>${val.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
    }
    return `<p style="margin:0">${escapeHtml(val)}</p>`;
  };

  const preset = activeStage.viewerPreset || {};
  detail.innerHTML = `
    <div class="subsection-header">
      <div>
        <span class="section-kicker">Stage 0${escapeHtml(activeStage.stageNumber)} &bull; ${escapeHtml(activeStage.subtitle || '')}</span>
        <h3>${escapeHtml(activeStage.title)}</h3>
      </div>
      <div class="section-audience-tags">${renderAudiencePills(activeStage.audiences)}</div>
    </div>

    <div class="question-callout">
      <strong>Core Clinical &amp; Translational Question:</strong> ${escapeHtml(activeStage.clinicalQuestion)}
    </div>

    <div class="pathway-detail-grid">
      <div>
        <span class="mini-heading">Imaging Modalities</span>
        <div class="chip-list">
          ${(activeStage.imagingModalities || []).map((m) => `<span class="chip">${escapeHtml(m)}</span>`).join('')}
        </div>

        <span class="mini-heading">Molecular &amp; Omics Assays</span>
        <div class="chip-list">
          ${(activeStage.omicsModalities || []).map((m) => `<span class="chip">${escapeHtml(m)}</span>`).join('')}
        </div>

        <span class="mini-heading">WHO CNS5 Key Biomarkers</span>
        <div class="chip-list">
          ${(activeStage.keyBiomarkers || []).map((b) => `<span class="bio-chip">${escapeHtml(b)}</span>`).join('')}
        </div>
      </div>

      <div style="display:flex;flex-direction:column;justify-content:space-between;gap:12px">
        <div>
          <span class="mini-heading">Clinical Impact</span>
          <div class="muted-text" style="color:var(--text-secondary);margin-bottom:10px">
            ${formatListOrText(activeStage.clinicalImpact)}
          </div>

          <div class="pitfall-callout">
            <strong>Methodological &amp; Clinical Pitfalls:</strong>
            ${formatListOrText(activeStage.pitfalls)}
          </div>
        </div>

        <div>
          <button type="button" id="btn-pathway-preset" class="btn btn-sm btn-primary">
            View Stage 0${escapeHtml(activeStage.stageNumber)} Preset in 3D MRI Hub &uarr;
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-pathway-preset')?.addEventListener('click', async () => {
    await selectExemplarCase(preset.caseId, {
      sequence: preset.sequence,
      showSeg: Boolean(preset.showSeg),
      showIsodose: Boolean(preset.showIsodose)
    });
    document.getElementById('visual-hub')?.scrollIntoView({ behavior: 'smooth' });
    showToast(`Applied Stage 0${activeStage.stageNumber} preset (${preset.caseId} • ${preset.sequence})`);
  });
}

/* ========================================================================= */
/* Section 3: Multi-Cohort Metadata Harmonizer & Cohort Builder              */
/* ========================================================================= */
function initCohortFilterCheckboxes() {
  const cohorts = state.datasets.cohorts;
  const mriWrap = document.getElementById('cohort-mri-checkboxes');
  const omicsWrap = document.getElementById('cohort-omics-checkboxes');
  if (!mriWrap || !omicsWrap) return;

  const uniqueMri = [...new Set(cohorts.flatMap((c) => c.mriModalities || []))];
  const uniqueOmics = [...new Set(cohorts.flatMap((c) => c.omicsModalities || []))];

  mriWrap.innerHTML = uniqueMri
    .map(
      (m) => `
        <label class="checkbox-pill">
          <input type="checkbox" name="cohort-mri" value="${escapeHtml(m)}" />
          <span>${escapeHtml(m)}</span>
        </label>
      `
    )
    .join('');

  omicsWrap.innerHTML = uniqueOmics
    .map(
      (o) => `
        <label class="checkbox-pill">
          <input type="checkbox" name="cohort-omics" value="${escapeHtml(o)}" />
          <span>${escapeHtml(o)}</span>
        </label>
      `
    )
    .join('');

  mriWrap.querySelectorAll('input').forEach((el) => el.addEventListener('change', renderCohortsSection));
  omicsWrap.querySelectorAll('input').forEach((el) => el.addEventListener('change', renderCohortsSection));
}

function getCohortCriteria() {
  const requiredMri = [...document.querySelectorAll('input[name="cohort-mri"]:checked')].map((i) => i.value);
  const requiredOmics = [...document.querySelectorAll('input[name="cohort-omics"]:checked')].map((i) => i.value);
  const longitudinalOnly = Boolean(document.getElementById('cohort-longitudinal')?.checked);
  const requireRtDose = Boolean(document.getElementById('cohort-rtdose')?.checked);
  const requireWsi = Boolean(document.getElementById('cohort-wsi')?.checked);

  return {
    requiredMri,
    requiredOmics,
    longitudinalOnly,
    requireRtDose,
    requireWsi,
    audience: state.audience
  };
}

function formatModalityCoverage(cov, matchedCohorts) {
  if (!cov) return `${matchedCohorts.length} harmonized collections`;
  if (typeof cov === 'string' || typeof cov === 'number') return String(cov);
  if (cov.longitudinal && cov.rtDose && cov.wsi) {
    return `Longitudinal: ${cov.longitudinal.percentage}% • RT-DOSE: ${cov.rtDose.percentage}% • WSI: ${cov.wsi.percentage}%`;
  }
  const entries = Object.entries(cov);
  if (!entries.length) return 'Multi-modal MRI + Omics';
  return entries
    .slice(0, 3)
    .map(([k, v]) => (typeof v === 'object' ? `${k}: ${Object.keys(v).length} types` : `${k}: ${v}`))
    .join(' • ');
}

function renderCohortsSection() {
  const criteria = getCohortCriteria();
  const result = queryCohorts(state.datasets.cohorts, criteria);
  const matched = result.matchedCohorts || [];

  const countEl = document.getElementById('kpi-cohort-count');
  const totalEl = document.getElementById('kpi-cohort-total');
  const subjEl = document.getElementById('kpi-cohort-subjects');
  const covEl = document.getElementById('kpi-cohort-coverage');

  if (countEl) countEl.textContent = String(matched.length);
  if (totalEl) totalEl.textContent = `of ${state.datasets.cohorts.length} public collections`;
  if (subjEl) subjEl.textContent = Number(result.totalSubjects || 0).toLocaleString();
  if (covEl) covEl.textContent = formatModalityCoverage(result.modalityCoverage, matched);

  const tbody = document.getElementById('cohorts-table-body');
  if (tbody) {
    if (!matched.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted-text">No single public cohort satisfies all selected constraints simultaneously — try relaxing one modality filter or combining complementary cohorts.</td></tr>`;
    } else {
      tbody.innerHTML = matched
        .map(
          (c) => `
            <tr>
              <td>
                <strong>${escapeHtml(c.name)}</strong>
                <p class="tiny-note">${escapeHtml(c.highlights || '')}</p>
              </td>
              <td>
                <span class="badge">${escapeHtml(c.repository)}</span>
                <div class="mono-val tiny-note">${escapeHtml(c.collectionId)}</div>
              </td>
              <td class="mono-val"><strong>${Number(c.subjects || 0).toLocaleString()}</strong></td>
              <td>
                <div class="check-chip-wrap">
                  ${(c.mriModalities || []).map((m) => `<span class="chip">${escapeHtml(m)}</span>`).join('')}
                </div>
              </td>
              <td>
                <div class="check-chip-wrap">
                  ${(c.omicsModalities || []).map((o) => `<span class="chip">${escapeHtml(o)}</span>`).join('')}
                </div>
              </td>
              <td>
                <div class="check-chip-wrap">
                  ${c.longitudinal ? '<span class="badge badge-emerald">Longitudinal</span>' : '<span class="badge">Baseline</span>'}
                  ${c.hasRtDose ? '<span class="badge badge-role">RT-DOSE</span>' : ''}
                  ${c.hasWsi ? '<span class="badge badge-amber">WSI</span>' : ''}
                </div>
              </td>
              <td>
                <div class="tiny-note" style="margin-bottom:4px">${escapeHtml(c.accessType)}</div>
                <a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-xs btn-ghost">Open Repo &nearr;</a>
              </td>
            </tr>
          `
        )
        .join('');
    }
  }

  const manifestBundle = generateCohortManifest(matched, criteria);
  const pyPreview = document.getElementById('cohort-python-preview');
  if (pyPreview) {
    pyPreview.textContent = manifestBundle.pythonScript || '# No cohorts matched current filter criteria.';
  }
}

function triggerBlobDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Downloaded ${filename}`);
}

/* ========================================================================= */
/* Section 4: Open Benchmark & Living Leaderboard                            */
/* ========================================================================= */
function initBenchmarkTaskDropdown() {
  const select = document.getElementById('benchmark-task');
  if (!select) return;
  const tasks = [...new Set(state.datasets.benchmarks.map((b) => b.task).filter(Boolean))];
  select.innerHTML =
    '<option value="all">All Radiogenomic Tasks</option>' +
    tasks.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
}

function renderBenchmarksSection() {
  const listEl = document.getElementById('benchmarks-list');
  if (!listEl) return;

  const task = document.getElementById('benchmark-task')?.value || 'all';
  const sortBy = document.getElementById('benchmark-sort')?.value || 'externalScore';
  const leakageFreeOnly = Boolean(document.getElementById('benchmark-leakage-free')?.checked);
  const externalOnly = Boolean(document.getElementById('benchmark-external-only')?.checked);

  const audienceScoped = filterContentByAudience(state.datasets.benchmarks, state.audience);
  const rankedRaw = rankBenchmarks(audienceScoped, {
    task,
    sortBy,
    leakageFreeOnly,
    externalOnly
  });
  const ranked = Array.isArray(rankedRaw) ? rankedRaw : rankedRaw?.entries || [];

  if (!ranked.length) {
    listEl.innerHTML = `<div class="subpanel muted-text">No benchmark models match the active task and leakage filters.</div>`;
    return;
  }

  listEl.innerHTML = ranked
    .map((b, idx) => {
      const hasExt = typeof b.externalScore === 'number' && Number.isFinite(b.externalScore) && b.externalScore > 0;
      const gap =
        b.generalizationGap !== null && b.generalizationGap !== undefined
          ? Number(b.generalizationGap)
          : hasExt
            ? Number(b.internalScore - b.externalScore)
            : null;
      const gapClass =
        gap === null ? 'badge-rose' : gap <= 0.05 ? 'badge-emerald' : gap <= 0.11 ? 'badge-amber' : 'badge-rose';
      const intPct = Math.max(0, Math.min(100, Number(b.internalScore || 0) * 100));
      const extPct = hasExt ? Math.max(0, Math.min(100, Number(b.externalScore || 0) * 100)) : 0;
      const claimLabel =
        typeof b.claimScore === 'number'
          ? `CLAIM ${(b.claimScore * 100).toFixed(0)}%`
          : b.claimScore || '';

      return `
        <article class="benchmark-card">
          <div>
            <div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:4px">
              <span class="bench-rank">#${idx + 1}</span>
              <span class="badge badge-role">${escapeHtml(b.task)}</span>
              ${b.leakageFree ? '<span class="badge badge-emerald">Leakage-Free Verified</span>' : '<span class="badge badge-rose">Split Risk / Unverified</span>'}
              ${claimLabel ? `<span class="badge">${escapeHtml(claimLabel)}</span>` : ''}
            </div>
            <h4 class="bench-title">${escapeHtml(b.modelName)} <span class="tiny-note">(${escapeHtml(b.year)})</span></h4>
            <div class="tiny-note">${escapeHtml(b.architecture)} &bull; Modalities: ${escapeHtml((b.modalitiesUsed || []).join(', '))}</div>
            <div class="tiny-note">Train: <strong>${escapeHtml(b.trainCohort)}</strong> &rarr; External Test: <strong>${escapeHtml(b.externalTestCohort || 'None')}</strong></div>
          </div>

          <div class="bench-bars">
            <div class="dual-bar-row">
              <span class="mini-label">Internal CV</span>
              <div class="progress-track">
                <div class="progress-fill fill-internal" style="width:${intPct.toFixed(1)}%"></div>
              </div>
              <strong class="mono-val">${Number(b.internalScore).toFixed(3)}</strong>
            </div>
            <div class="dual-bar-row">
              <span class="mini-label">External Test</span>
              <div class="progress-track">
                <div class="progress-fill fill-external" style="width:${extPct.toFixed(1)}%"></div>
              </div>
              <strong class="mono-val">${hasExt ? Number(b.externalScore).toFixed(3) : 'N/A'}</strong>
            </div>
            <div class="tiny-note">Metric: <code>${escapeHtml(b.metricName)}</code> &bull; Ref: ${escapeHtml(b.reference)}</div>
          </div>

          <div class="bench-metrics-right">
            <span class="badge ${gapClass} mono-val">${gap !== null ? `Gap &Delta; = ${gap >= 0 ? '+' : ''}${gap.toFixed(3)}` : 'No External Holdout'}</span>
            <span class="mono-val tiny-note">Calibration ECE: ${typeof b.calibrationEce === 'number' ? Number(b.calibrationEce).toFixed(3) : 'N/R'}</span>
            ${
              b.openCodeUrl
                ? `<a href="${escapeHtml(b.openCodeUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-xs btn-secondary">Code &amp; Weights &nearr;</a>`
                : '<span class="tiny-note">Closed Code</span>'
            }
          </div>
        </article>
      `;
    })
    .join('');
}

function buildBenchmarkModalJson() {
  const form = document.getElementById('benchmark-pr-form');
  if (!form) return '';
  const fd = new FormData(form);
  const modelName = String(fd.get('modelName') || '').trim();
  const slug = modelName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const record = {
    id: slug || 'custom-gbm-model-2026',
    modelName,
    task: String(fd.get('task') || 'MGMT Methylation'),
    architecture: String(fd.get('architecture') || '').trim(),
    modalitiesUsed: String(fd.get('modalitiesUsed') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    trainCohort: String(fd.get('trainCohort') || '').trim(),
    externalTestCohort: String(fd.get('externalTestCohort') || '').trim(),
    internalScore: Number(fd.get('internalScore') || 0),
    externalScore: Number(fd.get('externalScore') || 0),
    metricName: String(fd.get('metricName') || 'AUROC').trim(),
    calibrationEce: Number(fd.get('calibrationEce') || 0),
    claimScore: fd.get('leakageFree') ? 0.92 : 0.65,
    leakageFree: Boolean(fd.get('leakageFree')),
    openCodeUrl: String(fd.get('openCodeUrl') || '').trim(),
    year: new Date().getFullYear(),
    reference: String(fd.get('reference') || '').trim(),
    audiences: ['researchers', 'clinicians', 'radiologists', 'community']
  };
  const jsonText = JSON.stringify(record, null, 2);
  const out = document.getElementById('benchmark-json-output');
  if (out) out.textContent = jsonText;
  return jsonText;
}

/* ========================================================================= */
/* Section 5: Spatial Intratumoral Heterogeneity & Dosiomics Explorer        */
/* ========================================================================= */
function zScoreToBgColor(z) {
  const val = Number(z || 0);
  if (val >= 0) {
    const t = Math.min(1, val / 2.5);
    const r = Math.round(30 + t * 195);
    const g = Math.round(41 + t * 55);
    const b = Math.round(59 + t * 25);
    return `rgba(${r}, ${g}, ${b}, 0.88)`;
  }
  const t = Math.min(1, Math.abs(val) / 2.0);
  const r = Math.round(30 - t * 8);
  const g = Math.round(41 + t * 45);
  const b = Math.round(59 + t * 155);
  return `rgba(${r}, ${g}, ${b}, 0.88)`;
}

function renderSpatialSection() {
  const habitats = state.datasets.spatialHabitats;
  if (!habitats.length) return;

  if (!habitats.some((h) => h.id === state.spatial.selectedZoneId)) {
    state.spatial.selectedZoneId = habitats[0].id;
  }

  const profile = computeSpatialDoseProfile(habitats, {
    selectedZoneId: state.spatial.selectedZoneId,
    boostGy: state.spatial.boostGy,
    standardGy: state.spatial.standardGy,
    fractions: state.spatial.fractions
  });

  const enrichedZones =
    profile.zones || profile.zoneSummaries || profile.habitats || profile.summaries || habitats;
  const selected =
    profile.selectedZone ||
    profile.selectedZoneDetail ||
    profile.selectedHabitat ||
    enrichedZones.find((z) => z.id === state.spatial.selectedZoneId) ||
    habitats.find((h) => h.id === state.spatial.selectedZoneId);

  // Sync concentric SVG rings
  document.querySelectorAll('#spatial-concentric-svg .zone-ring').forEach((ring) => {
    ring.classList.toggle('is-selected', ring.dataset.zone === state.spatial.selectedZoneId);
  });

  // Render zone selector buttons
  const selectorEl = document.getElementById('spatial-zone-selector');
  if (selectorEl) {
    selectorEl.innerHTML = habitats
      .map(
        (h) => `
          <button
            type="button"
            class="zone-select-btn ${h.id === state.spatial.selectedZoneId ? 'is-active' : ''}"
            data-zone-id="${escapeHtml(h.id)}"
          >
            ${escapeHtml(h.name)}
          </button>
        `
      )
      .join('');
    selectorEl.querySelectorAll('.zone-select-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.spatial.selectedZoneId = btn.dataset.zoneId;
        renderSpatialSection();
      });
    });
  }

  // Detail card
  const detailEl = document.getElementById('spatial-zone-detail');
  if (detailEl && selected) {
    const doseGy = Number(
      selected.prescribedDoseGy ??
        selected.assignedDoseGy ??
        selected.doseGy ??
        selected.effectiveDoseGy ??
        profile.doseGy ??
        selected.baseDoseGy ??
        state.spatial.boostGy
    );
    const bed10 = Number(
      selected.bed10 ??
        profile.bed10 ??
        doseGy * (1 + doseGy / state.spatial.fractions / 10)
    );
    const controlRaw =
      selected.effectiveControlScore ??
      selected.tumorControlScore ??
      selected.effectiveTumorControlScore ??
      selected.controlScore ??
      profile.effectiveTumorControlScore ??
      profile.tumorControlScore;
    const controlDisplay =
      controlRaw !== undefined && controlRaw !== null
        ? Number(controlRaw) <= 1
          ? `${(Number(controlRaw) * 100).toFixed(1)}%`
          : Number(controlRaw).toFixed(2)
        : 'Computed';

    detailEl.innerHTML = `
      <div class="subsection-header">
        <div>
          <span class="section-kicker">Ivy-GAP Niche: ${escapeHtml(selected.ivyGapEquivalent)}</span>
          <h3>${escapeHtml(selected.name)}</h3>
        </div>
        <div class="section-audience-tags">${renderAudiencePills(selected.audiences)}</div>
      </div>

      <div class="spatial-kpis">
        <div class="mini-kpi">
          <span>Prescribed Dose</span>
          <strong>${doseGy.toFixed(1)} Gy</strong>
        </div>
        <div class="mini-kpi">
          <span>Biological Dose (BED10)</span>
          <strong>${bed10.toFixed(1)} Gy₁₀</strong>
        </div>
        <div class="mini-kpi">
          <span>Radioresistance Factor</span>
          <strong>${Number(selected.radioresistanceFactor || 1).toFixed(2)}&times;</strong>
        </div>
        <div class="mini-kpi">
          <span>Effective Control Score</span>
          <strong>${escapeHtml(controlDisplay)}</strong>
        </div>
      </div>

      <div class="ref-detail-list">
        <div><strong>Multiparametric MRI Signature:</strong> ${escapeHtml(selected.mriSignature)}</div>
        <div><strong>Stereotactic Biopsy &amp; Local Therapy Guidance:</strong> ${escapeHtml(selected.biopsyGuidance)}</div>
      </div>

      <div class="chip-list" style="margin-bottom:0;margin-top:10px">
        ${(selected.keyGenes || []).map((g) => `<span class="bio-chip">${escapeHtml(g)}</span>`).join('')}
      </div>
    `;
  }

  // Transcriptomic Z-Score Heatmap Table
  const tbody = document.getElementById('spatial-heatmap-body');
  if (tbody) {
    const pathwayKeys = [
      'hypoxia',
      'angiogenesis',
      'mesenchymal',
      'proliferation',
      'mgmtRepair',
      'immuneInfiltration'
    ];
    tbody.innerHTML = habitats
      .map((h) => {
        const enriched = enrichedZones.find((z) => z.id === h.id) || h;
        const dGy = Number(
          enriched.prescribedDoseGy ??
            enriched.assignedDoseGy ??
            enriched.doseGy ??
            enriched.baseDoseGy ??
            state.spatial.standardGy
        );
        const rowBed10 = Number(
          enriched.bed10 ?? dGy * (1 + dGy / state.spatial.fractions / 10)
        );
        const cells = pathwayKeys
          .map((pk) => {
            const z = Number(h.pathways?.[pk] ?? 0);
            return `<td class="heatmap-cell" style="background:${zScoreToBgColor(z)}">${z >= 0 ? '+' : ''}${z.toFixed(1)}</td>`;
          })
          .join('');
        return `
          <tr class="heatmap-row ${h.id === state.spatial.selectedZoneId ? 'is-selected' : ''}" data-zone-id="${escapeHtml(h.id)}">
            <td>${escapeHtml(h.name)}</td>
            ${cells}
            <td class="mono-val" style="text-align:center">${rowBed10.toFixed(1)}</td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('.heatmap-row').forEach((tr) => {
      tr.addEventListener('click', () => {
        state.spatial.selectedZoneId = tr.dataset.zoneId;
        renderSpatialSection();
      });
    });
  }
}

/* ========================================================================= */
/* Section 6: Preprocessing Sensitivity & SHAP Explainability Sandbox        */
/* ========================================================================= */
function renderSandboxSection() {
  const caseId = document.getElementById('sandbox-case')?.value || 'gbm-idhwt-mgmt-meth';
  const normalization = document.getElementById('sandbox-norm')?.value || 'whitestripe';
  const voxelSpacingMm = Number(document.getElementById('sandbox-spacing')?.value || 1);
  const skullStripMarginMm = Number(document.getElementById('sandbox-skull')?.value || 0);
  const maskDeltaMm = Number(document.getElementById('sandbox-mask')?.value || 0);
  const biasFieldCorrection = Boolean(document.getElementById('sandbox-bias')?.checked);
  const includePerfusion = Boolean(document.getElementById('sandbox-perfusion')?.checked);
  const includeDiffusion = Boolean(document.getElementById('sandbox-diffusion')?.checked);

  const skullLabel = document.getElementById('val-sandbox-skull');
  if (skullLabel) skullLabel.textContent = `${skullStripMarginMm >= 0 ? '+' : ''}${skullStripMarginMm} mm`;
  const maskLabel = document.getElementById('val-sandbox-mask');
  if (maskLabel) maskLabel.textContent = `${maskDeltaMm >= 0 ? '+' : ''}${maskDeltaMm.toFixed(1)} mm`;

  const sim = simulateRadiogenomicSensitivity({
    caseId,
    skullStripMarginMm,
    biasFieldCorrection,
    normalization,
    voxelSpacingMm,
    maskDeltaMm,
    includePerfusion,
    includeDiffusion
  });

  const icc = Number(sim.iccStability || 0);
  const iccValEl = document.getElementById('sandbox-icc-val');
  const iccTierEl = document.getElementById('sandbox-icc-tier');
  const iccBarEl = document.getElementById('sandbox-icc-bar');
  const ciValEl = document.getElementById('sandbox-ci-val');

  if (iccValEl) iccValEl.textContent = icc.toFixed(2);
  if (ciValEl) ciValEl.textContent = `±${Number(sim.confidenceIntervalWidth || 0).toFixed(2)}`;
  if (iccTierEl && iccBarEl) {
    iccBarEl.style.width = `${Math.max(0, Math.min(100, icc * 100)).toFixed(1)}%`;
    iccBarEl.classList.remove('fill-emerald', 'fill-amber', 'fill-rose');
    iccTierEl.classList.remove('badge-emerald', 'badge-amber', 'badge-rose');
    if (icc >= 0.85) {
      iccTierEl.textContent = 'Excellent (ICC ≥ 0.85)';
      iccTierEl.classList.add('badge-emerald');
      iccBarEl.classList.add('fill-emerald');
    } else if (icc >= 0.7) {
      iccTierEl.textContent = 'Moderate (0.70–0.84)';
      iccTierEl.classList.add('badge-amber');
      iccBarEl.classList.add('fill-amber');
    } else {
      iccTierEl.textContent = 'Fragile (ICC < 0.70)';
      iccTierEl.classList.add('badge-rose');
      iccBarEl.classList.add('fill-rose');
    }
  }

  // Predictions
  const predContainer = document.getElementById('sandbox-predictions');
  if (predContainer && sim.predictions) {
    const items = [
      { label: 'MGMT Promoter Methylated', prob: sim.predictions.mgmtMethylatedProb, cls: 'fill-emerald' },
      { label: 'EGFR Amplification (+7/-10)', prob: sim.predictions.egfrAmplifiedProb, cls: 'fill-internal' },
      { label: 'Early Pseudoprogression State', prob: sim.predictions.pseudoprogressionProb, cls: 'fill-amber' }
    ];
    predContainer.innerHTML = items
      .map((item) => {
        const pct = Math.max(0, Math.min(100, Number(item.prob || 0) * 100));
        return `
          <div class="pred-row">
            <span>${escapeHtml(item.label)}</span>
            <div class="progress-track">
              <div class="progress-fill ${item.cls}" style="width:${pct.toFixed(1)}%"></div>
            </div>
            <strong class="mono-val">${pct.toFixed(1)}%</strong>
          </div>
        `;
      })
      .join('');
  }

  // Diverging SHAP Attribution Chart
  const shapContainer = document.getElementById('sandbox-shap');
  if (shapContainer) {
    const feats = sim.shapFeatures || [];
    const maxAbs = Math.max(0.25, ...feats.map((f) => Math.abs(Number(f.impact || 0))));
    shapContainer.innerHTML = feats
      .map((f) => {
        const impact = Number(f.impact || 0);
        const halfWidthPct = Math.min(49, (Math.abs(impact) / maxAbs) * 48);
        const barHtml =
          impact >= 0
            ? `<div class="shap-bar shap-bar-pos" style="width:${halfWidthPct.toFixed(1)}%"></div>`
            : `<div class="shap-bar shap-bar-neg" style="width:${halfWidthPct.toFixed(1)}%"></div>`;

        return `
          <div class="shap-row">
            <div class="shap-feat-label" title="${escapeHtml(f.feature)}">
              <span class="badge">${escapeHtml(f.modality)}</span>
              <span>${escapeHtml(f.feature)}</span>
            </div>
            <div class="shap-diverging-track">
              <div class="shap-zero-axis"></div>
              ${barHtml}
            </div>
            <div class="shap-meta">
              ${impact >= 0 ? '+' : ''}${impact.toFixed(2)} &bull; ICC ${Number(f.stability || 0).toFixed(2)}
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Warnings
  const warnContainer = document.getElementById('sandbox-warnings');
  if (warnContainer) {
    const warnings = sim.warnings || [];
    warnContainer.innerHTML = warnings
      .map((w) => `<div class="warning-item"><strong>Methodological Alert:</strong> ${escapeHtml(w)}</div>`)
      .join('');
  }
}

/* ========================================================================= */
/* Section 7: Living Literature & Clinical Trial Observatory                 */
/* ========================================================================= */
function initObservatoryDropdowns() {
  const stageSelect = document.getElementById('obs-stage');
  const bioSelect = document.getElementById('obs-biomarker');

  if (stageSelect) {
    const stages = state.datasets.pathwayStages;
    if (stages.length) {
      stageSelect.innerHTML =
        '<option value="all">All Pathway Stages</option>' +
        stages
          .map((s) => `<option value="${escapeHtml(s.id)}">Stage 0${escapeHtml(s.stageNumber)}: ${escapeHtml(s.title)}</option>`)
          .join('');
    } else {
      const stageIds = [...new Set(state.datasets.observatory.map((o) => o.stageId).filter(Boolean))];
      stageSelect.innerHTML =
        '<option value="all">All Pathway Stages</option>' +
        stageIds.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`).join('');
    }
  }

  if (bioSelect) {
    const biomarkers = [...new Set(state.datasets.observatory.flatMap((o) => o.biomarkers || []))].sort();
    bioSelect.innerHTML =
      '<option value="all">All Biomarkers</option>' +
      biomarkers.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
  }
}

function renderObservatorySection() {
  const query = document.getElementById('obs-search')?.value || '';
  const stageId = document.getElementById('obs-stage')?.value || 'all';
  const biomarker = document.getElementById('obs-biomarker')?.value || 'all';
  const validationTier = document.getElementById('obs-tier')?.value || 'all';
  const openCodeOnly = Boolean(document.getElementById('obs-opencode')?.checked);

  const res = filterObservatory(state.datasets.observatory, {
    audience: state.audience,
    stageId,
    biomarker,
    validationTier,
    openCodeOnly,
    query
  });

  const items = Array.isArray(res) ? res : res.entries || res.records || res.items || res.results || [];
  const summary = res.summary || res.counts || res.stats || res;

  const kpisEl = document.getElementById('obs-kpis');
  if (kpisEl) {
    const total = summary.total ?? items.length;
    const prospective = summary.prospectiveCount ?? items.filter((i) => i.validationTier === 'Prospective').length;
    const extVal =
      summary.externalValidatedCount ??
      items.filter((i) => i.validationTier === 'Multi-Center External').length;
    const openCode = summary.openCodeCount ?? items.filter((i) => i.openCode).length;
    const trials = summary.trialCount ?? items.filter((i) => i.type === 'clinical-trial').length;

    kpisEl.innerHTML = `
      <span class="kpi-pill"><strong>${total}</strong>Matched Records</span>
      <span class="kpi-pill"><strong>${prospective}</strong>Prospective</span>
      <span class="kpi-pill"><strong>${extVal}</strong>Multi-Center External</span>
      <span class="kpi-pill"><strong>${openCode}</strong>Open-Code</span>
      <span class="kpi-pill"><strong>${trials}</strong>Clinical Trials</span>
    `;
  }

  const gridEl = document.getElementById('obs-grid');
  if (!gridEl) return;

  if (!items.length) {
    gridEl.innerHTML = `<div class="subpanel muted-text">No publications or trials match the active search and filter criteria.</div>`;
    return;
  }

  gridEl.innerHTML = items
    .map((item) => {
      const isTrial = item.type === 'clinical-trial';
      const tierBadge =
        item.validationTier === 'Prospective'
          ? 'badge-emerald'
          : item.validationTier === 'Multi-Center External'
            ? 'badge-role'
            : 'badge-amber';

      return `
        <article class="obs-card">
          <div>
            <div class="card-top-meta">
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <span class="badge ${isTrial ? 'badge-emerald' : ''}">${isTrial ? 'Clinical Trial' : 'Publication'}</span>
                <span class="badge ${tierBadge}">${escapeHtml(item.validationTier)}</span>
                ${item.openCode ? '<span class="badge badge-role">Open Code</span>' : ''}
              </div>
              <span class="mono-val tiny-note">${escapeHtml(item.year)} &bull; n=${Number(item.sampleSize || 0).toLocaleString()}</span>
            </div>
            <h4>${escapeHtml(item.title)}</h4>
            <p class="muted-text" style="color:var(--text-secondary)">${escapeHtml(item.summary)}</p>
          </div>

          <div>
            <div class="chip-list" style="margin-bottom:10px">
              ${(item.biomarkers || []).map((b) => `<span class="bio-chip">${escapeHtml(b)}</span>`).join('')}
              ${(item.modalities || []).map((m) => `<span class="chip">${escapeHtml(m)}</span>`).join('')}
            </div>
            <div class="card-top-meta">
              <code class="mono-val">${escapeHtml(item.identifier)}</code>
              <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-xs btn-secondary">
                View Source &nearr;
              </a>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

/* ========================================================================= */
/* Event Wiring & Bootstrap                                                  */
/* ========================================================================= */
function renderAudienceDependentViews() {
  renderAudienceBanner();
  renderVisualReferenceCards();
  renderPathwaySection();
  renderCohortsSection();
  renderBenchmarksSection();
  renderObservatorySection();
}

function wireEvents() {
  // Global Audience Role Switcher
  document.querySelectorAll('#audience-switcher .audience-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.audience = btn.dataset.audience || 'all';
      document.querySelectorAll('#audience-switcher .audience-btn').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      renderAudienceDependentViews();
    });
  });

  // Case selector
  document.getElementById('case-select')?.addEventListener('change', (ev) => {
    selectExemplarCase(ev.target.value);
  });

  document.getElementById('btn-return-exemplar')?.addEventListener('click', () => {
    selectExemplarCase(state.viewer.caseId || state.datasets.volumeManifest[0]?.id);
  });

  // Sequence switcher
  document.querySelectorAll('#sequence-switcher .seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const seq = btn.dataset.seq;
      if (!seq) return;
      state.viewer.sequence = seq;
      if (state.viewer.isCustomVolume) {
        await selectExemplarCase(state.viewer.caseId || state.datasets.volumeManifest[0]?.id, { sequence: seq });
        return;
      }
      syncSequenceButtons();
      const caseObj = state.datasets.volumeManifest.find((c) => c.id === state.viewer.caseId);
      const vol = await loadCaseSequenceVolume(caseObj, seq);
      if (vol) {
        state.viewer.activeVolume = vol;
        configureWindowLevelForVolume(vol);
        renderAllOrthogonalViews();
      }
    });
  });

  // Colormap, Seg, Opacity, Isodose, Window/Level
  document.getElementById('colormap-select')?.addEventListener('change', (ev) => {
    state.viewer.colormap = ev.target.value;
    renderAllOrthogonalViews();
  });

  document.getElementById('toggle-seg')?.addEventListener('change', (ev) => {
    state.viewer.showSeg = ev.target.checked;
    renderAllOrthogonalViews();
  });

  document.getElementById('seg-opacity')?.addEventListener('input', (ev) => {
    state.viewer.segOpacity = Number(ev.target.value);
    const lbl = document.getElementById('seg-opacity-val');
    if (lbl) lbl.textContent = `${Math.round(state.viewer.segOpacity * 100)}%`;
    renderAllOrthogonalViews();
  });

  document.getElementById('toggle-isodose')?.addEventListener('change', (ev) => {
    state.viewer.showIsodose = ev.target.checked;
    renderAllOrthogonalViews();
  });

  document.getElementById('window-center')?.addEventListener('input', (ev) => {
    state.viewer.windowCenter = Number(ev.target.value);
    updateWindowLevelLabels();
    renderAllOrthogonalViews();
  });

  document.getElementById('window-width')?.addEventListener('input', (ev) => {
    state.viewer.windowWidth = Number(ev.target.value);
    updateWindowLevelLabels();
    renderAllOrthogonalViews();
  });

  document.getElementById('btn-reset-wl')?.addEventListener('click', () => {
    configureWindowLevelForVolume(state.viewer.activeVolume);
    renderAllOrthogonalViews();
  });

  // Orthogonal slice sliders
  for (const axis of ['x', 'y', 'z']) {
    document.getElementById(`slider-${axis}`)?.addEventListener('input', (ev) => {
      state.viewer.coords[axis] = Number(ev.target.value);
      renderAllOrthogonalViews();
    });
  }

  // Local NIfTI upload & drag-and-drop
  const fileInput = document.getElementById('nifti-file-input');
  fileInput?.addEventListener('change', (ev) => {
    const file = ev.target.files?.[0];
    if (file) handleCustomNiftiFile(file);
  });

  const dropzone = document.getElementById('nifti-dropzone');
  if (dropzone) {
    ['dragenter', 'dragover'].forEach((evtName) => {
      dropzone.addEventListener(evtName, (ev) => {
        ev.preventDefault();
        dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach((evtName) => {
      dropzone.addEventListener(evtName, (ev) => {
        ev.preventDefault();
        dropzone.classList.remove('is-dragover');
      });
    });
    dropzone.addEventListener('drop', (ev) => {
      const file = ev.dataTransfer?.files?.[0];
      if (file) handleCustomNiftiFile(file);
    });
  }

  bindCanvasNavigation();

  // Pathway prev/next
  document.getElementById('btn-prev-stage')?.addEventListener('click', () => {
    state.pathwayIndex = Math.max(0, state.pathwayIndex - 1);
    renderPathwaySection();
  });
  document.getElementById('btn-next-stage')?.addEventListener('click', () => {
    state.pathwayIndex = Math.min(state.datasets.pathwayStages.length - 1, state.pathwayIndex + 1);
    renderPathwaySection();
  });

  // Cohort toggles & export buttons
  ['cohort-longitudinal', 'cohort-rtdose', 'cohort-wsi'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', renderCohortsSection);
  });

  document.getElementById('btn-reset-cohorts')?.addEventListener('click', () => {
    document.querySelectorAll('input[name="cohort-mri"], input[name="cohort-omics"]').forEach((i) => {
      i.checked = false;
    });
    ['cohort-longitudinal', 'cohort-rtdose', 'cohort-wsi'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.checked = false;
    });
    renderCohortsSection();
  });

  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    const criteria = getCohortCriteria();
    const { matchedCohorts } = queryCohorts(state.datasets.cohorts, criteria);
    const bundle = generateCohortManifest(matchedCohorts, criteria);
    triggerBlobDownload(
      'gbm-cohort-manifest.json',
      JSON.stringify(bundle.jsonManifest ?? bundle, null, 2),
      'application/json'
    );
  });

  document.getElementById('btn-export-csv')?.addEventListener('click', () => {
    const criteria = getCohortCriteria();
    const { matchedCohorts } = queryCohorts(state.datasets.cohorts, criteria);
    const bundle = generateCohortManifest(matchedCohorts, criteria);
    triggerBlobDownload('gbm-cohorts.csv', bundle.csvText || '', 'text/csv;charset=utf-8');
  });

  document.getElementById('btn-export-py')?.addEventListener('click', () => {
    const criteria = getCohortCriteria();
    const { matchedCohorts } = queryCohorts(state.datasets.cohorts, criteria);
    const bundle = generateCohortManifest(matchedCohorts, criteria);
    triggerBlobDownload('fetch_gbm_cohorts.py', bundle.pythonScript || '', 'text/x-python;charset=utf-8');
  });

  // Benchmark controls & PR generator modal
  ['benchmark-task', 'benchmark-sort', 'benchmark-leakage-free', 'benchmark-external-only'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', renderBenchmarksSection);
  });

  const modal = document.getElementById('benchmark-modal');
  document.getElementById('btn-open-benchmark-modal')?.addEventListener('click', () => {
    buildBenchmarkModalJson();
    if (modal) modal.hidden = false;
  });
  document.getElementById('btn-close-benchmark-modal')?.addEventListener('click', () => {
    if (modal) modal.hidden = true;
  });
  modal?.addEventListener('click', (ev) => {
    if (ev.target === modal) modal.hidden = true;
  });
  document.getElementById('benchmark-pr-form')?.addEventListener('input', buildBenchmarkModalJson);
  document.getElementById('btn-copy-benchmark-json')?.addEventListener('click', async () => {
    const txt = buildBenchmarkModalJson();
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(txt);
      showToast('Copied schema-compliant benchmark JSON to clipboard');
    }
  });
  document.getElementById('btn-download-benchmark-json')?.addEventListener('click', () => {
    const txt = buildBenchmarkModalJson();
    triggerBlobDownload('benchmark-entry.json', txt, 'application/json');
  });

  // Spatial concentric SVG clicks & dose sliders
  document.querySelectorAll('#spatial-concentric-svg .zone-ring').forEach((ring) => {
    ring.addEventListener('click', () => {
      state.spatial.selectedZoneId = ring.dataset.zone;
      renderSpatialSection();
    });
  });

  document.getElementById('slider-boost-gy')?.addEventListener('input', (ev) => {
    state.spatial.boostGy = Number(ev.target.value);
    const lbl = document.getElementById('val-boost-gy');
    if (lbl) lbl.textContent = `${state.spatial.boostGy} Gy`;
    renderSpatialSection();
  });

  document.getElementById('slider-standard-gy')?.addEventListener('input', (ev) => {
    state.spatial.standardGy = Number(ev.target.value);
    const lbl = document.getElementById('val-standard-gy');
    if (lbl) lbl.textContent = `${state.spatial.standardGy} Gy`;
    renderSpatialSection();
  });

  // Preprocessing & SHAP Sandbox controls
  [
    'sandbox-case',
    'sandbox-norm',
    'sandbox-spacing',
    'sandbox-skull',
    'sandbox-mask',
    'sandbox-bias',
    'sandbox-perfusion',
    'sandbox-diffusion'
  ].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', renderSandboxSection);
    document.getElementById(id)?.addEventListener('change', renderSandboxSection);
  });

  document.getElementById('btn-reset-sandbox')?.addEventListener('click', () => {
    document.getElementById('sandbox-norm').value = 'whitestripe';
    document.getElementById('sandbox-spacing').value = '1';
    document.getElementById('sandbox-skull').value = '0';
    document.getElementById('sandbox-mask').value = '0';
    document.getElementById('sandbox-bias').checked = true;
    document.getElementById('sandbox-perfusion').checked = true;
    document.getElementById('sandbox-diffusion').checked = true;
    renderSandboxSection();
    showToast('Restored harmonized 1 mm³ WhiteStripe + N4 reference pipeline');
  });

  // Observatory filters
  document.getElementById('obs-search')?.addEventListener('input', renderObservatorySection);
  ['obs-stage', 'obs-biomarker', 'obs-tier', 'obs-opencode'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', renderObservatorySection);
  });
}

async function initApp() {
  detectSliceOrientation();

  const [
    audiences,
    volumeManifest,
    visualReference,
    pathwayStages,
    cohorts,
    benchmarks,
    spatialHabitats,
    observatory
  ] = await Promise.all([
    fetchJsonSafe(DATA_PATHS.audiences, []),
    fetchJsonSafe(DATA_PATHS.volumeManifest, []),
    fetchJsonSafe(DATA_PATHS.visualReference, []),
    fetchJsonSafe(DATA_PATHS.pathwayStages, []),
    fetchJsonSafe(DATA_PATHS.cohorts, []),
    fetchJsonSafe(DATA_PATHS.benchmarks, []),
    fetchJsonSafe(DATA_PATHS.spatialHabitats, []),
    fetchJsonSafe(DATA_PATHS.observatory, [])
  ]);

  state.datasets = {
    audiences,
    volumeManifest,
    visualReference,
    pathwayStages: [...pathwayStages].sort((a, b) => (a.stageNumber || 0) - (b.stageNumber || 0)),
    cohorts,
    benchmarks,
    spatialHabitats,
    observatory
  };

  // Populate case selector
  const caseSelect = document.getElementById('case-select');
  if (caseSelect && volumeManifest.length) {
    caseSelect.innerHTML = volumeManifest
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.title)}</option>`)
      .join('');
  }

  initCohortFilterCheckboxes();
  initBenchmarkTaskDropdown();
  initObservatoryDropdowns();
  wireEvents();

  renderAudienceDependentViews();
  renderSpatialSection();
  renderSandboxSection();

  if (volumeManifest.length) {
    await selectExemplarCase(volumeManifest[0].id);
  }
}

if (typeof document !== 'undefined') {
  initApp();
}
