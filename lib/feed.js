import { emptySnapshot, mergeSnapshots, LABELS, MACRO, MINUTE, QUOTES, SIGNAL } from './snapshot.js';
import { fieldStatus } from './freshness.js';

const MARKET = 'https://etf-ledger-quotes-ml66.netlify.app/api/market';
const RAW = 'https://raw.githubusercontent.com/markuslangenberg66-cyber/etf-signal-dashboard/master/data.json';
const STORAGE = 'etf-signal-dashboard:snapshot-v2';

export function savedData() {
    try {
        const input = JSON.parse(localStorage.getItem(STORAGE));
        return mergeSnapshots(emptySnapshot(), input).snapshot;
    } catch {
        return emptySnapshot();
    }
}

export function saveData(snapshot) {
    if (!snapshot.timestamp) return;
    try {
        localStorage.setItem(STORAGE, JSON.stringify(snapshot));
    } catch { /* Auch im privaten Modus ohne persistenten Speicher nutzbar. */ }
}

export async function fetchJSON(url, timeout, fetcher = fetch) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        const response = await fetcher(url, {
            signal: controller.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return await response.json();
    } finally {
        clearTimeout(timer);
    }
}

// Kurse und Datei sind unabhängig. Auch wenn ein Dienst hängt, kommen die
// übrigen Werte sofort zur Anzeige. Nur im laufenden Abruf bestätigte Kurse
// dürfen ein neues Signal auslösen.
export async function refreshFeed(previous, show, { fetcher = fetch, now = Date.now, timeout = 4000 } = {}) {
    let snapshot = previous;
    const verified = new Set();
    const errors = [];
    const query = '?t=' + Math.floor(now() / MINUTE);
    const status = () => ({
        snapshot,
        confirmed: SIGNAL.every(key => verified.has(key)),
        hasMacro: MACRO.every(key => verified.has(key)),
        hasQuotes: QUOTES.every(key => verified.has(key)),
        unconfirmed: Object.keys(LABELS).filter(k => snapshot[k] != null && !verified.has(k)),
        any: verified.size > 0,
        errors: [...errors]
    });

    async function read(name, url, limit, allowed) {
        let data;
        try {
            const json = await fetchJSON(url, limit, fetcher);
            const { snapshot: next, accepted } = mergeSnapshots(snapshot, json, now(), allowed);
            if (!accepted.length) throw new Error('Keine neueren gültigen Daten');
            for (const key of accepted) verified.add(key);
            snapshot = next;
            data = json;
        } catch (error) {
            errors.push(name + ' · ' + (error.name === 'AbortError' ? 'Zeitlimit' : error.message));
            return null;
        }
        show(status());
        return data;
    }

    async function file() {
        const pages = await read('GitHub Pages', './data.json' + query, timeout);
        // Manche Pages-Deployments kommen erst nach dem Git-Commit an.
        if (!pages || now() - Date.parse(pages.timestamp) > 60 * MINUTE ||
            Object.keys(LABELS).some(k => pages[k] == null) ||
            MACRO.some(k => fieldStatus(snapshot, k, now()))) {
            await read('GitHub', RAW + query, timeout);
        }
    }

    await Promise.all([file(), read('Kursdienst', MARKET, timeout + 5000, QUOTES)]);
    return status();
}
