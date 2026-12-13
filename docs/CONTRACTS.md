# GBM Radiogenomics Hub — Shared Module & Data Contracts

All modules are browser-and-Node compatible standard ES Modules (`.mjs`) with zero runtime npm dependencies.
NOTE ON ENVIRONMENT: Use `node` (Node.js v24) and `node --test` for testing and scripts. Do NOT run `python` in the Windows sandbox (Microsoft Store alias is blocked in sandbox). Do NOT run `git commit` inside parallel subagents.

---

## 1. Audience Categories (`data/audiences.json`)
Array of 4 audience objects:
- `id`: `"researchers"` | `"clinicians"` | `"radiologists"` | `"community"`
- `title`: string (e.g., `"Deep Learning & Computational Researchers"`)
- `shortLabel`: string (e.g., `"DL Researchers"`)
- `tagline`: string
- `primaryModules`: string[] — subset of `["visual-hub", "pathway", "cohorts", "benchmarks", "spatial", "sandbox", "observatory"]`
- `keyTakeaways`: string[]

---

## 2. 3D NIfTI Engine (`src/core/nifti.mjs`) & Exemplar Volumes (`data/volumes/`)

### Exported Functions from `src/core/nifti.mjs`:
- `createNifti1Buffer({ dims, voxelSize = [2, 2, 2], datatype = 16, data })`
  - `dims`: `[nx, ny, nz]`
  - `datatype`: `2` (`uint8`) or `16` (`float32`)
  - `data`: `Uint8Array` or `Float32Array` of length `nx * ny * nz`
  - Returns `Uint8Array` containing a valid 352-byte header+extension NIfTI-1 `.nii` file (`magic: "n+1\0"`, `vox_offset: 352`).
- `parseNifti1(bufferOrBytes)`
  - Accepts `ArrayBuffer` or `Uint8Array` of uncompressed `.nii` (and export `async function parseNifti1Async(bufferOrBytes)` that transparently gunzips `.nii.gz` when magic bytes are `0x1f, 0x8b` using `DecompressionStream('gzip')` in browser/Node 24!).
  - Returns `{ dims: [nx, ny, nz], voxelSize: [dx, dy, dz], datatype: number, data: Float32Array | Uint8Array, min: number, max: number }`.
- `extractOrthogonalSlices(volume, coords)`
  - `coords`: `{ x, y, z }` clamped to valid `[0..nx-1]`, `[0..ny-1]`, `[0..nz-1]`.
  - Returns:
    - `axial`: `{ width: nx, height: ny, values: Float32Array }` (slice at `z`)
    - `coronal`: `{ width: nx, height: nz, values: Float32Array }` (slice at `y`)
    - `sagittal`: `{ width: ny, height: nz, values: Float32Array }` (slice at `x`)
- `renderSliceToRGBA(slice, options = {})`
  - `slice`: `{ width, height, values }`
  - `options`: `{ min, max, windowCenter, windowWidth, colormap = "grayscale" | "hot" | "cool", segSlice = null, segOpacity = 0.42, doseSlice = null, showIsodose = false }`
  - Habitat segmentation label colors when `segSlice` has label > 0:
    - `1` (Necrotic Core): `[220, 53, 69]` (crimson)
    - `2` (Enhancing Rim / Microvascular Proliferation): `[255, 193, 7]` (amber/gold)
    - `3` (Infiltrative FLAIR Edema): `[56, 189, 248]` (cyan)
  - Isodose contour highlights when `showIsodose && doseSlice`: draw crisp contour pixels near `60` Gy (`[244, 63, 94]`) and `46` Gy (`[168, 85, 247]`).
  - Returns `{ width, height, rgba: Uint8ClampedArray }` (`length === width * height * 4`).
- `synthesizeGbmCaseVolumes(casePresetId)`
  - Deterministic generator producing realistic 3D brain ellipsoid, ventricles, and tumor habitats for `"gbm-idhwt-mgmt-meth"`, `"gbm-idhwt-mesenchymal-svz"`, and `"astro-g4-idhmut-mismatch"`.

### `data/volumes/manifest.json`:
Array of 3 exemplar case objects:
```json
{
  "id": "gbm-idhwt-mgmt-meth",
  "title": "Right Temporoparietal GBM (IDH-wildtype, MGMT-Methylated, EGFR-Amplified)",
  "whoDiagnosis": "Glioblastoma, IDH-wildtype, CNS WHO Grade 4",
  "audiences": ["radiologists", "clinicians", "researchers"],
  "biomarkers": { "IDH1_2": "Wildtype", "MGMT": "Methylated", "EGFR": "Amplified (+chr7/-chr10)", "TERT": "Mutant (C228T)", "CDKN2A_B": "Intact" },
  "dims": [48, 56, 40],
  "defaultCoords": { "x": 31, "y": 26, "z": 22 },
  "biopsyTargets": [
    { "id": "bx-1", "label": "Hyperperfused Enhancing Rim (Target)", "x": 34, "y": 26, "z": 22, "zoneId": "enhancing-rim" },
    { "id": "bx-2", "label": "Central Necrotic Core (Avoid)", "x": 30, "y": 26, "z": 22, "zoneId": "necrotic-core" }
  ],
  "sequences": {
    "t1c": "./data/volumes/gbm-idhwt-mgmt-meth/t1c.nii.gz",
    "flair": "./data/volumes/gbm-idhwt-mgmt-meth/flair.nii.gz",
    "t2": "./data/volumes/gbm-idhwt-mgmt-meth/t2.nii.gz",
    "rcbv": "./data/volumes/gbm-idhwt-mgmt-meth/rcbv.nii.gz",
    "adc": "./data/volumes/gbm-idhwt-mgmt-meth/adc.nii.gz",
    "seg": "./data/volumes/gbm-idhwt-mgmt-meth/seg.nii.gz",
    "rtdose": "./data/volumes/gbm-idhwt-mgmt-meth/rtdose.nii.gz"
  },
  "clinicalPearl": "Thick irregular ring enhancement with elevated rCBV hotspot; MGMT methylation increases both temozolomide response and early pseudoprogression likelihood."
}
```

---

## 3. Curated Datasets (`data/*.json`) & Validators (`src/core/validators.mjs`)

- `data/visual-reference.json`: Array of Radiologist & Clinician Visual Phenotype Cards:
  `{ id, signName, primaryModality, associatedGenomics, sensitivitySpecificityNote, clinicalAction, linkedCaseId, preferredSequence, audiences: string[] }`
- `data/pathway-stages.json`: Array of 6 clinical pathway stages (`stageNumber: 1..6`):
  `{ id, stageNumber, title, subtitle, audiences, clinicalQuestion, imagingModalities, omicsModalities, keyBiomarkers, clinicalImpact, pitfalls, viewerPreset: { caseId, sequence, showSeg, showIsodose } }`
- `data/cohorts.json`: Array of 7 public cohorts (`UPenn-GBM`, `TCGA-GBM`, `CPTAC-GBM`, `Ivy-GAP`, `UCSF-PDGM`, `BraTS-Molecular`, `GLASS`):
  `{ id, name, repository, collectionId, subjects, longitudinal, mriModalities: string[], omicsModalities: string[], hasRtDose: boolean, hasWsi: boolean, accessType, url, highlights, audiences: string[] }`
- `data/benchmarks.json`: Array of >= 10 benchmark model entries across tasks (`"MGMT Methylation"`, `"EGFR Amplification"`, `"Survival Risk (C-index)"`, `"Pseudoprogression vs True Progression"`, `"Transcriptional Subtype"`):
  `{ id, modelName, task, architecture, modalitiesUsed: string[], trainCohort, externalTestCohort, internalScore, externalScore, metricName, calibrationEce, claimScore, leakageFree: boolean, openCodeUrl, year, reference, audiences: string[] }`
- `data/spatial-habitats.json`: Array of 6 spatial GBM habitats (`"necrotic-core"`, `"hypoxic-rim"`, `"enhancing-rim"`, `"cellular-tumor"`, `"infiltrating-flair"`, `"leading-edge"`):
  `{ id, name, ivyGapEquivalent, mriSignature, biopsyGuidance, baseDoseGy, radioresistanceFactor, pathways: { hypoxia: number, angiogenesis: number, mesenchymal: number, proliferation: number, mgmtRepair: number, immuneInfiltration: number }, keyGenes: string[], audiences: string[] }` (pathway scores normalized `-2.0` to `+2.5` z-score).
- `data/observatory.json`: Array of >= 12 literature & clinical trial records:
  `{ id, type: "publication" | "clinical-trial", title, identifier, year, stageId, biomarkers: string[], modalities: string[], validationTier: "Prospective" | "Multi-Center External" | "Single-Center", sampleSize: number, openCode: boolean, url, summary, audiences: string[] }`

### Exported Functions from `src/core/validators.mjs`:
- `validateAudiences(data)`
- `validateVisualReference(data)`
- `validatePathwayStages(data)`
- `validateCohorts(data)`
- `validateBenchmarks(data)`
- `validateSpatialHabitats(data)`
- `validateObservatory(data)`
- `validateAllDatasets(bundle)` -> returns `{ valid: boolean, errors: string[] }`

---

## 4. Analytics & Simulation Engines (`src/core/engines.mjs`)

### Exported Functions from `src/core/engines.mjs`:
- `filterContentByAudience(items, audienceId)` — returns all items when `!audienceId || audienceId === "all"`, else items whose `audiences` array includes `audienceId`.
- `queryCohorts(cohorts, criteria = {})`
  - `criteria`: `{ requiredMri = [], requiredOmics = [], longitudinalOnly = false, requireRtDose = false, requireWsi = false, audience = "all" }`
  - Returns `{ matchedCohorts, totalSubjects, modalityCoverage }`.
- `generateCohortManifest(matchedCohorts, criteria = {})`
  - Returns `{ jsonManifest: object, csvText: string, pythonScript: string }`.
- `rankBenchmarks(entries, options = {})`
  - `options`: `{ task = "all", sortBy = "externalScore" | "generalizationGap" | "calibrationEce", externalOnly = false, leakageFreeOnly = false }`
  - Enriches each entry with `generalizationGap = Number((entry.internalScore - entry.externalScore).toFixed(3))` and sorts accordingly (`externalScore` descending; `generalizationGap` ascending; `calibrationEce` ascending).
- `computeSpatialDoseProfile(habitats, options = {})`
  - `options`: `{ selectedZoneId, boostGy = 60, standardGy = 46, fractions = 30 }`
  - Computes biological dose `bed10` (`D * (1 + (D / fractions) / 10)`), effective tumor control score, and returns enriched zone summaries + selected zone detail.
- `simulateRadiogenomicSensitivity(params = {})`
  - `params`: `{ caseId = "gbm-idhwt-mgmt-meth", skullStripMarginMm = 0, biasFieldCorrection = true, normalization = "zscore" | "whitestripe" | "none", voxelSpacingMm = 1, maskDeltaMm = 0, includePerfusion = true, includeDiffusion = true }`
  - Deterministic mathematical model returning:
    `{ iccStability: number, confidenceIntervalWidth: number, predictions: { mgmtMethylatedProb: number, egfrAmplifiedProb: number, pseudoprogressionProb: number }, shapFeatures: Array<{ feature: string, modality: string, impact: number, stability: number }>, warnings: string[] }`.
- `filterObservatory(entries, filters = {})`
  - `filters`: `{ audience = "all", stageId = "all", biomarker = "all", validationTier = "all", openCodeOnly = false, query = "" }`
  - Returns filtered sorted entries + summary counts (`{ total, prospectiveCount, externalValidatedCount, openCodeCount, trialCount }`).
