import { DAY, record, validTime } from '../lib/snapshot.js';
import { request, reason } from './http.js';

const series = {
    yield_curve: 'T10Y2Y', real_rate: 'DFII10', margin_debt: 'BOGZ1FL663067003Q',
    unrate: 'UNRATE', icsa: 'ICSA', hys: 'BAMLH0A0HYM2',
    fedfunds: 'FEDFUNDS', umcsent: 'UMCSENT', buffett: 'SP500'
};

export function observations(data, now, count = 1) {
    const byDate = new Map();
    for (const { date, value } of data.observations) {
        if (date?.length !== 10 || !validTime(date, now, true)) continue;
        if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value)) continue;
        if (Number.isFinite(Number(value))) byDate.set(date, Number(value));
    }
    const dates = [...byDate.keys()].sort().reverse().slice(0, count);
    if (dates.length !== count) throw new Error('Datenreihe unvollständig');
    // ICSA muss vier aufeinanderfolgende Wochen enthalten.
    if (count === 4 && dates.some((d, i) => byDate.get(d) <= 0 ||
        Date.parse(dates[0]) - Date.parse(d) !== i * 7 * DAY)) throw new Error('ICSA-Lücke');
    return { date: dates[0], value: dates.reduce((sum, d) => sum + byDate.get(d), 0) / count };
}

// Ausschließlich in GitHub Actions. Der Schlüssel bleibt im Prozess des Abrufschritts.
export async function collectFred(snapshot, key, { now = Date.now(), fetcher = fetch, retryMs = 500 } = {}) {
    if (!key) throw new Error('FRED_API_KEY fehlt');
    const checked = new Date(now).toISOString();
    const errors = {};
    const fields = { ...series };
    if (snapshot.treasury == null) fields.treasury = 'DGS10';
    if (snapshot.eurusd == null) fields.eurusd = 'DEXUSEU';

    async function read(id) {
        const params = new URLSearchParams({
            series_id: id, api_key: key, file_type: 'json', sort_order: 'desc', limit: '36'
        });
        const url = 'https://api.stlouisfed.org/fred/series/observations?' + params;
        for (let attempt = 0; ; attempt++) {
            try {
                const data = await request(url, { fetcher, timeout: 8000 });
                return observations(data, now, id === 'ICSA' ? 4 : 1);
            } catch (error) {
                if (attempt || /^HTTP 4(?!08|29)/.test(error.message)) throw error;
                await new Promise(resolve => setTimeout(resolve, retryMs));
            }
        }
    }

    async function load([field, id]) {
        try {
            const row = await read(id);
            let value = row.value;
            let source = 'FRED ' + id;
            if (field === 'margin_debt') value = Number((value / 1000).toFixed(1));
            if (field === 'icsa') value = Math.round(value);
            if (field === 'buffett') {
                const gdp = await read('GDP');
                if (gdp.value <= 0 || now - Date.parse(gdp.date) > 220 * DAY) throw new Error('BIP ungültig');
                // Bestehende Schätzung beibehalten, klar als Näherung ausweisen.
                value = Number((value * 7.3 / gdp.value * 100).toFixed(1));
                source += ' / GDP (' + gdp.date + ')';
            }
            record(snapshot, { [field]: value }, checked, row.date, source);
        } catch (error) {
            errors[field] = id + ' ' + reason(error);
        }
    }
    const todo = Object.entries(fields);
    // Vier parallele Anfragen begrenzen die Last. Langsame Reihen blockieren
    // weder die anderen Quellen noch den unabhängigen Browser-Abruf.
    await Promise.all(Array.from({ length: 4 }, async () => {
        while (todo.length) await load(todo.shift());
    }));
    return errors;
}
