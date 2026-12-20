import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshFeed, saveData, savedData, fetchJSON } from '../lib/feed.js';
import { signalState } from '../lib/freshness.js';
import { emptySnapshot, MINUTE } from '../lib/snapshot.js';
import { complete, quotes, json, NOW } from './fixtures.js';
const now = () => NOW;
const ignore = () => {};
const isMarket = url => url.includes('.netlify.app');
const raw = url => url.includes('raw.githubusercontent');

test('schneller Kursdienst zeichnet vor blockiertem Pages-Abruf', async () => {
    const slow = Promise.withResolvers();
    const first = Promise.withResolvers();
    const fetcher = url => isMarket(url) ? json(quotes()) : slow.promise;
    const finished = refreshFeed(emptySnapshot(), first.resolve, { fetcher, now });
    const early = await first.promise;
    assert.equal(early.snapshot.vix, 31);
    assert.ok(early.confirmed);
    assert.ok(!early.hasMacro);
    slow.resolve(json({ ...complete(NOW - MINUTE), vix: 18 }));
    const done = await finished;
    assert.ok(done.hasMacro);
    assert.equal(done.snapshot.vix, 31);
    assert.equal(done.snapshot.real_rate, 2.86);
});

test('GitHub Pages ist sofort sichtbar, auch wenn der Kursdienst später antwortet', async () => {
    const slow = Promise.withResolvers();
    const first = Promise.withResolvers();
    const fetcher = url => isMarket(url) ? slow.promise : json(complete(NOW - MINUTE));
    const finished = refreshFeed(emptySnapshot(), first.resolve, { fetcher, now });
    assert.equal((await first.promise).snapshot.ftse_price, 150);
    slow.resolve(json({ ...quotes(), ftse_price: 163, unrate: 96 }));
    const done = await finished;
    assert.equal(done.snapshot.ftse_price, 163);
    assert.equal(done.snapshot.unrate, 4);
    assert.equal(signalState(done.snapshot, done.confirmed, NOW), 'wait');
});

test('defekte oder verspätete Pages-Datei holt den direkten GitHub-Stand', async () => {
    for (const bad of [() => json({}, 404), () => new Response('<html>Fehler</html>'),
        () => json({ ...complete(NOW - 90 * MINUTE), fng: 80 }), () => json({})]) {
        const fetcher = url => isMarket(url) ? json({}, 503) : raw(url) ? json(complete()) : bad();
        const result = await refreshFeed(emptySnapshot(), ignore, { fetcher, now });
        assert.ok(result.confirmed && result.hasMacro);
        assert.equal(result.snapshot.fng, 26.5);
        assert.equal(result.snapshot.timestamp, complete().timestamp);
    }
});

test('ungültige Einzelwerte und alte Kursstände in einer lesbaren Datei lösen den Ersatzabruf aus', async () => {
    for (const corrupt of [
        d => { d.ftse_price = 0; },
        d => { d.field_times.vix = 'kein Zeitstempel'; },
        d => { d.as_of.fng = '2026-12-17T19:00:00Z'; },
        d => { d.unrate = ''; }
    ]) {
        const pages = complete(NOW - MINUTE);
        corrupt(pages);
        let fallback = 0;
        const fetcher = url => {
            if (isMarket(url)) return json({}, 503);
            if (!raw(url)) return json(pages);
            fallback++;
            return json(complete());
        };
        const result = await refreshFeed(complete(NOW - 2 * MINUTE), ignore, { fetcher, now });
        assert.equal(fallback, 1);
        assert.ok(result.confirmed && result.hasMacro && result.hasQuotes);
        assert.equal(result.snapshot.field_times.unrate, complete().timestamp);
        assert.equal(result.snapshot.as_of.fng, complete().as_of.fng);
    }
});

test('eine ältere Cache-Antwort ist kein Fehler und bestätigt keine neueren gespeicherten Werte', async () => {
    const fetcher = url => json(isMarket(url) ? quotes(NOW - 2 * MINUTE) : complete(NOW - MINUTE));
    const ok = await refreshFeed(emptySnapshot(), ignore, { fetcher, now });
    assert.ok(ok.confirmed);
    assert.deepEqual(ok.errors, []);
    const newer = await refreshFeed(complete(), ignore, { fetcher, now });
    assert.equal(newer.any, false);
    assert.equal(newer.confirmed, false);
    assert.equal(newer.snapshot.timestamp, complete().timestamp);
});

test('ein fehlender SMA50 der neueren Reihe bleibt erkennbar, auch wenn die alte Reihe vollständig war', async () => {
    const market = Promise.withResolvers();
    const first = Promise.withResolvers();
    const fetcher = url => isMarket(url) ? market.promise : json(complete(NOW - MINUTE));
    const finished = refreshFeed(emptySnapshot(), first.resolve, { fetcher, now });
    assert.equal((await first.promise).hasQuotes, true);
    market.resolve(json({ ...quotes(), sma50: null }));
    const result = await finished;
    assert.equal(result.hasQuotes, false);
    assert.equal(result.snapshot.sma50, undefined);
    assert.equal(result.confirmed, true);
});

test('alte, unbestätigte Kurse bleiben sichtbar, können aber kein Kaufsignal erzeugen', async () => {
    const previous = complete(NOW - MINUTE);
    const fetcher = () => json({ ...complete(), fng: null });
    const result = await refreshFeed(previous, ignore, { fetcher, now });
    assert.equal(result.snapshot.fng, 26.5);
    assert.equal(result.snapshot.field_times.fng, previous.timestamp);
    assert.equal(signalState(result.snapshot, result.confirmed, NOW), 'unverified');
    const offline = await refreshFeed(previous, ignore, { fetcher: () => { throw new Error('offline'); }, now });
    assert.equal(offline.any, false);
    assert.equal(offline.snapshot, previous);
    assert.equal(offline.confirmed, false);
    assert.equal(offline.errors.length, 3);
});

test('Zeitlimit gilt für Antwortkopf und -inhalt', async () => {
    const interrupted = signal => new Promise((resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    await assert.rejects(fetchJSON('test', 20, (_, { signal }) => interrupted(signal)), { name: 'AbortError' });
    await assert.rejects(fetchJSON('test', 20, (_, { signal }) => ({
        ok: true, json: () => interrupted(signal)
    })), { name: 'AbortError' });
});

test('blockierter oder ungültiger lokaler Speicher stört den Abruf nicht', () => {
    const saved = new Map();
    globalThis.localStorage = { getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v) };
    try {
        saveData(quotes(Date.now() - 5000));
        assert.equal(savedData().ftse_price, 150);
        globalThis.localStorage.getItem = () => '{!';
        assert.deepEqual(savedData(), emptySnapshot());
        globalThis.localStorage = { setItem: () => { throw new Error('Storage disabled'); } };
        assert.doesNotThrow(() => saveData(complete()));
    } finally { delete globalThis.localStorage; }
});

test('ein langsamer Tab löscht weder neuere Kurse noch zusätzliche Makrodaten im Offline-Speicher', () => {
    const saved = new Map();
    globalThis.localStorage = { getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v) };
    try {
        const recent = complete(Date.now() - 5000);
        saveData(recent);
        saveData({ ...quotes(Date.now() - MINUTE), vix: 19 });
        assert.deepEqual(savedData(), recent);
    } finally { delete globalThis.localStorage; }
});
