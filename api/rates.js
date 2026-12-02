// Vercel Serverless Function: fetches live Gold & Silver rates in INR from GoldAPI.io
// Set GOLDAPI_KEY in Vercel Project Settings -> Environment Variables.

const TROY_OUNCE_GRAMS = 31.1034768;

async function fetchMetal(symbol, apiKey) {
  const res = await fetch(`https://www.goldapi.io/api/${symbol}/INR`, {
    headers: { 'x-access-token': apiKey, 'Content-Type': 'application/json' }
  });
  if (!res.ok) {
    throw new Error(`GoldAPI ${symbol} failed with status ${res.status}`);
  }
  return res.json();
}

export default async function handler(req, res) {
  const apiKey = process.env.GOLDAPI_KEY;
  if (!apiKey) {
    res.status(503).json({ error: 'GOLDAPI_KEY environment variable is not set' });
    return;
  }

  try {
    const [xau, xag] = await Promise.all([
      fetchMetal('XAU', apiKey),
      fetchMetal('XAG', apiKey)
    ]);

    const gold24 = Math.round(xau.price_gram_24k || (xau.price / TROY_OUNCE_GRAMS));
    const gold22 = Math.round(xau.price_gram_22k || gold24 * 0.916);
    const gold18 = Math.round(xau.price_gram_18k || gold24 * 0.75);
    const gold9 = Math.round(gold24 * 0.375);
    const silver = Math.round(xag.price_gram_24k || (xag.price / TROY_OUNCE_GRAMS));

    // Cache at the Vercel edge for 15 minutes to stay well within free-tier quotas.
    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=300');
    res.status(200).json({
      source: 'goldapi.io',
      updatedAt: new Date().toISOString(),
      rates: { gold24, gold22, gold18, gold9, silver }
    });
  } catch (err) {
    res.status(502).json({ error: 'Unable to fetch live bullion rates' });
  }
}
