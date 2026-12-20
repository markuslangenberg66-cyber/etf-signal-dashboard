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
