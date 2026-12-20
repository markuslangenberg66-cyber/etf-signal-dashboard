import { readFile, rename, writeFile } from 'node:fs/promises';
import { update } from '../server/update.js';
import { LABELS } from '../lib/snapshot.js';

const target = new URL('../data.json', import.meta.url);
const tmp = new URL('../data.json.tmp', import.meta.url);
const previous = JSON.parse(await readFile(target, 'utf8'));
const next = await update(previous, process.env.FRED_API_KEY);
await writeFile(tmp, JSON.stringify(next, null, 2) + '\n');
await rename(tmp, target);
for (const key of Object.keys(LABELS)) {
    console.log(key, next[key], next.sources[key], next.as_of[key], 'abgerufen', next.field_times[key]);
}
