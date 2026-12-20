// Gemeinsamer Vertrag für GitHub, den Abruf auf Anfrage und den Browser.
// field_times = erfolgreich abgefragt, as_of = vom Anbieter gemeldeter Stand.
// Ein Datum ohne Uhrzeit bezeichnet einen Handelstag bzw. eine FRED-Periode.
export const LABELS = {
    vix: 'VIX', ftse_price: 'VWCE', sma200: 'SMA200', sma50: 'SMA50',
    fng: 'Fear & Greed', treasury: 'US-Rendite', eurusd: 'EUR/USD',
    yield_curve: 'Zinskurve', real_rate: 'Realzins', margin_debt: 'Margin Debt',
    buffett: 'Buffett-Schätzung', unrate: 'Arbeitslosenquote',
    icsa: 'Erstanträge', hys: 'HY-Spread', fedfunds: 'Fed Funds', umcsent: 'Konsumklima'
};
export const ETF = ['ftse_price', 'sma200', 'sma50'];
export const SIGNAL = ['vix', 'ftse_price', 'sma200', 'fng'];
export const QUOTES = [...SIGNAL, 'sma50', 'treasury', 'eurusd'];
export const MACRO = Object.keys(LABELS).filter(k => !QUOTES.includes(k));
export const MINUTE = 60000;
export const DAY = 1440 * MINUTE;

// Plausibilitätsgrenzen, keine Handelsregeln. Insbesondere ist 0 bei F&G gültig.
const limits = {
    vix: [1, 200], fng: [0, 100], treasury: [-5, 30], eurusd: [0.2, 5],
    yield_curve: [-20, 20], real_rate: [-25, 30], unrate: [0, 100],
    icsa: [1, 2e7], hys: [-1, 100], fedfunds: [-5, 40], umcsent: [0, 200]
};
export function validValue(key, value) {
    const [min, max] = limits[key] ?? [0.0001, 1e6];
    return Number.isFinite(value) && value >= min && value <= max;
}

export function validTime(value, now, dateOnly = false) {
    if (typeof value !== 'string') return false;
    const date = value.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date || date < '1990-01-01') return false;
    if (!(dateOnly && value.length === 10) &&
        !/^T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value.slice(10))) return false;
    return Date.parse(value) <= now + 5 * MINUTE;
}

export function emptySnapshot() {
    return { timestamp: null, field_times: {}, as_of: {}, sources: {} };
}

export function record(snapshot, values, checked, observed, source) {
    if (!validTime(observed, Date.parse(checked), true)) throw new Error('Ungültiger Datenstand');
    for (const [k, v] of Object.entries(values)) {
        if (!Object.hasOwn(LABELS, k) || !validValue(k, v)) throw new Error('Ungültiger Wert für ' + k);
    }
    for (const [k, v] of Object.entries(values)) {
        snapshot[k] = v;
        snapshot.field_times[k] = checked;
        snapshot.as_of[k] = observed;
        snapshot.sources[k] = source;
    }
    snapshot.timestamp = checked;
}

function readField(data, key, now) {
    if (!validValue(key, data[key])) return null;
    const time = data.field_times?.[key] ?? (data.field_times == null ? data.timestamp : null);
    if (!validTime(time, now) || Date.parse(time) > Date.parse(data.timestamp) + 5000) return null;
    const observed = data.as_of?.[key];
    if (observed != null && !validTime(observed, Date.parse(time), true)) return null;
    const source = data.sources?.[key];
    return {
        value: data[key], time, observed,
        source: typeof source === 'string' && source.length <= 64 ? source : null
    };
}

function preferred(prev, next, key) {
    if (prev[key] == null) return true;
    const old = prev.as_of[key];
    // Ein veralteter Spiegel oder Tageswert darf einen neueren Kurs nicht ersetzen.
    if (old && !next.observed) return false;
    if (old && next.observed && Date.parse(next.observed) !== Date.parse(old)) {
        return Date.parse(next.observed) > Date.parse(old);
    }
    return Date.parse(next.time) >= Date.parse(prev.field_times[key]);
}

// Einzelne Ausfälle betreffen nur die jeweilige Reihe. Kurs und Mittelwerte
// gehören zusammen, auch wenn zwei Quellen in umgekehrter Reihenfolge antworten.
export function mergeSnapshots(previous, data, now = Date.now(), allowed = Object.keys(LABELS)) {
    if (!validTime(data?.timestamp, now)) throw new Error('Datenstand fehlt oder ist ungültig');
    const result = {
        ...previous, field_times: { ...previous.field_times },
        as_of: { ...previous.as_of }, sources: { ...previous.sources }
    };
    const accepted = [];
    function apply(key, field) {
        result[key] = field.value;
        result.field_times[key] = field.time;
        result.as_of[key] = field.observed ?? null;
        result.sources[key] = field.source;
        accepted.push(key);
    }
    for (const key of allowed) {
        if (key === 'sma200' || key === 'sma50') continue;
        const field = readField(data, key, now);
        if (!field || !preferred(result, field, key)) continue;
        if (key === 'ftse_price') {
            const matches = f => f && f.time === field.time && f.observed === field.observed &&
                f.source === field.source;
            const long = readField(data, 'sma200', now);
            if (!matches(long)) continue;
            const short = readField(data, 'sma50', now);
            apply('sma200', long);
            if (matches(short)) apply('sma50', short);
            else {
                delete result.sma50;
                for (const map of [result.field_times, result.as_of, result.sources]) delete map.sma50;
            }
        }
        apply(key, field);
    }
    if (accepted.length) {
        result.timestamp = new Date(Math.max(...Object.values(result.field_times).map(Date.parse))).toISOString();
    }
    return { snapshot: result, accepted };
}
