/**
 * pdfExporter.js
 * Génère une fiche de visite complète dans #print-area et déclenche window.print()
 * pour enregistrer en PDF nativement sans dépendance externe.
 */

import { CHECKLIST_TEMPLATE, EVALUATION_CRITERIA } from '../data/defaults.js';
import { renderRadarSvg } from '../components/radarChart.js';
import {
  buildDecisionAid,
  escapeHtml,
  formatEuro,
  getEvaluationStats,
  getRoomSurface,
  getTotalMeasuredSurface,
  getVerdictInfo
} from '../utils/helpers.js';

export function exportHouseToPdf(house) {
  const printArea = document.getElementById('print-area');
  if (!printArea || !house) return;

  const g = house.general || {};
  const stats = getEvaluationStats(house);
  const verdict = getVerdictInfo(house.verdict);
  const aid = buildDecisionAid(house);
  const measuredTotal = getTotalMeasuredSurface(house);

  const statusText = { ok: '✅ OK', warn: '⚠️ À surveiller', ko: '❌ Défaut', '': '—' };

  printArea.innerHTML = `
    <div class="print-header">
      <div>
        <h1 style="margin:0;font-size:18pt;">${escapeHtml(g.nom || 'Fiche Maison')}</h1>
        <p style="margin:2px 0 0;color:#475569;">${escapeHtml(g.adresse || '')} • Visite du ${escapeHtml(g.dateVisite || '—')}</p>
      </div>
      <div style="text-align:right;">
        <div style="font-size:14pt;font-weight:700;color:#1e40af;">${verdict.emoji} ${escapeHtml(verdict.label)}</div>
        <div>Score : <strong>${stats.average}/10</strong> (${stats.score100}/100)</div>
      </div>
    </div>

    <div class="print-section">
      <h2>1. Informations générales</h2>
      <div class="print-grid">
        <div><strong>Prix affiché :</strong> ${formatEuro(g.prixAffiche)}</div>
        <div><strong>Prix avec notaire :</strong> ${formatEuro(g.prixAvecNotaire)}</div>
        <div><strong>Prix négociation estimé :</strong> ${formatEuro(g.prixNegociation)}</div>
        <div><strong>Contact / Agence :</strong> ${escapeHtml(g.agenceVendeur || '—')} (${escapeHtml(g.contactTel || '')})</div>
        <div><strong>Surface habitable :</strong> ${escapeHtml(g.surfaceHabitable || '—')} m² (Mesurée : ${measuredTotal} m²)</div>
        <div><strong>Surface terrain :</strong> ${escapeHtml(g.surfaceTerrain || '—')} m²</div>
        <div><strong>Chambres / Sdb / WC :</strong> ${escapeHtml(g.nbChambres || '—')} ch. / ${escapeHtml(g.nbSallesEau || '—')} sdb / ${escapeHtml(g.nbWc || '—')} WC</div>
        <div><strong>Année construction :</strong> ${escapeHtml(g.anneeConstruction || '—')}</div>
        <div><strong>DPE :</strong> ${escapeHtml(g.dpe || '—')} | <strong>Énergie/an :</strong> ${formatEuro(g.coutEnergetique)}</div>
        <div><strong>Taxe foncière :</strong> ${formatEuro(g.taxeFonciere)}</div>
        <div><strong>Chauffage :</strong> ${escapeHtml(g.chauffage || '—')}</div>
        <div><strong>Assainissement :</strong> ${escapeHtml(g.assainissement || '—')} | <strong>Fibre :</strong> ${escapeHtml(g.fibre || '—')}</div>
        <div><strong>Exposition :</strong> ${escapeHtml(g.exposition || '—')}</div>
        <div><strong>Trajets :</strong> Travail: ${escapeHtml(g.dureeTravail || '—')} | Écoles: ${escapeHtml(g.dureeEcoles || '—')} | Commerces: ${escapeHtml(g.dureeCommerces || '—')}</div>
      </div>
    </div>

    <div class="print-section">
      <h2>2. Évaluation & Synthèse</h2>
      <div style="display:flex;gap:20px;align-items:center;">
        <div style="flex:1;">
          <table class="print-table">
            <thead><tr><th>Critère</th><th>Note / 10</th></tr></thead>
            <tbody>
              ${EVALUATION_CRITERIA.map((c) => `<tr><td>${escapeHtml(c.label)}</td><td><strong>${house.evaluation?.[c.id] ?? 5}/10</strong></td></tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div>${renderRadarSvg(house.evaluation, 220)}</div>
      </div>
      <div class="print-grid" style="margin-top:10px;">
        <div>
          <strong>Points forts :</strong>
          <ul>${aid.strengths.slice(0, 8).map((s) => `<li>${escapeHtml(s)}</li>`).join('') || '<li>Aucun point fort saisi</li>'}</ul>
        </div>
        <div>
          <strong>Points faibles :</strong>
          <ul>${aid.weaknesses.slice(0, 8).map((w) => `<li>${escapeHtml(w)}</li>`).join('') || '<li>Aucun point faible signalé</li>'}</ul>
        </div>
      </div>
      <div>
        <strong>À vérifier :</strong>
        <ul>${aid.toVerify.slice(0, 10).map((v) => `<li>${escapeHtml(v)}</li>`).join('') || '<li>Tout est renseigné</li>'}</ul>
      </div>
    </div>

    <div class="print-section">
      <h2>3. Relevé des pièces (Total mesuré : ${measuredTotal} m²)</h2>
      <table class="print-table">
        <thead><tr><th>Pièce</th><th>L x l (m)</th><th>Surface</th><th>Hauteur</th><th>État</th><th>Luminosité</th><th>Observations</th></tr></thead>
        <tbody>
          ${(house.rooms || []).map((r) => `
            <tr>
              <td>${escapeHtml(r.name)}</td>
              <td>${escapeHtml(r.length || '—')} × ${escapeHtml(r.width || '—')}</td>
              <td><strong>${getRoomSurface(r) || '—'} m²</strong></td>
              <td>${escapeHtml(r.height || '—')} m</td>
              <td>${escapeHtml(r.condition || '—')}</td>
              <td>${escapeHtml(r.luminosity || '—')}</td>
              <td>${escapeHtml(r.notes || '')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>

    <div class="print-section">
      <h2>4. Checklist de visite</h2>
      <table class="print-table">
        <thead><tr><th>Catégorie</th><th>Critère</th><th>Statut</th><th>Note</th></tr></thead>
        <tbody>
          ${CHECKLIST_TEMPLATE.flatMap((cat) =>
            cat.items.map((item) => {
              const st = house.checklist?.[item.id] || {};
              return `<tr><td>${escapeHtml(cat.title)}</td><td>${escapeHtml(item.label)}</td><td>${statusText[st.status || '']}</td><td>${escapeHtml(st.note || '')}</td></tr>`;
            })
          ).join('')}
        </tbody>
      </table>
    </div>

    <div class="print-section">
      <h2>5. Questions & Réponses</h2>
      <table class="print-table">
        <thead><tr><th>Catégorie</th><th>Question</th><th>Réponse</th><th>Statut</th></tr></thead>
        <tbody>
          ${(house.questions || []).map((q) => `
            <tr>
              <td>${escapeHtml(q.category)}</td>
              <td>${escapeHtml(q.question)}</td>
              <td>${escapeHtml(q.answer || '—')}</td>
              <td>${q.status === 'obtenu' ? '✅ Obtenu' : '⏳ À vérifier'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>

    <div class="print-section">
      <h2>6. Notes & Croquis</h2>
      <p style="white-space:pre-wrap;">${escapeHtml(house.notesText || 'Aucune note écrite.')}</p>
      ${house.sketchDataUrl ? `<img src="${house.sketchDataUrl}" alt="Croquis manuscrit" style="max-width:100%;max-height:280px;border:1px solid #cbd5e1;" />` : ''}
    </div>

    ${(house.photos || []).length > 0 ? `
      <div class="print-section">
        <h2>7. Photos (${house.photos.length})</h2>
        <div class="print-photos">
          ${house.photos.map((p) => `
            <div class="print-photo-item">
              <img src="${p.dataUrl}" alt="${escapeHtml(p.room)}" />
              <div><strong>${escapeHtml(p.room)}</strong>${p.comment ? ` — ${escapeHtml(p.comment)}` : ''}</div>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}
  `;

  window.print();
}
