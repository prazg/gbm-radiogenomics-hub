/**
 * Pure Web-API 3D NIfTI-1 Engine, Orthogonal Slice Renderer, and
 * Deterministic 3D Glioblastoma / IDH-Mutant Astrocytoma MRI Phantom Generator.
 *
 * Runs identically in modern browsers (GitHub Pages) and Node.js >= 20
 * with ZERO runtime dependencies and ZERO Node-only built-ins.
 */

const NIFTI1_HEADER_SIZE = 348;
const NIFTI1_VOX_OFFSET = 352;

const HABITAT_COLORS = {
  1: [220, 53, 69],  // Necrotic / Microcystic Core (crimson)
  2: [255, 193, 7],  // Enhancing Rim / Microvascular Proliferation (amber/gold)
  3: [56, 189, 248], // Infiltrative FLAIR Edema / Rim (cyan)
};

const ISODOSE_60_COLOR = [244, 63, 94];  // 60 Gy boost contour (rose)
const ISODOSE_46_COLOR = [168, 85, 247]; // 46 Gy CTV contour (violet)

export const EXEMPLAR_CASE_PRESETS = {
  'gbm-idhwt-mgmt-meth': {
    id: 'gbm-idhwt-mgmt-meth',
    title: 'Right Temporoparietal GBM (IDH-wildtype, MGMT-Methylated, EGFR-Amplified)',
    whoDiagnosis: 'Glioblastoma, IDH-wildtype, CNS WHO Grade 4',
    audiences: ['radiologists', 'clinicians', 'researchers'],
    biomarkers: {
      IDH1_2: 'Wildtype',
      MGMT: 'Methylated',
      EGFR: 'Amplified (+chr7/-chr10)',
      TERT: 'Mutant (C228T)',
      CDKN2A_B: 'Intact',
    },
    dims: [48, 56, 40],
    defaultCoords: { x: 31, y: 26, z: 22 },
    biopsyTargets: [
      { id: 'bx-1', label: 'Hyperperfused Enhancing Rim (Target)', x: 34, y: 26, z: 22, zoneId: 'enhancing-rim' },
      { id: 'bx-2', label: 'Central Necrotic Core (Avoid)', x: 30, y: 26, z: 22, zoneId: 'necrotic-core' },
    ],
    clinicalPearl:
      'Thick irregular ring enhancement with elevated rCBV hotspot; MGMT methylation increases both temozolomide response and early pseudoprogression likelihood.',
    geometry: {
      center: [30.3, 26.0, 22.0],
      coreRadius: 2.65,
      rimRadius: 5.25,
      edemaRadius: 9.4,
      hotspot: [34.0, 26.0, 22.0],
      svzContact: false,
      mismatch: false,
      seedPhase: 0.35,
    },
  },
  'gbm-idhwt-mesenchymal-svz': {
    id: 'gbm-idhwt-mesenchymal-svz',
    title: 'Left Periventricular SVZ-Contacting GBM (IDH-wildtype, MGMT-Unmethylated, Mesenchymal)',
    whoDiagnosis: 'Glioblastoma, IDH-wildtype, CNS WHO Grade 4',
    audiences: ['radiologists', 'clinicians', 'researchers'],
    biomarkers: {
      IDH1_2: 'Wildtype',
      MGMT: 'Unmethylated',
      EGFR: 'Wildtype',
      TERT: 'Mutant (C250T)',
      CDKN2A_B: 'Homozygous Deletion',
    },
    dims: [48, 56, 40],
    defaultCoords: { x: 16, y: 29, z: 21 },
    biopsyTargets: [
      { id: 'bx-1', label: 'SVZ-Adjacent Hyperperfused Rim (Target)', x: 20, y: 29, z: 21, zoneId: 'enhancing-rim' },
      { id: 'bx-2', label: 'Hypoxic Necrotic Core (Avoid)', x: 16, y: 29, z: 21, zoneId: 'necrotic-core' },
      { id: 'bx-3', label: 'Infiltrative Periventricular Edema', x: 16, y: 36, z: 21, zoneId: 'infiltrating-flair' },
    ],
    clinicalPearl:
      'Subventricular zone (SVZ) ependymal contact and extensive central necrosis correlate with mesenchymal transcriptional state, unmethylated MGMT resistance, and higher distant recurrence risk.',
    geometry: {
      center: [16.2, 29.0, 21.0],
      coreRadius: 2.85,
      rimRadius: 5.45,
      edemaRadius: 10.2,
      hotspot: [20.0, 29.0, 21.0],
      svzContact: true,
      mismatch: false,
      seedPhase: 1.75,
    },
  },
  'astro-g4-idhmut-mismatch': {
    id: 'astro-g4-idhmut-mismatch',
    title: 'Left Frontal Astrocytoma (IDH1-R132H Mutant, T2-FLAIR Mismatch, CDKN2A/B Deleted)',
    whoDiagnosis: 'Astrocytoma, IDH-mutant, CNS WHO Grade 4',
    audiences: ['radiologists', 'clinicians', 'researchers', 'community'],
    biomarkers: {
      IDH1_2: 'IDH1 R132H Mutant',
      MGMT: 'Methylated',
      EGFR: 'Not Amplified',
      TERT: 'Wildtype',
      CDKN2A_B: 'Homozygous Deletion',
      ATRX: 'Lost (Mutant)',
      TP53: 'Mutant',
    },
    dims: [48, 56, 40],
    defaultCoords: { x: 16, y: 35, z: 23 },
    biopsyTargets: [
      { id: 'bx-1', label: 'Focal Grade-4 Enhancing Rim (Target)', x: 20, y: 35, z: 23, zoneId: 'enhancing-rim' },
      { id: 'bx-2', label: 'T2-FLAIR Mismatch Core', x: 16, y: 35, z: 23, zoneId: 'cellular-tumor' },
    ],
    clinicalPearl:
      'Homogeneous T2 hyperintensity with central FLAIR suppression surrounded by a hyperintense FLAIR rim (T2-FLAIR mismatch) is highly specific for IDH-mutant 1p/19q-intact astrocytoma; CDKN2A/B homozygous deletion confers CNS WHO Grade 4 status.',
    geometry: {
      center: [16.0, 35.0, 23.0],
      coreRadius: 3.15,
      rimRadius: 4.85,
      edemaRadius: 8.1,
      hotspot: [20.0, 35.0, 23.0],
      svzContact: false,
      mismatch: true,
      seedPhase: 2.9,
    },
  },
};

function toUint8Array(bufferOrBytes) {
  if (bufferOrBytes instanceof Uint8Array) {
    return bufferOrBytes;
  }
  if (bufferOrBytes instanceof ArrayBuffer) {
    return new Uint8Array(bufferOrBytes);
  }
  if (ArrayBuffer.isView(bufferOrBytes)) {
    return new Uint8Array(bufferOrBytes.buffer, bufferOrBytes.byteOffset, bufferOrBytes.byteLength);
  }
  throw new TypeError('Expected ArrayBuffer or Uint8Array for NIfTI binary input');
}

function computeMinMax(arr) {
  if (!arr || arr.length === 0) {
    return { min: 0, max: 0 };
  }
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (Number.isFinite(v)) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!Number.isFinite(min)) {
    return { min: 0, max: 0 };
  }
  return { min, max };
}

/**
 * Creates a standard 352-byte header+extension NIfTI-1 (.nii) binary buffer.
 */
export function createNifti1Buffer({ dims, voxelSize = [2, 2, 2], datatype = 16, data }) {
  if (!Array.isArray(dims) || dims.length !== 3) {
    throw new Error('dims must be a 3-element array [nx, ny, nz]');
  }
  const [nx, ny, nz] = dims.map((d) => Math.trunc(Number(d)));
  if (nx <= 0 || ny <= 0 || nz <= 0) {
    throw new Error(`Invalid volume dimensions: [${dims.join(', ')}]`);
  }
  if (datatype !== 2 && datatype !== 16) {
    throw new Error(`Unsupported NIfTI datatype ${datatype}; expected 2 (uint8) or 16 (float32)`);
  }

  const voxelCount = nx * ny * nz;
  if (!data || data.length !== voxelCount) {
    throw new Error(`Data length (${data?.length}) must match nx * ny * nz (${voxelCount})`);
  }

  const bytesPerVoxel = datatype === 2 ? 1 : 4;
  const bitpix = bytesPerVoxel * 8;
  const totalBytes = NIFTI1_VOX_OFFSET + voxelCount * bytesPerVoxel;
  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);

  const [dx = 2, dy = 2, dz = 2] = voxelSize;
  const { min, max } = computeMinMax(data);

  // Header fundamentals
  view.setInt32(0, NIFTI1_HEADER_SIZE, true); // sizeof_hdr = 348
  view.setInt32(32, 16384, true);             // extents
  view.setUint8(38, 114);                     // regular = 'r'

  // dim[0..7] at byte offset 40
  view.setInt16(40, 3, true);
  view.setInt16(42, nx, true);
  view.setInt16(44, ny, true);
  view.setInt16(46, nz, true);
  view.setInt16(48, 1, true);
  view.setInt16(50, 1, true);
  view.setInt16(52, 1, true);
  view.setInt16(54, 1, true);

  // datatype & bitpix
  view.setInt16(70, datatype, true);
  view.setInt16(72, bitpix, true);

  // pixdim[0..7] at byte offset 76
  view.setFloat32(76, 1.0, true);
  view.setFloat32(80, dx, true);
  view.setFloat32(84, dy, true);
  view.setFloat32(88, dz, true);

  // vox_offset, scl_slope, scl_inter, xyzt_units, cal_max, cal_min
  view.setFloat32(108, NIFTI1_VOX_OFFSET, true);
  view.setFloat32(112, 1.0, true);
  view.setFloat32(116, 0.0, true);
  view.setUint8(123, 2); // NIFTI_UNITS_MM
  view.setFloat32(124, max, true);
  view.setFloat32(128, min, true);

  // Description (80 bytes at offset 148)
  const descBytes = new TextEncoder().encode('GBM Radiogenomics Hub NIfTI-1 Volume');
  out.set(descBytes.subarray(0, 79), 148);

  // RAS affine sform / qform
  const ox = -(nx * dx) / 2;
  const oy = -(ny * dy) / 2;
  const oz = -(nz * dz) / 2;
  view.setInt16(252, 1, true); // qform_code = scanner anat
  view.setInt16(254, 1, true); // sform_code = scanner anat
  view.setFloat32(268, ox, true);
  view.setFloat32(272, oy, true);
  view.setFloat32(276, oz, true);

  // srow_x, srow_y, srow_z
  view.setFloat32(280, dx, true);
  view.setFloat32(292, ox, true);
  view.setFloat32(300, dy, true);
  view.setFloat32(308, oy, true);
  view.setFloat32(320, dz, true);
  view.setFloat32(324, oz, true);

  // magic = "n+1\0" at offset 344..347
  out[344] = 0x6e; // 'n'
  out[345] = 0x2b; // '+'
  out[346] = 0x31; // '1'
  out[347] = 0x00; // '\0'

  // Voxel payload starting at 352
  if (datatype === 2) {
    for (let i = 0; i < voxelCount; i++) {
      out[NIFTI1_VOX_OFFSET + i] = data[i];
    }
  } else {
    for (let i = 0; i < voxelCount; i++) {
      view.setFloat32(NIFTI1_VOX_OFFSET + i * 4, data[i], true);
    }
  }

  return out;
}

/**
 * Synchronously parses an uncompressed NIfTI-1 (.nii) binary buffer.
 */
export function parseNifti1(bufferOrBytes) {
  const bytes = toUint8Array(bufferOrBytes);
  if (bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    throw new Error('Gzipped NIfTI (.nii.gz) detected; use parseNifti1Async() instead');
  }
  if (bytes.byteLength < NIFTI1_HEADER_SIZE) {
    throw new Error(`Binary input too small (${bytes.byteLength} bytes) to be a valid NIfTI-1 header`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let littleEndian = true;
  if (view.getInt32(0, true) === NIFTI1_HEADER_SIZE) {
    littleEndian = true;
  } else if (view.getInt32(0, false) === NIFTI1_HEADER_SIZE) {
    littleEndian = false;
  } else {
    throw new Error('Invalid NIfTI-1 header: sizeof_hdr !== 348');
  }

  const magic = new TextDecoder().decode(bytes.subarray(344, 348));
  if (magic !== 'n+1\0' && magic !== 'ni1\0') {
    throw new Error(`Invalid NIfTI-1 magic string: ${JSON.stringify(magic)}`);
  }

  const nx = Math.max(1, view.getInt16(42, littleEndian));
  const ny = Math.max(1, view.getInt16(44, littleEndian));
  const nz = Math.max(1, view.getInt16(46, littleEndian));
  const dx = Math.abs(view.getFloat32(80, littleEndian)) || 1;
  const dy = Math.abs(view.getFloat32(84, littleEndian)) || 1;
  const dz = Math.abs(view.getFloat32(88, littleEndian)) || 1;

  const datatype = view.getInt16(70, littleEndian);
  const rawVoxOffset = view.getFloat32(108, littleEndian);
  const voxOffset = rawVoxOffset >= NIFTI1_HEADER_SIZE ? Math.floor(rawVoxOffset) : NIFTI1_VOX_OFFSET;

  const sclSlopeRaw = view.getFloat32(112, littleEndian);
  const sclInterRaw = view.getFloat32(116, littleEndian);
  const hasScale =
    Number.isFinite(sclSlopeRaw) &&
    sclSlopeRaw !== 0 &&
    (Math.abs(sclSlopeRaw - 1) > 1e-6 || Math.abs(sclInterRaw) > 1e-6);
  const slope = hasScale ? sclSlopeRaw : 1;
  const inter = hasScale ? sclInterRaw : 0;

  const voxelCount = nx * ny * nz;
  let data;

  if (datatype === 2 && !hasScale) {
    if (bytes.byteLength < voxOffset + voxelCount) {
      throw new Error('Truncated NIfTI-1 uint8 payload');
    }
    data = new Uint8Array(voxelCount);
    data.set(bytes.subarray(voxOffset, voxOffset + voxelCount));
  } else if (datatype === 2 && hasScale) {
    if (bytes.byteLength < voxOffset + voxelCount) {
      throw new Error('Truncated NIfTI-1 uint8 payload');
    }
    data = new Float32Array(voxelCount);
    for (let i = 0; i < voxelCount; i++) {
      data[i] = bytes[voxOffset + i] * slope + inter;
    }
  } else if (datatype === 16) {
    if (bytes.byteLength < voxOffset + voxelCount * 4) {
      throw new Error('Truncated NIfTI-1 float32 payload');
    }
    data = new Float32Array(voxelCount);
    for (let i = 0; i < voxelCount; i++) {
      data[i] = view.getFloat32(voxOffset + i * 4, littleEndian) * slope + inter;
    }
  } else if (datatype === 4) {
    // DT_INT16 support for user-dropped clinical NIfTI volumes
    if (bytes.byteLength < voxOffset + voxelCount * 2) {
      throw new Error('Truncated NIfTI-1 int16 payload');
    }
    data = new Float32Array(voxelCount);
    for (let i = 0; i < voxelCount; i++) {
      data[i] = view.getInt16(voxOffset + i * 2, littleEndian) * slope + inter;
    }
  } else if (datatype === 512) {
    // DT_UINT16 support for user-dropped clinical NIfTI volumes
    if (bytes.byteLength < voxOffset + voxelCount * 2) {
      throw new Error('Truncated NIfTI-1 uint16 payload');
    }
    data = new Float32Array(voxelCount);
    for (let i = 0; i < voxelCount; i++) {
      data[i] = view.getUint16(voxOffset + i * 2, littleEndian) * slope + inter;
    }
  } else if (datatype === 8) {
    // DT_INT32
    if (bytes.byteLength < voxOffset + voxelCount * 4) {
      throw new Error('Truncated NIfTI-1 int32 payload');
    }
    data = new Float32Array(voxelCount);
    for (let i = 0; i < voxelCount; i++) {
      data[i] = view.getInt32(voxOffset + i * 4, littleEndian) * slope + inter;
    }
  } else if (datatype === 64) {
    // DT_FLOAT64
    if (bytes.byteLength < voxOffset + voxelCount * 8) {
      throw new Error('Truncated NIfTI-1 float64 payload');
    }
    data = new Float32Array(voxelCount);
    for (let i = 0; i < voxelCount; i++) {
      data[i] = view.getFloat64(voxOffset + i * 8, littleEndian) * slope + inter;
    }
  } else {
    throw new Error(`Unsupported NIfTI-1 datatype code: ${datatype}`);
  }

  const { min, max } = computeMinMax(data);

  return {
    dims: [nx, ny, nz],
    voxelSize: [Number(dx.toFixed(4)), Number(dy.toFixed(4)), Number(dz.toFixed(4))],
    datatype,
    data,
    min,
    max,
  };
}

/**
 * Asynchronously parses either an uncompressed `.nii` or gzip-compressed `.nii.gz`
 * using standard Web Streams (`DecompressionStream('gzip')`).
 */
export async function parseNifti1Async(bufferOrBytes) {
  const bytes = toUint8Array(bufferOrBytes);
  if (bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const decompressedStream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const decompressedBuffer = await new Response(decompressedStream).arrayBuffer();
    return parseNifti1(new Uint8Array(decompressedBuffer));
  }
  return parseNifti1(bytes);
}

function clampCoord(val, limit) {
  const num = Number(val);
  if (!Number.isFinite(num)) {
    return Math.floor(limit / 2);
  }
  return Math.min(limit - 1, Math.max(0, Math.round(num)));
}

/**
 * Extracts orthogonal axial (z), coronal (y), and sagittal (x) 2D slices
 * from a parsed 3D volume, safely clamping coordinates to volume bounds.
 */
export function extractOrthogonalSlices(volume, coords = {}) {
  if (!volume || !Array.isArray(volume.dims) || !volume.data) {
    throw new Error('extractOrthogonalSlices requires a valid volume object');
  }
  const [nx, ny, nz] = volume.dims;
  const cx = clampCoord(coords.x, nx);
  const cy = clampCoord(coords.y, ny);
  const cz = clampCoord(coords.z, nz);
  const src = volume.data;

  // Axial plane at z = cz (width: nx, height: ny)
  const axialValues = new Float32Array(nx * ny);
  const zBase = ny * cz;
  for (let y = 0; y < ny; y++) {
    const srcOffset = nx * (y + zBase);
    const dstOffset = y * nx;
    for (let x = 0; x < nx; x++) {
      axialValues[dstOffset + x] = src[srcOffset + x];
    }
  }

  // Coronal plane at y = cy (width: nx, height: nz)
  const coronalValues = new Float32Array(nx * nz);
  for (let z = 0; z < nz; z++) {
    const srcOffset = nx * (cy + ny * z);
    const dstOffset = z * nx;
    for (let x = 0; x < nx; x++) {
      coronalValues[dstOffset + x] = src[srcOffset + x];
    }
  }

  // Sagittal plane at x = cx (width: ny, height: nz)
  const sagittalValues = new Float32Array(ny * nz);
  for (let z = 0; z < nz; z++) {
    const zOffset = ny * z;
    const dstOffset = z * ny;
    for (let y = 0; y < ny; y++) {
      sagittalValues[dstOffset + y] = src[cx + nx * (y + zOffset)];
    }
  }

  return {
    axial: { width: nx, height: ny, values: axialValues },
    coronal: { width: nx, height: nz, values: coronalValues },
    sagittal: { width: ny, height: nz, values: sagittalValues },
  };
}

function mapColormap(t, colormap) {
  if (colormap === 'hot') {
    const r = Math.min(1, t / 0.375) * 255;
    const g = Math.min(1, Math.max(0, (t - 0.375) / 0.375)) * 255;
    const b = Math.min(1, Math.max(0, (t - 0.75) / 0.25)) * 255;
    return [r, g, b];
  }
  if (colormap === 'cool') {
    if (t <= 0) {
      return [0, 0, 0];
    }
    const fade = t < 0.04 ? t / 0.04 : 1;
    const r = t * 255 * fade;
    const g = (1 - t) * 255 * fade;
    const b = 255 * fade;
    return [r, g, b];
  }
  const v = t * 255;
  return [v, v, v];
}

function isIsodoseContourPixel(doseValues, width, height, x, y, level) {
  const idx = y * width + x;
  const val = doseValues[idx];
  if (!Number.isFinite(val)) return false;

  let hasBelow = false;
  let minN = val;
  let maxN = val;

  if (x > 0) {
    const n = doseValues[idx - 1];
    if (n < level) hasBelow = true;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }
  if (x + 1 < width) {
    const n = doseValues[idx + 1];
    if (n < level) hasBelow = true;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }
  if (y > 0) {
    const n = doseValues[idx - width];
    if (n < level) hasBelow = true;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }
  if (y + 1 < height) {
    const n = doseValues[idx + width];
    if (n < level) hasBelow = true;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }

  if (val >= level && hasBelow) {
    return true;
  }
  if (Math.abs(val - level) <= 0.45 && maxN - minN > 0.05) {
    return true;
  }
  return false;
}

/**
 * Renders a 2D slice into a canvas-ready RGBA Uint8ClampedArray with optional
 * window/level, colormap, habitat segmentation overlay, and RT isodose contours.
 */
export function renderSliceToRGBA(slice, options = {}) {
  if (!slice || typeof slice.width !== 'number' || typeof slice.height !== 'number' || !slice.values) {
    throw new Error('renderSliceToRGBA requires slice { width, height, values }');
  }

  const { width, height, values } = slice;
  const pixelCount = width * height;
  const rgba = new Uint8ClampedArray(pixelCount * 4);

  const {
    min,
    max,
    windowCenter,
    windowWidth,
    colormap = 'grayscale',
    segSlice = null,
    segOpacity = 0.42,
    doseSlice = null,
    showIsodose = false,
  } = options;

  let low;
  let high;
  if (
    windowCenter !== undefined &&
    windowCenter !== null &&
    windowWidth !== undefined &&
    windowWidth !== null &&
    Number(windowWidth) > 0
  ) {
    const wc = Number(windowCenter);
    const ww = Number(windowWidth);
    low = wc - ww / 2;
    high = wc + ww / 2;
  } else {
    const stats = (min === undefined || min === null || max === undefined || max === null)
      ? computeMinMax(values)
      : { min: Number(min), max: Number(max) };
    low = min !== undefined && min !== null ? Number(min) : stats.min;
    high = max !== undefined && max !== null ? Number(max) : stats.max;
  }

  const span = high - low;
  const alpha = Math.min(1, Math.max(0, Number(segOpacity ?? 0.42)));
  const hasSeg = Boolean(segSlice && segSlice.values && segSlice.values.length === pixelCount);
  const hasDose = Boolean(showIsodose && doseSlice && doseSlice.values && doseSlice.values.length === pixelCount);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const val = values[i];
      let t = 0;
      if (span > 0) {
        t = (val - low) / span;
      } else if (val > low) {
        t = 1;
      }
      if (t < 0) t = 0;
      if (t > 1) t = 1;

      let [r, g, b] = mapColormap(t, colormap);

      if (hasSeg) {
        const label = Math.round(segSlice.values[i]);
        const segColor = HABITAT_COLORS[label];
        if (segColor) {
          r = r * (1 - alpha) + segColor[0] * alpha;
          g = g * (1 - alpha) + segColor[1] * alpha;
          b = b * (1 - alpha) + segColor[2] * alpha;
        }
      }

      if (hasDose) {
        const hit60 = isIsodoseContourPixel(doseSlice.values, width, height, x, y, 60);
        const hit46 = isIsodoseContourPixel(doseSlice.values, width, height, x, y, 46);
        if (hit60 && hit46) {
          const d = doseSlice.values[i];
          const chosen = Math.abs(d - 60) <= Math.abs(d - 46) ? ISODOSE_60_COLOR : ISODOSE_46_COLOR;
          [r, g, b] = chosen;
        } else if (hit60) {
          [r, g, b] = ISODOSE_60_COLOR;
        } else if (hit46) {
          [r, g, b] = ISODOSE_46_COLOR;
        }
      }

      const outIdx = i * 4;
      rgba[outIdx] = Math.round(r);
      rgba[outIdx + 1] = Math.round(g);
      rgba[outIdx + 2] = Math.round(b);
      rgba[outIdx + 3] = 255;
    }
  }

  return { width, height, rgba };
}

function deterministicTexture(x, y, z, phase) {
  return (
    0.5 * Math.sin(x * 0.73 + phase) * Math.cos(y * 0.67 - phase * 0.5) +
    0.3 * Math.cos((x + y) * 0.51 + z * 0.83) +
    0.2 * Math.sin(z * 1.13 - x * 0.41 + phase)
  );
}

function buildVolumeRecord(dims, voxelSize, datatype, data) {
  const { min, max } = computeMinMax(data);
  return {
    dims: [...dims],
    voxelSize: [...voxelSize],
    datatype,
    data,
    min,
    max,
  };
}

/**
 * Deterministically synthesizes realistic 3D anatomical MRI, perfusion, diffusion,
 * habitat segmentation, and IMRT dose volumes for 3 clinical glioma archetypes.
 */
export function synthesizeGbmCaseVolumes(casePresetId) {
  const preset = EXEMPLAR_CASE_PRESETS[casePresetId];
  if (!preset) {
    throw new Error(
      `Unknown GBM case preset "${casePresetId}". Expected one of: ${Object.keys(EXEMPLAR_CASE_PRESETS).join(', ')}`
    );
  }

  const dims = preset.dims;
  const voxelSize = [2, 2, 2];
  const [nx, ny, nz] = dims;
  const total = nx * ny * nz;

  const t1c = new Float32Array(total);
  const flair = new Float32Array(total);
  const t2 = new Float32Array(total);
  const rcbv = new Float32Array(total);
  const adc = new Float32Array(total);
  const seg = new Uint8Array(total);
  const rtdose = new Float32Array(total);

  const [tx, ty, tz] = preset.geometry.center;
  const [hx, hy, hz] = preset.geometry.hotspot;
  const { coreRadius, rimRadius, edemaRadius, mismatch, svzContact, seedPhase } = preset.geometry;

  // Brain center in [48, 56, 40] grid
  const cx0 = 23.5;
  const cy0 = 27.5;
  const cz0 = 19.5;

  for (let z = 0; z < nz; z++) {
    const nzNorm = (z - cz0) / 16.0;
    for (let y = 0; y < ny; y++) {
      const nyNorm = (y - cy0) / 23.2;
      // Subtle frontal tapering (+y is anterior in RAS)
      const frontalTaper = 1.0 - 0.09 * Math.max(0, nyNorm);
      for (let x = 0; x < nx; x++) {
        const idx = x + nx * (y + ny * z);
        const nxNorm = (x - cx0) / (19.2 * frontalTaper);

        // Realistic cerebral ellipsoid with gentle temporal lobe convexity
        const temporalBulge = 1.0 + 0.06 * Math.exp(-Math.pow((nzNorm + 0.18) * 3.2, 2));
        const rHead = Math.sqrt(Math.pow(nxNorm / temporalBulge, 2) + nyNorm * nyNorm + nzNorm * nzNorm);

        if (rHead > 1.08) {
          // Extracranial air
          continue;
        }

        const tex = deterministicTexture(x, y, z, seedPhase);

        if (rHead > 0.99) {
          // Thin cranialdiploe / scalp rim
          const rimFade = 1.0 - (rHead - 0.99) / 0.09;
          t1c[idx] = 210 * rimFade;
          flair[idx] = 155 * rimFade;
          t2[idx] = 180 * rimFade;
          rcbv[idx] = 0.25 * rimFade;
          adc[idx] = 450 * rimFade;
          continue;
        }

        // Subarachnoid CSF shell & interhemispheric falx fissure
        const inCallosumBridge =
          Math.abs(nxNorm) < 0.23 && nyNorm > -0.36 && nyNorm < 0.34 && nzNorm > 0.03 && nzNorm < 0.22;
        const inMidlineFissure =
          !inCallosumBridge && Math.abs(nxNorm) < 0.035 && (nzNorm > 0.16 || Math.abs(nyNorm) > 0.34);

        // Butterfly lateral ventricles (frontal + occipital/trigone horns)
        const ventCurve = 0.14 + 0.11 * Math.pow(Math.abs(nyNorm) / 0.38, 1.6);
        const distVentX = Math.abs(Math.abs(nxNorm) - ventCurve);
        const inLateralVentricle =
          nyNorm > -0.38 &&
          nyNorm < 0.36 &&
          nzNorm > -0.10 &&
          nzNorm < 0.20 &&
          distVentX < 0.075 * (1.05 - Math.abs(nzNorm - 0.05) * 3.0);

        const isSubarachnoidCsf = rHead > 0.945 || inMidlineFissure;

        // Baseline normal parenchyma (cortical gray matter ribbon vs deep white matter)
        const gyralWave =
          0.035 * Math.sin(x * 0.85 + y * 0.3) * Math.cos(y * 0.78 - z * 0.4) +
          0.02 * Math.cos(z * 0.95 + x * 0.5);
        const isCorticalGray = rHead > 0.78 + gyralWave;
        const isDeepGray =
          !inLateralVentricle &&
          Math.abs(nxNorm) > 0.16 &&
          Math.abs(nxNorm) < 0.36 &&
          nyNorm > -0.18 &&
          nyNorm < 0.18 &&
          nzNorm > -0.16 &&
          nzNorm < 0.10;

        let vT1c;
        let vFlair;
        let vT2;
        let vRcbv;
        let vAdc;

        if (isSubarachnoidCsf || inLateralVentricle) {
          // Ventricular / subarachnoid CSF
          vT1c = 125 + tex * 10;
          vFlair = 95 + tex * 8;
          vT2 = 915 + tex * 18;
          vRcbv = 0.12;
          vAdc = 2850 + tex * 60;
        } else if (isCorticalGray || isDeepGray) {
          // Cortical or basal ganglia gray matter
          vT1c = 415 + tex * 18;
          vFlair = 445 + tex * 18;
          vT2 = 455 + tex * 16;
          vRcbv = 1.85 + tex * 0.14;
          vAdc = 845 + tex * 25;
        } else {
          // Myelinated cerebral white matter (incl. corpus callosum)
          vT1c = 515 + tex * 16;
          vFlair = 375 + tex * 15;
          vT2 = 365 + tex * 15;
          vRcbv = 1.02 + tex * 0.09;
          vAdc = 765 + tex * 22;
        }

        // Tumor geometry with organic 3D lobulated boundary modulation
        const dxT = x - tx;
        const dyT = y - ty;
        const dzT = z - tz;
        const rawDist = Math.sqrt(dxT * dxT + dyT * dyT * 0.88 + dzT * dzT * 1.08);

        let lobulation = 0;
        if (rawDist > 0.25) {
          const ux = dxT / rawDist;
          const uy = dyT / rawDist;
          const uz = dzT / rawDist;
          lobulation =
            0.34 * Math.sin(3.0 * ux + 2.4 * uy + seedPhase) * Math.cos(2.6 * uz - seedPhase) +
            0.18 * Math.cos(4.2 * uy - 2.8 * ux);
        }
        const effDist = Math.max(0, rawDist + lobulation);

        // Distance to hyperperfused angiogenic hotspot
        const distHotspot = Math.sqrt(
          Math.pow(x - hx, 2) + Math.pow(y - hy, 2) + Math.pow(z - hz, 2)
        );
        const hotspotBoost = Math.exp(-(distHotspot * distHotspot) / 7.5);

        // Respect cerebral parenchymal envelope and contralateral hemisphere barrier (except callosal SVZ spread)
        const sameHemisphere = tx >= cx0 ? x >= cx0 - (svzContact ? 2.5 : 0.8) : x <= cx0 + (svzContact ? 2.5 : 0.8);
        const insideParenchyma = rHead <= 0.955 && sameHemisphere;

        if (insideParenchyma && effDist < coreRadius) {
          // Habitat 1: Necrotic Core (GBM) or T2-FLAIR Mismatch Microcystic Core (IDH-mutant Astrocytoma)
          seg[idx] = 1;
          if (mismatch) {
            // T2-FLAIR Mismatch Sign: Markedly homogeneous high T2 with central FLAIR suppression!
            const coreDepth = 1.0 - effDist / coreRadius;
            vT1c = 245 + tex * 12;
            vT2 = 905 + 25 * coreDepth + tex * 12;
            vFlair = 235 + 35 * (1.0 - coreDepth) + tex * 12;
            vRcbv = 0.62 + tex * 0.08;
            vAdc = 1720 + 160 * coreDepth + tex * 35;
          } else {
            // Coagulative central GBM necrosis
            vT1c = 195 + tex * 18;
            vFlair = 330 + tex * 28;
            vT2 = 845 + tex * 25;
            vRcbv = 0.22 + Math.max(0, tex * 0.06);
            vAdc = 1850 + tex * 75;
          }
        } else if (insideParenchyma && effDist < rimRadius) {
          // Habitat 2: Enhancing Rim / Microvascular Proliferation
          seg[idx] = 2;
          const rimProfile = Math.sin(((effDist - coreRadius) / (rimRadius - coreRadius)) * Math.PI);
          if (mismatch) {
            // Focal Grade-4 microvascular progression zone in CDKN2A/B-deleted IDH-mutant astrocytoma
            vT1c = 665 + 135 * hotspotBoost + 55 * rimProfile + tex * 18;
            vFlair = 735 + 60 * rimProfile + tex * 18;
            vT2 = 825 + 40 * rimProfile + tex * 15;
            vRcbv = 2.35 + 0.95 * hotspotBoost + 0.35 * rimProfile + tex * 0.12;
            vAdc = 710 - 65 * hotspotBoost + tex * 20;
          } else {
            // Classic thick irregular ring-enhancing IDH-wildtype GBM with neoangiogenic hotspot
            const svzAmp = svzContact ? 45 : 0;
            vT1c = 815 + svzAmp + 125 * hotspotBoost + 65 * rimProfile + tex * 22;
            vFlair = 670 + 70 * rimProfile + tex * 20;
            vT2 = 635 + 55 * rimProfile + tex * 18;
            vRcbv = 4.35 + (svzContact ? 0.45 : 0.15) + 1.65 * hotspotBoost + 0.6 * rimProfile + tex * 0.2;
            vAdc = 615 - 55 * hotspotBoost + tex * 22;
          }
        } else if (
          insideParenchyma &&
          !inLateralVentricle &&
          !isSubarachnoidCsf &&
          effDist < edemaRadius
        ) {
          // Habitat 3: Infiltrative FLAIR Edema (or Hyperintense FLAIR Mismatch Peripheral Rim)
          // Finger-like white-matter tracking (stronger edema infiltration in white matter than cortex)
          const edemaNorm = (effDist - rimRadius) / (edemaRadius - rimRadius);
          const wmFinger = isCorticalGray ? 0.78 : 1.0;
          if (edemaNorm < wmFinger) {
            seg[idx] = 3;
            const falloff = 1.0 - edemaNorm / wmFinger;
            if (mismatch) {
              // Bright hyperintense FLAIR rim framing the suppressed FLAIR core!
              const rimPeak = Math.exp(-Math.pow((edemaNorm - 0.18) / 0.42, 2));
              vT1c = 365 + 40 * (1.0 - falloff) + tex * 14;
              vFlair = 760 + 125 * rimPeak + tex * 16;
              vT2 = 745 + 95 * falloff + tex * 16;
              vRcbv = 1.15 + 0.25 * falloff + tex * 0.08;
              vAdc = 1180 + 180 * falloff + tex * 25;
            } else {
              // Vasogenic + infiltrative peritumoral GBM FLAIR hyperintensity
              vT1c = 355 + 85 * (1.0 - falloff) + tex * 15;
              vFlair = 735 + 165 * Math.pow(falloff, 0.65) + tex * 18;
              vT2 = 720 + 155 * Math.pow(falloff, 0.65) + tex * 18;
              vRcbv = 0.92 + 0.35 * falloff + tex * 0.09;
              vAdc = 1320 + 260 * falloff + tex * 30;
            }
          }
        }

        // IMRT Radiation Therapy Dose Distribution (Gy):
        // Two-tier clinical GBM plan: 60 Gy boost to GTV (core + enhancing rim + margin)
        // and 46 Gy to CTV (FLAIR infiltrative zone + margin), with conformal IMRT falloff.
        const ptv60Radius = rimRadius + 1.65;
        const ptv46Radius = edemaRadius + 1.85;
        let doseGy = 0;
        if (rawDist <= ptv60Radius) {
          const inner = 1.0 - Math.pow(rawDist / ptv60Radius, 2);
          doseGy = 60.0 + 2.8 * inner;
        } else if (rawDist <= ptv46Radius) {
          const u = (rawDist - ptv60Radius) / (ptv46Radius - ptv60Radius);
          // Smoothly transitions from 60 Gy at PTV60 edge to 46 Gy at PTV46 edge
          doseGy = 60.0 - 14.0 * (u * u * (3 - 2 * u));
        } else {
          const excess = rawDist - ptv46Radius;
          doseGy = 46.0 * Math.exp(-0.19 * excess * excess * 0.35 - 0.14 * excess);
        }
        rtdose[idx] = Math.max(0, Number(doseGy.toFixed(2)));

        t1c[idx] = Math.max(0, Math.round(vT1c * 10) / 10);
        flair[idx] = Math.max(0, Math.round(vFlair * 10) / 10);
        t2[idx] = Math.max(0, Math.round(vT2 * 10) / 10);
        rcbv[idx] = Math.max(0, Math.round(vRcbv * 100) / 100);
        adc[idx] = Math.max(0, Math.round(vAdc * 10) / 10);
      }
    }
  }

  const volumes = {
    t1c: buildVolumeRecord(dims, voxelSize, 16, t1c),
    flair: buildVolumeRecord(dims, voxelSize, 16, flair),
    t2: buildVolumeRecord(dims, voxelSize, 16, t2),
    rcbv: buildVolumeRecord(dims, voxelSize, 16, rcbv),
    adc: buildVolumeRecord(dims, voxelSize, 16, adc),
    seg: buildVolumeRecord(dims, voxelSize, 2, seg),
    rtdose: buildVolumeRecord(dims, voxelSize, 16, rtdose),
  };

  return {
    id: preset.id,
    title: preset.title,
    whoDiagnosis: preset.whoDiagnosis,
    audiences: [...preset.audiences],
    biomarkers: { ...preset.biomarkers },
    dims: [...dims],
    voxelSize: [...voxelSize],
    defaultCoords: { ...preset.defaultCoords },
    biopsyTargets: preset.biopsyTargets.map((b) => ({ ...b })),
    clinicalPearl: preset.clinicalPearl,
    volumes,
    ...volumes,
  };
}
