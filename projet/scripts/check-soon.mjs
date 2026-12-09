// Page « Bientôt disponible » : avant le 15/12/2026, l'accueil, les fiches, la FAQ et « À propos » sont fermés
// (503 + Retry-After) ; le reste du site (inscription nzonzi, espace famille, blog, pages légales…) reste ouvert.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { SITE_OPENING, siteClosed } from '../worker/catalog.js';
import { createTestDb } from './d1-test-db.mjs';

const { DB } = createTestDb();
const visit = (url, env = { DB }, init) => worker.fetch(new Request(url, init), env);
const before = Date.parse('2026-12-14T22:59:00Z');
const after = Date.parse(SITE_OPENING);
assert.equal(after, Date.parse('2026-12-14T23:00:00Z'));

// Règle de date et secret SITE_FERME (fonction seule, l'heure est choisie).
const req = url => new Request(url);
assert.equal(siteClosed(req('https://mon-nzonzi.fr/'), {}, before), true);
assert.equal(siteClosed(req('https://www.mon-nzonzi.fr/nzonzi/jean'), {}, before), true);
assert.equal(siteClosed(req('https://mon-nzonzi.fr/'), {}, after), false);
assert.equal(siteClosed(req('https://mon-nzonzi.fr/'), { SITE_FERME: 'oui' }, after), true);
assert.equal(siteClosed(req('https://mon-nzonzi.fr/'), { SITE_FERME: 'non' }, before), false);
assert.equal(siteClosed(req('https://test.example/'), {}, before), false);
for (const path of ['/blog', '/mentions-legales', '/partenaire/inscription', '/famille/connexion', '/partenaire/admin', '/api/profil', '/stripe/webhook', '/robots.txt', '/assets/outfit.woff2'])
  assert.equal(siteClosed(req('https://mon-nzonzi.fr' + path), { SITE_FERME: 'oui' }, before), false, path);

// Site fermé (secret SITE_FERME=oui) : page « Bientôt disponible ».
const closed = { DB, SITE_FERME: 'oui', NZOZI_OPEN_SIGNUP: 'true', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr' };
for (const path of ['/', '/index.html', '/faq', '/a-propos', '/nzonzi/jean-mavungu']) {
  const res = await visit('https://test.example' + path, closed);
  assert.equal(res.status, 503, path);
  assert.ok(Number(res.headers.get('Retry-After')) >= 3600, path);
  assert.equal(res.headers.get('X-Robots-Tag'), 'all');
  const html = await res.text();
  assert.match(html, /Bientôt disponible/);
  assert.match(html, /15 décembre/);
  assert.match(html, /href="\/partenaire\/inscription"/);
  assert.doesNotMatch(html, /href="\/#nzonzi"|href="\/faq"|href="\/a-propos"/);
}
assert.equal(await (await visit('https://test.example/', closed, { method: 'HEAD' })).text(), '');
// Ce qui reste ouvert.
for (const path of ['/blog', '/mentions-legales', '/cgu', '/confidentialite', '/partenaire/inscription', '/partenaire/connexion', '/famille/connexion', '/famille/inscription'])
  assert.equal((await visit('https://test.example' + path, closed)).status, 200, path);
assert.equal((await visit('https://test.example/partenaire', closed, { redirect: 'manual' })).status, 303);
// Compteur de visites (Web Analytics) aussi sur la page fermée.
const beacon = await visit('https://test.example/', { ...closed, CF_WEB_ANALYTICS_TOKEN: '0123456789abcdef0123456789abcdef' });
assert.match(await beacon.text(), /cloudflareinsights/);

// Site ouvert (SITE_FERME=non, ou autre domaine que mon-nzonzi.fr) : accueil normal.
assert.equal((await visit('https://mon-nzonzi.fr/', { DB, SITE_FERME: 'non' })).status, 200);
assert.equal((await visit('https://test.example/')).status, 200);
console.log('Page « Bientôt disponible » : OK');
