// Visites des fiches nzonzi : comptage sans cookie (1 par personne et par jour), robots et nzonzi lui-même exclus,
// aucune adresse IP en base, empreintes effacées le lendemain, affichage dans l'espace nzonzi.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import worker, { parisDay, profileVisits, recordProfileView } from '../worker/index.js';
import { createTestDb } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const env = { DB, NZOZI_OPEN_SIGNUP: 'true' };
const data = { firstName: 'Jean', lastName: 'Mavungu', contactEmail: 'jean@example.test', city: 'Lyon', region: 'Auvergne-Rhône-Alpes', languages: 'Lingala', bio: 'Bio', rate: '255', services: '', conditions: '' };
db.prepare("INSERT INTO nzozi_profiles (user_id, profile_json, updated_at, email, status, published_json, slug, reviewed_at) VALUES ('u1', ?, '2026-11-20', 'jean@example.test', 'approved', ?, 'jean-mavungu', '2026-11-20')").run(JSON.stringify(data), JSON.stringify(data));
const now = new Date().toISOString();
db.prepare("INSERT INTO nzonzi_accounts (id, email, name, password_hash, verified_at, created_at, updated_at) VALUES ('u1', 'jean@example.test', 'Jean', 'x', ?, ?, ?)").run(now, now, now);
const token = 'tok' + randomUUID().replace(/-/g, '');
db.prepare('INSERT INTO nzonzi_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(createHash('sha256').update(token).digest('hex'), 'u1', now, new Date(Date.now() + 864e5).toISOString());

const browser = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const pending = [];
const ctx = { waitUntil: p => pending.push(p) };
const visit = async (path, headers = {}) => { const r = await worker.fetch(new Request('https://example.test' + path, { headers: { 'User-Agent': browser, 'CF-Connecting-IP': '203.0.113.7', ...headers } }), env, ctx); await Promise.all(pending.splice(0)); return r; };
const count = () => db.prepare("SELECT COALESCE(SUM(visits), 0) AS n FROM profile_views WHERE profile_slug = 'jean-mavungu'").get().n;

assert.equal((await visit('/nzonzi/jean-mavungu')).status, 200);
assert.equal(count(), 1);
await visit('/nzonzi/jean-mavungu');                                        // même personne, même jour
await visit('/nzonzi/jean-mavungu?region=Bretagne');
assert.equal(count(), 1);
await visit('/nzonzi/jean-mavungu', { 'CF-Connecting-IP': '198.51.100.9' }); // autre personne
assert.equal(count(), 2);
for (const agent of ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'facebookexternalhit/1.1', 'WhatsApp/2.23', 'curl/8.0', '', 'Mozilla/5.0 HeadlessChrome/120']) await visit('/nzonzi/jean-mavungu', { 'User-Agent': agent, 'CF-Connecting-IP': '192.0.2.' + Math.floor(Math.random() * 250) });
await visit('/nzonzi/jean-mavungu', { 'Sec-Purpose': 'prefetch', 'CF-Connecting-IP': '192.0.2.250' });
await visit('/nzonzi/jean-mavungu?envoye=1', { 'CF-Connecting-IP': '192.0.2.251' });
await visit('/nzonzi/jean-mavungu', { Cookie: 'mnz_nzonzi=' + token, 'CF-Connecting-IP': '192.0.2.252' }); // le nzonzi lui-même
await visit('/nzonzi/inconnu', { 'CF-Connecting-IP': '192.0.2.253' });
assert.equal((await worker.fetch(new Request('https://example.test/nzonzi/jean-mavungu', { method: 'HEAD', headers: { 'User-Agent': browser, 'CF-Connecting-IP': '192.0.2.254' } }), env, ctx)).status, 200);
await Promise.all(pending.splice(0));
assert.equal(count(), 2);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profile_views').get().n, 1);

// Aucune adresse IP ni navigateur en base ; un seul sel, celui du jour.
const dump = JSON.stringify([db.prepare('SELECT * FROM profile_view_seen').all(), db.prepare('SELECT * FROM profile_views').all()]);
assert.ok(!dump.includes('203.0.113.7') && !dump.includes('198.51.100.9') && !dump.includes('iPhone'));
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profile_view_salts').get().n, 1);

// Le lendemain : nouveau sel, anciennes empreintes et ancien sel effacés, la même personne compte à nouveau.
const tomorrow = Date.now() + 864e5;
const request = new Request('https://example.test/nzonzi/jean-mavungu', { headers: { 'User-Agent': browser, 'CF-Connecting-IP': '203.0.113.7' } });
assert.equal(await recordProfileView(request, env, 'jean-mavungu', tomorrow), true);
assert.deepEqual(db.prepare('SELECT DISTINCT day FROM profile_view_seen').all().map(r => r.day), [parisDay(tomorrow)]);
assert.deepEqual(db.prepare('SELECT day FROM profile_view_salts').all().map(r => r.day), [parisDay(tomorrow)]);
assert.equal(count(), 3);

// Chiffres de l'espace nzonzi.
db.prepare("INSERT INTO profile_views (profile_slug, day, visits) VALUES ('jean-mavungu', ?, 5), ('jean-mavungu', ?, 40)").run(new Date(Date.parse(parisDay() + 'T00:00:00Z') - 10 * 864e5).toISOString().slice(0, 10), '2025-01-01');
const stats = await profileVisits(env, 'jean-mavungu');
assert.equal(stats.days.length, 30);
assert.equal(stats.days.at(-1).day, parisDay());
assert.deepEqual([stats.today, stats.week, stats.month, stats.total], [2, 2, 7, 48]);

const dash = await (await worker.fetch(new Request('https://example.test/partenaire', { headers: { Cookie: 'mnz_nzonzi=' + token } }), env, ctx)).text();
assert.match(dash, /Visites de ma fiche/);
assert.match(dash, /<span class="big">7<\/span> visites/);
assert.match(dash, /<strong>48<\/strong><span>depuis la mise en ligne/);
assert.equal((dash.match(/class="bar/g) || []).length, 30);
// Filtre par mois : liste des mois avec des visites (+ mois en cours), détail jour par jour du mois choisi.
assert.match(dash, /<select name="visites"[^>]*><option value="" selected>30 derniers jours<\/option>/);
assert.match(dash, /<option value="2025-01">Janvier 2025<\/option>/);
const january = await profileVisits(env, 'jean-mavungu', Date.now(), '2025-01');
assert.deepEqual([january.period, january.days.length, january.periodTotal, january.days[0].day, january.total], ['2025-01', 31, 40, '2025-01-01', 48]);
const current = await profileVisits(env, 'jean-mavungu', Date.now(), parisDay().slice(0, 7));
assert.equal(current.days.at(-1).day, parisDay());
assert.equal(current.days.length, Number(parisDay().slice(8)));
for (const bad of ['2024-02', '2099-01', 'abc', '2025-13']) assert.equal((await profileVisits(env, 'jean-mavungu', Date.now(), bad)).period, '');
const monthPage = await (await worker.fetch(new Request('https://example.test/partenaire?visites=2025-01', { headers: { Cookie: 'mnz_nzonzi=' + token } }), env, ctx)).text();
assert.match(monthPage, /<span class="big">40<\/span> visites <span class="muted">en janvier 2025/);
assert.match(monthPage, /<option value="2025-01" selected>/);
assert.equal((monthPage.match(/class="bar/g) || []).length, 31);
// Fiche pas encore publiée : message d'attente, pas de chiffres.
db.prepare("UPDATE nzozi_profiles SET published_json = NULL, status = 'pending' WHERE user_id = 'u1'").run();
const waiting = await (await worker.fetch(new Request('https://example.test/partenaire', { headers: { Cookie: 'mnz_nzonzi=' + token } }), env, ctx)).text();
assert.match(waiting, /Dès que votre fiche sera en ligne/);
assert.ok(!waiting.includes('class="bar'));
console.log('Visites des fiches : 1 par personne et par jour, robots, préchargements et nzonzi exclus, aucune IP en base, effacement le lendemain, affichage dans l’espace nzonzi : OK.');
