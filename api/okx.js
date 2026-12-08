export default async function handler(req, res) {
  const url = `https://www.okx.com${req.url.replace(/^\/api\/okx/, '')}`;

  try {
    const response = await fetch(url, {
      method: req.method,
      headers: {
        accept: 'application/json',
      },
    });
    const contentType = response.headers.get('content-type') || 'application/json';
    res.setHeader('content-type', contentType);
    const data = await response.arrayBuffer();
    res.status(response.status).send(Buffer.from(data));
  } catch (err) {
    res.status(500).json({ error: 'Proxy OKX error', details: err.message });
  }
}

