/**
 * defaults.js
 * Modèles de données par défaut pour une fiche Maison :
 * - Informations générales + champs Notion
 * - Checklist de visite par catégories (et 20 critères Mode Express)
 * - Pièces prédéfinies
 * - Questions à poser
 * - Critères d'évaluation & Verdicts
 */

export const CHECKLIST_TEMPLATE = [
  {
    id: 'env',
    title: 'Environnement',
    items: [
      { id: 'env_calme', label: 'Quartier calme', express: true },
      { id: 'env_voisinage', label: 'Voisinage agréable', express: false },
      { id: 'env_bruit', label: 'Absence de nuisances sonores', express: true },
      { id: 'env_visavis', label: 'Pas de vis-à-vis important', express: true },
      { id: 'env_route', label: 'Pas de route passante gênante', express: false },
      { id: 'env_eclairage', label: 'Éclairage public satisfaisant', express: false },
      { id: 'env_securite', label: 'Sécurité ressentie', express: true }
    ]
  },
  {
    id: 'ext',
    title: 'Extérieur',
    items: [
      { id: 'ext_toiture', label: 'État toiture', express: true },
      { id: 'ext_facade', label: 'État façade', express: true },
      { id: 'ext_clotures', label: 'État clôtures', express: false },
      { id: 'ext_terrasse', label: 'État terrasse', express: false },
      { id: 'ext_portail', label: 'État portail', express: false },
      { id: 'ext_jardin', label: 'État jardin', express: true },
      { id: 'ext_orientation', label: 'Orientation du jardin satisfaisante', express: true },
      { id: 'ext_stationnement', label: 'Stationnement suffisant', express: true },
      { id: 'ext_abris', label: "Présence d'abris ou dépendances", express: false }
    ]
  },
  {
    id: 'struct',
    title: 'Structure',
    items: [
      { id: 'struct_fissures', label: 'Absence de fissures visibles', express: true },
      { id: 'struct_humidite', label: "Absence de traces d'humidité", express: true },
      { id: 'struct_odeurs', label: "Absence d'odeurs suspectes", express: true },
      { id: 'struct_affaissements', label: "Absence d'affaissements", express: false },
      { id: 'struct_charpente', label: 'État charpente', express: false },
      { id: 'struct_isolation', label: 'Qualité isolation visible', express: true }
    ]
  },
  {
    id: 'tech',
    title: 'Techniques',
    items: [
      { id: 'tech_elec', label: 'Tableau électrique récent', express: true },
      { id: 'tech_vitrage', label: 'Fenêtres double vitrage', express: true },
      { id: 'tech_fibre', label: 'Connexion fibre disponible', express: false },
      { id: 'tech_chauffage', label: 'Chauffage en bon état', express: true },
      { id: 'tech_ventilation', label: 'Ventilation efficace (VMC)', express: false },
      { id: 'tech_eau', label: 'Réseau eau correct (pression/évacuation)', express: false }
    ]
  },
  {
    id: 'vie',
    title: 'Vie quotidienne',
    items: [
      { id: 'vie_luminosite', label: 'Luminosité satisfaisante', express: true },
      { id: 'vie_circulation', label: 'Circulation fluide', express: false },
      { id: 'vie_rangements', label: 'Rangements suffisants', express: true },
      { id: 'vie_cuisine', label: 'Taille cuisine adaptée', express: false },
      { id: 'vie_sejour', label: 'Taille séjour adaptée', express: true },
      { id: 'vie_intimite', label: 'Intimité des chambres', express: false },
      { id: 'vie_teletravail', label: 'Télétravail possible', express: true }
    ]
  }
];

export const ROOM_PRESETS = [
  'Séjour',
  'Cuisine',
  'Chambre 1',
  'Chambre 2',
  'Chambre 3',
  'Chambre 4',
  'Chambre 5',
  'Chambre 6',
  'Bureau',
  'Salle de bain',
  "Salle d'eau",
  'Garage',
  'Cellier',
  'Buanderie'
];

export const DEFAULT_ROOM_NAMES = [
  'Séjour',
  'Cuisine',
  'Chambre 1',
  'Chambre 2',
  'Chambre 3',
  'Salle de bain',
  'Garage'
];

export const QUESTIONS_TEMPLATE = [
  { id: 'q_vente_pourquoi', category: 'Vente', question: 'Pourquoi vendez-vous ?' },
  { id: 'q_vente_depuis', category: 'Vente', question: 'Depuis quand le bien est-il en vente ?' },
  { id: 'q_vente_offres', category: 'Vente', question: 'Y a-t-il eu des offres précédentes ?' },
  { id: 'q_trav_realises', category: 'Travaux', question: 'Travaux réalisés ?' },
  { id: 'q_trav_factures', category: 'Travaux', question: 'Factures disponibles ?' },
  { id: 'q_trav_prevoir', category: 'Travaux', question: 'Travaux à prévoir ?' },
  { id: 'q_tech_chaudiere', category: 'Technique', question: 'Date chaudière / PAC ?' },
  { id: 'q_tech_toiture', category: 'Technique', question: 'Date toiture ?' },
  { id: 'q_tech_assainissement', category: 'Technique', question: 'Date assainissement ?' },
  { id: 'q_tech_fenetres', category: 'Technique', question: 'Date fenêtres ?' },
  { id: 'q_charges_tf', category: 'Charges', question: 'Montant taxe foncière ?' },
  { id: 'q_charges_energie', category: 'Charges', question: 'Coût énergie annuel ?' },
  { id: 'q_charges_conso', category: 'Charges', question: 'Consommation réelle ?' }
];

export const EVALUATION_CRITERIA = [
  { id: 'emplacement', label: 'Emplacement' },
  { id: 'exterieur', label: 'Extérieur' },
  { id: 'potentiel', label: 'Potentiel' },
  { id: 'etat_general', label: 'État général' },
  { id: 'confort', label: 'Confort quotidien' },
  { id: 'luminosite', label: 'Luminosité' },
  { id: 'jardin', label: 'Jardin' },
  { id: 'rapport_qp', label: 'Rapport qualité/prix' }
];

export const VERDICTS = [
  { id: 'non_defini', label: 'Non défini', emoji: '⏳' },
  { id: 'coup_de_coeur', label: 'Coup de cœur', emoji: '❤️' },
  { id: 'interessant', label: 'Intéressant', emoji: '👍' },
  { id: 'a_revoir', label: 'À revoir', emoji: '🔄' },
  { id: 'a_ecarter', label: 'À écarter', emoji: '❌' }
];

/**
 * Crée une nouvelle fiche Maison vierge avec toutes les structures initialisées.
 * @param {Partial<Object>} overrides - Données préremplies (ex: depuis Notion)
 * @returns {Object} Fiche Maison complète
 */
export function createEmptyHouse(overrides = {}) {
  const now = new Date().toISOString();
  const id = overrides.id || `house_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const checklist = {};
  for (const cat of CHECKLIST_TEMPLATE) {
    for (const item of cat.items) {
      checklist[item.id] = { status: '', note: '' }; // status: '' | 'ok' | 'warn' | 'ko'
    }
  }

  const evaluation = {};
  for (const crit of EVALUATION_CRITERIA) {
    evaluation[crit.id] = 5;
  }

  const base = {
    id,
    createdAt: now,
    updatedAt: now,
    archived: false,
    verdict: 'non_defini',
    general: {
      nom: 'Nouvelle maison',
      adresse: '',
      prixAffiche: '',
      prixAvecNotaire: '',
      prixNegociation: '',
      agenceVendeur: '',
      contactTel: '',
      contactEmail: '',
      urlAnnonce: '',
      etatNotion: '',
      dateContact: '',
      dateVisite: new Date().toISOString().slice(0, 10),
      anneeConstruction: '',
      surfaceHabitable: '',
      surfaceTerrain: '',
      nbChambres: '',
      nbSallesEau: '',
      nbWc: '',
      dpe: '',
      coutEnergetique: '',
      taxeFonciere: '',
      fibre: '',
      assainissement: '',
      chauffage: '',
      climatisation: '',
      cuisine: '',
      exterieurDesc: '',
      exposition: '',
      dureeTravail: '',
      dureeEcoles: '',
      dureeCommerces: '',
      lumineuxNotion: '',
      scoreNotion: '',
      notesNotion: ''
    },
    checklist,
    rooms: DEFAULT_ROOM_NAMES.map((name, idx) => ({
      id: `room_${idx}_${Date.now()}`,
      name,
      length: '',
      width: '',
      height: '2.50',
      condition: 'Bon état',
      luminosity: 'Bonne',
      notes: ''
    })),
    questions: QUESTIONS_TEMPLATE.map((q) => ({
      ...q,
      answer: '',
      status: 'a_verifier' // 'a_verifier' | 'obtenu'
    })),
    notesText: '',
    sketchDataUrl: '',
    photos: [], // { id, room, comment, dataUrl, createdAt }
    evaluation
  };

  return {
    ...base,
    ...overrides,
    general: { ...base.general, ...(overrides.general || {}) }
  };
}
