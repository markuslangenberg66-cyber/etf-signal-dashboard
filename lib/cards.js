import { calculateScore } from './score.js';
import { entryChecks, fieldStatus } from './freshness.js';
import { LABELS } from './snapshot.js';

const byId = id => document.getElementById(id);
const fmt = (n, digits = 2) => n == null ? '–' : n.toLocaleString('de-DE', {
    minimumFractionDigits: digits, maximumFractionDigits: digits
});
const pct = n => fmt(n) + ' %';
const signed = (n, digits) => (n > 0 ? '+' : '') + fmt(n, digits) + ' %';
const set = (id, value) => { byId(id).textContent = value; };

function badge(id, [label, tone], issue) {
    const node = byId('badge-' + id);
    node.textContent = issue || label;
    node.className = 'badge ' + (issue ? 'mid' : tone);
}

function progress(id, width, ok) {
    const bar = byId('progress-' + id);
    bar.style.width = Math.max(0, Math.min(100, width)) + '%';
    bar.className = 'h-full transition-all duration-700 ' + (ok ? 'bg-stitch-primary' : 'bg-stitch-outline');
}

// Die Stufen beschreiben das bisherige Modell. In jeder Zeile steht zuerst
// die exklusive Obergrenze, danach Beschriftung, Farbe und Erläuterung.
const levels = (value, rows) => rows.find(([limit]) => value < limit).slice(1);
const indicators = {
    treasury: [pct, v => levels(v, [
        [3, 'Rückenwind', 'good', 'Die Rendite der zehnjährigen US-Anleihe liegt unter 3 %.'],
        [4, 'Neutral', 'neutral', 'Die Rendite liegt zwischen 3 und 4 %.'],
        [4.5, 'Leichter Gegenwind', 'mid', 'Die Rendite hat die Marke von 4 % erreicht.'],
        [5, 'Gegenwind', 'caution', 'Die Rendite liegt bei mindestens 4,5 %.'],
        [Infinity, 'Starker Gegenwind', 'bad', 'Die Rendite beträgt mindestens 5 %.']
    ])],
    buffett: [v => fmt(v, 0) + ' %', v => levels(v, [
        [75, 'Unterbewertet', 'good'], [100, 'Fair bewertet', 'neutral'],
        [125, 'Leicht überbewertet', 'mid'], [150, 'Überbewertet', 'caution'],
        [Infinity, 'Extrem überbewertet', 'bad']
    ]), 'Das Modell schätzt den US-Börsenwert aus dem S&P 500 mit einem festen Faktor. Das Ergebnis ist ein Näherungswert.'],
    margin_debt: [v => '$' + fmt(v, 1) + 'B', v => levels(v, [
        [500, 'Niedrig', 'good'], [700, 'Moderat', 'neutral'], [850, 'Erhöht', 'mid'],
        [1000, 'Hoch', 'caution'], [Infinity, 'Extrem hoch', 'bad']
    ]), 'FRED erfasst neben Wertpapierkrediten auch andere Forderungen der US-Broker gegenüber Kunden.'],
    yield_curve: [v => signed(v, 2), v => levels(v, [
        [-0.5, 'Invertiert', 'bad', 'Die zweijährige Rendite liegt mehr als 0,5 Prozentpunkte über der zehnjährigen.'],
        [0, 'Leicht invertiert', 'caution', 'Die zweijährige Rendite liegt etwas über der zehnjährigen.'],
        [0.5, 'Flach', 'mid', 'Die beiden Laufzeiten liegen weniger als 0,5 Prozentpunkte auseinander.'],
        [1.5, 'Normal', 'neutral', 'Die zehnjährige Rendite liegt mindestens 0,5 Prozentpunkte über der zweijährigen.'],
        [Infinity, 'Steil', 'good', 'Die Differenz beträgt mindestens 1,5 Prozentpunkte.']
    ])],
    real_rate: [pct, v => levels(v, [
        [0, 'Negativ', 'good'], [0.5, 'Sehr niedrig', 'good'], [1.5, 'Moderat', 'neutral'],
        [2.5, 'Erhöht', 'mid'], [Infinity, 'Stark erhöht', 'bad']
    ]), 'Rendite inflationsgeschützter US-Staatsanleihen. Niedrigere Werte erhalten im Modell mehr Punkte.'],
    unrate: [v => fmt(v, 1) + ' %', v => levels(v, [
        [3.5, 'Sehr niedrig', 'mid'], [5, 'Stark', 'good'],
        [6.5, 'Moderat', 'neutral'], [Infinity, 'Schwach', 'bad']
    ]), 'Das Modell vergibt die meisten Punkte für eine Arbeitslosenquote ab 3,5 % und unter 5 %.'],
    icsa: [v => fmt(v, 0), v => levels(v, [
        [220000, 'Sehr gut', 'good'], [260000, 'Gut', 'neutral'],
        [310000, 'Erhöht', 'mid'], [Infinity, 'Hoch', 'bad']
    ]), 'Durchschnitt der Erstanträge in vier aufeinanderfolgenden Wochen. Weniger Anträge ergeben mehr Punkte.'],
    hys: [pct, v => levels(v, [
        [3, 'Risikoappetit', 'good'], [4, 'Normal', 'neutral'], [5.5, 'Erhöht', 'mid'],
        [7, 'Stress', 'caution'], [Infinity, 'Panik', 'bad']
    ]), 'Der Aufschlag beschreibt die zusätzliche Rendite von US-Hochzinsanleihen. Das Modell bewertet niedrige Aufschläge günstiger.'],
    fedfunds: [pct, v => levels(v, [
        [2, 'Expansiv', 'good'], [3.5, 'Neutral', 'neutral'],
        [5, 'Restriktiv', 'mid'], [Infinity, 'Stark restriktiv', 'bad']
    ]), 'Monatsdurchschnitt des effektiven US-Tagesgeldsatzes. Er fließt nicht in den Score ein.'],
    eurusd: [v => fmt(v, 4), v => v > 1.12 ? ['EUR stark', 'mid'] :
        v > 1.05 ? ['Ausgewogen', 'neutral'] : ['EUR schwach', 'good'],
        'US-Dollar je Euro. Ein stärkerer Euro senkt bei gleichem Dollarkurs den Wert einer US-Anlage in Euro.'],
    umcsent: [v => fmt(v, 1), v => v > 90 ? ['Euphorisch', 'good'] : v > 75 ? ['Positiv', 'good'] :
        v > 60 ? ['Neutral', 'neutral'] : v > 50 ? ['Verunsichert', 'mid'] : ['Angst', 'bad'],
        'Die Universität Michigan ermittelt die US-Verbraucherstimmung. Höhere Werte erhalten mehr Punkte.']
};

function drawScore(data, now) {
    const { total, bars } = calculateScore(data, now);
    const missing = bars.filter(b => b.points == null).map(b => LABELS[b.key]);
    const [label, color, background] = total == null ? ['Unvollständig', 'text-slate-400', ''] :
        total >= 80 ? ['Starke Kaufbedingungen', 'text-stitch-primary', 'bg-stitch-primary'] :
        total >= 60 ? ['Günstige Bedingungen', 'text-stitch-primary', 'bg-stitch-primary/70'] :
        total >= 40 ? ['Neutrale Phase', 'text-yellow-300', 'bg-yellow-400/70'] :
        total >= 20 ? ['Vorsicht', 'text-stitch-tertiary', 'bg-stitch-tertiary/70'] :
        ['Risiko-Umfeld', 'text-stitch-error', 'bg-stitch-error/70'];
    set('composite-score-display', total ?? '–');
    byId('composite-score-display').className = 'text-8xl sm:text-9xl font-black leading-none transition-all ' + color;
    set('composite-score-badge', label);
    set('composite-score-expl', missing.length
        ? 'Für den Gesamtwert fehlen aktuelle Daten zu ' + missing.join(', ') + '.'
        : 'Die sechs Faktoren ergeben zusammen ' + total + ' Punkte. Das Kaufsignal oben hängt nur von VIX, VWCE im Vergleich zum SMA200 und Fear & Greed ab.');
    const bar = byId('composite-score-bar');
    bar.style.width = (total ?? 0) + '%';
    bar.className = 'h-full transition-all duration-700 rounded-full ' + background;
    for (const { id, max, points } of bars) {
        byId('sb-' + id).style.width = ((points ?? 0) / max * 100) + '%';
        set('pts-' + id, (points ?? '–') + '/' + max + ' Pt');
        byId('pts-' + id).toggleAttribute('data-zero', points === 0);
    }
}

export function drawCards(data, now) {
    const issue = k => fieldStatus(data, k, now);
    const checks = entryChecks(data);
    const trendIssue = issue('ftse_price') || issue('sma200');
    set('val-vix', fmt(data.vix));
    set('val-price', fmt(data.ftse_price));
    set('val-sma', fmt(data.sma200));
    set('val-fng', fmt(data.fng, 1));
    badge('vix', checks.vix ? ['Über 30', 'good'] : ['Bis 30', 'neutral'], issue('vix'));
    badge('trend', checks.ftse_price ? ['Bis SMA200', 'good'] : ['Über SMA200', 'neutral'], trendIssue);
    badge('sentiment', checks.fng ? ['Unter 30', 'good'] : ['Ab 30', 'neutral'], issue('fng'));
    progress('vix', (data.vix ?? 0) / 45 * 100, checks.vix && !issue('vix'));
    progress('fng', 100 - (data.fng ?? 100), checks.fng && !issue('fng'));

    const crossIssue = trendIssue || issue('sma50');
    const golden = data.sma50 >= data.sma200;
    set('val-cross', crossIssue ? '–' : golden ? 'GOLDEN' : 'DEATH');
    byId('val-cross').className = 'display-lg ' + (crossIssue ? 'text-white' : golden ? 'text-stitch-primary' : 'text-stitch-error');
    badge('cross', golden ? ['Bullish', 'good'] : ['Bearish', 'bad'], crossIssue);
    set('txt-cross-expl', crossIssue ? 'Für den Vergleich werden beide Mittelwerte benötigt.' :
        'SMA50 (' + fmt(data.sma50) + ') ' + (golden ? '≥' : '<') + ' SMA200 (' + fmt(data.sma200) + ').');

    // Der Abstand braucht nur Kurs und SMA200, keinen SMA50.
    const distance = data.ftse_price != null && data.sma200 > 0 ? (data.ftse_price / data.sma200 - 1) * 100 : null;
    set('val-sma-dist', distance == null ? '–' : signed(distance, 1));
    badge('sma-dist', levels(distance, [
        [-10, 'Stark überverkauft', 'good'], [-5, 'Kaufzone', 'good'], [0, 'Leicht darunter', 'mid'],
        [5, 'Am Trend', 'neutral'], [15, 'Über Trend', 'caution'], [Infinity, 'Stark überkauft', 'bad']
    ]), trendIssue);
    set('txt-sma-dist-expl', trendIssue ? 'Kein aktueller Vergleich verfügbar.' :
        distance === 0 ? 'Der Kurs entspricht dem SMA200.' : 'Der Kurs liegt ' + fmt(Math.abs(distance), 1) +
        ' % ' + (distance < 0 ? 'unter' : 'über') + ' dem Mittel der letzten 200 Handelstage.');

    for (const [key, [format, classify, text]] of Object.entries(indicators)) {
        const id = key.replaceAll('_', '-');
        const value = data[key];
        const problem = issue(key);
        const info = value == null ? [] : classify(value);
        set('val-' + id, value == null ? '–' : format(value));
        badge(id, info, problem);
        set('txt-' + id + '-expl', problem ? (value == null ? 'Keine Daten verfügbar.' :
            'Letzter bekannter Wert. Den Stand findest du unter Datenquellen.') : info[2] ?? text);
    }
    drawScore(data, now);
}
