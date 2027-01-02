// Visites des fiches nzonzi : comptage sans cookie (1 par personne et par jour), robots et nzonzi lui-même exclus,
// aucune adresse IP en base, empreintes effacées le lendemain, affichage dans l'espace nzonzi.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import worker, { parisDay, profileVisits, recordProfileView, robotReason, siteLiveVisits, siteActionOf, visitCountry, visitSource } from '../worker/index.js';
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
const visit = async (path, headers = {}) => { const r = await worker.fetch(new Request('https://example.test' + path, { headers: { 'User-Agent': browser, 'Accept-Language': 'fr-FR,fr;q=0.9', 'CF-Connecting-IP': '203.0.113.7', ...headers } }), env, ctx); await Promise.all(pending.splice(0)); return r; };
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
assert.equal((await worker.fetch(new Request('https://example.test/nzonzi/jean-mavungu', { method: 'HEAD', headers: { 'User-Agent': browser, 'Accept-Language': 'fr-FR,fr;q=0.9', 'CF-Connecting-IP': '192.0.2.254' } }), env, ctx)).status, 200);
await Promise.all(pending.splice(0));
assert.equal(count(), 2);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profile_views').get().n, 1);

// Pays : une ligne par fiche, jour et pays (code Cloudflare, « XX » s'il est inconnu).
{
 const from = (country, ip) => Object.defineProperty(new Request('https://example.test/nzonzi/jean-mavungu', { headers: { 'User-Agent': browser, 'Accept-Language': 'fr-FR,fr;q=0.9', 'CF-Connecting-IP': ip } }), 'cf', { value: { country } });
 const later = Date.now() - 864e5 * 40;
 for (const [country, ip] of [['BE', '1.1.1.1'], ['BE', '1.1.1.2'], ['BE', '1.1.1.2'], ['FR', '1.1.1.3']]) await recordProfileView(from(country, ip), env, 'jean-mavungu', later);
 assert.deepEqual(db.prepare('SELECT country, visits FROM profile_view_countries WHERE day = ? ORDER BY country').all(parisDay(later)).map(r => [r.country, r.visits]), [['BE', 2], ['FR', 1]]);
 assert.deepEqual(db.prepare('SELECT country, visits FROM profile_view_countries WHERE day = ?').all(parisDay()).map(r => [r.country, r.visits]), [['XX', 2]]);
 for (const table of ['profile_views', 'profile_view_countries', 'profile_view_salts', 'profile_view_seen']) db.prepare(`DELETE FROM ${table} WHERE day = ?`).run(parisDay(later));
}

// Aucune adresse IP ni navigateur en base ; un seul sel, celui du jour.
const dump = JSON.stringify([db.prepare('SELECT * FROM profile_view_seen').all(), db.prepare('SELECT * FROM profile_views').all()]);
assert.ok(!dump.includes('203.0.113.7') && !dump.includes('198.51.100.9') && !dump.includes('iPhone'));
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profile_view_salts').get().n, 1);

// Le lendemain : nouveau sel, anciennes empreintes et ancien sel effacés, la même personne compte à nouveau.
const tomorrow = Date.now() + 864e5;
const request = new Request('https://example.test/nzonzi/jean-mavungu', { headers: { 'User-Agent': browser, 'Accept-Language': 'fr-FR,fr;q=0.9', 'CF-Connecting-IP': '203.0.113.7' } });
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

// Compteur du site en temps réel : pages publiques, 1 visiteur par personne et par jour, pages vues, présents sur 5 minutes.
db.exec('DELETE FROM site_presence; DELETE FROM site_visits_daily;');
const siteNow = () => siteLiveVisits(env);
await visit('/blog', { 'CF-Connecting-IP': '203.0.113.50' });
await visit('/faq', { 'CF-Connecting-IP': '203.0.113.50' });
await visit('/blog', { 'CF-Connecting-IP': '203.0.113.51' });
let live = await siteNow();
assert.equal(live.active, 2); assert.deepEqual(live.today, { date: parisDay(), visitors: 2, views: 3 });
assert.deepEqual(live.activePages, [{ path: '/blog', visitors: 1 }, { path: '/faq', visitors: 1 }]);
for (const [path, headers] of [['/partenaire', {}], ['/api/annuaire', {}], ['/assets/favicon.png', {}], ['/blog', { 'User-Agent': 'Googlebot/2.1' }], ['/blog', { 'Sec-Purpose': 'prefetch' }], ['/blog', { Cookie: 'CF_Authorization=abc' }], ['/nexiste-pas', {}]]) await visit(path, { 'CF-Connecting-IP': '198.51.100.77', ...headers });
live = await siteNow();
assert.deepEqual([live.active, live.today.visitors, live.today.views], [2, 2, 3]);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM site_presence WHERE hash LIKE '%203.0.113%' OR path LIKE '%203.0.113%'").get().n, 0);
// Plus de 5 minutes sans page ouverte : plus « sur le site », toujours compté aujourd'hui.
db.prepare('UPDATE site_presence SET last_at = last_at - 6 * 60000').run();
live = await siteNow();
assert.deepEqual([live.active, live.today.visitors], [0, 2]);
// Le lendemain : présences effacées, totaux du jour gardés.
db.prepare("UPDATE site_presence SET day = '2000-01-01'").run();
db.prepare('DELETE FROM profile_view_salts').run();
await visit('/', { 'CF-Connecting-IP': '203.0.113.52' });
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM site_presence WHERE day = '2000-01-01'").get().n, 0);
// API admin : compteur du site, même sans Cloudflare ; ?direct=1 ne renvoie que le compteur.
const admin = { 'oai-authenticated-user-id': 'admin', 'oai-authenticated-user-email': 'admin@example.test' };
const adminEnv = { ...env, NZOZI_ADMIN_EMAILS: 'admin@example.test' };
const api = await (await worker.fetch(new Request('https://example.test/api/admin/visites', { headers: admin }), adminEnv, ctx)).json();
assert.equal(api.configured, false); assert.equal(api.site.active, 1);
const direct = await (await worker.fetch(new Request('https://example.test/api/admin/visites?direct=1', { headers: admin }), adminEnv, ctx)).json();
assert.deepEqual(Object.keys(direct), ['site']);
assert.equal((await worker.fetch(new Request('https://example.test/api/admin/visites?direct=1'), adminEnv, ctx)).status, 401);

// Provenance des visiteurs (compteur du site) : regroupée par réseau, comptée une fois par visiteur et par jour.
const src = (path, referer) => visitSource(new Request('https://mon-nzonzi.fr' + path, { headers: referer ? { Referer: referer } : {} }));
assert.equal(src('/', 'https://l.instagram.com/'), 'Instagram');
assert.equal(src('/', 'https://www.google.fr/'), 'Google');
assert.equal(src('/', 'https://lm.facebook.com/l.php'), 'Facebook');
assert.equal(src('/?utm_source=ig', ''), 'Instagram');
assert.equal(src('/?utm_source=TikTok', 'https://l.instagram.com/'), 'TikTok');
assert.equal(src('/blog', 'https://mon-nzonzi.fr/'), 'Accès direct');
assert.equal(src('/', ''), 'Accès direct');
assert.equal(src('/', 'https://www.exemple-blog.com/article'), 'exemple-blog.com');
assert.equal(src('/', 'pas une adresse'), 'Accès direct');
const ua = (agent, referer, path = '/') => visitSource(new Request('https://mon-nzonzi.fr' + path, { headers: { 'User-Agent': agent, ...(referer ? { Referer: referer } : {}) } }));
assert.equal(ua('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_32.5.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/fr Region/FR'), 'TikTok');
assert.equal(ua('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 trill_340203 BytedanceWebview/d8a21c6'), 'TikTok');
assert.equal(ua('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 Instagram 312.0.0.32.112 (iPhone15,2; iOS 17_1; fr_FR)'), 'Instagram');
assert.equal(ua('Mozilla/5.0 (iPhone) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0]'), 'Facebook');
assert.equal(ua('Mozilla/5.0 (iPhone) Instagram 312.0', 'https://www.google.com/'), 'Google');
assert.equal(ua('Mozilla/5.0 (iPhone) Instagram 312.0', '', '/?utm_source=tiktok'), 'TikTok');
assert.equal(ua('Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36'), 'Accès direct');
db.exec('DELETE FROM site_sources_daily;');
await visit('/', { 'CF-Connecting-IP': '203.0.113.60', Referer: 'https://l.instagram.com/' });
await visit('/blog', { 'CF-Connecting-IP': '203.0.113.60', Referer: 'https://mon-nzonzi.fr/' });
await visit('/', { 'CF-Connecting-IP': '203.0.113.61', Referer: 'https://www.instagram.com/' });
await visit('/faq', { 'CF-Connecting-IP': '203.0.113.62' });
await visit('/', { 'CF-Connecting-IP': '203.0.113.63', 'User-Agent': 'Googlebot/2.1', Referer: 'https://www.google.com/' });
assert.deepEqual(db.prepare('SELECT source, visitors FROM site_sources_daily ORDER BY visitors DESC, source').all().map(r => [r.source, r.visitors]), [['Instagram', 2], ['Accès direct', 1]]);
const withSources = await (await worker.fetch(new Request('https://example.test/api/admin/visites', { headers: admin }), adminEnv, ctx)).json();
assert.deepEqual(withSources.siteSources, [{ source: 'Instagram', visitors: 2 }, { source: 'Accès direct', visitors: 1 }]);
// Pays des visiteurs : code Cloudflare (request.cf.country), compté une fois par visiteur et par jour.
const withCountry = (path, ip, country) => { const r = new Request('https://example.test' + path, { headers: { 'User-Agent': browser, 'Accept-Language': 'fr-FR,fr;q=0.9', 'CF-Connecting-IP': ip } }); if (country !== undefined) Object.defineProperty(r, 'cf', { value: { country } }); return r; };
assert.equal(visitCountry(withCountry('/', '1', 'be')), 'BE');
assert.equal(visitCountry(withCountry('/', '1', 'T1')), 'XX');
assert.equal(visitCountry(withCountry('/', '1')), 'XX');
db.exec('DELETE FROM site_countries_daily; DELETE FROM site_presence;');
for (const [path, ip, country] of [['/', '203.0.113.70', 'BE'], ['/faq', '203.0.113.70', 'BE'], ['/', '203.0.113.71', 'BE'], ['/', '203.0.113.72', 'FR'], ['/', '203.0.113.73', undefined]]) { await worker.fetch(withCountry(path, ip, country), env, ctx); await Promise.all(pending.splice(0)); }
assert.deepEqual(db.prepare('SELECT country, visitors FROM site_countries_daily ORDER BY visitors DESC, country').all().map(r => [r.country, r.visitors]), [['BE', 2], ['FR', 1], ['XX', 1]]);
const withCountries = await (await worker.fetch(new Request('https://example.test/api/admin/visites', { headers: admin }), adminEnv, ctx)).json();
assert.deepEqual(withCountries.siteCountries, [{ country: 'BE', visitors: 2 }, { country: 'FR', visitors: 1 }, { country: 'XX', visitors: 1 }]);
// Pages vues (et pages d'arrivée) et actions des visiteurs.
db.exec('DELETE FROM site_pages_daily; DELETE FROM site_actions_daily; DELETE FROM site_action_seen; DELETE FROM site_presence;');
await visit('/faq', { 'CF-Connecting-IP': '203.0.113.80' });
await visit('/', { 'CF-Connecting-IP': '203.0.113.80' });
await visit('/faq', { 'CF-Connecting-IP': '203.0.113.81' });
await visit('/blog', { 'CF-Connecting-IP': '203.0.113.81' });
assert.equal((await visit('/blog/', { 'CF-Connecting-IP': '203.0.113.81' })).status === 200, false); // page inexistante : pas comptée
await visit('/blog', { 'CF-Connecting-IP': '203.0.113.82', 'User-Agent': 'Googlebot/2.1' });
await visit('/?region=Bretagne', { 'CF-Connecting-IP': '203.0.113.81' });
await visit('/?region=Bretagne', { 'CF-Connecting-IP': '203.0.113.81' });
assert.deepEqual(db.prepare('SELECT path, views, entries FROM site_pages_daily ORDER BY path').all().map(r => [r.path, r.views, r.entries]), [['/', 3, 0], ['/blog', 1, 0], ['/faq', 2, 2]]);
assert.deepEqual(db.prepare('SELECT action, people, total FROM site_actions_daily').all().map(r => [r.action, r.people, r.total]), [['recherche', 1, 2]]);
const page = await (await visit('/faq', { 'CF-Connecting-IP': '203.0.113.80' })).text();
assert.ok(page.includes('fetch("/suivi"'), 'script des clics sur les pages publiques');
const act = (method, path, status, headers = {}) => siteActionOf(new Request('https://mon-nzonzi.fr' + path, { method }), new Response(null, { status, headers }));
assert.equal(act('GET', '/?region=Bretagne', 200), 'recherche');
assert.equal(act('GET', '/', 200), '');
assert.equal(act('GET', '/nzonzi/jean-mavungu?envoye=1', 200), '');
assert.equal(act('GET', '/nzonzi/jean-mavungu', 200), 'fiche');
assert.equal(act('GET', '/nzonzi/jean-mavungu', 404), '');
assert.equal(act('GET', '/partenaire/inscription', 200), 'page_inscription_nzonzi');
assert.equal(act('POST', '/nzonzi/jean-mavungu', 303, { Location: '/nzonzi/jean-mavungu?envoye=1#contact' }), 'demande');
assert.equal(act('POST', '/nzonzi/jean-mavungu', 200), '');
assert.equal(act('POST', '/contact', 303, { Location: '/contact?envoye=1' }), 'contact');
assert.equal(act('POST', '/partenaire/inscription', 303, { Location: '/partenaire/code?email=a%40b.fr' }), 'compte_nzonzi');
assert.equal(act('POST', '/partenaire/inscription', 303, { Location: '/partenaire/profil', 'Set-Cookie': 'mnz_nzonzi=x' }), 'compte_nzonzi');
assert.equal(act('POST', '/partenaire/inscription', 303, { Location: '/partenaire/inscription' }), '');
assert.equal(act('POST', '/famille/inscription', 303, { Location: '/famille/code?email=a%40b.fr' }), 'compte_famille');
assert.equal(act('POST', '/famille/inscription', 303, { Location: '/famille', 'Set-Cookie': 'mnz_famille=x' }), 'compte_famille');
assert.equal(act('POST', '/famille/connexion', 303, { Location: '/famille', 'Set-Cookie': 'mnz=1' }), 'connexion_famille');
assert.equal(act('POST', '/famille/connexion', 303, { Location: '/famille/connexion' }), '');
assert.equal(act('POST', '/avis/abc', 303, { Location: '/avis/abc' }), 'avis');
assert.equal(act('POST', '/reservation/R1', 303, { Location: 'https://checkout.stripe.com/c/pay/x' }), 'paiement');
assert.equal(act('POST', '/reservation/R1', 303, { Location: '/reservation/R1' }), '');
const click = (body, headers = {}) => worker.fetch(new Request('https://example.test/suivi', { method: 'POST', headers: { 'User-Agent': browser, 'Accept-Language': 'fr-FR,fr;q=0.9', 'CF-Connecting-IP': '203.0.113.83', Origin: 'https://example.test', 'Content-Type': 'application/json', ...headers }, body }), env, ctx);
assert.equal((await click('{"a":"whatsapp"}')).status, 204);
assert.equal((await click('{"a":"whatsapp"}')).status, 204);
assert.equal((await click('{"a":"whatsapp"}', { 'CF-Connecting-IP': '203.0.113.84' })).status, 204);
assert.equal((await click('{"a":"demande"}')).status, 400);
assert.equal((await click('{"a":"whatsapp"}', { Origin: 'https://evil.test' })).status, 403);
assert.equal((await click('{"a":"tiktok"}', { 'User-Agent': 'curl/8' })).status, 204);
assert.deepEqual(db.prepare('SELECT action, people, total FROM site_actions_daily ORDER BY action').all().map(r => [r.action, r.people, r.total]), [['recherche', 1, 2], ['whatsapp', 2, 3]]);
const withActions = await (await worker.fetch(new Request('https://example.test/api/admin/visites', { headers: admin }), adminEnv, ctx)).json();
assert.deepEqual(withActions.siteActions.map(r => [r.action, r.people, r.total]), [['whatsapp', 2, 3], ['recherche', 1, 2]]);
assert.equal(withActions.siteActions[0].label, 'Clic vers WhatsApp');
assert.deepEqual(withActions.sitePages.find(r => r.path === '/faq'), { path: '/faq', views: 3, entries: 2 });
// Robots déguisés : sans langue, ou depuis un hébergeur (AS d'un cloud / VPN) ; notés à part, avec pays et réseau.
const req = (headers, cf) => { const r = new Request('https://example.test/', { headers: { 'User-Agent': browser, ...headers } }); if (cf) Object.defineProperty(r, 'cf', { value: cf }); return r; };
assert.equal(robotReason(req({ 'Accept-Language': 'fr' })), '');
assert.equal(robotReason(req({})), 'entetes');
assert.equal(robotReason(req({ 'Accept-Language': 'fr', 'User-Agent': 'curl/8' })), 'agent');
assert.equal(robotReason(req({ 'Accept-Language': 'fr' }, { asn: 16509, asOrganization: 'Amazon.com, Inc.' })), 'hebergeur');
assert.equal(robotReason(req({ 'Accept-Language': 'fr' }, { asn: 99999, asOrganization: 'Hetzner Online GmbH' })), 'hebergeur');
assert.equal(robotReason(req({ 'Accept-Language': 'fr' }, { asn: 13335, asOrganization: 'Cloudflare, Inc.' })), '', 'iCloud Private Relay');
assert.equal(robotReason(req({ 'Accept-Language': 'ar' }, { asn: 42003, asOrganization: 'Touch' })), '');
db.exec('DELETE FROM site_robots_daily; DELETE FROM site_country_details_daily; DELETE FROM site_countries_daily; DELETE FROM site_presence;');
const hit = async (ip, headers, cf, path = '/') => { const r = new Request('https://example.test' + path, { headers: { 'User-Agent': browser, 'CF-Connecting-IP': ip, ...headers } }); Object.defineProperty(r, 'cf', { value: cf }); await worker.fetch(r, env, ctx); await Promise.all(pending.splice(0)); };
await hit('203.0.113.90', {}, { country: 'LB', asn: 42003, asOrganization: 'Touch' });
await hit('203.0.113.91', { 'Accept-Language': 'en' }, { country: 'LB', asn: 24940, asOrganization: 'Hetzner Online GmbH' });
await hit('203.0.113.91', { 'Accept-Language': 'en' }, { country: 'LB', asn: 24940, asOrganization: 'Hetzner Online GmbH' }, '/faq');
await hit('203.0.113.92', { 'Accept-Language': 'ar', Referer: 'https://www.tiktok.com/' }, { country: 'LB', asn: 42003, asOrganization: 'Touch' });
await hit('203.0.113.92', { 'Accept-Language': 'ar' }, { country: 'LB', asn: 42003, asOrganization: 'Touch' }, '/faq');
assert.deepEqual(db.prepare('SELECT country, reason, network, hits FROM site_robots_daily ORDER BY reason').all().map(r => [r.country, r.reason, r.network, r.hits]), [['LB', 'entetes', 'Touch', 1], ['LB', 'hebergeur', 'Hetzner Online GmbH', 2]]);
assert.deepEqual(db.prepare('SELECT country, visitors FROM site_countries_daily').all().map(r => [r.country, r.visitors]), [['LB', 1]]);
assert.deepEqual(db.prepare('SELECT kind, value, n FROM site_country_details_daily ORDER BY kind, value').all().map(r => [r.kind, r.value, r.n]), [['page', '/', 1], ['page', '/faq', 1], ['reseau', 'Touch', 1], ['source', 'TikTok', 1]]);
const withDetails = await (await worker.fetch(new Request('https://example.test/api/admin/visites', { headers: admin }), adminEnv, ctx)).json();
assert.deepEqual(withDetails.countryDetails.LB, { source: [{ value: 'TikTok', n: 1 }], page: [{ value: '/', n: 1 }, { value: '/faq', n: 1 }], reseau: [{ value: 'Touch', n: 1 }] });
assert.equal(withDetails.robots.total, 3);
assert.deepEqual(withDetails.robots.countries, [{ value: 'LB', n: 3 }]);
assert.deepEqual(withDetails.robots.networks[0], { value: 'Hetzner Online GmbH', n: 2 });
console.log('Visites du site (temps réel) et des fiches : 1 par personne et par jour, robots, préchargements et nzonzi exclus, aucune IP en base, effacement le lendemain, affichage dans l’espace nzonzi : OK.');
