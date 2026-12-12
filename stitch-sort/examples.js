/* stitch-sort examples: the patterns in the "try an example…" menu.
 * Shared by the app and the test corpus (tests/corpus.js), which snapshots each one.
 */
(function (root) {
  'use strict';

  const texts = {
    lace: `Using the long-tail method, cast on 23 stitches.
Rows 1-6: Knit (garter border).

Lace pattern:
Row 1 (RS): K3, *k1, yo, k2, sk2p, k2, yo; rep from * to last 4 sts, k4.
Row 2 and all WS rows: K3, purl to last 3 sts, k3.
Row 3: K3, *k2, yo, k1, sk2p, k1, yo, k1; rep from * to last 4 sts, k4.
Row 5: K3, *k3, yo, sk2p, yo, k2; rep from * to last 4 sts, k4.
Repeat Rows 1–6 until scarf measures 60" from cast-on edge, ending with a WS row.
Knit 6 rows. Bind off loosely.`,
    edge: `Row 1 (RS): k2, k2tog, yo, p1, yo, ssk, k2
Row 2: work as established`,
    hat: `Cast on 96 sts. Place marker and join to work in the round, being careful not to twist.
Rnd 1: *k2, p2; rep from * around.
Rnds 2-12: Knit the knits and purl the purls.
Next rnd: Knit.
Work 4 rnds even.
Crown:
Rnd 1: *k10, k2tog; rep from * around. (88 sts)
Rnd 2: Knit.
Rnd 3: *k9, k2tog; rep from * around. (80 sts)`,
    blanket: `Ch 22.
Row 1 (RS): Hdc in 3rd ch from hook and in each ch across. Turn. (20 hdc)
Row 2: Ch 2 (does not count as a stitch), hdc in each st across, turn. (20)
Row 3: Ch 1, sc in first st, *ch 1, sk next st, sc in next st; rep from * to last st, sc in last st. Turn.
Row 4: Ch 1, sc in first st, *sc in ch-1 sp, ch 1, sk next st; rep from * to last st, sc in last st. Turn.
Repeat Rows 3-4 until blanket measures 30".
Fasten off.`,
    ami: `Rnd 1: 6 sc in magic ring (6)
Rnd 2: inc in each st around (12)
Rnd 3: (sc, inc) x6 (18)
Rnd 4: *sc in next 2 sts, inc; rep from * around (24)
Rnds 5-8: sc in each st around (24)
Rnd 9: (sc 2, dec) 6 times (18)
Rnd 10: (sc, dec) x6 (12)
Stuff firmly.
Rnd 11: dec 6 times (6)
Fasten off, leaving a long tail. Weave through front loops and pull tight.`,
  };

  // Settings an example is meant to be seen with.
  const settings = {
    edge: { edgeN: 3 },
  };

  const api = { texts, settings };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StitchSortExamples = api;
})(typeof window !== 'undefined' ? window : globalThis);
