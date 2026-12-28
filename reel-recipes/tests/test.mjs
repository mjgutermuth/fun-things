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

for (const [item, want] of [
  ['garlic cloves', 'garlic cloves'], ['soy sauce (low sodium), divided', 'soy sauce'], ['butter or olive oil', 'butter'],
  ['salt to taste', 'salt'], ['orange', 'orange'], ['half and half', 'half and half'], ['(optional)', '(optional)'],
]) eq(`search term ${item}`, searchTerm(item), want);
eq('store search', storeSearchUrl('target', 'salt & pepper'), 'https://www.target.com/s?searchTerm=salt%20%26%20pepper');

// Shared storage, with a stand-in for D1 that knows the Worker's few queries
function fakeDb() {
  const rows = new Map();
  const find = test => [...rows.values()].filter(test);
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a),
    async run() {
      const [kind, id, data] = args;
      if (sql.startsWith('INSERT')) rows.set(`${kind}/${id}`, { kind, id, data });
      else if (sql.startsWith('DELETE')) rows.delete(`${kind}/${id}`);
      else if (!sql.startsWith('CREATE')) throw new Error(sql);
    },
    async all() {
      if (sql.includes('UNION')) return { results: [...new Set([...find(r => r.kind === 'pantry').map(r => r.id), ...find(r => r.kind === 'name').map(r => r.data)])].map(key => ({ key })) };
      const ids = args[1] && JSON.parse(args[1]);
      return { results: find(r => r.kind === args[0] && (!ids || ids.includes(r.id))) };
    },
  });
  return { rows, prepare: sql => prepare(sql), batch: async list => { for (const s of list) await s.run(); } };
}
const act = (action, body, e) => call({ passcode: 'p', action, ...body }, e);
let home = { ...ai({}), DB: fakeDb() };
r = await call({ passcode: 'x', action: 'load' }, home);
eq('shared: wrong passcode', [r.status, r.pantry], [401, undefined]);
r = await act('load', {}, ai({}));
eq('shared: no database', [r.status, r.code], [500, 'storage']);
eq('shared: unknown action', [(await act('constructor', {}, home)).status, (await act('nope', {}, home)).status], [400, 400]);

const entry = (code, savedAt = 1) => ({ recipe, source: { code }, photo: null, savedAt });
for (let i = 0; i < 10; i++) await act('saveRecipe', { entry: entry(`recipe${i}`, i) }, home);
eq('shared: bad recipe', (await act('saveRecipe', { entry: {} }, home)).status, 400);
r = await act('load', { have: ['recipe0'] }, home);
eq('shared: a helping of recipes', [r.codes.length, r.recipes.length, JSON.parse(r.recipes[0]).source.code], [10, 8, 'recipe1']);
await act('removeRecipe', { code: 'recipe9' }, home);
eq('shared: recipe removed', (await act('load', {}, home)).codes.length, 9);

aiCalls = [];
home = { ...ai({ items: [{ name: 'Scallions', key: 'Green Onion', status: 'have' }, { name: 'soy sauce', key: 'soy sauce', status: 'plenty' }, {}] }), DB: home.DB };
r = await act('addPantry', { text: 'we have scallions and soy sauce' }, home);
eq('pantry: added', r.pantry.map(p => [p.key, p.name, p.status]), [['green onion', 'scallions', 'have'], ['soy sauce', 'soy sauce', 'have']]);
eq('pantry: empty note spends nothing', [(await act('addPantry', { text: ' ' }, home)).status, aiCalls.length], [400, 1]);
const age = item => { const row = home.DB.rows.get('pantry/green onion'); row.data = JSON.stringify({ ...JSON.parse(row.data), addedAt: 5, ...item }); };
const onion = x => x.pantry.find(p => p.key === 'green onion');
age({});
r = onion(await act('setPantry', { key: 'green onion', status: 'low' }, home));
eq('pantry: running low keeps its date', [r.status, r.name, r.addedAt], ['low', 'scallions', 5]);
r = onion(await act('setPantry', { key: 'green onion', status: 'have' }, home));
eq('pantry: restocking resets it', r.addedAt > 5, true);
eq('pantry: bad status', (await act('setPantry', { key: 'x', status: 'maybe' }, home)).status, 400);
eq('pantry: removed', (await act('removePantry', { key: 'soy sauce' }, home)).pantry.length, 1);

const added = async (text, reply) => {
  aiCalls = [];
  const res = await act('addPantry', { text }, { ...ai(reply), DB: fakeDb() });
  return res.pantry?.map(p => [p.key, p.name, p.status, ...(p.amount ? [p.amount] : [])]) ?? res.status;
};
eq('pantry: one plain word', await added('Milk', { names: [{ text: 'milk', key: 'milk' }] }), [['milk', 'milk', 'have']]);
eq('pantry: plain list keeps its words', await added('scallions, brown rice', { names: [{ text: 'scallions', key: 'green onion' }] }),
  [['green onion', 'scallions', 'have'], ['brown rice', 'brown rice', 'have']]);
eq('pantry: plain word survives AI failure', await added('milk', new Error('nope')), [['milk', 'milk', 'have']]);
eq('pantry: wordy note, invented item dropped', await added('almost out of milk', { items: [{ name: 'milk', key: 'milk', status: 'low' }, { name: 'baby spinach', key: 'spinach', status: 'have' }] }), [['milk', 'milk', 'low']]);

for (const [text, want] of [
  ['2 cans chickpeas', ['chickpeas', '2 cans']], ['half a bag of spinach', ['spinach', 'half a bag']], ['500g flour', ['flour', '500g']],
  ['a lemon', ['lemon', '1']], ['a dozen eggs', ['eggs', 'a dozen']], ['about 1/2 gallon milk', ['milk', 'about 1/2 gallon']],
  ['a couple of onions', ['onions', 'a couple']], ['1 1/2 cups rice', ['rice', '1 1/2 cups']], ['half and half', ['half and half', undefined]], ['1 pint half and half', ['half and half', '1 pint']],
  ['3 limes', ['limes', '3']], ['2 large bags of frozen peas', ['frozen peas', '2 large bags']],
]) eq(`pantry amount: ${text}`, (await added(text, new Error('unused')))?.[0]?.filter((x, i) => i % 2), want[1] ? [want[0], want[1]] : [want[0]]);
eq('pantry: amount from a wordy note', await added('only a splash of milk left', { items: [{ name: 'milk', amount: 'a splash', key: 'milk', status: 'low' }] }), [['milk', 'milk', 'low', 'a splash']]);
const amountAfter = async change => onion(await act('setPantry', { key: 'green onion', ...change }, home));
eq('pantry: amount set', (await amountAfter({ status: 'have', amount: '2 bunches' })).amount, '2 bunches');
eq('pantry: low keeps amount', (await amountAfter({ status: 'low' })).amount, '2 bunches');
eq('pantry: restocking clears it', (await amountAfter({ status: 'have' })).amount, null);
await amountAfter({ status: 'have', amount: '3' });
eq('pantry: out clears it', (await amountAfter({ status: 'out' })).amount, null);

aiCalls = [];
home = { ...ai({ names: [{ text: 'sliced scallions', key: 'green onion' }, { text: 'made up', key: 'x' }] }), DB: home.DB };
r = await act('names', { texts: ['Sliced  Scallions', 'dragonfruit'] }, home);
eq('names: matched, or own wording', r.names, [{ text: 'sliced scallions', key: 'green onion' }, { text: 'dragonfruit', key: 'dragonfruit' }]);
eq('names: known keys offered', aiCalls[0].input.messages[1].content.includes('["green onion"]'), true);
await act('names', { texts: ['sliced scallions'] }, home);
eq('names: asked once', aiCalls.length, 1);

const names = { 'sliced scallions': 'green onion', 'hot water': 'water', salt: 'salt' };
for (const [item, want] of [['Sliced  Scallions', 'low'], ['salt', 'out'], ['hot water', null], ['mystery', null]]) {
  eq(`stock ${item}`, stockStatus(item, names, [{ key: 'green onion', status: 'low' }]), want);
}
const local = (code, synced, savedAt) => ({ ...entry(code, savedAt), ticked: ['0.0'], synced });
r = mergeRecipes([local('new', false, 9), local('kept', true, 5), local('gone', true, 4), local('late', true, 8)],
  ['new', 'kept', 'gone'], { codes: ['kept', 'theirs'], recipes: [JSON.stringify(entry('theirs', 7))] });
eq('merge', r.map(e => [e.source.code, e.synced, e.ticked.length]), [['new', false, 1], ['late', true, 1], ['theirs', true, 0], ['kept', true, 1]]);

eq('plain text', recipeToText({ recipe, source: { username: 'cook', url: 'https://x' } }),
  'Soup\nFrom @cook https://x\nserves: 2\n\nINGREDIENTS\n\nBroth\n- 3 garlic cloves, minced\n- salt\n\nMETHOD\n1. Simmer: Simmer it all.\n\nCHECK BEFORE COOKING\n- No amount for the salt.');

log(failed ? `${failed} of ${count} failed` : `all ${count} passed`);
if (failed) throw new Error('tests failed');
