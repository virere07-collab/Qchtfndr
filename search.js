// Pure filtering logic. `date` is a Date or null.
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const words = (query) => query.toLowerCase().split(/\s+/).filter(Boolean);

export const hasFilter = (f) => Boolean(f.query.trim() || f.sender || f.from || f.to || f.year || f.month || f.day || f.weekday !== '');

export function matches(message, date, f) {
    if (f.sender && (f.sender === 'user') !== Boolean(message.is_user)) return false;
    const text = String(message.mes ?? '').toLowerCase();
    if (!words(f.query).every((w) => text.includes(w))) return false;
    if (!(f.from || f.to || f.year || f.month || f.day || f.weekday !== '')) return true;
    if (!date) return false;
    const key = dayKey(date);
    if (f.from && key < f.from) return false;
    if (f.to && key > f.to) return false;
    if (f.year && date.getFullYear() !== Number(f.year)) return false;
    if (f.month && date.getMonth() + 1 !== Number(f.month)) return false;
    if (f.day && date.getDate() !== Number(f.day)) return false;
    return f.weekday === '' || date.getDay() === Number(f.weekday);
}

export function snippet(text, query, size = 140) {
    const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
    const first = words(query)[0];
    const at = first ? flat.toLowerCase().indexOf(first) : -1;
    const start = Math.max(0, at - 40);
    return (start ? '…' : '') + flat.slice(start, start + size) + (start + size < flat.length ? '…' : '');
}

/** Saved chat files start with a header line that is not a message. */
export const messagesOf = (data) => (Array.isArray(data) ? data : []).filter((m, i) => !(i === 0 && m && m.mes === undefined));
