/* stitch-sort core: reads a written pattern, works out every row stitch by stitch,
 * and writes it back out in plain row-by-row form.
 *
 * Pipeline:  text → lines → program (ordered rows, notes, repeats)
 *                 → simulate (tracks every stitch on the needle/hook)
 *                 → render (abbreviations or words, expanded or grouped)
 *
 * The program step only knows about rows. Each craft supplies its own
 * normalizer + op parser + op runner, so another craft (e.g. sewing steps)
 * could plug in its own reader later and reuse the render/notes plumbing.
 */
(function (root) {
  'use strict';

  const Defs = (typeof module !== 'undefined' && module.exports)
    ? require('./stitches.js')
    : root.StitchDefs;
  const { KNIT, KNIT_MODS, CROCHET, CROCHET_EXTRA, GENERAL, cableDef } = Defs;

  // ───────────────────────── helpers ─────────────────────────

  const WORDNUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
    nine: 9, ten: 10, eleven: 11, twelve: 12, once: 1, twice: 2, thrice: 3 };
  const NUMW = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';

  function toNum(s) {
    if (s == null || s === '') return null;
    s = String(s).toLowerCase().trim();
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    return WORDNUM[s] ?? null;
  }

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function plural(n, one, many) { return n === 1 ? one : (many || one + 's'); }

  /** Split on , ; . at bracket depth 0. */
  function splitTop(s) {
    const parts = [];
    let depth = 0, cur = '';
    for (const ch of s) {
      if (ch === '(' || ch === '[') depth++;
      if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
      if (depth === 0 && (ch === ',' || ch === ';' || ch === '.')) { parts.push(cur); cur = ''; }
      else cur += ch;
    }
    parts.push(cur);
    return parts.map(p => p.trim()).filter(Boolean);
  }

  function matchClose(s, start) {
    let depth = 0;
    for (let i = start; i < s.length; i++) {
      if (s[i] === '(' || s[i] === '[') depth++;
      else if (s[i] === ')' || s[i] === ']') { depth--; if (depth === 0) return i; }
    }
    return -1;
  }

  /** "*k2, p2; rep from * to end" → "(k2, p2) §rep §end" */
  function convertStars(s) {
    // "*k1, p2tog*, rm, rep * to * once more" → write the starred part out again.
    const between = /\*([^*]+?)\*\s*([,;]?[^*]*?)[,;]?\s*rep(?:eat)?\s+(?:from\s+)?\*\s*to\s*\*\s*(?:(once|twice|thrice|\d+)\s*(?:more\s+)?(?:times?)?\s*(?:more)?)?/;
    let g = 0, mb;
    while ((mb = s.match(between)) && g++ < 10) {
      const n = mb[3] ? (WORDNUM[mb[3]] || +mb[3]) : 1;
      const body = mb[1].trim().replace(/[,;]$/, '');
      const mid = mb[2].trim().replace(/^[,;]\s*/, '');
      const parts = [body, ...(mid ? [mid] : []), ...Array(n).fill(body)];
      s = s.slice(0, mb.index) + parts.join(', ') + s.slice(mb.index + mb[0].length);
    }
    const re = /\*+\s*([^*]+?)\s*\**\s*[,;.]?\s*rep(?:eat)?\s+(?:from\s+)?\*+\s*([^,;.()]*)/;
    let guard = 0, m;
    while ((m = s.match(re)) && guard++ < 20) {
      s = s.slice(0, m.index) + `(${m[1].replace(/[,;.\s]+$/, '')}) §rep ${m[2].trim() || '§end'} ` + s.slice(m.index + m[0].length);
    }
    return s;
  }

  /** Parse a repeat spec after a group: "4 times", "x4", "§end", "§last3", "2 more times". */
  function parseRepSpec(rest, starred) {
    const pre = rest.match(/^\s*(?:(?:§rep|rep(?:eat)?)(?=\s|$))?\s*/)[0];
    const r = rest.slice(pre.length);
    const tests = [
      [/^§bm(\d+)/, m => ({ mode: 'last', n: +m[1], marker: true })],
      [/^§blm(\d+)/, m => ({ mode: 'last', n: +m[1], marker: true, lastMarker: true })],
      [/^§last(\d+)/, m => ({ mode: 'last', n: +m[1] })],
      [/^§end/, () => ({ mode: 'end' })],
      [/^(\d+)\s*more\s*times?|^(\d+)\s*times?\s*more/, m => ({ mode: 'more', n: +(m[1] || m[2]) })],
      [/^(once|twice|thrice)\s*more/, m => ({ mode: 'more', n: WORDNUM[m[1]] })],
      [/^(?:a\s+total\s+of\s+)?(\d+)\s*times(?:\s+(?:in\s+all|total|in\s+total))?/, m => ({ mode: 'times', n: +m[1] })],
      [/^[x*]\s*(\d+)/, m => ({ mode: 'times', n: +m[1] })],
      [/^(\d+)\s*x(?![a-z])/, m => ({ mode: 'times', n: +m[1] })],
      [/^(once|twice|thrice)/, m => ({ mode: 'times', n: WORDNUM[m[1]] })],
    ];
    for (const [re, fn] of tests) {
      const m = r.match(re);
      if (m) {
        const rep = fn(m);
        if (rep.mode === 'more') rep.n += 1;           // "3 more times" = 4 in total
        if (rep.mode === 'more') rep.mode = 'times';
        return { rep, len: pre.length + m[0].length };
      }
    }
    return { rep: starred ? { mode: 'end' } : { mode: 'times', n: 1 }, len: pre.length };
  }

  // ───────────────────────── knitting reader ─────────────────────────

  function normKnit(s) {
    s = ' ' + s.toLowerCase() + ' ';
    s = s.replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/[’‘]/g, "'");
    s = s.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, w => WORDNUM[w]);
    s = s.replace(/\bstitches\b/g, 'sts').replace(/\bstitch\b/g, 'st');

    // "Work as established" and friends → §est
    s = s.replace(/\b(?:work(?:ing)?\s+(?:even\s+)?)?k(?:nit)?\s+(?:all\s+)?(?:the\s+)?k(?:nit)?s?(?:\s+sts)?\s+(?:and|&)\s+p(?:url)?\s+(?:all\s+)?(?:the\s+)?p(?:url)?s?(?:\s+sts)?(?:\s+as\s+they\s+(?:appear|face\s+you|present\s+themselves))?/g, ' §est ');
    s = s.replace(/\bp(?:url)?\s+(?:the\s+)?p(?:url)?s\s+(?:and|&)\s+k(?:nit)?\s+(?:the\s+)?k(?:nit)?s/g, ' §est ');
    s = s.replace(/\bwork(?:ing)?\s+(?:even\s+)?(?:(?:all\s+)?(?:the\s+)?(?:rem\s+)?sts\s+)?(?:as\s+(?:established|est\b|set|they\s+(?:appear|present\s+themselves|face\s+you))|in\s+(?:established\s+|est\s+)?(?:patt(?:ern)?|rib(?:bing)?)(?:\s+as\s+(?:established|set))?)/g, ' §est ');
    s = s.replace(/\b(?:in\s+patt(?:ern)?\s+)?as\s+(?:established|set)\b/g, ' §est ');
    // "work as established (knitting the knit sts and purling the purl sts) to last 7 sts": the aside only explains §est.
    s = s.replace(/§est\s*\(\s*(?:k|p|knit|purl)[a-z]*\b[^)]*\)/g, '§est');

    // "work 2x1 rib (k2, p1) around": the stitches in brackets are the rib.
    s = s.replace(/\b(?:work(?:ing)?\s+)?(?:in\s+)?(?:\d+\s*x\s*\d+\s+)?rib(?:bing)?\s*\(\s*((?:[kp]\d*\s*,?\s*)+)\)/g, '*$1, rep from *');
    s = s.replace(/\b([ct]\d+[fblr])\.p\b/g, '$1p');   // "c4r.p": the dot isn't a full stop
    s = s.replace(/\b([ct]\d+[fblr]p?)\s*x\s*(\d+)\b/g, '($1) x$2');
    s = s.replace(/\bmaker\b/g, 'marker')
      .replace(/\b([kp]fb)\s*(\d+)\b/g, '$1 x$2');
    // Directions that aren't stitches: "keep markers in place", "using basic rows repeat method", "ending with row 16 of chart b and row 8 of chart a".
    s = s.replace(/(^|[,;:]\s*|\s)((?:keep(?:ing)?\s+(?:all\s+)?(?:the\s+)?markers?|using\s+(?!(?:a\s+|the\s+)?(?:3|three)[- ]needle)[a-z0-9 ]*?\s+method|(?:ending|end)\s+with\s+(?:a\s+)?(?:rs|ws|row|rnd|round)\b|(?:cut|break)\s+(?:the\s+)?yarn\b)[^,;.()]*)/g,
      (m, pre, clause, off, str) => str[off + pre.length - 1] === '(' ? m : `${pre}(${clause.trim()})`);
    // "work Chart B to 2nd marker (Left Front)", "Chart C for each Front"
    s = s.replace(/(?<!\bof\s)\b(?:work\s+)?chart\s+([a-z]\d{0,2})\b(?:\s+row\s+(\d+))?(?:\s+to\s+(?:the\s+)?(?:(\d+)(?:st|nd|rd|th)|(last|next))\s+(?:marker|m)\b|\s+to\s+(?:the\s+)?end\b)?(?:\s*\(([^)]*)\)|\s+(?:for|on)\s+((?:each|both|the)\s+)?((?:left\s+|right\s+)?(?:fronts?|back|sleeves?|sides?)))?/g,
      (m, c, row, nth, which, paren, each, part) => {
        // Coded so later clean-ups (which drop "next", "the", …) can't touch it.
        const to = nth ? nth : which ? which[0] : /\bto\s+(?:the\s+)?end\b/.test(m) ? 'e' : '';
        const where = (paren || ((each || '') + (part || ''))).trim().replace(/\s+/g, '_');
        return ` §chart[${c};${row || ''};${to};${where}] `;
      });
    // "make sure you have 17 sts before next marker"
    s = s.replace(/\b(?:make\s+sure|check\s+that|check)?\s*(?:you\s+(?:should\s+)?(?:now\s+)?)?have\s+(\d+)\s+sts\s+(?:left\s+)?before\s+(?:the\s+)?(?:next\s+)?(?:marker|m)\b[^,;.]*/g, ' §ckm$1 ');
    // Construction steps: spare needles, 3-needle bind off, moving stitches.
    s = s.replace(/\b(?:place|put|slip|transfer|move)\s+(?:the\s+)?(\d+)\s+sts\s+(?:on|to|onto)\s+(?:a\s+|the\s+)?(?:spare|extra|second|separate|holding)\s+needle\b/g, ' spare$1 ')
      .replace(/\b(?:then\s+)?(?:using|with|work(?:ing)?)\s+(?:a\s+|the\s+)?(?:3|three)[- ]needle\s+(?:bind[- ]off|bo|cast[- ]off)(?:\s+method)?(?:\s*\([^)]*\))?\s*,?\s*(?:bind\s+off|bo|cast\s+off)\s+(\d+)\s*(?:sts)?/g, ' bo3n$1 ')
      .replace(/\b(?:3|three)[- ]needle\s+(?:bind[- ]off|bo)\s+(\d+)\s*(?:sts)?/g, ' bo3n$1 ')
      .replace(/\bsl(?:ip)?\s+(?:the\s+)?(?:1\s+)?sts?\s+(?:on|from)\s+(?:the\s+)?right[- ]hand\s+needle\s+(?:to|onto)\s+(?:the\s+)?(?:other\s+(?:side|end|tip)|left[- ]hand\s+needle)[^,;.]*/g, ' mvrh ')
      .replace(/\bk(?:nit)?\s+(?:all\s+)?(?:the\s+)?(?:sts|stitches)\s+(?:on|from)\s+(?:the\s+)?spare\s+needle\b/g, ' kspare ');
    s = s.replace(/\bpick(?:ed)?\s*up\s+(?:and\s+knit|and\s+k|&\s*k)\s+(\d+)\s*(?:sts?)?(?:\s+((?:from|along|through|in|into)\s+[^,;.]*))?/g, (m, n, where) => ` pu${n}${where ? '{' + where.trim() + '}' : ''} `)
      .replace(/\b(?:do\s+not|don'?t)\s+turn(?:\s+(?:the\s+)?work)?\b/g, ' noturn ')
      .replace(/\bturn(?:\s+(?:the\s+)?work)?\b/g, ' turn ')
      .replace(/\bwith\s+(?:the\s+)?(?:working|main|waste|contrast|another|new|separate)?\s*(?:colou?r\s+)?(?:yarn|needles?|mc|cc)\b(?:\s+and\s+(?:yarn|needles?))?/g, ' ')
      .replace(/\bto\s+(\d+)\s+sts?\s+before\s+(?:the\s+)?last\s+(?:marker|m)\b/g, (m, n) => ` §blm${n} `)
      .replace(/\bto\s+(?:the\s+)?last\s+(?:marker|m)\b/g, ' §blm0 ')
      .replace(/\bto\s+(\d+)\s+sts?\s+before\s+(?:the\s+)?(?:next\s+)?(?:marker|m)\b/g, (m, n) => ` §bm${n} `)
      .replace(/\bto\s+(?:the\s+)?(?:next\s+)?(?:marker|m)\b/g, ' §bm0 ');
    s = s.replace(/\bknit\s+(\d)\s+(?:sts\s+)?tog(?:ether)?\b/g, 'k$1tog')
      .replace(/\bpurl\s+(\d)\s+(?:sts\s+)?tog(?:ether)?\b/g, 'p$1tog')
      .replace(/\bk\s*(\d)\s*tog\b/g, 'k$1tog').replace(/\bp\s*(\d)\s*tog\b/g, 'p$1tog')
      .replace(/\byarn\s*over\b|\byon\b|\byfwd\b|\byrn\b/g, 'yo')
      .replace(/\bslip,?\s+slip,?\s+slip,?\s+knit\b/g, 'sssk')
      .replace(/\bslip,?\s+slip,?\s+knit\b/g, 'ssk').replace(/\bslip,?\s+slip,?\s+purl\b/g, 'ssp')
      .replace(/\bthrough\s+(?:the\s+)?back\s+loops?\b|\bt\.?b\.?l\b\.?/g, 'tbl')
      .replace(/\bwith\s+yarn\s+in\s+(?:front|frt)\b|\bwyf\b/g, 'wyif')
      .replace(/\bwith\s+yarn\s+in\s+back\b|\bwyb\b/g, 'wyib')
      .replace(/\bknitwise\b|\bk-?wise\b/g, 'kwise').replace(/\bpurlwise\b|\bp-?wise\b/g, 'pwise')
      .replace(/\bmake\s*(?:1|one)\s*(?:left|l)\b/g, 'm1l')
      .replace(/\bmake\s*(?:1|one)\s*(?:right|r)\b/g, 'm1r')
      .replace(/\bmake\s*(?:1|one)\s*(?:purl(?:wise)?|p)\b/g, 'm1p')
      .replace(/\bmake\s*(?:1|one)\b/g, 'm1l').replace(/\bm1\b/g, 'm1l')
      .replace(/\bk1?f&?b\b/g, 'kfb').replace(/\bp1?f&?b\b/g, 'pfb')
      .replace(/\bskpo\b|\bsl\s*1,?\s*k\s*1,?\s*psso\b/g, 'skp')
      .replace(/\bsk2po\b|\bsl\s*1,?\s*k2tog,?\s*psso\b/g, 'sk2p')
      .replace(/\bs2kpo?2?\b|\bcdd\b|\bsl\s*2(?:\s*tog(?:ether)?)?(?:\s*kwise)?,?\s*k\s*1,?\s*p2sso\b/g, 's2kp')
      .replace(/\bbind\s+off\b|\bcast\s+off\b/g, 'bo').replace(/\bcast\s+on\b/g, 'co')
      .replace(/\bplace\s+(?:a\s+)?marker\b/g, 'pm').replace(/\bslip\s+(?:the\s+)?marker\b/g, 'sm')
      .replace(/\bremove\s+(?:the\s+)?marker\b/g, 'rm')
      .replace(/\bmake\s+(?:a\s+)?bobble\b/g, 'mb')
      .replace(/,?\s*(?:while\s+)?slipping\s+(?:all\s+)?(?:the\s+)?markers?(?:\s+as\s+you\s+(?:go|come\s+to\s+them))?/g, ' ')   // markers get slipped anyway
      .replace(/\bslip(?:ped)?\b/g, 'sl')
      .replace(/\bknit\b/g, 'k').replace(/\bpurl\b/g, 'p')
      .replace(/\brepeat\b/g, 'rep').replace(/\bremaining\b/g, 'rem')
      .replace(/\bto\s+(?:the\s+)?last\s+(\d+)?\s*sts?\b/g, (m, n) => ` §last${n || 1} `)
      .replace(/\bto\s+(\d+)\s+sts?\s+before\s+(?:the\s+)?end\b/g, (m, n) => ` §last${n} `)
      .replace(/\bto\s+(?:the\s+)?end(?:\s+of\s+(?:the\s+)?(?:row|rnd|round))?\b|\bacross(?:\s+(?:the\s+)?row)?\b|\baround\b|\ball\s+(?:rem\s+)?sts\b|\brem\s+sts\b|\beach\s+st\b/g, ' §end ')
      .replace(/\b(?:the\s+)?(?:next|following)\b/g, ' ')
      .replace(/\bthen\b/g, ',')
      .replace(/\s(?:and|&)\s/g, ', ');
    s = s.replace(/\b(?:(regular|elastic|stretchy|loose|tubular|i-cord)\s+)?bo\s+in\s+patt(?:ern)?\s+(§bl?m\d+|§end|§last\d+)/g,
      (m, how, fill) => `bo ${fill} (in pattern${how && how !== 'regular' ? `, ${how} method` : ''})`);
    return s.replace(/\s+/g, ' ').trim();
  }

  const KNIT_MULTI = Object.keys(KNIT).filter(k => !KNIT[k].numbered).sort((a, b) => b.length - a.length);

  function multiplier(rest) {
    const m = rest.match(/^\s*(?:x\s*(\d+)|(\d+)\s*times|(twice|thrice))/);
    if (!m) return { n: 1, len: 0 };
    return { n: m[1] ? +m[1] : m[2] ? +m[2] : WORDNUM[m[3]], len: m[0].length };
  }

  function parseFill(rest) {
    const m = rest.match(/^\s*(?:sts?\s*)?(§end|§last(\d+)|§bm(\d+)|§blm(\d+))/);
    if (!m) return { fill: null, len: 0 };
    if (m[4] != null) return { fill: { last: +m[4], marker: true, lastMarker: true }, len: m[0].length };
    if (m[3] != null) return { fill: { last: +m[3], marker: true }, len: m[0].length };
    return { fill: { last: m[2] ? +m[2] : 0 }, len: m[0].length };
  }

  /** Parse one knitting op at the start of s. Returns {op, len} or null. */
  function parseKnitOp(s) {
    let m;
    if ((m = s.match(/^§sub/))) return { op: { type: 'sub' }, len: m[0].length };
    if ((m = s.match(/^§chart\[([a-z]\d{0,2});(\d*);([^;]*);([^\]]*)\]/)))
      return { op: { type: 'chartref', chart: m[1].toUpperCase(), row: m[2] ? +m[2] : null, to: ({ n: 'next', l: 'last', e: 'end' })[m[3]] || m[3] || null, where: m[4].replace(/_/g, ' ') || null }, len: m[0].length };
    if ((m = s.match(/^§ckm(\d+)/))) return { op: { type: 'ncheck', n: +m[1], where: 'beforeMarker', text: `${m[1]} sts before the next marker` }, len: m[0].length };
    if ((m = s.match(/^(spare|bo3n)(\d+)/))) return { op: { type: 'st', id: m[1], n: +m[2], mods: [] }, len: m[0].length };
    if ((m = s.match(/^(mvrh|kspare)\b/))) return { op: { type: 'st', id: m[1], n: 1, mods: [] }, len: m[0].length };
    if ((m = s.match(/^pu(\d+)(?:\{([^}]*)\})?/))) return { op: { type: 'st', id: 'pu', n: +m[1], mods: [], where: m[2] || null }, len: m[0].length };
    if ((m = s.match(/^(noturn|turn)\b/))) return { op: { type: 'st', id: m[1], n: 1, mods: [] }, len: m[0].length };
    // "wyif sl1 pwise": modifier written before the slip
    if ((m = s.match(/^(wyif|wyib)\s+(?=sl)/))) {
      const r = parseKnitOp(s.slice(m[0].length));
      if (r && r.op.id === 'sl') { r.op.mods = [m[1], ...r.op.mods.filter(x => x !== m[1])]; return { op: r.op, len: m[0].length + r.len }; }
    }
    if ((m = s.match(/^§est\s*(?:(§end)|§last(\d+)|(?:over\s+)?(\d+)\s*sts?)?/))) {
      if (m[3]) return { op: { type: 'estab', n: +m[3] }, len: m[0].length };
      return { op: { type: 'estab', fill: { last: m[2] ? +m[2] : 0 } }, len: m[0].length };
    }
    // Purl cables: "C4R.p" = k2, then p2 from the cable needle; "C4L.p" = p2, then k2 from the cable needle.
    if ((m = s.match(/^(c|t)(\d+)(f|b|l|r)\.?p(?![a-z0-9])/))) {
      const n = +m[2], dir = (m[3] === 'f' || m[3] === 'l') ? 'front' : 'back';
      const half = Math.floor(n / 2), other = n - half;
      const faces = dir === 'back' ? [...Array(other).fill('k'), ...Array(half).fill('p')] : [...Array(other).fill('p'), ...Array(half).fill('k')];
      return { op: { type: 'st', id: 'cable', cable: { text: `${m[1]}${m[2]}${m[3]}.p`, n, dir, purl: true, faces }, n: 1 }, len: m[0].length };
    }
    // Cables: c4f, c6b, t3f, 2/2 rc, 2/2 lpc
    if ((m = s.match(/^(c|t)(\d+)(f|b|l|r)(?![a-z])/))) {
      const n = +m[2], dir = (m[3] === 'f' || m[3] === 'l') ? 'front' : 'back';
      return { op: { type: 'st', id: 'cable', cable: { text: m[0], n, dir }, n: 1 }, len: m[0].length };
    }
    if ((m = s.match(/^(\d)\/(\d)\s*(r|l)p?c(?![a-z])/))) {
      const n = +m[1] + +m[2], dir = m[3] === 'l' ? 'front' : 'back';
      return { op: { type: 'st', id: 'cable', cable: { text: m[0].toUpperCase(), n, dir }, n: 1 }, len: m[0].length };
    }
    for (const key of KNIT_MULTI) {
      if (s.startsWith(key) && !/[a-z0-9]/.test(s[key.length] || '')) {
        let len = key.length;
        const mods = [];
        const t = s.slice(len).match(/^\s*tbl/);
        if (t) { mods.push('tbl'); len += t[0].length; }
        const mult = multiplier(s.slice(len));
        len += mult.len;
        const fill = KNIT[key].consumes > 0 && mult.len === 0 ? parseFill(s.slice(len)) : { fill: null, len: 0 };
        return { op: { type: 'st', id: key, n: mult.n, mods, fill: fill.fill }, len: len + fill.len };
      }
    }
    if ((m = s.match(/^(k|p)\s*(\d+)?\s*(tbl)?(?![a-z0-9])/))) {
      const id = m[3] ? m[1] + 'tbl' : m[1];
      let len = m[0].length;
      const f = parseFill(s.slice(len));
      len += f.len;
      const tail = s.slice(len).match(/^\s*sts?\b/);
      if (tail) len += tail[0].length;
      return { op: { type: 'st', id, n: m[2] ? +m[2] : null, fill: f.fill, mods: [] }, len };
    }
    if ((m = s.match(/^sl\s*(\d+)?\s*(?:sts?)?((?:\s*(?:kwise|pwise|wyib|wyif))*)/))) {
      const mods = (m[2].match(/kwise|pwise|wyib|wyif/g) || []);
      return { op: { type: 'st', id: 'sl', n: m[1] ? +m[1] : 1, mods: mods.sort((a, b) => (b.startsWith('wy') ? 1 : 0) - (a.startsWith('wy') ? 1 : 0)) }, len: m[0].length };
    }
    if ((m = s.match(/^bo\s*(\d+)?\s*(?:sts?)?(?:\s*(?:kwise|pwise|in\s+patt(?:ern)?))?/))) {
      let len = m[0].length;
      const f = m[1] ? { fill: null, len: 0 } : parseFill(s.slice(len));
      len += f.len;
      const fill = f.fill || (m[1] ? null : { last: 0 });
      return { op: { type: 'st', id: 'bo', n: m[1] ? +m[1] : null, fill, mods: [] }, len };
    }
    if ((m = s.match(/^co\s*(\d+)\s*(?:sts?)?/))) {
      return { op: { type: 'st', id: 'co', n: +m[1], mods: [] }, len: m[0].length };
    }
    return null;
  }

  // ───────────────────────── crochet reader ─────────────────────────

  const UK_TO_US = { trtr: 'dtr', dtr: 'tr', htr: 'hdc', tr: 'dc', dc: 'sc', ss: 'slst' };

  function normCrochet(s, terms) {
    s = ' ' + s.toLowerCase() + ' ';
    s = s.replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/[’‘]/g, "'");
    s = s.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, w => WORDNUM[w]);
    s = s.replace(/\bstitches\b/g, 'sts').replace(/\bstitch\b/g, 'st');
    s = s.replace(/\bslip\s+st\b|\bsl\s*st\b|\bslst\b/g, 'slst');
    if (terms === 'uk') {
      s = s.replace(/\bhalf[\s-]+treble(?:\s+crochet)?\b/g, 'htr')
        .replace(/\btriple\s+treble(?:\s+crochet)?\b/g, 'trtr')
        .replace(/\bdouble\s+treble(?:\s+crochet)?\b/g, 'dtr')
        .replace(/\bdouble\s+crochet\b/g, 'dc')
        .replace(/\btreble(?:\s+crochet)?\b/g, 'tr')
        .replace(/\bmiss\b/g, 'sk')
        .replace(/\b(fp|bp)?(trtr|dtr|htr|tr|dc|ss)(\s*[23]\s*tog)?\b/g, (m, pre, st, tog) => (pre || '') + UK_TO_US[st] + (tog || ''));
    } else {
      s = s.replace(/\bhalf[\s-]+double(?:\s+crochet)?\b/g, 'hdc')
        .replace(/\bsingle\s+crochet\b/g, 'sc')
        .replace(/\bdouble\s+treble(?:\s+crochet)?\b/g, 'dtr')
        .replace(/\bdouble\s+crochet\b/g, 'dc')
        .replace(/\b(?:treble|triple)(?:\s+crochet)?\b/g, 'tr');
    }
    s = s.replace(/\b(sc|hdc|dc|tr)\s*(2|3)\s*tog(?:ether)?\b/g, '$1$2tog')
      .replace(/\bfront\s+post\s+(dc)\b/g, 'fp$1').replace(/\bback\s+post\s+(dc)\b/g, 'bp$1')
      .replace(/\bchains?\b/g, 'ch')
      .replace(/\bch[\s-]*(\d+)[\s-]*sp(?:ace)?s?\b/g, 'chsp$1').replace(/\bch[\s-]*sp(?:ace)?s?\b/g, 'chsp')
      .replace(/\b(?:magic|adjustable)\s+(?:ring|loop|circle)\b|\bmr\b/g, 'ring')
      .replace(/\b(?:in\s+|through\s+)?(?:the\s+)?back\s+loops?(?:\s+only)?\b/g, ' blo ')
      .replace(/\b(?:in\s+|through\s+)?(?:the\s+)?front\s+loops?(?:\s+only)?\b/g, ' flo ')
      .replace(/\binvisible\s+dec(?:rease)?\b|\binvdec\b|\bdecrease\b/g, 'dec')
      .replace(/\bincrease\b/g, 'inc')
      .replace(/\bskip(?:ping)?\b/g, 'sk')
      .replace(/\bfasten\s+off\b|\bf\/o\b|\bfo\b/g, 'fo')
      .replace(/\brepeat\b/g, 'rep').replace(/\binto\b/g, 'in').replace(/\bremaining\b/g, 'rem')
      .replace(/\beach\s+of\s+(?:the\s+)?next\b|\bthe\s+next\b|\bfollowing\b/g, 'next')
      .replace(/\bto\s+(?:the\s+)?last\s+(\d+)?\s*(?:sts?|ch)?\b/g, (m, n) => ` §last${n || 1} `)
      .replace(/\bacross(?:\s+(?:the\s+)?row)?\b|\baround\b|\bto\s+(?:the\s+)?end(?:\s+of\s+(?:the\s+)?(?:row|rnd|round))?\b/g, ' §end ')
      .replace(/\b((?:fp|bp)?(?:sc|hdc|dc|tr|dtr|slst))\b([^,;()]*?)\s+and\s+in\s+/g, '$1$2, $1 in ')
      .replace(/\bthen\b/g, ',');
    return s.replace(/\s+/g, ' ').trim();
  }

  const BASIC = '(?:fp|bp)?(?:sc|hdc|dc|tr|dtr|slst)';

  /** Where does a crochet stitch go? Returns {loc, len} or null. */
  function parseCrochetLoc(rest) {
    let m;
    const tries = [
      [/^\s*in\s+(\d+)(?:st|nd|rd|th)\s+ch\s+from\s+hook/, m => ({ kind: 'fromHook', n: +m[1] })],
      [/^\s*(?:in\s+)?(?:blo\s+|flo\s+)?(?:of\s+)?(?:each|every|all)\s+(?:rem\s+)?(?:sts?|ch|sc|dc|hdc|tr)?\s*(?:§end|§last(\d+))?/, m => ({ kind: 'fill', last: m[1] ? +m[1] : 0 })],
      [/^\s*(?:in\s+)?(?:blo\s+|flo\s+)?next\s*(\d+)?\s*(?:sts?|chs?|sc|dc|hdc)?/, m => ({ kind: 'next', n: m[1] ? +m[1] : 1 })],
      [/^\s*in\s+(?:the\s+)?same\s*(?:st|sp|ch|place)?/, () => ({ kind: 'same', n: 0 })],
      [/^\s*in\s+(?:the\s+)?ring/, () => ({ kind: 'ring', n: 0 })],
      [/^\s*in\s+(?:next\s+)?chsp(\d+)?/, m => ({ kind: 'sp', n: m[1] ? +m[1] : 1, size: m[1] ? +m[1] : null })],
      [/^\s*in\s+(?:the\s+)?(?:first|1st|last|top\s+of\s+(?:the\s+)?(?:turning\s+ch|tch|beg(?:inning)?\s+ch)[^,;]*)\s*(?:st|sc|ch|dc)?/, () => ({ kind: 'next', n: 1 })],
      [/^\s*(?:§end|§last(\d+))/, m => ({ kind: 'fill', last: m[1] ? +m[1] : 0 })],
    ];
    for (const [re, fn] of tries) {
      if ((m = rest.match(re))) return { loc: fn(m), len: m[0].length };
    }
    return null;
  }

  function parseCrochetOp(s) {
    let m;
    if ((m = s.match(/^turn\b/))) return { op: { type: 'st', id: 'turn', zero: true }, len: m[0].length };
    if ((m = s.match(/^fo\b/))) return { op: { type: 'st', id: 'fo', zero: true }, len: m[0].length };
    if ((m = s.match(/^(?:join\b[^,;]*|slst\b[^,;]*\bjoin\b[^,;]*|slst\s+(?:in|to)\s+(?:the\s+)?(?:first|1st|top|beg(?:inning)?)\b[^,;]*)/)))
      return { op: { type: 'st', id: 'join', zero: true }, len: m[0].length };
    if ((m = s.match(/^(?:make\s+(?:a\s+)?)?ring\b/))) return { op: { type: 'st', id: 'ring', zero: true }, len: m[0].length };
    if ((m = s.match(/^ch\s*(\d+)?\s*(?:\((?:counts|cts)\s+as\s+(?:(?:the|a)\s+)?(?:first\s+|1st\s+)?([a-z0-9]+)[^)]*\)|\((?:does\s+not|doesn'?t|do\s+not|not|will\s+not)\s+count[^)]*\))?/))) {
      return { op: { type: 'st', id: 'ch', n: m[1] ? +m[1] : 1, countsAs: m[2] || null, saidNoCount: /count/.test(m[0]) && !m[2] }, len: m[0].length };
    }
    if ((m = s.match(/^sk\s*(?:next\s*)?(\d+)?\s*(?:sts?|chs?|sc|dc)?/)))
      return { op: { type: 'st', id: 'sk', n: m[1] ? +m[1] : 1 }, len: m[0].length };
    if ((m = s.match(/^((?:sc|hdc|dc|tr)[23]tog|dec)\b(?:\s*(?:over\s+)?next\s*\d+\s*sts?)?/))) {
      let len = m[0].length;
      const id = m[1];
      const mult = multiplier(s.slice(len));
      len += mult.len;
      let fill = null;
      const loc = mult.len ? null : parseCrochetLoc(s.slice(len));
      if (loc && loc.loc.kind === 'fill') { fill = { last: loc.loc.last }; len += loc.len; }
      return { op: { type: 'st', id, n: mult.n, fill }, len };
    }
    if ((m = s.match(/^inc\b/))) {
      let len = m[0].length;
      const mult = multiplier(s.slice(len));
      len += mult.len;
      let n = mult.n, fill = null;
      if (!mult.len) {
        const loc = parseCrochetLoc(s.slice(len));
        if (loc) {
          len += loc.len;
          if (loc.loc.kind === 'fill') fill = { last: loc.loc.last };
          else if (loc.loc.kind === 'next') n = loc.loc.n;
        } else {
          const t = s.slice(len).match(/^\s*(\d+)/);
          if (t) { n = +t[1]; len += t[0].length; }
        }
      }
      return { op: { type: 'st', id: 'inc', n, fill }, len };
    }
    const re = new RegExp('^(\\d+)?\\s*(' + BASIC + ')\\b');
    if ((m = s.match(re))) {
      let len = m[0].length;
      const lead = m[1] ? +m[1] : null;
      const id = m[2];
      const mods = [];
      const grabMods = () => {
        const t = s.slice(len).match(/^\s*(blo|flo)\b/);
        if (t) { mods.push(t[1]); len += t[0].length; }
      };
      grabMods();
      let loc = null;
      const l = parseCrochetLoc(s.slice(len));
      if (l) {
        const mm = s.slice(len, len + l.len).match(/\b(blo|flo)\b/);
        if (mm && !mods.includes(mm[1])) mods.push(mm[1]);
        loc = l.loc; len += l.len;
      }
      grabMods();
      let per = 1;
      if (loc) {
        per = lead || 1;
      } else {
        const t = s.slice(len).match(/^\s*(\d+)(?!\d|st|nd|rd|th)/);
        let count = lead || 1;
        if (t && !lead) { count = +t[1]; len += t[0].length; }
        loc = { kind: 'next', n: count };
      }
      const mult = multiplier(s.slice(len));
      len += mult.len;
      if (mult.n > 1 && loc.kind === 'next') loc = { ...loc, n: loc.n * mult.n };
      return { op: { type: 'st', id, per, loc, mods }, len };
    }
    return null;
  }

  function parseClusterLoc(rest) {
    const m = rest.match(/^\s*(?:all\s+)?in\s+(?:the\s+)?(?:(next\s+(?:st|ch|sc|dc))|(same\s+st)|(ring)|(?:next\s+)?chsp(\d+)?|(\d+)(?:st|nd|rd|th)\s+ch\s+from\s+hook)/);
    if (!m) return null;
    let loc;
    if (m[1]) loc = { kind: 'next', n: 1 };
    else if (m[2]) loc = { kind: 'same', n: 0 };
    else if (m[3]) loc = { kind: 'ring', n: 0 };
    else if (m[5]) loc = { kind: 'fromHook', n: +m[5] };
    else loc = { kind: 'sp', n: m[4] ? +m[4] : 1, size: m[4] ? +m[4] : null };
    return { loc, len: m[0].length };
  }

  // ───────────────────────── shared instruction parser ─────────────────────────

  function parseInstruction(text, craft, terms) {
    const howto = [];
    text = text.replace(/\b(bind\s+off|bo|cast\s+off)\s+(\d+)\s*(?:sts|stitches)?\s+using\s+(?:the\s+|an?\s+)?(.+?)\s+method\s+as\s+follows\s*:\s*(.+?)(?:\.(?=\s+[A-Z])|\.\s*$|$)/i,
      (m, verb, n, method, how) => {
        howto.push(`How to do the ${method.replace(/\s+(?:bind\s+off|bo)$/i, '')} bind off: ${how.trim()}.`);
        return `BO ${n} sts (using ${method} method)`;
      });
    const norm = craft === 'crochet' ? normCrochet(text, terms) : normKnit(text);
    const ops = parseSeq(convertStars(norm), craft);
    ops.howto = howto;
    return ops;
  }

  function parseSeq(s, craft) {
    const out = [];
    for (const part of splitTop(s)) out.push(...parseItem(part, craft));
    return out;
  }

  function parseItem(str, craft) {
    const ops = [];
    let s = str.trim();
    let guard = 0;
    while (s && guard++ < 50) {
      s = s.replace(/^(?:§rep\s*)?(?:,\s*)?/, '').replace(/^rep(?:eat)?\s+(?=[(\[])/, '').trim();
      if (!s) break;
      if (s[0] === '(' || s[0] === '[') {
        const close = matchClose(s, 0);
        if (close < 0) { ops.push({ type: 'unknown', text: s }); break; }
        const inner = s.slice(1, close);
        let rest = s.slice(close + 1);
        const starred = /^\s*§rep/.test(rest);
        if (craft === 'crochet') {
          const cl = parseClusterLoc(rest);
          if (cl) {
            ops.push({ type: 'group', items: parseSeq(inner, craft), rep: { mode: 'times', n: 1 }, cluster: cl.loc });
            s = rest.slice(cl.len).trim();
            continue;
          }
        }
        // A group that is really a note, e.g. "(counts as dc)" or "(RS)".
        if (/^(?:counts?|does|rs|ws|right|wrong)\b/.test(inner.trim())) { s = rest.trim(); continue; }
        const ck = inner.match(/^\s*=?\s*(\d+)\s*sts?\s+(?:rem\w*|left|are\s+left)\s+on\s+(?:the\s+)?(right[- ]hand|spare|main|left[- ]hand)/);
        if (ck) {
          ops.push({ type: 'ncheck', n: +ck[1], where: /spare/.test(ck[2]) ? 'spare' : /right/.test(ck[2]) ? 'rh' : 'main', text: inner.replace(/^\s*=\s*/, '') });
          s = rest.trim();
          continue;
        }
        const innerOps = parseSeq(inner, craft);
        // Brackets with no stitches in them, e.g. "(garter border)", are a remark.
        if (!starred && innerOps.every(o => o.type === 'unknown')) {
          ops.push({ type: 'remark', text: inner.replace(/§end/g, 'to end').replace(/§last(\d+)/g, 'to last $1').replace(/\brep\b/g, 'repeat').replace(/\s+,/g, ',').trim() });
          s = rest.trim();
          continue;
        }
        const spec = parseRepSpec(rest, starred);
        while (innerOps.length > 1 && innerOps[innerOps.length - 1].type === 'remark') ops.push(innerOps.pop());
        ops.push({ type: 'group', items: innerOps, rep: spec.rep });
        s = rest.slice(spec.len).trim();
        continue;
      }
      const r = craft === 'crochet' ? parseCrochetOp(s) : parseKnitOp(s);
      if (!r) {
        // Skip harmless filler words.
        const filler = s.match(/^(?:sts?|row|rnd|round|in|of|to|work|as\s+follows:?)\b\s*/);
        if (filler) { s = s.slice(filler[0].length); continue; }
        ops.push({ type: 'unknown', text: s.trim() });
        break;
      }
      ops.push(r.op);
      s = s.slice(r.len).trim();
    }
    return ops;
  }

  // ───────────────────────── reading the whole pattern ─────────────────────────

  // ── sizes: "48 (48, 54, 54, 60, 60)" means size 1 uses 48, size 3 uses 54… ──
  // Numbers can be decimals or carry a fraction: 15¼ (17½, 19¾).
  const SIZE_NUM = '(?:\\d+(?:\\.\\d+)?[¼½¾⅛⅜⅝⅞]?|[¼½¾⅛⅜⅝⅞])';
  const SIZE_SRC = `(${SIZE_NUM})\\s*[(\\[]\\s*((?:${SIZE_NUM}|-|–)(?:\\s*,\\s*(?:${SIZE_NUM}|-|–))+)\\s*[)\\]]`;

  // ── size tables: one column per size, "CO ⇥ 50 ⇥ 50 ⇥ 58 ⇥ 60 ⇥ 60 sts" (tabs from the PDF reader,
  // or 2+ spaces in pasted text). Values can carry the other unit: "3.75 (9.5)  4.25 (10.8) … in. (cm)".
  const TABLE_VAL = '(?:\\d+(?:\\.\\d+)?|\\.\\d+)[¼½¾⅛⅜⅝⅞]?(?:\\s*\\((?:\\d+(?:\\.\\d+)?|\\.\\d+)\\))?';
  /** { label, vals, unit } for a size-table row, or null. Needs 3+ values set apart by tabs or wide spaces. */
  function tableRow(line) {
    if (!/\t| {2,}/.test(line)) return null;
    const flat = line.replace(/\t/g, '  ');
    const m = flat.match(new RegExp(`^(.*?)(?:^|\\s{2,}|(?<=:)\\s*)((?:${TABLE_VAL})(?:\\s+(?:${TABLE_VAL}))+)(?:\\s+(.*))?$`));
    if (!m) return null;
    const vals = m[2].match(new RegExp(TABLE_VAL, 'g'));
    const unit = (m[3] || '').trim();
    const label = m[1].trim();
    if (vals.length < 3 || /\d/.test(unit) || unit.split(/\s+/).length > 3) return null;
    if (label && !/[A-Za-z]/.test(label)) return null;
    return { label, vals: vals.map(v => v.replace(/\s+/g, ' ')), unit };
  }

  function tableSizes(text) {
    const counts = {};
    let header = null;
    for (const line of text.split('\n')) {
      const r = tableRow(line);
      if (!r) continue;
      counts[r.vals.length] = (counts[r.vals.length] || 0) + 1;
      if (!header && /^sizes?:?$/i.test(r.label)) header = r;
    }
    const best = Object.entries(counts).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])[0];
    if (!best) return null;
    const count = +best[0];
    // "Size  2  4  6  8  10 years" names the columns.
    const labels = header && header.vals.length === count && distinct(header.vals)
      ? header.vals.map(v => /^(?:years?|yrs?)$/i.test(header.unit) ? `${v} yrs` : /^(?:months?|mos?)$/i.test(header.unit) ? `${v} mos` : v) : null;
    return { count, labels };
  }

  /**
   * Sizes written as separate copies of the pattern: "SIZE / Child (20-21") / Adult (22-24")" up top,
   * then a "Child (…)" section and an "Adult (…)" section with the full instructions for each.
   * Returns where each section starts, so only the chosen one is shown.
   */
  function sizeSections(text) {
    const lines = text.replace(/\r/g, '').split('\n').map(l => l.trim());
    const at = lines.findIndex(l => /^sizes?\s*:?$/i.test(l));
    if (at < 0) return null;
    const ENTRY = /^([A-Z][A-Za-z]*(?:[ -][A-Za-z]+){0,2})\s*\(([^)]*)\)\.?$/;
    const names = [];
    for (const l of lines.slice(at + 1)) {
      const m = l.match(ENTRY);
      if (!m) break;
      names.push(m[1]);
    }
    if (names.length < 2 || !distinct(names)) return null;
    const esc = n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const starts = names.map(n => {
      const re = new RegExp(`^${esc(n)}\\s*(?:\\([^)]*\\))?\\s*:?$`, 'i');
      return lines.findIndex((l, i) => i > at + names.length && re.test(l));
    });
    if (starts.some(i => i < 0) || starts.some((v, i) => i && v <= starts[i - 1])) return null;
    return { names, starts, lines };
  }

  function detectSizes(text) {
    const sections = sizeSections(text);
    if (sections) return { count: sections.names.length, labels: sections.names, labelKind: 'name', sections: true };
    const counts = {};
    const re = new RegExp(SIZE_SRC, 'g');
    let m;
    while ((m = re.exec(text))) {
      const n = m[2].split(',').length + 1;
      counts[n] = (counts[n] || 0) + 1;
    }
    const table = tableSizes(text);
    if (table && table.labels) return { count: table.count, labels: table.labels, labelKind: 'name', table: true };
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] || (table && [table.count, 1]);
    if (!best) return null;
    const count = +best[0];
    const named = sizeNames(text, count);
    if (named) return { count, labels: named, labelKind: 'name' };
    const sts = sizeStitchLabels(text, count);
    if (sts) return { count, labels: sts, labelKind: 'stitches' };
    return { count, labels: null, labelKind: null };
  }

  const distinct = a => new Set(a.map(s => s.toLowerCase())).size === a.length;

  /** Names from the pattern's header: "Sizes: XS (S, M, L)", "To fit bust: 32 (36, 40) in", "6 mo (12 mo, 2T)". */
  function sizeNames(text, count) {
    const lines = text.replace(/\r/g, '').split('\n').map(l => l.trim());
    // Only look above the first row: size groups further down are stitch counts.
    const firstRow = lines.findIndex(l => parseHeader(l) || /^(?:row|rnd|round)s?\s*\d/i.test(l));
    const head = firstRow < 0 ? lines : lines.slice(0, firstRow);

    // "Sizes: XS, S, M, L" / "Size: Small (Medium, Large)"
    for (const l of head) {
      const m = l.match(/^(?:finished\s+)?sizes?\s*:?\s*(.+)$/i);
      if (!m) continue;
      const parts = m[1].replace(/[()\[\]]/g, ',').split(/\s*,\s*|\s+\/\s+/).map(s => s.trim()).filter(Boolean);
      if (parts.length === count && distinct(parts) && parts.every(p => p.length <= 16)) return parts;
    }

    // A measurement line: the first "a (b, c)" group with the right number of sizes.
    const SIZE_WORD = /\b(?:sizes?|to\s+fit|fits|bust|chest|hips?|waist|head|circumference|finished|measurements?|ages?)\b/i;
    const UNIT = '(?:in(?:ches)?|cm|mm|mos?|months?|yrs?|years?|["”])';
    // The first size can carry a short name in front: "Bust XS 73-84 (S 85-96, M 97-108)".
    const GROUP = new RegExp(`((?:[A-Za-z0-9]{1,4}\\s+)?[^\\s(),:;\\[\\]]+(?:\\s+${UNIT}(?![a-z]))?)\\s*[(\\[]([^()\\[\\]]+)[)\\]]\\s*(${UNIT}(?![a-z]))?`, 'gi');
    // "XS 73-84", "S 85-96": a size name followed by its measurement.
    const NAMED = /^([A-Za-z0-9]{1,4})\s+([\d.¼½¾⅓⅔⅛⅜⅝⅞]+(?:\s*[-–~]\s*[\d.¼½¾⅓⅔⅛⅜⅝⅞]+)?)$/;
    const tidy = parts => {
      const named = parts.map(p => p.match(NAMED));
      if (named.every(Boolean) && distinct(named.map(m => m[1]))) return { parts: named.map(m => m[1]), names: true };
      // Only the first has a word in front ("fit 32 (36, 40)"): that word isn't part of the size.
      if (named[0] && !named.slice(1).some(Boolean)) parts = [named[0][2], ...parts.slice(1)];
      return { parts, names: false };
    };
    const lineRank = l => /\bsizes?\b|\bto\s+fit\b|\bfits\b|\bages?\b/i.test(l) ? 0 : 1;
    const candidates = head.filter(l => SIZE_WORD.test(l)).sort((a, b) => lineRank(a) - lineRank(b));
    for (const l of candidates) {
      GROUP.lastIndex = 0;
      let m;
      while ((m = GROUP.exec(l))) {
        const raw = [m[1], ...m[2].split(/\s*,\s*/)].map(s => s.trim());
        if (raw.length !== count || !raw.every(p => p && p.length <= 16)) continue;
        const { parts, names } = tidy(raw);
        if (!distinct(parts)) continue;
        if (names) return parts;
        const unit = m[3] ? m[3].trim() : '';
        const tight = /^["”]$/.test(unit);
        return parts.map(p => unit && /^[\d.]+$/.test(p) ? (tight ? p + unit : `${p} ${unit}`) : p);
      }
    }
    return null;
  }

  /** No names in the pattern: label each size by a stitch count it uses ("48 sts"), cast-on first. */
  function sizeStitchLabels(text, count) {
    const groups = [];
    const re = new RegExp(SIZE_SRC + '\\s*(sts?|stitches|ch)?', 'gi');
    let m;
    while ((m = re.exec(text))) {
      const vals = [m[1], ...m[2].split(/\s*,\s*/)];
      if (vals.length !== count || !vals.every(v => /^\d/.test(v)) || !distinct(vals)) continue;
      const before = text.slice(Math.max(0, m.index - 40), m.index);
      const lineStart = before.slice(before.lastIndexOf('\n') + 1);
      const castOn = /\b(?:co|cast\s+on|caston|chain|ch|pick\s+up(?:\s+and\s+knit)?)\s*$/i.test(lineStart);
      groups.push({ vals, rank: castOn ? 0 : m[3] ? 1 : 2, at: m.index });
    }
    if (!groups.length) return null;
    groups.sort((a, b) => a.rank - b.rank || a.at - b.at);
    return groups[0].vals.map(v => `${v} sts`);
  }

  /** Keep only the chosen size's copy of the instructions (and whatever comes after the last copy). */
  function pickSizeSection(text, idx) {
    const { starts, lines } = sizeSections(text);
    const last = starts.length - 1;
    // The last copy ends where the first one did: at the same closing line ("the hat.").
    const firstEnd = lines.slice(starts[0], starts[1]).filter(Boolean).pop();
    let lastEnd = lines.findIndex((l, i) => i > starts[last] && l === firstEnd);
    lastEnd = lastEnd < 0 ? lines.length : lastEnd + 1;
    const ends = starts.map((s, i) => i < last ? starts[i + 1] : lastEnd);
    // The heading in capitals, so it reads as a heading and ends the pattern info: "CHILD (20-21'/50-53 cm)".
    const block = lines.slice(starts[idx], ends[idx]);
    block[0] = block[0].replace(/^[^(]+/, w => w.toUpperCase());
    return [...lines.slice(0, starts[0]), '', ...block, '', ...lines.slice(lastEnd)].join('\n');
  }

  function applySize(text, idx, count) {
    // Size tables first: keep the chosen column. "3.75 (9.5) … in. (cm)" → "3.75 in. (9.5 cm)".
    const pick = r => {
      const v = r.vals[Math.min(idx, count - 1)];
      const two = v.match(/^(\S+)\s*\((\S+)\)$/), units = r.unit.match(/^(\S+)\s*\((\S+)\)$/);
      return two && units ? `${two[1]} ${units[1]} (${two[2]} ${units[2]})` : `${v}${r.unit ? ' ' + r.unit : ''}`;
    };
    const lines = text.split('\n');
    const rows = lines.map(l => { const r = tableRow(l); return r && r.vals.length === count ? r : null; });
    const word = l => l && /^[A-Za-z][A-Za-z ]{0,20}$/.test(l.trim()) && l.trim().split(' ').length <= 2;
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const r = rows[i];
      if (!r) { out.push(lines[i]); continue; }
      if (/^sizes?:?$/i.test(r.label)) continue;   // the header row: the size buttons show it
      // The same measurement in two units, with the label printed between the rows or split across them:
      // "22 ⇥ 24 … in." / "Chest" / "56 ⇥ 61 … cm"  →  "Chest: 26 in. / 66 cm"
      if (!r.label && word(lines[i + 1]) && rows[i + 2] && !rows[i + 2].label) {
        out.push(`${lines[i + 1].trim()}: ${pick(r)} / ${pick(rows[i + 2])}`); i += 2; continue;
      }
      // "Yarn ⇥ 410 … yards" / "required ⇥ 370 … meters"  →  "Yarn required: 590 yards / 540 meters"
      if (r.label && rows[i + 1] && /^[a-z]/.test(rows[i + 1].label) && !/:$/.test(r.label)) {
        out.push(`${r.label} ${rows[i + 1].label}: ${pick(r)} / ${pick(rows[i + 1])}`); i += 1; continue;
      }
      out.push(r.label ? `${r.label.replace(/\s+$/, '')} ${pick(r)}` : pick(r));
    }
    text = out.join('\n');
    return text.replace(new RegExp(SIZE_SRC, 'g'), (all, first, rest) => {
      const vals = [first, ...rest.split(/\s*,\s*/)];
      if (vals.length !== count) return all;
      const v = vals[Math.min(idx, vals.length - 1)];
      return /^[\d¼½¾⅛⅜⅝⅞]/.test(v) ? v : '0';
    });
  }

  // ── junk: chart numbers, chart keys, page furniture ──
  function junkKind(l, craft) {
    if (/^[\s\d¼½¾⅛⅜⅝⅞→←↑↓<>\-–—|.]+$/.test(l)) return 'chart numbers';
    if (/^(?:page\s+\d+(?:\s+of\s+\d+)?|\d+\s*\|\s*page\b|©|copyright\b|all\s+rights\s+reserved|www\.|https?:\/\/)/i.test(l)) return 'page clutter';
    if (/^Sizes?$/.test(l)) return 'page clutter';   // a size table's column header
    // Chart titles and labels left from a chart picture: "A 3 – A 3 (option)", "12-st rep – 12-st rep"
    const CH = '(?:chart\\s+)?[A-Z]\\s?\\d{1,2}(?:\\s*\\([^)]*\\))?|\\d+-st(?:itch)?\\s+rep(?:eat)?';
    if (new RegExp(`^(?:${CH})(?:\\s*[–—\\t]\\s*(?:${CH}))*$`).test(l)) return 'chart labels';
    // A footer repeated on every page: "PatternName ver_1. © 2013 by Designer. All Rights Reserved. Page 2/5"
    if (l.length <= 200 && (/©|\ball\s+rights\s+reserved\b/i.test(l) || /\bpage\s+\d+\s*(?:\/|of)\s*\d+\s*$/i.test(l))) return 'page clutter';
    // An abbreviation list ("k2tog … knit 2 together"): the key below the rows already covers these.
    if (/^[A-Za-z0-9(][^\s…]{0,11}?\s*(?:…|\.{2,3})\s*\S/.test(l)) return 'abbreviation list';
    // A schematic's measurement table: mostly numbers and one-letter labels.
    const toks = l.split(' ');
    const isNum = t => /^[\d.,¼½¾⅛⅜⅝⅞"”'’]+(?:cm|mm|in)?$/i.test(t) && /[\d¼½¾⅛⅜⅝⅞]/.test(t);
    const isSize = t => /^(?:X*[SML]|\d?X+L|X+S)$/.test(t);
    const tableish = t => isNum(t) || /^[a-z]$/i.test(t) || isSize(t);
    if (toks.length >= 8 && toks.filter(tableish).length / toks.length >= 0.6) return 'measurements';
    // Schematic labels: "a a 86cm", "8¾ d d 24 e", "36¼ 41 43¼", "XL XXL", "34” b RIGHT SLEEVE"
    // (Not instructions: no stitch-like "p2" / "C4R", no ordinary words like "wide".)
    if (toks.length <= 8 && !/[.:]$/.test(l) && !parseHeader(l) && !/^(?:rows?|rnds?|rounds?)\b/i.test(l) && !/[a-z]\d/i.test(l) && !/\b[a-z]{3,}\b/.test(l)
      && ((toks.some(isNum) && toks.filter(tableish).length >= 2 && toks.filter(tableish).length / toks.length >= 0.5) || toks.every(isSize))) return 'measurements';
    if (l.length < 40 && /\bon\s+(?:rs|ws|right\s+side|wrong\s+side)\b/i.test(l) && !/:/.test(l)) return 'chart key';
    if (/^(?:no\s+stitch|pattern\s+repeat|repeat|key|legend|chart\s+key|stitch\s+key|rs|ws)$/i.test(l)) return 'chart key';
    // A stitch name sitting alone on a line, outside any row, is a chart key entry.
    if (l.length <= 20 && !/[.:]$/.test(l) && /^[a-z0-9 ,&\/-]+$/i.test(l) && !/\b[a-z]{3,}(?:ed|ing)\b/i.test(l) && !parseCastOn(l, craft)) {
      const ops = parseInstruction(l, craft, 'us');
      if (ops.length && ops.length <= 3 && ops.every(o => o.type === 'st')) return 'chart key';
    }
    return null;
  }

  function isHeadingLine(l) {
    if (/^\W*(?:or|and)\W*$/i.test(l)) return false;   // "-OR-" between two options
    if (parseHeader(l)) return false;
    const core = l.replace(/\([^)]*\)/g, '').replace(/[:\s]+$/, '').trim();
    const words = core.replace(/\b\d+x\d+\b/gi, '').trim();   // "1x1 RIB" is still all caps
    return core.length > 0 && core.length <= 70 && /[A-Z]{2}/.test(words) && words === words.toUpperCase()
      && (!/^\d/.test(core) || /^\d+x\d+\b/i.test(core));
  }

  // ── pattern info: the title, blurb and "YARN: …" / "GAUGE: …" block before the instructions ──
  const INFO_FIELDS = [
    ['Sizes', /sizes?|to\s+fit/],
    ['Finished measurements', /finished\s+(?:measurements?|sizes?|dimensions?)|measurements?|dimensions?/],
    ['Yarn', /yarns?/],
    ['Colors', /colou?rs?/],
    ['Needles', /needles?/],
    ['Hook', /hooks?/],
    ['Notions', /notions|other\s+materials/],
    ['Materials', /materials|supplies/],
    ['Gauge', /gauge|tension/],
    ['Skill level', /skill\s+level|difficulty|level/],
    ['Designer', /designer|designed\s+by/],
    ['Techniques', /techniques?(?:\s+used)?|skills?(?:\s+used|\s+needed)?/],
    ['Reading charts', /reading\s+(?:the\s+)?charts?|how\s+to\s+read\s+(?:the\s+)?charts?|chart\s+notes?/],
    ['Abbreviations', /abbreviations?|abbrev\.?|(?:stitch\s+|stich\s+)?glossary/],
  ];
  const INFO_LABEL_SRC = INFO_FIELDS.map(([, re]) => re.source).join('|');
  // "YARN: …", or a heading that is just the label ("NEEDLES", "Gauge").
  const INFO_START = new RegExp(`^(${INFO_LABEL_SRC})\\s*(?::\\s*|$)`, 'i');
  // Several fields can share one line after PDF extraction: "SIZES: … FINISHED MEASUREMENTS: …"
  // Only split before ALL-CAPS labels, so "…in Chart A. Or measurements: …" in running text stays put.
  const INFO_SPLIT = /(?<!FINISHED|SKILL|OTHER|TO)\s+(?=(?:SIZES?|TO FIT|FINISHED (?:MEASUREMENTS?|SIZES?|DIMENSIONS?)|MEASUREMENTS?|DIMENSIONS?|YARNS?|NEEDLES?|HOOKS?|NOTIONS|OTHER MATERIALS|MATERIALS|SUPPLIES|GAUGE|TENSION|SKILL LEVEL|DIFFICULTY|DESIGNER|DESIGNED BY)\s*:)/;

  function infoLabel(word) {
    const w = word.toLowerCase().replace(/\s+/g, ' ');
    for (const [name, re] of INFO_FIELDS) if (new RegExp(`^(?:${re.source})$`).test(w)) return name;
    return null;
  }

  /**
   * Peel the pattern info off the top of the lines.
   * Only when there is at least one labeled field ("YARN: …"), so a pattern that opens with
   * a plain note keeps it. Stops at the first section heading, row, or cast-on.
   */
  function extractInfo(lines, craft) {
    // An unfamiliar section label starts the instructions.
    const LABEL = /^([A-Z][A-Za-z-]*(?:\s+[A-Za-z-]+){0,4})\s*:/;
    let end = 0, inAbbr = false, fieldLines = 1, curField = null;
    // A section heading ("GET READY", "GET SET") among the info doesn't end it if an info label follows soon.
    // A brief overview can precede the size information.
    const infoSoon = i => {
      for (const x of lines.slice(i + 1, i + 9)) {
        if (INFO_START.test(x)) return true;
        if (parseHeader(x) || parseCastOn(x, craft)) return false;
      }
      return false;
    };
    while (end < lines.length) {
      const l = lines[end];
      const heading = isHeadingLine(l) && !INFO_START.test(l);
      // An uppercase title can precede the byline and introductory text.
      if (heading && (end === 0 || infoSoon(end))) { end++; continue; }
      // In an abbreviation list, "Step 1: …" explaining a stitch isn't a row, and "RS : right side" is an entry.
      if (!inAbbr && (parseHeader(l) || parseCastOn(l, craft))) break;
      if (heading || /^notes?\s*:/i.test(l)) break;
      const lm = l.match(LABEL);
      let im = l.match(INFO_START);
      if (im && yarnColor(l, curField)) { im = null; fieldLines++; end++; continue; }
      if (im) { inAbbr = /^(?:abbrev|glossary)/i.test(l); curField = infoLabel(im[1]); fieldLines = l.slice(im[0].length).trim() ? 1 : 0; }
      // An unknown "Label :" ends the info, unless it opens the field just started ("YARN" / "Samples were knitted in:").
      else if (lm && fieldLines > 0 && !(curField && infoLabel(lm[1].split(/\s+/)[0]) === curField)   // "Yarn required:" under YARN
        && !(inAbbr && ((!/\s/.test(lm[1]) && lm[1].length <= 8) || /^(?:step|option)\b/i.test(lm[1])))) break;
      else fieldLines++;
      end++;
    }
    const head = lines.slice(0, end).flatMap(l => l.split(INFO_SPLIT));
    if (!head.some(l => INFO_START.test(l))) return { info: null, rest: lines };

    const info = { title: null, about: [], fields: [] };
    let field = null;
    head.forEach((l, i) => {
      const m = !(field && yarnColor(l, field.label)) && l.match(INFO_START);
      if (m) {
        const label = infoLabel(m[1]);
        const value = l.slice(m[0].length).trim();
        field = info.fields.find(f => f.label === label);
        if (!field) info.fields.push(field = { label, lines: [] });
        if (value) field.lines.push(value);
      } else if (i === 0 && !info.title && isHeadingLine(l) && l.length <= 80) {
        info.title = l;   // a title set in capitals
      } else if (/^(?:instructions|pattern|directions|method|notes?|description|about)\.?$/i.test(l) || (isHeadingLine(l) && !field)) {
        // a lone "Instructions" or "Notes", or a section heading like "GET READY", between parts of the info
      } else if (isHeadingLine(l) && field) {
        field = null;   // "GET SET": what follows isn't part of the field before it
      } else if (field) {
        // "[9.8 cm]" under "3¾ in.": the same measurement in the other unit
        if (/^\[/.test(l) && field.lines.length) field.lines[field.lines.length - 1] += ' ' + l;
        else if (/^sizes?\s+\S+$/i.test(l)) { /* "Sizes 2 (4, 6, 8, 10)" with one size picked: the buttons say it */ }
        else field.lines.push(l);   // "Shown here in col. French Grey…" carries on the yarn line
      } else if (/^by\s+[A-Z][\w'’.-]*(?:\s+[\w'’.-]+){0,3}$/i.test(l)) {
        const designer = l.replace(/^by\s+/i, '');
        if (!info.fields.some(f => f.label === 'Designer')) info.fields.push({ label: 'Designer', lines: [designer.replace(/\b[a-z]/g, c => c.toUpperCase())] });
      } else if (!info.title && l.length <= 80 && !/[.!?]$/.test(l) && !(l.split(' ').length === 1 && /^[a-z]/.test(l))) {
        info.title = l;   // (a lone lowercase word first is usually the designer's logo)
      } else if (info.title && info.title.includes(l)) {
        // the title again, broken over lines on a later page
      } else if (info.title || i > 0) {
        info.about.push(l);
      }
    });
    info.fields = info.fields.filter(f => f.lines.length);
    // Restore spaces between title words joined during PDF extraction.
    if (info.title && /^(?:[A-Z][a-z]{2,}){2,}$/.test(info.title)) info.title = info.title.replace(/([a-z])([A-Z])/g, '$1 $2');
    info.fields.forEach(f => {
      f.value = f.lines.join(' ').replace(/\s+/g, ' ').trim();
      // Each printed line is its own item, then split further where it makes sense.
      // (A list already printed one item per line isn't split again at commas: "2 yards of smooth, non-felting yarn".)
      f.items = (f.label === 'Sizes' && sizeTable(f.value)) ? infoItems(f.label, f.value)
        : f.lines.flatMap(l => infoItems(f.lines.length > 1 && /^(?:Notions|Materials)$/.test(f.label) ? 'Notions (lines)' : f.label, l));
      // What the sizes measure ("Bust"), shown next to the label rather than as an item.
      const t = f.label === 'Sizes' && sizeTable(f.value);
      f.of = t && t.what ? t.what.toLowerCase() : null;
      if (f.label === 'Abbreviations') trimAbbreviations(f);
    });
    info.fields = info.fields.filter(f => f.items.length);
    return { info, rest: lines.slice(end) };
  }

  // Words an abbreviation list spells out that need no explaining.
  const PLAIN_ABBR = new Set('cm mm in inch inches l r lh rh dec inc st sts rnd rnds row rows rep reps mc cc approx beg rem cont foll tog yd yds g oz m alt pat patt rs ws co bo est'.split(' '));
  // Words that say the same thing our key says in other words ("right slanting decrease" ≈ "Takes away 1 stitch. Leans right.").
  const SAME_WORDS = /^(?:knit|purl|slip|stitch|stitches|together|increases?|decreases?|slant\w*|lean\w*|right|left|single|double|front|back|into|with|from|then|needle|place|marker|round|rounds|centimeters?|inches|cast|bind)$/i;

  function knownDef(abbr) {
    const id = abbr.toLowerCase().replace(/\([^)]*\)/g, '').replace(/[‘’'".]/g, '').trim();
    if (PLAIN_ABBR.has(id)) return '';
    const look = k => (KNIT[k] && KNIT[k].def) || (KNIT_MODS[k] && KNIT_MODS[k].def) || (CROCHET[k] && CROCHET[k].def) || (GENERAL[k] && GENERAL[k].def)
      || (GENERAL[k.toUpperCase()] && GENERAL[k.toUpperCase()].def);
    const cab = id.match(/^(?:c|t)(\d+)(f|b|l|r)(\.?p)?$/);
    if (cab) return cableDef({ n: +cab[1], dir: /[br]/.test(cab[2]) ? 'back' : 'front', purl: !!cab[3] });
    return look(id) || look(id.replace(/\d+$/, '')) || null;
  }

  /**
   * The pattern's abbreviation list, cut to what the key below doesn't already say: entries we don't
   * know ("idi"), or whose meaning adds something ("sl1 – slip 1 purlwise"). An entry's explanation
   * lines ("Step 1: …") stay with it as details.
   */
  function trimAbbreviations(f) {
    const ENTRY = /^([^\s:–—=]{1,14})\s*(?:[–—-]\s|:\s|=\s*)\s*(.+?):?$/;
    const entries = [];
    // Two entries joined on one line: "Rem =Remain(ing) st(s) = Stitch(es)"
    const split = f.lines.flatMap(l => (l.match(/=/g) || []).length > 1 ? l.split(/\s+(?=[^\s=]{1,12}\s*=)/) : [l]);
    for (const l of split) {
      const m = l.match(ENTRY);
      if (m && /^[\w(*]/.test(m[1]) && !/^(?:step|option|or)$/i.test(m[1])) entries.push({ abbr: m[1], def: m[2], line: l, details: [] });
      else if (entries.length) entries[entries.length - 1].details.push(l.replace(/^-?OR-\s*/, 'Or ').replace(/^\s*(\w)/, (_, c) => c.toUpperCase()));
      else entries.push({ abbr: null, line: l, details: [] });
    }
    const stem = w => w.toLowerCase().slice(0, 5);
    const keep = entries.filter(e => {
      if (!e.abbr) return true;
      const ours = knownDef(e.abbr);
      if (ours == null) return true;           // not one we explain
      // A plain word spelled out ("cm – centimeters", "RS – right side") goes; "Inc = Increase 1 yarn over" says how, so it stays.
      if (ours === '') return e.def.replace(/\([^)]*\)/g, '').trim().split(/\s+/).length > 3;
      if (e.details.length) return true;       // the pattern explains its own way of doing it
      const have = new Set((ours.match(/[A-Za-z]{4,}/g) || []).map(stem));
      return (e.def.match(/[A-Za-z]{4,}/g) || []).some(w => !SAME_WORDS.test(w) && !have.has(stem(w)));
    });
    f.items = keep.map(e => e.line.replace(/:$/, ''));
    f.terms = keep.map(e => e.abbr);
    f.details = keep.map(e => e.details);
    f.value = f.items.join('; ');
    if (keep.length < entries.length) f.of = 'only ones not in the key';
  }

  // "Color: English Rose (shown in size 2)" under a yarn is that yarn's colour, not a COLORS section.
  function yarnColor(l, field) {
    return field === 'Yarn' && /^colou?rs?\s*:\s*\S/i.test(l) && !/^COLOU?RS?\b/.test(l);
  }

  /** Split s at each separator match that sits outside parentheses. */
  function splitTopLevel(s, re) {
    const out = [];
    const sticky = new RegExp(re.source, re.flags.replace(/[gy]/g, '') + 'y');   // matches at i, still sees what's before
    let depth = 0, start = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '(' || c === '[') depth++;
      else if ((c === ')' || c === ']') && depth > 0) depth--;
      else if (depth === 0) {
        sticky.lastIndex = i;
        const m = sticky.exec(s);
        if (m && m[0]) { out.push(s.slice(start, i)); start = i + m[0].length; i = start - 1; }
      }
    }
    out.push(s.slice(start));
    return out.map(x => x.trim()).filter(Boolean);
  }

  /**
   * One info value as a short list: a sentence per item, then by field —
   * "XS … cm / XS … in" → one line per unit; "5 markers, crochet hook, …" → one line per thing.
   */
  /**
   * "Bust XS 73-84 (S 85-96, M 97-108) cm / XS 28¾-32¾ (S 32-37, M 37½-41¼)”"
   * → { what: 'Bust', items: ['XS: 73-84 cm / 28¾-32¾”', 'S: 85-96 cm / 32-37”', …] }
   * null when the value isn't laid out that way.
   */
  function sizeTable(value) {
    const M = '[\\d.¼½¾⅛⅜⅝⅞]+(?:\\s*[-–~]\\s*[\\d.¼½¾⅛⅜⅝⅞]+)?';
    const part = new RegExp(`^(?:([A-Za-z][A-Za-z ]*?)\\s+)?([A-Z0-9]{1,4})\\s+(${M})\\s*\\(([^()]*)\\)\\s*(cm|mm|in(?:ches)?|["”])?\\.?$`);
    const one = new RegExp(`^([A-Z0-9]{1,4})\\s+(${M})$`);
    const groups = splitTopLevel(value, /\s+\/\s+/).map(p => {
      const m = p.match(part);
      if (!m) return null;
      const rest = m[4].split(/\s*,\s*/).map(x => x.match(one));
      if (!rest.every(Boolean)) return null;
      const unit = m[5] || '';
      const withUnit = v => !unit ? v : /["”]/.test(unit) ? v + unit : `${v} ${unit}`;
      return { what: m[1] || null, names: [m[2], ...rest.map(r => r[1])], vals: [m[3], ...rest.map(r => r[2])].map(withUnit) };
    });
    if (!groups.length || !groups.every(Boolean)) return null;
    const names = groups[0].names;
    if (!groups.every(g => g.names.join() === names.join()) || !distinct(names)) return null;
    return { what: groups.find(g => g.what)?.what || null, items: names.map((n, i) => `${n}: ${groups.map(g => g.vals[i]).join(' / ')}`) };
  }

  function infoItems(label, value) {
    if (label === 'Sizes') {
      const t = sizeTable(value);
      if (t) return t.items;
    }
    // Sentences, but not after "col." / "approx." / "e.g." and the like.
    let items = splitTopLevel(value, /(?<![\s(](?:col|cols|approx|no|nos|vol|ca|incl|e\.g|i\.e|etc|st|sts))[.!?;]\s+(?=[A-Z0-9])/i)
      .map((x, i, a) => i < a.length - 1 && !/[.!?;]$/.test(x) ? x + '.' : x);
    // "… - After blocking, slightly stretched." / "… - Refer to the diagram on Page 5"
    items = items.flatMap(x => splitTopLevel(x, /\s+[-–—]\s+(?=[A-Z])/));
    if (label === 'Sizes' || label === 'Finished measurements') {
      // "XS 73-84 (…) cm / XS 28¾-32¾ (…)”" → a line per unit, but "42 cm / 15¼”" stays together.
      const bare = /^[\d.¼½¾⅛⅜⅝⅞\s\-–~]+\s*(?:cm|mm|in(?:ches)?|["”])?\.?$/;
      items = items.flatMap(x => splitTopLevel(x, /\s+\/\s+/).reduce((acc, part) => {
        if (acc.length && bare.test(part)) acc[acc.length - 1] += ' / ' + part;
        else acc.push(part);
        return acc;
      }, []));
    }
    if (label === 'Notions' || label === 'Materials') {
      items = items.flatMap(x => {
        // "Optional: 1 button" stays one item; the list before it splits at commas.
        const m = x.match(/^(optional|also)\s*:\s*/i);
        return m ? [x] : splitTopLevel(x.replace(/\.$/, ''), /\s*,\s*(?:and\s+)?/);
      });
    }
    return items.map(x => x.replace(/^[,;:–—-]\s*/, '').trim()).filter(Boolean);
  }

  /**
   * Headings in display fonts: "<> Get Ready <>" → "GET READY"; small caps that come out of the PDF
   * with scrambled case ("needleS", "neCK baCK RiSe") → "NEEDLES", "NECK BACK RISE".
   */
  function tidyHeading(l) {
    const deco = l.match(/^(?:<>|<|~+|\*{2,}|={2,}|-{2,})\s*([^<>~*=]{1,40}?)\s*(?:<>|>|~+|\*{2,}|={2,}|-{2,})$/);
    if (deco) return deco[1].toUpperCase();
    const words = l.split(' ');
    if (l.length <= 50 && words.length <= 7 && !/[.!?,;()]/.test(l) && words.some(w => /[a-z][A-Z]/.test(w) && !/^(?:Mc|Mac|O')/.test(w) && !/^(?:[A-Z][a-z]{2,})+$/.test(w))
      && !parseHeader(l)) return l.toUpperCase();
    return l;
  }

  /** Clean pasted text into logical lines: re-join PDF line wraps, drop chart/page junk. */
  function prepareLines(text, craft) {
    // Wide gaps from the PDF reader arrive as tabs. Two cells, a short one then words, are a glossary
    // entry ("k2tog ⇥ knit two together"); otherwise each cell is its own line.
    const src = [], cell = [];
    for (const l of text.replace(/\r/g, '').split('\n')) {
      if (!l.includes('\t')) { src.push(l); cell.push(false); continue; }
      const cells = l.split('\t').map(c => c.trim()).filter(Boolean);
      if (cells.length === 2 && cells[0].length <= 12 && cells[0].split(' ').length <= 2 && /[a-z]{3,}/.test(cells[1]) && !parseHeader(cells[1])) {
        src.push(`${cells[0]} – ${cells[1]}`); cell.push(true);
      } else cells.forEach(c => { src.push(c); cell.push(false); });
    }
    const keep = src.map(l => !!l.replace(/^[\s●•▪◦■□►➢✓✔»–—-]+/, '').trim());
    // A blank line before a line means a new paragraph: never join across it.
    const para = src.map((l, i) => i > 0 && !keep[i - 1]).filter((p, i) => keep[i]);
    const lines0 = src.filter((l, i) => keep[i]), cell0 = cell.filter((c, i) => keep[i]);
    // A line that starts with a bullet ("•", "»", or a dash and a space) is its own list item, and so is a glossary entry.
    const bullet = lines0.map((l, i) => cell0[i] || /^\s*(?:[●•▪◦■□►➢✓✔»]|[–—-]\s)/.test(l));
    const raw = lines0.map(l => tidyHeading(l.replace(/^[\s●•▪◦■□►➢✓✔»]+/, '').replace(/^[–—-]\s+/, '').replace(/\s+/g, ' ').trim()));
    // A chart key printed beside the written rows ends up glued to their front:
    // "k on RS, p on WS ROW 1: K3, …" → "ROW 1: K3, …"
    const keyPrefixes = [];
    raw.forEach((l, i) => {
      if (parseHeader(l)) return;
      const m = l.match(/^(.{1,30}?)\s+((?:rows?|rnds?|rounds?)\s*\d.*)$/i);
      if (m && parseHeader(m[2]) && junkKind(m[1], craft) === 'chart key') { keyPrefixes.push(m[1]); raw[i] = m[2]; }
    });
    // Diagram labels ("Fold", "3 needle BO") are short lines that sit among other junk.
    const kinds = raw.map(l => junkKind(l, craft));
    const junk = kinds.map(Boolean);
    const labelish = l => l.length <= 20 && !/[.:;,]$/.test(l) && l.split(' ').length <= 3 && !parseHeader(l) && !isHeadingLine(l + ' X');
    for (let changed = true; changed;) {
      changed = false;
      raw.forEach((l, i) => {
        if (!junk[i] && labelish(l) && (junk[i - 1] || junk[i + 1])) { junk[i] = true; changed = true; }
      });
    }
    // Capitalised schematic labels ("BACK NECK", "SEAM", "RIGHT FRONT") look like headings, so only drop a
    // run of them when it sits among measurement lines: junk on both sides, or two or more after one.
    const capLabel = l => l.length <= 15 && /^[A-Z][A-Z ]*$/.test(l) && l.split(' ').length <= 2;
    for (let i = 0; i < raw.length; i++) {
      if (junk[i] || !capLabel(raw[i])) continue;
      let j = i;
      while (j + 1 < raw.length && !junk[j + 1] && capLabel(raw[j + 1])) j++;
      const table = k => k === 'measurements' || k === 'chart numbers';
      const before = table(kinds[i - 1]) || (junk[i - 1] && kinds.slice(Math.max(0, i - 3), i).some(table));
      const after = table(kinds[j + 1]);
      if ((before && after) || ((before || after) && j > i)) for (let k = i; k <= j; k++) junk[k] = true;
      i = j;
    }
    const terminal = l => /[.!?:]["”')\]]?$/.test(l);
    const lines = [], skipped = [...keyPrefixes];
    for (let i = 0; i < raw.length; i++) {
      let l = raw[i];
      if (junk[i]) { skipped.push(l); continue; }
      while (i + 1 < raw.length && !terminal(l) && !isHeadingLine(l)) {
        // Diagram labels can land mid-sentence ("fold your / PM / 3 needle BO / work with RS…"):
        // skip over them when the sentence clearly carries on after.
        let overJunk = false;
        if (junk[i + 1]) {
          let j = i + 1;
          while (j < raw.length && junk[j]) j++;
          if (j >= raw.length || !/^[a-z(]/.test(raw[j])) break;
          for (let k = i + 1; k < j; k++) skipped.push(raw[k]);
          i = j - 1;
          overJunk = true;   // the gap around a diagram label isn't a paragraph break
        }
        const next = raw[i + 1];
        if (bullet[i + 1] || cell0[i] || (para[i + 1] && !overJunk)) break;
        if (parseHeader(next) || (isHeadingLine(next) && !/^[A-Z]+\.?$/.test(next))) break;
        if ((INFO_START.test(next) && !/^Colou?rs?\s*:/.test(next)) || /^(?:Cast on|CO)\s+\d/.test(next)) break;   // ("Color: English Rose" carries on a yarn)
        if (/^by\s+[A-Z][\w'’.-]*(?:\s+[A-Z][\w'’.-]*){0,3}$/.test(next) && !/[,;]$/.test(l)) break;   // a title, then "by Hiroko Fukatsu"
        if (/^[A-Z][A-Za-z-]*(?:\s+[A-Za-z-]+){0,4}\s*:$/.test(next)) break;          // Standalone section label
        if (parseHeader(l) && /^[A-Z][a-z]/.test(next) && !/,$/.test(l)) break;       // row, then "Bind-off all sts…"
        const wrapped = l.length >= 50 || /[,;\-–(]$/.test(l) || (/^[a-z]/.test(next) && !junkKind(next, craft));
        if (!wrapped) break;
        l = /[a-z]-$/.test(l) ? l.slice(0, -1) + next : l + ' ' + next;
        i++;
      }
      // One line can hold several rows: "...k2. Row 2: ..."
      const parts = l.split(/(?<=[.)\]]\s*)(?=(?:rows?|rnds?|rounds?|r)\s*\d+[^:]{0,40}:)/i);
      lines.push(...parts.map(p => p.trim()).filter(Boolean));
    }
    return { lines, skipped };
  }

  function normFilter(s) {
    s = s.toLowerCase();
    if (/^ws|wrong/.test(s)) return 'WS';
    if (/^rs|right/.test(s)) return 'RS';
    if (/even/.test(s)) return 'even';
    if (/odd/.test(s)) return 'odd';
    return null;
  }

  function sideFrom(s) {
    if (!s) return null;
    if (/\b(ws|wrong\s+side)\b/i.test(s)) return 'WS';
    if (/\b(rs|right\s+side)\b/i.test(s)) return 'RS';
    return null;
  }

  function parseNums(head) {
    const nums = new Set();
    const re = /(\d+)\s*(?:-|–|—|to|through|thru)\s*(\d+)|(\d+)/g;
    let m;
    while ((m = re.exec(head))) {
      if (m[3]) nums.add(+m[3]);
      else for (let i = +m[1]; i <= +m[2]; i++) nums.add(i);
    }
    return [...nums].sort((a, b) => a - b);
  }

  function stripExpected(body) {
    const res = [
      /[\s,.;:]*[(\[]\s*=?\s*(\d+)\s*(?:sts?|stitches|sc|hdc|dc|tr|st)?(?:\s*(?:total|in\s+total|on\s+(?:the\s+)?needles?|rem(?:ain)?(?:ing)?))?\s*[)\]]\.?\s*$/i,
      /\s*[-–—:]\s*(\d+)\s*(?:sts?|stitches|sc|hdc|dc)?\s*(?:rem(?:ain)?(?:ing)?|total|on\s+(?:the\s+)?needles?)?\.?\s*$/i,
      /[\s,.;]+(\d+)\s*(?:sts?|stitches)\s*(?:rem(?:ain)?(?:ing)?|on\s+(?:the\s+)?needles?)\.?\s*$/i,
      /[.;]\s+(\d+)\s*(?:sts?|stitches)\.?\s*$/i,   // "Rep from * around. 88 sts."
    ];
    for (const re of res) {
      const m = body.match(re);
      if (m) return { body: body.slice(0, m.index).trim(), expected: +m[1] };
    }
    return { body: body.trim(), expected: null };
  }

  function parseHeader(line) {
    let m;
    // "43rd rnd: …", "1st rnd: Row 1: …" → "rnd 43: …", "rnd 1: …"
    m = line.match(/^(\d+)(?:st|nd|rd|th)\s+(rows?|rnds?|rounds?)\s*(\((?:rs|ws)\))?\s*:\s*(?:(?:rows?|rnds?|rounds?)\s*\1\s*:\s*)?/i);
    if (m) line = `${m[2]} ${m[1]}${m[3] ? ' ' + m[3] : ''}: ${line.slice(m[0].length)}`;
    m = line.match(/^(?:(?:on\s+)?(?:all|every)\s+(?:following\s+)?)?(rs|ws|right[- ]side|wrong[- ]side|even(?:[- ]numbered)?|odd(?:[- ]numbered)?)\s+(rows?|rnds?|rounds?)\s*(\([^)]*\))?\s*[:\-–—]\s*(.*)$/i);
    if (m) return { kind: 'default', filter: normFilter(m[1]), side: sideFrom(m[3]) || (/^(rs|ws|right|wrong)/i.test(m[1]) ? normFilter(m[1]) : null), round: /^r(?:n|ou)/i.test(m[2]), body: m[4] };

    m = line.match(/^(next|foll(?:owing)?|dec(?:rease)?|inc(?:rease)?|set-?\s?up)\s+(?:(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+)?(rows?|rnds?|rounds?)\s*((?:\([^)]*\)\s*){0,3})\s*[:.\-–—]\s*(.*)$/i);
    if (m) {
      const parens = m[4] || '';
      const setup = /^set/i.test(m[1]);
      const flat = /back\s+and\s+forth|\bflat\b/i.test(parens), round = /\bin\s+(?:the\s+)?(?:round|rnd)s?\b/i.test(parens);
      return { kind: 'next', count: toNum(m[2]) || 1, round: round ? true : flat ? false : /^r(?:n|ou)/i.test(m[3]), side: sideFrom(parens), body: m[5],
        label: setup ? 'Set-up' : undefined, note: (parens.match(/\(([^)]*\b(?:begin|start|now|change|switch)\b[^)]*)\)/i) || [])[1] || null };
    }
    // "BIND OFF (WS): …" / "CAST OFF: …" written as its own row
    m = line.match(/^(bind\s+off|cast\s+off|bo)\s*(\((?:rs|ws|right\s+side|wrong\s+side)\))?\s*:\s*(.{6,})$/i);
    if (m) return { kind: 'next', count: 1, round: null, side: sideFrom(m[2] || ''), body: m[3], label: 'Bind off' };

    // "Knit 6 rows." / "Work 4 rows even." / "Purl 1 rnd."
    m = line.match(/^(knit|purl|work)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(?:more\s+)?(rows?|rnds?|rounds?)(\s+(?:even|in\s+(?:patt(?:ern)?|rib(?:bing)?)(?:\s+as\s+(?:established|set))?|as\s+established))?\s*(?:\(([^)]*)\))?\s*\.?\s*(.*)$/i);
    if (m) {
      const verb = m[1].toLowerCase();
      const body = verb === 'work' ? 'work as established' : verb;
      return { kind: 'next', count: toNum(m[2]), round: /^r(?:n|ou)/i.test(m[3]), side: sideFrom(m[5]), body, after: m[6] || null, label: 'Plain' };
    }

    let prefix = null;
    const pm = line.match(/^(set[- ]?up|foundation|prep(?:aration)?)\s+(?=(?:rows?|rnds?|rounds?)\s*\d)/i);
    if (pm) { prefix = /^f/i.test(pm[1]) ? 'Foundation' : /^p/i.test(pm[1]) ? 'Prep' : 'Set-up'; line = line.slice(pm[0].length); }
    // Bare row numbers also occur in size lists. Only infer a row
    // when the colon is followed by a stitch instruction.
    if (/^\d+\s*:\s*(?:k|p|knit|purl|sc|dc|hdc|tr|ch|sl|yo)(?=\d|\b)/i.test(line)) line = 'Row ' + line;
    line = line.replace(/^r\.\s*(?=\d)/i, 'R');
    m = line.match(/^(rows?|rnds?|rounds?|r)\s*(\d[^:]*?)\s*:\s*(.*)$/i);
    if (!m) m = line.match(/^(rows?|rnds?|rounds?)\s*(\d+(?:\s*[-–—]\s*\d+)?\s*(?:\((?:rs|ws)\))?)\s*[.\-–—]\s+(.*)$/i);
    if (!m) return null;
    let head = m[2];
    let body = m[3];
    const round = /^r(?:n|ou)/i.test(m[1]);
    let side = null;
    const sp = head.match(/\((rs|ws|right\s+side|wrong\s+side)\)/i);
    if (sp) { side = sideFrom(sp[1]); head = head.replace(sp[0], ' '); }
    const bs = body.match(/^\s*\((rs|ws|right\s+side|wrong\s+side)\)\s*:?\s*/i);
    if (bs) { side = side || sideFrom(bs[1]); body = body.slice(bs[0].length); }

    let alsoDefault = null;
    const ad = head.match(/\s*(?:and|&)\s+(?:all|every)\s+(?:following\s+|other\s+)?(rs|ws|even|odd|wrong\s+side|right\s+side)(?:[- ]numbered)?\s*(?:rows?|rnds?|rounds?)?/i);
    if (ad) { alsoDefault = normFilter(ad[1]); head = head.replace(ad[0], ' '); }

    let rangeFilter = null;
    const rf = head.match(/\(?\s*(?:all\s+)?(even|odd|ws|rs)(?:[- ]numbered)?\s*(?:rows?|rnds?)?\s*(?:only)?\s*\)?/i);
    if (rf) { rangeFilter = normFilter(rf[1]); head = head.replace(rf[0], ' '); }

    if (!/\d/.test(head) || /[a-z]{3,}/i.test(head.replace(/\b(and|to|through|thru)\b/gi, ''))) return null;
    const nums = parseNums(head);
    if (!nums.length) return null;
    return { kind: 'row', nums, side, round, body, alsoDefault, rangeFilter, prefix };
  }

  function parseRepeatLine(line) {
    const m = line.match(new RegExp(
      '^(?:then\\s+)?(rep(?:eat)?|work)\\s+(?:(?:the\\s+)?(?:last|these|previous|prev\\.?)\\s+' + NUMW +
      '\\s+(?:rows?|rnds?|rounds?)|(?:rows?|rnds?|rounds?)\\s+(\\d+)\\s*(?:(?:-|–|—|to|through|thru|and|&)\\s*(\\d+))?)\\s*(.*)$', 'i'));
    if (!m) return null;
    const verb = /^rep/i.test(m[1]) ? 'rep' : 'work';
    const last = toNum(m[2]);
    const a = m[3] ? +m[3] : null;
    const b = m[4] ? +m[4] : a;
    const restOrig = m[5].trim().replace(/^[,;:]\s*/, '').replace(/\.$/, '');
    let rest = restOrig.toLowerCase()
      .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, w => WORDNUM[w]);
    let spec = null, mm;
    if ((mm = rest.match(/^(?:for\s+)?(?:a\s+total\s+of\s+)?(\d+)\s*times\s*(?:in\s+all|total|in\s+total)|^(?:for\s+)?a\s+total\s+of\s+(\d+)\s*times/)))
      spec = { mode: 'total', n: +(mm[1] || mm[2]) };
    else if ((mm = rest.match(/^(\d+)\s*(?:more\s+times|times\s+more)|^(once|twice|thrice)\s+more/)))
      spec = { mode: 'more', n: mm[1] ? +mm[1] : WORDNUM[mm[2]] };
    else if ((mm = rest.match(/^(\d+)\s*times|^(once|twice|thrice)$/)))
      spec = verb === 'work' ? { mode: 'total', n: mm[1] ? +mm[1] : WORDNUM[mm[2]] }
                             : { mode: 'more', n: mm[1] ? +mm[1] : WORDNUM[mm[2]], ambiguous: true };
    else if (!rest) spec = verb === 'rep' ? { mode: 'more', n: 1 } : { mode: 'total', n: 1 };
    else spec = { mode: 'until', text: restOrig };
    return { last, a, b, spec, raw: line };
  }

  function parseCastOn(line, craft) {
    let m;
    if ((m = line.match(/\bpick(?:ed)?\s*up\s+(?:and\s+knit\s+|&\s*k\s+)?(\d+)\s*(?:sts|stitches)?/i)))
      return { n: +m[1], pickup: true };
    if ((m = line.match(/^(?:.*?\b)?(?:co|cast\s+on|caston)\s+(\d+)\s*(?:sts?|stitches)?/i)) && !/^(?:rows?|rnds?)\s*\d/i.test(line))
      return { n: +m[1] };
    // "cast on US 4 (3.5mm) 87 stitches": the needle comes first
    if ((m = line.match(/^(?:.*?\b)?(?:co|cast\s+on)\s+((?:[^.:]|\.(?=\d)){1,30}?)\s(\d+)\s*(?:sts|stitches)\b/i)) && !/^(?:rows?|rnds?)\s*\d/i.test(line)
        && /\b(?:us|mm|needles?|size)\b|\d\s*mm/i.test(m[1]))
      return { n: +m[2] };
    if ((m = line.match(/^(?:foundation(?:\s+(?:ch|chain|row))?\s*:?\s*)?(?:ch|chain)\s+(\d+)\s*\.?\s*(?:\(.*\))?\.?$/i)))
      return { n: +m[1], foundation: true };
    if (/^(?:make|start\s+with|begin\s+with|form|with\s+[^,]+,\s*make)\s+(?:a\s+)?(?:magic|adjustable)\s+(?:ring|loop)\.?$/i.test(line))
      return { n: 0, ring: true };
    return null;
  }

  function detectCraft(text) {
    const t = text.toLowerCase();
    const cro = (t.match(/\b(sc|hdc|dc|ch|sl st|inc|dec|magic ring|single crochet|double crochet|ch-sp|sc2tog|htr|treble)\b/g) || []).length;
    const knit = (t.match(/\b(k\d*|p\d*|k2tog|ssk|yo|purl|knit|kfb|m1[lrp]?|wyif|wyib|cast on|co)\b/g) || []).length;
    return cro > knit ? 'crochet' : 'knit';
  }

  function detectTerms(text) {
    const t = text.toLowerCase();
    if (/\b(htr|ss|miss|tension)\b/.test(t) && !/\b(sc|hdc)\b/.test(t)) return 'uk';
    if (/\buk\s+terms\b/.test(t)) return 'uk';
    return 'us';
  }

  // "specified chart pattern" in a row template = drop the chart row in here.
  const PLACEHOLDER_RE = /\b(?:the\s+)?specified\s+(?:chart|stitch)(?:\s+(?:pattern|patt))?\b|\b(?:the\s+)?(?:chart|stitch)\s+pattern\s+as\s+specified\b/i;

  /** "work Chart A until you have completed 11 vertical repeats" */
  function parseDirective(line) {
    const m = line.match(/\bwork\s+(?:(?:rows?|rnds?)\s+(\d+)\s*(?:-|–|—|to|through)\s*(\d+)\s+of\s+)?(?:the\s+)?(chart\s+[a-z0-9]+|[a-z][a-z ]{0,24}?\s(?:pattern|patt|stitch))\b([^.]*)/i);
    if (!m) return null;
    const name = m[3].trim().toLowerCase();
    if (/^(?:in|even|as|from|the)\b/.test(name)) return null;
    const tail = m[4];
    let times = null, rows = null, mm;
    if ((mm = tail.match(/(\d+)\s+(?:(?:vertical|full|pattern|patt|more|complete)\s+)*(?:repeats?|reps?|times)/i))) times = +mm[1];
    else if ((mm = tail.match(/(?:for|a\s+total\s+of)\s+(\d+)\s+(?:rows?|rnds?|rounds?)/i))) rows = +mm[1];
    else if (/\bonce\b/i.test(tail)) times = 1;
    else if (/\btwice\b/i.test(tail)) times = 2;
    const tm = line.match(/\busing\s+(?:the\s+)?([A-Za-z][A-Za-z0-9 ]+?)\s*(?:\(|,|$)/);
    return {
      name, a: m[1] ? +m[1] : null, b: m[2] ? +m[2] : null, times, rows,
      template: tm ? tm[1].trim().toLowerCase() : null,
      until: times == null && rows == null ? (tail.match(/\buntil\b.*$/i) || [null])[0] : null,
      raw: line,
    };
  }

  /** "LEFT SLEEVE: Carefully unravel…, BO 47 sts, PM, k to end." — a written-out step with stitches in it. */
  function parseStep(line, craft) {
    const m = line.match(/^([A-Z][A-Za-z0-9 '&\/-]{1,40}?)\s*:\s*(?=[A-Za-z(\[])(.{10,})$/);
    if (!m || parseHeader(line) || /^(?:note|notes|tip|gauge|tension|materials|size|sizes|yarn|needles?)\b/i.test(m[1])) return null;
    const ops = parseInstruction(m[2], craft, 'us');
    const stitchy = ops.filter(o => o.type === 'st' || o.type === 'group' || o.type === 'estab').length;
    const checks = ops.filter(o => o.type === 'ncheck').length;
    if (stitchy < 2 && !(stitchy >= 1 && checks >= 1) && !(stitchy >= 1 && /^(?:step|part|stage)\b/i.test(m[1]))) return null;
    const label = m[1].trim();
    return { label: label === label.toUpperCase() ? label[0] + label.slice(1).toLowerCase() : label, body: m[2] };
  }

  function parseCheck(line) {
    const m = line.match(/\b(?:you\s+(?:should\s+)?(?:now\s+)?have|there\s+(?:are|should\s+be)|this\s+gives|leaving)\s+(\d+)\s+(?:sts|stitches)\b(?!\s+(?:left\s+)?(?:before|after|between|on\s+(?:the\s+)?(?:spare|right|left)))/i);
    if (m) return +m[1];
    // "…inc 9 sts evenly across last rnd = 96 sts."
    const eq = line.match(/(?:^|[^\d\s(])\s*=\s*(\d+)\s*(?:sts|stitches)\.?$/i);
    return eq ? +eq[1] : null;
  }

  function sectionKey(name) {
    return (name || '').replace(/\([^)]*\)/g, '').replace(/[:.]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  /** Lines → ordered program of rows, notes, repeats. */
  function buildProgram(lines, craft) {
    // Pass 1: classify lines into sections. A heading starts a section; so does
    // row numbering starting over.
    const sections = [];
    let sec = null;
    const newSection = (name) => {
      sec = { name, key: sectionKey(name), items: [], table: {}, defaults: [], maxNum: 0, firstNum: null, prev: sec };
      sections.push(sec);
    };
    newSection(null);
    const directives = [];

    for (let li = 0; li < lines.length; li++) {
      let line = lines[li];
      // "LEFT SLEEVE:" alone on a line, with its instructions on the next one.
      if (/^[A-Z][A-Za-z0-9 '&\/-]{1,40}:$/.test(line) && li + 1 < lines.length && !parseHeader(lines[li + 1])
          && parseStep(line + ' ' + lines[li + 1], craft)) {
        line = line + ' ' + lines[++li];
      }
      // "Knit rnds 1 to 42 (A1, A2) … Work A1 over the next 46 stitches, work A2 over the next 50 stitches"
      const cr = line.match(/^(?:and\s+)?(?:knit|work)\s+(rows?|rnds?|rounds?)\s+(\d+)\s*(?:-|–|—|to|through)\s*(\d+)\s*\(\s*([A-Z]\d{0,2}(?:\s*(?:,|and|&|or)\s*[A-Z]\d{0,2})*)\b/i);
      if (cr) {
        const names = [...new Set(cr[4].split(/\s*(?:,|and|&|or)\s*/).map(n => n.toUpperCase()))];
        const span = n => (line.match(new RegExp(`\\bwork\\s+(?:chart\\s+)?${n}\\s+over\\s+(?:the\\s+)?(?:next\\s+|first\\s+)?(\\d+)\\s+(?:sts|stitches)`, 'i')) || [])[1];
        sec.items.push({ type: 'chartRounds', a: +cr[2], b: +cr[3], round: /^r(?:n|ou)/i.test(cr[1]), raw: line,
          charts: names.slice(0, /\bor\b/i.test(cr[4]) ? 1 : names.length).map(n => ({ name: n, span: span(n) ? +span(n) : null })) });
        continue;
      }
      // "Work 2x1 ribbing for 7 rnds or near 1.2” (3 cm), inc 9 sts evenly across last rnd = 96 sts."
      const rib = line.match(/^work\s+(?:in\s+)?(?:\d+\s*[x\/]\s*\d+\s+)?rib(?:bing)?\s+(?:for\s+)?(\d+)\s+(rows?|rnds?|rounds?)\b(.*)$/i);
      const ribFrom = rib && sec.maxNum && sec.table[sec.maxNum];
      if (ribFrom && /rib|\bk\d*\b.*\bp\d*\b|\bp\d*\b.*\bk\d*\b/i.test(ribFrom.body)) {
        const total = +rib[1], word = /^r(?:n|ou)/i.test(rib[2]) ? 'Rnd' : 'Row';
        const from = sec.maxNum + 1, to = total > sec.maxNum ? total : sec.maxNum + total;
        const adj = rib[3].match(/\b(inc(?:rease)?|dec(?:rease)?)\s+(\d+)\s*(?:sts|stitches)?\b[^,;]*?\bevenly\b[^,;]*?\b(?:last|final)\s+(?:rnd|row|round)/i);
        const base = ribFrom.body.replace(/[.\s]+$/, '');
        for (let n = from; n <= to; n++) {
          const def = { ...ribFrom, copy: undefined, raw: line };
          if (adj && n === to) {
            const k = +adj[2], inc = /^i/i.test(adj[1]);
            def.body = base;
            def.remark = `${inc ? 'increase' : 'decrease'} ${k} sts evenly across this ${word.toLowerCase()}${inc && /yarn\s+over|\byo\b/i.test(rib[3]) ? ', with yarn overs' : ''}`;
            def.adjust = inc ? k : -k;
          }
          sec.table[n] = def;
          sec.items.push({ type: 'rowdef', nums: [n], def });
        }
        sec.maxNum = to;
        if (total > from - 1) sec.items.push({ type: 'assume', text: `"${line.replace(/\s+/g, ' ').slice(0, 60)}…": I read this as ${total} ${word.toLowerCase()}s of ribbing in all, counting ${word} ${from - 1}.` });
        const check = parseCheck(line);
        if (check != null) sec.items.push({ type: 'check', n: check, text: line, adds: 0 });
        continue;
      }
      const rep = parseRepeatLine(line);
      if (rep) { sec.items.push({ type: 'repeat', ...rep }); continue; }
      const h = parseHeader(line);
      if (h && h.kind === 'default') {
        sec.defaults.push({ filter: h.filter, side: h.side, body: h.body, round: h.round, raw: line });
        continue;
      }
      if (h && h.kind === 'next') { sec.items.push({ type: 'next', ...h, raw: line }); continue; }
      if (h && h.kind === 'row') {
        // A duplicate directly after a one-row gap may fill that gap. Report the assumption.
        const n0 = h.nums[0], prevItem = sec.items[sec.items.length - 1];
        if (h.nums.length === 1 && sec.table[n0] && n0 === sec.maxNum && !sec.table[n0 - 1] && sec.table[n0 - 2]
            && prevItem && prevItem.type === 'rowdef' && prevItem.nums.length === 1 && prevItem.nums[0] === n0) {
          const word = h.round ? 'Round' : 'Row';
          prevItem.nums = [n0 - 1];
          sec.table[n0 - 1] = prevItem.def;
          delete sec.table[n0];
          sec.items.push({ type: 'assume', text: `The pattern has two ${word} ${n0}s and no ${word} ${n0 - 1}, so I read the first ${word} ${n0} as ${word} ${n0 - 1}.` });
        }
        if (sec.table[h.nums[0]] && h.nums[0] <= sec.maxNum) newSection(null);
        const nums = h.nums;
        const def = { body: h.body, side: h.side, round: h.round, prefix: h.prefix, raw: line };
        const copy = h.body.match(/^(?:rep(?:eat)?|work(?:\s+as)?|same\s+as|as)\s+(?:for\s+)?(?:rows?|rnds?|rounds?)\s+(\d+)(?:\s*(?:-|–|—|to|through|thru|and|&)\s*(\d+))?\.?\s*$/i);
        if (copy) def.copy = { a: +copy[1], b: copy[2] ? +copy[2] : +copy[1], start: nums[0] };
        if (h.rangeFilter) def.rangeFilter = h.rangeFilter;
        for (const n of nums) sec.table[n] = def;
        if (h.alsoDefault) sec.defaults.push({ filter: h.alsoDefault, body: h.body, round: h.round, raw: line });
        if (sec.firstNum == null) sec.firstNum = nums[0];
        sec.maxNum = Math.max(sec.maxNum, nums[nums.length - 1]);
        sec.items.push({ type: 'rowdef', nums, def });
        continue;
      }
      const step = parseStep(line, craft);
      if (step) { sec.items.push({ type: 'step', ...step, raw: line }); continue; }
      const co = parseCastOn(line, craft);
      if (co) { sec.items.push({ type: 'castOn', ...co, raw: line }); continue; }
      if (isHeadingLine(line) || (line.length < 40 && /:$/.test(line))) {
        newSection(line.replace(/:$/, ''));
        sec.items.push({ type: 'heading', text: line.replace(/\s*:$/, '') });
        continue;
      }
      const dir = parseDirective(line);
      if (dir) {
        const it = { type: 'directive', ...dir }; directives.push(it); sec.items.push(it);
        if (/\bremove\s+(?:all\s+)?(?:the\s+)?markers?\b/i.test(line)) sec.items.push({ type: 'clearMarkers' });
        continue;
      }
      let check = parseCheck(line);
      // A table's "St count: 112 total sts" is a check too, but only where there are rows to count;
      // in a section of directions ("inc every 3 rnds") I can't count, so it would only cry wolf.
      const sc = line.match(/^(?:st(?:itch)?\s+count|total\s+(?:sts|stitches))(?:\s+total)?\s*:?\s*(\d+)\s*(?:total\s+)?(?:sts|stitches)\.?$/i);
      if (check == null && sc && sec.items.some(x => x.type === 'rowdef' || x.type === 'next' || x.type === 'repeat')) check = +sc[1];
      sec.items.push({ type: 'note', text: line });
      if (/\bremove\s+(?:all\s+)?(?:the\s+)?markers?\b/i.test(line)) sec.items.push({ type: 'clearMarkers' });
      // "…inc 9 sts evenly across last rnd = 96 sts": the count is after those increases.
      const adj = line.match(/\b(inc(?:rease)?|dec(?:rease)?)\s+(\d+)\s*(?:sts|stitches)\b/i);
      if (check != null) sec.items.push({ type: 'check', n: check, text: line, adds: adj ? (/^i/i.test(adj[1]) ? 1 : -1) * +adj[2] : 0 });
    }

    // Which sections are definitions (charts, stitch patterns, row templates)
    // rather than things to work in place?
    const findSection = key => key && sections.find(s => s.key && (s.key === key || s.key.startsWith(key + ' ') || s.key.startsWith(key)));
    for (const s of sections) {
      s.isTemplate = [...Object.values(s.table), ...s.defaults].some(d => PLACEHOLDER_RE.test(d.body));
    }
    for (const d of directives) {
      d.chartSec = findSection(d.name);
      d.tmplSec = (d.template && findSection(d.template)) || sections.find(s => s.isTemplate) || null;
      if (d.chartSec) d.chartSec.isDefinition = true;
      if (d.tmplSec) d.tmplSec.isDefinition = true;
    }
    sections.forEach(s => { if (s.isTemplate) s.isDefinition = true; });
    // "work Chart A to marker" inside a row: Chart A is a reference too, not rows to work in place.
    const bodies = sections.flatMap(s => [...Object.values(s.table), ...s.defaults].map(d => d.body)
      .concat(s.items.filter(it => it.type === 'next').map(it => it.body)));
    for (const b of bodies) for (const m of b.matchAll(/(?<!\bof\s)\bchart\s+([a-z])\b/gi)) {
      const cs = sections.find(s => s.key === 'chart ' + m[1].toLowerCase());
      if (cs && !Object.values(cs.table).some(d => d.body === b)) cs.isDefinition = true;
    }

    const makeLookup = (s) => {
      const lookup = (n, seen = new Set()) => {
        let d = s.table[n];
        if (d && d.rangeFilter && !matchesFilter(d.rangeFilter, n, s)) d = null;
        if (d && d.copy) {
          if (seen.has(n)) return null;
          seen.add(n);
          const span = d.copy.b - d.copy.a + 1;
          const ref = d.copy.a + ((n - d.copy.start) % span + span) % span;
          const base = lookup(ref, seen);
          return base ? { ...base, side: d.side || base.side, copiedFrom: ref } : null;
        }
        if (d) return d;
        const df = s.defaults.find(x => matchesFilter(x.filter, n, s));
        if (df) return { body: df.body, side: df.side, round: df.round, raw: df.raw, fromDefault: true };
        // A section that continues numbering from an earlier one inherits its rules.
        if (s.prev && s.firstNum != null && s.firstNum > 1 && !s.defaults.length) {
          const pd = s.prev.defaults.find(x => matchesFilter(x.filter, n, s.prev));
          if (pd) return { body: pd.body, side: pd.side, round: pd.round, raw: pd.raw, fromDefault: true };
        }
        return null;
      };
      return lookup;
    };

    // Pass 2: generate the ordered list of rows to work.
    const program = [];
    for (const s of sections) {
      if (s.isDefinition && /from the chart editor/i.test(s.name || '')) continue;
      if (s.isDefinition) {
        s.items.filter(it => it.type === 'heading' || it.type === 'note').forEach(it => program.push(it));
        const used = directives.some(d => d.chartSec === s || d.tmplSec === s);
        program.push({ type: 'note', text: used
          ? 'This part of the pattern is used by the instructions above, so its rows are already written out there.'
          : 'This looks like a pattern to use elsewhere, so its rows aren\'t written out here on their own.', reference: true });
        continue;
      }
      let last = 0;
      const lookup = makeLookup(s);
      const emit = (n, repeat) => {
        const d = lookup(n);
        if (!d) { program.push({ type: 'missing', num: n }); return; }
        // A round inside a chart's range that the pattern also writes out: the chart gives its colors.
        const cc = (s.colorCharts || []).find(c => n >= c.a && n <= c.b);
        const remark = cc ? `colors from Chart ${cc.name} ${d.round ? 'rnd' : 'row'} ${n}` : d.remark;
        program.push({ type: 'row', num: n, body: d.body, side: d.side || null, round: d.round, prefix: d.prefix, copiedFrom: d.copiedFrom, repeat, adjust: d.adjust, remark });
      };
      const fillTo = (n) => {
        if (last > 0 && n - 1 > last) {
          const gap = [];
          for (let i = last + 1; i < n; i++) gap.push(i);
          if (gap.every(i => lookup(i))) gap.forEach(i => emit(i));
          else program.push({ type: 'missing', num: gap[0], to: gap[gap.length - 1] });
        }
      };
      for (const it of s.items) {
        if (it.type === 'rowdef') {
          for (const n of it.nums) {
            if (it.def.rangeFilter && !matchesFilter(it.def.rangeFilter, n, s)) continue;
            if (n <= last) continue;
            fillTo(n);
            emit(n);
            last = n;
          }
        } else if (it.type === 'repeat') {
          let a = it.a, b = it.b;
          if (it.last) { b = last; a = last - it.last + 1; }
          if (a == null || a < 1) { program.push({ type: 'note', text: it.raw }); continue; }
          if (b > last) { for (let i = last + 1; i <= b; i++) emit(i); last = b; }
          const sp = it.spec;
          if (sp.mode === 'until') {
            program.push({ type: 'until', a, b, text: sp.text, raw: it.raw, round: lookup(a)?.round });
            continue;
          }
          const extra = sp.mode === 'more' ? sp.n : sp.n - 1;
          const total = extra + 1;
          if (sp.ambiguous) program.push({ type: 'assume', text: `"${it.raw.trim()}": I read this as ${sp.n} more time${sp.n === 1 ? '' : 's'} after the first (${total} times in all). If your pattern means ${sp.n} times in all, there should be ${sp.n - 1 > 0 ? sp.n - 1 : 'no'} extra repeat${sp.n - 1 === 1 ? '' : 's'}.` });
          for (let k = 0; k < extra; k++)
            for (let i = a; i <= b; i++) emit(i, { a, b, iter: k + 2, total });
        } else if (it.type === 'next') {
          if (it.note) program.push({ type: 'note', text: it.note.replace(/^./, c => c.toUpperCase()) + '.' });
          for (let k = 0; k < it.count; k++)
            program.push({ type: 'row', num: null, label: it.label === 'Set-up' ? (it.round ? 'Set-up rnd' : 'Set-up row') : it.label === 'Bind off' ? 'Bind off' : 'Next', body: it.body, side: k === 0 ? it.side : null, round: it.round,
              of: it.count > 1 ? { i: k + 1, n: it.count } : null });
          if (it.after) program.push({ type: 'note', text: it.after });
        } else if (it.type === 'chartRounds') {
          program.push({ type: 'note', text: it.raw, directive: true });
          // Rounds the pattern writes out itself (the decreases) only take their colors from the chart.
          const written = s.items.some(x => x.type === 'rowdef' && x.nums.some(n => n >= it.a && n <= it.b));
          if (written) { (s.colorCharts || (s.colorCharts = [])).push({ a: it.a, b: it.b, name: it.charts[0].name }); continue; }
          const total = it.charts.length;
          for (let r = it.a; r <= it.b; r++) {
            const body = it.charts.map((c, i) => `§chart[${c.name.toLowerCase()};${r};${c.span ? 'c' + c.span : i === total - 1 ? 'e' : ''};]`).join(', ');
            program.push({ type: 'row', num: r, body, side: null, round: it.round });
          }
          last = Math.max(last, it.b);
        } else if (it.type === 'directive') {
          expandDirective(it, program, makeLookup);
        } else if (it.type === 'step') {
          program.push({ type: 'row', num: null, label: it.label, body: it.body, step: true });
        } else {
          program.push(it);
        }
      }
    }
    // Charts written out in the text, and how many rows each has.
    program.charts = {};
    for (const s of sections) {
      const cm = (s.key || '').match(/^chart\s+([a-z]\d{0,2})$/);
      if (!cm || !s.maxNum) continue;
      const lk = makeLookup(s);
      program.charts[cm[1].toUpperCase()] = { height: lk(s.maxNum + 1) ? s.maxNum + 1 : s.maxNum, row: n => lk(n)?.body || null };
    }
    program.templates = sections.filter(s => s.isTemplate && s.key).map(s => ({ key: s.key, lookup: makeLookup(s) }));
    return program;
  }

  /** Write out "work Chart A N times", wrapping each chart row in its row template. */
  function expandDirective(d, program, makeLookup) {
    program.push({ type: 'note', text: d.raw, directive: true });
    if (!d.chartSec) {
      program.push({ type: 'warnNote', text: `I couldn't find "${d.name}" in the pattern, so I couldn't write these rows out.` });
      return;
    }
    const chart = makeLookup(d.chartSec);
    const tmpl = d.tmplSec ? makeLookup(d.tmplSec) : null;
    let a = d.a || 1, b = d.b;
    if (b == null) {
      b = d.chartSec.maxNum;
      if (chart(b + 1)) b += 1;          // e.g. "Row 7" is the last written row but "all even rows" covers Row 8
    }
    const height = b - a + 1;
    let reps = d.times || (d.rows ? Math.ceil(d.rows / height) : 1);
    const label = d.chartSec.name ? d.chartSec.name.replace(/\([^)]*\)/g, '').trim() : 'Pattern';
    const pretty = label.toUpperCase() === label ? label.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : label;
    let emitted = 0;
    for (let k = 1; k <= reps; k++) {
      for (let r = a; r <= b; r++) {
        if (d.rows && emitted >= d.rows) break;
        const c = chart(r);
        if (!c) { program.push({ type: 'missing', num: r }); continue; }
        const t = tmpl ? tmpl(r) : null;
        const row = { type: 'row', num: null, label: `${pretty} row ${r}`, round: (t || c).round, repeat: { iter: k, total: reps, label: pretty } };
        const cm = d.name.match(/^chart\s+([a-z])$/);
        if (cm) row.chartAt = { chart: cm[1].toUpperCase(), row: r };
        if (t && PLACEHOLDER_RE.test(t.body)) {
          row.body = t.body.replace(PLACEHOLDER_RE, ' §sub ');
          row.sub = c.body;
          row.side = t.side || c.side || null;
        } else {
          row.body = c.body;
          row.side = c.side || null;
        }
        program.push(row);
        emitted++;
      }
    }
    if (d.until) program.push({ type: 'note', text: `Keep repeating these ${height} rows ${d.until.replace(/\.$/, '')}.` });
  }

  function matchesFilter(filter, n, sec) {
    if (filter === 'even') return n % 2 === 0;
    if (filter === 'odd') return n % 2 === 1;
    // RS/WS: decided by parity from Row 1's side (resolved later); assume Row 1 = RS unless marked.
    const r1 = sec.table[1]?.side || sec.firstSide || 'RS';
    const side = n % 2 === 1 ? r1 : (r1 === 'RS' ? 'WS' : 'RS');
    return side === filter;
  }

  // ───────────────────────── simulation ─────────────────────────

  const FLIP = { k: 'p', p: 'k', ktbl: 'ptbl', ptbl: 'ktbl', '?': '?', x: 'x', M: 'M' };
  const MARK = 'M';   // a stitch marker sitting between stitches

  function countSts(arr) { return arr ? arr.filter(f => f !== MARK).length : null; }

  function staticConsumption(items, craft) {
    let total = 0;
    for (const it of items) {
      const c = itemConsumption(it, craft);
      if (c == null) return null;
      total += c;
    }
    return total;
  }

  function itemConsumption(it, craft) {
    if (it.type === 'unknown' || it.type === 'sub' || it.type === 'chartref') return null;
    if (it.type === 'remark' || it.type === 'ncheck') return 0;
    if (it.type === 'st' && (it.id === 'bo3n' || it.id === 'kspare')) return null;
    if (it.type === 'st' && it.id === 'bo' && !it.fill) return it.n + 1;
    if (it.type === 'estab') return it.fill ? null : it.n;
    if (it.type === 'group') {
      if (it.cluster) return clusterConsumption(it.cluster);
      if (it.rep.mode !== 'times') return null;
      const inner = staticConsumption(it.items, craft);
      return inner == null ? null : inner * it.rep.n;
    }
    if (it.fill) return null;
    if (craft === 'crochet') return crochetCost(it).consume;
    if (it.id === 'cable') return it.cable.n;
    const d = KNIT[it.id];
    return d ? d.consumes * (it.n == null ? 1 : it.n) : null;
  }

  function clusterConsumption(loc) {
    if (loc.kind === 'same' || loc.kind === 'ring') return 0;
    if (loc.kind === 'sp') return loc.size || 1;
    return loc.n;
  }

  function crochetCost(op) {
    switch (op.id) {
      case 'turn': case 'fo': case 'join': case 'ring': return { consume: 0, produce: 0 };
      case 'ch':
        if (op.turning) return { consume: 0, produce: 0 };
        if (op.countsAs) return { consume: 1, produce: 1 };
        return { consume: 0, produce: op.n };
      case 'sk': return { consume: op.n, produce: 0 };
      case 'inc': return { consume: op.n, produce: op.n * 2 };
      case 'dec': case 'sc2tog': case 'hdc2tog': case 'dc2tog': return { consume: op.n * 2, produce: op.n };
      case 'dc3tog': return { consume: op.n * 3, produce: op.n };
      default: {
        const loc = op.loc;
        const per = op.per || 1;
        if (loc.kind === 'next') return { consume: loc.n, produce: loc.n * per };
        if (loc.kind === 'fromHook') return { consume: loc.n, produce: per };
        if (loc.kind === 'sp') return { consume: loc.size || 1, produce: per };
        return { consume: 0, produce: per };
      }
    }
  }

  const smLeaf = () => ({ kind: 'leaf', craft: 'knit', id: 'sm', n: 1, mods: [], implicit: true });

  /** A marker sitting right in front of the next stitch gets slipped (patterns rarely say so). */
  function passMarkers(ctx, out) {
    while (ctx.queue && ctx.queue[0] === MARK && !ctx.noConsume) {
      ctx.queue.shift();
      ctx.produced.push(MARK);
      out.push(smLeaf());
    }
  }

  /** Run one row (or one pass through a repeat). */
  function runRow(items, ctx) {
    const out = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const explicitMarker = it.type === 'st' && (it.id === 'sm' || it.id === 'rm');
      if (!explicitMarker && !(it.type === 'st' && KNIT[it.id]?.zero) && it.type !== 'remark' && it.type !== 'ncheck') passMarkers(ctx, out);
      const pending = ctx.rhPending;
      if (it.type === 'sub') out.push(runSub(ctx, staticConsumption(items.slice(i + 1), ctx.craft)));
      else out.push(runItem(it, ctx));
      if (pending && !(it.type === 'ncheck' || it.type === 'remark')) ctx.rhPending = false;
      // "(= 1 st remains on right hand needle)" already says it; don't repeat it on the bind off.
      if (it.type === 'ncheck' && it.where === 'rh' && out.length > 1) out[out.length - 2].rhNoted = true;
    }
    return out;
  }

  /** Stitches left on the needle (markers aren't stitches). */
  function avail(ctx) { return ctx.queue ? countSts(ctx.queue) : null; }

  /** Stitches available for a fill: to the end, or to the next marker. */
  function fillAvail(ctx, fill) {
    if (!ctx.queue) return null;
    if (fill && fill.marker) {
      const at = fill.lastMarker ? ctx.queue.lastIndexOf(MARK) : ctx.queue.indexOf(MARK);
      if (at < 0) {
        ctx.missingMarker = true;
        ctx.warnings.push('This row works up to a marker, but I don\'t have a marker there. Did the pattern place one earlier?');
        return countSts(ctx.queue) - fill.last;
      }
      return countSts(ctx.queue.slice(0, at)) - fill.last;
    }
    return countSts(ctx.queue) - (fill ? fill.last : 0);
  }

  function take(ctx, n) {
    if (!ctx.queue) return Array(n).fill('?');
    const got = [];
    while (got.length < n && ctx.queue.length) {
      const f = ctx.queue.shift();
      if (f === MARK) { ctx.produced.push(MARK); continue; }
      got.push(f);
    }
    if (got.length < n) {
      ctx.short += n - got.length;
      return got.concat(Array(n - got.length).fill('?'));
    }
    return got;
  }

  function runItem(it, ctx) {
    const craft = ctx.craft;
    if (it.type === 'unknown') {
      // In a written-out step, plain-English clauses ("fold your work…") are directions, not stitches.
      if (ctx.step && isProse(it.text)) return { kind: 'leaf', remark: true, text: tidyProse(it.text) };
      ctx.uncertain = true;
      ctx.warnings.push(`I don't recognize "${it.text}". Stitch counts after this point may be off.`);
      return { kind: 'leaf', unknown: true, text: it.text };
    }
    if (it.type === 'remark') return { kind: 'leaf', remark: true, text: tidyProse(it.text) };
    if (it.type === 'chartref') return runChartRef(it, ctx);
    if (it.type === 'ncheck') return runNCheck(it, ctx);
    if (it.type === 'group') return runGroup(it, ctx);
    if (it.type === 'estab') return runEstab(it, ctx);
    return craft === 'crochet' ? runCrochet(it, ctx) : runKnit(it, ctx);
  }

  function isProse(t) {
    return (t.match(/[a-z]{3,}/g) || []).length >= 2;
  }
  function tidyProse(t) {
    return t.replace(/§end/g, 'to end').replace(/§last(\d+)/g, 'to last $1').replace(/§bm(\d+)/g, 'to $1 before marker').replace(/§blm(\d+)/g, 'to $1 before the last marker')
      .replace(/\bchain ([a-z0-9])\b/g, (m, c) => 'Chain ' + c.toUpperCase())
      .replace(/\b(rs|ws|bo)\b/g, m => m.toUpperCase()).trim();
  }

  /** "(= 84 sts remain on spare needle)": compare with my own count. */
  function runNCheck(it, ctx) {
    let have = null;
    if (it.where === 'spare') have = ctx.spare;
    else if (it.where === 'rh') have = countSts(ctx.produced);
    else if (it.where === 'beforeMarker') have = ctx.queue ? (ctx.queue.indexOf(MARK) < 0 ? countSts(ctx.queue) : ctx.queue.indexOf(MARK)) : null;
    else have = ctx.queue ? countSts(ctx.queue) + countSts(ctx.produced) : null;
    const ok = have == null ? null : have === it.n;
    if (ok === false) ctx.warnings.push(`The pattern says ${it.where === 'beforeMarker' ? 'you should have ' : ''}${it.text}, but I count ${have}.`);
    return { kind: 'leaf', check: true, ok, text: it.text };
  }

  /** "specified chart pattern": repeat the chart row across whatever the rest of the row leaves. */
  function runSub(ctx, reserve) {
    const ops = ctx.subOps;
    if (!ops) {
      ctx.uncertain = true;
      ctx.warnings.push('This row says to work a chart or stitch pattern here, but I couldn\'t tell which one.');
      return { kind: 'leaf', unresolved: true, text: 'chart pattern' };
    }
    const per = staticConsumption(ops, ctx.craft);
    const a = avail(ctx);
    if (a == null || reserve == null || per == null || per === 0) {
      if (a == null) ctx.needCount = true;
      ctx.uncertain = true;
      return { kind: 'group', iterations: [runRow(ops, ctx)], times: null, rep: { mode: 'end' } };
    }
    const want = a - reserve;
    const times = Math.max(0, Math.floor(want / per));
    if (want % per !== 0) ctx.warnings.push(`The chart is ${per} sts wide, but ${want} sts are left for it. That doesn't divide evenly, so there are ${want % per} extra st${want % per === 1 ? '' : 's'}. Check your stitch count or size.`);
    const iterations = [];
    for (let i = 0; i < times; i++) iterations.push(runRow(ops, ctx));
    return { kind: 'group', iterations, times, chart: true };
  }

  function runGroup(it, ctx) {
    if (it.cluster) {
      const saved = ctx.noConsume;
      ctx.noConsume = true;
      const inner = runRow(it.items, ctx);
      ctx.noConsume = saved;
      if (!saved) take(ctx, clusterConsumption(it.cluster));
      return { kind: 'group', iterations: [inner], times: 1, cluster: it.cluster };
    }
    let times;
    if (it.rep.mode === 'times') times = it.rep.n;
    else {
      const per = staticConsumption(it.items, ctx.craft);
      const fill = it.rep.mode === 'last' ? { last: it.rep.n, marker: it.rep.marker, lastMarker: it.rep.lastMarker } : { last: 0 };
      const want = fillAvail(ctx, fill);
      if (want == null || per == null || per === 0) {
        if (want == null) ctx.needCount = true;
        ctx.uncertain = true;
        const inner = runRow(it.items, ctx);
        return { kind: 'group', iterations: [inner], times: null, rep: it.rep };
      }
      times = Math.floor(want / per);
      if (want % per !== 0) ctx.warnings.push(`The repeat uses ${per} sts at a time, but ${want} sts are left for it. That doesn't divide evenly, so there are ${want % per} extra st${want % per === 1 ? '' : 's'}. Check your stitch count.`);
      if (times < 0) times = 0;
    }
    const iterations = [];
    for (let i = 0; i < times; i++) iterations.push(runRow(it.items, ctx));
    return { kind: 'group', iterations, times };
  }

  /** Where "work Chart B to 2nd marker" stops: an index into the queue. */
  function chartStop(it, ctx) {
    const q = ctx.queue;
    if (!it.to || it.to === 'end') return q.length;
    const span = String(it.to).match(/^c(\d+)$/);   // "work A1 over the next 46 sts"
    if (span) { let need = +span[1], i = 0; for (; i < q.length && need > 0; i++) if (q[i] !== MARK) need--; return i; }
    if (it.to === 'last') return Math.max(0, q.lastIndexOf(MARK));
    if (it.to === 'next') { const i = q.indexOf(MARK); return i < 0 ? q.length : i; }
    // The Nth marker of the row, counting those already passed.
    let need = +it.to - ctx.produced.filter(f => f === MARK).length;
    for (let i = 0; i < q.length; i++) if (q[i] === MARK && --need === 0) return i;
    return q.length;
  }

  /** "work Chart B to 2nd marker": repeat the chart row across those stitches, or point to the chart if we don't have it. */
  function runChartRef(it, ctx) {
    const label = `Chart ${it.chart} row ${it.row}${it.where ? ` (${it.where})` : ''}`;
    const body = it.row != null && ctx.chartDefs?.[it.chart]?.row(it.row);
    if (body) {
      const ops = parseInstruction(stripExpected(body).body, ctx.craft, 'us');
      ops.forEach(i => { if (i.type === 'st' && i.n == null && !i.fill) i.n = 1; });
      const per = staticConsumption(ops, ctx.craft);
      if (!ctx.queue) {
        // Count unknown: show one pass of the chart row and how far to repeat it.
        ctx.uncertain = true;
        if (per == null || per === 0) return { kind: 'leaf', chartref: true, chart: it.chart, row: it.row, to: it.to, where: it.where };
        return { kind: 'group', iterations: [runRow(ops, ctx)], times: null, rep: { mode: 'chartto', to: it.to || 'end' }, chartLabel: label };
      }
      // Work only this stretch: "k to end" in a chart row means to the end of the stretch.
      const rest = ctx.queue.splice(chartStop(it, ctx));
      let node;
      if (per == null || per === 0) node = { kind: 'group', iterations: [runRow(ops, ctx)], times: 1, chartLabel: label };
      else {
        const want = countSts(ctx.queue);
        const times = Math.floor(want / per);
        if (want % per !== 0) ctx.warnings.push(`Chart ${it.chart} row ${it.row} uses ${per} sts, but ${want} sts are there for it${it.where ? ` (${it.where})` : ''}. That doesn't divide evenly, so there ${want % per === 1 ? 'is 1 extra st' : `are ${want % per} extra sts`}. Check the chart or your stitch count.`);
        const iterations = [];
        for (let i = 0; i < times; i++) iterations.push(runRow(ops, ctx));
        node = { kind: 'group', iterations, times, chartLabel: label };
      }
      ctx.queue.push(...rest);
      return node;
    }
    // A chart given an exact span ("over the next 46 sts") is colorwork: its stitches stay as they are.
    if (ctx.queue && /^c\d+$/.test(String(it.to))) {
      const part = ctx.queue.splice(0, chartStop(it, ctx));
      ctx.produced.push(...part.map(f => f === MARK ? MARK : 'k'));
      return { kind: 'leaf', chartref: true, chart: it.chart, row: it.row, to: it.to, where: it.where };
    }
    ctx.uncertain = true;      // the chart may add or remove stitches; the count isn't known after this
    if (ctx.queue) {
      const part = ctx.queue.splice(0, chartStop(it, ctx));
      ctx.produced.push(...part.map(f => f === MARK ? MARK : '?'));
    }
    return { kind: 'leaf', chartref: true, chart: it.chart, row: it.row, to: it.to, where: it.where };
  }

  function runEstab(it, ctx) {
    let n = it.n;
    if (n == null) {
      n = fillAvail(ctx, it.fill);
      if (n == null) {
        ctx.needCount = true; ctx.uncertain = true;
        return { kind: 'leaf', unresolved: true, text: 'work as established' };
      }
    }
    const leaves = [];
    let unsure = false;
    for (let i = 0; i < n; i++) {
      passMarkers(ctx, leaves);
      const f = take(ctx, 1)[0];
      if (f === '?' || f === 'x') { unsure = true; continue; }
      leaves.push({ kind: 'leaf', craft: 'knit', id: f, n: 1, mods: [] });
      ctx.produced.push(f);
    }
    if (unsure) {
      ctx.uncertain = true;
      ctx.warnings.push('"Work as established" needs to know what the previous row looked like, and I couldn\'t tell for some stitches.');
      return { kind: 'leaf', unresolved: true, text: 'work as established' };
    }
    return { kind: 'group', iterations: [leaves], times: 1, flat: true };
  }

  function runKnit(it, ctx) {
    const def = it.id === 'cable' ? { consumes: it.cable.n, faces: it.cable.faces || Array(it.cable.n).fill('k') } : KNIT[it.id];
    const leaf = (n) => ({ kind: 'leaf', craft: 'knit', id: it.id, n, mods: it.mods || [], cable: it.cable, where: it.where });

    // Markers
    if (it.id === 'pm') { if (!ctx.noConsume) ctx.produced.push(MARK); return leaf(1); }
    if (it.id === 'sm' || it.id === 'rm') {
      if (ctx.queue && !ctx.noConsume) {
        if (ctx.queue[0] === MARK) { ctx.queue.shift(); if (it.id === 'sm') ctx.produced.push(MARK); }
        else if (!ctx.step) ctx.missingMarker = true, ctx.warnings.push(`The pattern says "${it.id}" here, but by my count the marker isn't next. Check the stitch count before it.`);
      }
      return leaf(1);
    }

    // Construction steps
    if (it.id === 'spare') { ctx.spare = it.n; return leaf(it.n); }
    if (it.id === 'bo3n') {
      // Binding off N leaves 1 st on the right needle: N + 1 from each needle are used.
      // Straight after another step the yarn is at the far end, so that's where it starts.
      if (ctx.fromEnd && ctx.queue) {
        let need = it.n + 1;
        for (let j = ctx.queue.length - 1; j >= 0 && need > 0; j--) if (ctx.queue[j] !== MARK) { ctx.queue.splice(j, 1); need--; }
        if (need > 0) ctx.short += need;
      } else take(ctx, it.n + 1);
      if (ctx.spare != null) {
        if (ctx.spare < it.n + 1) ctx.warnings.push(`The 3-needle bind off needs ${it.n + 1} sts on the spare needle, but I only have ${ctx.spare} there.`);
        ctx.spare = Math.max(0, ctx.spare - (it.n + 1));
      }
      ctx.produced.push('?');
      ctx.rhPending = true;
      return leaf(it.n);
    }
    if (it.id === 'mvrh') {
      let j = ctx.produced.length - 1;
      while (j >= 0 && ctx.produced[j] === MARK) j--;
      if (j >= 0 && ctx.queue) ctx.queue.push(ctx.produced.splice(j, 1)[0]);
      return leaf(1);
    }
    if (it.id === 'kspare') {
      const n = ctx.spare || 0;
      if (ctx.spare == null) ctx.warnings.push('The pattern says to knit the stitches on the spare needle, but I don\'t know how many are there.');
      for (let i = 0; i < n; i++) ctx.produced.push('k');
      ctx.spare = 0;
      return leaf(n);
    }

    let n = it.n == null ? 1 : it.n;
    if (it.fill) {
      const want = fillAvail(ctx, it.fill);
      if (want == null) {
        ctx.needCount = true; ctx.uncertain = true;
        return { kind: 'leaf', craft: 'knit', id: it.id, unresolved: true, fill: it.fill, mods: it.mods || [] };
      }
      n = def.consumes ? Math.floor(want / def.consumes) : 0;
      if (want < 0) { ctx.warnings.push(`This row asks to stop ${it.fill.last} sts before the ${it.fill.marker ? 'marker' : 'end'}, but there aren't that many left.`); n = 0; }
    }

    // Plain stitches that run past a marker are split there: "k20, sm, k22".
    if (def.numbered && def.consumes && ctx.queue && !ctx.noConsume && ctx.queue.slice(0, n + 8).includes(MARK)) {
      const parts = [];
      let left = n;
      while (left > 0) {
        if (ctx.queue[0] === MARK) { ctx.queue.shift(); ctx.produced.push(MARK); parts.push(smLeaf()); continue; }
        const at = ctx.queue.indexOf(MARK);
        const chunk = at < 0 ? left : Math.min(left, at);
        take(ctx, chunk);
        for (let i = 0; i < chunk; i++) ctx.produced.push(...def.faces);
        parts.push(leaf(chunk));
        left -= chunk;
        if (at < 0) break;
      }
      return parts.length === 1 ? parts[0] : { kind: 'group', iterations: [parts], times: 1, flat: true };
    }

    // Bind off N (not to the end) leaves 1 st on the right needle.
    if (it.id === 'bo' && !it.fill && !ctx.noConsume) {
      take(ctx, n + 1);
      ctx.produced.push('?');
      ctx.rhPending = true;
      return leaf(n);
    }
    // By convention, that stitch counts as the first one of a "k2" straight after.
    if (ctx.rhPending && (it.id === 'k' || it.id === 'p') && !it.fill && n >= 1 && !ctx.noConsume) {
      take(ctx, n - 1);
      for (let i = 0; i < n - 1; i++) ctx.produced.push(...def.faces);
      return { ...leaf(n), inclRH: true };
    }

    if (!ctx.noConsume) take(ctx, def.consumes * n);
    for (let i = 0; i < n; i++) ctx.produced.push(...def.faces);
    if (def.removes) {
      for (let i = 0; i < def.removes * n; i++) {
        let j = ctx.produced.length - 2;
        while (j >= 0 && ctx.produced[j] === MARK) j--;
        if (j >= 0) ctx.produced.splice(j, 1);
      }
    }
    return leaf(n);
  }

  function runCrochet(it, ctx) {
    let op = it;
    if (it.fill || (it.loc && it.loc.kind === 'fill')) {
      const last = it.fill ? it.fill.last : it.loc.last;
      const a = avail(ctx);
      if (a == null) {
        ctx.needCount = true; ctx.uncertain = true;
        return { kind: 'leaf', craft: 'crochet', ...it, unresolved: true };
      }
      const per = (it.id === 'dec' || /2tog$/.test(it.id)) ? 2 : /3tog$/.test(it.id) ? 3 : 1;
      const units = Math.floor((a - last) / per);
      op = it.loc ? { ...it, loc: { kind: 'next', n: units } } : { ...it, n: units, fill: null };
    }
    const cost = crochetCost(op);
    if (!ctx.noConsume) take(ctx, cost.consume);
    for (let i = 0; i < cost.produce; i++) ctx.produced.push('x');
    return { kind: 'leaf', craft: 'crochet', ...op };
  }

  /** Crochet: decide which chains are turning chains. */
  function markTurning(items) {
    // A chain that opens a row (and isn't the whole row) is a turning chain,
    // unless the pattern says it counts as a stitch. So is "ch 1, turn".
    if (items.length >= 2) {
      const first = items[0];
      if (first.type === 'st' && first.id === 'ch' && !first.countsAs) first.turning = true;
    }
    for (let i = 0; i < items.length - 1; i++) {
      if (items[i].type === 'st' && items[i].id === 'ch' && items[i + 1].type === 'st' && items[i + 1].id === 'turn') items[i].turning = true;
    }
  }

  // ───────────────────────── top level ─────────────────────────

  /**
   * opts: { craft: 'auto'|'knit'|'crochet', worked: 'auto'|'flat'|'round', firstSide: 'RS'|'WS',
   *         castOn: number|null, edge: { n, type: 'garter'|'stockinette' }, terms: 'auto'|'us'|'uk',
   *         size: index into the pattern's size list (0 = first) }
   */
  /** Chart-editor symbols: [RS, WS] stitch for each key. 'x' is "no stitch". */
  const GRID_SYMBOLS = {
    '.': ['k', 'p'], '-': ['p', 'k'], 'o': ['yo', 'yo'], '/': ['k2tog', 'p2tog'], '\\': ['ssk', 'ssp'],
    '^': ['s2kp', 's2kp'], 't': ['k1 tbl', 'p1 tbl'], 'b': ['mb', 'mb'], 'l': ['m1l', 'm1l'], 'r': ['m1r', 'm1r'],
    'v': ['sl1 wyib', 'sl1 wyif'], 'x': [null, null],
  };

  /** A chart from the editor → "CHART B" with written rows. rows[0] is row 1, each a string read left to right as drawn. */
  function chartToText(chart) {
    const lines = [`CHART ${String(chart.name || '?').toUpperCase()} (from the chart editor)`];
    (chart.rows || []).forEach((cells, i) => {
      const n = i + 1;
      const odd = n % 2 === 1;
      const side = chart.round ? 'RS' : odd === ((chart.firstSide || 'RS') === 'RS') ? 'RS' : 'WS';
      // RS rows are worked right to left, WS rows left to right.
      const seq = [...cells].map(c => GRID_SYMBOLS[c] ? GRID_SYMBOLS[c][side === 'RS' ? 0 : 1] : (side === 'RS' ? 'k' : 'p'));
      if (side === 'RS') seq.reverse();
      const parts = [];
      for (const st of seq) {
        if (!st) continue;
        const last = parts[parts.length - 1];
        if ((st === 'k' || st === 'p') && last && last.id === st) last.n++;
        else parts.push({ id: st, n: 1 });
      }
      const body = parts.map(p => (p.id === 'k' || p.id === 'p') ? p.id + p.n : p.id).join(', ');
      if (body) lines.push(`${chart.round ? 'Rnd' : 'Row'} ${n}${chart.round ? '' : ` (${side})`}: ${body}.`);
    });
    return lines.join('\n');
  }

  /**
   * Repeats spelled out over two lines, as size-table patterns do:
   *   "Repeat rows 1 and 2 until the neck back rise is almost complete."
   *   "Repeats of rows 1 and 2: 3 repeats"
   * → "Repeat rows 1–2 3 more times (until …)". "More": you've already worked them once, and the
   * pattern's own totals ("Total rows since CO: 10") only add up that way.
   * Also "K row 1 once more." → "Repeat row 1 once more."
   */
  function linkRepeatCounts(lines) {
    const out = [...lines];
    const COUNT = /^repeats?\s+of\s+(?:rows?|rnds?|rounds?)\s+(\d+)\s*(?:and|&|-|–|—|to|through)\s*(\d+)\s*:?\s*(\d+)\s*(?:repeats?|times)?\.?$/i;
    for (let i = 0; i < out.length; i++) {
      const once = out[i].match(/^(?:k|knit|p|purl|work)\s+((?:rows?|rnds?|rounds?)\s+\d+(?:\s*(?:and|-|–)\s*\d+)?)\s+(once|twice)\s+more\.?$/i);
      if (once) { out[i] = `Repeat ${once[1]} ${once[2]} more.`; continue; }
      const rep = parseRepeatLine(out[i]);
      if (!rep || !rep.spec || rep.spec.mode !== 'until' || rep.a == null) continue;
      for (let j = i + 1; j <= i + 3 && j < out.length; j++) {
        const m = out[j].match(COUNT);
        if (m && +m[1] === rep.a && +m[2] === rep.b) {
          const word = /^(?:rnds?|rounds?)/i.test(out[i].replace(/^\S+\s+/, '')) ? 'Rnds' : 'Rows';
          out[i] = `Repeat ${word} ${rep.a}–${rep.b} ${m[3]} more times (${rep.spec.text.replace(/\.$/, '')}).`;
          out.splice(j, 1);
          break;
        }
      }
    }
    return out;
  }

  /**
   * Counts the pattern names in a table ("R shoulder  12 sts", "Neck back: 32 sts"), used in rows as
   * "p (R shoulder sts)" or "k across neck back sts" → "p12", "k32".
   */
  function applyNamedCounts(text) {
    const names = new Map();
    const lines = text.split('\n');
    lines.forEach((l, i) => {
      const m = l.trim().match(/^([A-Za-z][A-Za-z ]{1,30}?):?\s+(\d+)\s+sts\.?$/);
      // The first time a name is given is the one the rows right after it mean ("Neck back 32", later "Neck back: 42").
      if (m && !/^(?:co|cast on|st count|total|now|you)/i.test(m[1]) && !names.has(m[1].toLowerCase().replace(/\s+/g, ' ')))
        names.set(m[1].toLowerCase().replace(/\s+/g, ' '), { n: +m[2], line: i });
    });
    if (!names.size) return text;
    const alt = [...names.keys()].sort((a, b) => b.length - a.length).map(n => n.replace(/\s+/g, '\\s+')).join('|');
    const used = new Set();
    const re = new RegExp(`\\b([kp])\\s*(?:\\(\\s*|across\\s+(?:the\\s+)?)(${alt})\\s+sts\\s*\\)?`, 'gi');
    const out = lines.map(l => l.replace(re, (m, st, name) => {
      const key = name.toLowerCase().replace(/\s+/g, ' ');
      used.add(names.get(key).line);
      return `${st}${names.get(key).n}`;
    }));
    // Once its number is written into the row, the table line has done its job.
    return out.filter((l, i) => !used.has(i)).join('\n');
  }

  // Resolve a named shaping round only with an explicit start, interval,
  // repeat count and compatible total. Keep the original notes and figures.
  function expandShaping(program) {
    const note = i => program[i]?.type === 'note' ? program[i].text.trim() : '';
    for (let i = 0; i < program.length; i++) {
      const def = note(i).match(/^(inc|dec)(?:rease)?\s+(?:rnd|round)(?: using [^:]+)?:\s*(.+)$/i);
      if (!def) continue;
      const kind = def[1].toLowerCase();
      const norm = j => note(j).replace(/\bround(s?)\b/gi, 'rnd$1').replace(/\b(in|de)crease\b/gi, '$1c').toLowerCase();
      const plain = norm(i+1).match(/^(?:all )?non[- ]?(inc|dec) rnds?:\s*(.+)$/);
      const start = norm(i+2).match(/^(?:begin|start) with (?:an? )?(inc|dec) rnd[.!]?$/);
      const cadence = norm(i+3).match(/^(?:perform|work|repeat) (?:an? |the )?(inc|dec) rnd every (\d+) rnds?\b/);
      if (![plain, start, cadence].every(m => m && m[1] === kind)) continue;
      const join = norm(i-1).match(/^join\b[^.]*?\bthen (?:k|knit) (\d+) rnds?\.?$/);
      const setup = join ? +join[1] : 0;
      let reps, total, target;
      for (let j = i+4; j < program.length && note(j).includes(':'); j++) {
        const count = norm(j).match(/^(?:st(?:itch)? count(?: total)?|total sts):\s*(\d+)\s*(?:total )?(?:sts|stitches)\.?$/);
        if (count) target = +count[1];
        const pair = norm(j).match(/^([^:]+):\s*(\d+)\s+(?:(inc|dec) )?rnds?(?: total)?\.?$/);
        if (!pair) continue;
        if (pair[3] === kind) reps = +pair[2];
        else if (!pair[3] && /\btotal\b/.test(pair[1])) total = +pair[2];
      }
      const gap = +cadence[2];
      if (!gap || !reps || !total || total > 500 || setup >= total || Math.ceil((total-setup)/gap) !== reps) {
        program.splice(i+4, 0, { type: 'warnNote', text: 'Check the shaping interval, repeat count and total rounds. I could not confirm the schedule.' });
        continue;
      }
      const rows = [];
      if (join) {
        const before = norm(i-3).match(/^(?:co|cast on) before (?:the )?marker:\s*(\d+) (?:sts|stitches)\.?$/);
        const after = norm(i-2).match(/^(?:co|cast on) after (?:the )?marker:\s*(\d+) (?:sts|stitches)\.?$/);
        if (before && after) rows.push({ type: 'joinCast', before: +before[1], after: +after[1] });
        rows.push({ type: 'assume', text: 'I included the initial knitting after the join in the stated total of ' + total + ' rounds.' });
      }
      // Keep notes in the export. The interactive view can fold just the
      // instructions consumed by this schedule, leaving other advice visible.
      const cast = rows.find(r => r.type === 'joinCast');
      let from = i;
      let setupText = '';
      if (join && /^join (?:for knitting )?in (?:the )?rnd,? then /.test(norm(i-1))) {
        from--;
        setupText = 'Join in the round.';
        if (cast) {
          from -= 2;
          setupText = 'Cast on ' + cast.before + ' sts, place the beginning-of-round marker, then cast on ' + cast.after + ' sts. ' + setupText;
          if (/\bco\b.*\bpm\b.*\b(?:new start|beginning) of (?:the )?rnd\b.*\bco\b/.test(norm(from-1)) && !/\d/.test(note(from-1))) from--;
        }
      }
      const originals = program.slice(from, i+4);
      const summary = { setupText, total, target, original: originals.map(p => p.text) };
      originals.forEach(p => { p.folded = true; });
      originals[0].summary = summary;
      rows.push({ type: 'scheduleStart', summary });
      for (let n = 1; n <= total; n++) {
        const shape = n > setup && (n-setup-1) % gap === 0;
        rows.push({ type: 'row', round: true, num: n, scheduled: true, target: n === total ? target : null,
          body: n <= setup ? 'K around.' : shape ? def[2] : plain[2] });
      }
      program.splice(i+4, 0, ...rows);
      i += rows.length + 3;
    }
  }

  // A top-down split starts between the front halves. Only replace prose
  // when the four live markers and the designer's body count corroborate it.
  function divideSleeves(entries, faces, count) {
    if (!faces) return null;
    let first = entries.length;
    while (first && entries[first-1].kind === 'note' && !entries[first-1].folded) first--;
    const notes = entries.slice(first);
    const begin = notes.findIndex(e => /^remove\b.*(?:start|beginning).*marker/i.test(e.text));
    if (begin < 0) return null;
    const block = notes.slice(begin);
    const lines = block.map(e => e.text);
    const holds = lines.filter(l => /sleeve.*(?:waste yarn|holder)/i.test(l));
    if (holds.length !== 2 || !/^(?:k|knit) to (?:the )?first marker/i.test(holds[0])
        || !lines.some(l => /\b(?:k|knit) across (?:the )?back/i.test(l))
        || !lines.some(l => /underarm.*(?:pm|place marker)/i.test(l))) return null;
    const sides = holds.map(l => l.match(/\b(left|right|l|r) sleeve/i)?.[1][0].toLowerCase());
    if (!sides[0] || !sides[1] || sides[0] === sides[1]) return null;
    const values = lines.map(l => l.match(/^(left|right|l|r) underarm\b([^:]*):\s*(\d+)\s*(?:sts|stitches)\.?$/i)).filter(Boolean);
    const amount = (side, re) => values.find(m => m[1][0].toLowerCase() === side && re.test(m[2]))?.[3];
    const co = +amount(sides[0], /(?:co|cast on)(?: sts)?$/i);
    const before = +amount(sides[1], /before (?:the )?marker/i);
    const after = +amount(sides[1], /after (?:the )?marker/i);
    if (values.length !== 3 || !co || !before || !after) return null;
    const parts = [0];
    for (const f of faces) {
      if (f === MARK) parts.push(0);
      else parts[parts.length-1]++;
    }
    if (parts.length !== 5 || parts.some(n => !n)) return null;
    const [front, sleeveA, back, sleeveB, remaining] = parts;
    const target = front + back + remaining + co + before + after;
    if (target !== count || target > 10000) return { mismatch: target };
    const side = s => s === 'l' ? 'left' : 'right';
    const method = lines.some(l => /backwards?[- ]loop/i.test(l)) ? ' using the backwards loop method' : '';
    const steps = [
      'Remove the start-of-round marker. Knit ' + front + ' to the first marker.',
      'Remove the marker. Put ' + sleeveA + ' ' + side(sides[0]) + ' sleeve stitches on hold.',
      'Cast on ' + co + ' underarm stitches' + method + '.',
      'Remove the next marker. Knit ' + back + ' across the back.',
      'Remove the marker. Put ' + sleeveB + ' ' + side(sides[1]) + ' sleeve stitches on hold.',
      'Cast on ' + before + ', place the new start-of-round marker, then cast on ' + after + '.',
      'Remove the last sleeve marker and continue with the body.'
    ];
    block.forEach(e => { e.folded = true; });
    block[0].summary = { start: countSts(faces), target, steps, original: lines };
    return { target };
  }

  // A star can span several whole rounds, unlike a within-row repeat.
  // Preserve relative marker instructions without guessing marker positions.
  function groupStarBlocks(entries) {
    const clean = s => s.replace(/^[.\s…]+|[.\s…]+$/g, '').replace(/^then\s+/i, '');
    for (let i = 0; i < entries.length; i++) {
      const first = entries[i];
      if (first.kind !== 'note' || first.folded || !/^\s*\*[^*]+$/.test(first.text)) continue;
      let j = i + 1;
      const body = [];
      let repeat;
      while (j < entries.length && entries[j].kind === 'note' && !entries[j].folded) {
        const line = clean(entries[j].text);
        repeat = line.match(/^rep(?:eat)?\s+from\s+\*\s+(\d+)\s+(?:more\s+)?times?(?:\s+more)?$/i);
        if (repeat) break;
        const run = line.match(/^(k|knit|p|purl)\s+(\d+)\s+(rnds?|rounds?|rows?)$/i);
        if (!run || +run[2] > 500 || body.length + +run[2] > 500) break;
        const unit = /^row/i.test(run[3]) ? 'Row' : 'Round';
        if (body.length && body[0].unit !== unit) break;
        for (let k = 0; k < +run[2]; k++) body.push({ unit, text: /^k/i.test(run[1]) ? 'Knit.' : 'Purl.' });
        j++;
      }
      if (!repeat || !body.length) continue;
      const passes = 1 + Number(repeat[1]);
      const total = passes * (body.length + 1);
      if (total > 500) continue;
      const unit = body[0].unit;
      const block = [clean(first.text.slice(1)), ...body.map(x => x.text)];
      const steps = Array.from({ length: total }, (_, n) => unit + ' ' + (n+1) + ' — ' + block[n % block.length]);
      const original = entries.slice(i, j+1).map(e => e.text);
      first.summary = { steps, original, setupText: passes === 1
        ? 'Work this sequence once.' : 'Work this sequence ' + passes + ' times in all. All repeats are shown below.' };
      for (; i <= j; i++) entries[i].folded = true;
      i--;
    }
  }

  // Only check a total against a complete list of individual pickup counts.
  function pickupList(figures) {
    if (figures?.kind !== 'figures' || figures.folded || figures.items.length < 3) return null;
    const parts = figures.items.slice(0, -1);
    const total = figures.items[parts.length];
    if (!/^total\b.*\bpick(?:ed)? up\b/i.test(total.label) ||
        !parts.every(t => /^pick up\b/i.test(t.label)) ||
        !figures.items.every(t => t.ok == null && /^\d+\s*(?:sts?|stitches)$/i.test(t.value))) return null;
    const have = parts.reduce((n, t) => n + parseInt(t.value, 10), 0);
    const ok = have === parseInt(total.value, 10);
    return { parts, badge: { kind: 'figures', items: [{ ...total, ok, have }] } };
  }

  // Group consecutive prose actions, preserving the export and source wording.
  // Keep numerical checkpoints next to the relevant action, even if another
  // sentence (e.g. leaving a yarn tail) follows it in the same paragraph.
  function groupActions(entries) {
    const single = /^(?:complete\b.*\bas (?:you did|for|the first)|(?:wet|steam|spray) block|weave in|work until|bind off|if [^,.]+, [^.]*\b(?:count|adjust|close|use|sew|weave|pick up)\b)/i;
    const action = /^(?:thread|run (?:the |your )?yarn|pass|weave|sew|fold|pin|block|join|turn|slip|transfer|place|remove|return|pick up|leave|fasten|break|cut|change to|switch to|continue (?:knitting|working|crocheting|in)|bind off|cast off|pm|(?:k|p|knit|purl) (?:(?:in|around|across|until)\b|\d+ (?:round|rnd|row)s?\b)|using [^,]+, (?:sew|join|weave|pick|thread)|(?:at|with|from) [^,]+, pick up)\b/i;
    const tip = /^(?:optional\b|tip\b|if (?:desired|you (?:like|wish)))|,\s*if you are (?:so )?inclined,/i;
    const isAction = line => single.test(line) || action.test(line);
    const usable = e => e && !e.folded && e.kind === 'note' && !e.directive && !e.reference;
    for (let i = 0; i < entries.length; i++) {
      if (!usable(entries[i]) || !isAction(entries[i].text)) continue;
      const steps = [], original = [], annotations = {};
      let j = i;
      while (usable(entries[j])) {
        const line = entries[j].text;
        if (!isAction(line) && !tip.test(line)) break;
        original.push(line);
        j++;
        if (tip.test(line)) {
          (annotations[steps.length-1] ||= []).push({ tip: line });
          continue;
        }
        const first = steps.length;
        for (const sentence of line.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
          if (steps.length > first && !isAction(sentence) && !/^(?:once\b.*\bremove|after\b.*\b(?:snip|cut|weave|sew))\b/i.test(sentence)) {
            steps[steps.length-1] += ' ' + sentence;
          } else {
            steps.push(sentence.replace(/^([kp])\s+(\d+)\s+rnds?\.?$/i, (_, st, n) =>
              (/k/i.test(st) ? 'Knit ' : 'Purl ') + n + (+n === 1 ? ' round.' : ' rounds.'))
              .replace(/^K (?=around|in |across|until)/i, 'Knit ').replace(/^pm\b/i, 'Place marker'));
          }
        }
        // Keep advice next to the action without making it part of the checkbox.
        const advice = steps[steps.length-1].match(/^(.*?\.)\s+((?:My favorite|Try to distribute)\b.*)$/i);
        if (advice) {
          steps[steps.length-1] = advice[1];
          (annotations[steps.length-1] ||= []).push({ tip: advice[2] });
        }
        const figures = entries[j];
        const pickups = pickupList(figures);
        if (pickups && /^pick up\b/i.test(line) && /:$/.test(line)) {
          original.push(figuresText(figures));
          // Keep the instructions about technique and starting position visible.
          const intro = steps.pop().replace(/\s+like this:$/i, ':');
          pickups.parts.forEach((part, n) => {
            steps.push((n ? '' : intro + ' ') + part.label + ' — ' + part.value);
          });
          annotations[steps.length-1] = [{ figures: pickups.badge }];
          j++;
          continue;
        }
        if (figures?.kind === 'figures' && !figures.folded && figures.items.every(t =>
          t.ok == null && /\b(?:length|distance|height|pick up|st(?:itch)? count|stitches to pick up)\b/i.test(t.label))) {
          original.push(figuresText(figures));
          const pickup = steps.findIndex((s, k) => k >= first && /\bpick up\b/i.test(s));
          const index = pickup >= 0 ? pickup : steps.length-1;
          (annotations[index] ||= []).push({ figures });
          j++;
        }
      }
      if (steps.length < 2 && !single.test(original[0]) && !Object.keys(annotations).length) continue;
      entries[i].summary = { steps, original, annotations };
      for (; i < j; i++) entries[i].folded = true;
      i--;
    }
  }

  // Pair work-to-length instructions with the selected size's measurement.
  function groupLengths(entries) {
    entries.forEach((e, i) => {
      const next = entries[i+1];
      if (e.kind !== 'note' || e.folded || next?.kind !== 'figures' || next.items.length !== 1) return;
      const { label, value } = next.items[0];
      if (!/length|height|distance/i.test(label) || !/\b(?:cm|in|inches)\b/i.test(value)) return;
      const plain = /^(?:k|knit) until\b/i.test(e.text);
      const rib = e.text.match(/^work (?:in )?(\d+)\s*[x×]\s*(\d+) ribbing until\b/i);
      if (!plain && !rib) return;
      const steps = [plain ? e.text.replace(/^k\b/i, 'Knit') : 'Repeat K' + rib[1] + ', P' + rib[2] + ' ' + e.text.slice(e.text.toLowerCase().indexOf('until'))];
      const original = [e.text, label + ': ' + value];
      const prev = entries[i-1], last = entries[i+2];
      if (rib && prev?.kind === 'note' && /^change to needle\b/i.test(prev.text)) {
        const multiple = prev.text.match(/multiple of (\d+)/i);
        steps.unshift(multiple && /if needed/i.test(prev.text)
          ? prev.text.split('.')[0] + '. Adjust the first round if needed to reach a multiple of ' + multiple[1] + '.'
          : prev.text);
        original.unshift(prev.text);
        prev.folded = true;
      }
      if (last?.kind === 'note' && /^bind off\b/i.test(last.text)) {
        steps.push(last.text.replace(/\. My favorite .*$/i, '.'));
        original.push(last.text);
        last.folded = true;
      }
      e.summary = { steps, original, measurement: [label, value] };
      e.folded = next.folded = true;
    });
  }

  function sortPattern(text, opts = {}) {
    const sizes = detectSizes(text);
    const sizeIdx = sizes ? Math.min(Math.max(0, opts.size || 0), sizes.count - 1) : 0;
    if (sizes && sizes.sections) text = pickSizeSection(text, sizeIdx);
    else if (sizes) text = applySize(text, sizeIdx, sizes.count);
    text = applyNamedCounts(text);
    const editorCharts = (opts.charts || []).filter(c => c && c.name && c.rows && c.rows.length);
    if (editorCharts.length) text += '\n' + editorCharts.map(chartToText).join('\n');
    const craft = !opts.craft || opts.craft === 'auto' ? detectCraft(text) : opts.craft;
    const terms = craft === 'crochet' ? (!opts.terms || opts.terms === 'auto' ? detectTerms(text) : opts.terms) : null;
    const prepared = prepareLines(text, craft);
    const { skipped } = prepared;
    const { info, rest } = extractInfo(prepared.lines, craft);
    const lines = linkRepeatCounts(rest);
    const program = buildProgram(lines, craft);
    if (craft === 'knit') expandShaping(program);
    const progRows = program.filter(p => p.type === 'row');
    const joinHint = /\bjoin\b[^.]*\bin\s+the\s+round\b/i.test(text);
    const anyRound = progRows.some(p => p.round === true) || joinHint;
    const anyFlat = progRows.some(p => p.round === false);
    const auto = !opts.worked || opts.worked === 'auto';
    // Patterns can switch (flat yoke, then joined body): in auto mode each row's own word decides.
    const worked = auto ? (anyRound && !anyFlat ? 'round' : 'flat') : opts.worked;
    let lastIsRound = auto ? (anyRound && !anyFlat) : worked === 'round';
    const edge = craft === 'knit' && worked === 'flat' && opts.edge && opts.edge.n > 0 ? opts.edge : null;
    const E = edge ? edge.n : 0;

    const result = { craft, terms, worked, info, entries: [], assumptions: [], used: new Set(), edge, skipped,
      sizes: sizes ? { ...sizes, index: sizeIdx } : null };
    const assume = t => { if (!result.assumptions.includes(t)) result.assumptions.push(t); };
    if (sizes) {
      const name = sizes.labelKind === 'name' ? sizes.labels[sizeIdx]
        : sizes.labelKind === 'stitches' ? `the size that uses ${sizes.labels[sizeIdx]}`
        : `size ${sizeIdx + 1}`;
      const how = sizes.labelKind === 'stitches' ? ` The pattern doesn't name its sizes, so the size buttons show a stitch count from each one.` : '';
      assume(`This pattern has ${sizes.count} sizes. I'm showing the numbers for ${name}.${how} You can change the size in the settings.`);
    }
    if (skipped.length) {
      const sample = skipped.slice(0, 6).map(x => `"${x}"`).join(', ');
      assume(`I skipped ${skipped.length} line${skipped.length === 1 ? '' : 's'} that looked like chart labels, a chart key or page clutter: ${sample}${skipped.length > 6 ? ', …' : ''}.`);
    }

    if (opts.edge && opts.edge.n > 0 && !edge) {
      if (craft === 'crochet') assume('Edge stitches are a knitting option, so I left them off.');
      else assume('You\'re working in the round, so there are no edges. I left the edge stitches off.');
    }

    let faces = null;           // body stitches after the last row, in work order
    let spare = null;           // stitches waiting on a spare needle
    let lastWasStep = false, everMarkers = false, noMarkerNoted = false;
    // Charts referenced by name ("work Chart B to 2nd marker"): which row of each was worked last.
    const knownCharts = program.charts || {};
    let lastCharts = {}, lastChartOps = null, lastTemplate = null, countLostToChart = false, lostNoted = false;
    const findTemplate = text => {
      const m = text.match(/\busing\s+(?:the\s+)?(.+?)\s+method\b/i);
      if (!m) return null;
      const name = sectionKey(m[1]).replace(/\brep\b/g, 'repeat');
      return (program.templates || []).find(t => t.key.startsWith(name) || name.startsWith(t.key.replace(/\s+method$/, ''))) || null;
    };
    const pictureCharts = [...new Set(program.filter(it => it.type === 'row' && it.body)
      .flatMap(it => [...it.body.matchAll(/\bchart\s*\[?([a-z]\d{0,2})\b/gi)].map(m => m[1].toUpperCase())))]
      .filter(c => !knownCharts[c]).sort();
    result.missingCharts = pictureCharts;
    let pictureNoted = false;
    const chartRefsIn = ops => ops.flatMap(o => o.type === 'chartref' ? [o] : o.type === 'group' ? chartRefsIn(o.items) : []);
    const cloneOps = ops => ops.map(o => o.type === 'chartref' ? { ...o, row: null } : o.type === 'group' ? { ...o, items: cloneOps(o.items) } : o);
    let lastSide = null;
    let counter = 0;
    let firstRowSide = opts.firstSide || 'RS';
    let castOnFromUser = opts.castOn != null && opts.castOn !== '' && !isNaN(+opts.castOn);
    let firstRowSeen = false;
    const setCount = (total, why) => {
      const body = total - 2 * E;
      if (body < 0) { assume(`The cast-on (${total}) is smaller than the edge stitches (${2 * E}). Check your numbers.`); faces = null; return; }
      faces = Array(body).fill(craft === 'crochet' ? 'x' : '?');
      countLostToChart = false;
      if (why) assume(why);
    };

    if (castOnFromUser) setCount(+opts.castOn, E ? `You cast on ${+opts.castOn}. That includes the ${E} edge stitches on each side, so the pattern itself works over ${+opts.castOn - 2 * E}.` : null);

    for (const item of program) {
      if (item.type === 'scheduleStart') {
        item.summary.start = countSts(faces);
        continue;
      }
      if (item.type === 'joinCast') {
        // The new beginning of round lies between the two cast-ons.
        if (faces && item.before + item.after <= 10000) {
          faces = [...Array(item.after).fill('?'), ...faces, ...Array(item.before).fill('?')];
        } else faces = null;
        continue;
      }
      if (item.scheduled && (!faces || (/\bmarker\b/i.test(item.body) && !faces.includes(MARK)))) {
        assume('Missing starting stitches or marker positions. I kept the written rounds without guessing stitch counts.');
        faces = null;
        result.entries.push({ kind: 'row', counter: ++counter, num: item.num, isRound: true,
          side: 'RS', tree: [], written: item.body, source: item.body, count: null, warnings: [], howto: [] });
        continue;
      }
      if (item.type === 'castOn') {
        if (!castOnFromUser) {
          // The edge stitches are extra, outside the pattern ("each side, if not in the pattern"), so they go on top of its cast-on.
          setCount(item.n + 2 * E, E && item.n ? `You added ${E} edge stitches on each side, so I added them to the pattern's cast-on: ${item.n} + ${2 * E} = ${item.n + 2 * E} sts. The pattern's own stitch counts get the same ${2 * E} added.` : null);
        }
        const withEdges = !castOnFromUser && E && item.n;
        result.entries.push({ kind: 'castOn', n: withEdges ? item.n + 2 * E : item.n, foundation: item.foundation, ring: item.ring, pickup: item.pickup,
          raw: withEdges ? `${item.raw.replace(/\.$/, '')} + ${E} edge sts on each side = ${item.n + 2 * E} sts.` : item.raw });
        if (item.pickup) result.used.add('k:pu');
        if (item.foundation) result.used.add('c:ch');
        if (item.ring) result.used.add('c:ring');
        continue;
      }
      if (item.type === 'note' || item.type === 'heading') {
        if (craft === 'knit' && item.type === 'note') {
          const count = item.text.match(/^(?:st(?:itch)? count|total stitches):\s*(\d+)\s*(?:sts|stitches)\.?(?:\s+(body))?$/i);
          if (count) {
            const split = divideSleeves(result.entries, faces, +count[1]);
            if (split?.target) {
              setCount(split.target);
              everMarkers = false;
              result.entries.push({ kind: 'note', text: item.text.replace(/\s+body$/i, ''), folded: true });
              if (count[2]) result.entries.push({ kind: 'heading', text: 'BODY' });
              continue;
            } else if (split?.mismatch) {
              result.entries.push({ kind: 'warning', text: 'Check the sleeve split. I count ' + split.mismatch + ' body stitches, but the pattern says ' + count[1] + '.' });
              faces = null;
            }
            if (count[2]) {
              result.entries.push({ kind: 'note', text: item.text.replace(/\s+body$/i, '') });
              result.entries.push({ kind: 'heading', text: 'BODY' });
              continue;
            }
          } else if (/^body$/i.test(item.text)) {
            result.entries.push({ kind: 'heading', text: 'BODY' });
            continue;
          }
        }
        result.entries.push({ kind: item.type, text: item.text, ...(item.folded ? { folded: true, summary: item.summary } : {}), directive: item.directive, reference: item.reference });
        continue;
      }
      if (item.type === 'warnNote') { result.entries.push({ kind: 'warning', text: item.text }); continue; }
      if (item.type === 'clearMarkers') {
        // A single boundary removed mid-division doesn't clear every marker.
        const prior = result.entries[result.entries.length - 1]?.text || '';
        if (/\bremove (?:the )?marker\b.*\b(?:across (?:the )?back|sleeve)\b/i.test(prior)) continue;
        if (faces) faces = faces.filter(f => f !== MARK);
        // Show it in the last row: the markers you slip there come off instead.
        const lastRow = [...result.entries].reverse().find(e => e.kind === 'row');
        if (lastRow) swapImplicitMarkers(lastRow.tree);
        continue;
      }
      if (item.type === 'check') {
        if (faces && item.adds && countSts(faces) + 2 * E + item.adds === item.n + 2 * E) {
          // The note itself adds or takes away those stitches: they're there now.
          faces = item.adds > 0 ? [...faces, ...Array(item.adds).fill('?')] : faces.slice(0, item.adds);
        }
        const have = faces ? countSts(faces) + 2 * E : null;
        const n = item.n + 2 * E;
        if (have == null) { setCount(n); result.entries.push({ kind: 'check', n, edges: 2 * E, ok: null }); }
        else result.entries.push({ kind: 'check', n, edges: 2 * E, have, ok: have === n });
        continue;
      }
      if (item.type === 'assume') { assume(item.text); continue; }
      if (item.type === 'missing') {
        result.entries.push({ kind: 'warning', text: item.to && item.to !== item.num
          ? `Rows ${item.num}–${item.to} aren't written out in the pattern, and I couldn't find a rule (like "all WS rows") that covers them.`
          : `Row ${item.num} isn't written out in the pattern, and I couldn't find a rule (like "all WS rows") that covers it.` });
        continue;
      }
      if (item.type === 'until') {
        result.entries.push({ kind: 'until', a: item.a, b: item.b, text: item.text, round: item.round || worked === 'round' });
        // If those rows change the count, we lose track.
        const block = result.entries.filter(e => e.kind === 'row' && e.num >= item.a && e.num <= item.b && !e.repeat);
        const firstIdx = result.entries.findIndex(e => e.kind === 'row' && e.num === item.a && !e.repeat);
        const before = firstIdx > 0 ? [...result.entries.slice(0, firstIdx)].reverse().find(e => e.kind === 'row')?.count : null;
        const after = block.length ? block[block.length - 1].count : null;
        if (before != null && after != null && before !== after) {
          faces = null;
          assume(`Rows ${item.a}–${item.b} change the stitch count, and they repeat "${item.text}". I can't tell how many times that is, so I stopped tracking the count there.`);
        }
        continue;
      }

      // ── a row ──
      const isRound = auto ? (item.round != null ? item.round : lastIsRound) : worked === 'round';
      lastIsRound = isRound;
      let side;
      if (item.step) side = null;
      else if (isRound) side = 'RS';
      else if (item.side) side = item.side;
      else if (item.num != null) {
        if (!firstRowSeen && item.num === 1 && item.side) firstRowSide = item.side;
        side = item.num % 2 === 1 ? firstRowSide : (firstRowSide === 'RS' ? 'WS' : 'RS');
      } else side = lastSide ? (lastSide === 'RS' ? 'WS' : 'RS') : firstRowSide;
      if (item.num === 1 && item.side && !item.repeat) firstRowSide = item.side;
      firstRowSeen = true;

      const { body, expected: stated } = stripExpected(item.body);
      const expected = item.target ?? stated;
      let items = parseInstruction(body, craft, terms);
      const howto = items.howto;
      // "Using BASIC ROWS REPEAT METHOD, work Chart B…": the named row template wraps this row.
      let tmpl = null;
      const tr = craft === 'knit' && items.find(i => i.type === 'remark' && findTemplate(i.text));
      if (tr) { tmpl = findTemplate(tr.text); items = items.filter(i => i !== tr); }
      const own = chartRefsIn(items);
      if (lastChartOps && items.some(i => i.type === 'estab') && !own.length) {
        // "Work in pattern as established" straight after chart rows: the same charts, one row on.
        const lastOfBlock = !item.of || item.of.i === item.of.n;
        items = [...cloneOps(lastChartOps), ...items.filter(i => i.type === 'remark' && (lastOfBlock || !/^(?:ending|end)\b/.test(i.text)))];
        tmpl = tmpl || lastTemplate;
      } else if (lastChartOps && own.length && own.every(r => !r.to && r.where) && chartRefsIn(lastChartOps).some(r => r.where)) {
        // "Work Chart C for each Front, Chart A for Back": same layout as before, new charts.
        const pick = where => own.find(r => (/back/.test(where) ? /back/ : /front/).test(r.where))?.chart;
        const mapped = cloneOps(lastChartOps).map(o => o.type === 'chartref' && o.where && pick(o.where) ? { ...o, chart: pick(o.where) } : o);
        items = [...mapped, ...items.filter(i => i.type === 'remark')];
        tmpl = tmpl || lastTemplate;
      }
      const chartCore = items.filter(i => i.type !== 'remark' && i.type !== 'estab');
      if (tmpl && chartRefsIn(items).length) {
        const tb = tmpl.lookup(side === 'WS' ? 2 : 1)?.body;
        const pm = tb && tb.match(PLACEHOLDER_RE);
        if (pm) {
          const pre = parseInstruction(tb.slice(0, pm.index).replace(/[\s,;]+$/, ''), craft, terms);
          const post = parseInstruction(tb.slice(pm.index + pm[0].length).replace(/^[\s,;]+/, '').replace(/[.\s]+$/, ''), craft, terms);
          items = [...pre, ...items, ...post];
        }
      }
      items.howto = howto;
      const refs = chartRefsIn(items);
      for (const r of refs) {
        if (r.row == null) {
          const prev = lastCharts[r.chart], h = knownCharts[r.chart]?.height;
          r.row = prev == null ? 1 : h ? prev % h + 1 : prev + 1;
        }
        r.known = !!knownCharts[r.chart];
      }
      if (refs.some(r => !r.known) && !pictureNoted && pictureCharts.length) {
        pictureNoted = true;
        const names = pictureCharts.length === 1 ? `Chart ${pictureCharts[0]} isn't` : `Charts ${pictureCharts.slice(0, -1).join(', ')} and ${pictureCharts[pictureCharts.length - 1]} aren't`;
        result.entries.push({ kind: 'warning', text: `${names} written out in the text you pasted (they're probably pictures in your PDF), so I can't spell out their stitches. For these rows I tell you which chart row to work on each part. Follow the chart for the stitches, or type the chart into the chart editor under your pattern and I'll write these rows out in full.` });
      }
      const subOps = item.sub ? parseInstruction(stripExpected(item.sub).body, craft, terms) : null;
      if (craft === 'knit') {
        // A row that is just "knit" or "purl" means the whole row.
        const real = items.filter(i => i.type !== 'remark');
        if (real.length === 1 && real[0].type === 'st' && KNIT[real[0].id]?.numbered && real[0].n == null && !real[0].fill && real[0].id !== 'sl')
          real[0].fill = { last: 0 };
        items.forEach(i => { if (i.type === 'st' && i.n == null && !i.fill) i.n = 1; });
      } else {
        markTurning(items);
        const ch = items.find(i => i.type === 'st' && i.id === 'ch' && i.turning);
        if (ch && ch.n >= 2 && !ch.saidNoCount) assume(`A turning chain of ${ch.n} sometimes counts as a stitch. Your pattern doesn't say, so I didn't count it. If the pattern's stitch counts come out 1 higher than mine, that's why.`);
      }

      // Prepare the stitches waiting to be worked.
      let queue = null;
      // A step after another step carries on in the same direction; otherwise flat work turns.
      if (faces) queue = (isRound || (item.step && lastWasStep)) ? faces.slice() : faces.slice().reverse().map(f => FLIP[f] || f);
      if (!queue) {
        const c = staticConsumption(items, craft);
        if (c != null && !(c === 0 && craft === 'knit')) {
          queue = Array(c).fill(craft === 'crochet' ? 'x' : '?');
          if (counter === 0) {
            if (craft === 'knit') assume(`The pattern doesn't say how many stitches to cast on. Row ${item.num ?? 1} uses ${c + 2 * E}, so I went with that.${E ? ` (That includes the ${E} edge stitches on each side.)` : ''}`);
            else if (c > 0) assume(`The pattern doesn't give a foundation chain. Row ${item.num ?? 1} works into ${c} stitches, so I assumed you start with ${c}.`);
          }
        }
      }

      const ctx = { craft, queue, produced: [], warnings: [], short: 0, uncertain: false, needCount: false, subOps, spare, chartDefs: knownCharts,
        step: !!item.step, fromEnd: !!item.step && lastWasStep };
      const tree = runRow(items, ctx);
      // A note that goes with the row but isn't stitches ("increase 9 sts evenly…", "colors from Chart A3 rnd 44"):
      // added after reading, so the stitch clean-up never touches its words.
      if (item.remark) tree.push({ kind: 'leaf', remark: true, text: item.remark });
      // Markers sitting at the very end of the row stay on the needle.
      while (ctx.queue && ctx.queue[0] === MARK) ctx.produced.push(ctx.queue.shift());

      if (ctx.short) ctx.warnings.push(`This row needs ${ctx.short} more st${ctx.short === 1 ? '' : 's'} than there are. Check the stitch count of the row before.`);
      spare = ctx.spare;
      if (ctx.queue && countSts(ctx.queue) && !ctx.uncertain && !item.step) {
        const left = countSts(ctx.queue);
        ctx.warnings.push(`${left} st${left === 1 ? ' is' : 's are'} left unworked at the end of this ${isRound ? 'round' : 'row'}. That's normal for short rows; otherwise check the stitch count.`);
      }
      if (ctx.missingMarker && !everMarkers && !ctx.queue?.includes(MARK)) {
        // Nothing upstream placed a marker: probably only part of the pattern was pasted.
        // One clear note beats a cascade of count warnings that all stem from this.
        ctx.warnings = [noMarkerNoted
          ? 'This row needs markers too (see the note on the first row that uses them).'
          : 'This row works to markers, but no markers were placed in the text you pasted. If you\'re starting partway through the pattern, paste the earlier section where the markers are placed (look for "PM") too. Until then, the stitch counts in this row are guesses.'];
        noMarkerNoted = true;
      }
      if (ctx.needCount && countLostToChart) {
        // We lost count at the chart rows; one note is enough.
        if (!lostNoted) ctx.warnings.push('I lost track of the stitch count at the chart rows above (the charts aren\'t written out), so this row is written the way the pattern gives it.');
        lostNoted = true;
        ctx.needCount = false;
      }
      if (ctx.needCount) ctx.warnings.push(craft === 'knit'
        ? 'I need your stitch count to write this row out. Enter your cast-on number in the settings.'
        : 'I need your stitch count to write this row out. Enter your starting chain count in the settings.');

      // Edge stitches
      let edgeL = null, edgeR = null;
      if (edge) {
        const id = edge.type === 'garter' ? 'k' : (side === 'RS' ? 'k' : 'p');
        edgeL = { kind: 'leaf', craft: 'knit', id, n: E, mods: [], edge: true };
        edgeR = { kind: 'leaf', craft: 'knit', id, n: E, mods: [], edge: true };
      }

      if (item.step && !ctx.uncertain) {
        // A step doesn't have to reach the end: unworked stitches are still on the needle.
        // Which stitch is where gets fuzzy after joins, so keep the count but not the look.
        faces = [...(ctx.queue || []), ...ctx.produced].map(f => f === MARK ? MARK : '?');
      } else faces = ctx.uncertain ? null : ctx.produced;
      // "increase 9 sts evenly across this rnd": the stitches are there after it.
      if (item.adjust && faces) faces = item.adjust > 0 ? [...faces, ...Array(item.adjust).fill('k')] : faces.slice(0, faces.length + item.adjust);
      lastWasStep = !!item.step;
      if (refs.length) {
        lastCharts = {};
        refs.forEach(r => { lastCharts[r.chart] = r.row; });
        lastChartOps = chartCore;
        lastTemplate = tmpl;
        if (refs.some(r => !r.known)) countLostToChart = true;
      } else if (item.chartAt) {
        lastCharts = { [item.chartAt.chart]: item.chartAt.row };
        lastChartOps = null; lastTemplate = null;
      } else { lastCharts = {}; lastChartOps = null; lastTemplate = null; }
      if (ctx.produced.includes(MARK) || (ctx.queue && ctx.queue.includes(MARK))) everMarkers = true;
      let count = faces ? countSts(faces) + 2 * E : null;
      // The pattern's "(N sts)" doesn't count the edge stitches added on top of it.
      const want = expected != null ? expected + 2 * E : null;
      if (want != null) {
        if (count != null && count !== want) {
          ctx.warnings.push(`The pattern says ${expected} sts at the end of this ${isRound ? 'round' : 'row'}${E ? ` (${want} with your edge sts)` : ''}, but I count ${count}.`);
        } else if (count == null) {
          setCount(want);
          count = want;
        }
      }

      counter++;
      lastSide = side;
      result.entries.push({
        kind: 'row', counter, num: item.num, label: item.label, prefix: item.prefix, side, isRound, step: !!item.step,
        copiedFrom: item.copiedFrom, repeat: item.repeat, of: item.of,
        tree, edgeL, edgeR, count, expected, warnings: ctx.warnings, source: item.body, howto: items.howto || [],
      });
    }

    result.entries = tidyNotes(result.entries);
    if (craft === 'knit') groupLengths(result.entries);
    if (craft === 'knit') groupStarBlocks(result.entries);
    // Short pickup prompts ending in a colon may be classified as headings.
    result.entries.forEach((e, i, entries) => {
      if (e.kind === 'heading' && /^pick up\b/i.test(e.text) && pickupList(entries[i+1])) {
        e.kind = 'note';
        e.text += ':';
      }
    });
    groupActions(result.entries);
    collectUsed(result);
    return result;
  }

  // "Each shoulder: 22 sts", "Total rows since CO: 10 rows", "Straight knitting distance: 1 in. (2.5 cm)"
  const FIGURE = /^([A-Za-z][^:]{0,60}?)\s*:\s*(\d[\d.,½¼¾⅓⅔]*\s*(?:(?:-|–)\s*\d+\s*)?(?:total\s+)?(?:sts|stitches|rows?|rnds?|rounds?|inc\s+rnds?|times|repeats?|in\.?|inches|cm|yards|yds|meters|m)\b[^:]*)$/i;

  function figureOf(e) {
    if (e.kind !== 'note' || e.directive || e.reference) return null;
    const m = e.text.trim().replace(/\.$/, '').replace(/:\s*\.(?=\d)/, ': 0.').match(FIGURE);
    if (!m || m[2].length > 40 || m[1].split(/\s+/).length > 8) return null;
    if (/^(?:step|row|rnd|round|note|size)\b/i.test(m[1])) return null;
    return { label: m[1].trim(), value: m[2].trim() };
  }

  /**
   * The pattern's tables of numbers ("Each shoulder: 22 sts", "St count: 112 total sts") become one
   * compact "figures" entry, with my count checked against theirs; a cast-on's lead-in sentence
   * ("Using Needle A, CO for working the neck back rise.") folds into the cast-on.
   */
  function tidyNotes(entries) {
    const out = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const nx = entries[i + 1];
      if (e.kind === 'note' && !e.directive && nx && nx.kind === 'castOn' && nx.raw
          && /\b(?:CO|cast\s+on)\b/i.test(e.text) && !/\d/.test(e.text) && e.text.length < 120) {
        const how = e.text.replace(/,?\s*\b(?:CO|cast\s+on)\b.*$/i, '').trim();
        out.push({ ...nx, raw: nx.raw.replace(/\.$/, '') + (how ? ` (${how[0].toLowerCase() + how.slice(1)})` : '') });
        i++;
        continue;
      }
      const f = figureOf(e);
      if (!f) { out.push(e); continue; }
      const items = [];
      let j = i;
      for (; j < entries.length; j++) {
        const x = entries[j];
        if (!!x.folded !== !!e.folded) break;
        const fx = figureOf(x);
        if (fx) { items.push(fx); continue; }
        if (x.kind === 'check' && items.length) {
          const n = String(x.n);
          const it = items.slice().reverse().find(t => t.value.match(/\d+/)[0] === n) || items[items.length - 1];
          Object.assign(it, { ok: x.ok, have: x.have, n: x.n });
          continue;
        }
        break;
      }
      out.push({ kind: 'figures', items, ...(e.folded ? { folded: true, summary: e.summary } : {}) });
      i = j - 1;
    }
    return out;
  }

  function figuresText(e) {
    return e.items.map(t => `${t.label}: ${t.value}${t.ok === true ? ' ✓' : t.ok === false ? ` ⚠ (I count ${t.have})` : ''}`).join(' · ');
  }

  function swapImplicitMarkers(nodes) {
    for (const n of nodes) {
      if (n.kind === 'group') n.iterations.forEach(swapImplicitMarkers);
      else if (n.kind === 'leaf' && n.implicit && n.id === 'sm') n.id = 'rm';
    }
  }

  // ───────────────────────── rendering ─────────────────────────

  function collectUsed(result) {
    const used = result.used;
    const walk = n => {
      if (!n) return;
      if (n.kind === 'group') { n.iterations.forEach(it => it.forEach(walk)); if (n.cluster) noteLoc(n.cluster); return; }
      if (n.unknown) return;
      if (n.craft === 'knit') {
        if (n.unresolved && !n.id) return;
        if (n.id === 'cable') used.add('cable:' + n.cable.text);
        else if (n.id === 'ktbl') { used.add('k:k'); used.add('m:tbl'); }
        else if (n.id === 'ptbl') { used.add('k:p'); used.add('m:tbl'); }
        else if (n.id) used.add('k:' + n.id);
        (n.mods || []).forEach(m => used.add('m:' + m));
        if (n.edge) used.add('g:edge');
      } else if (n.craft === 'crochet') {
        used.add('c:' + n.id);
        if (n.id === 'ch' && n.turning) used.add('x:turning');
        if (n.id === 'inc' || n.id === 'dec') used.add('c:sc');
        (n.mods || []).forEach(m => used.add('x:' + m));
        if (n.loc) noteLoc(n.loc);
      }
    };
    const noteLoc = loc => {
      if (loc.kind === 'fromHook') used.add('x:fromHook');
      if (loc.kind === 'sp') used.add('x:chsp');
      if (loc.kind === 'ring') used.add('c:ring');
    };
    for (const e of result.entries) {
      if (e.kind !== 'row') continue;
      e.tree.forEach(walk);
      if (e.edgeL) walk(e.edgeL);
      if (!e.isRound && result.craft === 'knit') used.add('g:' + e.side);
      if (e.isRound) used.add('g:rnd');
    }
    if (result.craft === 'crochet') used.add('x:st');
  }

  function flatten(nodes) {
    const out = [];
    for (const n of nodes) {
      if (n.kind === 'group' && !n.cluster && n.times != null) {
        if (n.chartLabel) out.push({ kind: 'leaf', chartref: true, labelOnly: true, text: n.chartLabel + ':' });
        n.iterations.forEach(it => out.push(...flatten(it)));
      }
      else out.push(n);
    }
    return out;
  }

  function sameRun(a, b, keepEdges) {
    if (a.kind !== 'leaf' || b.kind !== 'leaf' || a.unresolved || b.unresolved || a.unknown || b.unknown) return false;
    if (keepEdges && !!a.edge !== !!b.edge) return false;
    if (a.craft === 'knit' && b.craft === 'knit') {
      if (a.inclRH || b.inclRH) return false;
      return a.id === b.id && ['k', 'p', 'ktbl', 'ptbl'].includes(a.id) && (a.mods || []).join() === (b.mods || []).join();
    }
    if (a.craft === 'crochet' && b.craft === 'crochet') {
      if (a.id !== b.id) return false;
      if (['inc', 'dec', 'sc2tog', 'hdc2tog', 'dc2tog', 'dc3tog', 'sk'].includes(a.id)) return true;
      return a.loc && b.loc && a.loc.kind === 'next' && b.loc.kind === 'next' && (a.per || 1) === 1 && (b.per || 1) === 1
        && (a.mods || []).join() === (b.mods || []).join();
    }
    return false;
  }

  function mergeLeaves(leaves, keepEdges) {
    const out = [];
    for (const l of leaves) {
      const prev = out[out.length - 1];
      if (prev && sameRun(prev, l, keepEdges)) {
        const p = { ...prev };
        if (p.craft === 'crochet' && p.loc && !['inc', 'dec', 'sk'].includes(p.id) && !/tog$/.test(p.id)) p.loc = { ...p.loc, n: p.loc.n + l.loc.n };
        else p.n = (p.n || 1) + (l.n || 1);
        if (!l.edge) delete p.edge;
        out[out.length - 1] = p;
      } else out.push(l);
    }
    return out.filter(l => !(l.kind === 'leaf' && l.craft === 'knit' && l.n === 0 && !l.unresolved));
  }

  /** Turn a row into a list of display segments: {text, key, cls}. */
  function renderRow(entry, result, opts = {}) {
    if (entry.written) return [{ text: entry.written }];
    const style = opts.style || 'abbr';
    const keepEdges = !!opts.keepEdges;
    // The right edge goes before a remark that ends the row ("Knit (garter border)").
    let tail = entry.tree.length;
    while (tail > 0 && entry.tree[tail - 1].remark) tail--;
    const nodes = [...(entry.edgeL ? [entry.edgeL] : []), ...entry.tree.slice(0, tail), ...(entry.edgeR ? [entry.edgeR] : []), ...entry.tree.slice(tail)];
    const mode = opts.repeats || 'auto';
    if (mode === 'auto') {
      // Write repeats out in full unless that makes the row too long to follow.
      const full = renderNodes(nodes, result, { style, keepEdges, grouped: false });
      if (full.length <= AUTO_EXPAND_MAX) return full;
      return renderNodes(nodes, result, { style, keepEdges, grouped: true });
    }
    return renderNodes(nodes, result, { style, keepEdges, grouped: mode === 'group' });
  }

  const AUTO_EXPAND_MAX = 10;

  function samePasses(g, result, o) {
    if (!g.iterations || g.iterations.length < 2) return true;
    const sig = it => mergeLeaves(flatten(it), o.keepEdges).map(l => l.kind === 'leaf' ? leafSeg(l, result, o.style).text : '#').join('|');
    const first = sig(g.iterations[0]);
    return g.iterations.every(it => sig(it) === first);
  }

  /** Fold repeating runs back into groups: k2, p2, k2, p2, … → (k2, p2) 24 times. */
  function compressRuns(list, result, style) {
    const sig = list.map(l => l.kind === 'leaf' ? leafSeg(l, result, style).text + (l.edge ? '|e' : '') : null);
    const same = (a, b, p) => { for (let j = 0; j < p; j++) if (sig[a + j] == null || sig[a + j] !== sig[b + j]) return false; return true; };
    const out = [];
    let i = 0;
    while (i < list.length) {
      let best = null;
      for (let p = 1; p <= 8 && i + 2 * p <= list.length; p++) {
        let k = 1;
        while (i + (k + 1) * p <= list.length && same(i, i + k * p, p)) k++;
        const covers = k * p;
        if (k >= 2 && (k >= 3 || p >= 2) && covers >= 4 && (!best || covers > best.k * best.p)) best = { p, k };
      }
      if (best) {
        out.push({ kind: 'group', iterations: [list.slice(i, i + best.p)], times: best.k });
        i += best.k * best.p;
      } else out.push(list[i++]);
    }
    return out;
  }

  function renderNodes(nodes, result, o) {
    let list;
    if (o.grouped) {
      // Keep groups; merge leaves between them.
      list = [];
      let run = [];
      const flush = () => { list.push(...compressRuns(mergeLeaves(run, o.keepEdges), result, o.style)); run = []; };
      for (const n of nodes) {
        // A repeat that boils down to one run of plain stitches reads better flat: (p1) 16 times → p16.
        const collapses = n.kind === 'group' && !n.cluster && n.times != null && (mergeLeaves(flatten([n]), o.keepEdges).length === 1 || !samePasses(n, result, o));
        const oneRun = n.kind === 'group' && n.chartLabel && n.times != null && mergeLeaves(flatten(n.iterations.flat()), o.keepEdges).length === 1;
        if (oneRun) { flush(); list.push({ kind: 'leaf', chartref: true, labelOnly: true, text: n.chartLabel + ':' }, ...mergeLeaves(flatten(n.iterations.flat()), o.keepEdges)); }
        else if (n.kind === 'group' && (n.chartLabel || (!collapses && (n.cluster || n.times == null || (n.times > 1 && !n.flat))))) { flush(); list.push(n); }
        else if (n.kind === 'group') run.push(...flatten([n]));
        else run.push(n);
      }
      flush();
    } else {
      list = mergeLeaves(flatten(nodes), o.keepEdges);
    }
    const segs = [];
    for (const n of list) {
      if (n.kind === 'group') {
        const inner = renderNodes(n.iterations[0] || [], result, { ...o, grouped: true });
        const innerText = joinSegs(inner);
        let text;
        if (n.cluster) text = `(${innerText}) ${locText(n.cluster, result, o.style, true)}`;
        else if (n.times == null) text = `(${innerText}) ${repText(n.rep)}`;
        else text = `(${innerText}) ${n.times} ${plural(n.times, 'time')}`;
        const bare = n.chartLabel && n.times === 1;
        if (bare) text = innerText;
        if (n.chartLabel) text = `${n.chartLabel}: ${text}`;
        segs.push({ text, cls: 'group', inner, times: n.times, label: n.chartLabel ? n.chartLabel + ':' : null, bare });
      } else {
        segs.push(leafSeg(n, result, o.style));
      }
    }
    return segs;
  }

  /** Join segments: a chart label ("Chart A row 1:") runs straight into what follows. */
  // A remark that ends the row reads as an aside: "k23 (garter border)", not "k23, (garter border)".
  function sepAfter(seg, next, isLast) {
    if (seg && seg.cls === 'chartref' && /:$/.test(seg.text)) return ' ';
    return next && next.cls === 'remark' && isLast ? ' ' : ', ';
  }
  function joinSegs(segs) { return segs.map((s, i) => s.text + (i < segs.length - 1 ? sepAfter(s, segs[i + 1], i + 1 === segs.length - 1) : '')).join(''); }

  function chartToPhrase(to) {
    const ord = k => { const v = k % 100; return k + (v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][k % 10] || 'th'); };
    const span = String(to).match(/^c(\d+)$/);
    if (span) return `over ${span[1]} sts`;
    return to === 'last' ? 'to the last marker' : to === 'next' ? 'to the next marker' : !to || to === 'end' ? 'to the end' : `to the ${ord(+to)} marker`;
  }

  function repText(rep) {
    if (!rep) return '';
    if (rep.mode === 'chartto') return 'repeat ' + chartToPhrase(rep.to);
    if (rep.mode === 'last') return `repeat to the last ${rep.n} st${rep.n === 1 ? '' : 's'}`;
    return 'repeat to the end';
  }

  function fillText(fill, words) {
    if (fill && fill.marker) {
      const mk = fill.lastMarker ? 'the last marker' : words ? 'the next marker' : 'marker';
      return fill.last ? `to ${fill.last} ${plural(fill.last, 'st')} before ${mk}` : `to ${mk}`;
    }
    if (!fill || !fill.last) return words ? 'to the end' : 'to end';
    return `to last ${fill.last} ${plural(fill.last, 'st')}`;
  }

  function leafSeg(n, result, style) {
    const words = style === 'words';
    if (n.unknown) return { text: n.text, cls: 'unknown', key: null };
    if (n.remark) return { text: `(${n.text})`, cls: 'remark', key: null };
    if (n.chartref && n.labelOnly) return { text: n.text, cls: 'chartref', key: null };
    if (n.chartref) {
      const to = n.to ? ' ' + chartToPhrase(n.to) : '';
      const where = !n.where ? '' : n.to ? ` (${n.where})` : /^(?:each|both)\b/.test(n.where) ? ` on ${n.where}` : ` on the ${n.where.replace(/^the\s+/, '')}`;
      return { text: `Chart ${n.chart}${n.row ? ' row ' + n.row : ''}${to}${where}`, cls: 'chartref', key: null };
    }
    if (n.check) return { text: `(${n.text}${n.ok === true ? ' ✓' : n.ok === false ? ' ⚠' : ''})`, cls: 'remark check ' + (n.ok === false ? 'bad' : 'good'), key: null };
    if (n.craft === 'crochet') return crochetSeg(n, result, words);
    if (n.unresolved && !n.id) return { text: n.text, cls: 'unresolved' };
    const id = n.id;
    const d = id === 'cable' ? null : KNIT[id];
    const modsAbbr = (n.mods || []).filter(m => m !== 'tbl').map(m => ' ' + m).join('');
    const modsWords = (n.mods || []).filter(m => m !== 'tbl').map(m => ' ' + KNIT_MODS[m].words).join('');
    const tblA = (n.mods || []).includes('tbl') ? ' tbl' : '';
    const tblW = (n.mods || []).includes('tbl') ? ' through the back loop' : '';
    const cls = clsFor(id) + (n.edge ? ' edge' : '');
    const key = id === 'cable' ? 'cable:' + n.cable.text : 'k:' + (id === 'ktbl' ? 'k' : id === 'ptbl' ? 'p' : id);
    let text;
    if (n.unresolved) {
      const nm = words ? (d?.words || id) : (id === 'ktbl' ? 'k tbl' : id === 'ptbl' ? 'p tbl' : id === 'bo' ? 'BO' : id);
      return { text: `${nm} ${fillText(n.fill, words)}`, cls: cls + ' unresolved', key };
    }
    const cnt = n.n;
    if (id === 'cable') {
      text = words ? `cable ${n.cable.n} ${n.cable.dir} (${n.cable.text})` : n.cable.text;
      if (cnt > 1) text += ` ${cnt} times`;
      return { text, cls, key };
    }
    if (id === 'k' || id === 'p') text = (words ? `${d.words} ${cnt}` : `${id}${cnt}`) + (n.inclRH ? ' (counting the st already on the right needle)' : '');
    else if (id === 'ktbl' || id === 'ptbl') text = words ? `${id[0] === 'k' ? 'knit' : 'purl'} ${cnt} through the back loop` : `${id[0]}${cnt} tbl`;
    else if (id === 'sl') text = words ? `slip ${cnt}${modsWords}` : `sl${cnt}${modsAbbr}`;
    else if (id === 'bo') text = (words ? `bind off ${cnt}` : `BO ${cnt}`) + (n.fill || n.rhNoted ? '' : rhNote(words));
    else if (id === 'bo3n') text = (words ? `3-needle bind off ${cnt}` : `3-needle BO ${cnt}`) + (n.rhNoted ? '' : rhNote(words));
    else if (id === 'spare') text = `put ${cnt} ${plural(cnt, 'st', 'sts')} on a spare needle`;
    else if (id === 'mvrh') text = 'slip the st on the right needle to the other end of the main needle';
    else if (id === 'kspare') text = words ? `knit ${cnt} (all the stitches on the spare needle)` : `k${cnt} (all sts on the spare needle)`;
    else if (id === 'pu') text = `pick up and knit ${cnt} ${plural(cnt, words ? 'stitch' : 'st', words ? 'stitches' : 'sts')}`
      + (n.where ? ' ' + n.where.replace(/\bchain ([a-z0-9])\b/g, (m, c) => 'Chain ' + c.toUpperCase()).replace(/\bbo\b/g, 'BO') : '');
    else if (id === 'turn') text = 'turn';
    else if (id === 'noturn') text = 'don\'t turn';
    else if (id === 'co') text = words ? `cast on ${cnt}` : `CO ${cnt}`;
    else {
      text = (words ? d.words + tblW + modsWords : id + tblA + modsAbbr);
      if (cnt > 1) text += ` ${cnt} times`;
    }
    return { text, cls, key };
  }

  function rhNote(words) { return words ? ' (1 stitch stays on the right needle)' : ' (1 st stays on right needle)'; }

  function clsFor(id) {
    const d = KNIT[id];
    if (!d) return id === 'cable' ? 'cable' : '';
    if (d.zero) return 'marker';
    const net = d.faces.length - d.consumes - (d.removes || 0);
    if (id === 'yo') return 'inc yo';
    if (net > 0) return 'inc';
    if (net < 0 || id === 'bo') return 'dec';
    if (id === 'p' || id === 'ptbl') return 'purl';
    return 'knit';
  }

  function cName(id, result, words) {
    const d = CROCHET[id];
    if (!d) return id;
    const uk = result.terms === 'uk';
    return words ? (uk ? d.ukWords : d.usWords) : (uk ? d.uk : d.us);
  }

  function locText(loc, result, style, isCluster) {
    const words = style === 'words';
    const st = words ? 'stitch' : 'st', sts = words ? 'stitches' : 'sts';
    switch (loc.kind) {
      case 'next': return loc.n === 1 ? `in next ${st}` : `in each of next ${loc.n} ${sts}`;
      case 'same': return `in same ${st}`;
      case 'ring': return words ? 'in the magic ring' : 'in ring';
      case 'fromHook': return `in ${ordinal(loc.n)} ch from hook`;
      case 'sp': return loc.size ? `in next ch-${loc.size} ${words ? 'space' : 'sp'}` : `in next ${words ? 'chain space' : 'ch-sp'}`;
      case 'fill': return `in each ${st} ${loc.last ? `to last ${loc.last} ${plural(loc.last, st, sts)}` : (words ? 'to the end' : 'to end')}`;
      default: return '';
    }
  }

  function crochetSeg(n, result, words) {
    const name = cName(n.id, result, words);
    const st = words ? 'stitch' : 'st', sts = words ? 'stitches' : 'sts';
    const mods = (n.mods || []).map(m => words ? (m === 'blo' ? ' in back loop only' : ' in front loop only') : ' ' + m).join('');
    const key = 'c:' + n.id;
    const cls = ['inc'].includes(n.id) ? 'inc' : (['dec', 'sc2tog', 'hdc2tog', 'dc2tog', 'dc3tog'].includes(n.id) ? 'dec' : (n.id === 'ch' || n.id === 'sk' ? 'chain' : (['turn', 'fo', 'join', 'ring'].includes(n.id) ? 'marker' : 'knit')));
    if (n.unresolved) {
      const last = n.fill ? n.fill.last : n.loc?.last;
      return { text: `${name}${mods} in each ${st} ${last ? `to last ${last} ${plural(last, st, sts)}` : 'to end'}`, cls: cls + ' unresolved', key };
    }
    let text;
    switch (n.id) {
      case 'turn': case 'fo': text = name; break;
      case 'ring': text = words ? 'make a magic ring' : 'magic ring'; break;
      case 'join': text = words ? `slip stitch into the first stitch to join` : `join (${cName('slst', result)} in first ${st})`; break;
      case 'ch':
        text = `${name} ${n.n}`;
        if (n.turning) text += words ? ' (turning chain; does not count as a stitch)' : ' (turning ch, doesn\'t count as a st)';
        else if (n.countsAs) text += ` (counts as first ${cName(n.countsAs, result, words) || n.countsAs})`;
        break;
      case 'sk': text = n.n === 1 ? `${name} next ${st}` : `${name} next ${n.n} ${sts}`; break;
      case 'inc': {
        const sc = cName('sc', result, words);
        text = words ? (n.n === 1 ? `increase (2 ${sc} in next stitch)` : `increase in each of next ${n.n} stitches (2 ${sc} in each)`)
                     : (n.n === 1 ? 'inc' : `inc in each of next ${n.n} sts`);
        break;
      }
      case 'dec': case 'sc2tog': case 'hdc2tog': case 'dc2tog': case 'dc3tog':
        text = n.n === 1 ? name : `${name} ${n.n} times`;
        break;
      default: {
        const per = n.per || 1;
        const loc = n.loc;
        const prefix = per > 1 ? `${per} ${name}` : name;
        text = `${prefix}${mods} ${locText(loc, result, words ? 'words' : 'abbr')}`;
      }
    }
    return { text, cls, key };
  }

  function rowLabel(e, result) {
    const word = e.isRound ? 'Rnd' : 'Row';
    if (e.label && e.label !== 'Next') return e.label;
    if (e.prefix && e.num != null) return `${e.prefix} ${word.toLowerCase()} ${e.num}`;
    if (e.num == null) return e.label === 'Next' ? `Next ${e.isRound ? 'rnd' : 'row'}` : word;
    return `${word} ${e.num}`;
  }

  /** The key: only the abbreviations this pattern uses, in a sensible order. */
  // Group by the underlying operation so US/UK labels keep the same meaning.
  const glossaryGroups = [
    ['Basic stitches', 'k p sl sc hdc dc tr dtr slst ch'],
    ['Increases', 'inc yo m1 m1l m1r m1p kfb pfb'],
    ['Decreases', 'dec k2tog k3tog p2tog p3tog ssk sssk ssp skp sk2p s2kp psso p2sso sc2tog hdc2tog dc2tog dc3tog'],
    ['Markers & orientation', 'pm sm rm m bor rs ws rnd turn noturn'],
    ['Starting, joining & finishing', 'co bo pu bo3n join ring fo'],
    ['Cables & texture', 'rt lt mb fpdc bpdc'],
    ['Stitch placement', 'ktbl ptbl tbl wyib wyif kwise pwise spare mvrh kspare blo flo chsp fromhook turning sk'],
    ['Pattern notation', 'st sts edge rep rem beg cont patt rnds tog alt foll prev']
  ];
  function groupGlossary(items) {
    const bins = glossaryGroups.map(([label]) => ({ label, items: [] }));
    bins.push({ label: 'Other terms', items: [] });
    for (const item of items) {
      const token = (item.id ? item.id.slice(item.id.indexOf(':') + 1) : item.abbr || '').toLowerCase();
      const word = item.id?.startsWith('cable:') ? 'rt' : token;
      const n = glossaryGroups.findIndex(([, words]) => words.split(' ').includes(word));
      bins[n < 0 ? bins.length - 1 : n].items.push(item);
    }
    for (const bin of bins) bin.items.sort((a, b) => (a.abbr || '').localeCompare(b.abbr || '', 'en', { sensitivity: 'base', numeric: true }));
    return bins.filter(bin => bin.items.length);
  }

  function buildKey(result) {
    const out = [];
    const uk = result.terms === 'uk';
    const order = [...result.used];
    const rank = k => k.startsWith('g:') ? 3 : k.startsWith('m:') || k.startsWith('x:') ? 2 : 1;
    order.sort((a, b) => rank(a) - rank(b));
    for (const k of order) {
      const [type, id] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
      const before = out.length;
      if (type === 'k' && KNIT[id]) out.push({ abbr: KNIT[id].abbr || (id === 'bo' ? 'BO' : id === 'co' ? 'CO' : id), def: KNIT[id].def });
      else if (type === 'm' && KNIT_MODS[id]) out.push({ abbr: id, def: KNIT_MODS[id].def });
      else if (type === 'cable') {
        const m = id.match(/(\d+)\/(\d+)\s*(R|L)/i);
        const dot = id.match(/^[ct](\d+)([fblr])\.?p$/i);   // "c4r.p": we know exactly how it's worked
        const c = m ? { n: +m[1] + +m[2], dir: m[3].toUpperCase() === 'L' ? 'front' : 'back' }
                : dot ? { n: +dot[1], dir: /[fl]/i.test(dot[2]) ? 'front' : 'back', purl: true }
                : { n: +(id.match(/\d+/) || [4])[0], dir: /[fl]$/i.test(id) ? 'front' : 'back' };
        const vague = !dot && (/^t/i.test(id) || /p/i.test(id.replace(/^\d\/\d\s*/, '').slice(1)));
        out.push({ abbr: id, def: cableDef(c) + (vague ? ' (Twist or purl crosses vary between patterns; check your pattern\'s notes.)' : '') });
      }
      else if (type === 'c' && CROCHET[id]) {
        const d = CROCHET[id];
        let def = d.def;
        const name = uk ? d.uk : d.us, full = uk ? d.ukWords : d.usWords;
        if (d.alt) def += ' ' + (uk ? d.alt.uk : d.alt.us) + '.';
        const lead = full !== name && !def.toLowerCase().startsWith(full.toLowerCase()) ? `${cap(full)}. ` : '';
        out.push({ abbr: name, def: lead + def });
      }
      else if (type === 'x' && CROCHET_EXTRA[id]) out.push({ abbr: { st: 'st', blo: 'blo', flo: 'flo', chsp: 'ch-sp', fromHook: '…from hook', turning: 'turning ch' }[id], def: CROCHET_EXTRA[id].def });
      else if (type === 'g' && GENERAL[id]) out.push({ abbr: id === 'rnd' ? 'Rnd' : id === 'edge' ? 'edge sts' : id, def: GENERAL[id].def });
      if (out.length > before) out[out.length - 1].id = k;
    }
    return out;
  }

  function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }

  function checkText(e) {
    const says = e.edges ? `The pattern says you should have ${e.n - e.edges} sts now (${e.n} with your edge sts)` : `The pattern says you should have ${e.n} sts now`;
    if (e.ok === true) return `✓ ${says}. That matches my count.`;
    if (e.ok === false) return `⚠ ${says}, but I count ${e.have}.`;
    return `${says}.`;
  }

  /** Plain-text version for copying. */
  function toText(result, opts = {}) {
    const lines = [];
    const info = result.info;
    if (info) {
      if (info.title) lines.push(info.title);
      lines.push(...info.about);
      info.fields.forEach(f => {
        const label = f.of ? `${f.label} (${f.of})` : f.label;
        if (f.items.length > 1 || (f.details && f.details.some(d => d.length)))
          lines.push(`${label}:`, ...f.items.flatMap((x, i) => [`  • ${x}`, ...((f.details && f.details[i]) || []).map(d => `      ${d}`)]));
        else lines.push(`${label}: ${f.value}`);
      });
      lines.push('');
    }
    for (const e of result.entries) {
      if (e.kind === 'heading') lines.push('', e.text);
      else if (e.kind === 'note') lines.push(e.text);
      else if (e.kind === 'warning') lines.push('⚠ ' + e.text);
      else if (e.kind === 'castOn') lines.push(e.raw || (e.ring ? 'Make a magic ring.' : e.foundation ? `Chain ${e.n}.` : `Cast on ${e.n} sts.`));
      else if (e.kind === 'check') lines.push(checkText(e));
      else if (e.kind === 'figures') lines.push(figuresText(e));
      else if (e.kind === 'until') lines.push(`Repeat ${e.round ? 'Rnds' : 'Rows'} ${e.a}–${e.b} ${e.text}.`);
      else if (e.kind === 'row') {
        const segs = renderRow(e, result, opts);
        const side = e.isRound || result.craft === 'crochet' || !e.side ? '' : ` (${e.side})`;
        const count = e.count != null ? ` (${e.count} sts)` : '';
        const rep = e.repeat ? `   [repeat ${e.repeat.iter} of ${e.repeat.total}]` : '';
        lines.push(`${rowLabel(e, result)}${side}: ${joinSegs(segs)}${count}${rep}`);
        (e.howto || []).forEach(h => lines.push('   ℹ ' + h));
        e.warnings.forEach(w => lines.push('   ⚠ ' + w));
      }
    }
    if (result.assumptions.length) {
      lines.push('', 'NOTES');
      result.assumptions.forEach(a => lines.push('• ' + a));
    }
    const key = buildKey(result);
    if (key.length) {
      lines.push('', 'ABBREVIATIONS');
      key.forEach(k => lines.push(`${k.abbr}: ${k.def}`));
    }
    return lines.join('\n').trim();
  }

  const api = { sepAfter, chartToText, GRID_SYMBOLS, sortPattern, renderRow, buildKey, groupGlossary, toText, rowLabel, checkText, parseInstruction, detectCraft, detectTerms };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StitchSort = api;
})(typeof window !== 'undefined' ? window : globalThis);
