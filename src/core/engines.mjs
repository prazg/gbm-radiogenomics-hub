/**
 * GBM Radiogenomics Hub — Analytics, Harmonization, & Biophysics Simulation Engines
 *
 * Pure standard ES Module compatible with both browsers (GitHub Pages) and Node.js >= 20.
 * Zero Node-only built-ins and zero external runtime dependencies.
 */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value, decimals = 3) {
  const factor = 10 ** decimals;
  return Number((Math.round((value + Number.EPSILON) * factor) / factor).toFixed(decimals));
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * 1. Filters content items by target audience persona.
 * Returns all items when `!audienceId || audienceId === "all"`.
 *
 * @param {Array<object>} items
 * @param {string} [audienceId]
 * @returns {Array<object>}
 */
export function filterContentByAudience(items, audienceId) {
  if (!Array.isArray(items)) {
    return [];
  }
  if (!audienceId || audienceId === "all") {
    return [...items];
  }
  return items.filter(
    (item) => Array.isArray(item?.audiences) && item.audiences.includes(audienceId)
  );
}

/**
 * 2. Multi-Cohort Harmonizer query engine across public GBM repositories (TCIA, GDC, Ivy-GAP, GLASS).
 *
 * @param {Array<object>} cohorts
 * @param {object} [criteria]
 * @returns {{ matchedCohorts: Array<object>, totalSubjects: number, modalityCoverage: object }}
 */
export function queryCohorts(cohorts, criteria = {}) {
  const {
    requiredMri = [],
    requiredOmics = [],
    longitudinalOnly = false,
    requireRtDose = false,
    requireWsi = false,
    audience = "all",
  } = criteria ?? {};

  const normalizedReqMri = (Array.isArray(requiredMri) ? requiredMri : [])
    .map((m) => String(m).trim())
    .filter(Boolean);
  const normalizedReqOmics = (Array.isArray(requiredOmics) ? requiredOmics : [])
    .map((o) => String(o).trim())
    .filter(Boolean);

  const audienceFiltered = filterContentByAudience(cohorts, audience);

  const matchedCohorts = audienceFiltered.filter((cohort) => {
    if (!cohort || typeof cohort !== "object") {
      return false;
    }
    if (longitudinalOnly && !cohort.longitudinal) {
      return false;
    }
    if (requireRtDose && !cohort.hasRtDose) {
      return false;
    }
    if (requireWsi && !cohort.hasWsi) {
      return false;
    }

    const cohortMriLower = (Array.isArray(cohort.mriModalities) ? cohort.mriModalities : []).map(
      (m) => String(m).trim().toLowerCase()
    );
    const hasAllMri = normalizedReqMri.every((req) =>
      cohortMriLower.includes(req.toLowerCase())
    );
    if (!hasAllMri) {
      return false;
    }

    const cohortOmicsLower = (
      Array.isArray(cohort.omicsModalities) ? cohort.omicsModalities : []
    ).map((o) => String(o).trim().toLowerCase());
    const hasAllOmics = normalizedReqOmics.every((req) =>
      cohortOmicsLower.includes(req.toLowerCase())
    );
    if (!hasAllOmics) {
      return false;
    }

    return true;
  });

  const totalSubjects = matchedCohorts.reduce(
    (sum, cohort) => sum + (Number(cohort.subjects) || 0),
    0
  );

  const mriCounts = {};
  const omicsCounts = {};
  let rtDoseCohorts = 0;
  let rtDoseSubjects = 0;
  let wsiCohorts = 0;
  let wsiSubjects = 0;
  let longitudinalCohorts = 0;
  let longitudinalSubjects = 0;

  for (const cohort of matchedCohorts) {
    const subj = Number(cohort.subjects) || 0;

    if (cohort.hasRtDose) {
      rtDoseCohorts += 1;
      rtDoseSubjects += subj;
    }
    if (cohort.hasWsi) {
      wsiCohorts += 1;
      wsiSubjects += subj;
    }
    if (cohort.longitudinal) {
      longitudinalCohorts += 1;
      longitudinalSubjects += subj;
    }

    const seenMri = new Set();
    for (const mod of Array.isArray(cohort.mriModalities) ? cohort.mriModalities : []) {
      const label = String(mod).trim();
      if (!label || seenMri.has(label)) continue;
      seenMri.add(label);
      if (!mriCounts[label]) {
        mriCounts[label] = { cohorts: 0, subjects: 0, percentage: 0 };
      }
      mriCounts[label].cohorts += 1;
      mriCounts[label].subjects += subj;
    }

    const seenOmics = new Set();
    for (const mod of Array.isArray(cohort.omicsModalities) ? cohort.omicsModalities : []) {
      const label = String(mod).trim();
      if (!label || seenOmics.has(label)) continue;
      seenOmics.add(label);
      if (!omicsCounts[label]) {
        omicsCounts[label] = { cohorts: 0, subjects: 0, percentage: 0 };
      }
      omicsCounts[label].cohorts += 1;
      omicsCounts[label].subjects += subj;
    }
  }

  const pct = (subjects) => (totalSubjects > 0 ? roundTo((subjects / totalSubjects) * 100, 1) : 0);

  for (const entry of Object.values(mriCounts)) {
    entry.percentage = pct(entry.subjects);
  }
  for (const entry of Object.values(omicsCounts)) {
    entry.percentage = pct(entry.subjects);
  }

  const modalityCoverage = {
    mri: mriCounts,
    omics: omicsCounts,
    rtDose: {
      cohorts: rtDoseCohorts,
      subjects: rtDoseSubjects,
      percentage: pct(rtDoseSubjects),
    },
    wsi: {
      cohorts: wsiCohorts,
      subjects: wsiSubjects,
      percentage: pct(wsiSubjects),
    },
    longitudinal: {
      cohorts: longitudinalCohorts,
      subjects: longitudinalSubjects,
      percentage: pct(longitudinalSubjects),
    },
  };

  return {
    matchedCohorts,
    totalSubjects,
    modalityCoverage,
  };
}

/**
 * 3. Generates downloadable JSON manifest, CSV summary table, and executable Python
 * TCIA NBIA v4 + NCI GDC download script tailored to matched cohorts and requested modalities.
 *
 * @param {Array<object>} matchedCohorts
 * @param {object} [criteria]
 * @returns {{ jsonManifest: object, csvText: string, pythonScript: string }}
 */
export function generateCohortManifest(matchedCohorts, criteria = {}) {
  const safeCohorts = Array.isArray(matchedCohorts) ? matchedCohorts : [];
  const normalizedCriteria = {
    requiredMri: Array.isArray(criteria?.requiredMri) ? [...criteria.requiredMri] : [],
    requiredOmics: Array.isArray(criteria?.requiredOmics) ? [...criteria.requiredOmics] : [],
    longitudinalOnly: Boolean(criteria?.longitudinalOnly),
    requireRtDose: Boolean(criteria?.requireRtDose),
    requireWsi: Boolean(criteria?.requireWsi),
    audience: criteria?.audience || "all",
  };

  const totalSubjects = safeCohorts.reduce((acc, c) => acc + (Number(c?.subjects) || 0), 0);
  const repositories = [
    ...new Set(safeCohorts.map((c) => c?.repository).filter(Boolean)),
  ];

  const cohortRecords = safeCohorts.map((c) => ({
    id: c.id,
    name: c.name,
    repository: c.repository,
    collectionId: c.collectionId,
    subjects: Number(c.subjects) || 0,
    longitudinal: Boolean(c.longitudinal),
    mriModalities: Array.isArray(c.mriModalities) ? [...c.mriModalities] : [],
    omicsModalities: Array.isArray(c.omicsModalities) ? [...c.omicsModalities] : [],
    hasRtDose: Boolean(c.hasRtDose),
    hasWsi: Boolean(c.hasWsi),
    accessType: c.accessType || "Open",
    url: c.url || "",
  }));

  const jsonManifest = {
    schemaVersion: "1.0.0",
    generatedBy: "GBM Radiogenomics Hub — Multi-Cohort Harmonizer",
    generatedAt: criteria?.generatedAt || new Date().toISOString(),
    criteria: normalizedCriteria,
    summary: {
      cohortCount: cohortRecords.length,
      totalSubjects,
      repositories,
    },
    cohorts: cohortRecords,
  };

  const csvColumns = [
    "id",
    "name",
    "repository",
    "collectionId",
    "subjects",
    "longitudinal",
    "hasRtDose",
    "hasWsi",
    "accessType",
    "mriModalities",
    "omicsModalities",
    "url",
  ];

  const csvRows = [csvColumns.join(",")];
  for (const row of cohortRecords) {
    const cells = [
      row.id,
      row.name,
      row.repository,
      row.collectionId,
      row.subjects,
      row.longitudinal,
      row.hasRtDose,
      row.hasWsi,
      row.accessType,
      row.mriModalities.join("; "),
      row.omicsModalities.join("; "),
      row.url,
    ].map(escapeCsvCell);
    csvRows.push(cells.join(","));
  }
  const csvText = csvRows.join("\n");

  const collectionIds = cohortRecords.map((c) => c.collectionId).filter(Boolean);
  const gdcProjects = [
    ...new Set(
      cohortRecords
        .map((c) => {
          const cid = String(c.collectionId || "").trim();
          const repo = String(c.repository || "").trim();
          if (!cid || /glass/i.test(cid)) {
            return null;
          }
          if (/^tcga-gbm$/i.test(cid)) {
            return "TCGA-GBM";
          }
          if (/^cptac/i.test(cid)) {
            return "CPTAC-3";
          }
          if (/\bgdc\b/i.test(repo) && /^(?:TCGA|CPTAC|TARGET|CGCI)-/i.test(cid)) {
            return cid;
          }
          return null;
        })
        .filter(Boolean)
    ),
  ];

  const pythonScript = `#!/usr/bin/env python3
"""
Auto-generated GBM Radiogenomics Multi-Cohort Retriever
Generated by GBM Radiogenomics Hub — Multi-Cohort Harmonizer

Matched Collections: ${collectionIds.length ? collectionIds.join(", ") : "None"}
Requested MRI Modalities: ${normalizedCriteria.requiredMri.length ? normalizedCriteria.requiredMri.join(", ") : "All available"}
Requested Omics Layers: ${normalizedCriteria.requiredOmics.length ? normalizedCriteria.requiredOmics.join(", ") : "All available"}
Total Harmonized Subjects: ${totalSubjects}
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import urllib.parse
import urllib.request
from typing import Any, Dict, List

TCIA_NBIA_BASE = "https://services.cancerimagingarchive.net/nbia-api/services/v4"
GDC_FILES_ENDPOINT = "https://api.gdc.cancer.gov/files"
GDC_DATA_ENDPOINT = "https://api.gdc.cancer.gov/data"

COLLECTION_IDS: List[str] = ${JSON.stringify(collectionIds)}
GDC_PROJECT_IDS: List[str] = ${JSON.stringify(gdcProjects)}
REQUESTED_MRI_MODALITIES: List[str] = ${JSON.stringify(normalizedCriteria.requiredMri)}
REQUESTED_OMICS_LAYERS: List[str] = ${JSON.stringify(normalizedCriteria.requiredOmics)}
REQUIRE_RT_DOSE: bool = ${normalizedCriteria.requireRtDose ? "True" : "False"}


def query_tcia_series(collection_id: str, modality: str = "MR") -> List[Dict[str, Any]]:
    """Query public TCIA NBIA v4 REST API for series metadata in a collection."""
    params = urllib.parse.urlencode({"Collection": collection_id, "Modality": modality})
    url = f"{TCIA_NBIA_BASE}/getSeries?{params}"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = resp.read().decode("utf-8")
        return json.loads(payload) if payload.strip() else []


def download_tcia_series_zip(series_uid: str, destination: pathlib.Path) -> str:
    """Download a DICOM series ZIP from TCIA NBIA v4 and return its SHA-256 digest."""
    params = urllib.parse.urlencode({"SeriesInstanceUID": series_uid})
    url = f"{TCIA_NBIA_BASE}/getImage?{params}"
    destination.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    with urllib.request.urlopen(url, timeout=120) as resp, destination.open("wb") as handle:
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            handle.write(chunk)
            digest.update(chunk)
    return digest.hexdigest()


def query_gdc_omics_files(project_id: str, size: int = 50) -> List[Dict[str, Any]]:
    """Query NCI GDC /files REST endpoint for open-access omics files linked to a project."""
    filters = {
        "op": "and",
        "content": [
            {"op": "in", "content": {"field": "cases.project.project_id", "value": [project_id]}},
            {"op": "=", "content": {"field": "access", "value": "open"}},
        ],
    }
    params = urllib.parse.urlencode(
        {
            "filters": json.dumps(filters),
            "fields": "file_id,file_name,data_category,data_type,md5sum,file_size",
            "format": "JSON",
            "size": str(size),
        }
    )
    url = f"{GDC_FILES_ENDPOINT}?{params}"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        body = json.loads(resp.read().decode("utf-8"))
        return body.get("data", {}).get("hits", [])


def main() -> None:
    parser = argparse.ArgumentParser(description="Download harmonized TCIA & GDC GBM cohorts.")
    parser.add_argument("--out-dir", type=pathlib.Path, default=pathlib.Path("./raw_data"))
    parser.add_argument("--max-series", type=int, default=5, help="Max TCIA series per collection")
    parser.add_argument("--dry-run", action="store_true", help="Print retrieval plan without downloading bytes")
    args = parser.parse_args()

    print(f"Collections: {COLLECTION_IDS}")
    print(f"Requested MRI: {REQUESTED_MRI_MODALITIES} | Requested Omics: {REQUESTED_OMICS_LAYERS}")

    if args.dry_run:
        print("[DRY-RUN] Ready to query TCIA NBIA v4 and NCI GDC endpoints.")
        return

    args.out_dir.mkdir(parents=True, exist_ok=True)
    for collection in COLLECTION_IDS:
        series_list = query_tcia_series(collection, modality="MR")
        print(f"[TCIA] {collection}: discovered {len(series_list)} MR series")
        for item in series_list[: args.max_series]:
            uid = item.get("SeriesInstanceUID")
            if not uid:
                continue
            target = args.out_dir / "tcia" / collection / f"{uid}.zip"
            sha256_hex = download_tcia_series_zip(uid, target)
            print(f"  -> saved {target} (sha256={sha256_hex[:12]}...)")

    for project_id in GDC_PROJECT_IDS:
        hits = query_gdc_omics_files(project_id)
        manifest_path = args.out_dir / "gdc" / f"{project_id}_gdc_files.json"
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        manifest_path.write_text(json.dumps(hits, indent=2), encoding="utf-8")
        print(f"[GDC] {project_id}: indexed {len(hits)} open-access molecular files -> {manifest_path}")


if __name__ == "__main__":
    main()
`;

  return {
    jsonManifest,
    csvText,
    pythonScript,
  };
}

function hasValidExternalCohort(entry) {
  const extScore = entry?.externalScore;
  if (typeof extScore !== "number" || !Number.isFinite(extScore) || extScore <= 0) {
    return false;
  }
  const cohortName = String(entry?.externalTestCohort ?? "").trim();
  if (!cohortName) {
    return false;
  }
  return !/^(none\b|n\/a\b|internal\b|null\b|-+$)/i.test(cohortName);
}

/**
 * 4. Ranks and filters GBM Radiogenomics benchmark leaderboard models, computing generalization gaps.
 *
 * @param {Array<object>} entries
 * @param {object} [options]
 * @returns {Array<object>}
 */
export function rankBenchmarks(entries, options = {}) {
  const {
    task = "all",
    sortBy = "externalScore",
    externalOnly = false,
    leakageFreeOnly = false,
    audience = "all",
  } = options ?? {};

  const audienceFiltered = filterContentByAudience(entries, audience);

  const enriched = audienceFiltered
    .filter((entry) => {
      if (!entry || typeof entry !== "object") {
        return false;
      }
      if (task && task !== "all") {
        if (String(entry.task || "").toLowerCase() !== String(task).toLowerCase()) {
          return false;
        }
      }
      if (externalOnly && !hasValidExternalCohort(entry)) {
        return false;
      }
      if (leakageFreeOnly && !entry.leakageFree) {
        return false;
      }
      return true;
    })
    .map((entry) => {
      const hasExternal =
        typeof entry.externalScore === "number" && Number.isFinite(entry.externalScore);
      const hasInternal =
        typeof entry.internalScore === "number" && Number.isFinite(entry.internalScore);
      const generalizationGap =
        hasInternal && hasExternal
          ? Number((entry.internalScore - entry.externalScore).toFixed(3))
          : null;

      return {
        ...entry,
        isExternallyValidated: hasValidExternalCohort(entry),
        generalizationGap,
      };
    });

  enriched.sort((a, b) => {
    if (sortBy === "generalizationGap") {
      const gapA = a.generalizationGap === null ? Number.POSITIVE_INFINITY : a.generalizationGap;
      const gapB = b.generalizationGap === null ? Number.POSITIVE_INFINITY : b.generalizationGap;
      if (gapA !== gapB) return gapA - gapB;
    } else if (sortBy === "calibrationEce") {
      const eceA =
        typeof a.calibrationEce === "number" && Number.isFinite(a.calibrationEce)
          ? a.calibrationEce
          : Number.POSITIVE_INFINITY;
      const eceB =
        typeof b.calibrationEce === "number" && Number.isFinite(b.calibrationEce)
          ? b.calibrationEce
          : Number.POSITIVE_INFINITY;
      if (eceA !== eceB) return eceA - eceB;
    } else {
      // Default: externalScore descending
      const extA =
        typeof a.externalScore === "number" && Number.isFinite(a.externalScore)
          ? a.externalScore
          : Number.NEGATIVE_INFINITY;
      const extB =
        typeof b.externalScore === "number" && Number.isFinite(b.externalScore)
          ? b.externalScore
          : Number.NEGATIVE_INFINITY;
      if (extB !== extA) return extB - extA;
    }

    // Secondary tie-breaker: higher externalScore, then higher internalScore, then id
    const extTieA = typeof a.externalScore === "number" ? a.externalScore : -1;
    const extTieB = typeof b.externalScore === "number" ? b.externalScore : -1;
    if (extTieB !== extTieA) return extTieB - extTieA;

    const intTieA = typeof a.internalScore === "number" ? a.internalScore : -1;
    const intTieB = typeof b.internalScore === "number" ? b.internalScore : -1;
    if (intTieB !== intTieA) return intTieB - intTieA;

    return String(a.id || "").localeCompare(String(b.id || ""));
  });

  return enriched.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));
}

/**
 * 5. Computes Linear-Quadratic biologically effective dose (BED10, alpha/beta = 10 Gy)
 * and microenvironment-adjusted tumor control across spatial GBM habitats.
 *
 * @param {Array<object>} habitats
 * @param {object} [options]
 * @returns {{ zones: Array<object>, selectedZone: object | null, regimen: object }}
 */
export function computeSpatialDoseProfile(habitats, options = {}) {
  const safeHabitats = Array.isArray(habitats) ? habitats : [];
  const boostGy = Number.isFinite(Number(options?.boostGy)) ? Number(options.boostGy) : 60;
  const standardGy = Number.isFinite(Number(options?.standardGy)) ? Number(options.standardGy) : 46;
  const fractions = Math.max(
    1,
    Number.isFinite(Number(options?.fractions)) ? Math.round(Number(options.fractions)) : 30
  );
  const selectedZoneId = options?.selectedZoneId;

  const zones = safeHabitats.map((habitat) => {
    const resistance = clamp(Number(habitat?.radioresistanceFactor) || 1.0, 0.5, 3.0);
    const baseDose = Number(habitat?.baseDoseGy) || 0;
    const isBoostTarget = resistance >= 1.2 || baseDose >= 54;
    const prescribedDoseGy = isBoostTarget ? boostGy : standardGy;
    const dosePerFractionGy = roundTo(prescribedDoseGy / fractions, 3);

    // Linear-Quadratic BED10 = D * (1 + (d / (alpha/beta))), alpha/beta = 10 Gy for GBM
    const bed10 = Number((prescribedDoseGy * (1 + prescribedDoseGy / fractions / 10)).toFixed(2));
    const eqd2Gy = Number((bed10 / 1.2).toFixed(2));

    // Microenvironment-adjusted effective biological dose accounting for hypoxia/repair resistance
    const hypoxiaPenalty = clamp((Number(habitat?.pathways?.hypoxia) || 0) * 0.015, -0.04, 0.05);
    const effectiveResistance = resistance * (1 + hypoxiaPenalty);
    const effectiveBed10 = Number((bed10 / effectiveResistance).toFixed(2));

    // Logistic local tumor control index in [0, 1] calibrated around 58 Gy10 effective dose
    const rawControl = 1 / (1 + Math.exp(-(effectiveBed10 - 56) / 15));
    const effectiveControlScore = roundTo(clamp(rawControl, 0.01, 0.99), 3);
    const effectiveControlPct = roundTo(effectiveControlScore * 100, 1);

    return {
      ...habitat,
      isBoostTarget,
      targetVolumeTier: isBoostTarget ? "GTV/CTV High-Dose Boost" : "CTV Peritumoral Infiltrative",
      prescribedDoseGy,
      dosePerFractionGy,
      fractions,
      bed10,
      eqd2Gy,
      effectiveBed10,
      effectiveControlScore,
      effectiveControlIndex: effectiveControlScore,
      effectiveControlPct,
    };
  });

  const selectedZone =
    zones.find((z) => z.id === selectedZoneId) ?? (zones.length > 0 ? zones[0] : null);

  const meanBed10 =
    zones.length > 0
      ? Number((zones.reduce((s, z) => s + z.bed10, 0) / zones.length).toFixed(2))
      : 0;
  const meanControlScore =
    zones.length > 0
      ? roundTo(zones.reduce((s, z) => s + z.effectiveControlScore, 0) / zones.length, 3)
      : 0;
  const minControlScore =
    zones.length > 0 ? Math.min(...zones.map((z) => z.effectiveControlScore)) : 0;

  const result = {
    zones,
    selectedZone,
    regimen: {
      boostGy,
      standardGy,
      fractions,
      meanBed10,
      meanControlScore,
      minControlScore,
    },
  };

  Object.defineProperty(result, "habitats", {
    value: zones,
    enumerable: false,
  });

  return result;
}

const CASE_BASELINES = {
  "gbm-idhwt-mgmt-meth": {
    mgmt: 0.81,
    egfr: 0.78,
    pseudoprogression: 0.68,
    rcbvImpact: 0.245,
    rcbvSlopeImpact: 0.138,
    adcImpact: 0.192,
    glcmImpact: 0.164,
    volRatioImpact: 0.118,
    mismatchImpact: -0.084,
  },
  "gbm-idhwt-mesenchymal-svz": {
    mgmt: 0.24,
    egfr: 0.64,
    pseudoprogression: 0.26,
    rcbvImpact: 0.262,
    rcbvSlopeImpact: 0.175,
    adcImpact: -0.158,
    glcmImpact: 0.211,
    volRatioImpact: 0.186,
    mismatchImpact: -0.062,
  },
  "astro-g4-idhmut-mismatch": {
    mgmt: 0.88,
    egfr: 0.14,
    pseudoprogression: 0.62,
    rcbvImpact: -0.168,
    rcbvSlopeImpact: -0.095,
    adcImpact: 0.174,
    glcmImpact: -0.122,
    volRatioImpact: 0.131,
    mismatchImpact: 0.294,
  },
};

/**
 * 6. Deterministic radiogenomic preprocessing & modality-ablation sensitivity simulator.
 * Models IBSI feature reproducibility (ICC), prediction drift, 95% CI width, and SHAP attributions.
 *
 * @param {object} [params]
 * @returns {{
 *   iccStability: number,
 *   confidenceIntervalWidth: number,
 *   predictions: { mgmtMethylatedProb: number, egfrAmplifiedProb: number, pseudoprogressionProb: number },
 *   shapFeatures: Array<{ feature: string, modality: string, impact: number, stability: number }>,
 *   warnings: string[]
 * }}
 */
export function simulateRadiogenomicSensitivity(params = {}) {
  const {
    caseId = "gbm-idhwt-mgmt-meth",
    skullStripMarginMm = 0,
    biasFieldCorrection = true,
    normalization = "zscore",
    voxelSpacingMm = 1,
    maskDeltaMm = 0,
    includePerfusion = true,
    includeDiffusion = true,
  } = params ?? {};

  const base = CASE_BASELINES[caseId] ?? CASE_BASELINES["gbm-idhwt-mgmt-meth"];
  const normMode = String(normalization || "zscore").toLowerCase();
  const spacing = clamp(Number(voxelSpacingMm) || 1, 0.5, 6);
  const maskDelta = clamp(Number(maskDeltaMm) || 0, -6, 6);
  const skullMargin = clamp(Number(skullStripMarginMm) || 0, -10, 10);

  const warnings = [];

  // 1. ICC feature reproducibility model
  let normBaseIcc = 0.90;
  if (normMode === "whitestripe") {
    normBaseIcc = 0.935;
  } else if (normMode === "zscore") {
    normBaseIcc = 0.905;
  } else {
    normBaseIcc = 0.64;
    warnings.push(
      "Intensity normalization disabled ('none'): arbitrary scanner grayscale units severely degrade cross-site GLCM/first-order ICC (<0.70)."
    );
  }

  let icc = normBaseIcc;

  if (!biasFieldCorrection) {
    icc -= 0.085;
    warnings.push(
      "N4ITK B1 bias-field correction disabled: low-frequency coil inhomogeneity skews hemispheric white-matter normalization and rim texture."
    );
  }

  if (spacing > 1) {
    icc -= 0.075 * (spacing - 1);
  } else if (spacing < 1) {
    icc -= 0.015 * (1 - spacing);
  }
  if (spacing >= 2.5) {
    warnings.push(
      `Coarse voxel spacing (${spacing} mm): partial-volume averaging blurs thin enhancing rim and degrades 3D texture stability.`
    );
  }

  const absMask = Math.abs(maskDelta);
  icc -= 0.048 * absMask;
  if (maskDelta >= 1.5) {
    warnings.push(
      `Segmentation mask dilation (+${maskDelta} mm) spills enhancing-rim ROI into peritumoral FLAIR edema, diluting rCBV hotspots and shifting MGMT/EGFR probabilities.`
    );
  } else if (maskDelta <= -1.5) {
    warnings.push(
      `Segmentation mask erosion (${maskDelta} mm) collapses viable enhancing-rim ROI into central acellular necrosis, destabilizing rim radiomic features and shifting MGMT/EGFR estimates.`
    );
  }

  const absSkull = Math.abs(skullMargin);
  icc -= 0.022 * absSkull;
  if (skullMargin <= -2) {
    warnings.push(
      `Over-aggressive skull-stripping (${skullMargin} mm) risks clipping superficial cortical tumor and leptomeningeal FLAIR signal.`
    );
  } else if (skullMargin >= 3) {
    warnings.push(
      `Loose skull-strip margin (+${skullMargin} mm) leaves residual calvarial/dural voxels that distort whole-brain Z-score statistics.`
    );
  }

  const iccStability = roundTo(clamp(icc, 0.18, 0.98), 3);

  // 2. Epistemic + preprocessing 95% confidence interval width
  let ciWidth = 0.105 + (1 - iccStability) * 0.46;
  if (!includePerfusion) {
    ciWidth += 0.09;
    warnings.push(
      "DSC-MRI perfusion (rCBV) excluded: microvascular proliferation signal lost, widening 95% confidence intervals for EGFR amplification and pseudoprogression."
    );
  }
  if (!includeDiffusion) {
    ciWidth += 0.065;
    warnings.push(
      "DWI/ADC diffusion excluded: cellularity constraint absent, widening MGMT and cellular-tumor uncertainty."
    );
  }
  const confidenceIntervalWidth = roundTo(clamp(ciWidth, 0.06, 0.78), 3);

  // 3. Deterministic probability shifts under preprocessing & modality perturbations
  let mgmt = base.mgmt;
  let egfr = base.egfr;
  let psPD = base.pseudoprogression;

  // Mask boundary perturbation effect:
  // Dilation (>0) mixes high-ADC, low-rCBV vasogenic edema into enhancing rim -> inflates apparent MGMT/psPD, suppresses EGFR
  // Erosion (<0) mixes central necrotic hypointensity into rim -> depresses both MGMT and EGFR rim signatures
  if (maskDelta > 0) {
    mgmt += 0.026 * maskDelta;
    egfr -= 0.036 * maskDelta;
    psPD += 0.024 * maskDelta;
  } else if (maskDelta < 0) {
    mgmt += 0.021 * maskDelta;
    egfr += 0.025 * maskDelta;
    psPD += 0.018 * maskDelta;
  }

  // Intensity drift when unnormalized or lacking bias correction
  if (normMode === "none") {
    mgmt = mgmt * 0.84 + 0.5 * 0.16 - 0.035;
    egfr = egfr * 0.85 + 0.5 * 0.15 + 0.028;
    psPD = psPD * 0.82 + 0.5 * 0.18;
  } else if (normMode === "zscore" && skullMargin >= 2) {
    // Residual skull hyperintensity shifts Z-score denominator
    mgmt -= 0.008 * skullMargin;
    egfr -= 0.006 * skullMargin;
  }

  if (!biasFieldCorrection) {
    mgmt -= 0.028;
    egfr += 0.022;
    psPD -= 0.025;
  }

  // Partial volume effect at coarser voxel spacing pulls predictions toward 0.5 prior
  if (spacing > 1) {
    const pvShrink = clamp(0.045 * (spacing - 1), 0, 0.25);
    mgmt = mgmt * (1 - pvShrink) + 0.5 * pvShrink;
    egfr = egfr * (1 - pvShrink) + 0.5 * pvShrink;
    psPD = psPD * (1 - pvShrink) + 0.5 * pvShrink;
  }

  // Modality ablation attenuation toward uninformative 0.5 baseline
  if (!includePerfusion) {
    egfr = egfr * 0.72 + 0.5 * 0.28;
    psPD = psPD * 0.68 + 0.5 * 0.32;
    mgmt = mgmt * 0.92 + 0.5 * 0.08;
  }
  if (!includeDiffusion) {
    mgmt = mgmt * 0.78 + 0.5 * 0.22;
    psPD = psPD * 0.82 + 0.5 * 0.18;
    egfr = egfr * 0.93 + 0.5 * 0.07;
  }

  const predictions = {
    mgmtMethylatedProb: roundTo(clamp(mgmt, 0.02, 0.98), 3),
    egfrAmplifiedProb: roundTo(clamp(egfr, 0.02, 0.98), 3),
    pseudoprogressionProb: roundTo(clamp(psPD, 0.02, 0.98), 3),
  };

  // 4. Modality-aware SHAP feature attributions and per-feature ICC stability
  const textureStability = roundTo(
    clamp(iccStability - (spacing > 1 ? 0.04 * (spacing - 1) : 0) - 0.02 * absMask, 0.15, 0.98),
    3
  );
  const shapeStability = roundTo(
    clamp(0.95 - 0.055 * absMask - 0.02 * absSkull - 0.015 * Math.max(0, spacing - 1), 0.25, 0.99),
    3
  );
  const physioStability = roundTo(
    clamp(0.92 - 0.045 * absMask - (biasFieldCorrection ? 0 : 0.03) - 0.025 * Math.max(0, spacing - 1), 0.22, 0.98),
    3
  );

  const rawShap = [];

  if (includePerfusion) {
    rawShap.push(
      {
        feature: "Enhancing Rim rCBV_95th_Percentile",
        modality: "DSC-MRI (rCBV)",
        impact: roundTo(base.rcbvImpact * (1 - 0.04 * absMask), 3),
        stability: physioStability,
      },
      {
        feature: "Peritumoral rCBV Spatial Gradient",
        modality: "DSC-MRI (rCBV)",
        impact: roundTo(base.rcbvSlopeImpact * (1 - 0.05 * absMask), 3),
        stability: roundTo(clamp(physioStability - 0.03, 0.18, 0.97), 3),
      }
    );
  }

  if (includeDiffusion) {
    rawShap.push({
      feature: "Cellular Tumor ADC_10th_Percentile",
      modality: "DWI (ADC)",
      impact: roundTo(base.adcImpact * (1 - 0.035 * absMask), 3),
      stability: physioStability,
    });
  }

  rawShap.push(
    {
      feature: "Enhancing Rim 3D GLCM Joint Entropy",
      modality: "T1c",
      impact: roundTo(base.glcmImpact * (normMode === "none" ? 0.72 : 1), 3),
      stability: textureStability,
    },
    {
      feature: "Edema-to-Enhancing-Core Volume Ratio",
      modality: "FLAIR / T1c",
      impact: roundTo(base.volRatioImpact, 3),
      stability: shapeStability,
    },
    {
      feature: "T2-FLAIR Mismatch Core Suppression Index",
      modality: "T2 / FLAIR",
      impact: roundTo(base.mismatchImpact * (biasFieldCorrection ? 1 : 0.78), 3),
      stability: roundTo(clamp((iccStability + shapeStability) / 2, 0.2, 0.98), 3),
    }
  );

  rawShap.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));

  return {
    iccStability,
    confidenceIntervalWidth,
    predictions,
    shapFeatures: rawShap,
    warnings,
  };
}

const VALIDATION_TIER_RANK = {
  Prospective: 3,
  "Multi-Center External": 2,
  "Single-Center": 1,
};

/**
 * 7. Living Literature & Clinical Trial Observatory filter and summary statistics engine.
 *
 * @param {Array<object>} entries
 * @param {object} [filters]
 * @returns {{
 *   items: Array<object>,
 *   stats: {
 *     total: number,
 *     prospectiveCount: number,
 *     externalValidatedCount: number,
 *     openCodeCount: number,
 *     trialCount: number
 *   }
 * }}
 */
export function filterObservatory(entries, filters = {}) {
  const {
    audience = "all",
    stageId = "all",
    biomarker = "all",
    validationTier = "all",
    openCodeOnly = false,
    query = "",
  } = filters ?? {};

  const normalizedQuery = String(query ?? "").trim().toLowerCase();
  const targetBiomarker = String(biomarker ?? "all").trim().toLowerCase();
  const targetStage = String(stageId ?? "all").trim();
  const targetTier = String(validationTier ?? "all").trim().toLowerCase();

  const audienceFiltered = filterContentByAudience(entries, audience);

  const items = audienceFiltered
    .filter((entry) => {
      if (!entry || typeof entry !== "object") {
        return false;
      }
      if (targetStage && targetStage !== "all" && entry.stageId !== targetStage) {
        return false;
      }
      if (targetTier && targetTier !== "all") {
        if (String(entry.validationTier || "").toLowerCase() !== targetTier) {
          return false;
        }
      }
      if (openCodeOnly && !entry.openCode) {
        return false;
      }
      if (targetBiomarker && targetBiomarker !== "all") {
        const markers = Array.isArray(entry.biomarkers) ? entry.biomarkers : [];
        const hasMarker = markers.some((m) => {
          const lower = String(m).toLowerCase();
          return lower === targetBiomarker || lower.includes(targetBiomarker);
        });
        if (!hasMarker) {
          return false;
        }
      }
      if (normalizedQuery) {
        const searchable = [
          entry.title || "",
          entry.summary || "",
          entry.identifier || "",
          ...(Array.isArray(entry.biomarkers) ? entry.biomarkers : []),
        ]
          .join(" ")
          .toLowerCase();
        if (!searchable.includes(normalizedQuery)) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      const yearDiff = (Number(b.year) || 0) - (Number(a.year) || 0);
      if (yearDiff !== 0) return yearDiff;

      const tierDiff =
        (VALIDATION_TIER_RANK[b.validationTier] || 0) -
        (VALIDATION_TIER_RANK[a.validationTier] || 0);
      if (tierDiff !== 0) return tierDiff;

      const sizeDiff = (Number(b.sampleSize) || 0) - (Number(a.sampleSize) || 0);
      if (sizeDiff !== 0) return sizeDiff;

      return String(a.id || "").localeCompare(String(b.id || ""));
    });

  const stats = {
    total: items.length,
    prospectiveCount: items.filter((item) => item.validationTier === "Prospective").length,
    externalValidatedCount: items.filter(
      (item) => item.validationTier === "Multi-Center External"
    ).length,
    openCodeCount: items.filter((item) => Boolean(item.openCode)).length,
    trialCount: items.filter((item) => item.type === "clinical-trial").length,
  };

  const response = { items, stats };

  // Non-enumerable compatibility aliases
  Object.defineProperties(response, {
    entries: { value: items, enumerable: false },
    counts: { value: stats, enumerable: false },
  });

  return response;
}
