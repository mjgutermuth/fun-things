// Pure helpers, no page access, so tests can load them directly.

// Keep in step with parsePost in worker/src/index.js (tests run both on the same links).
function postCode(link) {
  const m = /^\s*(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/(?:(?!share\/)[\w.]+\/)?(p|reels?|tv)\/([\w-]{5,40})(?:[/?#]|\s*$)/i.exec(String(link ?? ''));
  return m ? m[2] : null;
}

function ingredientText(i) {
  return [i.amount, i.item].filter(Boolean).join(' ') + (i.note ? `, ${i.note}` : '');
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
