/**
 * radarChart.js
 * Génère un graphique radar SVG autonome pour les 8 critères d'évaluation (1 à 10).
 */

import { EVALUATION_CRITERIA } from '../data/defaults.js';
import { escapeHtml } from '../utils/helpers.js';

export function renderRadarSvg(evaluation = {}, size = 300) {
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.25;
  const count = EVALUATION_CRITERIA.length;
  const levels = [2, 4, 6, 8, 10];

  const polar = (angleIdx, value) => {
    const angle = (Math.PI * 2 * angleIdx) / count - Math.PI / 2;
    const r = (value / 10) * maxR;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle)
    };
  };

  let gridHtml = '';
  for (const lvl of levels) {
    const pts = EVALUATION_CRITERIA.map((_, i) => {
      const p = polar(i, lvl);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join(' ');
    gridHtml += `<polygon points="${pts}" fill="none" stroke="#cbd5e1" stroke-width="1" />`;
  }

  let axesHtml = '';
  let labelsHtml = '';
  EVALUATION_CRITERIA.forEach((crit, i) => {
    const outer = polar(i, 10);
    axesHtml += `<line x1="${cx}" y1="${cy}" x2="${outer.x.toFixed(1)}" y2="${outer.y.toFixed(1)}" stroke="#cbd5e1" stroke-width="1" />`;

    const lblPos = polar(i, 11.8);
    const anchor =
      lblPos.x < cx - 10 ? 'end' : lblPos.x > cx + 10 ? 'start' : 'middle';
    labelsHtml += `<text x="${lblPos.x.toFixed(1)}" y="${lblPos.y.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="middle" font-size="10" font-weight="600" fill="#334155">${escapeHtml(crit.label)}</text>`;
  });

  const dataPts = EVALUATION_CRITERIA.map((crit, i) => {
    const val = Math.max(1, Math.min(10, Number(evaluation[crit.id] ?? 5)));
    const p = polar(i, val);
    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }).join(' ');

  let dotsHtml = '';
  EVALUATION_CRITERIA.forEach((crit, i) => {
    const val = Math.max(1, Math.min(10, Number(evaluation[crit.id] ?? 5)));
    const p = polar(i, val);
    dotsHtml += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="#1e40af" stroke="#fff" stroke-width="1.5" />`;
  });

  return `
    <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" style="max-width:100%;height:auto;overflow:visible;" role="img" aria-label="Graphique radar des notes du bien">
      ${gridHtml}
      ${axesHtml}
      <polygon points="${dataPts}" fill="rgba(30, 64, 175, 0.24)" stroke="#1e40af" stroke-width="2.2" />
      ${dotsHtml}
      ${labelsHtml}
    </svg>
  `;
}
