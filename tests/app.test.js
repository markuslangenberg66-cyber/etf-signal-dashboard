import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { setImmediate as flush } from 'node:timers/promises';
import vm from 'node:vm';
import { complete, quotes, json, NOW } from './fixtures.js';
import { MINUTE } from '../lib/snapshot.js';

function element() {
    return Object.assign(new EventTarget(), {
        style: {}, classList: { toggle() {}, add() {}, remove() {} },
        setAttribute() {}, removeAttribute() {}, toggleAttribute() {}
    });
}

test('Browserablauf mit Uhr, Ausfall, erneutem Öffnen und lokaler Benachrichtigung', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: NOW });
    const markup = await readFile(new URL('../index.html', import.meta.url), 'utf8');
    const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length);
    const nodes = Object.fromEntries(ids.map(id => [id, element()]));
    const doc = Object.assign(new EventTarget(), {
        hidden: false,
        getElementById: id => nodes[id],
        querySelector: () => element()
    });
    let count = 0, calls = 0, failed = false, vix = 35;
    const reg = { active: true, showNotification: async () => { count++; } };
    const serviceWorker = { register: async () => reg, ready: Promise.resolve(reg), getRegistration: async () => reg };
    const permission = { permission: 'granted' };
    const win = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }), Notification: permission });
    const nav = { onLine: true, serviceWorker, locks: { request: async (_, fun) => fun() } };
    const store = new Map();
    const env = {
        document: doc, window: win, navigator: nav, Notification: permission,
        localStorage: { setItem: (k,v) => store.set(k,v), getItem: k => store.get(k) },
        fetch: async url => {
            calls++;
            if (failed) throw new Error('Netz nicht erreichbar');
            return json({ ...(url.includes('netlify') ? quotes(Date.now()) : complete(Date.now())), vix });
        }
    };
    for (const [k,v] of Object.entries(env)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, k);
        Object.defineProperty(globalThis, k, { value: v, configurable: true });
        t.after(() => original ? Object.defineProperty(globalThis, k, original) : delete globalThis[k]);
    }
    const button = nodes.refresh;
    await import('../app.js');
    await flush();
    assert.equal(nodes['global-text'].textContent, 'BUY SIGNAL ACTIVE');
    assert.equal(nodes['composite-score-display'].textContent, 60);
    assert.equal(count, 1);
    assert.equal(calls, 2);
    const checked = nodes['last-update'].textContent;
    assert.match(checked, /Geprüft \d\d:\d\d:\d\d · Kursabruf/);
    t.mock.timers.tick(1000);
    button.dispatchEvent(new Event('click'));
    button.dispatchEvent(new Event('click'));
    assert.equal(button.disabled, true);
    await flush();
    assert.equal(calls, 4);
    assert.equal(count, 1);
    assert.equal(button.disabled, false);
    assert.notEqual(nodes['last-update'].textContent, checked);

    failed = true;
    button.dispatchEvent(new Event('click'));
    await flush();
    assert.equal(nodes['global-text'].textContent, 'SIGNAL PAUSIERT');
    assert.match(nodes['last-update'].textContent, /Abruf fehlgeschlagen/);
    assert.equal(button.disabled, false);
    assert.equal(count, 1);
    failed = false;
    t.mock.timers.tick(30000);
    await flush();
    assert.equal(nodes['global-text'].textContent, 'BUY SIGNAL ACTIVE');
    assert.equal(count, 1);

    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    const before = calls;
    t.mock.timers.tick(8 * MINUTE);
    await flush();
    assert.equal(calls, before);
    vix = 20;
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('focus'));
    await flush();
    assert.equal(calls, before + 2);
    assert.equal(nodes['global-text'].textContent, 'NO SIGNAL');
    nav.onLine = false;
    win.dispatchEvent(new Event('offline'));
    assert.match(nodes['last-update'].textContent, /Offline/);
    vix = 31;
    nav.onLine = true;
    win.dispatchEvent(new Event('online'));
    await flush();
    assert.equal(nodes['global-text'].textContent, 'BUY SIGNAL ACTIVE');
    assert.equal(count, 2);
    t.mock.timers.tick(5 * MINUTE);
    await flush();
    assert.equal(calls, before + 6);
    assert.equal(count, 2);
});

test('Service Worker speichert nur vorhandene App-Dateien und wahrt fremde Caches', async () => {
    const script = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
    const scope = 'https://example.test/etf-signal-dashboard/';
    const listeners = {};
    let shell = [];
    const deleted = [];
    const self = {
        registration: { scope }, addEventListener: (type, f) => { listeners[type] = f; },
        skipWaiting() {}, clients: { claim() {} }
    };
    const caches = {
        open: async () => ({ addAll: requests => { shell = requests.map(r => r.url); } }),
        keys: async () => ['other-site-cache', 'etf-signal-cache-v6', 'etf-signal-dashboard-shell-1'],
        delete: async k => deleted.push(k)
    };
    vm.runInNewContext(script, { self, caches, URL, Request });
    let job;
    for (const name of ['install','activate']) {
        listeners[name]({ waitUntil: p => { job = p; } });
        await job;
    }
    assert.ok(shell.length > 8);
    const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
    for (const url of shell) {
        assert.ok(url.startsWith(scope));
        assert.ok(!url.includes('data.json'));
        const path = url.slice(scope.length);
        if (path.includes('?')) assert.ok(html.includes(path));
        await access(new URL('../' + path, import.meta.url));
    }
    assert.deepEqual(deleted, ['etf-signal-cache-v6', 'etf-signal-dashboard-shell-1']);
    for (const url of [scope + 'data.json?t=123', 'https://example.test/other/app.js', 'https://other.example/']) {
        listeners.fetch({ request: new Request(url), respondWith: () => assert.fail('Fremde Anfragen und Daten bleiben unberührt') });
    }
});
