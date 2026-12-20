import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MINUTE, emptySnapshot, LABELS } from '../lib/snapshot.js';
import { tradingDay } from '../lib/freshness.js';
import { observations, collectFred } from '../server/fred.js';
import { parseYahoo, parseJustETF, parseCNN, parseCboe, fetchMarkets } from '../server/markets.js';
import { update } from '../server/update.js';
import market from '../netlify/functions/market.mjs';
import { CHECK, NOW, complete, json } from './fixtures.js';

function history() {
    const days = [];
    for (let t = NOW; days.length < 201; t -= DAY) {
        if (tradingDay(new Date(t).toISOString().slice(0, 10), true)) days.unshift(t / 1000);
    }
    return days;
}
const series = history();
function chart(symbol) {
    const meta = {
        symbol, currency: 'EUR', regularMarketTime: NOW / 1000,
        regularMarketPrice: { 'VWCE.DE': 220, '^VIX': 17.39, '^TNX': 4.93, 'EURUSD=X': 1.0669 }[symbol]
    };
    return { chart: { result: [{
        meta, timestamp: series.slice(), indicators: { quote: [{ close: series.map((t, i) => i + 1) }] }
    }] } };
}
const cnn = { fear_and_greed: { score: 40.4, timestamp: '2026-12-18T15:40:00+00:00' } };
const cboe = 'DATE,OPEN,HIGH,LOW,CLOSE\n12/18/2026,16.3,18.3,16,17.39\n';
const just = { series: series.map((t,i) => ({
    date: new Date(t * 1000).toISOString().slice(0,10), value: { raw: i + 1 }
})) };
const claimValues = [180000, 186000, 188000, 194000];
const fred = {
    T10Y2Y: 0.17, DFII10: 2.86, SP500: 7000, GDP: 32000, BOGZ1FL663067003Q: 734600,
    UNRATE: 4, BAMLH0A0HYM2: 3.71, FEDFUNDS: 3.88, UMCSENT: 51.5, DGS10: 4.972, DEXUSEU: 1.0699
};
function fredAnswer(id) {
    const values = id === 'ICSA' ? claimValues : [fred[id]];
    return { observations: [{ date: '2026-12-18', value: '.' }, ...values.map((v, i) => ({
        date: new Date(NOW - (i * 7 + 6) * DAY).toISOString().slice(0, 10), value: String(v)
    }))] };
}
function healthy(url) {
    if (url.includes('stlouisfed')) return json(fredAnswer(new URL(url).searchParams.get('series_id')));
    if (url.includes('cnn.io')) return json(cnn);
    if (url.includes('yahoo.com')) return json(chart(decodeURIComponent(new URL(url).pathname.split('/').at(-1))));
    throw new Error('Unbekannte Quelle');
}

test('Yahoo – Tageskerzen nur einmal, letzter Preis aus den Metadaten', () => {
    const { values, observed } = parseYahoo('ftse_price', chart('VWCE.DE'), NOW);
    assert.deepEqual(values, { ftse_price: 220, sma200: 101.595, sma50: 176.88 });
    assert.equal(observed, CHECK);
    const broken = chart('VWCE.DE');
    const row = broken.chart.result[0];
    row.meta.currency = 'USD';
    assert.throws(() => parseYahoo('ftse_price', broken, NOW));
    row.meta.currency = 'EUR';
    row.indicators.quote[0].close.fill(null, 0, 2);
    assert.throws(() => parseYahoo('ftse_price', broken, NOW));
    assert.throws(() => parseYahoo('vix', chart('^TNX'), NOW));
});

test('JustETF zählt echte Handelstage und verarbeitet absteigende Zeitreihen', () => {
    const weekend = { date: '2026-12-12', value: { raw: 999 } };
    const alt = { series: [...just.series, weekend, just.series[100]].reverse() };
    const { values, observed } = parseJustETF(alt, NOW);
    assert.deepEqual(values, { ftse_price: 201, sma200: 101.5, sma50: 176.5 });
    assert.equal(observed, '2026-12-18');
    assert.throws(() => parseJustETF({ series: alt.series.slice(0, 199) }, NOW));
});

test('Cboe und CNN behalten den beobachteten Stand', () => {
    assert.deepEqual(parseCboe(cboe), { observed: '2026-12-18', values: { vix: 17.39 } });
    assert.deepEqual(parseCNN(cnn), { observed: CHECK, values: { fng: 40.4 } });
    assert.throws(() => parseCboe('<html>blocked</html>'));
    assert.throws(() => parseCNN({ fear_and_greed: { score: 20 } }));
});

test('Fehler auf beiden Yahoo-Hosts lösen Ausweichquellen aus', async () => {
    const fetcher = url => {
        if (url.includes('yahoo')) return json({}, 429);
        if (url.includes('justetf')) return json(just);
        if (url.includes('cboe')) return new Response(cboe);
        return healthy(url);
    };
    const { snapshot, errors } = await fetchMarkets({ fetcher, now: NOW });
    assert.equal(snapshot.sources.ftse_price, 'justETF');
    assert.equal(snapshot.sources.vix, 'Cboe');
    assert.equal(snapshot.fng, 40.4);
    // Ein reines Tagesdatum gilt während der Sitzung nicht als Intraday-Kurs.
    assert.match(errors.vix, /Cboe veraltet/);
    assert.match(errors.ftse_price, /justETF veraltet/);
    assert.match(errors.eurusd, /HTTP 429/);
    assert.match(errors.treasury, /HTTP 429/);
    await collectFred(snapshot, 'test', { fetcher, now: NOW, retryMs: 0 });
    assert.equal(snapshot.treasury, 4.972);
    assert.equal(snapshot.eurusd, 1.0699);
});

test('HTTP 200 mit altem Kurs wird durch neuere zweite Quelle ersetzt', async () => {
    let attempts = 0;
    const fetcher = url => {
        if (url.includes('%5EVIX')) {
            attempts++;
            if (url.includes('query2')) {
                const old = chart('^VIX');
                old.chart.result[0].meta.regularMarketTime -= 86400;
                old.chart.result[0].meta.regularMarketPrice = 44;
                return json(old);
            }
        }
        return healthy(url);
    };
    const { snapshot } = await fetchMarkets({ now: NOW, fetcher });
    assert.equal(attempts, 2);
    assert.equal(snapshot.vix, 17.39);
    assert.equal(snapshot.as_of.vix, CHECK);
});

test('FRED – fehlende Beobachtungen ignorieren, vier vollständige Wochen erforderlich', () => {
    const data = fredAnswer('ICSA');
    assert.deepEqual(observations(data, NOW, 4), { value: 187000, date: '2026-12-12' });
    data.observations[2].value = '.';
    assert.throws(() => observations(data, NOW, 4));
    data.observations[2] = { date: '2026-11-14', value: '170000' };
    assert.throws(() => observations(data, NOW, 4));
});

test('vollständiger Ablauf, Einheiten, Formeln und FRED-Schlüssel nur für FRED', async () => {
    const key = 'only-for-test';
    let tries = 0;
    const fetcher = url => {
        assert.equal(url.includes(key), url.includes('stlouisfed'));
        if (url.includes('T10Y2Y') && tries++ === 0) return json({}, 503);
        return healthy(url);
    };
    const data = await update(null, key, { now: NOW, fetcher, retryMs: 0 });
    assert.equal(tries, 2);
    assert.equal(data.margin_debt, 734.6);
    assert.equal(data.icsa, 187000);
    assert.equal(data.buffett, 159.7);
    for (const k of Object.keys(LABELS)) {
        assert.ok(Number.isFinite(data[k]));
        assert.equal(data.field_times[k], CHECK);
        assert.ok(data.as_of[k]);
        assert.ok(data.sources[k]);
    }
    assert.ok(!JSON.stringify(data).includes(key));
});

test('Teilausfall übernimmt Wert, Zeitpunkt und Quelle, Totalausfall erzeugt kein neues Datum', async () => {
    const prev = complete(NOW - 10 * MINUTE);
    const fail = () => json({}, 403);
    const fetcher = url => url.includes('UNRATE') ? fail() : healthy(url);
    const warn = [];
    const old = console.warn;
    try {
        console.warn = msg => warn.push(msg);
        const data = await update(prev, 'test', { now: NOW, fetcher, retryMs: 0 });
        assert.equal(data.field_times.unrate, prev.field_times.unrate);
        assert.equal(data.unrate, prev.unrate);
        assert.equal(data.as_of.unrate, prev.as_of.unrate);
        assert.ok(warn.some(s => s.includes('UNRATE')));
        await assert.rejects(update(prev, 'test', { now: NOW, fetcher: fail }), /Alle Datenquellen/);
        await assert.rejects(collectFred(emptySnapshot(), '', { now: NOW, fetcher }), /FRED_API_KEY/);
    } finally { console.warn = old; }
});

test('nur fester öffentlicher Kursabruf, keine frei wählbare URL', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const base = 'https://example.test/api/market';
    assert.equal((await market(new Request(base, { method: 'POST' }))).status, 405);
    assert.equal((await market(new Request(base + '?anything=1'))).status, 400);
    const saved = globalThis.fetch;
    try {
        globalThis.fetch = healthy;
        const response = await market(new Request(base));
        assert.equal(response.status, 200);
        assert.match(response.headers.get('Netlify-CDN-Cache-Control'), /max-age=300/);
        assert.equal(response.headers.get('access-control-allow-origin'), 'https://markuslangenberg66-cyber.github.io');
        assert.equal((await response.json()).ftse_price, 220);
    } finally { globalThis.fetch = saved; }
});
