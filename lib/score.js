import { fieldStatus } from './freshness.js';

// Unveränderte Kursregeln und Punkteschlüssel. Fehlende Faktoren zählen
// weder als 0 Punkte noch werden die übrigen Faktoren auf 100 hochgerechnet.
const factors = [
    ['yield_curve', 'yc', 20, v => v > 1.5 ? 20 : v > 0.5 ? 16 : v > 0 ? 10 : v > -0.5 ? 4 : 0],
    ['real_rate',   'rr', 15, v => v < 0 ? 15 : v < 1 ? 11 : v < 2 ? 7 : v < 2.5 ? 3 : 0],
    ['hys',        'hys', 20, v => v < 3 ? 20 : v < 4 ? 15 : v < 5 ? 10 : v < 7 ? 4 : 0],
    ['unrate',      'ur', 15, v => v < 3.5 ? 10 : v < 5 ? 15 : v < 6.5 ? 8 : v < 8 ? 3 : 1],
    ['icsa',        'ic', 15, v => v < 220000 ? 15 : v < 260000 ? 12 : v < 310000 ? 7 : v < 400000 ? 3 : 0],
    ['umcsent',     'cs', 15, v => v > 90 ? 15 : v > 75 ? 12 : v > 60 ? 8 : v > 50 ? 5 : 2]
];

export function calculateScore(data, now = Date.now()) {
    const bars = factors.map(([key, id, max, points]) => ({
        key, id, max, points: fieldStatus(data, key, now) ? null : points(data[key])
    }));
    const total = bars.some(b => b.points === null) ? null : bars.reduce((sum, b) => sum + b.points, 0);
    return { total, bars };
}
