/**
 * excelExporter.js
 * Générateur .xlsx (OpenXML ZIP) 100% natif côté navigateur sans aucune dépendance externe.
 * Crée un onglet "Comparatif" + un onglet par maison avec toutes les données collectées.
 */

import { CHECKLIST_TEMPLATE, EVALUATION_CRITERIA } from '../data/defaults.js';
import {
  getEvaluationStats,
  getPricePerSqm,
  getRoomSurface,
  getTotalMeasuredSurface,
  getVerdictInfo
} from '../utils/helpers.js';

function xmlEscape(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(idx) {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildWorksheetXml(rows) {
  let sheetData = '';
  rows.forEach((row, rIdx) => {
    const rNum = rIdx + 1;
    let cells = '';
    row.forEach((val, cIdx) => {
      const ref = `${colLetter(cIdx)}${rNum}`;
      if (typeof val === 'number' && !Number.isNaN(val)) {
        cells += `<c r="${ref}" t="n"><v>${val}</v></c>`;
      } else {
        cells += `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(val)}</t></is></c>`;
      }
    });
    sheetData += `<row r="${rNum}">${cells}</row>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetData}</sheetData>
</worksheet>`;
}

/**
 * CRC32 pour archive ZIP STORE (sans compression, 100% compatible Excel/LibreOffice/Google Sheets).
 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBlob(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const crc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
}

function sanitizeSheetName(name, usedNames) {
  let clean = String(name || 'Maison')
    .replace(/[\\/*?:[\]]/g, ' ')
    .trim()
    .slice(0, 28);
  if (!clean) clean = 'Maison';
  let candidate = clean;
  let n = 2;
  while (usedNames.has(candidate)) {
    candidate = `${clean.slice(0, 24)} (${n++})`;
  }
  usedNames.add(candidate);
  return candidate;
}

function buildComparatifRows(houses) {
  const headers = [
    'Nom du bien',
    'Adresse',
    'Verdict',
    'Statut',
    'Prix affiché (€)',
    'Prix avec notaire (€)',
    'Prix négociation (€)',
    'Prix / m² (€)',
    'Surface habitable (m²)',
    'Surface mesurée (m²)',
    'Surface terrain (m²)',
    'Chambres',
    'Salles d’eau',
    'WC',
    'Année',
    'DPE',
    'Coût énergie (€/an)',
    'Taxe foncière (€)',
    'Chauffage',
    'Assainissement',
    'Fibre',
    'Exposition',
    'Moyenne (/10)',
    'Score global (/100)',
    ...EVALUATION_CRITERIA.map((c) => `Note ${c.label}`),
    'Date visite',
    'Contact / Agence',
    'URL Annonce'
  ];

  const rows = [headers];
  for (const h of houses) {
    const g = h.general || {};
    const stats = getEvaluationStats(h);
    const verdict = getVerdictInfo(h.verdict);
    const pSqm = getPricePerSqm(h);

    rows.push([
      g.nom || '',
      g.adresse || '',
      verdict.label,
      h.archived ? 'Archivée' : 'Active',
      Number(g.prixAffiche) || '',
      Number(g.prixAvecNotaire) || '',
      Number(g.prixNegociation) || '',
      pSqm || '',
      Number(g.surfaceHabitable) || '',
      getTotalMeasuredSurface(h) || '',
      Number(g.surfaceTerrain) || '',
      Number(g.nbChambres) || '',
      Number(g.nbSallesEau) || '',
      Number(g.nbWc) || '',
      Number(g.anneeConstruction) || '',
      g.dpe || '',
      Number(g.coutEnergetique) || '',
      Number(g.taxeFonciere) || '',
      g.chauffage || '',
      g.assainissement || '',
      g.fibre || '',
      g.exposition || '',
      stats.average,
      stats.score100,
      ...EVALUATION_CRITERIA.map((c) => Number(h.evaluation?.[c.id] ?? 5)),
      g.dateVisite || '',
      g.agenceVendeur || '',
      g.urlAnnonce || ''
    ]);
  }
  return rows;
}

function buildHouseSheetRows(h) {
  const g = h.general || {};
  const stats = getEvaluationStats(h);
  const verdict = getVerdictInfo(h.verdict);
  const rows = [];

  rows.push(['FICHE VISITE MAISON', g.nom || '']);
  rows.push(['Verdict personnel', verdict.label]);
  rows.push(['Moyenne générale (/10)', stats.average]);
  rows.push(['Score global (/100)', stats.score100]);
  rows.push([]);

  rows.push(['--- INFORMATIONS GÉNÉRALES ---', '']);
  const infoFields = [
    ['Nom du bien', g.nom],
    ['Adresse / Lieu', g.adresse],
    ['Prix affiché (€)', g.prixAffiche],
    ['Prix avec notaire (€)', g.prixAvecNotaire],
    ['Prix estimé négociation (€)', g.prixNegociation],
    ['Agence / Vendeur', g.agenceVendeur],
    ['Téléphone contact', g.contactTel],
    ['Email contact', g.contactEmail],
    ['URL Annonce', g.urlAnnonce],
    ['Date de visite', g.dateVisite],
    ['Date de contact', g.dateContact],
    ['État Notion', g.etatNotion],
    ['Année de construction', g.anneeConstruction],
    ['Surface habitable (m²)', g.surfaceHabitable],
    ['Surface terrain (m²)', g.surfaceTerrain],
    ['Surface totale mesurée (m²)', getTotalMeasuredSurface(h)],
    ['Nombre de chambres', g.nbChambres],
    ["Nombre de salles d'eau", g.nbSallesEau],
    ['Nombre de WC', g.nbWc],
    ['DPE', g.dpe],
    ['Estimation coût énergétique annuel', g.coutEnergetique],
    ['Taxe foncière', g.taxeFonciere],
    ['Fibre disponible', g.fibre],
    ['Assainissement', g.assainissement],
    ['Type de chauffage', g.chauffage],
    ['Climatisation', g.climatisation],
    ['Cuisine', g.cuisine],
    ['Extérieur', g.exterieurDesc],
    ['Exposition principale', g.exposition],
    ['Durée domicile-travail', g.dureeTravail],
    ['Durée domicile-écoles', g.dureeEcoles],
    ['Durée commerces principaux', g.dureeCommerces]
  ];
  for (const [k, v] of infoFields) rows.push([k, v ?? '']);

  rows.push([]);
  rows.push(['--- ÉVALUATION (/10) ---', 'Note']);
  for (const c of EVALUATION_CRITERIA) {
    rows.push([c.label, Number(h.evaluation?.[c.id] ?? 5)]);
  }

  rows.push([]);
  rows.push(['--- RELEVÉ DES PIÈCES ---', 'Longueur (m)', 'Largeur (m)', 'Surface (m²)', 'Hauteur (m)', 'État', 'Luminosité', 'Observations']);
  for (const r of h.rooms || []) {
    rows.push([
      r.name || '',
      r.length || '',
      r.width || '',
      getRoomSurface(r) || '',
      r.height || '',
      r.condition || '',
      r.luminosity || '',
      r.notes || ''
    ]);
  }

  rows.push([]);
  rows.push(['--- CHECKLIST DE VISITE ---', 'Critère', 'Statut', 'Note']);
  const statusLabel = { ok: 'OK', warn: 'À surveiller', ko: 'Défaut', '': 'Non vérifié' };
  for (const cat of CHECKLIST_TEMPLATE) {
    for (const item of cat.items) {
      const st = h.checklist?.[item.id] || {};
      rows.push([cat.title, item.label, statusLabel[st.status || ''] || 'Non vérifié', st.note || '']);
    }
  }

  rows.push([]);
  rows.push(['--- QUESTIONS À POSER ---', 'Question', 'Réponse', 'Statut']);
  for (const q of h.questions || []) {
    rows.push([q.category || '', q.question || '', q.answer || '', q.status === 'obtenu' ? 'Obtenu' : 'À vérifier']);
  }

  rows.push([]);
  rows.push(['--- NOTES LIBRES ---', h.notesText || '']);
  return rows;
}

/**
 * Génère et télécharge un fichier .xlsx contenant un onglet Comparatif + un onglet par maison.
 * @param {Array<Object>} houses
 * @param {string} filename
 */
export function exportHousesToExcel(houses, filename = 'VisiteMaison_Export.xlsx') {
  if (!houses || houses.length === 0) return;

  const usedNames = new Set();
  const sheets = [];

  sheets.push({
    name: sanitizeSheetName('Comparatif', usedNames),
    rows: buildComparatifRows(houses)
  });

  for (const h of houses) {
    sheets.push({
      name: sanitizeSheetName(h.general?.nom || 'Maison', usedNames),
      rows: buildHouseSheetRows(h)
    });
  }

  const files = [
    {
      name: '[Content_Types].xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
</Types>`
    },
    {
      name: '_rels/.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
    },
    {
      name: 'xl/workbook.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
</workbook>`
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n  ')}
</Relationships>`
    }
  ];

  sheets.forEach((s, i) => {
    files.push({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      content: buildWorksheetXml(s.rows)
    });
  });

  const blob = createZipBlob(files);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
