/**
 * app.js
 * Contrôleur principal de VisiteMaison (SPA autonome hors-ligne).
 */

import {
  CHECKLIST_TEMPLATE,
  EVALUATION_CRITERIA,
  ROOM_PRESETS,
  VERDICTS,
  createEmptyHouse
} from './data/defaults.js';
import { deleteHouse, getAllHouses, saveHouse } from './storage/db.js';
import {
  deleteHouseFromCloud,
  fetchHousePhotosFromCloud,
  getCurrentUser,
  getSyncSettings,
  onAuthChange,
  pullAllHousesFromCloud,
  pushAllLocalHouses,
  pushHouseToCloud,
  saveSyncSettings,
  signInWithGoogle,
  signOutGoogle,
  startCloudListener
} from './storage/firebaseSync.js';
import { parseNotionText, readNotionFile } from './importers/notionImporter.js';
import { exportHousesToExcel } from './exporters/excelExporter.js';
import { exportHouseToPdf } from './exporters/pdfExporter.js';
import { renderRadarSvg } from './components/radarChart.js';
import { CanvasNotesController } from './components/canvasNotes.js';
import {
  buildDecisionAid,
  compressImageFile,
  escapeHtml,
  formatEuro,
  getEvaluationStats,
  getPricePerSqm,
  getRoomSurface,
  getTotalMeasuredSurface,
  getVerdictInfo
} from './utils/helpers.js';

const state = {
  houses: [],
  currentHouseId: null,
  currentTab: 'express', // 'express' | 'infos' | 'checklist' | 'rooms' | 'questions' | 'notes' | 'photos' | 'eval' | 'decision'
  view: 'dashboard', // 'dashboard' | 'house' | 'compare'
  filter: 'active',
  search: '',
  pendingImport: null,
  canvasController: null,
  saveTimer: null,
  localSaveTimer: null,
  dirtyHouseIds: new Set(),
  syncingHouseIds: new Set()
};

const $ = (sel) => document.querySelector(sel);

function showToast(msg) {
  const container = $('#toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function getCurrentHouse() {
  return state.houses.find((h) => h.id === state.currentHouseId) || null;
}

function updateSyncUi(status, message) {
  const dot = $('#sync-dot');
  const modalDot = $('#sync-modal-dot');
  const lbl = $('#sync-label');
  const statusText = $('#sync-status-text');
  if (dot) dot.className = `sync-dot ${status}`;
  if (modalDot) modalDot.className = `sync-dot ${status}`;
  if (lbl) {
    const map = { online: 'Synchro', syncing: 'Synchro…', offline: 'Local', error: 'Cloud !' };
    lbl.textContent = map[status] || 'Cloud';
  }
  if (statusText && message) statusText.textContent = message;
}

async function persistAndSync(house) {
  const targetId = house.id;
  state.syncingHouseIds.add(targetId);
  const snapshotUpdatedAt = house.updatedAt || new Date().toISOString();
  house.updatedAt = snapshotUpdatedAt;
  await saveHouse(house);
  try {
    await pushHouseToCloud(house);
    // Retirer dirty uniquement si aucune nouvelle frappe n'est survenue pendant l'envoi
    if (house.updatedAt === snapshotUpdatedAt) {
      state.dirtyHouseIds.delete(targetId);
    }
  } catch (err) {
    console.warn('[Sync] Push différé (sauvegarde locale OK) :', err?.message || err);
  } finally {
    state.syncingHouseIds.delete(targetId);
  }
}

function scheduleSave(house) {
  const ind = $('#save-indicator');
  ind.textContent = 'Enregistrement...';
  // Horodater et marquer dirty IMMEDIATEMENT pour empêcher un snapshot distant d'écraser la saisie
  house.updatedAt = new Date().toISOString();
  state.dirtyHouseIds.add(house.id);

  // 1. Sauvegarde locale IndexedDB rapide (250 ms)
  clearTimeout(state.localSaveTimer);
  state.localSaveTimer = setTimeout(() => {
    const latest = state.houses.find((h) => h.id === house.id) || house;
    saveHouse(latest).catch(() => {});
  }, 250);

  // 2. Envoi Cloud débouncé (900 ms après la dernière frappe)
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(async () => {
    const latest = state.houses.find((h) => h.id === house.id) || house;
    await persistAndSync(latest);
    ind.textContent = 'Enregistré ✓';
    setTimeout(() => {
      if (ind.textContent === 'Enregistré ✓') ind.textContent = '';
    }, 1800);
  }, 900);
}

async function flushPendingSaves() {
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
  }
  for (const id of Array.from(state.dirtyHouseIds)) {
    const h = state.houses.find((x) => x.id === id);
    if (h) await persistAndSync(h);
  }
}

/* ==========================================================================
   Navigation & Vues principales
   ========================================================================== */

function setView(viewName, houseId = null) {
  state.view = viewName;
  if (houseId !== null) state.currentHouseId = houseId;

  $('#view-dashboard').classList.toggle('hidden', viewName !== 'dashboard');
  $('#view-compare').classList.toggle('hidden', viewName !== 'compare');
  $('#view-house').classList.toggle('hidden', viewName !== 'house');

  const inHouse = viewName === 'house';
  $('#btn-back-list').classList.toggle('hidden', viewName === 'dashboard');
  $('#house-nav').classList.toggle('hidden', !inHouse);
  $('#btn-toggle-express').classList.toggle('hidden', !inHouse);
  $('#btn-export-menu').classList.toggle('hidden', !inHouse);
  $('#mobile-quick-bar').classList.toggle('hidden', !inHouse);

  const house = getCurrentHouse();
  if (inHouse && house) {
    $('#header-title').textContent = house.general?.nom || 'Fiche Maison';
    $('#header-subtitle').textContent = `${house.general?.adresse || 'Adresse non renseignée'} • ${formatEuro(house.general?.prixAffiche)}`;
    renderHouseTab();
  } else if (viewName === 'compare') {
    $('#header-title').textContent = 'Comparateur';
    $('#header-subtitle').textContent = 'Comparaison des biens actifs';
    renderCompareView();
  } else {
    $('#header-title').textContent = 'VisiteMaison';
    $('#header-subtitle').textContent = 'Carnet de visites hors-ligne';
    renderDashboard();
  }
}

/* ==========================================================================
   Dashboard (Liste des visites)
   ========================================================================== */

function renderDashboard() {
  const activeCount = state.houses.filter((h) => !h.archived).length;
  const archivedCount = state.houses.filter((h) => h.archived).length;
  $('#count-active').textContent = activeCount;
  $('#count-archived').textContent = archivedCount;

  const q = state.search.trim().toLowerCase();
  const filtered = state.houses.filter((h) => {
    if (state.filter === 'archived' && !h.archived) return false;
    if (state.filter === 'active' && h.archived) return false;
    if (state.filter === 'coup_de_coeur' && (h.archived || h.verdict !== 'coup_de_coeur')) return false;
    if (state.filter === 'a_revoir' && (h.archived || h.verdict !== 'a_revoir')) return false;

    if (!q) return true;
    const hay = [
      h.general?.nom,
      h.general?.adresse,
      h.general?.agenceVendeur,
      getVerdictInfo(h.verdict).label
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  const grid = $('#houses-grid');
  const empty = $('#empty-state');

  if (filtered.length === 0) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  grid.innerHTML = filtered
    .map((h) => {
      const g = h.general || {};
      const stats = getEvaluationStats(h);
      const verdict = getVerdictInfo(h.verdict);
      const pSqm = getPricePerSqm(h);
      const dpe = g.dpe ? `<span class="dpe-badge dpe-${escapeHtml(g.dpe)}">${escapeHtml(g.dpe)}</span>` : '';

      return `
        <article class="house-card">
          <div class="house-card-top">
            <h3 class="house-card-title" data-open="${h.id}">${escapeHtml(g.nom || 'Sans nom')}</h3>
            <span class="badge badge-${escapeHtml(h.verdict)}">${verdict.emoji} ${escapeHtml(verdict.label)}</span>
          </div>
          <div class="house-card-meta">
            <span>📍 ${escapeHtml(g.adresse || 'Lieu non défini')}</span>
            <span>📅 ${escapeHtml(g.dateVisite || 'Date à définir')}</span>
            ${dpe}
          </div>
          <div class="house-card-kpis">
            <div>
              <span class="kpi-val">${formatEuro(g.prixAffiche)}</span>
              <span class="kpi-lbl">${pSqm ? `${pSqm} €/m²` : 'Prix affiché'}</span>
            </div>
            <div>
              <span class="kpi-val">${escapeHtml(g.surfaceHabitable || '—')} m²</span>
              <span class="kpi-lbl">${escapeHtml(g.nbChambres || '—')} ch.</span>
            </div>
            <div>
              <span class="kpi-val">${stats.average}/10</span>
              <span class="kpi-lbl">Score ${stats.score100}%</span>
            </div>
          </div>
          <div class="house-card-actions">
            <button class="btn btn-primary btn-sm" data-open="${h.id}" type="button">Ouvrir</button>
            <button class="btn btn-outline btn-sm" data-dup="${h.id}" type="button" title="Dupliquer">📋 Dupliquer</button>
            <button class="btn btn-outline btn-sm" data-archive="${h.id}" type="button" title="${h.archived ? 'Désarchiver' : 'Archiver'}">
              ${h.archived ? '♻️ Restaurer' : '📦 Archiver'}
            </button>
            <button class="btn btn-danger btn-sm" data-del="${h.id}" type="button" title="Supprimer">🗑️</button>
          </div>
        </article>
      `;
    })
    .join('');
}

/* ==========================================================================
   Comparateur
   ========================================================================== */

function renderCompareView() {
  const active = state.houses.filter((h) => !h.archived);
  const wrap = $('#compare-container');
  if (active.length === 0) {
    wrap.innerHTML = '<p style="padding:20px;" class="muted">Aucune visite active à comparer.</p>';
    return;
  }

  wrap.innerHTML = `
    <table class="compare-table">
      <thead>
        <tr>
          <th>Bien</th>
          <th>Verdict</th>
          <th>Prix affiché</th>
          <th>Prix / m²</th>
          <th>Surf. hab.</th>
          <th>Terrain</th>
          <th>Chambres</th>
          <th>DPE</th>
          <th>Taxe fonc.</th>
          <th>Note moy.</th>
        </tr>
      </thead>
      <tbody>
        ${active
          .map((h) => {
            const g = h.general || {};
            const v = getVerdictInfo(h.verdict);
            const stats = getEvaluationStats(h);
            const pSqm = getPricePerSqm(h);
            return `
              <tr>
                <td><a href="#" data-open-from-compare="${h.id}"><strong>${escapeHtml(g.nom)}</strong></a><br><span class="muted">${escapeHtml(g.adresse)}</span></td>
                <td><span class="badge badge-${escapeHtml(h.verdict)}">${v.emoji} ${escapeHtml(v.label)}</span></td>
                <td>${formatEuro(g.prixAffiche)}</td>
                <td>${pSqm ? `${pSqm} €/m²` : '—'}</td>
                <td>${escapeHtml(g.surfaceHabitable || '—')} m²</td>
                <td>${escapeHtml(g.surfaceTerrain || '—')} m²</td>
                <td>${escapeHtml(g.nbChambres || '—')}</td>
                <td>${escapeHtml(g.dpe || '—')}</td>
                <td>${formatEuro(g.taxeFonciere)}</td>
                <td><strong>${stats.average}/10</strong></td>
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;
}

/* ==========================================================================
   Fiche Maison : Onglets
   ========================================================================== */

function switchTab(tabId) {
  state.currentTab = tabId;
  document.querySelectorAll('.nav-pill').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('.quick-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.quick === tabId);
  });
  $('#btn-toggle-express').setAttribute('aria-pressed', tabId === 'express' ? 'true' : 'false');
  renderHouseTab();
}

function renderHouseTab() {
  const house = getCurrentHouse();
  if (!house) return;
  const container = $('#tab-content');
  state.canvasController = null;

  switch (state.currentTab) {
    case 'express':
      container.innerHTML = renderExpressTab(house);
      break;
    case 'infos':
      container.innerHTML = renderInfosTab(house);
      break;
    case 'checklist':
      container.innerHTML = renderChecklistTab(house);
      break;
    case 'rooms':
      container.innerHTML = renderRoomsTab(house);
      break;
    case 'questions':
      container.innerHTML = renderQuestionsTab(house);
      break;
    case 'notes':
      container.innerHTML = renderNotesTab(house);
      initCanvasController(house);
      break;
    case 'photos':
      container.innerHTML = renderPhotosTab(house);
      break;
    case 'eval':
      container.innerHTML = renderEvalTab(house);
      break;
    case 'decision':
      container.innerHTML = renderDecisionTab(house);
      break;
  }
}

function triButtonsHtml(itemId, currentStatus) {
  return `
    <div class="status-tri" role="group" aria-label="Statut du critère">
      <button type="button" data-check="${itemId}" data-val="ok" class="${currentStatus === 'ok' ? 'active-ok' : ''}" title="OK / Positif">✓</button>
      <button type="button" data-check="${itemId}" data-val="warn" class="${currentStatus === 'warn' ? 'active-warn' : ''}" title="À surveiller">!</button>
      <button type="button" data-check="${itemId}" data-val="ko" class="${currentStatus === 'ko' ? 'active-ko' : ''}" title="Défaut">✕</button>
    </div>
  `;
}

function renderExpressTab(house) {
  const g = house.general || {};
  const expressItems = CHECKLIST_TEMPLATE.flatMap((cat) =>
    cat.items.filter((i) => i.express).map((i) => ({ ...i, catTitle: cat.title }))
  );

  return `
    <div class="express-banner">
      <div>
        <h2>⚡ Mode Visite Express (5 min)</h2>
        <p>Les 20 critères essentiels en un coup d'œil. Toutes vos saisies sont synchronisées avec la fiche détaillée.</p>
      </div>
      <div class="toolbar-actions">
        <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
          📷 Photo rapide
          <input type="file" id="express-photo-input" accept="image/*" capture="environment" class="sr-only" multiple>
        </label>
      </div>
    </div>

    <div class="card">
      <div class="form-grid">
        <div class="form-group">
          <label>Nom du bien</label>
          <input type="text" data-g="nom" value="${escapeHtml(g.nom)}">
        </div>
        <div class="form-group">
          <label>Prix affiché (€)</label>
          <input type="number" data-g="prixAffiche" value="${escapeHtml(g.prixAffiche)}">
        </div>
        <div class="form-group">
          <label>Surface habitable (m²)</label>
          <input type="number" data-g="surfaceHabitable" value="${escapeHtml(g.surfaceHabitable)}">
        </div>
        <div class="form-group">
          <label>Verdict à chaud</label>
          <select id="express-verdict">
            ${VERDICTS.map((v) => `<option value="${v.id}" ${house.verdict === v.id ? 'selected' : ''}>${v.emoji} ${escapeHtml(v.label)}</option>`).join('')}
          </select>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>20 Critères essentiels</span>
        <span class="muted">✓ OK • ! À surveiller • ✕ Défaut</span>
      </div>
      <div class="express-grid">
        ${expressItems
          .map((item) => {
            const st = house.checklist?.[item.id]?.status || '';
            return `
              <div class="express-item">
                <div>
                  <span class="express-item-label">${escapeHtml(item.label)}</span>
                  <span class="express-item-cat">${escapeHtml(item.catTitle)}</span>
                </div>
                ${triButtonsHtml(item.id, st)}
              </div>
            `;
          })
          .join('')}
      </div>
    </div>

    <div class="card">
      <div class="form-group">
        <label for="express-note">Note rapide pendant la visite</label>
        <textarea id="express-note" rows="3" placeholder="Premières impressions, feeling, points bloquants...">${escapeHtml(house.notesText)}</textarea>
      </div>
    </div>
  `;
}

function renderInfosTab(house) {
  const g = house.general || {};
  const field = (key, label, type = 'text', extra = '') => `
    <div class="form-group">
      <label for="g_${key}">${label}</label>
      <input id="g_${key}" type="${type}" data-g="${key}" value="${escapeHtml(g[key] || '')}" ${extra}>
    </div>
  `;

  return `
    <div class="card">
      <h3 class="card-title">Identité & Prix</h3>
      <div class="form-grid">
        ${field('nom', 'Nom du bien')}
        ${field('adresse', 'Adresse / Lieu')}
        ${field('prixAffiche', 'Prix affiché Hors Notaire (€)', 'number')}
        ${field('prixAvecNotaire', 'Prix avec frais de notaire (~8%) (€)', 'number')}
        ${field('prixNegociation', 'Prix estimé de négociation (€)', 'number')}
        ${field('dateVisite', 'Date de visite', 'date')}
        ${field('urlAnnonce', 'URL Annonce', 'url')}
        ${field('etatNotion', 'État (Notion)')}
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">Vendeur / Agence & Contact</h3>
      <div class="form-grid">
        ${field('agenceVendeur', 'Agence ou vendeur')}
        ${field('contactTel', 'Téléphone', 'tel')}
        ${field('contactEmail', 'E-mail', 'email')}
        ${field('dateContact', 'Date de contact')}
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">Caractéristiques & Technique</h3>
      <div class="form-grid">
        ${field('anneeConstruction', 'Année de construction', 'number')}
        ${field('surfaceHabitable', 'Surface habitable (m²)', 'number')}
        ${field('surfaceTerrain', 'Surface terrain (m²)', 'number')}
        ${field('nbChambres', 'Nombre de chambres', 'number')}
        ${field('nbSallesEau', "Nombre de salles d'eau", 'number')}
        ${field('nbWc', 'Nombre de WC', 'number')}
        <div class="form-group">
          <label for="g_dpe">DPE</label>
          <select id="g_dpe" data-g="dpe">
            <option value="">Non renseigné</option>
            ${['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((l) => `<option value="${l}" ${g.dpe === l ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
        ${field('coutEnergetique', 'Estimation coût énergétique annuel (€)', 'number')}
        ${field('taxeFonciere', 'Taxe foncière (€)', 'number')}
        ${field('fibre', 'Fibre disponible')}
        ${field('assainissement', 'Assainissement')}
        ${field('chauffage', 'Type de chauffage')}
        ${field('climatisation', 'Climatisation')}
        ${field('cuisine', 'Cuisine')}
        ${field('exterieurDesc', 'Extérieur / Dépendances')}
        ${field('exposition', 'Exposition principale')}
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">Localisation & Temps de trajet</h3>
      <div class="form-grid">
        ${field('dureeTravail', 'Durée domicile-travail')}
        ${field('dureeEcoles', 'Durée domicile-écoles')}
        ${field('dureeCommerces', 'Durée commerces principaux')}
        ${field('lumineuxNotion', 'Lumineux (Notion)')}
        ${field('scoreNotion', 'Score initial (Notion)')}
      </div>
    </div>
  `;
}

function renderChecklistTab(house) {
  return CHECKLIST_TEMPLATE.map((cat) => {
    const doneCount = cat.items.filter((i) => house.checklist?.[i.id]?.status).length;
    return `
      <div class="card">
        <div class="checklist-cat-header">
          <h3 style="margin:0;">${escapeHtml(cat.title)}</h3>
          <span class="muted">${doneCount}/${cat.items.length} vérifiés</span>
        </div>
        ${cat.items
          .map((item) => {
            const st = house.checklist?.[item.id] || { status: '', note: '' };
            return `
              <div class="checklist-row">
                <div class="checklist-main">
                  ${triButtonsHtml(item.id, st.status)}
                  <span>${escapeHtml(item.label)}</span>
                </div>
                <input class="checklist-note" type="text" data-check-note="${item.id}" value="${escapeHtml(st.note)}" placeholder="Observation rapide...">
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }).join('');
}

function renderRoomsTab(house) {
  const totalMeasured = getTotalMeasuredSurface(house);
  const advertised = house.general?.surfaceHabitable || '—';

  return `
    <div class="rooms-summary">
      <span>📐 Surface totale mesurée : <strong>${totalMeasured} m²</strong></span>
      <span>•</span>
      <span>Surface annoncée : <strong>${escapeHtml(advertised)} m²</strong></span>
    </div>

    <div class="card">
      <div class="card-title">
        <span>Ajouter une pièce</span>
      </div>
      <div class="toolbar-actions">
        <select id="new-room-preset" style="min-height:42px;padding:8px;border-radius:10px;border:1px solid var(--border-strong);">
          ${ROOM_PRESETS.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('')}
          <option value="Autre pièce">Autre pièce personnalisée</option>
        </select>
        <button id="btn-add-room" class="btn btn-primary btn-sm" type="button">+ Ajouter la pièce</button>
      </div>
    </div>

    ${(house.rooms || [])
      .map((room, idx) => {
        const surf = getRoomSurface(room);
        return `
          <div class="room-card">
            <div class="room-card-header">
              <input type="text" data-room="${idx}" data-rf="name" value="${escapeHtml(room.name)}" style="font-weight:700;font-size:1rem;border:1px solid var(--border);border-radius:8px;padding:6px 10px;">
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="room-surface-pill" id="room-surf-${idx}">${surf} m²</span>
                <button class="btn btn-danger btn-sm" data-del-room="${idx}" type="button" aria-label="Supprimer la pièce">🗑️</button>
              </div>
            </div>
            <div class="form-grid">
              <div class="form-group">
                <label>Longueur (m)</label>
                <input type="number" step="0.01" data-room="${idx}" data-rf="length" value="${escapeHtml(room.length)}">
              </div>
              <div class="form-group">
                <label>Largeur (m)</label>
                <input type="number" step="0.01" data-room="${idx}" data-rf="width" value="${escapeHtml(room.width)}">
              </div>
              <div class="form-group">
                <label>Hauteur sous plafond (m)</label>
                <input type="number" step="0.01" data-room="${idx}" data-rf="height" value="${escapeHtml(room.height)}">
              </div>
              <div class="form-group">
                <label>État général</label>
                <select data-room="${idx}" data-rf="condition">
                  ${['Neuf / Refait', 'Bon état', 'Correct', 'À rafraîchir', 'À rénover'].map((o) => `<option value="${o}" ${room.condition === o ? 'selected' : ''}>${o}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label>Luminosité</label>
                <select data-room="${idx}" data-rf="luminosity">
                  ${['Très lumineuse', 'Bonne', 'Moyenne', 'Sombre'].map((o) => `<option value="${o}" ${room.luminosity === o ? 'selected' : ''}>${o}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label>Observations</label>
                <input type="text" data-room="${idx}" data-rf="notes" value="${escapeHtml(room.notes)}" placeholder="Sol, prises, placards...">
              </div>
            </div>
          </div>
        `;
      })
      .join('')}
  `;
}

function renderQuestionsTab(house) {
  const categories = [...new Set((house.questions || []).map((q) => q.category))];
  return `
    <div class="card">
      <h3 class="card-title">Ajouter une question personnalisée</h3>
      <div class="form-grid">
        <div class="form-group">
          <label for="custom-q-cat">Catégorie</label>
          <select id="custom-q-cat">
            <option value="Vente">Vente</option>
            <option value="Travaux">Travaux</option>
            <option value="Technique">Technique</option>
            <option value="Charges">Charges</option>
            <option value="Autre">Autre</option>
          </select>
        </div>
        <div class="form-group" style="grid-column: span 2;">
          <label for="custom-q-text">Question</label>
          <input id="custom-q-text" type="text" placeholder="Ex : Y a-t-il un droit de passage ?">
        </div>
      </div>
      <div style="margin-top:10px;">
        <button id="btn-add-question" class="btn btn-primary btn-sm" type="button">+ Ajouter la question</button>
      </div>
    </div>

    ${categories
      .map((cat) => {
        const qs = house.questions
          .map((q, idx) => ({ ...q, idx }))
          .filter((q) => q.category === cat);
        return `
          <div class="card">
            <h3 class="card-title">${escapeHtml(cat)}</h3>
            ${qs
              .map(
                (q) => `
                <div class="question-row">
                  <div class="question-top">
                    <span class="question-label">${escapeHtml(q.question)}</span>
                    <button type="button" class="chip ${q.status === 'obtenu' ? 'active' : ''}" data-q-toggle="${q.idx}">
                      ${q.status === 'obtenu' ? '✅ Obtenu' : '⏳ À vérifier'}
                    </button>
                  </div>
                  <input type="text" data-q-ans="${q.idx}" value="${escapeHtml(q.answer)}" placeholder="Réponse..." style="width:100%;min-height:40px;padding:8px 12px;border:1px solid var(--border-strong);border-radius:8px;">
                </div>
              `
              )
              .join('')}
          </div>
        `;
      })
      .join('')}
  `;
}

function renderNotesTab(house) {
  return `
    <div class="card">
      <h3 class="card-title">Notes clavier</h3>
      <div class="form-group">
        <textarea id="notes-text-area" rows="6" placeholder="Vos notes libres, impressions, idées d'aménagement...">${escapeHtml(house.notesText)}</textarea>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>Annotations manuscrites & Croquis (tactile / stylet)</span>
      </div>
      <div class="canvas-toolbar">
        <button type="button" class="btn btn-secondary btn-sm" data-tool="pen">✏️ Stylo</button>
        <button type="button" class="btn btn-outline btn-sm" data-tool="highlighter">🖍️ Surligneur</button>
        <button type="button" class="btn btn-outline btn-sm" data-tool="eraser">🧽 Gomme</button>
        <input type="color" id="canvas-color" value="#0f172a" title="Couleur" aria-label="Couleur du trait" style="height:36px;width:44px;border:none;background:none;cursor:pointer;">
        <select id="canvas-width" aria-label="Épaisseur" style="min-height:36px;border-radius:8px;border:1px solid var(--border-strong);padding:4px 8px;">
          <option value="2">Fin</option>
          <option value="3" selected>Moyen</option>
          <option value="6">Épais</option>
        </select>
        <button type="button" id="btn-canvas-undo" class="btn btn-outline btn-sm">↩️ Annuler</button>
        <button type="button" id="btn-canvas-clear" class="btn btn-danger btn-sm">🗑️ Effacer</button>
      </div>
      <div class="canvas-wrap">
        <canvas id="sketch-canvas"></canvas>
      </div>
    </div>
  `;
}

function initCanvasController(house) {
  const canvas = $('#sketch-canvas');
  if (!canvas) return;
  state.canvasController = new CanvasNotesController(canvas, house.sketchDataUrl, (dataUrl) => {
    house.sketchDataUrl = dataUrl;
    scheduleSave(house);
  });
}

function renderPhotosTab(house) {
  return `
    <div class="card">
      <h3 class="card-title">Ajouter des photos</h3>
      <div class="form-grid" style="align-items:end;">
        <div class="form-group">
          <label for="photo-room-select">Pièce / Zone associée</label>
          <select id="photo-room-select">
            ${[...ROOM_PRESETS, 'Extérieur / Façade', 'Jardin', 'Technique / Compteur', 'Autre'].map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="btn btn-primary" style="cursor:pointer;">
            📷 Prendre / Choisir photo(s)
            <input type="file" id="photo-file-input" accept="image/*" multiple class="sr-only">
          </label>
        </div>
      </div>
    </div>

    <div class="photos-grid">
      ${(house.photos || []).length === 0
        ? '<p class="muted">Aucune photo ajoutée pour le moment.</p>'
        : house.photos
            .map(
              (p, idx) => `
            <div class="photo-card">
              <img class="photo-thumb" src="${p.dataUrl}" alt="${escapeHtml(p.room)}" data-lightbox="${idx}">
              <div class="photo-body">
                <select data-photo-room="${idx}" style="min-height:36px;border-radius:8px;border:1px solid var(--border);padding:4px 8px;font-weight:600;">
                  ${[...ROOM_PRESETS, 'Extérieur / Façade', 'Jardin', 'Technique / Compteur', 'Autre'].map((r) => `<option value="${escapeHtml(r)}" ${p.room === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}
                </select>
                <input type="text" data-photo-comment="${idx}" value="${escapeHtml(p.comment)}" placeholder="Commentaire..." style="min-height:36px;border-radius:8px;border:1px solid var(--border);padding:6px 8px;font-size:0.86rem;">
                <button type="button" class="btn btn-danger btn-sm" data-del-photo="${idx}">Supprimer</button>
              </div>
            </div>
          `
            )
            .join('')}
    </div>
  `;
}

function renderEvalTab(house) {
  const stats = getEvaluationStats(house);
  return `
    <div class="eval-layout">
      <div class="card">
        <h3 class="card-title">Notation du bien (1 à 10)</h3>
        ${EVALUATION_CRITERIA.map((c) => {
          const val = Number(house.evaluation?.[c.id] ?? 5);
          return `
            <div class="eval-row">
              <div class="eval-row-top">
                <label for="eval_${c.id}">${escapeHtml(c.label)}</label>
                <span class="eval-score-val" id="eval_val_${c.id}">${val}/10</span>
              </div>
              <input id="eval_${c.id}" class="eval-slider" type="range" min="1" max="10" step="1" data-eval="${c.id}" value="${val}">
            </div>
          `;
        }).join('')}
      </div>

      <div class="card radar-box">
        <h3 class="card-title" style="width:100%;">Score global & Radar</h3>
        <div class="score-hero" id="eval-avg-display">${stats.average} / 10</div>
        <p class="muted" id="eval-score-display">Score global : ${stats.score100} / 100</p>
        <div id="radar-container" style="margin-top:12px;">
          ${renderRadarSvg(house.evaluation, 300)}
        </div>
      </div>
    </div>
  `;
}

function renderDecisionTab(house) {
  const aid = buildDecisionAid(house);
  return `
    <div class="card">
      <h3 class="card-title">Verdict personnel</h3>
      <div class="verdict-selector">
        ${VERDICTS.map(
          (v) => `
          <button type="button" class="verdict-btn ${house.verdict === v.id ? 'selected' : ''}" data-verdict="${v.id}">
            ${v.emoji} ${escapeHtml(v.label)}
          </button>
        `
        ).join('')}
      </div>
    </div>

    <div class="decision-grid">
      <div class="card">
        <h3 class="card-title" style="color:var(--success);">✅ Points forts (${aid.strengths.length})</h3>
        <ul class="decision-list">
          ${aid.strengths.map((s) => `<li>${escapeHtml(s)}</li>`).join('') || '<li class="muted">Complétez la checklist ou les notes pour générer les points forts.</li>'}
        </ul>
      </div>

      <div class="card">
        <h3 class="card-title" style="color:var(--danger);">⚠️ Points faibles (${aid.weaknesses.length})</h3>
        <ul class="decision-list">
          ${aid.weaknesses.map((w) => `<li>${escapeHtml(w)}</li>`).join('') || '<li class="muted">Aucun point faible détecté.</li>'}
        </ul>
      </div>

      <div class="card">
        <h3 class="card-title" style="color:var(--warning);">❓ Restant à vérifier (${aid.toVerify.length})</h3>
        <ul class="decision-list">
          ${aid.toVerify.map((v) => `<li>${escapeHtml(v)}</li>`).join('') || '<li class="muted">Tout est vérifié !</li>'}
        </ul>
      </div>
    </div>
  `;
}

/* ==========================================================================
   Gestion des Modals (Import Notion, Export, Lightbox)
   ========================================================================== */

function openModal(id) {
  $(`#${id}`).classList.remove('hidden');
}

function closeModal(id) {
  $(`#${id}`).classList.add('hidden');
}

function showImportPreview(parsed) {
  state.pendingImport = parsed;
  const g = parsed.general || {};
  const entries = Object.entries(g).filter(([, v]) => String(v || '').trim() !== '');
  const grid = $('#import-preview-grid');
  grid.innerHTML = entries
    .map(([k, v]) => `<div><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</div>`)
    .join('');
  $('#import-preview').classList.remove('hidden');
  $('#btn-confirm-import').disabled = false;
}

/* ==========================================================================
   Événements globaux
   ========================================================================== */

function bindEvents() {
  // Retour accueil
  $('#btn-back-list').addEventListener('click', async () => {
    await flushPendingSaves();
    setView('dashboard');
  });
  $('#brand-home').addEventListener('click', async () => {
    await flushPendingSaves();
    setView('dashboard');
  });

  // Recherche & Filtres
  $('#search-houses').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderDashboard();
  });

  document.querySelectorAll('.filter-bar .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.filter-bar .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.filter = chip.dataset.filter;
      renderDashboard();
    });
  });

  // Nouvelle visite : enregistrée localement immédiatement, synchronisée dès la 1re modification
  const createNew = async () => {
    const house = createEmptyHouse();
    if (!state.houses.some((x) => x.id === house.id)) {
      state.houses.unshift(house);
    }
    setView('house', house.id);
    switchTab('express');
    showToast('Nouvelle fiche créée (sera synchronisée dès votre 1re saisie)');
    await saveHouse(house);
  };
  $('#btn-new-house').addEventListener('click', createNew);
  $('#btn-empty-new').addEventListener('click', createNew);

  // Comparateur
  $('#btn-compare-view').addEventListener('click', () => setView('compare'));
  $('#btn-compare-back').addEventListener('click', () => setView('dashboard'));
  $('#btn-compare-excel').addEventListener('click', () => {
    const active = state.houses.filter((h) => !h.archived);
    exportHousesToExcel(active, 'VisiteMaison_Comparatif.xlsx');
    showToast('Export Excel généré');
  });
  $('#btn-export-all-excel').addEventListener('click', () => {
    if (state.houses.length === 0) return showToast('Aucune maison à exporter');
    exportHousesToExcel(state.houses, 'VisiteMaison_Toutes.xlsx');
    showToast('Export Excel généré');
  });

  // Actions sur les cartes maison
  $('#houses-grid').addEventListener('click', async (e) => {
    const openId = e.target.closest('[data-open]')?.dataset.open;
    if (openId) {
      setView('house', openId);
      switchTab(state.currentTab);
      return;
    }

    const dupId = e.target.closest('[data-dup]')?.dataset.dup;
    if (dupId) {
      const src = state.houses.find((h) => h.id === dupId);
      if (!src) return;
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = `house_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      copy.general.nom = `${src.general.nom} (Copie)`;
      copy.createdAt = new Date().toISOString();
      if (!state.houses.some((x) => x.id === copy.id)) {
        state.houses.unshift(copy);
      }
      renderDashboard();
      showToast('Visite dupliquée');
      await persistAndSync(copy);
      return;
    }

    const archId = e.target.closest('[data-archive]')?.dataset.archive;
    if (archId) {
      const h = state.houses.find((x) => x.id === archId);
      if (!h) return;
      h.archived = !h.archived;
      await persistAndSync(h);
      renderDashboard();
      showToast(h.archived ? 'Visite archivée' : 'Visite restaurée');
      return;
    }

    const delId = e.target.closest('[data-del]')?.dataset.del;
    if (delId) {
      if (!confirm('Supprimer définitivement cette fiche maison ?')) return;
      await deleteHouse(delId);
      deleteHouseFromCloud(delId).catch(() => {});
      state.houses = state.houses.filter((x) => x.id !== delId);
      renderDashboard();
      showToast('Visite supprimée');
    }
  });

  // Ouvrir depuis comparateur
  $('#compare-container').addEventListener('click', (e) => {
    const id = e.target.closest('[data-open-from-compare]')?.dataset.openFromCompare;
    if (id) {
      e.preventDefault();
      setView('house', id);
      switchTab('infos');
    }
  });

  // Onglets fiche maison & barre mobile
  document.querySelectorAll('.nav-pill').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('.quick-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.quick));
  });
  $('#btn-toggle-express').addEventListener('click', () => {
    switchTab(state.currentTab === 'express' ? 'infos' : 'express');
  });

  // Délégation d'événements dans #tab-content
  const tabContent = $('#tab-content');

  tabContent.addEventListener('input', (e) => {
    const house = getCurrentHouse();
    if (!house) return;
    const t = e.target;

    // Champs généraux
    if (t.dataset.g) {
      house.general[t.dataset.g] = t.value;
      if (t.dataset.g === 'prixAffiche' && t.value) {
        const p = parseFloat(t.value);
        if (!Number.isNaN(p) && !house.general.prixAvecNotaire) {
          house.general.prixAvecNotaire = String(Math.round(p * 1.08));
        }
      }
      if (t.dataset.g === 'nom') $('#header-title').textContent = t.value || 'Fiche Maison';
      scheduleSave(house);
      return;
    }

    // Notes checklist
    if (t.dataset.checkNote) {
      if (!house.checklist[t.dataset.checkNote]) house.checklist[t.dataset.checkNote] = { status: '', note: '' };
      house.checklist[t.dataset.checkNote].note = t.value;
      scheduleSave(house);
      return;
    }

    // Pièces
    if (t.dataset.room !== undefined && t.dataset.rf) {
      const idx = Number(t.dataset.room);
      const room = house.rooms[idx];
      if (!room) return;
      room[t.dataset.rf] = t.value;
      const surfEl = $(`#room-surf-${idx}`);
      if (surfEl) surfEl.textContent = `${getRoomSurface(room)} m²`;
      scheduleSave(house);
      return;
    }

    // Réponses questions
    if (t.dataset.qAns !== undefined) {
      const idx = Number(t.dataset.qAns);
      if (house.questions[idx]) {
        house.questions[idx].answer = t.value;
        if (t.value.trim()) house.questions[idx].status = 'obtenu';
        scheduleSave(house);
      }
      return;
    }

    // Notes texte (Express ou Onglet Notes)
    if (t.id === 'express-note' || t.id === 'notes-text-area') {
      house.notesText = t.value;
      scheduleSave(house);
      return;
    }

    // Commentaires photo
    if (t.dataset.photoComment !== undefined) {
      const idx = Number(t.dataset.photoComment);
      if (house.photos[idx]) {
        house.photos[idx].comment = t.value;
        scheduleSave(house);
      }
      return;
    }

    // Sliders d'évaluation
    if (t.dataset.eval) {
      const val = Number(t.value);
      house.evaluation[t.dataset.eval] = val;
      const lbl = $(`#eval_val_${t.dataset.eval}`);
      if (lbl) lbl.textContent = `${val}/10`;
      const stats = getEvaluationStats(house);
      const avgEl = $('#eval-avg-display');
      const scEl = $('#eval-score-display');
      const radEl = $('#radar-container');
      if (avgEl) avgEl.textContent = `${stats.average} / 10`;
      if (scEl) scEl.textContent = `Score global : ${stats.score100} / 100`;
      if (radEl) radEl.innerHTML = renderRadarSvg(house.evaluation, 300);
      scheduleSave(house);
    }
  });

  tabContent.addEventListener('change', async (e) => {
    const house = getCurrentHouse();
    if (!house) return;
    const t = e.target;

    if (t.id === 'express-verdict') {
      house.verdict = t.value;
      scheduleSave(house);
      return;
    }

    if (t.dataset.photoRoom !== undefined) {
      const idx = Number(t.dataset.photoRoom);
      if (house.photos[idx]) {
        house.photos[idx].room = t.value;
        scheduleSave(house);
      }
      return;
    }

    // Ajout photos (Express ou onglet Photos)
    if (t.id === 'photo-file-input' || t.id === 'express-photo-input') {
      const files = Array.from(t.files || []);
      if (files.length === 0) return;
      const room = $('#photo-room-select')?.value || 'Visite Express';
      showToast('Compression des photos...');
      for (const f of files) {
        try {
          const dataUrl = await compressImageFile(f);
          house.photos.push({
            id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            room,
            comment: '',
            dataUrl,
            createdAt: new Date().toISOString()
          });
        } catch {
          showToast(`Erreur sur ${f.name}`);
        }
      }
      await persistAndSync(house);
      if (state.currentTab === 'photos') renderHouseTab();
      showToast(`${files.length} photo(s) ajoutée(s)`);
      t.value = '';
    }
  });

  tabContent.addEventListener('click', (e) => {
    const house = getCurrentHouse();
    if (!house) return;

    // Boutons tri-état checklist
    const checkBtn = e.target.closest('[data-check]');
    if (checkBtn) {
      const id = checkBtn.dataset.check;
      const val = checkBtn.dataset.val;
      if (!house.checklist[id]) house.checklist[id] = { status: '', note: '' };
      house.checklist[id].status = house.checklist[id].status === val ? '' : val;
      scheduleSave(house);
      renderHouseTab();
      return;
    }

    // Ajouter / supprimer pièce
    if (e.target.id === 'btn-add-room') {
      const preset = $('#new-room-preset')?.value || 'Autre pièce';
      house.rooms.push({
        id: `room_${Date.now()}`,
        name: preset,
        length: '',
        width: '',
        height: '2.50',
        condition: 'Bon état',
        luminosity: 'Bonne',
        notes: ''
      });
      scheduleSave(house);
      renderHouseTab();
      return;
    }

    const delRoomIdx = e.target.closest('[data-del-room]')?.dataset.delRoom;
    if (delRoomIdx !== undefined) {
      house.rooms.splice(Number(delRoomIdx), 1);
      scheduleSave(house);
      renderHouseTab();
      return;
    }

    // Questions
    if (e.target.id === 'btn-add-question') {
      const cat = $('#custom-q-cat').value;
      const text = $('#custom-q-text').value.trim();
      if (!text) return;
      house.questions.push({
        id: `q_custom_${Date.now()}`,
        category: cat,
        question: text,
        answer: '',
        status: 'a_verifier'
      });
      scheduleSave(house);
      renderHouseTab();
      return;
    }

    const qToggleIdx = e.target.closest('[data-q-toggle]')?.dataset.qToggle;
    if (qToggleIdx !== undefined) {
      const q = house.questions[Number(qToggleIdx)];
      if (q) {
        q.status = q.status === 'obtenu' ? 'a_verifier' : 'obtenu';
        scheduleSave(house);
        renderHouseTab();
      }
      return;
    }

    // Outils Canvas
    const toolBtn = e.target.closest('[data-tool]');
    if (toolBtn && state.canvasController) {
      state.canvasController.setTool(toolBtn.dataset.tool);
      document.querySelectorAll('[data-tool]').forEach((b) => {
        b.classList.toggle('btn-secondary', b === toolBtn);
        b.classList.toggle('btn-outline', b !== toolBtn);
      });
      return;
    }
    if (e.target.id === 'btn-canvas-undo' && state.canvasController) {
      state.canvasController.undo();
      return;
    }
    if (e.target.id === 'btn-canvas-clear' && state.canvasController) {
      if (confirm('Effacer tout le croquis ?')) state.canvasController.clear();
      return;
    }

    // Lightbox & suppression photo
    const lbIdx = e.target.closest('[data-lightbox]')?.dataset.lightbox;
    if (lbIdx !== undefined) {
      const p = house.photos[Number(lbIdx)];
      if (p) {
        $('#lightbox-img').src = p.dataUrl;
        $('#lightbox-caption').textContent = `${p.room}${p.comment ? ` — ${p.comment}` : ''}`;
        openModal('modal-lightbox');
      }
      return;
    }

    const delPhotoIdx = e.target.closest('[data-del-photo]')?.dataset.delPhoto;
    if (delPhotoIdx !== undefined) {
      house.photos.splice(Number(delPhotoIdx), 1);
      scheduleSave(house);
      renderHouseTab();
      return;
    }

    // Verdict
    const verdictBtn = e.target.closest('[data-verdict]');
    if (verdictBtn) {
      house.verdict = verdictBtn.dataset.verdict;
      scheduleSave(house);
      renderHouseTab();
    }
  });

  // Couleur & épaisseur canvas
  tabContent.addEventListener('change', (e) => {
    if (!state.canvasController) return;
    if (e.target.id === 'canvas-color') state.canvasController.setColor(e.target.value);
    if (e.target.id === 'canvas-width') state.canvasController.setLineWidth(e.target.value);
  });

  // Modals fermeture
  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => closeModal(el.dataset.closeModal));
  });

  // Modal Import Notion
  const openImport = () => {
    state.pendingImport = null;
    $('#import-raw-text').value = '';
    $('#import-preview').classList.add('hidden');
    $('#btn-confirm-import').disabled = true;
    openModal('modal-import');
  };
  $('#btn-import-notion').addEventListener('click', openImport);
  $('#btn-empty-import').addEventListener('click', openImport);

  const dropzone = $('#import-dropzone');
  const fileInput = $('#import-file-input');
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      const res = await readNotionFile(file);
      $('#import-raw-text').value = res.rawText;
      showImportPreview(res.parsed);
    }
  });
  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      const res = await readNotionFile(file);
      $('#import-raw-text').value = res.rawText;
      showImportPreview(res.parsed);
    }
    fileInput.value = '';
  });

  $('#btn-parse-notion').addEventListener('click', () => {
    const txt = $('#import-raw-text').value.trim();
    if (!txt) return showToast('Collez du texte ou importez un fichier');
    showImportPreview(parseNotionText(txt));
  });

  $('#btn-confirm-import').addEventListener('click', async () => {
    if (!state.pendingImport) return;
    const house = createEmptyHouse({
      general: state.pendingImport.general,
      notesText: state.pendingImport.notesText || ''
    });
    if (!state.houses.some((x) => x.id === house.id)) {
      state.houses.unshift(house);
    }
    closeModal('modal-import');
    setView('house', house.id);
    switchTab('infos');
    showToast('Fiche importée depuis Notion !');
    await persistAndSync(house);
  });

  // Modal Export
  $('#btn-export-menu').addEventListener('click', () => openModal('modal-export'));
  $('#btn-do-pdf').addEventListener('click', () => {
    closeModal('modal-export');
    const h = getCurrentHouse();
    if (h) exportHouseToPdf(h);
  });
  $('#btn-do-excel-one').addEventListener('click', () => {
    closeModal('modal-export');
    const h = getCurrentHouse();
    if (h) {
      const safeName = (h.general?.nom || 'Maison').replace(/[^a-z0-9_-]/gi, '_');
      exportHousesToExcel([h], `${safeName}.xlsx`);
      showToast('Excel téléchargé');
    }
  });
  $('#btn-do-excel-all').addEventListener('click', () => {
    closeModal('modal-export');
    exportHousesToExcel(state.houses, 'VisiteMaison_Toutes.xlsx');
    showToast('Excel global téléchargé');
  });

function updateAuthUi(user) {
  const signedOut = $('#auth-signed-out');
  const signedIn = $('#auth-signed-in');
  const emailEl = $('#auth-user-email');
  if (!signedOut || !signedIn || !emailEl) return;

  if (user && !user.isAnonymous) {
    signedOut.classList.add('hidden');
    signedIn.classList.remove('hidden');
    emailEl.textContent = `✅ ${user.email || 'Compte Google connecté'}`;
  } else {
    signedOut.classList.remove('hidden');
    signedIn.classList.add('hidden');
    emailEl.textContent = '';
  }
}

  // Modal Synchronisation Firebase & Sauvegarde locale
  $('#btn-sync-modal').addEventListener('click', () => {
    const s = getSyncSettings();
    $('#sync-enabled').checked = !!s.enabled;
    $('#sync-workspace-id').value = s.workspaceId || 'notre-maison';
    $('#sync-user-name').value = s.userName || '';
    updateAuthUi(getCurrentUser());
    openModal('modal-sync');
  });

  $('#btn-google-signin').addEventListener('click', async () => {
    try {
      updateSyncUi('syncing', 'Connexion Google en cours...');
      const user = await signInWithGoogle();
      if (user) {
        updateAuthUi(user);
        showToast(`Connecté : ${user.email}`);
        startRealtimeSync();
      }
    } catch (err) {
      updateSyncUi('error', err?.message || 'Connexion Google annulée ou refusée');
      showToast('Échec de la connexion Google');
    }
  });

  $('#btn-google-signout').addEventListener('click', async () => {
    await signOutGoogle();
    updateAuthUi(null);
    updateSyncUi('offline', 'Déconnecté (sauvegarde locale active)');
    showToast('Déconnecté de Google');
  });

  $('#btn-sync-save').addEventListener('click', () => {
    const next = saveSyncSettings({
      enabled: $('#sync-enabled').checked,
      workspaceId: $('#sync-workspace-id').value.trim() || 'notre-maison',
      userName: $('#sync-user-name').value.trim()
    });
    $('#sync-workspace-id').value = next.workspaceId;
    startRealtimeSync();
    showToast(next.enabled ? `Connecté à l'espace "${next.workspaceId}"` : 'Mode local uniquement');
  });

  $('#btn-sync-pull-all').addEventListener('click', async () => {
    updateSyncUi('syncing', 'Récupération depuis Firebase...');
    try {
      const remoteHouses = await pullAllHousesFromCloud();
      if (!remoteHouses) {
        updateSyncUi('offline', 'Hors-ligne ou synchro désactivée');
        return;
      }
      await mergeRemoteHouses(remoteHouses, []);
      updateSyncUi('online', `Synchro active (${getSyncSettings().workspaceId}) • ${remoteHouses.length} fiche(s)`);
      showToast(`${remoteHouses.length} fiche(s) récupérée(s) depuis le Cloud`);
    } catch (err) {
      updateSyncUi('error', err?.message || 'Erreur de lecture Firebase');
      showToast('Erreur de récupération Firebase');
    }
  });

  $('#btn-sync-push-all').addEventListener('click', async () => {
    if (state.houses.length === 0) return showToast('Aucune fiche locale à envoyer');
    updateSyncUi('syncing', 'Envoi des fiches locales vers Firebase...');
    try {
      // Actualiser updatedAt sur l'envoi forcé pour garantir que la version locale écrase une donnée partielle distante
      const now = new Date().toISOString();
      for (const h of state.houses) {
        h.updatedAt = now;
        await saveHouse(h);
      }
      const count = await pushAllLocalHouses(state.houses);
      state.dirtyHouseIds.clear();
      updateSyncUi('online', `${count} fiche(s) synchronisée(s)`);
      showToast(`${count} fiche(s) envoyée(s) vers le Cloud !`);
    } catch (err) {
      updateSyncUi('error', err?.message || 'Erreur lors de l’envoi');
      showToast('Erreur d’envoi vers Firebase');
    }
  });

  // Sauvegarde locale JSON (Export / Import)
  $('#btn-backup-export').addEventListener('click', () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'VisiteMaison',
      houses: state.houses
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `VisiteMaison_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('Sauvegarde JSON téléchargée');
  });

  $('#btn-backup-import').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const imported = Array.isArray(parsed) ? parsed : parsed.houses || [];
      let count = 0;
      for (const h of imported) {
        if (!h.id) continue;
        await persistAndSync(h);
        const idx = state.houses.findIndex((x) => x.id === h.id);
        if (idx >= 0) state.houses[idx] = h;
        else state.houses.push(h);
        count++;
      }
      state.houses.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
      renderDashboard();
      showToast(`${count} fiche(s) restaurée(s) !`);
    } catch {
      showToast('Fichier JSON invalide');
    }
    e.target.value = '';
  });

  // Statut hors-ligne
  const updateOnline = () => {
    $('#offline-badge').classList.toggle('hidden', navigator.onLine);
    if (navigator.onLine) startRealtimeSync();
    else updateSyncUi('offline', 'Hors-ligne (sauvegarde locale IndexedDB active)');
  };
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  onAuthChange((user) => {
    updateAuthUi(user);
    if (user && !user.isAnonymous && navigator.onLine) {
      startRealtimeSync();
    }
  });
  updateOnline();
}

/* ==========================================================================
   Synchronisation temps réel Firebase -> État local + Sauvegarde IndexedDB
   ========================================================================== */

let mergeQueue = Promise.resolve();

function mergeRemoteHouses(remoteHouses, deletedIds = []) {
  mergeQueue = mergeQueue
    .then(() => mergeRemoteHousesInternal(remoteHouses, deletedIds))
    .catch((err) => console.warn('[Sync] Erreur fusion :', err?.message || err));
  return mergeQueue;
}

async function mergeRemoteHousesInternal(remoteHouses, deletedIds = []) {
  let changed = false;

  // Suppressions distantes
  for (const id of deletedIds) {
    const exists = state.houses.some((h) => h.id === id);
    if (exists) {
      state.houses = state.houses.filter((h) => h.id !== id);
      await deleteHouse(id);
      changed = true;
    }
  }

  // Ajouts & mises à jour distantes (fusion par horodatage updatedAt, sans jamais dupliquer un ID
  // ni écraser une fiche en cours de saisie ou d'envoi local)
  for (const remote of remoteHouses) {
    if (state.dirtyHouseIds.has(remote.id) || state.syncingHouseIds.has(remote.id)) {
      continue;
    }
    const localIdx = state.houses.findIndex((h) => h.id === remote.id);
    const local = localIdx >= 0 ? state.houses[localIdx] : null;
    const remoteTime = new Date(remote.updatedAt || 0).getTime();
    const localTime = local ? new Date(local.updatedAt || 0).getTime() : -1;

    if (!local || remoteTime > localTime) {
      let mergedPhotos = local?.photos || [];
      if ((remote.photoCount || 0) !== mergedPhotos.length || !local) {
        const cloudPhotos = await fetchHousePhotosFromCloud(remote.id).catch(() => null);
        if (cloudPhotos) mergedPhotos = cloudPhotos;
      }
      // Vérifier une seconde fois après await que l'utilisateur n'a pas commencé à modifier cette fiche
      if (state.dirtyHouseIds.has(remote.id) || state.syncingHouseIds.has(remote.id)) {
        continue;
      }
      const merged = { ...remote, photos: mergedPhotos };
      // Re-calculer l'index après l'await pour éviter toute insertion en doublon
      const curIdx = state.houses.findIndex((h) => h.id === remote.id);
      if (curIdx >= 0) state.houses[curIdx] = merged;
      else state.houses.push(merged);
      await saveHouse(merged); // Sauvegarde locale de secours systématique
      changed = true;
    }
  }

  // Déduplication de sécurité par ID (conserve la version la plus récente)
  const dedup = new Map();
  for (const h of state.houses) {
    const prev = dedup.get(h.id);
    if (!prev || new Date(h.updatedAt || 0) >= new Date(prev.updatedAt || 0)) {
      dedup.set(h.id, h);
    }
  }
  if (dedup.size !== state.houses.length) {
    state.houses = Array.from(dedup.values());
    changed = true;
  }

  if (changed) {
    state.houses.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
    if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'compare') renderCompareView();
    else if (state.view === 'house' && !isTyping) renderHouseTab();
  }
}

function startRealtimeSync() {
  startCloudListener(
    async ({ houses: remoteHouses, deletedIds }) => {
      await mergeRemoteHouses(remoteHouses, deletedIds);
    },
    updateSyncUi
  );
}

/* ==========================================================================
   Initialisation & Service Worker
   ========================================================================== */

async function init() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  state.houses = await getAllHouses();
  bindEvents();
  setView('dashboard');
}

init();
