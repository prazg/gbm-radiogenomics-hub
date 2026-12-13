#!/usr/bin/env node
/**
 * Living Literature & Clinical Trial Observatory Harvester
 *
 * Queries Europe PMC REST API and ClinicalTrials.gov API v2 for recent Glioblastoma
 * radiogenomics studies and trials, normalizes records into the `data/observatory.json`
 * contract, and merges deduplicated entries.
 *
 * Usage:
 *   node scripts/update-observatory.mjs --dry-run
 *   node scripts/update-observatory.mjs --live --out data/observatory.json
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

export const EUROPE_PMC_SEARCH_URL =
  "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=(glioblastoma%20AND%20(radiogenomics%20OR%20(%22MGMT%20methylation%22%20AND%20MRI%20AND%20%22external%20validation%22))%20AND%20PUB_YEAR%3A%5B2000%20TO%202035%5D)&resultType=core&pageSize=10&format=json";

const CLINICAL_TRIALS_V2_URL =
  "https://clinicaltrials.gov/api/v2/studies?query.cond=Glioblastoma&query.term=MRI+AND+(radiogenomics+OR+habitat+OR+perfusion+OR+MGMT)&pageSize=10&format=json";

const BIOMARKER_PATTERNS = [
  { label: "IDH1/2", regex: /\bIDH[12]?(?:[-/\s]?(?:wildtype|wt|mutant|mut))?\b/i },
  { label: "MGMT", regex: /\bMGMT\b/i },
  { label: "EGFR", regex: /\bEGFR(?:vIII)?\b/i },
  { label: "TERT", regex: /\bTERT\b/i },
  { label: "CDKN2A/B", regex: /\bCDKN2A(?:\/B)?\b/i },
  { label: "PTEN", regex: /\bPTEN\b/i },
  { label: "ATRX", regex: /\bATRX\b/i },
  { label: "1p/19q", regex: /\b1p\/?19q\b/i },
];

const MODALITY_PATTERNS = [
  { label: "T1c", regex: /\b(?:T1c|T1-?weighted\s+contrast|T1ce|post-?contrast\s+T1|Gd-?T1)\b/i },
  { label: "FLAIR", regex: /\bFLAIR\b/i },
  { label: "T2", regex: /\bT2(?:-?weighted|-?FLAIR)?\b/i },
  { label: "DSC-MRI", regex: /\b(?:DSC(?:-?MRI)?|rCBV|perfusion)\b/i },
  { label: "DCE-MRI", regex: /\b(?:DCE(?:-?MRI)?|Ktrans)\b/i },
  { label: "DWI/ADC", regex: /\b(?:DWI|ADC|diffusion-?weighted)\b/i },
  { label: "DTI", regex: /\b(?:DTI|fractional\s+anisotropy|tractography)\b/i },
  { label: "FET-PET", regex: /\b(?:FET-?PET|FDOPA-?PET|amino\s+acid\s+PET)\b/i },
  { label: "RNA-seq", regex: /\b(?:RNA-?seq|transcriptom(?:ic|e))\b/i },
  { label: "DNA Methylation", regex: /\b(?:methylation\s+array|850k|450k|epigenom)\b/i },
];

function stripHtml(text) {
  return String(text || "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function extractTags(text, patterns, fallback) {
  const matched = [];
  for (const { label, regex } of patterns) {
    if (regex.test(text)) {
      matched.push(label);
    }
  }
  return matched.length > 0 ? matched : [...fallback];
}

function clampObservatoryYear(parsedYear) {
  if (Number.isFinite(parsedYear) && parsedYear > 0) {
    return Math.min(2035, Math.max(2000, Math.trunc(parsedYear)));
  }
  return Math.min(2035, Math.max(2000, new Date().getUTCFullYear()));
}

function inferStageId(text, isTrial = false, stageMap = null) {
  let canonical = "stage-1";
  if (
    /\b(?:pseudoprogression|true\s+progression|radionecrosis|RANO\s*2\.0|post-?treatment\s+response|surveillance)\b/i.test(
      text
    )
  ) {
    canonical = "stage-5";
  } else if (
    /\b(?:radiotherapy|dose[- ]?(?:escalation|painting|boost)|IMRT|radiation\s+planning|target\s+volume|isodose|temozolomide|TMZ(?:\s+benefit)?|systemic\s+therapy|adjuvant\s+(?:chemotherapy|systemic)|chemoradiation|chemoradiotherapy)\b/i.test(
      text
    )
  ) {
    canonical = "stage-4";
  } else if (
    /\b(?:WHO\s+CNS5|post-?op(?:erative)?\s+(?:residual|volumetric|MRI|prognos\w*|risk)|residual\s+(?:tumor|enhancing|contrast|volum\w*)|RANO[- ]?resect|integrated\s+prognos\w*|risk\s+stratification)\b/i.test(
      text
    )
  ) {
    canonical = "stage-3";
  } else if (
    /\b(?:biopsy|stereotactic|surgical\s+(?:margin|planning)|neuronavigation|neurosurg\w*)\b/i.test(
      text
    )
  ) {
    canonical = "stage-2";
  } else if (
    isTrial ||
    /\b(?:recurren(?:ce|t)|clonal\s+evolution|hypermutation|salvage)\b/i.test(text)
  ) {
    canonical = "stage-6";
  }

  if (stageMap && stageMap[canonical]) {
    return stageMap[canonical];
  }
  return canonical;
}

function inferSampleSize(text) {
  if (!text) return 100;
  const nEquals = text.match(/\bn\s*=\s*(\d{2,5})\b/i);
  if (nEquals) {
    return Math.max(1, Number.parseInt(nEquals[1], 10));
  }
  const patientMatch = text.match(
    /\b(\d{2,5})\s+(?:IDH-wildtype\s+)?(?:glioblastoma\s+|GBM\s+|glioma\s+)?(?:patients|subjects|cases|participants)\b/i
  );
  if (patientMatch) {
    return Math.max(1, Number.parseInt(patientMatch[1], 10));
  }
  return 100;
}

function summarizeText(text, maxLength = 260) {
  const cleaned = stripHtml(text);
  if (!cleaned) {
    return "Automated observatory record harvested from biomedical metadata index.";
  }
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  const clipped = cleaned.slice(0, maxLength - 1);
  const lastSpace = clipped.lastIndexOf(" ");
  return `${(lastSpace > 120 ? clipped.slice(0, lastSpace) : clipped).trim()}…`;
}

/**
 * Normalizes a raw Europe PMC search result object into an Observatory publication entry.
 *
 * @param {object} rawPaper
 * @param {object} [options]
 * @returns {object}
 */
export function normalizeEuropePmcPaper(rawPaper, options = {}) {
  const title = stripHtml(rawPaper?.title || "Untitled Glioblastoma Radiogenomics Study").replace(
    /\.$/,
    ""
  );
  const abstractText = stripHtml(rawPaper?.abstractText || rawPaper?.summary || "");
  const combinedText = `${title} ${abstractText}`;

  const pmid = rawPaper?.pmid ? String(rawPaper.pmid).trim() : "";
  const doi = rawPaper?.doi ? String(rawPaper.doi).trim() : "";
  const pmcid = rawPaper?.pmcid ? String(rawPaper.pmcid).trim() : "";

  let identifier = "";
  let url = "";
  let idSuffix = "";

  if (pmid) {
    identifier = `PMID:${pmid}`;
    url = `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
    idSuffix = `pmid-${pmid}`;
  } else if (doi) {
    identifier = `DOI:${doi}`;
    url = `https://doi.org/${doi}`;
    idSuffix = `doi-${slugify(doi)}`;
  } else if (pmcid) {
    identifier = `PMCID:${pmcid}`;
    url = `https://europepmc.org/article/PMC/${pmcid.replace(/^PMC/i, "")}`;
    idSuffix = `pmc-${pmcid.toLowerCase()}`;
  } else {
    const fallbackId = String(rawPaper?.id || slugify(title));
    identifier = `EPMC:${fallbackId}`;
    url = "https://europepmc.org/";
    idSuffix = slugify(fallbackId);
  }

  const parsedYear = Number.parseInt(String(rawPaper?.pubYear || rawPaper?.year || ""), 10);
  const year = clampObservatoryYear(parsedYear);

  let validationTier = "Single-Center";
  if (/\bprospective(?:ly)?\b/i.test(combinedText)) {
    validationTier = "Prospective";
  } else if (
    /\b(?:multi-?cent(?:er|re)|multi-?institutional|external\s+validation|independent\s+external\s+cohort)\b/i.test(
      combinedText
    )
  ) {
    validationTier = "Multi-Center External";
  }

  const openCode = Boolean(
    rawPaper?.openCode ||
      /github\.com|gitlab\.com|zenodo\.org|bitbucket\.org|open[- ]source\s+code|code\s+is\s+(?:publicly\s+)?available/i.test(
        combinedText
      )
  );

  const sampleSize =
    typeof rawPaper?.sampleSize === "number" && rawPaper.sampleSize > 0
      ? rawPaper.sampleSize
      : inferSampleSize(combinedText);

  const biomarkers = extractTags(combinedText, BIOMARKER_PATTERNS, ["IDH1/2", "MGMT"]);
  const modalities = extractTags(combinedText, MODALITY_PATTERNS, ["T1c", "FLAIR"]);

  const audiences = ["researchers"];
  if (/\b(?:MRI|rCBV|ADC|FLAIR|imaging|radiolog|mismatch)\b/i.test(combinedText)) {
    audiences.push("radiologists");
  }
  if (
    validationTier !== "Single-Center" ||
    /\b(?:clinical|survival|pseudoprogression|temozolomide|biopsy|radiotherapy)\b/i.test(combinedText)
  ) {
    audiences.push("clinicians");
  }

  return {
    id: `pub-${idSuffix}`,
    type: "publication",
    title,
    identifier,
    year,
    stageId: options?.stageId || inferStageId(combinedText, false, options?.stageMap),
    biomarkers,
    modalities,
    validationTier,
    sampleSize,
    openCode,
    url,
    summary: summarizeText(abstractText || title),
    audiences,
  };
}

/**
 * Normalizes a ClinicalTrials.gov API v2 study object into an Observatory clinical-trial entry.
 *
 * @param {object} rawTrial
 * @param {object} [options]
 * @returns {object}
 */
export function normalizeClinicalTrial(rawTrial, options = {}) {
  const proto = rawTrial?.protocolSection ?? rawTrial ?? {};
  const idMod = proto.identificationModule ?? {};
  const statusMod = proto.statusModule ?? {};
  const designMod = proto.designModule ?? {};
  const descMod = proto.descriptionModule ?? {};

  const nctId = String(idMod.nctId || rawTrial?.nctId || rawTrial?.id || "NCT00000000")
    .trim()
    .toUpperCase();
  const title = stripHtml(
    idMod.briefTitle || idMod.officialTitle || rawTrial?.title || "Glioblastoma Imaging Biomarker Trial"
  );
  const summaryRaw = stripHtml(
    descMod.briefSummary || descMod.detailedDescription || rawTrial?.summary || title
  );
  const combinedText = `${title} ${summaryRaw}`;

  const dateStr =
    statusMod?.startDateStruct?.date ||
    statusMod?.studyFirstPostDateStruct?.date ||
    String(rawTrial?.year || "");
  const yearMatch = String(dateStr).match(/\b(\d{4})\b/);
  const year = clampObservatoryYear(yearMatch ? Number.parseInt(yearMatch[1], 10) : Number.NaN);

  const enrollmentCount = Number.parseInt(
    String(designMod?.enrollmentInfo?.count ?? rawTrial?.sampleSize ?? ""),
    10
  );
  const sampleSize =
    Number.isInteger(enrollmentCount) && enrollmentCount > 0
      ? enrollmentCount
      : inferSampleSize(combinedText);

  const isRetrospective = /\bretrospective\b/i.test(combinedText) && designMod?.studyType === "OBSERVATIONAL";
  const validationTier = isRetrospective ? "Multi-Center External" : "Prospective";

  const openCode = Boolean(
    rawTrial?.openCode || /github\.com|gitlab\.com|open[- ]source/i.test(combinedText)
  );

  const biomarkers = extractTags(combinedText, BIOMARKER_PATTERNS, ["IDH1/2", "MGMT"]);
  const modalities = extractTags(combinedText, MODALITY_PATTERNS, ["T1c", "FLAIR"]);

  const audiences = ["clinicians", "researchers", "community"];
  if (/\b(?:MRI|PET|rCBV|ADC|FLAIR|habitat|imaging)\b/i.test(combinedText)) {
    audiences.push("radiologists");
  }

  return {
    id: `trial-${nctId.toLowerCase()}`,
    type: "clinical-trial",
    title,
    identifier: nctId,
    year,
    stageId: options?.stageId || inferStageId(combinedText, true, options?.stageMap),
    biomarkers,
    modalities,
    validationTier,
    sampleSize,
    openCode,
    url: `https://clinicaltrials.gov/study/${nctId}`,
    summary: summarizeText(summaryRaw),
    audiences,
  };
}

function normalizeDedupeKey(entry) {
  const ident = String(entry?.identifier || "")
    .trim()
    .toLowerCase();
  if (ident) return `ident:${ident}`;
  const id = String(entry?.id || "")
    .trim()
    .toLowerCase();
  if (id) return `id:${id}`;
  return `title:${String(entry?.title || "").trim().toLowerCase()}`;
}

/**
 * Merges incoming normalized observatory records with curated existing entries without duplicates.
 * Existing curated entries take precedence on identifier collision.
 *
 * @param {Array<object>} existingEntries
 * @param {Array<object>} incomingEntries
 * @returns {Array<object>}
 */
export function mergeObservatoryEntries(existingEntries = [], incomingEntries = []) {
  const merged = [];
  const seenKeys = new Set();
  const seenTitles = new Set();

  for (const item of Array.isArray(existingEntries) ? existingEntries : []) {
    if (!item || typeof item !== "object") continue;
    const key = normalizeDedupeKey(item);
    const titleKey = String(item.title || "").trim().toLowerCase();
    seenKeys.add(key);
    if (titleKey) seenTitles.add(titleKey);
    merged.push({ ...item });
  }

  for (const item of Array.isArray(incomingEntries) ? incomingEntries : []) {
    if (!item || typeof item !== "object") continue;
    const key = normalizeDedupeKey(item);
    const titleKey = String(item.title || "").trim().toLowerCase();
    if (seenKeys.has(key) || (titleKey && seenTitles.has(titleKey))) {
      continue;
    }
    seenKeys.add(key);
    if (titleKey) seenTitles.add(titleKey);
    merged.push({ ...item });
  }

  merged.sort((a, b) => {
    const yearDiff = (Number(b.year) || 0) - (Number(a.year) || 0);
    if (yearDiff !== 0) return yearDiff;
    return String(a.id || "").localeCompare(String(b.id || ""));
  });

  return merged;
}

// Built-in offline sample API payloads for `--dry-run` validation and CI testing
export const SAMPLE_EUROPE_PMC_PAYLOAD = [
  {
    id: "38742110",
    pmid: "38742110",
    doi: "10.1093/neuonc/noae088",
    title:
      "Multi-institutional external validation of 3D multiparametric MRI habitat radiogenomics for EGFR amplification and MGMT methylation in IDH-wildtype glioblastoma.",
    pubYear: "2024",
    abstractText:
      "Across n = 512 patients from UPenn-GBM and UCSF-PDGM, DSC-MRI rCBV and DWI ADC rim features predicted EGFR amplification (external AUROC 0.81). Open-source weights at https://github.com/example/gbm-habitat-radgen.",
  },
  {
    id: "39104512",
    pmid: "39104512",
    doi: "10.1148/radiol.240311",
    title:
      "Prospective evaluation of perfusion-diffusion MRI radiomics to differentiate early pseudoprogression from true progression in MGMT-methylated glioblastoma.",
    pubYear: "2025",
    abstractText:
      "Prospective two-center cohort of 164 glioblastoma patients post-chemoradiation evaluated using T1c, FLAIR, DSC-MRI rCBV, and ADC.",
  },
];

export const SAMPLE_CLINICAL_TRIALS_PAYLOAD = [
  {
    protocolSection: {
      identificationModule: {
        nctId: "NCT05781204",
        briefTitle:
          "Prospective Multiparametric MRI Habitat-Guided Dose-Escalated Radiotherapy in Newly Diagnosed IDH-Wildtype Glioblastoma",
      },
      statusModule: {
        startDateStruct: { date: "2024-06-10" },
        overallStatus: "RECRUITING",
      },
      designModule: {
        studyType: "INTERVENTIONAL",
        enrollmentInfo: { count: 110, type: "ESTIMATED" },
      },
      descriptionModule: {
        briefSummary:
          "Phase II prospective trial utilizing DSC-MRI rCBV and DWI/ADC cellular tumor habitats to guide 72 Gy simultaneous integrated boost in MGMT-unmethylated glioblastoma.",
      },
    },
  },
];

function buildExistingStageMap(existingEntries) {
  // Align inferred stageIds with existing curated stageIds in data/observatory.json if present
  const validStages = new Set(
    (Array.isArray(existingEntries) ? existingEntries : [])
      .map((e) => e?.stageId)
      .filter(Boolean)
  );
  if (validStages.size === 0) {
    return null;
  }
  const pickStage = (preferred, regex) => {
    if (validStages.has(preferred)) return preferred;
    for (const s of validStages) {
      if (regex.test(s)) return s;
    }
    return [...validStages][0];
  };
  return {
    "stage-1": pickStage("stage-1", /stage-?1|preop|diag|molec/i),
    "stage-2": pickStage("stage-2", /stage-?2|surg|biops/i),
    "stage-3": pickStage("stage-3", /stage-?3|post-?op|cns5|prognos|residual/i),
    "stage-4": pickStage("stage-4", /stage-?4|rt|radio|dose|therap|systemic|tmz/i),
    "stage-5": pickStage("stage-5", /stage-?5|respons|prog|pseudo|rano/i),
    "stage-6": pickStage("stage-6", /stage-?6|trial|recur|longit|salvage/i),
  };
}

async function fetchLivePayloads() {
  const headers = {
    Accept: "application/json",
    "User-Agent": "GBM-Radiogenomics-Hub-Observatory/1.0",
  };

  const [epmcResp, ctResp] = await Promise.all([
    fetch(EUROPE_PMC_SEARCH_URL, { headers, signal: AbortSignal.timeout(20000) }),
    fetch(CLINICAL_TRIALS_V2_URL, { headers, signal: AbortSignal.timeout(20000) }),
  ]);

  if (!epmcResp.ok) {
    throw new Error(`Europe PMC API HTTP ${epmcResp.status}`);
  }
  if (!ctResp.ok) {
    throw new Error(`ClinicalTrials.gov API v2 HTTP ${ctResp.status}`);
  }

  const epmcJson = await epmcResp.json();
  const ctJson = await ctResp.json();

  return {
    papers: Array.isArray(epmcJson?.resultList?.result) ? epmcJson.resultList.result : [],
    trials: Array.isArray(ctJson?.studies) ? ctJson.studies : [],
  };
}

function parseCliArgs(argv) {
  const args = {
    live: false,
    dryRun: true,
    outPath: path.join(REPO_ROOT, "data", "observatory.json"),
    explicitOut: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--live") {
      args.live = true;
      args.dryRun = false;
    } else if (token === "--dry-run") {
      args.dryRun = true;
      args.live = false;
    } else if (token === "--out" && argv[i + 1]) {
      args.outPath = path.resolve(REPO_ROOT, argv[i + 1]);
      args.explicitOut = true;
      i += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const defaultObservatoryPath = path.join(REPO_ROOT, "data", "observatory.json");

  let existingEntries = [];
  const readSourcePath = fs.existsSync(args.outPath) ? args.outPath : defaultObservatoryPath;
  if (fs.existsSync(readSourcePath)) {
    try {
      const raw = fs.readFileSync(readSourcePath, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        existingEntries = parsed;
      }
    } catch {
      existingEntries = [];
    }
  }

  const stageMap = buildExistingStageMap(existingEntries);

  let rawPapers = SAMPLE_EUROPE_PMC_PAYLOAD;
  let rawTrials = SAMPLE_CLINICAL_TRIALS_PAYLOAD;

  if (args.live) {
    const liveData = await fetchLivePayloads();
    rawPapers = liveData.papers;
    rawTrials = liveData.trials;
  }

  const normalizedIncoming = [
    ...rawPapers.map((p) => normalizeEuropePmcPaper(p, { stageMap })),
    ...rawTrials.map((t) => normalizeClinicalTrial(t, { stageMap })),
  ];

  const merged = mergeObservatoryEntries(existingEntries, normalizedIncoming);
  const netAdded = merged.length - existingEntries.length;

  if (!args.dryRun) {
    fs.mkdirSync(path.dirname(args.outPath), { recursive: true });
    fs.writeFileSync(args.outPath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
  }

  const modeLabel = args.dryRun ? "DRY-RUN (offline sample payloads)" : "LIVE (Europe PMC + ClinicalTrials.gov v2)";
  console.log(`[Observatory Updater] Mode: ${modeLabel}`);
  console.log(
    `[Observatory Updater] Existing: ${existingEntries.length} | Harvested: ${normalizedIncoming.length} | Merged Total: ${merged.length} (+${netAdded} new)`
  );
  if (!args.dryRun) {
    console.log(`[Observatory Updater] Wrote updated dataset -> ${args.outPath}`);
  }
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  main().catch((err) => {
    console.error("[Observatory Updater] Fatal error:", err.message);
    process.exitCode = 1;
  });
}
