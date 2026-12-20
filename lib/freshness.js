import { DAY, ETF, MACRO, MINUTE, SIGNAL } from './snapshot.js';

// Kernhandel der Kursquellen, nicht die erweiterten Handelszeiten einzelner Broker.
// Börsenkalender und Ausnahmen siehe README. Unbekannte Sonderfeiertage führen
// konservativ zu einem ausgesetzten Signal.
const closedDE = new Set(['01-01', '05-01', '12-24', '12-25', '12-26', '12-31']);
const easterDE = new Set([
    '2025-04-18', '2025-04-21', '2026-04-03', '2026-04-06', '2027-03-26', '2027-03-29',
    '2028-04-14', '2028-04-17', '2029-03-30', '2029-04-02', '2030-04-19', '2030-04-22',
    '2031-04-11', '2031-04-14'
]);
const closedUS = new Set([
    '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
    '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
    '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31',
    '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
    '2028-01-17', '2028-02-21', '2028-04-14', '2028-05-29', '2028-06-19',
    '2028-07-04', '2028-09-04', '2028-11-23', '2028-12-25'
]);
const earlyUS = new Set(['2026-11-27', '2026-12-24', '2027-11-26', '2028-07-03', '2028-11-24']);
const clocks = ['Europe/Berlin', 'America/New_York'].map(timeZone =>
    new Intl.DateTimeFormat('sv-SE', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    })
);
function localTime(time, german) {
    const parts = Object.fromEntries(clocks[german ? 0 : 1].formatToParts(time).map(p => [p.type, p.value]));
    return { day: [parts.year, parts.month, parts.day].join('-'), minutes: +parts.hour * 60 + +parts.minute };
}

export function tradingDay(day, german) {
    const dow = new Date(day).getUTCDay();
    if (dow === 0 || dow === 6) return false;
    return german ? !closedDE.has(day.slice(5)) && !easterDE.has(day) : !closedUS.has(day);
}

const MAX_QUOTE_MINUTES = 90;
function quoteCurrent(key, observed, now) {
    const german = ETF.includes(key);
    const local = localTime(now, german);
    const dateOnly = observed.length === 10;
    const quote = dateOnly ? { day: observed } : localTime(Date.parse(observed), german);
    let day = local.day;
    const opens = german ? 540 : 570;
    if (local.minutes < opens) day = new Date(Date.parse(day) - DAY).toISOString().slice(0, 10);
    while (!tradingDay(day, german)) day = new Date(Date.parse(day) - DAY).toISOString().slice(0, 10);
    if (quote.day !== day) return quote.day > day && !dateOnly && now - Date.parse(observed) < MAX_QUOTE_MINUTES * MINUTE;
    const close = german ? (day === '2026-12-30' ? 840 : 1050) : (earlyUS.has(day) ? 780 : 960);
    const sessionMinute = day === local.day ? Math.min(local.minutes, close) : close;
    if (dateOnly) return sessionMinute === close;
    return sessionMinute - quote.minutes <= MAX_QUOTE_MINUTES;
}

// Die FRED-Datumsangaben sind Periodenanfänge bzw. Wochenenden, keine Abrufzeiten.
const periodDays = { margin_debt: 220, umcsent: 110, unrate: 70, fedfunds: 70, icsa: 21 };
export function fieldStatus(data, key, now = Date.now()) {
    if (data[key] == null) return 'fehlt';
    const age = now - Date.parse(data.field_times[key]);
    const observed = data.as_of[key];
    if (!observed || !Number.isFinite(age)) return 'Stand unbekannt';
    if (MACRO.includes(key)) {
        if (age > 36 * 60 * MINUTE || now - Date.parse(observed) > (periodDays[key] ?? 8) * DAY) return 'veraltet';
    } else {
        if (age > MAX_QUOTE_MINUTES * MINUTE) return 'Abruf überfällig';
        if (key === 'eurusd' || key === 'treasury') {
            if (now - Date.parse(observed) > 5 * DAY) return 'veraltet';
        } else if (!quoteCurrent(key, observed, now)) return 'veraltet';
    }
    return null;
}

export function entryChecks(data) {
    return {
        vix: data.vix > 30,
        ftse_price: data.ftse_price != null && data.sma200 != null && data.ftse_price <= data.sma200,
        fng: data.fng != null && data.fng < 30
    };
}

export function signalState(data, confirmed, now = Date.now()) {
    const issues = SIGNAL.filter(k => fieldStatus(data, k, now));
    if (issues.some(k => data[k] == null)) return 'missing';
    if (issues.length) return 'stale';
    if (!confirmed) return 'unverified';
    return Object.values(entryChecks(data)).every(Boolean) ? 'buy' : 'wait';
}
