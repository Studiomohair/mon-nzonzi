// Suivi des inscriptions nzonzi : page ouverte, formulaire commencé, erreurs (sans cookie, une fois par personne et par jour,
// sans IP en base), profil commencé, entonnoir et liste des inscriptions pas terminées dans l'admin.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import worker from '../dist/server/index.js';
import { createTestDb } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const origin = 'https://test.example';
globalThis.fetch = async () => new Response('{}', { status: 201 });
const env = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr' };
const browser = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const pending = [];
const ctx = { waitUntil: p => pending.push(p) };
const send = async (path, { method = 'GET', ip = '203.0.113.7', headers = {}, body } = {}) => {
  const r = await worker.fetch(new Request(origin + path, { method, headers: { 'User-Agent': browser, 'Accept-Language': 'fr-FR,fr;q=0.9', 'CF-Connecting-IP': ip, ...headers }, ...(body ? { body } : {}) }), env, ctx);
  await Promise.all(pending.splice(0)); return r;
};
const track = (etape, opts = {}) => send('/partenaire/suivi', { method: 'POST', ...opts, headers: { Origin: origin, 'Content-Type': 'application/json', ...(opts.headers || {}) }, body: JSON.stringify({ etape }) });
const steps = () => Object.fromEntries(db.prepare('SELECT step, SUM(people) AS n FROM signup_funnel_daily GROUP BY step').all().map(r => [r.step, r.n]));
const admin = async (query = '') => (await worker.fetch(new Request(origin + '/api/admin/inscriptions' + query, { headers: { 'oai-authenticated-user-id': 'a', 'oai-authenticated-user-email': 'admin@example.test' } }), env, ctx)).json();

// La page d'inscription contient le signal « formulaire commencé », qui n'envoie rien de ce qui est tapé.
const signupPage = await (await send('/partenaire/inscription')).text();
assert.match(signupPage, /fetch\('\/partenaire\/suivi', \{ method: 'POST'[^)]*body: '\{"etape":"debut"\}'/);
await send('/partenaire/inscription');                                   // même personne, même jour
await send('/partenaire/inscription/', { ip: '198.51.100.9' });           // autre personne
for (const agent of ['Mozilla/5.0 (compatible; Googlebot/2.1)', 'facebookexternalhit/1.1', 'curl/8.0', '']) await send('/partenaire/inscription', { ip: '192.0.2.1', headers: { 'User-Agent': agent } });
await send('/partenaire/inscription', { ip: '192.0.2.2', headers: { 'Sec-Purpose': 'prefetch' } });
await send('/partenaire/inscription', { ip: '192.0.2.3', headers: { Cookie: 'CF_Authorization=x' } }); // l'admin
assert.deepEqual(steps(), { page: 2 });

// Formulaire commencé : une fois par personne et par jour ; origine, format et étape contrôlés.
assert.equal((await track('debut')).status, 204);
assert.equal((await track('debut')).status, 204);
assert.equal((await track('debut', { headers: { Origin: 'https://evil.example' } })).status, 403);
assert.equal((await send('/partenaire/suivi', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'text/plain' }, body: '{"etape":"debut"}' })).status, 415);
assert.equal((await track('page')).status, 400);
assert.equal((await send('/partenaire/suivi')).status, 405);
assert.equal((await track('debut', { ip: '198.51.100.9' })).status, 204);
assert.equal((await track('profil')).status, 401);
assert.deepEqual(steps(), { page: 2, debut: 2 });

// Envoi refusé (champ manquant) : étape « erreur ». Compte créé : rien de plus dans les étapes anonymes.
const form = data => send('/partenaire/inscription', { method: 'POST', ip: '198.51.100.9', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() });
assert.equal((await form({ prenom: 'Paul', nom: '', email: 'paul@example.test' })).status, 400);
assert.equal((await form({ prenom: 'Paul', nom: 'Nsimba', email: 'paul@example.test', mot_de_passe: 'motdepasse-solide-42', accord: 'oui' })).status, 303);
assert.deepEqual(steps(), { page: 2, debut: 2, erreur: 1 });
// Aucune adresse IP ni navigateur en base.
const dump = JSON.stringify([db.prepare('SELECT * FROM signup_funnel_seen').all(), db.prepare('SELECT * FROM signup_funnel_daily').all()]);
assert.ok(!dump.includes('203.0.113.7') && !dump.includes('198.51.100.9') && !dump.includes('iPhone'));

// Autres comptes : confirmé sans profil, profil commencé, profil envoyé et en ligne, compte de l'équipe (exclu).
const now = new Date().toISOString();
const account = (id, email, verified = true) => db.prepare('INSERT INTO nzonzi_accounts (id, email, name, password_hash, verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, email, 'Nzonzi ' + id, 'x', verified ? now : null, now, now);
account('nz-vide', 'vide@example.test'); account('nz-commence', 'commence@example.test'); account('nz-envoye', 'envoye@example.test'); account('nz-admin', 'admin@example.test');
db.prepare("INSERT INTO nzozi_profiles (user_id, profile_json, updated_at, email, status, published_json, slug) VALUES ('nz-envoye', '{}', ?, 'envoye@example.test', 'approved', '{}', 'envoye')").run(now);
db.prepare("INSERT INTO followup_mails (kind, ref, sent_at) VALUES ('signup-1', 'nz-vide', ?)").run(now);
// Profil commencé : signalé par le formulaire de profil (nzonzi connecté sans profil), une seule fois.
const session = id => { const token = 'tok' + randomUUID().replace(/-/g, ''); db.prepare('INSERT INTO nzonzi_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(createHash('sha256').update(token).digest('hex'), id, now, new Date(Date.now() + 864e5).toISOString()); return 'mnz_nzonzi=' + token; };
const profilePage = await (await send('/partenaire/profil', { headers: { Cookie: session('nz-commence') } })).text();
assert.match(profilePage, /if\(ready&&newProfile&&!startSent\)\{startSent=true;fetch\('\/partenaire\/suivi'/);
assert.equal((await track('profil', { headers: { Cookie: session('nz-commence') } })).status, 204);
assert.equal((await track('profil', { headers: { Cookie: session('nz-envoye') } })).status, 204);
assert.ok(db.prepare("SELECT profile_started_at FROM nzonzi_accounts WHERE id = 'nz-commence'").get().profile_started_at);
assert.equal(db.prepare("SELECT profile_started_at FROM nzonzi_accounts WHERE id = 'nz-envoye'").get().profile_started_at, null);

// Admin : entonnoir et inscriptions pas terminées.
const data = await admin();
assert.equal(data.period, '30');
assert.deepEqual(data.steps, { page: 2, debut: 2, erreur: 1, comptes: 4, confirmes: 3, profilCommence: 2, profilEnvoye: 1, enLigne: 1 });
assert.deepEqual(Object.fromEntries(data.abandons.map(a => [a.email, [a.stage, a.reminders]])), { 'paul@example.test': ['code', 0], 'vide@example.test': ['profil-vide', 1], 'commence@example.test': ['profil-commence', 0] });
assert.equal((await admin('?periode=tout')).steps.comptes, 4);
assert.equal((await admin('?periode=n-importe')).period, '30');
// Réservé à l'admin.
assert.equal((await send('/api/admin/inscriptions')).status, 401);
assert.equal((await worker.fetch(new Request(origin + '/api/admin/inscriptions', { headers: { 'oai-authenticated-user-id': 'b', 'oai-authenticated-user-email': 'nzonzi@example.test' } }), env, ctx)).status, 403);
// Le tableau de bord contient le bloc Inscriptions ; la politique de confidentialité l'explique.
const adminPage = await (await worker.fetch(new Request(origin + '/partenaire/admin', { headers: { 'oai-authenticated-user-id': 'a', 'oai-authenticated-user-email': 'admin@example.test' } }), env, ctx)).text();
assert.match(adminPage, /id="signups-funnel"/);
assert.match(adminPage, /id="list-abandons"/);
assert.match(await (await send('/confidentialite')).text(), /combien de personnes ouvrent la page d’inscription/);
// Le lendemain, les empreintes de la veille sont effacées.
db.prepare("UPDATE signup_funnel_seen SET day = '2000-01-01'").run();
await worker.scheduled({}, env, ctx); await Promise.all(pending.splice(0));
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM signup_funnel_seen').get().n, 0);
console.log('Suivi des inscriptions nzonzi : OK');
