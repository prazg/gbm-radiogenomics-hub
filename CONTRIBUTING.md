# Contributing to GBM Radiogenomics Hub

We welcome contributions from **deep learning researchers**, **neuro-oncologists**, **radiation oncologists**, **neuroradiologists**, **neuropathologists**, and **open-science data curators**!

---

## Ways to Contribute

### 1. Submit a Model to the Open Benchmark Leaderboard (`data/benchmarks.json`)
1. Open the Web Hub and navigate to **04. Open Benchmark & Living Leaderboard → `+ Generate Benchmark PR JSON`**.
2. Enter your model architecture, MRI/omics modalities, training cohort, independent external validation cohort, internal CV score, external test score, and calibration error (`ECE`).
3. Verify **strict patient-level split hygiene**:
   - No 2D slices, patches, or longitudinal follow-up scans from the same subject may appear across training and validation/test splits.
   - Intensity normalization (e.g., WhiteStripe / Z-score), radiomic feature selection, and harmonizers (e.g., ComBat) must be fit strictly on training data.
   - WHO CNS5 *IDH-wildtype Glioblastoma* criteria must be clearly documented.
4. Append the generated JSON object to `data/benchmarks.json` and open a Pull Request (or open a **Benchmark Leaderboard Submission** GitHub Issue).

### 2. Add a Publication or Clinical Trial to the Living Observatory (`data/observatory.json`)
- Add peer-reviewed GBM radiogenomics studies or active `ClinicalTrials.gov` (`NCT`) studies to `data/observatory.json` with accurate `stageId`, `biomarkers`, `modalities`, `validationTier` (`Prospective`, `Multi-Center External`, or `Single-Center`), `sampleSize`, and `openCode` flag.

### 3. Expand Public Cohort Metadata or Visual Phenotype Cards
- Update `data/cohorts.json` when new public TCIA, GDC, CPTAC, Synapse, or Zenodo glioblastoma collections become available.
- Propose new neuroradiological visual signs in `data/visual-reference.json` with published sensitivity/specificity notes and clinical caveats.

---

## Pre-PR Verification Commands

Before opening a Pull Request, run the validation and test suite locally (Node.js 20+):

```bash
npm run generate-volumes
npm run validate
npm test
npm run build
```

### Subpath & Offline Portability Rule
To guarantee reliable deployment on GitHub Pages project URLs (`https://<org>.github.io/<repo>/`) and offline hospital workstations:
- **Never** add root-absolute local URLs (`/styles.css`, `/data/...`) in `src/web/*` — always use relative `./` paths.
- **Never** introduce external CDN runtime scripts, stylesheets, or font requests.
