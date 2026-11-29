// Compte famille : inscription, code email, connexion, blocage, mot de passe oublié, espace famille, suppression.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { createTestDb } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const origin = 'https://test.example';
const sent = [];
globalThis.fetch = async (url, init) => {
  assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
  sent.push(JSON.parse(init.body));
  return new Response('{}', { status: 201 });
};
const env = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr' };
const who = id => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.test' });
const api = (path, id, method = 'GET', data) => worker.fetch(new Request(origin + path, { method, headers: { ...who(id), Origin: origin, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
let ip = 0;
const get = (path, cookie = '', e = env) => worker.fetch(new Request(origin + path, { headers: cookie ? { Cookie: cookie } : {} }), e);
const post = (path, data, cookie = '', from = origin) => worker.fetch(new Request(origin + path, { method: 'POST', headers: { Origin: from, 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '198.51.100.' + (++ip % 200), ...(cookie ? { Cookie: cookie } : {}) }, body: new URLSearchParams(data) }), env);
const cookieOf = r => (r.headers.get('Set-Cookie') || '').split(';')[0];
const lastCode = () => sent.at(-1).subject.match(/^(\d{6}) est votre code/)[1];
const age = (seconds) => db.prepare("UPDATE family_codes SET created_at = ?").run(new Date(Date.now() - seconds * 1000).toISOString());

// Un nzonzi publié.
const profile = { firstName: 'Élodie', lastName: 'Nsimba', contactEmail: 'elodie@example.test', city: 'Créteil', region: 'Île-de-France', languages: 'français, lingala', bio: 'Je prépare les échanges entre les familles.', rate: '255' };
assert.equal((await api('/api/profil', 'nzonzi', 'PUT', profile)).status, 200);
const mine = (await (await api('/api/admin/profils', 'admin')).json()).profiles[0];
const { slug } = await (await api('/api/admin/profils', 'admin', 'POST', { userId: 'nzonzi', action: 'approve', updatedAt: mine.updatedAt })).json();
sent.length = 0;

// Sans Brevo : espace famille fermé.
assert.equal((await get('/famille/inscription', '', { DB })).status, 503);
// Sans compte : /famille renvoie vers la connexion, la fiche demande un compte.
let r = await get('/famille');
assert.equal(r.status, 303);
assert.equal(r.headers.get('Location'), '/famille/connexion');
let fiche = await (await get('/nzonzi/' + slug)).text();
assert.match(fiche, /compte famille/);
assert.match(fiche, /Créer mon compte et continuer/);
assert.doesNotMatch(fiche, /name="email"/);
assert.match(fiche, /mnz-demande:elodie-nsimba/);
// Envoi sans compte : redirection vers l'inscription (retour vers la fiche), aucun email.
r = await post('/nzonzi/' + slug, { reference: crypto.randomUUID(), nom: 'X', ville: 'Paris', lieu: 'Pas encore défini', message: 'Bonjour', accord: 'oui' });
assert.equal(r.status, 303);
const signupPath = r.headers.get('Location');
assert.equal(signupPath, '/famille/inscription?suite=%2Fnzonzi%2Felodie-nsimba');
assert.equal(sent.length, 0);
assert.match(await (await get(signupPath)).text(), /name="suite" value="\/nzonzi\/elodie-nsimba"/);
// Une adresse de retour extérieure est ignorée.
assert.doesNotMatch(await (await get('/famille/inscription?suite=https://pirate.example')).text(), /pirate/);
assert.doesNotMatch(await (await get('/famille/inscription?suite=//pirate.example')).text(), /pirate/);

// Inscription : validations.
const signup = { nom: 'Famille Mbemba', email: 'Famille@Example.test', telephone: '0611223344', mot_de_passe: 'Kinshasa-2027', accord: 'oui', suite: '/nzonzi/' + slug };
assert.equal((await post('/famille/inscription', signup, '', 'https://pirate.example')).status, 403);
assert.match(await (await post('/famille/inscription', { ...signup, mot_de_passe: 'court' })).text(), /au moins 8 caractères/);
assert.match(await (await post('/famille/inscription', { ...signup, mot_de_passe: '12345678' })).text(), /trop facile/);
assert.match(await (await post('/famille/inscription', { ...signup, email: 'pas-un-email' })).text(), /Vérifiez votre adresse email/);
assert.match(await (await post('/famille/inscription', { ...signup, accord: '' })).text(), /Cochez la case/);
assert.equal(sent.length, 0);
r = await post('/famille/inscription', signup);
assert.equal(r.status, 303);
assert.equal(r.headers.get('Location'), '/famille/code?email=famille%40example.test&suite=%2Fnzonzi%2Felodie-nsimba');
assert.equal(sent.length, 1);
assert.deepEqual(sent[0].to, [{ email: 'famille@example.test' }]);
let code = lastCode();
const account = db.prepare('SELECT * FROM family_accounts WHERE email = ?').get('famille@example.test');
assert.equal(account.verified_at, null);
// Mot de passe et code jamais stockés en clair.
assert.match(account.password_hash, /^pbkdf2-sha256\$100000\$/);
assert.doesNotMatch(account.password_hash, /Kinshasa/);
assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM family_codes').all()), new RegExp(code));
// Compte non confirmé : pas de session possible, la connexion renvoie vers le code.
r = await post('/famille/connexion', { email: 'famille@example.test', mot_de_passe: 'Kinshasa-2027' });
assert.equal(r.status, 303);
assert.match(r.headers.get('Location'), /^\/famille\/code\?email=/);
assert.equal(r.headers.get('Set-Cookie'), null);
assert.equal(sent.length, 1);    // code envoyé il y a moins d'une minute : pas de nouvel email

// Code : mauvais code (5 essais au plus), renvoi limité, puis bon code.
const codeForm = { email: 'famille@example.test', suite: '/nzonzi/' + slug };
const wrongCode = code === '000000' ? '111111' : '000000';
assert.match(await (await post('/famille/code', { ...codeForm, code: wrongCode })).text(), /Code incorrect/);
assert.match(await (await post('/famille/code', { ...codeForm, action: 'renvoyer' })).text(), /Patientez une minute/);
age(120);
assert.match(await (await post('/famille/code', { ...codeForm, action: 'renvoyer' })).text(), /Un nouveau code vient de partir/);
assert.equal(sent.length, 2);
assert.match(await (await post('/famille/code', { ...codeForm, code })).text(), /Code incorrect/);   // l'ancien code n'est plus valable
code = lastCode();
const other = code === '000000' ? '111111' : '000000';
for (let i = 0; i < 5; i++) await post('/famille/code', { ...codeForm, code: other });
assert.match(await (await post('/famille/code', { ...codeForm, code })).text(), /Code incorrect/);   // trop d'essais : code bloqué
age(120);
await post('/famille/code', { ...codeForm, action: 'renvoyer' });
code = lastCode();
r = await post('/famille/code', { ...codeForm, code });
assert.equal(r.status, 303);
assert.equal(r.headers.get('Location'), '/nzonzi/elodie-nsimba?compte=1#contact');
assert.match(r.headers.get('Set-Cookie'), /^mnz_famille=[A-Za-z0-9_-]+; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/);
let cookie = cookieOf(r);
assert.notEqual(db.prepare('SELECT verified_at FROM family_accounts WHERE id = ?').get(account.id).verified_at, null);
assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM family_sessions').all()), new RegExp(cookie.split('=')[1]));
// Faux cookie : pas connecté.
assert.equal((await get('/famille', 'mnz_famille=' + 'a'.repeat(43))).status, 303);

// Retour sur la fiche : formulaire prérempli, email du compte, bouton Envoyer.
fiche = await (await get('/nzonzi/' + slug + '?compte=1', cookie)).text();
assert.match(fiche, /Votre compte est prêt/);
assert.match(fiche, /Connecté·e avec <strong>famille@example\.test<\/strong>/);
assert.match(fiche, /value="Famille Mbemba"/);
assert.match(fiche, /value="0611223344"/);
assert.match(fiche, />Envoyer </);
// Demande envoyée avec l'email du compte (un autre email dans le formulaire est ignoré).
sent.length = 0;
const reference = crypto.randomUUID();
r = await post('/nzonzi/' + slug, { reference, nom: 'Famille Mbemba', email: 'autre@example.test', telephone: '0611223344', ville: 'Paris', lieu: 'Pas encore défini', date: '2027-06-12', message: 'Bonjour, nous préparons une dot.', accord: 'oui', site: '' }, cookie);
assert.equal(r.status, 303);
assert.equal(db.prepare('SELECT family_email FROM contact_requests WHERE reference = ?').get(reference).family_email, 'famille@example.test');
assert.deepEqual(sent[1].to, [{ email: 'famille@example.test' }]);
assert.match(sent[1].textContent, /https:\/\/test\.example\/famille/);
assert.match(await (await get('/nzonzi/' + slug + '?envoye=1', cookie)).text(), /localStorage\.removeItem\('mnz-demande:elodie-nsimba'\)/);

// Mon espace famille : la demande, puis la réservation acceptée par le nzonzi.
let space = await (await get('/famille', cookie)).text();
assert.match(space, /Bonjour Famille Mbemba/);
assert.match(space, /Élodie Nsimba/);
assert.match(space, /Envoyée · en attente de lecture/);
assert.match(space, /12 juin 2027/);
const bookingToken = 'tok' + 'x'.repeat(30);
db.prepare("INSERT INTO bookings (id, token, reference, profile_slug, user_id, family_name, family_email, ceremony_date, ceremony_city, amount_cents, deposit_cents, balance_cents, status, created_at) VALUES (?, ?, ?, ?, 'nzonzi', 'Famille Mbemba', 'famille@example.test', '2027-06-12', 'Paris', 30000, 9000, 21000, 'accepted', ?)").run(crypto.randomUUID(), bookingToken, reference, slug, new Date().toISOString());
space = await (await get('/famille', cookie)).text();
assert.match(space, /Acceptée · payez l’acompte pour réserver/);
assert.match(space, new RegExp(`href="/reservation/${bookingToken}">Payer l’acompte · 90,00`));
// Les demandes d'une autre famille ne sont jamais visibles.
db.prepare("INSERT INTO contact_requests (reference, profile_slug, family_name, family_email, ceremony_city, message, ip_hash, status, created_at) VALUES (?, ?, 'Famille Kongo', 'kongo@example.test', 'Lyon', 'Bonjour', 'x', 'sent', ?)").run(crypto.randomUUID(), slug, new Date().toISOString());
assert.doesNotMatch(await (await get('/famille', cookie)).text(), /Kongo|Lyon/);

// Informations, mot de passe.
assert.equal((await post('/famille', { action: 'infos', nom: 'Famille Mbemba-Nkosi', telephone: '' }, cookie, 'https://pirate.example')).status, 403);
r = await post('/famille', { action: 'infos', nom: 'Famille Mbemba-Nkosi', telephone: '' }, cookie);
assert.equal(r.headers.get('Location'), '/famille?ok=infos#infos');
assert.match(await (await get('/famille?ok=infos', cookie)).text(), /Vos informations sont enregistrées/);
assert.match(await (await post('/famille', { action: 'mot_de_passe', actuel: 'mauvais', mot_de_passe: 'Nouveau-2027' }, cookie)).text(), /Mot de passe actuel incorrect/);
// Une seconde session (autre appareil) est fermée au changement de mot de passe.
r = await post('/famille/connexion', { email: 'famille@example.test', mot_de_passe: 'Kinshasa-2027' });
assert.equal(r.headers.get('Location'), '/famille');
const otherDevice = cookieOf(r);
r = await post('/famille', { action: 'mot_de_passe', actuel: 'Kinshasa-2027', mot_de_passe: 'Nouveau-2027' }, cookie);
assert.equal(r.headers.get('Location'), '/famille?ok=mot_de_passe#infos');
assert.equal((await get('/famille', otherDevice)).status, 303);
assert.equal((await get('/famille', cookie)).status, 200);

// Déconnexion.
r = await post('/famille/deconnexion', {}, cookie);
assert.equal(r.headers.get('Location'), '/');
assert.match(r.headers.get('Set-Cookie'), /Max-Age=0/);
assert.equal((await get('/famille', cookie)).status, 303);

// Connexion : mauvais mot de passe, blocage après 5 essais, message identique pour une adresse inconnue.
const login = { email: 'famille@example.test', mot_de_passe: 'Nouveau-2027', suite: '/famille' };
assert.match(await (await post('/famille/connexion', { ...login, email: 'inconnu@example.test' })).text(), /Email ou mot de passe incorrect/);
for (let i = 0; i < 4; i++) assert.match(await (await post('/famille/connexion', { ...login, mot_de_passe: 'faux-mot-de-passe' })).text(), /Email ou mot de passe incorrect/);
r = await post('/famille/connexion', login);
assert.equal(r.status, 303);   // 4 erreurs puis bon mot de passe : connexion OK, compteur remis à zéro
for (let i = 0; i < 5; i++) await post('/famille/connexion', { ...login, mot_de_passe: 'faux-mot-de-passe' });
r = await post('/famille/connexion', login);
assert.equal(r.status, 429);
assert.match(await r.text(), /Trop d’essais/);

// Mot de passe oublié : même réponse pour une adresse inconnue, code, nouveau mot de passe, blocage levé.
sent.length = 0;
r = await post('/famille/mot-de-passe-oublie', { email: 'inconnu@example.test' });
assert.equal(r.status, 303);
assert.equal(sent.length, 0);
r = await post('/famille/mot-de-passe-oublie', { email: 'famille@example.test' });
assert.equal(r.headers.get('Location'), '/famille/nouveau-mot-de-passe?email=famille%40example.test');
assert.equal(sent.length, 1);
code = lastCode();
assert.match(sent[0].textContent, /nouveau mot de passe/);
assert.match(await (await post('/famille/nouveau-mot-de-passe', { email: 'famille@example.test', code: code === '000000' ? '111111' : '000000', mot_de_passe: 'Encore-2027!' })).text(), /Code incorrect/);
r = await post('/famille/nouveau-mot-de-passe', { email: 'famille@example.test', code, mot_de_passe: 'Encore-2027!' });
assert.equal(r.status, 303);
assert.equal(r.headers.get('Location'), '/famille?ok=mot_de_passe');
cookie = cookieOf(r);
assert.equal((await post('/famille/nouveau-mot-de-passe', { email: 'famille@example.test', code, mot_de_passe: 'Encore-2028!' })).status, 400);   // code déjà utilisé
assert.equal((await post('/famille/connexion', { ...login, mot_de_passe: 'Encore-2027!' })).status, 303);

// Adresse déjà inscrite : aucune information sur la page, un email prévient la vraie famille.
sent.length = 0;
const before = db.prepare('SELECT password_hash FROM family_accounts WHERE id = ?').get(account.id).password_hash;
r = await post('/famille/inscription', { ...signup, mot_de_passe: 'Pirate-12345' });
assert.equal(r.status, 303);
assert.match(r.headers.get('Location'), /^\/famille\/code/);
assert.equal(sent.length, 1);
assert.equal(sent[0].subject, 'Vous avez déjà un compte Mon Nzonzi');
assert.equal(db.prepare('SELECT password_hash FROM family_accounts WHERE id = ?').get(account.id).password_hash, before);

// Suppression du compte : mot de passe demandé, puis compte et sessions effacés ; la demande reste (12 mois).
assert.match(await (await post('/famille', { action: 'supprimer', actuel: 'faux' }, cookie)).text(), /Mot de passe actuel incorrect/);
r = await post('/famille', { action: 'supprimer', actuel: 'Encore-2027!' }, cookie);
assert.equal(r.status, 200);
assert.match(await r.text(), /Votre compte est supprimé/);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM family_accounts').get().n, 0);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM family_sessions').get().n, 0);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM contact_requests WHERE reference = ?').get(reference).n, 1);
assert.equal((await get('/famille', cookie)).status, 303);
// Le lien de réservation reçu par email fonctionne toujours, sans compte.
assert.equal((await get('/reservation/' + bookingToken)).status, 200);

// Pages et liens : en-tête, pied de page, confidentialité.
const home = await (await get('/')).text();
assert.match(home, /href="\/famille">Espace famille/);
assert.match(await (await get('/confidentialite')).text(), /mnz_famille/);
assert.equal((await get('/famille/inconnue')).status, 404);
assert.equal((await worker.fetch(new Request(origin + '/famille', { method: 'DELETE' }), env)).status, 405);

console.log('Compte famille : inscription, code email, connexion, blocage, mot de passe oublié, espace famille et suppression : OK.');
