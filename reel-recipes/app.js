const WORKER_URL = 'https://reel-recipes.meli327.workers.dev';
const SAVED_KEY = 'reel_recipes_saved';
const PASS_KEY = 'reel_recipes_passcode';

const $ = id => document.getElementById(id);
let saved = load();
let current = null;
const pageTitle = document.title;

function load() {
  try { return JSON.parse(localStorage.getItem(SAVED_KEY)) || []; } catch { return []; }
}
function store() {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(saved)); return true; } catch { return false; }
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
    } else {
      setLocked(true, (await res.json()).error);
    }
  } catch {
    $('lockStatus').textContent = 'Couldn’t check the passcode. Check your connection and try again.';
  } finally {
    $('unlock').disabled = false;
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
  return el('li', '', heading ? el('h4', '', heading) : null, el('label', 'ingredient', box, text));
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

  const ingredients = el('section', 'ingredients', el('h3', '', 'ingredients'));
  r.ingredientGroups.forEach((g, gi) => {
    ingredients.append(el('ul', '', ...g.items.map((item, i) => ingredientRow(entry, item, `${gi}.${i}`, i === 0 ? g.name : null))));
  });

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
    setStatus(stored ? 'Saved in this browser.' : 'This browser’s storage is full, so the recipe wasn’t saved. Copy it to keep it.', stored ? 'good' : 'bad');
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
$('remove').onclick = () => {
  if (!confirm(`Delete “${current.recipe.title}”?`)) return;
  saved = saved.filter(e => e !== current);
  current = null;
  document.title = pageTitle;
  store();
  $('recipeCard').classList.add('hidden');
  setStatus('');
  renderSaved();
};

setLocked(!localStorage.getItem(PASS_KEY));
renderSaved();
