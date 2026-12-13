import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import {
  createNifti1Buffer,
  parseNifti1,
  parseNifti1Async,
  extractOrthogonalSlices,
  renderSliceToRGBA,
  synthesizeGbmCaseVolumes,
} from '../src/core/nifti.mjs';

test('createNifti1Buffer builds valid NIfTI-1 binary headers for float32 (16) and uint8 (2)', () => {
  const dims = [4, 5, 3];
  const voxelSize = [1.5, 2.0, 2.5];
  const total = dims[0] * dims[1] * dims[2];

  const floatData = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    floatData[i] = (i - 10) * 0.5;
  }

  const niiBytes = createNifti1Buffer({
    dims,
    voxelSize,
    datatype: 16,
    data: floatData,
  });

  assert.ok(niiBytes instanceof Uint8Array, 'Expected Uint8Array output');
  assert.equal(niiBytes.byteLength, 352 + total * 4);

  const view = new DataView(niiBytes.buffer, niiBytes.byteOffset, niiBytes.byteLength);
  assert.equal(view.getInt32(0, true), 348, 'sizeof_hdr must be 348');
  assert.equal(view.getInt16(40, true), 3, 'dim[0] must be 3');
  assert.equal(view.getInt16(42, true), 4, 'dim[1] must match nx');
  assert.equal(view.getInt16(44, true), 5, 'dim[2] must match ny');
  assert.equal(view.getInt16(46, true), 3, 'dim[3] must match nz');
  assert.equal(view.getInt16(70, true), 16, 'datatype must be 16 (float32)');
  assert.equal(view.getInt16(72, true), 32, 'bitpix must be 32 for float32');
  assert.ok(Math.abs(view.getFloat32(80, true) - 1.5) < 1e-5, 'pixdim[1] dx');
  assert.ok(Math.abs(view.getFloat32(84, true) - 2.0) < 1e-5, 'pixdim[2] dy');
  assert.ok(Math.abs(view.getFloat32(88, true) - 2.5) < 1e-5, 'pixdim[3] dz');
  assert.equal(view.getFloat32(108, true), 352, 'vox_offset must be 352');

  const magic = new TextDecoder().decode(niiBytes.subarray(344, 348));
  assert.equal(magic, 'n+1\0', 'magic must be "n+1\\0"');

  // uint8 (datatype 2)
  const u8Data = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    u8Data[i] = i % 4;
  }
  const u8Bytes = createNifti1Buffer({
    dims,
    voxelSize: [2, 2, 2],
    datatype: 2,
    data: u8Data,
  });
  assert.equal(u8Bytes.byteLength, 352 + total);
  const u8View = new DataView(u8Bytes.buffer, u8Bytes.byteOffset, u8Bytes.byteLength);
  assert.equal(u8View.getInt16(70, true), 2, 'datatype must be 2 (uint8)');
  assert.equal(u8View.getInt16(72, true), 8, 'bitpix must be 8 for uint8');
});

test('parseNifti1 and parseNifti1Async accurately round-trip raw .nii and gzipped .nii.gz buffers', async () => {
  const dims = [6, 5, 4];
  const voxelSize = [2, 2, 2.5];
  const total = dims[0] * dims[1] * dims[2];
  const src = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    src[i] = Math.sin(i * 0.25) * 100 + 250;
  }

  const rawNii = createNifti1Buffer({ dims, voxelSize, datatype: 16, data: src });
  const parsedSync = parseNifti1(rawNii);

  assert.deepEqual(parsedSync.dims, dims);
  assert.deepEqual(parsedSync.voxelSize, [2, 2, 2.5]);
  assert.equal(parsedSync.datatype, 16);
  assert.ok(parsedSync.data instanceof Float32Array);
  assert.equal(parsedSync.data.length, total);

  let expectedMin = Infinity;
  let expectedMax = -Infinity;
  for (let i = 0; i < total; i++) {
    assert.ok(Math.abs(parsedSync.data[i] - src[i]) < 1e-4);
    if (src[i] < expectedMin) expectedMin = src[i];
    if (src[i] > expectedMax) expectedMax = src[i];
  }
  assert.ok(Math.abs(parsedSync.min - expectedMin) < 1e-4);
  assert.ok(Math.abs(parsedSync.max - expectedMax) < 1e-4);

  // Also test ArrayBuffer input directly
  const parsedFromAb = parseNifti1(rawNii.buffer.slice(rawNii.byteOffset, rawNii.byteOffset + rawNii.byteLength));
  assert.deepEqual(parsedFromAb.dims, dims);

  // Gzipped .nii.gz round-trip via parseNifti1Async (DecompressionStream)
  const gzBuffer = gzipSync(rawNii);
  const gzUint8 = new Uint8Array(gzBuffer.buffer, gzBuffer.byteOffset, gzBuffer.byteLength);
  assert.equal(gzUint8[0], 0x1f);
  assert.equal(gzUint8[1], 0x8b);

  const parsedAsyncGz = await parseNifti1Async(gzUint8);
  assert.deepEqual(parsedAsyncGz.dims, dims);
  assert.deepEqual(parsedAsyncGz.voxelSize, [2, 2, 2.5]);
  assert.equal(parsedAsyncGz.datatype, 16);
  assert.ok(Math.abs(parsedAsyncGz.min - expectedMin) < 1e-4);
  assert.ok(Math.abs(parsedAsyncGz.max - expectedMax) < 1e-4);
  for (let i = 0; i < total; i++) {
    assert.ok(Math.abs(parsedAsyncGz.data[i] - src[i]) < 1e-4);
  }

  // Uncompressed input through parseNifti1Async should also succeed transparently
  const u8Src = new Uint8Array([0, 1, 2, 3, 1, 2, 0, 3]);
  const rawU8Nii = createNifti1Buffer({ dims: [2, 2, 2], datatype: 2, data: u8Src });
  const parsedU8 = await parseNifti1Async(gzipSync(rawU8Nii));
  assert.equal(parsedU8.datatype, 2);
  assert.ok(parsedU8.data instanceof Uint8Array);
  assert.equal(parsedU8.min, 0);
  assert.equal(parsedU8.max, 3);
  assert.deepEqual(Array.from(parsedU8.data), Array.from(u8Src));
});

test('extractOrthogonalSlices extracts exact axial, coronal, and sagittal planes and clamps out-of-bounds coords', () => {
  const nx = 5;
  const ny = 6;
  const nz = 4;
  const data = new Float32Array(nx * ny * nz);

  const encode = (x, y, z) => x * 100 + y * 10 + z;
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        data[x + nx * (y + ny * z)] = encode(x, y, z);
      }
    }
  }

  const volume = { dims: [nx, ny, nz], voxelSize: [2, 2, 2], datatype: 16, data, min: 0, max: 453 };
  const slices = extractOrthogonalSlices(volume, { x: 2, y: 3, z: 1 });

  // Axial slice at z = 1: width nx, height ny
  assert.equal(slices.axial.width, nx);
  assert.equal(slices.axial.height, ny);
  assert.ok(slices.axial.values instanceof Float32Array);
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      assert.equal(slices.axial.values[y * nx + x], encode(x, y, 1));
    }
  }

  // Coronal slice at y = 3: width nx, height nz
  assert.equal(slices.coronal.width, nx);
  assert.equal(slices.coronal.height, nz);
  assert.ok(slices.coronal.values instanceof Float32Array);
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      assert.equal(slices.coronal.values[z * nx + x], encode(x, 3, z));
    }
  }

  // Sagittal slice at x = 2: width ny, height nz
  assert.equal(slices.sagittal.width, ny);
  assert.equal(slices.sagittal.height, nz);
  assert.ok(slices.sagittal.values instanceof Float32Array);
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      assert.equal(slices.sagittal.values[z * ny + y], encode(2, y, z));
    }
  }

  // Out-of-bounds coordinates clamp safely to [0..nx-1], [0..ny-1], [0..nz-1]
  const clampedLow = extractOrthogonalSlices(volume, { x: -50, y: -12, z: -3 });
  assert.equal(clampedLow.axial.values[0], encode(0, 0, 0));
  assert.equal(clampedLow.coronal.values[0], encode(0, 0, 0));
  assert.equal(clampedLow.sagittal.values[0], encode(0, 0, 0));

  const clampedHigh = extractOrthogonalSlices(volume, { x: 999, y: 999, z: 999 });
  assert.equal(clampedHigh.axial.values[(ny - 1) * nx + (nx - 1)], encode(nx - 1, ny - 1, nz - 1));
  assert.equal(clampedHigh.coronal.values[(nz - 1) * nx + (nx - 1)], encode(nx - 1, ny - 1, nz - 1));
  assert.equal(clampedHigh.sagittal.values[(nz - 1) * ny + (ny - 1)], encode(nx - 1, ny - 1, nz - 1));
});

test('renderSliceToRGBA supports colormaps, habitat segmentation overlays, and 60 Gy / 46 Gy isodose contours', () => {
  const slice = {
    width: 4,
    height: 1,
    values: new Float32Array([0, 50, 75, 100]),
  };

  // Grayscale
  const gray = renderSliceToRGBA(slice, { min: 0, max: 100, colormap: 'grayscale' });
  assert.equal(gray.width, 4);
  assert.equal(gray.height, 1);
  assert.ok(gray.rgba instanceof Uint8ClampedArray);
  assert.equal(gray.rgba.length, 16);
  assert.deepEqual(Array.from(gray.rgba.subarray(0, 4)), [0, 0, 0, 255]);
  assert.deepEqual(Array.from(gray.rgba.subarray(12, 16)), [255, 255, 255, 255]);
  assert.equal(gray.rgba[4], gray.rgba[5]);
  assert.equal(gray.rgba[5], gray.rgba[6]);

  // Hot colormap (mid-intensity should be red-dominant)
  const hot = renderSliceToRGBA(slice, { min: 0, max: 100, colormap: 'hot' });
  assert.ok(hot.rgba[4] > hot.rgba[5], 'hot mid-value has R > G');
  assert.ok(hot.rgba[5] >= hot.rgba[6], 'hot mid-value has G >= B');

  // Cool colormap (mid-intensity should be blue-dominant)
  const cool = renderSliceToRGBA(slice, { min: 0, max: 100, colormap: 'cool' });
  assert.ok(cool.rgba[6] > cool.rgba[4], 'cool mid-value has B > R');

  // Habitat segmentation overlays: 1 crimson [220,53,69], 2 amber [255,193,7], 3 cyan [56,189,248]
  const zeroSlice = { width: 4, height: 1, values: new Float32Array([0, 0, 0, 0]) };
  const segSlice = { width: 4, height: 1, values: new Float32Array([0, 1, 2, 3]) };
  const segRendered = renderSliceToRGBA(zeroSlice, {
    min: 0,
    max: 100,
    segSlice,
    segOpacity: 1.0,
  });
  assert.deepEqual(Array.from(segRendered.rgba.subarray(0, 4)), [0, 0, 0, 255]);
  assert.deepEqual(Array.from(segRendered.rgba.subarray(4, 8)), [220, 53, 69, 255]);
  assert.deepEqual(Array.from(segRendered.rgba.subarray(8, 12)), [255, 193, 7, 255]);
  assert.deepEqual(Array.from(segRendered.rgba.subarray(12, 16)), [56, 189, 248, 255]);

  // Partial opacity blending (default 0.42)
  const blended = renderSliceToRGBA(zeroSlice, { min: 0, max: 100, segSlice, segOpacity: 0.5 });
  assert.equal(blended.rgba[4], 110); // 220 * 0.5

  // Isodose contours near 46 Gy ([168, 85, 247]) and 60 Gy ([244, 63, 94])
  const doseSlice = {
    width: 5,
    height: 1,
    values: new Float32Array([10, 45.2, 46.4, 58.0, 60.5]),
  };
  const baseForDose = { width: 5, height: 1, values: new Float32Array([50, 50, 50, 50, 50]) };
  const doseRendered = renderSliceToRGBA(baseForDose, {
    min: 0,
    max: 100,
    doseSlice,
    showIsodose: true,
  });

  // Pixel 2 crosses 46 Gy -> [168, 85, 247]
  assert.deepEqual(Array.from(doseRendered.rgba.subarray(8, 12)), [168, 85, 247, 255]);
  // Pixel 4 crosses 60 Gy -> [244, 63, 94]
  assert.deepEqual(Array.from(doseRendered.rgba.subarray(16, 20)), [244, 63, 94, 255]);
});

test('synthesizeGbmCaseVolumes generates realistic structured 3D radiogenomic phantoms for all 3 clinical presets', () => {
  const presets = [
    'gbm-idhwt-mgmt-meth',
    'gbm-idhwt-mesenchymal-svz',
    'astro-g4-idhmut-mismatch',
  ];

  const cases = {};
  for (const presetId of presets) {
    const bundle = synthesizeGbmCaseVolumes(presetId);
    cases[presetId] = bundle;

    assert.deepEqual(bundle.dims, [48, 56, 40]);
    for (const seq of ['t1c', 'flair', 't2', 'rcbv', 'adc', 'seg', 'rtdose']) {
      const vol = bundle.volumes[seq];
      assert.ok(vol, `Missing ${seq} for ${presetId}`);
      assert.deepEqual(vol.dims, [48, 56, 40]);
      assert.equal(vol.data.length, 48 * 56 * 40);
    }

    // Verify all 3 habitat labels (1: necrosis/core, 2: enhancing rim, 3: FLAIR edema) exist in seg
    const segData = bundle.volumes.seg.data;
    const t1cData = bundle.volumes.t1c.data;
    const rcbvData = bundle.volumes.rcbv.data;
    const flairData = bundle.volumes.flair.data;
    const doseData = bundle.volumes.rtdose.data;

    let sumT1cCore = 0, countCore = 0;
    let sumT1cRim = 0, countRim = 0;
    let sumRcbvCore = 0, sumRcbvRim = 0;
    let sumFlairEdema = 0, countEdema = 0;
    let sumT1cBrain = 0, sumFlairBrain = 0, sumRcbvBrain = 0, countBrain = 0;

    for (let i = 0; i < segData.length; i++) {
      const label = segData[i];
      if (label === 1) {
        sumT1cCore += t1cData[i];
        sumRcbvCore += rcbvData[i];
        countCore++;
      } else if (label === 2) {
        sumT1cRim += t1cData[i];
        sumRcbvRim += rcbvData[i];
        countRim++;
      } else if (label === 3) {
        sumFlairEdema += flairData[i];
        countEdema++;
      } else if (t1cData[i] > 250) {
        sumT1cBrain += t1cData[i];
        sumFlairBrain += flairData[i];
        sumRcbvBrain += rcbvData[i];
        countBrain++;
      }
    }

    assert.ok(countCore > 15, `${presetId} should have substantial core voxels`);
    assert.ok(countRim > 40, `${presetId} should have substantial enhancing rim voxels`);
    assert.ok(countEdema > 80, `${presetId} should have substantial edema/FLAIR rim voxels`);
    assert.ok(countBrain > 5000, `${presetId} should have realistic 3D brain parenchyma`);

    const meanT1cCore = sumT1cCore / countCore;
    const meanT1cRim = sumT1cRim / countRim;
    const meanT1cBrain = sumT1cBrain / countBrain;
    const meanRcbvRim = sumRcbvRim / countRim;
    const meanRcbvCore = sumRcbvCore / countCore;
    const meanRcbvBrain = sumRcbvBrain / countBrain;
    const meanFlairEdema = sumFlairEdema / countEdema;
    const meanFlairBrain = sumFlairBrain / countBrain;

    assert.ok(meanT1cRim > meanT1cCore * 1.8, `${presetId}: enhancing rim T1c (${meanT1cRim}) must exceed core (${meanT1cCore})`);
    assert.ok(meanT1cRim > meanT1cBrain * 1.3, `${presetId}: enhancing rim T1c must exceed normal brain`);
    assert.ok(meanRcbvRim > meanRcbvCore * 2.0, `${presetId}: enhancing rim rCBV must exceed necrotic core`);
    assert.ok(meanRcbvRim > meanRcbvBrain * 1.4, `${presetId}: enhancing rim rCBV must exceed normal brain`);
    assert.ok(meanFlairEdema > meanFlairBrain * 1.4, `${presetId}: FLAIR edema/rim must exceed normal brain FLAIR`);
    assert.ok(bundle.volumes.rtdose.max >= 60, `${presetId}: RT dose should reach >= 60 Gy boost`);
    assert.ok(doseData.some((d) => d >= 45 && d <= 47), `${presetId}: RT dose should span 46 Gy CTV region`);
  }

  // Specific check: IDH-wildtype GBMs have markedly elevated rCBV in enhancing rim (> 3.5)
  for (const gbmId of ['gbm-idhwt-mgmt-meth', 'gbm-idhwt-mesenchymal-svz']) {
    const { seg, rcbv } = cases[gbmId].volumes;
    let sum = 0, n = 0;
    for (let i = 0; i < seg.data.length; i++) {
      if (seg.data[i] === 2) {
        sum += rcbv.data[i];
        n++;
      }
    }
    assert.ok(sum / n > 3.5, `${gbmId} should show marked hyperperfusion (mean rCBV > 3.5) in enhancing rim`);
  }

  // Specific check: "astro-g4-idhmut-mismatch" exhibits T2-FLAIR mismatch!
  // Core is strongly T2-hyperintense while centrally suppressed on FLAIR relative to both T2 and the surrounding FLAIR rim.
  const mismatch = cases['astro-g4-idhmut-mismatch'].volumes;
  let coreT2 = 0, coreFlair = 0, coreN = 0;
  let rimFlair = 0, rimN = 0;
  let normalT2 = 0, normalFlair = 0, normalN = 0;

  for (let i = 0; i < mismatch.seg.data.length; i++) {
    const lbl = mismatch.seg.data[i];
    if (lbl === 1) {
      coreT2 += mismatch.t2.data[i];
      coreFlair += mismatch.flair.data[i];
      coreN++;
    } else if (lbl === 3) {
      rimFlair += mismatch.flair.data[i];
      rimN++;
    } else if (lbl === 0 && mismatch.t1c.data[i] > 350 && mismatch.t2.data[i] < 600) {
      normalT2 += mismatch.t2.data[i];
      normalFlair += mismatch.flair.data[i];
      normalN++;
    }
  }

  const meanCoreT2 = coreT2 / coreN;
  const meanCoreFlair = coreFlair / coreN;
  const meanRimFlair = rimFlair / rimN;
  const meanNormalT2 = normalT2 / normalN;
  const meanNormalFlair = normalFlair / normalN;

  assert.ok(meanCoreT2 > meanNormalT2 * 1.8, `Mismatch core must be strongly T2-hyperintense (${meanCoreT2} vs ${meanNormalT2})`);
  assert.ok(meanCoreFlair < meanCoreT2 * 0.45, `Mismatch core FLAIR (${meanCoreFlair}) must be suppressed relative to T2 (${meanCoreFlair} vs ${meanCoreT2})`);
  assert.ok(meanCoreFlair < meanNormalFlair * 0.9, `Mismatch core FLAIR (${meanCoreFlair}) should be relatively suppressed below normal parenchyma (${meanNormalFlair})`);
  assert.ok(meanRimFlair > meanCoreFlair * 2.0, `Hyperintense FLAIR rim (${meanRimFlair}) must surround suppressed FLAIR core (${meanCoreFlair})`);
});

test('src/core/nifti.mjs is strictly browser-compatible with zero Node-only built-ins', () => {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const niftiSource = readFileSync(resolve(__dirname, '..', 'src', 'core', 'nifti.mjs'), 'utf8');

  assert.ok(!/node:fs|node:zlib|node:path/.test(niftiSource), 'Must not import node:fs, node:zlib, or node:path');
  assert.ok(!/\bBuffer\b/.test(niftiSource), 'Must not reference Node Buffer global');
});

test('data/volumes/manifest.json exists and every referenced .nii.gz volume parses cleanly via parseNifti1Async', async () => {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const rootDir = resolve(__dirname, '..');
  const manifestPath = resolve(rootDir, 'data', 'volumes', 'manifest.json');

  assert.ok(existsSync(manifestPath), 'data/volumes/manifest.json must exist');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.length, 3, 'manifest.json must contain 3 exemplar glioma cases');

  const expectedIds = [
    'gbm-idhwt-mgmt-meth',
    'gbm-idhwt-mesenchymal-svz',
    'astro-g4-idhmut-mismatch',
  ];
  assert.deepEqual(manifest.map((c) => c.id), expectedIds);

  const requiredSequences = ['t1c', 'flair', 't2', 'rcbv', 'adc', 'seg', 'rtdose'];

  for (const caseEntry of manifest) {
    assert.deepEqual(caseEntry.dims, [48, 56, 40]);
    assert.ok(Array.isArray(caseEntry.biopsyTargets) && caseEntry.biopsyTargets.length >= 2);

    const parsedSeqs = {};
    for (const seq of requiredSequences) {
      const relPath = caseEntry.sequences[seq];
      assert.equal(relPath, `./data/volumes/${caseEntry.id}/${seq}.nii.gz`);

      const diskPath = resolve(rootDir, relPath);
      assert.ok(existsSync(diskPath), `Missing volume file: ${relPath}`);

      const rawBuf = readFileSync(diskPath);
      const bytes = new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength);
      assert.equal(bytes[0], 0x1f, `${relPath} should be gzipped`);
      assert.equal(bytes[1], 0x8b, `${relPath} should be gzipped`);

      const parsed = await parseNifti1Async(bytes);
      assert.deepEqual(parsed.dims, [48, 56, 40]);
      assert.deepEqual(parsed.voxelSize, [2, 2, 2]);
      assert.equal(parsed.datatype, seq === 'seg' ? 2 : 16);
      assert.ok(parsed.max > parsed.min, `${relPath} must have non-constant intensity range`);
      parsedSeqs[seq] = parsed;
    }

    // Verify biopsy target coordinates align with actual 3D habitat labels in seg.nii.gz
    const [nx, ny] = parsedSeqs.seg.dims;
    for (const target of caseEntry.biopsyTargets) {
      const voxelIdx = target.x + nx * (target.y + ny * target.z);
      const segLabel = parsedSeqs.seg.data[voxelIdx];
      if (target.zoneId === 'enhancing-rim') {
        assert.equal(segLabel, 2, `${caseEntry.id} ${target.id} must land on enhancing rim (label 2)`);
      } else if (target.zoneId === 'necrotic-core' || target.zoneId === 'cellular-tumor') {
        assert.equal(segLabel, 1, `${caseEntry.id} ${target.id} must land on core (label 1)`);
      } else if (target.zoneId === 'infiltrating-flair') {
        assert.equal(segLabel, 3, `${caseEntry.id} ${target.id} must land on infiltrating FLAIR edema (label 3)`);
      }
    }

    // Verify full slice extraction + overlay + isodose rendering pipeline on real .nii.gz assets
    const t1Slices = extractOrthogonalSlices(parsedSeqs.t1c, caseEntry.defaultCoords);
    const segSlices = extractOrthogonalSlices(parsedSeqs.seg, caseEntry.defaultCoords);
    const doseSlices = extractOrthogonalSlices(parsedSeqs.rtdose, caseEntry.defaultCoords);

    const renderedAxial = renderSliceToRGBA(t1Slices.axial, {
      min: parsedSeqs.t1c.min,
      max: parsedSeqs.t1c.max,
      segSlice: segSlices.axial,
      segOpacity: 0.42,
      doseSlice: doseSlices.axial,
      showIsodose: true,
    });

    assert.equal(renderedAxial.rgba.length, 48 * 56 * 4);
    let has60Contour = false;
    let has46Contour = false;
    for (let p = 0; p < renderedAxial.rgba.length; p += 4) {
      const r = renderedAxial.rgba[p];
      const g = renderedAxial.rgba[p + 1];
      const b = renderedAxial.rgba[p + 2];
      if (r === 244 && g === 63 && b === 94) has60Contour = true;
      if (r === 168 && g === 85 && b === 247) has46Contour = true;
    }
    assert.ok(has60Contour, `${caseEntry.id} axial slice at defaultCoords must display 60 Gy isodose contour`);
    assert.ok(has46Contour, `${caseEntry.id} axial slice at defaultCoords must display 46 Gy isodose contour`);
  }
});
