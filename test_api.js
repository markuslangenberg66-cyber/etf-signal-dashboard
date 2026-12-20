// Lesender Rauchtest. Im Gegensatz zum alten Test bleibt data.json unverändert.
import { fetchMarkets } from './server/markets.js';
import { fieldStatus } from './lib/freshness.js';
import { QUOTES } from './lib/snapshot.js';

const { snapshot, errors } = await fetchMarkets();
for (const key of QUOTES) {
    const status = fieldStatus(snapshot, key);
    console.log(key, snapshot[key] ?? '–', snapshot.sources[key] ?? '',
        snapshot.as_of[key] ?? '', errors[key] ?? status ?? 'OK');
    if (status) process.exitCode = 1;
}
