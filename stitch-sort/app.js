/* stitch-sort UI */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const STORE = 'stitch-sort:v1';

  const EXAMPLES = window.StitchSortExamples.texts;
  const exampleEdge = k => (window.StitchSortExamples.settings[k] || {}).edgeN || 0;

  // ── state ──
  const state = {
    text: '',
    craft: 'auto', worked: 'auto', firstSide: 'RS', terms: 'auto',
    castOn: '', edgeN: 0, edgeType: 'stockinette', size: 0,
    style: 'abbr', repeats: 'auto', keepEdges: false,
    done: {},          // pattern hash → [row counters]
    charts: [],        // [{ name, rows: [row 1, row 2, …] each read left to right as drawn, firstSide, round }]
  };

  function load() {
    try { Object.assign(state, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch (e) { /* ignore */ }
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  function hash(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return String(h);
  }

  // ── controls ──
  function syncControls() {
    $('pattern').value = state.text;
    $('castOn').value = state.castOn;
    $('edgeN').value = state.edgeN;
    $('keepEdges').checked = state.keepEdges;
    document.querySelectorAll('.seg').forEach(seg => {
      const v = state[seg.dataset.name];
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    });
  }

  document.querySelectorAll('.seg').forEach(seg => {
    seg.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      state[seg.dataset.name] = b.dataset.v;
      seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      update();
    });
  });

  let timer = null;
  $('pattern').addEventListener('input', () => {
    state.text = $('pattern').value;
    clearTimeout(timer);
    timer = setTimeout(update, 250);
  });
  $('castOn').addEventListener('input', () => { state.castOn = $('castOn').value; update(); });
  $('edgeN').addEventListener('input', () => { state.edgeN = Math.max(0, parseInt($('edgeN').value, 10) || 0); update(); });
  $('keepEdges').addEventListener('change', () => { state.keepEdges = $('keepEdges').checked; update(); });

  $('example').addEventListener('change', () => {
    const k = $('example').value;
    if (!k) return;
    pdfStatus('');
    state.text = EXAMPLES[k];
    state.castOn = '';
    state.edgeN = exampleEdge(k);
    state.craft = 'auto'; state.worked = 'auto'; state.terms = 'auto'; state.firstSide = 'RS';
    syncControls();
    $('example').value = '';
    state.size = 0;
    update();
  });

  // ── PDF upload ──
  function pdfStatus(msg, kind) {
    const p = $('pdfStatus');
    p.textContent = msg || '';
    p.className = 'pdf-status' + (msg ? '' : ' hidden') + (kind ? ' ' + kind : '');
  }

  async function openPdf(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      pdfStatus(`"${file.name}" isn't a PDF.`, 'bad');
      return;
    }
    pdfStatus(`Reading ${file.name}…`);
    $('pdfBtn').disabled = true;
    try {
      const { text, pages, imagePages } = await StitchSortPDF.extract(file);
      state.text = text;
      state.castOn = ''; state.size = 0;
      syncControls();
      update();
      let msg = `Read ${pages} page${pages === 1 ? '' : 's'} from ${file.name}. Check the text above against your pattern: PDFs don't always come out in reading order.`;
      if (imagePages.length) {
        const where = imagePages.length === 1 ? `Page ${imagePages[0]} has a picture` : `Pages ${imagePages.join(', ')} have pictures`;
        const how = last && last.craft === 'crochet' ? 'by typing the rows out in the pattern box' : 'by hand under "charts"';
        msg += ` ${where}. If any of them are charts, they can't be read automatically, but you can enter them ${how}.`;
      }
      pdfStatus(msg, imagePages.length ? 'warn' : 'good');
    } catch (e) {
      pdfStatus(e instanceof StitchSortPDF.PdfError ? e.message : "Something went wrong reading that PDF.", 'bad');
      if (!(e instanceof StitchSortPDF.PdfError)) console.error(e);
    } finally {
      $('pdfBtn').disabled = false;
      $('pdfFile').value = '';
    }
  }

  $('pdfBtn').addEventListener('click', () => $('pdfFile').click());
  $('pdfFile').addEventListener('change', () => openPdf($('pdfFile').files[0]));
  const ta = $('pattern');
  ta.addEventListener('dragover', e => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    ta.classList.add('dropping');
  });
  ta.addEventListener('dragleave', () => ta.classList.remove('dropping'));
  ta.addEventListener('drop', e => {
    ta.classList.remove('dropping');
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    openPdf(e.dataTransfer.files[0]);
  });

  $('copyBtn').addEventListener('click', async () => {
    if (!last) return;
    const text = StitchSort.toText(last, renderOpts());
    try {
      await navigator.clipboard.writeText(text);
      flash($('copyBtn'), 'copied!');
    } catch (e) {
      flash($('copyBtn'), 'couldn\'t copy');
    }
  });
  $('printBtn').addEventListener('click', () => window.print());

  function flash(btn, msg) {
    const old = btn.textContent;
    btn.textContent = msg;
    setTimeout(() => { btn.textContent = old; }, 1400);
  }

  function renderOpts() {
    return { style: state.style, repeats: state.repeats, keepEdges: state.keepEdges };
  }

  // ── render ──
  let last = null;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function update() {
    save();
    const text = state.text.trim();
    const rowsEl = $('rows');
    rowsEl.innerHTML = '';
    $('notes').innerHTML = '';
    $('key').innerHTML = '';

    if (!text) {
      last = null;
      $('empty').classList.remove('hidden');
      $('notesBox').classList.add('hidden');
      $('keyBox').classList.add('hidden');
      $('infoBox').classList.add('hidden');
      $('tapHint').classList.add('hidden');
      $('detected').textContent = '';
      setVisibility('knit', 'flat');
      return;
    }
    $('empty').classList.add('hidden');

    const result = StitchSort.sortPattern(text, {
      craft: state.craft, worked: state.worked, firstSide: state.firstSide, terms: state.terms,
      castOn: state.castOn === '' ? null : +state.castOn,
      edge: { n: state.edgeN, type: state.edgeType },
      size: state.size,
      charts: state.charts,
    });
    last = result;
    renderChartSuggest(result);
    renderSizes(result.sizes);
    renderInfo(result.info);

    $('detected').textContent = state.craft === 'auto' ? `looks like ${result.craft === 'knit' ? 'knitting' : 'crochet'}` : '';
    setVisibility(result.craft, result.worked);
    $('castOnLabel').textContent = result.craft === 'crochet' ? 'start ch' : 'cast on';
    $('castOnHint').textContent = result.craft === 'crochet' ? 'foundation chain, if the pattern doesn\'t say' : 'only if the pattern doesn\'t say';

    const key = StitchSort.buildKey(result);
    const defs = Object.fromEntries(key.map(k => [k.id, k.def]));
    const doneSet = new Set(state.done[hash(text)] || []);

    let anyRow = false, summaryNumber = 0;
    for (const e of result.entries) {
      if (e.folded) {
        if (e.summary) rowsEl.appendChild(instructionSummary(e.summary, text, ++summaryNumber));
        continue;
      }
      if (e.kind === 'row') { anyRow = true; rowsEl.appendChild(rowEl(e, result, defs, doneSet, text)); }
      else rowsEl.appendChild(otherEl(e, result));
    }
    $('tapHint').classList.toggle('hidden', !anyRow);

    // notes
    $('notesBox').classList.toggle('hidden', !result.assumptions.length);
    for (const a of result.assumptions) $('notes').appendChild(el('li', null, a));

    // key
    $('keyBox').classList.toggle('hidden', !key.length);
    $('keySearch').value = '';
    $('keyEmpty').classList.add('hidden');
    for (const group of StitchSort.groupGlossary(key)) {
      const section = el('section', 'term-group');
      const list = el('dl');
      for (const k of group.items) {
        const pair = el('div', 'term-pair');
        pair.append(el('dt', null, k.abbr), el('dd', null, k.def));
        list.appendChild(pair);
      }
      section.append(el('h3', null, group.label), list);
      $('key').appendChild(section);
    }
  }

  $('keySearch').addEventListener('input', () => {
    const query = $('keySearch').value.trim().toLowerCase();
    let matches = 0;
    for (const section of $('key').children) {
      let any = false;
      for (const pair of section.querySelectorAll('.term-pair')) {
        const match = [section.firstChild, ...pair.children].some(node => node.textContent.toLowerCase().includes(query));
        pair.classList.toggle('filtered', !match);
        if (match) { matches++; any = true; }
      }
      section.classList.toggle('filtered', !any);
    }
    $('keyEmpty').classList.toggle('hidden', matches > 0);
  });

  function renderInfo(info) {
    $('infoBox').classList.toggle('hidden', !info);
    if (!info) return;
    $('infoTitle').textContent = info.title || '';
    $('infoTitle').classList.toggle('hidden', !info.title);
    $('infoAboutBox').classList.toggle('hidden', !info.about.length);
    $('infoAbout').innerHTML = '';
    info.about.forEach(t => $('infoAbout').appendChild(el('p', null, t)));
    $('infoFields').innerHTML = '';
    info.fields.forEach(f => {
      const dt = el('dt', null, f.label.toLowerCase());
      if (f.of) dt.appendChild(el('span', 'info-of', f.of));
      $('infoFields').appendChild(dt);
      const dd = el('dd');
      if (f.items.length > 1 || (f.details && f.details.some(d => d.length))) {
        // Highlight the size being shown ("M: 97-108 cm / …").
        const chosen = f.label === 'Sizes' && last.sizes && last.sizes.labelKind === 'name' ? last.sizes.labels[last.sizes.index] : null;
        const items = f.items.map((x, i) => ({ x, i, abbr: f.terms?.[i] }));
        const groups = f.terms ? StitchSort.groupGlossary(items) : [{ items }];
        for (const group of groups) {
          if (groups.length > 1) dd.appendChild(el('h3', 'term-label', group.label));
          const ul = el('ul');
          group.items.forEach(({ x, i }) => {
            const more = f.details && f.details[i];
            if (!more || !more.length) { ul.appendChild(el('li', chosen && (x.startsWith(chosen + ':') || x.startsWith(chosen + ' (')) ? 'on' : null, x)); return; }
            // A stitch the pattern explains at length ("idi" and its steps): folded under its name.
            const li = el('li'), det = el('details', 'info-more');
            det.appendChild(el('summary', null, x));
            more.forEach(t => det.appendChild(el('p', null, t)));
            li.appendChild(det);
            ul.appendChild(li);
          });
          dd.appendChild(ul);
        }
      } else dd.textContent = f.value;
      $('infoFields').appendChild(dd);
    });
  }

  function renderSizes(sizes) {
    const box = $('sizeSetting'), seg = $('sizeSeg');
    box.classList.toggle('hidden', !sizes);
    if (!sizes) return;
    const labels = sizes.labels || Array.from({ length: sizes.count }, (_, i) => String(i + 1));
    seg.innerHTML = '';
    labels.forEach((lab, i) => {
      const b = el('button', i === sizes.index ? 'on' : '', lab);
      b.addEventListener('click', () => { state.size = i; update(); });
      seg.appendChild(b);
    });
  }

  function setVisibility(craft, worked) {
    document.querySelectorAll('.knit-only').forEach(x => x.classList.toggle('hidden', craft !== 'knit'));
    document.querySelectorAll('.crochet-only').forEach(x => x.classList.toggle('hidden', craft !== 'crochet'));
    document.querySelectorAll('.flat-only').forEach(x => x.classList.toggle('hidden', craft !== 'knit' || worked !== 'flat'));
    document.querySelectorAll('.edge-only').forEach(x => x.classList.toggle('hidden', !(craft === 'knit' && worked === 'flat' && state.edgeN > 0)));
  }

  function rowEl(e, result, defs, doneSet, text) {
    const li = el('li', 'row');
    if (doneSet.has(e.counter)) li.classList.add('done');

    const meta = el('div', 'row-meta');
    meta.appendChild(el('span', 'counter', '#' + e.counter));
    meta.appendChild(el('span', 'label', StitchSort.rowLabel(e, result)));
    if (!e.isRound && result.craft === 'knit' && e.side) {
      const pill = el('span', 'side ' + e.side.toLowerCase(), e.side);
      pill.title = e.side === 'RS' ? 'right side: the side that faces out' : 'wrong side: the inside';
      meta.appendChild(pill);
    }
    if (e.repeat) meta.appendChild(el('span', 'rep', `repeat ${e.repeat.iter} of ${e.repeat.total}`));
    else if (e.of) meta.appendChild(el('span', 'rep', `${e.of.i} of ${e.of.n}`));
    if (e.copiedFrom) meta.appendChild(el('span', 'rep', `same as ${e.isRound ? 'Rnd' : 'Row'} ${e.copiedFrom}`));
    li.appendChild(meta);

    const body = el('div', 'row-body');
    const instr = el('div', 'instr');
    const segs = StitchSort.renderRow(e, result, renderOpts());
    segs.forEach((s, i) => {
      instr.appendChild(segEl(s, defs));
      if (i < segs.length - 1) instr.appendChild(document.createTextNode(StitchSort.sepAfter(s, segs[i + 1], i + 1 === segs.length - 1)));
    });
    body.appendChild(instr);
    if (e.count != null) body.appendChild(el('span', 'count', `${e.count} sts`));
    li.appendChild(body);

    for (const h of e.howto || []) li.appendChild(el('div', 'howto', h));
    for (const w of e.warnings) li.appendChild(el('div', 'warn', w));

    li.addEventListener('click', ev => {
      if (ev.target.closest('.st')) return;   // let people tap a stitch to read its tooltip
      li.classList.toggle('done');
      const h = hash(text);
      const set = new Set(state.done[h] || []);
      if (li.classList.contains('done')) set.add(e.counter); else set.delete(e.counter);
      state.done[h] = [...set];
      save();
    });
    return li;
  }

  function segEl(s, defs) {
    if (s.cls === 'group' && s.inner) {
      const span = el('span', 'grp' + (s.label ? ' chartgrp' : ''));
      if (s.label) span.appendChild(el('span', 'st chartref', s.label + ' '));
      if (!s.bare) span.appendChild(document.createTextNode('('));
      s.inner.forEach((x, i) => {
        span.appendChild(segEl(x, defs));
        if (i < s.inner.length - 1) span.appendChild(document.createTextNode(StitchSort.sepAfter(x, s.inner[i + 1], false)));
      });
      if (!s.bare) span.appendChild(el('span', 'times', s.text.slice(s.text.lastIndexOf(')'))));
      return span;
    }
    const span = el('span', 'st ' + (s.cls || ''), s.text);
    if (s.key && defs[s.key]) span.title = defs[s.key];
    return span;
  }

  function instructionSummary({ setupText, start, target, total, original, measurement, steps, annotations }, text, number) {
    const li = el('li', 'shaping-summary');
    if (setupText) li.appendChild(el('p', 'note', setupText));
    const figures = el('div', 'figures');
    for (const [label, value] of measurement ? [measurement] : [['Starting stitches', start], [steps ? 'Body stitches' : 'Target stitches', target], ['Total rounds', total]]) {
      if (value == null) continue;
      const fig = el('span', 'fig');
      fig.append(el('span', 'fig-l', label), el('span', 'fig-v', String(value)));
      figures.appendChild(fig);
    }
    const details = el('details');
    const toggle = el('summary', null, 'Show original instructions');
    details.appendChild(toggle);
    details.addEventListener('toggle', () => {
      toggle.textContent = details.open ? 'Hide original instructions' : 'Show original instructions';
    });
    original.forEach(line => details.appendChild(el('p', 'note', line)));
    if (figures.childElementCount) li.appendChild(figures);
    if (steps) {
      const h = hash(text);
      const group = 'steps-' + number + '-' + hash(original.join('\n'));
      steps.forEach((step, index) => {
        const label = el('label', 'work-step');
        const box = el('input');
        box.type = 'checkbox';
        const id = group + '-' + index;
        box.checked = (state.done[h] || []).includes(id);
        box.addEventListener('change', () => {
          const done = new Set(state.done[h] || []);
          if (box.checked) done.add(id);
          else done.delete(id);
          state.done[h] = [...done];
          save();
        });
        label.append(box, el('span', null, step));
        li.appendChild(label);
        for (const note of annotations?.[index] || []) {
          if (note.tip) li.appendChild(el('p', 'note step-tip', note.tip));
          else {
            const badges = el('div', 'figures');
            badges.append(...otherEl(note.figures).children);
            li.appendChild(badges);
          }
        }
      });
    }
    li.appendChild(details);
    return li;
  }

  function otherEl(e, result) {
    if (e.kind === 'heading') return el('li', 'heading', e.text);
    if (e.kind === 'note') return el('li', 'note' + (e.directive ? ' directive' : '') + (e.reference ? ' reference' : ''), e.text);
    if (e.kind === 'check') return el('li', 'note check ' + (e.ok === false ? 'bad' : 'good'), StitchSort.checkText(e));
    if (e.kind === 'warning') return el('li', 'note warn', e.text);
    if (e.kind === 'figures') {
      // The pattern's own numbers at this point, side by side; a ✓ where my count agrees.
      const li = el('li', 'figures');
      e.items.forEach(t => {
        const fig = el('span', 'fig' + (t.ok === true ? ' good' : t.ok === false ? ' bad' : ''));
        fig.appendChild(el('span', 'fig-l', t.label));
        fig.appendChild(el('span', 'fig-v', t.value));
        if (t.ok === true) { fig.appendChild(el('span', 'fig-ok', '✓')); fig.title = 'Matches my count'; }
        if (t.ok === false) fig.appendChild(el('span', 'fig-ok', `⚠ I count ${t.have}`));
        li.appendChild(fig);
      });
      return li;
    }
    if (e.kind === 'castOn') return el('li', 'note start', e.raw || (e.ring ? 'Make a magic ring.' : e.foundation ? `Chain ${e.n}.` : `Cast on ${e.n} sts.`));
    if (e.kind === 'until') {
      const w = e.round ? 'Rnds' : 'Rows';
      return el('li', 'note until', `↻ Repeat ${w} ${e.a}–${e.b} ${e.text}.`);
    }
    return el('li', 'note', '');
  }

  // ── chart editor ──
  // Keys you type → the symbol shown in the square and what it means.
  const SYMBOLS = [
    { key: '.', glyph: '', name: 'knit on RS, purl on WS', alt: [' ', 'k'] },
    { key: '-', glyph: '—', name: 'purl on RS, knit on WS', alt: ['p'] },
    { key: 'o', glyph: '○', name: 'yarn over', alt: ['y'] },
    { key: '/', glyph: '╱', name: 'k2tog (p2tog on WS)' },
    { key: '\\', glyph: '╲', name: 'ssk (ssp on WS)', alt: ['s'] },
    { key: '^', glyph: '▲', name: 'centred double decrease' },
    { key: 't', glyph: 'Ω', name: 'k tbl (p tbl on WS)' },
    { key: 'v', glyph: 'V', name: 'slip 1' },
    { key: 'l', glyph: 'ML', name: 'make 1 left' },
    { key: 'r', glyph: 'MR', name: 'make 1 right' },
    { key: 'b', glyph: '●', name: 'bobble' },
    { key: 'x', glyph: '', name: 'no stitch (grey square)' },
  ];
  const KEYMAP = {};
  SYMBOLS.forEach(sy => { KEYMAP[sy.key] = sy.key; (sy.alt || []).forEach(a => { KEYMAP[a] = sy.key; }); });
  const glyphOf = c => (SYMBOLS.find(sy => sy.key === c) || SYMBOLS[0]).glyph;
  const cursors = new Map();   // chart → { r, c }; r is the row index (0 = row 1), c the column from the left

  let chartTimer = null;
  function chartsChanged() {
    save();
    clearTimeout(chartTimer);
    chartTimer = setTimeout(update, 200);
  }

  function nextChartName() {
    const used = new Set(state.charts.map(c => String(c.name).toUpperCase()));
    const missing = (last && last.missingCharts || []).find(n => !used.has(n));
    if (missing) return missing;
    for (let i = 0; i < 26; i++) { const n = String.fromCharCode(65 + i); if (!used.has(n)) return n; }
    return '?';
  }

  function addChart(name, width = 12, height = 8) {
    state.charts.push({ name: name || nextChartName(), rows: Array.from({ length: height }, () => '.'.repeat(width)), firstSide: 'RS', round: false });
    chartsChanged();
    renderCharts(state.charts.length - 1);
  }

  function resizeChart(ch, width, height) {
    width = Math.max(1, Math.min(80, width || 1));
    height = Math.max(1, Math.min(120, height || 1));
    // Columns are added or removed evenly on both sides (an odd one goes on the left),
    // so a wider version of the same motif is just "duplicate, then more sts".
    ch.rows = ch.rows.map(r => {
      const diff = width - r.length;
      const left = Math.ceil(Math.abs(diff) / 2), right = Math.floor(Math.abs(diff) / 2);
      return diff >= 0 ? '.'.repeat(left) + r + '.'.repeat(right) : r.slice(left, r.length - right);
    });
    while (ch.rows.length < height) ch.rows.push('.'.repeat(width));
    ch.rows.length = height;
  }

  function rowSide(ch, r) {
    if (ch.round) return 'RS';
    return (r % 2 === 0) === (ch.firstSide !== 'WS') ? 'RS' : 'WS';
  }

  function renderChartSuggest(result) {
    const box = $('chartSuggest');
    box.innerHTML = '';
    const have = new Set(state.charts.map(c => String(c.name).toUpperCase()));
    const missing = (result && result.missingCharts || []).filter(n => !have.has(n));
    box.classList.toggle('hidden', !missing.length);
    if (!missing.length) return;
    box.appendChild(el('span', 'hint', `Your pattern uses ${missing.length === 1 ? 'a chart' : 'charts'} I can't read:`));
    for (const n of missing) {
      const b = el('button', 'chip-btn', `+ Chart ${n}`);
      b.type = 'button';
      b.addEventListener('click', () => addChart(n));
      box.appendChild(b);
    }
  }

  function renderCharts(focusIdx) {
    const list = $('chartList');
    list.innerHTML = '';
    if (state.charts.length) list.appendChild(chartLegend());
    state.charts.forEach((ch, idx) => list.appendChild(chartEl(ch, idx, idx === focusIdx)));
  }

  function chartEl(ch, idx, focus) {
    const box = el('div', 'chart-ed');
    const head = el('div', 'chart-ed-head');

    const name = el('input', 'chart-name');
    name.value = ch.name;
    name.setAttribute('aria-label', 'Chart name');
    name.maxLength = 3;
    name.addEventListener('input', () => { ch.name = name.value.trim().toUpperCase(); chartsChanged(); });
    head.appendChild(el('span', 'chart-word', 'Chart'));
    head.appendChild(name);

    const num = (label, value, onChange) => {
      const wrap = el('label', 'chart-num');
      wrap.appendChild(document.createTextNode(label + ' '));
      const inp = el('input');
      inp.type = 'number'; inp.min = '1'; inp.value = value;
      inp.addEventListener('change', () => onChange(parseInt(inp.value, 10)));
      wrap.appendChild(inp);
      return wrap;
    };
    head.appendChild(num('sts', ch.rows[0]?.length || 1, w => { resizeChart(ch, w, ch.rows.length); chartsChanged(); renderCharts(idx); }));
    head.appendChild(num('rows', ch.rows.length, h => { resizeChart(ch, ch.rows[0]?.length || 1, h); chartsChanged(); renderCharts(idx); }));

    const side = el('div', 'seg small');
    [['RS', 'row 1 RS'], ['WS', 'row 1 WS'], ['round', 'in the round']].forEach(([v, t]) => {
      const b = el('button', (v === 'round' ? ch.round : !ch.round && (ch.firstSide || 'RS') === v) ? 'on' : '', t);
      b.type = 'button';
      b.addEventListener('click', () => {
        if (v === 'round') ch.round = true; else { ch.round = false; ch.firstSide = v; }
        chartsChanged(); renderCharts(idx);
      });
      side.appendChild(b);
    });
    head.appendChild(side);

    const tools = el('div', 'chart-tools');
    const dup = el('button', 'chip-btn', 'duplicate');
    dup.type = 'button';
    dup.title = 'Copy this chart as a new one (handy when charts are the same motif, just wider)';
    dup.addEventListener('click', () => {
      state.charts.splice(idx + 1, 0, { ...ch, rows: ch.rows.slice(), name: nextChartName() });
      chartsChanged(); renderCharts(idx + 1);
    });
    const del = el('button', 'chip-btn danger', 'delete');
    del.type = 'button';
    del.addEventListener('click', () => {
      if (!confirm(`Delete Chart ${ch.name}?`)) return;
      state.charts.splice(idx, 1);
      cursors.delete(ch);
      chartsChanged(); renderCharts();
    });
    tools.appendChild(dup);
    tools.appendChild(del);
    head.appendChild(tools);
    box.appendChild(head);

    // Grid: top row is the last chart row, like the picture in your pattern.
    const grid = el('div', 'chart-grid');
    grid.tabIndex = 0;
    grid.setAttribute('role', 'grid');
    grid.setAttribute('aria-label', `Chart ${ch.name}: click a square, then type`);
    const width = ch.rows[0]?.length || 0;
    grid.style.gridTemplateColumns = `2.2em repeat(${width}, 1.6em) 2.2em`;
    // Start where you'd start knitting row 1: bottom right on a RS row, bottom left on a WS row.
    if (!cursors.has(ch)) cursors.set(ch, { r: 0, c: rowSide(ch, 0) === 'WS' ? 0 : width - 1 });

    const draw = () => {
      grid.innerHTML = '';
      const cur = cursors.get(ch);
      for (let r = ch.rows.length - 1; r >= 0; r--) {
        const s = rowSide(ch, r);
        // Row numbers sit where you start the row: right for RS, left for WS.
        grid.appendChild(el('span', 'chart-rn', s === 'WS' ? String(r + 1) : ''));
        [...ch.rows[r]].forEach((c, col) => {
          const cell = el('span', 'chart-cell' + (c === 'x' ? ' nost' : '') + (cur.r === r && cur.c === col ? ' cur' : ''), glyphOf(c));
          cell.addEventListener('mousedown', ev => { ev.preventDefault(); cursors.set(ch, { r, c: col }); grid.focus(); draw(); });
          grid.appendChild(cell);
        });
        grid.appendChild(el('span', 'chart-rn', s === 'RS' ? String(r + 1) : ''));
      }
      // Stitch-count footer: how many stitches each row uses and makes.
      const cur2 = cursors.get(ch);
      info.textContent = `Row ${cur2.r + 1} (${rowSide(ch, cur2.r)}) · column ${width - cur2.c} from the right`;
    };

    const setCell = (r, c, v) => {
      const row = ch.rows[r];
      ch.rows[r] = row.slice(0, c) + v + row.slice(c + 1);
    };
    // Moving "forward": the way you knit (RS right→left, WS left→right) or always left→right.
    const step = (dir) => {
      const cur = cursors.get(ch);
      const ltr = rowSide(ch, cur.r) === 'WS';
      let { r, c } = cur;
      c += ltr ? dir : -dir;
      if (c < 0 || c >= width) {
        r += dir;
        if (r < 0 || r >= ch.rows.length) return;
        const nltr = rowSide(ch, r) === 'WS';
        c = (nltr ? dir > 0 : dir < 0) ? 0 : width - 1;
      }
      cursors.set(ch, { r, c });
    };

    grid.addEventListener('keydown', ev => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const cur = cursors.get(ch);
      const k = ev.key;
      if (k === 'ArrowLeft') cursors.set(ch, { r: cur.r, c: Math.max(0, cur.c - 1) });
      else if (k === 'ArrowRight') cursors.set(ch, { r: cur.r, c: Math.min(width - 1, cur.c + 1) });
      else if (k === 'ArrowUp') cursors.set(ch, { r: Math.min(ch.rows.length - 1, cur.r + 1), c: cur.c });
      else if (k === 'ArrowDown') cursors.set(ch, { r: Math.max(0, cur.r - 1), c: cur.c });
      else if (k === 'Enter') {
        const r = Math.min(ch.rows.length - 1, cur.r + 1);
        const ltr = rowSide(ch, r) === 'WS';
        cursors.set(ch, { r, c: ltr ? 0 : width - 1 });
      } else if (k === 'Backspace') { step(-1); const c2 = cursors.get(ch); setCell(c2.r, c2.c, '.'); chartsChanged(); }
      else if (k === 'Delete') { setCell(cur.r, cur.c, '.'); chartsChanged(); }
      else if (KEYMAP[k] != null) { setCell(cur.r, cur.c, KEYMAP[k]); step(1); chartsChanged(); }
      else return;
      ev.preventDefault();
      draw();
    });

    const info = el('div', 'chart-info');
    box.appendChild(grid);
    box.appendChild(info);
    draw();
    if (focus) setTimeout(() => grid.focus(), 0);
    return box;
  }

  function chartLegend() {
    const box = el('div', 'chart-legend');
    box.appendChild(el('p', 'hint', 'Fill in the squares to match the picture of your chart, starting at row 1 (the bottom). As you type, the cursor moves the way you knit: right to left on RS rows, left to right on WS rows. Click any square to jump to it. Arrows move, Enter goes up to the next row, Backspace clears.'));
    const keys = el('div', 'chart-keys');
    for (const sy of SYMBOLS) {
      const k = el('span', 'chart-key');
      k.appendChild(el('kbd', null, sy.key === '.' ? '. or space' : sy.key));
      k.appendChild(el('span', 'chart-cell mini' + (sy.key === 'x' ? ' nost' : ''), sy.glyph));
      k.appendChild(document.createTextNode(sy.name));
      keys.appendChild(k);
    }
    box.appendChild(keys);
    return box;
  }

  $('addChart').addEventListener('click', () => addChart());

  load();
  const ex = new URLSearchParams(location.search).get('example');
  if (ex && EXAMPLES[ex]) {
    state.text = EXAMPLES[ex];
    state.castOn = '';
    state.edgeN = exampleEdge(ex);
  }
  syncControls();
  renderCharts();
  update();
})();
