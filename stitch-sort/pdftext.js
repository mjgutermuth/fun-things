/* stitch-sort PDF reader: turns an uploaded PDF into plain text for the pattern box.
 *
 * pdf.js is loaded from a CDN only when someone opens a PDF, so the page stays light.
 * The text that comes out is one line per printed line; core.js's prepareLines already
 * re-joins wrapped sentences and drops page numbers and chart labels.
 */
(function (root) {
  'use strict';

  const PDFJS_VERSION = '4.10.38';
  const PDFJS_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/`;

  /**
   * Rebuild printed lines from pdf.js text items.
   * Items carry their position in transform[4] (x) and transform[5] (y, from the bottom).
   */
  function itemsToLines(items) {
    const pieces = items
      .filter(it => it.str && it.str.trim())
      .map(it => {
        const h = Math.abs(it.height || (it.transform && it.transform[3]) || 10);
        return { str: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, h };
      })
      .sort((a, b) => b.y - a.y || a.x - b.x);

    const lines = [];
    for (const p of pieces) {
      const cur = lines[lines.length - 1];
      // Same printed line if the baselines are close (superscripts and mixed fonts wobble a little).
      if (cur && Math.abs(cur.y - p.y) <= Math.max(cur.h, p.h) * 0.5) cur.items.push(p);
      else lines.push({ y: p.y, h: p.h, items: [p] });
    }

    // A wide gap on one baseline means separate columns (a chart key beside the rows, a table):
    // those become separate lines rather than one run-on line.
    const out = [];
    for (const line of lines) {
      const its = line.items.sort((a, b) => a.x - b.x);
      let cur = '', end = null;
      for (const it of its) {
        const gap = end == null ? 0 : it.x - end;
        if (end != null && gap > it.h * 2.5) { out.push(cur); cur = ''; }
        else if (end != null && !/\s$/.test(cur) && !/^\s/.test(it.str) && gap > it.h * 0.15) cur += ' ';
        cur += it.str;
        end = it.x + it.w;
      }
      out.push(cur);
    }
    return out.map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }

  let libPromise = null;
  function loadLib() {
    if (!libPromise) {
      libPromise = import(PDFJS_BASE + 'pdf.min.mjs').then(lib => {
        lib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'pdf.worker.min.mjs';
        return lib;
      }).catch(e => { libPromise = null; throw e; });
    }
    return libPromise;
  }

  /** Friendly errors the UI can show as they are. */
  class PdfError extends Error {}

  /**
   * Read a File into { text, pages, imagePages }.
   * imagePages lists the pages that have pictures on them (possibly charts).
   */
  async function extract(file) {
    let lib;
    try { lib = await loadLib(); }
    catch (e) { throw new PdfError("Couldn't load the PDF reader. Check your internet connection and try again."); }

    let doc;
    try {
      doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    } catch (e) {
      if (e && e.name === 'PasswordException') throw new PdfError('This PDF is password-protected. Open it, copy the pattern text, and paste it here instead.');
      throw new PdfError("Couldn't read this file. Is it a PDF?");
    }

    const IMG = new Set([lib.OPS.paintImageXObject, lib.OPS.paintInlineImageXObject, lib.OPS.paintImageXObjectRepeat].filter(x => x != null));
    const pageTexts = [], imagePages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pageTexts.push(itemsToLines(content.items).join('\n'));
      try {
        const ops = await page.getOperatorList();
        if (ops.fnArray.some(f => IMG.has(f))) imagePages.push(n);
      } catch (e) { /* pictures are only for the hint */ }
      page.cleanup();
    }
    const pages = doc.numPages;
    doc.destroy();

    const text = pageTexts.join('\n').trim();
    if (text.replace(/\s/g, '').length < 50) {
      throw new PdfError(imagePages.length
        ? "This PDF looks like a scan (pictures of pages, not text), so there's nothing to read. If you can copy text from it in your PDF viewer, paste that here instead."
        : "Couldn't find any text in this PDF.");
    }
    return { text, pages, imagePages };
  }

  const api = { itemsToLines, extract, PdfError };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StitchSortPDF = api;
})(typeof window !== 'undefined' ? window : globalThis);
