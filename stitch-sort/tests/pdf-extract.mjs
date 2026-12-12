// Extracts a PDF's text items (with positions) as JSON, the same way the app's PDF reader sees them,
// so a pattern PDF can join the test corpus. Run through tests/add-pdf.sh, which downloads pdf.js first.
//   jsc -m tests/pdf-extract.mjs -- pattern.pdf out.pdf.json
// pdf.js expects a browser; JavaScriptCore's shell has none of that, so the bits it needs are filled in below.
globalThis.DOMException = class DOMException extends Error { constructor(m, n) { super(m); this.name = n || 'Error'; } };
globalThis.console = globalThis.console || { log: print, warn: () => {}, error: () => {}, info: () => {} };
globalThis.console.warn = () => {}; globalThis.console.info = () => {};
globalThis.setTimeout = globalThis.setTimeout || ((f) => Promise.resolve().then(f));
globalThis.structuredClone = (v) => clone(v, new Map());
function clone(x, seen) {
  if (x === null || typeof x !== 'object') return x;
  if (seen.has(x)) return seen.get(x);
  if (ArrayBuffer.isView(x)) return x.slice();
  if (x instanceof ArrayBuffer) return x.slice(0);
  if (x instanceof Map) { const m = new Map(); seen.set(x, m); x.forEach((v, k) => m.set(clone(k, seen), clone(v, seen))); return m; }
  if (x instanceof Set) { const m = new Set(); seen.set(x, m); x.forEach(v => m.add(clone(v, seen))); return m; }
  if (x instanceof Error) return new Error(x.message);
  const out = Array.isArray(x) ? [] : (Object.getPrototypeOf(x) === null ? Object.create(null) : {});
  seen.set(x, out);
  for (const k of Object.keys(x)) { if (typeof x[k] !== 'function') out[k] = clone(x[k], seen); }
  return out;
};
globalThis.self = globalThis;
globalThis.URLSearchParams = class URLSearchParams {
  constructor(init) { this._e = []; if (typeof init === 'string') init.replace(/^\?/, '').split('&').filter(Boolean).forEach(p => { const [k, v = ''] = p.split('='); this._e.push([decodeURIComponent(k), decodeURIComponent(v)]); }); }
  append(k, v) { this._e.push([String(k), String(v)]); }
  delete(k, v) { this._e = this._e.filter(([a, b]) => !(a === String(k) && (v === undefined || b === String(v)))); }
  get(k) { const e = this._e.find(([a]) => a === k); return e ? e[1] : null; }
  getAll(k) { return this._e.filter(([a]) => a === k).map(e => e[1]); }
  has(k, v) { return this._e.some(([a, b]) => a === k && (v === undefined || b === String(v))); }
  set(k, v) { this.delete(k); this.append(k, v); }
  sort() { this._e.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0); }
  forEach(f, t) { this._e.forEach(([k, v]) => f.call(t, v, k, this)); }
  keys() { return this._e.map(e => e[0])[Symbol.iterator](); }
  values() { return this._e.map(e => e[1])[Symbol.iterator](); }
  entries() { return this._e.map(e => [...e])[Symbol.iterator](); }
  [Symbol.iterator]() { return this.entries(); }
  get size() { return this._e.length; }
  toString() { return this._e.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&'); }
};
globalThis.URL = globalThis.URL || class URL { constructor(u, b) { this.href = String(u); this.searchParams = new URLSearchParams(); } toString() { return this.href; } static createObjectURL() { return ''; } static revokeObjectURL() {} };
globalThis.TextDecoder = globalThis.TextDecoder || class { constructor(e) { this.e = e; } decode(b) { if (!b) return ''; let s = ''; const u = b instanceof Uint8Array ? b : new Uint8Array(b.buffer || b); for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); try { return decodeURIComponent(escape(s)); } catch (e) { return s; } } };
globalThis.TextEncoder = globalThis.TextEncoder || class { encode(s) { const t = unescape(encodeURIComponent(s)); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; } };
globalThis.AbortSignal = class AbortSignal { constructor() { this.aborted = false; this._l = []; } addEventListener(t, f) { this._l.push(f); } removeEventListener() {} throwIfAborted() {} };
globalThis.AbortController = class AbortController { constructor() { this.signal = new AbortSignal(); } abort() { this.signal.aborted = true; this.signal._l.forEach(f => f()); } };
globalThis.ReadableStream = class ReadableStream {
  constructor(src = {}, strategy = {}) {
    this._q = []; this._done = false; this._err = null; this._waiters = []; this._src = src;
    const hwm = strategy.highWaterMark ?? 1;
    const self = this;
    this._c = {
      enqueue(c) { self._q.push(c); self._wake(); },
      close() { self._done = true; self._wake(); },
      error(e) { self._err = e; self._wake(); },
      get desiredSize() { return hwm - self._q.length; },
    };
    this._started = false; this._pulling = false;
    Promise.resolve().then(() => src.start && src.start(this._c)).then(() => { this._started = true; this._pull(); });
  }
  _wake() { const w = this._waiters; this._waiters = []; w.forEach(f => f()); }
  _pull() { if (!this._started || this._pulling || !this._src.pull || this._done || this._err || this._c.desiredSize <= 0) return; this._pulling = true; Promise.resolve(this._src.pull(this._c)).then(() => { this._pulling = false; if (this._waiters.length) this._pull(); }); }
  getReader() {
    const s = this;
    return {
      async read() {
        for (;;) {
          if (s._err) throw s._err;
          if (s._q.length) { const v = s._q.shift(); s._pull(); return { value: v, done: false }; }
          if (s._done) return { value: undefined, done: true };
          await new Promise(r => { s._waiters.push(r); s._pull(); });
        }
      },
      cancel(r) { s._src.cancel && s._src.cancel(r); return Promise.resolve(); },
      releaseLock() {},
    };
  }
};
globalThis.navigator = globalThis.navigator || { userAgent: 'jsc', platform: '', language: 'en' };
globalThis.queueMicrotask = globalThis.queueMicrotask || (f => Promise.resolve().then(f));
globalThis.console.log = () => {};   // pdf.js chatters ("Warning: …"); the JSON is written to a file instead

const W = await import('./.pdfjs/pdf.worker.mjs');
globalThis.pdfjsWorker = W;
const lib = await import('./.pdfjs/pdf.mjs');
const [path, outPath] = globalThis.arguments;
const data = new Uint8Array(readFile(path, 'binary'));
const doc = await lib.getDocument({ data, isEvalSupported: false, disableFontFace: true }).promise;
const pages = [];
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  pages.push({ width: vp.width, height: vp.height, items: tc.items.map(i => ({ str: i.str, transform: i.transform, width: i.width, height: i.height })) });
}
writeFile(outPath, JSON.stringify(pages));
print(`${doc.numPages} page${doc.numPages === 1 ? '' : 's'}, ${pages.reduce((n, p) => n + p.items.length, 0)} text pieces`);
