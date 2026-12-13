import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  filterContentByAudience,
  queryCohorts,
  generateCohortManifest,
  rankBenchmarks,
  computeSpatialDoseProfile,
  simulateRadiogenomicSensitivity,
  filterObservatory,
} from "../src/core/engines.mjs";

import {
  EUROPE_PMC_SEARCH_URL,
  normalizeEuropePmcPaper,
  normalizeClinicalTrial,
  mergeObservatoryEntries,
} from "../scripts/update-observatory.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

// ---------------------------------------------------------------------------
// Hand-crafted realistic GBM Radiogenomics fixtures (independent of data/*.json)
// ---------------------------------------------------------------------------

const SAMPLE_AUDIENCE_ITEMS = [
  { id: "item-dl", title: "3D Swin-UNETR Encoder", audiences: ["researchers"] },
  { id: "item-rad", title: "T2-FLAIR Mismatch Sign", audiences: ["radiologists", "clinicians"] },
  { id: "item-clin", title: "MGMT TMZ Stratification", audiences: ["clinicians", "community"] },
  { id: "item-all", title: "WHO 2021 CNS5 Overview", audiences: ["researchers", "clinicians", "radiologists", "community"] },
];

const SAMPLE_COHORTS = [
  {
    id: "upenn-gbm",
    name: "UPenn-GBM",
    repository: "TCIA",
    collectionId: "UPENN-GBM",
    subjects: 630,
    longitudinal: true,
    mriModalities: ["T1", "T1c", "T2", "FLAIR", "DSC-MRI", "DTI"],
    omicsModalities: ["IDH/MGMT Panel", "RNA-seq", "WES"],
    hasRtDose: false,
    hasWsi: true,
    accessType: "Open (TCIA)",
    url: "https://www.cancerimagingarchive.net/collection/upenn-gbm/",
    highlights: "Multi-parametric preoperative & longitudinal DSC perfusion + DTI.",
    audiences: ["researchers", "radiologists", "clinicians"],
  },
  {
    id: "tcga-gbm",
    name: "TCGA-GBM",
    repository: "TCIA / GDC",
    collectionId: "TCGA-GBM",
    subjects: 262,
    longitudinal: false,
    mriModalities: ["T1", "T1c", "T2", "FLAIR"],
    omicsModalities: ["WES", "RNA-seq", "DNA Methylation", "CNV"],
    hasRtDose: false,
    hasWsi: true,
    accessType: "Open / Controlled BAMs (GDC)",
    url: "https://portal.gdc.cancer.gov/projects/TCGA-GBM",
    highlights: "Foundational multi-omic TCGA glioblastoma imaging-genomics linkage.",
    audiences: ["researchers"],
  },
  {
    id: "ivy-gap",
    name: "Ivy Glioblastoma Atlas Project (Ivy-GAP)",
    repository: "TCIA / Allen Institute",
    collectionId: "IvyGAP",
    subjects: 41,
    longitudinal: true,
    mriModalities: ["T1", "T1c", "T2", "FLAIR", "DSC-MRI"],
    omicsModalities: ["RNA-seq", "Spatial Transcriptomics"],
    hasRtDose: true,
    hasWsi: true,
    accessType: "Open",
    url: "https://glioblastoma.alleninstitute.org/",
    highlights: "Laser-microdissected anatomic habitats (LE, IT, CT, PAN, MVP) + RT dose.",
    audiences: ["researchers", "clinicians"],
  },
  {
    id: "ucsf-pdgm",
    name: "UCSF-PDGM",
    repository: "TCIA",
    collectionId: "UCSF-PDGM",
    subjects: 501,
    longitudinal: false,
    mriModalities: ["T1", "T1c", "T2", "FLAIR", "DWI/ADC", "ASL"],
    omicsModalities: ["IDH/MGMT Panel"],
    hasRtDose: false,
    hasWsi: false,
    accessType: "Open (TCIA)",
    url: "https://www.cancerimagingarchive.net/collection/ucsf-pdgm/",
    highlights: "501 diffuse gliomas with skull-stripped isotropic 1mm NIfTI + ASL + ADC.",
    audiences: ["researchers", "radiologists", "community"],
  },
];

const SAMPLE_BENCHMARKS = [
  {
    id: "bm-mgmt-overfit",
    modelName: "Slice2D-ResNet50 (Slice-Split Leakage)",
    task: "MGMT Methylation",
    architecture: "2D ResNet-50",
    modalitiesUsed: ["T1c", "FLAIR"],
    trainCohort: "BraTS-2021",
    externalTestCohort: "UPenn-GBM",
    internalScore: 0.94,
    externalScore: 0.56,
    metricName: "AUROC",
    calibrationEce: 0.215,
    claimScore: 2,
    leakageFree: false,
    openCodeUrl: "",
    year: 2022,
    reference: "Benchmark Audit Synthesis 2022",
    audiences: ["researchers"],
  },
  {
    id: "bm-mgmt-robust",
    modelName: "Habitat-3D-SwinUNETR + Perfusion Fusion",
    task: "MGMT Methylation",
    architecture: "3D Swin-Transformer + PyRadiomics",
    modalitiesUsed: ["T1c", "FLAIR", "DWI/ADC", "DSC-MRI"],
    trainCohort: "UCSF-PDGM",
    externalTestCohort: "UPenn-GBM",
    internalScore: 0.76,
    externalScore: 0.715,
    metricName: "AUROC",
    calibrationEce: 0.058,
    claimScore: 8,
    leakageFree: true,
    openCodeUrl: "https://github.com/example/habitat-mgmt",
    year: 2024,
    reference: "Neuro-Oncology 2024",
    audiences: ["researchers", "clinicians"],
  },
  {
    id: "bm-mgmt-internal-only",
    modelName: "SingleCenter-Radiomics-SVM",
    task: "MGMT Methylation",
    architecture: "PyRadiomics + RBF-SVM",
    modalitiesUsed: ["T1c", "T2"],
    trainCohort: "Institutional (n=110)",
    externalTestCohort: "None",
    internalScore: 0.81,
    externalScore: null,
    metricName: "AUROC",
    calibrationEce: 0.142,
    claimScore: 4,
    leakageFree: true,
    openCodeUrl: "",
    year: 2023,
    reference: "AJNR 2023",
    audiences: ["researchers", "radiologists"],
  },
  {
    id: "bm-egfr-multi",
    modelName: "rCBV-RimNet-3D",
    task: "EGFR Amplification",
    architecture: "3D DenseNet-121 + rCBV Histogram",
    modalitiesUsed: ["T1c", "DSC-MRI"],
    trainCohort: "UPenn-GBM",
    externalTestCohort: "TCGA-GBM",
    internalScore: 0.84,
    externalScore: 0.79,
    metricName: "AUROC",
    calibrationEce: 0.064,
    claimScore: 9,
    leakageFree: true,
    openCodeUrl: "https://github.com/example/rcbv-egfr",
    year: 2024,
    reference: "Radiology 2024",
    audiences: ["researchers", "radiologists", "clinicians"],
  },
];

const SAMPLE_HABITATS = [
  {
    id: "necrotic-core",
    name: "Central Necrotic Core",
    ivyGapEquivalent: "Pseudopalisading Cells Around Necrosis (PAN)",
    mriSignature: "T1c central hypointensity with peripheral rim enhancement, elevated ADC",
    biopsyGuidance: "Avoid center (acellular necrosis yields non-diagnostic tissue).",
    baseDoseGy: 60,
    radioresistanceFactor: 1.42,
    pathways: {
      hypoxia: 2.3,
      angiogenesis: 1.4,
      mesenchymal: 1.9,
      proliferation: -0.8,
      mgmtRepair: 0.6,
      immuneInfiltration: 1.5,
    },
    keyGenes: ["HIF1A", "VEGFA", "CA9", "CD44"],
    audiences: ["researchers", "clinicians", "radiologists"],
  },
  {
    id: "enhancing-rim",
    name: "Hyperperfused Enhancing Rim",
    ivyGapEquivalent: "Microvascular Proliferation (MVP)",
    mriSignature: "Avid T1c enhancement, rCBV > 2.5x normal white matter, low ADC",
    biopsyGuidance: "Primary stereotactic biopsy target for viable high-grade tumor.",
    baseDoseGy: 60,
    radioresistanceFactor: 1.25,
    pathways: {
      hypoxia: 1.1,
      angiogenesis: 2.4,
      mesenchymal: 0.9,
      proliferation: 2.1,
      mgmtRepair: 1.0,
      immuneInfiltration: 0.8,
    },
    keyGenes: ["EGFR", "PECAM1", "VEGFA", "MKI67"],
    audiences: ["researchers", "clinicians", "radiologists"],
  },
  {
    id: "infiltrating-flair",
    name: "Infiltrative T2/FLAIR Peritumoral Edema",
    ivyGapEquivalent: "Infiltrating Tumor (IT) / Leading Edge (LE)",
    mriSignature: "Non-enhancing T2/FLAIR hyperintensity tracking white matter tracts",
    biopsyGuidance: "Contains invasive stem-like clones responsible for 80-90% of marginal recurrences.",
    baseDoseGy: 46,
    radioresistanceFactor: 1.02,
    pathways: {
      hypoxia: -0.9,
      angiogenesis: -0.6,
      mesenchymal: -0.4,
      proliferation: 0.7,
      mgmtRepair: 0.3,
      immuneInfiltration: -0.5,
    },
    keyGenes: ["OLIG2", "SOX2", "PTPRZ1"],
    audiences: ["researchers", "clinicians", "radiologists", "community"],
  },
];

const SAMPLE_OBSERVATORY = [
  {
    id: "obs-1",
    type: "publication",
    title: "Multi- institutional external validation of rCBV radiogenomics for EGFR amplification",
    identifier: "PMID:38100111",
    year: 2024,
    stageId: "preop-molecular",
    biomarkers: ["EGFR", "IDH1/2"],
    modalities: ["T1c", "DSC-MRI"],
    validationTier: "Multi-Center External",
    sampleSize: 485,
    openCode: true,
    url: "https://pubmed.ncbi.nlm.nih.gov/38100111/",
    summary: "Validated 3D rCBV rim models across UPenn-GBM and TCGA-GBM cohorts.",
    audiences: ["researchers", "radiologists"],
  },
  {
    id: "obs-2",
    type: "clinical-trial",
    title: "Prospective Habitat-Guided Dose-Escalated IMRT in MGMT-Unmethylated Glioblastoma",
    identifier: "NCT05509988",
    year: 2025,
    stageId: "rt-planning",
    biomarkers: ["MGMT", "IDH1/2"],
    modalities: ["T1c", "FLAIR", "DSC-MRI", "DWI/ADC"],
    validationTier: "Prospective",
    sampleSize: 136,
    openCode: false,
    url: "https://clinicaltrials.gov/study/NCT05509988",
    summary: "Phase II prospective trial boosting hyperperfused/cellular habitats to 72 Gy.",
    audiences: ["clinicians", "community", "researchers"],
  },
  {
    id: "obs-3",
    type: "publication",
    title: "Single-center deep learning benchmark for MGMT promoter methylation on BraTS",
    identifier: "DOI:10.1016/j.media.2023.102999",
    year: 2023,
    stageId: "preop-molecular",
    biomarkers: ["MGMT"],
    modalities: ["T1c", "T2", "FLAIR"],
    validationTier: "Single-Center",
    sampleSize: 585,
    openCode: true,
    url: "https://doi.org/10.1016/j.media.2023.102999",
    summary: "Systematic negative result showing structural MRI alone achieves ~0.62 AUROC for MGMT.",
    audiences: ["researchers"],
  },
];

// ---------------------------------------------------------------------------
// 1. filterContentByAudience
// ---------------------------------------------------------------------------
test("filterContentByAudience returns all items for 'all' or omitted audience and filters accurately per persona", () => {
  assert.equal(filterContentByAudience(SAMPLE_AUDIENCE_ITEMS, "all").length, 4);
  assert.equal(filterContentByAudience(SAMPLE_AUDIENCE_ITEMS, undefined).length, 4);
  assert.equal(filterContentByAudience(SAMPLE_AUDIENCE_ITEMS, "").length, 4);

  const researchers = filterContentByAudience(SAMPLE_AUDIENCE_ITEMS, "researchers");
  assert.deepEqual(researchers.map((x) => x.id), ["item-dl", "item-all"]);

  const clinicians = filterContentByAudience(SAMPLE_AUDIENCE_ITEMS, "clinicians");
  assert.deepEqual(clinicians.map((x) => x.id), ["item-rad", "item-clin", "item-all"]);

  const radiologists = filterContentByAudience(SAMPLE_AUDIENCE_ITEMS, "radiologists");
  assert.deepEqual(radiologists.map((x) => x.id), ["item-rad", "item-all"]);

  const community = filterContentByAudience(SAMPLE_AUDIENCE_ITEMS, "community");
  assert.deepEqual(community.map((x) => x.id), ["item-clin", "item-all"]);

  assert.deepEqual(filterContentByAudience(null, "researchers"), []);
});

// ---------------------------------------------------------------------------
// 2. queryCohorts
// ---------------------------------------------------------------------------
test("queryCohorts filters across MRI, omics, longitudinal, RT dose, WSI, and audience while summing subjects and coverage", () => {
  const allResult = queryCohorts(SAMPLE_COHORTS);
  assert.equal(allResult.matchedCohorts.length, 4);
  assert.equal(allResult.totalSubjects, 630 + 262 + 41 + 501);
  assert.ok(allResult.modalityCoverage);
  assert.equal(allResult.modalityCoverage.mri["T1c"].subjects, 1434);
  assert.equal(allResult.modalityCoverage.mri["DSC-MRI"].cohorts, 2);
  assert.equal(allResult.modalityCoverage.omics["RNA-seq"].subjects, 630 + 262 + 41);

  const perfusionRna = queryCohorts(SAMPLE_COHORTS, {
    requiredMri: ["T1c", "DSC-MRI"],
    requiredOmics: ["RNA-seq"],
    longitudinalOnly: true,
    requireWsi: true,
  });
  assert.deepEqual(
    perfusionRna.matchedCohorts.map((c) => c.id),
    ["upenn-gbm", "ivy-gap"]
  );
  assert.equal(perfusionRna.totalSubjects, 671);

  const rtDoseOnly = queryCohorts(SAMPLE_COHORTS, {
    requireRtDose: true,
    audience: "clinicians",
  });
  assert.deepEqual(
    rtDoseOnly.matchedCohorts.map((c) => c.id),
    ["ivy-gap"]
  );
  assert.equal(rtDoseOnly.totalSubjects, 41);

  const communityFiltered = queryCohorts(SAMPLE_COHORTS, {
    audience: "community",
  });
  assert.deepEqual(
    communityFiltered.matchedCohorts.map((c) => c.id),
    ["ucsf-pdgm"]
  );
  assert.equal(communityFiltered.totalSubjects, 501);
});

// ---------------------------------------------------------------------------
// 3. generateCohortManifest
// ---------------------------------------------------------------------------
test("generateCohortManifest generates valid JSON manifest, RFC-4180 CSV, and TCIA/GDC Python script", () => {
  const criteria = {
    requiredMri: ["T1c", "FLAIR", "DSC-MRI"],
    requiredOmics: ["RNA-seq"],
    longitudinalOnly: true,
  };
  const { matchedCohorts } = queryCohorts(SAMPLE_COHORTS, criteria);
  const { jsonManifest, csvText, pythonScript } = generateCohortManifest(matchedCohorts, criteria);

  assert.equal(jsonManifest.summary.cohortCount, 2);
  assert.equal(jsonManifest.summary.totalSubjects, 671);
  assert.deepEqual(jsonManifest.criteria.requiredMri, ["T1c", "FLAIR", "DSC-MRI"]);
  assert.equal(jsonManifest.cohorts.length, 2);

  const csvLines = csvText.trim().split("\n");
  assert.equal(csvLines.length, 3); // header + 2 rows
  assert.match(csvLines[0], /^id,name,repository,collectionId,subjects,/);
  assert.match(csvText, /UPENN-GBM/);
  assert.match(csvText, /IvyGAP/);

  // Executable Python script checks: TCIA NBIA REST API + NCI GDC REST API + matched collections & modalities
  assert.match(pythonScript, /services\.cancerimagingarchive\.net\/nbia-api\/services\/v4/);
  assert.match(pythonScript, /api\.gdc\.cancer\.gov\/files/);
  assert.match(pythonScript, /UPENN-GBM/);
  assert.match(pythonScript, /IvyGAP/);
  assert.match(pythonScript, /DSC-MRI/);
  assert.match(pythonScript, /RNA-seq/);
  assert.match(pythonScript, /def main\(/);
});

// ---------------------------------------------------------------------------
// 4. rankBenchmarks
// ---------------------------------------------------------------------------
test("rankBenchmarks computes generalizationGap and filters/sorts by externalScore, generalizationGap, and calibrationEce", () => {
  const byExternal = rankBenchmarks(SAMPLE_BENCHMARKS, {
    task: "MGMT Methylation",
    externalOnly: true,
    sortBy: "externalScore",
  });
  assert.equal(byExternal.length, 2);
  assert.equal(byExternal[0].id, "bm-mgmt-robust");
  assert.equal(byExternal[0].generalizationGap, 0.045); // 0.76 - 0.715
  assert.equal(byExternal[1].id, "bm-mgmt-overfit");
  assert.equal(byExternal[1].generalizationGap, 0.38); // 0.94 - 0.56

  const leakageFree = rankBenchmarks(SAMPLE_BENCHMARKS, {
    task: "MGMT Methylation",
    externalOnly: true,
    leakageFreeOnly: true,
  });
  assert.deepEqual(
    leakageFree.map((b) => b.id),
    ["bm-mgmt-robust"]
  );

  const byGap = rankBenchmarks(SAMPLE_BENCHMARKS, {
    externalOnly: true,
    sortBy: "generalizationGap",
  });
  // Gaps: bm-mgmt-robust (0.045), bm-egfr-multi (0.84 - 0.79 = 0.05), bm-mgmt-overfit (0.38)
  assert.deepEqual(
    byGap.map((b) => b.id),
    ["bm-mgmt-robust", "bm-egfr-multi", "bm-mgmt-overfit"]
  );

  const byEce = rankBenchmarks(SAMPLE_BENCHMARKS, {
    sortBy: "calibrationEce",
  });
  // ECE: 0.058, 0.064, 0.142, 0.215
  assert.deepEqual(
    byEce.map((b) => b.id),
    ["bm-mgmt-robust", "bm-egfr-multi", "bm-mgmt-internal-only", "bm-mgmt-overfit"]
  );
});

// ---------------------------------------------------------------------------
// 5. computeSpatialDoseProfile
// ---------------------------------------------------------------------------
test("computeSpatialDoseProfile computes BED10 using boostGy for core/resistant habitats and standardGy for periphery", () => {
  const profile = computeSpatialDoseProfile(SAMPLE_HABITATS, {
    selectedZoneId: "enhancing-rim",
    boostGy: 60,
    standardGy: 46,
    fractions: 30,
  });

  assert.equal(profile.zones.length, 3);
  assert.equal(profile.selectedZone.id, "enhancing-rim");

  const necrotic = profile.zones.find((z) => z.id === "necrotic-core");
  const rim = profile.zones.find((z) => z.id === "enhancing-rim");
  const flair = profile.zones.find((z) => z.id === "infiltrating-flair");

  // 60 Gy in 30 fx => 60 * (1 + (60/30)/10) = 60 * 1.2 = 72.00 Gy10
  assert.equal(necrotic.prescribedDoseGy, 60);
  assert.equal(necrotic.bed10, 72);
  assert.equal(rim.prescribedDoseGy, 60);
  assert.equal(rim.bed10, 72);

  // 46 Gy in 30 fx => 46 * (1 + (46/30)/10) = 53.0533... => 53.05 Gy10
  assert.equal(flair.prescribedDoseGy, 46);
  assert.equal(flair.bed10, 53.05);

  // Higher radioresistance factor at identical physical dose yields lower effective tumor control
  assert.ok(rim.effectiveControlScore > necrotic.effectiveControlScore);

  // Escalating boost dose to 72 Gy increases BED10 and effective control of enhancing rim
  const escalated = computeSpatialDoseProfile(SAMPLE_HABITATS, {
    selectedZoneId: "enhancing-rim",
    boostGy: 72,
    standardGy: 46,
    fractions: 30,
  });
  // 72 * (1 + 2.4/10) = 89.28
  assert.equal(escalated.selectedZone.bed10, 89.28);
  assert.ok(escalated.selectedZone.effectiveControlScore > rim.effectiveControlScore);
});

// ---------------------------------------------------------------------------
// 6. simulateRadiogenomicSensitivity
// ---------------------------------------------------------------------------
test("simulateRadiogenomicSensitivity reacts deterministically to normalization, voxel spacing, mask delta, and perfusion/diffusion ablation", () => {
  const baseline = simulateRadiogenomicSensitivity({
    caseId: "gbm-idhwt-mgmt-meth",
    skullStripMarginMm: 0,
    biasFieldCorrection: true,
    normalization: "whitestripe",
    voxelSpacingMm: 1,
    maskDeltaMm: 0,
    includePerfusion: true,
    includeDiffusion: true,
  });
  const repeatBaseline = simulateRadiogenomicSensitivity({
    caseId: "gbm-idhwt-mgmt-meth",
    normalization: "whitestripe",
    voxelSpacingMm: 1,
  });
  assert.deepEqual(baseline, repeatBaseline, "Model must be strictly deterministic");

  const zscoreRun = simulateRadiogenomicSensitivity({
    caseId: "gbm-idhwt-mgmt-meth",
    normalization: "zscore",
    voxelSpacingMm: 1,
  });
  const unnormalizedRun = simulateRadiogenomicSensitivity({
    caseId: "gbm-idhwt-mgmt-meth",
    normalization: "none",
    biasFieldCorrection: false,
    voxelSpacingMm: 1,
  });

  // WhiteStripe & Z-score outperform raw unnormalized MRI intensity for ICC reproducibility
  assert.ok(baseline.iccStability > unnormalizedRun.iccStability);
  assert.ok(zscoreRun.iccStability > unnormalizedRun.iccStability);
  assert.ok(unnormalizedRun.warnings.length > 0);

  // Coarser 3mm slice spacing degrades ICC relative to 1mm isotropic
  const coarseVoxelRun = simulateRadiogenomicSensitivity({
    caseId: "gbm-idhwt-mgmt-meth",
    normalization: "whitestripe",
    voxelSpacingMm: 3,
  });
  assert.ok(baseline.iccStability > coarseVoxelRun.iccStability);

  // Excessive mask dilation (+3 mm) degrades stability, shifts MGMT/EGFR predictions, and emits warnings
  const dilatedMaskRun = simulateRadiogenomicSensitivity({
    caseId: "gbm-idhwt-mgmt-meth",
    normalization: "whitestripe",
    maskDeltaMm: 3,
  });
  assert.ok(dilatedMaskRun.iccStability < baseline.iccStability);
  assert.notEqual(
    dilatedMaskRun.predictions.mgmtMethylatedProb,
    baseline.predictions.mgmtMethylatedProb
  );
  assert.notEqual(
    dilatedMaskRun.predictions.egfrAmplifiedProb,
    baseline.predictions.egfrAmplifiedProb
  );
  assert.ok(
    dilatedMaskRun.warnings.some((w) => /dilation|mask|rim|segmentation/i.test(w)),
    "Expected segmentation mask warning on +3mm dilation"
  );

  // Removing DSC perfusion drops rCBV SHAP features and widens confidenceIntervalWidth
  assert.ok(
    baseline.shapFeatures.some((f) => /rcbv|perfusion/i.test(`${f.feature} ${f.modality}`)),
    "Baseline must include rCBV perfusion SHAP attribution"
  );
  const noPerfusionRun = simulateRadiogenomicSensitivity({
    caseId: "gbm-idhwt-mgmt-meth",
    normalization: "whitestripe",
    includePerfusion: false,
  });
  assert.ok(
    !noPerfusionRun.shapFeatures.some((f) => /rcbv|perfusion/i.test(`${f.feature} ${f.modality}`)),
    "Ablating perfusion must remove rCBV SHAP features"
  );
  assert.ok(noPerfusionRun.confidenceIntervalWidth > baseline.confidenceIntervalWidth);

  // Removing diffusion drops ADC SHAP features and widens confidenceIntervalWidth
  const noDiffusionRun = simulateRadiogenomicSensitivity({
    caseId: "gbm-idhwt-mgmt-meth",
    normalization: "whitestripe",
    includeDiffusion: false,
  });
  assert.ok(
    !noDiffusionRun.shapFeatures.some((f) => /\badc\b|diffusion/i.test(`${f.feature} ${f.modality}`))
  );
  assert.ok(noDiffusionRun.confidenceIntervalWidth > baseline.confidenceIntervalWidth);
});

// ---------------------------------------------------------------------------
// 7. filterObservatory
// ---------------------------------------------------------------------------
test("filterObservatory filters by audience, stageId, biomarker, validationTier, openCodeOnly, and query and computes stats", () => {
  const full = filterObservatory(SAMPLE_OBSERVATORY);
  assert.equal(full.items.length, 3);
  assert.deepEqual(full.stats, {
    total: 3,
    prospectiveCount: 1,
    externalValidatedCount: 1,
    openCodeCount: 2,
    trialCount: 1,
  });

  const cliniciansOnly = filterObservatory(SAMPLE_OBSERVATORY, { audience: "clinicians" });
  assert.deepEqual(cliniciansOnly.items.map((i) => i.id), ["obs-2"]);
  assert.equal(cliniciansOnly.stats.trialCount, 1);

  const preopOpen = filterObservatory(SAMPLE_OBSERVATORY, {
    stageId: "preop-molecular",
    openCodeOnly: true,
  });
  assert.equal(preopOpen.items.length, 2);

  const egfrExternal = filterObservatory(SAMPLE_OBSERVATORY, {
    biomarker: "EGFR",
    validationTier: "Multi-Center External",
  });
  assert.deepEqual(egfrExternal.items.map((i) => i.id), ["obs-1"]);

  const freeTextQuery = filterObservatory(SAMPLE_OBSERVATORY, {
    query: "nct05509988",
  });
  assert.deepEqual(freeTextQuery.items.map((i) => i.id), ["obs-2"]);

  const summaryQuery = filterObservatory(SAMPLE_OBSERVATORY, {
    query: "negative result",
  });
  assert.deepEqual(summaryQuery.items.map((i) => i.id), ["obs-3"]);
});

// ---------------------------------------------------------------------------
// 8. scripts/update-observatory.mjs normalizers, merger, and CLI --dry-run
// ---------------------------------------------------------------------------
test("update-observatory normalizes Europe PMC papers & ClinicalTrials.gov records, deduplicates merges, and runs --dry-run CLI", () => {
  const paper = normalizeEuropePmcPaper({
    id: "39011223",
    pmid: "39011223",
    doi: "10.1093/neuonc/noae199",
    title: "Multi-center external validation of DSC-MRI and FLAIR deep radiogenomics for MGMT and EGFR in glioblastoma.",
    pubYear: "2025",
    abstractText:
      "We evaluated n = 348 IDH-wildtype glioblastoma patients across 3 hospitals using T1c, FLAIR, and DSC-MRI perfusion. Open-source code at https://github.com/example/gbm-net.",
  });

  assert.equal(paper.type, "publication");
  assert.equal(paper.identifier, "PMID:39011223");
  assert.equal(paper.year, 2025);
  assert.equal(paper.validationTier, "Multi-Center External");
  assert.equal(paper.sampleSize, 348);
  assert.equal(paper.openCode, true);
  assert.ok(paper.biomarkers.includes("MGMT"));
  assert.ok(paper.biomarkers.includes("EGFR"));

  const trial = normalizeClinicalTrial({
    protocolSection: {
      identificationModule: {
        nctId: "NCT06123456",
        briefTitle: "Prospective FET-PET and DSC-MRI Habitat Radiotherapy Escalation in Glioblastoma",
      },
      statusModule: {
        startDateStruct: { date: "2025-02-01" },
      },
      designModule: {
        studyType: "INTERVENTIONAL",
        enrollmentInfo: { count: 94 },
      },
      descriptionModule: {
        briefSummary:
          "Prospective phase II trial of habitat-guided radiotherapy boost in IDH-wildtype, MGMT-unmethylated GBM using DSC-MRI and T1c.",
      },
    },
  });

  assert.equal(trial.type, "clinical-trial");
  assert.equal(trial.identifier, "NCT06123456");
  assert.equal(trial.validationTier, "Prospective");
  assert.equal(trial.sampleSize, 94);
  assert.ok(trial.audiences.includes("clinicians"));

  const merged = mergeObservatoryEntries(SAMPLE_OBSERVATORY, [
    paper,
    trial,
    { ...SAMPLE_OBSERVATORY[0], title: "Duplicate PMID entry should not duplicate" },
  ]);
  assert.equal(merged.length, 5);

  // Verify CLI --dry-run executes cleanly with zero network access
  const stdout = execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, "scripts", "update-observatory.mjs"), "--dry-run"],
    { encoding: "utf8" }
  );
  assert.match(stdout, /dry-run/i);
});

// ---------------------------------------------------------------------------
// 9. Browser compatibility & edge-case resilience checks
// ---------------------------------------------------------------------------
test("src/core/engines.mjs is strictly browser-safe with zero Node built-ins and handles all case presets and mask erosion", () => {
  const enginesSource = fs.readFileSync(
    path.join(REPO_ROOT, "src", "core", "engines.mjs"),
    "utf8"
  );
  assert.doesNotMatch(enginesSource, /from\s+["']node:/);
  assert.doesNotMatch(enginesSource, /from\s+["'](?:fs|path|child_process|os|crypto|url)["']/);
  assert.doesNotMatch(enginesSource, /\bprocess\.env\b|\bprocess\.argv\b/);

  // Verify mask erosion (-2.5 mm) and skull-strip clipping (-3 mm) emit warnings and shift predictions
  const baseline = simulateRadiogenomicSensitivity({ caseId: "astro-g4-idhmut-mismatch" });
  const eroded = simulateRadiogenomicSensitivity({
    caseId: "astro-g4-idhmut-mismatch",
    maskDeltaMm: -2.5,
    skullStripMarginMm: -3,
  });
  assert.ok(eroded.iccStability < baseline.iccStability);
  assert.ok(eroded.warnings.some((w) => /erosion/i.test(w)));
  assert.ok(eroded.warnings.some((w) => /skull-stripping/i.test(w)));

  const mesenchymal = simulateRadiogenomicSensitivity({ caseId: "gbm-idhwt-mesenchymal-svz" });
  assert.ok(mesenchymal.predictions.mgmtMethylatedProb < baseline.predictions.mgmtMethylatedProb);
});

// ---------------------------------------------------------------------------
// 10. Observatory year bounds [2000, 2035], stage-3 vs stage-4 clinical mapping,
//     and GDC project ID mapping (CPTAC-GBM -> CPTAC-3, excluding GLASS-Consortium)
// ---------------------------------------------------------------------------
test("update-observatory enforces [2000, 2035] year bounds, PUB_YEAR query filter, and accurate stage-3 vs stage-4 mapping", () => {
  assert.ok(
    EUROPE_PMC_SEARCH_URL.includes(encodeURIComponent("PUB_YEAR:[2000 TO 2035]")) ||
      EUROPE_PMC_SEARCH_URL.includes("PUB_YEAR%3A%5B2000%20TO%202035%5D") ||
      EUROPE_PMC_SEARCH_URL.includes("PUB_YEAR:[2000%20TO%202035]"),
    "EUROPE_PMC_SEARCH_URL must constrain PUB_YEAR:[2000 TO 2035] (URL-encoded)"
  );

  const oldPaper = normalizeEuropePmcPaper({
    pmid: "9911223",
    title: "Early MRI study in glioblastoma",
    pubYear: "1996",
    abstractText: "Pre-operative T1c and T2 evaluation of 48 glioblastoma patients.",
  });
  assert.ok(oldPaper.year >= 2000 && oldPaper.year <= 2035);
  assert.equal(oldPaper.year, 2000);

  const futurePaper = normalizeEuropePmcPaper({
    pmid: "49911223",
    title: "Future MRI projection study in glioblastoma",
    pubYear: "2044",
    abstractText: "Pre-operative T1c evaluation of n = 120 glioblastoma patients.",
  });
  assert.equal(futurePaper.year, 2035);

  const oldTrial = normalizeClinicalTrial({
    protocolSection: {
      identificationModule: { nctId: "NCT00001998", briefTitle: "Legacy GBM MRI Trial" },
      statusModule: { startDateStruct: { date: "1998-05-15" } },
      designModule: { studyType: "INTERVENTIONAL", enrollmentInfo: { count: 60 } },
      descriptionModule: { briefSummary: "MRI guided study in glioblastoma." },
    },
  });
  assert.equal(oldTrial.year, 2000);

  const futureTrial = normalizeClinicalTrial({
    protocolSection: {
      identificationModule: { nctId: "NCT09992045", briefTitle: "Long-horizon GBM Registry" },
      statusModule: { startDateStruct: { date: "2045-01-01" } },
      designModule: { studyType: "INTERVENTIONAL", enrollmentInfo: { count: 80 } },
      descriptionModule: { briefSummary: "MRI guided study in glioblastoma." },
    },
  });
  assert.equal(futureTrial.year, 2035);

  // Radiotherapy / IMRT / dose-painting / dose-escalation -> stage-4
  const rtDosePaintingPaper = normalizeEuropePmcPaper({
    pmid: "39200101",
    title: "IMRT biological dose-painting and dose-escalation to hyperperfused habitats in glioblastoma",
    pubYear: "2025",
    abstractText: "DSC-MRI rCBV guided radiotherapy boost to 72 Gy in n = 88 patients.",
  });
  assert.equal(rtDosePaintingPaper.stageId, "stage-4");

  // Systemic temozolomide personalization -> stage-4
  const tmzPaper = normalizeEuropePmcPaper({
    pmid: "39200102",
    title: "Radiogenomic MGMT stratification for adjuvant systemic temozolomide benefit in elderly glioblastoma",
    pubYear: "2024",
    abstractText: "Evaluated systemic therapy temozolomide response across n = 210 patients.",
  });
  assert.equal(tmzPaper.stageId, "stage-4");

  // Post-operative WHO CNS5 integrated prognostication / residual tumor volume risk stratification -> stage-3
  const postOpPrognosisPaper = normalizeEuropePmcPaper({
    pmid: "39200103",
    title: "Post-operative residual tumor volume and WHO CNS5 integrated prognostication in IDH-wildtype glioblastoma",
    pubYear: "2025",
    abstractText:
      "Early 48h post-operative T1c residual contrast-enhancing tumor volume and RANO resect risk stratification in n = 340 patients.",
  });
  assert.equal(postOpPrognosisPaper.stageId, "stage-3");
});

test("generateCohortManifest maps CPTAC-GBM to CPTAC-3 and excludes non-GDC GLASS-Consortium from GDC_PROJECT_IDS", () => {
  const cohortsWithCptacAndGlass = [
    ...SAMPLE_COHORTS,
    {
      id: "cptac-gbm",
      name: "CPTAC-GBM",
      repository: "TCIA / NCI PDC & GDC",
      collectionId: "CPTAC-GBM",
      subjects: 180,
      longitudinal: true,
      mriModalities: ["T1", "T1c", "T2", "FLAIR", "DSC"],
      omicsModalities: ["Proteomics", "WES", "WGS", "RNA-seq"],
      hasRtDose: false,
      hasWsi: true,
      accessType: "Open",
      url: "https://www.cancerimagingarchive.net/collection/cptac-gbm/",
      audiences: ["researchers", "clinicians"],
    },
    {
      id: "glass",
      name: "GLASS",
      repository: "Synapse / NCI GDC",
      collectionId: "GLASS-Consortium",
      subjects: 222,
      longitudinal: true,
      mriModalities: ["T1", "T1c", "T2", "FLAIR"],
      omicsModalities: ["WES", "WGS", "RNA-seq", "Copy Number (CNA)"],
      hasRtDose: false,
      hasWsi: true,
      accessType: "Open / Controlled",
      url: "https://www.synapse.org/glass",
      audiences: ["researchers", "clinicians"],
    },
  ];

  const { pythonScript } = generateCohortManifest(cohortsWithCptacAndGlass, {
    requiredMri: ["T1c", "FLAIR"],
  });

  const gdcMatch = pythonScript.match(/GDC_PROJECT_IDS:\s*List\[str\]\s*=\s*(\[[^\n]+\])/);
  assert.ok(gdcMatch, "Expected GDC_PROJECT_IDS list assignment in generated Python script");
  const gdcProjectIds = JSON.parse(gdcMatch[1]);

  assert.ok(gdcProjectIds.includes("TCGA-GBM"), "TCGA-GBM should be included in GDC_PROJECT_IDS");
  assert.ok(gdcProjectIds.includes("CPTAC-3"), "CPTAC-GBM must map to GDC project CPTAC-3");
  assert.ok(!gdcProjectIds.includes("CPTAC-GBM"), "Raw TCIA label CPTAC-GBM must not appear as GDC project ID");
  assert.ok(
    !gdcProjectIds.includes("GLASS-Consortium"),
    "Non-GDC Synapse collection GLASS-Consortium must be excluded from GDC_PROJECT_IDS"
  );
});


