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

  /**
   * One printed line as text. A wide gap (a key beside the rows, a table's columns) becomes a tab,
   * so the pattern reader can tell table cells apart; it decides whether they're one line or several.
   */
  function lineTexts(line) {
    let cur = '', end = null;
    for (const it of line.items.sort((a, b) => a.x - b.x)) {
      const gap = end == null ? 0 : it.x - end;
      if (end != null && gap > it.h * 2.5) cur = cur.replace(/\s+$/, '') + '\t';
      else if (end != null && !/\s$/.test(cur) && !/^\s/.test(it.str) && gap > it.h * 0.15) cur += ' ';
      cur += it.str;
      end = it.x + it.w;
    }
    return [cur];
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
    // Both sides need real prose: a size table's number columns leave a gap like a gutter, but
    // its right side is all numbers and units ("50  58  sts").
    const proseLines = side => groupLines(pieces.filter(side))
      .filter(l => (l.items.map(p => p.str).join(' ').match(/[A-Za-z]{2,}/g) || []).length >= 3).length;
    if (proseLines(p => p.x + p.w <= g) < 3 || proseLines(p => p.x >= g) < 3) return null;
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
    // A big vertical gap (a new paragraph, a heading, the next block) becomes a blank line,
    // so the pattern reader won't join across it.
    const withBreaks = ls => {
      const out = [];
      ls.forEach((l, i) => {
        if (i && ls[i - 1].y - l.y > Math.max(ls[i - 1].h, l.h) * 1.9) out.push('');
        out.push(...lineTexts(l).map(tidy).filter(Boolean));
      });
      return out;
    };
    if (g == null) return withBreaks(lines);

    const out = [];
    let left = [], right = [];
    const flush = () => {
      out.push(...withBreaks(left));
      if (left.length && right.length) out.push('');   // the right column is a new block
      out.push(...withBreaks(right));
      left = []; right = [];
    };
    for (const line of lines) {
      if (line.items.some(p => p.x < g - 0.5 && p.x + p.w > g + 0.5)) { flush(); out.push(...withBreaks([line])); continue; }
      const l = line.items.filter(p => p.x < g), r = line.items.filter(p => p.x >= g);
      if (l.length) left.push({ ...line, items: l });
      if (r.length) right.push({ ...line, items: r });
    }
    flush();
    return out.filter((l, i) => l || (i > 0 && out[i - 1]));   // no doubled blank lines
  }
  // A superscript fraction loses its raise in the text: "3¾" comes out as "33/4", "14¼" as "141/4".
  const FRAC = { '1/2': '½', '1/4': '¼', '3/4': '¾', '1/8': '⅛', '3/8': '⅜', '5/8': '⅝', '7/8': '⅞' };
  const tidy = s => s.split('\t').map(c => c.replace(/\s+/g, ' ').trim()
    .replace(/\b(\d+)([1357]\/[248])\b/g, (m, whole, f) => FRAC[f] ? whole + FRAC[f] : m)).filter(Boolean).join('\t');

  /**
   * All pages as one text. Lines that repeat on most pages (running headers and footers like
   * "Pattern Name ~ 5") are dropped; numbers are ignored when comparing, so page numbers don't matter.
   */
  function pagesToText(pages) {
    // (Page numbers can come out as digits or as odd control characters, so both are ignored.)
    const key = l => l.replace(/[\d\u0000-\u001f]+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
    // Only lines at the top or bottom of a page count, and never a row ("Row 3: knit." is not a footer).
    const edges = lines => { const t = lines.filter(Boolean); return [...t.slice(0, 3), ...t.slice(-3)]; };
    const seen = new Map();
    pages.forEach(lines => new Set(edges(lines).map(key)).forEach(k => seen.set(k, (seen.get(k) || 0) + 1)));
    const repeated = l => {
      const k = key(l);
      return k && pages.length >= 3 && (seen.get(k) || 0) >= Math.max(3, pages.length / 2) && k.length <= 100
        && !/^(?:rows?|rnds?|rounds?)\s*#/.test(k);
    };
    return pages.map(lines => lines.filter(l => !repeated(l)).join('\n')).join('\n').trim();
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
      pageTexts.push(itemsToLines(content.items, page.getViewport({ scale: 1 }).width));
      try {
        const ops = await page.getOperatorList();
        if (ops.fnArray.some(f => IMG.has(f))) imagePages.push(n);
      } catch (e) { /* pictures are only for the hint */ }
      page.cleanup();
    }
    const pages = doc.numPages;
    doc.destroy();

    const text = pagesToText(pageTexts);
    if (text.replace(/\s/g, '').length < 50) {
      throw new PdfError(imagePages.length
        ? "This PDF looks like a scan (pictures of pages, not text), so there's nothing to read. If you can copy text from it in your PDF viewer, paste that here instead."
        : "Couldn't find any text in this PDF.");
    }
    return { text, pages, imagePages };
  }

  const api = { itemsToLines, pagesToText, extract, PdfError };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StitchSortPDF = api;
})(typeof window !== 'undefined' ? window : globalThis);
