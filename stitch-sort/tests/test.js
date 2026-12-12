// Run with Node:            node stitch-sort/tests/test.js
// or with macOS's built-in:  stitch-sort/tests/run.sh
const isNode = typeof require !== 'undefined';
const S = isNode ? require('../core.js') : globalThis.StitchSort;
const PDF = isNode ? require('../pdftext.js') : globalThis.StitchSortPDF;
const log = isNode ? console.log : print;
const assert = {
  equal(a, b, msg) { if (a !== b) throw new Error((msg ? msg + ': ' : '') + `\n      got:  ${JSON.stringify(a)}\n      want: ${JSON.stringify(b)}`); },
  deepEqual(a, b, msg) { assert.equal(JSON.stringify(a), JSON.stringify(b), msg); },
  ok(v, msg) { if (!v) throw new Error(msg || 'expected truthy'); },
  match(s, re) { if (!re.test(s)) throw new Error(`${JSON.stringify(s)} doesn't match ${re}`); },
};

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; log('  ✓ ' + name); }
  catch (e) { fail++; log('  ✗ ' + name + '\n    ' + e.message.split('\n').join('\n    ')); }
}

/** Rows as plain strings: "Row 1 (RS): ... (15 sts)". */
function rows(text, opts = {}, render = {}) {
  const r = S.sortPattern(text, opts);
  return S.toText(r, render).split('\n').filter(l => /^(Row|Rnd|Next|Set-up|Chart)/.test(l));
}
function row(text, n, opts, render) { return rows(text, opts, render)[n - 1]; }
function result(text, opts) { return S.sortPattern(text, opts); }

log('knitting');

const MELI = `Row 1 (RS): k2, k2tog, yo, p1, yo, ssk, k2
Row 2: work as established`;

test('your example, stockinette edges', () => {
  const r = rows(MELI, { edge: { n: 3, type: 'stockinette' } });
  assert.equal(r[0], 'Row 1 (RS): k5, k2tog, yo, p1, yo, ssk, k5 (15 sts)');
  assert.equal(r[1], 'Row 2 (WS): p7, k1, p7 (15 sts)');
});

test('your example, edges kept separate', () => {
  const r = rows(MELI, { edge: { n: 3, type: 'stockinette' } }, { keepEdges: true });
  assert.equal(r[0], 'Row 1 (RS): k3, k2, k2tog, yo, p1, yo, ssk, k2, k3 (15 sts)');
  assert.equal(r[1], 'Row 2 (WS): p3, p4, k1, p4, p3 (15 sts)');
});

test('your example, garter edges', () => {
  assert.equal(row(MELI, 2, { edge: { n: 3, type: 'garter' } }), 'Row 2 (WS): k3, p4, k1, p4, k3 (15 sts)');
});

test('star repeat to last st', () => {
  const t = `CO 10 sts.\nRow 1 (RS): k1, *k2tog, yo; rep from * to last st, k1.`;
  assert.equal(row(t, 1), 'Row 1 (RS): k1, k2tog, yo, k2tog, yo, k2tog, yo, k2tog, yo, k1 (10 sts)');
  assert.equal(row(t, 1, {}, { repeats: 'group' }), 'Row 1 (RS): k1, (k2tog, yo) 4 times, k1 (10 sts)');
});

test('ribbing in the round + knit the knits', () => {
  const t = `Cast on 8 stitches and join to work in the round.\nRnd 1: *k1, p1; rep from * around.\nRnd 2: knit the knits and purl the purls.`;
  const r = rows(t);
  assert.equal(r[0], 'Rnd 1: k1, p1, k1, p1, k1, p1, k1, p1 (8 sts)');
  assert.equal(r[1], 'Rnd 2: k1, p1, k1, p1, k1, p1, k1, p1 (8 sts)');
});

test('twisted rib established flips tbl on WS', () => {
  const t = `CO 6.\nRow 1 (RS): *k1 tbl, p1; rep from * to end.\nRow 2: work in pattern as established.`;
  assert.equal(row(t, 2), 'Row 2 (WS): k1, p1 tbl, k1, p1 tbl, k1, p1 tbl (6 sts)');
});

test('all WS rows default + repeat rows N more times', () => {
  const t = `CO 12.\nRow 1 (RS): knit.\nRow 2 and all WS rows: purl.\nRow 3: k2, p8, k2.\nRepeat rows 1-4 2 more times.`;
  const r = rows(t);
  assert.equal(r.length, 12);
  assert.equal(r[1], 'Row 2 (WS): p12 (12 sts)');
  assert.equal(r[3], 'Row 4 (WS): p12 (12 sts)');
  assert.equal(r[6], 'Row 3 (RS): k2, p8, k2 (12 sts)   [repeat 2 of 3]');
});

test('decreases track count, expected count checked', () => {
  const t = `CO 20.\nRow 1: k1, ssk, k to last 3 sts, k2tog, k1 (18 sts).\nRow 2: purl.\nRow 3: k1, ssk, k to last 3 sts, k2tog, k1 - 15 sts`;
  const r = result(t);
  const rowsOut = r.entries.filter(e => e.kind === 'row');
  assert.equal(rowsOut[0].count, 18);
  assert.equal(rowsOut[2].count, 16);
  assert.match(rowsOut[2].warnings.join(' '), /pattern says 15/);
});

test('parenthesis repeat N times + words mode', () => {
  const t = `CO 8.\nRow 1: (k1, p1) 4 times.`;
  assert.equal(row(t, 1, {}, { style: 'words', repeats: 'group' }), 'Row 1 (RS): (knit 1, purl 1) 4 times (8 sts)');
});

test('rows range copy: "Rows 3-6: rep rows 1-2"', () => {
  const t = `CO 4.\nRow 1: k4.\nRow 2: p4.\nRows 3-6: rep rows 1-2.`;
  const r = rows(t);
  assert.equal(r.length, 6);
  assert.equal(r[4], 'Row 5 (RS): k4 (4 sts)');
  assert.equal(r[5], 'Row 6 (WS): p4 (4 sts)');
});

test('repeat until measurement keeps a note, no expansion', () => {
  const r = result(`CO 4.\nRow 1: k4.\nRow 2: p4.\nRep rows 1-2 until piece measures 10 in.`);
  const until = r.entries.find(e => e.kind === 'until');
  assert.ok(until);
  assert.match(until.text, /until piece measures 10 in/);
});

test('bind off then knit to end', () => {
  const t = `CO 20.\nRow 1: BO 3 sts, k to end.`;
  // The st left on the right needle after binding off isn't knitted again.
  assert.equal(row(t, 1), 'Row 1 (RS): BO 3 (1 st stays on right needle), k16 (17 sts)');
  // …but by convention it counts as the first st of a "k2" right after.
  assert.equal(row(`CO 20.\nRow 1: BO 3, k2, p to end.`, 1), 'Row 1 (RS): BO 3 (1 st stays on right needle), k2 (counting the st already on the right needle), p15 (17 sts)');
});

test('unknown abbreviation is flagged, not dropped', () => {
  const r = result(`CO 10.\nRow 1: k2, w&t, k3.`);
  const e = r.entries.find(x => x.kind === 'row');
  assert.ok(e.warnings.some(w => /recognize/.test(w)));
});

test('needs cast-on: asks rather than guessing', () => {
  const r = result(`Row 1: k to end.`);
  const e = r.entries.find(x => x.kind === 'row');
  assert.ok(e.warnings.some(w => /cast-on/.test(w)));
});

test('cable and m1 / kfb', () => {
  const t = `CO 10.\nRow 1: p2, c4f, p2, m1l, kfb, k1.`;
  const e = result(t).entries.find(x => x.kind === 'row');
  assert.equal(e.count, 12);
});

test('sl1 k1 psso and s2kp', () => {
  const t = `CO 10.\nRow 1: sl 1, k1, psso, k5, sl2tog kwise, k1, p2sso.`;
  const e = result(t).entries.find(x => x.kind === 'row');
  assert.equal(e.count, 7);
});

test('key only lists what is used', () => {
  const r = result(MELI, { edge: { n: 3, type: 'stockinette' } });
  const abbrs = S.buildKey(r).map(k => k.abbr);
  for (const a of ['k', 'p', 'k2tog', 'yo', 'ssk', 'RS', 'WS']) assert.ok(abbrs.includes(a), a);
  assert.ok(!abbrs.includes('kfb'));
});

test('"to last N sts" inside a star repeat divides evenly (no false warning)', () => {
  const e = result(`CO 10.\nRow 1: k1, *k2tog, yo; rep from * to last st, k1.`).entries.find(x => x.kind === 'row');
  assert.deepEqual(e.warnings, []);
});

test('bracketed remark is kept as a note, not an unknown stitch', () => {
  const r = rows(`CO 10.\nRows 1-2: Knit (garter border).`);
  assert.equal(r[0], 'Row 1 (RS): k10 (garter border) (10 sts)');
});

test('edge sts go on top of the pattern\'s own cast-on and counts (lace scarf example)', () => {
  const t = `Cast on 23 stitches.
Rows 1-2: Knit (garter border).
Row 3 (RS): K3, *k1, yo, k2, sk2p, k2, yo; rep from * to last 4 sts, k4 (23 sts).
Row 4: K3, purl to last 3 sts, k3.`;
  const r = result(t, { edge: { n: 3, type: 'garter' } });
  assert.equal(r.entries.find(e => e.kind === 'castOn').n, 29);
  r.entries.filter(e => e.kind === 'row').forEach(e => { assert.deepEqual(e.warnings, [], S.rowLabel(e, r)); assert.equal(e.count, 29); });
  const rr = rows(t, { edge: { n: 3, type: 'garter' } });
  assert.equal(rr[0], 'Row 1 (RS): k29 (garter border) (29 sts)');
  assert.equal(rr[2], 'Row 3 (RS): k6, (k1, yo, k2, sk2p, k2, yo) 2 times, k7 (29 sts)');
});

test('"Knit 6 rows." becomes 6 rows', () => {
  const r = rows(`CO 5.\nKnit 6 rows. Bind off.`);
  assert.equal(r.length, 6);
  assert.equal(r[5], 'Next row (WS): k5 (5 sts)');
});

test('long established rib folds back into a repeat', () => {
  const t = `CO 96. Join in the round.\nRnd 1: *k2, p2; rep from * around.\nRnd 2: knit the knits and purl the purls.`;
  assert.equal(rows(t)[1], 'Rnd 2: (k2, p2) 24 times (96 sts)');
  assert.ok(rows(t, {}, { repeats: 'expand' })[1].startsWith('Rnd 2: k2, p2, k2, p2, k2'));
});

log('real-world pasted patterns');

// Made-up pattern with the same shape as a real PDF paste: sizes, wrapped
// lines, chart labels/key left over from the chart image, markers, a row
// template that wraps a chart, and "work Chart A N times".
const MESSY = `BODY (worked flat)
Note: This piece is worked back and forth in one piece from the
bottom up.
Cast on 24 (28, 32) sts.
SET UP ROW 1 (RS): [K1, p1] 2x, PM, k16 (20, 24), PM, [p1, k1] 2x.
SET UP ROW 2 (WS): [P1, k1] 2x, SM, p1, *k2, p2; repeat from * to 3 sts before marker, k2, p1, SM,
[k1, p1] 2x.
Now you have 24 (28, 32) sts on your needle.
MAIN PATTERN: Using EDGE METHOD (see below), work Chart B until you have completed 2 (2, 3)
vertical repeats.
EDGE METHOD
ODD ROWS (RS): Wyif sl1 pwise, [k1, p1] 1x, k1, specified Chart pattern, [k1, p1] 2x.
EVEN ROWS (WS): Wyib sl1 kwise, [p1, k1] 1x, p1, specified Chart pattern, [p1, k1] 2x.
CHART B
4
→ 2
3
1 ←
4 1
k on RS, p on WS
yo
k2tog
Page 3 of 7
ROW 1: K1, yo, k2tog, k1.
ROW 2 and all even numbered rows: Purl.
ROW 3: K1, k2tog, yo, k1.`;

test('sizes: picks the chosen size everywhere', () => {
  const r = result(MESSY, { size: 1 });
  assert.equal(r.sizes.count, 3);
  assert.equal(r.entries.find(e => e.kind === 'row').count, 28);
  assert.ok(r.entries.some(e => e.kind === 'check' && e.ok === true && e.n === 28));
});

test('sizes: unnamed sizes are labeled by their cast-on count', () => {
  const r = result(MESSY);
  assert.equal(r.sizes.labelKind, 'stitches');
  assert.deepEqual(r.sizes.labels, ['24 sts', '28 sts', '32 sts']);
  assert.ok(r.assumptions.some(a => /the size that uses 24 sts/.test(a)));
});

test('sizes: cast-on with repeated counts falls back to the first distinct group', () => {
  const t = `Chain 48 (48, 54) sts.
Pick up and knit 132 (144, 162) sts.
Row 1 (RS): knit.`;
  assert.deepEqual(result(t).sizes.labels, ['132 sts', '144 sts', '162 sts']);
});

test('sizes: names from a "Sizes:" line', () => {
  const t = `Sizes: XS (S, M, L)
Cast on 60 (64, 68, 72) sts.
Row 1: knit.`;
  const r = result(t, { size: 2 });
  assert.equal(r.sizes.labelKind, 'name');
  assert.deepEqual(r.sizes.labels, ['XS', 'S', 'M', 'L']);
  assert.ok(r.assumptions.some(a => /numbers for M\./.test(a)));
});

test('sizes: names from a measurement line, with units', () => {
  const t = `To fit bust: 32 (36, 40) in
Finished chest circumference: 34 (38, 42)"
Cast on 80 (90, 100) sts.
Row 1: knit.`;
  assert.deepEqual(result(t).sizes.labels, ['32 in', '36 in', '40 in']);
  const t2 = `Finished chest circumference: 34 (38, 42)"
Cast on 80 (90, 100) sts.
Row 1: knit.`;
  assert.deepEqual(result(t2).sizes.labels, ['34"', '38"', '42"']);
  const t3 = `Age: 6 mo (12 mo, 2T)
Cast on 40 (44, 48) sts.
Row 1: knit.`;
  assert.deepEqual(result(t3).sizes.labels, ['6 mo', '12 mo', '2T']);
});

test('sizes: groups below the first row are never taken as names', () => {
  const t = `Cast on 40 (44, 48) sts.
Row 1: knit.
Finished size: 10 (11, 12) in wide.`;
  assert.equal(result(t).sizes.labelKind, 'stitches');
});

test('sizes: a name before each measurement wins ("XS 73-84 (S 85-96, …)")', () => {
  const t = `SIZES: Bust XS 73-84 (S 85-96, M 97-108) cm / XS 28¾-32¾ (S 32-37, M 37½-41¼)”
Cast on 40 (44, 48) sts.
Row 1: knit.`;
  assert.deepEqual(result(t).sizes.labels, ['XS', 'S', 'M']);
});

test('pdf leftovers: footers, abbreviation lists and schematic tables are skipped', () => {
  const t = `Cast on 12 sts.
Row 1: knit.
MyPattern ver_1.© October_ 2013 by Someone. All Rights Reserved. Page 2/5
FINISHING Weave in ends.
CO … cast on st(s) … stitch(es) kfb … knit front and back
Schematic XS S M L XL XXL a a 86cm 92 104 110 122 128 34” 36¼ 41`;
  const r = result(t);
  assert.equal(r.skipped.length, 3);
  assert.ok(r.entries.some(e => e.kind === 'note' && e.text === 'FINISHING Weave in ends.'));
});

test('a chart key glued to the front of chart rows is peeled off', () => {
  const t = `CHART A
k on RS, p on WS ROW 1: K3, k2tog, yo, p2, yo, ssk, k3.
p on RS, k on WS ROW 2 and all even numbered rows: P5, k2, p5.
yo ROW 3: K2, k2tog, yo, k1, p2, k1, yo, ssk, k2.`;
  const out = rows(t);
  assert.equal(out[0], 'Row 1 (RS): k3, k2tog, yo, p2, yo, ssk, k3 (12 sts)');
  assert.equal(out[2], 'Row 3 (RS): k2, k2tog, yo, k1, p2, k1, yo, ssk, k2 (12 sts)');
});

test('pattern info: title, blurb and fields come off the top', () => {
  const t = `Cozy Cardigan by Someone
A relaxed cardigan worked in one piece.
SIZES: XS (S, M) FINISHED MEASUREMENTS: Body width 42 (48, 54) cm / 15¼ (17½, 19¾)”
YARN: Fingering weight, 2 skeins.
Shown here in col. Grey.
GAUGE: 20 sts and 32 rows = 10 cm.
Instructions
BODY
Cast on 40 (44, 48) sts.
Row 1: knit.`;
  const r = result(t, { size: 1 });
  assert.equal(r.info.title, 'Cozy Cardigan by Someone');
  assert.deepEqual(r.info.about, ['A relaxed cardigan worked in one piece.']);
  assert.deepEqual(r.info.fields.map(f => f.label), ['Sizes', 'Finished measurements', 'Yarn', 'Gauge']);
  assert.equal(r.info.fields[1].value, 'Body width 48 cm / 17½”');
  assert.equal(r.info.fields[2].value, 'Fingering weight, 2 skeins. Shown here in col. Grey.');
  assert.deepEqual(r.info.fields[2].items, ['Fingering weight, 2 skeins.', 'Shown here in col. Grey.']);
  assert.ok(!r.entries.some(e => e.kind === 'note' && /YARN|relaxed|Instructions/.test(e.text)));
  assert.equal(r.entries.find(e => e.kind === 'castOn').n, 44);
});

test('pattern info: notions split into a list, commas inside brackets stay put', () => {
  const t = `NOTIONS: 5 stitch markers, crochet hook (3.25 mm), spare needle (same size, or smaller), 2 waste yarns. Optional: 1 button (13-15 mm / 1/2~5/8”).
GAUGE: 20 sts = 10 cm (4”) in Chart A. Or 24 sts = 12 cm (4¾”) - After blocking.
FINISHED MEASUREMENTS: Body width 42 cm / 15¼” - Refer to the diagram.
Cast on 12 sts.
Row 1: knit.`;
  const f = Object.fromEntries(result(t).info.fields.map(x => [x.label, x.items]));
  assert.deepEqual(f.Notions, ['5 stitch markers', 'crochet hook (3.25 mm)', 'spare needle (same size, or smaller)', '2 waste yarns', 'Optional: 1 button (13-15 mm / 1/2~5/8”).']);
  assert.deepEqual(f.Gauge, ['20 sts = 10 cm (4”) in Chart A.', 'Or 24 sts = 12 cm (4¾”)', 'After blocking.']);
  assert.deepEqual(f['Finished measurements'], ['Body width 42 cm / 15¼”', 'Refer to the diagram.']);
});

test('pattern info: sizes in two units become one line per size', () => {
  const t = `SIZES: Bust XS 73-84 (S 85-96, M 97-108) cm / XS 28¾-32¾ (S 32-37, M 37½-41¼)”
Cast on 40 (44, 48) sts.
Row 1: knit.`;
  const f = result(t).info.fields[0];
  assert.equal(f.of, 'bust');
  assert.deepEqual(f.items, ['XS: 73-84 cm / 28¾-32¾”', 'S: 85-96 cm / 32-37”', 'M: 97-108 cm / 37½-41¼”']);
});

test('pattern info: a pattern that opens with a plain note keeps it as a note', () => {
  const r = result(MESSY);
  assert.equal(r.info, null);
});

test('purl cables (C4R.p, C4L.p) and "C4L x 2"', () => {
  const t = `Cast on 16 sts.
Row 1 (RS): p2, C4L.p, C4R.p, p2, k4.
Row 2 (WS): work as established (knitting the knit sts and purling the purl sts) to last 4 sts, p4.
Row 3: C4L x 2, p4, k4.`;
  const out = rows(t);
  assert.equal(out[0], 'Row 1 (RS): p2, c4l.p, c4r.p, p2, k4 (16 sts)');
  // WS works RS sts 16→5 as they face (k4 → p4, the p sts of p2 + c4r.p → k4, c4r.p's and c4l.p's k sts → p4), then the written p4.
  assert.equal(out[1], 'Row 2 (WS): p4, k4, p8 (16 sts)');
  assert.match(out[2], /^Row 3 \(RS\): (?:c4l, c4l|\(c4l\) 2 times), p4, k4 \(16 sts\)$/);
  assert.ok(!S.sortPattern(t).entries.some(e => e.warnings && e.warnings.length));
});

test('pattern info: Techniques / Abbreviations / Reading charts fields; another "Label :" ends the info', () => {
  const t = `Yarn :
DK weight, 120 m.
Techniques used :
Simple cables
Abbreviations :
– RS : right side
– C4R.p : cable 4 right purl
– w&t : wrap and turn
– sl : slip 1 purlwise with yarn in front
Cast-on and set-up :
Cast-on 12 sts.
Row 1: knit.`;
  const r = result(t);
  assert.deepEqual(r.info.fields.map(f => f.label), ['Yarn', 'Techniques', 'Abbreviations']);
  // RS and C4R.p are already in the key below; w&t isn't, and this sl means something more than "slip".
  assert.deepEqual(r.info.fields[2].items, ['w&t : wrap and turn', 'sl : slip 1 purlwise with yarn in front']);
  assert.ok(r.entries.some(e => e.kind === 'heading' && e.text === 'Cast-on and set-up'));
});

test('size tables: one column per size, tabs or wide spaces between them', () => {
  const t = `Size\t2\t4\t6 years
CO\t40\t44\t48 sts
Setup row: k (Left part sts), pm, k (Right part sts).
Left part   20   22   24 sts
Right part   20   22   24 sts
Body length:\t12.5 (32)\t13.5 (34.3)\t15 (38) in. (cm)
...then K\t5\t6\t7\trnds...`;
  const r = result(t, { size: 1 });
  assert.deepEqual(r.sizes.labels, ['2 yrs', '4 yrs', '6 yrs']);
  assert.equal(r.entries.find(e => e.kind === 'castOn').n, 44);
  assert.equal(rows(t, { size: 1 })[0], 'Set-up row (RS): k22, pm, k22 (44 sts)');
  const notes = r.entries.filter(e => e.kind === 'note').map(e => e.text);
  const figs = r.entries.filter(e => e.kind === 'figures').flatMap(e => e.items.map(t => `${t.label}: ${t.value}`));
  assert.ok(figs.includes('Body length: 13.5 in. (34.3 cm)'));
  // The table lines whose numbers went into the set-up row don't show again.
  assert.ok(!figs.some(f => /part/.test(f)) && !notes.some(n => /part/.test(n)));
  assert.ok(notes.includes('...then K 6 rnds...'));
});

test('size tables: a measurement in two units, labelled between the rows', () => {
  const t = `SIZES
Size\t2\t4\t6 years
22\t24\t26 in.
Chest
56\t61\t66 cm
Cast on 40 (44, 48) sts.
Row 1: knit.`;
  assert.deepEqual(result(t, { size: 2 }).info.fields[0].items, ['Chest: 26 in. / 66 cm']);
});

test('headings: decorative and scrambled-case headings, blank lines are paragraph breaks', () => {
  const t = `<> Go! <>
neCK baCK RiSe
Cast on 10 sts.
Row 1: knit.
A long line of notes that goes on and on without a full stop at its end

and a new paragraph after a blank line.`;
  const r = result(t);
  const heads = r.entries.filter(e => e.kind === 'heading').map(e => e.text);
  assert.deepEqual(heads, ['GO!', 'NECK BACK RISE']);
  assert.equal(r.entries.filter(e => e.kind === 'note').length, 2);
});

test('pdf: a line repeated on most pages (running footer) is dropped', () => {
  const pages = [1, 2, 3, 4].map(n => [`Row ${n}: knit.`, 'Purl 1 row.', 'Knit 2 rows.', 'Work even.', `©2015 Someone\tMy Pattern ~ ${n}`]);
  const text = PDF.pagesToText(pages);
  assert.ok(!/My Pattern/.test(text));
  assert.equal(text.split('\n').filter(l => l === 'Work even.').length, 4);
  assert.equal(text.split('\n').filter(l => l === 'Purl 1 row.').length, 4);
  assert.equal(text.split('\n').filter(l => /^Row \d/.test(l)).length, 4, 'rows are never dropped');
});

test('junk lines (chart numbers, key, page footer) are skipped and reported', () => {
  const r = result(MESSY);
  assert.equal(r.skipped.length, 9);
  assert.ok(r.skipped.includes('Page 3 of 7'));
  assert.ok(r.assumptions.some(a => /skipped 9 lines/.test(a)));
});

test('wrapped lines are re-joined', () => {
  const r = result(MESSY);
  assert.ok(r.entries.some(e => e.kind === 'note' && /from the bottom up\./.test(e.text)));
  const setup2 = rows(MESSY)[1];
  assert.equal(setup2, 'Set-up row 2 (WS): (p1, k1) 2 times, sm, p1, (k2, p2) 3 times, k2, p1, sm, (k1, p1) 2 times (24 sts)');
});

test('markers: "to 1 st before marker" and sm land where they should', () => {
  const r = result(MESSY);
  const rr = r.entries.filter(e => e.kind === 'row');
  rr.forEach(e => assert.deepEqual(e.warnings, [], `${S.rowLabel(e, r)}: ${e.warnings}`));
});

test('template + chart: rows written out with the chart repeated between the edges', () => {
  const out = rows(MESSY);
  assert.equal(out.length, 2 + 2 * 4);
  assert.equal(out[2], 'Chart B row 1 (RS): sl1 wyif pwise, k1, p1, k1, sm, (k1, yo, k2tog, k1) 4 times, sm, (k1, p1) 2 times (24 sts)   [repeat 1 of 2]');
  assert.equal(out[3], 'Chart B row 2 (WS): sl1 wyib kwise, p1, k1, p1, sm, p16, sm, (p1, k1) 2 times (24 sts)   [repeat 1 of 2]');
  assert.equal(rows(MESSY, { size: 2 }).length, 2 + 3 * 4);
});

// Optional: real patterns kept out of git in tests/private/.
(function () {
  let readText;
  try {
    readText = isNode ? f => require('fs').readFileSync(require('path').join(__dirname, f), 'utf8') : f => read('tests/' + f);
    const t = readText('private/sweater.txt');
    test('[private] sweater: every row clean, every stitch-count check matches, all 6 sizes', () => {
      for (let i = 0; i < 6; i++) {
        const r = result(t, { size: i });
        const rr = r.entries.filter(e => e.kind === 'row');
        // Charts B–E are pictures in the PDF, so losing the count after them is expected.
        rr.forEach(e => assert.deepEqual(e.warnings.filter(w => !/lost track of the stitch count at the chart rows/.test(w)), [], `size ${i + 1}, ${S.rowLabel(e, r)}`));
        const chartRows = rr.filter(e => e.tree.some(n => n.chartref));
        assert.ok(chartRows.length >= 64, 'front body rows point to their chart rows');
        const checks = r.entries.filter(e => e.kind === 'check');
        assert.ok(checks.length >= 2, 'found the "you have N sts" lines');
        checks.forEach(c => assert.equal(c.ok, true, `size ${i + 1}: expected ${c.n}, have ${c.have}`));
        // inline checks like "(= 84 sts remain on spare needle)" too
        const inline = [];
        const walk = n => { if (n.kind === 'group') n.iterations.forEach(it => it.forEach(walk)); else if (n.check) inline.push(n); };
        rr.forEach(e => e.tree.forEach(walk));
        inline.forEach(c => assert.equal(c.ok, true, `size ${i + 1}: ${c.text}`));
      }
    });
    let charts = null;
    try { charts = JSON.parse(readText('private/charts.json')); } catch (e) { /* optional */ }
    if (charts) test('[private] sweater with Charts B–E entered: no warnings at all, all 6 sizes', () => {
      for (let i = 0; i < 6; i++) {
        const r = result(t, { size: i, charts });
        const rr = r.entries.filter(e => e.kind === 'row');
        rr.forEach(e => assert.deepEqual(e.warnings, [], `size ${i + 1}, ${S.rowLabel(e, r)}`));
        assert.deepEqual(r.missingCharts, []);
        assert.ok(rr.filter(e => e.tree.some(n => n.chartLabel && /^Chart [BCDE]/.test(n.chartLabel))).length >= 64);
      }
    });
  } catch (e) { /* no private fixtures here */ }
})();

// Optional: pdf.js text items from real PDFs (tests/private/*.pdf.json), run through the PDF line builder.
(function () {
  const readText = isNode ? f => require('fs').readFileSync(require('path').join(__dirname, f), 'utf8') : f => read('tests/' + f);
  const pdfText = f => PDF.pagesToText(JSON.parse(readText(f)).map(p => PDF.itemsToLines(p.items, p.width)));
  let ocean = null, hito = null;
  try { ocean = pdfText('private/oceanborn.pdf.json'); } catch (e) { /* optional */ }
  try { hito = pdfText('private/hitofude.pdf.json'); } catch (e) { /* optional */ }
  let raglan = null;
  try { raglan = pdfText('private/raglan.pdf.json'); } catch (e) { /* optional */ }
  let pika = null;
  try { pika = pdfText('private/pikachu.pdf.json'); } catch (e) { /* optional */ }
  if (pika) test('[private] pikachu PDF: one copy per size, ordinal rounds, side box, shadow headings', () => {
    assert.ok(!/BRIM:BRIM|SHORT OVERVIEWSHORT/.test(pika), 'shadowed headings drawn once');
    assert.ok(/the hat\.\n\n(?:\s*\n)*Adult/.test(pika) || pika.indexOf('Sew the pom pom') > pika.indexOf('Fasten securely'), 'pom pom box after the rounds');
    for (const size of [0, 1]) {
      const r = result(pika, { size });
      assert.deepEqual(r.sizes.labels, ['Child', 'Adult']);
      const heads = r.entries.filter(e => e.kind === 'heading').map(e => e.text);
      assert.equal(heads.filter(h => h === 'BRIM').length, 1, 'only the chosen size');
      assert.ok(heads.includes(size ? "ADULT (22-24'/56-60 cm)" : "CHILD (20-21'/50-53 cm)"));
      const rr = r.entries.filter(e => e.kind === 'row');
      rr.forEach(e => assert.deepEqual(e.warnings, [], S.rowLabel(e, r)));
      assert.equal(r.entries.find(e => e.kind === 'castOn').n, 87);
      // Rib rnds 1-7 (the last one adds 9 sts), chart rnds 1-42 (pictures: they point to the chart), decreases 43-54.
      const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
      assert.deepEqual(rr.map(e => e.num), [...range(1, 7), ...range(1, 54)]);
      assert.deepEqual(rr.slice(0, 7).map(e => e.count), [87, 87, 87, 87, 87, 87, 96]);
      assert.ok(rr.slice(7, 49).every(e => e.count === 96), 'chart rounds keep 96 sts');
      assert.deepEqual(rr.slice(49).map(e => e.count), [88, 88, 80, 80, 72, 72, 64, 64, 56, 56, 48, 48]);
      assert.match(S.toText(r), /Rnd 5: Chart A1 row 5 over 46 sts, Chart A2 row 5 over 50 sts \(96 sts\)/);
      assert.match(S.toText(r), /Rnd 44: k88 \(colors from Chart A3 rnd 44\) \(88 sts\)/);
      assert.ok(r.entries.some(e => e.kind === 'warning' && /Charts A1 and A2 aren't written out/.test(e.text)));
      assert.ok(r.entries.some(e => e.kind === 'check' && e.n === 96 && e.ok === true), 'rib + inc 9 = 96');
      assert.ok(r.assumptions.some(a => /two Round 46s/.test(a)));
    }
    const r = result(pika);
    assert.equal(r.info.title, 'VetkaKnit Pikachu Pokemon Hat');
    assert.deepEqual(r.info.fields.map(f => f.label), ['Sizes', 'Gauge', 'Materials', 'Colors', 'Abbreviations']);
    assert.deepEqual(r.info.fields[4].items, ['Inc = Increase 1 yarn over']);
  });
  if (raglan) test('[private] raglan PDF: size tables read per size, no warnings, info box filled', () => {
    for (let i = 0; i < 5; i++) {
      const r = result(raglan, { size: i });
      assert.deepEqual(r.sizes.labels, ['2 yrs', '4 yrs', '6 yrs', '8 yrs', '10 yrs']);
      r.entries.filter(e => e.kind === 'row').forEach(e => assert.deepEqual(e.warnings, [], `size ${i + 1}, ${S.rowLabel(e, r)}`));
      assert.equal(r.entries.find(e => e.kind === 'castOn').n, [50, 50, 58, 60, 60][i]);
    }
    const r = result(raglan, { size: 2 });
    assert.equal(r.info.title, 'Kids’ (basic, seamless, top-down) Raglan Sweater');
    assert.deepEqual(r.info.fields.map(f => f.label), ['Designer', 'Sizes', 'Yarn', 'Finished measurements', 'Needles', 'Notions', 'Gauge', 'Abbreviations']);
    assert.ok(r.entries.some(e => e.kind === 'figures' && e.items.some(t => t.label === 'CO before marker' && t.value === '9 sts')));
    const r8 = result(raglan, { size: 3 });
    assert.ok(r8.entries.some(e => e.kind === 'castOn' && e.raw === 'CO 60 sts (using Needle A)'), 'lead-in folded into the cast-on');
    assert.ok(!r8.entries.some(e => e.kind === 'note' && /^(?:R shoulder|Neck back|L shoulder) \d+ sts$/.test(e.text)), 'used table lines hidden');
    const cp = r8.entries.find(e => e.kind === 'figures' && e.items.some(t => t.label === 'St count'));
    assert.deepEqual(cp.items.map(t => t.label), ['Total rows since CO', 'St count', 'Each shoulder', 'Neck back', 'Each side of neck front']);
    assert.equal(cp.items[1].ok, true);
    assert.ok(!r.entries.some(e => /Raglan Sweater ~|©/.test(e.text || '')), 'running footer dropped');
  });
  if (ocean) test('[private] oceanborn PDF: two columns read in order, every row 35 sts, no warnings', () => {
    const r = result(ocean);
    const rr = r.entries.filter(e => e.kind === 'row');
    assert.equal(rr.length, 8);
    rr.forEach(e => { assert.deepEqual(e.warnings, [], S.rowLabel(e, r)); assert.equal(e.count, 35, S.rowLabel(e, r)); });
    assert.deepEqual(r.info.fields.map(f => f.label), ['Yarn', 'Needles', 'Gauge', 'Sizes', 'Notions', 'Techniques', 'Abbreviations', 'Reading charts']);
    assert.ok(r.entries.some(e => e.kind === 'heading' && e.text === 'Seaming'));
  });
  if (hito) test('[private] hitofude PDF: sizes named, Chart A read, schematic dropped', () => {
    const r = result(hito);
    // The capitals title on line 1 doesn't end the info before "SIZES:" (byline and blurb come between).
    assert.equal(r.info.title, 'Hitofude Cardigan');
    assert.deepEqual(r.info.fields.map(f => f.label), ['Designer', 'Sizes', 'Finished measurements', 'Yarn', 'Needles', 'Notions', 'Gauge']);
    assert.deepEqual(r.sizes.labels, ['XS', 'S', 'M', 'L', 'XL', 'XXL']);
    assert.deepEqual(r.missingCharts, ['B', 'C', 'D', 'E']);
    assert.ok(!r.entries.some(e => /BACK NECK|a a 86cm|36¼/.test(e.text || '')));
  });
})();

test('construction step: spare needle, 3-needle BO, knit the spare sts', () => {
  const t = `CO 20.\nRow 1: knit.\nSEAM: Place 8 sts on spare needle, fold with RS together, using 3 needle bind off, BO 5 sts (= 2 sts remain on spare needle), PM, k to end.\nJOIN: Slip 1 st on right hand needle to other side of main needle, k all sts on spare needle, k1.\nNow you have 17 sts.`;
  const r = result(t);
  const steps = r.entries.filter(e => e.step);
  assert.equal(steps.length, 2);
  steps.forEach(e => assert.deepEqual(e.warnings, []));
  assert.equal(steps[0].count, 15);
  assert.ok(r.entries.some(e => e.kind === 'check' && e.ok === true && e.n === 17));
});

test('diagram labels and bullets are cleaned up', () => {
  const r = result(`●BODY
CO 10.
Row 1: knit.
PM
3 needle BO
Fold
Row 2: purl.`);
  assert.deepEqual(r.skipped, ['PM', '3 needle BO', 'Fold']);
  assert.ok(r.entries.some(e => e.kind === 'heading' && e.text === 'BODY'));
});

test('"*X*, RM, repeat * to * once more" and "Repeat [k1, p1] to marker"', () => {
  const t = `CO 22. Join in the round.\nRnd 1: k11, pm, k11, pm.\nRnd 2: *Repeat [k1, p1] to 3 sts before marker, k1, p2tog*, RM, repeat * to * once more, SM.\nRnd 3: Repeat [k1, p1] to marker, SM.`;
  const r = rows(t);
  assert.equal(r[1], 'Rnd 2: (k1, p1) 4 times, k1, p2tog, rm, (k1, p1) 4 times, k1, p2tog, sm (20 sts)');
  assert.equal(r[2], 'Rnd 3: (k1, p1) 10 times, sm (20 sts)');
});

test('"Kfb18" means kfb 18 times; "maker" typo means marker', () => {
  const r = rows(`CO 10.\nRow 1: Kfb4, pm, k6.\nRow 2: p to maker, sm, p8.`);
  assert.equal(r[0], 'Row 1 (RS): kfb 4 times, pm, k6 (14 sts)');
  assert.equal(r[1], 'Row 2 (WS): p6, sm, p8 (14 sts)');
});

test('"BO N sts using X method as follows: …" keeps the how-to out of the stitches', () => {
  // Row 1 ends at the k20 end, so after turning, the bind off starts there.
  const r = result(`CO 30.\nRow 1: k10, pm, k20.\nSTEP 2: BO 10 sts using Elastic BO method as follows: k1, *k1, insert left needle into both sts, k2tog tbl*. Make sure you have 9 sts before next marker.`);
  const step = r.entries.find(e => e.step);
  assert.ok(step, 'recognized as a step');
  assert.deepEqual(step.warnings, []);
  assert.match(step.howto[0], /How to do the Elastic bind off: k1, \*k1/);
  assert.equal(step.count, 20);
});

test('flat rows then rounds: each row\'s own word decides', () => {
  const t = `CO 4.\nRow 1 (RS): k2, p2.\nRow 2: work as established.\nJoin to work in the round.\nRnd 1: k2, p2.\nRnd 2: knit the knits and purl the purls.`;
  const r = rows(t);
  assert.equal(r[1], 'Row 2 (WS): k2, p2 (4 sts)');   // flat: turned, so k↔p and order reversed
  assert.equal(r[3], 'Rnd 2: k2, p2 (4 sts)');        // round: same as before
});

log('pdf text');
test('glossary: categories sort terms without losing custom definitions', () => {
  const entries = [{ abbr: 'SSK' }, { abbr: 'k2tog' }, { abbr: 'PM' }, { abbr: 'custom', def: 'special' }, { abbr: 'K' }];
  const groups = S.groupGlossary(entries);
  assert.deepEqual(groups.map(g => g.label), ['Basic stitches', 'Decreases', 'Markers & orientation', 'Other terms']);
  assert.deepEqual(groups[1].items.map(x => x.abbr), ['k2tog', 'SSK']);
  assert.equal(groups[3].items[0].def, 'special');
  assert.equal(entries[0].abbr, 'SSK');
});

test('glossary: crochet terminology changes preserve groups', () => {
  for (const terms of ['us', 'uk']) {
    const key = S.buildKey({ terms, used: new Set(['c:sc', 'c:inc', 'c:dc2tog', 'x:blo']) });
    const groups = S.groupGlossary(key);
    assert.deepEqual(groups.map(g => g.label), ['Basic stitches', 'Increases', 'Decreases', 'Stitch placement']);
    assert.equal(groups[0].items[0].abbr, terms === 'uk' ? 'dc' : 'sc');
  }
});
test('pickup lists: separate actions with a checked total and decimal measurement', () => {
  for (const total of [15, 16]) {
    const r = result(['EDGING', 'Pick up and knit along the edge:',
      'Pick up across short edge: 5 sts', 'Pick up across long edge: 10 sts',
      'Total stitches picked up: ' + total + ' sts', 'Work until desired height.',
      'Border height: .5 in. (1.27 cm)', 'Bind off loosely.'].join('\n'));
    const list = r.entries.find(e => e.summary).summary;
    assert.equal(list.steps.length, 4);
    const check = list.annotations[1][0].figures.items[0];
    assert.equal(check.have, 15);
    assert.equal(check.ok, total === 15);
    assert.equal(list.annotations[2][0].figures.items[0].value, '0.5 in. (1.27 cm)');
  }
});

test('repeat-piece reminders and finishing actions keep references separate', () => {
  const r = result(['SECOND STRAP', 'Complete this strap as you did the first one.',
    'FINISH', 'If you find gaps, use yarn to close them.', 'Weave in ends but do not trim.',
    'Wet block. After drying, snip the ends.', 'NOTES', '1. Example, Craft Book, 2017.'].join('\n'));
  const groups = r.entries.filter(e => e.summary);
  assert.equal(groups[0].summary.steps.length, 1);
  assert.equal(groups[1].summary.steps.length, 4);
  assert.ok(r.entries.some(e => !e.folded && /Craft Book/.test(e.text)));
});
test('star blocks: zero repeats still works the first pass', () => {
  const r = result('CO 20.\nBORDER\n*K2tog, knit to last 2 sts, SSK…\n…then K 2 rnds…\n… then repeat from * 0 times.\nSt count: 18 sts');
  const list = r.entries.find(e => e.summary).summary;
  assert.deepEqual(list.steps, ['Round 1 — K2tog, knit to last 2 sts, SSK', 'Round 2 — Knit.', 'Round 3 — Knit.']);
  assert.ok(list.original[2].includes('0 times'));
});

test('star blocks: additional repeats include every plain row', () => {
  const r = result('CO 20.\n*Purl across...\n...then knit 1 row...\n...then rep from * 2 more times.');
  const list = r.entries.find(e => e.summary).summary;
  assert.equal(list.steps.length, 6);
  assert.equal(list.steps[4], 'Row 5 — Purl across');
});

test('checklists depend on actions, independent of section and craft', () => {
  for (const heading of ['FINISHING', 'POCKET', 'STRAP']) {
    for (const craft of ['knit', 'crochet']) {
      const r = result([heading, 'Thread a needle with matching yarn.',
        'Sew the edges together. Leave a long tail.', 'Optional: add a button.',
        'Weave in the ends.'].join('\n'), { craft });
      const list = r.entries.find(e => e.summary)?.summary;
      assert.deepEqual(list.steps, ['Thread a needle with matching yarn.', 'Sew the edges together.', 'Leave a long tail.', 'Weave in the ends.']);
      assert.ok(list.annotations[2][0].tip.includes('button'));
    }
  }
});

test('prose checklists attach pickups and distances to the relevant action', () => {
  const r = result(['BORDER', 'Place stitches on needle. Pick up and knit along edge. Leave a tail.',
    'Sts to pick up: 12 sts', 'St count: 30 sts', 'K in the rnd without shaping.',
    'Distance from edge: 2 in. (5 cm)', 'P 1 rnd.'].join('\n'));
  const list = r.entries.find(e => e.summary)?.summary;
  assert.equal(list.annotations[1][0].figures.items[1].value, '30 sts');
  assert.equal(list.annotations[3][0].figures.items[0].value, '2 in. (5 cm)');
  assert.equal(list.steps[4], 'Purl 1 round.');
});
function splitExample(n) {
  return result([
    'CO 40.', 'Rnd 1: K5, pm, k8, pm, k14, pm, k8, pm, k5.',
    'DIVIDE', 'Remove beginning of round marker.',
    'Knit to first marker and place right sleeve on holder.',
    'Right underarm cast on: 6 sts',
    'Remove marker and knit across back.',
    'Place left sleeve on waste yarn.',
    'Cast on for underarm, place marker, then cast on again.',
    'Left underarm CO before marker: 2 sts',
    'Left underarm CO after marker: 4 sts',
    'St count: ' + n + ' sts', 'body', 'K until desired length.',
    'Length from shoulder: 20 cm', 'Rnd 1: Knit.'
  ].join('\n'));
}

test('split: hold sleeves, add both underarms and carry the count forward', () => {
  const r = splitExample(36);
  const split = r.entries.find(e => e.summary)?.summary;
  assert.equal(split.target, 36);
  assert.ok(split.steps.some(s => s.includes('8 right sleeve')));
  assert.equal(r.entries.filter(e => e.kind === 'row').pop().count, 36);
  assert.ok(r.entries.some(e => e.summary?.measurement?.[1] === '20 cm'));
});

test('split: do not hide instructions when totals disagree', () => {
  const r = splitExample(38);
  assert.ok(r.entries.some(e => e.kind === 'warning' && /36 body stitches/.test(e.text)));
  assert.ok(r.entries.some(e => !e.folded && /right sleeve on holder/.test(e.text)));
});

test('measured ribbing keeps both units and does not invent rounds', () => {
  const r = result('CO 30.\nHEM\nWork in 2x1 ribbing until desired length.\nLength: 2 in. (5 cm)\nBind off loosely.');
  const rib = r.entries.find(e => e.summary)?.summary;
  assert.equal(rib.measurement[1], '2 in. (5 cm)');
  assert.ok(rib.steps[0].includes('K2, P1'));
  assert.equal(rib.steps[1], 'Bind off loosely.');
  assert.ok(!r.entries.some(e => e.kind === 'row'));
});

function shapingExample(total) {
  return [
    'CO 12.', 'Row 1: K3, pm, k6, pm, k3.',
    'CO before marker: 2 sts', 'CO after marker: 3 sts',
    'Join in the round, then knit 1 round.',
    'Inc rnd using kfb: *k to 1 st before marker, kfb, sm, kfb, repeat from * 1 time more, k to end.',
    'All non-inc rnds: k around.', 'Begin with an inc rnd.',
    'Work an inc rnd every 2 rnds.',
    'Increases: 3 inc rnds', 'Total rounds: ' + total + ' rnds total',
    'St count total: 29 sts'
  ].join('\n');
}

test('shaping: cast on across the join and increase at existing markers', () => {
  const r = result(shapingExample(6));
  const rounds = r.entries.filter(e => e.isRound);
  assert.deepEqual(rounds.map(e => e.count), [17, 21, 21, 25, 25, 29]);
  rounds.forEach(e => assert.deepEqual(e.warnings, []));
  assert.equal(rounds[5].expected, 29);
  const summary = r.entries.find(e => e.summary).summary;
  assert.deepEqual([summary.start, summary.target, summary.total], [17, 29, 6]);
  assert.ok(summary.original.some(line => line.includes("every 2 rnds")));
  assert.ok(summary.setupText.includes("Cast on 2 sts"));
});

test('shaping: retain notes and flag conflicting totals', () => {
  const r = result(shapingExample(9));
  assert.ok(r.entries.some(e => e.kind === 'warning' && /interval/.test(e.text)));
  assert.ok(!r.entries.some(e => e.isRound));
});

test('shaping: missing setup keeps readable instructions without invented counts', () => {
  const r = result(shapingExample(6).split('\n').slice(2).join('\n'));
  const rounds = r.entries.filter(e => e.isRound);
  assert.equal(rounds.length, 6);
  assert.equal(rounds[1].count, null);
  assert.ok(S.renderRow(rounds[1], r)[0].text.includes('kfb'));
});

test('changing the title and byline preserves the instructions', () => {
  const parse = (title, author) => result([
    title, 'by ' + author, 'Yarn: Wool', 'Needles: 4 mm', 'CO 4.', 'R1: K2, P2.', 'R2: P2, K2.'
  ].join('\n'));
  const a = parse('Sample One', 'Alex Example');
  const b = parse('Another Title', 'Sam Example');
  assert.equal(a.info.title, 'Sample One');
  assert.equal(b.info.title, 'Another Title');
  assert.equal(a.entries.filter(e => e.kind === 'row').length, 2);
  assert.deepEqual(a.entries, b.entries);
});


const it = (str, x, y, w, h = 10) => ({ str, transform: [h, 0, 0, h, x, y], width: w, height: h });
const pdfLabels = ['Row #', 'R#', 'R. #', 'Row # (RS)', 'Rnd #', 'Round #', '#'];
for (const label of pdfLabels) {
  const row = (n, body) => label.replace('#', n) + ': ' + body;
  test('pdf: columns of short instructions ' + label, () => {
    for (const body of ['K8, P2.', 'Sc 10.', 'Knit across all stitches.']) {
      for (const h of [8, 10, 12]) {
        const expected = Array.from({ length: 12 }, (_, i) => row(i + 1, body));
        const items = expected.map((s, i) => it(s, i < 6 ? 45 : 310, 700 - i % 6 * h * 1.4, 170, h));
        assert.deepEqual(PDF.itemsToLines(items, 595).filter(Boolean), expected);
      }
    }
  });
  test('pdf: repeated page edges keep ' + label + ' through stitch counting', () => {
    const rows = [1, 2, 3, 4, 5, 6].map(i => row(i, 'K2, P2.'));
    const pages = [0, 2, 4].map(i => ['Page ' + i, rows[i], rows[i + 1], '© 2025']);
    const text = PDF.pagesToText(pages);
    assert.equal(text, rows.join('\n'));
    const parsed = result('CO 4.\n' + text).entries.filter(e => e.kind === 'row');
    assert.deepEqual(parsed.map(e => e.count), [4, 4, 4, 4, 4, 4]);
  });
}

test('pdf: matching margin text in the body survives', () => {
  const pages = [1, 2, 3].map(n => ['Row 1', 'Row 2', 'Row 3', 'Section 8', 'Row 4', 'Row 5', 'Section ' + n]);
  assert.deepEqual(PDF.pagesToText(pages).match(/Section \d/g), Array(3).fill('Section 8'));
});

test('pdf: ordinal rounds survive repeated margins', () => {
  const rows = [4, 5, 6].map(n => n + 'th round: K4.');
  assert.equal(PDF.pagesToText(rows.map(r => [r])), rows.join('\n'));
});

test('pdf: numeric size columns stay beside their labels', () => {
  const items = [];
  for (let i = 0; i < 6; i++) items.push(it('Row ' + i + ': K2.', 40, 700-i*14, 100), it('40 50 sts', 320, 700-i*14, 80));
  assert.equal(PDF.itemsToLines(items, 595).length, 6);
});


test('pdf: pieces on one baseline join into a line, top to bottom', () => {
  const lines = PDF.itemsToLines([
    it('Row 2:', 0, 685, 30), it('purl.', 34, 685, 22),
    it('Row 1 (RS):', 0, 700, 50), it('k2,', 54, 700.5, 15), it('p2.', 72, 699.6, 15),
  ]);
  assert.deepEqual(lines, ['Row 1 (RS): k2, p2.', 'Row 2: purl.']);
});

test('pdf: touching pieces (font changes mid-word) are not split', () => {
  assert.deepEqual(PDF.itemsToLines([it('k2', 0, 100, 10), it('tog', 10.5, 100, 15), it(', yo', 26, 100, 18)]), ['k2tog, yo']);
});

test('pdf: blank items are dropped', () => {
  assert.deepEqual(PDF.itemsToLines([it(' ', 0, 100, 3), it('Cast on 24 sts.', 0, 80, 70)]), ['Cast on 24 sts.']);
});

test('pdf: a wide gap on one baseline becomes a tab; the pattern reader splits it', () => {
  assert.deepEqual(PDF.itemsToLines([it('k on RS, p on WS', 0, 100, 80), it('ROW 1: K3, k2tog.', 200, 100, 90)]),
    ['k on RS, p on WS\tROW 1: K3, k2tog.']);
  assert.equal(rows('k on RS, p on WS\tROW 1: K3, k2tog, k2.')[0], 'Row 1 (RS): k3, k2tog, k2 (6 sts)');
});

test('pdf: a two-column page reads the left column, then the right', () => {
  const items = [];
  for (let i = 0; i < 6; i++) {
    items.push(it(`left column line ${i + 1}`, 57, 700 - i * 14, 200));
    items.push(it(`right column line ${i + 1}`, 305, 700 - i * 14, 200));
  }
  items.push(it('A full-width title that crosses the middle of the page', 57, 740, 480));
  const lines = PDF.itemsToLines(items, 595).filter(Boolean);
  assert.equal(lines[0], 'A full-width title that crosses the middle of the page');
  assert.deepEqual(lines.slice(1, 4), ['left column line 1', 'left column line 2', 'left column line 3']);
  assert.equal(lines[7], 'right column line 1');
});

test('pdf: a single-column page is not split', () => {
  const items = [];
  for (let i = 0; i < 12; i++) items.push(it('Some running text that goes right across the page width', 57, 700 - i * 14, 480));
  assert.equal(PDF.itemsToLines(items, 595).length, 12);
});

log('crochet');

test('foundation chain + sc in 2nd ch from hook', () => {
  const t = `Ch 11.\nRow 1: sc in 2nd ch from hook and in each ch across. (10)\nRow 2: ch 1, turn, sc in each st across. (10)`;
  const r = rows(t);
  assert.equal(r[0], 'Row 1: sc in 2nd ch from hook, sc in each of next 9 sts (10 sts)');
  assert.equal(r[1], "Row 2: ch 1 (turning ch, doesn't count as a st), turn, sc in each of next 10 sts (10 sts)");
});

test('amigurumi rounds', () => {
  const t = `Rnd 1: 6 sc in magic ring (6)\nRnd 2: inc in each st around (12)\nRnd 3: (sc, inc) x6 (18)\nRnd 4: *sc in next 2 sts, inc; rep from * around (24)\nRnd 5: sc 24\nRnd 6: (sc 2, dec) 6 times (18)`;
  const r = result(t);
  const rr = r.entries.filter(e => e.kind === 'row');
  assert.deepEqual(rr.map(e => e.count), [6, 12, 18, 24, 24, 18]);
  rr.forEach(e => assert.deepEqual(e.warnings, [], `Rnd ${e.num}: ${e.warnings}`));
  const t3 = rows(t, {}, { repeats: 'group' })[2];
  assert.equal(t3, 'Rnd 3: (sc in next st, inc) 6 times (18 sts)');
});

test('ch 3 counts as dc', () => {
  const t = `Ch 12.\nRow 1: dc in 4th ch from hook and in each ch across. (10)\nRow 2: ch 3 (counts as first dc), turn, dc in each st across. (10)`;
  const rr = result(t).entries.filter(e => e.kind === 'row');
  assert.equal(rr[0].count, 9); // 4th ch from hook skips 3 ch, which here don't count
  assert.ok(rr[0].warnings.some(w => /pattern says 10/.test(w)));
});

test('UK terms read as UK and shown as UK', () => {
  const t = `Ch 11.\nRow 1: dc in 2nd ch from hook and in each ch across. (10)`;
  const r = result(t, { terms: 'uk' });
  assert.equal(r.entries.find(e => e.kind === 'row').count, 10);
  const line = S.toText(r).split('\n').find(l => l.startsWith('Row 1'));
  assert.equal(line, 'Row 1: dc in 2nd ch from hook, dc in each of next 9 sts (10 sts)');
  const key = S.buildKey(r).find(k => k.abbr === 'dc');
  assert.match(key.def, /US pattern name: single crochet/);
});

test('V-stitch cluster in one stitch', () => {
  const t = `Ch 9.\nRow 1: (dc, ch 1, dc) in 5th ch from hook, sk 1 ch, (dc, ch 1, dc) in next ch, sk next ch, dc in last ch.`;
  const e = result(t).entries.find(x => x.kind === 'row');
  assert.deepEqual(e.warnings, []);
  assert.equal(e.count, 7);
});

test('diagram labels in the middle of a wrapped sentence are dropped', () => {
  const t = `CO 20 sts.\nRow 1: k to end.\nFLAP: Turn the piece over, fold your\nPM\nFold\nwork in half, k10, PM, k to end.\nRnd 1: k to marker, sm, p to end.`;
  const r = result(t);
  const step = r.entries.find(e => e.kind === 'row' && e.step);
  assert.ok(step, 'step found');
  assert.ok(r.skipped.includes('PM') && r.skipped.includes('Fold'));
  const rnd = r.entries.find(e => e.kind === 'row' && e.isRound);
  assert.deepEqual(rnd.warnings, []);
});

test('step label alone on its own line', () => {
  const t = `CO 20 sts.\nRow 1: k to end.\nFLAP:\nTurn the piece over, k10, PM, k to end.\nRnd 1: k to marker, sm, p to end.`;
  const r = result(t);
  assert.ok(r.entries.find(e => e.kind === 'row' && e.step && e.label === 'Flap'));
  assert.deepEqual(r.entries.find(e => e.kind === 'row' && e.isRound).warnings, []);
});

test('"remove all markers" inside a directive sentence still removes them', () => {
  const t = `CO 12 sts.\nSet-up row: k6, pm, k6.\nBEGIN: Work Chart A for 2 rows. Remove all markers in last row.\nCHART A\nRow 1: k to end.\nRow 2: p to end.\nAFTER\nRnd 1: k to end.`;
  const r = result(t);
  const rnd = r.entries.filter(e => e.kind === 'row').pop();
  assert.deepEqual(rnd.warnings, []);
  assert.ok(!/sm/.test(S.toText(r).split('\n').filter(l => /^Rnd 1/.test(l))[0]));
});

test('rows that need markers when none were ever placed get one clear note', () => {
  const t = `Rnd 1: *k to 3 sts before marker, k2tog, k1*, rm, rep * to * once more, sm.\nRnd 2: k to marker, sm.`;
  const rr = result(t, { castOn: 40 }).entries.filter(e => e.kind === 'row');
  assert.equal(rr[0].warnings.length, 1);
  assert.match(rr[0].warnings[0], /no markers were placed/);
  assert.equal(rr[1].warnings.length, 1);
  assert.match(rr[1].warnings[0], /needs markers too/);
});

test('charts that are only pictures: rows point to the chart row on each part', () => {
  const t = `CO 30 sts.
Set-up row (WS): p10, pm, p10, pm, p10.
CHART A
Row 1: k to end.
Row 2: p to end.
BODY
Row 1 (RS): Work Chart B to 1st marker, sm, work Chart A to last marker, sm, work Chart B to end.
NEXT 3 ROWS: Work in pattern as established, ending with Row 4 of Chart B.
NEXT 2 ROWS: Work Chart C for each Front, Chart A for Back.
Row 1 (WS): p to end.`;
  const r = result(t);
  const txt = S.toText(r).split('\n');
  assert.ok(r.entries.some(e => e.kind === 'warning' && /Charts B and C aren't written out/.test(e.text)));
  const line = n => txt.filter(l => /^(Row|Next row)/.test(l))[n];
  assert.match(line(0), /^Row 1 \(RS\): Chart B row 1 to the 1st marker, sm, Chart A row 1: k10, sm, Chart B row 1 to the end$/);
  assert.match(line(1), /Chart B row 2 .*Chart A row 2 to the last marker/);
  assert.match(line(2), /Chart B row 3 .*Chart A row 1 to the last marker/);   // Chart A has 2 rows, so it wraps
  assert.ok(!/ending with/.test(line(2)));
  assert.match(line(3), /Chart B row 4 .*\(ending with row 4 of chart b\)/);
  assert.match(line(4), /Chart C row 1 on each front, Chart A row 1 on the back/);
  assert.match(line(5), /Chart C row 2 on each front, Chart A row 2 on the back/);
  const last = r.entries.filter(e => e.kind === 'row').pop();
  assert.equal(last.warnings.length, 1);
  assert.match(last.warnings[0], /lost track of the stitch count at the chart rows/);
});

test('"to N sts before last marker", set-up row with notes, "BO in pattern to marker"', () => {
  const t = `CO 24 sts.\nSet-up row: k4, pm, k8, pm, k8, pm, k4.\nSET UP ROW (Begin work back and forth)(WS): p2, *k2, p2; keep markers in place, repeat from * to 2 sts before last marker, p2, sm, p4.\nBIND OFF (RS): [Regular BO in pattern to marker, RM] 3x, BO in pattern to end. Cut yarn.`;
  const r = result(t);
  const rows = r.entries.filter(e => e.kind === 'row');
  assert.ok(r.entries.some(e => e.kind === 'note' && e.text === 'Begin work back and forth.'));
  assert.equal(S.rowLabel(rows[1]), 'Set-up row');
  assert.equal(rows[1].side, 'WS');
  assert.deepEqual(rows[1].warnings, []);
  assert.equal(rows[1].count, 24);
  assert.equal(S.rowLabel(rows[2]), 'Bind off');
  assert.ok(!rows[2].warnings.some(w => /recognize/.test(w)), rows[2].warnings.join(' / '));
});

test('"3 vertical pattern repeats"', () => {
  const t = `CO 10 sts.\nWork Chart A until you have completed 3 vertical pattern repeats.\nCHART A\nRow 1: k to end.\nRow 2: p to end.`;
  const rows = result(t).entries.filter(e => e.kind === 'row');
  assert.equal(rows.length, 6);
});

test('chart editor grid → written rows: RS right to left, WS left to right', () => {
  const txt = S.chartToText({ name: 'b', rows: ['/..-', '/..-', 'xo..'] });
  assert.equal(txt, [
    'CHART B (from the chart editor)',
    'Row 1 (RS): p1, k2, k2tog.',
    'Row 2 (WS): p2tog, p2, k1.',
    'Row 3 (RS): k2, yo.',
  ].join('\n'));
  assert.equal(S.chartToText({ name: 'C', round: true, rows: ['.-'] }).split('\n')[1], 'Rnd 1: p1, k1.');
});

test('charts from the editor are worked across their part of the row', () => {
  const t = `CO 12 sts.\nSet-up row (WS): p2, pm, p8, pm, p2.\nRow 1 (RS): k2, sm, work Chart B to next marker, sm, k2.\nNEXT 3 ROWS: Work in pattern as established.`;
  const charts = [{ name: 'B', rows: ['.o.', '...', '/.x', 'x..'] }];
  const r = result(t, { charts });
  const rows = r.entries.filter(e => e.kind === 'row');
  const txt = S.toText(r).split('\n').filter(l => /^(Row|Next)/.test(l));
  assert.equal(txt[0], 'Row 1 (RS): k2, sm, Chart B row 1: (k1, yo, k1) 4 times, sm, k2 (16 sts)');
  assert.match(txt[1], /Chart B row 2: p12/);
  assert.match(txt[2], /Chart B row 3: \(k1, k2tog\) 4 times/);
  assert.deepEqual(rows.flatMap(e => e.warnings), []);
  assert.equal(rows[rows.length - 1].count, 12);   // 12 → 16 (yo) → 16 → 12 (k2tog)
  assert.ok(!r.entries.some(e => e.kind === 'warning'), 'no "chart is a picture" note');
  assert.deepEqual(r.missingCharts, []);
});

test('craft auto-detect', () => {
  assert.equal(S.detectCraft('Rnd 1: 6 sc in magic ring'), 'crochet');
  assert.equal(S.detectCraft('Row 1: k2, p2'), 'knit');
});

log(`\n${pass} passed, ${fail} failed`);
if (isNode) process.exit(fail ? 1 : 0); else if (fail) throw new Error(fail + ' failed');
