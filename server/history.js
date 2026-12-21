import { DAY, MINUTE, validTime, validValue } from '../lib/snapshot.js';
import { tradingDay } from '../lib/freshness.js';

// Genau die letzten 200 Xetra-Handelstage. Bei einer Lücke darf nicht
// unbemerkt ein 201. Tag in den Durchschnitt nachrücken.
export function sessions(last) {
    if (!tradingDay(last, true)) throw new Error('Kein Xetra-Handelstag');
    const days = [];
    for (let t = Date.parse(last); days.length < 200; t -= DAY) {
        const day = new Date(t).toISOString().slice(0, 10);
        if (tradingDay(day, true)) days.push(day);
    }
    return days;
}

const validPrice = value => validValue('ftse_price', value);
const berlin = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

// Für spätere Lücken bewahrt GitHub bestätigte VWCE.DE-Schlusskurse auf.
// Laufende Kurse und andere Handelsplätze bleiben außen vor.
export function closingArchive(data, now) {
    const archive = {};
    const store = (day, value) => {
        if (day?.length === 10 && validTime(day, now, true) && tradingDay(day, true) &&
            now - Date.parse(day) <= 330 * DAY && validPrice(value)) archive[day] = value;
    };
    for (const [day, value] of Object.entries(data?.vwce_closes ?? {})) store(day, value);
    const observed = data?.as_of?.ftse_price;
    if (data?.sources?.ftse_price === 'Yahoo Finance' && validTime(observed, now)) {
        const t = Date.parse(observed);
        const time = berlin.format(t);
        if (time >= '17:30' && time <= '18:00') store(new Date(t).toISOString().slice(0, 10), data.ftse_price);
    }
    return archive;
}

// In der Tagesreihe kann gerade der letzte Schlusskurs null sein.
// Die Ein-Tages-Abfrage nennt ihn separat. Der Bezugstag muss exakt passen.
function priorClose(json, day, now) {
    const { meta, timestamp } = json.chart.result[0];
    const sameDay = t => Number.isInteger(t) && t * 1000 <= now + 5 * MINUTE &&
        new Date(t * 1000).toISOString().slice(0, 10) === day;
    if (meta.symbol !== 'VWCE.DE' || meta.currency !== 'EUR' || meta.exchangeName !== 'GER' ||
        !sameDay(meta.regularMarketTime) || !sameDay(timestamp[0]) ||
        !validPrice(meta.previousClose) || meta.previousClose !== meta.chartPreviousClose) {
        throw new Error('Unbestätigter Vortagesschluss');
    }
    return meta.previousClose;
}

export async function fillGaps(closes, day, now, { archive = {}, getSession, getArchive } = {}) {
    const days = sessions(day);
    const gaps = days.filter(d => !validPrice(closes.get(d)));
    if (!gaps.length) return;
    const previous = days[1];
    if (gaps.includes(previous) && getSession) {
        try {
            closes.set(previous, priorClose(await getSession(), day, now));
        } catch { /* Nur ein bestätigter Schlusskurs aus dem Archiv darf einspringen. */ }
    }
    if (getArchive && gaps.some(d => !validPrice(closes.get(d)) && !validPrice(archive[d]))) {
        Object.assign(archive, closingArchive(await getArchive(), now));
    }
    for (const d of gaps) {
        if (!validPrice(closes.get(d))) closes.set(d, archive[d]);
        if (!validPrice(closes.get(d))) throw new Error('Fehlender Schlusskurs für ' + d);
    }
    for (const d of gaps) archive[d] = closes.get(d);
}
