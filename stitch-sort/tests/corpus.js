// The pattern corpus: every pattern, every size, run through the reader and scored.
//
//   sh tests/run.sh             check the corpus against its saved snapshots
//   sh tests/run.sh --update    accept the current output as the new snapshots
//
// Patterns come from two places:
//   - the app's examples (examples.js): snapshots in tests/snapshots/, committed
//   - your own patterns in tests/private/ (*.txt pasted text, *.pdf.json from the PDF harness):
//     snapshots in tests/private/snapshots/, never committed (the patterns are copyrighted)
// A pattern can have settings in a file beside it: sweater.txt + sweater.opts.json ({"edge": {"n": 2, "type": "garter"}}).
//
// Adding a pattern is just adding its file: run with --update once, read the output, and from then
// on any change to it shows up here. A score getting worse (more warnings, a stitch count that no
// longer matches, fewer rows read, an emptier info box) fails the run; other changes are listed
// as diffs to look over.
const isNode = typeof require !== 'undefined';
const S = isNode ? require('../core.js') : globalThis.StitchSort;
const PDF = isNode ? require('../pdftext.js') : globalThis.StitchSortPDF;
const EX = isNode ? require('../examples.js') : globalThis.StitchSortExamples;
const log = isNode ? console.log : print;
const root = isNode ? require('path').join(__dirname, '..') + '/' : '';
const read = f => { try { return isNode ? require('fs').readFileSync(root + f, 'utf8') : globalThis.read(f); } catch (e) { return null; } };
const write = (f, s) => isNode ? require('fs').writeFileSync(root + f, s) : globalThis.writeFile(f, s);
const args = isNode ? process.argv.slice(2) : [...globalThis.arguments];
const update = args.includes('--update');
// --only=name: just that pattern (to snapshot a new one without accepting other changes)
const only = (args.find(a => a.startsWith('--only=')) || '').slice(7) || null;
const files = args.filter(a => !a.startsWith('--'));

// ── which patterns ──
const patterns = [];
for (const [name, text] of Object.entries(EX.texts)) {
  const st = EX.settings[name] || {};
  patterns.push({ name, dir: 'tests/snapshots/', text, opts: st.edgeN ? { edge: { n: st.edgeN, type: 'stockinette' } } : {} });
}
for (const f of files) {
  const m = f.match(/([^/]+?)(\.pdf\.json|\.txt)$/);
  if (!m) continue;
  const raw = read(f);
  if (raw == null) continue;
  const text = m[2] === '.txt' ? raw : PDF.pagesToText(JSON.parse(raw).map(p => PDF.itemsToLines(p.items, p.width)));
  const optsFile = f.slice(0, -m[2].length) + '.opts.json';
  const optsText = files.includes(optsFile) ? read(optsFile) : null;
  patterns.push({ name: m[1], dir: 'tests/private/snapshots/', text, opts: optsText ? JSON.parse(optsText) : {} });
}

// ── scoring ──
function score(r) {
  const rows = r.entries.filter(e => e.kind === 'row');
  const rowWarn = rows.flatMap(e => e.warnings);
  const mismatch = w => /^The pattern says \d+ sts/.test(w);
  let countsOk = 0, countsBad = 0;
  rows.forEach(e => { if (e.expected != null) e.warnings.some(mismatch) ? countsBad++ : countsOk++; });
  r.entries.forEach(e => {
    if (e.kind === 'check' && e.ok != null) e.ok ? countsOk++ : countsBad++;
    if (e.kind === 'figures') e.items.forEach(t => { if (t.ok != null) t.ok ? countsOk++ : countsBad++; });
  });
  return {
    rows: rows.length,
    warnings: rowWarn.length + r.entries.filter(e => e.kind === 'warning').length,
    unknown: rowWarn.filter(w => /I don't recognize/.test(w)).length,
    countsOk, countsBad,
    notes: r.entries.filter(e => e.kind === 'note' && !e.directive && !e.reference).length,
    info: r.info ? r.info.fields.length + (r.info.title ? 1 : 0) : 0,
    skipped: r.skipped.length,
  };
}
// Which way is better for each score. Notes and skipped lines aren't judged (fewer isn't always better), only shown.
const BETTER = { rows: +1, warnings: -1, unknown: -1, countsOk: +1, countsBad: -1, info: +1 };

// ── a small line diff, for showing what changed ──
function diff(a, b) {
  a = a.split('\n'); b = b.split('\n');
  const n = a.length, m = b.length;
  if (n * m > 4e6) return [`  (too long to diff: ${n} → ${m} lines)`];
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) out.push('  + ' + b[j++]);
    else out.push('  - ' + a[i++]);
  }
  return out;
}

// ── run ──
const saved = {}, scores = {};
const loadScores = dir => saved[dir] || (saved[dir] = JSON.parse(read(dir + 'scores.json') || '{}'));
let worse = 0, changed = 0, fresh = 0, crashed = 0;
const table = [];
for (const p of patterns) {
  if (only && p.name !== only) continue;
  let sizes = 1;
  for (let size = 0; size < sizes; size++) {
    const key = sizes > 1 || size ? `${p.name}.size${size + 1}` : p.name;
    let r, out, sc;
    try {
      r = S.sortPattern(p.text, { ...p.opts, size });
      if (size === 0 && r.sizes) sizes = r.sizes.count;
      out = S.toText(r);
      sc = score(r);
    } catch (e) {
      crashed++; log(`  ✗ ${key}: crashed: ${e.message}`); continue;
    }
    const k = sizes > 1 ? `${p.name}.size${size + 1}` : p.name;
    (scores[p.dir] || (scores[p.dir] = {}))[k] = sc;
    const file = `${p.dir}${k}.txt`;
    const before = read(file), old = loadScores(p.dir)[k];
    const marks = [];
    if (before == null || !old) { fresh++; marks.push('new'); }
    else {
      for (const [m, dirn] of Object.entries(BETTER)) {
        if (sc[m] === old[m]) continue;
        const better = (sc[m] - old[m]) * dirn > 0;
        marks.push(`${m} ${old[m]}→${sc[m]}${better ? ' ✓' : ' ✗'}`);
        if (!better) worse++;
      }
      if (before !== out) {
        changed++;
        if (!update) {
          const d = diff(before, out);
          log(`\n  ~ ${k}: ${d.length} line${d.length === 1 ? '' : 's'} changed${marks.length ? ' (' + marks.join(', ') + ')' : ''}`);
          d.slice(0, 15).forEach(x => log(x));
          if (d.length > 15) log(`  … ${d.length - 15} more`);
        }
      }
    }
    if (update) write(file, out);
    table.push([k, sc, marks]);
  }
}
if (update) for (const [dir, sc] of Object.entries(scores)) write(dir + 'scores.json', JSON.stringify(only ? { ...loadScores(dir), ...sc } : sc, null, 1) + '\n');

// ── report ──
log('\ncorpus' + (update ? ' (snapshots updated)' : ''));
const pad = (s, n) => String(s).padEnd(n);
log('  ' + pad('pattern', 22) + pad('rows', 6) + pad('warn', 6) + pad('unknown', 9) + pad('counts ✓/✗', 12) + pad('notes', 7) + pad('info', 6) + 'skipped');
for (const [k, sc, marks] of table) {
  log('  ' + pad(k, 22) + pad(sc.rows, 6) + pad(sc.warnings, 6) + pad(sc.unknown, 9) + pad(`${sc.countsOk}/${sc.countsBad}`, 12)
    + pad(sc.notes, 7) + pad(sc.info, 6) + pad(sc.skipped, 7) + (marks.length ? ' ' + marks.join(', ') : ''));
}
const privateCount = patterns.filter(p => p.dir.includes('private')).length;
if (!privateCount) log('  (no private patterns found in tests/private/)');
log(`\n${table.length} runs` + (fresh ? `, ${fresh} new` : '') + (changed ? `, ${changed} changed` : '') + (worse ? `, ${worse} score${worse === 1 ? '' : 's'} worse` : '') + (crashed ? `, ${crashed} crashed` : ''));
if (!update && fresh) log('New patterns have no snapshot yet: read their output, then run with --update to save it.');
if (!update && changed && !worse) log('Output changed but no score got worse: look over the diffs, then run with --update to accept them.');
if (!update && (worse || crashed)) throw new Error('corpus got worse');
