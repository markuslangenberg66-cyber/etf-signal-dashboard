import { LABELS, MINUTE, SIGNAL } from './lib/snapshot.js';
import { fieldStatus, signalState } from './lib/freshness.js';
import { refreshFeed, saveData, savedData } from './lib/feed.js';
import { drawCards } from './lib/cards.js';

const byId = id => document.getElementById(id);
const refreshButton = byId('refresh');
const signalText = byId('global-text');
const feedNote = byId('feed-note');
const details = byId('data-details');
const sourceTable = byId('sources');
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const checkClock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const formatStamp = (stamp, today = true) => {
    if (!stamp) return '–';
    if (stamp.length === 10) return stamp.split('-').reverse().join('.');
    const t = new Date(stamp);
    const prefix = today && t.toDateString() === new Date().toDateString() ? '' : date.format(t) + ' · ';
    return prefix + clock.format(t);
};

let feed = { snapshot: savedData(), confirmed: false, any: false, errors: [] };
let loading = false;
let timer;
let lastAttempt = 0;
let lastCheck = 0;
let failures = 0;
let nextTry = 0;

function showSources(now, issues) {
    const data = feed.snapshot;
    const offline = !navigator.onLine;
    const oldest = SIGNAL.map(k => data.field_times[k]).filter(Boolean)
        .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const label = oldest ? 'Kursabruf ' + formatStamp(oldest) : 'Keine Signalwerte';
    const age = oldest ? Math.max(0, Math.floor((now - Date.parse(oldest)) / MINUTE)) : 0;
    const ago = age < 1 ? 'gerade eben' : age < 60 ? 'vor ' + age + ' Min.' :
        age < 1440 ? 'vor ' + Math.floor(age / 60) + ' Std.' : age < 2880 ? 'gestern' : 'vor ' + Math.floor(age / 1440) + ' Tagen';
    const backup = !feed.any && !!data.timestamp;
    const affected = Object.keys(issues);
    const partial = !feed.hasQuotes || !feed.hasMacro;
    const warning = offline || (!loading && (backup || affected.length || partial));
    details.toggleAttribute('data-warning', Boolean(warning));
    let message = label + (oldest ? ' · ' + ago : '');
    if (offline) message = 'Offline · ' + (data.timestamp ? 'Gespeicherte Daten vom ' + formatStamp(data.timestamp, false) : 'Keine Daten gespeichert');
    else if (loading) message = data.timestamp ? 'Aktualisiere … · ' + label : 'Marktdaten werden geladen …';
    else if (!feed.any) message = 'Abruf fehlgeschlagen · ' + (backup ? 'Letzter Stand ' + formatStamp(data.timestamp, false) : 'Neuer Versuch folgt');
    else if (affected.length || partial) message += ' · Daten lückenhaft';
    else if (lastCheck) message = 'Geprüft ' + checkClock.format(lastCheck) + ' · ' + label;
    byId('last-update').textContent = message;
    if (!details.open) return;

    const notes = [];
    if (!feed.any && data.timestamp) notes.push('Du siehst die auf diesem Gerät gespeicherten Werte.');
    if (affected.length) notes.push('Prüfe den Stand von ' + affected.map(k => LABELS[k]).join(', ') + '.');
    if (!loading && feed.errors.length) notes.push('Hinweise zum Abruf — ' + feed.errors.join(' · ') + '.');
    if (!notes.length) notes.push('Kurse werden bei geöffneter App alle fünf Minuten geprüft. Makrodaten kommen aus dem GitHub-Datenbestand.');
    feedNote.textContent = notes.join(' ');
    const rows = document.createDocumentFragment();
    for (const [key, name] of Object.entries(LABELS)) {
        const row = document.createElement('tr');
        const cell = row.insertCell();
        cell.textContent = name;
        const source = document.createElement('small');
        source.textContent = data.sources[key] || '–';
        cell.append(source);
        row.insertCell().textContent = formatStamp(data.as_of[key], false);
        row.insertCell().textContent = formatStamp(data.field_times[key], false);
        const note = issues[key] || (!loading && (backup || feed.unconfirmed?.includes(key)) ? 'gespeichert' : '');
        if (note) {
            row.className = 'source-warning';
            cell.append(document.createTextNode(note));
        }
        rows.append(row);
    }
    sourceTable.replaceChildren(rows);
}

function showSignal(mode, issues) {
    const names = SIGNAL.filter(k => issues[k]).map(k => LABELS[k]).join(', ');
    const content = {
        checking: ['⌛', 'Datenprüfung', 'Kurs, VIX und Fear & Greed werden geprüft.'],
        missing: ['⚠️', 'SIGNAL PAUSIERT', 'Daten fehlen oder sind ungültig für ' + names + '.'],
        stale: ['⚠️', 'SIGNAL PAUSIERT', 'Kein aktueller Stand für ' + names + '.'],
        unverified: ['⚠️', 'SIGNAL PAUSIERT', 'Gespeicherte Werte sind noch nicht bestätigt.'],
        buy: ['🚀', 'BUY SIGNAL ACTIVE', 'Alle drei Bedingungen sind erfüllt.'],
        wait: ['⛔', 'NO SIGNAL', 'Die drei Bedingungen sind derzeit nicht gemeinsam erfüllt.']
    };
    const [icon, title, explanation] = content[mode];
    byId('global-icon').textContent = icon;
    signalText.textContent = title;
    signalText.className = 'display-lg transition-all ' + (mode === 'buy' ? 'text-stitch-primary' :
        mode === 'wait' || mode === 'checking' ? 'text-white' : 'text-stitch-secondary');
    document.querySelector('.status-subtext').textContent = explanation;
    byId('global-status').classList.toggle('border-stitch-primary', mode === 'buy');
    byId('global-status').classList.toggle('border-stitch-outline/20', mode !== 'buy');
}

function render() {
    const data = feed.snapshot;
    const now = Date.now();
    const issues = {};
    for (const k of Object.keys(LABELS)) {
        const issue = fieldStatus(data, k, now);
        if (issue) issues[k] = issue;
    }
    const mode = signalState(data, feed.confirmed && navigator.onLine, now);
    showSources(now, issues);
    // Ein positives Zwischenergebnis erst nach dem Abgleich beider Quellen zeigen.
    showSignal(loading && (!feed.confirmed || mode === 'buy') && navigator.onLine ? 'checking' : mode, issues);
    if (!loading || data.timestamp) {
        drawCards(data, now);
        for (const [key, id] of [['ftse_price', 'price'], ['vix', 'vix'], ['fng', 'fng']]) {
            byId('time-' + id).textContent = data.as_of[key] ?
                'Stand ' + formatStamp(data.as_of[key], false) : 'Stand unbekannt';
        }
    }
    return mode;
}

const NOTIFIED = 'etf-signal-dashboard:alert';
let notified = false;
try { notified = localStorage.getItem(NOTIFIED) === 'buy'; } catch { /* privates Fenster */ }

function markNotified(value) {
    notified = value;
    try { localStorage.setItem(NOTIFIED, value ? 'buy' : 'wait'); } catch { /* Speicher gesperrt */ }
}

async function notifyOnce(mode) {
    if (mode === 'wait') {
        markNotified(false);
        return;
    }
    if (mode !== 'buy' || notified || !('Notification' in window) ||
        Notification.permission !== 'granted' || !('serviceWorker' in navigator)) return;
    try {
        const registration = await navigator.serviceWorker.getRegistration();
        if (!registration?.active || !navigator.onLine ||
            signalState(feed.snapshot, feed.confirmed) !== 'buy') return;
        try { if (localStorage.getItem(NOTIFIED) === 'buy') return; } catch { /* Speicher gesperrt */ }
        await registration.showNotification('Kaufsignal!', {
            body: 'Alle drei Kriterien für den FTSE All-World sind erfüllt.',
            icon: './icon.svg', tag: 'etf-signal'
        });
        markNotified(true);
    } catch (error) {
        console.warn('Benachrichtigung nicht verfügbar', error.message);
    }
}

function notify(mode) {
    // Zwei offene Tabs können denselben Übergang gleichzeitig bemerken.
    if (navigator.locks && (mode === 'buy' || mode === 'wait')) {
        return navigator.locks.request(NOTIFIED, () => notifyOnce(mode)).catch(() => notifyOnce(mode));
    }
    return notifyOnce(mode);
}

window.addEventListener('storage', event => {
    if (event.key === NOTIFIED) notified = event.newValue === 'buy';
});

function schedule(delay) {
    clearTimeout(timer);
    nextTry = Date.now() + delay;
    if (!document.hidden && navigator.onLine) timer = setTimeout(refreshData, delay);
}

async function refreshData() {
    if (loading) return;
    clearTimeout(timer);
    lastAttempt = Date.now();
    loading = true;
    refreshButton.disabled = true;
    refreshButton.setAttribute('aria-busy', 'true');
    try {
        render();
        feed = await refreshFeed(feed.snapshot, progress => {
            feed = progress;
            render();
        });
        if (feed.any) {
            lastCheck = Date.now();
            saveData(feed.snapshot);
        }
    } catch (error) {
        console.warn('Datenabruf fehlgeschlagen', error);
        feed = { ...feed, any: false, confirmed: false, errors: ['Abruf unterbrochen'] };
    } finally {
        loading = false;
        refreshButton.disabled = false;
        refreshButton.removeAttribute('aria-busy');
        const ok = feed.hasQuotes && feed.hasMacro && feed.any &&
            SIGNAL.every(k => !fieldStatus(feed.snapshot, k));
        failures = ok ? 0 : Math.min(failures + 1, 5);
        // Kurze Aussetzer schnell abfangen, bei längeren Ausfällen schonend abfragen.
        schedule(ok ? 5 * MINUTE : Math.min(30000 * 2 ** (failures - 1), 5 * MINUTE));
    }
    const mode = render();
    if (navigator.onLine && feed.confirmed) void notify(mode);
}

function resume() {
    if (document.hidden || loading) return;
    render();
    if (!navigator.onLine) return;
    if (Date.now() >= nextTry || Date.now() - lastAttempt >= 2 * MINUTE) void refreshData();
    else schedule(nextTry - Date.now());
}

function setupInstallation() {
    let deferredPrompt = null;
    window.addEventListener('beforeinstallprompt', e => {
        e.preventDefault();
        deferredPrompt = e;

        // Zeige den echten Installations-Button im Modal
        const nativeBtn = document.getElementById('btn-native-install');
        if (nativeBtn) nativeBtn.classList.remove('hidden');
    });

    document.getElementById('btn-install-main').addEventListener('click', () => {
        document.getElementById('manual-install-modal').style.display = 'flex';
    });

    const nativeBtn = document.getElementById('btn-native-install');
    if (nativeBtn) {
        nativeBtn.addEventListener('click', async () => {
            if (deferredPrompt) {
                deferredPrompt.prompt();
                const { outcome } = await deferredPrompt.userChoice;
                deferredPrompt = null;
                if (outcome === 'accepted') {
                    document.getElementById('manual-install-modal').style.display = 'none';
                    document.getElementById('btn-install-main').style.display = 'none';
                }
            }
        });
    }

    document.getElementById('btn-close-modal').addEventListener('click', () => {
        document.getElementById('manual-install-modal').style.display = 'none';
    });

    // Klick auf grauen Hintergrund (Modal schließen)
    document.getElementById('manual-install-modal').addEventListener('click', e => {
        if (e.target.id === 'manual-install-modal') {
            document.getElementById('manual-install-modal').style.display = 'none';
        }
    });

    // PWA Button verstecken, falls App eh schon auf dem Homescreen ist
    if (window.matchMedia('(display-mode: standalone)').matches) {
        document.getElementById('btn-install-main').style.display = 'none';
    }
}

function setupNotifications() {
    const button = byId('enable-notifications');
    if (!('Notification' in window) || !('serviceWorker' in navigator)) return;
    if (Notification.permission === 'granted' && !loading && navigator.onLine && feed.confirmed) {
        void notify(signalState(feed.snapshot, true));
    }
    if (Notification.permission !== 'default') return;
    button.style.display = 'flex';
    button.addEventListener('click', async () => {
        const permission = await Notification.requestPermission();
        if (permission !== 'default') button.style.display = 'none';
        if (permission === 'granted') void refreshData();
    });
}

refreshButton.addEventListener('click', refreshData);
details.addEventListener('toggle', () => { if (details.open) render(); });
document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer);
    else resume();
});
window.addEventListener('pageshow', event => { if (event.persisted) resume(); });
window.addEventListener('focus', resume);
window.addEventListener('online', () => {
    nextTry = 0;
    if (!document.hidden) void refreshData();
});
window.addEventListener('offline', () => {
    clearTimeout(timer);
    feed.confirmed = false;
    render();
});
setInterval(() => { if (!document.hidden && !loading) render(); }, MINUTE);

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
        .then(() => navigator.serviceWorker.ready)
        .then(setupNotifications)
        .catch(error => console.warn('Offline-Modus nicht verfügbar', error.message));
}
setupInstallation();
if (navigator.onLine && !document.hidden) void refreshData();
else render();
