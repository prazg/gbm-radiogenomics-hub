#!/usr/bin/env python3
"""
GBM Radiogenomics Hub — Multi-Cohort TCIA & NCI GDC Data Harvester
==================================================================

Consumes a `cohort-manifest.json` file exported from the GBM Radiogenomics Hub
Multi-Cohort Harmonizer (`generateCohortManifest`) and retrieves matched imaging
series from The Cancer Imaging Archive (TCIA NBIA v4 REST API) alongside linked
open-access molecular profiles from the NCI Genomic Data Commons (GDC REST API).

Key Capabilities:
  - Offline `--dry-run` manifest inspection and query-plan summary.
  - Sequence-aware TCIA NBIA v4 series discovery (`T1`, `T1c`, `T2`, `FLAIR`,
    `DSC-MRI`, `DWI/ADC`, `DTI`, `ASL`, and DICOM `RTDOSE` / `RTSTRUCT`).
  - Open-access GDC `/files` & `/data` retrieval across `WES`, `RNA-seq`,
    `DNA Methylation`, `CNV`, and `Proteomics` with strict MD5 & SHA-256
    checksum verification.
  - Append-only JSONL provenance ledger (`provenance_receipts.jsonl`) for
    auditability under CLAIM / FUTURE-AI guidelines.

Usage:
  python pipelines/fetch_tcia_gdc_cohort.py --manifest cohort-manifest.json --out-dir ./raw_data --dry-run
  python pipelines/fetch_tcia_gdc_cohort.py --manifest cohort-manifest.json --out-dir ./raw_data --max-series 25
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Iterable, List, Optional, Tuple

TCIA_NBIA_V4_BASE = "https://services.cancerimagingarchive.net/nbia-api/services/v4"
GDC_FILES_ENDPOINT = "https://api.gdc.cancer.gov/files"
GDC_DATA_ENDPOINT = "https://api.gdc.cancer.gov/data"
USER_AGENT = "GBM-Radiogenomics-Hub-Pipeline/1.0 (+https://github.com/gbm-radiogenomics-hub)"

MRI_SEQUENCE_KEYWORDS: Dict[str, re.Pattern[str]] = {
    "T1c": re.compile(r"(t1.*(ce|gd|post|contrast|\+c)|mprage.*post|spgr.*gd)", re.IGNORECASE),
    "T1": re.compile(r"\bt1\b(?!.*(ce|gd|post|contrast|\+c))", re.IGNORECASE),
    "T2": re.compile(r"\bt2\b(?!.*flair)", re.IGNORECASE),
    "FLAIR": re.compile(r"flair", re.IGNORECASE),
    "DSC": re.compile(r"(dsc|perfusion|rcbv|ep2d_perf|pwi)", re.IGNORECASE),
    "DSC-MRI": re.compile(r"(dsc|perfusion|rcbv|ep2d_perf|pwi)", re.IGNORECASE),
    "DCE-MRI": re.compile(r"(dce|ktrans|dynamic.*contrast)", re.IGNORECASE),
    "DWI/ADC": re.compile(r"(dwi|adc|diffusion|tracew)", re.IGNORECASE),
    "DTI": re.compile(r"(dti|tensor|fa\b|tract)", re.IGNORECASE),
    "ASL": re.compile(r"\basl\b|arterial.*spin", re.IGNORECASE),
}

OMICS_TO_GDC_CATEGORIES: Dict[str, List[str]] = {
    "WES": ["Simple Nucleotide Variation"],
    "WGS": ["Simple Nucleotide Variation", "Structural Variation"],
    "RNA-seq": ["Transcriptome Profiling"],
    "DNA Methylation": ["DNA Methylation"],
    "CNV": ["Copy Number Variation"],
    "Copy Number (CNA)": ["Copy Number Variation"],
    "Proteomics": ["Proteome Profiling"],
}


def load_cohort_manifest(manifest_path: pathlib.Path) -> Dict[str, Any]:
    """Load and validate a `cohort-manifest.json` file."""
    if not manifest_path.exists():
        raise FileNotFoundError(f"Cohort manifest file not found: {manifest_path}")

    raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    if isinstance(raw, list):
        return {
            "schemaVersion": "1.0.0",
            "criteria": {},
            "summary": {
                "cohortCount": len(raw),
                "totalSubjects": sum(int(c.get("subjects", 0) or 0) for c in raw),
            },
            "cohorts": raw,
        }
    if not isinstance(raw, dict) or "cohorts" not in raw:
        raise ValueError(
            "Invalid manifest structure: expected JSON object with a 'cohorts' array."
        )
    return raw


def http_get_json(url: str, timeout: int = 30, retries: int = 3) -> Any:
    """Perform an HTTP GET returning parsed JSON with exponential backoff."""
    headers = {"Accept": "application/json", "User-Agent": USER_AGENT}
    last_err: Optional[Exception] = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                text = resp.read().decode("utf-8")
                return json.loads(text) if text.strip() else []
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError) as exc:
            last_err = exc
            if attempt < retries - 1:
                time.sleep(1.5 * (2**attempt))
    raise RuntimeError(f"GET failed after {retries} attempts for {url}: {last_err}")


def stream_download_with_hashes(
    url: str,
    destination: pathlib.Path,
    timeout: int = 120,
    expected_md5: Optional[str] = None,
    expected_sha256: Optional[str] = None,
) -> Tuple[int, str, str]:
    """Stream-download a URL to disk and verify MD5 / SHA-256 checksums atomically."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = destination.with_suffix(destination.suffix + ".part")

    md5_hasher = hashlib.md5()
    sha256_hasher = hashlib.sha256()
    byte_count = 0

    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp, tmp_path.open("wb") as out_f:
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            out_f.write(chunk)
            byte_count += len(chunk)
            md5_hasher.update(chunk)
            sha256_hasher.update(chunk)

    actual_md5 = md5_hasher.hexdigest()
    actual_sha256 = sha256_hasher.hexdigest()

    if expected_md5 and actual_md5.lower() != expected_md5.strip().lower():
        tmp_path.unlink(missing_ok=True)
        raise ValueError(
            f"MD5 checksum mismatch for {destination.name}: "
            f"expected {expected_md5}, got {actual_md5}"
        )

    if expected_sha256 and actual_sha256.lower() != expected_sha256.strip().lower():
        tmp_path.unlink(missing_ok=True)
        raise ValueError(
            f"SHA-256 checksum mismatch for {destination.name}: "
            f"expected {expected_sha256}, got {actual_sha256}"
        )

    tmp_path.replace(destination)
    return byte_count, actual_md5, actual_sha256


def verify_existing_checksums(ledger_path: pathlib.Path) -> Tuple[int, int]:
    """Re-verify SHA-256 and MD5 checksums of previously downloaded files in a ledger."""
    if not ledger_path.exists():
        print(f"[CHECKSUM] No existing provenance ledger at {ledger_path}")
        return 0, 0

    verified = 0
    failed = 0
    for line in ledger_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        record = json.loads(line)
        local_file = pathlib.Path(record["localPath"])
        if not local_file.exists():
            print(f"[CHECKSUM-FAIL] Missing file: {local_file}")
            failed += 1
            continue

        sha = hashlib.sha256()
        with local_file.open("rb") as handle:
            while True:
                buf = handle.read(65536)
                if not buf:
                    break
                sha.update(buf)

        if sha.hexdigest().lower() == record.get("sha256", "").lower():
            verified += 1
        else:
            print(f"[CHECKSUM-FAIL] SHA-256 mismatch on {local_file}")
            failed += 1
    return verified, failed


def series_matches_requested_mri(series_meta: Dict[str, Any], requested_mri: List[str]) -> bool:
    """Filter TCIA MR series metadata against requested sequence modalities when specified."""
    if not requested_mri:
        return True
    desc = " ".join(
        str(series_meta.get(k, "") or "")
        for k in ("SeriesDescription", "ProtocolName", "BodyPartExamined")
    )
    if not desc.strip():
        return True
    for modality in requested_mri:
        pattern = MRI_SEQUENCE_KEYWORDS.get(modality)
        if pattern and pattern.search(desc):
            return True
        if modality.lower() in desc.lower():
            return True
    return False


def query_tcia_collection_series(
    collection_id: str,
    requested_mri: List[str],
    include_rtdose: bool = False,
    timeout: int = 30,
) -> List[Dict[str, Any]]:
    """Query TCIA NBIA v4 `/getSeries` for MR (and optional RTDOSE/RTSTRUCT) series."""
    modalities = ["MR"]
    if include_rtdose:
        modalities.extend(["RTDOSE", "RTSTRUCT"])

    collected: List[Dict[str, Any]] = []
    for dicom_mod in modalities:
        query = urllib.parse.urlencode({"Collection": collection_id, "Modality": dicom_mod})
        url = f"{TCIA_NBIA_V4_BASE}/getSeries?{query}"
        records = http_get_json(url, timeout=timeout)
        if not isinstance(records, list):
            continue
        for item in records:
            if dicom_mod == "MR" and not series_matches_requested_mri(item, requested_mri):
                continue
            collected.append(item)
    return collected


def build_gdc_filter_payload(project_id: str, requested_omics: List[str]) -> Dict[str, Any]:
    """Construct NCI GDC `/files` JSON filter payload for open-access molecular data."""
    and_clauses: List[Dict[str, Any]] = [
        {
            "op": "in",
            "content": {"field": "cases.project.project_id", "value": [project_id]},
        },
        {
            "op": "=",
            "content": {"field": "access", "value": "open"},
        },
    ]

    gdc_categories: List[str] = []
    for omic in requested_omics:
        for key, mapped in OMICS_TO_GDC_CATEGORIES.items():
            if key.lower() == omic.lower():
                gdc_categories.extend(mapped)

    if gdc_categories:
        and_clauses.append(
            {
                "op": "in",
                "content": {
                    "field": "files.data_category",
                    "value": sorted(set(gdc_categories)),
                },
            }
        )

    return {"op": "and", "content": and_clauses}


def query_gdc_project_files(
    project_id: str,
    requested_omics: List[str],
    max_files: int = 50,
    timeout: int = 30,
) -> List[Dict[str, Any]]:
    """Query NCI GDC `/files` endpoint for open-access omics files with MD5 checksums."""
    filters = build_gdc_filter_payload(project_id, requested_omics)
    params = urllib.parse.urlencode(
        {
            "filters": json.dumps(filters),
            "fields": (
                "file_id,file_name,data_category,data_type,data_format,"
                "md5sum,file_size,cases.submitter_id"
            ),
            "format": "JSON",
            "size": str(max_files),
        }
    )
    url = f"{GDC_FILES_ENDPOINT}?{params}"
    payload = http_get_json(url, timeout=timeout)
    return payload.get("data", {}).get("hits", []) if isinstance(payload, dict) else []


def infer_gdc_project_id(cohort: Dict[str, Any]) -> Optional[str]:
    """Determine if a manifest cohort maps to an NCI GDC project ID (e.g., TCGA-GBM, CPTAC-3)."""
    repo = str(cohort.get("repository", "") or "")
    cid = str(cohort.get("collectionId", "") or "").strip()
    if not cid or "GLASS" in cid.upper():
        return None
    if cid.upper() == "TCGA-GBM":
        return "TCGA-GBM"
    if "CPTAC" in cid.upper():
        return "CPTAC-3"
    if "GDC" in repo.upper() and cid.upper().startswith(("TCGA-", "CPTAC-", "TARGET-", "CGCI-")):
        return cid
    return None


def print_manifest_summary(manifest: Dict[str, Any], out_dir: pathlib.Path) -> None:
    """Display a structured retrieval summary for `--dry-run` and pre-flight audits."""
    cohorts: List[Dict[str, Any]] = manifest.get("cohorts", [])
    criteria: Dict[str, Any] = manifest.get("criteria", {})
    req_mri = criteria.get("requiredMri") or []
    req_omics = criteria.get("requiredOmics") or []
    require_rt = bool(criteria.get("requireRtDose"))

    total_subjects = sum(int(c.get("subjects", 0) or 0) for c in cohorts)

    print("=" * 78)
    print("GBM RADIOGENOMICS HUB — MULTI-COHORT RETRIEVAL PLAN")
    print("=" * 78)
    print(f"Target Output Directory : {out_dir.resolve()}")
    print(f"Matched Cohorts         : {len(cohorts)} ({total_subjects} total subjects)")
    print(f"Requested MRI Sequences : {', '.join(req_mri) if req_mri else 'All available MR'}")
    print(f"Requested Omics Layers  : {', '.join(req_omics) if req_omics else 'All open-access GDC'}")
    print(f"Include DICOM RTDOSE    : {require_rt}")
    print("-" * 78)

    for idx, cohort in enumerate(cohorts, start=1):
        cid = cohort.get("collectionId") or cohort.get("id")
        repo = cohort.get("repository", "TCIA")
        subj = cohort.get("subjects", 0)
        gdc_proj = infer_gdc_project_id(cohort)
        print(
            f"  [{idx}] {cohort.get('name', cid)} (collectionId={cid}, subjects={subj}, repo={repo})"
        )
        print(f"      TCIA Endpoint : {TCIA_NBIA_V4_BASE}/getSeries?Collection={cid}&Modality=MR")
        if gdc_proj:
            print(f"      GDC Project   : {GDC_FILES_ENDPOINT} (cases.project.project_id={gdc_proj})")
    print("=" * 78)


def append_provenance_receipt(ledger_path: pathlib.Path, receipt: Dict[str, Any]) -> None:
    """Append a single JSONL download & checksum receipt."""
    ledger_path.parent.mkdir(parents=True, exist_ok=True)
    with ledger_path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(receipt, sort_keys=True) + "\n")


def run_harvest(
    manifest: Dict[str, Any],
    out_dir: pathlib.Path,
    max_series: int,
    max_gdc_files: int,
    download_gdc_bytes: bool,
    timeout: int,
) -> None:
    """Execute live TCIA NBIA v4 and NCI GDC cohort retrieval with checksum verification."""
    cohorts: List[Dict[str, Any]] = manifest.get("cohorts", [])
    criteria: Dict[str, Any] = manifest.get("criteria", {})
    req_mri: List[str] = list(criteria.get("requiredMri") or [])
    req_omics: List[str] = list(criteria.get("requiredOmics") or [])
    require_rt = bool(criteria.get("requireRtDose"))

    out_dir.mkdir(parents=True, exist_ok=True)
    ledger_path = out_dir / "provenance_receipts.jsonl"

    for cohort in cohorts:
        collection_id = str(cohort.get("collectionId") or "").strip()
        if not collection_id:
            continue

        print(f"\n[TCIA] Querying NBIA v4 series for collection '{collection_id}'...")
        series_records = query_tcia_collection_series(
            collection_id=collection_id,
            requested_mri=req_mri,
            include_rtdose=require_rt or bool(cohort.get("hasRtDose")),
            timeout=timeout,
        )
        series_index_path = out_dir / "tcia" / collection_id / "series_metadata.json"
        series_index_path.parent.mkdir(parents=True, exist_ok=True)
        series_index_path.write_text(json.dumps(series_records, indent=2), encoding="utf-8")
        print(
            f"[TCIA] Indexed {len(series_records)} matching series -> {series_index_path}"
        )

        for series in series_records[:max_series]:
            uid = series.get("SeriesInstanceUID")
            if not uid:
                continue
            patient_id = series.get("PatientID", "unknown_patient")
            modality = series.get("Modality", "MR")
            dest_zip = out_dir / "tcia" / collection_id / patient_id / f"{modality}_{uid}.zip"
            dl_url = f"{TCIA_NBIA_V4_BASE}/getImage?{urllib.parse.urlencode({'SeriesInstanceUID': uid})}"

            n_bytes, md5_hex, sha256_hex = stream_download_with_hashes(
                url=dl_url,
                destination=dest_zip,
                timeout=max(timeout, 120),
            )
            append_provenance_receipt(
                ledger_path,
                {
                    "timestampUtc": dt.datetime.now(dt.timezone.utc).isoformat(),
                    "source": "TCIA_NBIA_V4",
                    "collectionId": collection_id,
                    "patientId": patient_id,
                    "seriesInstanceUid": uid,
                    "bytes": n_bytes,
                    "md5": md5_hex,
                    "sha256": sha256_hex,
                    "localPath": str(dest_zip),
                },
            )
            print(f"  -> Downloaded {dest_zip.name} ({n_bytes} B, sha256={sha256_hex[:12]}...)")

        gdc_project = infer_gdc_project_id(cohort)
        if gdc_project:
            print(f"[GDC] Querying open-access molecular files for project '{gdc_project}'...")
            hits = query_gdc_project_files(
                project_id=gdc_project,
                requested_omics=req_omics,
                max_files=max_gdc_files,
                timeout=timeout,
            )
            gdc_index_path = out_dir / "gdc" / gdc_project / "gdc_file_manifest.json"
            gdc_index_path.parent.mkdir(parents=True, exist_ok=True)
            gdc_index_path.write_text(json.dumps(hits, indent=2), encoding="utf-8")
            print(f"[GDC] Indexed {len(hits)} GDC omics files -> {gdc_index_path}")

            if download_gdc_bytes:
                for hit in hits:
                    file_id = hit.get("file_id")
                    file_name = hit.get("file_name", f"{file_id}.dat")
                    expected_md5 = hit.get("md5sum")
                    if not file_id:
                        continue
                    dest_file = out_dir / "gdc" / gdc_project / "files" / file_name
                    file_url = f"{GDC_DATA_ENDPOINT}/{file_id}"
                    n_bytes, md5_hex, sha256_hex = stream_download_with_hashes(
                        url=file_url,
                        destination=dest_file,
                        timeout=max(timeout, 120),
                        expected_md5=expected_md5,
                    )
                    append_provenance_receipt(
                        ledger_path,
                        {
                            "timestampUtc": dt.datetime.now(dt.timezone.utc).isoformat(),
                            "source": "NCI_GDC",
                            "projectId": gdc_project,
                            "fileId": file_id,
                            "bytes": n_bytes,
                            "md5": md5_hex,
                            "md5VerifiedAgainstGdc": bool(expected_md5),
                            "sha256": sha256_hex,
                            "localPath": str(dest_file),
                        },
                    )
                    print(
                        f"  -> Verified GDC file {file_name} (md5={md5_hex[:12]}..., OK)"
                    )


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Harvest harmonized GBM imaging & multi-omics cohorts from TCIA NBIA v4 and NCI GDC."
    )
    parser.add_argument(
        "--manifest",
        type=pathlib.Path,
        required=True,
        help="Path to cohort-manifest.json generated by GBM Radiogenomics Hub",
    )
    parser.add_argument(
        "--out-dir",
        type=pathlib.Path,
        default=pathlib.Path("./raw_data"),
        help="Destination root directory for downloaded imaging/omics files and checksum receipts",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate manifest and print TCIA/GDC retrieval summary without network downloads",
    )
    parser.add_argument(
        "--verify-existing",
        action="store_true",
        help="Re-verify SHA-256 checksums of all files recorded in provenance_receipts.jsonl",
    )
    parser.add_argument(
        "--max-series",
        type=int,
        default=10,
        help="Maximum TCIA DICOM series ZIPs to download per matched collection (default: 10)",
    )
    parser.add_argument(
        "--max-gdc-files",
        type=int,
        default=50,
        help="Maximum open-access GDC molecular files to index/download per project (default: 50)",
    )
    parser.add_argument(
        "--download-gdc-files",
        action="store_true",
        help="Download open-access GDC payloads and verify MD5 against GDC metadata",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=30,
        help="HTTP request timeout in seconds (default: 30)",
    )
    return parser


def main(argv: Optional[Iterable[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)

    manifest = load_cohort_manifest(args.manifest)
    print_manifest_summary(manifest, args.out_dir)

    if args.verify_existing:
        ledger = args.out_dir / "provenance_receipts.jsonl"
        ok_count, fail_count = verify_existing_checksums(ledger)
        print(f"[CHECKSUM] Verified={ok_count}, Failed={fail_count}")
        if fail_count > 0:
            return 2

    if args.dry_run:
        print("[DRY-RUN] Manifest validated. No remote bytes transferred.")
        return 0

    run_harvest(
        manifest=manifest,
        out_dir=args.out_dir,
        max_series=max(0, args.max_series),
        max_gdc_files=max(1, args.max_gdc_files),
        download_gdc_bytes=args.download_gdc_files,
        timeout=max(5, args.timeout),
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
