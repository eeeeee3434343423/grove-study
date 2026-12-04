import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = path.join(ROOT_DIR, 'data');
const WORKSPACE_FILE = path.join(DATA_DIR, 'workspace.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const ALLOWED_PROXY_HOSTS = new Set([
  'generativelanguage.googleapis.com',
  'api.openai.com',
  'api.anthropic.com',
  'openrouter.ai',
  'localhost',
  '127.0.0.1',
]);

function isAllowedTargetUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (!['https:', 'http:'].includes(parsed.protocol)) return false;
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (!isLocal && parsed.protocol !== 'https:') return false;
    return ALLOWED_PROXY_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

async function readRawBody(req, maxBytes = 25 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Request payload too large (max 25 MB)');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req, maxBytes = 10 * 1024 * 1024) {
  const buf = await readRawBody(req, maxBytes);
  return JSON.parse(buf.toString('utf8'));
}

async function extractPdfText(uint8Array) {
  const loadingTask = pdfjsLib.getDocument({
    data: uint8Array,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  const pages = [];

  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    // Group text items into visual lines using transform[5] (Y coordinate)
    const lines = [];
    let currentLine = [];
    let lastY = null;

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = item.str;
      if (!str && !item.hasEOL) continue;
      const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : lastY;

      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        const joined = currentLine.join(' ').replace(/\s+/g, ' ').trim();
        if (joined) lines.push(joined);
        currentLine = [];
      }
      if (str.trim()) {
        currentLine.push(str);
      }
      lastY = y;
      if (item.hasEOL) {
        const joined = currentLine.join(' ').replace(/\s+/g, ' ').trim();
        if (joined) lines.push(joined);
        currentLine = [];
        lastY = null;
      }
    }
    if (currentLine.length) {
      const joined = currentLine.join(' ').replace(/\s+/g, ' ').trim();
      if (joined) lines.push(joined);
    }

    pages.push({
      pageNumber: p,
      text: lines.join('\n'),
    });
  }

  const fullText = pages.map((p) => p.text).filter(Boolean).join('\n\n');
  return {
    pageCount: doc.numPages,
    pages,
    text: fullText,
  };
}

async function handleParsePdf(req, res) {
  try {
    const contentType = (req.headers['content-type'] || '').toLowerCase();
    let bytes;
    if (contentType.includes('application/json')) {
      const { base64 } = await readJsonBody(req, 32 * 1024 * 1024);
      if (!base64) throw new Error('Missing base64 PDF payload');
      bytes = new Uint8Array(Buffer.from(base64, 'base64'));
    } else {
      const buf = await readRawBody(req, 25 * 1024 * 1024);
      bytes = new Uint8Array(buf);
    }

    const result = await extractPdfText(bytes);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(result));
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: err?.message || 'Failed to parse PDF document' }));
  }
}

async function handleAiProxy(req, res) {
  try {
    const { url, method = 'POST', headers = {}, body } = await readJsonBody(req);
    if (!url || !isAllowedTargetUrl(url)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: 'Target URL is not an allowed official AI provider or localhost endpoint.',
        }),
      );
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
    res.writeHead(upstream.status, { 'Content-Type': contentType });
    res.end(responseText);
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err?.message || 'Proxy request failed' }));
  }
}

async function handleWorkspaceGet(_req, res) {
  try {
    const raw = await fs.readFile(WORKSPACE_FILE, 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(raw);
  } catch {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ exists: false }));
  }
}

async function handleWorkspacePut(req, res) {
  try {
    const data = await readJsonBody(req, 15 * 1024 * 1024);
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(WORKSPACE_FILE, JSON.stringify(data, null, 2), 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, savedAt: new Date().toISOString() }));
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: err?.message || 'Could not save workspace' }));
  }
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (reqUrl.pathname === '/api/health') {
    const googleClientId = (
      process.env.GOOGLE_CLIENT_ID ||
      process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
      ''
    ).trim();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, relay: true, pdfParser: true, diskSync: true, googleClientId }));
    return;
  }

  if (reqUrl.pathname === '/api/ai-proxy' && req.method === 'POST') {
    await handleAiProxy(req, res);
    return;
  }

  if (reqUrl.pathname === '/api/parse-pdf' && req.method === 'POST') {
    await handleParsePdf(req, res);
    return;
  }

  if (reqUrl.pathname === '/api/workspace' && req.method === 'GET') {
    await handleWorkspaceGet(req, res);
    return;
  }

  if (reqUrl.pathname === '/api/workspace' && req.method === 'PUT') {
    await handleWorkspacePut(req, res);
    return;
  }

  let relPath = decodeURIComponent(reqUrl.pathname);
  if (relPath === '/') relPath = '/index.html';

  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(ROOT_DIR, safePath);

  if (!fullPath.startsWith(ROOT_DIR) || safePath.startsWith('data')) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(fullPath);
    const filePath = stat.isDirectory() ? path.join(fullPath, 'index.html') : fullPath;
    const ext = path.extname(filePath).toLowerCase();
    const data = await fs.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Ultro Studium server running at http://${HOST}:${PORT}`);
});
