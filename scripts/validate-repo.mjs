import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateAllDatasets } from "../src/core/validators.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function loadJson(relPath, errors) {
  const absPath = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(absPath)) {
    errors.push(`Missing required file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(absPath, "utf8"));
  } catch (err) {
    errors.push(`Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

function checkSchemaAlignment(datasetName, records, schema, errors) {
  if (!Array.isArray(records) || !schema || typeof schema !== "object") {
    return;
  }
  if (typeof schema.minItems === "number" && records.length < schema.minItems) {
    errors.push(`${datasetName}: has ${records.length} items, below schema minItems ${schema.minItems}`);
  }
  const itemSchema = schema.items;
  if (!itemSchema || typeof itemSchema !== "object") {
    errors.push(`Schema for ${datasetName} is missing items definition`);
    return;
  }
  const requiredKeys = Array.isArray(itemSchema.required) ? itemSchema.required : [];
  const allowedKeys = new Set(Object.keys(itemSchema.properties ?? {}));

  records.forEach((rec, idx) => {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) {
      return;
    }
    for (const reqKey of requiredKeys) {
      if (!(reqKey in rec)) {
        errors.push(`${datasetName}[${idx}]: missing schema-required property "${reqKey}"`);
      }
    }
    if (itemSchema.additionalProperties === false) {
      for (const actualKey of Object.keys(rec)) {
        if (!allowedKeys.has(actualKey)) {
          errors.push(`${datasetName}[${idx}]: unexpected additional property "${actualKey}"`);
        }
      }
    }
  });
}

function main() {
  const errors = [];

  const audiences = loadJson("data/audiences.json", errors);
  const visualReference = loadJson("data/visual-reference.json", errors);
  const pathwayStages = loadJson("data/pathway-stages.json", errors);
  const cohorts = loadJson("data/cohorts.json", errors);
  const benchmarks = loadJson("data/benchmarks.json", errors);
  const spatialHabitats = loadJson("data/spatial-habitats.json", errors);
  const observatory = loadJson("data/observatory.json", errors);

  const cohortSchema = loadJson("schemas/cohort.schema.json", errors);
  const benchmarkSchema = loadJson("schemas/benchmark.schema.json", errors);
  const observatorySchema = loadJson("schemas/observatory.schema.json", errors);

  if (errors.length === 0) {
    const result = validateAllDatasets({
      audiences,
      visualReference,
      pathwayStages,
      cohorts,
      benchmarks,
      spatialHabitats,
      observatory,
    });
    errors.push(...result.errors);

    checkSchemaAlignment("cohorts", cohorts, cohortSchema, errors);
    checkSchemaAlignment("benchmarks", benchmarks, benchmarkSchema, errors);
    checkSchemaAlignment("observatory", observatory, observatorySchema, errors);
  }

  if (errors.length > 0) {
    console.error("GBM Radiogenomics Hub dataset validation FAILED:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log("GBM Radiogenomics Hub validation PASS (0 errors):");
  console.log(`  - audiences: ${audiences.length}`);
  console.log(`  - visual-reference: ${visualReference.length}`);
  console.log(`  - pathway-stages: ${pathwayStages.length}`);
  console.log(`  - cohorts: ${cohorts.length}`);
  console.log(`  - benchmarks: ${benchmarks.length}`);
  console.log(`  - spatial-habitats: ${spatialHabitats.length}`);
  console.log(`  - observatory: ${observatory.length}`);
}

main();
