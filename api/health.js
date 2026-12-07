// Vercel Serverless Function: lightweight health check endpoint

export default async function handler(req, res) {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    status: 'ok',
    service: 'alankar-jewellery-api',
    timestamp: new Date().toISOString(),
    uptime: Math.round(process.uptime()),
    env: {
      goldApiConfigured: Boolean(process.env.GOLDAPI_KEY)
    }
  });
}
