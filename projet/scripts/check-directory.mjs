// Annuaire public, filtres, fiches, ressources et pages légales (sans profils fictifs).
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { createTestDb } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const publish = (id, slug, data) => db.prepare("INSERT INTO nzozi_profiles (user_id, profile_json, updated_at, email, status, published_json, slug, reviewed_at) VALUES (?, ?, ?, ?, 'approved', ?, ?, ?)")
  .run(id, JSON.stringify(data), '2026-11-20T10:00:00.000Z', id + '@example.test', JSON.stringify(data), slug, '2026-11-20T10:00:00.000Z');
const base = { contactEmail: 'prive@example.test', phone: '0600000000', bio: 'J’accompagne les familles avec patience.', services: 'Préparation\nPrise de parole' };
publish('u1', 'jean-mavungu', { ...base, firstName: 'Jean', lastName: 'Mavungu', city: 'Saint-Denis', region: 'Île-de-France', languages: 'français, lingala, kikongo', community: 'Kongo', travelArea: 'Île-de-France et Belgique', rate: '255' });
publish('u2', 'andre-mbuyi', { ...base, firstName: 'André', lastName: 'Mbuyi', city: 'Lille', region: 'Hauts-de-France', languages: 'français, lingala', community: 'Mongo', rate: '170' });
const env = { DB, NZOZI_ALLOWED_EMAILS: 'partner@example.test' };
const origin = 'https://prototype.example.test';
const visit = (path, init, e = env) => worker.fetch(new Request(new URL(path, origin), init), e);
const html = async (path, headers) => (await visit(path, { headers })).text();

// Sans base ni profil validé : message d'attente, aucun ancien profil fictif.
const empty = await (await visit('/', {}, {})).text();
assert.match(empty, /Les premiers nzonzi arrivent bientôt/);
// Annuaire vide : invitation à s'inscrire comme nzonzi (fiançailles et dot), vers l'inscription existante.
assert.match(empty, /class="recruit"/);
assert.match(empty, /fiançailles ou à la dot/);
assert.match(empty, /href="\/partenaire\/profil">Créer mon profil de nzonzi/);
assert.doesNotMatch(empty, /id="join-title"/);
assert.equal((await visit('/presentation')).status, 404);

const home = await html('/');
assert.match(home, /2 profils trouvés/);
// Badge « Nzonzi vérifié » : sur chaque carte publiée, sans étape admin en plus.
assert.equal(home.match(/class="badge verified-badge"/g).length, 2);
// Annuaire rempli : une carte d'invitation en fin de liste (pas quand des filtres sont actifs).
assert.match(home, /class="card invite-card" href="\/partenaire\/profil"/);
assert.doesNotMatch(home, /class="recruit"/);
assert.doesNotMatch(await html("/?q=zzz"), /class="card invite-card"/);
assert.doesNotMatch(home, /démo|démonstration|fictif|Prototype privé/i);
assert.doesNotMatch(home, /net-slider|prive@example\.test|0600000000/);
assert.match(await html('/?q=andre'), /1 profil trouvé/);
// Zone de déplacement sur la carte, seulement si renseignée.
assert.match(home, /class="location travel">.*Se déplace : Île-de-France et Belgique<\/p>/);
assert.equal((home.match(/class="location travel"/g) || []).length, 1);
assert.match(await html('/?q=saint+denis&region=%C3%8Ele-de-France&communaute=Kongo'), /Jean Mavungu/);
assert.match(await html('/?region=Hauts-de-France&communaute=Kongo'), /Aucun profil/);
// Recherche par ethnie : liste complète dans le menu déroulant, « Kongo » inclut ses sous-groupes.
assert.match(home, /<label class="field more-filter">Ethnie<select name="ethnie"><option value="">Toutes<\/option>.*<option>Kongo \(Manianga\)<\/option>.*<option>Tetela<\/option>/);
assert.doesNotMatch(home, /Communauté<select/);
assert.match(await html('/?ethnie=Mongo'), /André Mbuyi/);
assert.doesNotMatch(await html('/?ethnie=Mongo'), /Jean Mavungu/);
assert.match(await html('/?ethnie=Luba'), /Aucun profil/);
assert.match(await html('/?ethnie=Inconnue'), /2 profils trouvés/);
assert.doesNotMatch(await html('/?q=%3Cimg%20onerror%3Dx%3E'), /<img onerror=x>/);
assert.equal((await visit('/nzonzi/inconnu')).status, 404);
assert.equal((await visit('/partenaire', { headers: { 'oai-authenticated-user-id': 'family', 'oai-authenticated-user-email': 'family@example.test' } })).status, 403);

// Fiche : prix total, retour filtré, pas de coordonnées privées, pas de formulaire sans Brevo.
const fiche = await html('/nzonzi/jean-mavungu?communaute=Kongo');
assert.match(fiche, /data-motion-profile="jean-mavungu"/);
assert.match(fiche, /300\s*€/);
assert.match(fiche, /<details class="verified-info"><summary>.*Nzonzi vérifié/);
assert.match(fiche, /Profil vérifié par l’équipe Mon Nzonzi avant publication\. <a class="link" href="\/faq#verification">/);
assert.match(fiche, /href="\/nzonzi\?ethnie=Kongo"/);
assert.match(fiche, /La prise de contact en ligne ouvre très bientôt/);
assert.doesNotMatch(fiche, /<form method="post"|prive@example\.test|0600000000|démonstration/);
assert.equal((await visit('/nzonzi/jean-mavungu', { method: 'POST', headers: { Origin: origin } })).status, 405);

// Ressources, animations, logo, polices, favicon, Instagram.
assert.match(home, /class="motion-scene"/);
assert.match(home, /Rejouer l’animation/);
assert.match(home, /prefers-reduced-motion:reduce/);
assert.match(home, /<img class="brand-logo" src="\/assets\/mon-nzonzi\.webp" alt="Mon Nzonzi"/);
assert.match(home, /src="\/assets\/mon-nzonzi-clair\.webp"/);
const logo = await visit('/assets/mon-nzonzi.webp');
assert.equal(logo.headers.get('Content-Type'), 'image/webp');
assert.equal(new TextDecoder().decode((await logo.arrayBuffer()).slice(8, 12)), 'WEBP');
assert.match(await html('/partenaire', { 'oai-authenticated-user-id': 'p', 'oai-authenticated-user-email': 'partner@example.test' }), /class="brand-logo"/);
const font = await visit('/assets/playfair-display.woff2');
assert.equal(font.headers.get('Content-Type'), 'font/woff2');
assert.match(await html('/assets/playfair-license.txt'), /SIL OPEN FONT LICENSE/);
const outfit = await visit('/assets/outfit.woff2');
assert.equal(outfit.headers.get('Content-Type'), 'font/woff2');
assert.equal(new TextDecoder().decode((await outfit.arrayBuffer()).slice(0, 4)), 'wOF2');
assert.match(await html('/assets/outfit-license.txt'), /SIL Open Font License/);
assert.equal((await visit('/assets/favicon.png')).headers.get('Content-Type'), 'image/png');
assert.match(home, /rel="icon"/);
assert.match(home, /Vous êtes nzonzi/);
assert.match(home, /href="https:\/\/www\.instagram\.com\/monnzonzi\/"/);
assert.match(home, /<meta name="p:domain_verify" content="[0-9a-f]{32}">[\s\S]*<\/head>/);

// Pages légales, liées depuis le pied de page de chaque page.
for (const [path, title] of [['/mentions-legales', 'Mentions légales'], ['/confidentialite', 'Politique de confidentialité'], ['/cgu', 'Conditions d’utilisation']]) {
  const response = await visit(path);
  assert.equal(response.status, 200, path);
  const page = await response.text();
  assert.match(page, new RegExp('<h1>' + title + '</h1>'));
  assert.match(home, new RegExp('href="' + path + '"'));
  assert.match(fiche, new RegExp('href="' + path + '"'));
  assert.equal((await visit(path, { method: 'POST' })).status, 405);
}
// Page À propos (menu + pied de page) et bandeau de réassurance de l'accueil.
const about = await visit('/a-propos');
assert.equal(about.status, 200);
const aboutHtml = await about.text();
assert.match(aboutHtml, /plateforme pensée pour la diaspora/);
assert.match(aboutHtml, /rien ne se perde/);
assert.doesNotMatch(aboutHtml, /première plateforme/i);
assert.match(home, /href="\/a-propos">À propos/);
assert.equal((await visit('/a-propos', { method: 'POST' })).status, 405);
assert.match(home, /class="trust"/);
assert.match(home, /Profils vérifiés/);
assert.match(home, /Avis vérifiés/);
assert.match(home, /Gratuit et sans engagement/);
assert.doesNotMatch(home, /Paiement sécurisé/);
const paidHome = await (await visit('/', {}, { ...env, PAYMENTS_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_x' })).text();
assert.match(paidHome, /Paiement sécurisé/);
assert.doesNotMatch(paidHome, /Gratuit et sans engagement/);
assert.match(await html('/sitemap.xml'), /\/a-propos/);
assert.match(await html('/sitemap.xml'), /\/faq</);
// Bandeau de réassurance juste après « Comment ça marche ».
assert.ok(home.indexOf('id="comment"') < home.indexOf('class="trust"') && home.indexOf('class="trust"') < home.indexOf('class="about"'));
const mentions = await html('/mentions-legales');
assert.match(mentions, /<dt>SIRET<\/dt><dd>882 137 425 00022<\/dd>/);
assert.match(mentions, /<dt>SIREN<\/dt><dd>882 137 425<\/dd>/);
assert.match(mentions, /service édité par MiAgency/);
assert.match(mentions, /<dt>Statut<\/dt><dd>Entrepreneur individuel \(EI\), micro-entreprise<\/dd>/);
assert.doesNotMatch(mentions, /MIGUEL|<dt>Entrepreneur<\/dt>/);
assert.match(mentions, /<dt>Directeur de la publication<\/dt><dd>MiAgency<\/dd>/);
assert.match(mentions, /mailto:contact@mon-nzonzi.fr/);
assert.match(mentions, /<dt>Adresse<\/dt><dd>Saint-Ouen-sur-Seine<\/dd>/);
assert.match(mentions, /Cloudflare, Inc\./);
assert.match(await html('/confidentialite'), /CNIL/);
// En-têtes de sécurité sur toutes les réponses ; CSP sur les pages HTML ; page 404 à la charte ; favicon.ico.
const secured = await visit('/');
assert.match(secured.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
assert.match(secured.headers.get('Content-Security-Policy'), /form-action 'self' https:\/\/\*\.stripe\.com/);
assert.equal(secured.headers.get('X-Frame-Options'), 'DENY');
assert.equal(secured.headers.get('Strict-Transport-Security'), 'max-age=31536000');
assert.match(secured.headers.get('Permissions-Policy'), /camera=\(\)/);
assert.match(secured.headers.get('Content-Security-Policy'), /script-src 'self' 'unsafe-inline' https:\/\/static\.cloudflareinsights\.com/);
assert.match(secured.headers.get('Content-Security-Policy'), /connect-src 'self' https:\/\/cloudflareinsights\.com/);
// Compteur Cloudflare Web Analytics : absent sans jeton, ajouté avant </body> avec un jeton valide, jamais sur l'admin.
assert.doesNotMatch(await secured.text(), /cloudflareinsights/);
const token = '0123456789abcdef0123456789abcdef';
const counted = await (await visit('/', {}, { ...env, CF_WEB_ANALYTICS_TOKEN: token })).text();
assert.match(counted, new RegExp(`beacon\\.min\\.js" data-cf-beacon='\\{"token": "${token}"\\}'></script></body>`));
assert.equal((counted.match(/beacon\.min\.js/g) || []).length, 1);
assert.doesNotMatch(await (await visit('/', {}, { ...env, CF_WEB_ANALYTICS_TOKEN: 'x"><script>alert(1)</script>' })).text(), /cloudflareinsights/);
assert.doesNotMatch(await (await visit('/nexiste-pas', {}, { ...env, CF_WEB_ANALYTICS_TOKEN: token })).text(), /cloudflareinsights/);
assert.doesNotMatch(await (await visit('/partenaire/admin', {}, { ...env, CF_WEB_ANALYTICS_TOKEN: token })).text(), /cloudflareinsights/);
// Bandeau cookies et pixels publicitaires : absents sans identifiant ; avec, bandeau + lien « Gérer mes cookies »
// sur les pages publiques, CSP élargie aux seules plateformes actives, jamais sur les espaces privés.
// Google Tag Manager (GTM-NHZX5KBW) actif par défaut : bandeau présent, rien chargé avant « Accepter ».
assert.match(home, /<div id="mnz-consent"[\s\S]*"gtm":"GTM-NHZX5KBW"[\s\S]*gtm\.js\?id=/);
assert.match(home, /\(Google Analytics\)/);
assert.doesNotMatch(home, /<script[^>]+googletagmanager/);
const gtmHome = await visit('/');
assert.match(gtmHome.headers.get('Content-Security-Policy'), /script-src [^;]*https:\/\/www\.googletagmanager\.com/);
assert.match(await (await visit('/', {}, { ...env, GOOGLE_TAG_MANAGER_ID: 'gtm-abcd123' })).text(), /"gtm":"GTM-ABCD123"/);
const noTags = { ...env, GOOGLE_TAG_MANAGER_ID: 'non' };
assert.doesNotMatch(await (await visit('/', {}, noTags)).text(), /mnz-consent|Gérer mes cookies/);
assert.match(await (await visit('/confidentialite', {}, noTags)).text(), /aucun cookie publicitaire/);
const pixels = { ...noTags, META_PIXEL_ID: '123456789012345', TIKTOK_PIXEL_ID: 'CABCDEFGHIJ1234567890', GOOGLE_TAG_ID: 'G-ABC123XYZ, AW-1234567890, nope', PINTEREST_TAG_ID: '2612345678901' };
const tracked = await visit('/', {}, pixels);
const trackedHtml = await tracked.text();
assert.match(trackedHtml, /<div id="mnz-consent" class="consent"[^>]*hidden>/);
assert.match(trackedHtml, /data-choix="non">Refuser<\/button><button type="button" class="btn" data-choix="oui">Accepter/);
assert.match(trackedHtml, /Gérer mes cookies<\/a><\/nav><\/div><\/footer>/);
assert.match(trackedHtml, /"meta":"123456789012345"/);
assert.match(trackedHtml, /"google":\["G-ABC123XYZ","AW-1234567890"\]/);
assert.match(trackedHtml, /LEAD=false/);
const trackedCsp = tracked.headers.get('Content-Security-Policy');
for (const host of ['connect.facebook.net', 'analytics.tiktok.com', 'www.googletagmanager.com', 's.pinimg.com', 'ct.pinterest.com', 'frame-src \'self\' https://td.doubleclick.net']) assert.ok(trackedCsp.includes(host), host);
assert.match(trackedCsp, /frame-ancestors 'none'/);
const metaOnly = await visit('/blog', {}, { ...noTags, META_PIXEL_ID: '123456789012345', TIKTOK_PIXEL_ID: 'x"><script>' });
const metaHtml = await metaOnly.text();
assert.match(metaHtml, /\(Meta\)/);
assert.doesNotMatch(metaHtml, /"tiktok":"/);
assert.doesNotMatch(metaOnly.headers.get('Content-Security-Policy'), /tiktok|googletagmanager/);
assert.match(await (await visit('/confidentialite', {}, pixels)).text(), /id="cookies"[\s\S]*Pinterest[\s\S]*data-cookies>modifier mes choix/);
for (const path of ['/famille/connexion', '/partenaire/inscription', '/partenaire/admin', '/nexiste-pas']) {
  const response = await visit(path, {}, pixels);
  assert.doesNotMatch(await response.text(), /mnz-consent/, path);
  assert.doesNotMatch(response.headers.get('Content-Security-Policy') || '', /facebook/, path);
}
const missing = await visit('/nexiste-pas');
assert.equal(missing.status, 404);
assert.equal(missing.headers.get('X-Robots-Tag'), 'noindex, nofollow');
assert.match(await missing.text(), /Page introuvable[\s\S]*href="\/blog"/);
const favicon = await visit('/assets/favicon.png');
assert.equal(favicon.headers.get('Cache-Control'), 'public, max-age=86400');
assert.equal(favicon.headers.get('Content-Security-Policy'), null);
assert.equal(favicon.headers.get('X-Frame-Options'), 'DENY');
const ico = await visit('/favicon.ico');
assert.equal(ico.status, 301);
assert.equal(ico.headers.get('Location'), '/assets/favicon.png');
assert.equal((await visit('/api/profil')).headers.get('X-Frame-Options'), 'DENY');
console.log('Annuaire sans profils fictifs, filtres, fiches, ressources et pages légales : OK.');

// Belgique, Suisse, Luxembourg : régions groupées par pays, filtre par pays, pays affiché sur la carte.
publish('u3', 'marie-lukusa', { ...base, firstName: 'Marie', lastName: 'Lukusa', city: 'Bruxelles', region: 'Bruxelles-Capitale', languages: 'français, lingala', community: 'Luba', rate: '200' });
const international = await html('/');
assert.match(international, /<optgroup label="Belgique"><option value="Belgique">Toute la Belgique<\/option>/);
assert.match(international, /<optgroup label="Suisse">.*<option>Genève<\/option>/s);
assert.match(international, /Tout le Luxembourg/);
assert.match(international, /Bruxelles · Bruxelles-Capitale, Belgique/);
assert.match(await html('/?region=Belgique'), /1 profil trouvé[\s\S]*Marie Lukusa/);
assert.match(await html('/?region=France'), /2 profils trouvés/);
assert.match(await html('/?region=Bruxelles-Capitale'), /Marie Lukusa/);
assert.match(await html('/?q=belgique'), /Marie Lukusa/);
assert.match(await html('/?region=Pays-Inconnu'), /3 profils trouvés/);
assert.match(await html('/cgu'), /en France, en Belgique, en Suisse, au Luxembourg, en Allemagne et au Royaume-Uni/);
assert.match(await html('/confidentialite'), /Autorité de protection des données/);
// Allemagne et Royaume-Uni.
assert.match(international, /<option value="Allemagne">Toute l’Allemagne<\/option>/);
assert.match(international, /<option value="Royaume-Uni">Tout le Royaume-Uni<\/option>/);
publish('u4', 'paul-ilunga', { ...base, firstName: 'Paul', lastName: 'Ilunga', city: 'Londres', region: 'Grand Londres', languages: 'français, anglais', community: 'Luba', rate: '200' });
publish('u5', 'anne-mbala', { ...base, firstName: 'Anne', lastName: 'Mbala', city: 'Cologne', region: 'Rhénanie-du-Nord-Westphalie', languages: 'français, allemand', community: 'Kongo', rate: '200' });
assert.match(await html('/?region=Royaume-Uni'), /1 profil trouvé[\s\S]*Londres · Grand Londres, Royaume-Uni/);
assert.match(await html('/?region=Allemagne'), /1 profil trouvé[\s\S]*Cologne · Rhénanie-du-Nord-Westphalie, Allemagne/);
assert.match(await html('/confidentialite'), /ico\.org\.uk/);
console.log('Annuaire international OK');

// Drapeau du pays sur la carte et la fiche ; aucun pour une région hors des pays ouverts.
assert.match(international, /Bruxelles-Capitale, Belgique<span class="flag" role="img" aria-label="Belgique"/);
assert.match(await html('/nzonzi/marie-lukusa'), /<span class="flag" role="img" aria-label="Belgique"/);
publish('oslo', 'marie-oslo', { ...base, firstName: 'Marie', lastName: 'Lukusa', city: 'Oslo', region: 'Autre territoire / hors de France', languages: 'français, lingala', community: 'Luba', rate: '200' });
assert.doesNotMatch(await html('/nzonzi/marie-oslo'), /class="flag"/);
// Pays du visiteur en tête de la liste « Pays ou région », sans présélection ; ordre habituel si le pays est inconnu ou non ouvert.
const groupsFrom = async country => {
  const request = new Request('https://example.test/');
  if (country) Object.defineProperty(request, 'cf', { value: { country } });
  const list = (await (await worker.fetch(request, env, {})).text()).match(/<select name="region">[\s\S]*?<\/select>/)[0];
  assert.match(list, /^<select name="region"><option value="">Tous<\/option>/);
  assert.doesNotMatch(list, / selected/);
  return [...list.matchAll(/<optgroup label="([^"]+)"/g)].map(m => m[1]);
};
const usual = ['France', 'Belgique', 'Suisse', 'Luxembourg', 'Allemagne', 'Royaume-Uni', 'Autre'];
assert.deepEqual(await groupsFrom('GB'), ['Royaume-Uni', ...usual.filter(c => c !== 'Royaume-Uni')]);
assert.deepEqual(await groupsFrom('BE'), ['Belgique', ...usual.filter(c => c !== 'Belgique')]);
for (const country of [undefined, 'RE', 'US', 'T1']) assert.deepEqual(await groupsFrom(country), usual);
// Les noms de pays de la liste sont traduits avec le reste de la page.
for (const [lang, names] of [['en', ['Germany', 'United Kingdom', 'Other']], ['de', ['Deutschland', 'Vereinigtes Königreich']], ['nl', ['Duitsland', 'Verenigd Koninkrijk']]]) {
  const translated = await html('/', { Cookie: 'mnz_langue=' + lang });
  for (const name of names) assert.match(translated, new RegExp(`<optgroup label="${name}">`));
}
console.log('Drapeaux et pays du visiteur en tête de liste : OK.');
