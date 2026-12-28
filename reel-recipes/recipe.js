// Pure helpers, no page access, so tests can load them directly.

// Keep in step with parsePost in worker/src/index.js (tests run both on the same links).
function postCode(link) {
  const m = /^\s*(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/(?:(?!share\/)[\w.]+\/)?(p|reels?|tv)\/([\w-]{5,40})(?:[/?#]|\s*$)/i.exec(String(link ?? ''));
  return m ? m[2] : null;
}

function ingredientText(i) {
  return [i.amount, i.item].filter(Boolean).join(' ') + (i.note ? `, ${i.note}` : '');
}

// Only Whole Foods lives on another site: its online orders go through Amazon.
const STORES = {
  vons: { name: 'Vons', search: 'https://www.vons.com/shop/search-results.html?q=' },
  wholefoods: { name: 'Whole Foods', search: 'https://www.amazon.com/s?i=wholefoods&k=' },
  target: { name: 'Target', search: 'https://www.target.com/s?searchTerm=' },
};

// "soy sauce (low sodium), or tamari" → "soy sauce": extra words give worse store results.
function searchTerm(item) {
  const term = item.replace(/\([^)]*\)/g, ' ').split(/,|;|\s+or\s+|\s+to taste\b|\s+for\s+/i)[0].replace(/\s+/g, ' ').trim();
  return term || item.trim();
}

function storeSearchUrl(store, item) {
  return STORES[store].search + encodeURIComponent(searchTerm(item));
}

// Must match how the Worker tidies ingredient wordings (clean in worker/src/index.js).
function wording(item) {
  return item.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 100);
}

// What to do about an ingredient: 'have', 'low', 'out' (need to buy), or null when we can't say or it's just water.
function stockStatus(item, names, pantry) {
  const key = names[wording(item)];
  if (!key || key === 'water') return null;
  return pantry.find(p => p.key === key)?.status ?? 'out';
}

// Fold a reply from shared storage into this browser's recipes. sent = codes we told it we had.
function mergeRecipes(local, sent, { codes, recipes }) {
  const shared = new Set(codes), asked = new Set(sent);
  const kept = local.filter(e => !(e.synced && asked.has(e.source.code) && !shared.has(e.source.code))); // deleted on another device
  for (const e of kept) if (shared.has(e.source.code)) e.synced = true;
  const have = new Set(kept.map(e => e.source.code));
  const added = recipes.map(r => JSON.parse(r)).filter(e => !have.has(e.source.code))
    .map(e => ({ ...e, ticked: [], synced: true }));
  return [...kept, ...added].sort((a, b) => b.savedAt - a.savedAt);
}

function recipeFacts(r) {
  return [['serves', r.servings], ['prep', r.prepTime], ['cook', r.cookTime], ['total', r.totalTime]]
    .map(([label, value]) => ({ label, value: value || 'not given', missing: !value }));
}

function recipeToText({ recipe: r, source }) {
  const out = [r.title, `From ${source.username ? '@' + source.username + ' ' : ''}${source.url}`];
  const facts = recipeFacts(r).filter(f => !f.missing).map(f => `${f.label}: ${f.value}`);
  if (facts.length) out.push(facts.join(' | '));
  out.push('', 'INGREDIENTS');
  for (const g of r.ingredientGroups) {
    if (g.name) out.push('', g.name);
    for (const i of g.items) out.push(`- ${ingredientText(i)}`);
  }
  out.push('', 'METHOD');
  r.steps.forEach((s, n) => out.push(`${n + 1}. ${s.title ? s.title + ': ' : ''}${s.text}`));
  if (!r.steps.length) out.push('(not given in the post)');
  for (const [heading, list] of [['NOTES', r.notes], ['CHECK BEFORE COOKING', r.checks]]) {
    if (list.length) out.push('', heading, ...list.map(x => `- ${x}`));
  }
  return out.join('\n');
}
