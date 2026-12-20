import { emptySnapshot, record } from '../lib/snapshot.js';

export const NOW = Date.parse('2026-12-18T15:40:00.000Z');
export const CHECK = new Date(NOW).toISOString();
export const prices = { ftse_price: 150, sma200: 154.35, sma50: 153.22 };

export function quotes(now = NOW) {
    const data = emptySnapshot();
    const stamp = new Date(now).toISOString();
    record(data, { ...prices, vix: 31, treasury: 4.93, eurusd: 1.1 }, stamp, stamp, 'Yahoo Finance');
    record(data, { fng: 26.5 }, stamp, stamp, 'CNN');
    return data;
}

export function complete(now = NOW) {
    const data = quotes(now);
    const stamp = new Date(now).toISOString();
    const day = stamp.slice(0, 10);
    record(data, { yield_curve: 0.17, real_rate: 2.86, hys: 3.71, buffett: 158.9 }, stamp, day, 'FRED');
    record(data, { icsa: 187000 }, stamp, '2026-12-12', 'FRED ICSA');
    record(data, { unrate: 4, fedfunds: 3.88 }, stamp, '2026-11-01', 'FRED');
    record(data, { margin_debt: 734.6 }, stamp, '2026-07-01', 'FRED BOGZ1FL663067003Q');
    record(data, { umcsent: 51.5 }, stamp, '2026-10-01', 'FRED UMCSENT');
    return data;
}

export const json = (data, status = 200) => Response.json(data, { status });
