// Suivi des nzonzi par email (worker/followup.js) : refus avec motif, rappels d'inscription, demandes sans réponse,
// rappels de cérémonie J-7 et J-1, résumé du lundi pour l'équipe. Chaque email n'est envoyé qu'une fois.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { createTestDb } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const origin = 'https://test.example';
const sent = [];
let brevoUp = true;
globalThis.fetch = async (url, init) => {
  assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
  if (!brevoUp) return new Response('{}', { status: 500 });
  sent.push(JSON.parse(init.body));
  return new Response('{}', { status: 201 });
};
const env = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr', STRIPE_SECRET_KEY: 'sk_test_suivi' };
const who = id => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.test' });
const call = (path, id, method = 'GET', data) => worker.fetch(new Request(origin + path, { method, headers: { ...who(id), Origin: origin, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
const to = mail => mail.to.map(t => t.email).join(',');

// Lundi 14 décembre 2026, 9 h à Paris (passage de la tâche quotidienne).
const NOW = Date.parse('2026-12-14T08:00:00Z');
const realNow = Date.now;
Date.now = () => NOW;
const ago = hours => new Date(NOW - hours * 3600000).toISOString();
const cron = async () => { const waits = []; await worker.scheduled({}, env, { waitUntil: p => waits.push(p) }); await Promise.all(waits); };

// ——— N4 : refus d'un profil avec motif, email au nzonzi ———
const profile = { firstName: 'Awa', lastName: 'Mbemba', contactEmail: 'awa@example.test', phone: '0600000000', city: 'Lyon', region: 'Auvergne-Rhône-Alpes', languages: 'français, lingala', bio: 'Nzonzi depuis quinze ans.', rate: '300' };
assert.equal((await call('/api/profil', 'awa', 'PUT', profile)).status, 200);
let list = (await (await call('/api/admin/profils', 'admin')).json()).profiles;
sent.length = 0;
assert.equal((await call('/api/admin/profils', 'admin', 'POST', { userId: 'awa', action: 'reject', updatedAt: list[0].updatedAt, reason: 1, comment: 'Ajoutez quelques mots sur votre expérience.' })).status, 200);
assert.equal(sent.length, 1);
assert.equal(to(sent[0]), 'awa@example.test');
assert.equal(sent[0].subject, 'Votre profil : un petit ajustement avant la mise en ligne');
assert.match(sent[0].htmlContent, /Bonjour Awa,[\s\S]*Présentation trop courte ou incomplète : Ajoutez quelques mots sur votre expérience\.[\s\S]*\/partenaire\/profil[\s\S]*L’équipe Mon Nzonzi/);
// Profil corrigé puis publié.
assert.equal((await call('/api/profil', 'awa', 'PUT', { ...profile, bio: 'Nzonzi depuis quinze ans, je parle pour les familles kongo.' })).status, 200);
list = (await (await call('/api/admin/profils', 'admin')).json()).profiles;
assert.equal((await call('/api/admin/profils', 'admin', 'POST', { userId: 'awa', action: 'approve', updatedAt: list[0].updatedAt })).status, 200);
const slug = db.prepare("SELECT slug FROM nzozi_profiles WHERE user_id = 'awa'").get().slug;
// Refus de modifications d'un profil en ligne : la fiche reste en ligne, le message le dit.
assert.equal((await call('/api/profil', 'awa', 'PUT', { ...profile, bio: 'Texte modifié.' })).status, 200);
list = (await (await call('/api/admin/profils', 'admin')).json()).profiles;
sent.length = 0;
assert.equal((await call('/api/admin/profils', 'admin', 'POST', { userId: 'awa', action: 'reject', updatedAt: list[0].updatedAt, reason: 1 })).status, 200);
assert.equal(sent[0].subject, 'Vos modifications de profil : un petit ajustement');
assert.match(sent[0].textContent, /Votre fiche actuelle reste en ligne/);

// ——— Données pour la tâche quotidienne ———
const account = (id, email, verifiedHours) => db.prepare("INSERT INTO nzonzi_accounts (id, email, name, password_hash, verified_at, created_at, updated_at) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(id, email, 'Prénom ' + id, verifiedHours === null ? null : ago(verifiedHours), ago(900), ago(900));
account('n3j', 'n3j@example.test', 72);         // vérifié il y a 3 jours, sans profil : premier rappel
account('n8j', 'n8j@example.test', 8 * 24);     // 8 jours, premier rappel déjà parti il y a 6 jours : second rappel
db.prepare("INSERT INTO followup_mails (kind, ref, sent_at) VALUES ('signup-1', 'n8j', ?)").run(ago(6 * 24));
account('n40j', 'n40j@example.test', 40 * 24);  // trop ancien
account('n1j', 'n1j@example.test', 24);         // trop récent
account('nonv', 'nonv@example.test', null);     // adresse jamais confirmée
account('awa', 'awa@example.test', 30 * 24);    // a un profil : rien
const request = (reference, hours, extra = {}) => db.prepare("INSERT INTO contact_requests (reference, profile_slug, family_name, family_email, ceremony_city, ceremony_date, ceremony_type, message, ip_hash, status, created_at, read_at) VALUES (?, ?, ?, ?, 'Paris', ?, ?, 'Bonjour', 'h', ?, ?, ?)")
  .run(reference, slug, extra.name || 'Famille ' + reference, reference + '@famille.test', extra.date ?? '2027-06-12', extra.type || 'dot', extra.status || 'sent', ago(hours), extra.read || null);
request('r30', 30, { name: 'Famille Kiese', type: 'both' });       // 24 h
request('r80', 80, { name: 'Famille Nkounkou' });                  // 72 h, copie à l'équipe
request('rlu', 30, { read: ago(2) });                             // réception confirmée
request('rmsg', 30);                                              // le nzonzi a écrit
db.prepare("INSERT INTO messages (reference, sender, body, created_at) VALUES ('rmsg', 'nzonzi', 'Bonjour', ?)").run(ago(3));
request('rbook', 30);                                             // le nzonzi a accepté ou refusé
request('rold', 12 * 24, { name: 'Famille Ancienne' });           // trop ancienne pour un rappel, dans le résumé
request('rpass', 30, { date: '2026-12-01' });                     // cérémonie passée
request('rnew', 10);                                              // trop récente
request('rfail', 30, { status: 'failed' });                       // jamais transmise
const booking = (id, date, status = 'paid', reference = 'rbook') => db.prepare("INSERT INTO bookings (id, token, reference, profile_slug, user_id, family_name, family_email, ceremony_date, ceremony_city, ceremony_type, livemode, status, created_at) VALUES (?, ?, ?, ?, 'awa', ?, ?, ?, 'Paris', 'dot', 0, ?, ?)")
  .run(id, 'tok-' + id, reference, slug, 'Famille ' + id, id + '@famille.test', date, status, ago(500));
booking('b7', '2026-12-21');
booking('b1', '2026-12-15');
booking('bannule', '2026-12-15', 'cancelled');
booking('bloin', '2027-01-30');
booking('bauj', '2026-12-14');

sent.length = 0;
await cron();
const subjects = sent.map(m => m.subject);
// N2 : rappels d'inscription.
const signup1 = sent.filter(m => m.subject === 'Votre profil Mon Nzonzi vous attend');
assert.deepEqual(signup1.map(to), ['n3j@example.test']);
assert.match(signup1[0].htmlContent, /Bonjour Prénom,[\s\S]*mon-nzonzi\.fr\/partenaire\/profil[\s\S]*Terminer mon profil/);
assert.deepEqual(sent.filter(m => m.subject === 'Pouvons-nous vous aider à finir votre profil ?').map(to), ['n8j@example.test']);
// N8 : un seul email au nzonzi pour ses deux demandes en attente, copie à l'équipe (72 h).
const waiting = sent.filter(m => /attendent votre réponse|attend votre réponse/.test(m.subject));
assert.equal(waiting.length, 1);
assert.equal(waiting[0].subject, '2 familles attendent votre réponse');
assert.equal(to(waiting[0]), 'awa@example.test');
assert.deepEqual(waiting[0].bcc, [{ email: 'admin@example.test' }]);
assert.match(waiting[0].textContent, /Famille Nkounkou, la cérémonie de dot le 12 juin 2027 à Paris \(demande envoyée il y a 3 jours\)/);
assert.match(waiting[0].textContent, /Famille Kiese, les fiançailles et la dot \(dot le 12 juin 2027\) à Paris/);
assert.doesNotMatch(waiting[0].textContent, /Famille rlu|Famille rmsg|Famille rbook|Ancienne|Famille rpass|Famille rnew|Famille rfail/);
// N9 : J-7 et J-1, réservations payées seulement.
const eve = sent.filter(m => m.subject === '[TEST] C’est demain : la cérémonie de dot avec Famille b1');
assert.equal(eve.length, 1);
assert.match(eve[0].textContent, /c’est demain[\s\S]*Le 15 décembre 2026, Paris\.[\s\S]*b1@famille\.test/);
assert.ok(subjects.includes('[TEST] Votre cérémonie avec Famille b7 a lieu le 21 décembre 2026'));
assert.ok(!subjects.some(s => /bannule|bloin|bauj/.test(s)));
// Résumé du lundi pour l'équipe.
const digest = sent.filter(m => m.subject.startsWith('Résumé du lundi'));
assert.equal(digest.length, 1);
assert.equal(to(digest[0]), 'admin@example.test');
assert.doesNotMatch(digest[0].textContent, /Profils à valider/, 'modifications refusées : plus rien à valider');
assert.match(digest[0].textContent, /Inscriptions sans profil envoyé \(4\)/);
assert.match(digest[0].textContent, /Demandes sans réponse depuis plus de 72 h \(2\)[\s\S]*Awa Mbemba ← Famille Ancienne[\s\S]*Awa Mbemba ← Famille Nkounkou/);
assert.match(digest[0].textContent, /Nzonzi en ligne sans paiements activés \(1\)\n- Awa Mbemba/);
assert.match(digest[0].textContent, /Cérémonies de la semaine \(2\)\n- 14 décembre 2026[\s\S]*15 décembre 2026 · la cérémonie de dot de Famille b1 à Paris avec Awa Mbemba/);
assert.equal(sent.filter(m => !m.subject.startsWith('Comment s’est passée')).length, 6, 'les invitations à donner un avis (existantes) partent aussi');

// Deuxième passage le même jour : rien n'est renvoyé.
sent.length = 0;
await cron();
assert.equal(sent.length, 0);

// Échec d'envoi : rien n'est marqué, l'email repart au passage suivant.
request('rpanne', 30, { name: 'Famille Panne' });
brevoUp = false;
await cron();
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM followup_mails WHERE ref = 'rpanne'").get().n, 0);
brevoUp = true;
await cron();
assert.equal(sent.filter(m => m.subject === 'Famille Panne attend votre réponse').length, 1);
assert.equal((sent.find(m => m.subject === 'Famille Panne attend votre réponse').bcc || []).length, 0, 'pas de copie à 24 h');

// Un autre jour que lundi : pas de résumé. Sans Brevo : rien.
Date.now = () => NOW + 24 * 3600000;
sent.length = 0;
await cron();
assert.ok(!sent.some(m => m.subject.startsWith('Résumé du lundi')));
Date.now = realNow;
console.log('Suivi des nzonzi : OK');
