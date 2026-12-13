# GBM Radiogenomics Hub

**Live Interactive Workstation:** [https://prazg.github.io/gbm-radiogenomics-hub/](https://prazg.github.io/gbm-radiogenomics-hub/) • **Repository:** [https://github.com/prazg/gbm-radiogenomics-hub](https://github.com/prazg/gbm-radiogenomics-hub)  
**Central Open-Science & Clinical AI Observatory:** [https://prazg.github.io/](https://prazg.github.io/)  
**Author:** **Dr Prajwal Ghimire** (`@prazg`) — *Neurosurgeon-Scientist · Cancer AI & Radiogenomics Researcher*  
**Affiliations:** Postdoctoral Researcher @ The Francis Crick Institute · PhD in AI / Cancer Imaging / Radiogenomics @ King's College London (KCL-BMEIS) · Neurosurgery @ King's College Hospital, London · Scientist @ NAAMII Nepal

**Standalone WHO CNS5 Multi-Omic & 3D Neuroimaging Interactive Reference Workstation, Multi-Cohort Harmonizer, Open Benchmark Leaderboard, Spatial Heterogeneity/Dosiomics Explorer, Explainability Sandbox, and Living Observatory.**

Built with **100% pure standard ES Modules (`.mjs`)** and **zero runtime npm or external CDN dependencies** so the entire workstation runs offline, inside air-gapped hospital/research networks, and seamlessly on **GitHub Pages** (`https://prazg.github.io/gbm-radiogenomics-hub/`).

---

## Tailored Entry Points by Audience Role

The Web Hub features a **Global Audience Role Switcher** at the top of the workstation (`All Roles`, `DL Researchers`, `Clinicians & Neuro-Oncologists`, `Neuroradiologists`, `Community`) that highlights your primary modules, filters visual phenotypes & literature, and surfaces role-tailored takeaways.

### 1. For Deep Learning & Computational Researchers
- **Multi-Cohort Metadata Harmonizer (`#cohorts`)**: Query across `UPenn-GBM`, `TCGA-GBM`, `CPTAC-GBM`, `Ivy-GAP`, `UCSF-PDGM`, `BraTS-Molecular`, and `GLASS` by required multiparametric MRI sequences (`T1c`, `FLAIR`, `T2`, `rCBV`, `ADC`), omics assays (`RNA-seq`, `WES`, `Methylation`, `Proteomics`), `RT-DOSE`, and `WSI`, then export reproducible JSON/CSV manifests and a ready-to-run **Python TCIA/GDC fetcher**.
- **Open Benchmark & Living Leaderboard (`#benchmarks`)**: Audit internal cross-validation vs. independent external test generalization gaps (`Δ = Internal − External`), calibration error (`ECE`), and strict patient-level leakage hygiene across MGMT methylation, EGFR amplification, survival C-index, pseudoprogression, and transcriptional subtyping.
- **Preprocessing Sensitivity & SHAP Sandbox (`#sandbox`)**: Quantify how WhiteStripe vs. Z-score normalization, N4 bias correction, skull-strip margins, isotropic voxel spacing (`1–3 mm³`), and mask erosion/dilation shift feature Intraclass Correlation (`ICC`) and diverging SHAP attributions.

### 2. For Clinicians & Neuro-Oncologists / Radiation Oncologists
- **6-Stage Patient-Pathway Navigator (`#pathway`)**: Walk through pre-operative differential diagnosis, stereotactic biopsy targeting, WHO CNS5 molecular stratification (*IDH-wildtype GBM* vs. *IDH-mutant Grade 4 Astrocytoma*), radiotherapy planning, early post-chemoradiation pseudoprogression vs. true progression, and longitudinal recurrence (`GLASS`).
- **Spatial Intratumoral Heterogeneity & Dosiomics Explorer (`#spatial`)**: Model Simultaneous Integrated Boost (`54–72 Gy`) and CTV (`40–54 Gy`) prescriptions in 30 fractions (`BED10`), linking Ivy-GAP anatomic niches (`Necrotic Core`, `Hypoxic Rim`, `Enhancing Rim`, `Cellular Tumor`, `Infiltrating FLAIR`, `Leading Edge`) to pathway Z-scores (`Hypoxia`, `Angiogenesis`, `Mesenchymal`, `Proliferation`, `MGMT Repair`, `Immune`).
- **Living Clinical Trial & Literature Observatory (`#observatory`)**: Filter prospective and multi-center externally validated radiogenomics studies and registered `ClinicalTrials.gov` (`NCT`) trials.

### 3. For Neuroradiologists
- **3-Plane Synchronized NIfTI-1 Workstation (`#visual-hub`)**: Inspect Axial, Coronal, and Sagittal views of WHO CNS5 exemplar cases across `T1c`, `FLAIR`, `T2`, `rCBV`, and `ADC` with interactive Window/Level controls, tumor habitat segmentation (`Necrotic Core`, `Enhancing Rim`, `Infiltrative FLAIR`), `60 Gy / 46 Gy` RT isodose contours, stereotactic biopsy jump reticles, or **drag-and-drop local `.nii` / `.nii.gz` scans** (parsed 100% locally in browser memory with zero PHI upload).
- **Radiogenomic Visual Phenotype Reference Atlas (`#visual-hub`)**: Review sensitivity/specificity caveats and clinical actions for classic signs (*T2-FLAIR Mismatch*, *rCBV Hyperperfusion Hotspot*, *Subventricular Zone Contact*, *Thick Irregular Ring Enhancement*), and load each sign directly into the 3D viewer with one click.

### 4. For the Open-Science Community & Data Curators
- **Schema-Gated Benchmark & Observatory Contributions**: Generate valid `data/benchmarks.json` records directly from the interactive **Generate Benchmark PR JSON** modal in the Web Hub or via `.github/ISSUE_TEMPLATE/benchmark-submission.yml`.
- **Automated Weekly Evidence Sync**: `.github/workflows/update-observatory.yml` runs every Monday on GitHub Actions to index new GBM radiogenomics publications and clinical trials and open a review-gated Pull Request.

---

## Quick Start (Local Development & Verification)

Requires **Node.js 20+** (tested on Node.js 22 & 24). Zero `npm install` packages are required.

```bash
# 1. Generate deterministic compressed 3D NIfTI-1 exemplar volumes (.nii.gz)
npm run generate-volumes

# 2. Validate all curated JSON datasets & schemas
npm run validate

# 3. Run full Node.js unit, engine, NIfTI, and subpath-safe web build tests
npm test

# 4. Build standalone static GitHub Pages bundle into ./dist
npm run build
```

To preview `./dist` locally with any static server (for example `npx serve dist` or VS Code Live Server), open the served root URL in any modern browser.

---

## Architecture & Repository Layout

```text
gbm-radiogenomics-hub/
├── .github/
│   ├── ISSUE_TEMPLATE/benchmark-submission.yml
│   ├── pull_request_template.md
│   └── workflows/
│       ├── deploy-pages.yml         # Official GitHub Pages artifact build & deployment
│       ├── validate-pr.yml          # Schema, leakage hygiene & test gate on PRs
│       └── update-observatory.yml   # Weekly automated literature & ClinicalTrials.gov PR sync
├── data/
│   ├── audiences.json               # 4 role profiles, primary modules & takeaways
│   ├── visual-reference.json        # Neuroradiologist & clinician visual phenotype cards
│   ├── pathway-stages.json          # 6-stage WHO CNS5 clinical pathway definitions
│   ├── cohorts.json                 # 7 harmonized public multi-omic GBM collections
│   ├── benchmarks.json              # Internal vs external leaderboard models & ECE
│   ├── spatial-habitats.json        # 6 concentric GBM habitats & pathway Z-scores
│   ├── observatory.json             # Curated publications & ClinicalTrials.gov records
│   └── volumes/                     # Manifest + 3D multiparametric .nii.gz exemplar cases
├── pipelines/                       # Reference harmonization & evaluation workflow templates
├── schemas/                         # JSON schemas enforcing dataset & PR integrity
├── scripts/
│   ├── generate-exemplar-volumes.mjs
│   ├── validate-repo.mjs
│   ├── update-observatory.mjs
│   └── build-site.mjs               # Copies relative web, core, data & schemas -> dist/
├── src/
│   ├── core/
│   │   ├── nifti.mjs                # Pure JS NIfTI-1 parser/writer, gzip stream & 2D RGBA slicer
│   │   ├── engines.mjs              # Cohort harmonizer, ranker, BED10 dosiomics & SHAP simulator
│   │   └── validators.mjs           # Strict zero-dependency dataset validators
│   └── web/
│       ├── index.html               # Semantic 7-module clinical workstation UI
│       ├── styles.css               # Dark-slate PACS neuroimaging theme (zero external CDNs)
│       └── app.mjs                  # Interactive 3-plane canvas & analytics controller
└── tests/                           # Node.js built-in test suites (node --test)
```

---

## Deploying on GitHub Pages

The application uses strictly relative asset, module, and data URLs (`./styles.css`, `./app.mjs`, `./core/*.mjs`, `./data/*.json`) plus `.nojekyll`, so it works out-of-the-box at both custom root domains and project subpaths (`https://<username>.github.io/<repo-name>/`).

1. Push this repository to GitHub with `main` as the default branch.
2. Open **Settings → Pages** in your GitHub repository.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Push to `main` (or trigger **Deploy GBM Radiogenomics Hub to GitHub Pages** manually from the **Actions** tab).
5. GitHub Actions will generate exemplar `.nii.gz` volumes, run `npm run validate` and `npm test`, bundle `./dist` via `scripts/build-site.mjs`, and publish your live interactive workstation!

---

## Related Neuro-Oncology & Radiogenomics Ecosystem (`prazg.github.io`)

Part of Dr Prajwal Ghimire's [Central Open-Science & Clinical AI Observatory](https://prazg.github.io/):
- **[DECIPHER-GBM](https://github.com/prazg/DECIPHER-GBM):** Hybrid deep learning radiogenomic framework learning glioblastoma immune phenotypes from whole-brain MRI.
- **[PRECISE_GBM](https://github.com/prazg/PRECISE_GBM):** Multimodal predictive radiomics integrating MRI radiomics, genomics, and immune signatures in IDH-wildtype glioblastoma.
- **[PRECISE-GAN](https://github.com/prazg/PRECISE-GAN):** Synthetic FLAIR brain MRI generation pipeline using GANs.
- **[Deep-Features-Nifti-Network-DEN](https://github.com/prazg/Deep-Features-Nifti-Network-DEN):** 3D volumetric CNN feature extraction from segmented NIfTI glioblastoma MRI scans.
- **[OpenNeuroOnc](https://prazg.github.io/open-neuroonc/)** · **[NeuroScope-RANO](https://prazg.github.io/neuroscope-rano/)** · **[CNS5-Audit](https://prazg.github.io/cns5-audit/)** · **[OpenNeuroAtlas](https://prazg.github.io/openneuroatlas/)** · **[Brain Trials Finder](https://prazg.github.io/brain_trials_finder/)**

---

## Clinical & Research Disclaimer (Non-SaMD)

GBM Radiogenomics Hub is an open-source scientific, educational, and methodological benchmarking resource (Non-SaMD). It is **not** a certified or cleared clinical diagnostic medical device and must not be used for direct patient diagnosis or treatment decisions without qualified neuro-oncology, neuroradiology, and neuropathology review.

## License

Released under the [MIT License](./LICENSE) © 2026 Dr Prajwal Ghimire. See [CONTRIBUTING.md](./CONTRIBUTING.md) and [CITATION.cff](./CITATION.cff).
