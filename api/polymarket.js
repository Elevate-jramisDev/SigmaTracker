export default async function handler(req, res) {
  const path = req.url.replace(/^\/api\/polymarket/, '');
  const url = new URL(path, 'https://data-api.polymarket.com');

  try {
    const response = await fetch(url, {
      method: req.method,
      headers: { accept: 'application/json' },
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : req.body,
    });
    const contentType = response.headers.get('content-type') || 'application/json';
    res.setHeader('content-type', contentType);
    const data = await response.arrayBuffer();
    return res.status(response.status).send(Buffer.from(data));
  } catch (error) {
    return res.status(500).json({ error: 'Polymarket proxy error', details: error.message });
  }
}
