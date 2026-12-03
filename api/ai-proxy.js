const ALLOWED_PROXY_HOSTS = new Set([
  'generativelanguage.googleapis.com',
  'api.openai.com',
  'api.anthropic.com',
  'openrouter.ai',
]);

function isAllowedTargetUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_PROXY_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const { url, method = 'POST', headers = {}, body } = req.body || {};
    if (!url || !isAllowedTargetUrl(url)) {
      res.status(400).json({
        error: 'Target URL is not an allowed official AI provider endpoint.',
      });
      return;
    }

    const forwardHeaders = {};
    const safeHeaderNames = [
      'content-type',
      'authorization',
      'x-api-key',
      'x-goog-api-key',
      'anthropic-version',
      'http-referer',
      'x-title',
    ];
    for (const [k, v] of Object.entries(headers || {})) {
      if (safeHeaderNames.includes(k.toLowerCase()) && typeof v === 'string') {
        forwardHeaders[k] = v;
      }
    }

    const upstream = await fetch(url, {
      method: method === 'GET' ? 'GET' : 'POST',
      headers: forwardHeaders,
      body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });

    const responseText = await upstream.text();
    const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
    res.setHeader('Content-Type', contentType);
    res.status(upstream.status).send(responseText);
  } catch (err) {
    res.status(502).json({ error: err?.message || 'Proxy request failed' });
  }
}
