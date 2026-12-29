// Version téléphone façon application (worker/mobile.js) : barre de menu selon le rôle, page /menu, messages de la famille.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import real from '../dist/server/index.js';
import { createTestDb, familyCookie } from './d1-test-db.mjs';

// Le vrai code d'essai n'est pas dans le dépôt : copies du site construit, l'une avec un code de test, l'autre ouverte à tous.
const built = readFileSync(new URL('../dist/server/index.js', import.meta.url), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'mnz-mobile-'));
const variant = async (name, from, to) => {
  assert.match(built, from);
  writeFileSync(join(dir, name), built.replace(from, to));
  return (await import(join(dir, name))).default;
};
const TEST_CODE = 'code-de-test';
const trial = await variant('essai.mjs', /const APP_TEST_HASH = '[0-9a-f]{64}'/, `const APP_TEST_HASH = '${createHash('sha256').update(TEST_CODE).digest('hex')}'`);
const open = await variant('ouvert.mjs', /const APP_PUBLIC = (?:true|false)/, 'const APP_PUBLIC = true');
rmSync(dir, { recursive: true });
let worker = open;

const { db, DB } = createTestDb();
const origin = 'https://test.example';
globalThis.fetch = async () => new Response('{}', { status: 201 });
const env = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', PAYMENTS_ENABLED: 'true' };
const who = id => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.test' });
const call = (path, headers = {}, init = {}) => worker.fetch(new Request(origin + path, { ...init, headers: { ...headers, ...init.headers } }), env, { waitUntil() {} });
const html = async (path, headers) => { const r = await call(path, headers); assert.equal(r.status, 200, path); return r.text(); };
const api = (path, id, method, data) => call(path, who(id), { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
// Barre de menu : [libellé, adresse, onglet actif]
const tabs = page => { const bar = /<nav class="tabbar"[^>]*>(.*?)<\/nav>/s.exec(page)?.[1]; return bar && [...bar.matchAll(/<a href="([^"]+)"( aria-current="page")?>.*?<\/span>([^<]+)<\/a>/gs)].map(m => [m[3], m[1], Boolean(m[2])]); };
const active = page => tabs(page).filter(t => t[2]).map(t => t[0]).join();

// Un nzonzi publié et une demande envoyée par la famille Mbemba.
const profile = { firstName: 'Élodie', lastName: 'Nsimba', contactEmail: 'elodie@example.test', city: 'Créteil', region: 'Île-de-France', languages: 'français, lingala, kikongo', bio: 'Je prépare les échanges entre les familles avec patience.', services: 'Dot', rate: '250', experience: '10', travelArea: 'France', phone: '0600000000', community: '' };
assert.equal((await api('/api/profil', 'nzonzi', 'PUT', profile)).status, 200);
const { updated_at: updatedAt } = db.prepare("SELECT updated_at FROM nzozi_profiles WHERE user_id = 'nzonzi'").get();
const { slug } = await (await api('/api/admin/profils', 'admin', 'POST', { userId: 'nzonzi', action: 'approve', updatedAt })).json();
const family = { Cookie: familyCookie(db, 'mbemba@example.test', 'Famille Mbemba') };
const other = { Cookie: familyCookie(db, 'kongo@example.test', 'Famille Kongo') };
const sent = await call('/nzonzi/' + slug, family, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '203.0.113.4' }, body: new URLSearchParams({ reference: crypto.randomUUID(), nom: 'Famille Mbemba', ceremonie: 'dot', pays: 'France', ville: 'Paris', lieu: 'Pas encore défini', message: 'Bonjour <b>Élodie</b>', accord: 'oui', site: '' }) });
assert.equal(sent.status, 303);

// Le nzonzi répond (la conversation est créée à ce moment).
const { reference } = db.prepare('SELECT reference FROM contact_requests').get();
assert.equal((await api('/api/messages', 'nzonzi', 'POST', { reference, body: 'Bonjour <b>à vous</b>' })).status, 200);

// Barre de menu : visiteur et famille.
const home = await html('/');
assert.deepEqual(tabs(home), [['Accueil', '/', true], ['Préparation', '/famille/preparation', false], ['Messages', '/famille/messages', false], ['Profil', '/menu', false]]);
assert.match(home, /<body class="app app-accueil app-visiteur">/);
assert.match(home, /viewport-fit=cover/);
assert.match(home, /<nav class="quick m-only"/); // recherches rapides par langue
assert.match(await html('/', family), /<body class="app app-accueil app-famille">/);
assert.equal(active(await html('/famille/preparation', family)), 'Préparation');
assert.equal(active(await html('/famille', family)), 'Profil');
assert.equal(active(await html('/blog')), '');

// Barre de menu : nzonzi.
const space = await html('/partenaire', who('nzonzi'));
assert.deepEqual(tabs(space).map(t => t.slice(0, 2)), [['Accueil', '/partenaire'], ['Demandes', '/partenaire#demandes'], ['Paiements', '/partenaire#paiements'], ['Profil', '/menu']]);
assert.match(space, /<body class="app app-espace app-nzonzi">/);

// Fiche : « Contacter » remplace la barre de menu ; le formulaire reste complet sans JavaScript.
const fiche = await html('/nzonzi/' + slug, family);
assert.equal(tabs(fiche), undefined);
assert.match(fiche, /class="contact-bar/);
for (const name of ['ceremonie', 'date', 'ville', 'lieu', 'nom', 'message', 'accord']) assert.match(fiche, new RegExp(`name="${name}"`));

// Administration : pas de barre, pas de classe d'application ; le repère ne reste jamais dans une page.
const admin = await html('/partenaire/admin', who('admin'));
assert.equal(tabs(admin), undefined);
for (const page of [home, space, fiche, admin]) assert.doesNotMatch(page, /<!--app-nav-->/);

// /menu : liens selon le compte, sans mise en cache ; un faux cookie ne donne accès à rien.
let menu = await call('/menu');
assert.match(menu.headers.get('Cache-Control'), /no-store/);
menu = await menu.text();
assert.match(menu, /Je suis une famille/);
assert.match(menu, /\/langue\/nl\?retour=\/menu/);
assert.doesNotMatch(menu, /Se déconnecter/);
menu = await html('/menu', family);
assert.match(menu, /<h1>Famille Mbemba<\/h1>/);
assert.match(menu, /action="\/famille\/deconnexion"/);
assert.doesNotMatch(menu, /partenaire\/deconnexion/);
menu = await html('/menu', { Cookie: 'mnz_famille=faux; mnz_nzonzi=faux' });
assert.doesNotMatch(menu, /Se déconnecter|Mbemba|Nsimba/);
assert.equal((await call('/menu', {}, { method: 'POST' })).status, 405);

// Messages de la famille : seulement les siens, texte échappé, connexion demandée.
const guest = await call('/famille/messages');
assert.equal(guest.status, 303);
assert.match(guest.headers.get('Location'), /^\/famille\/connexion\?suite=%2Ffamille%2Fmessages$/);
assert.equal((await call('/famille/messages', { Cookie: 'mnz_famille=faux' })).status, 303);
const { token } = db.prepare('SELECT token FROM conversations').get();
const mine = await html('/famille/messages', family);
assert.equal(active(mine), 'Messages');
assert.ok(mine.includes('/echange/' + token));
assert.match(mine, /Élodie Nsimba/);
assert.ok(mine.includes('Bonjour &lt;b&gt;à vous&lt;/b&gt;'));
const theirs = await html('/famille/messages', other);
assert.ok(!theirs.includes(token));
assert.match(theirs, /Aucun message pour le moment/);
const talk = await html('/echange/' + token, family);
assert.match(talk, /<body class="app app-echange app-famille">/);
assert.equal(tabs(talk), undefined);

// Photos d'illustration de l'accueil : servies par le site, utilisées dans les styles du téléphone.
for (const name of ['couple-gateau', 'couple-promenade', 'homme-ordinateur']) {
  assert.ok(home.includes(`url(/assets/photo-${name}.webp)`));
  const photo = await call(`/assets/photo-${name}.webp`);
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('Content-Type'), 'image/webp');
}
// Traduit comme le reste du site.
for (const [language, expected] of [['en', ['Home', 'Preparation', 'Messages', 'Profile']], ['de', ['Start', 'Vorbereitung', 'Nachrichten', 'Profil']]]) assert.deepEqual(tabs(await html('/menu', { Cookie: 'mnz_langue=' + language })).map(t => t[0]), expected);

// ——— Essai privé : sans le lien, le site habituel ; avec le lien, la version téléphone ———
const closed = /const APP_PUBLIC = false/.test(built);
for (const site of closed ? [real, trial] : [trial]) {
  worker = site;
  for (const cookie of ['', 'mnz_essai=faux', 'mnz_essai=' + 'a'.repeat(300)]) {
    const page = await html('/', cookie ? { Cookie: cookie } : {});
    assert.ok(page.includes('<body>') && !page.includes('<!--app-nav-->'));
    assert.doesNotMatch(page, /class="tabbar|assets\/photo-|viewport-fit|\/essai\//);
  }
  assert.equal((await call('/menu')).status, 404);
  assert.equal((await call('/essai/faux')).status, 404);
  assert.equal((await call('/famille/messages', family)).headers.get('Location'), '/famille');
  const photo = await call('/assets/photo-homme-ordinateur.webp');
  assert.equal(photo.status, 404);
  assert.match(photo.headers.get('Cache-Control'), /no-store/);
}
worker = trial;
const enter = await call('/essai/' + TEST_CODE);
assert.equal(enter.status, 303);
assert.equal(enter.headers.get('Location'), '/');
assert.match(enter.headers.get('Set-Cookie'), /^mnz_essai=code-de-test; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
const trialCookie = { Cookie: 'mnz_essai=' + TEST_CODE };
assert.match(await html('/', trialCookie), /<body class="app app-accueil app-visiteur">/);
assert.match(await html('/menu', trialCookie), /href="\/essai\/fin"/);
assert.equal((await call('/assets/photo-homme-ordinateur.webp', trialCookie)).status, 200);
assert.equal((await call('/famille/messages', trialCookie)).status, 303); // l'essai ne remplace pas la connexion
const leave = await call('/essai/fin', trialCookie);
assert.match(leave.headers.get('Set-Cookie'), /^mnz_essai=; Max-Age=0;/);

console.log('Version téléphone : barre de menu, profil, messages et fiche vérifiés.');
