/**
 * Pure browser-and-Node ES Module validators for GBM Radiogenomics Hub datasets.
 * Zero runtime dependencies and zero platform-specific imports.
 */

export const VALID_AUDIENCE_IDS = Object.freeze([
  "researchers",
  "clinicians",
  "radiologists",
  "community",
]);

export const VALID_MODULE_IDS = Object.freeze([
  "visual-hub",
  "pathway",
  "cohorts",
  "benchmarks",
  "spatial",
  "sandbox",
  "observatory",
]);

export const VALID_CASE_IDS = Object.freeze([
  "gbm-idhwt-mgmt-meth",
  "gbm-idhwt-mesenchymal-svz",
  "astro-g4-idhmut-mismatch",
]);

export const VALID_SEQUENCES = Object.freeze(["t1c", "flair", "t2", "rcbv", "adc"]);

export const VALID_STAGE_NUMBERS = Object.freeze([1, 2, 3, 4, 5, 6]);

export const VALID_STAGE_IDS = Object.freeze([
  "stage-1",
  "stage-2",
  "stage-3",
  "stage-4",
  "stage-5",
  "stage-6",
]);

export const VALID_BENCHMARK_TASKS = Object.freeze([
  "MGMT Methylation",
  "EGFR Amplification",
  "Survival Risk (C-index)",
  "Pseudoprogression vs True Progression",
  "Transcriptional Subtype",
]);

export const VALID_HABITAT_IDS = Object.freeze([
  "necrotic-core",
  "hypoxic-rim",
  "enhancing-rim",
  "cellular-tumor",
  "infiltrating-flair",
  "leading-edge",
]);

export const VALID_PATHWAY_KEYS = Object.freeze([
  "hypoxia",
  "angiogenesis",
  "mesenchymal",
  "proliferation",
  "mgmtRepair",
  "immuneInfiltration",
]);

export const VALID_OBSERVATORY_TYPES = Object.freeze(["publication", "clinical-trial"]);

export const VALID_VALIDATION_TIERS = Object.freeze([
  "Prospective",
  "Multi-Center External",
  "Single-Center",
]);

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isHttpUrl(value) {
  return typeof value === "string" && /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(value.trim());
}

function validateNonEmptyStringArray(value, label, errors) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${label} must be a non-empty array of strings`);
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    if (!isNonEmptyString(value[i])) {
      errors.push(`${label}[${i}] must be a non-empty string`);
      return false;
    }
  }
  return true;
}

function validateAudienceList(value, label, errors) {
  if (!validateNonEmptyStringArray(value, label, errors)) {
    return;
  }
  const seen = new Set();
  for (const aud of value) {
    if (!VALID_AUDIENCE_IDS.includes(aud)) {
      errors.push(
        `${label} contains invalid audience ID "${aud}" (expected one of ${VALID_AUDIENCE_IDS.join(", ")})`
      );
    }
    if (seen.has(aud)) {
      errors.push(`${label} contains duplicate audience ID "${aud}"`);
    }
    seen.add(aud);
  }
}

export function validateAudiences(data) {
  const errors = [];
  if (!Array.isArray(data)) {
    return { valid: false, errors: ["audiences: expected an array of 4 audience objects"] };
  }
  if (data.length !== VALID_AUDIENCE_IDS.length) {
    errors.push(`audiences: expected exactly ${VALID_AUDIENCE_IDS.length} audiences, received ${data.length}`);
  }

  const seenIds = new Set();
  data.forEach((item, index) => {
    const prefix = `audiences[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      return;
    }
    if (!isNonEmptyString(item.id) || !VALID_AUDIENCE_IDS.includes(item.id)) {
      errors.push(
        `${prefix}.id "${item.id}" is invalid (expected one of ${VALID_AUDIENCE_IDS.join(", ")})`
      );
    } else if (seenIds.has(item.id)) {
      errors.push(`${prefix}.id "${item.id}" is duplicated`);
    } else {
      seenIds.add(item.id);
    }

    for (const field of ["title", "shortLabel", "tagline"]) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`${prefix}.${field} must be a non-empty string`);
      }
    }

    if (validateNonEmptyStringArray(item.primaryModules, `${prefix}.primaryModules`, errors)) {
      const seenMods = new Set();
      for (const mod of item.primaryModules) {
        if (!VALID_MODULE_IDS.includes(mod)) {
          errors.push(
            `${prefix}.primaryModules contains invalid module "${mod}" (expected subset of ${VALID_MODULE_IDS.join(", ")})`
          );
        }
        if (seenMods.has(mod)) {
          errors.push(`${prefix}.primaryModules contains duplicate module "${mod}"`);
        }
        seenMods.add(mod);
      }
    }

    validateNonEmptyStringArray(item.keyTakeaways, `${prefix}.keyTakeaways`, errors);
  });

  for (const reqId of VALID_AUDIENCE_IDS) {
    if (!seenIds.has(reqId)) {
      errors.push(`audiences: missing required audience "${reqId}"`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateVisualReference(data) {
  const errors = [];
  if (!Array.isArray(data) || data.length === 0) {
    return { valid: false, errors: ["visualReference: expected a non-empty array"] };
  }

  const seenIds = new Set();
  data.forEach((item, index) => {
    const prefix = `visualReference[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      return;
    }
    if (!isNonEmptyString(item.id)) {
      errors.push(`${prefix}.id must be a non-empty string`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${prefix}.id "${item.id}" is duplicated`);
    } else {
      seenIds.add(item.id);
    }

    for (const field of [
      "signName",
      "primaryModality",
      "associatedGenomics",
      "sensitivitySpecificityNote",
      "clinicalAction",
    ]) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`${prefix}.${field} must be a non-empty string`);
      }
    }

    if (!VALID_CASE_IDS.includes(item.linkedCaseId)) {
      errors.push(
        `${prefix}.linkedCaseId "${item.linkedCaseId}" must be one of ${VALID_CASE_IDS.join(", ")}`
      );
    }
    if (!VALID_SEQUENCES.includes(item.preferredSequence)) {
      errors.push(
        `${prefix}.preferredSequence "${item.preferredSequence}" must be one of ${VALID_SEQUENCES.join(", ")}`
      );
    }
    validateAudienceList(item.audiences, `${prefix}.audiences`, errors);
  });

  return { valid: errors.length === 0, errors };
}

export function validatePathwayStages(data) {
  const errors = [];
  if (!Array.isArray(data) || data.length === 0) {
    return { valid: false, errors: ["pathwayStages: expected an array of 6 clinical pathway stages"] };
  }
  if (data.length !== VALID_STAGE_NUMBERS.length) {
    errors.push(
      `pathwayStages: expected exactly ${VALID_STAGE_NUMBERS.length} stages, received ${data.length}`
    );
  }

  const seenIds = new Set();
  const seenStageNumbers = new Set();

  data.forEach((item, index) => {
    const prefix = `pathwayStages[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      return;
    }

    if (!isNonEmptyString(item.id)) {
      errors.push(`${prefix}.id must be a non-empty string`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${prefix}.id "${item.id}" is duplicated`);
    } else {
      seenIds.add(item.id);
    }

    if (!Number.isInteger(item.stageNumber) || !VALID_STAGE_NUMBERS.includes(item.stageNumber)) {
      errors.push(`${prefix}.stageNumber "${item.stageNumber}" must be an integer in 1..6`);
    } else if (seenStageNumbers.has(item.stageNumber)) {
      errors.push(`${prefix}.stageNumber ${item.stageNumber} is duplicated`);
    } else {
      seenStageNumbers.add(item.stageNumber);
    }

    for (const field of ["title", "subtitle", "clinicalQuestion", "clinicalImpact"]) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`${prefix}.${field} must be a non-empty string`);
      }
    }

    validateAudienceList(item.audiences, `${prefix}.audiences`, errors);
    validateNonEmptyStringArray(item.imagingModalities, `${prefix}.imagingModalities`, errors);
    validateNonEmptyStringArray(item.omicsModalities, `${prefix}.omicsModalities`, errors);
    validateNonEmptyStringArray(item.keyBiomarkers, `${prefix}.keyBiomarkers`, errors);
    validateNonEmptyStringArray(item.pitfalls, `${prefix}.pitfalls`, errors);

    if (!isPlainObject(item.viewerPreset)) {
      errors.push(`${prefix}.viewerPreset must be an object`);
    } else {
      if (!VALID_CASE_IDS.includes(item.viewerPreset.caseId)) {
        errors.push(
          `${prefix}.viewerPreset.caseId "${item.viewerPreset.caseId}" must be one of ${VALID_CASE_IDS.join(", ")}`
        );
      }
      if (!VALID_SEQUENCES.includes(item.viewerPreset.sequence)) {
        errors.push(
          `${prefix}.viewerPreset.sequence "${item.viewerPreset.sequence}" must be one of ${VALID_SEQUENCES.join(", ")}`
        );
      }
      if (typeof item.viewerPreset.showSeg !== "boolean") {
        errors.push(`${prefix}.viewerPreset.showSeg must be a boolean`);
      }
      if (typeof item.viewerPreset.showIsodose !== "boolean") {
        errors.push(`${prefix}.viewerPreset.showIsodose must be a boolean`);
      }
    }
  });

  const missingStages = VALID_STAGE_NUMBERS.filter((num) => !seenStageNumbers.has(num));
  if (missingStages.length > 0) {
    errors.push(`pathwayStages: missing required stage numbers ${missingStages.join(", ")}`);
  }

  return { valid: errors.length === 0, errors };
}

export function validateCohorts(data) {
  const errors = [];
  if (!Array.isArray(data) || data.length === 0) {
    return { valid: false, errors: ["cohorts: expected a non-empty array"] };
  }

  const seenIds = new Set();
  data.forEach((item, index) => {
    const prefix = `cohorts[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      return;
    }

    if (!isNonEmptyString(item.id)) {
      errors.push(`${prefix}.id must be a non-empty string`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${prefix}.id "${item.id}" is duplicated`);
    } else {
      seenIds.add(item.id);
    }

    for (const field of ["name", "repository", "collectionId", "accessType", "highlights"]) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`${prefix}.${field} must be a non-empty string`);
      }
    }

    if (!Number.isInteger(item.subjects) || item.subjects <= 0) {
      errors.push(`${prefix}.subjects must be a positive integer`);
    }

    for (const boolField of ["longitudinal", "hasRtDose", "hasWsi"]) {
      if (typeof item[boolField] !== "boolean") {
        errors.push(`${prefix}.${boolField} must be a boolean`);
      }
    }

    validateNonEmptyStringArray(item.mriModalities, `${prefix}.mriModalities`, errors);
    validateNonEmptyStringArray(item.omicsModalities, `${prefix}.omicsModalities`, errors);

    if (!isHttpUrl(item.url)) {
      errors.push(`${prefix}.url "${item.url}" must be a valid HTTP/HTTPS URL`);
    }

    validateAudienceList(item.audiences, `${prefix}.audiences`, errors);
  });

  return { valid: errors.length === 0, errors };
}

export function validateBenchmarks(data) {
  const errors = [];
  if (!Array.isArray(data) || data.length === 0) {
    return { valid: false, errors: ["benchmarks: expected a non-empty array"] };
  }

  const seenIds = new Set();
  data.forEach((item, index) => {
    const prefix = `benchmarks[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      return;
    }

    if (!isNonEmptyString(item.id)) {
      errors.push(`${prefix}.id must be a non-empty string`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${prefix}.id "${item.id}" is duplicated`);
    } else {
      seenIds.add(item.id);
    }

    for (const field of [
      "modelName",
      "architecture",
      "trainCohort",
      "externalTestCohort",
      "metricName",
      "reference",
    ]) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`${prefix}.${field} must be a non-empty string`);
      }
    }

    if (!VALID_BENCHMARK_TASKS.includes(item.task)) {
      errors.push(
        `${prefix}.task "${item.task}" must be one of ${VALID_BENCHMARK_TASKS.join(", ")}`
      );
    }

    validateNonEmptyStringArray(item.modalitiesUsed, `${prefix}.modalitiesUsed`, errors);

    for (const scoreField of ["internalScore", "externalScore", "calibrationEce", "claimScore"]) {
      if (!isFiniteNumber(item[scoreField]) || item[scoreField] < 0 || item[scoreField] > 1) {
        errors.push(`${prefix}.${scoreField} (${item[scoreField]}) must be a number in [0, 1]`);
      }
    }

    if (typeof item.leakageFree !== "boolean") {
      errors.push(`${prefix}.leakageFree must be a boolean`);
    }

    if (
      item.openCodeUrl !== null &&
      item.openCodeUrl !== "" &&
      !isHttpUrl(item.openCodeUrl)
    ) {
      errors.push(
        `${prefix}.openCodeUrl "${item.openCodeUrl}" must be empty, null, or a valid HTTP/HTTPS URL`
      );
    }

    if (!Number.isInteger(item.year) || item.year < 2000 || item.year > 2035) {
      errors.push(`${prefix}.year (${item.year}) must be an integer year between 2000 and 2035`);
    }

    validateAudienceList(item.audiences, `${prefix}.audiences`, errors);
  });

  return { valid: errors.length === 0, errors };
}

export function validateSpatialHabitats(data) {
  const errors = [];
  if (!Array.isArray(data) || data.length === 0) {
    return { valid: false, errors: ["spatialHabitats: expected an array of 6 spatial GBM habitats"] };
  }
  if (data.length !== VALID_HABITAT_IDS.length) {
    errors.push(
      `spatialHabitats: expected exactly ${VALID_HABITAT_IDS.length} habitats, received ${data.length}`
    );
  }

  const seenIds = new Set();
  data.forEach((item, index) => {
    const prefix = `spatialHabitats[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      return;
    }

    if (!isNonEmptyString(item.id) || !VALID_HABITAT_IDS.includes(item.id)) {
      errors.push(
        `${prefix}.id "${item.id}" must be one of ${VALID_HABITAT_IDS.join(", ")}`
      );
    } else if (seenIds.has(item.id)) {
      errors.push(`${prefix}.id "${item.id}" is duplicated`);
    } else {
      seenIds.add(item.id);
    }

    for (const field of ["name", "ivyGapEquivalent", "mriSignature", "biopsyGuidance"]) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`${prefix}.${field} must be a non-empty string`);
      }
    }

    if (!isFiniteNumber(item.baseDoseGy) || item.baseDoseGy <= 0 || item.baseDoseGy > 120) {
      errors.push(`${prefix}.baseDoseGy (${item.baseDoseGy}) must be a number in (0, 120]`);
    }

    if (
      !isFiniteNumber(item.radioresistanceFactor) ||
      item.radioresistanceFactor <= 0 ||
      item.radioresistanceFactor > 5
    ) {
      errors.push(
        `${prefix}.radioresistanceFactor (${item.radioresistanceFactor}) must be a number in (0, 5]`
      );
    }

    if (!isPlainObject(item.pathways)) {
      errors.push(`${prefix}.pathways must be an object`);
    } else {
      for (const pKey of VALID_PATHWAY_KEYS) {
        const val = item.pathways[pKey];
        if (!isFiniteNumber(val) || val < -2.0 || val > 2.5) {
          errors.push(
            `${prefix}.pathways.${pKey} (${val}) must be a normalized z-score in [-2.0, 2.5]`
          );
        }
      }
    }

    validateNonEmptyStringArray(item.keyGenes, `${prefix}.keyGenes`, errors);
    validateAudienceList(item.audiences, `${prefix}.audiences`, errors);
  });

  for (const reqId of VALID_HABITAT_IDS) {
    if (!seenIds.has(reqId)) {
      errors.push(`spatialHabitats: missing required habitat "${reqId}"`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateObservatory(data) {
  const errors = [];
  if (!Array.isArray(data) || data.length === 0) {
    return { valid: false, errors: ["observatory: expected a non-empty array"] };
  }

  const seenIds = new Set();
  data.forEach((item, index) => {
    const prefix = `observatory[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      return;
    }

    if (!isNonEmptyString(item.id)) {
      errors.push(`${prefix}.id must be a non-empty string`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${prefix}.id "${item.id}" is duplicated`);
    } else {
      seenIds.add(item.id);
    }

    if (!VALID_OBSERVATORY_TYPES.includes(item.type)) {
      errors.push(
        `${prefix}.type "${item.type}" must be one of ${VALID_OBSERVATORY_TYPES.join(", ")}`
      );
    }

    for (const field of ["title", "identifier", "summary"]) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`${prefix}.${field} must be a non-empty string`);
      }
    }

    if (!Number.isInteger(item.year) || item.year < 2000 || item.year > 2035) {
      errors.push(`${prefix}.year (${item.year}) must be an integer year between 2000 and 2035`);
    }

    if (!VALID_STAGE_IDS.includes(item.stageId)) {
      errors.push(
        `${prefix}.stageId "${item.stageId}" must be one of ${VALID_STAGE_IDS.join(", ")}`
      );
    }

    validateNonEmptyStringArray(item.biomarkers, `${prefix}.biomarkers`, errors);
    validateNonEmptyStringArray(item.modalities, `${prefix}.modalities`, errors);

    if (!VALID_VALIDATION_TIERS.includes(item.validationTier)) {
      errors.push(
        `${prefix}.validationTier "${item.validationTier}" must be one of ${VALID_VALIDATION_TIERS.join(", ")}`
      );
    }

    if (!Number.isInteger(item.sampleSize) || item.sampleSize <= 0) {
      errors.push(`${prefix}.sampleSize (${item.sampleSize}) must be a positive integer`);
    }

    if (typeof item.openCode !== "boolean") {
      errors.push(`${prefix}.openCode must be a boolean`);
    }

    if (!isHttpUrl(item.url)) {
      errors.push(`${prefix}.url "${item.url}" must be a valid HTTP/HTTPS URL`);
    }

    validateAudienceList(item.audiences, `${prefix}.audiences`, errors);
  });

  return { valid: errors.length === 0, errors };
}

export function validateAllDatasets(bundle) {
  if (!isPlainObject(bundle)) {
    return { valid: false, errors: ["bundle: expected a non-null dataset bundle object"] };
  }

  const audiences = bundle.audiences;
  const visualReference = bundle.visualReference ?? bundle["visual-reference"];
  const pathwayStages = bundle.pathwayStages ?? bundle["pathway-stages"];
  const cohorts = bundle.cohorts;
  const benchmarks = bundle.benchmarks;
  const spatialHabitats = bundle.spatialHabitats ?? bundle["spatial-habitats"];
  const observatory = bundle.observatory;

  const checks = [
    validateAudiences(audiences),
    validateVisualReference(visualReference),
    validatePathwayStages(pathwayStages),
    validateCohorts(cohorts),
    validateBenchmarks(benchmarks),
    validateSpatialHabitats(spatialHabitats),
    validateObservatory(observatory),
  ];

  const errors = checks.flatMap((c) => c.errors);

  if (Array.isArray(pathwayStages) && Array.isArray(observatory)) {
    const stageIds = new Set(
      pathwayStages.filter((s) => isPlainObject(s) && isNonEmptyString(s.id)).map((s) => s.id)
    );
    observatory.forEach((entry, idx) => {
      if (isPlainObject(entry) && isNonEmptyString(entry.stageId) && !stageIds.has(entry.stageId)) {
        errors.push(
          `observatory[${idx}].stageId "${entry.stageId}" does not match any pathwayStages.id`
        );
      }
    });
  }

  return { valid: errors.length === 0, errors };
}
