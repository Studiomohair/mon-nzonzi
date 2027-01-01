// App installable et notifications sur le téléphone (worker/push.js, pwaRoute et appPanel dans worker/catalog.js).
// Le contenu chiffré est déchiffré ici avec node:crypto (RFC 8291), sans passer par le code du site.
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createHash, createPublicKey, hkdfSync, randomBytes, randomUUID, verify } from 'node:crypto';
import { Script } from 'node:vm';
import worker from '../dist/server/index.js';
import { sendMail } from '../worker/catalog.js';
import { pushEndpointAllowed, pushPath } from '../worker/push.js';
import { hashPassword } from '../worker/family.js';
import { createTestDb, familyCookie } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const ctx = { waitUntil() {} };
const env = { DB, NZOZI_OPEN_SIGNUP: 'true' };
const mailEnv = { ...env, BREVO_API_KEY: 'test', BREVO_SENDER_EMAIL: 'contact@example.test' };
const origin = 'https://example.test';
const call = (path, init = {}, e = env) => worker.fetch(new Request(origin + path, init), e, ctx);
const b64u = buf => Buffer.from(buf).toString('base64url');

// ——— Manifeste, icônes, service worker, page « Pas de connexion » ———
const manifest = await call('/manifest.webmanifest');
assert.equal(manifest.status, 200);
assert.match(manifest.headers.get('Content-Type'), /application\/manifest\+json/);
const data = await manifest.json();
assert.equal(data.name, 'Mon Nzonzi');
assert.equal(data.display, 'standalone');
assert.equal(data.start_url, '/');
assert.ok(data.icons.some(i => i.purpose === 'maskable' && i.sizes === '512x512'));
for (const icon of [...data.icons.map(i => i.src), '/assets/icone-apple-180.png', '/assets/badge-96.png']) {
  const r = await call(icon);
  assert.equal(r.status, 200, icon);
  assert.equal(r.headers.get('Content-Type'), 'image/png');
  const bytes = new Uint8Array(await r.arrayBuffer());
  assert.equal(bytes[1], 0x50, icon); // « PNG »
}
const sw = await call('/sw.js');
assert.equal(sw.status, 200);
assert.match(sw.headers.get('Content-Type'), /javascript/);
assert.equal(sw.headers.get('Cache-Control'), 'no-cache');
const swCode = await sw.text();
new Script(swCode); // syntaxe valide
for (const word of ["addEventListener('push'", "addEventListener('notificationclick'", "r.mode==='navigate'", "r.method!=='GET'"]) assert.ok(swCode.includes(word), word);
assert.doesNotMatch(swCode, /\/partenaire|\/famille|\/api\//); // rien de privé n'est mis en cache
const offline = await call('/hors-ligne');
assert.equal(offline.status, 200);
assert.match(await offline.text(), /Pas de <strong>connexion internet<\/strong>/);
assert.equal((await call('/sw.js', { method: 'POST' })).status, 405);
const home = await (await call('/blog')).text();
assert.match(home, /<link rel="manifest" href="\/manifest.webmanifest">/);
assert.match(home, /<link rel="apple-touch-icon" href="\/assets\/icone-apple-180.png">/);
assert.match(home, /navigator\.serviceWorker\.register\('\/sw\.js'\)/);

// ——— Adresses autorisées ———
assert.ok(pushEndpointAllowed('https://fcm.googleapis.com/fcm/send/abc'));
assert.ok(pushEndpointAllowed('https://web.push.apple.com/QK2x'));
assert.ok(pushEndpointAllowed('https://updates.push.services.mozilla.com/wpush/v2/abc'));
for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://user:pw@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'nope'])
  assert.equal(pushEndpointAllowed(bad), false, bad);
assert.equal(pushPath('https://autre.example/partenaire#demandes'), '/partenaire#demandes');
assert.equal(pushPath('/famille'), '/famille');

// ——— Clé publique : créée une fois, toujours la même ———
const key1 = await (await call('/api/notifications')).json();
const key2 = await (await call('/api/notifications')).json();
assert.equal(key1.publicKey, key2.publicKey);
assert.equal(Buffer.from(key1.publicKey, 'base64url').length, 65);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_keys').get().n, 1);

// ——— Abonnement d'un appareil ———
function device(host = 'https://web.push.apple.com/') {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, sub: { endpoint: host + randomUUID(), keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } } };
}
const json = (method, body, cookie, from = origin) => ({ method, headers: { 'Content-Type': 'application/json', Origin: from, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
const familyA = familyCookie(db, 'famille@example.test', 'Famille Test');
const phone = device();
assert.equal((await call('/api/notifications', json('POST', { ...phone.sub, espace: 'famille' }))).status, 401);
assert.equal((await call('/api/notifications', json('POST', { ...phone.sub, espace: 'nzonzi' }, familyA))).status, 401);
assert.equal((await call('/api/notifications', json('POST', { ...phone.sub, espace: 'famille' }, familyA, 'https://evil.example'))).status, 403);
assert.equal((await call('/api/notifications', json('POST', { ...phone.sub, endpoint: 'https://evil.example/x', espace: 'famille' }, familyA))).status, 400);
assert.equal((await call('/api/notifications', json('POST', { ...phone.sub, keys: { p256dh: 'abc', auth: 'def' }, espace: 'famille' }, familyA))).status, 400);
assert.equal((await call('/api/notifications', json('POST', { ...phone.sub, espace: 'famille' }, familyA))).status, 200);
assert.equal((await call('/api/notifications', json('POST', { ...phone.sub, espace: 'famille' }, familyA))).status, 200); // deux fois : une seule ligne
const familyId = db.prepare("SELECT id FROM family_accounts WHERE email = 'famille@example.test'").get().id;
assert.deepEqual(db.prepare('SELECT role, account_id FROM push_subscriptions').all().map(r => ({ ...r })), [{ role: 'famille', account_id: familyId }]);

// ——— Envoi avec un email : contenu chiffré pour ce seul appareil, signé avec la clé du site ———
const realFetch = globalThis.fetch;
const sent = [];
let reply = 201;
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init }); return new Response(null, { status: reply }); };
function open(message, dev) {
  const body = Buffer.from(message.init.body);
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), cipher = body.subarray(21 + idlen);
  assert.equal(body.readUInt32BE(16), 4096);
  const shared = dev.ecdh.computeSecret(asPublic);
  const ikm = Buffer.from(hkdfSync('sha256', shared, dev.auth, Buffer.concat([Buffer.from('WebPush: info\0'), dev.ecdh.getPublicKey(), asPublic]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([decipher.update(cipher.subarray(0, cipher.length - 16)), decipher.final()]);
  assert.equal(plain[plain.length - 1], 2);
  // En-tête VAPID : jeton ES256 signé avec la clé publique donnée par /api/notifications.
  const [, token, k] = message.init.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, key1.publicKey);
  const [h, c, s] = token.split('.');
  const raw = Buffer.from(k, 'base64url');
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)) }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(h + '.' + c), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.aud, new URL(message.url).origin);
  assert.equal(claims.sub, 'mailto:contact@mon-nzonzi.fr');
  assert.equal(message.init.headers['Content-Encoding'], 'aes128gcm');
  return JSON.parse(plain.subarray(0, -1).toString());
}
// Sans Brevo, l'email ne part pas mais la notification si.
assert.equal(await sendMail(env, { to: ['Famille@Example.test'], subject: 'Nouveau message de Jean sur Mon Nzonzi', text: 'x', push: origin + '/echange/abc#fin' }), false);
assert.equal(sent.length, 1);
assert.equal(sent[0].url, phone.sub.endpoint);
assert.deepEqual(open(sent[0], phone), { title: 'Mon Nzonzi', body: 'Nouveau message de Jean sur Mon Nzonzi', url: '/echange/abc#fin' });
assert.ok(db.prepare('SELECT last_sent_at FROM push_subscriptions').get().last_sent_at);
// Pas de notification sans l'option push, ni pour un email à l'équipe, ni pour une autre adresse.
await sendMail(env, { to: ['famille@example.test'], subject: 'Votre code', text: 'x' });
await sendMail(env, { to: ['famille@example.test'], team: true, subject: 'Équipe', text: 'x', push: '/' });
await sendMail(env, { to: ['autre@example.test'], subject: 'Autre', text: 'x', push: '/' });
assert.equal(sent.length, 1);
// Dans la langue de la personne.
db.prepare("INSERT INTO mail_languages (email, lang, updated_at) VALUES ('famille@example.test', 'en', '2026-12-29')").run();
await sendMail(env, { to: ['famille@example.test'], subject: 'Nouveau message de Jean sur Mon Nzonzi', text: 'x', push: '/famille' });
assert.match(open(sent[1], phone).body, /^New message from Jean/);

// ——— Nzonzi : par son compte ou par l'email de contact de sa fiche ———
const nzId = randomUUID(), nzToken = 'nz' + randomUUID().replace(/-/g, ''), now = new Date().toISOString();
db.prepare("INSERT INTO nzonzi_accounts (id, email, name, password_hash, verified_at, created_at, updated_at) VALUES (?, 'compte@example.test', 'Jean', 'x', ?, ?, ?)").run(nzId, now, now, now);
db.prepare('INSERT INTO nzonzi_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(createHash('sha256').update(nzToken).digest('hex'), nzId, now, new Date(Date.now() + 864e5).toISOString());
db.prepare("INSERT INTO nzozi_profiles (user_id, profile_json, updated_at, email, status) VALUES (?, ?, ?, 'compte@example.test', 'approved')").run(nzId, JSON.stringify({ firstName: 'Jean', contactEmail: 'Contact@Example.test' }), now);
const nzCookie = 'mnz_nzonzi=' + nzToken;
const nzPhone = device('https://fcm.googleapis.com/fcm/send/');
assert.equal((await call('/api/notifications', json('POST', { ...nzPhone.sub, espace: 'nzonzi' }, nzCookie))).status, 200);
sent.length = 0;
await sendMail(env, { to: ['contact@example.test'], subject: 'Nouvelle demande de Marie · Dot · Paris', text: 'x', push: origin + '/partenaire#demandes' });
assert.equal(sent.length, 1);
assert.equal(sent[0].url, nzPhone.sub.endpoint);
assert.equal(open(sent[0], nzPhone).url, '/partenaire#demandes');
// Les vrais emails des parcours portent l'option : nouvelle demande, messages, réservations, rendez-vous, demande lue.
const sources = await Promise.all(['catalog', 'payments', 'preparation', 'followup'].map(f => import('node:fs/promises').then(fs => fs.readFile(new URL(`../worker/${f}.js`, import.meta.url), 'utf8'))));
assert.match(sources[0], /bcc: adminEmails\(env\), push: origin \+ '\/partenaire#demandes'/);
assert.match(sources[1], /push: origin \+ '\/reservation\/' \+ row\.token/);
assert.match(sources[1], /push: origin \+ '\/partenaire#demandes'/);
assert.match(sources[1], /keep: \[body\], push: link/);
assert.match(sources[2], /subject, push: link/);
assert.match(sources[3], /push: origin \+ '\/famille'/);

// ——— Abonnement expiré (410) : retiré ———
reply = 410;
await sendMail(env, { to: ['contact@example.test'], subject: 'Nouvelle demande', text: 'x', push: '/partenaire' });
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE role = 'nzonzi'").get().n, 0);
reply = 201;

// ——— Couper depuis l'appareil : seulement son propriétaire ———
assert.equal((await call('/api/notifications', json('DELETE', { endpoint: phone.sub.endpoint }, nzCookie))).status, 200);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 1);
assert.equal((await call('/api/notifications', json('DELETE', { endpoint: phone.sub.endpoint }, familyA))).status, 200);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 0);

// ——— Déconnexion : l'appareil ne reçoit plus rien ; un autre appareil du même compte, si ———
const familyB = familyCookie(db, 'famille@example.test');
const other = device();
await call('/api/notifications', json('POST', { ...phone.sub, espace: 'famille' }, familyA));
await call('/api/notifications', json('POST', { ...other.sub, espace: 'famille' }, familyB));
assert.equal((await call('/famille/deconnexion', { method: 'POST', headers: { Cookie: familyA, Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' }, mailEnv)).status, 303);
assert.deepEqual(db.prepare('SELECT endpoint FROM push_subscriptions').all().map(r => r.endpoint), [other.sub.endpoint]);
await call('/api/notifications', json('POST', { ...nzPhone.sub, espace: 'nzonzi' }, nzCookie));
assert.equal((await call('/partenaire/deconnexion', { method: 'POST', headers: { Cookie: nzCookie, Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' }, mailEnv)).status, 303);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE role = 'nzonzi'").get().n, 0);

// ——— Panneau dans les deux espaces ———
const nzCookie2 = 'mnz_nzonzi=' + (() => { const t = 'nz' + randomUUID().replace(/-/g, ''); db.prepare('INSERT INTO nzonzi_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(createHash('sha256').update(t).digest('hex'), nzId, now, new Date(Date.now() + 864e5).toISOString()); return t; })();
const nzPage = await (await call('/partenaire', { headers: { Cookie: nzCookie2 } }, mailEnv)).text();
assert.match(nzPage, /id="app"[^>]*data-espace="nzonzi"/);
assert.match(nzPage, /Activer les notifications/);
const famPage = await (await call('/famille', { headers: { Cookie: familyB } }, mailEnv)).text();
assert.match(famPage, /id="app"[^>]*data-espace="famille"/);
assert.match(famPage, /Sur l’écran d’accueil/);
const famPageEn = await (await call('/famille', { headers: { Cookie: familyB + '; mnz_langue=en' } }, mailEnv)).text();
assert.match(famPageEn, /Turn on notifications/);
assert.doesNotMatch(await (await call('/blog')).text(), /data-push-on/);

// ——— Famille et nzonzi connectés dans le même navigateur : ouvrir un espace ne coupe pas les notifications de l'autre ———
await call('/api/notifications', json('POST', { ...nzPhone.sub, espace: 'nzonzi' }, nzCookie2));
await call('/api/notifications', json('POST', { ...nzPhone.sub, espace: 'famille' }, familyB + '; ' + nzCookie2));
sent.length = 0;
await sendMail(env, { to: ['contact@example.test'], subject: 'Nouvelle demande', text: 'x', push: '/partenaire#demandes' });
assert.deepEqual(sent.map(m => m.url), [nzPhone.sub.endpoint]);
// Une seule notification si les deux comptes ont la même adresse.
db.prepare("UPDATE nzonzi_accounts SET email = 'famille@example.test' WHERE id = ?").run(nzId);
sent.length = 0;
await sendMail(env, { to: ['famille@example.test'], subject: 'Nouveau message', text: 'x', push: '/famille' });
assert.deepEqual(sent.map(m => m.url).sort(), [nzPhone.sub.endpoint, other.sub.endpoint].sort());
db.prepare("UPDATE nzonzi_accounts SET email = 'compte@example.test' WHERE id = ?").run(nzId);

// ——— Mot de passe changé ou oublié : les autres appareils, déconnectés, ne reçoivent plus rien ———
const post = (path, cookie, fields) => call(path, { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() }, mailEnv);
const endpoints = role => db.prepare('SELECT endpoint FROM push_subscriptions WHERE role = ? ORDER BY endpoint').all(role).map(r => r.endpoint);
const lost = device(), lostCookie = familyCookie(db, 'famille@example.test');
await call('/api/notifications', json('POST', { ...lost.sub, espace: 'famille' }, lostCookie));
db.prepare('UPDATE family_accounts SET password_hash = ? WHERE id = ?').run(await hashPassword('ancien mot de passe 1'), familyId);
assert.equal((await post('/famille/profil', familyB, { action: 'mot_de_passe', actuel: 'ancien mot de passe 1', mot_de_passe: 'nouveau mot de passe 2' })).status, 303);
assert.deepEqual(endpoints('famille'), [other.sub.endpoint, nzPhone.sub.endpoint].sort());
// Mot de passe oublié : tous les appareils du compte (l'appareil utilisé se réinscrit en ouvrant son espace).
await call('/api/notifications', json('POST', { ...lost.sub, espace: 'famille' }, familyB));
db.prepare("DELETE FROM family_codes").run();
let code = '';
globalThis.fetch = async (url, init) => { code = String(init?.body).match(/\b(\d{6})\b/)?.[1] || code; return new Response('{}', { status: 201 }); };
await post('/famille/mot-de-passe-oublie', '', { email: 'famille@example.test' });
assert.equal((await post('/famille/nouveau-mot-de-passe', '', { email: 'famille@example.test', code, mot_de_passe: 'encore un autre 33' })).status, 303);
assert.deepEqual(endpoints('famille'), []);
assert.deepEqual(endpoints('nzonzi'), [nzPhone.sub.endpoint]);
await post('/partenaire/mot-de-passe-oublie', '', { email: 'compte@example.test' });
assert.equal((await post('/partenaire/nouveau-mot-de-passe', '', { email: 'compte@example.test', code, mot_de_passe: 'encore un autre 44' })).status, 303);
assert.deepEqual(endpoints('nzonzi'), []);

// ——— Planner ajouté à l'écran d'accueil : il doit rouvrir le planner, pas l'accueil du site (start_url du manifeste) ———
assert.doesNotMatch(await (await call('/boutique/essai', {}, { ...mailEnv, PLANNER_DEMO: 'true', PLANNER_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_x' })).text(), /rel="manifest"/);

// ——— Suppression du compte famille : tous ses appareils ———
db.prepare('DELETE FROM push_subscriptions').run();
globalThis.fetch = realFetch;
await call('/api/notifications', json('POST', { ...other.sub, espace: 'famille' }, familyCookie(db, 'famille@example.test')));
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 1);
const { forgetAccountPush } = await import('../worker/push.js');
await forgetAccountPush(env, 'famille', familyId);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 0);
console.log('App installable et notifications : OK');
