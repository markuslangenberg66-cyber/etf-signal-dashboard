import { fetchMarkets } from '../../server/markets.js';
import { QUOTES } from '../../lib/snapshot.js';

export const config = {
    path: '/api/market',
    rateLimit: { windowLimit: 12, windowSize: 60, aggregateBy: ['ip', 'domain'] }
};

const headers = {
    'Access-Control-Allow-Origin': 'https://markuslangenberg66-cyber.github.io',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
};

export default async function market(request) {
    // Ausschließlich feste, öffentliche Kursreihen. Keine Benutzereingaben
    // an Anbieter durchreichen, keine API-Schlüssel auf Netlify.
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
    if (new URL(request.url).search) return new Response(null, { status: 400, headers });
    const { snapshot, errors } = await fetchMarkets();
    if (Object.keys(errors).length) console.warn('Kursabruf', errors);
    const complete = QUOTES.every(key => snapshot[key] != null) && !Object.keys(errors).length;
    const ttl = complete ? 300 : 60;
    return Response.json(snapshot, {
        status: snapshot.timestamp ? 200 : 503,
        headers: {
            ...headers,
            'Netlify-CDN-Cache-Control': 'public, durable, max-age=' + ttl
        }
    });
}
