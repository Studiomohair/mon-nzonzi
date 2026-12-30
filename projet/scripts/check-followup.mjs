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
// L'horloge du test est fixée au 14/12/2026 : la mise en ligne d'Awa (faite à la vraie date du jour) est ramenée 5 jours avant.
db.prepare("UPDATE nzozi_profiles SET reviewed_at = ? WHERE user_id = 'awa'").run(ago(5 * 24));
const account = (id, email, verifiedHours) => db.prepare("INSERT INTO nzonzi_accounts (id, email, name, password_hash, verified_at, created_at, updated_at) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(id, email, 'Prénom ' + id, verifiedHours === null ? null : ago(verifiedHours), ago(900), ago(900));
account('n3j', 'n3j@example.test', 72);         // vérifié il y a 3 jours, sans profil : premier rappel
account('n8j', 'n8j@example.test', 8 * 24);     // 8 jours, premier rappel déjà parti il y a 6 jours : second rappel
db.prepare("INSERT INTO followup_mails (kind, ref, sent_at) VALUES ('signup-1', 'n8j', ?)").run(ago(6 * 24));
account('n40j', 'n40j@example.test', 40 * 24);  // trop ancien
account('n1j', 'n1j@example.test', 24);         // trop récent
account('nonv', 'nonv@example.test', null);     // adresse jamais confirmée
db.prepare("UPDATE nzonzi_accounts SET created_at = ? WHERE id = 'nonv'").run(ago(5 * 24));
account('nonvrecent', 'nonvrecent@example.test', null); // compte créé il y a 2 heures : pas encore de relance
db.prepare("UPDATE nzonzi_accounts SET created_at = ? WHERE id = 'nonvrecent'").run(ago(2));
account('nonvold', 'nonvold@example.test', null);       // créé il y a plus de 30 jours : plus de relance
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
// N2 bis : code jamais saisi, une relance avec un lien vers la page « Recevoir un code ».
const signupCode = sent.filter(m => m.subject === 'Votre inscription sur Mon Nzonzi n’est pas terminée');
assert.deepEqual(signupCode.map(to), ['nonv@example.test']);
if (process.env.MNZ_APERCU_CODE) (await import('node:fs')).writeFileSync(process.env.MNZ_APERCU_CODE, signupCode[0].htmlContent);
const codeLink = signupCode[0].textContent.match(/Recevoir un nouveau code : (\S+)/)[1];
assert.equal(codeLink, 'https://mon-nzonzi.fr/partenaire/code?email=nonv%40example.test&nouveau=1');
const codePage = await (await worker.fetch(new Request(codeLink), { ...env, SITE_FERME: 'non' })).text();
assert.match(codePage, /name="action" value="renvoyer"[\s\S]*Recevoir un code/);
assert.doesNotMatch(codePage, /Nous avons envoyé un code|name="code"/);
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
// N6 : conseils pour enrichir le profil (en ligne depuis plus de 3 jours).
const tips = sent.filter(m => m.subject === 'Nos conseils pour que les familles vous choisissent');
assert.deepEqual(tips.map(to), ['awa@example.test']);
assert.match(tips[0].textContent, /· quelques lignes de plus sur votre parcours\n· les étapes que vous accompagnez \(vos prestations\)\n· vos années d’expérience\n· la zone où vous vous déplacez/);
assert.equal(sent.filter(m => !m.subject.startsWith('Comment s’est passée')).length, 8, 'les invitations à donner un avis (existantes) partent aussi');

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

// ——— Lots 2 et 3 ———
const at = iso => { Date.now = () => Date.parse(iso); };
const runAt = async iso => { at(iso); sent.length = 0; await cron(); return sent.filter(m => !m.subject.startsWith('Comment s’est passée') && !m.subject.startsWith('Résumé du lundi')); };
db.prepare("INSERT INTO profile_views (profile_slug, day, visits) VALUES (?, '2026-12-03', 3), (?, '2026-12-20', 2), (?, '2027-01-02', 9)").run(slug, slug, slug);
db.prepare("UPDATE nzonzi_accounts SET last_login_at = '2026-10-20T10:00:00.000Z' WHERE id = 'awa'").run();
booking('bdone', '2026-12-20', 'released');
db.prepare("UPDATE bookings SET balance_released_at = '2026-12-28T10:00:00.000Z' WHERE id = 'bdone'").run();
booking('bprep', '2027-01-25');
// 1er janvier : bilan de décembre (5 visites), merci pour la première mission, préparation à J-24. Pas de relance d'inactivité le 1er.
let mails = await runAt('2027-01-01T08:00:00Z');
const monthly = mails.filter(m => m.subject === 'Votre mois de décembre sur Mon Nzonzi');
assert.equal(monthly.length, 1);
assert.match(monthly[0].textContent, /· 5 visites sur votre fiche\n· [0-9]+ demandes? de famille/);
assert.match(monthly[0].textContent, /Le conseil du mois : /);
const unsubscribe = monthly[0].textContent.match(/Se désinscrire des bilans de visites et des rappels : (https:\/\/mon-nzonzi\.fr\/partenaire\/emails\?cle=[0-9a-f]{48})/)[1];
assert.equal(monthly[0].headers['List-Unsubscribe'], '<' + unsubscribe + '>');
assert.match(monthly[0].htmlContent, /Se désinscrire en un clic/);
const thanks = mails.filter(m => m.subject === 'Merci pour votre première cérémonie sur Mon Nzonzi');
assert.equal(thanks.length, 1);
assert.match(thanks[0].textContent, /auprès de Famille bdone/);
assert.ok(mails.some(m => m.subject === '[TEST] Préparez la cérémonie de dot de Famille bprep'));
assert.ok(!mails.some(m => /Toujours disponible/.test(m.subject)));
assert.ok(!mails.some(m => m.headers && !/Votre mois/.test(m.subject)), 'désinscription seulement sur le bilan et les relances');
// Une seconde mission ne renvoie pas de « merci ».
booking('bdone2', '2026-12-27', 'released');
db.prepare("UPDATE bookings SET balance_released_at = '2027-01-01T10:00:00.000Z' WHERE id = 'bdone2'").run();
// 2 janvier : relance d'inactivité (plus de 60 jours sans connexion).
mails = await runAt('2027-01-02T08:00:00Z');
assert.deepEqual(mails.map(m => m.subject), ['Toujours disponible pour les familles ?']);
assert.match(mails[0].textContent, /n’a pas été ouvert depuis deux mois/);
assert.equal((await runAt('2027-01-03T08:00:00Z')).length, 0);
// Désinscription : la page demande confirmation (un simple aperçu du lien ne désinscrit pas), puis POST en un clic.
const page = await worker.fetch(new Request(unsubscribe), env);
assert.equal(page.status, 200);
assert.match(await page.text(), /Me désinscrire/);
assert.equal(db.prepare("SELECT news_opt_out FROM nzonzi_accounts WHERE id = 'awa'").get().news_opt_out, 0);
assert.equal((await worker.fetch(new Request(unsubscribe.replace(/cle=.*/, 'cle=' + '0'.repeat(48))), env)).status, 404);
assert.equal((await worker.fetch(new Request(unsubscribe, { method: 'POST', headers: { Origin: 'https://evil.test' } }), env)).status, 403);
const done = await worker.fetch(new Request(unsubscribe, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' }), env);
assert.match(await done.text(), /Désinscription confirmée/);
assert.equal(db.prepare("SELECT news_opt_out FROM nzonzi_accounts WHERE id = 'awa'").get().news_opt_out, 1);
// Plus de bilan ni de relance (120 jours), mais toujours les emails de service.
mails = await runAt('2027-02-01T08:00:00Z');
assert.ok(!mails.some(m => /Votre mois|Vous nous manquez|Toujours disponible/.test(m.subject)));
mails = await runAt('2027-02-20T08:00:00Z');
assert.ok(!mails.some(m => /Vous nous manquez/.test(m.subject)));
// Réinscription depuis la même page.
await worker.fetch(new Request(unsubscribe, { method: 'POST', headers: { Origin: 'https://mon-nzonzi.fr', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'action=reprendre' }), env);
assert.equal(db.prepare("SELECT news_opt_out FROM nzonzi_accounts WHERE id = 'awa'").get().news_opt_out, 0);
mails = await runAt('2027-02-21T08:00:00Z');
assert.deepEqual(mails.map(m => m.subject), ['Vous nous manquez sur Mon Nzonzi']);
// N7 : paiements ouverts à tous, nzonzi sans compte Stripe actif : 2 rappels au plus, à 7 jours d'écart.
env.PAYMENTS_ENABLED = 'true';
mails = await runAt('2027-02-25T08:00:00Z');
assert.deepEqual(mails.map(m => m.subject), ['Bonne nouvelle : les familles peuvent réserver sur Mon Nzonzi']);
assert.match(mails[0].htmlContent, /\/partenaire#paiements/);
assert.equal((await runAt('2027-02-27T08:00:00Z')).length, 0);

// N14 : bilan de la semaine, le lundi. Paiements pas activés : relance avec un bouton pour nous écrire.
const view = (day, country, visits, known = visits) => {
  db.prepare('INSERT INTO profile_views (profile_slug, day, visits) VALUES (?, ?, ?) ON CONFLICT(profile_slug, day) DO UPDATE SET visits = visits + excluded.visits').run(slug, day, visits);
  if (known) db.prepare('INSERT INTO profile_view_countries (profile_slug, day, country, visits) VALUES (?, ?, ?, ?)').run(slug, day, country, known);
};
view('2027-02-21', 'CA', 7);                                       // dimanche d'avant : hors de la semaine
view('2027-02-22', 'FR', 2); view('2027-02-28', 'FR', 1); view('2027-02-24', 'BE', 2); view('2027-02-25', 'XX', 1);
view('2027-03-01', 'CH', 4);                                       // le lundi de l'envoi : semaine suivante
// Échec d'envoi le lundi : rattrapé le mardi. Le 1er mars est un lundi : le bilan du mois part le 2.
brevoUp = false;
assert.equal((await runAt('2027-03-01T08:00:00Z')).length, 0);
brevoUp = true;
mails = await runAt('2027-03-02T08:00:00Z');
assert.deepEqual(mails.map(m => m.subject).sort(), ['Votre mois de février sur Mon Nzonzi', 'Votre semaine sur Mon Nzonzi : 6 visites']);
const weekly = mails.find(m => /semaine/.test(m.subject));
if (process.env.MNZ_APERCU) (await import('node:fs')).writeFileSync(process.env.MNZ_APERCU, weekly.htmlContent);
assert.equal(to(weekly), 'awa@example.test');
assert.match(weekly.textContent, /Du 22 février 2027 au 28 février 2027 :\n· 6 visites sur votre fiche\n\nD’où viennent vos visiteurs :\n· France : 3 visites\n· Belgique : 2 visites\n· Pays inconnu : 1 visite\n\nVos paiements ne sont pas encore activés/);
assert.match(weekly.htmlContent, /\/partenaire#paiements"[^>]*>Activer mes paiements<[\s\S]*\/contact\?motif=probleme&amp;profil=nzonzi"[^>]*>Une difficulté \? Écrivez-nous</);
assert.doesNotMatch(weekly.textContent, /commencer à compter les pays/);
assert.match(weekly.headers['List-Unsubscribe'], /\/partenaire\/emails\?cle=/);
// Une seule fois par semaine, et plus de second rappel N7 à part.
for (const day of ['2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05']) assert.equal((await runAt(day + 'T09:00:00Z')).length, 0, day);
// Passage du lundi après-midi : seulement le bilan de la semaine, une fois.
const { readFileSync } = await import('node:fs');
const crons = JSON.parse(readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8').match(/^crons = (.*)$/m)[1]);
assert.equal(crons.length, 3);
// Relance du 30 décembre au soir : code jamais saisi ou profil pas envoyé, sauf ceux déjà relancés dans la journée.
db.prepare("DELETE FROM nzonzi_accounts WHERE id != 'awa'").run();
const late = (id, verified, created, mails = []) => {
  account(id, id + '@example.test', null);
  db.prepare('UPDATE nzonzi_accounts SET created_at = ?, verified_at = ? WHERE id = ?').run(created, verified, id);
  for (const [kind, at] of mails) db.prepare('INSERT INTO followup_mails (kind, ref, sent_at) VALUES (?, ?, ?)').run(kind, id, at);
};
late('s-code', null, '2026-12-30T10:00:00.000Z');
late('s-matin', null, '2026-12-27T10:00:00.000Z', [['signup-code', '2026-12-30T08:30:00.000Z']]);
late('s-profil', '2026-12-29T10:00:00.000Z', '2026-12-29T10:00:00.000Z');
late('s-relance', '2026-12-20T10:00:00.000Z', '2026-12-20T10:00:00.000Z', [['signup-1', '2026-12-22T08:00:00.000Z'], ['signup-2', '2026-12-27T08:00:00.000Z']]);
late('s-recent', null, '2026-12-30T19:20:00.000Z');
late('admin', '2026-12-20T10:00:00.000Z', '2026-12-20T10:00:00.000Z');
const evening = async iso => { at(iso); sent.length = 0; const waits = []; await worker.scheduled({ cron: crons[2] }, env, { waitUntil: p => waits.push(p) }); await Promise.all(waits); return sent.map(m => to(m) + ' ' + m.subject).sort(); };
assert.deepEqual(await evening('2027-12-30T19:45:00Z'), [], 'sans effet une autre année');
assert.deepEqual(await evening('2026-12-30T19:45:00Z'), [
  'admin@example.test Relance des inscriptions : 3 envoyées ce soir',
  's-code@example.test Votre inscription sur Mon Nzonzi n’est pas terminée',
  's-profil@example.test Votre profil Mon Nzonzi vous attend',
  's-relance@example.test Pouvons-nous vous aider à finir votre profil ?',
]);
assert.match(sent.find(m => to(m) === 'admin@example.test').textContent, /Relancés ce soir \(3\)[\s\S]*Déjà relancés ce matin, pas de second email \(1\)\n- Prénom s-matin[\s\S]*moins d’une heure, pas relancés \(1\)\n- Prénom s-recent/);
assert.deepEqual(await evening('2026-12-30T20:00:00Z'), [], 'jamais deux fois');
db.prepare("DELETE FROM followup_mails WHERE kind = 'weekly'").run();
db.prepare("DELETE FROM followup_mails WHERE kind = 'digest'").run();
at('2027-03-01T13:00:00Z');
for (const expected of [1, 0]) {
  sent.length = 0;
  const waits = [];
  await worker.scheduled({ cron: crons[1] }, env, { waitUntil: p => waits.push(p) });
  await Promise.all(waits);
  assert.deepEqual(sent.map(m => m.subject), expected ? ['Votre semaine sur Mon Nzonzi : 6 visites'] : []);
}
assert.equal((await runAt('2027-03-02T08:00:00Z')).filter(m => /semaine/.test(m.subject)).length, 0);
// Aucune visite, paiements pas activés : la relance part quand même. Pays pas encore comptés : le mail le dit.
db.prepare("DELETE FROM profile_views WHERE day = '2027-03-01'").run();
db.prepare("DELETE FROM profile_view_countries WHERE day = '2027-03-01'").run();
mails = await runAt('2027-03-08T08:00:00Z');
assert.deepEqual(mails.map(m => m.subject), ['Activez vos paiements pour recevoir vos réservations']);
assert.match(mails[0].textContent, /Votre fiche n’a pas eu de visite[\s\S]*Une difficulté \? Écrivez-nous : https/);
view('2027-03-10', 'BE', 3, 1);
mails = await runAt('2027-03-15T08:00:00Z');
assert.match(mails[0].textContent, /· 3 visites sur votre fiche\n\nD’où viennent vos visiteurs :\n· Belgique : 1 visite\n\nNous venons de commencer à compter les pays/);
// Traduit dans la langue du nzonzi, pays compris.
db.prepare("INSERT INTO mail_languages (email, lang, updated_at) VALUES ('awa@example.test', 'de', '2027-03-15') ON CONFLICT(email) DO UPDATE SET lang = 'de'").run();
view('2027-03-16', 'BE', 2); view('2027-03-17', 'XX', 1);
mails = await runAt('2027-03-22T08:00:00Z');
assert.equal(mails[0].subject, 'Ihre Woche auf Mon Nzonzi: 3 Besuche');
assert.match(mails[0].textContent, /Vom 15\. März 2027 bis 21\. März 2027:\n· 3 Besuche auf Ihrem Profil\n\nWoher Ihre Besucher kommen:\n· Belgien: 2 Besuche\n· Unbekanntes Land: 1 Besuch/);
assert.doesNotMatch(mails[0].textContent, /visites?\b|vos paiements|Écrivez/);
db.prepare("DELETE FROM mail_languages WHERE email = 'awa@example.test'").run();
// Paiements activés : les visites seules ; sans visite, aucun email. Désinscrit : rien.
db.prepare("INSERT INTO stripe_accounts (user_id, livemode, account_id, details_submitted, transfers_active, payouts_enabled, created_at, updated_at) VALUES ('awa', 0, 'acct_awa', 1, 1, 1, '2027-03-23', '2027-03-23')").run();
view('2027-03-23', 'FR', 1);
mails = await runAt('2027-03-29T08:00:00Z');
assert.deepEqual(mails.map(m => m.subject), ['Votre semaine sur Mon Nzonzi : 1 visite']);
assert.match(mails[0].htmlContent, /Voir mon tableau de bord/);
assert.doesNotMatch(mails[0].htmlContent, /paiements|Écrivez-nous/);
assert.equal((await runAt('2027-04-05T08:00:00Z')).length, 0);
view('2027-04-06', 'FR', 1);
db.prepare("UPDATE nzonzi_accounts SET news_opt_out = 1 WHERE id = 'awa'").run();
assert.equal((await runAt('2027-04-12T08:00:00Z')).length, 0);
delete env.PAYMENTS_ENABLED;
// N5 : retrait de l'annuaire avec motif.
sent.length = 0;
assert.equal((await call('/api/admin/profils', 'admin', 'POST', { userId: 'awa', action: 'unpublish', reason: 1, comment: 'Votre numéro a changé ?' })).status, 200);
assert.equal(sent.length, 1);
assert.equal(sent[0].subject, 'Votre profil n’est plus visible sur Mon Nzonzi');
assert.match(sent[0].textContent, /Informations à mettre à jour : Votre numéro a changé \?[\s\S]*Vos réservations en cours ne changent pas/);

Date.now = realNow;
console.log('Suivi des nzonzi : OK');
