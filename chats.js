// "Chats" tab: browse, sort, clean up, pin and label chat files.
import { deleteCharacterChatByName } from '/script.js';
import { deleteGroupChatByName } from '/scripts/group-chats.js';

const ctx = () => SillyTavern.getContext();
const notify = (type, text) => globalThis.toastr?.[type](text, 'Chat Finder');

const view = { scope: '', sort: 'new', junk: '', text: '', rows: [], picked: new Set(), loaded: false, busy: false, token: 0 };

export const keyOf = (t) => `${t.groupId ? `g:${t.groupId}` : `a:${t.avatar}`}/${t.file}`;

export function bytes(size) {
    const m = String(size ?? '').match(/([\d.]+)\s*([kmg]?)i?b/i);
    return m ? Number(m[1]) * 1024 ** ['', 'k', 'm', 'g'].indexOf(m[2].toLowerCase()) : 0;
}

export function arrange(rows, { sort, junk, text }, notes = {}, pins = {}) {
    const q = text.trim().toLowerCase();
    const by = { new: (a, b) => b.time - a.time, old: (a, b) => a.time - b.time, count: (a, b) => b.count - a.count, size: (a, b) => b.bytes - a.bytes }[sort];
    return rows
        .filter((r) => !q || `${r.owner} ${r.file} ${r.preview} ${notes[keyOf(r)] ?? ''}`.toLowerCase().includes(q))
        .filter((r) => junk !== 'short' || r.count < 5)
        .filter((r) => junk !== 'error' || /^\s*(\[api error\]|\[the chat is empty\])/i.test(r.preview))
        .sort((a, b) => Boolean(pins[keyOf(b)]) - Boolean(pins[keyOf(a)]) || by(a, b));
}

function store() {
    const all = ctx().extensionSettings;
    all.chatFinder ??= {};
    all.chatFinder.pins ??= {};
    all.chatFinder.notes ??= {};
    return all.chatFinder;
}

export function chatsTab({ el, button, choice, post, scopes, targetsFor, openAt, redraw }) {
    const isOpen = (r) => ctx().getCurrentChatId() === r.file
        && (r.groupId ? ctx().groupId === r.groupId : !ctx().groupId && ctx().characters[ctx().characterId]?.avatar === r.avatar);
    const locked = (r) => isOpen(r) || Boolean(store().pins[keyOf(r)]);

    async function details(scope) {
        const c = ctx();
        const characters = scope === 'all' ? c.characters : c.characters.filter((x) => `a:${x.avatar}` === scope);
        const rows = [];
        let failed = 0;
        const add = (target, info) => {
            const moment = c.timestampToMoment(info.last_mes);
            rows.push({
                ...target, count: Number(info.chat_items) || 0, size: info.file_size ?? '', bytes: bytes(info.file_size),
                preview: String(info.mes ?? ''), time: moment?.isValid() ? moment.toDate().getTime() : 0,
            });
        };
        for (const character of characters) {
            try {
                const list = await post('/api/characters/chats', { avatar_url: character.avatar });
                for (const info of Array.isArray(list) ? list : []) {
                    add({ owner: character.name, avatar: character.avatar, file: String(info.file_name).replace(/\.jsonl$/, '') }, info);
                }
            } catch { failed++; }
        }
        const groupTargets = scope === 'all' || scope.startsWith('g:') ? await targetsFor(scope) : [];
        for (const target of groupTargets.filter((t) => t.groupId)) {
            try {
                add(target, await post('/api/chats/group/info', { id: target.file }));
            } catch { failed++; }
        }
        if (failed) notify('warning', `${failed} item(s) could not be listed.`);
        return rows;
    }

    async function refresh() {
        const token = ++view.token;
        view.loaded = true;
        view.rows = [];
        view.picked.clear();
        status.textContent = 'Loading chats…';
        list.replaceChildren();
        const rows = await details(view.scope);
        if (token !== view.token) return;
        view.rows = rows;
        redraw();
    }

    async function download(row) {
        const data = row.groupId
            ? await post('/api/chats/group/get', { id: row.file })
            : await post('/api/chats/get', { ch_name: row.owner, file_name: row.file, avatar_url: row.avatar });
        if (!Array.isArray(data) || !data.length) {
            if (row.count) throw new Error(`Could not read "${row.file}".`);
            return;
        }
        const url = URL.createObjectURL(new Blob([data.map((x) => JSON.stringify(x)).join('\n')], { type: 'application/jsonl' }));
        el('a', { href: url, download: `${row.file}.jsonl` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    async function remove(rows) {
        if (view.busy) return;
        const targets = rows.filter((r) => !locked(r));
        if (!targets.length) return notify('info', 'Nothing to delete. Open and pinned chats are protected.');
        if (document.body.dataset.generating) return notify('warning', 'Wait for the reply to finish first.');
        view.busy = true;
        let done = 0;
        try {
            const backup = el('input', { type: 'checkbox', checked: true });
            const names = targets.slice(0, 8).map((r) => el('li', { textContent: `${r.file} (${r.count} messages)` }));
            if (targets.length > 8) names.push(el('li', { textContent: `…and ${targets.length - 8} more` }));
            const content = el('div', {},
                el('h3', { textContent: `Permanently delete ${targets.length} chat(s)?` }),
                el('ul', {}, ...names),
                el('label', { className: 'checkbox_label' }, backup, el('span', { textContent: 'Download a backup first' })));
            const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
            const answer = await new Popup(content, POPUP_TYPE.CONFIRM, '', {
                okButton: 'Delete', cancelButton: 'Cancel', defaultResult: POPUP_RESULT.NEGATIVE,
            }).show();
            if (answer !== POPUP_RESULT.AFFIRMATIVE) return;
            if (backup.checked) {
                for (const row of targets) await download(row);
                // Some apps block downloads silently, so the user has to check.
                if (!await Popup.show.confirm('Check your backup', 'Open your Downloads folder. Only continue if the backup file(s) are really there.')) return;
            }
            for (const row of targets) {
                if (locked(row)) continue;
                if (row.groupId) {
                    await deleteGroupChatByName(row.groupId, row.file);
                } else {
                    const id = ctx().characters.findIndex((x) => x.avatar === row.avatar);
                    if (id < 0) continue;
                    await deleteCharacterChatByName(id, row.file);
                }
                done++;
            }
        } catch (error) {
            console.error('[Chat Finder]', error);
            notify('error', `${error.message} Stopped.`);
        } finally {
            view.busy = false;
            if (done) {
                await refresh();
                // SillyTavern does not report failures, so check what is left.
                const left = targets.filter((t) => view.rows.some((r) => keyOf(r) === keyOf(t))).length;
                notify(left ? 'warning' : 'success', left ? `${left} chat(s) were not deleted.` : `Deleted ${done} chat(s).`);
            }
        }
    }

    function card(row) {
        const key = keyOf(row);
        const { pins, notes } = store();
        const save = () => { ctx().saveSettingsDebounced(); redraw(); };
        const box = el('input', { type: 'checkbox', checked: view.picked.has(key), disabled: locked(row), title: 'Select' });
        box.addEventListener('change', () => {
            if (box.checked) view.picked.add(key); else view.picked.delete(key);
            updateBulk();
        });
        const open = el('button', { type: 'button', className: 'cf-result' },
            el('b', { textContent: `${pins[key] ? '★ ' : ''}${notes[key] || row.file}` }),
            el('small', { textContent: `${row.owner} · ${row.time ? new Date(row.time).toLocaleString() : 'no date'} · ${row.count} msg · ${row.size}${isOpen(row) ? ' · OPEN' : ''}` }),
            el('div', { textContent: row.preview.replace(/\s+/g, ' ').slice(-120) }));
        if (notes[key]) open.append(el('small', { textContent: row.file }));
        open.addEventListener('click', () => openAt({ target: row, index: Math.max(0, row.count - 1) }));
        const pin = button(pins[key] ? 'Unpin' : 'Pin', () => {
            if (pins[key]) delete pins[key]; else { pins[key] = true; view.picked.delete(key); }
            save();
        });
        const label = button('Label', async () => {
            const text = await ctx().Popup.show.input('Label', 'A short note for this chat (empty removes it):', notes[key] ?? '');
            if (text === null || text === undefined || text === false) return;
            if (String(text).trim()) notes[key] = String(text).trim(); else delete notes[key];
            save();
        });
        const exp = button('Export', () => download(row).catch((e) => notify('error', e.message)));
        const del = button('Delete', () => remove([row]));
        del.disabled = locked(row);
        return el('div', { className: 'cf-card' }, box,
            el('div', { className: 'cf-main' }, open, el('div', { className: 'cf-row cf-wrap' }, pin, label, exp, del)));
    }

    const status = el('small');
    const list = el('div', { className: 'cf-results' });
    const bulk = button('', () => remove(view.rows.filter((r) => view.picked.has(keyOf(r)))));
    const updateBulk = () => { bulk.textContent = `Delete selected (${view.picked.size})`; bulk.disabled = !view.picked.size; };
    let shown = [];
    const draw = () => {
        const { pins, notes } = store();
        shown = arrange(view.rows, view, notes, pins);
        // Never keep something selected that is not visible.
        const visible = new Set(shown.map(keyOf));
        view.picked.forEach((k) => { if (!visible.has(k)) view.picked.delete(k); });
        status.textContent = `${shown.length} of ${view.rows.length} chat(s)`;
        list.replaceChildren(...shown.map(card));
        updateBulk();
    };

    const options = scopes.filter(([v]) => v !== 'chat');
    if (!options.some(([v]) => v === view.scope)) {
        const current = ctx().groupId ? `g:${ctx().groupId}` : `a:${ctx().characters[ctx().characterId]?.avatar}`;
        view.scope = options.some(([v]) => v === current) ? current : 'all';
        view.loaded = false;
    }
    const text = el('input', { type: 'search', className: 'text_pole', placeholder: 'Filter by name, label or last message…', value: view.text });
    text.addEventListener('input', () => { view.text = text.value; draw(); });
    const nodes = [
        el('div', { className: 'cf-row' }, choice(options, view.scope, (v) => { view.scope = v; refresh(); }), button('↻', refresh)),
        text,
        el('div', { className: 'cf-row' },
            choice([['new', 'Newest'], ['old', 'Oldest'], ['count', 'Most messages'], ['size', 'Largest']], view.sort, (v) => { view.sort = v; draw(); }),
            choice([['', 'All chats'], ['short', 'Under 5 messages'], ['error', 'Errors or empty']], view.junk, (v) => { view.junk = v; draw(); })),
        el('div', { className: 'cf-row' }, button('Select shown', () => {
            shown.filter((r) => !locked(r)).forEach((r) => view.picked.add(keyOf(r)));
            draw();
        }), button('Clear', () => { view.picked.clear(); draw(); }), bulk),
        status, list,
    ];
    if (view.loaded) draw(); else refresh();
    return nodes;
}
