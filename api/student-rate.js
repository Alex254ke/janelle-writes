// Only the currency pair leaves the site. Never send assignment or student data.
export async function studentRate(fetchRate = fetch, now = Date.now()) {
  const response = await fetchRate('https://api.frankfurter.dev/v2/rate/USD/KES', {
    signal: AbortSignal.timeout(6000)
  });
  if (!response.ok) throw new Error('Rate unavailable');
  const { base, quote, date, rate } = await response.json();
  const age = now - Date.parse(date + 'T00:00:00Z');
  if (base !== 'USD' || quote !== 'KES' || !Number.isFinite(rate) || rate <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(age) || age < 0 || age > 5 * 86400000) {
    throw new Error('Invalid or stale exchange rate');
  }
  return { usdPerPage:10, rate, date };
}

export default {
  async fetch() {
    try {
      return Response.json(await studentRate(), {
        headers:{ 'Cache-Control':'public, max-age=60, s-maxage=900' }
      });
    } catch {
      return Response.json({ error:'Exchange rate unavailable' }, {
        status:503, headers:{ 'Cache-Control':'no-store' }
      });
    }
  }
};
