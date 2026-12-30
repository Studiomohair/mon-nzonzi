import { blogArticles } from './blog.js';
import { familyLoginPath, familySession } from './family.js';
import { languageSwitch, chosenLanguage, translateMail } from './i18n.js';
import { sendPush } from './push.js';
import { APP_NAV, mobileHidden } from './mobile.js';

// Adresse publique (liens canoniques, sitemap, données structurées).
const SITE_ORIGIN = 'https://mon-nzonzi.fr';
// Le site reste caché des moteurs de recherche jusqu'au lancement.
// Passer à true UNIQUEMENT avec l'accord de la propriétaire : cela retire le noindex
// des pages publiques et ouvre robots.txt (l'espace nzonzi reste toujours exclu).
const SEARCH_INDEXING = true;

// Seuls les profils validés par l'équipe (colonne published_json) sont publiés.
async function listedProfiles(env) {
  return publishedProfiles(env);
}
async function publishedProfiles(env) {
  if (!env?.DB) return [];
  try {
    const query = columns => env.DB.prepare(`SELECT ${columns} FROM nzozi_profiles WHERE published_json IS NOT NULL AND slug IS NOT NULL ORDER BY reviewed_at DESC LIMIT 500`).bind().all();
    // Sans la colonne published_photo (migration 0016 pas encore appliquée), l'annuaire reste affiché sans photos.
    const { results } = await query('slug, published_json, published_photo').catch(() => query('slug, published_json'));
    const ratings = await reviewStats(env);
    return results.map(row => ({ ...publicProfile(row.slug, JSON.parse(row.published_json), env.BUCKET ? row.published_photo : null), rating: ratings.get(row.slug) || null }));
  } catch {
    return [];
  }
}
// Note moyenne et nombre d'avis publiés, par fiche.
async function reviewStats(env) {
  try {
    const { results } = await env.DB.prepare("SELECT profile_slug, AVG(rating) AS average, COUNT(*) AS count FROM reviews WHERE status = 'approved' GROUP BY profile_slug").bind().all();
    return new Map(results.map(row => [row.profile_slug, { average: Number(row.average), count: Number(row.count) }]));
  } catch {
    return new Map();
  }
}
const splitList = (value, pattern) => String(value || '').split(pattern).map(item => item.trim()).filter(Boolean);
const capitalize = value => value.charAt(0).toUpperCase() + value.slice(1);
// Seules ces informations sont publiques : jamais l'email ni le téléphone.
function publicProfile(slug, data, photo = null) {
  const bio = String(data.bio || '').trim();
  return {
    slug,
    // Photo validée par l'admin (servie par /photo/nzonzi/<slug>, voir worker/index.js), sinon les initiales.
    photo: photo ? `/photo/nzonzi/${slug}?v=${encodeURIComponent(photo)}` : '',
    name: [data.firstName, data.lastName].filter(Boolean).join(' '),
    city: data.city || '', region: data.region || '',
    community: String(data.community || '').trim(),
    languages: splitList(data.languages, /[,;/]+/).map(capitalize),
    net: Number(data.rate),
    summary: bio.length > 180 ? bio.slice(0, 180).replace(/\s+\S*$/, '') + '…' : bio,
    bio,
    services: splitList(data.services, /\n+|;/),
    travel: data.travelArea || 'Déplacements à convenir',
    travelArea: String(data.travelArea || '').trim(),
    experience: data.experience || '', traditions: data.traditions || '',
    duration: data.duration || '', conditions: data.conditions || '',
  };
}

const siteAssets = /* SITE_ASSETS */ {};
const siteAssetRoutes = new Map([
  ['/assets/mon-nzonzi.webp', ['mon-nzonzi.webp', 'image/webp']],
  ['/assets/playfair-display.woff2', ['playfair-display.woff2', 'font/woff2']],
  ['/assets/playfair-license.txt', ['playfair-license.txt', 'text/plain; charset=utf-8']],
  ['/assets/mon-nzonzi-clair.webp', ['mon-nzonzi-clair.webp', 'image/webp']],
  ['/assets/favicon.png', ['favicon.png', 'image/png']],
  ['/assets/partage.png', ['partage.png', 'image/png']],
  ['/assets/outfit.woff2', ['outfit.woff2', 'font/woff2']],
  ['/assets/outfit-license.txt', ['outfit-license.txt', 'text/plain; charset=utf-8']],
  ['/assets/icone-192.png', ['icone-192.png', 'image/png']],
  ['/assets/icone-512.png', ['icone-512.png', 'image/png']],
  ['/assets/icone-masquable-512.png', ['icone-masquable-512.png', 'image/png']],
  ['/assets/icone-apple-180.png', ['icone-apple-180.png', 'image/png']],
  ['/assets/photo-couple-gateau.webp', ['photo-couple-gateau.webp', 'image/webp']],
  ['/assets/photo-couple-promenade.webp', ['photo-couple-promenade.webp', 'image/webp']],
  ['/assets/photo-homme-ordinateur.webp', ['photo-homme-ordinateur.webp', 'image/webp']],
  ['/assets/badge-96.png', ['badge-96.png', 'image/png']],
]);
const commissionShare = 0.85;
const formatEuro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2, minimumFractionDigits: 0 });
const formatDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' });
// Cérémonies d'une demande : la dot, les fiançailles, ou les deux avec le même nzonzi (forfait unique).
// Pour « both », ceremony_date est la date de la dot (calendrier des paiements) et engagement_date celle des fiançailles.
export const CEREMONY_TYPES = { dot: 'Dot', fiancailles: 'Fiançailles', both: 'Fiançailles et dot' };
export const ceremonyType = value => Object.hasOwn(CEREMONY_TYPES, value || '') ? value : 'dot';
// « cérémonie de dot », « fiançailles », « fiançailles et dot » (dans une phrase).
export const ceremonyPhrase = value => ({ dot: 'cérémonie de dot', fiancailles: 'fiançailles', both: 'fiançailles et dot' })[ceremonyType(value)];
// Dates lisibles d'une demande ou d'une réservation : « Fiançailles le 3 mai 2027 · Dot le 14 août 2027 ».
export function ceremonyDates(row, format = d => formatDate.format(new Date(d + 'T12:00:00Z'))) {
  const type = ceremonyType(row.ceremony_type);
  const valid = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  const main = valid(row.ceremony_date) ? format(row.ceremony_date) : '';
  if (type === 'both') {
    const engagement = valid(row.engagement_date) ? format(row.engagement_date) : '';
    return [engagement ? 'Fiançailles le ' + engagement : 'Fiançailles : date à définir', main ? 'Dot le ' + main : 'Dot : date à définir'].join(' · ');
  }
  return CEREMONY_TYPES[type] + (main ? ' le ' + main : ' : date à définir');
}
const safeId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const glyphs = {
  home: '<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>',
  list: '<path d="m4 7 1.5 1.5L8 6M4 14l1.5 1.5L8 13M12 7h8M12 14h8M12 20h8"/>',
  inbox: '<path d="M4 13 6.5 5h11L20 13v6H4zM4 13h5l1 2.5h4l1-2.5h5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c1-4 4-5.5 7.5-5.5s6.5 1.5 7.5 5.5"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 16.8v.1"/>',
  out: '<path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  share: '<path d="M12 15V4M8 7.5 12 4l4 3.5M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/>',
  filter: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  back: '<path d="M20 12H5m6-6-6 6 6 6"/>',
  car: '<path d="M5 16.5V12l1.8-4.6A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.4L19 12v4.5"/><path d="M4 12h16v4.5H4z"/><circle cx="7.5" cy="18" r="1.5"/><circle cx="16.5" cy="18" r="1.5"/>',
  pin: '<path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2.2"/>',
  chat: '<path d="M21 11.5a8 8 0 0 1-8.5 7.5H5l1.6-3A7.1 7.1 0 0 1 4 11.5a8 8 0 0 1 8.5-7.5 8 8 0 0 1 8.5 7.5Z"/><path d="M9 11.5h7"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.8"/><path d="m15 15 4.3 4.3"/>',
  instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r=".9" fill="currentColor" stroke="none"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  lock: '<rect x="6" y="10" width="12" height="10" rx="2"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/>',
  shield: '<path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
  star: '<path d="m12 4 2.4 5 5.4.6-4 3.7 1.1 5.3L12 16l-4.8 2.6 1.1-5.3-4-3.7 5.4-.6L12 4Z"/>',
  card: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 15h4"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m4 7 8 6 8-6"/>',
  gift: '<rect x="4" y="9" width="16" height="11" rx="1.5"/><path d="M3 9h18M12 9v11M12 9c-1-3-5-4-5.5-2S9 9 12 9Zm0 0c1-3 5-4 5.5-2S15 9 12 9Z"/>',
};
function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + glyphs[name] + '</svg>';
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}
function normalize(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[’'-]/g, ' ').toLowerCase();
}
function profilePrice(profile) {
  return formatEuro.format(Math.round(profile.net * 100 / commissionShare) / 100);
}
// Ethnies proposées dans l'annuaire et dans le formulaire du nzonzi (RDC et Congo-Brazzaville).
// L'ethnie reste déclarative et facultative : elle n'est jamais déduite d'un nom ou d'une photo.
// En base, elle reste stockée dans le champ historique « community ».
const ethnies = [
  'Bemba', 'Bembe', 'Budja', 'Hema', 'Hunde', 'Kanyok', 'Kongo', 'Kongo (Lari)', 'Kongo (Manianga)', 'Kongo (Ndibu)',
  'Kongo (Ntandu)', 'Kongo (Yombe)', 'Kongo (Zombo)', 'Kuba', 'Lega', 'Lendu', 'Lokele', 'Luba', 'Lulua', 'Lunda',
  'Mangbetu', 'Mbala', 'Mbochi', 'Mongo', 'Nande', 'Ngbaka', 'Ngbandi', 'Ngombe', 'Pende', 'Sakata', 'Shi', 'Songye',
  'Teke', 'Tetela', 'Tshokwe', 'Vili', 'Yaka', 'Yansi', 'Zande',
];
// « Kongo » trouve aussi Kongo (Manianga), Kongo (Ntandu)… et les anciennes saisies libres comme « Bakongo ».
function matchesEthnie(profile, ethnie) {
  return !ethnie || normalize(profile.community).includes(normalize(ethnie));
}
function filterState(params, regions) {
  const region = params.get('region') || '';
  // « communaute » : ancien nom du paramètre, gardé pour les liens déjà partagés.
  const ethnie = params.get('ethnie') || params.get('communaute') || '';
  return {
    q: (params.get('q') || '').trim().slice(0, 100),
    region: regions.includes(region) || COUNTRIES.includes(region) ? region : '',
    ethnie: ethnies.includes(ethnie) ? ethnie : '',
  };
}
function filterQuery(filters) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  return query.size ? '?' + escapeHtml(query.toString()) : '';
}
function options(values, selected) {
  return values.map(value => `<option${value === selected ? ' selected' : ''}>${escapeHtml(value)}</option>`).join('');
}
// Pays ouverts et leurs régions (France, Belgique, Suisse, Luxembourg, Allemagne, Royaume-Uni). La région est le seul champ
// enregistré dans le profil : le pays s'en déduit. « Autre territoire / hors de France » est gardé
// tel quel pour les profils existants. « Province de Luxembourg » (Belgique) ≠ « Grand-Duché de Luxembourg ».
export const REGION_GROUPS = [
  ['France', ['Auvergne-Rhône-Alpes', 'Bourgogne-Franche-Comté', 'Bretagne', 'Centre-Val de Loire', 'Corse', 'Grand Est', 'Hauts-de-France', 'Île-de-France', 'Normandie', 'Nouvelle-Aquitaine', 'Occitanie', 'Pays de la Loire', 'Provence-Alpes-Côte d’Azur', 'Guadeloupe', 'Martinique', 'Guyane', 'La Réunion', 'Mayotte']],
  ['Belgique', ['Bruxelles-Capitale', 'Anvers', 'Brabant flamand', 'Brabant wallon', 'Flandre-Occidentale', 'Flandre-Orientale', 'Hainaut', 'Liège', 'Limbourg', 'Province de Luxembourg', 'Namur']],
  ['Suisse', ['Genève', 'Vaud', 'Neuchâtel', 'Fribourg', 'Valais', 'Jura', 'Berne', 'Bâle-Ville', 'Bâle-Campagne', 'Zurich', 'Argovie', 'Lucerne', 'Soleure', 'Saint-Gall', 'Tessin', 'Thurgovie', 'Grisons', 'Schaffhouse', 'Schwytz', 'Zoug', 'Glaris', 'Uri', 'Obwald', 'Nidwald', 'Appenzell Rhodes-Extérieures', 'Appenzell Rhodes-Intérieures']],
  ['Luxembourg', ['Grand-Duché de Luxembourg']],
  ['Allemagne', ['Bade-Wurtemberg', 'Basse-Saxe', 'Bavière', 'Berlin', 'Brandebourg', 'Brême', 'Hambourg', 'Hesse', 'Mecklembourg-Poméranie-Occidentale', 'Rhénanie-du-Nord-Westphalie', 'Rhénanie-Palatinat', 'Sarre', 'Saxe', 'Saxe-Anhalt', 'Schleswig-Holstein', 'Thuringe']],
  ['Royaume-Uni', ['Grand Londres', 'Angleterre du Sud-Est', 'Angleterre du Sud-Ouest', 'Est de l’Angleterre', 'Midlands de l’Est', 'Midlands de l’Ouest', 'Yorkshire et Humber', 'Angleterre du Nord-Est', 'Angleterre du Nord-Ouest', 'Écosse', 'Pays de Galles', 'Irlande du Nord']],
  ['Autre', ['Autre territoire / hors de France']],
];
export const regions = REGION_GROUPS.flatMap(([, list]) => list);
export const COUNTRIES = REGION_GROUPS.map(([country]) => country).filter(country => country !== 'Autre');
// Pays d'une région de la liste ('' pour « Autre » ou une valeur inconnue).
export function regionCountry(region) {
  const group = REGION_GROUPS.find(([country, list]) => country !== 'Autre' && list.includes(region));
  return group ? group[0] : '';
}
const WHOLE_COUNTRY = { Luxembourg: 'Tout le Luxembourg', Allemagne: 'Toute l’Allemagne', 'Royaume-Uni': 'Tout le Royaume-Uni' };
// Liste déroulante groupée par pays. withCountries : une option « Tout le pays » en tête de chaque groupe (filtre de l'annuaire).
// first : pays placé en tête de liste (celui du visiteur), les autres gardent leur ordre.
function regionOptions(selected, withCountries = false, first = '') {
  const groups = [...REGION_GROUPS.filter(([country]) => country === first), ...REGION_GROUPS.filter(([country]) => country !== first)];
  return groups.map(([country, list]) => `<optgroup label="${escapeHtml(country)}">${withCountries && country !== 'Autre' ? `<option value="${escapeHtml(country)}"${country === selected ? ' selected' : ''}>${escapeHtml(WHOLE_COUNTRY[country] || 'Toute la ' + country)}</option>` : ''}${options(list, selected)}</optgroup>`).join('');
}
// Pays du visiteur d'après Cloudflare (request.cf.country), s'il fait partie des pays ouverts ; '' sinon.
// Sert seulement à ordonner les listes : rien n'est présélectionné ni enregistré.
const VISITOR_COUNTRIES = { FR: 'France', GP: 'France', MQ: 'France', GF: 'France', RE: 'France', YT: 'France', BE: 'Belgique', CH: 'Suisse', LU: 'Luxembourg', DE: 'Allemagne', GB: 'Royaume-Uni' };
export function visitorCountry(request) {
  return VISITOR_COUNTRIES[String(request.cf?.country || '').toUpperCase()] || '';
}
// Drapeaux dessinés en SVG : les drapeaux emoji ne s'affichent pas sous Windows.
const FLAGS = {
  France: '<path fill="#fff" d="M0 0h24v16H0z"/><path fill="#000091" d="M0 0h8v16H0z"/><path fill="#e1000f" d="M16 0h8v16h-8z"/>',
  Belgique: '<path fill="#fdda24" d="M0 0h24v16H0z"/><path fill="#000" d="M0 0h8v16H0z"/><path fill="#ef3340" d="M16 0h8v16h-8z"/>',
  Suisse: '<path fill="#da291c" d="M0 0h24v16H0z"/><path fill="#fff" d="M10.5 3h3v3.5H17v3h-3.5V13h-3V9.5H7v-3h3.5z"/>',
  Luxembourg: '<path fill="#fff" d="M0 0h24v16H0z"/><path fill="#ea141d" d="M0 0h24v5.33H0z"/><path fill="#51adda" d="M0 10.67h24V16H0z"/>',
  Allemagne: '<path fill="#d00" d="M0 0h24v16H0z"/><path fill="#000" d="M0 0h24v5.33H0z"/><path fill="#ffce00" d="M0 10.67h24V16H0z"/>',
  'Royaume-Uni': '<path fill="#012169" d="M0 0h24v16H0z"/><path stroke="#fff" stroke-width="3.2" d="m0 0 24 16M24 0 0 16"/><path stroke="#c8102e" stroke-width="1.2" d="m0 0 24 16M24 0 0 16"/><path stroke="#fff" stroke-width="5.2" d="M12 0v16M0 8h24"/><path stroke="#c8102e" stroke-width="3" d="M12 0v16M0 8h24"/>',
};
function flag(country) {
  return FLAGS[country] ? `<span class="flag" role="img" aria-label="${country}" title="${country}"><svg viewBox="0 0 24 16" aria-hidden="true">${FLAGS[country]}</svg></span>` : '';
}
// « Bruxelles-Capitale, Belgique » ; rien n'est ajouté pour la France ni quand le pays est déjà dans le nom.
function regionLabel(region) {
  const country = regionCountry(region);
  return country && country !== 'France' && !String(region).includes(country) ? `${region}, ${country}` : region;
}
const motionScene = `<svg class="motion-scene" viewBox="0 0 620 500" fill="none" aria-hidden="true" focusable="false" preserveAspectRatio="xMidYMid meet">
  <defs>
    <linearGradient id="voice-left" x1="120" y1="195" x2="272" y2="423" gradientUnits="userSpaceOnUse">
      <stop stop-color="var(--cream)"/><stop offset="1" stop-color="var(--ochre)"/>
    </linearGradient>
    <linearGradient id="voice-right" x1="406" y1="212" x2="516" y2="423" gradientUnits="userSpaceOnUse">
      <stop stop-color="var(--ochre)"/><stop offset="1" stop-color="var(--terracotta)"/>
    </linearGradient>
  </defs>
  <g stroke="var(--cream)" opacity=".16">
    <path d="M69 461V254a241 241 0 0 1 482 0v207"/>
    <path d="M93 461V254a217 217 0 0 1 434 0v207"/>
    <path d="M117 461V254a193 193 0 0 1 386 0v207"/>
    <path d="M22 395h576M22 430h576M45 463h530"/>
    <circle cx="310" cy="250" r="159" stroke-dasharray="1 8" stroke-linecap="round"/>
  </g>
  <g class="motion-rays" stroke="var(--ochre)" stroke-width="1.5" stroke-linecap="round">
    <path d="M105 111v24m-12-12h24m395-9v24m-12-12h24M80 295v16m-8-8h16m452-9v16m-8-8h16M309 62v23m-12-11h24"/>
    <path d="M141 165l6-7 6 7-6 7zm329 3 6-7 6 7-6 7zm-166 62 6-7 6 7-6 7z" fill="var(--ochre)" stroke="none"/>
  </g>
  <g class="motion-person motion-person-left">
    <circle cx="171" cy="242" r="42" fill="url(#voice-left)"/>
    <path d="M87 397v-20c0-47 37-84 83-84h17c46 0 83 37 83 84v20Z" fill="url(#voice-left)"/>
    <path d="M109 396v-21c0-33 27-59 60-59h16c33 0 60 26 60 59v21" stroke="var(--forest)" stroke-opacity=".26" stroke-width="1.5"/>
    <path d="M138 238a34 34 0 0 1 31-32" stroke="var(--cream)" stroke-width="2" stroke-linecap="round" opacity=".7"/>
  </g>
  <g class="motion-person motion-person-right">
    <circle cx="449" cy="242" r="42" fill="url(#voice-right)"/>
    <path d="M350 397v-20c0-47 37-84 83-84h17c46 0 83 37 83 84v20Z" fill="url(#voice-right)"/>
    <path d="M375 396v-21c0-33 27-59 60-59h16c33 0 60 26 60 59v21" stroke="var(--forest)" stroke-opacity=".34" stroke-width="1.5"/>
    <path d="M416 238a34 34 0 0 1 31-32" stroke="var(--cream)" stroke-width="2" stroke-linecap="round" opacity=".65"/>
  </g>
  <path class="motion-link" d="M178 279c61 57 203 57 264 0M191 318c57 53 181 53 238 0M214 355c43 37 149 37 192 0" pathLength="1" stroke="var(--cream)" stroke-width="2" stroke-linecap="round"/>
  <g class="motion-bubble">
    <path d="M259 116h102a30 30 0 0 1 30 30v27a30 30 0 0 1-30 30h-33l-18 19-18-19h-33a30 30 0 0 1-30-30v-27a30 30 0 0 1 30-30Z" fill="var(--cream)"/>
    <path d="M273 160h16m12 0h17m12 0h17" stroke="var(--forest)" stroke-width="5" stroke-linecap="round"/>
  </g>
</svg>`;

function profileMotion(profile) {
  const initials = profile.name.split(/\s+/).filter(Boolean).map(word => word[0]).join('').slice(0, 3);
  const tone = [...profile.slug].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 3;
  return `<div class="profile-motion" data-motion-profile="${profile.slug}" data-tone="${tone}" aria-hidden="true">
    <svg viewBox="0 0 340 210" fill="none" focusable="false" preserveAspectRatio="xMidYMid slice">
      <g class="motion-orbits" stroke="currentColor" stroke-width="1.2">
        <ellipse cx="170" cy="105" rx="114" ry="59" transform="rotate(-20 170 105)"/>
        <ellipse cx="170" cy="105" rx="113" ry="62" transform="rotate(20 170 105)"/>
        ${profile.photo ? '' : '<circle cx="170" cy="105" r="66" stroke-dasharray="1 5" stroke-linecap="round"/>'}
        <circle cx="64" cy="137" r="4" fill="currentColor" stroke="none"/>
        <circle cx="273" cy="70" r="4" fill="currentColor" stroke="none"/>
        <path d="M56 47v18m-9-9h18m219 89v18m-9-9h18"/>
      </g>
      ${profile.photo ? `<defs><clipPath id="photo-${profile.slug}"><circle cx="170" cy="105" r="64"/></clipPath></defs>
      <circle cx="170" cy="105" r="70" fill="var(--cream)"/>
      <image class="motion-photo" href="${escapeHtml(profile.photo)}" x="106" y="41" width="128" height="128" preserveAspectRatio="xMidYMid slice" clip-path="url(#photo-${profile.slug})"/>` : `<circle cx="170" cy="105" r="50" fill="var(--cream)"/>
      <circle cx="170" cy="105" r="43" stroke="var(--forest)" stroke-opacity=".28"/>
      <text class="motion-monogram" x="170" y="106" dominant-baseline="central" text-anchor="middle">${escapeHtml(initials)}</text>`}
    </svg>
  </div>`;
}

const motionCss = `
.motion-scene{display:block;width:100%;height:100%}
.motion-person,.motion-bubble,.motion-rays,.motion-orbits{transform-box:fill-box;transform-origin:center}
.motion-person-left{animation:voice-left 1.2s .12s both cubic-bezier(.18,.75,.23,1)}
.motion-person-right{animation:voice-right 1.2s .12s both cubic-bezier(.18,.75,.23,1)}
.motion-bubble{animation:bubble-arrival 1.05s .85s both cubic-bezier(.2,.75,.28,1.25)}
.motion-link{animation:link-draw 1.55s .55s both ease-out}
.motion-rays{animation:light-in 1.3s 1.35s both ease-out}
.profile-motion{position:absolute;inset:0;background:var(--olive);color:var(--cream)}
.profile-motion[data-tone="1"]{background:var(--bordeaux)}
.profile-motion[data-tone="2"]{background:var(--sage);color:var(--brun)}
.profile-motion svg{width:100%;height:100%;display:block}
.card .profile-motion svg{animation:monogram-in .95s ease-out both}
@supports(animation-timeline:view()){
  .card .profile-motion svg{animation-timeline:view();animation-range:entry 0% cover 26%}
}
.motion-orbits{opacity:.55;transition:transform .55s ease}
.card:hover .motion-orbits,.card:focus-within .motion-orbits{transform:rotate(8deg)}
.motion-monogram{font:500 30px var(--display);letter-spacing:.04em;fill:var(--ink)}
.profile-head .motion-orbits{animation:orbit-arrival .95s ease-out both}
@keyframes voice-left{from{transform:translateX(-24px);opacity:.15}}
@keyframes voice-right{from{transform:translateX(24px);opacity:.15}}
@keyframes bubble-arrival{from{transform:translateY(13px) scale(.82);opacity:0}}
@keyframes link-draw{from{stroke-dasharray:1;stroke-dashoffset:1;opacity:.18}to{stroke-dasharray:1;stroke-dashoffset:0;opacity:.77}}
@keyframes light-in{from{transform:scale(.9);opacity:0}to{transform:scale(1);opacity:.88}}
@keyframes orbit-arrival{from{transform:rotate(-12deg);opacity:.2}}
@keyframes monogram-in{from{transform:scale(.93);opacity:.32}}
@media(prefers-reduced-motion:reduce){
  html{scroll-behavior:auto}
  .motion-person,.motion-bubble,.motion-link,.motion-rays,.profile-head .motion-orbits,.card .profile-motion svg{animation:none}
  .motion-orbits{transition:none}
  .card:hover .motion-orbits,.card:focus-within .motion-orbits{transform:none}
}
`;

const catalogHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': SEARCH_INDEXING ? 'all' : 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
};
function catalogResponse(html, status = 200) {
  return new Response(html, { status, headers: { ...catalogHeaders, 'Content-Type': 'text/html; charset=utf-8' } });
}

// Logo « MonNzonzi » (25/11/2026) : bordeaux sur fond clair, version blanche pour les fonds foncés.
function brandLogo(light = false) {
  const file = light ? 'mon-nzonzi-clair.webp' : 'mon-nzonzi.webp';
  return siteAssets[file]
    ? `<img class="brand-logo" src="/assets/${file}" alt="Mon Nzonzi" width="447" height="67">`
    : 'Mon Nzonzi';
}

// Charte « Brun, bordeaux et olive » choisie par la propriétaire (24/11/2026).
// Police : Outfit (SIL OFL), proche de la typographie Now de la planche de référence.
const siteTheme = `
@font-face{font-family:"Outfit";src:url("/assets/outfit.woff2") format("woff2");font-style:normal;font-weight:100 900;font-display:swap}
:root{
  color-scheme:light;
  --brun:#382D20;--bordeaux:#8C3D20;--bordeaux-dark:#6F2F17;--sage:#A6A18A;--olive:#726B4F;--blanc:#E7E5DD;
  --paper:#F6F4EF;--card:#FFFDF8;--ink:var(--brun);--muted:#5E574A;--line:#DAD6CA;--field-border:#B5B09E;
  --soft:var(--blanc);--bg:var(--blanc);--success:#E3E6D5;
  /* Alias utilisés par les animations et les anciennes pages. */
  --cream:var(--blanc);--ochre:var(--sage);--terracotta:var(--bordeaux);--forest:var(--brun);--brown:var(--bordeaux);
  --stage:radial-gradient(ellipse at 50% 42%, #847C5E 0%, var(--olive) 70%);
  --display:"Outfit",system-ui,-apple-system,"Segoe UI",sans-serif;
  --font:"Outfit",system-ui,-apple-system,"Segoe UI",sans-serif;
}
.brand-logo{display:block;width:220px;max-width:100%;height:auto}
footer .brand-logo{width:180px}
@media(max-width:720px){.brand-logo{width:168px}footer .brand-logo{width:160px}}
`;

// Les styles de la version téléphone façon application sont ajoutés par withAppNav (mobile.js).
const catalogCss = siteTheme + motionCss + `
*{box-sizing:border-box}
html{scroll-padding-top:24px;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:400 17px/1.6 var(--font)}
img{display:block;max-width:100%}
a{color:inherit}
h1,h2,h3,.brand,.price{font-family:var(--display);line-height:1.08;margin:0;letter-spacing:-.02em}
h1,h2{font-weight:250}
h1 strong,h2 strong{font-weight:600}
h1{font-size:clamp(44px,5.6vw,76px)}
h2{font-size:clamp(32px,3.8vw,50px)}
h3{font-size:22px;font-weight:600}
p{margin:0}
svg{width:20px;height:20px;flex:none}
:focus-visible{outline:3px solid var(--bordeaux);outline-offset:3px}
.skip{position:absolute;top:8px;left:8px;transform:translateY(-200%);z-index:3}
.skip:focus{transform:none}
.shell{width:min(1180px,calc(100% - 80px));margin-inline:auto}
.site-header nav{min-height:80px;display:flex;align-items:center;gap:28px}
.brand{display:inline-flex;align-items:center;text-decoration:none;color:var(--ink)}
/* Choix de la langue : petit bandeau au-dessus de l'en-tête. */
.lang-switch{background:var(--brun);color:var(--blanc);font-size:13px}
.lang-switch .shell{display:flex;justify-content:flex-end;align-items:center;gap:4px;min-height:34px}
.lang-switch .lang-icon{display:inline-flex;margin-right:4px;opacity:.8}.lang-switch svg{width:16px;height:16px}
.lang-switch a{color:var(--blanc);text-decoration:none;padding:4px 12px;border-radius:999px;opacity:.85}
.lang-switch a:hover{opacity:1;text-decoration:underline;text-underline-offset:3px}
.lang-switch a[aria-current]{background:var(--blanc);color:var(--brun);font-weight:600;opacity:1;text-decoration:none}
/* Proposition « Ook in het Nederlands » (navigateur en néerlandais, aucun choix enregistré). */
.lang-suggest{background:var(--blanc);border-bottom:1px solid rgba(56,45,32,.12);font-size:15px}
.lang-suggest .shell{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 20px;padding:12px 0}
.lang-suggest p{margin:0}.lang-suggest-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px}
.lang-suggest .btn{min-height:40px;padding:8px 18px;font-size:14px}
.nav-links{display:flex;gap:28px;align-items:center;margin-left:auto;font-size:15px}
.nav-links>a{text-decoration:none;color:var(--muted)}
.nav-links>a:hover{color:var(--ink)}
.nav-links>a,.nav-login summary{white-space:nowrap}
.nav-links>.nav-shop{min-height:44px;padding:8px 20px;font-size:15px;color:var(--ink)}
.nav-links>.nav-shop:hover{color:var(--paper)}
.nav-login{position:relative}
.nav-login summary{list-style:none;min-height:44px;padding:8px 20px;font-size:15px}
.nav-login summary::-webkit-details-marker{display:none}
.nav-login summary svg{width:16px;height:16px}
.nav-login-menu{position:absolute;right:0;top:calc(100% + 10px);z-index:20;width:300px;padding:10px;background:var(--card);border:1px solid var(--line);border-radius:20px;box-shadow:0 18px 40px #382D2026;display:grid;gap:4px}
.nav-login-menu>a{display:grid;gap:2px;padding:12px 14px;border-radius:14px;text-decoration:none;color:var(--ink)}
.nav-login-menu>a:hover,.nav-login-menu>a:focus-visible{background:var(--blanc)}
.nav-login-menu strong{font-weight:600;font-size:16px}
.nav-login-menu span{color:var(--muted);font-size:14px;font-weight:300}
.nav-login-menu p{margin:4px 0 0;padding:10px 14px 4px;border-top:1px solid var(--line);font-size:14px;color:var(--muted)}
.nav-login-menu p a{color:var(--bordeaux);font-weight:500}
.link:hover{text-decoration:underline}
.btn{display:inline-flex;justify-content:center;align-items:center;gap:10px;min-height:50px;padding:10px 24px;background:var(--bordeaux);border:1px solid var(--bordeaux);border-radius:999px;color:#fff;font:600 16px/1.2 var(--font);text-decoration:none;cursor:pointer}
.btn:hover{background:var(--bordeaux-dark);border-color:var(--bordeaux-dark)}
.btn.secondary{background:transparent;color:var(--ink);border-color:var(--ink)}
.btn.secondary:hover{background:var(--ink);color:var(--paper)}
.btn.light{background:var(--blanc);border-color:var(--blanc);color:var(--brun)}
.btn.light:hover{background:#fff;border-color:#fff}
.btn.outline-light{background:transparent;border-color:var(--blanc);color:var(--blanc)}
.btn.outline-light:hover{background:var(--blanc);color:var(--brun)}
.btn svg{width:18px;height:18px}
.kicker{display:block;color:var(--olive);font-size:13px;font-weight:600;letter-spacing:.14em;text-transform:uppercase}
.lead{margin:18px 0 28px;color:var(--muted);font-size:clamp(17px,1.4vw,20px);font-weight:300;max-width:46ch}

.hero{width:min(1400px,calc(100% - 32px));margin-inline:auto;background:var(--brun);color:var(--blanc);border-radius:36px;padding:clamp(28px,5vw,64px) 0}
.hero .shell{display:grid;grid-template-columns:1fr 1fr;gap:clamp(24px,5vw,72px);align-items:center}
.hero .kicker{color:var(--sage)}
.hero h1{margin-top:14px;max-width:12ch;text-wrap:balance}
.hero .lead{color:#D9D5C8}
.hero-actions{display:flex;flex-wrap:wrap;align-items:center;gap:14px 22px}
.hero-actions .link{color:var(--blanc)}
.hero-art{min-width:0;margin:0;position:relative;border-radius:26px;background:var(--stage);overflow:hidden;aspect-ratio:1.2}
.hero-art figcaption{position:absolute;bottom:14px;left:14px;border-radius:999px;background:var(--blanc);padding:8px 14px;font-size:13px;color:var(--brun);font-weight:500}
.motion-replay{position:absolute;right:14px;bottom:14px;display:grid;place-items:center;width:44px;height:44px;border:1px solid #E7E5DD66;border-radius:50%;background:var(--brun);color:var(--blanc);cursor:pointer;padding:0}
.motion-replay:hover{background:var(--bordeaux)}
.motion-replay:focus-visible{outline-color:var(--blanc)}
@media(prefers-reduced-motion:reduce){.motion-replay{display:none}}

section{scroll-margin-top:16px}
.directory{padding:80px 0 72px}
.section-heading{display:grid;gap:10px;margin-bottom:28px}
.section-heading h2{margin-top:4px}
.section-heading>p{color:var(--muted);font-weight:300;max-width:52ch}
.filters{display:grid;grid-template-columns:1.3fr 1fr 1fr auto;gap:12px;padding:16px;background:var(--blanc);border-radius:22px;align-items:end}
.field{display:grid;gap:6px;font-size:14px;font-weight:500;min-width:0}
.optional{color:var(--muted);font-weight:300}
input,select,textarea{width:100%;min-width:0;min-height:50px;border-radius:12px;border:1px solid var(--field-border);background:var(--card);color:var(--ink);font:400 16px/1.4 var(--font);padding:11px 13px}
textarea{min-height:110px;resize:vertical}
input::placeholder,textarea::placeholder{color:#8A8472}
.searchbox{position:relative;display:block}
.searchbox svg{position:absolute;top:15px;left:12px;color:var(--muted);pointer-events:none}
.searchbox input{padding-left:40px}
.result-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:60px;color:var(--muted);font-size:15px}
.link{color:var(--bordeaux);font-weight:600;text-underline-offset:3px}
.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}
.card,.panel{border-radius:24px;background:var(--card)}
.card{overflow:clip;display:flex;flex-direction:column;border:1px solid var(--line);transition:transform .25s ease,box-shadow .25s ease}
.card:hover{transform:translateY(-3px);box-shadow:0 14px 30px #382D201a}
.card-image{position:relative;background:var(--olive);aspect-ratio:1.7;overflow:clip}
.badge{display:inline-flex;align-items:center;font-size:12px;font-weight:500;color:var(--brun);background:var(--blanc);padding:5px 10px;border-radius:999px}
.card-image .badge{position:absolute;top:12px;left:12px}
.card-content{padding:20px 20px 18px;display:flex;flex-direction:column;flex:1}
.card-content h3 a{text-decoration:none}
.card-content h3 a:after{content:'';position:absolute;inset:0}
.card{position:relative}
.location{display:flex;align-items:flex-start;gap:6px;margin:6px 0 12px;font-size:14px;color:var(--muted)}
.location svg{width:17px;height:17px;margin-top:2px}
.location .flag{flex:none;display:inline-flex;margin-top:4px}
.location .flag svg{width:19.5px;height:13px;margin:0;border-radius:2px;box-shadow:0 0 0 1px rgba(56,45,32,.18)}
.location+.travel{margin-top:-8px}
.pills{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
.pills li{border-radius:999px;padding:3px 10px;font-size:13px;background:var(--blanc)}
.card-content>p:not(.location){color:var(--muted);font-size:15px;font-weight:300;margin:14px 0 18px}
.card-bottom{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-top:auto;border-top:1px solid var(--line);padding-top:14px}
.price{display:block;font-size:26px;font-weight:600}
.card-bottom small,.muted{color:var(--muted);font-size:13px}
.card-bottom .more{color:var(--bordeaux);font-weight:600;font-size:15px;display:inline-flex;align-items:center;gap:6px}
.panel{border:1px solid var(--line)}
.empty{padding:40px 24px;text-align:center;background:var(--blanc);border:0}
.empty p{margin:10px auto 20px;color:var(--muted);max-width:46ch}
.soon .method{padding:clamp(48px,7vw,80px) 0 0}
.soon .directory{padding:clamp(40px,6vw,64px) 0 72px}
.soon-date{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;margin:22px 0 26px}
.soon-day{font-size:clamp(20px,2.2vw,26px);font-weight:600;color:var(--blanc)}
.soon-count{border-radius:999px;background:var(--bordeaux);color:#fff;padding:6px 14px;font-size:14px;font-weight:500}
.recruit{border-radius:28px;overflow:hidden;background:var(--bordeaux);color:var(--blanc)}
.recruit-copy{padding:clamp(28px,5vw,56px)}
.recruit .kicker{color:var(--blanc);opacity:.9}
.recruit h3{font-size:clamp(28px,3.4vw,44px);line-height:1.1;max-width:20ch;margin-top:6px;color:#fff}
.recruit h3 strong{color:var(--blanc)}
.recruit-copy>p{margin:14px 0 0;font-weight:300;max-width:56ch;color:#F1E9E2}
.recruit-points{display:grid;gap:10px;margin:22px 0 28px;padding:0;list-style:none}
.recruit-points li{display:flex;align-items:center;gap:10px;font-weight:500}
.recruit-points svg{width:20px;height:20px;flex:none;color:#fff}
.recruit-family{margin:0;padding:18px clamp(28px,5vw,56px);background:var(--brun);color:var(--blanc);font-size:15px;font-weight:300}
.recruit-family a{color:#fff;font-weight:600}
.invite-card{padding:clamp(22px,3vw,30px);background:var(--brun);color:var(--blanc);text-decoration:none;justify-content:center;gap:10px;border-color:var(--brun)}
.invite-card .kicker{color:var(--sage)}
.invite-card h3{color:#fff;font-size:26px}
.invite-card p{margin:0;font-weight:300;color:#ECEADF}
.invite-card .more{color:#fff;font-weight:600;display:inline-flex;align-items:center;gap:6px;margin-top:8px}
.invite-card .more svg{width:18px;height:18px}

.trust{padding:0 0 80px}
.trust-list{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px;margin:0;padding:0;list-style:none}
.trust-list li{display:flex;gap:14px;align-items:flex-start;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:20px}
.trust-icon{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:50%;background:var(--bordeaux);color:#fff}
.trust-icon svg{width:22px;height:22px}
.trust h3{font-size:17px;font-weight:600;margin:0 0 4px}
.trust p{margin:0;color:var(--muted);font-size:15px;font-weight:300}
.trust a{color:var(--bordeaux);font-weight:500;overflow-wrap:anywhere}
.about-page h1 strong{color:var(--bordeaux)}
.about-page .lead{font-size:clamp(19px,2vw,22px);margin-bottom:18px}
.about-actions{margin-top:32px;display:flex;flex-wrap:wrap;gap:12px}
.about-page a.btn:not(.secondary){color:#fff}
.about-page a.btn.secondary{color:var(--ink)}
.about-page a.btn.secondary:hover{color:var(--paper)}
.method{padding:0 0 80px}
.about{padding:0 0 80px}
/* Encart boutique de l'accueil (shopTeaser, planner.js). */
.shop-teaser{padding:0 0 80px}
.shop-teaser-box{display:grid;grid-template-columns:1.2fr 1fr;gap:clamp(28px,5vw,72px);align-items:center;background:#F5E6DC;border-radius:32px;padding:0 clamp(20px,4vw,56px);overflow:hidden}
.shop-teaser-box>div:first-child{padding:clamp(28px,4vw,56px) 0}
.shop-teaser .kicker{color:var(--bordeaux)}
.shop-teaser h2{margin:10px 0 14px}
.contact .gift-note{margin:14px 0 0;padding:14px 16px;border-radius:16px;background:#F5E6DC;color:var(--ink)}.contact .gift-note strong,.contact .gift-note .link{color:var(--bordeaux-dark)}
.shop-teaser p.shop-teaser-gift:not(.kicker){margin:0 0 20px;color:var(--ink)}
.shop-teaser p:not(.kicker){color:var(--muted);font-weight:300;max-width:52ch}
.shop-teaser ul{list-style:none;margin:22px 0 26px;padding:0}
.shop-teaser li{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:14px 0;border-top:1px solid #382D2020}
.shop-teaser li h3{font-size:19px;text-wrap:balance}
.shop-teaser li>strong{font-size:28px;font-weight:400;white-space:nowrap}
.shop-teaser-actions{display:flex;flex-wrap:wrap;gap:12px}
.shop-teaser-phones{display:flex;gap:16px;align-self:end;justify-content:center;max-height:440px}
.shop-teaser-phones img{flex:0 1 220px;min-width:0;width:50%;height:auto;align-self:flex-start;background:#fff;border:1px solid #E6D3C7;border-radius:28px;padding:7px;box-shadow:0 18px 40px #8C3D2018}
.shop-teaser-phones img+img{margin-top:44px}
.about-grid>div{max-width:820px}
.about h2{margin:4px 0 16px}
.about p{font-weight:300}
.about p+p{margin-top:12px}
.about a{color:var(--bordeaux);font-weight:500;text-underline-offset:3px}
.faq-page .faq h2{font-size:clamp(20px,2vw,24px);font-weight:600;margin:32px 0 8px}
.faq-page h1 strong{color:var(--bordeaux)}
.faq-more{margin-top:36px}
.faq-page a.btn{color:#fff}
.method .section-heading{text-align:left}
.steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin:0;padding:0;list-style:none;counter-reset:step}
.steps li{border-top:2px solid var(--brun);padding-top:20px;counter-increment:step}
.steps li:before{content:counter(step);display:grid;place-items:center;width:40px;height:40px;border-radius:50%;background:var(--bordeaux);color:#fff;font-weight:600;margin-bottom:16px}
.steps h3{margin-bottom:6px}
.steps p{color:var(--muted);font-weight:300}
.join{padding:0 0 80px}
.join .shell{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:24px;background:var(--olive);color:var(--blanc);border-radius:28px;padding:clamp(28px,4vw,48px)}
.join h2{font-size:clamp(28px,3vw,40px)}
.join p{margin-top:8px;color:#ECEADF;font-weight:300;max-width:48ch}
footer{background:var(--brun);color:var(--blanc);padding:28px 0}
footer .shell{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;font-size:14px;font-weight:300}
footer a{text-underline-offset:3px}
.footer-links{display:flex;flex-wrap:wrap;align-items:center;gap:12px 24px}
.social{display:inline-flex;align-items:center;gap:8px;text-decoration:none}
.social:hover span{text-decoration:underline}
.social svg{width:22px;height:22px}
.legal-links{flex-basis:100%;display:flex;flex-wrap:wrap;gap:8px 22px;padding-top:14px;border-top:1px solid #E7E5DD33;font-size:13px}
.legal-links a{color:#D9D5C8}
.legal-links a:hover{color:var(--blanc)}
.legal{padding:32px 0 80px}
.legal .shell{max-width:780px}
.legal h1{font-size:clamp(36px,4.4vw,54px);margin:10px 0 8px}
.legal .updated{color:var(--muted);font-size:14px;margin-bottom:28px}
.legal h2{font-size:clamp(24px,2.6vw,30px);font-weight:500;margin:36px 0 12px}
.legal p,.legal li{color:var(--ink);font-weight:300}
.legal p+p{margin-top:10px}
.legal ul{padding-left:22px;margin:10px 0}
.legal li+li{margin-top:6px}
.legal a{color:var(--bordeaux);font-weight:500}
.legal a.btn{color:#fff}
.legal a.btn.secondary{color:var(--ink)}
.legal a.btn.secondary:hover{color:var(--paper)}
.legal dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 18px;margin:0}
.legal dt{color:var(--muted)}
.legal dd{margin:0}
.todo{background:#F3E1D9;color:var(--bordeaux);border-radius:6px;padding:1px 6px;font-weight:500}
.check{display:flex;gap:10px;align-items:flex-start;font-size:14px;font-weight:300}
.check input{width:20px;min-width:20px;min-height:20px;height:20px;margin:3px 0 0;accent-color:var(--bordeaux)}
.check a{color:var(--blanc);font-weight:500}
.hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
@media(max-width:640px){.legal dl{grid-template-columns:1fr}.legal dt{margin-top:8px}}

.blog-teaser{padding:0 0 80px}
.blog-more{margin-top:18px}
.blog,.article{padding:32px 0 80px}
.blog-head h1{font-size:clamp(38px,4.6vw,60px)}
.blog-head .lead{margin-bottom:8px}
.article-card .card-content>.kicker{margin-bottom:6px}
.article-card h2{font-size:22px;font-weight:600;letter-spacing:-.02em}
.article-card h2 a,.article-card h3 a{text-decoration:none}
.article-card h2 a:after,.article-card h3 a:after{content:'';position:absolute;inset:0}
.article-card .card-content>p{margin:10px 0 18px}
.article-art{aspect-ratio:1.9;display:grid;place-items:center;overflow:clip}
.article-art svg{width:72%;height:auto;max-height:86%}
.article>.shell>article,.article-head{max-width:760px}
.article-head h1{font-size:clamp(38px,5vw,62px);margin-top:10px;text-wrap:balance}
.article-head .lead{max-width:none;margin:18px 0 12px}
.article-meta{color:var(--muted);font-size:14px}
.takeaways{margin:28px 0 8px;padding:20px 24px;border-radius:20px;background:var(--blanc);border-left:5px solid var(--olive)}
.takeaways h2{font-size:15px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--olive)}
.takeaways ul{margin:10px 0 0;padding-left:20px}
.takeaways li+li{margin-top:6px}
.article-body h2,.faq>h2{font-size:clamp(26px,3vw,34px);font-weight:500;margin:40px 0 12px}
.article-body p,.article-body li,.faq p{font-weight:300}
.article-body p+p{margin-top:12px}
.article-body ul,.article-body ol{padding-left:22px;margin:12px 0}
.article-body li+li{margin-top:8px}
.article-body a,.article-note a{color:var(--bordeaux);font-weight:500;text-underline-offset:3px}
.article-body>p:first-child{margin-top:28px}
/* Encarts vers les planners dans les articles (blogPlanner, planner.js). */
.blog-planner{display:grid;grid-template-columns:1fr 200px;gap:clamp(20px,4vw,40px);align-items:center;margin:32px 0;padding:0 clamp(20px,4vw,36px);background:#F5E6DC;border-radius:28px;overflow:hidden}
.blog-planner.wide{grid-template-columns:1fr}
.blog-planner>div{padding:clamp(24px,4vw,36px) 0}
.blog-planner .kicker{color:var(--bordeaux);font-weight:600}
.blog-planner h3{font-size:clamp(22px,2.6vw,28px);margin:8px 0 10px}
.blog-planner .kicker+h3+p{margin-top:0}
.blog-planner .blog-planner-price{margin:14px 0 18px}
.blog-planner-price strong{font-size:26px;font-weight:500;margin-right:8px}
.blog-planner .blog-planner-gift{margin:0 0 18px}
.blog-planner .shop-teaser-actions a.btn{color:#fff}
.blog-planner .shop-teaser-actions a.btn.secondary{color:var(--ink)}
.blog-planner .shop-teaser-actions a.btn.secondary:hover{color:var(--paper)}
.blog-planner img{width:100%;height:auto;align-self:end;margin:32px 0 -60px;background:#fff;border:1px solid #E6D3C7;border-radius:24px;padding:6px;box-shadow:0 18px 40px #8C3D2018}
@media(max-width:640px){.blog-planner{grid-template-columns:1fr}.blog-planner img{display:none}.blog-planner .btn{width:100%}}
.faq h3{font-size:19px;margin:24px 0 6px}
.faq p{color:var(--muted)}
.article-note{margin-top:36px;padding-top:18px;border-top:1px solid var(--line);color:var(--muted);font-size:14px;font-weight:300}
.article-cta{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:20px;margin:48px 0;background:var(--olive);color:var(--blanc);border-radius:28px;padding:clamp(24px,4vw,44px)}
.article-cta h2{font-size:clamp(28px,3vw,40px)}
.article-cta p{margin-top:8px;color:#ECEADF;font-weight:300;max-width:48ch}
.related h2{font-size:clamp(28px,3vw,38px);margin-bottom:20px}

.profile{padding:28px 0 72px}
.back{display:inline-flex;align-items:center;gap:7px;color:var(--bordeaux);font-weight:600;font-size:15px;text-decoration:none;margin-bottom:20px}
.back:hover{text-decoration:underline}
.profile-head{display:grid;grid-template-columns:1fr 1.1fr;overflow:hidden;margin-bottom:20px;background:var(--blanc);border:0;padding:12px}
.profile-head>div:first-child{background:var(--olive);min-height:280px;position:relative;overflow:hidden;border-radius:18px}
.profile-intro{padding:clamp(20px,5vw,52px);align-self:center}
.profile-intro h1{margin-top:8px;font-size:clamp(38px,5vw,64px)}
.profile-intro .lead{margin-bottom:0}
.profile-head .pills li,.profile-head .badge{background:var(--card)}
.contact .optional{color:var(--sage)}
#address-field[hidden]{display:none}
.family-who{font-size:14px;margin:0}.family-who a{white-space:nowrap;color:inherit}
.profile-layout{display:grid;grid-template-columns:1.15fr 1fr;gap:20px;align-items:start}
.profile-layout .panel{padding:clamp(20px,3vw,32px)}
.profile-layout h2{font-size:clamp(26px,3vw,34px)}
.details h2{margin-bottom:12px}
.details h3{margin:26px 0 8px;font-size:18px}
.details ul:not(.pills){padding-left:20px;margin:0}
.details li+li{margin-top:4px}
.details p,.contact>p{color:var(--muted)}
.contact{background:var(--brun);color:var(--blanc);border:0;position:sticky;top:20px}
.contact .kicker{color:var(--sage)}
.contact h2{margin:22px 0 8px}
.contact .price{color:#fff;font-size:44px;margin-top:6px}
.contact>p,.contact .muted{color:#D9D5C8}
.contact form{display:grid;gap:14px;border-top:1px solid #E7E5DD33;margin-top:20px;padding-top:18px}
.contact .field{color:var(--blanc)}
.contact .btn{justify-self:start}
.pay-how{margin-top:14px;padding:12px 16px;border-radius:12px;background:#ffffff14}.pay-how summary{cursor:pointer;font-weight:600}
.pay-steps{margin:12px 0 0;padding-left:20px;display:grid;gap:8px}.pay-example{margin:12px 0 0;font-size:14px}
.contact .pay-steps,.contact .pay-example{color:#D9D5C8}.contact .pay-steps strong,.contact .pay-example strong{color:var(--blanc)}
.ceremony-choice{border:0;padding:0;margin:0}.ceremony-choice legend{padding:0;margin-bottom:6px;font-size:14px;font-weight:500;font-family:inherit;letter-spacing:0;color:var(--blanc)}
.choice-row{display:flex;flex-wrap:wrap;gap:8px}
.choice{position:relative;display:inline-flex}.choice input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}
.choice span{display:inline-flex;align-items:center;min-height:42px;padding:8px 16px;border-radius:999px;border:1px solid #E7E5DD66;font-weight:400}
.choice input:checked+span{background:var(--blanc);color:var(--brun);border-color:var(--blanc);font-weight:600}
.choice input:focus-visible+span{outline:2px solid var(--sage);outline-offset:2px}
.ceremony-dates .field[hidden]{display:none}
.two-fields{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.feedback{margin-top:16px;padding:12px 14px;background:var(--success);color:var(--brun);border-radius:12px}
.feedback p+p{margin-top:6px}
.feedback.error{background:#F3E1D9;border:1px solid var(--bordeaux)}

.space{padding:32px 0 72px}
.space-head{margin-bottom:24px}
.nav-logout{margin:0;display:contents}
.account-box{margin-top:28px;padding:clamp(20px,3vw,32px);display:flex;flex-wrap:wrap;gap:16px 28px;align-items:center;justify-content:space-between}
.account-box h2{font-size:clamp(24px,2.6vw,30px);font-weight:500;margin:6px 0 4px}
.account-box .actions{display:flex;flex-wrap:wrap;gap:10px}
.account-box form{margin:0}
.space-head h1{font-size:clamp(38px,4.6vw,60px);margin-top:10px}
.space-head .lead{margin-bottom:0}
.status{margin-top:20px;padding:14px 18px;border-radius:14px;background:var(--blanc);font-weight:500;display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center}
.status[data-state="approved"]{background:var(--success)}
.status[data-state="rejected"]{background:#F3E1D9}
.status{border-left:5px solid var(--sage)}
.status[data-state="approved"]{border-left-color:var(--olive)}
.status[data-state="rejected"]{border-left-color:var(--bordeaux)}
.space-grid{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:24px;align-items:start}
.space-tabs{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 28px;padding:6px;background:var(--card);border:1px solid var(--line);border-radius:999px;width:fit-content;max-width:100%}
.space-tabs a{display:inline-flex;align-items:center;gap:8px;min-height:42px;padding:8px 18px;border-radius:999px;color:var(--ink);font-weight:500;font-size:15px;text-decoration:none}
.space-tabs a:hover{background:var(--blanc)}
.space-tabs a[aria-current="page"]{background:var(--bordeaux);color:#fff}
.space-tabs .count{display:inline-grid;place-items:center;min-width:22px;height:22px;padding:0 6px;border-radius:999px;background:var(--bordeaux);color:#fff;font-size:12px;font-weight:600}
.space-tabs a[aria-current="page"] .count{background:#fff;color:var(--bordeaux)}
.dash-grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) minmax(0,1fr);gap:18px;align-items:stretch}
.dash-card{padding:clamp(20px,3vw,28px);display:flex;flex-direction:column;gap:12px}
.dash-card h2{font-size:22px;display:flex;align-items:center;gap:10px}
.dash-card .big{font-size:44px;font-weight:600;line-height:1;color:var(--bordeaux)}
.dash-card .actions{margin-top:auto;display:flex;flex-wrap:wrap;align-items:center;gap:10px 18px;padding-top:6px}
.dash-card .status{margin-top:0}
.app-panel{display:flex;gap:18px;align-items:flex-start;margin-top:18px;padding:clamp(20px,3vw,28px)}
.app-panel .app-icon img{display:block;border-radius:14px}
.app-panel .app-copy{flex:1;min-width:0}
.app-panel h2{font-size:22px;margin:4px 0 8px}
.app-panel .actions{display:flex;flex-wrap:wrap;gap:10px 14px;margin-top:14px}
.app-panel .app-state{margin:12px 0 0}
.app-panel .app-state:empty{display:none}
.app-panel [hidden]{display:none!important}
@media(max-width:720px){.app-panel{flex-direction:column;gap:12px}.app-panel .app-icon img{width:48px;height:48px;border-radius:12px}}
.app-panel .app-ios{margin-top:12px;padding:14px 16px;border-radius:12px;background:var(--cream,#E7E5DD)}
.app-panel .app-ios p{margin:0}
.offline-page{padding:48px 0 72px}
.dash-visits{grid-column:1/-1}
.dash-visits .visits-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
.dash-card .visits-period,.dash-card .visits-period label{margin:0;padding:0;border:0;background:none;box-shadow:none;display:block;width:auto;max-width:none}
.visits-period select{width:auto;margin:0;font:inherit;font-size:15px;padding:8px 36px 8px 14px;border:1px solid var(--field-border);border-radius:999px;background:var(--card);color:var(--ink)}
.dash-visits .visits-top{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:14px 28px}
.dash-visits h2{flex-wrap:wrap;align-items:baseline}
.dash-visits h2 .muted{font-size:16px;font-weight:400;color:var(--muted)}
.visits-stats{display:flex;flex-wrap:wrap;gap:10px 26px}
.visits-stats div{display:flex;flex-direction:column}
.visits-stats strong{font-size:22px;font-weight:600;color:var(--ink)}
.visits-stats span{font-size:13px;color:var(--muted)}
.visits-chart{display:flex;align-items:flex-end;gap:3px;height:96px;padding-top:6px;border-bottom:1px solid rgba(56,45,32,.15)}
.visits-chart .bar{flex:1 1 0;min-width:2px;background:var(--olive);opacity:.55;border-radius:3px 3px 0 0}
.visits-chart .bar.zero{background:rgba(56,45,32,.12);opacity:1}
.visits-chart .bar.today{background:var(--bordeaux);opacity:1}
@media(max-width:720px){.visits-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;width:100%}.visits-stats span{font-size:12px;line-height:1.3}}
.visits-axis{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:-6px}
.dash-profile{background:var(--brun);color:var(--blanc)}
.dash-profile .kicker{color:var(--sage)}
.dash-profile h2{color:#fff;font-size:clamp(24px,2.4vw,30px)}
.dash-profile .note,.dash-profile p{color:#D9D5C8}
.dash-profile .status{color:var(--brun)}
.dash-profile .link{color:#fff}
.dash-profile .btn{background:var(--blanc);border-color:var(--blanc);color:var(--brun)}
.dash-profile .btn:hover{background:#fff}
.dash-who{display:flex;align-items:center;gap:16px}
.dash-who img,.dash-who .initials{width:64px;height:64px;border-radius:50%;object-fit:cover;flex:none}
.dash-who .initials{display:grid;place-items:center;background:var(--olive);color:#fff;font-size:24px;font-weight:600}
.dash-who h2{margin:2px 0}
.back-row{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 18px}
.space form{padding:clamp(20px,3vw,36px);display:grid;gap:8px}
fieldset{border:0;margin:0;padding:0 0 28px;display:grid;grid-template-columns:1fr 1fr;gap:14px}
fieldset+fieldset{border-top:1px solid var(--line);padding-top:28px}
legend{float:left;width:100%;grid-column:1/-1;display:flex;align-items:center;gap:12px;font-size:22px;font-weight:600;margin-bottom:4px}
legend span{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:var(--bordeaux);color:#fff;font-size:16px}
.full{grid-column:1/-1}
.note{color:var(--muted);font-size:14px;font-weight:300}
.price-box{grid-column:1/-1;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 16px;padding:16px 18px;border-radius:14px;background:var(--blanc)}
.price-box strong{font-size:26px;font-weight:600}
.error{color:var(--bordeaux);font-weight:500;font-size:14px}
.save-row{display:flex;flex-wrap:wrap;align-items:center;gap:12px 18px}
#profile-status{color:var(--muted);font-size:15px}
#profile-status button{margin-left:10px;min-height:40px}
.preview{position:sticky;top:20px}
.preview .card-image{aspect-ratio:2.2;display:grid;place-items:center}
.preview .card-image img{width:96px;height:96px;border-radius:50%;object-fit:cover;border:3px solid var(--blanc)}
.preview h3{font-size:24px}
.preview .preview-label{position:absolute;top:12px;left:12px}
.result{display:block;margin-top:12px;padding:16px 18px;border-radius:14px;background:var(--blanc)}
.inbox{margin-top:48px}
.inbox h2{font-size:clamp(28px,3vw,38px);margin-bottom:8px}
.request{padding:clamp(18px,3vw,26px);margin-top:14px}
.request-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:4px 16px}
.request-kind{margin:8px 0 0;color:var(--bordeaux)}
.request .location{margin:4px 0 10px}
.request-address{margin:-4px 0 10px 23px}
.request-message{white-space:pre-wrap;overflow-wrap:anywhere}
.request.unread{border-left:5px solid var(--bordeaux)}
.request-read{margin-top:14px;padding-top:14px;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;color:var(--olive);font-weight:500;font-size:15px}
.request-read .btn{min-height:42px;padding:8px 18px;font-size:15px}
.request-contact{margin-top:12px;display:flex;flex-wrap:wrap;gap:4px 8px;overflow-wrap:anywhere}
.gate{max-width:640px;padding:64px 0 96px}
.gate h1{font-size:clamp(36px,4.4vw,56px);margin-top:10px}
.gate .hero-actions .link{color:var(--bordeaux)}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.stars{position:relative;display:inline-block;color:var(--line);letter-spacing:2px;line-height:1;font-size:18px}
.stars::before{content:"★★★★★";position:absolute;inset:0;width:calc(var(--rate) * 20%);overflow:hidden;color:var(--bordeaux);white-space:nowrap}
.rating{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin:0 0 10px;font-size:15px;color:var(--muted)}
.rating strong{color:var(--ink);font-weight:600}
.rating a{color:var(--bordeaux);font-weight:500;text-underline-offset:3px}
.card .rating{margin:-2px 0 10px;font-size:14px}.card .stars{font-size:15px}
.profile-intro .rating{margin:4px 0 12px}
.profile-main{display:grid;gap:20px;min-width:0}
.reviews h2{margin-bottom:8px}
.reviews-summary{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:14px 18px;border-radius:14px;background:var(--blanc);margin:14px 0 6px}
.reviews-summary strong{font-family:var(--display);font-size:34px;font-weight:600;line-height:1}
.reviews-summary .stars{font-size:22px}
.review{padding:18px 0;border-top:1px solid var(--line)}
.review:first-of-type{border-top:0}
.review-head{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px}
.review-head strong{font-weight:600}
.review p{margin:8px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink);font-weight:300}
.review small{display:block;margin-top:8px;color:var(--muted);font-size:13px}
.verified{display:inline-flex;align-items:center;gap:5px;color:var(--olive);font-size:13px;font-weight:500}
.verified svg{width:15px;height:15px}
.verified-badge{gap:5px;color:var(--brun);font-weight:600;box-shadow:0 2px 8px #382D201f}
.verified-badge svg{width:15px;height:15px;flex:none;color:var(--olive)}
.verified-info{margin:2px 0 4px}
.verified-info summary{display:inline-flex;align-items:center;gap:6px;list-style:none;cursor:pointer;font-size:14px;font-weight:600;color:var(--olive);background:var(--card);border:1px solid var(--line);padding:6px 12px;border-radius:999px}
.verified-info summary::-webkit-details-marker{display:none}
.verified-info summary svg{width:17px;height:17px;flex:none}
.verified-info summary:after{content:'?';display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;background:var(--olive);color:var(--blanc);font-size:12px;font-weight:600;margin-left:2px}
.verified-info[open] summary:after{content:'×'}
.verified-info p{margin:10px 0 0;padding:12px 14px;border-radius:14px;background:var(--card);color:var(--brun);font-size:14px;max-width:420px}
.faq h2[id]{scroll-margin-top:90px}
.review-page{padding:32px 0 80px}
.review-page .shell{max-width:720px}
.review-page h1{font-size:clamp(34px,4.4vw,52px);margin:10px 0 8px}
.review-page .lead{margin:10px 0 24px;max-width:none}
.review-form{display:grid;gap:18px;padding:clamp(20px,3vw,32px)}
.star-input{display:inline-flex;flex-direction:row-reverse;justify-content:flex-end;gap:2px}
.star-input input{position:absolute;opacity:0;width:1px;height:1px}
.star-input label{font-size:44px;line-height:1;color:var(--line);cursor:pointer;padding:0 2px;border-radius:8px}
.star-input input:checked~label,.star-input label:hover,.star-input label:hover~label{color:var(--bordeaux)}
.star-input input:focus-visible+label{outline:3px solid var(--olive);outline-offset:2px}
.star-label{display:block;font-size:14px;font-weight:500;margin-bottom:4px}
.review-form .check a{color:var(--bordeaux)}
.review-form .btn{justify-self:start}
.help-page .choice span{border-color:var(--field-border)}
.help-page .choice input:checked+span{background:var(--bordeaux);color:#fff;border-color:var(--bordeaux)}
.help-page .choice input:focus-visible+span{outline-color:var(--olive)}
.help-page .star-label{margin-bottom:8px}
.help-page .note a,.help-page .lead a{color:var(--bordeaux)}
.help-sent{display:grid;gap:14px;justify-items:start}
/* En-tête : la place des deux boutons est gardée ; les liens aussi présents sur l'accueil ou en bas de page partent en premier. */
@media(max-width:1240px){.site-header .nav-links{gap:16px}.site-header .nav-links .btn{padding-inline:16px}}
@media(max-width:1140px){.nav-links>a[href$="#comment"],.nav-links>a[href$="/a-propos"]{display:none}}
@media(max-width:860px){.nav-links>a[href="/nzonzi"],.nav-links>a[href="/blog"]{display:none}}
@media(max-width:960px){
  .shell{width:calc(100% - 48px)}
  .filters{grid-template-columns:1fr 1fr}
  .cards,.trust-list{grid-template-columns:repeat(2,minmax(0,1fr))}
  .nav-links{gap:18px}
  .space-grid{grid-template-columns:1fr}
  .dash-grid{grid-template-columns:1fr 1fr}
  .dash-profile{grid-column:1/-1}
  .preview,.contact{position:static}
}
@media(max-width:720px){
  body{font-size:16px}
  .dash-grid{grid-template-columns:1fr}
  .space-tabs{border-radius:18px;width:100%}
  .space-tabs a{flex:1 1 auto;justify-content:center;padding:8px 12px}
  .shell{width:calc(100% - 32px)}
  .site-header nav{min-height:66px;gap:12px}
  .site-header .nav-links{gap:8px}
  .nav-login summary svg{display:none}
  .nav-links>a:not(.nav-shop){display:none}
  .site-header .nav-links .btn{min-height:42px;padding:8px 13px;font-size:14px}
  .nav-login-menu{width:min(300px,calc(100vw - 32px))}
  .hero{width:calc(100% - 16px);border-radius:26px;padding:28px 0 12px}
  .hero .shell{grid-template-columns:1fr;gap:26px}
  .hero-art{aspect-ratio:1.3;border-radius:20px}
  .hero-art figcaption{font-size:11px;bottom:10px;left:10px;padding:6px 10px}.motion-replay{right:8px;bottom:8px}
  .directory{padding:48px 0}
  .method,.join{padding-bottom:48px}
  .trust{padding-bottom:48px}
  .filters,.profile-head,.profile-layout,.cards,.trust-list,.steps,fieldset{grid-template-columns:1fr}
  .about,.shop-teaser{padding-bottom:48px}
  .shop-teaser-box{grid-template-columns:1fr;gap:0;border-radius:26px}
  .shop-teaser-phones{max-height:260px}
  .shop-teaser .btn{width:100%}
  .filters{padding:12px}
  .filters .btn{width:100%}
  .profile-head>div:first-child{min-height:0;aspect-ratio:1.7}
  .profile{padding-top:16px}
  .blog-teaser{padding-bottom:48px}
  .article-cta .btn{width:100%}
  .join .btn,.recruit .btn{width:100%}
}
@media(max-width:480px){.venue-row{grid-template-columns:1fr}}
@media(max-width:375px){.site-header .nav-links{gap:6px}.site-header .nav-links .btn{padding:8px 10px;font-size:13px}.two-fields{grid-template-columns:1fr}.hero h1{font-size:38px}}
` + mobileHidden;

// options.space : navigation de l'espace nzonzi.
// options.seo : { path, description, fullTitle, type, jsonLd } pour les pages publiques.
function jsonLdScript(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}
// Description pour Google : environ 155 signes, coupée entre deux mots.
function shortText(text, max = 155) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : clean.slice(0, max).replace(/\s+\S*$/, '').replace(/[\s,;:.]+$/, '') + '…';
}
// Code public qui prouve à Pinterest que mon-nzonzi.fr appartient au compte Mon Nzonzi (page d'accueil seulement).
const PINTEREST_VERIFY = '0de797742e7efd3dc4009a605a411cda';
function seoTags(title, seo) {
  if (!seo) return '';
  const url = SITE_ORIGIN + seo.path;
  const description = escapeHtml(seo.description);
  return `<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta property="og:site_name" content="Mon Nzonzi">
<meta property="og:locale" content="fr_FR">
<meta property="og:type" content="${seo.type || 'website'}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE_ORIGIN}/assets/partage.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">${seo.path === '/' ? `\n<meta name="p:domain_verify" content="${PINTEREST_VERIFY}">` : ''}
${(seo.jsonLd || []).map(jsonLdScript).join('\n')}`;
}
// Menu « Se connecter » : un choix entre l'espace famille et l'espace nzonzi (sans JavaScript : <details>).
const loginMenu = `<details class="nav-login"><summary class="btn">${icon('lock')}Se connecter</summary>
  <div class="nav-login-menu">
    <a href="/famille/connexion"><strong>Espace famille</strong><span>Suivre mes demandes et ma réservation</span></a>
    <a href="/partenaire/connexion"><strong>Espace nzonzi</strong><span>Mon profil, les demandes des familles</span></a>
    <p>Pas encore de compte ? <a href="/famille/inscription">Famille</a> · <a href="/partenaire/inscription">Nzonzi</a></p>
  </div></details>
<script>
document.addEventListener('click', e => { for (const d of document.querySelectorAll('.nav-login[open]')) if (!d.contains(e.target)) d.open = false; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') for (const d of document.querySelectorAll('.nav-login[open]')) { d.open = false; d.querySelector('summary').focus(); } });
</script>`;
function layout(title, main, options = {}) {
  // app: false : page sans manifeste (planner), pour qu'une icône sur l'écran d'accueil rouvre cette page et pas l'accueil.
  const { space = false, seo = null, closed = false, app = true } = options;
  const fullTitle = seo?.fullTitle || `${title} · Mon Nzonzi`;
  const links = space
    ? space === 'admin'
      // Admin : connexion Cloudflare Access.
      ? `<a href="/">Voir les nzonzi</a><a class="btn secondary" href="/cdn-cgi/access/logout">Se déconnecter</a>`
      // Espace nzonzi : compte avec mot de passe (worker/nzonzi-account.js).
      : `<a href="/">Voir les nzonzi</a><form method="post" action="/partenaire/deconnexion" class="nav-logout"><button class="btn secondary" type="submit">Se déconnecter</button></form>`
    : closed
      // Site fermé avant l'ouverture : seulement ce qui reste accessible.
      ? `<a href="/blog">Blog</a>${loginMenu}<a class="btn secondary nav-partner" href="/partenaire/inscription">Vous êtes nzonzi ?</a>`
      : `<a href="/nzonzi">Les nzonzi</a><a href="/#comment">Comment ça marche</a><a href="/blog">Blog</a><a href="/a-propos">À propos</a>${loginMenu}<a class="btn secondary nav-partner" href="/partenaire/inscription">Vous êtes nzonzi ?</a>`;
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="${SEARCH_INDEXING && seo ? 'index,follow' : 'noindex,nofollow'}">
<meta name="theme-color" content="#382D20">
<title>${escapeHtml(fullTitle)}</title>
${seoTags(fullTitle, seo)}
<link rel="icon" type="image/png" href="/assets/favicon.png">
<link rel="apple-touch-icon" href="/assets/icone-apple-180.png">
${app ? '<link rel="manifest" href="/manifest.webmanifest">' : ''}
<meta name="apple-mobile-web-app-title" content="Mon Nzonzi">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="preload" href="/assets/outfit.woff2" as="font" type="font/woff2" crossorigin>
<style>${catalogCss}</style>
</head>
<body>
<a href="#main" class="skip btn">Aller au contenu</a>
${languageSwitch}
<header class="site-header"><nav class="shell" aria-label="Navigation principale">
  <a class="brand" href="/" aria-label="Mon Nzonzi, accueil">${brandLogo()}</a>
  <div class="nav-links">${links}</div>
</nav></header>
${main}
<footer><div class="shell"><a class="brand" href="/" aria-label="Mon Nzonzi, accueil">${brandLogo(true)}</a><span>Une parole qui rassemble.</span><span class="footer-links"><a class="social" href="https://www.instagram.com/monnzonzi/" target="_blank" rel="noopener" aria-label="Mon Nzonzi sur Instagram">${icon('instagram')}<span>@monnzonzi</span></a>${closed ? '' : '<a href="/nzonzi">Les nzonzi</a><a href="/a-propos">À propos</a><a href="/faq">FAQ</a>'}<a href="/blog">Blog</a><a href="/famille">Espace famille</a><a href="/partenaire">Espace nzonzi</a><a class="footer-contact" href="/contact">Contactez-nous</a></span>
<nav class="legal-links" aria-label="Informations légales"><a href="/mentions-legales">Mentions légales</a><a href="/confidentialite">Confidentialité</a><a href="/cgu">Conditions d’utilisation</a></nav></div></footer>
${space === 'admin' || closed ? '' : APP_NAV}
${PWA_REGISTER}
</body></html>`;
}

function pills(values) {
  return `<ul class="pills">${values.map(value => `<li>${escapeHtml(value)}</li>`).join('')}</ul>`;
}
function location(profile) {
  return `<p class="location">${icon('pin')}${escapeHtml(profile.city)} · ${escapeHtml(regionLabel(profile.region))}${flag(regionCountry(profile.region))}</p>`;
}
// Badge « Nzonzi vérifié » : affiché pour tout profil publié, car l'équipe vérifie chaque nzonzi
// avant de valider son profil dans l'admin (pas d'étape supplémentaire).
const VERIFIED_TEXT = 'Profil vérifié par l’équipe Mon Nzonzi avant publication.';
function verifiedBadge() {
  return `<span class="badge verified-badge" title="${VERIFIED_TEXT}">${icon('shield')}Nzonzi vérifié</span>`;
}
// Zone de déplacement sous la ville, seulement si le nzonzi l'a renseignée.
function travelLine(profile) {
  return profile.travelArea ? `<p class="location travel">${icon('car')}Se déplace : ${escapeHtml(profile.travelArea)}</p>` : '';
}
function card(profile, query) {
  return `<article class="card" data-profile="${profile.slug}">
    <div class="card-image">${profileMotion(profile)}${verifiedBadge()}</div>
    <div class="card-content"><h3><a href="/nzonzi/${profile.slug}${query}">${escapeHtml(profile.name)}</a></h3>${location(profile)}${travelLine(profile)}${profile.rating ? ratingLine(profile.rating) : ''}
    ${pills([profile.community, ...profile.languages].filter(Boolean))}
    <p>${escapeHtml(profile.summary)}</p>
    <div class="card-bottom"><div><strong class="price">${profilePrice(profile)}</strong><small>Forfait fiançailles + dot</small></div>
    <span class="more" aria-hidden="true">Voir le profil ${icon('arrow')}</span></div></div>
  </article>`;
}
// Téléphone : langues les plus parlées par les nzonzi inscrits, à toucher au lieu d'écrire (mobile.js).
function quickSearches({ q, region, ethnie }, profiles, home) {
  const count = new Map();
  for (const profile of profiles) for (const language of profile.languages) if (normalize(language) !== 'francais') count.set(language, (count.get(language) || 0) + 1);
  const languages = [...count].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([language]) => language);
  if (languages.length < 2) return '';
  const link = (label, value) => `<a href="${home ? '/' : '/nzonzi'}${value ? '?q=' + encodeURIComponent(value) : ''}${home ? '#nzonzi' : ''}"${normalize(q) === normalize(value) && !region && !ethnie ? ' aria-current="true"' : ''}>${escapeHtml(label)}</a>`;
  return `<nav class="quick m-only" aria-label="Recherche par langue">${link('Tous', '')}${languages.map(language => link(language, language)).join('')}</nav>`;
}
// Annuaire : recherche et cartes, affichés sur l'accueil et sur sa propre page /nzonzi (home = false).
function directorySection(filters, regions, profiles, country = '', home = true) {
  const base = home ? '/#nzonzi' : '/nzonzi';
  const { q, region, ethnie } = filters;
  const words = normalize(q).split(/\s+/).filter(Boolean);
  const filtered = profiles.filter(profile => {
    const searchable = normalize([profile.name, profile.city, profile.region, regionCountry(profile.region), profile.community, ...profile.languages].join(' '));
    return (!region || profile.region === region || regionCountry(profile.region) === region) && matchesEthnie(profile, ethnie)
      && words.every(word => searchable.includes(word));
  });
  const query = filterQuery(filters);
  const results = !profiles.length
    ? `<div class="recruit" aria-labelledby="recruit-title">
      <div class="recruit-copy"><p class="kicker">L’annuaire ouvre ses portes</p>
      <h3 id="recruit-title">Devenez l’un des <strong>premiers nzonzi</strong> de Mon Nzonzi.</h3>
      <p>Vous portez la parole d’une famille aux fiançailles ou à la dot ? Créez votre profil gratuitement : les familles pourront vous trouver dès l’ouverture.</p>
      <ul class="recruit-points">
        <li>${icon('check')} Inscription gratuite, sans engagement</li>
        <li>${icon('check')} Vous fixez votre forfait fiançailles + dot</li>
        <li>${icon('check')} Profil vérifié par notre équipe avant publication</li>
      </ul>
      <a class="btn light" href="/partenaire/profil">Créer mon profil de nzonzi ${icon('arrow')}</a></div>
      <p class="recruit-family">Vous êtes une famille ? Les premiers nzonzi arrivent bientôt. Revenez très vite, ou suivez-nous sur <a href="https://www.instagram.com/monnzonzi/" target="_blank" rel="noopener">Instagram</a>.</p>
    </div>`
    : filtered.length
      ? `<div class="cards">${filtered.map(profile => card(profile, query)).join('')}${query ? '' : `<a class="card invite-card" href="/partenaire/profil"><span class="kicker">Vous êtes nzonzi ?</span><h3>Rejoignez l’annuaire</h3><p>Fiançailles, dot : créez votre profil gratuitement et recevez les demandes des familles.</p><span class="more">Créer mon profil ${icon('arrow')}</span></a>`}</div>`
      : '<div class="panel empty"><h3>Aucun profil pour ces critères</h3><p>Essayez une autre ville, une autre langue ou une autre région.</p><a class="btn secondary" href="' + base + '">Voir tous les nzonzi</a></div>';
  return `<section class="directory" id="nzonzi" aria-labelledby="directory-title"><div class="shell">
  <div class="section-heading"><p class="kicker">L’annuaire</p>${home ? '<h2 id="directory-title">Les <strong>nzonzi</strong></h2>' : '<h1 id="directory-title">Les <strong>nzonzi</strong></h1>'}<p>Chaque profil est vérifié par notre équipe avant d’être publié.</p></div>
  <form class="filters${region || ethnie ? ' open' : ''}" role="search" action="${base}" method="get" aria-label="Rechercher un nzonzi">
    <label class="field search-field">Recherche<span class="searchbox">${icon('search')}<input name="q" type="search" maxlength="100" placeholder="Nom, ville ou langue" value="${escapeHtml(q)}"></span></label>
    <button type="button" class="filter-toggle m-only" aria-label="Filtrer par région ou ethnie" aria-expanded="${Boolean(region || ethnie)}" onclick="this.setAttribute('aria-expanded',this.form.classList.toggle('open'))">${icon('filter')}</button>
    <label class="field more-filter">Pays ou région<select name="region"><option value="">Tous</option>${regionOptions(region, true, country)}</select></label>
    <label class="field more-filter">Ethnie<select name="ethnie"><option value="">Toutes</option>${options(ethnies, ethnie)}</select></label>
    <button type="submit" class="btn more-filter">Rechercher</button>
  </form>
  ${quickSearches(filters, profiles, home)}
  <div class="result-bar" role="status"><span>${filtered.length} profil${filtered.length === 1 ? '' : 's'} ${filtered.length === 1 ? 'trouvé' : 'trouvés'}</span>${query ? '<a class="link" href="' + base + '">Effacer les filtres</a>' : ''}</div>
  ${results}
</div></section>`;
}
// Page /nzonzi : l'annuaire seul, avec sa propre adresse (Google ne peut pas proposer une ancre comme /#nzonzi).
function nzonziListPage(filters, regions, profiles, country = '') {
  return layout('Les nzonzi', `<main id="main">
${directorySection(filters, regions, profiles, country, false)}
</main>`, { seo: { path: '/nzonzi', fullTitle: 'Les nzonzi : trouver un porte-parole près de chez vous · Mon Nzonzi', description: 'Tous les nzonzi vérifiés, par ville, langue et ethnie. Comparez les profils et les prix, puis envoyez votre demande pour vos fiançailles ou votre dot.', jsonLd: [
    breadcrumbs([['Accueil', '/'], ['Les nzonzi', '/nzonzi']]),
  ] } });
}
function directoryPage(filters, regions, profiles, payments = false, country = '') {
  return layout('Trouver un nzonzi pour vos fiançailles et votre dot', `<main id="main">
<section class="hero" aria-labelledby="hero-title"><div class="shell">
  <div class="hero-copy"><p class="kicker">Fiançailles et dot</p>
  <h1 id="hero-title">Trouvez <strong>le nzonzi</strong> de votre famille.</h1>
  <p class="lead">Un porte-parole qui parle vos langues et connaît vos coutumes, des fiançailles à la dot, près de chez vous.</p>
  <div class="hero-actions"><a class="btn" href="/partenaire/inscription">S’inscrire en tant que nzonzi ${icon('arrow')}</a><a class="btn outline-light" href="#nzonzi">Trouver un nzonzi</a><a class="link" href="#comment">Comment ça marche ?</a></div></div>
  <figure class="hero-art">${motionScene}
    <figcaption>Une parole qui rassemble.</figcaption>
    <button class="motion-replay" type="button" aria-label="Rejouer l’animation" title="Rejouer l’animation">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1.7 7.1M4 10V4m0 6h6"/></svg>
    </button>
  </figure>
  <script>
    const replay = document.querySelector('.motion-replay');
    const scene = replay.closest('.hero-art').querySelector('.motion-scene');
    replay.addEventListener('click', () => {
      for (const animation of scene.getAnimations({subtree:true})) {
        animation.currentTime = 0;
        animation.play();
      }
    });
  </script>
</div></section>
${directorySection(filters, regions, profiles, country)}
<section class="method" id="comment" aria-labelledby="method-title"><div class="shell">
  <div class="section-heading"><p class="kicker">Simple et sans engagement</p><h2 id="method-title">Comment <strong>ça marche ?</strong></h2></div>
  <ol class="steps">
    <li><h3>Cherchez</h3><p>Filtrez par région, langue ou ethnie.</p></li>
    <li><h3>Choisissez</h3><p>Lisez sa présentation, ses prestations et son forfait fiançailles + dot.</p></li>
    <li><h3>Contactez</h3><p>Échangez avec le nzonzi pour préparer votre cérémonie.</p></li>
  </ol>
</div></section>
${trustStrip(payments)}
<section class="about" aria-labelledby="about-title"><div class="shell about-grid">
  <div><p class="kicker">Fiançailles et dot</p><h2 id="about-title">Le nzonzi, <strong>porte-parole</strong> de votre famille</h2>
    <p>Dans les familles congolaises, ce sont les nzonzi qui parlent au nom des familles pendant les <a href="/blog/fiancailles-congolaises-pre-dot">fiançailles</a> (on dit aussi présentation ou pré-dot) et la <a href="/blog/la-dot-c-est-quoi">cérémonie de la dot</a>. Ils présentent la famille, discutent la liste de la dot et mènent la négociation avec respect. Cet art de la parole porte un nom : le <a href="/blog/c-est-quoi-le-kinzonzi">kinzonzi</a>.</p>
    <p>Loin du pays, l’oncle ou l’aîné qui tenait ce rôle n’est pas toujours là. Mon Nzonzi vous aide à trouver un nzonzi qui parle vos langues (lingala, kikongo, tshiluba, swahili, français…) et connaît vos coutumes. La plupart des familles gardent le même nzonzi des fiançailles à la dot.</p>
    <p><a href="/blog/c-est-quoi-un-nzonzi">En savoir plus sur le rôle du nzonzi</a> · <a href="/faq">Questions fréquentes</a></p></div>
</div></section>
${blogTeaser()}
${profiles.length ? `<section class="join" aria-labelledby="join-title"><div class="shell">
  <div><h2 id="join-title">Vous êtes <strong>nzonzi ?</strong></h2><p>Vous accompagnez les familles aux fiançailles et à la dot ? Créez votre profil gratuitement. Il apparaît dans l’annuaire après notre validation.</p></div>
  <a class="btn light" href="/partenaire/profil">Créer mon profil ${icon('arrow')}</a>
</div></section>` : ''}
</main>`, { seo: { path: '/', fullTitle: 'Mon Nzonzi · Trouver un nzonzi pour vos fiançailles et votre dot', description: 'Trouvez un nzonzi, porte-parole de votre famille pour les fiançailles et la dot : profils vérifiés, langues et prix affichés, près de chez vous.', jsonLd: [
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Mon Nzonzi', alternateName: ['MonNzonzi', 'mon-nzonzi.fr'], url: SITE_ORIGIN + '/', inLanguage: 'fr-FR', publisher },
  ] } });
}

// Bandeau de réassurance de l'accueil. Le paiement sécurisé n'est annoncé que si les paiements sont ouverts à tous.
function trustStrip(payments) {
  const items = [
    ['shield', 'Profils vérifiés', 'Chaque nzonzi est relu et validé par notre équipe avant d’apparaître sur le site.'],
    payments
      ? ['card', 'Paiement sécurisé', 'Paiement par carte avec Stripe. L’argent est versé au nzonzi seulement après la cérémonie, une fois confirmée par la famille.']
      : ['gift', 'Gratuit et sans engagement', 'Envoyer une demande à un nzonzi est gratuit et ne vous engage à rien.'],
    ['star', 'Avis vérifiés', 'Seules les familles accompagnées par un nzonzi peuvent laisser un avis.'],
    ['mail', 'Une équipe à l’écoute', 'Une question ? Écrivez-nous à <a href="mailto:contact@mon-nzonzi.fr">contact@mon-nzonzi.fr</a>.'],
  ];
  return `<section class="trust" aria-labelledby="trust-title"><div class="shell">
  <h2 id="trust-title" class="sr-only">En toute confiance</h2>
  <ul class="trust-list">${items.map(([name, title, text]) => `<li><span class="trust-icon">${icon(name)}</span><div><h3>${title}</h3><p>${text}</p></div></li>`).join('')}</ul>
</div></section>`;
}
function aboutPage() {
  const description = 'Mon Nzonzi est la plateforme pensée pour la diaspora qui met en relation les familles et les nzonzi pour les fiançailles et la dot.';
  return layout('À propos', `<main class="legal about-page" id="main"><div class="shell">
  <p class="kicker">À propos</p>
  <h1>À propos de <strong>Mon Nzonzi</strong></h1>
  <p class="lead">${description}</p>
  <p>Elle est née d’une volonté simple : perpétuer nos traditions auprès de la nouvelle génération, pour que rien ne se perde.</p>
  <p>Loin du pays, il n’est pas toujours facile de trouver la bonne personne pour porter la parole de sa famille. Sur Mon Nzonzi, vous trouvez un nzonzi vérifié, vous consultez les avis d’autres familles et vous lui écrivez directement.</p>
  <div class="hero-actions about-actions"><a class="btn" href="/nzonzi">Trouver un nzonzi ${icon('arrow')}</a><a class="btn secondary" href="/partenaire/inscription">Devenir nzonzi</a></div>
</div></main>`, { seo: { path: '/a-propos', description, jsonLd: [
    { '@context': 'https://schema.org', '@type': 'AboutPage', name: 'À propos de Mon Nzonzi', url: SITE_ORIGIN + '/a-propos', inLanguage: 'fr-FR', description, publisher },
    breadcrumbs([['Accueil', '/'], ['À propos', '/a-propos']]),
  ] } });
}

// Page /faq (liée depuis le pied de page) : questions affichées et en données structurées FAQPage.
function faqPage() {
  const description = 'Questions fréquentes sur Mon Nzonzi : rôle du nzonzi, prix, fiançailles et dot, contact et vérification des profils.';
  return layout('Questions fréquentes', `<main class="legal faq-page" id="main"><div class="shell">
  <p class="kicker">FAQ</p>
  <h1>Questions <strong>fréquentes</strong></h1>
  <div class="faq">${homeFaq.map(item => `<h2${item.id ? ` id="${item.id}"` : ''}>${escapeHtml(item.q)}</h2><p>${escapeHtml(item.a)}</p>`).join('')}</div>
  <p class="faq-more">Une autre question ? Écrivez-nous à <a href="mailto:contact@mon-nzonzi.fr">contact@mon-nzonzi.fr</a>.</p>
  <div class="about-actions"><a class="btn" href="/nzonzi">Trouver un nzonzi ${icon('arrow')}</a></div>
</div></main>`, { seo: { path: '/faq', description, jsonLd: [
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: homeFaq.map(item => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })) },
    breadcrumbs([['Accueil', '/'], ['Questions fréquentes', '/faq']]),
  ] } });
}
// Questions fréquentes (page /faq).
const homeFaq = [
  { q: 'Qu’est-ce qu’un nzonzi ?', a: 'Le nzonzi est le porte-parole d’une famille congolaise pendant les fiançailles et la cérémonie de dot. Il présente la famille, discute la liste de la dot et mène la négociation avec le nzonzi de l’autre famille, dans le respect des coutumes.' },
  { q: 'Combien coûte un nzonzi ?', a: 'Chaque nzonzi fixe librement son forfait pour les fiançailles et la dot. Le prix affiché sur sa fiche inclut la commission de Mon Nzonzi. Pour une seule des deux cérémonies, le nzonzi adapte son prix en répondant à votre demande.' },
  { q: 'Peut-on garder le même nzonzi pour les fiançailles et la dot ?', a: 'Oui, c’est le plus courant. Dans votre demande, vous choisissez les fiançailles, la dot ou les deux : le même nzonzi vous accompagne alors du début à la fin.' },
  { q: 'Comment contacter un nzonzi ?', a: 'Choisissez un profil dans l’annuaire et envoyez votre demande depuis sa fiche. Vous créez un compte famille avec votre e-mail pour suivre sa réponse et échanger avec lui.' },
  { id: 'verification', q: 'Les profils sont-ils vérifiés ?', a: 'Oui. Chaque nzonzi est vérifié et validé par l’équipe Mon Nzonzi avant d’apparaître dans l’annuaire. C’est ce que signifie le badge « Nzonzi vérifié » affiché sur son profil.' },
];
// Blog pédagogique : /blog et /blog/<slug> (contenu dans worker/blog.js).
const blogDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' });
const blogArt = {
  calendar: '<rect x="110" y="60" width="180" height="150" rx="14"/><path d="M110 100h180M150 46v28M250 46v28"/><path d="M138 126h16m20 0h16m20 0h16m20 0h16M138 154h16m20 0h16M138 182h16m20 0h16"/><path d="M238 192c-14-10-24-18-24-28a12 12 0 0 1 24-4 12 12 0 0 1 24 4c0 10-10 18-24 28Z"/>',
  voices: '<circle cx="132" cy="150" r="34"/><circle cx="268" cy="150" r="34"/><path d="M84 240c0-40 22-62 48-62s48 22 48 62M220 240c0-40 22-62 48-62s48 22 48 62"/><path d="M150 52h100a20 20 0 0 1 20 20v18a20 20 0 0 1-20 20h-38l-12 14-12-14h-38a20 20 0 0 1-20-20V72a20 20 0 0 1 20-20Z"/><path d="M168 81h12m14 0h12m14 0h12"/>',
  circle: '<circle cx="200" cy="130" r="88" stroke-dasharray="2 10"/><circle cx="200" cy="130" r="56"/><circle cx="200" cy="42" r="14"/><circle cx="200" cy="218" r="14"/><circle cx="112" cy="130" r="14"/><circle cx="288" cy="130" r="14"/><path d="M186 124h28M186 136h18"/>',
  gift: '<rect x="128" y="96" width="144" height="112" rx="10"/><path d="M118 96h164v-26H118zM200 70v138"/><path d="M200 70c-10-26-46-34-50-12-3 16 26 16 50 12Zm0 0c10-26 46-34 50-12 3 16-26 16-50 12Z"/><path d="M80 210h240"/>',
  steps: '<path d="M60 196h70v-40h70v-40h70V76h70" /><circle cx="95" cy="176" r="8"/><circle cx="165" cy="136" r="8"/><circle cx="235" cy="96" r="8"/><circle cx="305" cy="56" r="8"/><path d="M60 216h280"/>',
  door: '<path d="M150 214V64a10 10 0 0 1 10-10h80a10 10 0 0 1 10 10v150"/><path d="M120 214h160"/><circle cx="228" cy="138" r="6"/><path d="M170 84h60v40h-60zM170 150h60v40h-60"/><path d="M290 110c14 8 22 20 22 34M306 92c22 12 34 32 34 54"/>',
  people: '<circle cx="200" cy="96" r="30"/><path d="M146 210c0-46 24-72 54-72s54 26 54 72"/><circle cx="110" cy="126" r="22"/><path d="M70 214c0-34 18-54 40-54 12 0 22 5 29 15"/><circle cx="290" cy="126" r="22"/><path d="M330 214c0-34-18-54-40-54-12 0-22 5-29 15"/>',
};
const blogAccents = { calendar: 'var(--brun)', door: 'var(--bordeaux)', voices: 'var(--olive)', circle: 'var(--brun)', gift: 'var(--bordeaux)', steps: 'var(--olive)', people: 'var(--brun)' };
function articleArt(article) {
  return `<div class="article-art" style="background:${blogAccents[article.art] || 'var(--olive)'}"><svg viewBox="0 0 400 240" fill="none" stroke="var(--blanc)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${blogArt[article.art] || ''}</svg></div>`;
}
function articleCard(article, headingLevel = 'h3') {
  return `<article class="card article-card">${articleArt(article)}
    <div class="card-content"><span class="kicker">${escapeHtml(article.kicker)}</span><${headingLevel}><a href="/blog/${article.slug}">${escapeHtml(article.title)}</a></${headingLevel}>
    <p>${escapeHtml(article.description)}</p>
    <div class="card-bottom"><small>${article.minutes} min de lecture</small><span class="more" aria-hidden="true">Lire ${icon('arrow')}</span></div></div>
  </article>`;
}
const publisher = { '@type': 'Organization', name: 'Mon Nzonzi', url: SITE_ORIGIN + '/', logo: SITE_ORIGIN + '/assets/favicon.png', sameAs: ['https://www.instagram.com/monnzonzi/'] };
export function breadcrumbs(items) {
  return { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, path], index) => ({ '@type': 'ListItem', position: index + 1, name, item: SITE_ORIGIN + path })) };
}
function blogIndexPage() {
  const description = 'Nzonzi, kinzonzi, dot, étapes du mariage en RDC : nos articles pour comprendre les traditions du mariage congolais et bien préparer votre cérémonie.';
  return layout('Blog', `<main class="blog" id="main"><div class="shell">
  <div class="section-heading blog-head"><p class="kicker">Le blog</p><h1>Comprendre <strong>la dot</strong> et le kinzonzi</h1>
  <p class="lead">Des explications simples sur les traditions du mariage congolais. Chaque famille a ses coutumes : ces articles donnent des repères, pas des règles.</p></div>
  <div class="cards">${blogArticles.map(article => articleCard(article, 'h2')).join('')}</div>
</div></main>`, { seo: { path: '/blog', description, fullTitle: 'Blog : comprendre la dot et le kinzonzi · Mon Nzonzi', jsonLd: [
    { '@context': 'https://schema.org', '@type': 'Blog', name: 'Le blog Mon Nzonzi', url: SITE_ORIGIN + '/blog', inLanguage: 'fr-FR', description, publisher,
      blogPost: blogArticles.map(article => ({ '@type': 'BlogPosting', headline: article.title, url: SITE_ORIGIN + '/blog/' + article.slug, datePublished: article.published })) },
    breadcrumbs([['Accueil', '/'], ['Blog', '/blog']]),
  ] } });
}
function articlePage(article) {
  const path = '/blog/' + article.slug;
  const updated = article.updated || article.published;
  const related = article.related.map(slug => blogArticles.find(entry => entry.slug === slug)).filter(Boolean);
  return layout(article.title, `<main class="article" id="main"><div class="shell">
  <a class="back" href="/blog">${icon('back')} Tous les articles</a>
  <article>
    <header class="article-head"><p class="kicker">${escapeHtml(article.kicker)}</p><h1>${escapeHtml(article.title)}</h1>
      <p class="lead">${escapeHtml(article.lead)}</p>
      <p class="article-meta"><time datetime="${article.published}">${blogDate.format(new Date(article.published + 'T12:00:00Z'))}</time>${article.updated ? ` · Mis à jour le <time datetime="${article.updated}">${blogDate.format(new Date(article.updated + 'T12:00:00Z'))}</time>` : ''} · ${article.minutes} min de lecture · L’équipe Mon Nzonzi</p></header>
    <aside class="takeaways" aria-label="À retenir"><h2>À retenir</h2><ul>${article.takeaways.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul></aside>
    <div class="article-body">${article.body}</div>
    <section class="faq" aria-labelledby="faq-title"><h2 id="faq-title">Questions fréquentes</h2>
      ${article.faq.map(item => `<h3>${escapeHtml(item.q)}</h3><p>${escapeHtml(item.a)}</p>`).join('')}</section>
    <p class="article-note">Les coutumes varient d’une famille, d’une région et d’une communauté à l’autre. Cet article donne des repères généraux : en cas de doute, la parole des aînés de votre famille passe avant tout.</p>
  </article>
  <section class="article-cta"><div><h2>Besoin d’un <strong>nzonzi ?</strong></h2><p>Trouvez un porte-parole qui parle vos langues et connaît vos coutumes, près de chez vous.</p></div>
    <a class="btn light" href="/nzonzi">Voir les nzonzi ${icon('arrow')}</a></section>
  <section class="related" aria-labelledby="related-title"><h2 id="related-title">À lire aussi</h2><div class="cards">${related.map(entry => articleCard(entry)).join('')}</div></section>
</div></main>`, { seo: { path, description: article.description, fullTitle: article.seoTitle, type: 'article', jsonLd: [
    { '@context': 'https://schema.org', '@type': 'Article', headline: article.title, description: article.description, inLanguage: 'fr-FR',
      datePublished: article.published, dateModified: updated, mainEntityOfPage: SITE_ORIGIN + path, image: SITE_ORIGIN + '/assets/partage.png',
      author: { '@type': 'Organization', name: 'Mon Nzonzi', url: SITE_ORIGIN + '/' }, publisher },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: article.faq.map(item => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })) },
    breadcrumbs([['Accueil', '/'], ['Blog', '/blog'], [article.title, path]]),
  ] } });
}
function blogTeaser() {
  return `<section class="blog-teaser" aria-labelledby="blog-teaser-title"><div class="shell">
  <div class="section-heading"><p class="kicker">Le blog</p><h2 id="blog-teaser-title">Comprendre <strong>la dot</strong></h2><p>Nzonzi, kinzonzi, liste de la dot, étapes du mariage : des repères simples pour bien préparer votre cérémonie.</p></div>
  <div class="cards">${blogArticles.slice(0, 3).map(article => articleCard(article)).join('')}</div>
  <p class="blog-more"><a class="link" href="/blog">Tous les articles</a></p>
</div></section>`;
}
// Plan du site pour les moteurs de recherche (pages publiques seulement).
function sitemap(profiles, env) {
  const latest = blogArticles.map(article => article.updated || article.published).sort().at(-1);
  const entries = [['/', null], ['/nzonzi', null], ['/partenaire/inscription', null], ['/a-propos', null], ['/faq', null], ['/contact', null], ...(plannerOpen(env) ? [['/boutique', null]] : []), ['/blog', latest], ...blogArticles.map(article => ['/blog/' + article.slug, article.updated || article.published]), ...profiles.map(profile => ['/nzonzi/' + profile.slug, null])];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map(([path, date]) => `  <url><loc>${SITE_ORIGIN}${escapeHtml(path)}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`;
}
function robotsTxt() {
  return SEARCH_INDEXING
    ? `User-agent: *\nAllow: /partenaire/inscription\nDisallow: /partenaire\nDisallow: /api/\nDisallow: /cdn-cgi/\n\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`
    : 'User-agent: *\nDisallow: /\n';
}

// Envoi d'emails par Brevo (API transactionnelle). Rien n'est envoyé tant que
// BREVO_API_KEY et BREVO_SENDER_EMAIL ne sont pas définis (secrets du Worker).
export function mailEnabled(env) {
  return Boolean(env?.BREVO_API_KEY && env?.BREVO_SENDER_EMAIL);
}
export function adminEmails(env) {
  return [...new Set(String(env?.NZOZI_ADMIN_EMAILS || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean))];
}
// Mise en page commune des emails (styles en ligne, compatibles messageries).
const mailColors = { brun: '#382D20', bordeaux: '#8C3D20', olive: '#726B4F', fond: '#F6F4EF', carte: '#FFFDF8', ligne: '#DAD6CA' };
export function mailButton(label, href, secondary = false) {
  const style = secondary
    ? `display:inline-block;padding:12px 22px;border-radius:999px;border:1px solid ${mailColors.brun};color:${mailColors.brun};text-decoration:none;font-weight:bold;font-size:15px`
    : `display:inline-block;padding:13px 24px;border-radius:999px;background:${mailColors.bordeaux};color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px`;
  return `<a href="${escapeHtml(href)}" style="${style}">${escapeHtml(label)}</a>`;
}
export function mailDetails(rows) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin:18px 0;background:${mailColors.fond};border-radius:14px">`
    + rows.filter(([, value]) => value).map(([label, value]) => `<tr><td style="padding:10px 16px;color:${mailColors.olive};font-size:13px;width:130px;vertical-align:top">${escapeHtml(label)}</td><td style="padding:10px 16px;font-size:15px;color:${mailColors.brun};font-weight:bold">${escapeHtml(value)}</td></tr>`).join('')
    + '</table>';
}
function mailLayout(inner) {
  return `<!doctype html><html lang="fr"><body style="margin:0;padding:0;background:${mailColors.fond}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${mailColors.fond};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${mailColors.carte};border-radius:20px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:${mailColors.brun}">
<tr><td style="background:${mailColors.bordeaux};padding:22px 28px;color:#ffffff;font-size:26px;font-weight:bold;letter-spacing:-0.5px">MonNzonzi</td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.6">${inner}</td></tr>
<tr><td style="background:${mailColors.brun};padding:18px 28px;color:#D9D5C8;font-size:12px;line-height:1.5">Mon Nzonzi · Une parole qui rassemble.<br>mon-nzonzi.fr</td></tr>
</table></td></tr></table></body></html>`;
}
function textToHtml(text) {
  return text.split(/\n{2,}/).map(block => `<p style="margin:0 0 14px">${escapeHtml(block).replace(/\n/g, '<br>')}</p>`).join('');
}
// Langue des emails : le choix fait sur le site (cookie mnz_langue) est gardé avec l'adresse email (table mail_languages),
// car beaucoup d'emails partent sans que le destinataire soit sur le site. Le français, langue par défaut, n'est pas enregistré.
export async function rememberLanguage(env, request, ...emails) {
  const lang = chosenLanguage(request);
  if (!lang || !env?.DB) return;
  for (const email of new Set(emails.map(value => String(value || '').trim().toLowerCase()).filter(Boolean))) {
    try {
      if (lang === 'fr') await env.DB.prepare('DELETE FROM mail_languages WHERE email = ?').bind(email).run();
      else await env.DB.prepare('INSERT INTO mail_languages (email, lang, updated_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET lang = excluded.lang, updated_at = excluded.updated_at WHERE lang != excluded.lang').bind(email, lang, new Date().toISOString()).run();
    } catch { /* table absente : les emails restent en français */ }
  }
}
export async function mailLanguage(env, email) {
  try { return (await env.DB.prepare('SELECT lang FROM mail_languages WHERE email = ?').bind(email).first())?.lang || 'fr'; } catch { return 'fr'; }
}
// team : email destiné à l'équipe, toujours en français. lang : langue imposée (celle de la page, pour un code demandé à l'instant).
// keep : textes écrits par une personne, jamais traduits.
// push : adresse (chemin du site) d'une notification envoyée en même temps sur les téléphones des destinataires
// qui les ont activées (worker/push.js). Seulement pour les nouvelles demandes, messages, réservations et rendez-vous.
export async function sendMail(env, mail) {
  const phones = mail.push && !mail.team ? notifyPhones(env, mail) : null;
  try { return await sendMailOnly(env, mail); } finally { if (phones) await phones; }
}
// Le texte de la notification est l'objet de l'email, dans la langue du destinataire.
async function notifyPhones(env, { to, subject, push, lang, keep = [] }) {
  const recipients = [...new Set(to.map(email => String(email || '').trim().toLowerCase()).filter(Boolean))];
  await Promise.all(recipients.map(async email => {
    const language = lang || await mailLanguage(env, email);
    const body = language === 'fr' ? subject : translateMail({ subject, text: '', html: '' }, language, keep).subject;
    await sendPush(env, [email], { title: 'Mon Nzonzi', body, url: push });
  })).catch(() => {});
}
async function sendMailOnly(env, { to, subject, text, html: inner, replyTo, bcc = [], headers, team = false, lang, keep = [] }) {
  if (!mailEnabled(env)) return false;
  const recipients = [...new Set(to.map(email => email.trim().toLowerCase()).filter(Boolean))];
  if (!recipients.length) return false;
  const hidden = [...new Set(bcc.map(email => email.trim().toLowerCase()))].filter(email => email && !recipients.includes(email));
  const html = mailLayout(inner || textToHtml(text));
  const language = team || recipients.length !== 1 ? 'fr' : lang || await mailLanguage(env, recipients[0]);
  if (language !== 'fr') {
    const sent = await postMail(env, { recipients, ...translateMail({ subject, text, html }, language, keep), replyTo, headers });
    // La copie de l'équipe part à part, en français.
    if (sent && hidden.length) await postMail(env, { recipients: hidden, subject, text, html, replyTo });
    return sent;
  }
  return postMail(env, { recipients, subject, text, html, replyTo, hidden, headers });
}
async function postMail(env, { recipients, subject, text, html, replyTo, hidden = [], headers }) {
  const body = {
    sender: { name: 'Mon Nzonzi', email: env.BREVO_SENDER_EMAIL },
    to: recipients.map(email => ({ email })),
    subject, textContent: text, htmlContent: html,
  };
  if (replyTo) body.replyTo = replyTo;
  if (hidden.length) body.bcc = hidden.map(email => ({ email }));
  if (headers) body.headers = headers;
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    return response.ok;
  } catch {
    return false;
  }
}

const VENUES = ['Salle de réception', 'Domicile familial', 'Autre lieu', 'Pas encore défini'];
const ADDRESS_VENUES = ['Salle de réception', 'Domicile familial'];
function venueLabel(venue, city) {
  if (!venue || venue === 'Pas encore défini') return city + (venue ? ' (lieu pas encore défini)' : '');
  return venue + ' · ' + city;
}
function contactForm(profile, url, state) {
  const values = state.values || {};
  const family = state.family || null;
  const firstName = escapeHtml(profile.name.split(' ')[0]);
  const name = values.name ?? family?.name ?? '';
  const phone = values.phone ?? family?.phone ?? '';
  return `${state.error ? `<div class="feedback error" role="alert">${escapeHtml(state.error)}</div>` : ''}
        <form method="post" action="${url}#contact"${state.error || state.welcome ? ' data-reprise' : ''}>
          <h2 id="contact-title">Contacter ${firstName}</h2>
          <p class="muted">${state.masked ? `Votre demande est transmise à ${firstName}, qui vous répond sur Mon Nzonzi.` : `Votre message est envoyé par email à ${firstName}, qui vous répond directement.`}</p>
          ${family ? `<p class="family-who">Connecté·e avec <strong>${escapeHtml(family.email)}</strong> · <a class="link" href="/famille">Mon espace famille</a></p>${state.welcome ? `<div class="feedback" role="status">Votre compte est prêt. Vérifiez votre demande, cochez la case, puis cliquez sur « Envoyer ».</div>` : ''}` : `<p class="family-who">Pour envoyer votre demande, un <strong>compte famille</strong> gratuit est demandé. Vous y suivez ensuite vos demandes et votre réservation. <a class="link" href="/famille/connexion?suite=${encodeURIComponent('/nzonzi/' + profile.slug)}">J’ai déjà un compte</a></p>`}
          <input type="hidden" name="reference" value="${values.reference || crypto.randomUUID()}">
          <div class="hp" aria-hidden="true"><label>Ne pas remplir<input name="site" tabindex="-1" autocomplete="off"></label></div>
          <div class="two-fields">
            <label class="field">Votre nom<input name="nom" maxlength="100" autocomplete="name" required value="${escapeHtml(name)}"></label>
            <label class="field"><span>Téléphone <span class="optional">(facultatif)</span></span><input name="telephone" type="tel" maxlength="40" autocomplete="tel" value="${escapeHtml(phone)}"></label>
          </div>
          <label class="field">Pays de la cérémonie<select name="pays" required>${options(COUNTRIES, values.country || regionCountry(profile.region) || 'France')}</select></label>
          <div class="two-fields venue-row">
            <label class="field">Ville de la cérémonie<input name="ville" maxlength="100" required value="${escapeHtml(values.city || '')}"></label>
            <label class="field">Lieu<select name="lieu" required><option value="">Choisir</option>${options(VENUES, values.venue || '')}</select></label>
          </div>
          <label class="field" id="address-field"${ADDRESS_VENUES.includes(values.venue) ? '' : ' hidden'}><span id="address-label">${values.venue === 'Domicile familial' ? 'Adresse du domicile' : 'Adresse de la salle'}</span><input name="adresse" maxlength="200" autocomplete="street-address" placeholder="Numéro, rue, code postal" value="${escapeHtml(values.address || '')}"></label>
          <fieldset class="field ceremony-choice"><legend>Pour quelle cérémonie ?</legend>
            <div class="choice-row">${Object.entries(CEREMONY_TYPES).map(([value, label]) => `<label class="choice"><input type="radio" name="ceremonie" value="${value}" required${values.type === value ? ' checked' : ''}><span>${label}</span></label>`).join('')}</div>
          </fieldset>
          <div class="two-fields ceremony-dates">
            <label class="field" id="engagement-date"${values.type === 'fiancailles' || values.type === 'both' ? '' : ' hidden'}><span>Date des fiançailles <span class="optional">(facultatif)</span></span><input type="date" name="date_fiancailles" min="${todayInParis()}" value="${escapeHtml((values.type === 'fiancailles' ? values.date : values.engagementDate) || '')}"></label>
            <label class="field" id="dot-date"${values.type === 'fiancailles' ? ' hidden' : ''}><span>Date de la dot <span class="optional">(facultatif)</span></span><input type="date" name="date" min="${todayInParis()}" value="${escapeHtml((values.type === 'fiancailles' ? '' : values.date) || '')}"></label>
          </div>
          <label class="field">Votre message<textarea name="message" maxlength="2000" required placeholder="Présentez votre famille et votre projet de cérémonie.">${escapeHtml(values.message || '')}</textarea></label>
          ${state.masked ? `<p class="muted">Pour votre sécurité, votre email et votre téléphone ne sont transmis à ${firstName} qu’après la réservation (paiement sur Mon Nzonzi). Inutile de les écrire dans le message.</p>` : ''}
          <label class="check"><input type="checkbox" name="accord" value="oui" required${values.consent ? ' checked' : ''}><span>J’accepte que mes coordonnées et mon message soient transmis à ${firstName} et à l’équipe Mon Nzonzi. <a href="/confidentialite" target="_blank">En savoir plus</a></span></label>
          <button class="btn" type="submit">${family ? 'Envoyer' : 'Créer mon compte et continuer'} ${icon('arrow')}</button>
          <div class="form-steps">${['Quelle cérémonie ?', 'Quand et où ?', `Votre message à ${firstName}`].map((title, i) => `<div class="step-head"><p class="step-count">Étape ${i + 1} sur 3</p><div class="step-bar" aria-hidden="true"><i style="width:${[33, 66, 100][i]}%"></i></div><h3 tabindex="-1">${title}</h3></div>`).join('')}
            <div class="step-nav"><button type="button" class="btn secondary" data-avant>Retour</button><button type="button" class="btn" data-suite>Continuer</button></div></div>
        </form>
        <script>
        (() => {
          const venue = document.querySelector('select[name="lieu"]');
          const field = document.getElementById('address-field');
          const input = field.querySelector('input');
          const label = document.getElementById('address-label');
          const sync = () => {
            const show = venue.value === 'Salle de réception' || venue.value === 'Domicile familial';
            field.hidden = !show; input.required = show;
            label.textContent = venue.value === 'Domicile familial' ? 'Adresse du domicile' : 'Adresse de la salle';
          };
          venue.addEventListener('change', sync);
          // Dates à demander selon la cérémonie choisie.
          const kinds = [...document.querySelectorAll('input[name="ceremonie"]')];
          const syncDates = () => {
            const kind = (kinds.find(k => k.checked) || {}).value || '';
            document.getElementById('engagement-date').hidden = !(kind === 'fiancailles' || kind === 'both');
            document.getElementById('dot-date').hidden = kind === 'fiancailles';
          };
          for (const k of kinds) k.addEventListener('change', syncDates);
          // Brouillon gardé dans ce navigateur pendant la création du compte famille (effacé après l'envoi).
          const form = venue.form; const key = 'mnz-demande:${profile.slug}';
          const names = ['nom', 'telephone', 'pays', 'ville', 'lieu', 'adresse', 'date', 'date_fiancailles', 'message'];
          try {
            const draft = JSON.parse(localStorage.getItem(key) || 'null');
            if (draft) for (const n of names) { const el = form.elements.namedItem(n); if (el && draft[n] && (!el.value || n === 'message' || n === 'lieu' || n === 'pays')) el.value = draft[n]; }
            if (draft?.ceremonie && !kinds.some(k => k.checked)) for (const k of kinds) k.checked = k.value === draft.ceremonie;
          } catch {}
          sync(); syncDates();
          const save = () => { try { localStorage.setItem(key, JSON.stringify({ ...Object.fromEntries(names.map(n => [n, form.elements.namedItem(n)?.value || ''])), ceremonie: (kinds.find(k => k.checked) || {}).value || '' })); } catch {} };
          form.addEventListener('input', save); form.addEventListener('submit', save);
          // Téléphone : le même formulaire en trois étapes (l'ordinateur garde le formulaire entier).
          if (document.body.classList.contains('app') && matchMedia('(max-width:720px)').matches) {
            const q = s => form.querySelector(s), box = q('.form-steps');
            const heads = [...box.querySelectorAll('.step-head')], nav = box.querySelector('.step-nav'), send = q('button[type="submit"]');
            const [back, next] = nav.children;
            const parts = [[q('.ceremony-choice')], [q('.ceremony-dates'), form.elements.pays.closest('.field'), q('.venue-row'), field], [form.elements.nom.closest('.two-fields'), form.elements.message.closest('.field'), ...form.querySelectorAll(':scope > .muted, :scope > .family-who, :scope > .feedback'), q('.check')]];
            const steps = parts.map((list, i) => { const step = document.createElement('div'); step.className = 'form-step'; step.append(heads[i], ...list); form.append(step); return step; });
            nav.append(send); form.append(nav);
            let now = 0;
            const invalid = i => [...steps[i].querySelectorAll('input,select,textarea')].find(x => !x.checkValidity());
            const go = (i, focus) => { now = i; steps.forEach((s, n) => { s.hidden = n !== i; }); back.hidden = !i; next.hidden = i === 2; send.hidden = i !== 2; form.closest('.contact').scrollTop = 0; if (focus) heads[i].querySelector('h3').focus({ preventScroll: true }); };
            const forward = () => { const bad = invalid(now); if (bad) bad.reportValidity(); else go(now + 1, true); };
            next.addEventListener('click', forward);
            back.addEventListener('click', () => go(now - 1, true));
            form.addEventListener('keydown', e => { if (e.key === 'Enter' && now < 2 && e.target.matches('input')) { e.preventDefault(); forward(); } });
            form.addEventListener('invalid', e => { const i = steps.findIndex(s => s.contains(e.target)); if (i >= 0 && i < now) go(i); }, true);
            go('reprise' in form.dataset ? [0, 1].find(i => invalid(i)) ?? 2 : 0);
          }
        })();
        </script>`;
}

function contactSection(profile, url, state, env) {
  const firstName = escapeHtml(profile.name.split(' ')[0]);
  const body = state.sent
    ? `<h2 id="contact-title">Contacter ${firstName}</h2><div class="feedback" role="status"><p><strong>Merci, votre demande a été envoyée.</strong></p><p>${paymentsPublic(env) ? `${firstName} vous répondra sur Mon Nzonzi.` : `${firstName} vous répondra directement par email.`} Vous pouvez la suivre dans votre espace famille.</p><p><a class="btn secondary" href="/famille">Mon espace famille</a></p></div><script>try{localStorage.removeItem('mnz-demande:${profile.slug}')}catch{}</script>`
    : mailEnabled(env)
      ? contactForm(profile, url, { ...state, masked: state.masked ?? paymentsPublic(env) })
      : `<h2 id="contact-title">Contacter ${firstName}</h2><p class="muted">La prise de contact en ligne ouvre très bientôt.</p>`;
  return `<section class="panel contact" id="contact" aria-labelledby="contact-title">
        <a class="sheet-close m-only" href="#main">${icon('back')} Revenir à la fiche</a>
        <p class="kicker">Forfait fiançailles + dot</p><strong class="price">${profilePrice(profile)}</strong>
        <p>Commission incluse.${profile.duration ? ' Durée : ' + escapeHtml(profile.duration) + '.' : ''} Déplacements à convenir. Pour une seule des deux cérémonies, ${firstName} adapte son prix en répondant à votre demande.</p>
        ${paymentsPublic(env) ? `<details class="pay-how"><summary>Comment se passe le paiement ?</summary>${paymentStepsHtml()}</details>` : ''}
        ${plannerGift(env) ? '<p class="gift-note"><strong>Offert avec votre réservation</strong> : notre planner organisation dot, pour préparer les fiançailles et la dot. <a class="link" href="/boutique">Voir le planner</a></p>' : ''}
        ${body}
      </section>`;
}
function profileDetails(profile) {
  const block = (title, value) => value ? `<h3>${title}</h3><p>${escapeHtml(value)}</p>` : '';
  return `${profile.services.length ? `<h3>Prestations</h3><ul>${profile.services.map(service => `<li>${escapeHtml(service)}</li>`).join('')}</ul>` : ''}
        ${block('Expérience', profile.experience ? profile.experience + (profile.experience === '1' ? ' an' : ' ans') : '')}
        <h3>Se déplace</h3><p>${escapeHtml(profile.travel)}</p>
        ${block('Conditions', profile.conditions)}`;
}

function profilePage(profile, query, state = {}, env = {}) {
  const url = '/nzonzi/' + profile.slug + query;
  return layout(profile.name, `<main class="profile" id="main"><div class="shell">
    <div class="fiche-top"><a class="back" href="/nzonzi${query}">${icon('back')} Tous les nzonzi</a><button type="button" class="share m-only" aria-label="Partager cette fiche" hidden>${icon('share')}</button></div>
    <section class="panel profile-head" aria-labelledby="profile-name">
      <div>${profileMotion(profile)}</div>
      <div class="profile-intro"><h1 id="profile-name">${escapeHtml(profile.name)}</h1>
      <details class="verified-info"><summary>${icon('shield')}Nzonzi vérifié<span class="sr-only"> : en savoir plus</span></summary><p>${VERIFIED_TEXT} <a class="link" href="/faq#verification">En savoir plus</a></p></details>
      ${location(profile)}${profile.rating ? ratingLine(profile.rating, '#avis') : ''}${pills([profile.community, ...profile.languages].filter(Boolean))}<p class="lead">${escapeHtml(profile.summary)}</p></div>
    </section>
    <div class="profile-layout">
      <div class="profile-main">
      <section class="panel details"><h2>Présentation</h2><p>${escapeHtml(profile.bio)}</p>
        ${profileDetails(profile)}
      </section>
      ${reviewsSection(profile, state.reviews || [])}
      </div>
      ${contactSection(profile, url, state, env)}
    </div>
  </div></main>
  <div class="contact-bar"><div><strong>${profilePrice(profile)}</strong><small>fiançailles + dot</small></div><a class="btn" href="#contact">Contacter ${escapeHtml(profile.name.split(' ')[0])}</a></div>
  <script>(()=>{const b=document.querySelector('.share');if(!b||!navigator.share)return;b.hidden=false;b.addEventListener('click',()=>navigator.share({title:document.title,url:location.origin+location.pathname}).catch(()=>{}));})();</script>`, { seo: { path: '/nzonzi/' + profile.slug, fullTitle: `${profile.name}, nzonzi${profile.city ? ' à ' + profile.city : ''} · fiançailles et dot`, description: shortText(`${profile.name}, nzonzi à ${profile.city} (${regionLabel(profile.region)}). ${profile.summary}`), jsonLd: [
    breadcrumbs([['Accueil', '/'], ['Les nzonzi', '/nzonzi'], [profile.name, '/nzonzi/' + profile.slug]]),
  ] } });
}

// Formulaire « Contactez-nous » (/contact) : demande d'information ou difficulté signalée.
// Le message part par email à l'équipe (NZOZI_ADMIN_EMAILS), avec « Répondre » vers la personne.
// Rien n'est gardé en base, sauf une empreinte d'IP pour limiter les envois (24 h).
const HELP_TOPICS = { info: 'Demande d’informations', probleme: 'Signaler une difficulté' };
const HELP_PROFILES = { famille: 'Une famille', nzonzi: 'Un nzonzi', autre: 'Autre' };
const HELP_LIMIT_PER_HOUR = 5;
function helpPage(env, state = {}) {
  const values = state.values || {};
  const topic = Object.hasOwn(HELP_TOPICS, values.topic) ? values.topic : '';
  const choices = (name, options, current) => `<div class="choice-row">${Object.entries(options).map(([value, label]) => `<label class="choice"><input type="radio" name="${name}" value="${value}" required${current === value ? ' checked' : ''}><span>${label}</span></label>`).join('')}</div>`;
  const body = state.sent
    ? `<div class="panel review-form help-sent" role="status"><h2>Merci, votre message <strong>est bien parti.</strong></h2><p>Nous vous répondons par email, en général sous 48 heures. Pensez à regarder dans vos courriers indésirables.</p><a class="btn" href="/">Retour à l’accueil ${icon('arrow')}</a></div>`
    : !mailEnabled(env)
      ? `<div class="panel review-form"><p>Écrivez-nous à ${contactLink()}. Nous vous répondons au plus vite.</p></div>`
      : `${state.error ? `<div class="feedback error" role="alert">${escapeHtml(state.error)}</div>` : ''}
  <form class="panel review-form" method="post" action="/contact">
    <div role="radiogroup" aria-labelledby="motif-titre"><span class="star-label" id="motif-titre">Votre message concerne</span>${choices('motif', HELP_TOPICS, topic)}</div>
    <div role="radiogroup" aria-labelledby="profil-titre"><span class="star-label" id="profil-titre">Vous êtes</span>${choices('profil', HELP_PROFILES, values.profile)}</div>
    <label class="field">Votre nom<input name="nom" maxlength="100" required autocomplete="name" value="${escapeHtml(values.name || '')}"></label>
    <label class="field">Votre email<input name="email" type="email" maxlength="200" required autocomplete="email" value="${escapeHtml(values.email || '')}"></label>
    <label class="field"><span>Téléphone <span class="optional">(facultatif)</span></span><input name="telephone" type="tel" maxlength="40" autocomplete="tel" value="${escapeHtml(values.phone || '')}"></label>
    <label class="field">Votre message<textarea name="message" minlength="10" maxlength="3000" required placeholder="Posez votre question ou décrivez la difficulté : sur quelle page, ce que vous avez essayé, le message affiché…">${escapeHtml(values.message || '')}</textarea></label>
    <div class="hp" aria-hidden="true"><label>Ne pas remplir<input name="site" tabindex="-1" autocomplete="off"></label></div>
    <button class="btn" type="submit">Envoyer mon message ${icon('arrow')}</button>
    <p class="note">Votre message est envoyé à l’équipe Mon Nzonzi uniquement, pour vous répondre. <a href="/confidentialite">Confidentialité</a></p>
  </form>`;
  return layout('Contactez-nous', `<main class="review-page help-page" id="main"><div class="shell">
  <p class="kicker">Contact</p>
  <h1>Contactez<strong>-nous</strong></h1>
  <p class="lead">Une question sur Mon Nzonzi, ou une difficulté sur le site ? Écrivez-nous, nous vous répondons par email. Les réponses aux questions fréquentes sont aussi dans la <a href="/faq">FAQ</a>.</p>
  ${body}
</div></main>`, { seo: { path: '/contact', fullTitle: 'Contactez-nous · Mon Nzonzi', description: 'Une question sur Mon Nzonzi ou une difficulté sur le site ? Écrivez à l’équipe, nous vous répondons par email.', jsonLd: [
    breadcrumbs([['Accueil', '/'], ['Contactez-nous', '/contact']]),
  ] } });
}
async function helpRoute(request, env) {
  const url = new URL(request.url);
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  if (isRead) return catalogResponse(request.method === 'HEAD' ? null : helpPage(env, { sent: url.searchParams.get('envoye') === '1', values: { topic: url.searchParams.get('motif') || '', profile: url.searchParams.get('profil') || '' } }));
  if (request.method !== 'POST' || !mailEnabled(env) || !adminEmails(env).length) return new Response(null, { status: 405, headers: catalogHeaders });
  const show = (state, status) => catalogResponse(helpPage(env, state), status);
  if (request.headers.get('Origin') !== url.origin) return show({ error: 'Origine de la demande non autorisée.' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) return new Response(null, { status: 415, headers: catalogHeaders });
  const raw = await request.text();
  if (raw.length > 12000) return new Response(null, { status: 413, headers: catalogHeaders });
  const fields = new URLSearchParams(raw);
  const get = (name, max) => (fields.get(name) || '').trim().slice(0, max);
  const values = { topic: get('motif', 20), profile: get('profil', 20), name: get('nom', 100).replace(/\s+/g, ' '), email: get('email', 200), phone: get('telephone', 40), message: get('message', 3000).replace(/\r\n/g, '\n') };
  const done = () => new Response(null, { status: 303, headers: { ...catalogHeaders, Location: '/contact?envoye=1' } });
  // Champ piège invisible : les robots le remplissent, on fait semblant d'avoir envoyé.
  if (get('site', 200)) return done();
  const error = message => show({ values, error: message }, 400);
  if (!Object.hasOwn(HELP_TOPICS, values.topic)) return error('Choisissez le motif : demande d’informations ou difficulté.');
  if (!Object.hasOwn(HELP_PROFILES, values.profile)) return error('Indiquez si vous êtes une famille, un nzonzi ou autre.');
  if (!values.name) return error('Indiquez votre nom.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) return error('Vérifiez votre adresse email.');
  if (values.message.length < 10) return error('Écrivez votre message (au moins 10 caractères).');
  const now = new Date();
  if (env.DB) {
    try {
      const ipHash = await sha256((request.headers.get('CF-Connecting-IP') || '') + '|' + now.toISOString().slice(0, 10));
      await env.DB.prepare('DELETE FROM contact_form_sends WHERE created_at < ?').bind(new Date(now - 24 * 3600 * 1000).toISOString()).run();
      const recent = await env.DB.prepare('SELECT COUNT(*) AS count FROM contact_form_sends WHERE ip_hash = ? AND created_at > ?').bind(ipHash, new Date(now - 3600 * 1000).toISOString()).first();
      if (Number(recent?.count || 0) >= HELP_LIMIT_PER_HOUR) return show({ values, error: 'Trop de messages envoyés. Réessayez dans une heure.' }, 429);
      await env.DB.prepare('INSERT INTO contact_form_sends (ip_hash, created_at) VALUES (?, ?)').bind(ipHash, now.toISOString()).run();
    } catch {}
  }
  const topicLabel = HELP_TOPICS[values.topic];
  const ok = await sendMail(env, {
    team: true, to: adminEmails(env),
    subject: `${values.topic === 'probleme' ? 'Difficulté signalée' : 'Demande d’informations'} : ${values.name}`,
    text: [
      'Bonjour,', '',
      `Nouveau message depuis le formulaire « Contactez-nous » (${topicLabel}).`, '',
      `Nom : ${values.name}`, `Profil : ${HELP_PROFILES[values.profile]}`, `Email : ${values.email}`, ...(values.phone ? [`Téléphone : ${values.phone}`] : []), '',
      values.message, '',
      'Pour répondre, utilisez simplement le bouton « Répondre » de votre messagerie.', '',
      'Mon Nzonzi',
    ].join('\n'),
    replyTo: { email: values.email, name: values.name },
  });
  if (!ok) return show({ values, error: `Votre message n’a pas pu partir. Réessayez dans quelques minutes, ou écrivez-nous à ${legalInfo.email || 'notre adresse de contact'}.` }, 503);
  return done();
}

// Demandes des familles : conservées 12 mois, ou plus tant qu'une réservation est en cours (voir la politique de confidentialité).
const todayInParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const CONTACT_RETENTION_MS = 365 * 24 * 3600 * 1000;
const CONTACT_LIMIT_PER_HOUR = 5;
export async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
const changes = result => Number(result?.meta?.changes ?? result?.changes ?? 0);

async function sendContactRequest(request, env, profile, query) {
  if (!mailEnabled(env) || !env.DB) return new Response(null, { status: 405, headers: catalogHeaders });
  const show = async (state, status) => catalogResponse(profilePage(profile, query, { family: await familySession(request, env), ...state, reviews: await publishedReviews(env, profile.slug) }, env), status);
  if (request.headers.get('Origin') !== new URL(request.url).origin) return show({ error: 'Origine de la demande non autorisée.' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) return new Response(null, { status: 415, headers: catalogHeaders });
  // Compte famille obligatoire pour envoyer une demande (le brouillon reste dans le navigateur).
  const family = await familySession(request, env);
  if (!family) return new Response(null, { status: 303, headers: { ...catalogHeaders, Location: familyLoginPath('/nzonzi/' + profile.slug) } });
  const raw = await request.text();
  if (raw.length > 12000) return new Response(null, { status: 413, headers: catalogHeaders });
  const fields = new URLSearchParams(raw);
  const get = (name, max) => (fields.get(name) || '').trim().slice(0, max);
  const reference = fields.get('reference') || '';
  const values = {
    reference: safeId.test(reference) ? reference : undefined,
    // Email : celui du compte famille, vérifié par code.
    name: get('nom', 100), email: family.email, phone: get('telephone', 40),
    city: get('ville', 100), country: get('pays', 40), venue: get('lieu', 40), address: get('adresse', 200), date: get('date', 10), message: get('message', 2000),
    // Cérémonie : dot par défaut (anciens formulaires) ; pour les fiançailles seules, leur date devient la date de la demande.
    type: fields.has('ceremonie') ? get('ceremonie', 20) : 'dot', engagementDate: get('date_fiancailles', 10),
    consent: fields.get('accord') === 'oui',
  };
  if (values.type === 'fiancailles') { values.date = values.engagementDate; values.engagementDate = ''; }
  else if (values.type !== 'both') values.engagementDate = '';
  const sentUrl = '/nzonzi/' + profile.slug + (query ? query.replace(/&amp;/g, '&') + '&' : '?') + 'envoye=1#contact';
  const done = () => new Response(null, { status: 303, headers: { ...catalogHeaders, Location: sentUrl } });
  // Champ piège invisible : les robots le remplissent, on fait semblant d'avoir envoyé.
  if (get('site', 200)) return done();
  const error = message => show({ values, error: message }, 400);
  const isDate = date => !date || (/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date);
  const validDate = isDate(values.date) && isDate(values.engagementDate);
  if (!values.reference || !values.name || !values.city || !values.message) return error('Complétez votre nom, la ville et votre message.');
  if (!COUNTRIES.includes(values.country)) values.country = 'France';   // anciens formulaires sans le champ pays
  if (!Object.hasOwn(CEREMONY_TYPES, values.type)) return error('Choisissez la cérémonie : dot, fiançailles ou les deux.');
  if (!VENUES.includes(values.venue)) return error('Choisissez le lieu de la cérémonie.');
  if (!ADDRESS_VENUES.includes(values.venue)) values.address = '';
  else if (!values.address) return error(values.venue === 'Domicile familial' ? 'Indiquez l’adresse du domicile.' : 'Indiquez l’adresse de la salle.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) return error('Vérifiez votre adresse email.');
  if (!validDate) return error('Vérifiez la date de la cérémonie.');
  if ([values.date, values.engagementDate].some(date => date && date < todayInParis())) return error('La date de la cérémonie est déjà passée. Choisissez une date à venir.');
  if (values.type === 'both' && values.date && values.engagementDate && values.engagementDate > values.date) return error('Les fiançailles ont lieu avant la dot : vérifiez les dates.');
  if (!values.consent) return error('Cochez la case pour accepter la transmission de votre demande.');
  const now = new Date();
  try {
    const row = await env.DB.prepare('SELECT published_json, email FROM nzozi_profiles WHERE slug = ? AND published_json IS NOT NULL').bind(profile.slug).first();
    // Réservations payantes : coordonnées de la famille masquées jusqu'au paiement de l'acompte.
    const masked = Boolean(row) && bookingsActiveFor(env, row.email);
    if (masked) values.message = maskContacts(values.message);
    const to = row ? String(JSON.parse(row.published_json).contactEmail || '') : '';
    if (!to) return show({ values, error: 'Ce nzonzi ne peut pas être contacté pour le moment.' }, 503);
    const ip = request.headers.get('CF-Connecting-IP') || '';
    const ipHash = await sha256(ip + '|' + now.toISOString().slice(0, 10));
    const recent = await env.DB.prepare('SELECT COUNT(*) AS count FROM contact_requests WHERE ip_hash = ? AND created_at > ?')
      .bind(ipHash, new Date(now - 3600 * 1000).toISOString()).first();
    if (Number(recent?.count || 0) >= CONTACT_LIMIT_PER_HOUR) return show({ values, error: 'Trop de demandes envoyées. Réessayez dans une heure.' }, 429);
    await env.DB.prepare("DELETE FROM contact_requests WHERE created_at < ? AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.reference = contact_requests.reference AND b.status IN ('accepted', 'reserved', 'paid', 'disputed'))").bind(new Date(now - CONTACT_RETENTION_MS).toISOString()).run();
    // Hors de France, le pays est ajouté à la ville (« Bruxelles (Belgique) ») : emails, espaces et admin l'affichent sans changement de base.
    if (values.country !== 'France' && !values.city.includes(values.country)) values.city = `${values.city} (${values.country})`;
    const inserted = await env.DB.prepare("INSERT INTO contact_requests (reference, profile_slug, family_name, family_email, family_phone, ceremony_city, ceremony_venue, ceremony_address, ceremony_date, ceremony_type, engagement_date, message, ip_hash, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?) ON CONFLICT(reference) DO NOTHING")
      .bind(values.reference, profile.slug, values.name, values.email, values.phone, values.city, values.venue, values.address, values.date, values.type, values.engagementDate, values.message, ipHash, now.toISOString()).run();
    // Double clic ou rechargement : la demande est déjà partie.
    if (!changes(inserted)) return done();
    await rememberLanguage(env, request, values.email);
    // Première demande de la famille : la confirmation lui souhaite aussi la bienvenue (F1, worker/followup.js).
    const firstRequest = !await env.DB.prepare("SELECT 1 AS found FROM contact_requests WHERE lower(family_email) = lower(?) AND reference != ? AND status != 'pending' LIMIT 1").bind(values.email, values.reference).first();
    const firstName = profile.name.split(' ')[0];
    // Messagerie sur le site (réservations payantes) : lien personnel de la famille.
    const talk = masked ? new URL(request.url).origin + '/echange/' + await conversationToken(env, values.reference) : '';
    const text = [
      `Bonjour ${firstName},`,
      '',
      values.type === 'both' ? 'Une famille vous contacte via Mon Nzonzi pour ses fiançailles et sa dot.' : values.type === 'fiancailles' ? 'Une famille vous contacte via Mon Nzonzi pour ses fiançailles.' : 'Une famille vous contacte via Mon Nzonzi pour une cérémonie de dot.',
      '',
      `Nom : ${values.name}`,
      masked ? '' : `Email : ${values.email}`,
      values.phone && !masked ? `Téléphone : ${values.phone}` : '',
      `Lieu de la cérémonie : ${venueLabel(values.venue, values.city)}`,
      values.address ? `Adresse : ${values.address}` : '',
      `Cérémonie : ${ceremonyDates({ ceremony_type: values.type, ceremony_date: values.date, engagement_date: values.engagementDate })}`,
      '',
      'Message :',
      values.message,
      '',
      masked ? `Pour répondre à la famille, lui poser des questions, puis accepter la demande (date et prix) ou la refuser, rendez-vous dans votre espace : ${new URL(request.url).origin}/partenaire#demandes` : 'Pour répondre, utilisez simplement le bouton « Répondre » de votre messagerie.',
      masked ? 'L’email et le téléphone de la famille vous seront communiqués dès qu’elle aura payé sa réservation sur Mon Nzonzi.' : `Pour rassurer la famille, indiquez-lui que vous avez bien reçu sa demande depuis votre espace : ${new URL(request.url).origin}/partenaire#demandes`,
      '',
      'L’équipe Mon Nzonzi',
    ].filter((line, index, lines) => line !== '' || lines[index - 1] !== '').join('\n');
    const origin = new URL(request.url).origin;
    const details = mailDetails([
      ['Famille', values.name], ['Email', masked ? '' : values.email], ['Téléphone', masked ? '' : values.phone],
      ['Ville', values.city], ['Lieu', values.venue], ['Adresse', values.address],
      ['Cérémonie', ceremonyDates({ ceremony_type: values.type, ceremony_date: values.date, engagement_date: values.engagementDate })],
    ]);
    const html = `<p style="margin:0 0 6px;font-size:13px;letter-spacing:2px;text-transform:uppercase;color:${mailColors.olive}">Nouvelle demande</p>
<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">Bonjour ${escapeHtml(firstName)}, <strong>une famille souhaite vous confier ${values.type === 'both' ? 'ses fiançailles et sa dot' : values.type === 'fiancailles' ? 'ses fiançailles' : 'sa cérémonie de dot'}.</strong></h1>
<p style="margin:0">${escapeHtml(values.name)} vous a écrit depuis votre fiche Mon Nzonzi.</p>
${details}
<p style="margin:0 0 8px;color:${mailColors.olive};font-size:13px">Son message</p>
<div style="margin:0 0 22px;padding:16px 18px;border-left:4px solid ${mailColors.bordeaux};background:${mailColors.fond};border-radius:0 12px 12px 0;white-space:pre-wrap">${escapeHtml(values.message)}</div>
${masked ? `<p style="margin:0 0 22px">${mailButton('Répondre à la famille', origin + '/partenaire#demandes')}</p>
<p style="margin:0;color:${mailColors.olive};font-size:13px">Depuis votre espace, échangez avec la famille par messages, puis confirmez la date et le prix : la famille paie sa réservation sur Mon Nzonzi. Son email et son téléphone vous sont alors communiqués.</p>` : `<p style="margin:0 0 10px">${mailButton('Répondre à la famille', `mailto:${values.email}?subject=${encodeURIComponent('Votre demande sur Mon Nzonzi')}`)}</p>
<p style="margin:0 0 22px">${mailButton('Confirmer la réception à la famille', origin + '/partenaire#demandes', true)}</p>
<p style="margin:0;color:${mailColors.olive};font-size:13px">Vous pouvez aussi simplement répondre à cet email : votre réponse arrive directement chez la famille. En confirmant la réception depuis votre espace, la famille est rassurée.</p>`}`;
    const sent = await sendMail(env, {
      to: [to], bcc: adminEmails(env), push: origin + '/partenaire#demandes',
      subject: `Nouvelle demande de ${values.name} · ${CEREMONY_TYPES[values.type]} · ${values.city}`,
      text, html, keep: [values.message], ...(masked ? {} : { replyTo: { email: values.email, name: values.name } }),
    });
    await env.DB.prepare('UPDATE contact_requests SET status = ? WHERE reference = ?').bind(sent ? 'sent' : 'failed', values.reference).run();
    if (!sent) {
      // Nouvelle référence : la famille peut renvoyer la même demande.
      return show({ values: { ...values, reference: undefined }, error: 'Votre demande n’a pas pu être envoyée. Réessayez dans quelques minutes.' }, 502);
    }
    // Confirmation à la famille, avec le récapitulatif (un échec n'annule pas la demande).
    await sendMail(env, {
      to: [values.email], keep: [values.message],
      subject: `Votre demande a bien été transmise à ${firstName}`,
      html: `<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">Merci ${escapeHtml(values.name)}, <strong>votre demande est bien partie.</strong></h1>
${firstRequest ? `<p style="margin:0 0 14px">${escapeHtml(FAMILY_WELCOME_LINE)}</p>` : ''}<p style="margin:0 0 6px">${masked ? `${escapeHtml(firstName)} l’a reçue et vous répondra sur Mon Nzonzi : vous recevrez un email dès qu’il ou elle aura accepté (avec la date et le prix) ou décliné votre demande. Vos coordonnées ne lui sont transmises qu’après votre réservation.` : `${escapeHtml(firstName)} l’a reçue par email et vous répondra directement${values.phone ? ' par email ou par téléphone' : ' par email'}. Vous recevrez aussi un message dès qu’il ou elle aura confirmé la réception.`}</p>
${mailDetails([['Nzonzi', profile.name], ['Ville', values.city], ['Lieu', values.venue], ['Adresse', values.address], ['Cérémonie', ceremonyDates({ ceremony_type: values.type, ceremony_date: values.date, engagement_date: values.engagementDate })]])}
<p style="margin:0 0 8px;color:${mailColors.olive};font-size:13px">Votre message</p>
<div style="margin:0 0 22px;padding:16px 18px;border-left:4px solid ${mailColors.bordeaux};background:${mailColors.fond};border-radius:0 12px 12px 0;white-space:pre-wrap">${escapeHtml(values.message)}</div>
<p style="margin:0">${talk ? mailButton('Écrire à ' + firstName, talk) + ' ' : ''}${mailButton('Suivre ma demande', origin + '/famille', true)}</p>`,
      text: [
        `Bonjour ${values.name},`,
        '',
        firstRequest ? FAMILY_WELCOME_LINE : '',
        '',
        masked ? `Votre demande a bien été transmise à ${firstName} via Mon Nzonzi. Vous recevrez un email dès qu’il ou elle l’aura acceptée (avec la date et le prix) ou déclinée. Vos coordonnées ne lui sont transmises qu’après votre réservation.` : `Votre demande a bien été transmise à ${firstName} via Mon Nzonzi. ${firstName} vous répondra directement par email${values.phone ? ' ou par téléphone' : ''}.`,
        masked ? '' : 'Vous recevrez aussi un email dès qu’il ou elle aura confirmé la réception de votre demande.',
        '',
        'Récapitulatif :',
        `Lieu de la cérémonie : ${venueLabel(values.venue, values.city)}`,
        values.address ? `Adresse : ${values.address}` : '',
        `Cérémonie : ${ceremonyDates({ ceremony_type: values.type, ceremony_date: values.date, engagement_date: values.engagementDate })}`,
        `Message : ${values.message}`,
        '',
        talk ? `Pour échanger avec ${firstName} sur Mon Nzonzi : ${talk}` : '',
        `Suivre votre demande dans votre espace famille : ${new URL(request.url).origin}/famille`,
        `Fiche de ${firstName} : ${new URL(request.url).origin}/nzonzi/${profile.slug}`,
        '',
        'L’équipe Mon Nzonzi',
      ].filter((line, index, lines) => line !== '' || lines[index - 1] !== '').join('\n'),
    });
  } catch {
    return show({ values: { ...values, reference: undefined }, error: 'Votre demande n’a pas pu être envoyée. Réessayez dans quelques minutes.' }, 503);
  }
  return done();
}

// ——— Avis des familles ———
// Seules les familles qui ont contacté un nzonzi via le formulaire du site sont invitées,
// par un lien unique envoyé après la date de la cérémonie. Chaque avis est vérifié par
// l'équipe avant publication (voir les CGU, section « Avis des familles »).
const REVIEW_DAYS_AFTER_CEREMONY = 2;   // invitation 2 jours après la date de la cérémonie
const REVIEW_DAYS_WITHOUT_DATE = 45;    // sans date : 45 jours après la demande
const REVIEW_MAX_LATE_DAYS = 60;        // au-delà, plus d'invitation (souvenir trop lointain)
const REVIEW_LINK_DAYS = 90;            // durée de validité du lien
const REVIEW_BATCH = 40;                // invitations envoyées au plus par passage
const REVIEW_COMMENT_MIN = 20;
const REVIEW_COMMENT_MAX = 1500;
export const REVIEW_REJECT_REASONS = [
  'Propos injurieux, discriminatoires ou diffamatoires',
  'Informations personnelles (téléphone, adresse, nom d’une autre personne)',
  'Avis sans rapport avec la cérémonie ou avec ce nzonzi',
  'Doute sérieux sur l’authenticité de l’avis ou conflit d’intérêts',
  'Publicité ou lien vers un autre service',
];
// Motifs proposés à l'équipe quand elle refuse un profil nzonzi (envoyés au nzonzi par email, avec un commentaire facultatif).
export const PROFILE_REJECT_REASONS = [
  'Photo inadaptée',
  'Présentation trop courte ou incomplète',
  'Informations incohérentes',
  'Expérience insuffisante pour le moment',
  'Autre motif',
];
// Motifs proposés quand l'équipe retire un profil de l'annuaire (même fonctionnement).
export const PROFILE_REMOVE_REASONS = [
  'À votre demande',
  'Informations à mettre à jour',
  'Signalements de familles',
  'Non-respect des conditions d’utilisation',
  'Autre motif',
];
const DAY_MS = 24 * 3600 * 1000;
const formatRating = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const formatMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
const ratingWords = ['', 'Décevant', 'Moyen', 'Bien', 'Très bien', 'Excellent'];

function stars(value, label) {
  return `<span class="stars" style="--rate:${Math.max(0, Math.min(5, Number(value) || 0)).toFixed(2)}" role="img" aria-label="${escapeHtml(label)}"><span aria-hidden="true">★★★★★</span></span>`;
}
function countLabel(count) {
  return count + ' avis';
}
function ratingLine(rating, href = '') {
  const text = formatRating.format(rating.average);
  const count = countLabel(rating.count);
  return `<p class="rating">${stars(rating.average, `Note moyenne : ${text} sur 5`)}<strong>${text}</strong>${href ? `<a href="${href}">${count}</a>` : `<span>${count}</span>`}</p>`;
}
function ceremonyMonth(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? formatMonth.format(new Date(date + 'T12:00:00Z')) : '';
}
async function publishedReviews(env, slug) {
  if (!env?.DB) return [];
  try {
    const { results } = await env.DB.prepare("SELECT rating, comment, author_name, ceremony_date, submitted_at FROM reviews WHERE profile_slug = ? AND status = 'approved' ORDER BY submitted_at DESC LIMIT 100").bind(slug).all();
    return results;
  } catch {
    return [];
  }
}
function reviewsSection(profile, reviews) {
  const firstName = escapeHtml(profile.name.split(' ')[0]);
  const verified = `<span class="verified">${icon('check')}Avis vérifié</span>`;
  const summary = profile.rating
    ? `<div class="reviews-summary"><strong>${formatRating.format(profile.rating.average)}</strong>${stars(profile.rating.average, `Note moyenne : ${formatRating.format(profile.rating.average)} sur 5`)}<span class="muted">sur ${countLabel(profile.rating.count)}</span></div>`
    : `<p class="muted">Pas encore d’avis pour ${firstName}.</p>`;
  const list = reviews.map(review => {
    const month = ceremonyMonth(review.ceremony_date);
    return `<article class="review">
          <div class="review-head">${stars(review.rating, `Note : ${review.rating} sur 5`)}<strong>${escapeHtml(review.author_name)}</strong>${verified}</div>
          <p>${escapeHtml(review.comment)}</p>
          <small>Avis publié le ${formatDate.format(new Date(review.submitted_at))}${month ? ` · cérémonie de ${month}` : ''}</small>
        </article>`;
  }).join('');
  return `<section class="panel reviews" id="avis" aria-labelledby="reviews-title">
        <h2 id="reviews-title">Avis des familles</h2>
        ${summary}
        ${list}
        <p class="note">Seules les familles qui ont contacté ${firstName} via Mon Nzonzi peuvent laisser un avis, après leur cérémonie. Chaque avis est vérifié avant publication. <a class="link" href="/cgu#avis">Comment fonctionnent les avis</a></p>
      </section>`;
}

function tokenOk(token) {
  return /^[A-Za-z0-9_-]{32,64}$/.test(token);
}
export function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const reviewHeaders = { ...catalogHeaders, 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'Content-Type': 'text/html; charset=utf-8' };
function reviewResponse(html, status = 200) {
  return new Response(html, { status, headers: reviewHeaders });
}
function reviewMessage(title, text, link = true) {
  return layout('Votre avis', `<main class="review-page" id="main"><div class="shell">
  <p class="kicker">Avis des familles</p>
  <h1>${title}</h1>
  <p class="lead">${text}</p>
  ${link ? '<a class="btn secondary" href="/">Retour à Mon Nzonzi</a>' : ''}
</div></main>`);
}
function reviewForm(row, name, token, state = {}) {
  const values = state.values || {};
  const firstName = escapeHtml(name.split(' ')[0]);
  const month = ceremonyMonth(row.ceremony_date);
  const starInputs = [5, 4, 3, 2, 1].map(n => `<input type="radio" id="note-${n}" name="note" value="${n}" required${String(values.rating) === String(n) ? ' checked' : ''}><label for="note-${n}" title="${ratingWords[n]}"><span aria-hidden="true">★</span><span class="sr-only">${n} sur 5 · ${ratingWords[n]}</span></label>`).join('');
  return layout('Votre avis', `<main class="review-page" id="main"><div class="shell">
  <p class="kicker">Avis des familles</p>
  <h1>Comment s’est passée votre cérémonie avec <strong>${escapeHtml(name)}</strong> ?</h1>
  <p class="lead">Votre avis aide d’autres familles à choisir leur nzonzi${month ? ` (cérémonie de ${month})` : ''}. Il sera publié sur la fiche de ${firstName} après vérification par l’équipe Mon Nzonzi.</p>
  ${state.error ? `<div class="feedback error" role="alert">${escapeHtml(state.error)}</div>` : ''}
  <form class="panel review-form" method="post" action="/avis/${escapeHtml(token)}">
    <div><span class="star-label" id="note-title">Votre note</span>
    <div class="star-input" role="radiogroup" aria-labelledby="note-title">${starInputs}</div></div>
    <label class="field">Votre avis<textarea name="commentaire" minlength="${REVIEW_COMMENT_MIN}" maxlength="${REVIEW_COMMENT_MAX}" required placeholder="Comment ${firstName} a-t-il ou a-t-elle accompagné votre famille ? Préparation, prise de parole, respect des coutumes…">${escapeHtml(values.comment || '')}</textarea></label>
    <label class="field"><span>Nom affiché <span class="optional">(par exemple « Famille M. » ou votre prénom)</span></span><input name="nom" maxlength="60" required value="${escapeHtml(values.author ?? suggestAuthor(row.family_name))}"></label>
    <label class="check"><input type="checkbox" name="accord" value="oui" required${values.consent ? ' checked' : ''}><span>Je confirme que ma famille a fait appel à ${firstName} et j’accepte que mon avis, ma note et le nom affiché soient publiés sur sa fiche. <a href="/cgu#avis" target="_blank">Règles des avis</a></span></label>
    <button class="btn" type="submit">Envoyer mon avis ${icon('arrow')}</button>
    <p class="note">Si la cérémonie n’a pas eu lieu avec ${firstName}, ne remplissez pas ce formulaire.</p>
  </form>
</div></main>`);
}
// Proposition de nom affiché : « Famille » + initiale du dernier mot (« Famille Mbemba » → « Famille M. »).
function suggestAuthor(familyName) {
  const words = String(familyName || '').trim().split(/\s+/).filter(Boolean);
  const last = words[words.length - 1] || '';
  return last ? 'Famille ' + last.charAt(0).toUpperCase() + '.' : '';
}
async function reviewRoute(request, env, token) {
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  if (!isRead && request.method !== 'POST') return new Response(null, { status: 405, headers: reviewHeaders });
  const invalid = () => reviewResponse(reviewMessage('Ce lien n’est <strong>pas valide.</strong>', 'Vérifiez que vous avez copié le lien complet reçu par email. Pour toute question, écrivez-nous depuis le site.'), 404);
  if (!tokenOk(token) || !env?.DB) return invalid();
  let row;
  try {
    row = await env.DB.prepare('SELECT r.reference, r.profile_slug, r.family_name, r.ceremony_date, r.status, r.invited_at, p.published_json FROM reviews r LEFT JOIN nzozi_profiles p ON p.slug = r.profile_slug WHERE r.token_hash = ? OR r.reminder_token_hash = ?').bind(...await sha256(token).then(hash => [hash, hash])).first();
  } catch {
    row = null;
  }
  if (!row) return invalid();
  if (row.status !== 'invited') return reviewResponse(reviewMessage('Merci, votre avis <strong>est bien arrivé.</strong>', 'Nous le vérifions avant de le publier. Un seul avis est possible par demande.'));
  if (!row.published_json) return reviewResponse(reviewMessage('Ce nzonzi n’est <strong>plus présent</strong> sur Mon Nzonzi.', 'Il n’est donc plus possible de laisser un avis sur sa fiche. Merci d’avoir pensé à nous.'), 410);
  if (Date.now() - new Date(row.invited_at) > REVIEW_LINK_DAYS * DAY_MS) return reviewResponse(reviewMessage('Ce lien <strong>a expiré.</strong>', `Les liens pour donner un avis restent valables ${REVIEW_LINK_DAYS} jours.`), 410);
  const nzonzi = JSON.parse(row.published_json);
  const name = [nzonzi.firstName, nzonzi.lastName].filter(Boolean).join(' ');
  if (isRead) return reviewResponse(request.method === 'HEAD' ? null : reviewForm(row, name, token));

  const url = new URL(request.url);
  const show = (state, status) => reviewResponse(reviewForm(row, name, token, state), status);
  if (request.headers.get('Origin') !== url.origin) return show({ error: 'Origine de la demande non autorisée.' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) return new Response(null, { status: 415, headers: reviewHeaders });
  const raw = await request.text();
  if (raw.length > 8000) return new Response(null, { status: 413, headers: reviewHeaders });
  const fields = new URLSearchParams(raw);
  const values = {
    rating: Number(fields.get('note')),
    comment: (fields.get('commentaire') || '').trim().replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').slice(0, REVIEW_COMMENT_MAX),
    author: (fields.get('nom') || '').trim().replace(/\s+/g, ' ').slice(0, 60),
    consent: fields.get('accord') === 'oui',
  };
  const error = message => show({ values, error: message }, 400);
  if (!Number.isInteger(values.rating) || values.rating < 1 || values.rating > 5) return error('Choisissez une note de 1 à 5 étoiles.');
  if (values.comment.length < REVIEW_COMMENT_MIN) return error(`Écrivez quelques mots de plus (au moins ${REVIEW_COMMENT_MIN} caractères).`);
  if (!values.author) return error('Indiquez le nom à afficher avec votre avis.');
  if (!values.consent) return error('Cochez la case pour confirmer et accepter la publication.');
  const now = new Date().toISOString();
  try {
    const saved = await env.DB.prepare("UPDATE reviews SET status = 'pending', rating = ?, comment = ?, author_name = ?, submitted_at = ? WHERE reference = ? AND status = 'invited'")
      .bind(values.rating, values.comment, values.author, now, row.reference).run();
    if (changes(saved)) {
      await sendMail(env, {
        team: true, to: adminEmails(env),
        subject: `Nouvel avis à valider : ${values.rating}/5 pour ${name}`,
        text: `Bonjour,\n\n${values.author} a laissé un avis (${values.rating}/5) sur ${name} :\n\n${values.comment}\n\nPour le publier ou le refuser : ${url.origin}/partenaire/admin#avis\n\nMon Nzonzi`,
      });
    }
  } catch {
    return show({ values, error: 'Votre avis n’a pas pu être enregistré. Réessayez dans quelques minutes.' }, 503);
  }
  return new Response(null, { status: 303, headers: { ...reviewHeaders, Location: '/avis/' + token } });
}

// Date à partir de laquelle la famille est invitée à donner son avis.
// Réservation sur le site : après la cérémonie réservée (la dernière pour fiançailles + dot), jamais si elle a été
// refusée, annulée ou remboursée, ni tant qu'elle n'est pas payée ou qu'un problème est signalé.
function reviewDueAt(request, bookings = []) {
  if (bookings.length) {
    const live = bookings.filter(b => !['declined', 'cancelled', 'refunded'].includes(b.status));
    if (!live.length || live.some(b => !['paid', 'released'].includes(b.status) || !b.ceremony_date)) return NaN;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(request.ceremony_date || '')) return new Date(request.ceremony_date + 'T09:00:00Z').getTime() + REVIEW_DAYS_AFTER_CEREMONY * DAY_MS;
  return new Date(request.created_at).getTime() + REVIEW_DAYS_WITHOUT_DATE * DAY_MS;
}
function invitationMail(origin, link, request, nzonzi) {
  const firstName = nzonzi.firstName;
  const fullName = [nzonzi.firstName, nzonzi.lastName].filter(Boolean).join(' ');
  const month = ceremonyMonth(request.ceremony_date);
  return {
    to: [request.family_email],
    subject: `Comment s’est passée votre cérémonie avec ${firstName} ?`,
    html: `<p style="margin:0 0 6px;font-size:13px;letter-spacing:2px;text-transform:uppercase;color:${mailColors.olive}">Votre avis compte</p>
<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">Bonjour ${escapeHtml(request.family_name)}, <strong>comment s’est passée votre cérémonie avec ${escapeHtml(firstName)} ?</strong></h1>
<p style="margin:0 0 14px">Vous avez contacté ${escapeHtml(fullName)} via Mon Nzonzi${month ? ` pour votre cérémonie de ${escapeHtml(month)}` : ''}. En une minute, votre note et quelques mots aideront d’autres familles à trouver le bon nzonzi.</p>
<p style="margin:0 0 22px">${mailButton('Donner mon avis', link)}</p>
<p style="margin:0 0 8px;color:${mailColors.olive};font-size:13px">Votre avis sera vérifié par l’équipe avant d’être publié sur la fiche de ${escapeHtml(firstName)}. Ce lien est personnel et valable ${REVIEW_LINK_DAYS} jours.</p>
<p style="margin:0;color:${mailColors.olive};font-size:13px">Si la cérémonie n’a pas encore eu lieu ou ne s’est pas faite avec ${escapeHtml(firstName)}, ignorez simplement cet email.</p>`,
    text: [
      `Bonjour ${request.family_name},`,
      '',
      `Vous avez contacté ${fullName} via Mon Nzonzi${month ? ` pour votre cérémonie de ${month}` : ''}. Comment s’est-elle passée ?`,
      'En une minute, votre note et quelques mots aideront d’autres familles à trouver le bon nzonzi :',
      link,
      '',
      `Votre avis sera vérifié par l’équipe avant d’être publié. Ce lien est personnel et valable ${REVIEW_LINK_DAYS} jours.`,
      `Si la cérémonie n’a pas encore eu lieu ou ne s’est pas faite avec ${firstName}, ignorez simplement cet email.`,
      '',
      'L’équipe Mon Nzonzi',
    ].join('\n'),
  };
}
// Envoie les invitations arrivées à échéance (tâche planifiée quotidienne, ou bouton de l'admin).
// Une seule invitation par demande, et une seule par famille et par nzonzi.
export async function sendReviewInvitations(env, origin = SITE_ORIGIN, now = Date.now()) {
  if (!env?.DB || !mailEnabled(env)) return { sent: 0, failed: 0 };
  const { results } = await env.DB.prepare(`SELECT c.reference, c.profile_slug, c.family_name, c.family_email, c.ceremony_date, c.created_at, p.published_json
    FROM contact_requests c JOIN nzozi_profiles p ON p.slug = c.profile_slug AND p.published_json IS NOT NULL
    WHERE c.status = 'sent' AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.reference = c.reference OR (r.profile_slug = c.profile_slug AND r.family_email = lower(c.family_email)))
    ORDER BY c.created_at LIMIT 500`).bind().all();
  const { results: booked } = await env.DB.prepare('SELECT reference, status, ceremony_date, created_at FROM bookings WHERE reference IN (SELECT reference FROM contact_requests) ORDER BY created_at DESC').bind().all();
  // Dernière réservation de chaque demande (deux lignes créées ensemble pour fiançailles + dot).
  const latest = new Map();
  for (const b of booked) {
    const list = latest.get(b.reference);
    if (!list) latest.set(b.reference, [b]);
    else if (list[0].created_at === b.created_at) list.push(b);
  }
  const seen = new Set();
  let sent = 0, failed = 0;
  for (const row of results) {
    const bookings = latest.get(row.reference) || [];
    const dates = bookings.filter(b => ['paid', 'released'].includes(b.status)).map(b => b.ceremony_date).sort();
    const request = { ...row, ceremony_date: dates.at(-1) || row.ceremony_date };
    const due = reviewDueAt(request, bookings);
    const pair = request.profile_slug + '|' + request.family_email.toLowerCase();
    if (!(due <= now) || now - due > REVIEW_MAX_LATE_DAYS * DAY_MS || seen.has(pair)) continue;
    if (sent + failed >= REVIEW_BATCH) break;
    seen.add(pair);
    const token = newToken();
    const inserted = await env.DB.prepare("INSERT INTO reviews (reference, profile_slug, family_email, family_name, ceremony_date, token_hash, status, invited_at) VALUES (?, ?, ?, ?, ?, ?, 'invited', ?) ON CONFLICT(reference) DO NOTHING")
      .bind(request.reference, request.profile_slug, request.family_email.toLowerCase(), request.family_name, request.ceremony_date || '', await sha256(token), new Date(now).toISOString()).run();
    if (!changes(inserted)) continue;
    const ok = await sendMail(env, invitationMail(origin, origin + '/avis/' + token, request, JSON.parse(request.published_json)));
    if (ok) sent++;
    else {
      failed++;
      // Échec d'envoi : nouvelle tentative au prochain passage.
      await env.DB.prepare("DELETE FROM reviews WHERE reference = ? AND status = 'invited'").bind(request.reference).run();
    }
  }
  return { sent, failed };
}

// Administration des avis (/api/admin/avis), réservée à NZOZI_ADMIN_EMAILS (contrôle dans index.js).
function adminJson(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
// Les réponses aux emails liés aux avis arrivent à l'équipe.
function adminReplyTo(env) {
  const [email] = adminEmails(env);
  return email ? { email, name: 'Mon Nzonzi' } : undefined;
}
export async function reviewsAdminApi(request, env, url) {
  if (!env.DB) return adminJson({ error: 'Base de données indisponible.' }, 503);
  try {
    if (request.method === 'GET') {
      const { results } = await env.DB.prepare("SELECT reference, profile_slug, family_name, family_email, ceremony_date, status, rating, comment, author_name, reject_reason, invited_at, submitted_at, reviewed_at FROM reviews WHERE status != 'invited' ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, submitted_at DESC LIMIT 200").bind().all();
      const invited = await env.DB.prepare("SELECT COUNT(*) AS count FROM reviews WHERE status = 'invited'").bind().first();
      return adminJson({
        reasons: REVIEW_REJECT_REASONS,
        invited: Number(invited?.count || 0),
        mail: mailEnabled(env),
        reviews: results.map(r => ({ reference: r.reference, slug: r.profile_slug, family: r.family_name, email: r.family_email, ceremonyDate: r.ceremony_date, status: r.status, rating: r.rating, comment: r.comment, author: r.author_name, rejectReason: r.reject_reason, invitedAt: r.invited_at, submittedAt: r.submitted_at, reviewedAt: r.reviewed_at })),
      });
    }
    if (request.method !== 'POST') return adminJson({ error: 'Méthode non autorisée.' }, 405);
    if (request.headers.get('Origin') !== url.origin) return adminJson({ error: 'Origine non autorisée.' }, 403);
    if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return adminJson({ error: 'Format non autorisé.' }, 415);
    const body = await request.text();
    if (body.length > 1000) return adminJson({ error: 'Requête trop volumineuse.' }, 413);
    let input;
    try { input = JSON.parse(body); } catch { return adminJson({ error: 'Requête invalide.' }, 400); }
    const { reference, action, reason } = input || {};
    if (action === 'invite') return adminJson(await sendReviewInvitations(env, url.origin));
    if (typeof reference !== 'string' || !reference || reference.length > 100 || !['approve', 'reject'].includes(action)) return adminJson({ error: 'Requête invalide.' }, 400);
    if (action === 'reject' && !(Number.isInteger(reason) && REVIEW_REJECT_REASONS[reason])) return adminJson({ error: 'Choisissez le motif du refus.' }, 400);
    const row = await env.DB.prepare('SELECT r.status, r.family_email, r.family_name, r.author_name, r.rating, r.profile_slug, p.published_json FROM reviews r LEFT JOIN nzozi_profiles p ON p.slug = r.profile_slug WHERE r.reference = ?').bind(reference).first();
    if (!row || row.status === 'invited') return adminJson({ error: 'Avis introuvable.' }, 404);
    const now = new Date().toISOString();
    const nzonzi = row.published_json ? JSON.parse(row.published_json) : null;
    if (action === 'approve') {
      if (row.status === 'approved') return adminJson({ status: 'approved' });
      await env.DB.prepare("UPDATE reviews SET status = 'approved', reject_reason = '', reviewed_at = ? WHERE reference = ?").bind(now, reference).run();
      if (nzonzi?.contactEmail) {
        await sendMail(env, {
          to: [nzonzi.contactEmail],
          subject: 'Un nouvel avis est publié sur votre fiche',
          replyTo: adminReplyTo(env),
          text: `Bonjour ${nzonzi.firstName},\n\n${row.author_name} a laissé un avis (${row.rating}/5) après votre cérémonie. Il est maintenant visible sur votre fiche :\n${url.origin}/nzonzi/${row.profile_slug}#avis\n\nSi un avis vous semble contraire à nos règles, écrivez-nous en répondant à cet email.\n\nL’équipe Mon Nzonzi`,
        });
      }
      return adminJson({ status: 'approved' });
    }
    const label = REVIEW_REJECT_REASONS[reason];
    await env.DB.prepare("UPDATE reviews SET status = 'rejected', reject_reason = ?, reviewed_at = ? WHERE reference = ?").bind(label, now, reference).run();
    // La famille est informée du refus et de son motif.
    const name = nzonzi ? [nzonzi.firstName, nzonzi.lastName].filter(Boolean).join(' ') : 'ce nzonzi';
    await sendMail(env, {
      to: [row.family_email],
      subject: row.status === 'approved' ? 'Votre avis a été retiré de Mon Nzonzi' : 'Votre avis n’a pas pu être publié',
      replyTo: adminReplyTo(env),
      text: `Bonjour ${row.family_name},\n\nMerci d’avoir pris le temps de donner votre avis sur ${name}. ${row.status === 'approved' ? 'Il a été retiré de sa fiche' : 'Nous ne pouvons pas le publier'} pour la raison suivante :\n${label}.\n\nNos règles sur les avis : ${url.origin}/cgu#avis\nPour toute question, répondez simplement à cet email.\n\nL’équipe Mon Nzonzi`,
    });
    return adminJson({ status: 'rejected' });
  } catch {
    return adminJson({ error: 'Action impossible pour le moment. Réessayez.' }, 503);
  }
}

// ——— Paiements en ligne (Stripe Connect, voir worker/payments.js) ———
// La section des CGU n'apparaît qu'une fois les paiements ouverts à tous (PAYMENTS_ENABLED="true").
// Pendant les tests (PAYMENTS_TEST_EMAILS), les règles sont affichées sur la page de paiement.
// Mode de la clé Stripe : 'test', 'live' (seulement si PAYMENTS_LIVE="true") ou null.
export function stripeKeyMode(env) {
  const key = String(env?.STRIPE_SECRET_KEY || '');
  if (/^(sk|rk)_test_/.test(key)) return 'test';
  if (/^(sk|rk)_live_/.test(key)) return env?.PAYMENTS_LIVE === 'true' ? 'live' : null;
  return null;
}
// Réservations payantes actives pour ce nzonzi (email de connexion) : tous si PAYMENTS_ENABLED, sinon les testeurs.
// Dans ce cas, l'email et le téléphone de la famille et du nzonzi restent masqués jusqu'au paiement de l'acompte.
export function bookingsActiveFor(env, loginEmail) {
  if (!stripeKeyMode(env)) return false;
  return env.PAYMENTS_ENABLED === 'true' || String(env.PAYMENTS_TEST_EMAILS || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean).includes(String(loginEmail || '').toLowerCase());
}
// Coordonnées tapées dans un message (email, téléphone, lien, pseudo) : masquées avant la réservation.
export const CONTACT_MASK = '[coordonnées masquées]';
// Numéro écrit avec n'importe quels séparateurs, en commençant par 0, 00 ou + (France, Belgique, Suisse, Allemagne,
// Royaume-Uni, Pays-Bas, RDC…). Les dates (05/12/2026) et listes de dates (05/12, 06/12, 07/12) restent lisibles.
const PHONE_LIKE = /(?<![\d+])(?<!\d[\s.,])(?:\+|\(?0)[\d\s./,()·–-]*\d/g;
const DATE_IN_TEXT = /(?<!\d)(?:0?[1-9]|[12]\d|3[01])[/.-](?:0?[1-9]|1[0-2])[/.-](?:19|20)\d{2}(?!\d)/g;
const SHORT_DATES = /^(?:0?[1-9]|[12]\d|3[01])\/(?:0?[1-9]|1[0-2])(?:[\s,–-]+(?:0?[1-9]|[12]\d|3[01])\/(?:0?[1-9]|1[0-2]))*$/;
const maskPhone = found => {
  const digits = found.replace(DATE_IN_TEXT, ' ').replace(/\D/g, '').length;
  return digits < (found.startsWith('+') ? 8 : 9) || SHORT_DATES.test(found) ? found : CONTACT_MASK;
};
export function maskContacts(text) {
  return String(text || '')
    .replace(/\b(?:https?:\/\/|www\.)\S+|\b(?:wa\.me|t\.me|m\.me|instagram\.com|facebook\.com|fb\.com|snapchat\.com|tiktok\.com)\/\S*/gi, CONTACT_MASK)
    .replace(/[\w.+-]+\s*(?:@|\(at\)|\[at\]|\barobase\b)\s*[\w-]+(?:\s*(?:\.|\(dot\)|\[dot\]|\bpoint\b)\s*[\w-]+)+/gi, CONTACT_MASK)
    .replace(PHONE_LIKE, maskPhone)
    .replace(/\b6[25679][18][\s.-]?\d{3}[\s.-]?\d{3}\b/g, CONTACT_MASK)   // mobile du Luxembourg, sans indicatif
    .replace(/(?:\+|\b00)\s?\d{2,3}[\s.-]?\(?0?\)?\s?\d(?:[\s.-]?\d{2}){4}\b|\b0\d(?:[\s.-]?\d{2}){4}\b|\b\d{9,}\b/g, CONTACT_MASK)
    .replace(/(^|[\s(])@[\w.]{3,}/g, '$1' + CONTACT_MASK);
}
// Lien personnel de la famille pour échanger avec le nzonzi sur Mon Nzonzi (/echange/<lien>).
export async function conversationToken(env, reference) {
  const existing = await env.DB.prepare('SELECT token FROM conversations WHERE reference = ?').bind(reference).first();
  if (existing) return existing.token;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await env.DB.prepare('INSERT INTO conversations (reference, token, created_at) VALUES (?, ?, ?) ON CONFLICT(reference) DO NOTHING').bind(reference, token, new Date().toISOString()).run();
  return (await env.DB.prepare('SELECT token FROM conversations WHERE reference = ?').bind(reference).first()).token;
}
// Paragraphe de bienvenue ajouté à la confirmation de la première demande d'une famille (F1, voir worker/followup.js).
export const FAMILY_WELCOME_LINE = 'Bienvenue sur Mon Nzonzi ! Votre compte famille est prêt : vous y suivez vos demandes, vos messages et vos réservations.';
export function paymentsPublic(env) {
  return env?.PAYMENTS_ENABLED === 'true' && Boolean(env?.STRIPE_SECRET_KEY);
}
// Boutique : planners homme et couple (worker/planner.js). Ouverte à tous seulement avec PLANNER_ENABLED="true" ;
// PLANNER_TEST_EMAILS rend la page visible par son adresse, sans lien ni référencement, et limite l'achat à ces adresses.
export const plannerOpen = env => env?.PLANNER_ENABLED === 'true' && Boolean(stripeKeyMode(env));
export const plannerVisible = env => plannerOpen(env) || Boolean(String(env?.PLANNER_TEST_EMAILS || '').trim());
// Planner organisation dot offert à la famille dont le nzonzi accepte la demande sur le site : boutique ouverte et réservations ouvertes à tous.
export const plannerGift = env => plannerOpen(env) && paymentsPublic(env);
function plannerTerms(env) {
  if (!plannerVisible(env)) return '';
  return `<h2 id="planner">Planners : conditions de vente</h2>
  <ul>
    <li><strong>Ce que vous achetez</strong> : l’accès à un planner en ligne pour préparer vos fiançailles et votre dot (planner organisation dot) ou votre mariage (planner mariage), vendu par ${publisherName()}. Il s’utilise avec un navigateur récent, sur téléphone ou ordinateur, avec une connexion internet.</li>
    <li><strong>Prix</strong> : le prix affiché sur la page Boutique, en euros ou en livres sterling, payé en une fois par carte, sur la page sécurisée de Stripe. Il n’y a pas d’abonnement.</li>
    ${plannerGift(env) ? '<li><strong>Planner organisation dot offert avec une réservation</strong> : la famille dont la demande est acceptée par un nzonzi sur Mon Nzonzi reçoit le planner organisation dot gratuitement, une seule fois par famille, à l’adresse email de sa demande. Si la réservation est annulée ensuite, elle garde son planner. Un planner acheté avant la réservation n’est pas remboursé. Le planner mariage reste payant.</li>' : ''}
    <li><strong>Livraison</strong> : le lien personnel arrive par email dès que le paiement est confirmé. Toute personne qui a ce lien peut lire et modifier le planner.</li>
    <li><strong>Droit de rétractation</strong> : vous avez en principe 14 jours pour changer d’avis. Comme le planner s’ouvre tout de suite, nous vous demandons avant le paiement d’accepter cet accès immédiat et de renoncer à ce droit.</li>
    <li><strong>Durée</strong> : le planner reste accessible au moins un an après votre dernière cérémonie et après votre dernière visite. Nous vous écrivons 30 jours avant de le supprimer.</li>
    <li><strong>Rappels</strong> : des emails vous préviennent avant vos cérémonies, vos paiements et vos tâches. Ils sont une aide, pas une garantie : gardez vos dates importantes ailleurs aussi. Vous les arrêtez dans « Mes données ».</li>
    <li><strong>Garantie</strong> : si le planner ne marche pas, écrivez à ${contactLink()}. Vous bénéficiez de la garantie légale de conformité des contenus et services numériques : nous corrigeons le problème ou, si ce n’est pas possible, nous vous remboursons.</li>
    <li><strong>Contenu</strong> : les articles, les prix et le guide sont des repères. Chaque famille a ses usages, et la liste remise par la famille passe toujours en premier. Pour la mairie et l’église, vérifiez les démarches auprès d’elles.</li>
    <li><strong>Documents</strong> : le planner mariage garde vos devis et vos contrats (PDF ou photo, 10 Mo par document, 200 Mo en tout). Gardez aussi vos originaux. Vos contrats vous lient à vos prestataires, Mon Nzonzi n’y intervient pas.</li>
  </ul>`;
}
export const PAYMENT_RULES = {
  depositPercent: 30,     // ancien acompte (réservations créées avant le 05/12/2026) ; les nouvelles n'en ont plus
  balanceDays: 80,        // paiement possible à partir de 80 jours avant la cérémonie (Stripe : fonds conservés 90 jours au plus)
  autoReleaseDays: 5,     // sans réponse de la famille après la cérémonie : versement automatique du solde
  fullRefundDays: 30,     // annulation par la famille plus de 30 jours avant : remboursement intégral
  halfRefundDays: 8,      // entre 30 et 8 jours avant : 50 % ; moins de 8 jours : rien (sauf accord du nzonzi)
  withdrawalDays: 14,     // droit de rétractation après le paiement
};
// Le paiement expliqué simplement (fiche du nzonzi, page de réservation), avec un exemple fiançailles + dot.
export function paymentStepsHtml() {
  const r = PAYMENT_RULES;
  return `<ol class="pay-steps">
    <li><strong>Le nzonzi accepte</strong> votre demande et fixe son prix. Rien à payer à ce moment-là.</li>
    <li><strong>Vous payez la cérémonie en entier</strong>, à partir de ${r.balanceDays} jours avant (environ 2 mois et demi). Pas d’acompte.</li>
    <li><strong>L’argent reste bloqué</strong> jusqu’à la cérémonie. Le lendemain, vous confirmez que tout s’est bien passé : le nzonzi est payé.</li>
  </ol>
  <p class="pay-example"><strong>Exemple</strong> : fiançailles le 15 janvier, dot le 15 août, forfait de 1 000 €. Vous payez 500 € fin octobre pour les fiançailles, puis 500 € fin mai pour la dot. Le nzonzi reçoit chaque moitié après la cérémonie.</p>`;
}
export function paymentRulesHtml() {
  const r = PAYMENT_RULES;
  return `<ul>
    <li><strong>Réserver</strong> : la famille envoie sa demande depuis la fiche du nzonzi. Le nzonzi l’accepte en confirmant la date et le prix (prix de sa fiche, plus d’éventuels frais de déplacement). Tous les paiements se font sur Mon Nzonzi, par carte bancaire, sur la page sécurisée de notre prestataire Stripe. Mon Nzonzi ne voit jamais les numéros de carte.</li>
    <li><strong>Paiement</strong> : il n’y a pas d’acompte. La famille paie la totalité du prix de la cérémonie à partir de ${r.balanceDays} jours avant celle-ci (tout de suite si elle a lieu plus tôt) : la réservation est alors confirmée. Avant ce paiement, la réservation n’est pas garantie.</li>
    <li><strong>Fiançailles et dot</strong> : quand la famille confie les deux cérémonies au même nzonzi, le forfait est partagé en deux réservations liées : une moitié pour les fiançailles, une moitié pour la dot. Chaque moitié se paie à partir de ${r.balanceDays} jours avant sa cérémonie et suit les règles ci-dessous avec la date de sa propre cérémonie.</li>
    <li><strong>Protection de la famille</strong> : l’argent reste bloqué chez Stripe jusqu’après la cérémonie. Le lendemain, la famille confirme que tout s’est bien passé et la somme est versée au nzonzi. Si le nzonzi ne s’est pas présenté ou en cas de problème, la famille le signale : l’argent reste bloqué et l’équipe Mon Nzonzi examine la situation avec les deux parties avant de décider d’un remboursement total ou partiel, ou du versement. Sans réponse de la famille dans les ${r.autoReleaseDays} jours, la somme est versée au nzonzi.</li>
    <li><strong>Où va l’argent</strong> : les paiements sont encaissés par Mon Nzonzi pour le compte du nzonzi, via Stripe. 85 % sont versés au nzonzi, 15 % correspondent à la commission Mon Nzonzi, déjà incluse dans le prix. La famille ne paie aucun frais supplémentaire.</li>
    <li><strong>Paiement en dehors du site</strong> : une famille et un nzonzi qui se sont trouvés sur Mon Nzonzi s’engagent à réserver et payer la prestation sur Mon Nzonzi. Un paiement fait en dehors du site n’est pas protégé.</li>
    <li><strong>Reçu</strong> : la famille et le nzonzi reçoivent un email de confirmation à chaque paiement.</li>
    <li><strong>Droit de rétractation</strong> : la famille peut se rétracter dans les ${r.withdrawalDays} jours qui suivent le paiement et être remboursée intégralement. Si la cérémonie a lieu avant la fin de ce délai, la famille demande, en payant, que la prestation soit réalisée avant cette date : une fois la cérémonie passée, la rétractation n’est plus possible.</li>
    <li><strong>Annulation ou absence du nzonzi</strong> : la famille est remboursée intégralement, quelle que soit la date.</li>
    <li><strong>Annulation par la famille</strong> : avant le paiement, la famille peut annuler sans frais. Après le paiement, tout est remboursé pendant le délai de rétractation. Ensuite, la somme payée est remboursée intégralement si l’annulation a lieu plus de ${r.fullRefundDays} jours avant la cérémonie, à 50 % entre ${r.fullRefundDays} et ${r.halfRefundDays} jours avant, et n’est pas remboursée à moins de ${r.halfRefundDays} jours, sauf accord du nzonzi.</li>
    <li><strong>Réservations avec acompte</strong> : les réservations acceptées avant le 5 décembre 2026 gardent leur acompte de ${r.depositPercent} %, versé au nzonzi ${r.withdrawalDays} jours après le paiement et acquis au nzonzi en cas d’annulation par la famille après le délai de rétractation.</li>
    <li><strong>Demander un remboursement</strong> : écrivez à ${contactLink()} en indiquant la référence du paiement. Le remboursement est fait sur la carte utilisée, en général sous 14 jours. Le délai d’arrivée sur le compte dépend ensuite de la banque.</li>
  </ul>`;
}

// Informations légales. Les valeurs vides s'affichent « à compléter ».
export const legalInfo = {
  publisher: '',          // Nom et prénom de l'entrepreneur (suivis de « EI ») ; vide = ligne masquée, à la demande du propriétaire
  tradeName: 'MiAgency',  // Nom commercial
  legalForm: 'Entrepreneur individuel (EI), micro-entreprise',
  address: 'Saint-Ouen-sur-Seine', // Ville seulement : ne jamais publier l'adresse du domicile
  siren: '882 137 425',   // Numéro SIREN (9 chiffres)
  siret: '882 137 425 00022', // Numéro SIRET (14 chiffres)
  email: 'contact@mon-nzonzi.fr', // Email de contact public, ex. contact@mon-nzonzi.fr
  director: 'MiAgency', // Directeur ou directrice de la publication
  updated: '21 décembre 2026',
};
function info(key, label) {
  return legalInfo[key] ? escapeHtml(legalInfo[key]) : `<mark class="todo">${label} à compléter</mark>`;
}
function publisherName() {
  if (!legalInfo.publisher) return info('tradeName', 'Nom commercial');
  const name = `${escapeHtml(legalInfo.publisher)} EI`;
  return legalInfo.tradeName ? `${escapeHtml(legalInfo.tradeName)} (${name})` : name;
}
function contactLink() {
  return legalInfo.email ? `<a href="mailto:${escapeHtml(legalInfo.email)}">${escapeHtml(legalInfo.email)}</a>` : info('email', 'Email de contact');
}
// Pixels publicitaires (Meta, TikTok, Google, Pinterest) : chacun ne s'active que si son identifiant est défini
// dans Cloudflare (variables META_PIXEL_ID, TIKTOK_PIXEL_ID, GOOGLE_TAG_ID, PINTEREST_TAG_ID).
// Règles CNIL : bandeau avec « Accepter » et « Refuser » aussi visibles, aucun pixel chargé avant « Accepter »,
// choix gardé 6 mois (cookie mnz_cookies), modifiable à tout moment via « Gérer mes cookies » en bas de page.
// Les pixels ne sont jamais ajoutés aux espaces privés (comptes, réservations, échanges, avis, admin).
export const TRACKING_PLATFORMS = {
  meta: { name: 'Meta (Facebook, Instagram)', env: 'META_PIXEL_ID', pattern: /^\d{10,20}$/, policy: 'https://www.facebook.com/privacy/policy/',
    csp: { 'script-src': ['https://connect.facebook.net'], 'connect-src': ['https://www.facebook.com', 'https://connect.facebook.net'], 'img-src': ['https://www.facebook.com'] } },
  tiktok: { name: 'TikTok', env: 'TIKTOK_PIXEL_ID', pattern: /^[A-Z0-9]{15,30}$/, policy: 'https://www.tiktok.com/legal/page/eea/privacy-policy/fr',
    csp: { 'script-src': ['https://analytics.tiktok.com'], 'connect-src': ['https://analytics.tiktok.com', 'https://analytics-ipv6.tiktok.com'], 'img-src': ['https://analytics.tiktok.com'] } },
  google: { name: 'Google (Analytics, Google Ads)', env: 'GOOGLE_TAG_ID', pattern: /^(?:G|AW)-[A-Z0-9]{4,20}$/, policy: 'https://policies.google.com/privacy?hl=fr',
    csp: { 'script-src': ['https://www.googletagmanager.com', 'https://www.googleadservices.com', 'https://googleads.g.doubleclick.net'], 'connect-src': ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.google.com', 'https://*.doubleclick.net', 'https://www.googleadservices.com'], 'img-src': ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://www.google.com', 'https://www.google.fr', 'https://*.doubleclick.net', 'https://www.googleadservices.com'], 'frame-src': ['https://td.doubleclick.net', 'https://www.googletagmanager.com'] } },
  // Google Tag Manager : conteneur de Mon Nzonzi (identifiant public, visible dans chaque page) activé par défaut.
  // La variable GOOGLE_TAG_MANAGER_ID le remplace ; « non » le désactive.
  gtm: { name: 'Google Analytics (via Google Tag Manager)', env: 'GOOGLE_TAG_MANAGER_ID', fallback: 'GTM-NHZX5KBW', pattern: /^GTM-[A-Z0-9]{4,12}$/, policy: 'https://policies.google.com/privacy?hl=fr',
    csp: { 'script-src': ['https://www.googletagmanager.com', 'https://tagmanager.google.com', 'https://www.googleadservices.com', 'https://googleads.g.doubleclick.net'], 'style-src': ['https://tagmanager.google.com', 'https://fonts.googleapis.com'], 'font-src': ['https://fonts.gstatic.com'], 'connect-src': ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.google.com', 'https://*.doubleclick.net', 'https://www.googleadservices.com'], 'img-src': ['https://www.googletagmanager.com', 'https://ssl.gstatic.com', 'https://www.gstatic.com', 'https://*.google-analytics.com', 'https://www.google.com', 'https://www.google.fr', 'https://*.doubleclick.net', 'https://www.googleadservices.com'], 'frame-src': ['https://td.doubleclick.net', 'https://www.googletagmanager.com'] } },
  pinterest: { name: 'Pinterest', env: 'PINTEREST_TAG_ID', pattern: /^\d{10,20}$/, policy: 'https://policy.pinterest.com/fr/privacy-policy',
    csp: { 'script-src': ['https://s.pinimg.com'], 'connect-src': ['https://ct.pinterest.com'], 'img-src': ['https://ct.pinterest.com'] } }
};
// Identifiants valides seulement (Google : plusieurs possibles, séparés par des virgules, ex. « G-XXXX, AW-1234 »).
export function trackingConfig(env) {
  const config = {};
  for (const [key, platform] of Object.entries(TRACKING_PLATFORMS)) {
    const ids = String(env?.[platform.env] ?? platform.fallback ?? '').split(',').map(id => id.trim().toUpperCase()).filter(id => platform.pattern.test(id));
    if (ids.length) config[key] = key === 'google' ? [...new Set(ids)].slice(0, 3) : ids[0];
  }
  return config;
}
export const trackingActive = env => Object.keys(trackingConfig(env)).length > 0;
// Pages où les pixels peuvent être chargés (après accord) : pages publiques uniquement.
export function trackedPath(pathname) {
  return !/^\/(partenaire|famille|reservation|echange|stripe|api|avis|photo|planner|boutique\/merci|boutique\/mesure|hors-ligne)(\/|$)/.test(pathname);
}
// CSP élargie aux seules plateformes actives.
export function trackingCsp(base, config) {
  const extra = {};
  for (const key of Object.keys(config)) for (const [directive, hosts] of Object.entries(TRACKING_PLATFORMS[key].csp)) (extra[directive] ||= []).push(...hosts);
  const parts = base.split(';').map(part => part.trim()).filter(Boolean);
  for (const [directive, hosts] of Object.entries(extra)) {
    const index = parts.findIndex(part => part.split(' ')[0] === directive);
    if (index >= 0) parts[index] += ' ' + [...new Set(hosts)].join(' ');
    else parts.splice(1, 0, `${directive} 'self' ${[...new Set(hosts)].join(' ')}`);
  }
  return parts.join('; ');
}
const consentCss = `.consent{position:fixed;z-index:50;left:16px;right:16px;bottom:16px;max-width:560px;margin:0 auto;padding:20px 22px;background:var(--blanc,#E7E5DD);color:var(--brun,#382D20);border:1px solid rgba(56,45,32,.18);border-radius:20px;box-shadow:0 18px 50px rgba(56,45,32,.28);font-size:15px;line-height:1.5}
.consent[hidden]{display:none}.consent-title{margin:0 0 6px;font-weight:600;font-size:17px}.consent p{margin:0}.consent a{color:inherit;text-underline-offset:3px}
.consent-actions{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px}.consent-actions .btn{min-height:46px;width:100%}
.cookie-link{background:none;border:0;padding:0;color:inherit;font:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer}`;
// Script du bandeau. Le choix est gardé dans le cookie mnz_cookies (« oui » ou « non », 6 mois).
// Après un refus, les cookies des pixels sont effacés et la page rechargée sans eux.
function consentScript(config, lead) {
  return `(()=>{const C=${JSON.stringify(config).replace(/</g, '\\u003c')},LEAD=${lead ? 'true' : 'false'},box=document.getElementById('mnz-consent');if(!box)return;
const get=()=>(document.cookie.match(/(?:^|; )mnz_cookies=(oui|non)(?:;|$)/)||[])[1];
const set=v=>{document.cookie='mnz_cookies='+v+'; Max-Age=15552000; Path=/; SameSite=Lax; Secure'};
const add=src=>{const s=document.createElement('script');s.async=true;s.src=src;document.head.appendChild(s)};
let loaded=false;
const load=()=>{if(loaded)return;loaded=true;
if(C.meta){!function(f,n){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=true;n.version='2.0';n.queue=[]}(window);add('https://connect.facebook.net/fr_FR/fbevents.js');fbq('init',C.meta);fbq('track','PageView')}
if(C.tiktok){!function(w,t){w.TiktokAnalyticsObject=t;var q=w[t]=w[t]||[];q.methods=['page','track','identify','instances','debug','on','off','once','ready','alias','group','enableCookie','disableCookie','holdConsent','revokeConsent','grantConsent'];q.setAndDefer=function(o,m){o[m]=function(){o.push([m].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<q.methods.length;i++)q.setAndDefer(q,q.methods[i]);q.instance=function(id){for(var e=q._i[id]||[],k=0;k<q.methods.length;k++)q.setAndDefer(e,q.methods[k]);return e};q.load=function(id,o){var u='https://analytics.tiktok.com/i18n/pixel/events.js';q._i=q._i||{};q._i[id]=[];q._i[id]._u=u;q._t=q._t||{};q._t[id]=+new Date;q._o=q._o||{};q._o[id]=o||{};add(u+'?sdkid='+id+'&lib='+t)};q.load(C.tiktok);q.page()}(window,'ttq')}
if(C.google){window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments)};gtag('consent','default',{ad_storage:'granted',analytics_storage:'granted',ad_user_data:'granted',ad_personalization:'granted'});gtag('js',new Date());C.google.forEach(id=>gtag('config',id));add('https://www.googletagmanager.com/gtag/js?id='+encodeURIComponent(C.google[0]))}
if(C.gtm){window.dataLayer=window.dataLayer||[];window.gtag=window.gtag||function(){dataLayer.push(arguments)};if(!C.google)gtag('consent','default',{ad_storage:'granted',analytics_storage:'granted',ad_user_data:'granted',ad_personalization:'granted'});dataLayer.push({'gtm.start':Date.now(),event:'gtm.js'});add('https://www.googletagmanager.com/gtm.js?id='+encodeURIComponent(C.gtm))}
if(C.pinterest){!function(){if(window.pintrk)return;window.pintrk=function(){window.pintrk.queue.push(Array.prototype.slice.call(arguments))};window.pintrk.queue=[];window.pintrk.version='3.0';add('https://s.pinimg.com/ct/core.js')}();pintrk('load',C.pinterest);pintrk('page')}
if(LEAD){const key='mnz_lead:'+location.pathname;let seen=false;try{seen=sessionStorage.getItem(key)==='1';sessionStorage.setItem(key,'1')}catch{}
if(!seen){if(C.meta)fbq('track','Lead');if(C.tiktok)ttq.track('SubmitForm');if(C.google)gtag('event','generate_lead');else if(C.gtm)dataLayer.push({event:'generate_lead'});if(C.pinterest)pintrk('track','lead')}}};
const wipe=()=>{const host=location.hostname,domains=['',host,'.'+host.replace(/^www\\./,'')];for(const c of document.cookie.split('; ')){const name=c.split('=')[0];if(/^(_fbp|_fbc|_ttp|_tt_|_ga|_gid|_gcl|_pin|_epik|_derived_epik)/.test(name))for(const d of domains)document.cookie=name+'=; Max-Age=0; Path=/'+(d?'; Domain='+d:'')}};
const open=focus=>{box.hidden=false;if(focus)box.querySelector('[data-choix]').focus()};
box.addEventListener('click',e=>{const b=e.target.closest('[data-choix]');if(!b)return;const before=get(),v=b.dataset.choix;set(v);box.hidden=true;if(v==='oui')load();else if(before==='oui'){wipe();location.reload()}});
document.addEventListener('click',e=>{const a=e.target.closest('[data-cookies]');if(!a)return;e.preventDefault();open(true)});
const c=get();if(c==='oui')load();else if(!c)open(false)})();`;
}
export function consentSnippet(config, { lead = false } = {}) {
  const names = Object.keys(config).map(key => TRACKING_PLATFORMS[key].name.split(' (')[0]).join(', ');
  return `<style>${consentCss}</style>
<div id="mnz-consent" class="consent" role="dialog" aria-labelledby="mnz-consent-title" aria-describedby="mnz-consent-text" hidden>
<p id="mnz-consent-title" class="consent-title">Vos cookies, votre choix</p>
<p id="mnz-consent-text">Avec votre accord, nous utilisons des cookies de mesure publicitaire (${escapeHtml(names)}) pour savoir si nos publicités vous ont fait découvrir Mon Nzonzi et pour les montrer à des personnes intéressées. Vous pouvez changer d’avis à tout moment avec « Gérer mes cookies » en bas de page. <a href="/confidentialite#cookies">En savoir plus</a></p>
<div class="consent-actions"><button type="button" class="btn" data-choix="non">Refuser</button><button type="button" class="btn" data-choix="oui">Accepter</button></div>
</div>
<script>${consentScript(config, lead)}</script>`;
}
// Achat d'un planner compté par Pinterest. La page de remerciement contient des secrets (session Stripe dans son adresse, lien
// du planner) : la balise n'y est jamais chargée. Elle l'est dans cette petite page vide, affichée en cadre invisible,
// et seulement si le visiteur a déjà cliqué sur « Accepter ». Pas de </body> : aucun autre script n'y est ajouté.
export function purchaseMeasure(env, { offer, cents, currency, ref }) {
  const { pinterest } = trackingConfig(env);
  if (!pinterest) return null;
  const event = { event_id: ref, order_id: ref, value: cents / 100, currency: currency.toUpperCase(), order_quantity: 1, line_items: [{ product_id: 'planner-' + offer, product_price: cents / 100, product_quantity: 1 }] };
  return new Response(`<!doctype html><html lang="fr"><meta charset="utf-8"><title>Mesure</title><script>(()=>{if(!/(?:^|; )mnz_cookies=oui(?:;|$)/.test(document.cookie))return;
const key='mnz_achat:${ref}';try{if(localStorage.getItem(key))return;localStorage.setItem(key,'1')}catch{}
window.pintrk=function(){window.pintrk.queue.push(Array.prototype.slice.call(arguments))};window.pintrk.queue=[];window.pintrk.version='3.0';
const s=document.createElement('script');s.async=true;s.src='https://s.pinimg.com/ct/core.js';document.head.appendChild(s);
pintrk('load','${pinterest}');pintrk('page');pintrk('track','checkout',${JSON.stringify(event)})})()</script></html>`, { headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': trackingCsp("default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'", { pinterest }) } });
}
export const cookiesLink = '<a class="cookie-link" href="/confidentialite#cookies" data-cookies>Gérer mes cookies</a>';
// Section « Cookies » de la politique de confidentialité : décrit les pixels actifs seulement.
function cookiesSection(env) {
  const config = trackingConfig(env);
  const session = 'Des cookies de connexion sont déposés : mnz_nzonzi (30 jours) quand un nzonzi se connecte à son espace, mnz_famille (30 jours) quand une famille se connecte à son compte, CF_Authorization pour l’administration du site. Ils sont nécessaires au fonctionnement du service et ne demandent donc pas de consentement.';
  if (!Object.keys(config).length) return `<h2 id="cookies">Cookies</h2>
  <p>Le site n’utilise aucun cookie publicitaire. ${session}</p>`;
  const list = Object.keys(config).map(key => `<li><strong>${escapeHtml(TRACKING_PLATFORMS[key].name)}</strong> · <a href="${TRACKING_PLATFORMS[key].policy}" target="_blank" rel="noopener">sa politique de confidentialité</a></li>`).join('');
  return `<h2 id="cookies">Cookies</h2>
  <p>${session}</p>
  <p><strong>Cookies de mesure publicitaire, seulement avec votre accord.</strong> Quand vous cliquez sur « Accepter » dans le bandeau, les outils suivants sont chargés sur les pages publiques du site (accueil, fiches des nzonzi, blog, FAQ…) :</p>
  <ul>${list}</ul>
  <p>Ils servent à savoir combien de personnes arrivent sur le site grâce à nos publicités, combien envoient ensuite une demande à un nzonzi, et à montrer nos publicités à des personnes susceptibles d’être intéressées. Ces plateformes déposent leurs propres cookies (par exemple _fbp, _ttp, _ga, _gcl_au, _pin_unauth), pour 13 mois au plus, et reçoivent l’adresse de la page visitée, votre adresse IP et des informations sur votre navigateur. Certaines peuvent transférer ces données hors de l’Union européenne, dans le cadre prévu par le RGPD. Elles ne reçoivent jamais le contenu de vos demandes, vos messages ni vos coordonnées, et ces outils ne sont jamais chargés dans l’espace famille, l’espace nzonzi, les pages de réservation ni les échanges.</p>
  ${config.pinterest ? '<p>Si vous achetez un planner après avoir accepté, Pinterest reçoit aussi le planner choisi, son prix et un numéro anonyme, pour compter les ventes venues de nos publicités. Il ne reçoit ni votre email ni le lien de votre planner.</p>' : ''}
  <p>Si vous cliquez sur « Refuser », aucun de ces outils n’est chargé et le site fonctionne exactement de la même façon. Votre choix est gardé 6 mois dans le cookie mnz_cookies. Vous pouvez le changer à tout moment : <a class="link" href="/confidentialite#cookies" data-cookies>modifier mes choix</a> (également en bas de chaque page, « Gérer mes cookies »).</p>`;
}
function legalPage(title, body) {
  return layout(title, `<main class="legal" id="main"><div class="shell">
  <p class="kicker">Informations légales</p>
  <h1>${title}</h1>
  <p class="updated">Dernière mise à jour : ${legalInfo.updated}</p>
  ${body}
</div></main>`);
}
const legalPages = {
  '/mentions-legales': () => legalPage('Mentions légales', `
  <h2>Éditeur du site</h2>
  <p>Mon Nzonzi est un service édité par ${escapeHtml(legalInfo.tradeName || 'son éditeur')}.</p>
  <dl>
    <dt>Nom commercial</dt><dd>${info('tradeName', 'Nom commercial')}</dd>
${legalInfo.publisher ? `    <dt>Entrepreneur</dt><dd>${escapeHtml(legalInfo.publisher)} EI</dd>
` : ''}    <dt>Statut</dt><dd>${info('legalForm', 'Statut juridique')}</dd>
    <dt>Adresse</dt><dd>${info('address', 'Adresse')}</dd>
    <dt>SIREN</dt><dd>${info('siren', 'SIREN')}</dd>
    <dt>SIRET</dt><dd>${info('siret', 'SIRET')}</dd>
    <dt>Email</dt><dd>${contactLink()}</dd>
    <dt>Directeur de la publication</dt><dd>${info('director', 'Nom')}</dd>
  </dl>
  <h2>Hébergement</h2>
  <p>Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, États-Unis. <a href="https://www.cloudflare.com" target="_blank" rel="noopener">cloudflare.com</a></p>
  <h2>Propriété intellectuelle</h2>
  <p>Le nom Mon Nzonzi, le logo, les textes et les illustrations du site appartiennent à l’éditeur. Toute reproduction sans autorisation est interdite. Les textes des profils restent la propriété des nzonzi qui les ont rédigés.</p>
  <p>Le site utilise la police Outfit, sous licence SIL Open Font License.</p>
  <h2>Contact</h2>
  <p>Pour toute question ou pour signaler un contenu : <a href="/contact">formulaire de contact</a> ou ${contactLink()}.</p>`),

  '/confidentialite': env => legalPage('Politique de confidentialité', `
  <p>Cette page explique quelles données Mon Nzonzi utilise, pourquoi, et comment exercer vos droits. Nous collectons seulement ce qui est utile à la mise en relation.</p>
  <h2>Responsable du traitement</h2>
  <p>${publisherName()}, ${info('address', 'Adresse')}. Contact : ${contactLink()}.</p>
  <h2>Les données que nous utilisons</h2>
  <ul>
    <li><strong>Familles</strong> : nom, email, téléphone (facultatif), ville, lieu, adresse (pour une salle ou un domicile) et date de la cérémonie, message. Elles servent uniquement à transmettre votre demande au nzonzi choisi.</li>
    <li><strong>Compte famille</strong> : nom, email, téléphone (facultatif) et mot de passe. Le mot de passe est enregistré sous une forme chiffrée irréversible (personne, pas même l’équipe Mon Nzonzi, ne peut le lire). Le compte sert à envoyer vos demandes et à suivre vos demandes, messages et réservations.</li>
    <li><strong>Ma préparation</strong> : si une famille utilise la liste d’étapes de son espace, nous gardons le côté qu’elle indique (futur marié ou future mariée), les étapes cochées, les tâches qu’elle ajoute et les rendez-vous proposés à son nzonzi. Le nzonzi voit les rendez-vous, jamais la liste. Le tout est supprimé avec la demande ; la liste est aussi effacée si la famille supprime son compte.</li>
    <li><strong>Nzonzi</strong> : email de connexion, prénom, nom, email et téléphone de contact, ville, région, langues, présentation, prestations, tarif, conditions, ethnie (facultative) et photo (facultative). Elles servent à créer, vérifier et publier votre fiche.</li>
    <li><strong>Avis</strong> : si une famille donne son avis, nous conservons sa note, son commentaire, le nom affiché qu’elle a choisi, son email et la date de la cérémonie. L’email sert uniquement à l’inviter à donner son avis et à la prévenir si l’avis n’est pas publié ; il n’est jamais affiché.</li>
    <li><strong>Formulaire « Contactez-nous »</strong> : nom, email, téléphone (facultatif), motif et message. Ils nous sont envoyés par email pour vous répondre et ne sont pas enregistrés sur le site.</li>
    ${plannerVisible(env) ? '<li><strong>Planners</strong> : votre email d’achat ou de réservation, et ce que vous écrivez dans votre planner (dates, listes, prénoms, tailles, téléphones, invités, budget, devis et contrats ajoutés, deuxième adresse pour les rappels). Ces informations servent uniquement à faire marcher votre planner et à envoyer vos rappels par email, que vous pouvez arrêter (exécution du contrat, article 6.1.b du RGPD). L’équipe Mon Nzonzi voit les ventes, pas le contenu des planners. Demandez l’accord de vos proches avant de noter leurs informations.</li>' : ''}
    <li><strong>Langue</strong> : si vous consultez le site dans une autre langue que le français, nous gardons ce choix avec votre adresse email pour vous écrire dans cette langue.</li>
    <li><strong>Notifications</strong> : si vous les activez dans votre espace, nous gardons l’adresse technique donnée par votre navigateur (service de Google, Apple, Mozilla ou Microsoft) pour vous prévenir d’une nouvelle demande, d’un message, d’un rendez-vous ou d’une étape de réservation. Le contenu est chiffré pour votre seul appareil. Vous pouvez les couper à tout moment ; elles s’arrêtent aussi quand vous vous déconnectez sur cet appareil ou supprimez votre compte.</li>
    <li><strong>Données techniques</strong> : adresse IP et journaux techniques, utilisés pour la sécurité du site et contre les envois abusifs. L’adresse IP liée à une demande est conservée sous une forme non lisible (empreinte).</li>
  </ul>
  <h2>Pourquoi et sur quelle base</h2>
  <ul>
    <li>Transmettre la demande d’une famille à un nzonzi : mesures prises à votre demande (article 6.1.b du RGPD).</li>
    <li>Publier la fiche d’un nzonzi et gérer son espace : exécution des conditions d’utilisation (article 6.1.b).</li>
    <li>Inviter une famille à donner son avis après sa cérémonie et publier les avis : intérêt légitime de Mon Nzonzi et des familles à disposer d’avis fiables (article 6.1.f). Vous pouvez ignorer l’invitation, et demander à tout moment le retrait de votre avis.</li>
    <li>Sécurité du site et lutte contre le spam : intérêt légitime de Mon Nzonzi (article 6.1.f).</li>
    <li>Emails de suivi aux nzonzi : les emails liés au compte, au profil, aux demandes et aux réservations (bienvenue, vérification du profil, rappels de cérémonie…) relèvent de l’exécution des conditions d’utilisation (article 6.1.b) ; les bilans de visites (semaine et mois), avec le rappel d’activer ses paiements, et les relances après une longue absence relèvent de l’intérêt légitime de Mon Nzonzi (article 6.1.f), avec un lien de désinscription en un clic dans chacun de ces emails.</li>
  </ul>
  <p>L’<strong>ethnie</strong> est une information facultative et déclarative. Elle n’est jamais déduite d’un nom ou d’une photo. Si un nzonzi la renseigne, elle est affichée sur sa fiche publique avec son accord explicite. Il peut la retirer à tout moment depuis son espace.</p>
  <h2>Qui voit vos données</h2>
  <ul>
    <li>Le nzonzi que vous contactez reçoit votre demande par email et vous répond directement.</li>
    <li>L’équipe Mon Nzonzi reçoit une copie des demandes et vérifie les fiches avant publication.</li>
    <li>Un avis publié affiche la note, le commentaire, le nom choisi par la famille, la date de publication et le mois de la cérémonie. Le nzonzi concerné est prévenu de sa publication.</li>
    <li>Sur une fiche publique, seuls le nom, la ville, la région, les langues, l’ethnie (si renseignée), la présentation, les prestations et le prix sont visibles. L’email et le téléphone d’un nzonzi ne sont jamais affichés.</li>
    <li>Nos prestataires techniques : Cloudflare (hébergement, base de données, connexion à l’espace nzonzi), dont les serveurs peuvent être situés hors de l’Union européenne, avec les garanties prévues par le RGPD (clauses contractuelles types et Data Privacy Framework) ; Brevo (envoi des emails), société française.</li>
  </ul>
  <p>Vos données ne sont jamais vendues ni utilisées pour de la publicité.</p>
  <h2>Combien de temps</h2>
  <ul>
    <li>Demandes des familles : 12 mois après l’envoi (ou jusqu’à la fin de la réservation, si elle est plus tardive), puis supprimées.</li>
    <li>Compte famille : tant que vous l’utilisez. Vous pouvez le supprimer à tout moment depuis votre espace famille (« Supprimer mon compte »).</li>
    <li>Avis : tant que la fiche du nzonzi est en ligne, ou jusqu’à ce que la famille demande leur retrait. Une invitation restée sans réponse expire au bout de 90 jours.</li>
    <li>Profils des nzonzi : tant que le compte est actif. Sur demande, le profil est retiré puis supprimé sous 30 jours.</li>
    ${plannerVisible(env) ? '<li>Planners : au moins un an après votre dernière cérémonie et après votre dernière visite, puis suppression 30 jours après un email de rappel. Vous pouvez tout effacer à tout moment dans « Mes données ». La trace de la vente (montant, date, référence, sans votre email) est gardée pour la comptabilité.</li>' : ''}
    <li>Journaux techniques : quelques jours, selon les règles de notre hébergeur.</li>
  </ul>
  ${cookiesSection(env)}
  <h2>Mesure d’audience</h2>
  <p>Pour connaître la fréquentation du site, nous utilisons Cloudflare Web Analytics, sans cookie et sans identifiant permettant de vous suivre d’un site à l’autre. Nous voyons uniquement des statistiques globales : nombre de visites, pages consultées, pays, type d’appareil et site d’où vient la visite (par exemple Instagram ou Google). Ces données ne servent pas à de la publicité.</p>
  <p>Pour connaître la fréquentation en temps réel et montrer à chaque nzonzi combien de personnes consultent sa fiche et depuis quels pays, le site compte aussi lui-même les visites des pages et des fiches, sans cookie. Votre adresse IP n’est pas enregistrée : seule une empreinte chiffrée et impossible à relier à vous, effacée le lendemain, évite de compter deux fois la même visite dans la journée. Seuls des totaux par jour sont conservés : nombre de visites, pages vues, actions (par exemple formulaire envoyé ou clic vers WhatsApp), site d’où viennent les visites, pays et nom du réseau (fournisseur d’accès ou hébergeur), déduits de la connexion, sans adresse précise. Aucun parcours individuel n’est enregistré.</p>
  <p>De la même façon, pour améliorer l’inscription des nzonzi, le site compte combien de personnes ouvrent la page d’inscription, commencent à la remplir ou reçoivent un message d’erreur. Rien de ce que vous tapez n’est envoyé avant que vous cliquiez sur « Créer mon compte ». Une fois votre compte créé, nous savons si vous avez confirmé votre adresse, commencé et envoyé votre profil, pour vous aider à terminer votre inscription.</p>
  <h2>Vos droits</h2>
  <p>Vous pouvez demander l’accès à vos données, leur correction, leur suppression, leur portabilité, ou vous opposer à leur utilisation, en écrivant à ${contactLink()}. Nous répondons sous un mois.</p>
  <p>Si vous estimez que vos droits ne sont pas respectés, vous pouvez saisir la CNIL : <a href="https://www.cnil.fr/fr/plaintes" target="_blank" rel="noopener">cnil.fr/fr/plaintes</a>. Si vous vivez en Belgique, vous pouvez aussi saisir l’Autorité de protection des données (<a href="https://www.autoriteprotectiondonnees.be" target="_blank" rel="noopener">autoriteprotectiondonnees.be</a>) ; au Luxembourg, la CNPD (<a href="https://cnpd.public.lu" target="_blank" rel="noopener">cnpd.public.lu</a>) ; en Allemagne, l’autorité de protection des données de votre Land (liste sur <a href="https://www.bfdi.bund.de" target="_blank" rel="noopener">bfdi.bund.de</a>) ; au Royaume-Uni, l’Information Commissioner’s Office (<a href="https://ico.org.uk" target="_blank" rel="noopener">ico.org.uk</a>), la loi britannique sur la protection des données s’appliquant alors aussi ; en Suisse, le Préposé fédéral à la protection des données et à la transparence (<a href="https://www.edoeb.admin.ch" target="_blank" rel="noopener">edoeb.admin.ch</a>), la loi suisse sur la protection des données s’appliquant alors aussi.</p>`),

  '/cgu': env => legalPage('Conditions d’utilisation', `
  <h2>1. Le service</h2>
  <p>Mon Nzonzi est un annuaire qui aide les familles à trouver un nzonzi (porte-parole ou médiateur) pour préparer les fiançailles et la cérémonie de dot, dans le respect des coutumes de chacun, en France, en Belgique, en Suisse, au Luxembourg, en Allemagne et au Royaume-Uni. Mon Nzonzi met en relation les familles et les nzonzi. Il n’organise pas la cérémonie et n’est pas partie à l’accord conclu entre une famille et un nzonzi.</p>
  <h2>2. Pour les familles</h2>
  <ul>
    <li>La consultation de l’annuaire et l’envoi d’une demande sont gratuits et sans engagement.</li>
    <li>Pour envoyer une demande, la famille crée un compte gratuit avec son email (confirmé par un code) et un mot de passe personnel, qu’elle garde secret. Elle peut supprimer son compte à tout moment depuis son espace.</li>
    <li>Le prix affiché sur une fiche est un forfait indicatif qui couvre les fiançailles et la dot avec le même nzonzi, commission Mon Nzonzi incluse. Pour une seule des deux cérémonies, le nzonzi adapte son prix en répondant à la demande. Les détails (durée, déplacements, déroulé) se décident directement avec le nzonzi.</li>
    <li>${paymentsPublic(env) ? 'Le paiement en ligne est décrit dans la section « Paiement, annulation et remboursement » ci-dessous.' : 'Mon Nzonzi n’encaisse aucun paiement à ce jour. Les modalités de paiement en ligne seront précisées ici avant leur ouverture.'}</li>
    <li>Merci de rester courtois et d’utiliser le formulaire uniquement pour une demande réelle.</li>
  </ul>
  <h2>3. Pour les nzonzi</h2>
  <ul>
    <li>L’inscription et la création du profil sont gratuites. Le profil est publié après vérification par l’équipe Mon Nzonzi, qui peut refuser ou retirer un profil, notamment s’il est incomplet, trompeur ou contraire à ces conditions.</li>
    <li>Le nzonzi garantit que les informations de son profil sont exactes et qu’il a le droit de publier sa photo.</li>
    <li>Il fixe librement la rémunération qu’il souhaite recevoir pour accompagner une famille aux fiançailles et à la dot (forfait). Le prix affiché aux familles inclut la commission Mon Nzonzi (15 % du prix total).</li>
    <li>Il s’engage à répondre aux familles avec respect et à utiliser leurs coordonnées uniquement pour leur demande.</li>
    <li>Il exerce son activité en toute indépendance et reste responsable de ses obligations (déclarations, assurances, impôts).</li>
    <li>Il peut modifier son profil à tout moment depuis son espace, ou demander sa suppression à ${contactLink()}.</li>
  </ul>
  <h2 id="avis">4. Avis des familles</h2>
  <ul>
    <li><strong>Qui peut donner un avis</strong> : seules les familles qui ont contacté un nzonzi avec le formulaire de sa fiche. Elles reçoivent par email un lien personnel, 2 jours après la date de la cérémonie (ou 45 jours après leur demande si aucune date n’a été indiquée). Ce lien est valable 90 jours et ne permet de donner qu’un seul avis. Les avis sont donc liés à une vraie demande, mais Mon Nzonzi ne peut pas vérifier que la cérémonie a bien eu lieu : la famille le confirme en cochant une case.</li>
    <li><strong>Vérification</strong> : chaque avis est lu par l’équipe Mon Nzonzi avant publication, en général sous 7 jours. Le texte n’est jamais modifié. Aucun avis n’est rémunéré ni acheté, et un nzonzi ne peut ni supprimer ni commander un avis.</li>
    <li><strong>Motifs de refus ou de retrait</strong> : propos injurieux, discriminatoires ou diffamatoires ; informations personnelles (téléphone, adresse, nom d’une autre personne) ; avis sans rapport avec la cérémonie ou avec ce nzonzi ; doute sérieux sur l’authenticité de l’avis ou conflit d’intérêts ; publicité. La famille est prévenue par email du refus et de son motif.</li>
    <li><strong>Affichage</strong> : les avis sont classés du plus récent au plus ancien, avec leur date de publication et le mois de la cérémonie. La note moyenne d’un nzonzi est la moyenne de tous ses avis publiés.</li>
    <li><strong>Signaler un avis</strong> : un nzonzi ou une famille peut signaler un avis à ${contactLink()}. Une famille peut aussi demander le retrait de son propre avis.</li>
  </ul>
  ${paymentsPublic(env) ? `<h2 id="paiement">Paiement, annulation et remboursement</h2>${paymentRulesHtml()}` : ''}
  ${plannerTerms(env)}
  <h2>5. Responsabilité</h2>
  <p>Mon Nzonzi vérifie les profils avant publication mais ne peut pas garantir le déroulement d’une cérémonie. En cas de désaccord entre une famille et un nzonzi, la solution se trouve d’abord entre eux. Vous pouvez nous signaler tout problème à ${contactLink()}.</p>
  <h2>6. Données personnelles</h2>
  <p>Voir la <a href="/confidentialite">politique de confidentialité</a>.</p>
  <h2>7. Modifications et droit applicable</h2>
  <p>Ces conditions peuvent évoluer. La version en vigueur est celle publiée sur cette page. Elles sont soumises au droit français. Si vous êtes un consommateur résidant en Belgique, en Suisse, au Luxembourg, en Allemagne ou au Royaume-Uni, vous gardez les protections que vous accorde la loi de votre pays.</p>`),
};

// Page « Bientôt disponible » (9/12/2026) : avant l'ouverture, l'accueil, les fiches, la FAQ et « À propos »
// affichent cette page. Le blog, les pages légales, les espaces famille / nzonzi, l'admin, les paiements et l'API
// restent ouverts. Ouverture automatique le 15/12/2026 à minuit (heure de Paris).
// Secret SITE_FERME : « oui » garde le site fermé après la date, « non » l'ouvre tout de suite.
// Sans secret, seul le domaine mon-nzonzi.fr est fermé (les aperçus et les tests voient le site normal).
export const SITE_OPENING = '2026-12-15T00:00:00+01:00';
const CLOSED_PATHS = new Set(['/', '/index.html', '/nzonzi', '/faq', '/a-propos']);
export function siteClosed(request, env, now = Date.now()) {
  const url = new URL(request.url);
  if (!CLOSED_PATHS.has(url.pathname) && !url.pathname.startsWith('/nzonzi/')) return false;
  const flag = String(env?.SITE_FERME || '').trim().toLowerCase();
  if (flag === 'non') return false;
  if (flag === 'oui') return true;
  return /(^|\.)mon-nzonzi\.fr$/.test(url.hostname) && now < Date.parse(SITE_OPENING);
}
// Réponse 503 + Retry-After : Google comprend que la fermeture est temporaire et garde les pages déjà indexées.
export function comingSoonResponse(request, now = Date.now()) {
  const opening = Date.parse(SITE_OPENING);
  const retry = Math.max(3600, Math.round((opening - now) / 1000));
  return new Response(request.method === 'HEAD' ? null : comingSoonPage(now), { status: 503, headers: { ...catalogHeaders, 'Cache-Control': 'no-store', 'Retry-After': String(retry), 'Content-Type': 'text/html; charset=utf-8' } });
}
export function comingSoonPage(now = Date.now()) {
  const days = Math.ceil((Date.parse(SITE_OPENING) - now) / 864e5);
  const countdown = days > 1 ? `Plus que ${days} jours` : days === 1 ? 'Ouverture demain' : 'Ouverture imminente';
  return layout('Bientôt disponible', `<main id="main" class="soon">
<section class="hero" aria-labelledby="soon-title"><div class="shell">
  <div class="hero-copy"><p class="kicker">Bientôt disponible</p>
  <h1 id="soon-title">Mon Nzonzi ouvre le <strong>15 décembre</strong>.</h1>
  <p class="lead">Mon Nzonzi met en relation les familles et les nzonzi, les porte-paroles qui parlent au nom de la famille aux fiançailles et à la cérémonie de dot. Bientôt, vous pourrez trouver un nzonzi qui parle vos langues et connaît vos coutumes, près de chez vous.</p>
  <p class="soon-date"><span class="soon-day">Mardi 15 décembre 2026</span><span class="soon-count">${countdown}</span></p>
  <div class="hero-actions"><a class="btn light" href="/partenaire/inscription">Je suis nzonzi, je m’inscris ${icon('arrow')}</a><a class="link" href="/blog">Lire le blog</a></div></div>
  <figure class="hero-art">${motionScene}<figcaption>Une parole qui rassemble.</figcaption></figure>
</div></section>
<section class="method" aria-labelledby="soon-how"><div class="shell">
  <div class="section-heading"><p class="kicker">Dès l’ouverture</p><h2 id="soon-how">Ce que vous <strong>pourrez faire</strong></h2></div>
  <ol class="steps">
    <li><h3>Cherchez</h3><p>Des nzonzi près de chez vous, par région, langue ou ethnie.</p></li>
    <li><h3>Choisissez</h3><p>Des profils vérifiés par notre équipe, avec leur forfait fiançailles + dot.</p></li>
    <li><h3>Contactez</h3><p>Échangez avec le nzonzi pour préparer votre cérémonie.</p></li>
  </ol>
</div></section>
<section class="directory" aria-labelledby="recruit-title"><div class="shell"><div class="recruit">
  <div class="recruit-copy"><p class="kicker">Vous êtes nzonzi ?</p>
  <h3 id="recruit-title">Inscrivez-vous <strong>avant l’ouverture</strong>.</h3>
  <p>Vous portez la parole des familles aux fiançailles ou à la dot ? Créez votre profil dès maintenant : il sera visible des familles le jour de l’ouverture.</p>
  <ul class="recruit-points">
    <li>${icon('check')} Inscription gratuite, sans engagement</li>
    <li>${icon('check')} Vous fixez votre forfait fiançailles + dot</li>
    <li>${icon('check')} Profil vérifié par notre équipe avant publication</li>
  </ul>
  <a class="btn light" href="/partenaire/inscription">Créer mon compte nzonzi ${icon('arrow')}</a></div>
  <p class="recruit-family">Vous êtes une famille ? Rendez-vous le 15 décembre. D’ici là, suivez-nous sur <a href="https://www.instagram.com/monnzonzi/" target="_blank" rel="noopener">Instagram</a> ou lisez <a href="/blog">notre blog</a>.</p>
</div></div></section>
</main>`, { closed: true });
}

// Adresse finissant par « / » (/faq/, /nzonzi/miguel-teka/) : renvoyée vers la bonne page.
function tidyPath(url) {
  const path = url.pathname.slice(0, -1);
  if (!url.pathname.endsWith('/') || !(['/nzonzi', '/faq', '/a-propos', '/contact'].includes(path) || Object.hasOwn(legalPages, path) || /^\/(?:nzonzi|blog)\/[a-z0-9-]+$/.test(path))) return '';
  return path + url.search;
}
export async function catalog(request, env, regions) {
  const url = new URL(request.url);
  const { pathname } = url;
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  const tidy = isRead ? tidyPath(url) : '';
  if (tidy) return new Response(null, { status: 301, headers: { ...catalogHeaders, Location: tidy } });
  const asset = siteAssetRoutes.get(pathname);
  if (asset) {
    const [file, type] = asset;
    const source = siteAssets[file];
    if (!isRead || !source) return new Response(null, { status: isRead ? 404 : 405, headers: catalogHeaders });
    return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(source), byte => byte.charCodeAt(0)), {
      // Logo, police, images : mis en cache un jour par le navigateur (pages plus rapides).
      headers: { ...catalogHeaders, 'Cache-Control': 'public, max-age=86400', 'Content-Type': type },
    });
  }
  if (pathname === '/robots.txt' || pathname === '/sitemap.xml') {
    if (!isRead) return new Response(null, { status: 405, headers: catalogHeaders });
    const body = pathname === '/robots.txt' ? robotsTxt() : sitemap(await listedProfiles(env), env);
    return new Response(request.method === 'HEAD' ? null : body, { headers: { ...catalogHeaders, 'Cache-Control': 'public, max-age=3600', 'Content-Type': pathname === '/robots.txt' ? 'text/plain; charset=utf-8' : 'application/xml; charset=utf-8' } });
  }
  if (pathname === '/blog' || pathname === '/blog/' || pathname.startsWith('/blog/')) {
    if (!isRead) return new Response(null, { status: 405, headers: catalogHeaders });
    if (pathname === '/blog/') return new Response(null, { status: 301, headers: { ...catalogHeaders, Location: '/blog' } });
    const article = pathname === '/blog' ? null : blogArticles.find(entry => pathname === '/blog/' + entry.slug);
    if (pathname !== '/blog' && !article) return catalogResponse(request.method === 'HEAD' ? null : layout('Article introuvable', '<main class="article" id="main"><div class="shell"><h1>Article introuvable</h1><a class="back" href="/blog">Tous les articles</a></div></main>'), 404);
    return catalogResponse(request.method === 'HEAD' ? null : article ? articlePage(article) : blogIndexPage());
  }
  if (pathname === '/faq') {
    if (!isRead) return new Response(null, { status: 405, headers: catalogHeaders });
    return catalogResponse(request.method === 'HEAD' ? null : faqPage());
  }
  if (pathname === '/a-propos') {
    if (!isRead) return new Response(null, { status: 405, headers: catalogHeaders });
    return catalogResponse(request.method === 'HEAD' ? null : aboutPage());
  }
  const legal = legalPages[pathname];
  if (legal) {
    if (!isRead) return new Response(null, { status: 405, headers: catalogHeaders });
    return catalogResponse(request.method === 'HEAD' ? null : legal(env));
  }
  if (pathname === '/contact') return helpRoute(request, env);
  if (pathname.startsWith('/avis/')) return reviewRoute(request, env, pathname.slice(6));
  if (pathname !== '/' && pathname !== '/index.html' && pathname !== '/nzonzi' && !pathname.startsWith('/nzonzi/')) return null;
  const profiles = await listedProfiles(env);
  const filters = filterState(url.searchParams, regions);
  if (pathname === '/' || pathname === '/index.html') {
    if (!isRead) return new Response(null, { status: 405, headers: catalogHeaders });
    return catalogResponse(request.method === 'HEAD' ? null : directoryPage(filters, regions, profiles, paymentsPublic(env), visitorCountry(request)));
  }
  if (pathname === '/nzonzi') {
    if (!isRead) return new Response(null, { status: 405, headers: catalogHeaders });
    return catalogResponse(request.method === 'HEAD' ? null : nzonziListPage(filters, regions, profiles, visitorCountry(request)));
  }
  const profile = profiles.find(entry => pathname === '/nzonzi/' + entry.slug);
  if (!profile) return catalogResponse(request.method === 'HEAD' ? null : layout('Profil introuvable', '<main class="profile" id="main"><div class="shell"><h1>Profil introuvable</h1><a class="back" href="/nzonzi">Retour aux profils</a></div></main>'), 404);
  const query = filterQuery(filters);
  if (request.method === 'POST') return sendContactRequest(request, env, profile, query);
  if (!isRead) return new Response(null, { status: 405, headers: catalogHeaders });
  if (request.method === 'HEAD') return catalogResponse(null);
  const family = await familySession(request, env);
  return catalogResponse(profilePage(profile, query, { family, welcome: Boolean(family) && url.searchParams.get('compte') === '1', sent: url.searchParams.get('envoye') === '1', reviews: await publishedReviews(env, profile.slug) }, env));
}

// Page d'administration : liste des profils et validation avant publication.
// Le contenu est inséré avec textContent côté navigateur (aucun HTML venant des profils).
export function adminPage(extra = '', shop = '') {
  const payments = Boolean(extra);
  const tab = (id, label) => `<a href="#${id}" data-tab="${id}">${label}<span class="count" data-count="${id}" hidden></span></a>`;
  return layout('Tableau de bord', `<main class="profile admin" id="main"><div class="shell">
  <p class="kicker">Administration</p>
  <h1>Tableau de bord</h1>
  <p id="admin-status" class="muted" role="status" aria-live="polite">Chargement…</p>
  <nav class="space-tabs admin-tabs" aria-label="Administration">${tab('apercu', 'Vue d’ensemble')}${tab('nzonzi', 'Nzonzi')}${tab('familles', 'Familles')}${tab('demandes', 'Demandes')}${payments ? tab('paiements', 'Paiements') : ''}${shop ? tab('boutique', 'Boutique') : ''}${tab('avis', 'Avis')}${tab('visites', 'Visites')}</nav>

  <div class="admin-panel" data-panel="apercu">
    <section aria-labelledby="todo-title" class="admin-first"><h2 id="todo-title">À faire</h2><ul id="todo" class="admin-todo"></ul></section>
    <section aria-labelledby="numbers-title"><h2 id="numbers-title">En chiffres</h2><div id="kpis" class="kpi-groups"></div></section>
    <section aria-labelledby="tools-title"><h2 id="tools-title">Mes outils</h2><div class="admin-tools"><a href="https://app.brevo.com/" target="_blank" rel="noopener"><strong>Brevo</strong><span>Emails du site : envois, contacts, clé API</span></a><a href="https://dash.cloudflare.com/" target="_blank" rel="noopener"><strong>Cloudflare</strong><span>Hébergement, base de données, accès à l’espace nzonzi</span></a><a href="https://dashboard.stripe.com/payments" target="_blank" rel="noopener"><strong>Stripe · Paiements</strong><span>Paiements reçus, remboursements</span></a><a href="https://dashboard.stripe.com/connect/accounts/overview" target="_blank" rel="noopener"><strong>Stripe · Comptes nzonzi</strong><span>Comptes Connect des nzonzi, virements</span></a></div></section>
    <section aria-labelledby="activity-title"><h2 id="activity-title">Dernières activités</h2><ol id="activity" class="activity"></ol></section>
  </div>

  <div class="admin-panel" data-panel="nzonzi" hidden>
    <p class="lead admin-first">Un profil n’apparaît dans l’annuaire qu’après votre validation. Quand un nzonzi modifie un profil déjà publié, l’ancienne version reste en ligne jusqu’à votre nouvelle validation.</p>
    <section aria-labelledby="signups-title" class="signups"><div class="signups-head"><h2 id="signups-title">Inscriptions</h2><label class="field"><span>Période</span><select id="signups-period"><option value="7">7 derniers jours</option><option value="30" selected>30 derniers jours</option><option value="tout">Depuis le début</option></select></label></div>
    <p class="muted">Combien de personnes passent chaque étape pour devenir nzonzi, et où elles s’arrêtent. Compté par le site, sans cookie : une personne est comptée une fois par jour à chaque étape, sans les robots ni vous quand vous êtes connecté à l’admin. Ce que les personnes tapent n’est jamais enregistré avant qu’elles cliquent sur « Créer mon compte ».</p>
    <p id="signups-status" class="muted" role="status"></p>
    <ol id="signups-funnel" class="funnel"></ol>
    <ul id="signups-leaks" class="signups-leaks"></ul>
    <h3 class="visits-h">Inscriptions pas terminées</h3><p class="muted">Comptes créés sans profil envoyé. Relances automatiques par email : une le lendemain si l’adresse n’est pas confirmée, puis deux si le profil n’est pas envoyé ; vous pouvez aussi les contacter vous-même.</p>
    <div id="list-abandons" class="admin-list"></div></section>
    <label class="field admin-search"><span>Rechercher un nzonzi</span><input type="search" data-search="nzonzi" placeholder="Nom, ville, email…"></label>
    <section aria-labelledby="pending-title"><h2 id="pending-title">À valider</h2><div id="list-pending" class="admin-list" data-filter="nzonzi"></div></section>
    <section aria-labelledby="approved-title"><h2 id="approved-title">En ligne dans l’annuaire</h2><div id="list-approved" class="admin-list" data-filter="nzonzi"></div></section>
    <section aria-labelledby="rejected-title"><h2 id="rejected-title">Hors ligne (refusés ou retirés)</h2><div id="list-rejected" class="admin-list" data-filter="nzonzi"></div></section>
  </div>

  <div class="admin-panel" data-panel="familles" hidden>
    <p class="lead admin-first">Les familles créent leur compte quand elles envoient une demande depuis une fiche.</p>
    <label class="field admin-search"><span>Rechercher une famille</span><input type="search" data-search="familles" placeholder="Nom, email, téléphone…"></label>
    <div id="list-families" class="admin-list" data-filter="familles"></div>
  </div>

  <div class="admin-panel" data-panel="demandes" hidden>
    <section aria-labelledby="requests-title" class="admin-first"><h2 id="requests-title">Demandes des familles</h2><p class="muted">Toutes les demandes envoyées depuis les fiches (les 500 dernières). Vous en recevez aussi une copie par email.</p>
    <div class="admin-filters"><label class="field admin-search"><span>Rechercher</span><input type="search" id="requests-search" data-search="demandes" placeholder="Famille, nzonzi, ville, email…"></label>
    <label class="field"><span>Afficher</span><select id="requests-filter"><option value="">Toutes les demandes</option><option value="late">À relancer (plus de 48 h sans réponse)</option><option value="failed">Échec de l’envoi</option><option value="read">Reçues par le nzonzi</option></select></label></div>
    <div id="list-requests" class="admin-list" data-filter="demandes"></div></section>
  </div>

  ${payments ? `<div class="admin-panel" data-panel="paiements" hidden>
    <section aria-labelledby="estimate-title" class="admin-first estimate"><h2 id="estimate-title">Estimation de mes commissions</h2>
    <p class="muted">D’après les tarifs affichés en ce moment par les nzonzi en ligne. Votre commission est de 15 % du prix payé par la famille.</p>
    <div class="kpi-group money"><div id="estimate-kpis" class="kpi-row"></div>
    <label class="field estimate-count"><span>Réservations par mois (votre hypothèse)</span><input type="number" id="estimate-count" min="0" max="1000" step="1" value="4" inputmode="numeric"></label></div>
    <div class="estimate-table"><table><thead><tr><th scope="col">Nzonzi</th><th scope="col">Reçoit</th><th scope="col">Prix famille</th><th scope="col">Votre commission</th></tr></thead><tbody id="estimate-rows"></tbody><tfoot id="estimate-total"></tfoot></table></div>
    <p id="estimate-note" class="muted visits-note"></p></section>
    <div>${extra}</div></div>` : ''}

  ${shop ? `<div class="admin-panel" data-panel="boutique" hidden>${shop}</div>` : ''}

  <div class="admin-panel" data-panel="avis" hidden>
  <section id="avis-section" aria-labelledby="reviews-title" class="admin-first"><h2 id="reviews-title">Avis des familles</h2><p class="muted">Les familles qui ont contacté un nzonzi reçoivent un lien par email 2 jours après la date de leur cérémonie (45 jours après leur demande si elles n’ont pas donné de date). Un avis n’est publié qu’après votre accord. En cas de refus ou de retrait, la famille reçoit le motif par email.</p>
  <div class="admin-actions"><button class="btn secondary" type="button" id="send-invitations">Envoyer maintenant les invitations prévues</button><span id="invited-count" class="muted"></span></div>
  <div id="list-reviews" class="admin-list"></div></section>
  </div>

  <div class="admin-panel" data-panel="visites" hidden>
  <section aria-labelledby="visits-title" class="admin-first"><div class="visits-head"><h2 id="visits-title">Visiteurs du site</h2><button type="button" id="visits-refresh" class="visits-refresh" aria-label="Actualiser les visites" title="Actualiser"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg><span>Actualiser</span></button></div><p class="muted">Chiffres de Cloudflare Web Analytics, sans cookie : une visite correspond à une personne qui arrive sur le site (depuis Instagram, Google, un lien…), les pages vues comptent chaque page ouverte. Le bloc « En direct sur le site » s’actualise toutes les 15 secondes tant que l’onglet est ouvert ; les chiffres Cloudflare, chaque minute (avec quelques minutes de décalage).</p>
  <div id="visits-now" class="kpi-group visits-live" hidden><h3><span><i class="live-dot" aria-hidden="true"></i>En direct sur le site</span><span id="visits-now-updated"></span></h3><div id="visits-now-kpis" class="kpi-row"></div><p id="visits-now-pages" class="muted"></p><p class="muted visits-note">Compteur du site, à la seconde près, sans cookie : il compte aussi les visiteurs qui bloquent Cloudflare. « Sur le site » = personnes qui ont ouvert une page dans les 5 dernières minutes. Vos propres visites ne sont pas comptées tant que votre session admin est ouverte.</p></div>
  <label class="field visits-month"><span>Période</span><select id="visits-month"><option value="">30 derniers jours</option><option value="24h">Dernières 24 h</option></select></label>
  <p id="visits-status" class="muted" role="status"></p>
  <div id="visits" hidden>
    <div class="kpi-group visits-live"><h3><span>Cloudflare : 30 dernières minutes et aujourd’hui</span><span id="visits-updated"></span></h3><div id="visits-live" class="kpi-row"></div><p id="visits-live-pages" class="muted"></p></div>
    <div class="kpi-group"><div id="visits-kpis" class="kpi-row"></div></div>
    <section aria-labelledby="visits-days-title"><h3 id="visits-days-title" class="visits-h">Visites par jour</h3><div id="visits-chart" class="visits-chart" role="img"></div><div class="visits-axis"><span id="visits-first"></span><span id="visits-last"></span></div></section>
    <div class="visits-lists">
      <section><h3 class="visits-h">Pages les plus vues</h3><ol id="visits-pages" class="visits-list"></ol></section>
      <section><h3 class="visits-h">Provenance selon Cloudflare</h3><ol id="visits-sources" class="visits-list"></ol></section>
      <section><h3 class="visits-h">Pays</h3><ol id="visits-countries" class="visits-list"></ol></section>
      <section><h3 class="visits-h">Appareils</h3><ol id="visits-devices" class="visits-list"></ol></section>
    </div>
  </div>
  <section aria-labelledby="visits-site-sources-title"><h3 id="visits-site-sources-title" class="visits-h">D’où viennent les visiteurs</h3><p class="muted">Compteur du site : la provenance de chaque nouveau visiteur du jour (le site d’où il arrive, ou le lien suivi d’un ?utm_source=…). Les clics depuis l’appli TikTok, Instagram ou Facebook sont reconnus même sans lien suivi (depuis le 19 décembre 2026). « Accès direct » = lien tapé, favori, ou appli qui ne dit pas d’où vient le clic. Chiffres disponibles à partir du 17 décembre 2026.</p><ol id="visits-site-sources" class="visits-list"></ol></section>
  <section aria-labelledby="visits-site-countries-title"><h3 id="visits-site-countries-title" class="visits-h">Pays des visiteurs</h3><p class="muted">Compteur du site : le pays de chaque nouveau visiteur du jour, d’après sa connexion internet (un VPN peut le fausser). Touchez un pays pour voir d’où viennent ses visiteurs, les pages vues et leur réseau (opérateur mobile ou box = vraies personnes ; hébergeur ou cloud = souvent un robot). Détail disponible à partir du 24 décembre 2026.</p><ol id="visits-site-countries" class="visits-list"></ol></section>
  <section aria-labelledby="visits-robots-title"><h3 id="visits-robots-title" class="visits-h">Robots écartés</h3><p class="muted">Pages demandées par des programmes qui se font passer pour des visiteurs : ils ne sont pas comptés dans les chiffres ci-dessus. Raisons : se présente comme un robot ; pas de langue de navigateur (un vrai navigateur l’envoie toujours) ; vient d’un hébergeur, d’un cloud ou d’un VPN commercial. Chiffres disponibles à partir du 24 décembre 2026.</p><div id="visits-robots"></div></section>
  <section aria-labelledby="visits-site-actions-title"><h3 id="visits-site-actions-title" class="visits-h">Ce que font les visiteurs</h3><p class="muted">Compteur du site : nombre de personnes (une fois par jour et par action) et, entre parenthèses, le nombre total de fois. Formulaires comptés seulement quand ils sont bien envoyés. Pas de suivi individuel. Chiffres disponibles à partir du 19 décembre 2026.</p><ol id="visits-site-actions" class="visits-list"></ol></section>
  <section aria-labelledby="visits-site-pages-title"><h3 id="visits-site-pages-title" class="visits-h">Pages les plus vues</h3><p class="muted">Compteur du site : pages vues et, entre parenthèses, combien de visiteurs sont arrivés sur le site par cette page. Chiffres disponibles à partir du 19 décembre 2026.</p><ol id="visits-site-pages" class="visits-list"></ol></section>
  <section aria-labelledby="visits-fiches-title"><h3 id="visits-fiches-title" class="visits-h">Visites des fiches nzonzi</h3><p class="muted">Compteur du site (le même que celui affiché aux nzonzi) : une personne par fiche et par jour, sans les robots ni le nzonzi lui-même. Il garde tout l’historique, même quand Cloudflare ne l’a plus.</p><ol id="visits-fiches" class="visits-list"></ol></section>
  <p class="muted visits-retention">Sur l’offre gratuite, Cloudflare ne garantit qu’environ un mois de statistiques détaillées : pour un mois plus ancien, ses chiffres peuvent être incomplets ou absents. Les visites des fiches nzonzi, elles, restent toujours disponibles.</p>
  <div class="admin-actions"><a class="link" href="https://dash.cloudflare.com/?to=/:account/web-analytics" target="_blank" rel="noopener">Voir le détail dans Cloudflare ↗</a></div>
  </section>
  </div>
</div></main>
<style>
.admin h1{margin:14px 0 6px}.admin section{margin-top:34px}.admin .admin-first,.admin section.admin-first{margin-top:0}.admin h2{margin-bottom:14px}
.admin #admin-status{margin-bottom:18px;min-height:1.4em}
.admin-tabs{margin-bottom:30px}.admin-tabs .count[hidden]{display:none}
.admin-list{display:grid;gap:16px}.admin-card{padding:clamp(18px,3vw,28px)}
.admin-card dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 18px;margin:14px 0}.admin-card dt{color:var(--muted);font-size:13px}.admin-card dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.admin-card.late{border-left:5px solid var(--bordeaux)}
.admin-photo{display:flex;align-items:center;gap:14px;margin-top:12px}
.admin-photo img,.admin-photo .initials{width:96px;height:96px;border-radius:50%;object-fit:cover;background:var(--olive);flex:none}
.admin-photo .initials{display:grid;place-items:center;color:#fff;font-size:30px;font-weight:600}
.admin-photo-note{font-size:14px;color:var(--muted)}
.admin-photo-tools{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.admin-photo-tools .btn{cursor:pointer}
.admin-actions{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:12px}
.admin-actions select{width:auto;max-width:100%;min-height:50px}
.admin-actions input[type="text"]{width:auto;flex:1 1 220px;max-width:100%;min-height:50px}
.admin-stars{color:var(--bordeaux);font-size:20px;letter-spacing:2px}.admin-state{font-size:13px;font-weight:650;color:var(--brown)}
.admin-meta{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:6px;color:var(--muted);font-size:14px}
.signups{margin-bottom:28px}.signups-head{display:flex;flex-wrap:wrap;align-items:end;justify-content:space-between;gap:12px}.signups-head h2{margin:0}.signups-head .field{margin:0;min-width:220px}
.funnel{list-style:none;margin:14px 0 0;padding:16px 18px;display:grid;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:18px}
.funnel li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:baseline;font-size:15px}.funnel li strong{font-size:18px;color:var(--ink)}.funnel li .rate{color:var(--muted);font-size:13px;margin-left:6px;font-weight:400}
.funnel .track{grid-column:1/-1;height:10px;border-radius:999px;background:var(--line);overflow:hidden}.funnel .track span{display:block;height:100%;border-radius:999px;background:var(--bordeaux)}.funnel li.anon .track span{background:var(--olive)}
.signups-leaks{margin:12px 0 22px;padding-left:20px;display:grid;gap:4px;font-size:15px}
.admin-search{max-width:420px;margin:0 0 8px}.admin-filters{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin-bottom:14px}.admin-filters .field{margin:0;min-width:240px}
.admin-todo{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.admin-todo a,.admin-todo .done{display:flex;align-items:center;gap:14px;padding:14px 18px;border-radius:16px;background:var(--card);border:1px solid var(--line);color:var(--ink);text-decoration:none;font-weight:500}
.admin-todo a{border-left:5px solid var(--bordeaux)}.admin-todo a:hover{background:#fff}
.admin-todo b{display:inline-grid;place-items:center;min-width:34px;height:34px;padding:0 8px;border-radius:999px;background:var(--bordeaux);color:#fff;font-size:16px}
.admin-todo a span:last-child{margin-left:auto;color:var(--bordeaux);font-size:14px;white-space:nowrap}
.admin-todo .done{background:var(--success);border-color:var(--success)}
.kpi-groups{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}
.kpi-group{padding:18px 20px;border-radius:18px;background:var(--card);border:1px solid var(--line)}
.kpi-group h3{font-size:15px;font-weight:600;color:var(--muted);margin:0 0 12px;display:flex;justify-content:space-between;gap:8px}
.kpi-group h3 a{font-size:14px;color:var(--bordeaux)}
.kpi-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(90px,1fr));gap:12px}
.kpi strong{display:block;font-size:28px;line-height:1.1;color:var(--brun)}.kpi span{font-size:13px;color:var(--muted)}
.kpi.alert strong{color:var(--bordeaux)}.kpi-group.money strong{font-size:22px}.kpi-group.money .kpi-row{grid-template-columns:1fr 1fr}
.estimate .kpi-group{margin-top:14px}.estimate #estimate-note{margin-top:14px}@media(min-width:641px){.estimate .kpi-group.money .kpi-row{grid-template-columns:repeat(3,1fr)}}.estimate-count{margin:18px 0 0;max-width:320px}.estimate-table{margin-top:16px;overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:18px}
.estimate-table table{width:100%;border-collapse:collapse;font-size:15px}.estimate-table th,.estimate-table td{padding:12px 16px;text-align:right;white-space:nowrap;border-top:1px solid var(--line)}.estimate-table thead th{border-top:0;color:var(--muted);font-size:13px;font-weight:600;white-space:normal}.estimate-table th:first-child,.estimate-table td:first-child{text-align:left;white-space:normal}.estimate-table td:last-child{font-weight:650;color:var(--bordeaux)}
.estimate-table tfoot th,.estimate-table tfoot td{border-top:2px solid var(--brun);font-weight:650}
@media(max-width:640px){.estimate-table th,.estimate-table td{padding:10px 8px;font-size:14px}.estimate-table thead th{font-size:12px}}
.admin-tools{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}.admin-tools a{display:grid;align-content:start;gap:4px;padding:16px 20px;border-radius:18px;background:var(--card);border:1px solid var(--line);color:var(--ink);text-decoration:none}.admin-tools a:hover{border-color:var(--bordeaux)}.admin-tools strong{color:var(--bordeaux);font-weight:600}.admin-tools strong::after{content:' ↗'}.admin-tools span{font-size:14px;color:var(--muted)}
.activity{list-style:none;margin:0;padding:0;display:grid;gap:0;background:var(--card);border:1px solid var(--line);border-radius:18px;overflow:hidden}
.activity li{display:grid;grid-template-columns:150px 1fr;gap:14px;padding:12px 18px;border-top:1px solid var(--line)}.activity li:first-child{border-top:0}
.activity time{color:var(--muted);font-size:14px}.activity a{color:var(--ink)}
.visits-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px}.visits-head h2{margin:0}.visits-refresh{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--bordeaux);font:inherit;font-weight:600;cursor:pointer}.visits-refresh:hover{border-color:var(--bordeaux)}.visits-refresh[aria-busy="true"] svg{animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.visits-refresh svg{animation:none!important}}
.visits-month{max-width:280px;margin:18px 0 12px}.visits-month select{width:100%}
.visits-retention{font-size:13px;margin-top:18px}
.visits-h{font-size:16px;font-weight:600;margin:0 0 10px;color:var(--brun)}
#visits section{margin-top:28px}
.visits-chart{display:flex;align-items:flex-end;gap:3px;height:160px;padding:12px;border-radius:18px;background:var(--card);border:1px solid var(--line)}
.visits-chart span{flex:1;min-width:2px;background:var(--bordeaux);border-radius:4px 4px 0 0;min-height:2px}.visits-chart span.zero{background:var(--line)}
.visits-axis{display:flex;justify-content:space-between;color:var(--muted);font-size:13px;margin-top:6px}
.visits-lists{display:grid;gap:8px 24px;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr))}
#visits>.kpi-group{margin-top:8px}#visits>.kpi-group+.kpi-group{margin-top:16px}
.visits-live p{margin:10px 0 0;font-size:14px}#visits-now{margin-bottom:16px}.visits-note{font-size:13px!important}.live-dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--bordeaux);margin-right:8px;vertical-align:middle;animation:live 2s ease-in-out infinite}@keyframes live{50%{opacity:.3}}@media(prefers-reduced-motion:reduce){.live-dot{animation:none}}
.visits-list{list-style:none;margin:0;padding:0;background:var(--card);border:1px solid var(--line);border-radius:18px;overflow:hidden}
.visits-list li{display:flex;justify-content:space-between;gap:12px;padding:10px 16px;border-top:1px solid var(--line);font-size:15px}.visits-list li:first-child{border-top:0}
.visits-list li span:first-child{overflow-wrap:anywhere}.visits-list li.country-item{display:block;padding:0}.country-item summary{display:flex;justify-content:space-between;gap:12px;padding:10px 16px;cursor:pointer;list-style:none}.country-item summary::-webkit-details-marker{display:none}.country-item summary span:first-child::after{content:' ▾';color:var(--muted)}.country-item details[open] summary span:first-child::after{content:' ▴'}.country-item summary span:last-child{color:var(--muted);white-space:nowrap}.country-part{padding:4px 16px 12px}.country-part strong{display:block;font-size:14px;margin:6px 0 4px}.country-part ol{list-style:none;margin:0;padding:0}.country-part li{display:flex;justify-content:space-between;gap:12px;padding:4px 0;border-top:0;font-size:14px}.country-part li span:last-child{color:var(--muted)}#visits-robots .country-part{padding:0 0 8px}.robots-total{font-size:15px;font-weight:600;margin:4px 0 8px}#visits-robots .visits-list li{padding:8px 16px}.visits-list li span:last-child{color:var(--muted);white-space:nowrap}
@media(max-width:640px){.admin-card dl{grid-template-columns:1fr}.admin-card dt{margin-top:6px}.activity li{grid-template-columns:1fr;gap:2px}.admin-filters .field{min-width:0;width:100%}.admin-todo a span:last-child{display:none}}
</style>
<script>
const statusEl = document.getElementById('admin-status');
const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const eur = c => euro.format(c / 100);
const when = v => v ? new Date(v).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '';
const ceremonyNames = { dot: 'Dot', fiancailles: 'Fiançailles', both: 'Fiançailles et dot' };
const labels = {
  pending: p => p.published ? 'Modifications à valider · l’ancienne version reste en ligne' : 'Nouveau profil à valider',
  approved: () => 'Publié dans l’annuaire',
  rejected: p => p.published ? 'Modifications refusées · la version précédente reste en ligne' : 'Non publié',
};
const fields = [
  ['Email de connexion', p => p.email], ['Email de contact', p => p.profile.contactEmail], ['Téléphone', p => p.profile.phone],
  ['Ville', p => p.profile.city], ['Région', p => p.profile.region], ['Zone de déplacement', p => p.profile.travelArea],
  ['Langues', p => p.profile.languages], ['Ethnie déclarée', p => p.profile.community],
  ['Expérience', p => p.profile.experience ? p.profile.experience + ' an(s)' : ''], ['Présentation', p => p.profile.bio],
  ['Prestations', p => p.profile.services],
  ['Rémunération', p => Number(p.profile.rate) > 0 ? euro.format(Number(p.profile.rate)) + ' (prix famille : ' + euro.format(Math.round(Number(p.profile.rate) * 100 / 0.85) / 100) + ')' : ''],
  ['Durée incluse', p => p.profile.duration], ['Conditions', p => p.profile.conditions],
  ['Mis à jour le', p => new Date(p.updatedAt).toLocaleString('fr-FR')],
];
function el(tag, text, className) { const node = document.createElement(tag); if (text) node.textContent = text; if (className) node.className = className; return node; }
const plural = (n, word) => n + ' ' + word + (n > 1 ? 's' : '');
const PAGE_NAMES = { '/': 'Accueil (annuaire)', '/nzonzi': 'Les nzonzi (annuaire)', '/faq': 'FAQ', '/contact': 'Contactez-nous', '/menu': 'Profil (menu du téléphone)', '/famille/messages': 'Messages (famille)', '/a-propos': 'À propos', '/blog': 'Blog', '/famille': 'Espace famille', '/famille/inscription': 'Créer un compte famille', '/famille/connexion': 'Connexion famille', '/mentions-legales': 'Mentions légales', '/confidentialite': 'Confidentialité', '/cgu': 'Conditions d’utilisation' };
const pageLabel = path => PAGE_NAMES[path] || (path.startsWith('/nzonzi/') ? 'Fiche nzonzi : ' + path.slice(8) : path.startsWith('/blog/') ? 'Article : ' + path.slice(6) : path);
const countryNames = (() => { try { return new Intl.DisplayNames(['fr'], { type: 'region' }); } catch { return null; } })();
const countryLabel = code => {
  if (!code || code === 'XX') return 'Pays inconnu';
  let name = code;
  try { name = (countryNames && countryNames.of(code)) || code; } catch {}
  const flag = /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map(c => 127397 + c.charCodeAt(0))) + ' ' : '';
  return flag + name;
};

// Onglets : #apercu, #nzonzi, #familles, #demandes, #paiements, #avis, #visites.
const tabs = [...document.querySelectorAll('.admin-tabs a')];
function showTab(id) {
  if (!document.querySelector('[data-panel="' + id + '"]')) id = 'apercu';
  for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== id;
  for (const a of tabs) if (a.dataset.tab === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
}
window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));
showTab(location.hash.slice(1));
function setCount(id, n) { const c = document.querySelector('[data-count="' + id + '"]'); if (!c) return; c.textContent = n; c.hidden = !n; }

// Recherche : filtre les fiches de la liste sur leur texte.
const norm = s => s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();
function applySearch(name) {
  const input = document.querySelector('[data-search="' + name + '"]');
  const q = norm(input ? input.value.trim() : '');
  const extra = name === 'demandes' ? document.getElementById('requests-filter').value : '';
  for (const list of document.querySelectorAll('[data-filter="' + name + '"]')) for (const item of list.children) {
    if (!item.matches('article')) continue;
    item.hidden = (q && !norm(item.textContent).includes(q)) || (extra && !item.classList.contains('is-' + extra));
  }
}
for (const input of document.querySelectorAll('[data-search]')) input.addEventListener('input', () => applySearch(input.dataset.search));
document.getElementById('requests-filter').addEventListener('change', () => applySearch('demandes'));

let state = { profiles: [], requests: [], families: [], reviews: [], payments: null };
const nzName = slug => { const p = state.profiles.find(x => x.slug === slug); return p ? [p.profile.firstName, p.profile.lastName].join(' ') : slug; };
const section = p => p.status === 'pending' ? 'pending' : p.published ? 'approved' : 'rejected';

function render(profiles) {
  for (const key of ['pending', 'approved', 'rejected']) {
    const list = document.getElementById('list-' + key);
    // Un profil dont les modifications ont été refusées reste en ligne : il est rangé avec les publiés pour pouvoir être retiré.
    const items = profiles.filter(p => section(p) === key);
    list.replaceChildren(...(items.length ? items.map(card) : [el('p', 'Aucun profil.', 'muted')]));
  }
  applySearch('nzonzi');
}
const requestStates = { sent: 'Transmise, réception pas encore confirmée', failed: 'Échec de l’envoi, à relancer à la main', pending: 'Envoi en cours' };
const LATE_MS = 48 * 3600 * 1000;
const isLate = r => r.status === 'sent' && !r.readAt && Date.now() - new Date(r.createdAt) > LATE_MS;
function requestState(r) {
  if (r.readAt) return 'Réception confirmée par le nzonzi le ' + new Date(r.readAt).toLocaleString('fr-FR');
  if (isLate(r)) return '⚠ Réception non confirmée depuis plus de 48 h · à relancer';
  return requestStates[r.status] || r.status;
}
const bookingStates = { accepted: 'Acceptée · paiement en attente', reserved: 'Réservée · payée', paid: 'Payée · argent bloqué jusqu’à la cérémonie', disputed: 'Problème signalé', released: 'Terminée · versée au nzonzi', refunded: 'Remboursée', cancelled: 'Annulée' };
function renderRequests(requests) {
  const list = document.getElementById('list-requests');
  const bookingsByRef = new Map(((state.payments && state.payments.bookings) || []).map(b => [b.reference, b]));
  list.replaceChildren(...(requests.length ? requests.map(r => {
    const article = el('article', '', 'panel admin-card');
    if (isLate(r) || r.status === 'failed') article.classList.add('late');
    article.classList.add(isLate(r) ? 'is-late' : r.status === 'failed' ? 'is-failed' : r.readAt ? 'is-read' : 'is-other');
    article.append(el('span', requestState(r), 'admin-state'), el('h3', r.name + ' → ' + nzName(r.slug)));
    const b = bookingsByRef.get(r.reference);
    const dl = document.createElement('dl');
    for (const [label, value] of [['Reçue le', new Date(r.createdAt).toLocaleString('fr-FR')], ['Type', ceremonyNames[r.ceremonyType] || ''], ['Email', r.email], ['Téléphone', r.phone], ['Ville', r.city], ['Lieu', r.venue], ['Adresse', r.address], ['Cérémonie', r.ceremony], ['Réservation', b ? (bookingStates[b.status] || b.status) + ' · ' + eur(b.amount) : ''], ['Message', r.message]]) if (value) dl.append(el('dt', label), el('dd', value));
    article.append(dl);
    return article;
  }) : [el('p', 'Aucune demande pour le moment.', 'muted')]));
  applySearch('demandes');
}
function renderFamilies(families) {
  const list = document.getElementById('list-families');
  list.replaceChildren(...(families.length ? families.map(f => {
    const article = el('article', '', 'panel admin-card');
    article.append(el('span', f.verified ? 'Email confirmé' : 'Email pas encore confirmé', 'admin-state'), el('h3', f.name || f.email));
    const meta = el('div', '', 'admin-meta');
    for (const t of [f.email, f.phone, 'Inscrite le ' + when(f.createdAt), plural(f.requests, 'demande'), plural(f.bookings, 'réservation'), f.lastRequest ? 'Dernière demande le ' + when(f.lastRequest) : '']) if (t) meta.append(el('span', t));
    article.append(meta);
    if (f.requests) {
      const actions = el('div', '', 'admin-actions');
      const b = el('a', 'Voir ses demandes', 'btn secondary'); b.href = '#demandes';
      b.onclick = () => { document.getElementById('requests-search').value = f.email; document.getElementById('requests-filter').value = ''; applySearch('demandes'); };
      actions.append(b); article.append(actions);
    }
    return article;
  }) : [el('p', 'Aucune famille inscrite pour le moment.', 'muted')]));
  applySearch('familles');
}
const reviewStates = { pending: 'Avis à valider', approved: 'Publié sur la fiche', rejected: 'Refusé ou retiré' };
let reasons = [];
let profileReasons = [];
let removeReasons = [];
let photosEnabled = false;
function renderReviews(data) {
  reasons = data.reasons || [];
  document.getElementById('invited-count').textContent = data.mail === false ? 'Emails désactivés (Brevo non configuré).' : (data.invited || 0) + ' invitation' + (data.invited > 1 ? 's' : '') + ' envoyée' + (data.invited > 1 ? 's' : '') + ', en attente de réponse.';
  const list = document.getElementById('list-reviews');
  const items = data.reviews || [];
  list.replaceChildren(...(items.length ? items.map(reviewCard) : [el('p', 'Aucun avis reçu pour le moment.', 'muted')]));
}
function reviewCard(r) {
  const article = el('article', '', 'panel admin-card');
  if (r.status === 'pending') article.classList.add('late');
  article.append(el('span', reviewStates[r.status] || r.status, 'admin-state'), el('h3', r.author + ' → ' + nzName(r.slug)));
  const starsEl = el('p', '★★★★★'.slice(0, r.rating) + '☆☆☆☆☆'.slice(0, 5 - r.rating) + '  ' + r.rating + '/5', 'admin-stars');
  article.append(starsEl);
  const dl = document.createElement('dl');
  for (const [label, value] of [['Avis', r.comment], ['Famille', r.family + ' · ' + r.email], ['Cérémonie', r.ceremonyDate], ['Reçu le', r.submittedAt && new Date(r.submittedAt).toLocaleString('fr-FR')], ['Motif', r.rejectReason]]) if (value) dl.append(el('dt', label), el('dd', value));
  article.append(dl);
  const actions = el('div', '', 'admin-actions');
  if (r.status !== 'approved') { const b = el('button', 'Publier l’avis', 'btn'); b.type = 'button'; b.onclick = () => reviewAct(r, 'approve', b); actions.append(b); }
  if (r.status !== 'rejected') {
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Motif du refus');
    select.append(new Option('Motif du refus…', ''), ...reasons.map((text, i) => new Option(text, String(i))));
    const b = el('button', r.status === 'approved' ? 'Retirer l’avis' : 'Refuser', 'btn secondary'); b.type = 'button';
    b.onclick = () => { if (select.value === '') { statusEl.textContent = 'Choisissez d’abord le motif du refus.'; select.focus(); return; } reviewAct(r, 'reject', b, Number(select.value)); };
    actions.append(select, b);
  }
  if (r.status === 'approved') { const link = el('a', 'Voir sur la fiche', 'btn secondary'); link.href = '/nzonzi/' + r.slug + '#avis'; link.target = '_blank'; actions.append(link); }
  article.append(actions);
  return article;
}
async function reviewAct(r, action, button, reason) {
  button.disabled = true; statusEl.textContent = 'Enregistrement…';
  try {
    const res = await fetch('/api/admin/avis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: r.reference, action, reason }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Action impossible.');
    await load(action === 'approve' ? 'Avis publié.' : 'Avis refusé, la famille est prévenue.');
  } catch (error) { statusEl.textContent = error.message; button.disabled = false; }
}
document.getElementById('send-invitations').onclick = async event => {
  const button = event.currentTarget; button.disabled = true; statusEl.textContent = 'Envoi des invitations…';
  try {
    const res = await fetch('/api/admin/avis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'invite' }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Envoi impossible.');
    await load(data.sent ? data.sent + ' invitation' + (data.sent > 1 ? 's' : '') + ' envoyée' + (data.sent > 1 ? 's.' : '.') : 'Aucune invitation à envoyer aujourd’hui.');
  } catch (error) { statusEl.textContent = error.message; }
  button.disabled = false;
};
function card(p) {
  const article = el('article', '', 'panel admin-card');
  article.append(el('span', labels[p.status](p), 'admin-state'), el('h3', [p.profile.firstName, p.profile.lastName].join(' ')));
  const sent = state.requests.filter(r => r.slug && r.slug === p.slug).length;
  const rated = state.reviews.filter(r => r.slug && r.slug === p.slug && r.status === 'approved');
  const meta = el('div', '', 'admin-meta');
  for (const t of [[p.profile.city, p.profile.region].filter(Boolean).join(', '), p.slug ? plural(sent, 'demande') + ' reçue' + (sent > 1 ? 's' : '') : '', rated.length ? (rated.reduce((s, r) => s + r.rating, 0) / rated.length).toFixed(1).replace('.', ',') + '/5 (' + rated.length + ' avis)' : '']) if (t) meta.append(el('span', t));
  article.append(meta);
  if (photosEnabled) {
    // Photo du nzonzi (publiée sans validation). L'admin peut aussi l'ajouter, la changer ou la retirer (inscription assistée).
    const box = el('div', '', 'admin-photo');
    const initials = el('span', ((p.profile.firstName || '')[0] || '') + ((p.profile.lastName || '')[0] || ''), 'initials');
    initials.setAttribute('aria-hidden', 'true');
    let img = null;
    if (p.photo) {
      img = document.createElement('img'); img.alt = 'Photo de ' + p.profile.firstName; img.loading = 'lazy';
      img.src = '/api/admin/photo?user=' + encodeURIComponent(p.userId) + '&t=' + Date.now();
      img.onerror = () => img.replaceWith(initials);
    }
    const side = el('div', '');
    side.append(el('span', !p.photo ? 'Pas encore de photo.' : p.photoPublished && !p.photoChanged ? 'Photo affichée sur la fiche.' : 'Photo ajoutée : elle sera affichée avec le profil.', 'admin-photo-note'));
    const tools = el('div', '', 'admin-photo-tools');
    const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp'; input.hidden = true;
    input.id = 'photo-' + p.userId.replace(/[^A-Za-z0-9_-]/g, '');
    const pick = el('label', p.photo ? 'Changer la photo' : 'Ajouter une photo', 'btn secondary'); pick.htmlFor = input.id; pick.tabIndex = 0;
    pick.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
    input.onchange = async () => {
      const file = input.files[0]; if (!file) return;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) { statusEl.textContent = 'Choisissez un JPEG, PNG ou WebP de 5 Mo maximum.'; input.value = ''; return; }
      await photoAction(p, 'PUT', file, 'Photo de ' + p.profile.firstName + ' ' + p.profile.lastName + ' enregistrée' + (p.published ? ' : elle est visible sur sa fiche.' : ' : elle sera affichée quand vous validerez son profil.'));
    };
    tools.append(input, pick);
    if (p.photo) {
      const remove = el('button', 'Retirer la photo', 'btn secondary'); remove.type = 'button';
      remove.onclick = () => { if (window.confirm('Retirer la photo de ' + p.profile.firstName + ' ' + p.profile.lastName + ' ?')) photoAction(p, 'DELETE', null, 'Photo de ' + p.profile.firstName + ' ' + p.profile.lastName + ' retirée.'); };
      tools.append(remove);
    }
    side.append(tools);
    box.append(img || initials, side); article.append(box);
  }
  const details = document.createElement('details'); details.append(el('summary', 'Voir tout le profil'));
  const dl = document.createElement('dl');
  for (const [label, read] of fields) { const value = read(p); if (value) dl.append(el('dt', label), el('dd', value)); }
  if (p.rejectReason) dl.append(el('dt', 'Motif du refus'), el('dd', p.rejectReason));
  details.append(dl);
  if (p.status === 'pending') details.open = true;
  article.append(details);
  const actions = el('div', '', 'admin-actions');
  const button = (text, action, secondary) => { const b = el('button', text, secondary ? 'btn secondary' : 'btn'); b.type = 'button'; b.onclick = () => act(p, action, b); actions.append(b); };
  if (p.status !== 'approved') button(p.published ? 'Valider les modifications' : 'Valider et publier', 'approve');
  if (p.status === 'pending') {
    // Refus : motif obligatoire, envoyé au nzonzi par email avec le commentaire.
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Motif du refus');
    select.append(new Option('Motif du refus…', ''), ...profileReasons.map((text, i) => new Option(text, String(i))));
    const comment = document.createElement('input');
    comment.type = 'text'; comment.maxLength = 500; comment.placeholder = 'Commentaire pour le nzonzi (facultatif)';
    comment.setAttribute('aria-label', 'Commentaire envoyé au nzonzi');
    const b = el('button', p.published ? 'Refuser les modifications' : 'Refuser', 'btn secondary'); b.type = 'button';
    b.onclick = () => {
      if (select.value === '') { statusEl.textContent = 'Choisissez d’abord le motif du refus.'; select.focus(); return; }
      if (Number(select.value) === profileReasons.length - 1 && !comment.value.trim()) { statusEl.textContent = 'Précisez le motif dans le commentaire.'; comment.focus(); return; }
      act(p, 'reject', b, { reason: Number(select.value), comment: comment.value.trim() });
    };
    actions.append(select, comment, b);
  }
  if (p.published) {
    // Retrait de l'annuaire : motif obligatoire, envoyé au nzonzi par email avec le commentaire.
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Motif du retrait');
    select.append(new Option('Motif du retrait…', ''), ...removeReasons.map((text, i) => new Option(text, String(i))));
    const comment = document.createElement('input');
    comment.type = 'text'; comment.maxLength = 500; comment.placeholder = 'Commentaire pour le nzonzi (facultatif)';
    comment.setAttribute('aria-label', 'Commentaire du retrait envoyé au nzonzi');
    const b = el('button', 'Retirer de l’annuaire', 'btn secondary'); b.type = 'button';
    b.onclick = () => {
      if (select.value === '') { statusEl.textContent = 'Choisissez d’abord le motif du retrait.'; select.focus(); return; }
      if (Number(select.value) === removeReasons.length - 1 && !comment.value.trim()) { statusEl.textContent = 'Précisez le motif dans le commentaire.'; comment.focus(); return; }
      act(p, 'unpublish', b, { reason: Number(select.value), comment: comment.value.trim() });
    };
    actions.append(select, comment, b);
  }
  if (p.published && p.slug) { const link = el('a', 'Voir la fiche publique', 'btn secondary'); link.href = '/nzonzi/' + p.slug; link.target = '_blank'; actions.append(link); }
  article.append(actions);
  return article;
}
async function photoAction(p, method, file, done) {
  statusEl.textContent = 'Enregistrement de la photo…';
  try {
    const r = await fetch('/api/admin/photo?user=' + encodeURIComponent(p.userId), { method, headers: file ? { 'Content-Type': file.type } : {}, body: file || undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Photo non enregistrée. Réessayez.');
    await load(done);
  } catch (error) { statusEl.textContent = error.message; }
}
async function act(p, action, button, extra = {}) {
  if (action === 'unpublish' && !confirmRemoval(p)) return;
  button.disabled = true; statusEl.textContent = 'Enregistrement…';
  try {
    const r = await fetch('/api/admin/profils', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: p.userId, action, updatedAt: p.updatedAt, ...extra }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Action impossible.');
    await load(action === 'reject' ? 'Profil refusé, le nzonzi est prévenu par email avec le motif.' : action === 'unpublish' ? 'Profil retiré, le nzonzi est prévenu par email avec le motif.' : 'Action enregistrée.');
  } catch (error) { statusEl.textContent = error.message; button.disabled = false; }
}
function confirmRemoval(p) { return window.confirm('Retirer ' + p.profile.firstName + ' ' + p.profile.lastName + ' de l’annuaire ?'); }

// Inscriptions nzonzi (/api/admin/inscriptions) : entonnoir et comptes pas terminés.
const stageNames = { code: 'Code email jamais saisi', 'profil-vide': 'Compte confirmé, profil pas commencé', 'profil-commence': 'Profil commencé, pas envoyé' };
function renderSignups(data) {
  const statusBox = document.getElementById('signups-status');
  const funnel = document.getElementById('signups-funnel');
  const leaks = document.getElementById('signups-leaks');
  const list = document.getElementById('list-abandons');
  if (!data || !data.steps) { statusBox.textContent = (data && data.error) || 'Suivi des inscriptions indisponible pour le moment.'; funnel.replaceChildren(); leaks.replaceChildren(); list.replaceChildren(); return; }
  const s = data.steps;
  const tracked = new Date(data.trackedFrom + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  statusBox.textContent = (!data.from || data.from < data.trackedFrom) ? 'Les deux premières étapes sont comptées depuis le ' + tracked + ' ; les suivantes depuis le début.' : '';
  const rows = [
    ['Ont ouvert la page d’inscription', s.page, true],
    ['Ont commencé à remplir le formulaire', s.debut, true],
    ['Ont créé leur compte', s.comptes],
    ['Ont confirmé leur email (code reçu)', s.confirmes],
    ['Ont commencé leur profil', s.profilCommence],
    ['Ont envoyé leur profil', s.profilEnvoye],
    ['Sont en ligne dans l’annuaire', s.enLigne],
  ];
  const top = Math.max(1, ...rows.map(r => r[1]));
  funnel.replaceChildren(...rows.map(([label, n, anon], i) => {
    const li = el('li', '', anon ? 'anon' : ''); const name = el('span', label); const value = el('strong', String(n));
    const prev = i ? rows[i - 1][1] : 0;
    if (i && prev) value.append(el('span', Math.round(Math.min(n, prev) / prev * 100) + ' %', 'rate'));
    const track = el('div', '', 'track'); const bar = el('span'); bar.style.width = Math.round(n / top * 100) + '%'; track.append(bar);
    li.append(name, value, track); return li;
  }));
  const by = stage => data.abandons.filter(a => a.stage === stage).length;
  const left = Math.max(0, s.debut - s.comptes);
  const items = [
    [left, 'ont commencé le formulaire puis sont partis sans créer de compte (estimation)'],
    [s.erreur, 'ont eu un message d’erreur en envoyant le formulaire'],
    [by('code'), 'ont créé un compte sans saisir le code reçu par email'],
    [by('profil-vide'), 'ont confirmé leur email sans commencer leur profil'],
    [by('profil-commence'), 'ont commencé leur profil sans l’envoyer'],
  ].filter(t => t[0]);
  leaks.replaceChildren(...(items.length ? items.map(([n, text]) => { const li = el('li'); li.append(el('strong', String(n)), document.createTextNode(' ' + text)); return li; }) : [el('li', 'Aucun abandon sur la période.')]));
  list.replaceChildren(...(data.abandons.length ? data.abandons.map(a => {
    const article = el('article', '', 'panel admin-card');
    article.append(el('span', stageNames[a.stage] || '', 'admin-state'), el('h3', a.name || a.email));
    const meta = el('div', '', 'admin-meta');
    const mail = el('a', a.email); mail.href = 'mailto:' + a.email; meta.append(mail);
    for (const t of ['Compte créé le ' + when(a.createdAt), a.profileStartedAt ? 'Profil commencé le ' + when(a.profileStartedAt) : '', (a.reminders ? a.reminders + (a.reminders > 1 ? ' relances automatiques envoyées' : ' relance automatique envoyée') : 'Pas encore relancé')]) if (t) meta.append(el('span', t));
    article.append(meta); return article;
  }) : [el('p', 'Personne pour le moment.', 'muted')]));
}
document.getElementById('signups-period').onchange = async e => { renderSignups(await getJson('/api/admin/inscriptions?periode=' + e.target.value, null)); };

// Estimation des commissions : 15 % du prix famille (même calcul que les réservations) pour chaque nzonzi en ligne.
function estimateRows(profiles) {
  return profiles.filter(p => p.published && p.publishedRate > 0).map(p => {
    const net = Math.round(p.publishedRate * 100), price = Math.round(net / 0.85);
    return { name: nzName(p.slug), net, price, fee: Math.round(price * 0.15) };
  }).sort((a, b) => b.fee - a.fee || a.name.localeCompare(b.name, 'fr'));
}
const averageFee = rows => rows.length ? rows.reduce((sum, r) => sum + r.fee, 0) / rows.length : 0;
function renderEstimate() {
  const input = document.getElementById('estimate-count');
  if (!input) return;
  const rows = estimateRows(state.profiles), average = averageFee(rows);
  const count = Math.min(1000, Math.max(0, Math.floor(Number(input.value) || 0)));
  const kpis = [['Par réservation, en moyenne', average], ['Par mois', average * count], ['Par an', average * count * 12]];
  document.getElementById('estimate-kpis').replaceChildren(...kpis.map(([label, value]) => { const k = el('div', '', 'kpi'); k.append(el('strong', rows.length ? (label.startsWith('Par réservation') ? eur(Math.round(value)) : '≈ ' + new Intl.NumberFormat('fr-FR').format(Math.round(value / 100)) + ' €') : '–'), el('span', label)); return k; }));
  document.getElementById('estimate-rows').replaceChildren(...(rows.length ? rows.map(r => { const tr = el('tr'); tr.append(el('td', r.name), el('td', eur(r.net)), el('td', eur(r.price)), el('td', eur(r.fee))); return tr; }) : [(() => { const tr = el('tr'), td = el('td', 'Aucun nzonzi en ligne avec un tarif.'); td.colSpan = 4; tr.append(td); return tr; })()]));
  const sum = key => rows.reduce((total, r) => total + r[key], 0);
  document.getElementById('estimate-total').replaceChildren(...(rows.length > 1 ? [(() => { const tr = el('tr'), th = el('th', 'Total'); th.scope = 'row'; tr.append(th, ...['net', 'price', 'fee'].map(key => el('td', eur(sum(key))))); return tr; })()] : []));
  const without = state.profiles.filter(p => p.published && !(p.publishedRate > 0)).length;
  document.getElementById('estimate-note').textContent = 'Une réservation = un forfait complet (fiançailles et dot). Total = une réservation avec chaque nzonzi. La moyenne suppose que chaque nzonzi reçoit autant de réservations. Estimation avant les frais Stripe, vos cotisations et les impôts, et hors frais de déplacement ajoutés par le nzonzi. Les commissions réellement gagnées sont plus bas.' + (without ? ' ' + plural(without, 'nzonzi') + ' en ligne sans tarif : pas compté ici.' : '');
}
document.getElementById('estimate-count')?.addEventListener('input', renderEstimate);

// Vue d'ensemble : à faire, chiffres clés, dernières activités.
function renderOverview() {
  const { profiles, requests, families, reviews, payments, visits } = state;
  const bookings = (payments && payments.bookings) || [];
  const pending = profiles.filter(p => p.status === 'pending').length;
  const late = requests.filter(isLate).length;
  const failed = requests.filter(r => r.status === 'failed').length;
  const pendingReviews = reviews.filter(r => r.status === 'pending').length;
  const disputed = bookings.filter(b => b.status === 'disputed').length;
  const todo = [
    [pending, 'profil nzonzi à valider', 'profils nzonzi à valider', 'nzonzi'],
    [disputed, 'problème signalé sur une réservation', 'problèmes signalés sur des réservations', 'paiements'],
    [failed, 'demande non envoyée au nzonzi', 'demandes non envoyées au nzonzi', 'demandes', 'failed'],
    [late, 'demande sans réponse depuis plus de 48 h', 'demandes sans réponse depuis plus de 48 h', 'demandes', 'late'],
    [pendingReviews, 'avis à valider', 'avis à valider', 'avis'],
  ].filter(t => t[0]);
  document.getElementById('todo').replaceChildren(...(todo.length ? todo.map(([n, one, many, tab, filter]) => {
    const li = el('li'); const a = el('a'); a.href = '#' + tab;
    if (filter) a.onclick = () => { document.getElementById('requests-search').value = ''; document.getElementById('requests-filter').value = filter; applySearch('demandes'); };
    a.append(el('b', String(n)), el('span', n > 1 ? many : one), el('span', 'Voir →')); li.append(a); return li;
  }) : [(() => { const li = el('li'); li.append(el('span', '✓ Rien d’urgent : tout est à jour.', 'done')); return li; })()]));
  setCount('nzonzi', pending); setCount('demandes', late + failed); setCount('avis', pendingReviews); setCount('paiements', disputed);

  const since = Date.now() - 30 * 864e5;
  const approvedReviews = reviews.filter(r => r.status === 'approved');
  const avg = approvedReviews.length ? (approvedReviews.reduce((s, r) => s + r.rating, 0) / approvedReviews.length).toFixed(1).replace('.', ',') : '–';
  const groups = [
    ['Nzonzi', 'nzonzi', [['En ligne', profiles.filter(p => p.published).length], ['À valider', pending, pending > 0], ['Hors ligne', profiles.filter(p => section(p) === 'rejected').length]]],
    ['Familles', 'familles', [['Comptes', families.length], ['Email confirmé', families.filter(f => f.verified).length], ['Nouvelles (30 j)', families.filter(f => new Date(f.createdAt) > since).length]]],
    ['Demandes', 'demandes', [['Au total', requests.length], ['30 derniers jours', requests.filter(r => new Date(r.createdAt) > since).length], ['À relancer', late + failed, late + failed > 0]]],
  ];
  if (payments && payments.mode) {
    let held = 0, paidOut = 0, fees = 0;
    for (const b of bookings) for (const p of [b.deposit, b.balance]) { if (!p.paidAt) continue; if (p.releasedAt) { paidOut += p.net; fees += p.amount - p.refunded - p.net; } else if (b.status !== 'refunded') held += p.amount - p.refunded; }
    groups.push(['Réservations' + (payments.live ? '' : ' (test)'), 'paiements', [['En cours', bookings.filter(b => ['accepted', 'reserved', 'paid', 'disputed'].includes(b.status)).length], ['Terminées', bookings.filter(b => b.status === 'released').length], ['Problèmes', disputed, disputed > 0]]]);
    groups.push(['Argent' + (payments.live ? '' : ' (test)'), 'paiements', [['Bloqué', eur(held)], ['Versé aux nzonzi', eur(paidOut)], ['Commission', eur(fees)]]]);
  }
  const estimate = estimateRows(profiles);
  if (payments && payments.mode && estimate.length) groups.push(['Commissions estimées', 'paiements', [['Par réservation, en moyenne', eur(Math.round(averageFee(estimate)))]]]);
  renderEstimate();
  const signupSteps = state.signups && state.signups.steps;
  if (signupSteps && state.signups.period === '30') groups.push(['Inscriptions nzonzi (30 j)', 'nzonzi', [['Page ouverte', signupSteps.page], ['Comptes créés', signupSteps.comptes], ['Profils envoyés', signupSteps.profilEnvoye]]]);
  groups.push(['Avis', 'avis', [['Publiés', approvedReviews.length], ['Note moyenne', avg], ['À valider', pendingReviews, pendingReviews > 0]]]);
  if (visits && (visits.site || (visits.configured && !visits.error))) groups.push(['Visiteurs', 'visites', [...(visits.site ? [['Sur le site maintenant', visits.site.active], ['Aujourd’hui', visits.site.today.visitors]] : []), ...(visits.configured && !visits.error ? [['Visites (7 j)', visits.week.visits], ['Visites (30 j)', visits.month.visits]] : [])]]);
  document.getElementById('kpis').replaceChildren(...groups.map(([title, tab, items]) => {
    const g = el('div', '', 'kpi-group' + (title.startsWith('Argent') ? ' money' : '')); const h = el('h3'); const link = el('a', 'Gérer'); link.href = '#' + tab; h.append(el('span', title), link); g.append(h);
    const row = el('div', '', 'kpi-row');
    for (const [label, value, alert] of items) { const k = el('div', '', 'kpi' + (alert ? ' alert' : '')); k.append(el('strong', String(value)), el('span', label)); row.append(k); }
    g.append(row); return g;
  }));

  const events = [];
  for (const p of profiles) events.push([p.updatedAt, (p.status === 'pending' ? (p.published ? 'Profil modifié : ' : 'Nouveau profil : ') : 'Profil mis à jour : ') + [p.profile.firstName, p.profile.lastName].join(' '), 'nzonzi']);
  for (const f of families) events.push([f.createdAt, 'Nouvelle famille inscrite : ' + (f.name || f.email), 'familles']);
  for (const r of requests) events.push([r.createdAt, 'Demande de ' + r.name + ' à ' + nzName(r.slug) + (ceremonyNames[r.ceremonyType] ? ' (' + ceremonyNames[r.ceremonyType].toLowerCase() + ')' : ''), 'demandes']);
  for (const r of reviews) if (r.submittedAt) events.push([r.submittedAt, 'Avis ' + r.rating + '/5 de ' + r.author + ' sur ' + nzName(r.slug), 'avis']);
  for (const b of bookings) {
    events.push([b.createdAt, 'Réservation acceptée : ' + b.family + ' avec ' + b.nzonzi, 'paiements']);
    for (const p of [b.deposit, b.balance]) if (p.paidAt) events.push([p.paidAt, 'Paiement de ' + eur(p.amount) + ' reçu de ' + b.family, 'paiements']);
    if (b.disputedAt) events.push([b.disputedAt, 'Problème signalé par ' + b.family, 'paiements']);
  }
  const recent = events.filter(e => e[0]).sort((a, b) => String(b[0]).localeCompare(String(a[0]))).slice(0, 12);
  document.getElementById('activity').replaceChildren(...(recent.length ? recent.map(([at, text, tab]) => {
    const li = el('li'); const t = el('time', when(at)); t.dateTime = at; const a = el('a', text); a.href = '#' + tab; li.append(t, a); return li;
  }) : [el('li', 'Aucune activité pour le moment.', 'muted')]));
}

// Visiteurs (Cloudflare Web Analytics, via /api/admin/visites).
const deviceNames = { desktop: 'Ordinateur', mobile: 'Téléphone', tablet: 'Tablette' };
const monthLabel = m => { const t = new Date(m + '-15T12:00:00Z').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }); return t.charAt(0).toUpperCase() + t.slice(1); };
function renderSiteNow(site) {
  const box = document.getElementById('visits-now');
  if (!site) { box.hidden = true; return; }
  box.hidden = false;
  const n = x => x.toLocaleString('fr-FR');
  document.getElementById('visits-now-kpis').replaceChildren(...[['Sur le site maintenant', site.active], ['Visiteurs aujourd’hui', site.today.visitors], ['Pages vues aujourd’hui', site.today.views]].map(([label, value]) => { const k = el('div', '', 'kpi'); k.append(el('strong', n(value)), el('span', label)); return k; }));
  document.getElementById('visits-now-updated').textContent = 'Mis à jour à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  document.getElementById('visits-now-pages').textContent = site.activePages.length ? 'En ce moment : ' + site.activePages.map(p => (p.path === '/' ? 'accueil' : p.path) + (p.visitors > 1 ? ' (' + p.visitors + ')' : '')).join(', ') + '.' : 'Personne sur le site en ce moment.';
}
function renderVisits(v) {
  const status = document.getElementById('visits-status'); const box = document.getElementById('visits');
  box.hidden = true;
  if (!v) { status.textContent = 'Chargement des visites impossible. Rechargez la page.'; return; }
  renderSiteNow(v.site);
  const select = document.getElementById('visits-month');
  if (v.months && select.options.length < 3) select.append(...v.months.map(m => { const o = el('option', monthLabel(m)); o.value = m; return o; }));
  select.value = v.period || '';
  const hours24 = v.period === '24h';
  const periodName = hours24 ? 'dernières 24 h' : v.period ? monthLabel(v.period).toLowerCase() : '30 derniers jours';
  const dailyName = hours24 ? 'hier et aujourd’hui' : periodName;
  const n = x => x.toLocaleString('fr-FR');
  const fiches = v.fiches || [];
  document.getElementById('visits-fiches-title').textContent = 'Visites des fiches nzonzi (' + dailyName + ')';
  const siteSources = v.siteSources || [];
  document.getElementById('visits-site-sources-title').textContent = 'D’où viennent les visiteurs (' + dailyName + ')';
  document.getElementById('visits-site-sources').replaceChildren(...(siteSources.length ? siteSources.map(r => { const li = el('li'); li.append(el('span', r.source), el('span', plural(r.visitors, 'visiteur'))); return li; }) : [el('li', 'Pas encore de visiteur compté sur cette période.', 'muted')]));
  const siteActions = v.siteActions || [];
  document.getElementById('visits-site-actions-title').textContent = 'Ce que font les visiteurs (' + dailyName + ')';
  document.getElementById('visits-site-actions').replaceChildren(...(siteActions.length ? siteActions.map(r => { const li = el('li'); li.append(el('span', r.label), el('span', plural(r.people, 'personne') + (r.total > r.people ? ' (' + r.total + ' fois)' : ''))); return li; }) : [el('li', 'Pas encore d’action comptée sur cette période.', 'muted')]));
  const sitePages = v.sitePages || [];
  document.getElementById('visits-site-pages-title').textContent = 'Pages les plus vues (' + dailyName + ')';
  document.getElementById('visits-site-pages').replaceChildren(...(sitePages.length ? sitePages.map(r => { const li = el('li'); const name = el('span'); const a = el('a', pageLabel(r.path)); a.href = r.path; a.target = '_blank'; name.append(a); li.append(name, el('span', plural(r.views, 'vue') + (r.entries ? ' (' + plural(r.entries, 'arrivée') + ')' : ''))); return li; }) : [el('li', 'Pas encore de page comptée sur cette période.', 'muted')]));
  const siteCountries = v.siteCountries || [];
  const totalCountries = siteCountries.reduce((t, r) => t + r.visitors, 0);
  document.getElementById('visits-site-countries-title').textContent = 'Pays des visiteurs (' + dailyName + ')';
  const details = v.countryDetails || {};
  const detailList = (title, rows, label) => { const box = el('div', '', 'country-part'); box.append(el('strong', title)); const ol = el('ol'); for (const d of rows) { const li = el('li'); li.append(el('span', label(d.value)), el('span', String(d.n))); ol.append(li); } box.append(ol); return box; };
  document.getElementById('visits-site-countries').replaceChildren(...(siteCountries.length ? siteCountries.map(r => {
    const li = el('li'); const share = totalCountries ? ' · ' + Math.round(r.visitors * 100 / totalCountries) + ' %' : '';
    const d = details[r.country];
    if (!d || !(d.source.length || d.page.length || d.reseau.length)) { li.append(el('span', countryLabel(r.country)), el('span', plural(r.visitors, 'visiteur') + share)); return li; }
    li.className = 'country-item'; const box = el('details'); const sum = el('summary'); sum.append(el('span', countryLabel(r.country)), el('span', plural(r.visitors, 'visiteur') + share));
    box.append(sum, ...[d.source.length && detailList('Provenance', d.source, x => x), d.page.length && detailList('Pages vues', d.page, pageLabel), d.reseau.length && detailList('Réseau (opérateur ou hébergeur)', d.reseau, x => x)].filter(Boolean));
    li.append(box); return li;
  }) : [el('li', 'Pas encore de visiteur compté sur cette période.', 'muted')]));
  const robots = v.robots || { total: 0, reasons: [], countries: [], networks: [] };
  const REASONS = { agent: 'Se présente comme un robot', entetes: 'Sans langue de navigateur', hebergeur: 'Hébergeur, cloud ou VPN' };
  const robotsBox = document.getElementById('visits-robots');
  document.getElementById('visits-robots-title').textContent = 'Robots écartés (' + dailyName + ')';
  if (!robots.total) robotsBox.replaceChildren(el('p', 'Aucun robot écarté sur cette période.', 'muted'));
  else {
    const list = (title, rows, label) => { const sec = el('div', '', 'country-part'); sec.append(el('strong', title)); const ol = el('ol', '', 'visits-list'); for (const d of rows) { const li = el('li'); li.append(el('span', label(d.value)), el('span', plural(d.n, 'page'))); ol.append(li); } sec.append(ol); return sec; };
    robotsBox.replaceChildren(el('p', plural(robots.total, 'page') + ' demandée' + (robots.total > 1 ? 's' : '') + ' par des robots, non comptée' + (robots.total > 1 ? 's' : '') + '.', 'robots-total'), list('Pourquoi', robots.reasons, x => REASONS[x] || x), list('Pays', robots.countries, countryLabel), list('Réseau', robots.networks, x => x));
  }
  document.getElementById('visits-fiches').replaceChildren(...(fiches.length ? fiches.map(f => { const li = el('li'); const a = el('a', f.name || f.slug); a.href = '/nzonzi/' + encodeURIComponent(f.slug); a.target = '_blank'; const name = el('span'); name.append(a); if (!f.online) name.append(el('span', ' (hors ligne)', 'muted')); li.append(name, el('span', plural(f.visits, 'visite'))); return li; }) : [el('li', 'Aucune visite de fiche sur cette période.', 'muted')]));
  if (!v.configured) { status.textContent = 'Pas encore relié à Cloudflare : il manque les secrets CF_ANALYTICS_API_TOKEN et CF_ACCOUNT_ID (voir DEPLOIEMENT.md). Le compteur tourne déjà, les chiffres apparaîtront ici dès qu’ils seront ajoutés.'; return; }
  if (v.error) { status.textContent = v.error; return; }
  status.textContent = v.warning || '';
  box.hidden = false;
  document.getElementById('visits-live').replaceChildren(...[['Visites (30 min)', v.live.visits], ['Pages vues (30 min)', v.live.views], ['Visites aujourd’hui', v.today.visits], ['Pages vues aujourd’hui', v.today.views]].map(([label, value]) => { const k = el('div', '', 'kpi'); k.append(el('strong', n(value)), el('span', label)); return k; }));
  document.getElementById('visits-updated').textContent = 'Mis à jour à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  document.getElementById('visits-live-pages').textContent = v.livePages.length ? 'En ce moment : ' + v.livePages.map(p => (p.label === '/' ? 'accueil' : p.label) + ' (' + p.views + ')').join(', ') + '.' : 'Personne sur le site dans les 30 dernières minutes.';
  const kpis = v.period && v.periodTotal ? [['Visites (7 j)', v.week.visits], ['Visites (30 j)', v.month.visits], ['Visites (' + periodName + ')', v.periodTotal.visits], ['Pages vues (' + periodName + ')', v.periodTotal.views]] : [['Visites (7 j)', v.week.visits], ['Pages vues (7 j)', v.week.views], ['Visites (30 j)', v.month.visits], ['Pages vues (30 j)', v.month.views]];
  document.getElementById('visits-kpis').replaceChildren(...kpis.map(([label, value]) => { const k = el('div', '', 'kpi'); k.append(el('strong', n(value)), el('span', label)); return k; }));
  if (hours24) renderHours(v); else {
  const byDate = new Map(v.days.map(d => [d.date, d]));
  const days = [];
  const range = v.range || { from: new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) };
  for (let t = Date.parse(range.from + 'T00:00:00Z'); t <= Date.parse(range.to + 'T00:00:00Z'); t += 864e5) { const d = new Date(t).toISOString().slice(0, 10); days.push({ date: d, visits: (byDate.get(d) || {}).visits || 0 }); }
  const max = Math.max(1, ...days.map(d => d.visits));
  const day = d => new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const chart = document.getElementById('visits-chart');
  document.getElementById('visits-days-title').textContent = 'Visites par jour (' + periodName + ')';
  chart.setAttribute('aria-label', 'Visites par jour, ' + periodName + ', au plus ' + max + ' en une journée');
  chart.replaceChildren(...days.map(d => { const b = el('span', '', d.visits ? '' : 'zero'); b.style.height = Math.max(2, Math.round(d.visits / max * 100)) + '%'; b.title = day(d.date) + ' : ' + plural(d.visits, 'visite'); return b; }));
  document.getElementById('visits-first').textContent = day(days[0].date);
  document.getElementById('visits-last').textContent = days.at(-1).date === new Date().toISOString().slice(0, 10) ? 'Aujourd’hui' : day(days.at(-1).date);
  }
  const fill = (id, rows, name, empty) => document.getElementById(id).replaceChildren(...(rows.length ? rows.map(r => { const li = el('li'); li.append(el('span', name(r.label)), el('span', plural(r.visits, 'visite') + ' · ' + plural(r.views, 'page'))); return li; }) : [el('li', empty, 'muted')]));
  fill('visits-pages', v.pages, p => p === '/' ? 'Accueil (/)' : p, 'Aucune page vue sur cette période.');
  fill('visits-sources', v.sources, h => h ? h.replace(/^(www|l|lm|m)[.]/, '') : 'Accès direct (lien tapé, favori, appli)', 'Aucune donnée sur cette période.');
  let regions = null; try { regions = new Intl.DisplayNames(['fr'], { type: 'region' }); } catch {}
  fill('visits-countries', v.countries, c => { if (!c) return 'Inconnu'; try { return regions && /^[A-Z]{2}$/.test(c) ? regions.of(c) : c; } catch { return c; } }, 'Aucune donnée sur cette période.');
  fill('visits-devices', v.devices, d => deviceNames[d] || d || 'Inconnu', 'Aucune donnée sur cette période.');
}
// Dernières 24 h : une barre par heure (heure de Paris).
function renderHours(v) {
  const byHour = new Map(v.days.map(d => [Date.parse(d.date), d.visits]));
  const now = Date.now(); const hours = [];
  for (let t = Math.floor((now - 864e5) / 36e5) * 36e5 + 36e5; t <= now; t += 36e5) hours.push({ t, visits: byHour.get(t) || 0 });
  const max = Math.max(1, ...hours.map(h => h.visits));
  const label = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  const chart = document.getElementById('visits-chart');
  document.getElementById('visits-days-title').textContent = 'Visites par heure (dernières 24 h)';
  chart.setAttribute('aria-label', 'Visites par heure sur 24 heures, au plus ' + max + ' en une heure');
  chart.replaceChildren(...hours.map(h => { const b = el('span', '', h.visits ? '' : 'zero'); b.style.height = Math.max(2, Math.round(h.visits / max * 100)) + '%'; b.title = label(h.t) + ' : ' + plural(h.visits, 'visite'); return b; }));
  document.getElementById('visits-first').textContent = label(hours[0].t);
  document.getElementById('visits-last').textContent = 'Maintenant';
}
const visitsPath = () => '/api/admin/visites' + (document.getElementById('visits-month').value ? '?mois=' + encodeURIComponent(document.getElementById('visits-month').value) : '');
// Bouton « Actualiser » : recharge tout l'onglet Visites (compteur du site et Cloudflare) pour la période choisie.
document.getElementById('visits-refresh').addEventListener('click', async e => {
  const button = e.currentTarget;
  if (button.getAttribute('aria-busy') === 'true') return;
  button.setAttribute('aria-busy', 'true');
  const v = await getJson(visitsPath(), null);
  if (v) { state.visits = v; renderVisits(v); } else document.getElementById('visits-status').textContent = 'Actualisation impossible. Vérifiez votre connexion.';
  button.removeAttribute('aria-busy');
});
document.getElementById('visits-month').addEventListener('change', async () => {
  document.getElementById('visits-status').textContent = 'Chargement…';
  const v = await getJson(visitsPath(), null);
  state.visits = v || state.visits; renderVisits(v);
});

// Onglet Visites ouvert : compteur du site toutes les 15 secondes.
setInterval(async () => {
  if (document.hidden || document.querySelector('[data-panel="visites"]').hidden) return;
  const v = await getJson('/api/admin/visites?direct=1', null);
  if (v && v.site) renderSiteNow(v.site);
}, 15000);
// Onglet Visites ouvert : actualisation chaque minute (les chiffres Cloudflare arrivent avec environ une minute de retard).
setInterval(async () => {
  if (document.hidden || document.querySelector('[data-panel="visites"]').hidden) return;
  const v = await getJson(visitsPath(), null);
  if (v) { state.visits = v; renderVisits(v); }
}, 60000);

async function getJson(path, fallback) {
  try { const r = await fetch(path, { cache: 'no-store' }); if (r.ok) return await r.json(); } catch {}
  return fallback;
}
async function load(message) {
  try {
    const r = await fetch('/api/admin/profils', { cache: 'no-store' });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Chargement impossible.');
    const [reviewsData, familiesData, payments, visits, signups] = await Promise.all([
      getJson('/api/admin/avis', { reviews: [] }),
      getJson('/api/admin/familles', { families: [] }),
      document.querySelector('[data-panel="paiements"]') ? getJson('/api/admin/paiements', null) : null,
      getJson('/api/admin/visites', null),
      getJson('/api/admin/inscriptions?periode=' + document.getElementById('signups-period').value, null),
    ]);
    profileReasons = data.rejectReasons || [];
    removeReasons = data.removeReasons || [];
    photosEnabled = Boolean(data.photos);
    state = { profiles: data.profiles, requests: data.requests || [], families: familiesData.families || [], reviews: reviewsData.reviews || [], payments, visits, signups };
    render(state.profiles);
    renderSignups(signups);
    renderRequests(state.requests);
    renderFamilies(state.families);
    renderReviews(reviewsData);
    renderOverview();
    renderVisits(visits);
    const pending = state.profiles.filter(p => p.status === 'pending').length;
    const late = state.requests.filter(isLate).length;
    const pendingReviews = state.reviews.filter(r => r.status === 'pending').length;
    statusEl.textContent = (message ? message + ' ' : '') + 'Mis à jour à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + '.' + (pending ? ' ' + pending + ' profil' + (pending > 1 ? 's' : '') + ' à valider.' : '') + (pendingReviews ? ' ' + pendingReviews + ' avis à valider.' : '') + (late ? ' ' + late + ' demande' + (late > 1 ? 's' : '') + ' sans confirmation de réception depuis plus de 48 h.' : '');
  } catch (error) { statusEl.textContent = error.message || 'Chargement impossible. Rechargez la page.'; }
}
load();
</script>`, { space: 'admin' });
}

// Pages de l'espace nzonzi : connexion, accès refusé, profil en 3 étapes.
export function spaceGatePage(kind) {
  const denied = kind === 'denied';
  return layout('Espace nzonzi', `<main id="main"><div class="shell gate">
  <p class="kicker">Espace nzonzi</p>
  <h1>${denied ? 'Votre accès <strong>n’est pas encore ouvert.</strong>' : 'Connectez-vous <strong>avec votre email.</strong>'}</h1>
  <p class="lead">${denied ? 'Ce compte ne peut pas encore créer de profil. Écrivez-nous ou connectez-vous avec une autre adresse.' : 'Vous recevrez un code par email. Pas de mot de passe à retenir.'}</p>
  <div class="hero-actions">${denied ? '<form method="post" action="/partenaire/deconnexion"><button class="btn" type="submit">Changer de compte</button></form><a class="link" href="/">Retour au site</a>' : '<a class="btn" href="/partenaire">Recevoir mon code</a><a class="link" href="/">Retour au site</a>'}</div>
</div></main>`, { space: denied });
}

function partnerRequests(requests) {
  const intro = '<h2 id="requests-title">Mes <strong>demandes</strong></h2>';
  if (!requests) return `<section class="inbox" id="demandes" aria-labelledby="requests-title">${intro}<p class="note">Les familles pourront vous contacter dès que votre fiche sera en ligne.</p></section>`;
  const items = requests.map(r => {
    const place = r.ceremony_venue && r.ceremony_venue !== 'Pas encore défini' ? r.ceremony_venue + ' à ' + r.ceremony_city : r.ceremony_city + (r.ceremony_venue ? ' (lieu à définir)' : '');
    const email = escapeHtml(r.family_email);
    const phone = r.family_phone ? ` · <a class="link" href="tel:${escapeHtml(r.family_phone.replace(/[^+\d]/g, ''))}">${escapeHtml(r.family_phone)}</a>` : '';
    const read = r.read_at
      ? `<p class="request-read">Réception confirmée à la famille le ${formatDate.format(new Date(r.read_at))}</p>`
      : `<p class="request-read"><button type="button" class="btn secondary mark-read" data-ref="${escapeHtml(r.reference)}">Indiquer à la famille que j’ai reçu la demande</button><span class="note">La famille reçoit un email pour être rassurée.</span></p>`;
    return `<article class="request panel${r.read_at ? '' : ' unread'}"><div class="request-head"><h3>${escapeHtml(r.family_name)}</h3><span class="note">Reçue le ${formatDate.format(new Date(r.created_at))}</span></div>
      <p class="request-kind"><strong>${escapeHtml(ceremonyDates(r))}</strong></p>
      <p class="location">${icon('pin')}${escapeHtml(place)}</p>
      ${r.ceremony_address ? `<p class="note request-address">Adresse : ${escapeHtml(r.ceremony_address)}</p>` : ''}
      <p class="request-message">${escapeHtml(r.message)}</p>
      ${r.masked ? '<p class="note request-contact">Email et téléphone de la famille visibles dès qu’elle aura payé sa réservation.</p>' : `<p class="request-contact"><a class="link" href="mailto:${email}">${email}</a>${phone}</p>`}${read}${r.extra || ''}</article>`;
  }).join('');
  return `<section class="inbox" id="demandes" aria-labelledby="requests-title">${intro}
    <p class="note">Les familles qui vous contactent depuis votre fiche. Vous recevez aussi chaque demande par email. Elles restent ici 12 mois.</p>
    ${items || '<p class="result">Aucune demande pour le moment.</p>'}</section>
  <script>
  for (const button of document.querySelectorAll('.mark-read')) button.addEventListener('click', async () => {
    button.disabled = true;
    const box = button.closest('.request-read');
    const article = button.closest('.request');
    const note = box.querySelector('.note');
    try {
      const r = await fetch('/api/demandes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: button.dataset.ref }) });
      if (!r.ok) throw new Error();
      article.classList.remove('unread');
      box.textContent = 'Réception confirmée à la famille aujourd’hui';
    } catch { button.disabled = false; note.textContent = 'Impossible pour le moment. Réessayez.'; }
  });
  </script>`;
}

// Onglets de l'espace nzonzi : tableau de bord (/partenaire) et page dédiée au profil (/partenaire/profil).
function spaceTabs(active, { unread = 0, payments = false } = {}) {
  const tab = (href, label, current) => `<a href="${href}"${current ? ' aria-current="page"' : ''}>${label}</a>`;
  const onDash = active === 'dashboard';
  const count = unread ? ` <span class="count" aria-label="${unread} à confirmer">${unread}</span>` : '';
  return `<nav class="space-tabs" aria-label="Espace nzonzi">
    ${tab('/partenaire', 'Tableau de bord', onDash)}
    ${tab('/partenaire/profil', 'Modifier mon profil', active === 'profile')}
    ${tab(onDash ? '#demandes' : '/partenaire#demandes', 'Demandes' + count, false)}
    ${payments ? tab(onDash ? '#paiements' : '/partenaire#paiements', 'Paiements', false) : ''}
  </nav>`;
}

const PROFILE_STATES = {
  pending: [p => p ? 'Modifications en cours de vérification. Votre fiche actuelle reste en ligne.' : 'Profil envoyé. Nous le vérifions avant de le publier.'],
  approved: [() => 'Votre profil est en ligne.'],
  rejected: [p => p ? 'Vos dernières modifications n’ont pas été retenues. Votre fiche précédente reste en ligne.' : 'Votre profil n’est pas publié pour le moment. Contactez-nous pour en savoir plus.'],
};

// Tableau de bord : résumé du profil, demandes des familles (et leurs messages), paiements.
// ——— App installable (PWA) et notifications sur le téléphone ———
// Le site s'installe sur l'écran d'accueil (manifeste /manifest.webmanifest, icônes, service worker /sw.js avec une page
// « Pas de connexion »). Les notifications sont activées depuis l'espace nzonzi ou famille (appPanel, worker/push.js).
// Les textes du panneau sont dans la page (traduits comme le reste), le script ne fait que les afficher.
const PWA_REGISTER = `<script>if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));</script>`;
const PWA_OFFLINE_FILES = ['/hors-ligne', '/assets/outfit.woff2', '/assets/mon-nzonzi.webp', '/assets/mon-nzonzi-clair.webp', '/assets/favicon.png', '/assets/icone-192.png'];
const PWA_MANIFEST = {
  id: '/', name: 'Mon Nzonzi', short_name: 'Mon Nzonzi', lang: 'fr', dir: 'ltr',
  description: 'Trouvez le nzonzi qui portera la parole de votre famille aux fiançailles et à la dot.',
  start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait',
  background_color: '#E7E5DD', theme_color: '#382D20', categories: ['lifestyle', 'social'],
  icons: [
    { src: '/assets/icone-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/assets/icone-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/assets/icone-masquable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
  shortcuts: [
    { name: 'Espace nzonzi', url: '/partenaire', icons: [{ src: '/assets/icone-192.png', sizes: '192x192' }] },
    { name: 'Espace famille', url: '/famille', icons: [{ src: '/assets/icone-192.png', sizes: '192x192' }] },
  ],
};
// Service worker : pages toujours demandées au site (rien de privé n'est gardé), page « Pas de connexion » si le réseau
// manque ; notifications reçues et ouverture de la bonne page au toucher. Changer PWA_CACHE quand ses fichiers changent.
const PWA_CACHE = 'mnz-hors-ligne-1';
const PWA_WORKER = `const CACHE=${JSON.stringify(PWA_CACHE)},OFFLINE='/hors-ligne',FILES=${JSON.stringify(PWA_OFFLINE_FILES)};
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n!==CACHE).map(n=>caches.delete(n)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);if(u.origin!==location.origin)return;
if(r.mode==='navigate'){e.respondWith(fetch(r).catch(()=>caches.match(OFFLINE).then(p=>p||Response.error())));return;}
if(u.pathname!==OFFLINE&&FILES.includes(u.pathname))e.respondWith(fetch(r).catch(()=>caches.match(u.pathname).then(p=>p||Response.error())));});
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{};}catch(x){}
e.waitUntil(self.registration.showNotification(d.title||'Mon Nzonzi',{body:d.body||'',icon:'/assets/icone-192.png',badge:'/assets/badge-96.png',tag:d.tag||undefined,data:{url:typeof d.url==='string'&&d.url.startsWith('/')?d.url:'/'}}));});
self.addEventListener('notificationclick',e=>{e.notification.close();const target=new URL((e.notification.data&&e.notification.data.url)||'/',location.origin).href;
e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{for(const c of list)if(c.url===target&&'focus' in c)return c.focus();return clients.openWindow(target);}));});
`;
const pwaHeaders = (type, cache = 'no-cache') => ({ 'Content-Type': type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' });
// /manifest.webmanifest, /sw.js et /hors-ligne (ouverts même quand le site est fermé avant son ouverture).
export function pwaRoute(request, pathname) {
  if (!['/manifest.webmanifest', '/sw.js', '/hors-ligne'].includes(pathname)) return null;
  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Méthode non autorisée', { status: 405 });
  const body = pathname === '/manifest.webmanifest' ? JSON.stringify(PWA_MANIFEST)
    : pathname === '/sw.js' ? PWA_WORKER
    : layout('Pas de connexion', `<main class="legal" id="main"><div class="shell offline-page">
  <p class="kicker">Mon Nzonzi</p>
  <h1>Pas de <strong>connexion internet</strong></h1>
  <p>Vérifiez votre connexion (wifi ou données mobiles), puis réessayez.</p>
  <p><button class="btn" type="button" id="offline-retry">Réessayer</button></p>
</div></main>
<script>document.getElementById('offline-retry').addEventListener('click',()=>location.reload());</script>`);
  const type = pathname === '/manifest.webmanifest' ? 'application/manifest+json; charset=utf-8' : pathname === '/sw.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8';
  return new Response(request.method === 'HEAD' ? null : body, { headers: pwaHeaders(type, pathname === '/manifest.webmanifest' ? 'public, max-age=3600' : 'no-cache') });
}
// Panneau « L'app Mon Nzonzi » des espaces : installer l'app, activer ou couper les notifications sur cet appareil.
export function appPanel(espace) {
  const what = espace === 'nzonzi'
    ? 'Recevez une notification sur ce téléphone à chaque nouvelle demande, nouveau message, réservation ou paiement.'
    : 'Recevez une notification sur ce téléphone quand un nzonzi vous répond, vous écrit, ou quand votre réservation avance.';
  return `<section class="panel app-panel" id="app" aria-labelledby="app-title" data-espace="${espace === 'nzonzi' ? 'nzonzi' : 'famille'}">
    <div class="app-icon" aria-hidden="true"><img src="/assets/icone-192.png" alt="" width="56" height="56"></div>
    <div class="app-copy">
      <p class="kicker">L’app Mon Nzonzi</p>
      <h2 id="app-title">Mon Nzonzi <strong>sur votre téléphone</strong></h2>
      <p class="note">${what} Les emails continuent d’arriver comme avant.</p>
      <div class="actions">
        <button class="btn" type="button" data-push-on hidden>Activer les notifications</button>
        <button class="btn secondary" type="button" data-push-off hidden>Couper les notifications sur cet appareil</button>
        <button class="btn secondary" type="button" data-install hidden>Installer l’app</button>
      </div>
      <p class="note app-state" role="status" data-state></p>
      <div class="app-ios" data-ios hidden>
        <p><strong>Sur iPhone ou iPad :</strong> ouvrez ce site dans Safari, touchez le bouton Partager (le carré avec une flèche), puis « Sur l’écran d’accueil ». Ouvrez ensuite Mon Nzonzi depuis la nouvelle icône pour activer les notifications.</p>
      </div>
      <p hidden data-msg="on">Notifications activées sur cet appareil.</p>
      <p hidden data-msg="off">Notifications coupées sur cet appareil.</p>
      <p hidden data-msg="denied">Les notifications sont bloquées pour Mon Nzonzi. Autorisez-les dans les réglages de votre téléphone ou de votre navigateur, puis réessayez.</p>
      <p hidden data-msg="unsupported">Ce navigateur ne permet pas les notifications. Essayez avec Chrome, Safari ou Firefox à jour.</p>
      <p hidden data-msg="error">Une erreur est survenue. Réessayez dans un instant.</p>
      <p hidden data-msg="installed">L’app est installée sur cet appareil.</p>
    </div>
  </section>
<script>
(()=>{const box=document.getElementById('app');if(!box)return;const espace=box.dataset.espace;const q=s=>box.querySelector(s);
const on=q('[data-push-on]'),off=q('[data-push-off]'),inst=q('[data-install]'),state=q('[data-state]'),ios=q('[data-ios]');
const say=k=>{state.textContent=k?q('[data-msg="'+k+'"]').textContent:'';};
const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const pushOk='serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
const key=s=>{const b=atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4));return Uint8Array.from(b,c=>c.charCodeAt(0));};
const send=(method,body)=>fetch('/api/notifications',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>{if(!r.ok)throw 0;});
const show=sub=>{on.hidden=Boolean(sub);off.hidden=!sub;};
let deferred=null;addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferred=e;inst.hidden=false;});
inst.addEventListener('click',async()=>{if(!deferred)return;deferred.prompt();await deferred.userChoice.catch(()=>{});deferred=null;inst.hidden=true;});
if(standalone)say('installed');
if(!pushOk){if(apple&&!standalone)ios.hidden=false;else say('unsupported');return;}
navigator.serviceWorker.register('/sw.js').catch(()=>{});
navigator.serviceWorker.ready.then(async reg=>{const sub=await reg.pushManager.getSubscription();
 if(sub&&Notification.permission==='granted'){show(sub);send('POST',{...sub.toJSON(),espace}).catch(()=>{});}else show(null);
 if(Notification.permission==='denied')say('denied');});
on.addEventListener('click',async()=>{on.disabled=true;try{
 const perm=await Notification.requestPermission();if(perm!=='granted'){say(perm==='denied'?'denied':'');return;}
 const r=await fetch('/api/notifications',{cache:'no-store'});if(!r.ok)throw 0;const {publicKey}=await r.json();
 const reg=await navigator.serviceWorker.ready;let sub=await reg.pushManager.getSubscription();
 if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key(publicKey)});
 await send('POST',{...sub.toJSON(),espace});show(sub);say('on');
}catch(e){say('error');}finally{on.disabled=false;}});
off.addEventListener('click',async()=>{off.disabled=true;try{const reg=await navigator.serviceWorker.ready;const sub=await reg.pushManager.getSubscription();
 if(sub){await send('DELETE',{endpoint:sub.endpoint}).catch(()=>{});await sub.unsubscribe();}show(null);say('off');}catch(e){say('error');}finally{off.disabled=false;}});
})();
</script>`;
}
export function partnerDashboard({ profile = null, requests = null, payments = '', photo = false, visits = null }) {
  const p = profile?.profile || null;
  const unread = (requests || []).filter(r => !r.read_at).length;
  const total = (requests || []).length;
  const name = p ? [p.firstName, p.lastName].filter(Boolean).join(' ') : '';
  const initials = p ? ((p.firstName || '')[0] || '') + ((p.lastName || '')[0] || '') : '';
  const state = profile && PROFILE_STATES[profile.status] ? PROFILE_STATES[profile.status][0](profile.published) : '';
  const fiche = profile?.published && profile.slug ? `<a class="link" href="/nzonzi/${encodeURIComponent(profile.slug)}">Voir ma fiche publique</a>` : '';
  const profileCard = p
    ? `<section class="panel dash-card dash-profile" aria-labelledby="dash-profile-title">
      <p class="kicker">Mon profil</p>
      <div class="dash-who">${photo ? `<img id="dash-photo" alt="" hidden>` : ''}<span class="initials" id="dash-initials" aria-hidden="true">${escapeHtml(initials.toUpperCase())}</span><div><h2 id="dash-profile-title">${escapeHtml(name)}</h2><p class="note">${escapeHtml([p.city, p.region].filter(Boolean).join(' · '))}</p></div></div>
      ${state ? `<p class="status" data-state="${escapeHtml(profile.status)}">${escapeHtml(state)}</p>` : ''}
      <div class="actions"><a class="btn" href="/partenaire/profil">Modifier mon profil ${icon('arrow')}</a>${fiche}</div>
    </section>`
    : `<section class="panel dash-card dash-profile" aria-labelledby="dash-profile-title">
      <p class="kicker">Première étape</p>
      <h2 id="dash-profile-title">Créez votre profil</h2>
      <p>Remplissez votre fiche en 3 étapes : vous, votre accompagnement, votre tarif. Nous la vérifions, puis elle apparaît dans l’annuaire.</p>
      <div class="actions"><a class="btn" href="/partenaire/profil">Créer mon profil ${icon('arrow')}</a></div>
    </section>`;
  const requestsCard = `<section class="panel dash-card dash-requests${unread ? ' unread' : ''}" aria-labelledby="dash-requests-title">
      <p class="kicker">Demandes</p>
      <h2 id="dash-requests-title"><span class="big">${total}</span> ${total > 1 ? 'demandes' : 'demande'}</h2>
      <p class="note">${requests ? (unread ? `${unread} ${unread > 1 ? 'demandes attendent' : 'demande attend'} votre confirmation de réception.` : 'Vous êtes à jour.') : 'Les familles pourront vous contacter dès que votre fiche sera en ligne.'}</p>
      <div class="actions"><a class="link" href="#demandes">Voir mes demandes et messages</a></div>
    </section>`;
  const paymentsCard = payments ? `<section class="panel dash-card dash-payments" aria-labelledby="dash-payments-title">
      <p class="kicker">Paiements</p>
      <h2 id="dash-payments-title">${icon('lock')} Mes paiements</h2>
      <p class="note">Paiements et virements des réservations faites sur Mon Nzonzi.</p>
      <div class="actions"><a class="link" href="#paiements">Voir mes paiements</a></div>
    </section>` : '';
  const visitsCard = p ? visitsPanel(profile, visits) : '';
  return layout('Espace nzonzi', `<main class="space" id="main"><div class="shell">
  <div class="space-head">
    <p class="kicker">Espace nzonzi</p>
    <h1>${p ? `Bonjour <strong>${escapeHtml(p.firstName)}</strong>` : 'Bienvenue <strong>dans votre espace</strong>'}</h1>
    <p class="lead">${p ? 'Retrouvez ici vos demandes, vos messages et vos paiements.' : 'Commencez par créer votre profil. Vos demandes et vos paiements apparaîtront ensuite ici.'}</p>
  </div>
  ${spaceTabs('dashboard', { unread, payments: Boolean(payments) })}
  <div class="dash-grid">${profileCard}${requestsCard}${paymentsCard}${visitsCard}</div>
  ${appPanel('nzonzi')}
  ${partnerRequests(requests)}
  ${payments}
</div></main>${p && photo ? `
<script>
(async()=>{try{const r=await fetch('/api/photo',{cache:'no-store'});if(!r.ok)return;const im=document.getElementById('dash-photo');im.src=URL.createObjectURL(await r.blob());im.hidden=false;document.getElementById('dash-initials').hidden=true;}catch{}})();
</script>` : ''}`, { space: true });
}

// Visites de la fiche publique (compteur interne sans cookie, worker/index.js) : chiffres clés et 30 derniers jours.
const shortDay = day => new Date(day + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthName = month => new Date(month + '-15T12:00:00Z').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
function visitsPanel(profile, visits) {
  const plural = n => n > 1 ? 'visites' : 'visite';
  const head = `<p class="kicker">Visites de ma fiche</p>`;
  if (!profile?.published || !visits) return `<section class="panel dash-card dash-visits" id="visites" aria-labelledby="dash-visits-title">${head}
      <h2 id="dash-visits-title">${icon('eye')} Bientôt vos premières visites</h2>
      <p class="note">${profile?.published ? 'Les visites de votre fiche ne sont pas disponibles pour le moment. Réessayez plus tard.' : 'Dès que votre fiche sera en ligne dans l’annuaire, vous verrez ici combien de familles la consultent.'}</p>
    </section>`;
  const days = visits.days;
  const max = Math.max(1, ...days.map(d => d.visits));
  const bars = days.map(d => `<span class="bar${d.day === visits.todayDay ? ' today' : ''}${d.visits ? '' : ' zero'}" style="height:${d.visits ? Math.max(6, Math.round(d.visits / max * 100)) : 3}%" title="${escapeHtml(shortDay(d.day))} : ${d.visits} ${plural(d.visits)}"></span>`).join('');
  const stat = (n, label) => `<div><strong>${n}</strong><span>${label}</span></div>`;
  const label = visits.period ? 'en ' + monthName(visits.period) : 'ces 30 derniers jours';
  const choice = (value, text) => `<option value="${escapeHtml(value)}"${value === visits.period ? ' selected' : ''}>${escapeHtml(text)}</option>`;
  const options = choice('', '30 derniers jours') + visits.months.map(m => choice(m, monthName(m).replace(/^./, c => c.toUpperCase()))).join('');
  const last = days.at(-1).day;
  return `<section class="panel dash-card dash-visits" id="visites" aria-labelledby="dash-visits-title">
      <div class="visits-head">${head}<form class="visits-period" method="get" action="/partenaire#visites"><label><span class="sr-only">Période</span><select name="visites" onchange="this.form.submit()">${options}</select></label><noscript><button class="btn secondary" type="submit">Afficher</button></noscript></form></div>
      <div class="visits-top">
        <h2 id="dash-visits-title"><span class="big">${visits.periodTotal}</span> ${plural(visits.periodTotal)} <span class="muted">${escapeHtml(label)}</span></h2>
        <div class="visits-stats">${stat(visits.today, 'aujourd’hui')}${stat(visits.week, '7 derniers jours')}${stat(visits.total, 'depuis la mise en ligne')}</div>
      </div>
      <div class="visits-chart" role="img" aria-label="${escapeHtml(`Visites par jour du ${shortDay(days[0].day)} au ${shortDay(last)} : ${days.map(d => d.visits).join(', ')}`)}">${bars}</div>
      <div class="visits-axis" aria-hidden="true"><span>${escapeHtml(shortDay(days[0].day))}</span><span>${last === visits.todayDay ? 'Aujourd’hui' : escapeHtml(shortDay(last))}</span></div>
      <p class="note">Une visite = une personne qui ouvre votre fiche, comptée une fois par jour. Vos propres visites quand vous êtes connecté·e et les robots ne sont pas comptés. Partagez le lien de votre fiche (Instagram, WhatsApp…) pour en avoir plus.</p>
    </section>`;
}

// Page dédiée à la modification du profil.
export function partnerProfilePage({ account = null, regions, photo = false, payments = false, unread = 0, country = '' }) {
  const field = (label, name, attrs = '', extra = '') => `<label class="field${extra}"><span>${label}</span><input name="${name}" ${attrs}></label>`;
  const req = ' <span aria-hidden="true">*</span>';
  const opt = ' <span class="optional">(facultatif)</span>';
  return layout('Mon profil nzonzi', `<main class="space" id="main"><div class="shell">
  <div class="space-head">
    <a class="back" href="/partenaire">← Retour au tableau de bord</a>
    <p class="kicker">Espace nzonzi</p>
    <h1>Modifier mon <strong>profil</strong></h1>
    <p class="lead">Remplissez votre fiche en 3 étapes. Nous la vérifions, puis elle apparaît dans l’annuaire.</p>
    <div id="publication-status" class="status" role="status" hidden></div>
  </div>
  ${spaceTabs('profile', { unread, payments })}
  <div class="space-grid">
    <form id="profile-form" class="panel" novalidate>
      <fieldset><legend><span>1</span>Vous</legend>
        <div id="photo-block" class="full"${photo ? '' : ' hidden'}>
          <label class="field" for="photo-file"><span>Photo${opt}</span><input id="photo-file" type="file" accept="image/jpeg,image/png,image/webp"></label>
          <p class="note">Une photo de vous, de face et bien éclairée, aide les familles à vous faire confiance. JPEG, PNG ou WebP, 5 Mo maximum. Si votre fiche est déjà en ligne, elle y apparaît dès l’enregistrement ; si vous la retirez, elle disparaît tout de suite.</p>
          <button type="button" class="btn secondary" id="remove-photo" hidden>Retirer la photo</button>
        </div>
        ${field('Prénom' + req, 'firstName', 'maxlength="80" autocomplete="given-name" required')}
        ${field('Nom' + req, 'lastName', 'maxlength="80" autocomplete="family-name" required')}
        ${field('Email' + req, 'contactEmail', 'type="email" maxlength="200" autocomplete="email" required')}
        ${field('Téléphone' + opt, 'phone', 'type="tel" maxlength="40" autocomplete="tel"')}
        <p class="note full">Votre email et votre téléphone ne sont jamais affichés sur le site.</p>
        ${field('Ville' + req, 'city', 'maxlength="100" autocomplete="address-level2" required')}
        <label class="field"><span>Région${req}</span><select name="region" required><option value="">Choisir</option>${regionOptions('', false, country)}</select></label>
        ${field('Langues parlées' + req, 'languages', 'maxlength="250" placeholder="Ex. français, lingala, kikongo" required', ' full')}
      </fieldset>
      <fieldset><legend><span>2</span>Votre accompagnement</legend>
        <label class="field full"><span>Présentation${req}</span><textarea name="bio" maxlength="2000" required placeholder="Qui êtes-vous ? Comment accompagnez-vous les familles ?"></textarea></label>
        <label class="field full"><span>Prestations${opt}</span><textarea name="services" maxlength="2000" placeholder="Une prestation par ligne. Ex. Préparation avec la famille"></textarea></label>
        <label class="field full"><span>Ethnie${opt}</span><select name="community" aria-describedby="community-help"><option value="">Je préfère ne pas l’indiquer</option>${options(ethnies, '')}</select><span id="community-help" class="note">À indiquer seulement si vous le souhaitez : elle sera affichée sur votre fiche publique et les familles pourront vous trouver par ethnie. Votre ethnie n’est pas dans la liste ? <a href="/contact">Écrivez-nous</a>, nous l’ajouterons.</span></label>
        ${field('Années d’expérience' + opt, 'experience', 'type="number" min="0" max="80" step="1" inputmode="numeric"')}
        ${field('Où vous déplacez-vous ?' + opt, 'travelArea', 'maxlength="250" placeholder="Ex. Île-de-France, Bruxelles, Genève"')}
      </fieldset>
      <fieldset><legend><span>3</span>Votre tarif</legend>
        <label class="field"><span>Votre forfait fiançailles + dot : ce que vous souhaitez recevoir (€)${req}</span><input id="net" name="rate" type="number" min="1" max="100000" step="0.01" inputmode="decimal" required aria-describedby="calc-error"></label>
        ${field('Durée incluse' + opt, 'duration', 'maxlength="120" placeholder="Ex. 3 heures"')}
        <p class="note full">Les familles gardent en général le même nzonzi pour les fiançailles et la dot : indiquez votre prix pour les deux. Vous recevez une moitié après les fiançailles et l’autre après la dot. Si une famille ne demande qu’une des deux cérémonies, vous adaptez le prix en acceptant sa demande.</p>
        <div class="price-box" aria-live="polite"><span>Prix affiché aux familles<br><span class="note">dont commission Mon Nzonzi (15 %) : <span id="fee-value">—</span></span></span><strong id="total-value">—</strong></div>
        <p id="calc-error" class="error full" role="alert" hidden>Indiquez un montant entre 1 € et 100 000 €.</p>
        <label class="field full"><span>Conditions${opt}</span><textarea name="conditions" maxlength="1500" placeholder="Frais de déplacement, disponibilités…"></textarea></label>
      </fieldset>
      <div class="save-row"><button id="save-profile" class="btn" type="submit" disabled>Enregistrer mon profil</button><p id="profile-status" role="status" aria-live="polite">Chargement…</p></div>
      <p class="note"><span aria-hidden="true">*</span> Champs obligatoires. En enregistrant votre profil, vous acceptez les <a class="link" href="/cgu" target="_blank">conditions d’utilisation</a> et la <a class="link" href="/confidentialite" target="_blank">politique de confidentialité</a>.</p>
    </form>
    <aside class="card preview" aria-label="Aperçu de votre fiche">
      <div class="card-image"><div class="profile-motion" data-tone="0"></div><img id="preview-photo" alt="" hidden><span class="badge preview-label">Aperçu</span></div>
      <div class="card-content">
        <h3 id="preview-name">Votre nom</h3>
        <p class="location" id="preview-location">Votre ville</p>
        <ul class="pills" id="preview-pills"><li>Vos langues</li></ul>
        <p id="preview-bio">Votre présentation apparaîtra ici.</p>
        <div class="card-bottom"><div><strong class="price" id="preview-rate">—</strong><small>Forfait fiançailles + dot</small></div></div>
      </div>
    </aside>
  </div>
  ${account ? `<section class="panel account-box" id="compte" aria-labelledby="account-title">
    <div><p class="kicker">Mon compte</p><h2 id="account-title">Connexion</h2>
    <p class="note">Vous vous connectez avec <strong>${escapeHtml(account.email)}</strong>.</p></div>
    <div class="actions"><a class="btn secondary" href="/partenaire/mot-de-passe-oublie?email=${encodeURIComponent(account.email)}">Changer mon mot de passe</a><form method="post" action="/partenaire/deconnexion"><button class="btn secondary" type="submit">Me déconnecter</button></form></div>
  </section>` : ''}
</div></main>
<script>
const fmt=new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'});const input=document.getElementById('net');function familyPrice(n){const net=Math.round(n*100);const total=Math.round(net/0.85);return {total:total/100,fee:(total-net)/100};}function validRate(val){const n=Number(val);return String(val).trim()!==''&&Number.isFinite(n)&&n>=1&&n<=100000&&Math.abs(n*100-Math.round(n*100))<0.000001;}function update(){const val=input.value;const valid=validRate(val);document.getElementById('calc-error').hidden=valid||String(val).trim()==='';input.setAttribute('aria-invalid',String(!valid&&String(val).trim()!==''));document.getElementById('total-value').textContent='—';document.getElementById('fee-value').textContent='—';if(!valid)return;const p=familyPrice(Number(val));document.getElementById('total-value').textContent=fmt.format(p.total);document.getElementById('fee-value').textContent=fmt.format(p.fee);}input.addEventListener('input',update);update();
const form=document.getElementById('profile-form');const status=document.getElementById('profile-status');const save=document.getElementById('save-profile');const pubBox=document.getElementById('publication-status');let ready=false;let pendingPhoto=null;let photoRemoved=false;let photoUrl=null;const photoInput=document.getElementById('photo-file');const removePhoto=document.getElementById('remove-photo');
function showPhoto(url){const im=document.getElementById('preview-photo');im.hidden=!url;if(url)im.src=url;else im.removeAttribute('src');removePhoto.hidden=!url;}
photoInput.onchange=()=>{const file=photoInput.files[0];if(!file)return;if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024){status.textContent='Choisissez un JPEG, PNG ou WebP de 5 Mo maximum.';photoInput.value='';return;}pendingPhoto=file;photoRemoved=false;if(photoUrl)URL.revokeObjectURL(photoUrl);photoUrl=URL.createObjectURL(file);showPhoto(photoUrl);status.textContent='Photo choisie. Enregistrez pour la garder.';};
removePhoto.onclick=()=>{pendingPhoto=null;photoRemoved=true;photoInput.value='';showPhoto(null);status.textContent='La photo sera retirée à l’enregistrement.';};
function showPublication(st,published,slug){const msgs={pending:published?'Modifications en cours de vérification. Votre fiche actuelle reste en ligne.':'Profil envoyé. Nous le vérifions avant de le publier.',approved:'Votre profil est en ligne.',rejected:published?'Vos dernières modifications n’ont pas été retenues. Votre fiche précédente reste en ligne.':'Votre profil n’est pas publié pour le moment. Contactez-nous pour en savoir plus.'};pubBox.hidden=!msgs[st];pubBox.dataset.state=st||'';pubBox.textContent=msgs[st]||'';if(published&&slug){const a=document.createElement('a');a.className='link';a.href='/nzonzi/'+encodeURIComponent(slug);a.textContent='Voir ma fiche';pubBox.appendChild(a);}}
let pubState={published:false,slug:null};
function preview(){const d=Object.fromEntries(new FormData(form));document.getElementById('preview-name').textContent=[d.firstName,d.lastName].filter(Boolean).join(' ')||'Votre nom';document.getElementById('preview-location').textContent=[d.city,d.region].filter(Boolean).join(' · ')||'Votre ville';const tags=[(d.community||'').trim(),...String(d.languages||'').split(/[,;/]+/).map(t=>t.trim())].filter(Boolean);document.getElementById('preview-pills').replaceChildren(...(tags.length?tags:['Vos langues']).map(t=>{const li=document.createElement('li');li.textContent=t;return li;}));document.getElementById('preview-bio').textContent=d.bio?(d.bio.length>180?d.bio.slice(0,180)+'…':d.bio):'Votre présentation apparaîtra ici.';document.getElementById('preview-rate').textContent=validRate(d.rate)?fmt.format(familyPrice(Number(d.rate)).total):'—';}
let dirty=false;let newProfile=false;let startSent=false;form.addEventListener('input',e=>{preview();if(e.target!==photoInput)dirty=true;if(ready&&newProfile&&!startSent){startSent=true;fetch('/partenaire/suivi',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"etape":"profil"}',keepalive:true}).catch(()=>{});}if(ready)status.textContent='Modifications non enregistrées.';});
async function loadProfile(){try{const r=await fetch('/api/profil',{cache:'no-store'});if(!r.ok)throw new Error();const data=await r.json();newProfile=!data.profile;if(data.profile){for(const [key,value] of Object.entries(data.profile)){const el=form.elements.namedItem(key);if(!el)continue;if(el.tagName==='SELECT'&&value&&![...el.options].some(o=>o.value===value))el.add(new Option(value,value));el.value=value;}}ready=true;save.disabled=false;preview();update();pubState={published:data.published,slug:data.slug};showPublication(data.status,data.published,data.slug);status.textContent=data.updatedAt?'Enregistré le '+new Date(data.updatedAt).toLocaleString('fr-FR')+'.':'';if(!document.getElementById('photo-block').hidden){const pr=await fetch('/api/photo',{cache:'no-store'});if(pr.ok){if(photoUrl)URL.revokeObjectURL(photoUrl);photoUrl=URL.createObjectURL(await pr.blob());showPhoto(photoUrl);}}}catch{status.textContent='Impossible de charger votre profil.';const retry=document.createElement('button');retry.type='button';retry.className='btn secondary';retry.textContent='Réessayer';retry.onclick=loadProfile;status.appendChild(retry);}}
form.onsubmit=async e=>{e.preventDefault();if(!ready)return;const missing=[...form.querySelectorAll('[required]')].find(el=>!el.value.trim());if(missing){status.textContent='Complétez les champs obligatoires (*).';missing.focus();return;}if(!validRate(input.value)){update();input.focus();return;}save.disabled=true;status.textContent='Enregistrement…';try{const removed=photoRemoved;const photoOnly=!dirty&&(pendingPhoto||photoRemoved)&&pubState.published;let data={updatedAt:new Date().toISOString(),status:null};if(!photoOnly){const r=await fetch('/api/profil',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries([...new FormData(form)].filter(([k])=>k!=='photo')))});data=await r.json();if(!r.ok)throw new Error(data.error||'Enregistrement impossible.');dirty=false;}if(pendingPhoto||photoRemoved){const photoResp=await fetch('/api/photo',{method:pendingPhoto?'PUT':'DELETE',headers:pendingPhoto?{'Content-Type':pendingPhoto.type}:{},body:pendingPhoto||undefined});if(!photoResp.ok)throw new Error('Profil enregistré, mais la photo n’a pas pu être sauvegardée. Réessayez.');pendingPhoto=null;photoRemoved=false;photoInput.value='';}status.textContent=photoOnly?(removed?'Photo retirée de votre fiche.':'Photo enregistrée, elle est visible sur votre fiche.'):'Enregistré le '+new Date(data.updatedAt).toLocaleString('fr-FR')+'.';if(data.status)showPublication(data.status,pubState.published,pubState.slug);}catch(error){status.textContent=error.message||'Impossible d’enregistrer. Vos informations restent dans le formulaire.';}finally{save.disabled=false;}};
loadProfile();
</script>`, { space: true });
}

// Utilisés par worker/payments.js (inséré dans le même fichier au build).
export { SITE_ORIGIN, mailColors, catalogHeaders, catalogResponse, escapeHtml, formatDate, icon, layout, contactLink };
