const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

export async function request(url, { signal, timeout = 3500, headers = {}, csv = false, fetcher = fetch } = {}) {
    const timer = AbortSignal.timeout(timeout);
    const res = await fetcher(url, {
        signal: signal ? AbortSignal.any([signal, timer]) : timer,
        headers: { 'User-Agent': AGENT, Accept: 'application/json, text/plain, */*', ...headers }
    });
    if (!res.ok) {
        await res.body?.cancel();
        throw new Error('HTTP ' + res.status);
    }
    // Das Zeitlimit bleibt auch beim Lesen des Antwortinhalts aktiv.
    return csv ? res.text() : res.json();
}

// Keine URLs oder fremden Fehlertexte ins Log übernehmen (z. B. FRED-Key).
export function reason(error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'Zeitlimit';
    if (/^HTTP \d{3}$/.test(error?.message)) return error.message;
    return error?.name === 'TypeError' ? 'Verbindungs- oder Formatfehler' : 'Ungültige Antwort';
}
