import { getDocument, GlobalWorkerOptions } from "./vendor/pdfjs/pdf.min.mjs";
GlobalWorkerOptions.workerSrc = new URL(
  "./vendor/pdfjs/pdf.worker.min.mjs",
  import.meta.url,
).href;
export function openPDF(source) {
  return getDocument({
    ...source,
    isEvalSupported: false,
    enableXfa: false,
    standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
    wasmUrl: "/vendor/pdfjs/wasm/",
  }).promise;
}
export async function renderPDF(doc, number, width) {
  const page = await doc.getPage(number);
  const base = page.getViewport({ scale: 1 });
  // Bound both axes for unusually tall pages.
  const scale = Math.min(width / base.width, 5000 / base.height);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport, background: "white" }).promise;
  return canvas;
}
