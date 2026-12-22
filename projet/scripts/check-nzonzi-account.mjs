// Compte nzonzi : inscription, code email, connexion par mot de passe, blocage, mot de passe oublié, déconnexion,
// reprise des nzonzi inscrits avec l'ancienne connexion Cloudflare Access.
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
let ip = 0;
const get = (path, cookie = '', e = env) => worker.fetch(new Request(origin + path, { headers: cookie ? { Cookie: cookie } : {} }), e);
const post = (path, data, cookie = '', from = origin, e = env) => worker.fetch(new Request(origin + path, { method: 'POST', headers: { Origin: from, 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '203.0.113.' + (++ip % 200), ...(cookie ? { Cookie: cookie } : {}) }, body: new URLSearchParams(data) }), e);
const api = (path, cookie, method = 'GET', data) => worker.fetch(new Request(origin + path, { method, headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
const cookieOf = r => (r.headers.get('Set-Cookie') || '').split(';')[0];
const lastCode = () => sent.at(-1).subject.match(/^(\d{6}) est votre code/)[1];
const age = seconds => db.prepare('UPDATE nzonzi_codes SET created_at = ?').run(new Date(Date.now() - seconds * 1000).toISOString());

// Menu « Se connecter » sur les pages publiques : espace famille et espace nzonzi.
{
  const home = await (await get('/')).text();
  assert.match(home, /<details class="nav-login"><summary class="btn">[\s\S]*Se connecter<\/summary>/);
  assert.match(home, /href="\/famille\/connexion"><strong>Espace famille/);
  assert.match(home, /href="\/partenaire\/connexion"><strong>Espace nzonzi/);
  assert.match(home, /class="btn secondary nav-partner" href="\/partenaire\/inscription"/);
}
// Sans Brevo : inscriptions fermées.
assert.equal((await get('/partenaire/inscription', '', { DB })).status, 503);
// Sans compte : l'espace renvoie vers la connexion, « Créer mon profil » vers l'inscription.
let r = await get('/partenaire');
assert.equal(r.status, 303);
assert.equal(r.headers.get('Location'), '/partenaire/connexion');
r = await get('/partenaire/profil');
assert.equal(r.headers.get('Location'), '/partenaire/inscription?suite=%2Fpartenaire%2Fprofil');
assert.equal((await get('/api/profil')).status, 401);
// Pages à la charte : en-tête, pied de page, police Outfit, noindex.
let html = await (await get('/partenaire/inscription?suite=/partenaire/profil')).text();
assert.match(html, /Rejoignez <strong>Mon Nzonzi<\/strong>/);
assert.match(html, /class="brand-logo"/);
assert.match(html, /name="suite" value="\/partenaire\/profil"/);
assert.match(html, /name="prenom"/);
assert.match(html, /autocomplete="new-password"/);
assert.doesNotMatch(await (await get('/partenaire/inscription?suite=https://pirate.example')).text(), /pirate/);
assert.equal((await get('/partenaire/connexion')).headers.get('X-Robots-Tag'), 'noindex, nofollow');
// Inscription : seule page de l’espace ouverte à Google, toujours avec la même adresse canonique.
assert.equal((await get('/partenaire/inscription')).headers.get('X-Robots-Tag'), 'all');
assert.match(html, /<meta name="robots" content="index,follow">/);
assert.match(html, /<link rel="canonical" href="https:\/\/mon-nzonzi\.fr\/partenaire\/inscription">/);
assert.match(await (await get('/partenaire/connexion')).text(), /<meta name="robots" content="noindex,nofollow">/);
assert.match(await (await get('/partenaire/connexion')).text(), /Vous aviez déjà un espace nzonzi/);

// Inscription : validations.
const signup = { prenom: 'Élodie', nom: 'Nsimba', email: 'Elodie@Example.test', mot_de_passe: 'Matadi-2027', accord: 'oui', suite: '/partenaire/profil' };
assert.equal((await post('/partenaire/inscription', signup, '', 'https://pirate.example')).status, 403);
assert.match(await (await post('/partenaire/inscription', { ...signup, mot_de_passe: 'court' })).text(), /au moins 8 caractères/);
assert.match(await (await post('/partenaire/inscription', { ...signup, mot_de_passe: 'motdepasse' })).text(), /trop facile/);
assert.match(await (await post('/partenaire/inscription', { ...signup, prenom: '' })).text(), /prénom et votre nom/);
assert.match(await (await post('/partenaire/inscription', { ...signup, accord: '' })).text(), /Cochez la case/);
// Inscription fermée (sans NZOZI_OPEN_SIGNUP) : seule la liste NZOZI_ALLOWED_EMAILS peut s'inscrire.
const closed = { ...env, NZOZI_OPEN_SIGNUP: '', NZOZI_ALLOWED_EMAILS: 'invite@example.test' };
assert.match(await (await post('/partenaire/inscription', signup, '', origin, closed)).text(), /pas encore ouvertes/);
assert.equal(sent.length, 0);

// Inscription valide : code envoyé, compte inutilisable avant le code.
r = await post('/partenaire/inscription', signup);
assert.equal(r.status, 303);
assert.equal(r.headers.get('Location'), '/partenaire/code?email=elodie%40example.test&suite=%2Fpartenaire%2Fprofil');
assert.equal(sent.length, 1);
assert.deepEqual(sent[0].to, [{ email: 'elodie@example.test' }]);
assert.match(sent[0].htmlContent, /activer votre espace nzonzi/);
const account = db.prepare('SELECT * FROM nzonzi_accounts').get();
assert.match(account.password_hash, /^pbkdf2-sha256\$100000\$/);
assert.ok(!account.password_hash.includes('Matadi'));
assert.equal(account.verified_at, null);
assert.equal(account.name, 'Élodie Nsimba');
assert.match(account.id, /^nz-/);
assert.ok(db.prepare('SELECT code_hash FROM nzonzi_codes').get().code_hash.length === 64);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM family_codes').get().n, 0, 'codes nzonzi séparés des codes famille');
r = await post('/partenaire/connexion', { email: 'elodie@example.test', mot_de_passe: 'Matadi-2027' });
assert.equal(r.status, 303);
assert.match(r.headers.get('Location'), /^\/partenaire\/code\?email=/);
assert.equal(cookieOf(r), '', 'pas de session avant le code');
// Renvoi limité à un par minute.
assert.match(await (await post('/partenaire/code', { email: 'elodie@example.test', action: 'renvoyer' })).text(), /Patientez une minute/);
age(120);
assert.match(await (await post('/partenaire/code', { email: 'elodie@example.test', action: 'renvoyer' })).text(), /Un nouveau code vient de partir/);
let code = lastCode();
assert.equal((await post('/partenaire/code', { email: 'elodie@example.test', code: code === '000000' ? '111111' : '000000' })).status, 400);
r = await post('/partenaire/code', { email: 'elodie@example.test', code, suite: '/partenaire/profil' });
assert.equal(r.status, 303);
assert.equal(r.headers.get('Location'), '/partenaire/profil');
let cookie = cookieOf(r);
// Nouveau nzonzi : email de bienvenue (N1) avec le lien vers son profil.
assert.equal(sent.at(-1).subject, 'Bienvenue dans la famille Mon Nzonzi, Élodie !');
assert.deepEqual(sent.at(-1).to, [{ email: 'elodie@example.test' }]);
assert.match(sent.at(-1).htmlContent, /quelle joie de vous compter parmi nous[\s\S]*sous 48 h[\s\S]*\/partenaire\/profil/);
assert.match(sent.at(-1).textContent, /L’équipe Mon Nzonzi$/);
assert.match(r.headers.get('Set-Cookie'), /^mnz_nzonzi=[A-Za-z0-9_-]{40,}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/);
assert.equal((await post('/partenaire/code', { email: 'elodie@example.test', code })).status, 400, 'code à usage unique');
assert.ok(!db.prepare('SELECT token_hash FROM nzonzi_sessions').get().token_hash.includes(cookie.split('=')[1]));

// Connecté : espace nzonzi, profil, API, déconnexion dans l'en-tête et page « Mon compte ».
html = await (await get('/partenaire', cookie)).text();
assert.match(html, /action="\/partenaire\/deconnexion"/);
assert.doesNotMatch(html, /cdn-cgi\/access\/logout/);
html = await (await get('/partenaire/profil', cookie)).text();
assert.match(html, /id="profile-form"/);
assert.match(html, /Vous vous connectez avec <strong>elodie@example\.test<\/strong>/);
assert.equal((await get('/partenaire/connexion', cookie)).headers.get('Location'), '/partenaire');
const profile = { firstName: 'Élodie', lastName: 'Nsimba', contactEmail: 'elodie@example.test', city: 'Créteil', region: 'Île-de-France', languages: 'français, lingala', bio: 'Je prépare les échanges entre les familles.', rate: '255' };
assert.equal((await api('/api/profil', cookie, 'PUT', profile)).status, 200);
const saved = db.prepare('SELECT user_id, email, status FROM nzozi_profiles').get();
assert.deepEqual({ ...saved }, { user_id: account.id, email: 'elodie@example.test', status: 'pending' });
// Une session inventée ou celle d'une famille ne donne pas accès.
assert.equal((await get('/partenaire', 'mnz_nzonzi=' + 'A'.repeat(43))).status, 303);
assert.equal((await api('/api/profil', 'mnz_famille=' + cookie.split('=')[1])).status, 401);
// L'admin n'est pas accessible avec un compte nzonzi (Cloudflare Access + NZOZI_ADMIN_EMAILS).
assert.equal((await get('/partenaire/admin', cookie)).status, 401);
assert.equal((await api('/api/admin/profils', cookie)).status, 401);

// Déconnexion (POST seulement, même origine).
assert.equal((await get('/partenaire/deconnexion', cookie)).headers.get('Location'), '/partenaire');
assert.equal((await post('/partenaire/deconnexion', {}, cookie, 'https://pirate.example')).status, 403);
r = await post('/partenaire/deconnexion', {}, cookie);
assert.equal(r.headers.get('Location'), '/partenaire/connexion?ok=deconnexion');
assert.match(r.headers.get('Set-Cookie'), /Max-Age=0/);
assert.equal((await get('/partenaire', cookie)).status, 303);
assert.match(await (await get('/partenaire/connexion?ok=deconnexion')).text(), /Vous êtes déconnecté/);

// Connexion : mauvais mot de passe, adresse inconnue (même message), puis blocage après 5 essais.
assert.match(await (await post('/partenaire/connexion', { email: 'elodie@example.test', mot_de_passe: 'mauvais-mdp' })).text(), /Email ou mot de passe incorrect/);
assert.match(await (await post('/partenaire/connexion', { email: 'inconnu@example.test', mot_de_passe: 'mauvais-mdp' })).text(), /Email ou mot de passe incorrect/);
r = await post('/partenaire/connexion', { email: 'ELODIE@example.test', mot_de_passe: 'Matadi-2027', suite: '/partenaire/profil' });
assert.equal(r.headers.get('Location'), '/partenaire/profil');
cookie = cookieOf(r);
for (let i = 0; i < 5; i++) await post('/partenaire/connexion', { email: 'elodie@example.test', mot_de_passe: 'mauvais-' + i });
r = await post('/partenaire/connexion', { email: 'elodie@example.test', mot_de_passe: 'Matadi-2027' });
assert.equal(r.status, 429);
assert.match(await r.text(), /Trop d’essais/);

// Mot de passe oublié : même réponse avec ou sans compte, code, nouvelle session, anciennes sessions fermées.
sent.length = 0;
r = await post('/partenaire/mot-de-passe-oublie', { email: 'personne@example.test' });
assert.equal(r.headers.get('Location'), '/partenaire/nouveau-mot-de-passe?email=personne%40example.test');
assert.equal(sent.length, 0);
r = await post('/partenaire/mot-de-passe-oublie', { email: 'elodie@example.test' });
assert.equal(r.headers.get('Location'), '/partenaire/nouveau-mot-de-passe?email=elodie%40example.test');
assert.equal(sent.length, 1);
assert.match(sent[0].htmlContent, /nouveau mot de passe pour votre espace nzonzi/);
code = lastCode();
assert.match(await (await get('/partenaire/nouveau-mot-de-passe?email=elodie%40example.test')).text(), /Si un compte nzonzi existe/);
assert.match(await (await post('/partenaire/nouveau-mot-de-passe', { email: 'elodie@example.test', code, mot_de_passe: '12345678' })).text(), /trop facile/);
r = await post('/partenaire/nouveau-mot-de-passe', { email: 'elodie@example.test', code, mot_de_passe: 'Boma-Nouveau-1' });
assert.equal(r.headers.get('Location'), '/partenaire');
assert.equal((await get('/partenaire', cookie)).status, 303, 'ancienne session fermée');
cookie = cookieOf(r);
assert.equal((await get('/partenaire', cookie)).status, 200);
assert.equal((await post('/partenaire/connexion', { email: 'elodie@example.test', mot_de_passe: 'Boma-Nouveau-1' })).status, 303, 'blocage levé');

// Adresse déjà inscrite : la page ne le dit pas, le titulaire est prévenu par email.
sent.length = 0;
r = await post('/partenaire/inscription', { ...signup, mot_de_passe: 'Autre-Mot-2027' });
assert.equal(r.status, 303);
assert.match(sent[0].subject, /déjà un compte nzonzi/);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM nzonzi_accounts').get().n, 1);

// Reprise d'un nzonzi inscrit avec l'ancienne connexion (Cloudflare Access) : même email, même user_id, profil retrouvé.
const legacyId = 'access-sub-1234';
const now = new Date().toISOString();
db.prepare("INSERT INTO nzozi_profiles (user_id, profile_json, updated_at, email, status, published_json, slug) VALUES (?, ?, ?, ?, 'approved', ?, 'jean-mavungu')")
  .run(legacyId, JSON.stringify({ ...profile, firstName: 'Jean', lastName: 'Mavungu', contactEmail: 'jean@example.test' }), now, 'jean@example.test', JSON.stringify({ ...profile, firstName: 'Jean' }));
// Mot de passe oublié avant d'avoir créé son compte : un email l'invite à créer son mot de passe.
sent.length = 0;
await post('/partenaire/mot-de-passe-oublie', { email: 'jean@example.test' });
assert.equal(sent.length, 1);
assert.match(sent[0].subject, /Créez votre mot de passe/);
assert.match(sent[0].textContent, /\/partenaire\/inscription\?email=jean%40example\.test/);
assert.match(await (await get('/partenaire/inscription?email=jean%40example.test')).text(), /value="jean@example\.test"/);
sent.length = 0;
await post('/partenaire/inscription', { prenom: 'Jean', nom: 'Mavungu', email: 'jean@example.test', mot_de_passe: 'Kinshasa-2027', accord: 'oui' });
assert.equal(db.prepare('SELECT id FROM nzonzi_accounts WHERE email = ?').get('jean@example.test').id, legacyId);
r = await post('/partenaire/code', { email: 'jean@example.test', code: lastCode() });
assert.equal(r.headers.get('Location'), '/partenaire');
const jean = cookieOf(r);
const mine = await (await api('/api/profil', jean)).json();
assert.equal(mine.profile.firstName, 'Jean');
assert.equal(mine.slug, 'jean-mavungu');
// Le profil d'Élodie reste isolé.
assert.equal((await (await api('/api/profil', cookie)).json()).profile.firstName, 'Élodie');

// Un compte non confirmé ne prend pas l'identifiant d'un ancien profil déjà repris.
await post('/partenaire/inscription', { prenom: 'X', nom: 'Y', email: 'JEAN@example.test', mot_de_passe: 'Kinshasa-2027', accord: 'oui' });
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM nzonzi_accounts').get().n, 2);

console.log('Compte nzonzi : inscription à la charte, code email, connexion, blocage, mot de passe oublié, déconnexion, reprise des anciens comptes, isolation et admin séparé : OK.');
