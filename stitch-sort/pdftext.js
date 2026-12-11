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

  /** Group pieces into printed lines by baseline (superscripts and mixed fonts wobble a little). */
  function groupLines(pieces) {
    const lines = [];
    for (const p of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
      const cur = lines[lines.length - 1];
      if (cur && Math.abs(cur.y - p.y) <= Math.max(cur.h, p.h) * 0.5) cur.items.push(p);
      else lines.push({ y: p.y, h: p.h, items: [p] });
    }
    return lines;
  }

  /** One printed line as text. A wide gap (a key beside the rows, a table) splits it into separate lines. */
  function lineTexts(line) {
    const out = [];
    let cur = '', end = null;
    for (const it of line.items.sort((a, b) => a.x - b.x)) {
      const gap = end == null ? 0 : it.x - end;
      if (end != null && gap > it.h * 2.5) { out.push(cur); cur = ''; }
      else if (end != null && !/\s$/.test(cur) && !/^\s/.test(it.str) && gap > it.h * 0.15) cur += ' ';
      cur += it.str;
      end = it.x + it.w;
    }
    out.push(cur);
    return out;
  }

  /**
   * Where a two-column page splits: an x near the middle that (almost) no text crosses,
   * with several lines of text on each side. null for a single-column page.
   */
  function findGutter(pieces, width) {
    if (pieces.length < 10) return null;
    let best = null;
    for (let x = Math.round(width * 0.3); x <= width * 0.7; x++) {
      const crossing = pieces.filter(p => p.x < x - 0.5 && p.x + p.w > x + 0.5).length;
      if (!best || crossing < best.crossing) best = { crossing, from: x, to: x };
      else if (crossing === best.crossing && x === best.to + 1) best.to = x;
    }
    if (!best || best.crossing > pieces.length * 0.1 || best.to - best.from < 6) return null;
    const g = (best.from + best.to) / 2;
    const sideLines = side => groupLines(pieces.filter(side)).length;
    if (sideLines(p => p.x + p.w <= g) < 3 || sideLines(p => p.x >= g) < 3) return null;
    return g;
  }

  /**
   * Rebuild printed lines from pdf.js text items, in reading order.
   * Items carry their position in transform[4] (x) and transform[5] (y, from the bottom).
   * On a two-column page, each stretch between full-width lines is read left column first.
   */
  function itemsToLines(items, pageWidth) {
    const pieces = items
      .filter(it => it.str && it.str.trim())
      .map(it => {
        const h = Math.abs(it.height || (it.transform && it.transform[3]) || 10);
        return { str: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, h };
      });
    const width = pageWidth || Math.max(0, ...pieces.map(p => p.x + p.w));
    const g = findGutter(pieces, width);
    const lines = groupLines(pieces);
    if (g == null) return lines.flatMap(lineTexts).map(tidy).filter(Boolean);

    const out = [];
    let left = [], right = [];
    const flush = () => { out.push(...left, ...right); left = []; right = []; };
    for (const line of lines) {
      if (line.items.some(p => p.x < g - 0.5 && p.x + p.w > g + 0.5)) { flush(); out.push(...lineTexts(line)); continue; }
      const l = line.items.filter(p => p.x < g), r = line.items.filter(p => p.x >= g);
      if (l.length) left.push(...lineTexts({ ...line, items: l }));
      if (r.length) right.push(...lineTexts({ ...line, items: r }));
    }
    flush();
    return out.map(tidy).filter(Boolean);
  }
  const tidy = s => s.replace(/\s+/g, ' ').trim();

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
      pageTexts.push(itemsToLines(content.items, page.getViewport({ scale: 1 }).width).join('\n'));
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
