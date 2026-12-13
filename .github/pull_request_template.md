## Summary of Changes

Briefly describe what this Pull Request adds or updates:
- [ ] **Benchmark Leaderboard** (`data/benchmarks.json`)
- [ ] **Living Literature / Clinical Trial Observatory** (`data/observatory.json`)
- [ ] **Public Cohort Metadata** (`data/cohorts.json`)
- [ ] **Visual Phenotype Atlas / Pathway / Spatial Habitats** (`data/visual-reference.json`, `data/pathway-stages.json`, `data/spatial-habitats.json`)
- [ ] **Core NIfTI / Simulation Engine / Web Workstation UI** (`src/core/`, `src/web/`, `pipelines/`)

## Methodological & Clinical Quality Checklist

- [ ] **WHO CNS5 Alignment**: Molecular definitions distinguish *Glioblastoma, IDH-wildtype (CNS WHO Grade 4)* from *Astrocytoma, IDH-mutant, Grade 4*.
- [ ] **Leakage-Free Verification** (for benchmark additions): Confirmed strict patient-level split hygiene, external validation reporting, and calibration ECE where available.
- [ ] **GitHub Pages Subpath Compatibility**: All web assets, ES module imports, and `fetch()` calls use relative `./` paths (zero root-absolute `/...` paths or external CDN dependencies).

## Local Verification

- [ ] `npm run validate` passes with 0 schema errors
- [ ] `npm test` passes all unit and web-build tests
- [ ] `npm run build` outputs a clean static bundle in `dist/`
