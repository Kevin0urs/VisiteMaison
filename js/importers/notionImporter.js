/**
 * notionImporter.js
 * Parseur autonome côté navigateur pour importer une fiche Notion :
 * - Markdown (.md) / Texte (.txt)
 * - CSV (.csv)
 * - PDF (.pdf) exporté depuis Notion (décompression FlateDecode native via DecompressionStream)
 */

function normalizeKey(str) {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractNumber(str) {
  if (!str) return '';
  const cleaned = str.replace(/\u202f|\u00a0|\s/g, '').replace(',', '.');
  const match = cleaned.match(/(\d+(?:\.\d+)?)/);
  return match ? match[1] : '';
}

/**
 * Analyse un texte structuré Notion (Markdown ou texte extrait d'un PDF)
 * et retourne un objet partiel compatible avec createEmptyHouse().
 * @param {string} rawText
 * @returns {Object} { general, notesText, rawPairs }
 */
export function parseNotionText(rawText) {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const general = {};
  const extraNotes = [];
  const distances = [];
  const rawPairs = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Titre principal Markdown (# 120m² à Ouillon) ou première ligne sans ':'
    if (line.startsWith('# ')) {
      general.nom = line.replace(/^#+\s*/, '').trim();
      continue;
    }

    const colonIdx = line.indexOf(':');
    // Éviter de confondre une URL (https://...) ou une date type "12/12/2026 : ..." avec une clé
    const isUrlLine = /^https?:\/\//i.test(line);
    const startsWithDate = /^\d{1,2}\/\d{1,2}\/\d{2,4}\s*:/.test(line);

    if (colonIdx > 0 && !isUrlLine && !startsWithDate) {
      const keyRaw = line.slice(0, colonIdx).replace(/^[-*]\s*/, '').trim();
      const val = line.slice(colonIdx + 1).trim();
      const key = normalizeKey(keyRaw);
      rawPairs.push({ key: keyRaw, value: val });

      if (key === 'etat') general.etatNotion = val;
      else if (key.includes('date de contact')) general.dateContact = val;
      else if (key.includes('date de visite')) general.dateVisite = val;
      else if (key.includes('url') || key.includes('annonce')) general.urlAnnonce = val;
      else if (key.includes('surface maison') || key.includes('surface habitable')) {
        general.surfaceHabitable = extractNumber(val) || val;
      } else if (key.includes('surface terrain')) {
        general.surfaceTerrain = extractNumber(val) || val;
      } else if (key.includes('prix hors notaire') || key.includes('prix affiche')) {
        general.prixAffiche = extractNumber(val) || val;
      } else if (key.includes('prix avec notaire')) {
        general.prixAvecNotaire = extractNumber(val) || val;
      } else if (key === 'lieu' || key === 'adresse' || key === 'ville') {
        general.adresse = val;
      } else if (key === 'dpe') {
        general.dpe = val.toUpperCase().slice(0, 1);
      } else if (key === 'exterieur') {
        general.exterieurDesc = val;
      } else if (key.includes('nombre de chambres') || key === 'chambres') {
        general.nbChambres = extractNumber(val) || val;
      } else if (key.includes('salles d eau') || key.includes('salle de bain')) {
        general.nbSallesEau = extractNumber(val) || val;
      } else if (key.includes('wc')) {
        general.nbWc = extractNumber(val) || val;
      } else if (key.includes('annee de construction') || key === 'annee') {
        general.anneeConstruction = extractNumber(val) || val;
      } else if (key.includes('chauffage')) {
        general.chauffage = val;
      } else if (key.includes('climatisation')) {
        general.climatisation = val;
      } else if (key === 'cuisine') {
        general.cuisine = val;
      } else if (key.includes('distance')) {
        distances.push(`${keyRaw.replace(/^distance\s*/i, '')}: ${val}`);
      } else if (key === 'lumineux') {
        general.lumineuxNotion = val;
      } else if (key.includes('score')) {
        general.scoreNotion = val;
      } else if (key.includes('nom contact') || key.includes('agence') || key.includes('vendeur')) {
        general.agenceVendeur = val;
      } else if (key.includes('e mail') || key === 'email' || key === 'mail') {
        general.contactEmail = val;
      } else if (key.includes('telephone') || key === 'tel') {
        general.contactTel = val;
      } else if (key.includes('taxe fonciere')) {
        general.taxeFonciere = extractNumber(val) || val;
      } else if (key.includes('assainissement')) {
        general.assainissement = val;
      } else if (key.includes('fibre')) {
        general.fibre = val;
      } else if (key.includes('exposition')) {
        general.exposition = val;
      } else {
        extraNotes.push(`${keyRaw}: ${val}`);
      }
    } else {
      if (!general.nom && i === 0) {
        general.nom = line;
      } else {
        extraNotes.push(line);
      }
    }
  }

  if (distances.length > 0) {
    general.dureeTravail = distances.join(' | ');
  }
  if (!general.nom && general.adresse) {
    general.nom = `Bien à ${general.adresse}`;
  }
  if (!general.prixAvecNotaire && general.prixAffiche) {
    const p = parseFloat(general.prixAffiche);
    if (!Number.isNaN(p)) general.prixAvecNotaire = String(Math.round(p * 1.08));
  }

  const notesJoined = extraNotes.join('\n');
  if (notesJoined) {
    general.notesNotion = notesJoined;
  }

  return {
    general,
    notesText: notesJoined,
    rawPairs
  };
}

/**
 * Parseur CSV simple (séparateur virgule ou point-virgule, gestion des guillemets).
 */
export function parseNotionCsv(csvText) {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return parseNotionText(csvText);

  const sep = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const splitRow = (row) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === sep && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]);
  const values = splitRow(lines[1]);
  const mdLines = headers.map((h, idx) => `${h}: ${values[idx] ?? ''}`);
  return parseNotionText(mdLines.join('\n'));
}

/**
 * Décode une chaîne littérale PDF (...) en gérant les séquences d'échappement et UTF-16BE.
 */
function decodePdfLiteral(raw) {
  const bytes = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[++i];
      if (next === 'n') bytes.push(10);
      else if (next === 'r') bytes.push(13);
      else if (next === 't') bytes.push(9);
      else if (/[0-7]/.test(next)) {
        let oct = next;
        if (/[0-7]/.test(raw[i + 1] || '')) oct += raw[++i];
        if (/[0-7]/.test(raw[i + 1] || '')) oct += raw[++i];
        bytes.push(parseInt(oct, 8));
      } else {
        bytes.push(next.charCodeAt(0));
      }
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let str = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      str += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return str;
  }
  return new TextDecoder('latin1').decode(new Uint8Array(bytes));
}

async function inflateBytes(uint8) {
  if (typeof DecompressionStream === 'undefined') return '';
  for (const fmt of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(fmt);
      const stream = new Blob([uint8]).stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      return new TextDecoder('latin1').decode(buf);
    } catch {
      // Essayer le format suivant
    }
  }
  return '';
}

/**
 * Extrait le texte lisible d'un fichier PDF Notion côté client (sans dépendance externe).
 * @param {ArrayBuffer} buffer
 * @returns {Promise<string>}
 */
export async function extractTextFromPdfBuffer(buffer) {
  const rawBytes = new Uint8Array(buffer);
  const latin = new TextDecoder('latin1').decode(rawBytes);
  const textChunks = [];

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(latin)) !== null) {
    const startOffset = match.index + match[0].indexOf(match[1]);
    const endOffset = startOffset + match[1].length;
    const slice = rawBytes.slice(startOffset, endOffset);

    let content = await inflateBytes(slice);
    if (!content) content = match[1];

    // Extraire les opérateurs texte PDF : (abc) Tj et [(a) -10 (b)] TJ
    const tjRegex = /\((?:\\.|[^\\()])*\)\s*Tj|\[(?:[^\[\]]*)\]\s*TJ/g;
    let tMatch;
    while ((tMatch = tjRegex.exec(content)) !== null) {
      const token = tMatch[0];
      const strParts = token.match(/\((?:\\.|[^\\()])*\)/g) || [];
      const line = strParts.map((s) => decodePdfLiteral(s.slice(1, -1))).join('');
      if (line.trim()) textChunks.push(line);
    }
  }

  return textChunks.join('\n');
}

/**
 * Point d'entrée unifié pour importer un fichier (.md, .txt, .csv, .pdf).
 * @param {File} file
 */
export async function readNotionFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) {
    const buf = await file.arrayBuffer();
    const extracted = await extractTextFromPdfBuffer(buf);
    return { rawText: extracted, parsed: parseNotionText(extracted) };
  }
  const text = await file.text();
  if (name.endsWith('.csv')) {
    return { rawText: text, parsed: parseNotionCsv(text) };
  }
  return { rawText: text, parsed: parseNotionText(text) };
}
