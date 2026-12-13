import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  validateAudiences,
  validateVisualReference,
  validatePathwayStages,
  validateCohorts,
  validateBenchmarks,
  validateSpatialHabitats,
  validateObservatory,
  validateAllDatasets,
} from "../src/core/validators.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function readJson(relPath) {
  const fullPath = path.join(ROOT_DIR, relPath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// --- Minimal valid fixtures for isolated validator unit testing ---

const VALID_AUDIENCES_FIXTURE = [
  {
    id: "researchers",
    title: "Deep Learning & Computational Researchers",
    shortLabel: "DL Researchers",
    tagline: "Build leakage-free multi-cohort radiogenomic models.",
    primaryModules: ["cohorts", "benchmarks", "sandbox"],
    keyTakeaways: ["Prevent slice-level data leakage.", "Benchmark external generalization."],
  },
  {
    id: "clinicians",
    title: "Neuro-Oncologists, Neurosurgeons & Radiation Oncologists",
    shortLabel: "Clinicians",
    tagline: "Translate multiparametric MRI into surgical, systemic, and RT decisions.",
    primaryModules: ["pathway", "visual-hub", "spatial"],
    keyTakeaways: ["Target hyperperfused enhancing rim for biopsy.", "Integrate WHO CNS5 markers."],
  },
  {
    id: "radiologists",
    title: "Neuroradiologists & Neuroimaging Specialists",
    shortLabel: "Radiologists",
    tagline: "Recognize high-specificity molecular MRI phenotypes.",
    primaryModules: ["visual-hub", "pathway", "sandbox"],
    keyTakeaways: ["Apply T2-FLAIR mismatch with strict criteria.", "Use DSC rCBV for pseudoprogression."],
  },
  {
    id: "community",
    title: "Patients, Caregivers & Scientific Community",
    shortLabel: "Patients & Community",
    tagline: "Understand how brain MRI and tumor genetics work together.",
    primaryModules: ["pathway", "visual-hub", "observatory"],
    keyTakeaways: ["Virtual biopsy complements tissue diagnosis.", "Pseudoprogression can mimic growth."],
  },
];

const VALID_VISUAL_REF_FIXTURE = [
  {
    id: "vr-t2-flair-mismatch",
    signName: "T2-FLAIR Mismatch Sign",
    primaryModality: "T2 + T2-FLAIR MRI",
    associatedGenomics: "IDH1/2-mutant, 1p/19q-non-codeleted astrocytoma",
    sensitivitySpecificityNote: "Near 100% specificity, moderate sensitivity (~35-50%).",
    clinicalAction: "Flag probable IDH-mutant astrocytoma prior to resection.",
    linkedCaseId: "astro-g4-idhmut-mismatch",
    preferredSequence: "flair",
    audiences: ["radiologists", "clinicians"],
  },
];

function makeValidStagesFixture() {
  return [1, 2, 3, 4, 5, 6].map((num) => ({
    id: `stage-${num}`,
    stageNumber: num,
    title: `Stage ${num} Title`,
    subtitle: `Stage ${num} Subtitle`,
    audiences: ["clinicians", "radiologists"],
    clinicalQuestion: `Key clinical question at stage ${num}?`,
    imagingModalities: ["T1c", "FLAIR"],
    omicsModalities: ["MGMT Methylation", "NGS Panel"],
    keyBiomarkers: ["IDH1/2", "MGMT"],
    clinicalImpact: `Direct management impact for stage ${num}.`,
    pitfalls: [`Common pitfall for stage ${num}.`],
    viewerPreset: {
      caseId: "gbm-idhwt-mgmt-meth",
      sequence: "t1c",
      showSeg: true,
      showIsodose: num === 4,
    },
  }));
}

const VALID_COHORTS_FIXTURE = [
  {
    id: "upenn-gbm",
    name: "UPenn-GBM",
    repository: "TCIA",
    collectionId: "UPENN-GBM",
    subjects: 630,
    longitudinal: true,
    mriModalities: ["T1", "T1c", "T2", "FLAIR", "DSC", "DTI"],
    omicsModalities: ["RNA-seq", "MGMT Status", "IDH Status"],
    hasRtDose: false,
    hasWsi: false,
    accessType: "Open (TCIA CC-BY)",
    url: "https://www.cancerimagingarchive.net/collection/upenn-gbm/",
    highlights: "630 GBM subjects with advanced perfusion/diffusion MRI and radiomics.",
    audiences: ["researchers", "radiologists"],
  },
];

const VALID_BENCHMARKS_FIXTURE = [
  {
    id: "bm-mgmt-1",
    modelName: "3D nnU-Net + Radiomics Ensemble",
    task: "MGMT Methylation",
    architecture: "3D ResNet-50 + Radiomics",
    modalitiesUsed: ["T1c", "FLAIR", "T2", "T1"],
    trainCohort: "BraTS-Molecular",
    externalTestCohort: "UPenn-GBM",
    internalScore: 0.65,
    externalScore: 0.62,
    metricName: "AUROC",
    calibrationEce: 0.048,
    claimScore: 0.88,
    leakageFree: true,
    openCodeUrl: "https://github.com/RSNA/AI-Challenge-2021",
    year: 2022,
    reference: "Baid et al., RSNA-MICCAI BraTS 2021",
    audiences: ["researchers", "radiologists"],
  },
];

function makeValidHabitatsFixture() {
  const ids = [
    "necrotic-core",
    "hypoxic-rim",
    "enhancing-rim",
    "cellular-tumor",
    "infiltrating-flair",
    "leading-edge",
  ];
  return ids.map((id, idx) => ({
    id,
    name: `Habitat ${id}`,
    ivyGapEquivalent: `Ivy Zone ${idx + 1}`,
    mriSignature: "Characteristic multiparametric MRI appearance.",
    biopsyGuidance: "Actionable stereotactic guidance.",
    baseDoseGy: idx < 4 ? 60 : 46,
    radioresistanceFactor: 1.2,
    pathways: {
      hypoxia: 1.1,
      angiogenesis: 0.8,
      mesenchymal: 0.5,
      proliferation: 0.3,
      mgmtRepair: 0.4,
      immuneInfiltration: -0.2,
    },
    keyGenes: ["EGFR", "VEGFA", "HIF1A"],
    audiences: ["clinicians", "researchers"],
  }));
}

const VALID_OBSERVATORY_FIXTURE = [
  {
    id: "obs-upenn-2022",
    type: "publication",
    title: "The University of Pennsylvania Glioblastoma (UPenn-GBM) cohort",
    identifier: "DOI:10.1038/s41597-022-01560-7",
    year: 2022,
    stageId: "stage-1",
    biomarkers: ["MGMT", "IDH1/2", "EGFR"],
    modalities: ["T1c", "FLAIR", "DSC", "DTI"],
    validationTier: "Single-Center",
    sampleSize: 630,
    openCode: true,
    url: "https://doi.org/10.1038/s41597-022-01560-7",
    summary: "Landmark 630-patient multiparametric GBM dataset with DSC, DTI, and genomics.",
    audiences: ["researchers", "radiologists"],
  },
];

// ============================================================================
// 1. Unit tests for each validator catching malformed inputs & constraint errors
// ============================================================================

test("src/core/validators.mjs is pure browser-compatible ESM without node: imports", () => {
  const srcText = fs.readFileSync(path.join(ROOT_DIR, "src/core/validators.mjs"), "utf8");
  assert.equal(/node:fs|from\s+["']fs["']|require\s*\(/i.test(srcText), false);
});

test("validateAudiences accepts valid 4-audience list and rejects missing/invalid audiences or modules", () => {
  const ok = validateAudiences(VALID_AUDIENCES_FIXTURE);
  assert.equal(ok.valid, true, ok.errors.join("; "));
  assert.deepEqual(ok.errors, []);

  assert.equal(validateAudiences(null).valid, false);
  assert.equal(validateAudiences(VALID_AUDIENCES_FIXTURE.slice(0, 3)).valid, false);

  const badId = clone(VALID_AUDIENCES_FIXTURE);
  badId[3].id = "administrators";
  const resBadId = validateAudiences(badId);
  assert.equal(resBadId.valid, false);
  assert.ok(resBadId.errors.some((e) => /audience|id/i.test(e)));

  const badMod = clone(VALID_AUDIENCES_FIXTURE);
  badMod[0].primaryModules = ["unknown-module"];
  const resBadMod = validateAudiences(badMod);
  assert.equal(resBadMod.valid, false);
  assert.ok(resBadMod.errors.some((e) => /primaryModules/i.test(e)));
});

test("validateVisualReference enforces required fields, valid caseId, valid sequence, and audience IDs", () => {
  const ok = validateVisualReference(VALID_VISUAL_REF_FIXTURE);
  assert.equal(ok.valid, true, ok.errors.join("; "));

  assert.equal(validateVisualReference([]).valid, false);

  const badCase = clone(VALID_VISUAL_REF_FIXTURE);
  badCase[0].linkedCaseId = "non-existent-case";
  assert.equal(validateVisualReference(badCase).valid, false);

  const badSeq = clone(VALID_VISUAL_REF_FIXTURE);
  badSeq[0].preferredSequence = "pet-fdg";
  assert.equal(validateVisualReference(badSeq).valid, false);

  const badAud = clone(VALID_VISUAL_REF_FIXTURE);
  badAud[0].audiences = ["radiologists", "investors"];
  assert.equal(validateVisualReference(badAud).valid, false);

  const missingField = clone(VALID_VISUAL_REF_FIXTURE);
  missingField[0].clinicalAction = "";
  assert.equal(validateVisualReference(missingField).valid, false);
});

test("validatePathwayStages enforces all stage numbers 1..6, valid viewerPreset, and audience IDs", () => {
  const stages = makeValidStagesFixture();
  const ok = validatePathwayStages(stages);
  assert.equal(ok.valid, true, ok.errors.join("; "));

  // Missing stage 4
  const missingStage4 = stages.filter((s) => s.stageNumber !== 4);
  const resMissing = validatePathwayStages(missingStage4);
  assert.equal(resMissing.valid, false);
  assert.ok(resMissing.errors.some((e) => /stage/i.test(e)));

  // Duplicate stage number (1,2,3,3,5,6 — missing 4)
  const dupStage = clone(stages);
  dupStage[3].stageNumber = 3;
  const resDup = validatePathwayStages(dupStage);
  assert.equal(resDup.valid, false);

  // Out-of-range stage number 7
  const stage7 = clone(stages);
  stage7[5].stageNumber = 7;
  assert.equal(validatePathwayStages(stage7).valid, false);

  // Invalid viewerPreset
  const badPreset = clone(stages);
  badPreset[0].viewerPreset.sequence = "invalid_seq";
  assert.equal(validatePathwayStages(badPreset).valid, false);

  const badAud = clone(stages);
  badAud[1].audiences = ["students"];
  assert.equal(validatePathwayStages(badAud).valid, false);
});

test("validateCohorts enforces positive integer subjects, booleans, modalities, URL, and audience IDs", () => {
  const ok = validateCohorts(VALID_COHORTS_FIXTURE);
  assert.equal(ok.valid, true, ok.errors.join("; "));

  const badSubjects = clone(VALID_COHORTS_FIXTURE);
  badSubjects[0].subjects = -10;
  assert.equal(validateCohorts(badSubjects).valid, false);

  const stringSubjects = clone(VALID_COHORTS_FIXTURE);
  stringSubjects[0].subjects = "~630";
  assert.equal(validateCohorts(stringSubjects).valid, false);

  const badBool = clone(VALID_COHORTS_FIXTURE);
  badBool[0].hasRtDose = "no";
  assert.equal(validateCohorts(badBool).valid, false);

  const badUrl = clone(VALID_COHORTS_FIXTURE);
  badUrl[0].url = "ftp://invalid";
  assert.equal(validateCohorts(badUrl).valid, false);

  const badAud = clone(VALID_COHORTS_FIXTURE);
  badAud[0].audiences = [];
  assert.equal(validateCohorts(badAud).valid, false);
});

test("validateBenchmarks catches invalid tasks, out-of-range [0, 1] scores, and invalid audience IDs", () => {
  const ok = validateBenchmarks(VALID_BENCHMARKS_FIXTURE);
  assert.equal(ok.valid, true, ok.errors.join("; "));

  const badTask = clone(VALID_BENCHMARKS_FIXTURE);
  badTask[0].task = "Unknown Biomarker Task";
  assert.equal(validateBenchmarks(badTask).valid, false);

  const highScore = clone(VALID_BENCHMARKS_FIXTURE);
  highScore[0].internalScore = 1.15;
  assert.equal(validateBenchmarks(highScore).valid, false);

  const negExt = clone(VALID_BENCHMARKS_FIXTURE);
  negExt[0].externalScore = -0.05;
  assert.equal(validateBenchmarks(negExt).valid, false);

  const badEce = clone(VALID_BENCHMARKS_FIXTURE);
  badEce[0].calibrationEce = 1.4;
  assert.equal(validateBenchmarks(badEce).valid, false);

  const badClaim = clone(VALID_BENCHMARKS_FIXTURE);
  badClaim[0].claimScore = -0.2;
  assert.equal(validateBenchmarks(badClaim).valid, false);

  const badAud = clone(VALID_BENCHMARKS_FIXTURE);
  badAud[0].audiences = ["payers"];
  assert.equal(validateBenchmarks(badAud).valid, false);
});

test("validateSpatialHabitats enforces all 6 habitats and [-2.0, +2.5] pathway z-score range", () => {
  const habitats = makeValidHabitatsFixture();
  const ok = validateSpatialHabitats(habitats);
  assert.equal(ok.valid, true, ok.errors.join("; "));

  // Missing habitat
  assert.equal(validateSpatialHabitats(habitats.slice(0, 5)).valid, false);

  // Pathway z-score > 2.5
  const highPathway = clone(habitats);
  highPathway[0].pathways.hypoxia = 2.8;
  const resHigh = validateSpatialHabitats(highPathway);
  assert.equal(resHigh.valid, false);
  assert.ok(resHigh.errors.some((e) => /hypoxia/i.test(e)));

  // Pathway z-score < -2.0
  const lowPathway = clone(habitats);
  lowPathway[5].pathways.angiogenesis = -2.3;
  const resLow = validateSpatialHabitats(lowPathway);
  assert.equal(resLow.valid, false);
  assert.ok(resLow.errors.some((e) => /angiogenesis/i.test(e)));

  // Missing pathway key
  const missingKey = clone(habitats);
  delete missingKey[2].pathways.mgmtRepair;
  assert.equal(validateSpatialHabitats(missingKey).valid, false);

  // Invalid dose
  const badDose = clone(habitats);
  badDose[0].baseDoseGy = 0;
  assert.equal(validateSpatialHabitats(badDose).valid, false);
});

test("validateObservatory enforces valid type, validationTier, stageId, sampleSize, and audience IDs", () => {
  const ok = validateObservatory(VALID_OBSERVATORY_FIXTURE);
  assert.equal(ok.valid, true, ok.errors.join("; "));

  const badTier = clone(VALID_OBSERVATORY_FIXTURE);
  badTier[0].validationTier = "Anecdotal Case Report";
  const resTier = validateObservatory(badTier);
  assert.equal(resTier.valid, false);
  assert.ok(resTier.errors.some((e) => /validationTier/i.test(e)));

  const badType = clone(VALID_OBSERVATORY_FIXTURE);
  badType[0].type = "blog-post";
  assert.equal(validateObservatory(badType).valid, false);

  const badSample = clone(VALID_OBSERVATORY_FIXTURE);
  badSample[0].sampleSize = 0;
  assert.equal(validateObservatory(badSample).valid, false);

  const badStage = clone(VALID_OBSERVATORY_FIXTURE);
  badStage[0].stageId = "stage-99";
  assert.equal(validateObservatory(badStage).valid, false);

  const badAud = clone(VALID_OBSERVATORY_FIXTURE);
  badAud[0].audiences = ["hackers"];
  assert.equal(validateObservatory(badAud).valid, false);
});

test("validateAllDatasets validates complete bundle and surfaces component & cross-dataset errors", () => {
  const validBundle = {
    audiences: VALID_AUDIENCES_FIXTURE,
    visualReference: VALID_VISUAL_REF_FIXTURE,
    pathwayStages: makeValidStagesFixture(),
    cohorts: VALID_COHORTS_FIXTURE,
    benchmarks: VALID_BENCHMARKS_FIXTURE,
    spatialHabitats: makeValidHabitatsFixture(),
    observatory: VALID_OBSERVATORY_FIXTURE,
  };
  const ok = validateAllDatasets(validBundle);
  assert.equal(ok.valid, true, ok.errors.join("; "));

  const brokenBundle = clone(validBundle);
  brokenBundle.observatory[0].validationTier = "InvalidTier";
  const failRes = validateAllDatasets(brokenBundle);
  assert.equal(failRes.valid, false);
  assert.ok(failRes.errors.length >= 1);

  assert.equal(validateAllDatasets(null).valid, false);
  assert.equal(validateAllDatasets({}).valid, false);
});

// ============================================================================
// 2. Real Curated Datasets, JSON Schemas, Scientific Integrity & CLI tests
// ============================================================================

test("all curated data/*.json datasets pass validateAllDatasets and meet completeness & scientific criteria", () => {
  const audiences = readJson("data/audiences.json");
  const visualReference = readJson("data/visual-reference.json");
  const pathwayStages = readJson("data/pathway-stages.json");
  const cohorts = readJson("data/cohorts.json");
  const benchmarks = readJson("data/benchmarks.json");
  const spatialHabitats = readJson("data/spatial-habitats.json");
  const observatory = readJson("data/observatory.json");

  const allResult = validateAllDatasets({
    audiences,
    visualReference,
    pathwayStages,
    cohorts,
    benchmarks,
    spatialHabitats,
    observatory,
  });
  assert.equal(allResult.valid, true, `Dataset validation failed:\n${allResult.errors.join("\n")}`);

  // Audiences: all 4 canonical IDs
  assert.equal(audiences.length, 4);

  // Visual Reference: >= 7 cards linked to all 3 exemplar cases
  assert.ok(visualReference.length >= 7, `Expected >= 7 visual cards, got ${visualReference.length}`);
  const referencedCases = new Set(visualReference.map((c) => c.linkedCaseId));
  for (const caseId of [
    "gbm-idhwt-mgmt-meth",
    "gbm-idhwt-mesenchymal-svz",
    "astro-g4-idhmut-mismatch",
  ]) {
    assert.ok(referencedCases.has(caseId), `Visual reference should link to exemplar case ${caseId}`);
  }

  // Pathway stages: exact stages 1..6
  assert.equal(pathwayStages.length, 6);
  assert.deepEqual(
    pathwayStages.map((s) => s.stageNumber),
    [1, 2, 3, 4, 5, 6]
  );

  // Cohorts: all 7 landmark public GBM cohorts present with accurate traits
  assert.equal(cohorts.length, 7);
  const cohortNames = new Set(cohorts.map((c) => c.name));
  for (const expectedName of [
    "UPenn-GBM",
    "TCGA-GBM",
    "CPTAC-GBM",
    "Ivy-GAP",
    "UCSF-PDGM",
    "BraTS-Molecular",
    "GLASS",
  ]) {
    assert.ok(cohortNames.has(expectedName), `Missing cohort ${expectedName}`);
  }
  const ivyGap = cohorts.find((c) => c.name === "Ivy-GAP");
  assert.equal(ivyGap.subjects, 41);
  assert.equal(ivyGap.hasWsi, true);
  const glass = cohorts.find((c) => c.name === "GLASS");
  assert.equal(glass.longitudinal, true);

  // Benchmarks: >= 12 entries covering all 5 required tasks + demonstrating generalization gaps
  assert.ok(benchmarks.length >= 12, `Expected >= 12 benchmarks, got ${benchmarks.length}`);
  const tasksCovered = new Set(benchmarks.map((b) => b.task));
  for (const expectedTask of [
    "MGMT Methylation",
    "EGFR Amplification",
    "Survival Risk (C-index)",
    "Pseudoprogression vs True Progression",
    "Transcriptional Subtype",
  ]) {
    assert.ok(tasksCovered.has(expectedTask), `Missing benchmark task ${expectedTask}`);
  }
  const gaps = benchmarks.map((b) => b.internalScore - b.externalScore);
  assert.ok(gaps.some((g) => g <= 0.06), "Expected strong externally validated models with small generalization gap");
  assert.ok(gaps.some((g) => g >= 0.2), "Expected single-center overfit baselines with clear generalization gap >= 0.20");
  const communityValidatedBenchmarks = benchmarks.filter(
    (b) =>
      b.audiences.includes("community") &&
      b.leakageFree === true &&
      b.externalTestCohort !== "None"
  );
  assert.ok(
    communityValidatedBenchmarks.length >= 2,
    `Expected >= 2 leakage-free externally validated benchmarks for community audience, got ${communityValidatedBenchmarks.length}`
  );

  // Spatial habitats: biological sanity checks across the 6 zones
  assert.equal(spatialHabitats.length, 6);
  const necrotic = spatialHabitats.find((h) => h.id === "necrotic-core");
  const enhancing = spatialHabitats.find((h) => h.id === "enhancing-rim");
  const cellular = spatialHabitats.find((h) => h.id === "cellular-tumor");
  const leading = spatialHabitats.find((h) => h.id === "leading-edge");
  assert.ok(necrotic.pathways.hypoxia > leading.pathways.hypoxia);
  assert.ok(enhancing.pathways.angiogenesis > leading.pathways.angiogenesis);
  assert.ok(cellular.pathways.proliferation > necrotic.pathways.proliferation);

  // Observatory: >= 14 publications plus clinical trials across all validation tiers & stages
  const pubCount = observatory.filter((o) => o.type === "publication").length;
  const trialCount = observatory.filter((o) => o.type === "clinical-trial").length;
  assert.ok(pubCount >= 14, `Expected >= 14 landmark publications, got ${pubCount}`);
  assert.ok(trialCount >= 2, `Expected >= 2 clinical trials, got ${trialCount}`);
  const tiers = new Set(observatory.map((o) => o.validationTier));
  assert.ok(tiers.has("Prospective"));
  assert.ok(tiers.has("Multi-Center External"));
  assert.ok(tiers.has("Single-Center"));
});

test("JSON Schemas exist and are valid draft 2020-12 schemas matching dataset fields", () => {
  for (const schemaRel of [
    "schemas/cohort.schema.json",
    "schemas/benchmark.schema.json",
    "schemas/observatory.schema.json",
  ]) {
    const schema = readJson(schemaRel);
    assert.ok(typeof schema.$schema === "string" && schema.$schema.includes("json-schema.org"));
    assert.equal(schema.type, "array");
    assert.equal(schema.items.type, "object");
    assert.ok(Array.isArray(schema.items.required) && schema.items.required.length > 5);
  }
});

test("scripts/validate-repo.mjs CLI exits with status code 0 on curated repository", () => {
  const output = execFileSync(process.execPath, [path.join(ROOT_DIR, "scripts/validate-repo.mjs")], {
    cwd: ROOT_DIR,
    encoding: "utf8",
  });
  assert.match(output, /valid|PASS|OK/i);
});
