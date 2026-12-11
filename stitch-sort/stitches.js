/* stitch-sort: stitch dictionaries for knitting and crochet.
 *
 * Each knitting entry says how many stitches it uses up (consumes) and what it
 * leaves on the right needle (faces). A face is how the new stitch looks from
 * the side it was worked on: 'k' (a V) or 'p' (a bump). That is what lets
 * "work as established" figure out the next row.
 *
 * Crochet entries are named by US terms internally; UK names are display-only.
 */
(function (root) {
  'use strict';

  const KNIT = {
    // Numbered stitches: "k5" means 5 of them.
    k:    { consumes: 1, faces: ['k'], numbered: true, words: 'knit',
            def: 'Knit. Put the right needle into the front of the stitch from left to right, wrap the yarn around it, and pull a loop through. "k3" means knit 3 stitches.' },
    p:    { consumes: 1, faces: ['p'], numbered: true, words: 'purl',
            def: 'Purl. With the yarn in front, put the right needle into the front of the stitch from right to left, wrap the yarn, and pull a loop through. "p3" means purl 3 stitches.' },
    ktbl: { consumes: 1, faces: ['ktbl'], numbered: true, words: 'knit through the back loop',
            def: 'Knit through the back loop. Knit the stitch, but put the needle into the back leg of the stitch instead of the front. This twists it.' },
    ptbl: { consumes: 1, faces: ['ptbl'], numbered: true, words: 'purl through the back loop',
            def: 'Purl through the back loop. Purl the stitch, but go into the back leg of the stitch. This twists it.' },
    sl:   { consumes: 1, faces: ['k'], numbered: true, words: 'slip',
            def: 'Slip. Move the stitch from the left needle to the right needle without knitting or purling it. Slip purlwise (as if to purl) unless told otherwise.' },
    bo:   { consumes: 1, faces: [], numbered: true, words: 'bind off',
            def: 'Bind off. Work 2 stitches, then lift the first one over the second and off the needle. Keep working 1 more and lifting over. "BO 3" removes 3 stitches. The stitch left on the right needle counts as the first stitch of the next instruction.' },
    co:   { consumes: 0, faces: ['k'], numbered: true, words: 'cast on',
            def: 'Cast on. In the middle of a row this usually means the backward-loop cast on: twist a loop of yarn and put it on the right needle. Adds stitches.' },

    pu:   { consumes: 0, faces: ['k'], numbered: true, words: 'pick up and knit', abbr: 'pick up and knit',
            def: 'Pick up and knit. Put the needle into the edge (or into a bump on the back of a crochet chain), wrap the yarn, and pull a loop through. Each one makes a new stitch on your needle.' },

    // Decreases
    k2tog: { consumes: 2, faces: ['k'], words: 'knit 2 together',
             def: 'Knit 2 together. Put the needle into the next 2 stitches at once and knit them as if they were 1. Takes away 1 stitch. Leans right.' },
    k3tog: { consumes: 3, faces: ['k'], words: 'knit 3 together',
             def: 'Knit 3 together. Knit the next 3 stitches as if they were 1. Takes away 2 stitches. Leans right.' },
    p2tog: { consumes: 2, faces: ['p'], words: 'purl 2 together',
             def: 'Purl 2 together. Purl the next 2 stitches as if they were 1. Takes away 1 stitch.' },
    p3tog: { consumes: 3, faces: ['p'], words: 'purl 3 together',
             def: 'Purl 3 together. Purl the next 3 stitches as if they were 1. Takes away 2 stitches.' },
    ssk:   { consumes: 2, faces: ['k'], words: 'slip, slip, knit',
             def: 'Slip, slip, knit. Slip 2 stitches one at a time as if to knit, put the left needle into the front of both, and knit them together. Takes away 1 stitch. Leans left.' },
    sssk:  { consumes: 3, faces: ['k'], words: 'slip, slip, slip, knit',
             def: 'Slip, slip, slip, knit. Like ssk but with 3 stitches. Takes away 2 stitches. Leans left.' },
    ssp:   { consumes: 2, faces: ['p'], words: 'slip, slip, purl',
             def: 'Slip, slip, purl. Slip 2 stitches one at a time as if to knit, move them back to the left needle, and purl them together through the back loops. Takes away 1 stitch.' },
    skp:   { consumes: 2, faces: ['k'], words: 'slip 1, knit 1, pass slipped stitch over',
             def: 'Slip 1 as if to knit, knit 1, then lift the slipped stitch over the knit one and off the needle. Takes away 1 stitch. Leans left.' },
    sk2p:  { consumes: 3, faces: ['k'], words: 'slip 1, knit 2 together, pass slipped stitch over',
             def: 'Slip 1 as if to knit, knit 2 together, then lift the slipped stitch over and off. Takes away 2 stitches. Leans left.' },
    s2kp:  { consumes: 3, faces: ['k'], words: 'centered double decrease',
             def: 'Centered double decrease. Slip 2 together as if to knit, knit 1, then lift both slipped stitches over and off. Takes away 2 stitches. The middle stitch stays on top.' },
    psso:  { consumes: 0, faces: [], removes: 1, words: 'pass slipped stitch over',
             def: 'Pass slipped stitch over. Lift the stitch you slipped earlier over the stitch you just worked and off the needle. Takes away 1 stitch.' },
    p2sso: { consumes: 0, faces: [], removes: 2, words: 'pass 2 slipped stitches over',
             def: 'Pass 2 slipped stitches over. Lift both slipped stitches over the stitch you just worked and off the needle. Takes away 2 stitches.' },

    // Increases
    yo:  { consumes: 0, faces: ['k'], words: 'yarn over',
           def: 'Yarn over. Bring the yarn to the front between the needles, then over the right needle to the back, and work the next stitch. Adds 1 stitch and makes a small hole. On the next row, work it like a normal stitch.' },
    m1l: { consumes: 0, faces: ['k'], words: 'make 1 left',
           def: 'Make 1 left. With the left needle, lift the horizontal strand between the stitches from front to back, then knit it through the back loop. Adds 1 stitch. Leans left.' },
    m1r: { consumes: 0, faces: ['k'], words: 'make 1 right',
           def: 'Make 1 right. With the left needle, lift the horizontal strand between the stitches from back to front, then knit it through the front loop. Adds 1 stitch. Leans right.' },
    m1p: { consumes: 0, faces: ['p'], words: 'make 1 purlwise',
           def: 'Make 1 purlwise. Lift the strand between the stitches from front to back and purl it through the back loop. Adds 1 stitch.' },
    kfb: { consumes: 1, faces: ['k', 'k'], words: 'knit into front and back',
           def: 'Knit into the front and back. Knit the stitch but leave it on the left needle, then knit into the back of the same stitch and slide it off. Adds 1 stitch.' },
    pfb: { consumes: 1, faces: ['p', 'p'], words: 'purl into front and back',
           def: 'Purl into the front and back. Purl the stitch but leave it on the left needle, then purl into the back of it and slide it off. Adds 1 stitch.' },

    // Texture and twists
    mb: { consumes: 1, faces: ['k'], words: 'make bobble',
          def: 'Make a bobble. Patterns make bobbles in different ways, so check your pattern\'s notes for exactly how.' },
    rt: { consumes: 2, faces: ['k', 'k'], words: 'right twist',
          def: 'Right twist. Knit 2 together but leave them on the left needle, then knit the first stitch again and slide both off. The 2 stitches cross to the right.' },
    lt: { consumes: 2, faces: ['k', 'k'], words: 'left twist',
          def: 'Left twist. Knit the second stitch through the back loop and leave it on the needle, then knit the first and second together through the back loops. The 2 stitches cross to the left.' },

    // Construction (joining pieces, spare needles)
    spare:  { consumes: 0, faces: [], words: 'put stitches on a spare needle', abbr: 'spare needle', zero: true,
              def: 'Spare needle. A second needle that holds stitches you\'re not working right now. Stitches on it aren\'t counted with the stitches on your main needle until you knit them back.' },
    bo3n:   { consumes: 1, faces: [], words: '3-needle bind off', abbr: '3-needle BO',
              def: '3-needle bind off. Hold the two needles parallel (here, the main needle and the spare needle). With a third needle, knit the first stitch from each needle together, then do it again and lift the first stitch over the second, like a normal bind off. It joins the two pieces and binds off at the same time. After "BO 47", one stitch is left on the right needle.' },
    mvrh:   { consumes: 0, faces: [], words: 'move the stitch on the right needle to the other end of the main needle', abbr: 'move st', zero: true,
              def: 'Move the stitch. Slip the stitch from the right-hand needle across to the other end of the main needle, so you\'ll work it later.' },
    kspare: { consumes: 0, faces: [], words: 'knit all the stitches on the spare needle', abbr: 'k spare sts',
              def: 'Knit the stitches on the spare needle, so they join the stitches on your main needle.' },

    // Turning
    turn:   { consumes: 0, faces: [], words: 'turn', zero: true,
              def: 'Turn. Flip your work around so the other side faces you, and start working back the other way.' },
    noturn: { consumes: 0, faces: [], words: 'don\'t turn', abbr: 'don\'t turn', zero: true,
              def: 'Don\'t turn. Keep the work facing the same way and carry on without flipping it.' },

    // Markers (no stitches)
    pm: { consumes: 0, faces: [], words: 'place marker', zero: true,
          def: 'Place marker. Put a stitch marker on the right needle. It is not a stitch; it just marks a spot.' },
    sm: { consumes: 0, faces: [], words: 'slip marker', zero: true,
          def: 'Slip marker. Move the marker from the left needle to the right needle.' },
    rm: { consumes: 0, faces: [], words: 'remove marker', zero: true,
          def: 'Remove marker. Take the marker off the needle.' },
  };

  // Words that modify a stitch (shown in the key when used).
  const KNIT_MODS = {
    wyib:  { words: 'with yarn in back', def: 'With yarn in back. Hold the working yarn behind the work (the side away from you).' },
    wyif:  { words: 'with yarn in front', def: 'With yarn in front. Hold the working yarn in front of the work (the side facing you).' },
    kwise: { words: 'knitwise', def: 'Knitwise. Put the needle into the stitch as if you were going to knit it.' },
    pwise: { words: 'purlwise', def: 'Purlwise. Put the needle into the stitch as if you were going to purl it.' },
    tbl:   { words: 'through the back loop', def: 'Through the back loop. Go into the back leg of the stitch instead of the front.' },
  };

  function cableDef(c) {
    const half = Math.floor(c.n / 2);
    const other = c.n - half;
    const side = c.dir === 'front' ? 'in front of' : 'behind';
    const sts = `${half} stitch${half === 1 ? '' : 'es'}`;
    if (c.purl) {
      // "C4R.p": k2, then p2 from the cable needle. "C4L.p": p2, then k2 from the cable needle.
      const [first, second] = c.dir === 'back' ? ['Knit', 'purl'] : ['Purl', 'knit'];
      return `Cable over ${c.n} stitches with a purl background. Slip ${sts} onto a cable needle and hold it ${side} the work. ${first} ${other} from the left needle, then ${second} the ${half} from the cable needle.`;
    }
    return `Cable over ${c.n} stitches. Slip ${sts} onto a cable needle and hold it ${side} the work. Knit ${other} from the left needle, then knit the ${half} from the cable needle.`;
  }

  // ── CROCHET ──
  // US terms internally. Display names per term set.
  const CROCHET = {
    ch:     { us: 'ch', uk: 'ch', usWords: 'chain', ukWords: 'chain',
              def: 'Chain. Wrap the yarn over the hook (yarn over) and pull it through the loop on the hook.' },
    slst:   { us: 'sl st', uk: 'ss', usWords: 'slip stitch', ukWords: 'slip stitch',
              def: 'Slip stitch. Put the hook into the stitch, yarn over, and pull through both the stitch and the loop on the hook in one go.' },
    sc:     { us: 'sc', uk: 'dc', usWords: 'single crochet', ukWords: 'double crochet',
              def: 'Put the hook into the stitch, yarn over, and pull up a loop (2 loops on the hook). Yarn over and pull through both loops.',
              alt: { us: 'UK pattern name: double crochet (dc)', uk: 'US pattern name: single crochet (sc)' } },
    hdc:    { us: 'hdc', uk: 'htr', usWords: 'half double crochet', ukWords: 'half treble',
              def: 'Yarn over, put the hook into the stitch, yarn over, and pull up a loop (3 loops on the hook). Yarn over and pull through all 3.',
              alt: { us: 'UK pattern name: half treble (htr)', uk: 'US pattern name: half double crochet (hdc)' } },
    dc:     { us: 'dc', uk: 'tr', usWords: 'double crochet', ukWords: 'treble',
              def: 'Yarn over, put the hook into the stitch, yarn over, and pull up a loop (3 loops on the hook). Yarn over and pull through 2 loops, then yarn over and pull through the last 2.',
              alt: { us: 'UK pattern name: treble (tr)', uk: 'US pattern name: double crochet (dc)' } },
    tr:     { us: 'tr', uk: 'dtr', usWords: 'treble crochet', ukWords: 'double treble',
              def: 'Yarn over twice, put the hook into the stitch, yarn over, and pull up a loop (4 loops on the hook). Do "yarn over, pull through 2 loops" 3 times.',
              alt: { us: 'UK pattern name: double treble (dtr)', uk: 'US pattern name: treble crochet (tr)' } },
    dtr:    { us: 'dtr', uk: 'trtr', usWords: 'double treble crochet', ukWords: 'triple treble',
              def: 'Yarn over 3 times, put the hook into the stitch, yarn over, and pull up a loop (5 loops on the hook). Do "yarn over, pull through 2 loops" 4 times.' },
    fpdc:   { us: 'FPdc', uk: 'FPtr', usWords: 'front post double crochet', ukWords: 'front post treble',
              def: 'Front post stitch. Work the stitch around the post (the stem) of the stitch below instead of into its top. Put the hook in from the front, around the back of the post, and out the front again.' },
    bpdc:   { us: 'BPdc', uk: 'BPtr', usWords: 'back post double crochet', ukWords: 'back post treble',
              def: 'Back post stitch. Work the stitch around the post (the stem) of the stitch below. Put the hook in from the back, around the front of the post, and out the back again.' },
    inc:    { us: 'inc', uk: 'inc', usWords: 'increase', ukWords: 'increase',
              def: 'Increase. Work 2 stitches into the same stitch. Adds 1 stitch.' },
    dec:    { us: 'dec', uk: 'dec', usWords: 'decrease', ukWords: 'decrease',
              def: 'Decrease. Work 2 stitches together so they become 1. Put the hook into the next stitch and pull up a loop, put it into the stitch after that and pull up a loop, then yarn over and pull through all the loops on the hook. Takes away 1 stitch.' },
    sc2tog: { us: 'sc2tog', uk: 'dc2tog', usWords: 'single crochet 2 together', ukWords: 'double crochet 2 together',
              def: 'Put the hook into the next stitch and pull up a loop, put it into the stitch after that and pull up a loop (3 loops on the hook), then yarn over and pull through all 3. Takes away 1 stitch.' },
    hdc2tog:{ us: 'hdc2tog', uk: 'htr2tog', usWords: 'half double crochet 2 together', ukWords: 'half treble 2 together',
              def: 'Work a half-finished stitch into each of the next 2 stitches, then yarn over and pull through all the loops on the hook. Takes away 1 stitch.' },
    dc2tog: { us: 'dc2tog', uk: 'tr2tog', usWords: 'double crochet 2 together', ukWords: 'treble 2 together',
              def: 'Work a stitch into each of the next 2 stitches but stop before the last "pull through", then yarn over and pull through all the loops on the hook. Takes away 1 stitch.' },
    dc3tog: { us: 'dc3tog', uk: 'tr3tog', usWords: 'double crochet 3 together', ukWords: 'treble 3 together',
              def: 'Like dc2tog but over the next 3 stitches. Takes away 2 stitches.' },
    sk:     { us: 'sk', uk: 'miss', usWords: 'skip', ukWords: 'miss',
              def: 'Skip. Leave that stitch alone and move on to the one after it.' },
    turn:   { us: 'turn', uk: 'turn', usWords: 'turn', ukWords: 'turn',
              def: 'Turn. Flip your work over so the other side faces you, ready to start the next row.' },
    fo:     { us: 'fasten off', uk: 'fasten off', usWords: 'fasten off', ukWords: 'fasten off',
              def: 'Fasten off. Cut the yarn and pull the end through the last loop on your hook.' },
    join:   { us: 'join', uk: 'join', usWords: 'join', ukWords: 'join',
              def: 'Join. Slip stitch into the first stitch of the round to close it into a circle. This is not a stitch for counting.' },
    ring:   { us: 'magic ring', uk: 'magic ring', usWords: 'magic ring', ukWords: 'magic ring',
              def: 'Magic ring. Make a loop of yarn, work the first round of stitches into the loop, then pull the tail to close the hole.' },
  };

  const CROCHET_EXTRA = {
    st:       { def: 'st / sts. Stitch / stitches.' },
    blo:      { def: 'Back loop only. Work into just the back loop at the top of the stitch (the one farther from you).' },
    flo:      { def: 'Front loop only. Work into just the front loop at the top of the stitch (the one closer to you).' },
    chsp:     { def: 'Chain space (ch-sp). The gap under a chain from the row before. Put your hook into the space under the chain, not into the chain stitches themselves.' },
    fromHook: { def: 'From hook. Count chains starting from the one right next to your hook. Don\'t count the loop on your hook.' },
    turning:  { def: 'Turning chain. Chains at the start of a row that bring your yarn up to the height of the new stitches. Whether it counts as a stitch is noted each time it appears.' },
  };

  const GENERAL = {
    RS:  { def: 'RS (right side). The side of the work that will face out when you\'re done.' },
    WS:  { def: 'WS (wrong side). The inside of the work.' },
    rnd: { def: 'Rnd (round). In the round, you go around in a circle instead of turning at the end of each row, so the right side is always facing you.' },
    edge:{ def: 'Edge stitches. Extra stitches at the start and end of each row that make a neat border. The pattern doesn\'t include them, so they\'re added at both ends.' },
  };

  const api = { KNIT, KNIT_MODS, CROCHET, CROCHET_EXTRA, GENERAL, cableDef };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StitchDefs = api;
})(typeof window !== 'undefined' ? window : globalThis);
