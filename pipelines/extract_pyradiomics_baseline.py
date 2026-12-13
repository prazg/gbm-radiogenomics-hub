#!/usr/bin/env python3
"""
GBM Radiogenomics Hub — Leakage-Free 3D Habitat PyRadiomics Baseline Pipeline
=============================================================================

Reference IBSI-aligned 3D preprocessing, multi-habitat feature extraction, and
nested patient-/institution-grouped cross-validation baseline for Glioblastoma
molecular prediction (e.g., MGMT methylation, EGFR amplification, IDH status).

Pipeline Stages:
  1. Isotropic 1.0 mm B-spline image resampling + nearest-neighbor mask resampling.
  2. Foreground N4ITK B1 bias-field inhomogeneity correction (`SimpleITK`).
  3. Tumor-excluded intensity normalization:
       - `whitestripe`: Normal-appearing white matter (NAWM) mode scaling on T1c/FLAIR
         excluding all tumor habitat voxels so lesion burden cannot distort scaling.
       - `zscore`: Non-tumor brain foreground mean/std standardization.
  4. Multi-compartment 3D PyRadiomics extraction across the Hub's canonical habitats:
       - Label 1: Central Necrotic Core (`necrotic_core`)
       - Label 2: Hyperperfused Enhancing Rim / MVP (`enhancing_rim`)
       - Label 3: Infiltrative Non-Enhancing T2/FLAIR Edema (`flair_edema`)
     Plus volumetric compartment ratios (Necrosis/Rim, Edema/Core).
  5. Strict Nested Grouped Cross-Validation (`StratifiedGroupKFold` / `GroupKFold`
     grouped by `patient_id` or `site_id`) with variance filtering, Spearman
     redundancy pruning, standardization, and L1/ElasticNet logistic calibration
     fitted strictly inside each training fold (zero test-fold leakage).

Input CSV Schema (`--cohort-csv`):
  Required columns:
    patient_id, site_id, label, seg_path, t1c_path, flair_path
  Optional sequence columns:
    t2_path, rcbv_path, adc_path

Usage:
  python pipelines/extract_pyradiomics_baseline.py \
      --cohort-csv ./cohort_cases.csv \
      --normalization whitestripe \
      --group-col patient_id \
      --out-dir ./results/mgmt_baseline
"""

from __future__ import annotations

import argparse
import json
import logging
import pathlib
import sys
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd
import SimpleITK as sitk
from radiomics import featureextractor
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_selection import VarianceThreshold
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.model_selection import GridSearchCV, GroupKFold, StratifiedGroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

LOGGER = logging.getLogger("gbm_pyradiomics_baseline")

HABITAT_LABELS: Dict[int, str] = {
    1: "necrotic_core",
    2: "enhancing_rim",
    3: "flair_edema",
}

SEQUENCE_COLUMNS: Dict[str, str] = {
    "t1c": "t1c_path",
    "flair": "flair_path",
    "t2": "t2_path",
    "rcbv": "rcbv_path",
    "adc": "adc_path",
}


def resample_isotropic(
    image: sitk.Image,
    target_spacing: Tuple[float, float, float] = (1.0, 1.0, 1.0),
    is_label: bool = False,
) -> sitk.Image:
    """Resample a 3D SimpleITK volume or label map to isotropic millimeter spacing."""
    orig_spacing = image.GetSpacing()
    orig_size = image.GetSize()
    new_size = [
        int(round(osz * ospc / tspc))
        for osz, ospc, tspc in zip(orig_size, orig_spacing, target_spacing)
    ]

    resampler = sitk.ResampleImageFilter()
    resampler.SetOutputSpacing(target_spacing)
    resampler.SetSize(new_size)
    resampler.SetOutputDirection(image.GetDirection())
    resampler.SetOutputOrigin(image.GetOrigin())
    resampler.SetTransform(sitk.Transform())
    resampler.SetDefaultPixelValue(0)
    resampler.SetInterpolator(
        sitk.sitkNearestNeighbor if is_label else sitk.sitkBSpline
    )
    return resampler.Execute(image)


def apply_n4_bias_correction(
    image: sitk.Image,
    brain_mask: Optional[sitk.Image] = None,
    shrink_factor: int = 2,
) -> sitk.Image:
    """Run N4ITK B1 inhomogeneity correction on a 3D structural MRI volume."""
    float_img = sitk.Cast(image, sitk.sitkFloat32)
    if brain_mask is None:
        brain_mask = sitk.OtsuThreshold(float_img, 0, 1, 200)
    else:
        brain_mask = sitk.Cast(brain_mask > 0, sitk.sitkUInt8)

    shrunk_img = sitk.Shrink(float_img, [shrink_factor] * 3)
    shrunk_mask = sitk.Shrink(brain_mask, [shrink_factor] * 3)

    corrector = sitk.N4BiasFieldCorrectionImageFilter()
    corrector.SetMaximumNumberOfIterations([40, 40, 30])
    corrector.Execute(shrunk_img, shrunk_mask)

    log_bias_field = corrector.GetLogBiasFieldAsImage(float_img)
    corrected = float_img / sitk.Exp(log_bias_field)
    return sitk.Cast(corrected, sitk.sitkFloat32)


def normalize_intensity(
    image: sitk.Image,
    seg_mask: sitk.Image,
    method: str = "whitestripe",
    stripe_half_width_quantile: float = 0.05,
) -> sitk.Image:
    """
    Normalize 3D MRI intensities using normal-appearing brain tissue (excluding tumor labels 1..3).

    - `whitestripe`: Estimates the normal-appearing white matter (NAWM) upper histogram mode
      within healthy brain foreground and standardizes by the WhiteStripe +/-5% quantile width
      (Shinohara et al., NeuroImage: Clinical 2014).
    - `zscore`: Standardizes using healthy brain foreground mean and standard deviation.
    - `none`: Leaves quantitative maps (e.g., physical ADC mm^2/s) unscaled.
    """
    mode = method.strip().lower()
    if mode == "none":
        return sitk.Cast(image, sitk.sitkFloat32)

    arr = sitk.GetArrayFromImage(sitk.Cast(image, sitk.sitkFloat32))
    seg = sitk.GetArrayFromImage(seg_mask)

    brain_foreground = arr > np.percentile(arr[arr > 0], 5) if np.any(arr > 0) else arr > 0
    healthy_brain_mask = brain_foreground & (seg == 0)
    healthy_voxels = arr[healthy_brain_mask]

    if healthy_voxels.size < 100:
        healthy_voxels = arr[brain_foreground]
    if healthy_voxels.size < 10:
        return sitk.Cast(image, sitk.sitkFloat32)

    if mode == "whitestripe":
        # Upper half of healthy brain intensity histogram captures the NAWM peak on T1/T1c/FLAIR
        median_val = float(np.median(healthy_voxels))
        upper_tail = healthy_voxels[healthy_voxels >= median_val]
        hist_counts, bin_edges = np.histogram(upper_tail, bins=128)
        peak_bin = int(np.argmax(hist_counts))
        nawm_mode = 0.5 * (bin_edges[peak_bin] + bin_edges[peak_bin + 1])

        mode_cdf = float(np.mean(healthy_voxels <= nawm_mode))
        q_low = max(0.01, mode_cdf - stripe_half_width_quantile)
        q_high = min(0.99, mode_cdf + stripe_half_width_quantile)
        low_val, high_val = np.quantile(healthy_voxels, [q_low, q_high])
        stripe_voxels = healthy_voxels[(healthy_voxels >= low_val) & (healthy_voxels <= high_val)]
        sigma = float(np.std(stripe_voxels)) if stripe_voxels.size > 20 else float(np.std(healthy_voxels))
        sigma = max(sigma, 1e-6)
        norm_arr = (arr - nawm_mode) / sigma
    elif mode == "zscore":
        mu = float(np.mean(healthy_voxels))
        sigma = max(float(np.std(healthy_voxels)), 1e-6)
        norm_arr = (arr - mu) / sigma
    else:
        raise ValueError(f"Unsupported normalization method: '{method}'")

    norm_arr = np.where(arr > 0, norm_arr, 0.0).astype(np.float32)
    out_img = sitk.GetImageFromArray(norm_arr)
    out_img.CopyInformation(image)
    return out_img


def build_pyradiomics_extractor(bin_width: float = 0.25) -> featureextractor.RadiomicsFeatureExtractor:
    """Configure an IBSI-aligned 3D PyRadiomics extractor."""
    settings: Dict[str, Any] = {
        "binWidth": bin_width,
        "resampledPixelSpacing": None,  # Handled explicitly via SimpleITK isotropic step
        "interpolator": "sitkBSpline",
        "symmetricalGLCM": True,
        "force2D": False,
        "normalize": False,  # Handled explicitly via tumor-excluded WhiteStripe/Z-score
    }
    extractor = featureextractor.RadiomicsFeatureExtractor(**settings)
    extractor.disableAllFeatures()
    for feature_class in ("shape", "firstorder", "glcm", "glrlm", "glszm", "ngtdm"):
        extractor.enableFeatureClassByName(feature_class)
    return extractor


def compute_compartment_volume_ratios(
    seg_image: sitk.Image,
) -> Dict[str, float]:
    """Compute clinically interpretable 3D habitat volume biomarkers (cm^3 and ratios)."""
    seg_arr = sitk.GetArrayFromImage(seg_image)
    sx, sy, sz = seg_image.GetSpacing()
    voxel_cm3 = (sx * sy * sz) / 1000.0

    necrotic_cm3 = float(np.sum(seg_arr == 1)) * voxel_cm3
    rim_cm3 = float(np.sum(seg_arr == 2)) * voxel_cm3
    edema_cm3 = float(np.sum(seg_arr == 3)) * voxel_cm3
    core_cm3 = necrotic_cm3 + rim_cm3
    whole_cm3 = core_cm3 + edema_cm3

    return {
        "habitat_vol_necrotic_core_cm3": necrotic_cm3,
        "habitat_vol_enhancing_rim_cm3": rim_cm3,
        "habitat_vol_flair_edema_cm3": edema_cm3,
        "habitat_vol_tumor_core_cm3": core_cm3,
        "habitat_vol_whole_tumor_cm3": whole_cm3,
        "habitat_ratio_necrosis_to_rim": necrotic_cm3 / max(rim_cm3, 0.05),
        "habitat_ratio_edema_to_core": edema_cm3 / max(core_cm3, 0.05),
        "habitat_fraction_enhancing_of_whole": rim_cm3 / max(whole_cm3, 0.05),
    }


def extract_subject_habitat_features(
    case_row: pd.Series,
    extractor: featureextractor.RadiomicsFeatureExtractor,
    normalization: str = "whitestripe",
    spacing_mm: float = 1.0,
    apply_n4: bool = True,
) -> Dict[str, float]:
    """Preprocess available sequences and extract 3D PyRadiomics across all 3 GBM habitats."""
    target_spacing = (spacing_mm, spacing_mm, spacing_mm)
    seg_raw = sitk.ReadImage(str(case_row["seg_path"]))
    seg_iso = resample_isotropic(seg_raw, target_spacing=target_spacing, is_label=True)
    seg_arr = sitk.GetArrayFromImage(seg_iso)

    features: Dict[str, float] = compute_compartment_volume_ratios(seg_iso)

    for seq_name, col_name in SEQUENCE_COLUMNS.items():
        if col_name not in case_row or pd.isna(case_row[col_name]) or not str(case_row[col_name]).strip():
            continue

        img_path = pathlib.Path(str(case_row[col_name]))
        if not img_path.exists():
            LOGGER.warning("Skipping missing %s volume at %s", seq_name, img_path)
            continue

        img_raw = sitk.ReadImage(str(img_path))
        img_iso = resample_isotropic(img_raw, target_spacing=target_spacing, is_label=False)

        # Quantitative ADC / rCBV maps skip N4 coil correction and keep physical/relative scaling
        is_quantitative = seq_name in ("adc", "rcbv")
        if apply_n4 and not is_quantitative:
            img_iso = apply_n4_bias_correction(img_iso)

        seq_norm_mode = "zscore" if is_quantitative and normalization != "none" else normalization
        if seq_name == "adc":
            seq_norm_mode = "none"
        img_prep = normalize_intensity(img_iso, seg_iso, method=seq_norm_mode)

        for label_id, habitat_slug in HABITAT_LABELS.items():
            voxel_count = int(np.sum(seg_arr == label_id))
            if voxel_count < 15:
                continue

            raw_result = extractor.execute(img_prep, seg_iso, label=label_id)
            for key, val in raw_result.items():
                if not key.startswith("original_"):
                    continue
                # Shape is identical across sequences; keep shape features once from T1c
                if key.startswith("original_shape_") and seq_name != "t1c":
                    continue
                clean_key = f"{seq_name}__{habitat_slug}__{key.replace('original_', '')}"
                features[clean_key] = float(np.asarray(val).item())

    return features


class SpearmanCollinearityPruner(BaseEstimator, TransformerMixin):
    """Fit-only-on-train Spearman rank correlation filter removing redundant radiomic features."""

    def __init__(self, threshold: float = 0.90) -> None:
        self.threshold = threshold
        self.keep_indices_: Optional[np.ndarray] = None

    def fit(self, X: np.ndarray, y: Optional[np.ndarray] = None) -> "SpearmanCollinearityPruner":
        df = pd.DataFrame(X)
        corr = df.corr(method="spearman").abs().fillna(0.0).to_numpy()
        n_features = corr.shape[0]
        drop_mask = np.zeros(n_features, dtype=bool)
        for i in range(n_features):
            if drop_mask[i]:
                continue
            for j in range(i + 1, n_features):
                if corr[i, j] > self.threshold:
                    drop_mask[j] = True
        self.keep_indices_ = np.flatnonzero(~drop_mask)
        return self

    def transform(self, X: np.ndarray) -> np.ndarray:
        if self.keep_indices_ is None:
            raise RuntimeError("SpearmanCollinearityPruner must be fitted before transform().")
        return X[:, self.keep_indices_]


def run_nested_grouped_cv(
    feature_df: pd.DataFrame,
    labels: np.ndarray,
    groups: np.ndarray,
    outer_splits: int = 5,
    inner_splits: int = 4,
    random_state: int = 42,
) -> Tuple[np.ndarray, List[Dict[str, Any]]]:
    """
    Execute leakage-free nested StratifiedGroupKFold cross-validation.

    All imputation, variance pruning, Spearman collinearity filtering, Z-scaling,
    hyperparameter tuning, and Platt probability calibration occur strictly inside
    each outer training fold, ensuring zero patient- or institution-level leakage.
    """
    X = feature_df.to_numpy(dtype=np.float64)
    y = np.asarray(labels, dtype=int)
    grp = np.asarray(groups)

    unique_groups = np.unique(grp)
    if unique_groups.size < outer_splits:
        raise ValueError(
            f"Require at least {outer_splits} distinct patient/site groups; got {unique_groups.size}."
        )

    outer_cv = StratifiedGroupKFold(
        n_splits=outer_splits, shuffle=True, random_state=random_state
    )
    oof_probs = np.full(shape=y.shape[0], fill_value=np.nan, dtype=np.float64)
    fold_metrics: List[Dict[str, Any]] = []

    base_pipeline = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            ("variance", VarianceThreshold(threshold=1e-5)),
            ("collinearity", SpearmanCollinearityPruner(threshold=0.90)),
            ("scaler", StandardScaler()),
            (
                "clf",
                LogisticRegression(
                    penalty="elasticnet",
                    solver="saga",
                    class_weight="balanced",
                    max_iter=3000,
                    random_state=random_state,
                ),
            ),
        ]
    )

    param_grid = {
        "clf__C": [0.05, 0.2, 1.0, 3.0],
        "clf__l1_ratio": [0.3, 0.7, 1.0],
    }

    for fold_idx, (train_idx, test_idx) in enumerate(outer_cv.split(X, y, grp), start=1):
        train_groups = set(grp[train_idx].tolist())
        test_groups = set(grp[test_idx].tolist())
        if train_groups & test_groups:
            raise AssertionError("CRITICAL LEAKAGE: overlapping patient/site groups across CV split!")

        inner_cv = GroupKFold(n_splits=min(inner_splits, len(train_groups)))
        search = GridSearchCV(
            estimator=base_pipeline,
            param_grid=param_grid,
            scoring="roc_auc",
            cv=inner_cv,
            n_jobs=1,
            refit=True,
        )
        search.fit(X[train_idx], y[train_idx], groups=grp[train_idx])

        # Group-aware inner splitter for Platt calibration so multi-timepoint patient
        # scans never straddle calibration train/validation folds.
        X_tr, y_tr, grp_tr = X[train_idx], y[train_idx], grp[train_idx]
        if len(train_groups) >= 3:
            n_cal_splits = min(3, len(train_groups))
            min_class_count = int(np.min(np.bincount(y_tr)))
            if min_class_count >= n_cal_splits:
                cal_splitter = StratifiedGroupKFold(
                    n_splits=n_cal_splits, shuffle=True, random_state=random_state
                )
            else:
                cal_splitter = GroupKFold(n_splits=n_cal_splits)
            cal_cv: Any = list(cal_splitter.split(X_tr, y_tr, grp_tr))
        else:
            cal_cv = 2

        calibrated = CalibratedClassifierCV(
            estimator=search.best_estimator_,
            method="sigmoid",
            cv=cal_cv,
        )
        calibrated.fit(X_tr, y_tr)

        fold_probs = calibrated.predict_proba(X[test_idx])[:, 1]
        oof_probs[test_idx] = fold_probs

        fold_auc = (
            float(roc_auc_score(y[test_idx], fold_probs))
            if np.unique(y[test_idx]).size > 1
            else float("nan")
        )
        fold_brier = float(brier_score_loss(y[test_idx], fold_probs))
        fold_metrics.append(
            {
                "fold": fold_idx,
                "nTrain": int(train_idx.size),
                "nTest": int(test_idx.size),
                "nTestGroups": len(test_groups),
                "auroc": round(fold_auc, 4) if not np.isnan(fold_auc) else None,
                "brierScore": round(fold_brier, 4),
                "bestParams": search.best_params_,
            }
        )
        LOGGER.info(
            "Outer Fold %d/%d | Test Groups=%d | AUROC=%.3f | Brier=%.3f",
            fold_idx,
            outer_splits,
            len(test_groups),
            fold_auc,
            fold_brier,
        )

    return oof_probs, fold_metrics


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Extract N4ITK + WhiteStripe/Z-score 3D habitat PyRadiomics features and run leakage-free nested GroupKFold CV."
    )
    parser.add_argument(
        "--cohort-csv",
        type=pathlib.Path,
        required=True,
        help="CSV listing patient_id, site_id, label, seg_path, t1c_path, flair_path, [t2_path, rcbv_path, adc_path]",
    )
    parser.add_argument(
        "--out-dir",
        type=pathlib.Path,
        default=pathlib.Path("./radiomics_baseline_out"),
        help="Output directory for habitat features, out-of-fold predictions, and CV audit JSON",
    )
    parser.add_argument(
        "--normalization",
        choices=("whitestripe", "zscore", "none"),
        default="whitestripe",
        help="Brain MRI intensity normalization mode (default: whitestripe)",
    )
    parser.add_argument(
        "--spacing-mm",
        type=float,
        default=1.0,
        help="Isotropic resampling voxel spacing in mm (default: 1.0)",
    )
    parser.add_argument(
        "--no-n4",
        action="store_true",
        help="Disable N4ITK B1 bias-field correction (for sensitivity ablation studies)",
    )
    parser.add_argument(
        "--group-col",
        default="patient_id",
        help="Grouping column for leakage-free CV ('patient_id' or 'site_id' for leave-site-out)",
    )
    parser.add_argument(
        "--outer-folds",
        type=int,
        default=5,
        help="Number of outer StratifiedGroupKFold splits (default: 5)",
    )
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
    )
    args = build_arg_parser().parse_args(argv)

    cohort_df = pd.read_csv(args.cohort_csv)
    required_cols = {"patient_id", "label", "seg_path", "t1c_path", "flair_path"}
    missing = required_cols - set(cohort_df.columns)
    if missing:
        raise ValueError(f"Cohort CSV missing required columns: {sorted(missing)}")
    if args.group_col not in cohort_df.columns:
        raise ValueError(f"Grouping column '{args.group_col}' not present in cohort CSV.")

    extractor = build_pyradiomics_extractor()
    extracted_rows: List[Dict[str, float]] = []

    LOGGER.info(
        "Extracting 3D multi-habitat PyRadiomics across %d subjects (norm=%s, spacing=%.1fmm, N4=%s)...",
        len(cohort_df),
        args.normalization,
        args.spacing_mm,
        not args.no_n4,
    )

    for _, row in cohort_df.iterrows():
        subj_feats = extract_subject_habitat_features(
            case_row=row,
            extractor=extractor,
            normalization=args.normalization,
            spacing_mm=args.spacing_mm,
            apply_n4=not args.no_n4,
        )
        extracted_rows.append(subj_feats)

    feature_matrix = pd.DataFrame(extracted_rows)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    full_feature_table = pd.concat(
        [cohort_df[["patient_id", "label"]].reset_index(drop=True), feature_matrix],
        axis=1,
    )
    features_csv_path = args.out_dir / "habitat_pyradiomics_features.csv"
    full_feature_table.to_csv(features_csv_path, index=False)

    oof_probs, fold_summaries = run_nested_grouped_cv(
        feature_df=feature_matrix,
        labels=cohort_df["label"].to_numpy(),
        groups=cohort_df[args.group_col].to_numpy(),
        outer_splits=args.outer_folds,
    )

    oof_df = pd.DataFrame(
        {
            "patient_id": cohort_df["patient_id"],
            "group_id": cohort_df[args.group_col],
            "y_true": cohort_df["label"].astype(int),
            "y_prob": np.round(oof_probs, 6),
        }
    )
    oof_path = args.out_dir / "internal_oof_predictions.csv"
    oof_df.to_csv(oof_path, index=False)

    overall_auc = float(roc_auc_score(oof_df["y_true"], oof_df["y_prob"]))
    audit_report = {
        "pipeline": "GBM-Radiogenomics-Hub 3D Habitat PyRadiomics Baseline",
        "normalization": args.normalization,
        "isotropicSpacingMm": args.spacing_mm,
        "n4BiasFieldCorrection": not args.no_n4,
        "groupColumn": args.group_col,
        "leakageFree": True,
        "nCases": int(len(cohort_df)),
        "nFeaturesExtracted": int(feature_matrix.shape[1]),
        "overallOofAuroc": round(overall_auc, 4),
        "folds": fold_summaries,
    }
    report_path = args.out_dir / "cv_audit_summary.json"
    report_path.write_text(json.dumps(audit_report, indent=2), encoding="utf-8")

    LOGGER.info("Saved 3D habitat features -> %s", features_csv_path)
    LOGGER.info("Saved out-of-fold predictions -> %s (AUROC=%.4f)", oof_path, overall_auc)
    return 0


if __name__ == "__main__":
    sys.exit(main())
