// Suivi des familles par email (lot 1, 09/12/2026) : bienvenue, code jamais saisi, « a bien reçu », nzonzi sans réponse,
// rappels de paiement et alerte à l'équipe, annulation faute de paiement, rappel d'avis. Chaque email n'est envoyé qu'une fois.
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
const env = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr', STRIPE_SECRET_KEY: 'sk_test_suivi', PAYMENTS_ENABLED: 'true' };
const who = id => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.test' });
const api = (path, id, method = 'GET', data) => worker.fetch(new Request(origin + path, { method, headers: { ...who(id), Origin: origin, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
let ip = 0;
const get = (path, cookie = '') => worker.fetch(new Request(origin + path, { headers: cookie ? { Cookie: cookie } : {} }), env);
const post = (path, data, cookie = '') => worker.fetch(new Request(origin + path, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '198.51.100.' + (++ip % 200), ...(cookie ? { Cookie: cookie } : {}) }, body: new URLSearchParams(data) }), env);
const cookieOf = r => (r.headers.get('Set-Cookie') || '').split(';')[0];
const lastCode = () => sent.findLast(m => /est votre code/.test(m.subject)).subject.match(/^(\d{6})/)[1];
const to = mail => mail.to.map(t => t.email).join(',');
const bySubject = text => sent.filter(m => m.subject === text);

// Lundi 14 décembre 2026, 9 h à Paris.
const NOW = Date.parse('2026-12-14T08:00:00Z');
Date.now = () => NOW;
const ago = hours => new Date(NOW - hours * 3600000).toISOString();
const inDays = days => new Date(Date.parse('2026-12-14T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const cron = async () => { const waits = []; await worker.scheduled({}, env, { waitUntil: p => waits.push(p) }); await Promise.all(waits); };

// Quatre nzonzi publiés : trois en Île-de-France, un à Lyon.
const slugs = {};
for (const [id, firstName, region, city] of [['awa', 'Awa', 'Île-de-France', 'Créteil'], ['ben', 'Ben', 'Île-de-France', 'Paris'], ['cla', 'Clarisse', 'Île-de-France', 'Montreuil'], ['dan', 'Dan', 'Auvergne-Rhône-Alpes', 'Lyon']]) {
  const profile = { firstName, lastName: 'Test', contactEmail: id + '@nzonzi.test', city, region, languages: 'français, lingala', bio: 'Nzonzi depuis dix ans, pour les fiançailles et la dot.', rate: '300' };
  assert.equal((await api('/api/profil', id, 'PUT', profile)).status, 200);
  const row = (await (await api('/api/admin/profils', 'admin')).json()).profiles.find(p => p.userId === id);
  slugs[id] = (await (await api('/api/admin/profils', 'admin', 'POST', { userId: id, action: 'approve', updatedAt: row.updatedAt })).json()).slug;
}

// ——— F1 : bienvenue après le code, quand la famille ne vient pas d'une fiche ———
sent.length = 0;
await post('/famille/inscription', { nom: 'Marie Lukusa', email: 'marie@famille.test', mot_de_passe: 'Kinshasa-2027', accord: 'oui' });
let r = await post('/famille/code', { email: 'marie@famille.test', code: lastCode() });
assert.equal(r.status, 303);
const welcome = bySubject('Bienvenue sur Mon Nzonzi, Marie');
assert.equal(welcome.length, 1);
assert.equal(to(welcome[0]), 'marie@famille.test');
assert.match(welcome[0].htmlContent, /Bonjour Marie, <strong>votre compte famille est prêt\.<\/strong>[\s\S]*l’argent n’est versé au nzonzi qu’après la cérémonie[\s\S]*\/#nzonzi[\s\S]*Chaleureusement,<br>L’équipe Mon Nzonzi/);
assert.equal(db.prepare("SELECT origin_path FROM family_accounts WHERE email = 'marie@famille.test'").get().origin_path, '');

// Famille venue d'une fiche : pas d'email de bienvenue séparé, la bienvenue accompagne la confirmation de sa première demande.
sent.length = 0;
await post('/famille/inscription', { nom: 'Famille Kiese', email: 'kiese@famille.test', mot_de_passe: 'Kinshasa-2027', accord: 'oui', suite: '/nzonzi/' + slugs.awa });
assert.equal(db.prepare("SELECT origin_path FROM family_accounts WHERE email = 'kiese@famille.test'").get().origin_path, '/nzonzi/' + slugs.awa);
r = await post('/famille/code', { email: 'kiese@famille.test', code: lastCode(), suite: '/nzonzi/' + slugs.awa });
const kiese = cookieOf(r);
assert.ok(!sent.some(m => m.subject.startsWith('Bienvenue')));
const ask = (slug, reference) => post('/nzonzi/' + slug, { reference, nom: 'Famille Kiese', telephone: '0611223344', ville: 'Paris', lieu: 'Pas encore défini', date: '2027-06-12', ceremonie: 'dot', message: 'Bonjour, nous préparons notre dot.', accord: 'oui', site: '' }, kiese);
const first = crypto.randomUUID();
assert.equal((await ask(slugs.awa, first)).status, 303);
let confirm = bySubject('Votre demande a bien été transmise à Awa');
assert.equal(confirm.length, 1);
assert.match(confirm[0].htmlContent, /Bienvenue sur Mon Nzonzi ! Votre compte famille est prêt/);
assert.match(confirm[0].textContent, /Bonjour Famille Kiese,\n\nBienvenue sur Mon Nzonzi ! Votre compte famille est prêt/);
sent.length = 0;
assert.equal((await ask(slugs.ben, crypto.randomUUID())).status, 303);
confirm = bySubject('Votre demande a bien été transmise à Ben');
assert.equal(confirm.length, 1);
assert.doesNotMatch(confirm[0].htmlContent + confirm[0].textContent, /Bienvenue sur Mon Nzonzi/, 'seulement à la première demande');

// ——— E4 : « a bien reçu votre demande », à la charte ———
sent.length = 0;
assert.equal((await worker.fetch(new Request(origin + '/api/demandes', { method: 'POST', headers: { ...who('awa'), Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: first }) }), env)).status, 200);
const read = bySubject('Awa a bien reçu votre demande');
assert.equal(read.length, 1);
assert.equal(to(read[0]), 'kiese@famille.test');
assert.match(read[0].htmlContent, /Bonjour Famille Kiese, <strong>Awa a bien reçu votre demande\.<\/strong>[\s\S]*Awa Test a lu votre demande[\s\S]*sur Mon Nzonzi : vous recevrez un email à chaque message[\s\S]*d’autres nzonzi[\s\S]*\/famille[\s\S]*Suivre ma demande/);
assert.match(read[0].textContent, /Chaleureusement,\nL’équipe Mon Nzonzi/);

// Les demandes envoyées ci-dessus datent d'« aujourd'hui » (l'horloge du formulaire n'est pas simulée).
db.prepare("UPDATE contact_requests SET created_at = ? WHERE family_email = 'kiese@famille.test'").run(ago(1));

// ——— Données pour la tâche quotidienne ———
const account = (email, name, verifiedHours, createdHours, originPath = '') => {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO family_accounts (id, email, name, password_hash, origin_path, verified_at, created_at, updated_at) VALUES (?, ?, ?, 'x', ?, ?, ?, ?)").run(id, email, name, originPath, verifiedHours === null ? null : ago(verifiedHours), ago(createdHours), ago(createdHours));
  return id;
};
// F2 : code jamais saisi.
account('code30h@famille.test', 'Paul Mavinga', null, 30, '/nzonzi/' + slugs.awa);
account('code30hsans@famille.test', 'Léa Bitsi', null, 30);
account('code10h@famille.test', 'Trop Récent', null, 10);
const oldId = account('code31j@famille.test', 'Trop Ancien', null, 31 * 24);
db.prepare("INSERT INTO family_codes (account_id, kind, code_hash, created_at, expires_at) VALUES (?, 'verify', 'h', ?, ?)").run(oldId, ago(31 * 24), ago(31 * 24));
// F4 : demandes sans réponse.
for (const email of ['f4@famille.test', 'f4lu@famille.test', 'f4msg@famille.test', 'f4recent@famille.test']) account(email, 'Famille ' + email.split('@')[0], 200, 200);
const request = (reference, email, slug, hours, extra = {}) => db.prepare("INSERT INTO contact_requests (reference, profile_slug, family_name, family_email, ceremony_city, ceremony_date, ceremony_type, message, ip_hash, status, created_at, read_at) VALUES (?, ?, ?, ?, 'Paris', ?, 'dot', 'Bonjour', 'h', 'sent', ?, ?)")
  .run(reference, slug, extra.name || 'Famille ' + reference, email, extra.date ?? '2027-06-12', ago(hours), extra.read || null);
request('r100', 'f4@famille.test', slugs.awa, 100, { name: 'Famille Ngoma' });
request('r100lu', 'f4lu@famille.test', slugs.dan, 100, { read: ago(90) });          // lue mais sans réponse sur le site
request('r100msg', 'f4msg@famille.test', slugs.awa, 100);                           // le nzonzi a répondu
db.prepare("INSERT INTO messages (reference, sender, body, created_at) VALUES ('r100msg', 'nzonzi', 'Bonjour', ?)").run(ago(50));
request('r50', 'f4recent@famille.test', slugs.awa, 50);                             // trop récente
request('r100sanscompte', 'sanscompte@famille.test', slugs.awa, 100);               // plus de compte famille
// F5 et F6 : réservations acceptées, non réglées.
const booking = (id, days, extra = {}) => db.prepare("INSERT INTO bookings (id, token, reference, profile_slug, user_id, family_name, family_email, ceremony_date, ceremony_city, ceremony_type, amount_cents, deposit_cents, balance_cents, livemode, status, created_at, pay_mail_at) VALUES (?, ?, ?, ?, 'awa', ?, ?, ?, 'Paris', 'dot', 60000, 0, 60000, 0, ?, ?, ?)")
  .run(id, 'tok-' + id + '-'.repeat(20), 'ref-' + id, slugs.awa, 'Famille ' + id, id + '@famille.test', inDays(days), extra.status || 'accepted', ago(900), extra.payMail === undefined ? ago(10 * 24) : extra.payMail);
booking('bp40', 40);
booking('bp20', 20);
booking('bp20recent', 20, { payMail: ago(24) });
booking('bp6', 6);
booking('bpaid', 20, { status: 'paid' });
booking('bp60', 60);
booking('bexpire', -1);
// F10 : invitations à donner un avis.
for (const email of ['avis12@famille.test', 'avis5@famille.test']) account(email, 'Famille avis', 900, 900);
const invite = (reference, email, days) => db.prepare("INSERT INTO reviews (reference, profile_slug, family_email, family_name, token_hash, status, invited_at) VALUES (?, ?, ?, 'Famille Avis', ?, 'invited', ?)").run(reference, slugs.awa, email, 'hash-' + reference, ago(days * 24));
invite('avis12', 'avis12@famille.test', 12);
invite('avis5', 'avis5@famille.test', 5);
invite('avissanscompte', 'inconnu@famille.test', 12);

sent.length = 0;
await cron();

// F2 : un seul rappel, avec la fiche d'origine ; comptes jamais vérifiés supprimés après 30 jours.
const code = bySubject('Votre message à Awa n’est pas encore parti');
assert.deepEqual(code.map(to), ['code30h@famille.test']);
assert.match(code[0].htmlContent, /Bonjour Paul, <strong>il manque une petite étape\.<\/strong>[\s\S]*écrire à Awa Test[\s\S]*\/famille\/code\?email=code30h%40famille\.test&amp;suite=%2Fnzonzi%2F/);
assert.deepEqual(bySubject('Votre compte Mon Nzonzi n’est pas encore activé').map(to), ['code30hsans@famille.test']);
assert.ok(!sent.some(m => /code10h|code31j/.test(to(m))));
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM family_accounts WHERE id = ?').get(oldId).n, 0);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM family_codes WHERE account_id = ?').get(oldId).n, 0);

// F4 : 3 nzonzi de la même région proposés, jamais celui de la demande ni un autre région.
const noAnswer = bySubject('Votre demande à Awa : on s’en occupe');
assert.deepEqual(noAnswer.map(to), ['f4@famille.test']);
assert.match(noAnswer[0].htmlContent, /Bonjour Famille Ngoma, <strong>Awa n’a pas encore répondu\.<\/strong>[\s\S]*il y a 4 jours[\s\S]*Nous l’avons relancé\(e\)/);
assert.match(noAnswer[0].textContent, /- (Ben|Clarisse) Test · (Paris|Montreuil) · français, lingala : https:\/\/mon-nzonzi\.fr\/nzonzi\//);
assert.match(noAnswer[0].htmlContent, /Ben Test/);
assert.match(noAnswer[0].htmlContent, /Clarisse Test/);
assert.doesNotMatch(noAnswer[0].htmlContent, /Dan Test|>Awa Test/);
assert.deepEqual(bySubject('Votre demande à Dan : on s’en occupe').map(to), ['f4lu@famille.test'], 'paiements ouverts : la lecture seule ne suffit pas');
assert.ok(!sent.some(m => /f4msg|f4recent|sanscompte/.test(to(m))));

// F5 : J-45 puis J-21, avec un écart d'au moins 3 jours ; alerte à l'équipe à J-7.
const pay = sent.filter(m => m.subject === '[TEST] Pensez à régler votre réservation avec Awa');
assert.deepEqual(pay.map(to).sort(), ['bp20@famille.test', 'bp40@famille.test', 'bp6@famille.test']);
const pay40 = pay.find(m => to(m) === 'bp40@famille.test');
assert.match(pay40.htmlContent, /Mode test[\s\S]*la cérémonie de dot approche : plus que 40 jours\.[\s\S]*il reste à régler 600,00\s€[\s\S]*\/reservation\/tok-bp40/);
assert.doesNotMatch(pay40.textContent, /annulée automatiquement/);
assert.match(pay.find(m => to(m) === 'bp20@famille.test').textContent, /Sans paiement avant la cérémonie, la réservation sera annulée automatiquement\./);
assert.equal(db.prepare("SELECT kind FROM followup_mails WHERE ref = 'bp20'").all().map(r => r.kind).join(), 'pay-21', 'à J-20, seulement le second rappel');
const alert = sent.filter(m => m.subject === '[TEST] Réservation non réglée à J-6 : Famille bp6');
assert.equal(alert.length, 1);
assert.equal(to(alert[0]), 'admin@example.test');
assert.match(alert[0].textContent, /Famille bp6 n’a pas encore réglé la cérémonie de dot du 20 décembre 2026 à Paris avec Awa Test \(600,00\s€\)[\s\S]*bp6@famille\.test/);

// F6 : réservation non réglée, annulée le lendemain de la date prévue, famille prévenue.
assert.equal(db.prepare("SELECT status FROM bookings WHERE id = 'bexpire'").get().status, 'cancelled');
const expired = bySubject('[TEST] Votre réservation avec Awa est annulée');
assert.deepEqual(expired.map(to), ['bexpire@famille.test']);
assert.match(expired[0].textContent, /n’avait pas été réglée avant la cérémonie\. Aucun paiement n’a été fait\.[\s\S]*répondez simplement à cet email[\s\S]*Chaleureusement,\nL’équipe Mon Nzonzi/);

// F10 : rappel d'avis avec un nouveau lien ; l'ancien et le nouveau lien ouvrent tous deux le formulaire.
const reminder = bySubject('Un mot sur Awa ? Il ne vous faudra qu’une minute');
assert.deepEqual(reminder.map(to), ['avis12@famille.test']);
const link = reminder[0].textContent.match(/https:\/\/mon-nzonzi\.fr\/avis\/([A-Za-z0-9_-]+)/)[1];
const form = await get('/avis/' + link);
assert.equal(form.status, 200);
assert.match(await form.text(), /Donner mon avis|Votre avis/);
assert.match(reminder[0].textContent, /C’est notre seul rappel\./);

// Les nzonzi ne reçoivent aucun de ces emails ; une seconde passe le même jour n'envoie rien de plus aux familles.
const familyMails = sent.filter(m => /famille\.test/.test(to(m))).length;
assert.equal(familyMails, 9);
sent.length = 0;
await cron();
assert.ok(!sent.some(m => /famille\.test/.test(to(m))), sent.map(m => m.subject).join(' | '));

// Trois jours plus tard : bp40 n'a rien de plus (J-37) ; bp20recent reçoit enfin son rappel.
Date.now = () => NOW + 3 * 86400000;
sent.length = 0;
await cron();
assert.deepEqual(sent.filter(m => /Pensez à régler/.test(m.subject)).map(to), ['bp20recent@famille.test']);
console.log('Suivi des familles : OK');
