import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

function copyDirectoryRecursive(srcDir, destDir, copiedList = []) {
  if (!fs.existsSync(srcDir)) {
    return copiedList;
  }
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryRecursive(srcPath, destPath, copiedList);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      copiedList.push(destPath);
    }
  }
  return copiedList;
}

/**
 * Builds the standalone GitHub Pages bundle with relative ES module & asset structure.
 *
 * Layout generated in `outDir`:
 *   - index.html, styles.css, app.mjs (from src/web/*)
 *   - core/*.mjs                      (from src/core/*)
 *   - data/**                         (from data/**)
 *   - schemas/**                      (from schemas/**)
 *   - .nojekyll
 */
export async function buildSite({ rootDir = DEFAULT_ROOT, outDir } = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedOut = path.resolve(outDir || path.join(resolvedRoot, 'dist'));

  const webDir = path.join(resolvedRoot, 'src', 'web');
  if (!fs.existsSync(webDir)) {
    throw new Error(`Missing web source directory: ${webDir}`);
  }

  fs.rmSync(resolvedOut, { recursive: true, force: true });
  fs.mkdirSync(resolvedOut, { recursive: true });

  const copiedFiles = [];
  copyDirectoryRecursive(webDir, resolvedOut, copiedFiles);
  copyDirectoryRecursive(path.join(resolvedRoot, 'src', 'core'), path.join(resolvedOut, 'core'), copiedFiles);
  copyDirectoryRecursive(path.join(resolvedRoot, 'data'), path.join(resolvedOut, 'data'), copiedFiles);
  copyDirectoryRecursive(path.join(resolvedRoot, 'schemas'), path.join(resolvedOut, 'schemas'), copiedFiles);

  const noJekyllPath = path.join(resolvedOut, '.nojekyll');
  fs.writeFileSync(noJekyllPath, '', 'utf8');
  copiedFiles.push(noJekyllPath);

  return {
    rootDir: resolvedRoot,
    outDir: resolvedOut,
    fileCount: copiedFiles.length,
    copiedFiles
  };
}

const isDirectCli =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectCli) {
  const args = process.argv.slice(2);
  let customOutDir;
  const outIdx = args.indexOf('--out');
  if (outIdx !== -1 && args[outIdx + 1]) {
    customOutDir = args[outIdx + 1];
  }

  buildSite({ rootDir: DEFAULT_ROOT, outDir: customOutDir })
    .then((res) => {
      console.log(`[build-site] Built ${res.fileCount} files into ${res.outDir}`);
    })
    .catch((err) => {
      console.error('[build-site] Build failed:', err);
      process.exitCode = 1;
    });
}
