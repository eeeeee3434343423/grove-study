import { BRANCH_COLOR_ORDER, makeNode } from './data.js';
import { uid } from './store.js';

// Local PDF / TXT parser + smart heuristic study extractor (zero API key required!)

async function parsePdfInBrowserFallback(arrayBuffer) {
  const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc =
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const lines = [];
    let currentLine = [];
    let lastY = null;
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : lastY;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        const joined = currentLine.join(' ').replace(/\s+/g, ' ').trim();
        if (joined) lines.push(joined);
        currentLine = [];
      }
      if (item.str.trim()) currentLine.push(item.str);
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
    pages.push(lines.join('\n'));
  }
  return { pageCount: doc.numPages, text: pages.filter(Boolean).join('\n\n') };
}

export async function parseUploadedDocument(file) {
  const name = file.name || 'document.txt';
  const lower = name.toLowerCase();

  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    const buf = await file.arrayBuffer();
    let parsed = null;
    try {
      const res = await fetch('/api/parse-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/pdf' },
        body: buf,
      });
      if (res.ok) {
        parsed = await res.json();
      }
    } catch {
      // Fallback to client-side PDF.js below
    }

    if (!parsed) {
      parsed = await parsePdfInBrowserFallback(buf);
    }

    if (!parsed.text || !parsed.text.trim()) {
      throw new Error(
        'This PDF appears to contain scanned images with no selectable text layer. Try a text-based PDF or paste notes directly.',
      );
    }
    return {
      fileName: name,
      pageCount: parsed.pageCount || 1,
      rawText: parsed.text,
      blocks: extractStudyBlocks(parsed.text, name),
    };
  }

  // Plain text / Markdown / CSV / TSV
  const text = await file.text();
  if (!text.trim()) {
    throw new Error('The uploaded text file is empty.');
  }
  return {
    fileName: name,
    pageCount: 1,
    rawText: text,
    blocks: extractStudyBlocks(text, name),
  };
}

export function extractStudyBlocks(rawText, fallbackTitle = 'Document') {
  const cleaned = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    .trim();

  if (!cleaned) return [];

  const lines = cleaned.split('\n');
  const blocks = [];
  let currentSection = 'Core Concepts';
  let paragraphBuf = [];

  const flushParagraph = () => {
    const para = paragraphBuf.join(' ').replace(/\s+/g, ' ').trim();
    paragraphBuf = [];
    if (para.length < 18) return;

    // Check if paragraph is a clean "Term: Definition" or "Term — Definition"
    const colonMatch = para.match(/^([A-Za-z0-9][A-Za-z0-9\s/()'"&-]{1,56}?)\s*(?::|—|–| - )\s+(.{14,})$/);
    if (colonMatch) {
      blocks.push(
        makeBlock({
          front: colonMatch[1].trim(),
          back: colonMatch[2].trim(),
          label: currentSection,
        }),
      );
      return;
    }

    // Otherwise synthesize a crisp concept title from the lead phrase
    const sentences = para.split(/(?<=[.!?])\s+/).filter(Boolean);
    const first = sentences[0] || para;
    const isFormula = /[=∑Δ∫√]|\bformula\b|\bequation\b/i.test(para);
    const derivedLabel = isFormula ? 'Formulas' : currentSection;

    let front = '';
    const isDefSentence = first.match(/^([A-Z][A-Za-z0-9\s'-]{2,42}?)\s+(?:is|are|refers to|means|was|were|describes)\s+(.+)$/);
    if (isDefSentence) {
      front = isDefSentence[1].trim();
    } else {
      const words = first.replace(/[^A-Za-z0-9\s-]/g, '').split(/\s+/).filter(Boolean);
      front = words.slice(0, 5).join(' ') || fallbackTitle;
    }

    blocks.push(
      makeBlock({
        front,
        back: para.slice(0, 420),
        label: derivedLabel,
      }),
    );
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }

    // Markdown heading or ALL CAPS / Title Case short heading
    const mdHeading = line.match(/^#{1,4}\s+(.+)$/);
    const numberedHeading = line.match(/^(?:Chapter|Unit|Section|Part|Topic)\s+[0-9A-Za-z.:-]+\s*(.*)$/i);
    const shortHeader =
      line.length >= 3 &&
      line.length <= 54 &&
      !/[.?!,;]$/.test(line) &&
      !line.includes(':') &&
      (line === line.toUpperCase() || /^[A-Z][A-Za-z0-9\s&/-]+$/.test(line)) &&
      line.split(/\s+/).length <= 6;

    if (mdHeading) {
      flushParagraph();
      currentSection = mdHeading[1].trim().slice(0, 36);
      continue;
    }
    if (numberedHeading) {
      flushParagraph();
      currentSection = line.slice(0, 38);
      continue;
    }
    if (shortHeader && paragraphBuf.length === 0) {
      currentSection = line.slice(0, 36);
      continue;
    }

    // Direct single-line Term: Definition or Bullet item
    const bulletClean = line.replace(/^[-•*▪‣]\s+/, '').replace(/^\d+[.)]\s+/, '');
    const kvMatch = bulletClean.match(/^([A-Za-z0-9][A-Za-z0-9\s/()'"&-]{1,56}?)\s*(?::|—|–| - )\s+(.{10,})$/);
    if (kvMatch) {
      flushParagraph();
      blocks.push(
        makeBlock({
          front: kvMatch[1].trim(),
          back: kvMatch[2].trim(),
          label: currentSection,
        }),
      );
      continue;
    }

    // Bullet without colon -> standalone block if substantial
    if (/^[-•*▪‣]\s+/.test(line) && bulletClean.length >= 22) {
      flushParagraph();
      const words = bulletClean.split(/\s+/);
      blocks.push(
        makeBlock({
          front: words.slice(0, 4).join(' ').replace(/[:,.;]+$/, ''),
          back: bulletClean,
          label: currentSection,
        }),
      );
      continue;
    }

    paragraphBuf.push(line);
    if (paragraphBuf.join(' ').length > 360) {
      flushParagraph();
    }
  }
  flushParagraph();

  // Deduplicate by normalized front
  const seen = new Set();
  const deduped = [];
  for (const b of blocks) {
    const key = b.front.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(b);
  }
  return deduped.slice(0, 60);
}

function makeBlock({ front, back, label }) {
  return {
    id: uid('blk'),
    selected: true,
    front: front.slice(0, 80),
    back: back.slice(0, 500),
    label: (label || 'Core Concepts').slice(0, 36),
  };
}

// Convert labeled study blocks directly into a balanced radial mind map tree (100% local script!)
export function buildMindMapTreeFromBlocks(title, blocks) {
  const selected = blocks.filter((b) => b.selected);
  const rootId = uid('root');
  const nodes = {};

  // Group blocks by label -> each label becomes a level-1 colored branch
  const grouped = new Map();
  for (const blk of selected) {
    const lbl = (blk.label || 'Core Concepts').trim();
    if (!grouped.has(lbl)) grouped.set(lbl, []);
    grouped.get(lbl).push(blk);
  }

  const branchIds = [];
  const entries = [...grouped.entries()].slice(0, 6);
  const half = Math.ceil(entries.length / 2);

  entries.forEach(([label, items], idx) => {
    const bid = uid('br');
    branchIds.push(bid);
    const childIds = [];
    items.slice(0, 6).forEach((item) => {
      const cid = uid('lf');
      childIds.push(cid);
      nodes[cid] = makeNode(cid, bid, item.front, {
        definition: item.back,
        notes: `Imported under label "${label}"`,
      });
    });

    nodes[bid] = makeNode(bid, rootId, label, {
      side: idx < half ? 'left' : 'right',
      color: BRANCH_COLOR_ORDER[idx % BRANCH_COLOR_ORDER.length],
      definition: `${items.length} study concept${items.length === 1 ? '' : 's'} tagged "${label}".`,
      children: childIds,
    });
  });

  nodes[rootId] = makeNode(rootId, null, title || 'Imported Study Map', {
    definition: `Mind map generated from ${selected.length} labeled study sections.`,
    children: branchIds,
  });

  return { rootId, nodes };
}
