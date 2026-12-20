import { DAY, emptySnapshot, record, validTime, validValue } from '../lib/snapshot.js';
import { fieldStatus, tradingDay } from '../lib/freshness.js';
import { reason, request } from './http.js';

const CNN = 'https://production.dataviz.cnn.io/index/fearandgreed/graphdata';
const CBOE = 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv';
const JUSTETF = 'https://www.justetf.com/api/etfs/IE00BK5BQT80/performance-chart' +
    '?locale=de&currency=EUR&valuesType=MARKET_VALUE&reduceData=false&includeDividends=false&features=DIVIDENDS';
const symbols = { ftse_price: 'VWCE.DE', vix: '^VIX', treasury: '^TNX', eurusd: 'EURUSD=X' };
const rounded = (x, places) => Number(x.toFixed(places));
const iso = seconds => new Date(seconds * 1000).toISOString();

export function averages(byDay) {
    const days = [...byDay.keys()].sort().slice(-200);
    const closes = days.map(d => byDay.get(d));
    if (closes.length < 200 || !closes.every(v => validValue('ftse_price', v)) ||
        Date.parse(days.at(-1)) - Date.parse(days[0]) > 330 * DAY) {
        throw new Error('Unvollständige Kursreihe');
    }
    const mean = n => rounded(closes.slice(-n).reduce((a, b) => a + b, 0) / n, 4);
    return { ftse_price: rounded(closes.at(-1), 2), sma200: mean(200), sma50: mean(50) };
}

export function parseYahoo(key, json, now) {
    const result = json.chart.result[0];
    const meta = result.meta;
    const price = meta.regularMarketPrice;
    const observed = iso(meta.regularMarketTime);
    if (!Number.isInteger(meta.regularMarketTime) || meta.symbol !== symbols[key] ||
        !validValue(key, price) || !validTime(observed, now) ||
        now - Date.parse(observed) > 7 * DAY) throw new Error('Ungültiger Kurs');
    if (key !== 'ftse_price') {
        return { values: { [key]: rounded(price, { vix: 2, treasury: 3, eurusd: 4 }[key]) }, observed };
    }
    if (meta.currency !== 'EUR') throw new Error('Falsche Währung');
    const closes = new Map();
    const prices = result.indicators.quote[0].close;
    if (prices.length !== result.timestamp.length) throw new Error('Inkonsistente Kursreihe');
    result.timestamp.forEach((time, i) => {
        if (prices[i] == null || !Number.isInteger(time)) return;
        const day = iso(time).slice(0, 10);
        if (day > observed.slice(0, 10)) throw new Error('Veraltete Kursmetadaten');
        closes.set(day, prices[i]);
    });
    // Yahoo kann den laufenden Handelstag zusätzlich zur Tageskerze liefern.
    closes.set(observed.slice(0, 10), price);
    return { values: averages(closes), observed };
}

export function parseJustETF(json, now) {
    const closes = new Map();
    for (const point of json.series) {
        const d = point.date;
        const value = point.value?.raw;
        // justETF schreibt den letzten Preis an geschlossenen Tagen fort.
        // An zwei echten Handelstagen darf der Schlusskurs hingegen identisch sein.
        if (d?.length === 10 && validTime(d, now, true) && tradingDay(d, true) && value != null) {
            closes.set(d, value);
        }
    }
    return { values: averages(closes), observed: [...closes.keys()].sort().at(-1) };
}

export function parseCboe(csv) {
    const lines = csv.trim().split(/\r?\n/);
    if (lines[0].trim() !== 'DATE,OPEN,HIGH,LOW,CLOSE') throw new Error('Cboe-Format');
    const [day, , , , close] = lines.at(-1).split(',');
    const [month, date, year] = day.split('/');
    return { values: { vix: Number(close) }, observed: [year, month, date].join('-') };
}

export function parseCNN(json) {
    const { score, timestamp } = json.fear_and_greed;
    if (typeof timestamp !== 'string') throw new Error('CNN-Zeitstempel fehlt');
    return { values: { fng: score }, observed: new Date(timestamp).toISOString() };
}

// Die Anbieter laufen unabhängig. Jeder hat ein Zeitbudget einschließlich
// Ausweichquelle. Ein Fehler einer Reihe verwirft keine anderen Kurse.
export async function fetchMarkets({ now = Date.now(), fetcher = fetch, budget = 7000, timeout = 2600 } = {}) {
    const snapshot = emptySnapshot();
    const checked = new Date(now).toISOString();
    const signal = AbortSignal.timeout(budget);
    const get = (url, opts) => request(url, { signal, timeout, fetcher, ...opts });
    const errors = {};
    async function load(key, attempts) {
        const failures = [];
        let fallback;
        for (const [source, loader] of attempts) {
            if (signal.aborted) break;
            try {
                const { values, observed } = await loader();
                if (now - Date.parse(observed) > 7 * DAY) throw new Error('Veralteter Kurs');
                // Auch HTTP 200 kann einen alten Börsenstand enthalten.
                // In diesem Fall die nächste Quelle ausprobieren, aber den
                // zuletzt verfügbaren Stand für die Anzeige aufbewahren.
                const candidate = emptySnapshot();
                record(candidate, values, checked, observed, source);
                if (fieldStatus(candidate, key, now)) {
                    if (!fallback || Date.parse(observed) > Date.parse(fallback.observed)) {
                        fallback = { values, observed, source };
                    }
                    failures.push(source + ' veraltet');
                    continue;
                }
                record(snapshot, values, checked, observed, source);
                return;
            } catch (error) {
                failures.push(source + ' ' + reason(error));
            }
        }
        if (fallback) record(snapshot, fallback.values, checked, fallback.observed, fallback.source);
        errors[key] = failures.join(', ') || 'Zeitlimit';
    }

    const jobs = Object.entries(symbols).map(([key, symbol]) => {
        const end = Math.floor(now / 1000);
        const start = end - (key === 'ftse_price' ? 450 : 10) * 86400;
        const path = '/v8/finance/chart/' + encodeURIComponent(symbol) +
            '?period1=' + start + '&period2=' + end + '&interval=1d';
        const attempts = ['query2', 'query1'].map(host => [
            'Yahoo Finance', async () => parseYahoo(key, await get('https://' + host + '.finance.yahoo.com' + path), now)
        ]);
        if (key === 'ftse_price') attempts.push(['justETF', async () => parseJustETF(await get(JUSTETF), now)]);
        if (key === 'vix') attempts.push(['Cboe', async () => parseCboe(await get(CBOE, { csv: true }))]);
        return load(key, attempts);
    });
    const cnnHeaders = {
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: 'https://edition.cnn.com/markets/fear-and-greed',
        Origin: 'https://edition.cnn.com'
    };
    const cnn = async () => parseCNN(await get(CNN, { headers: cnnHeaders }));
    jobs.push(load('fng', [['CNN', cnn], ['CNN', async () => {
        await new Promise(resolve => setTimeout(resolve, 350));
        return cnn();
    }]]));
    await Promise.all(jobs);
    return { snapshot, errors };
}
