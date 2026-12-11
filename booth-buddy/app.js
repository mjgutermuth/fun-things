/* ── CONSTANTS ── */

const PACING = [
    { id: 'normal',    label: 'normal' },
    { id: 'build',     label: 'build ↑' },
    { id: 'pull-back', label: 'pull back ↓' },
];

const ENERGY = [
    { id: 'soft',   label: 'soft' },
    { id: 'medium', label: 'medium' },
    { id: 'big',    label: 'big' },
];

const MIC = [
    { id: 'close',     label: '◉ close' },
    { id: 'nominal',   label: '○ nominal' },
    { id: 'off-mic',   label: '◌ off-mic' },
    { id: 'walk-away', label: '→ walk away' },
];

// "Color of Acting" palette. `swatch` overrides `hex` for hybrids.
const COLORS = [
    { id: 'yellow',        label: 'yellow',        hex: '#facc15' },
    { id: 'orange',        label: 'orange',        hex: '#fb923c' },
    { id: 'red',           label: 'red',           hex: '#ef4444' },
    { id: 'pink',          label: 'pink',          hex: '#f9a8d4' },
    { id: 'violet',        label: 'violet',        hex: '#a78bfa' },
    { id: 'blue',          label: 'blue',          hex: '#60a5fa' },
    { id: 'midnight-blue', label: 'midnight blue', hex: '#3b5bdb' },
    { id: 'green',         label: 'green',         hex: '#4ade80' },
    { id: 'silver',        label: 'silver',        hex: '#dbe4ee' },
    { id: 'gold',          label: 'gold',          hex: '#d4a72c' },
    { id: 'gray',          label: 'gray',          hex: '#7c8596' },
    { id: 'brown',         label: 'brown',         hex: '#a0703c' },
    { id: 'beige',         label: 'beige',         hex: '#d8c8a8' },
    { id: 'charcoal',      label: 'charcoal',      hex: '#4b5563' },
    { id: 'black',         label: 'black',         hex: '#27272a' },
    { id: 'red-black',     label: 'red-black',     hex: '#b91c1c',
      swatch: 'linear-gradient(135deg, #ef4444 50%, #18181b 50%)' },
];

const SETUP_FIELDS = ['who', 'toWhom', 'why', 'prototype'];

// Selection-wrapping markers: data-insert value -> [open, close]
const WRAPS = {
    '**': ['*', '*'],   // arc
    '~~': ['~', '~'],   // zhoosh
    '[]': ['[', ']'],   // product
    '{}': ['{', '}'],   // land it
    '‹›': ['‹', '›'],   // aside
};


/* ── STATE ── */

const state = {
    lines: [],       // { id, text, isBeatStart, isTurn, isIsland, vibe, intention, prototype, color, pacing, energy, mic, notes }
    brief: '',
    setup: { who: '', toWhom: '', why: '', prototype: '' },
    selectedId: null,
    markupHistory: {}, // lineId -> previous text (one level undo)
};


/* ── UTILS ── */

function escapeHtml(str) {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function showView(id) {
    document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
    document.getElementById(id).classList.remove('hidden');
}

function getLine(id) {
    return state.lines.find(l => l.id === id);
}

function getColor(id) {
    return COLORS.find(c => c.id === id);
}

function colorDot(c) {
    return `<span class="swatch-dot" style="background:${c.swatch || c.hex}"></span>`;
}

// A color set on a beat start carries through the beat; a color set
// mid-beat "bends" it from that line on. Beat starts without a color reset it.
function effectiveColors() {
    const map = {};
    let current = null;
    state.lines.forEach(line => {
        if (line.isBeatStart) current = line.color;
        else if (line.color) current = line.color;
        map[line.id] = current;
    });
    return map;
}


/* ── SCRIPT PARSING ── */

function parseScript(raw) {
    return raw
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean)
        .map((text, i) => ({
            id: i,
            text,
            isBeatStart: false,
            isTurn: false,
            isIsland: false,
            vibe: '',
            intention: '',
            prototype: '',
            color: null,
            pacing: null,
            energy: null,
            mic: null,
            notes: '',
        }));
}


/* ── SETUP (who / to whom / why / prototype) ── */

// The setup fields exist twice — on the input view and in the annotate
// view's brief panel. Keep both in sync with state.
function wireSetup() {
    SETUP_FIELDS.forEach(field => {
        const inputEl = document.getElementById(`setup-${field}`);
        const panelEl = document.getElementById(`panel-setup-${field}`);
        [[inputEl, panelEl], [panelEl, inputEl]].forEach(([el, other]) => {
            el.addEventListener('input', () => {
                state.setup[field] = el.value;
                other.value = el.value;
            });
        });
    });
}

function buildSetupCard() {
    const rows = [
        ['I am',       state.setup.who],
        ['talking to', state.setup.toWhom],
        ['because',    state.setup.why],
        ['prototype',  state.setup.prototype],
    ].filter(([, v]) => v.trim());

    if (!rows.length) return '';

    return `
        <div class="booth-setup">
            ${rows.map(([k, v]) => `
                <div class="booth-setup-row">
                    <span class="booth-setup-key">${k}</span>
                    <span class="booth-setup-val">${escapeHtml(v)}</span>
                </div>
            `).join('')}
        </div>
    `;
}


/* ── ANNOTATE VIEW: RENDERING ── */

function renderScriptPanel() {
    const panel = document.getElementById('script-panel');
    panel.innerHTML = '';

    state.lines.forEach(line => {
        const block = document.createElement('div');
        block.className = 'line-block';
        block.dataset.id = line.id;

        if (state.selectedId === line.id) block.classList.add('selected');
        if (line.isIsland) block.classList.add('is-island');

        const chips = buildChips(line);

        block.innerHTML = `
            ${buildBeatBar(line)}
            <span class="line-num">${line.id + 1}</span>
            ${chips ? `<div class="line-meta">${chips}</div>` : ''}
            <div class="line-content"></div>
            ${line.notes ? `<div class="line-note-preview">${escapeHtml(line.notes)}</div>` : ''}
        `;

        block.querySelector('.line-content').textContent = line.text;
        wireLineEvents(block, line);
        panel.appendChild(block);
    });

    applyColorBorders();
}

function applyColorBorders() {
    const eff = effectiveColors();
    document.querySelectorAll('#script-panel .line-block').forEach(block => {
        const c = getColor(eff[block.dataset.id]);
        block.style.borderLeftColor = c ? c.hex : '';
    });
}

function buildBeatBar(line) {
    if (!line.isBeatStart) return '';

    const parts = [];
    const c = getColor(line.color);
    if (c)              parts.push(`<span class="beat-bar-anno color">${colorDot(c)}${c.label}</span>`);
    if (line.vibe)      parts.push(`<span class="beat-bar-anno">${escapeHtml(line.vibe)}</span>`);
    if (line.intention) parts.push(`<span class="beat-bar-anno intention">${escapeHtml(line.intention)}</span>`);
    if (line.prototype) parts.push(`<span class="beat-bar-anno prototype">≈ ${escapeHtml(line.prototype)}</span>`);

    return `
        <div class="beat-bar">
            <span class="beat-bar-rule"></span>
            <span class="beat-bar-label">beat</span>
            <span class="beat-bar-rule"></span>
            ${parts.join('<span class="beat-bar-sep">·</span>')}
        </div>
    `;
}

function buildChips(line) {
    const parts = [];
    if (line.isTurn) {
        parts.push(`<span class="line-chip chip-turn">↕ turn</span>`);
    }
    if (line.isIsland) {
        parts.push(`<span class="line-chip chip-island">◯ island</span>`);
    }
    // show color/vibe/intention/prototype chips only on non-beat-start lines
    // (beat-start lines show them in the beat bar)
    if (!line.isBeatStart) {
        const c = getColor(line.color);
        if (c) {
            parts.push(`<span class="line-chip chip-color">${colorDot(c)}bend → ${c.label}</span>`);
        }
        if (line.vibe) {
            parts.push(`<span class="line-chip chip-vibe">${escapeHtml(line.vibe)}</span>`);
        }
        if (line.intention) {
            parts.push(`<span class="line-chip chip-intention">${escapeHtml(line.intention)}</span>`);
        }
        if (line.prototype) {
            parts.push(`<span class="line-chip chip-prototype">≈ ${escapeHtml(line.prototype)}</span>`);
        }
    }
    if (line.mic) {
        const m = MIC.find(x => x.id === line.mic);
        if (m) parts.push(`<span class="line-chip chip-mic">${m.label}</span>`);
    }
    if (line.pacing && line.pacing !== 'normal') {
        const p = PACING.find(x => x.id === line.pacing);
        if (p) parts.push(`<span class="line-chip chip-meta">${p.label}</span>`);
    }
    if (line.energy && line.energy !== 'medium') {
        const e = ENERGY.find(x => x.id === line.energy);
        if (e) parts.push(`<span class="line-chip chip-meta">${e.label}</span>`);
    }
    return parts.join('');
}

function wireLineEvents(block, line) {
    block.addEventListener('mousedown', () => {
        if (state.selectedId !== line.id) selectLine(line.id, block);
    });
}

function refreshLineBlock(line) {
    const block = document.querySelector(`.line-block[data-id="${line.id}"]`);
    if (!block) return;

    block.classList.toggle('is-island', line.isIsland);

    // Re-render beat bar
    const existingBar = block.querySelector('.beat-bar');
    if (line.isBeatStart) {
        const html = buildBeatBar(line);
        if (existingBar) {
            existingBar.outerHTML = html;
        } else {
            block.insertAdjacentHTML('afterbegin', html);
        }
    } else if (existingBar) {
        existingBar.remove();
    }

    // Re-render chips
    let metaEl = block.querySelector('.line-meta');
    const chips = buildChips(line);
    if (chips) {
        if (!metaEl) {
            metaEl = document.createElement('div');
            metaEl.className = 'line-meta';
            block.insertBefore(metaEl, block.querySelector('.line-content'));
        }
        metaEl.innerHTML = chips;
    } else if (metaEl) {
        metaEl.remove();
    }

    // Beat/color changes ripple to the lines below
    applyColorBorders();
}

function updateNotePreview(line) {
    const block = document.querySelector(`.line-block[data-id="${line.id}"]`);
    if (!block) return;
    let noteEl = block.querySelector('.line-note-preview');
    if (line.notes) {
        if (!noteEl) {
            noteEl = document.createElement('div');
            noteEl.className = 'line-note-preview';
            block.appendChild(noteEl);
        }
        noteEl.textContent = line.notes;
    } else if (noteEl) {
        noteEl.remove();
    }
}


/* ── ANNOTATE VIEW: SELECTION & SIDEBAR ── */

function selectLine(id, blockEl) {
    document.querySelectorAll('.line-block.selected').forEach(el => el.classList.remove('selected'));
    blockEl.classList.add('selected');
    state.selectedId = id;
    renderSidebar(getLine(id));
}

function wireToggle(btnId, line, key, onLabel, offLabel) {
    const btn = document.getElementById(btnId);
    btn.classList.toggle('active', line[key]);
    btn.textContent = line[key] ? onLabel : offLabel;
    btn.onmousedown = e => {
        e.preventDefault();
        line[key] = !line[key];
        refreshLineBlock(line);
        renderSidebar(line);
    };
}

function wireTextInput(inputId, line, key) {
    const input = document.getElementById(inputId);
    input.value = line[key];
    input.oninput = () => {
        line[key] = input.value;
        refreshLineBlock(line);
    };
}

function wireTagRow(selector, dataKey, line, key) {
    document.querySelectorAll(selector).forEach(btn => {
        btn.classList.toggle('active', btn.dataset[dataKey] === line[key]);
        btn.onmousedown = e => {
            e.preventDefault();
            line[key] = line[key] === btn.dataset[dataKey] ? null : btn.dataset[dataKey];
            refreshLineBlock(line);
            renderSidebar(line);
        };
    });
}

function renderSidebar(line) {
    document.getElementById('sidebar-empty').classList.add('hidden');
    document.getElementById('sidebar-tools').classList.remove('hidden');

    document.getElementById('sidebar-line-num').textContent = `line ${line.id + 1}`;

    wireToggle('beat-toggle',   line, 'isBeatStart', 'beat start', 'mark beat start');
    wireToggle('turn-toggle',   line, 'isTurn',      'turn',       'mark turn');
    wireToggle('island-toggle', line, 'isIsland',    'island — let it breathe', 'mark island');

    wireTextInput('vibe-input',      line, 'vibe');
    wireTextInput('intention-input', line, 'intention');
    wireTextInput('prototype-input', line, 'prototype');

    // color
    const colorLabel = document.getElementById('color-label');
    colorLabel.textContent = line.isBeatStart
        ? 'color'
        : 'color (bend from here)';
    const current = getColor(line.color);
    document.getElementById('color-name').textContent = current ? current.label : '';
    document.querySelectorAll('.swatch-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.color === line.color);
        btn.onmousedown = e => {
            e.preventDefault();
            line.color = line.color === btn.dataset.color ? null : btn.dataset.color;
            refreshLineBlock(line);
            renderSidebar(line);
        };
    });

    wireTagRow('.mic-btn',    'mic',    line, 'mic');
    wireTagRow('.pacing-btn', 'pacing', line, 'pacing');
    wireTagRow('.energy-btn', 'energy', line, 'energy');

    // notes
    const notesInput = document.getElementById('line-notes');
    notesInput.value = line.notes;
    notesInput.oninput = () => {
        line.notes = notesInput.value;
        updateNotePreview(line);
    };
}

function buildSwatches() {
    const container = document.getElementById('color-swatches');
    container.innerHTML = COLORS.map(c => `
        <button class="swatch-btn" data-color="${c.id}" title="${c.label}"
                style="background:${c.swatch || c.hex}"></button>
    `).join('');
}


/* ── DELIVERY MARKER INSERTION ── */

function insertMarker(text) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);

    // startContainer must be a text node inside .line-content —
    // if it's the element itself, offsets are child indices, not characters
    const startNode = range.startContainer;
    if (startNode.nodeType !== Node.TEXT_NODE) return;
    const lineContent = startNode.parentElement;
    if (!lineContent || !lineContent.classList.contains('line-content')) return;

    const block = lineContent.closest('.line-block');
    if (!block) return;

    const lineId = parseInt(block.dataset.id);
    const line = getLine(lineId);
    if (!line) return;

    const start = Math.min(range.startOffset, line.text.length);
    const end   = range.endContainer === startNode
        ? Math.min(range.endOffset, line.text.length)
        : line.text.length;

    const before   = line.text.slice(0, start);
    const selected = line.text.slice(start, end);
    const after    = line.text.slice(end);

    const wrap = WRAPS[text];
    if (wrap) {
        if (!selected) return;
        state.markupHistory[lineId] = line.text;
        line.text = before + wrap[0] + selected + wrap[1] + after;
    } else {
        state.markupHistory[lineId] = line.text;
        line.text = before + text + after;
    }

    sel.removeAllRanges();
    lineContent.textContent = line.text;

    if (lineId !== state.selectedId) selectLine(lineId, block);
}


/* ── BOOTH VIEW ── */

function renderBooth() {
    const script = document.getElementById('booth-script');
    script.innerHTML = buildSetupCard();

    document.getElementById('booth-brief-bar').textContent = state.brief
        ? state.brief.split('\n')[0].slice(0, 120)
        : '';

    const eff = effectiveColors();

    state.lines.forEach(line => {
        if (line.isBeatStart) {
            const divider = document.createElement('div');
            divider.className = 'booth-beat-divider';

            const annoParts = [];
            const c = getColor(line.color);
            if (c)              annoParts.push(`<span class="booth-beat-color">${colorDot(c)}${c.label}</span>`);
            if (line.vibe)      annoParts.push(`<span class="booth-beat-vibe">${escapeHtml(line.vibe)}</span>`);
            if (line.intention) annoParts.push(`<span class="booth-beat-intention">${escapeHtml(line.intention)}</span>`);
            if (line.prototype) annoParts.push(`<span class="booth-beat-prototype">≈ ${escapeHtml(line.prototype)}</span>`);

            divider.innerHTML = `
                <div class="booth-beat-rule"></div>
                <span class="booth-beat-label">beat</span>
                <div class="booth-beat-rule"></div>
                ${annoParts.join('<span class="booth-beat-sep">·</span>')}
            `;
            script.appendChild(divider);
        }

        const block = document.createElement('div');
        block.className = 'booth-line';
        if (line.isTurn)   block.classList.add('is-turn');
        if (line.isIsland) block.classList.add('is-island');

        const effColor = getColor(eff[line.id]);
        if (effColor) block.style.borderLeftColor = effColor.hex + 'aa';

        const tagParts = [];
        if (line.isTurn) {
            tagParts.push(`<span class="booth-tag booth-tag-turn">↕ turn</span>`);
        }
        if (line.isIsland) {
            tagParts.push(`<span class="booth-tag booth-tag-island">◯ island · breathe</span>`);
        }
        if (!line.isBeatStart) {
            const c = getColor(line.color);
            if (c) {
                tagParts.push(`<span class="booth-tag dim">${colorDot(c)}bend → ${c.label}</span>`);
            }
            if (line.vibe) {
                tagParts.push(`<span class="booth-tag booth-tag-vibe">${escapeHtml(line.vibe)}</span>`);
            }
            if (line.intention) {
                tagParts.push(`<span class="booth-tag booth-tag-intention">${escapeHtml(line.intention)}</span>`);
            }
            if (line.prototype) {
                tagParts.push(`<span class="booth-tag booth-tag-prototype">≈ ${escapeHtml(line.prototype)}</span>`);
            }
        }
        if (line.mic) {
            const m = MIC.find(x => x.id === line.mic);
            if (m) tagParts.push(`<span class="booth-tag booth-tag-mic">${m.label}</span>`);
        }
        if (line.pacing && line.pacing !== 'normal') {
            const p = PACING.find(x => x.id === line.pacing);
            if (p) tagParts.push(`<span class="booth-tag dim">${p.label}</span>`);
        }
        if (line.energy && line.energy !== 'medium') {
            const e = ENERGY.find(x => x.id === line.energy);
            if (e) tagParts.push(`<span class="booth-tag dim">${e.label}</span>`);
        }

        const notesHtml = line.notes
            ? `<div class="booth-line-notes">${escapeHtml(line.notes)}</div>`
            : '';

        block.innerHTML = `
            <div class="booth-line-header">
                <span class="booth-line-num">${line.id + 1}</span>
                <div class="booth-tags">${tagParts.join('')}</div>
            </div>
            <div class="booth-line-text">${renderBoothText(line.text)}</div>
            ${notesHtml}
        `;

        script.appendChild(block);
    });
}

function renderBoothText(text) {
    const t = text
        .replace(/\/\//g,          '\x00BR\x00')
        .replace(/\//g,            '\x00PA\x00')
        .replace(/\*([^*]+)\*/g,   '\x00AS\x00$1\x00AE\x00')
        .replace(/~([^~]+)~/g,     '\x00ZS\x00$1\x00ZE\x00')
        .replace(/\[([^\]]+)\]/g,  '\x00PS\x00$1\x00PE\x00')
        .replace(/\{([^}]+)\}/g,   '\x00LS\x00$1\x00LE\x00')
        .replace(/‹([^›]+)›/g,     '\x00SS\x00$1\x00SE\x00')
        .replace(/↩/g,             '\x00PB\x00');

    return escapeHtml(t)
        .replace(/\x00BR\x00/g, '<span class="mark-breath">╱╱</span>')
        .replace(/\x00PA\x00/g, '<span class="mark-pause">╱</span>')
        .replace(/\x00AS\x00/g, '<span class="mark-arc">')
        .replace(/\x00AE\x00/g, '</span>')
        .replace(/\x00ZS\x00/g, '<span class="mark-zhoosh">')
        .replace(/\x00ZE\x00/g, '</span>')
        .replace(/\x00PS\x00/g, '<span class="mark-product">[')
        .replace(/\x00PE\x00/g, ']</span>')
        .replace(/\x00LS\x00/g, '<span class="mark-land">')
        .replace(/\x00LE\x00/g, '<span class="mark-land-arrow">↘</span></span>')
        .replace(/\x00SS\x00/g, '<span class="mark-aside">')
        .replace(/\x00SE\x00/g, '</span>')
        .replace(/\x00PB\x00/g, '<span class="mark-pullback">↩</span>');
}


/* ── INIT ── */

document.addEventListener('DOMContentLoaded', () => {

    buildSwatches();
    wireSetup();

    // Input view
    document.getElementById('prep-btn').addEventListener('click', () => {
        const raw = document.getElementById('script-input').value.trim();
        if (!raw) return;

        state.brief  = document.getElementById('brief-input').value.trim();
        SETUP_FIELDS.forEach(f => {
            state.setup[f] = document.getElementById(`setup-${f}`).value;
        });
        state.lines  = parseScript(raw);
        state.selectedId = null;
        state.markupHistory = {};

        renderScriptPanel();

        document.getElementById('sidebar-empty').classList.remove('hidden');
        document.getElementById('sidebar-tools').classList.add('hidden');
        document.getElementById('brief-content').textContent = state.brief;
        document.getElementById('brief-panel').classList.add('hidden');

        showView('view-annotate');
    });

    // Annotate view
    document.getElementById('back-to-input').addEventListener('click', () => {
        showView('view-input');
    });

    document.getElementById('brief-toggle').addEventListener('click', () => {
        document.getElementById('brief-panel').classList.toggle('hidden');
    });

    document.getElementById('enter-booth').addEventListener('click', () => {
        renderBooth();
        showView('view-booth');
    });

    // Delivery marker buttons
    document.querySelectorAll('.beat-btn').forEach(btn => {
        btn.addEventListener('mousedown', e => {
            e.preventDefault();
            insertMarker(btn.dataset.insert);
        });
    });

    // Undo last marker (Cmd/Ctrl+Z) while in annotate view
    document.addEventListener('keydown', e => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'z' && state.selectedId !== null) {
            // let text inputs keep their native undo
            if (e.target.matches('input, textarea')) return;
            const prev = state.markupHistory[state.selectedId];
            if (prev === undefined) return;
            e.preventDefault();
            const line = getLine(state.selectedId);
            line.text = prev;
            delete state.markupHistory[state.selectedId];
            const block = document.querySelector(`.line-block[data-id="${state.selectedId}"]`);
            if (block) block.querySelector('.line-content').textContent = line.text;
        }
    });

    // Booth view
    document.getElementById('exit-booth').addEventListener('click', () => {
        showView('view-annotate');
    });

    document.getElementById('print-btn').addEventListener('click', () => {
        window.print();
    });
});
