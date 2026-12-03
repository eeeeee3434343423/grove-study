// Grove Study — Cloudflare Worker + KV Cloud Sync Backend
// Deploy with: npx wrangler deploy
// Requires a KV namespace binding named GROVE_KV and secret SYNC_SECRET (set via `wrangler secret put SYNC_SECRET`)

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Grove-User',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const auth = request.headers.get('Authorization') || '';
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (!env.SYNC_SECRET || token !== env.SYNC_SECRET) {
      return json({ error: 'Unauthorized sync token' }, 401);
    }

    const userKey = (request.headers.get('X-Grove-User') || 'default')
      .replace(/[^a-zA-Z0-9._@-]/g, '_')
      .slice(0, 80);
    const kvKey = `grove_workspace:${userKey}`;

    if (request.method === 'GET') {
      const raw = await env.GROVE_KV.get(kvKey);
      if (!raw) return json({ exists: false, workspace: null }, 200);
      return new Response(raw, {
        status: 200,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }

    if (request.method === 'PUT') {
      const text = await request.text();
      if (text.length > 10 * 1024 * 1024) {
        return json({ error: 'Workspace exceeds 10 MB limit' }, 413);
      }
      // Validate JSON before saving
      JSON.parse(text);
      await env.GROVE_KV.put(kvKey, text);
      return json({ ok: true, syncedAt: new Date().toISOString() }, 200);
    }

    return json({ error: 'Method not allowed' }, 405);
  },
};
