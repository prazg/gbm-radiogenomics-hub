#!/usr/bin/env python3
"""
GBM Radiogenomics Hub — Standardized Benchmark Submission Evaluator
===================================================================

Evaluates internal cross-validation and independent external validation cohort
predictions for `GBM-RadioGenomics-Bench`, verifying patient-ID disjointness
(zero train/test subject leakage) and computing rigorous statistical metrics:

  - AUROC with analytical Sun & Xu (2014) fast DeLong 95% confidence intervals
    plus stratified patient-level bootstrap 95% confidence intervals.
  - Expected Calibration Error (ECE) across uniform probability bins and Brier score.
  - Harrell's Concordance Index (C-index) with right-censored survival handling
    `(time, event, risk_score)` and bootstrap 95% confidence intervals.
  - Generalization gap (`internalScore - externalScore`).
  - Schema-compliant JSON output ready for direct pull-request addition to
    `data/benchmarks.json` (`validateBenchmarks` contract).

Input CSV Formats:
  - Binary classification (`MGMT Methylation`, `EGFR Amplification`,
    `Pseudoprogression vs True Progression`):
      columns: `patient_id,y_true,y_prob`
  - Survival risk (`Survival Risk (C-index)`):
      columns: `patient_id,time,event,risk_score`

Usage:
  python pipelines/evaluate_submission.py \
      --model-id swin-habitat-mgmt-2026 \
      --model-name "3D Swin-Habitat Perfusion Fusion" \
      --task "MGMT Methylation" \
      --architecture "3D Swin-UNETR + DSC-rCBV Cross-Attention" \
      --modalities "T1c,FLAIR,DWI/ADC,DSC-MRI" \
      --train-cohort "UCSF-PDGM" \
      --external-cohort "UPenn-GBM" \
      --internal-preds ./internal_oof_predictions.csv \
      --external-preds ./external_upenn_predictions.csv \
      --claim-score 9 \
      --open-code-url "https://github.com/example/swin-habitat-mgmt" \
      --reference "Example et al., 2026" \
      --out-json ./submission_benchmark_entry.json
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import pathlib
import sys
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd
from scipy import stats

SUPPORTED_TASKS = (
    "MGMT Methylation",
    "EGFR Amplification",
    "Survival Risk (C-index)",
    "Pseudoprogression vs True Progression",
    "Transcriptional Subtype",
)


def compute_midranks(values: np.ndarray) -> np.ndarray:
    """Compute 1-based midranks for tied and untied observations (Sun & Xu fast DeLong)."""
    n = values.shape[0]
    order = np.argsort(values)
    sorted_vals = values[order]
    midranks_sorted = np.empty(n, dtype=np.float64)

    i = 0
    while i < n:
        j = i
        while j < n and sorted_vals[j] == sorted_vals[i]:
            j += 1
        # 1-based average rank across tied block [i, j)
        midranks_sorted[i:j] = 0.5 * (i + j + 1)
        i = j

    midranks = np.empty(n, dtype=np.float64)
    midranks[order] = midranks_sorted
    return midranks


def compute_auroc_delong_ci(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    alpha: float = 0.95,
) -> Tuple[float, Tuple[float, float], float]:
    """
    Compute exact empirical AUROC and analytical DeLong 95% confidence interval
    using the O(N log N) midrank algorithm of Sun & Xu (IEEE Signal Process. Lett. 2014).

    Returns:
      (auroc, (ci_lower, ci_upper), delong_se)
    """
    y = np.asarray(y_true, dtype=int)
    scores = np.asarray(y_prob, dtype=np.float64)

    pos_scores = scores[y == 1]
    neg_scores = scores[y == 0]
    m = pos_scores.shape[0]
    n = neg_scores.shape[0]
    if m == 0 or n == 0:
        raise ValueError("Both positive (1) and negative (0) classes must be present for AUROC.")

    pooled = np.concatenate([pos_scores, neg_scores])
    tx = compute_midranks(pos_scores)
    ty = compute_midranks(neg_scores)
    tz = compute_midranks(pooled)

    auroc = float((np.sum(tz[:m]) - m * (m + 1) / 2.0) / (m * n))

    v01 = (tz[:m] - tx) / float(n)
    v10 = 1.0 - (tz[m:] - ty) / float(m)

    s01 = float(np.var(v01, ddof=1)) if m > 1 else 0.0
    s10 = float(np.var(v10, ddof=1)) if n > 1 else 0.0
    delong_var = (s01 / m) + (s10 / n)
    delong_se = math.sqrt(max(delong_var, 1e-12))

    z_crit = float(stats.norm.ppf(0.5 + alpha / 2.0))
    ci_low = max(0.0, min(1.0, auroc - z_crit * delong_se))
    ci_high = max(0.0, min(1.0, auroc + z_crit * delong_se))
    return auroc, (ci_low, ci_high), delong_se


def bootstrap_metric_ci(
    metric_fn: Any,
    arrays: Sequence[np.ndarray],
    n_bootstraps: int = 1000,
    alpha: float = 0.95,
    seed: int = 42,
) -> Tuple[float, float]:
    """Compute percentile bootstrap 95% confidence interval for an arbitrary metric."""
    rng = np.random.default_rng(seed)
    n_samples = arrays[0].shape[0]
    estimates: List[float] = []

    for _ in range(n_bootstraps):
        idx = rng.integers(0, n_samples, size=n_samples)
        sampled = [arr[idx] for arr in arrays]
        try:
            val = float(metric_fn(*sampled))
        except ValueError:
            continue
        if not math.isnan(val):
            estimates.append(val)

    if not estimates:
        return (float("nan"), float("nan"))

    lower_q = (1.0 - alpha) / 2.0
    upper_q = 1.0 - lower_q
    low, high = np.quantile(np.asarray(estimates), [lower_q, upper_q])
    return float(low), float(high)


def compute_expected_calibration_error(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    n_bins: int = 10,
) -> Tuple[float, float]:
    """
    Compute Expected Calibration Error (ECE) across M uniform bins in [0, 1] and Brier score.
    For multi-class probability matrices (N, K), computes top-label confidence ECE.
    """
    probs = np.asarray(y_prob, dtype=np.float64)
    targets = np.asarray(y_true, dtype=int)

    if probs.ndim == 2 and probs.shape[1] > 1:
        confidences = np.max(probs, axis=1)
        pred_labels = np.argmax(probs, axis=1)
        accuracies = (pred_labels == targets).astype(np.float64)
        one_hot = np.eye(probs.shape[1])[targets]
        brier = float(np.mean(np.sum((probs - one_hot) ** 2, axis=1)))
    else:
        confidences = np.clip(probs.ravel(), 0.0, 1.0)
        accuracies = targets.astype(np.float64)
        brier = float(np.mean((confidences - accuracies) ** 2))

    bin_edges = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n_total = float(confidences.shape[0])

    for b_idx in range(n_bins):
        low, high = bin_edges[b_idx], bin_edges[b_idx + 1]
        if b_idx == 0:
            in_bin = (confidences >= low) & (confidences <= high)
        else:
            in_bin = (confidences > low) & (confidences <= high)

        count = int(np.sum(in_bin))
        if count == 0:
            continue
        avg_conf = float(np.mean(confidences[in_bin]))
        avg_acc = float(np.mean(accuracies[in_bin]))
        ece += (count / n_total) * abs(avg_acc - avg_conf)

    return float(ece), brier


def compute_harrell_c_index(
    times: np.ndarray,
    events: np.ndarray,
    risk_scores: np.ndarray,
) -> float:
    """
    Compute Harrell's Concordance Index (C-index) for right-censored survival predictions.
    Higher `risk_score` corresponds to higher hazard / shorter expected survival time.
    """
    t = np.asarray(times, dtype=np.float64)
    e = np.asarray(events, dtype=int)
    r = np.asarray(risk_scores, dtype=np.float64)

    n = t.shape[0]
    concordant = 0.0
    permissible = 0.0

    for i in range(n):
        if e[i] != 1:
            continue
        # Compare experienced event at t[i] against all subjects j still at risk beyond t[i]
        later_mask = t > t[i]
        tied_event_mask = (t == t[i]) & (e == 1) & (np.arange(n) > i)

        if np.any(later_mask):
            r_later = r[later_mask]
            permissible += float(r_later.size)
            concordant += float(np.sum(r[i] > r_later)) + 0.5 * float(np.sum(r[i] == r_later))

        if np.any(tied_event_mask):
            r_tied = r[tied_event_mask]
            permissible += float(r_tied.size)
            concordant += 0.5 * float(np.sum(r[i] == r_tied)) + 0.5 * float(np.sum(r[i] != r_tied))

    if permissible == 0.0:
        raise ValueError("No permissible survival pairs found to compute Harrell's C-index.")
    return float(concordant / permissible)


def compute_macro_ovr_auroc(y_true: np.ndarray, prob_matrix: np.ndarray) -> float:
    """Compute one-vs-rest macro-averaged AUROC for multi-class subtype tasks."""
    classes = np.unique(y_true)
    per_class_aucs: List[float] = []
    for cls in classes:
        binary_y = (y_true == cls).astype(int)
        auc_val, _, _ = compute_auroc_delong_ci(binary_y, prob_matrix[:, int(cls)])
        per_class_aucs.append(auc_val)
    return float(np.mean(per_class_aucs))


def evaluate_cohort_csv(
    csv_path: pathlib.Path,
    task: str,
    n_bootstraps: int = 1000,
) -> Dict[str, Any]:
    """Evaluate a single prediction CSV (internal OOF or external cohort) and return full metrics."""
    df = pd.read_csv(csv_path)
    if "patient_id" not in df.columns:
        raise ValueError(f"{csv_path}: missing mandatory 'patient_id' column.")

    duplicate_patients = int(df["patient_id"].duplicated().sum())
    patient_ids = set(df["patient_id"].astype(str).tolist())

    if task == "Survival Risk (C-index)":
        req = {"time", "event", "risk_score"}
        if not req.issubset(df.columns):
            raise ValueError(f"{csv_path}: survival task requires columns {sorted(req)}")
        t_arr = df["time"].to_numpy(dtype=np.float64)
        e_arr = df["event"].to_numpy(dtype=int)
        r_arr = df["risk_score"].to_numpy(dtype=np.float64)

        c_idx = compute_harrell_c_index(t_arr, e_arr, r_arr)
        boot_low, boot_high = bootstrap_metric_ci(
            compute_harrell_c_index, [t_arr, e_arr, r_arr], n_bootstraps=n_bootstraps
        )
        # Rank-normalized risk scores calibrated against event rate for calibration ECE audit
        ranks = stats.rankdata(r_arr) / max(len(r_arr), 1)
        ece, brier = compute_expected_calibration_error(e_arr, ranks)

        return {
            "metricName": "C-index",
            "primaryScore": round(c_idx, 3),
            "bootstrap95Ci": [round(boot_low, 3), round(boot_high, 3)],
            "delong95Ci": None,
            "calibrationEce": round(ece, 3),
            "brierScore": round(brier, 4),
            "nSubjects": len(patient_ids),
            "duplicatePatientRows": duplicate_patients,
            "patientIds": patient_ids,
        }

    if task == "Transcriptional Subtype":
        prob_cols = [c for c in df.columns if c.startswith("prob_class_")]
        if "y_true" not in df.columns or len(prob_cols) < 2:
            raise ValueError(
                f"{csv_path}: multi-class task requires 'y_true' and 'prob_class_0..K' columns."
            )
        y_arr = df["y_true"].to_numpy(dtype=int)
        prob_mat = df[prob_cols].to_numpy(dtype=np.float64)
        macro_auc = compute_macro_ovr_auroc(y_arr, prob_mat)
        boot_low, boot_high = bootstrap_metric_ci(
            compute_macro_ovr_auroc, [y_arr, prob_mat], n_bootstraps=n_bootstraps
        )
        ece, brier = compute_expected_calibration_error(y_arr, prob_mat)
        return {
            "metricName": "Macro-AUROC",
            "primaryScore": round(macro_auc, 3),
            "bootstrap95Ci": [round(boot_low, 3), round(boot_high, 3)],
            "delong95Ci": None,
            "calibrationEce": round(ece, 3),
            "brierScore": round(brier, 4),
            "nSubjects": len(patient_ids),
            "duplicatePatientRows": duplicate_patients,
            "patientIds": patient_ids,
        }

    # Standard binary radiogenomic tasks (MGMT, EGFR, Pseudoprogression)
    if not {"y_true", "y_prob"}.issubset(df.columns):
        raise ValueError(f"{csv_path}: binary classification requires 'y_true' and 'y_prob'.")

    y_arr = df["y_true"].to_numpy(dtype=int)
    p_arr = df["y_prob"].to_numpy(dtype=np.float64)

    auroc, (dl_low, dl_high), _ = compute_auroc_delong_ci(y_arr, p_arr)
    boot_low, boot_high = bootstrap_metric_ci(
        lambda yt, yp: compute_auroc_delong_ci(yt, yp)[0],
        [y_arr, p_arr],
        n_bootstraps=n_bootstraps,
    )
    ece, brier = compute_expected_calibration_error(y_arr, p_arr)

    return {
        "metricName": "AUROC",
        "primaryScore": round(auroc, 3),
        "delong95Ci": [round(dl_low, 3), round(dl_high, 3)],
        "bootstrap95Ci": [round(boot_low, 3), round(boot_high, 3)],
        "calibrationEce": round(ece, 3),
        "brierScore": round(brier, 4),
        "nSubjects": len(patient_ids),
        "duplicatePatientRows": duplicate_patients,
        "patientIds": patient_ids,
    }


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Evaluate internal & external GBM radiogenomics predictions and emit a GBM-RadioGenomics-Bench JSON entry."
    )
    parser.add_argument("--model-id", required=True, help="Unique kebab-case benchmark ID")
    parser.add_argument("--model-name", required=True, help="Human-readable model name")
    parser.add_argument("--task", required=True, choices=SUPPORTED_TASKS, help="Benchmark clinical task")
    parser.add_argument("--architecture", required=True, help="Model architecture summary")
    parser.add_argument(
        "--modalities",
        required=True,
        help="Comma-separated list of modalities used (e.g., 'T1c,FLAIR,DSC-MRI,DWI/ADC')",
    )
    parser.add_argument("--train-cohort", required=True, help="Training/discovery cohort name")
    parser.add_argument("--external-cohort", required=True, help="Independent external test cohort name")
    parser.add_argument(
        "--internal-preds",
        type=pathlib.Path,
        required=True,
        help="CSV of out-of-fold internal validation predictions",
    )
    parser.add_argument(
        "--external-preds",
        type=pathlib.Path,
        required=True,
        help="CSV of locked independent external test cohort predictions",
    )
    parser.add_argument(
        "--claim-score",
        type=float,
        default=0.85,
        help="RSNA CLAIM reproducibility compliance score in [0, 1] (or 0-10 auto-scaled, default: 0.85)",
    )
    parser.add_argument("--open-code-url", default="", help="Public repository URL (GitHub/Zenodo)")
    parser.add_argument(
        "--year",
        type=int,
        default=dt.datetime.now(dt.timezone.utc).year,
        help="Submission / publication year",
    )
    parser.add_argument("--reference", default="GBM-RadioGenomics-Bench Submission", help="Citation / PR reference")
    parser.add_argument(
        "--bootstraps",
        type=int,
        default=1000,
        help="Number of stratified bootstrap resamples for 95%% CI (default: 1000)",
    )
    parser.add_argument(
        "--out-json",
        type=pathlib.Path,
        required=True,
        help="Output path for schema-compliant benchmark JSON submission",
    )
    parser.add_argument(
        "--out-audit-json",
        type=pathlib.Path,
        default=None,
        help="Optional output path for full DeLong/bootstrap CI & leakage audit report",
    )
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = build_arg_parser().parse_args(argv)

    internal_eval = evaluate_cohort_csv(
        args.internal_preds, task=args.task, n_bootstraps=args.bootstraps
    )
    external_eval = evaluate_cohort_csv(
        args.external_preds, task=args.task, n_bootstraps=args.bootstraps
    )

    overlapping_patients = internal_eval["patientIds"] & external_eval["patientIds"]
    has_duplicate_slices = (
        internal_eval["duplicatePatientRows"] > 0 or external_eval["duplicatePatientRows"] > 0
    )
    leakage_free = len(overlapping_patients) == 0 and not has_duplicate_slices

    modalities_used = [m.strip() for m in args.modalities.split(",") if m.strip()]
    audiences = ["researchers", "clinicians", "radiologists"]

    raw_claim = float(args.claim_score)
    normalized_claim = round(raw_claim / 10.0, 3) if raw_claim > 1.0 else round(raw_claim, 3)
    normalized_claim = max(0.0, min(1.0, normalized_claim))

    # Exact schema match for `data/benchmarks.json` (`CONTRACTS.md` Section 3 & `validateBenchmarks`)
    benchmark_submission: Dict[str, Any] = {
        "id": args.model_id.strip(),
        "modelName": args.model_name.strip(),
        "task": args.task,
        "architecture": args.architecture.strip(),
        "modalitiesUsed": modalities_used,
        "trainCohort": args.train_cohort.strip(),
        "externalTestCohort": args.external_cohort.strip(),
        "internalScore": internal_eval["primaryScore"],
        "externalScore": external_eval["primaryScore"],
        "metricName": external_eval["metricName"],
        "calibrationEce": external_eval["calibrationEce"],
        "claimScore": normalized_claim,
        "leakageFree": leakage_free,
        "openCodeUrl": args.open_code_url.strip(),
        "year": int(args.year),
        "reference": args.reference.strip(),
        "audiences": audiences,
    }

    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(benchmark_submission, indent=2) + "\n", encoding="utf-8")

    generalization_gap = round(
        internal_eval["primaryScore"] - external_eval["primaryScore"], 3
    )
    audit_payload = {
        "submission": benchmark_submission,
        "generalizationGap": generalization_gap,
        "leakageAudit": {
            "leakageFree": leakage_free,
            "overlappingPatientCount": len(overlapping_patients),
            "internalDuplicatePatientRows": internal_eval["duplicatePatientRows"],
            "externalDuplicatePatientRows": external_eval["duplicatePatientRows"],
        },
        "internalValidation": {
            k: v for k, v in internal_eval.items() if k != "patientIds"
        },
        "externalValidation": {
            k: v for k, v in external_eval.items() if k != "patientIds"
        },
    }

    audit_path = args.out_audit_json or args.out_json.with_name(
        f"{args.out_json.stem}_statistical_audit.json"
    )
    audit_path.write_text(json.dumps(audit_payload, indent=2) + "\n", encoding="utf-8")

    print(f"[Evaluator] Task               : {args.task} ({external_eval['metricName']})")
    print(
        f"[Evaluator] Internal Score     : {internal_eval['primaryScore']:.3f} "
        f"(DeLong 95% CI: {internal_eval['delong95Ci']}, Bootstrap 95% CI: {internal_eval['bootstrap95Ci']})"
    )
    print(
        f"[Evaluator] External Score     : {external_eval['primaryScore']:.3f} "
        f"(DeLong 95% CI: {external_eval['delong95Ci']}, Bootstrap 95% CI: {external_eval['bootstrap95Ci']})"
    )
    print(f"[Evaluator] Generalization Gap : {generalization_gap:+.3f}")
    print(f"[Evaluator] External ECE       : {external_eval['calibrationEce']:.3f}")
    print(f"[Evaluator] Leakage-Free Audit : {leakage_free}")
    print(f"[Evaluator] Wrote PR JSON      -> {args.out_json}")
    print(f"[Evaluator] Wrote Audit Report -> {audit_path}")

    return 0 if leakage_free else 1


if __name__ == "__main__":
    sys.exit(main())
