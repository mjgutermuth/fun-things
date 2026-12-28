const WORKER_URL = 'https://reel-recipes.meli327.workers.dev';
const SAVED_KEY = 'reel_recipes_saved';
const PASS_KEY = 'reel_recipes_passcode';
const STORE_KEY = 'reel_recipes_store';
const PANTRY_KEY = 'reel_recipes_pantry';

const $ = id => document.getElementById(id);
let saved = load();
// ready: shared storage has answered. names: ingredient wording → product key.
const shared = { ready: false, pantry: [], names: {}, ...loadPantry() };
let current = null;
const pageTitle = document.title;

function load() {
  try { return JSON.parse(localStorage.getItem(SAVED_KEY)) || []; } catch { return []; }
}
// When storage is full, drop the oldest recipes that are safely shared; they come back from there on the next visit.
function store() {
  for (let n = saved.length; ; n = Math.floor(n / 2)) {
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(saved.filter((e, i) => !e.synced || i < n)));
      return true;
    } catch { if (!n) return false; }
  }
}
// A copy of the pantry, so it still shows with no signal in the shop.
function loadPantry() {
  try { return JSON.parse(localStorage.getItem(PANTRY_KEY)) || {}; } catch { return {}; }
}
function storePantry() {
  try { localStorage.setItem(PANTRY_KEY, JSON.stringify({ pantry: shared.pantry, names: shared.names })); } catch { /* only a copy */ }
}

// Everything from a caption goes in as text, never as HTML.
function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(c => c != null));
  return node;
}

function setStatus(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

function showCaption(source) {
  $('failedCaption').classList.toggle('hidden', !source);
  $('failedCaptionText').textContent = source ? source.caption : '';
}

// ── lock screen ──
// This hides the page; the real protection is the Worker, which refuses to fetch anything without the passcode.

function setLocked(locked, message = '') {
  $('lock').classList.toggle('hidden', !locked);
  $('app').classList.toggle('hidden', locked);
  $('lockStatus').textContent = message;
  if (locked) { $('passcode').value = ''; $('passcode').focus(); }
}

function post(body) {
  return fetch(WORKER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function unlock(event) {
  event.preventDefault();
  const passcode = $('passcode').value;
  if (!passcode) return;
  $('unlock').disabled = true;
  $('lockStatus').textContent = 'Checking…';
  try {
    // With no link, the Worker checks the passcode, then stops with a 400 before spending anything.
    const res = await post({ passcode });
    if (res.status === 400) {
      localStorage.setItem(PASS_KEY, passcode);
      setLocked(false);
      $('link').focus();
      sync();
    } else {
      setLocked(true, (await res.json()).error);
    }
  } catch {
    $('lockStatus').textContent = 'Couldn’t check the passcode. Check your connection and try again.';
  } finally {
    $('unlock').disabled = false;
  }
}

// ── shared storage ──

async function ask(body) {
  let res, data;
  try {
    res = await post({ ...body, passcode: localStorage.getItem(PASS_KEY) });
    data = await res.json();
  } catch { throw new Error('Couldn’t reach shared storage. Check your connection.'); }
  if (data.code === 'passcode') {
    localStorage.removeItem(PASS_KEY);
    setLocked(true, 'The passcode has changed. Enter the new one.');
  }
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status, code: data.code });
  return data;
}

// One request at a time, in order. Every pantry reply is the whole pantry, so only the last one queued is shown.
let queue = Promise.resolve();
let waiting = 0;
function share(body) {
  waiting++;
  const reply = queue.then(() => ask(body)).finally(() => { waiting--; });
  queue = reply.catch(() => {});
  return reply.then(data => {
    if (data.pantry && !waiting) { shared.pantry = data.pantry; storePantry(); showPantry(); }
    return data;
  });
}

let syncing = null;
function sync() {
  return syncing ??= runSync().finally(() => { syncing = null; });
}
async function runSync() {
  try {
    let data;
    do {
      const have = saved.map(e => e.source.code);
      data = await share({ action: 'load', have });
      if (!data.pantry) throw new Error('Shared storage gave an unexpected reply.');
      saved = mergeRecipes(saved, have, data);
    } while (data.recipes.length);
    for (const entry of saved.filter(e => !e.synced)) {
      const { recipe, source, photo, savedAt } = entry;
      await share({ action: 'saveRecipe', entry: { recipe, source, photo, savedAt } });
      entry.synced = true;
    }
    shared.ready = true;
    setPantryStatus('');
  } catch (e) {
    // A Worker from before the pantry existed answers 400.
    const notSetUp = e.code === 'storage' || e.status === 400;
    if (notSetUp) shared.ready = false;
    setPantryStatus(notSetUp ? 'Sharing isn’t set up yet. The steps are in the README.' : e.message, 'bad');
  }
  store();
  renderSaved();
  showPantry();
  if (current) learnNames(current);
}

// ── pantry ──

const STATUS_LABELS = { have: 'have', low: 'low', out: 'need' };

function setPantryStatus(message, kind = '') {
  $('pantryStatus').textContent = message;
  $('pantryStatus').className = `status ${kind}`;
}

function statusPicker(name, onchange) {
  const select = el('select', 'stock', ...Object.entries(STATUS_LABELS).map(([value, label]) => new Option(label, value)));
  select.setAttribute('aria-label', `Do we have ${name}?`);
  select.onchange = () => onchange(select.value);
  return select;
}

async function changePantry(body) {
  try { await share(body); setPantryStatus(''); }
  catch (e) { await sync(); setPantryStatus(`That change wasn’t saved. ${e.message}`, 'bad'); }
}

function setStock(key, status) {
  const item = shared.pantry.find(p => p.key === key);
  // As on the Worker: running out or restocking makes the old amount wrong.
  if (item) Object.assign(item, { status }, status === 'low' ? {} : { amount: null });
  else shared.pantry.push({ key, name: key, status, addedAt: Date.now() });
  showPantry();
  changePantry({ action: 'setPantry', key, status });
}

function amountBox(item) {
  const box = el('input', 'amount');
  box.type = 'text';
  box.value = item.amount ?? '';
  box.maxLength = 40;
  box.placeholder = 'amount';
  box.setAttribute('aria-label', `How much ${item.name} do we have?`);
  box.onchange = () => {
    const now = shared.pantry.find(p => p.key === item.key);
    if (!now) return;
    const amount = box.value.trim();
    const status = amount && now.status === 'out' ? 'have' : now.status;
    const moved = status !== now.status;
    Object.assign(now, { amount: amount || null, status });
    // Leave the list alone if only this box changed, so a tap on the next control isn't lost.
    if (!moved) drawn = pantryLook();
    showPantry();
    changePantry({ action: 'setPantry', key: item.key, status, amount });
  };
  return box;
}

function pantryRow(item) {
  const select = statusPicker(item.name, status => setStock(item.key, status));
  select.value = select.dataset.status = item.status;
  const remove = el('button', 'ghost', '×');
  remove.type = 'button';
  remove.setAttribute('aria-label', `Remove ${item.name} from the pantry`);
  remove.onclick = () => {
    shared.pantry = shared.pantry.filter(p => p.key !== item.key);
    showPantry();
    changePantry({ action: 'removePantry', key: item.key });
  };
  return el('li', '', el('span', 'pantry-name', item.name), amountBox(item), item.status === 'have' ? null : findLink(item.name), select, remove);
}

// What the list shows, to skip redrawing it when nothing changed.
let drawn = '';
const pantryLook = () => JSON.stringify(shared.pantry.map(p => [p.key, p.name, p.amount?.toLowerCase() ?? null, p.status]).sort());

function showPantry() {
  $('pantryForm').classList.toggle('hidden', !shared.ready);
  refreshStock();
  const look = pantryLook();
  if (look === drawn) return;
  drawn = look;
  const order = Object.keys(STATUS_LABELS).reverse(); // what to buy comes first
  const items = [...shared.pantry].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.name.localeCompare(b.name));
  $('pantryList').replaceChildren(...items.map(pantryRow));
}

async function addToPantry(event) {
  event.preventDefault();
  const text = $('pantryText').value.trim();
  if (!text) return;
  $('pantryAdd').disabled = true;
  setPantryStatus('Sorting that out…');
  try {
    const { added } = await share({ action: 'addPantry', text });
    $('pantryText').value = '';
    setPantryStatus(`Added ${added.join(', ')}.`, 'good');
  } catch (e) {
    setPantryStatus(e.message, 'bad');
  } finally {
    $('pantryAdd').disabled = false;
  }
}

// Ask what product each of a recipe's ingredients is. Each wording is only ever asked about once.
const learning = new Set();
async function learnNames(entry) {
  const items = entry.recipe.ingredientGroups.flatMap(g => g.items.map(i => i.item));
  const texts = items.filter(i => !shared.names[wording(i)]);
  if (!shared.ready || !texts.length || learning.has(entry)) return;
  learning.add(entry);
  const say = message => { if (current === entry) $('stockStatus').textContent = message; };
  say('Checking the pantry…');
  try {
    const { names } = await ask({ action: 'names', texts });
    for (const { text, key } of names) shared.names[text] = key;
    storePantry();
    say('');
    refreshStock();
  } catch (e) { say(`Couldn’t check the pantry. ${e.message}`); }
  finally { learning.delete(entry); }
}

function refreshStock() {
  for (const row of document.querySelectorAll('.ingredient-row')) {
    const status = stockStatus(row.dataset.item, shared.names, shared.pantry);
    const select = row.querySelector('.stock');
    const item = status && shared.pantry.find(p => p.key === shared.names[wording(row.dataset.item)]);
    row.querySelector('.have-amount').textContent = item?.amount ?? '';
    select.classList.toggle('hidden', !status || !shared.ready);
    if (status) select.value = select.dataset.status = status;
    row.querySelector('.find').classList.toggle('hidden', status === 'have' && shared.ready);
  }
}

// ── photo ──

// Instagram's image links expire within days, so keep a small copy. A recipe without a photo is fine.
async function savePhoto(url) {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const bitmap = await createImageBitmap(await res.blob());
    const canvas = document.createElement('canvas');
    // Crop to the middle 4:5, the shape the card shows, to save storage.
    const w = Math.min(bitmap.width, bitmap.height * 4 / 5);
    const h = w * 5 / 4;
    canvas.width = Math.min(480, Math.round(w));
    canvas.height = Math.round(canvas.width * 5 / 4);
    canvas.getContext('2d').drawImage(bitmap, (bitmap.width - w) / 2, (bitmap.height - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.75);
  } catch { return null; }
}

function photo(entry) {
  if (!entry.photo) return null;
  const img = el('img', 'photo');
  img.src = entry.photo;
  img.alt = `Photo of ${entry.recipe.title} from the Instagram post`;
  return img;
}

// ── recipe ──

function listSection(title, items, className = '') {
  return items.length
    ? el('section', className, el('h3', '', title), el('ul', '', ...items.map(x => el('li', '', x))))
    : null;
}

function chosenStore() {
  const key = localStorage.getItem(STORE_KEY);
  return Object.hasOwn(STORES, key) ? key : 'vons';
}

function pointAtStore(link) {
  const store = chosenStore();
  link.href = storeSearchUrl(store, link.dataset.item);
  link.setAttribute('aria-label', `Find ${searchTerm(link.dataset.item)} at ${STORES[store].name}`);
}

function findLink(item) {
  const link = el('a', 'find', 'find');
  link.dataset.item = item;
  link.target = '_blank';
  link.rel = 'noopener';
  pointAtStore(link);
  return link;
}

function storePicker() {
  const select = el('select', '', ...Object.entries(STORES).map(([key, s]) => new Option(s.name, key)));
  select.value = chosenStore();
  select.onchange = () => {
    localStorage.setItem(STORE_KEY, select.value);
    document.querySelectorAll('.find').forEach(pointAtStore);
  };
  return el('label', 'store', 'find at ', select);
}

// A group's heading sits inside its first row, so printing can't separate the two.
function ingredientRow(entry, item, key, heading) {
  const box = el('input');
  box.type = 'checkbox';
  box.checked = entry.ticked.includes(key);
  box.onchange = () => {
    entry.ticked = entry.ticked.filter(k => k !== key);
    if (box.checked) entry.ticked.push(key);
    store();
  };
  const text = el('span', '', item.amount ? el('strong', '', item.amount + ' ') : null, item.item,
    item.note ? el('span', 'muted', `, ${item.note}`) : null);
  const stock = statusPicker(item.item, status => setStock(shared.names[wording(item.item)], status));
  const row = el('div', 'ingredient-row', el('label', 'ingredient', box, text),
    el('span', 'have-amount'), findLink(item.item), stock);
  row.dataset.item = item.item;
  return el('li', '', heading ? el('h4', '', heading) : null, row);
}

function show(entry) {
  current = entry;
  const { recipe: r, source } = entry;
  const link = el('a', '', source.username ? `@${source.username}` : 'original post');
  link.href = `https://www.instagram.com/p/${encodeURIComponent(source.code)}/`;
  link.target = '_blank';
  link.rel = 'noopener';

  const facts = el('dl', 'facts', ...recipeFacts(r).map(f =>
    el('div', f.missing ? 'missing' : '', el('dt', '', f.label), el('dd', '', f.value))));

  const ingredients = el('section', 'ingredients', el('h3', '', 'ingredients'), storePicker());
  const stockNote = el('p', 'stock-status');
  stockNote.id = 'stockStatus';
  stockNote.setAttribute('role', 'status');
  r.ingredientGroups.forEach((g, gi) => {
    ingredients.append(el('ul', '', ...g.items.map((item, i) => ingredientRow(entry, item, `${gi}.${i}`, i === 0 ? g.name : null))));
  });

  ingredients.append(stockNote);

  const method = el('section', 'method', el('h3', '', 'method'), r.steps.length
    ? el('ol', '', ...r.steps.map(s => el('li', '', s.title ? el('strong', '', `${s.title}. `) : null, s.text)))
    : el('p', 'muted', 'The post doesn’t give a method.'));

  $('recipe').replaceChildren(...[
    el('header', 'intro', el('div', '',
      el('h2', '', r.title),
      el('p', 'byline', 'from ', link, el('span', 'print-url', ` · instagram.com/p/${source.code}`),
        r.titleInferred ? el('span', 'inferred', ' · the post has no title, so this one was written for it') : null),
      facts), photo(entry)),
    listSection('check before cooking', r.checks, 'checks'),
    el('div', 'columns', ingredients, method),
    listSection('notes', r.notes, 'notes'),
    el('details', 'original', el('summary', '', 'original caption'), el('p', '', source.caption)),
  ].filter(Boolean));
  $('recipeCard').classList.remove('hidden');
  document.title = `${r.title} — Reel Recipes`; // also names the PDF when printing to one
  renderSaved();
  refreshStock();
  learnNames(entry);
}

// ── saved list ──

function renderSaved() {
  $('savedCard').classList.toggle('hidden', !saved.length);
  $('savedList').replaceChildren(...saved.map(entry => {
    const open = el('button', 'saved-open', el('span', '', entry.recipe.title),
      entry.source.username ? el('span', 'muted', `@${entry.source.username}`) : null);
    open.type = 'button';
    if (entry === current) open.setAttribute('aria-current', 'true');
    open.onclick = () => {
      show(entry); setStatus(''); showCaption(null);
      $('recipeCard').scrollIntoView({ behavior: 'smooth' });
    };
    return el('li', '', open);
  }));
}

// ── actions ──

async function getRecipe(event) {
  event.preventDefault();
  const url = $('link').value.trim();
  const code = postCode(url);
  showCaption(null);
  if (!code) {
    return setStatus(/instagram\.com\/share\//i.test(url)
      ? 'That’s a shortened share link. Open it, then copy the link from the post itself.'
      : 'That doesn’t look like an Instagram post or reel link.', 'bad');
  }
  const existing = saved.find(e => e.source.code === code);
  if (existing) { show(existing); return setStatus('You already saved this one, so it didn’t use any credit.', 'good'); }

  $('go').disabled = true;
  setStatus('Reading the post and writing up the recipe. This can take up to a minute…');
  try {
    const res = await post({ url, passcode: localStorage.getItem(PASS_KEY) });
    const data = await res.json();
    if (data.code === 'passcode') {
      localStorage.removeItem(PASS_KEY);
      setStatus('');
      return setLocked(true, 'The passcode has changed. Enter the new one.');
    }
    if (!res.ok) { showCaption(data.source); return setStatus(data.error, 'bad'); }

    const { imageUrl, ...source } = data.source;
    const entry = { recipe: data.recipe, source, photo: await savePhoto(imageUrl), ticked: [], savedAt: Date.now() };
    saved.unshift(entry);
    let stored = store();
    if (!stored && entry.photo) { entry.photo = null; stored = store(); } // full: the recipe matters more than its photo
    show(entry);
    $('link').value = '';
    await sync();
    stored ||= entry.synced;
    setStatus(entry.synced ? 'Saved and shared.' : stored ? 'Saved in this browser.' : 'This browser’s storage is full, so the recipe wasn’t saved. Copy it to keep it.', stored ? 'good' : 'bad');
  } catch {
    setStatus('Couldn’t reach the recipe service. Check your connection and try again.', 'bad');
  } finally {
    $('go').disabled = false;
  }
}

$('lock').onsubmit = unlock;
$('form').onsubmit = getRecipe;
$('print').onclick = () => window.print();
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(recipeToText(current)); $('copy').textContent = 'copied!'; }
  catch { $('copy').textContent = 'couldn’t copy'; }
  setTimeout(() => { $('copy').textContent = 'copy'; }, 1500);
};
$('remove').onclick = async () => {
  const entry = current;
  if (!confirm(`Delete “${entry.recipe.title}”${entry.synced ? ' for everyone' : ''}?`)) return;
  if (entry.synced) {
    try { await share({ action: 'removeRecipe', code: entry.source.code }); }
    catch (e) { return setStatus(`Couldn’t delete that. ${e.message}`, 'bad'); }
  }
  saved = saved.filter(e => e.source.code !== entry.source.code);
  current = null;
  document.title = pageTitle;
  store();
  $('recipeCard').classList.add('hidden');
  setStatus('');
  renderSaved();
};

$('pantryForm').onsubmit = addToPantry;

const unlocked = () => !!localStorage.getItem(PASS_KEY);
// Coming back to the page picks up changes made on other devices.
document.addEventListener('visibilitychange', () => { if (!document.hidden && unlocked()) sync(); });

setLocked(!unlocked());
renderSaved();
showPantry();
if (unlocked()) sync();
