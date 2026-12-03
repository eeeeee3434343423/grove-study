import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

export const config = {
  api: {
    bodyParser: false,
  },
};

async function readBuffer(req, maxBytes = 4.2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('PDF exceeds serverless 4 MB limit; browser fallback will parse it locally.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const buf = await readBuffer(req);
    const bytes = new Uint8Array(buf);
    const loadingTask = pdfjsLib.getDocument({
      data: bytes,
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    const doc = await loadingTask.promise;
    const pages = [];

    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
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
        if (str.trim()) currentLine.push(str);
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
      pages.push({ pageNumber: p, text: lines.join('\n') });
    }

    const fullText = pages.map((p) => p.text).filter(Boolean).join('\n\n');
    res.status(200).json({ pageCount: doc.numPages, pages, text: fullText });
  } catch (err) {
    res.status(400).json({ error: err?.message || 'Failed to parse PDF' });
  }
}
