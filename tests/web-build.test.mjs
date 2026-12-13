import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

test('buildSite copies web, core, recursive data & schemas, and writes .nojekyll in isolated temp dirs', async () => {
  const { buildSite } = await import('../scripts/build-site.mjs');
  assert.equal(typeof buildSite, 'function', 'scripts/build-site.mjs must export buildSite()');

  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'gbm-web-test-'));
  const tempFixtureDir = path.join(tempBase, 'fixture-root');
  const tempOutDir = path.join(tempBase, 'fixture-dist');

  try {
    // Seed real src/web/* from repository
    const realWebDir = path.join(REPO_ROOT, 'src', 'web');
    assert.ok(fs.existsSync(realWebDir), 'src/web directory must exist');

    const fixtureWebDir = path.join(tempFixtureDir, 'src', 'web');
    fs.mkdirSync(fixtureWebDir, { recursive: true });
    for (const fileName of ['index.html', 'styles.css', 'app.mjs']) {
      const srcFile = path.join(realWebDir, fileName);
      assert.ok(fs.existsSync(srcFile), `src/web/${fileName} must exist`);
      fs.copyFileSync(srcFile, path.join(fixtureWebDir, fileName));
    }

    // Seed isolated minimal stub src/core/*, data/**, and schemas/** (no race with sibling agents)
    const fixtureCoreDir = path.join(tempFixtureDir, 'src', 'core');
    fs.mkdirSync(fixtureCoreDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureCoreDir, 'nifti.mjs'), 'export const parseNifti1 = () => ({});\n');
    fs.writeFileSync(path.join(fixtureCoreDir, 'engines.mjs'), 'export const queryCohorts = () => ({});\n');
    fs.writeFileSync(path.join(fixtureCoreDir, 'validators.mjs'), 'export const validateAllDatasets = () => ({ valid: true, errors: [] });\n');

    const fixtureDataVolumesDir = path.join(tempFixtureDir, 'data', 'volumes', 'gbm-idhwt-mgmt-meth');
    fs.mkdirSync(fixtureDataVolumesDir, { recursive: true });
    fs.writeFileSync(path.join(tempFixtureDir, 'data', 'audiences.json'), JSON.stringify([{ id: 'researchers' }]));
    fs.writeFileSync(path.join(tempFixtureDir, 'data', 'volumes', 'manifest.json'), JSON.stringify([]));
    fs.writeFileSync(path.join(fixtureDataVolumesDir, 't1c.nii.gz'), Buffer.from([0x1f, 0x8b, 0x08, 0x00]));

    const fixtureSchemasDir = path.join(tempFixtureDir, 'schemas');
    fs.mkdirSync(fixtureSchemasDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureSchemasDir, 'benchmark.schema.json'), JSON.stringify({ type: 'object' }));

    const result = await buildSite({ rootDir: tempFixtureDir, outDir: tempOutDir });
    assert.ok(result && result.outDir === tempOutDir, 'buildSite should return metadata with outDir');

    // Verify copied outputs
    assert.ok(fs.existsSync(path.join(tempOutDir, 'index.html')), 'outDir/index.html must exist');
    assert.ok(fs.existsSync(path.join(tempOutDir, 'styles.css')), 'outDir/styles.css must exist');
    assert.ok(fs.existsSync(path.join(tempOutDir, 'app.mjs')), 'outDir/app.mjs must exist');
    assert.ok(fs.existsSync(path.join(tempOutDir, '.nojekyll')), 'outDir/.nojekyll must exist');
    assert.ok(fs.existsSync(path.join(tempOutDir, 'core', 'nifti.mjs')), 'outDir/core/nifti.mjs must exist');
    assert.ok(fs.existsSync(path.join(tempOutDir, 'core', 'engines.mjs')), 'outDir/core/engines.mjs must exist');
    assert.ok(fs.existsSync(path.join(tempOutDir, 'data', 'audiences.json')), 'outDir/data/audiences.json must exist');
    assert.ok(
      fs.existsSync(path.join(tempOutDir, 'data', 'volumes', 'gbm-idhwt-mgmt-meth', 't1c.nii.gz')),
      'nested volume files under data/** must be copied'
    );
    assert.ok(
      fs.existsSync(path.join(tempOutDir, 'schemas', 'benchmark.schema.json')),
      'schemas/** files must be copied'
    );

    // Verify ES module syntax validity of copied app.mjs without touching repo dist/
    execFileSync(process.execPath, ['--check', path.join(tempOutDir, 'app.mjs')]);
  } finally {
    fs.rmSync(tempBase, { recursive: true, force: true });
  }
});

test('GitHub Pages subpath safety: zero root-absolute local URLs in index.html, styles.css, and app.mjs', () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, 'src', 'web', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(REPO_ROOT, 'src', 'web', 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(REPO_ROOT, 'src', 'web', 'app.mjs'), 'utf8');

  // Ensure local stylesheet and module script references use ./ relative paths
  assert.match(html, /href=["']\.\/styles\.css["']/, 'index.html must link ./styles.css relatively');
  assert.match(html, /src=["']\.\/app\.mjs["']/, 'index.html must load ./app.mjs relatively');

  // Disallow root-absolute href="/..." or src="/..." (excluding protocol-relative shouldn't exist either as zero external CDNs)
  assert.doesNotMatch(html, /\b(?:href|src)\s*=\s*["']\/[^"']*["']/i, 'index.html must not contain root-absolute href or src');
  assert.doesNotMatch(html, /https?:\/\/cdn\./i, 'index.html must not depend on external CDNs');
  assert.doesNotMatch(css, /url\(\s*["']?\//i, 'styles.css must not contain root-absolute url(/...)');

  // Disallow root-absolute fetch('/...'), import ... from '/...', or import('/...')
  assert.doesNotMatch(js, /\bfetch\s*\(\s*[`"']\//, 'app.mjs must not call fetch("/...") with root-absolute path');
  assert.doesNotMatch(js, /\bfrom\s*["']\//, 'app.mjs must not import from "/..." with root-absolute path');
  assert.doesNotMatch(js, /\bimport\s*\(\s*[`"']\//, 'app.mjs must not dynamically import("/...") with root-absolute path');

  // Confirm relative module imports and relative ./data/ references exist
  assert.match(js, /\.\/core\/nifti\.mjs/, 'app.mjs must import ./core/nifti.mjs');
  assert.match(js, /\.\/core\/engines\.mjs/, 'app.mjs must import ./core/engines.mjs');
  assert.match(js, /\.\/data\/audiences\.json/, 'app.mjs must reference ./data/audiences.json');
  assert.match(js, /\.\/data\/volumes\/manifest\.json/, 'app.mjs must reference ./data/volumes/manifest.json');
  assert.match(
    js,
    /audiences:\s*\[\s*'researchers',\s*'clinicians',\s*'radiologists',\s*'community'\s*\]/,
    'app.mjs benchmark PR generator should include all 4 default audiences including radiologists'
  );
});

test('index.html exposes semantic navigation, 5 audience roles, all 7 interactive sections, 3 orthogonal canvases, and NIfTI upload', () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, 'src', 'web', 'index.html'), 'utf8');

  assert.match(html, /<nav\b/i, 'index.html must contain semantic <nav>');

  // Audience switcher buttons/options for all 5 roles
  for (const role of ['all', 'researchers', 'clinicians', 'radiologists', 'community']) {
    assert.match(
      html,
      new RegExp(`data-audience=["']${role}["']`),
      `index.html must include audience switcher control for "${role}"`
    );
  }

  // All 7 dedicated interactive sections
  const requiredSections = [
    'visual-hub',
    'pathway',
    'cohorts',
    'benchmarks',
    'spatial',
    'sandbox',
    'observatory'
  ];
  for (const sectionId of requiredSections) {
    assert.match(
      html,
      new RegExp(`id=["']${sectionId}["']`),
      `index.html must contain section container #${sectionId}`
    );
    assert.match(
      html,
      new RegExp(`href=["']#${sectionId}["']`),
      `index.html navigation must link to #${sectionId}`
    );
  }

  // 3 orthogonal <canvas> viewports (axial, coronal, sagittal)
  for (const plane of ['axial', 'coronal', 'sagittal']) {
    assert.match(
      html,
      new RegExp(`<canvas[^>]*data-plane=["']${plane}["']|<canvas[^>]*id=["'][^"']*${plane}[^"']*["']`, 'i'),
      `index.html must include a <canvas> viewport for ${plane}`
    );
  }

  // Custom .nii / .nii.gz file upload input
  assert.match(html, /type=["']file["']/i, 'index.html must include a file input for local NIfTI volumes');
  assert.match(html, /\.nii/i, 'index.html file input must accept .nii / .nii.gz files');
});

test('GitHub Actions workflows, issue/PR templates, and multi-audience documentation exist and are properly configured', () => {
  const deployPagesPath = path.join(REPO_ROOT, '.github', 'workflows', 'deploy-pages.yml');
  const validatePrPath = path.join(REPO_ROOT, '.github', 'workflows', 'validate-pr.yml');
  const updateObsPath = path.join(REPO_ROOT, '.github', 'workflows', 'update-observatory.yml');

  assert.ok(fs.existsSync(deployPagesPath), 'deploy-pages.yml must exist');
  assert.ok(fs.existsSync(validatePrPath), 'validate-pr.yml must exist');
  assert.ok(fs.existsSync(updateObsPath), 'update-observatory.yml must exist');

  const deployYaml = fs.readFileSync(deployPagesPath, 'utf8');
  assert.match(deployYaml, /actions\/upload-pages-artifact@v\d+/, 'deploy-pages.yml must use actions/upload-pages-artifact');
  assert.match(deployYaml, /actions\/deploy-pages@v\d+/, 'deploy-pages.yml must use actions/deploy-pages');
  assert.match(deployYaml, /pages:\s*write/, 'deploy-pages.yml must request pages: write permission');
  assert.match(deployYaml, /id-token:\s*write/, 'deploy-pages.yml must request id-token: write permission');

  const validateYaml = fs.readFileSync(validatePrPath, 'utf8');
  assert.match(validateYaml, /pull_request/, 'validate-pr.yml must trigger on pull_request');

  const updateYaml = fs.readFileSync(updateObsPath, 'utf8');
  assert.match(updateYaml, /schedule:/, 'update-observatory.yml must configure scheduled cron runs');
  assert.match(updateYaml, /workflow_dispatch:/, 'update-observatory.yml must support manual workflow_dispatch');
  assert.match(
    updateYaml,
    /node\s+scripts\/update-observatory\.mjs\s+--live/,
    'update-observatory.yml must invoke update-observatory.mjs with --live flag'
  );

  // Templates & Repo Docs
  for (const relPath of [
    '.github/ISSUE_TEMPLATE/benchmark-submission.yml',
    '.github/pull_request_template.md',
    'README.md',
    'CONTRIBUTING.md',
    'CITATION.cff',
    'LICENSE'
  ]) {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, relPath)), `${relPath} must exist`);
  }

  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  assert.match(readme, /Researcher/i, 'README.md must categorize guidance for DL Researchers');
  assert.match(readme, /Clinician/i, 'README.md must categorize guidance for Clinicians');
  assert.match(readme, /Neuroradiologist/i, 'README.md must categorize guidance for Neuroradiologists');
  assert.match(readme, /Community/i, 'README.md must categorize guidance for Community contributors');
  assert.match(readme, /GitHub Pages/i, 'README.md must document GitHub Pages deployment steps');
  assert.match(readme, /Dr Prajwal Ghimire/, 'README.md must credit Dr Prajwal Ghimire');
  assert.match(readme, /https:\/\/prazg\.github\.io\//, 'README.md must link to prazg.github.io central observatory');

  const license = fs.readFileSync(path.join(REPO_ROOT, 'LICENSE'), 'utf8');
  assert.match(license, /Copyright \(c\) 2026 Dr Prajwal Ghimire/, 'LICENSE must carry Copyright (c) 2026 Dr Prajwal Ghimire');

  const citation = fs.readFileSync(path.join(REPO_ROOT, 'CITATION.cff'), 'utf8');
  assert.match(citation, /Ghimire/, 'CITATION.cff must credit Dr Prajwal Ghimire');

  const html = fs.readFileSync(path.join(REPO_ROOT, 'src', 'web', 'index.html'), 'utf8');
  assert.match(html, /Dr Prajwal Ghimire/, 'index.html must credit Dr Prajwal Ghimire');
  assert.match(html, /https:\/\/prazg\.github\.io\//, 'index.html must link back to prazg.github.io');
});

test('radiological PACS viewport orientation maps RAS (+x=Right, +y=Anterior, +z=Superior) to R/L, A/P, S/I labels with exact inverse click mapping', async () => {
  const { buildSite } = await import('../scripts/build-site.mjs');
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'gbm-web-orient-'));
  const tempFixtureDir = path.join(tempBase, 'fixture-root');
  const tempOutDir = path.join(tempBase, 'fixture-dist');

  try {
    const realWebDir = path.join(REPO_ROOT, 'src', 'web');
    const fixtureWebDir = path.join(tempFixtureDir, 'src', 'web');
    fs.mkdirSync(fixtureWebDir, { recursive: true });
    for (const fileName of ['index.html', 'styles.css', 'app.mjs']) {
      fs.copyFileSync(path.join(realWebDir, fileName), path.join(fixtureWebDir, fileName));
    }

    const fixtureCoreDir = path.join(tempFixtureDir, 'src', 'core');
    fs.mkdirSync(fixtureCoreDir, { recursive: true });
    fs.writeFileSync(
      path.join(fixtureCoreDir, 'nifti.mjs'),
      [
        'export const parseNifti1 = () => ({});',
        'export const parseNifti1Async = async () => ({});',
        'export const extractOrthogonalSlices = () => ({ axial: { values: [0,1] }, coronal: { values: [0,1] }, sagittal: { values: [0,1] } });',
        'export const renderSliceToRGBA = () => ({ width: 2, height: 2, rgba: new Uint8ClampedArray(16) });',
        'export const synthesizeGbmCaseVolumes = () => ({});'
      ].join('\n')
    );
    fs.writeFileSync(
      path.join(fixtureCoreDir, 'engines.mjs'),
      [
        'export const filterContentByAudience = (x) => x;',
        'export const queryCohorts = () => ({ matchedCohorts: [], totalSubjects: 0, modalityCoverage: {} });',
        'export const generateCohortManifest = () => ({ jsonManifest: {}, csvText: "", pythonScript: "" });',
        'export const rankBenchmarks = (x) => x;',
        'export const computeSpatialDoseProfile = () => ({ zones: [], selectedZone: null });',
        'export const simulateRadiogenomicSensitivity = () => ({ iccStability: 0.9, confidenceIntervalWidth: 0.1, predictions: {}, shapFeatures: [], warnings: [] });',
        'export const filterObservatory = () => ({ items: [], stats: {} });'
      ].join('\n')
    );

    await buildSite({ rootDir: tempFixtureDir, outDir: tempOutDir });

    // Importing built app.mjs in Node (without DOM) must succeed cleanly
    const appModuleUrl = pathToFileURL(path.join(tempOutDir, 'app.mjs')).href;
    const appMod = await import(appModuleUrl);

    assert.equal(typeof appMod.projectVoxelToRadiologicalCanvas, 'function');
    assert.equal(typeof appMod.unprojectRadiologicalCanvasToVoxel, 'function');

    const dims = [48, 56, 40];
    const rasCoords = { x: 31, y: 35, z: 30 }; // Right (+x), Anterior (+y), Superior (+z)
    const rawOrient = {
      axialFlipY: false,
      coronalFlipZ: false,
      sagittalFlipY: false,
      sagittalFlipZ: false
    };

    // Axial: Left=R (+x), Right=L (-x), Top=A (+y), Bottom=P (-y)
    const axialProj = appMod.projectVoxelToRadiologicalCanvas('axial', rasCoords, dims, rawOrient);
    assert.equal(axialProj.displayCol, 16, 'Axial +x (Right, x=31) must map to left (R) half (col=16 < 23.5)');
    assert.equal(axialProj.displayRow, 20, 'Axial +y (Anterior, y=35) must map to top (A) half (row=20 < 27.5)');
    assert.equal(axialProj.flipH, true);
    assert.equal(axialProj.flipV, true);
    assert.deepEqual(
      appMod.unprojectRadiologicalCanvasToVoxel('axial', axialProj.displayCol, axialProj.displayRow, dims, rawOrient),
      { x: 31, y: 35 }
    );

    // Coronal: Left=R (+x), Right=L (-x), Top=S (+z), Bottom=I (-z)
    const coronalProj = appMod.projectVoxelToRadiologicalCanvas('coronal', rasCoords, dims, rawOrient);
    assert.equal(coronalProj.displayCol, 16, 'Coronal +x (Right, x=31) must map to left (R) half');
    assert.equal(coronalProj.displayRow, 9, 'Coronal +z (Superior, z=30) must map to top (S) half (row=9 < 19.5)');
    assert.equal(coronalProj.flipH, true);
    assert.equal(coronalProj.flipV, true);
    assert.deepEqual(
      appMod.unprojectRadiologicalCanvasToVoxel('coronal', coronalProj.displayCol, coronalProj.displayRow, dims, rawOrient),
      { x: 31, z: 30 }
    );

    // Sagittal: Left=A (+y), Right=P (-y), Top=S (+z), Bottom=I (-z)
    const sagittalProj = appMod.projectVoxelToRadiologicalCanvas('sagittal', rasCoords, dims, rawOrient);
    assert.equal(sagittalProj.displayCol, 20, 'Sagittal +y (Anterior, y=35) must map to left (A) half');
    assert.equal(sagittalProj.displayRow, 9, 'Sagittal +z (Superior, z=30) must map to top (S) half');
    assert.equal(sagittalProj.flipH, true);
    assert.equal(sagittalProj.flipV, true);
    assert.deepEqual(
      appMod.unprojectRadiologicalCanvasToVoxel('sagittal', sagittalProj.displayCol, sagittalProj.displayRow, dims, rawOrient),
      { y: 35, z: 30 }
    );
  } finally {
    fs.rmSync(tempBase, { recursive: true, force: true });
  }
});
