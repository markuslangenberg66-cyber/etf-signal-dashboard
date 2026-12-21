import { emptySnapshot, mergeSnapshots, LABELS, MACRO } from '../lib/snapshot.js';
import { collectFred } from './fred.js';
import { fetchMarkets } from './markets.js';
import { closingArchive } from './history.js';

export async function update(previous, key, options = {}) {
    const now = options.now ?? Date.now();
    const prev = previous ? mergeSnapshots(emptySnapshot(), previous, now).snapshot : emptySnapshot();
    const archive = closingArchive(previous, now);
    const { snapshot, errors } = await fetchMarkets({ ...options, now, timeout: 6000, budget: 18000, archive });
    const fredErrors = await collectFred(snapshot, key, { ...options, now });
    for (const [name, reason] of Object.entries(errors)) {
        if (snapshot[name] != null && !snapshot.sources[name].startsWith('FRED')) {
            console.warn('::warning::' + name + ' – ' + reason);
        }
    }
    if (!snapshot.timestamp) throw new Error('Alle Datenquellen ausgefallen. Datei bleibt unverändert.');
    const { snapshot: merged, accepted } = mergeSnapshots(prev, snapshot, now);
    if (!accepted.length) throw new Error('Keine gültigen neuen Daten. Datei bleibt unverändert.');
    for (const name of Object.keys(LABELS)) {
        if (!accepted.includes(name)) {
            const why = fredErrors[name] || errors[name] || 'Älterer oder fehlender Wert';
            console.warn('::warning::' + name + ' – ' + why + (merged[name] != null ? ', letzter Stand bleibt erhalten' : ''));
        }
    }
    if (!MACRO.some(k => accepted.includes(k))) console.warn('::warning::Keine FRED-Reihe aktualisiert');
    // Stabile Reihenfolge für lesbare Diffs, auch bei parallelen Antworten.
    const fields = Object.keys(LABELS);
    const sorted = obj => Object.fromEntries(fields.map(k => [k, obj[k] ?? null]));
    return {
        timestamp: merged.timestamp, ...sorted(merged), field_times: sorted(merged.field_times),
        as_of: sorted(merged.as_of), sources: sorted(merged.sources), vwce_closes: archive
    };
}
