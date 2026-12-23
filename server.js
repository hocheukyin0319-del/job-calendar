const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function createDefaultJobs() {
  return [
    {
      id: 'j1',
      colorIdx: 1,
      title: 'Ceramic Tableware Set',
      status: 'Done',
      startDate: '2026-12-08',
      days: 4,
      mode: 'detailed',
      unit: 'items',
      totalCount: 4,
      counts: { received: 4, shot: 4, retouched: 4 },
      items: [
        { sku: 'CT01', name: 'Matte Dinner Plate', received: true, shot: true, retouched: true },
        { sku: 'CT02', name: 'Glazed Matcha Bowl', received: true, shot: true, retouched: true },
        { sku: 'CT03', name: 'Pour-Over Carafe', received: true, shot: true, retouched: true },
        { sku: 'CT04', name: 'Espresso Cup Duo', received: true, shot: true, retouched: true }
      ]
    },
    {
      id: 'j2',
      colorIdx: 2,
      title: 'Winter Sneaker Drop',
      status: 'Ongoing',
      startDate: '2026-12-16',
      days: 4,
      mode: 'count',
      unit: 'items',
      totalCount: 24,
      counts: { received: 24, shot: 24, retouched: 19 },
      items: []
    },
    {
      id: 'j3',
      colorIdx: 3,
      title: 'Holiday Skincare Set',
      status: 'Ongoing',
      startDate: '2026-12-21',
      days: 4,
      mode: 'detailed',
      unit: 'items',
      totalCount: 5,
      counts: { received: 4, shot: 3, retouched: 2 },
      items: [
        { sku: 'SK01', name: 'Rose Serum 30ml', received: true, shot: true, retouched: true },
        { sku: 'SK02', name: 'Ceramide Cream', received: true, shot: true, retouched: true },
        { sku: 'SK03', name: 'Vit-C Dropper', received: true, shot: true, retouched: false },
        { sku: 'SK04', name: 'Silk Cleansing Balm', received: true, shot: false, retouched: false },
        { sku: 'SK05', name: 'Holiday Gift Box', received: false, shot: false, retouched: false }
      ]
    },
    {
      id: 'j4',
      colorIdx: 4,
      title: 'VIP Event Headshots',
      status: 'Next Up',
      startDate: '2026-12-28',
      days: 3,
      mode: 'count',
      unit: 'pax',
      totalCount: 30,
      counts: { received: 12, shot: 0, retouched: 0 },
      items: []
    }
  ];
}

function loadStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STORE_PATH)) {
    const initial = {
      editToken: crypto.randomBytes(10).toString('hex'),
      viewToken: crypto.randomBytes(10).toString('hex'),
      jobs: createDefaultJobs()
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
}

function saveStore(data) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2));
}

let store = loadStore();

// ============================================================================
// NATIVE ZERO-DEPENDENCY .XLSX (ZIP + XML) & .CSV PARSER
// ============================================================================
function parseTruth(val) {
  if (val === true || val === 1) return true;
  if (!val) return false;
  const s = String(val).trim().toLowerCase();
  return ['y', 'yes', '1', 'true', 'done', 'ok', '✓', 'x', 'completed'].includes(s);
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function unzipEntries(buf) {
  // Find End of Central Directory (EOCD) signature 0x06054b50
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Invalid XLSX archive');

  const cdOffset = buf.readUInt32LE(eocd + 16);
  const totalEntries = buf.readUInt16LE(eocd + 10);
  const files = {};

  let offset = cdOffset;
  for (let n = 0; n < totalEntries; n++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const name = buf.slice(offset + 46, offset + 46 + nameLen).toString('utf8');
    offset += 46 + nameLen + extraLen + commentLen;

    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const compData = buf.slice(dataStart, dataStart + compSize);

    if (method === 0) {
      files[name] = compData.toString('utf8');
    } else if (method === 8) {
      files[name] = zlib.inflateRawSync(compData).toString('utf8');
    }
  }
  return files;
}

function colRefToIndex(ref) {
  const letters = ref.replace(/[0-9]/g, '');
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseXlsxBufferToRows(buf) {
  const files = unzipEntries(buf);
  const sharedStrings = [];
  if (files['xl/sharedStrings.xml']) {
    const siMatches = files['xl/sharedStrings.xml'].match(/<si[\s\S]*?<\/si>/g) || [];
    siMatches.forEach(si => {
      const tMatches = si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
      const text = tMatches.map(t => decodeXmlEntities(t.replace(/<[^>]+>/g, ''))).join('');
      sharedStrings.push(text);
    });
  }

  const sheetKey = Object.keys(files).find(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
  if (!sheetKey) return [];
  const xml = files[sheetKey];
  const rowMatches = xml.match(/<row[\s\S]*?<\/row>/g) || [];
  const rows = [];

  rowMatches.forEach(rowXml => {
    const cells = [];
    const cellMatches = rowXml.match(/<c\b[^>]*>[\s\S]*?<\/c>/g) || [];
    cellMatches.forEach(cXml => {
      const refMatch = cXml.match(/\br="([A-Z]+[0-9]+)"/);
      const typeMatch = cXml.match(/\bt="([^"]+)"/);
      const vMatch = cXml.match(/<v>([\s\S]*?)<\/v>/);
      const isMatch = cXml.match(/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/);

      let val = '';
      if (isMatch) {
        val = decodeXmlEntities(isMatch[1]);
      } else if (vMatch) {
        if (typeMatch && typeMatch[1] === 's') {
          val = sharedStrings[Number(vMatch[1])] ?? '';
        } else {
          val = decodeXmlEntities(vMatch[1]);
        }
      }
      const colIdx = refMatch ? colRefToIndex(refMatch[1]) : cells.length;
      cells[colIdx] = val;
    });
    rows.push(cells.map(c => c ?? ''));
  });
  return rows;
}

function parseCsvTextToRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') { field += '"'; i++; }
      else if (ch === '"') { inQuotes = false; }
      else { field += ch; }
    } else {
      if (ch === '"') { inQuotes = true; }
      else if (ch === ',' || ch === '\t') { row.push(field.trim()); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && next === '\n') i++;
        row.push(field.trim());
        if (row.some(c => c !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some(c => c !== '')) rows.push(row);
  }
  return rows;
}

function rowsToItems(rows) {
  const nonEmpty = rows.filter(r => Array.isArray(r) && r.some(c => String(c).trim() !== ''));
  if (nonEmpty.length === 0) return [];

  const first = nonEmpty[0].map(c => String(c).trim().toLowerCase());
  const hasHeader = first.some(h => /sku|item|name|product|title|rec|shot|sht|retouch|ret/.test(h));
  const startIdx = hasHeader ? 1 : 0;

  let idxSku = hasHeader ? first.findIndex(h => /sku|code|id|no/.test(h)) : -1;
  let idxName = hasHeader ? first.findIndex(h => /item|name|product|title|desc/.test(h)) : 0;
  let idxRec = hasHeader ? first.findIndex(h => /rec/.test(h)) : -1;
  let idxShot = hasHeader ? first.findIndex(h => /shot|sht|shoot/.test(h)) : -1;
  let idxRet = hasHeader ? first.findIndex(h => /ret/.test(h)) : -1;

  if (idxName < 0) idxName = idxSku === 0 && first.length > 1 ? 1 : 0;
  if (!hasHeader && first.length >= 2) {
    idxSku = 0; idxName = 1; idxRec = 2; idxShot = 3; idxRet = 4;
  }

  const items = [];
  for (let i = startIdx; i < nonEmpty.length; i++) {
    const r = nonEmpty[i];
    const name = String(r[idxName] ?? '').trim();
    const sku = idxSku >= 0 && idxSku !== idxName ? String(r[idxSku] ?? '').trim() : '';
    if (!name && !sku) continue;
    items.push({
      sku: sku || `IT${String(items.length + 1).padStart(2, '0')}`,
      name: name || sku,
      received: idxRec >= 0 ? parseTruth(r[idxRec]) : false,
      shot: idxShot >= 0 ? parseTruth(r[idxShot]) : false,
      retouched: idxRet >= 0 ? parseTruth(r[idxRet]) : false
    });
  }
  return items;
}

// ============================================================================
// HTTP SERVER
// ============================================================================
function getRole(req, urlObj) {
  const editToken = req.headers['x-edit-token'] || urlObj.searchParams.get('edit');
  const viewToken = req.headers['x-view-token'] || urlObj.searchParams.get('view');
  if (editToken && editToken === store.editToken) return 'editor';
  if (viewToken && viewToken === store.viewToken) return 'viewer';
  if (!editToken && !viewToken) return 'editor';
  return 'viewer';
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 15 * 1024 * 1024) { reject(new Error('Payload too large')); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (err) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  try {
    // API: GET /api/state
    if (req.method === 'GET' && pathname === '/api/state') {
      const role = getRole(req, urlObj);
      const payload = {
        role,
        jobs: store.jobs,
        shareLinks: { viewPath: `/?view=${store.viewToken}` }
      };
      if (role === 'editor') payload.shareLinks.editPath = `/?edit=${store.editToken}`;
      return sendJson(res, 200, payload);
    }

    // API: PUT /api/jobs
    if (req.method === 'PUT' && pathname === '/api/jobs') {
      if (getRole(req, urlObj) !== 'editor') return sendJson(res, 403, { error: 'View-only link cannot edit.' });
      const body = await readJsonBody(req);
      if (!Array.isArray(body.jobs)) return sendJson(res, 400, { error: 'jobs must be an array' });
      store.jobs = body.jobs;
      saveStore(store);
      return sendJson(res, 200, { ok: true, count: store.jobs.length });
    }

    // API: POST /api/upload-sheet
    if (req.method === 'POST' && pathname === '/api/upload-sheet') {
      if (getRole(req, urlObj) !== 'editor') return sendJson(res, 403, { error: 'View-only link cannot upload.' });
      const { filename, base64 } = await readJsonBody(req);
      if (!base64) return sendJson(res, 400, { error: 'Missing file content' });
      const buf = Buffer.from(base64, 'base64');
      const isZip = buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
      const rows = isZip ? parseXlsxBufferToRows(buf) : parseCsvTextToRows(buf.toString('utf8'));
      const items = rowsToItems(rows);
      if (items.length === 0) return sendJson(res, 400, { error: 'No items detected in spreadsheet.' });
      const suggestedTitle = (filename || 'Imported Job').replace(/\.[^/.]+$/, '');
      return sendJson(res, 200, { ok: true, items, suggestedTitle });
    }

    // API: POST /api/sync-gsheet
    if (req.method === 'POST' && pathname === '/api/sync-gsheet') {
      if (getRole(req, urlObj) !== 'editor') return sendJson(res, 403, { error: 'View-only link cannot sync.' });
      const { url } = await readJsonBody(req);
      const idMatch = String(url || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
      if (!idMatch) return sendJson(res, 400, { error: 'Invalid Google Sheet URL.' });
      const gidMatch = String(url).match(/[?&#]gid=([0-9]+)/);
      const exportUrl = `https://docs.google.com/spreadsheets/d/${idMatch[1]}/export?format=csv&gid=${gidMatch ? gidMatch[1] : '0'}`;
      const resp = await fetch(exportUrl);
      if (!resp.ok) {
        return sendJson(res, 400, { error: 'Could not read Google Sheet. Ensure sharing is "Anyone with the link can view".' });
      }
      const csvText = await resp.text();
      const items = rowsToItems(parseCsvTextToRows(csvText));
      if (items.length === 0) return sendJson(res, 400, { error: 'No items found in Google Sheet.' });
      return sendJson(res, 200, { ok: true, items, suggestedTitle: 'Google Sheet Job' });
    }

    // Static files from public/
    const relPath = pathname === '/' ? '/index.html' : pathname;
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);
    if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, () => {
  console.log(`Job Calendar running on http://localhost:${PORT}`);
  console.log(`Editor link:    http://localhost:${PORT}/?edit=${store.editToken}`);
  console.log(`Colleague link: http://localhost:${PORT}/?view=${store.viewToken}`);
});
