import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MINUTE, QUOTES, emptySnapshot, mergeSnapshots, validTime } from '../lib/snapshot.js';
import { signalState, fieldStatus, tradingDay } from '../lib/freshness.js';
import { calculateScore } from '../lib/score.js';
import { complete, quotes, NOW } from './fixtures.js';

test('unveränderte strikte Grenzwerte und Gleichheit am SMA200', () => {
    const data = quotes();
    assert.equal(signalState(data, true, NOW), 'buy');
    assert.equal(signalState({ ...data, vix: 30 }, true, NOW), 'wait');
    assert.equal(signalState({ ...data, fng: 30 }, true, NOW), 'wait');
    assert.equal(signalState({ ...data, ftse_price: data.sma200 }, true, NOW), 'buy');
    assert.equal(signalState({ ...data, ftse_price: data.sma200 + 0.01 }, true, NOW), 'wait');
    assert.equal(signalState({ ...data, fng: 0 }, true, NOW), 'buy');
    assert.equal(signalState(data, false, NOW), 'unverified');
    assert.equal(signalState({ ...data, sma200: null }, true, NOW), 'missing');
    assert.equal(signalState({ ...data, sma50: null }, true, NOW), 'buy');
    assert.equal(signalState(data, true, NOW + 91 * MINUTE), 'stale');
});

test('ungültige Preise, Zeiten und Zahlen werden nicht still konvertiert', () => {
    const bad = { ...complete(), ftse_price: 0, fng: -1, vix: '45', icsa: NaN, real_rate: Infinity };
    const { snapshot } = mergeSnapshots(emptySnapshot(), bad, NOW);
    for (const key of ['ftse_price', 'sma200', 'vix', 'fng', 'icsa', 'real_rate']) assert.equal(snapshot[key], undefined);
    assert.equal(snapshot.hys, 3.71);
    for (const t of ['2026-02-31', '2026-12-18', 'garbage', null, 0, '2026-12-19T00:00:00Z']) {
        assert.equal(validTime(t, NOW), false);
        assert.throws(() => mergeSnapshots(emptySnapshot(), { timestamp: t }, NOW));
    }
    assert.equal(validTime('2026-02-31', NOW, true), false);
});

test('kein Mischen von Kursreihen oder alten und neuen Kurszeitpunkten', () => {
    const prev = complete(NOW - MINUTE);
    const data = quotes();
    data.sma200 = null;
    data.ftse_price = 160;
    data.vix = 40;
    const merged = mergeSnapshots(prev, data, NOW).snapshot;
    assert.equal(merged.ftse_price, prev.ftse_price);
    assert.equal(merged.field_times.ftse_price, prev.timestamp);
    assert.equal(merged.vix, 40);
    data.sma200 = 153;
    data.field_times.sma200 = prev.timestamp;
    assert.equal(mergeSnapshots(prev, data, NOW).snapshot.ftse_price, prev.ftse_price);
    data.field_times.sma200 = data.timestamp;
    data.sma50 = null;
    const withoutShort = mergeSnapshots(prev, data, NOW).snapshot;
    assert.equal(withoutShort.ftse_price, 160);
    assert.equal(withoutShort.sma50, undefined);
    assert.equal(withoutShort.field_times.sma50, undefined);
});

test('ältere Marktzeit trotz neuer Abfrage, ältere Spiegel und falsche Felder abweisen', () => {
    const prev = complete(NOW - MINUTE);
    const next = quotes();
    next.vix = 20;
    next.as_of.vix = '2026-12-17T19:00:00Z';
    next.real_rate = 0;
    const merged = mergeSnapshots(prev, next, NOW, QUOTES);
    assert.equal(merged.snapshot.vix, prev.vix);
    assert.equal(merged.snapshot.field_times.vix, prev.timestamp);
    assert.equal(merged.snapshot.real_rate, prev.real_rate);
    assert.ok(!merged.accepted.includes('vix'));
    assert.equal(mergeSnapshots(complete(), prev, NOW).accepted.length, 0);
});

test('alte JSON-Datei bleibt anzeigbar, kann kein neues Signal auslösen', () => {
    const old = quotes();
    delete old.field_times;
    delete old.as_of;
    const { snapshot } = mergeSnapshots(emptySnapshot(), old, NOW);
    assert.equal(snapshot.ftse_price, 150);
    assert.equal(signalState(snapshot, true, NOW), 'stale');
});

test('Schlusskurse über das Wochenende gültig, ab Handelsbeginn keine falsche Frische', () => {
    const sunday = Date.parse('2026-12-20T13:00:00Z');
    const data = quotes(sunday);
    for (const key of ['ftse_price', 'sma200', 'sma50']) data.as_of[key] = '2026-12-18T16:36:10Z';
    data.as_of.fng = '2026-12-18T23:59:51Z';
    data.as_of.vix = '2026-12-18T21:15:01Z';
    assert.equal(signalState(data, true, sunday), 'buy');
    data.as_of.vix = '2026-12-18T15:15:01Z';
    assert.equal(signalState(data, true, sunday), 'stale');
    const monday = Date.parse('2026-12-21T09:10:00Z');
    data.field_times.ftse_price = new Date(monday).toISOString();
    assert.equal(fieldStatus(data, 'ftse_price', monday), 'veraltet');
    assert.equal(tradingDay('2026-12-24', true), false);
    assert.equal(tradingDay('2026-12-24', false), true);
    assert.equal(tradingDay('2026-12-25', false), false);
});

test('FRED-Daten altern nach Berichtsperiode, Score erst mit sechs Faktoren', () => {
    const data = complete();
    const { total, bars } = calculateScore(data, NOW);
    assert.equal(total, 60);
    assert.equal(bars.find(b => b.key === 'real_rate').points, 0);
    assert.equal(fieldStatus(data, 'margin_debt', NOW), null);
    assert.equal(fieldStatus(data, 'icsa', NOW), null);
    delete data.icsa;
    const partial = calculateScore(data, NOW);
    assert.equal(partial.total, null);
    assert.equal(partial.bars.find(b => b.id === 'ic').points, null);
    assert.equal(signalState(data, true, NOW), 'buy');
    assert.equal(calculateScore(complete(), NOW + 2 * DAY).total, null);
    data.as_of.unrate = '2025-01-01';
    assert.equal(fieldStatus(data, 'unrate', NOW), 'veraltet');
});
