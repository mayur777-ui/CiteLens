/**
 * Copy the pdf.js worker into `public/` at install time.
 *
 * react-pdf refuses to render when the worker's version differs from the
 * pdfjs-dist it was built against — the single most common way this integration
 * breaks. Copying the worker straight out of node_modules means the two can
 * never drift, and it keeps us off a CDN (works offline, no external requests).
 */
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const publicDir = join(process.cwd(), "public");

try {
  const pdfjsRoot = dirname(require.resolve("pdfjs-dist/package.json"));
  const candidates = [
    join(pdfjsRoot, "build", "pdf.worker.min.mjs"),
    join(pdfjsRoot, "build", "pdf.worker.mjs"),
    join(pdfjsRoot, "build", "pdf.worker.min.js"),
  ];

  const source = candidates.find((candidate) => existsSync(candidate));
  if (!source) {
    throw new Error(`No worker build found under ${pdfjsRoot}/build`);
  }

  mkdirSync(publicDir, { recursive: true });
  copyFileSync(source, join(publicDir, "pdf.worker.min.mjs"));

  const { version } = require("pdfjs-dist/package.json");
  console.log(`[pdf-worker] copied pdfjs-dist@${version} worker to public/`);
} catch (error) {
  console.error("[pdf-worker] FAILED:", error.message);
  console.error("[pdf-worker] The PDF viewer will not render until this is fixed.");
  process.exitCode = 1;
}
