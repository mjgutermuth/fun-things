// No Node needed: runs in macOS's JavaScriptCore. Network calls are faked.
import worker, { parsePost } from '../worker/src/index.js';

let failed = 0, count = 0;
const log = globalThis.print ?? console.log;
function eq(name, got, want) {
  count++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failed++; log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); }
}

const errors = [];
globalThis.console = { ...globalThis.console, error: (...a) => errors.push(a.join(' ')) };
globalThis.Response = class {
  constructor(body, init = {}) { this.body = body; this.status = init.status ?? 200; this.ok = this.status < 300; }
  async json() { return JSON.parse(this.body); }
  async text() { return this.body; }
};

for (const [link, code] of [
  ['https://www.instagram.com/reel/DglAPn_zw6I/?jplx=NTc4MTIwNjQ2YQ==', 'DglAPn_zw6I'],
  ['https://www.instagram.com/p/BsOGulcndj-/', 'BsOGulcndj-'],
  ['instagram.com/reels/DglAPn_zw6I', 'DglAPn_zw6I'],
  ['  https://www.instagram.com/some.cook/reel/DglAPn_zw6I/  ', 'DglAPn_zw6I'],
  ['https://www.instagram.com/some.cook/', null],
  ['https://www.instagram.com/share/reel/BAabc123', null],
  ['https://evil.com/?x=instagram.com/p/DglAPn_zw6I/', null],
  ['https://instagram.com.evil.com/p/DglAPn_zw6I/', null],
  ['', null], [undefined, null],
]) {
  eq(`worker link ${link}`, parsePost(link)?.code ?? null, code);
  eq(`page link ${link}`, postCode(link), code);
}
eq('tracking dropped', parsePost('https://www.instagram.com/reel/DglAPn_zw6I/?x=1').url, 'https://www.instagram.com/reel/DglAPn_zw6I/');

const recipe = {
  isRecipe: true, title: 'Soup', titleInferred: false, servings: '2', prepTime: null, cookTime: null, totalTime: null,
  ingredientGroups: [{ name: 'Broth', items: [{ amount: '3', item: 'garlic cloves', note: 'minced' }, { amount: null, item: 'salt', note: null }] }],
  steps: [{ title: 'Simmer', text: 'Simmer it all.' }], notes: [], checks: ['No amount for the salt.'],
};
const post = { caption: 'soup!', ownerUsername: 'cook', timestamp: 't' };
const env = { APIFY_TOKEN: 'a', ANTHROPIC_API_KEY: 'c', PASSCODE: 'p' };
let calls;
function fake(apify, claude) {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const [status, data] = url.includes('apify.com') ? apify : claude;
    return new Response(JSON.stringify(data), { status });
  };
}
const reply = (r, stop_reason = 'end_turn') => [200, { stop_reason, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(r) }] }];
async function call(body, e = env) {
  const res = await worker.fetch({ method: 'POST', json: async () => body }, e);
  return { status: res.status, ...(await res.json()) };
}
const good = { url: 'https://www.instagram.com/reel/DglAPn_zw6I/?x=1', passcode: 'p' };

fake([201, [post]], reply(recipe));
let r = await call(good);
eq('success', [r.status, r.recipe, r.source.username, r.source.code, r.source.caption], [200, recipe, 'cook', 'DglAPn_zw6I', 'soup!']);
eq('scrapes one clean link', calls[0].body, { directUrls: ['https://www.instagram.com/reel/DglAPn_zw6I/'], resultsType: 'posts', resultsLimit: 1 });
eq('default model', calls[1].body.model, 'claude-opus-5-6');
eq('caption sent', calls[1].body.messages[0].content.includes('soup!'), true);
await call(good, { ...env, CLAUDE_MODEL: 'claude-haiku-5-5' });
eq('model override', calls[3].body.model, 'claude-haiku-5-5');

fake([201, [post]], reply(recipe));
r = await call({ ...good, passcode: 'nope' });
eq('wrong passcode spends nothing', [r.status, r.code, calls.length], [401, 'passcode', 0]);
r = await call({ ...good, url: 'https://example.com' });
eq('bad link spends nothing', [r.status, calls.length], [400, 0]);
r = await call({ url: good.url }, { ...env, PASSCODE: undefined });
eq('unset passcode never means open', [r.status, calls.length], [500, 0]);

for (const [displayUrl, want] of [
  ['https://scontent-mia5-2.cdninstagram.com/v/a.jpg?x=1', 'https://scontent-mia5-2.cdninstagram.com/v/a.jpg?x=1'],
  ['https://evil.com/cdninstagram.com/a.jpg', null], ['javascript:alert(1)', null], [undefined, null],
]) {
  fake([201, [{ ...post, displayUrl }]], reply(recipe));
  r = await call(good);
  eq(`image ${displayUrl}`, [r.status, r.source.imageUrl], [200, want]);
}

for (const [name, apify, claude, status, n] of [
  ['private post', [201, [{ error: 'not_found' }]], null, 404, 1],
  ['empty result', [201, []], null, 404, 1],
  ['no caption', [201, [{ ...post, caption: '' }]], null, 422, 1],
  ['apify out of credit', [402, {}], null, 502, 1],
  ['not a recipe', [201, [post]], reply({ ...recipe, isRecipe: false }), 422, 2],
  ['claude refusal', [201, [post]], reply(recipe, 'refusal'), 502, 2],
  ['claude schema failure', [201, [post]], reply(recipe, 'schema_enforcement_failed'), 502, 2],
  ['claude busy', [201, [post]], [529, {}], 503, 2],
]) {
  fake(apify, claude);
  r = await call(good);
  eq(name, [r.status, !!r.error, calls.length], [status, true, n]);
}

// Free model
let aiCalls;
const ai = result => ({ APIFY_TOKEN: 'a', PASSCODE: 'p', AI: { run: async (model, input) => {
  aiCalls.push({ model, input });
  if (result instanceof Error) throw result;
  return { response: result };
} } });
for (const [name, reply, status] of [
  ['free: object reply', recipe, 200],
  ['free: text reply', JSON.stringify(recipe), 200],
  ['free: broken text', '{"title": "So', 502],
  ['free: no reply', null, 422],
  ['free: not a recipe', { isRecipe: false }, 422],
  ['free: allowance used', new Error('4006: you have used up your daily free allocation of 10,000 neurons'), 503],
  ['free: other failure', new Error("JSON Mode couldn't be met"), 502],
]) {
  aiCalls = [];
  fake([201, [post]], null);
  r = await call(good, ai(reply));
  eq(name, [r.status, aiCalls.length, calls.length], [status, 1, 1]);
  if (status === 200) eq(`${name} recipe`, r.recipe, recipe);
}
aiCalls = [];
r = await call(good, ai({ title: 'Toast', servings: 2, prepTime: 'null', steps: [{ text: 'Toast it.' }], ingredientGroups: [{ items: [{ item: 'bread' }, {}] }] }));
eq('free: gaps filled in', [r.recipe.servings, r.recipe.prepTime, r.recipe.ingredientGroups, r.recipe.notes],
  ['2', null, [{ name: null, items: [{ amount: null, item: 'bread', note: null }] }], []]);
r = await call(good, { APIFY_TOKEN: 'a', PASSCODE: 'p' });
eq('no AI set up', [r.status, r.error], [500, 'The Worker is missing: the AI binding']);
fake([201, [post]], reply(recipe));
aiCalls = [];
r = await call(good, { ...ai(recipe), ANTHROPIC_API_KEY: 'c' });
eq('Claude key wins', [r.status, aiCalls.length, calls.length], [200, 0, 2]);

eq('plain text', recipeToText({ recipe, source: { username: 'cook', url: 'https://x' } }),
  'Soup\nFrom @cook https://x\nserves: 2\n\nINGREDIENTS\n\nBroth\n- 3 garlic cloves, minced\n- salt\n\nMETHOD\n1. Simmer: Simmer it all.\n\nCHECK BEFORE COOKING\n- No amount for the salt.');

log(failed ? `${failed} of ${count} failed` : `all ${count} passed`);
if (failed) throw new Error('tests failed');
