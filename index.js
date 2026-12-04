// Chat Finder: browse and search chats, jump to messages. Never edits any message.
import { openGroupById } from '/scripts/group-chats.js';
import { matches, snippet, words, hasFilter, messagesOf } from './search.js';
import { chatsTab } from './chats.js';

const LIMIT = 200;
const ctx = () => SillyTavern.getContext();
const notify = (type, text) => globalThis.toastr?.[type](text, 'Chat Finder');

const filter = { query: '', sender: '', from: '', to: '', year: '', month: '', day: '', weekday: '' };
let scope = 'chat';
let tab = 'chats';
let searchNodes = null;
let run = 0; // increases to cancel a running search
let panel;
let resultsEl;
let statusEl;

function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
}

function button(textContent, onClick) {
    const node = el('button', { type: 'button', className: 'menu_button', textContent });
    node.addEventListener('click', onClick);
    return node;
}

async function post(url, body) {
    const response = await fetch(url, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    return response.json();
}

const currentCharacter = () => {
    const c = ctx();
    return c.groupId ? null : c.characters[c.characterId];
};
const currentGroup = () => ctx().groups.find((g) => g.id === ctx().groupId);

async function chatsOfCharacter(character) {
    const list = await post('/api/characters/chats', { avatar_url: character.avatar, simple: true });
    return (Array.isArray(list) ? list : []).map((x) => ({
        owner: character.name, avatar: character.avatar, file: String(x.file_name).replace(/\.jsonl$/, ''),
    }));
}

const chatsOfGroup = (group) => (group.chats ?? []).map((file) => ({ owner: group.name, groupId: group.id, file }));

/** `scope` is "chat", "all", "a:<avatar>" or "g:<group id>". */
async function targets(scope) {
    const c = ctx();
    if (scope === 'chat') {
        const character = currentCharacter();
        const group = currentGroup();
        const file = c.getCurrentChatId();
        if (!file || (!character && !group)) return [];
        return [{ owner: group?.name ?? character.name, avatar: character?.avatar, groupId: group?.id, file, live: true }];
    }
    if (scope.startsWith('a:')) {
        const character = c.characters.find((x) => x.avatar === scope.slice(2));
        return character ? chatsOfCharacter(character) : [];
    }
    if (scope.startsWith('g:')) {
        const group = c.groups.find((g) => g.id === scope.slice(2));
        return group ? chatsOfGroup(group) : [];
    }
    const lists = [];
    for (const character of c.characters) lists.push(...await chatsOfCharacter(character).catch(() => []));
    return [...lists, ...c.groups.flatMap(chatsOfGroup)];
}

async function load(target) {
    if (target.live) return ctx().chat;
    const data = target.groupId
        ? await post('/api/chats/group/get', { id: target.file })
        : await post('/api/chats/get', { ch_name: target.owner, file_name: target.file, avatar_url: target.avatar });
    return messagesOf(data);
}

const dateOf = (message) => {
    const moment = ctx().timestampToMoment(message.send_date);
    return moment?.isValid() ? moment.toDate() : null;
};

async function search() {
    if (!hasFilter(filter)) return notify('info', 'Type a keyword or choose a filter first.');
    const id = ++run;
    const query = { ...filter };
    const chosen = scope;
    const found = [];
    let failed = 0;
    resultsEl.replaceChildren();
    statusEl.textContent = 'Listing chats…';
    try {
        const list = await targets(chosen);
        for (let i = 0; i < list.length; i++) {
            if (id !== run) return;
            statusEl.textContent = `Searching ${i + 1} / ${list.length}…`;
            try {
                (await load(list[i])).forEach((message, index) => {
                    const date = dateOf(message);
                    if (matches(message, date, query)) {
                        found.push({ target: list[i], index, date, name: message.name, text: String(message.mes ?? '') });
                    }
                });
            } catch (error) {
                console.warn('[Chat Finder] could not read', list[i].file, error);
                failed++;
            }
        }
        if (id !== run) return;
        found.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
        statusEl.textContent = `${found.length} result(s)${found.length > LIMIT ? `, newest ${LIMIT} shown` : ''}`
            + (failed ? `. ${failed} chat(s) could not be read.` : '');
        resultsEl.replaceChildren(...found.slice(0, LIMIT).map((r) => resultCard(r, query.query)));
    } catch (error) {
        console.error('[Chat Finder]', error);
        statusEl.textContent = 'Search failed. Check the connection and try again.';
    }
}

function highlighted(text, query) {
    const node = el('div', { className: 'cf-text' });
    const list = words(query).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!list.length) { node.textContent = text; return node; }
    text.split(new RegExp(`(${list.join('|')})`, 'gi')).forEach((part, i) => node.append(i % 2 ? el('mark', { textContent: part }) : part));
    return node;
}

function resultCard(result, query) {
    const when = result.date ? result.date.toLocaleString() : 'no date';
    const open = el('button', { type: 'button', className: 'cf-result' },
        el('b', { textContent: `${result.name} · #${result.index}` }),
        el('small', { textContent: `${result.target.owner} · ${when}` }),
        highlighted(snippet(result.text, query), query),
        el('small', { textContent: result.target.file }));
    open.addEventListener('click', () => openAt(result));
    const copy = button('Copy', async () => {
        try {
            await navigator.clipboard.writeText(result.text);
            notify('success', 'Message copied.');
        } catch {
            notify('error', 'The browser did not allow copying.');
        }
    });
    return el('div', { className: 'cf-card' }, open, copy);
}

async function jump(index) {
    const { chat } = ctx();
    if (!Number.isInteger(index) || index < 0 || index >= chat.length) {
        return notify('warning', chat.length ? `Enter a number from 0 to ${chat.length - 1}.` : 'No chat is open.');
    }
    panel.hidden = true;
    await ctx().executeSlashCommandsWithOptions(`/chat-jump ${index}`);
}

let opening = false;

async function openAt({ target, index }) {
    if (opening) return;
    if (document.body.dataset.generating) return notify('warning', 'Wait for the reply to finish first.');
    if (document.querySelector('#curEditTextarea')) return notify('warning', 'Finish editing the message first.');
    opening = true;
    try {
        const isOpen = () => ctx().getCurrentChatId() === target.file
            && (target.groupId ? ctx().groupId === target.groupId : currentCharacter()?.avatar === target.avatar);
        if (!isOpen()) {
            // Make sure the chat still exists: opening a missing name would create a new chat.
            if (target.groupId) {
                const group = ctx().groups.find((g) => g.id === target.groupId);
                if (!group?.chats.includes(target.file)) throw new Error('That chat no longer exists.');
                await openGroupById(target.groupId);
                if (ctx().getCurrentChatId() !== target.file) await ctx().openGroupChat(target.groupId, target.file);
            } else {
                const id = ctx().characters.findIndex((x) => x.avatar === target.avatar);
                if (id < 0 || !(await chatsOfCharacter(ctx().characters[id])).some((x) => x.file === target.file)) {
                    throw new Error('That chat no longer exists.');
                }
                await ctx().selectCharacterById(id);
                if (currentCharacter()?.avatar !== target.avatar) throw new Error('Could not switch character. Try again.');
                if (ctx().getCurrentChatId() !== target.file) await ctx().openCharacterChat(target.file);
            }
        }
        if (!isOpen()) throw new Error('Could not open that chat. Try again.');
        await jump(index);
    } catch (error) {
        console.error('[Chat Finder]', error);
        notify('error', error.message);
    } finally {
        opening = false;
    }
}

function field(key, props) {
    const input = el('input', { className: 'text_pole', value: filter[key], ...props });
    input.addEventListener('input', () => { filter[key] = input.value; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
    return input;
}

function choice(options, value, onChange) {
    const node = el('select', { className: 'text_pole' }, ...options.map(([v, textContent]) => el('option', { value: v, textContent })));
    node.value = value;
    node.addEventListener('change', () => onChange(node.value));
    return node;
}

const filterChoice = (key, options) => choice(options, filter[key], (v) => { filter[key] = v; });

function scopeList() {
    const c = ctx();
    const byName = (a, b) => a[1].localeCompare(b[1]);
    return [['chat', 'This chat'], ['all', 'All chats'],
        ...c.characters.map((x) => [`a:${x.avatar}`, x.name]).sort(byName),
        ...c.groups.map((g) => [`g:${g.id}`, `Group: ${g.name}`]).sort(byName)];
}

function buildSearch() {
    const scopes = scopeList();
    if (!scopes.some(([v]) => v === scope)) scope = 'chat';

    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    const number = el('input', { type: 'number', min: 0, className: 'text_pole', placeholder: 'Message #' });
    const go = () => jump(number.value === '' ? NaN : Number(number.value));
    number.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });

    statusEl = el('small');
    resultsEl = el('div', { className: 'cf-results' });
    const form = el('div', { className: 'cf-form' },
        el('div', { className: 'cf-row' }, number, button('Jump', go), button('First', () => jump(0)), button('Last', () => jump(ctx().chat.length - 1))),
        el('hr'),
        field('query', { type: 'search', placeholder: 'Keyword…' }),
        el('div', { className: 'cf-row' }, choice(scopes, scope, (v) => { scope = v; }),
            filterChoice('sender', [['', 'Everyone'], ['user', 'Me'], ['char', 'Characters']])),
        el('details', {},
            el('summary', { textContent: 'Date filters' }),
            el('div', { className: 'cf-row' }, el('label', {}, 'From', field('from', { type: 'date' })), el('label', {}, 'To', field('to', { type: 'date' }))),
            el('div', { className: 'cf-row' },
                field('day', { type: 'number', min: 1, max: 31, placeholder: 'Day' }),
                filterChoice('month', [['', 'Month'], ...months.map((m, i) => [String(i + 1), m])]),
                field('year', { type: 'number', placeholder: 'Year' })),
            filterChoice('weekday', [['', 'Any weekday'], ...days.map((d, i) => [String(i), d])])),
        el('div', { className: 'cf-row' }, button('Search', search),
            button('Stop', () => { run++; statusEl.textContent = 'Stopped.'; }),
            button('Reset', () => {
                run++;
                Object.keys(filter).forEach((k) => { filter[k] = ''; });
                searchNodes = null;
                render();
            })));
    return [form, statusEl, resultsEl];
}

function render() {
    const switcher = (id, text) => {
        const node = button(text, () => { tab = id; render(); });
        node.setAttribute('aria-pressed', String(tab === id));
        return node;
    };
    const scrolled = panel.scrollTop;
    const content = tab === 'chats'
        ? chatsTab({ el, button, choice, post, scopes: scopeList(), targetsFor: targets, openAt, redraw: () => { if (tab === 'chats') render(); } })
        : (searchNodes ??= buildSearch()); // search results are kept between openings
    panel.replaceChildren(
        el('div', { className: 'cf-row' }, switcher('chats', 'Chats'), switcher('search', 'Search'), el('b'), button('✕', () => { panel.hidden = true; })),
        ...content);
    panel.scrollTop = scrolled;
}

jQuery(() => {
    const bar = document.querySelector('#leftSendForm');
    if (!bar || document.querySelector('.cf-panel')) return;
    const open = el('div', { className: 'cf-button interactable fa-solid fa-magnifying-glass', title: 'Chat Finder', tabIndex: 0, role: 'button' });
    panel = el('div', { className: 'cf-panel', hidden: true });
    bar.append(open);
    document.body.append(panel);
    for (const type of ['mousedown', 'touchstart', 'click']) panel.addEventListener(type, (e) => e.stopPropagation(), { passive: true });

    const toggle = () => {
        panel.hidden = !panel.hidden;
        if (!panel.hidden) render();
    };
    open.addEventListener('click', toggle);
    open.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
});
