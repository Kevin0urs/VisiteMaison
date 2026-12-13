/**
 * helpers.js
 * Utilitaires de formatage, calculs de surface/score, compression photo et aide à la décision.
 */

import { CHECKLIST_TEMPLATE, EVALUATION_CRITERIA, VERDICTS } from '../data/defaults.js';

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatEuro(val) {
  const n = parseFloat(String(val || '').replace(/\s/g, '').replace(',', '.'));
  if (Number.isNaN(n) || n <= 0) return '—';
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0
  }).format(n);
}

export function getRoomSurface(room) {
  const l = parseFloat(String(room.length || '').replace(',', '.'));
  const w = parseFloat(String(room.width || '').replace(',', '.'));
  if (Number.isNaN(l) || Number.isNaN(w) || l <= 0 || w <= 0) return 0;
  return Math.round(l * w * 100) / 100;
}

export function getTotalMeasuredSurface(house) {
  const total = (house.rooms || []).reduce((acc, r) => acc + getRoomSurface(r), 0);
  return Math.round(total * 100) / 100;
}

export function getEvaluationStats(house) {
  const evalObj = house.evaluation || {};
  const values = EVALUATION_CRITERIA.map((c) => Number(evalObj[c.id] ?? 5));
  const sum = values.reduce((a, b) => a + b, 0);
  const average = Math.round((sum / values.length) * 10) / 10;
  const score100 = Math.round((sum / (values.length * 10)) * 100);
  return { average, score100 };
}

export function getVerdictInfo(verdictId) {
  return VERDICTS.find((v) => v.id === verdictId) || VERDICTS[0];
}

export function getPricePerSqm(house) {
  const price = parseFloat(String(house.general?.prixAffiche || '').replace(/\s/g, ''));
  const surf = parseFloat(String(house.general?.surfaceHabitable || '').replace(/\s/g, ''));
  if (Number.isNaN(price) || Number.isNaN(surf) || price <= 0 || surf <= 0) return null;
  return Math.round(price / surf);
}

/**
 * Génère automatiquement les points forts, points faibles et éléments à vérifier.
 */
export function buildDecisionAid(house) {
  const strengths = [];
  const weaknesses = [];
  const toVerify = [];

  // 1. Analyse des notes d'évaluation
  for (const crit of EVALUATION_CRITERIA) {
    const score = Number(house.evaluation?.[crit.id] ?? 5);
    if (score >= 8) {
      strengths.push(`${crit.label} : excellente note (${score}/10)`);
    } else if (score <= 4) {
      weaknesses.push(`${crit.label} : note faible (${score}/10)`);
    }
  }

  // 2. Analyse de la checklist
  for (const cat of CHECKLIST_TEMPLATE) {
    for (const item of cat.items) {
      const state = house.checklist?.[item.id];
      if (state?.status === 'ok') {
        if (item.express) strengths.push(`${item.label} (${cat.title})`);
      } else if (state?.status === 'ko') {
        weaknesses.push(`Défaut : ${item.label}${state.note ? ` — ${state.note}` : ''}`);
      } else if (state?.status === 'warn') {
        toVerify.push(`À surveiller : ${item.label}${state.note ? ` — ${state.note}` : ''}`);
      }
    }
  }

  // 3. Questions non obtenues
  for (const q of house.questions || []) {
    if (q.status !== 'obtenu' || !q.answer?.trim()) {
      toVerify.push(`Question : ${q.question}`);
    }
  }

  // 4. Champs généraux clés manquants
  const g = house.general || {};
  const keyChecks = [
    ['dpe', 'DPE non renseigné'],
    ['taxeFonciere', 'Taxe foncière non renseignée'],
    ['assainissement', 'Type d’assainissement non renseigné'],
    ['coutEnergetique', 'Estimation coût énergétique manquante']
  ];
  for (const [field, msg] of keyChecks) {
    if (!String(g[field] || '').trim()) toVerify.push(msg);
  }

  return { strengths, weaknesses, toVerify };
}

/**
 * Compresse une image côté client (max 1400px, JPEG 0.78) pour préserver l'espace IndexedDB.
 * @param {File} file
 * @returns {Promise<string>} DataURL
 */
export function compressImageFile(file, maxDim = 1400, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Lecture photo impossible'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format image non supporté'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}
