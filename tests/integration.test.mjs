import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

function createSubpathServer(distDir, subpathPrefix = '/gbm-radiogenomics-hub') {
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.gz': 'application/gzip'
  };

  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    if (!reqUrl.pathname.startsWith(subpathPrefix + '/')) {
      res.writeHead(404);
      res.end('Outside GitHub Pages project subpath');
      return;
    }
    let relPath = reqUrl.pathname.slice(subpathPrefix.length + 1);
    if (!relPath) relPath = 'index.html';
    const safePath = path.resolve(distDir, relPath);
    if (!safePath.startsWith(distDir) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(safePath);
    res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
    fs.createReadStream(safePath).pipe(res);
  });
}

test('End-to-end GitHub Pages subpath serving: all HTML, JS, CSS, JSON datasets, and 21 .nii.gz volumes resolve cleanly and cross-link without errors', async () => {
  const { buildSite } = await import('../scripts/build-site.mjs');
  buildSite({ rootDir: ROOT_DIR, outDir: DIST_DIR });

  assert.equal(fs.existsSync(path.join(DIST_DIR, '.nojekyll')), true, '.nojekyll must exist in dist/');

  const nifti = await import('../dist/core/nifti.mjs');
  const engines = await import('../dist/core/engines.mjs');
  const validators = await import('../dist/core/validators.mjs');

  const server = createSubpathServer(DIST_DIR, '/gbm-radiogenomics-hub');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}/gbm-radiogenomics-hub/`;

    // Verify root outside subpath fails with 404 (proving tests strictly catch root-absolute leaks)
    const rootLeakResp = await fetch(`http://127.0.0.1:${port}/styles.css`);
    assert.equal(rootLeakResp.status, 404);

    // Fetch index.html, styles.css, app.mjs, core modules under project subpath
    for (const rel of ['./', './index.html', './styles.css', './app.mjs', './core/nifti.mjs', './core/engines.mjs']) {
      const resp = await fetch(new URL(rel, baseUrl));
      assert.equal(resp.status, 200, `Expected 200 OK for ${rel} under subpath`);
    }

    const indexHtml = await (await fetch(new URL('./index.html', baseUrl))).text();

    // Fetch all JSON datasets over HTTP subpath
    const fetchJson = async (rel) => {
      const resp = await fetch(new URL(rel, baseUrl));
      assert.equal(resp.status, 200, `Expected 200 OK for dataset ${rel}`);
      return resp.json();
    };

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
      fetchJson('./data/audiences.json'),
      fetchJson('./data/volumes/manifest.json'),
      fetchJson('./data/visual-reference.json'),
      fetchJson('./data/pathway-stages.json'),
      fetchJson('./data/cohorts.json'),
      fetchJson('./data/benchmarks.json'),
      fetchJson('./data/spatial-habitats.json'),
      fetchJson('./data/observatory.json')
    ]);

    // Validate full bundle via dist validator
    const validation = validators.validateAllDatasets({
      audiences,
      visualReference,
      pathwayStages,
      cohorts,
      benchmarks,
      spatialHabitats,
      observatory
    });
    assert.equal(validation.valid, true, `Dataset validation failed: ${validation.errors.join('; ')}`);

    // Cross-module check 1: Every exemplar case & sequence in manifest.json resolves over HTTP and renders slices
    const caseMap = new Map(volumeManifest.map((c) => [c.id, c]));
    assert.equal(caseMap.size, 3);

    for (const c of volumeManifest) {
      for (const [seqKey, seqRelUrl] of Object.entries(c.sequences)) {
        const resp = await fetch(new URL(seqRelUrl, baseUrl));
        assert.equal(resp.status, 200, `Missing volume ${seqRelUrl} for ${c.id}:${seqKey}`);
        const buf = await resp.arrayBuffer();
        const parsed = await nifti.parseNifti1Async(buf);
        assert.deepEqual(parsed.dims, c.dims);
      }
      // Render orthogonal slices with seg + rtdose overlays at defaultCoords
      const t1cVol = await nifti.parseNifti1Async(await (await fetch(new URL(c.sequences.t1c, baseUrl))).arrayBuffer());
      const segVol = await nifti.parseNifti1Async(await (await fetch(new URL(c.sequences.seg, baseUrl))).arrayBuffer());
      const doseVol = await nifti.parseNifti1Async(await (await fetch(new URL(c.sequences.rtdose, baseUrl))).arrayBuffer());
      const slices = nifti.extractOrthogonalSlices(t1cVol, c.defaultCoords);
      const segSlices = nifti.extractOrthogonalSlices(segVol, c.defaultCoords);
      const doseSlices = nifti.extractOrthogonalSlices(doseVol, c.defaultCoords);
      const rgba = nifti.renderSliceToRGBA(slices.axial, {
        min: t1cVol.min,
        max: t1cVol.max,
        segSlice: segSlices.axial,
        doseSlice: doseSlices.axial,
        showIsodose: true
      });
      assert.equal(rgba.rgba.length, c.dims[0] * c.dims[1] * 4);
    }

    // Cross-module check 2: Visual reference cards point to valid exemplar caseId & sequence in manifest
    for (const card of visualReference) {
      const targetCase = caseMap.get(card.linkedCaseId);
      assert.ok(targetCase, `Visual card ${card.id} references unknown case ${card.linkedCaseId}`);
      assert.ok(
        targetCase.sequences[card.preferredSequence],
        `Visual card ${card.id} references unavailable sequence ${card.preferredSequence} on ${card.linkedCaseId}`
      );
    }

    // Cross-module check 3: Pathway stage viewerPresets point to valid exemplar caseId & sequence
    for (const stage of pathwayStages) {
      const targetCase = caseMap.get(stage.viewerPreset.caseId);
      assert.ok(targetCase, `Stage ${stage.id} references unknown case ${stage.viewerPreset.caseId}`);
      assert.ok(
        targetCase.sequences[stage.viewerPreset.sequence],
        `Stage ${stage.id} references unavailable sequence ${stage.viewerPreset.sequence}`
      );
    }

    // Cross-module check 4: Spatial SVG data-zone attributes in index.html match spatial-habitats.json IDs
    const habitatIds = new Set(spatialHabitats.map((h) => h.id));
    const svgZones = [...indexHtml.matchAll(/data-zone="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(svgZones.length >= 6, 'Expected concentric SVG rings with data-zone attributes');
    for (const zId of svgZones) {
      assert.ok(habitatIds.has(zId), `SVG ring data-zone="${zId}" does not match any habitat ID in spatial-habitats.json`);
    }

    // Cross-module check 5: Sandbox case dropdown options in index.html match manifest case IDs
    const sandboxSelectMatch = indexHtml.match(/<select[^>]*id="sandbox-case"[^>]*>([\s\S]*?)<\/select>/);
    assert.ok(sandboxSelectMatch, 'Expected #sandbox-case select element in index.html');
    const sandboxCaseOptions = [...sandboxSelectMatch[1].matchAll(/value="([^"]+)"/g)].map((m) => m[1]);
    for (const optId of sandboxCaseOptions) {
      assert.ok(caseMap.has(optId), `#sandbox-case option "${optId}" must exist in volume manifest`);
      const sim = engines.simulateRadiogenomicSensitivity({ caseId: optId });
      assert.ok(sim.iccStability > 0 && sim.shapFeatures.length > 0);
    }

    // Cross-module check 6: Exercise all audience filters and engine pipelines against real data
    for (const aud of ['all', 'researchers', 'clinicians', 'radiologists', 'community']) {
      const cohortRes = engines.queryCohorts(cohorts, { audience: aud });
      assert.ok(cohortRes.matchedCohorts.length > 0, `Expected cohorts for audience ${aud}`);
      const manifestBundle = engines.generateCohortManifest(cohortRes.matchedCohorts, { audience: aud });
      assert.ok(manifestBundle.csvText.includes('UPenn-GBM') || manifestBundle.matchedCohorts?.length !== 0);
      assert.ok(manifestBundle.pythonScript.includes('def '));

      const obsRes = engines.filterObservatory(observatory, { audience: aud });
      assert.ok(obsRes.items.length > 0, `Expected observatory records for audience ${aud}`);
    }

    const ranked = engines.rankBenchmarks(benchmarks, { sortBy: 'generalizationGap', leakageFreeOnly: true });
    assert.ok(ranked.length >= 5);
    assert.ok(ranked[0].generalizationGap <= ranked[ranked.length - 1].generalizationGap);

    const doseProfile = engines.computeSpatialDoseProfile(spatialHabitats, {
      selectedZoneId: 'hypoxic-rim',
      boostGy: 66,
      standardGy: 46
    });
    assert.equal(doseProfile.selectedZone.id, 'hypoxic-rim');
    assert.ok(doseProfile.selectedZone.bed10 > 75);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
