import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import {
  EXEMPLAR_CASE_PRESETS,
  createNifti1Buffer,
  synthesizeGbmCaseVolumes,
} from '../src/core/nifti.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const VOLUMES_ROOT = resolve(ROOT_DIR, 'data', 'volumes');

const SEQUENCE_ORDER = ['t1c', 'flair', 't2', 'rcbv', 'adc', 'seg', 'rtdose'];
const CASE_IDS = [
  'gbm-idhwt-mgmt-meth',
  'gbm-idhwt-mesenchymal-svz',
  'astro-g4-idhmut-mismatch',
];

export function generateExemplarVolumes() {
  mkdirSync(VOLUMES_ROOT, { recursive: true });

  const manifest = [];
  let totalCompressedBytes = 0;
  let totalFiles = 0;

  for (const caseId of CASE_IDS) {
    const preset = EXEMPLAR_CASE_PRESETS[caseId];
    const generated = synthesizeGbmCaseVolumes(caseId);
    const caseDir = resolve(VOLUMES_ROOT, caseId);
    mkdirSync(caseDir, { recursive: true });

    const sequences = {};
    for (const seq of SEQUENCE_ORDER) {
      const vol = generated.volumes[seq];
      const rawNii = createNifti1Buffer({
        dims: vol.dims,
        voxelSize: vol.voxelSize,
        datatype: vol.datatype,
        data: vol.data,
      });
      const compressed = gzipSync(rawNii, { level: 9 });
      const outPath = resolve(caseDir, `${seq}.nii.gz`);
      writeFileSync(outPath, compressed);

      sequences[seq] = `./data/volumes/${caseId}/${seq}.nii.gz`;
      totalCompressedBytes += compressed.byteLength;
      totalFiles++;
    }

    manifest.push({
      id: preset.id,
      title: preset.title,
      whoDiagnosis: preset.whoDiagnosis,
      audiences: preset.audiences,
      biomarkers: preset.biomarkers,
      dims: preset.dims,
      defaultCoords: preset.defaultCoords,
      biopsyTargets: preset.biopsyTargets,
      sequences,
      clinicalPearl: preset.clinicalPearl,
    });
  }

  const manifestPath = resolve(VOLUMES_ROOT, 'manifest.json');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return {
    manifestPath,
    caseCount: manifest.length,
    totalFiles,
    totalCompressedBytes,
  };
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const summary = generateExemplarVolumes();
  const kb = (summary.totalCompressedBytes / 1024).toFixed(1);
  console.log(
    `Generated ${summary.totalFiles} compressed NIfTI-1 (.nii.gz) volumes across ${summary.caseCount} cases (${kb} KB total) -> ${summary.manifestPath}`
  );
}
