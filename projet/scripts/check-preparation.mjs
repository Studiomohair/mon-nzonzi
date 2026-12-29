// « Ma préparation » (espace famille) : étapes automatiques et cochées, tâches personnelles, rendez-vous avec le nzonzi, emails.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { createTestDb, familyCookie } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const origin = 'https://test.example';
const sent = [];
globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); };
const env = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr', STRIPE_SECRET_KEY: 'sk_test_cle', STRIPE_WEBHOOK_SECRET: 'whsec_test', PAYMENTS_TEST_EMAILS: 'nzonzi@example.test,autre@example.test', PAYMENTS_ENABLED: 'true' };
const who = id => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.test' });
const get = async (path, cookie = '') => { const r = await worker.fetch(new Request(origin + path, { headers: cookie ? { Cookie: cookie } : {} }), env); return { status: r.status, to: r.headers.get('Location'), html: await r.text() }; };
const post = async (path, data, cookie = '', from = origin) => { const r = await worker.fetch(new Request(origin + path, { method: 'POST', headers: { Origin: from, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie }, body: new URLSearchParams(data) }), env); return { status: r.status, to: r.headers.get('Location'), html: await r.text() }; };
const api = async (id, data, from = origin) => { const r = await worker.fetch(new Request(origin + '/api/rendez-vous', { method: 'POST', headers: { ...(id ? who(id) : {}), Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }), env); return { status: r.status, body: await r.json() }; };
const space = async id => (await worker.fetch(new Request(origin + '/partenaire', { headers: who(id) }), env)).text();
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const day = n => new Date(Date.parse(today + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const now = new Date().toISOString();
const FAMILY = 'famille@example.test';

for (const [id, first, slug] of [['nzonzi', 'Élodie', 'elodie-nsimba'], ['autre', 'Jean', 'jean-mavungu']]) {
  const profile = JSON.stringify({ firstName: first, lastName: 'Test', contactEmail: id + '@example.test', phone: '0600000001', city: 'Créteil', region: 'Île-de-France', languages: 'français', bio: 'x', rate: '255' });
  db.prepare("INSERT INTO nzozi_profiles (user_id, profile_json, published_json, updated_at, email, status, slug, reviewed_at) VALUES (?, ?, ?, ?, ?, 'approved', ?, ?)").run(id, profile, profile, now, id + '@example.test', slug, now);
}
const request = (reference, data = {}) => {
  const d = { slug: 'elodie-nsimba', email: FAMILY, type: 'both', date: day(159), engagement: day(68), created: now, ...data };
  const row = { reference, profile_slug: d.slug, family_name: 'Famille Mbemba', family_email: d.email, family_phone: '0611223344', ceremony_city: 'Paris', ceremony_date: d.date, ceremony_type: d.type, engagement_date: d.type === 'both' ? d.engagement : '', message: 'Bonjour', created_at: d.created, status: 'sent' };
  for (const c of db.prepare('PRAGMA table_info(contact_requests)').all()) if (c.notnull && c.dflt_value === null && !(c.name in row)) row[c.name] = 'x';
  db.prepare(`INSERT INTO contact_requests (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
};
const book = (reference, type, date, status = 'accepted') => db.prepare("INSERT INTO bookings (id, token, reference, profile_slug, user_id, family_name, family_email, ceremony_date, amount_cents, balance_cents, status, created_at, ceremony_type, balance_paid_at) VALUES (?, ?, ?, 'elodie-nsimba', 'nzonzi', 'Famille Mbemba', ?, ?, 20000, 20000, ?, ?, ?, ?)").run(reference + type, (reference + type).padEnd(30, 'x'), reference, FAMILY, date, status, now, type, status === 'accepted' ? null : now);
const state = (html, key) => (html.match(new RegExp(`<li id="etape-${key}" class="([a-z]*)"`)) || [])[1];

// Sans compte : connexion. Compte sans demande : page vide, tableau de bord sans carte.
assert.match((await get('/famille/preparation')).to, /^\/famille\/connexion\?suite=%2Ffamille%2Fpreparation$/);
const cookie = familyCookie(db, FAMILY, 'Famille Mbemba');
assert.match((await get('/famille/preparation', cookie)).html, /Votre liste d’étapes apparaîtra ici/);
assert.doesNotMatch((await get('/famille', cookie)).html, /Prochaine étape/);
assert.equal((await get('/famille/preparation/rendez-vous', cookie)).to, '/famille/preparation');

// Deux demandes en attente : seule la plus récente est montrée. Rien n'est coché d'avance à part l'envoi.
request('r-vieille', { slug: 'jean-mavungu', type: 'dot', created: new Date(Date.now() - 5 * 864e5).toISOString() });
request('r1');
let html = (await get('/famille/preparation', cookie)).html;
assert.match(html, /Envoyer votre demande à Élodie/);
assert.doesNotMatch(html, /Jean/);
assert.equal(state(html, 'demande'), 'done');
assert.equal(state(html, 'accord'), '');
assert.equal(state(html, 'cote'), 'next');
assert.match(html, /J-68/);

// Acceptée : paiement possible (moins de 80 jours) pour les fiançailles, pas encore pour la dot.
book('r1', 'fiancailles', day(68)); book('r1', 'dot', day(159));
html = (await get('/famille', cookie)).html;
assert.match(html, /Prochaine étape[\s\S]*Payer la réservation[\s\S]*href="\/reservation\/r1fiancailles/);
const F = { demande: 'r1', ceremonie: 'fiancailles' }, D = { demande: 'r1', ceremonie: 'dot' };
const at = p => '?' + new URLSearchParams(p);
html = (await get('/famille/preparation' + at(D), cookie)).html;
assert.match(html, /Possible à partir du/);
assert.match(html, /J-159/);
// Rendez-vous fermé avant le paiement.
assert.match((await get('/famille/preparation/rendez-vous' + at(F), cookie)).html, /s’ouvre une fois la réservation payée/);
const slots = [['jour', day(5)], ['heure', '10:00'], ['jour', day(6)], ['heure', '15:00'], ['jour', ''], ['heure', '']];
const propose = (p, list = slots, mode = 'telephone') => post('/famille/preparation/rendez-vous', [...Object.entries(p), ['action', 'proposer'], ['mode', mode], ...list], cookie);
assert.equal((await propose(F)).status, 400);
assert.equal(sent.length, 0);

// Payée : étape cochée seule. Côté de la famille : liste adaptée, commune aux deux cérémonies.
db.prepare("UPDATE bookings SET status = 'paid', balance_paid_at = ? WHERE id = 'r1fiancailles'").run(now);
assert.equal((await post('/famille/preparation', { ...F, action: 'cote', cote: 'mari' }, cookie, 'https://pirate.example')).status, 403);
assert.equal((await post('/famille/preparation', { ...F, action: 'cote', cote: 'xx' }, cookie)).status, 400);
let r = await post('/famille/preparation', { ...F, action: 'cote', cote: 'mari' }, cookie);
assert.equal(r.status, 303);
html = (await get(r.to, cookie)).html;
assert.equal(state(html, 'paiement'), 'done');
assert.equal(state(html, 'cote'), 'done');
assert.equal(state(html, 'rendez-vous'), 'next');
assert.match(html, /Écrire la lettre aux parents de la future mariée[\s\S]*Décider qui vient avec vous/);
assert.match(html, /4 étapes sur 13 terminées/);
html = (await get('/famille/preparation' + at(D), cookie)).html;
assert.match(html, /Recevoir la liste de l’autre famille[\s\S]*Laisser les deux nzonzi s’accorder sur la liste/);
assert.match(html, /2 étapes sur 12 terminées/);
await post('/famille/preparation', { ...D, action: 'cote', cote: 'mariee' }, cookie);
assert.match((await get('/famille/preparation' + at(D), cookie)).html, /Établir la liste de la dot en famille/);
await post('/famille/preparation', { ...D, action: 'cote', cote: 'mari' }, cookie);

// Cocher, décocher ; une étape automatique ou inconnue ne se coche pas.
r = await post('/famille/preparation', { ...F, action: 'etape', etape: 'qui-vient', fait: 'oui' }, cookie);
assert.match(r.to, /#etape-qui-vient$/);
assert.equal(state((await get('/famille/preparation' + at(F), cookie)).html, 'qui-vient'), 'done');
await post('/famille/preparation', { ...F, action: 'etape', etape: 'qui-vient', fait: '' }, cookie);
assert.equal(state((await get('/famille/preparation' + at(F), cookie)).html, 'qui-vient'), '');
for (const etape of ['paiement', 'nimporte']) assert.equal((await post('/famille/preparation', { ...F, action: 'etape', etape, fait: 'oui' }, cookie)).status, 400);
// Tâches personnelles : échappées, cochées, retirées.
await post('/famille/preparation', { ...F, action: 'ajouter', tache: '<b>Réserver</b> la salle' }, cookie);
html = (await get('/famille/preparation' + at(F), cookie)).html;
assert.match(html, /&lt;b&gt;Réserver&lt;\/b&gt; la salle/);
assert.doesNotMatch(html, /<b>Réserver/);
assert.match(html, /4 étapes sur 14 terminées/);
const own = db.prepare("SELECT task_key FROM preparation_tasks WHERE label != ''").get().task_key;
await post('/famille/preparation', { ...F, action: 'etape', etape: own, fait: 'oui' }, cookie);
assert.match((await get('/famille/preparation' + at(F), cookie)).html, /5 étapes sur 14 terminées/);
await post('/famille/preparation', { ...F, action: 'retirer', etape: own }, cookie);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM preparation_tasks WHERE label != ''").get().n, 0);
assert.equal((await post('/famille/preparation', { ...F, action: 'ajouter', tache: '  ' }, cookie)).status, 400);
// Une autre famille ne peut ni voir ni modifier cette préparation.
const other = familyCookie(db, 'autre-famille@example.test', 'Famille Kongo');
assert.equal((await post('/famille/preparation', { ...F, action: 'etape', etape: 'lieu', fait: 'oui' }, other)).status, 404);
assert.doesNotMatch((await get('/famille/preparation' + at(F), other)).html, /Élodie/);
assert.equal((await post('/famille/preparation/rendez-vous', { ...F, action: 'proposer', mode: 'video', jour: day(5), heure: '10:00' }, other)).status, 404);

// Rendez-vous : moments vérifiés (passé, après la cérémonie, incomplet).
for (const [list, message] of [[[['jour', day(-1)], ['heure', '10:00']], /à venir/], [[['jour', day(90)], ['heure', '10:00']], /avant la cérémonie/], [[['jour', day(5)], ['heure', '']], /le jour et l’heure/], [[['jour', '2027-02-31'], ['heure', '10:00']], /le jour et l’heure/], [[], /au moins un moment/]]) {
  r = await propose(F, list);
  assert.equal(r.status, 400);
  assert.match(r.html, message);
}
assert.equal((await propose(F, slots, 'pigeon')).status, 400);
r = await propose(F);
assert.equal(r.status, 303);
assert.equal(sent.length, 1);
assert.deepEqual(sent[0].to, [{ email: 'nzonzi@example.test' }]);
assert.equal(sent[0].subject, 'Famille Mbemba vous propose un rendez-vous');
assert.match(sent[0].textContent, /· 10:00/);
assert.doesNotMatch(sent[0].textContent, /0611223344/);
assert.match((await get(r.to, cookie)).html, /Élodie choisit un moment[\s\S]*Votre proposition est envoyée\./);
html = (await get('/famille/preparation' + at(F), cookie)).html;
assert.match(html, /En attente de sa réponse/);
assert.equal(state(html, 'a-dire'), 'next');
// Côté nzonzi : le bloc apparaît ; un autre nzonzi, un visiteur ou un autre site ne peuvent pas répondre.
let rdv = db.prepare("SELECT * FROM appointments WHERE status = 'proposed'").get();
assert.match(await space('nzonzi'), /id="rendez-vous-r1"[\s\S]*data-action="choisir"/);
assert.doesNotMatch(await space('autre'), /data-action="choisir"/);
assert.equal((await api('autre', { id: rdv.id, action: 'choisir', slot: day(5) + 'T10:00' })).status, 404);
assert.equal((await api('', { id: rdv.id, action: 'choisir', slot: day(5) + 'T10:00' })).status, 401);
assert.equal((await api('nzonzi', { id: rdv.id, action: 'choisir', slot: day(5) + 'T10:00' }, 'https://pirate.example')).status, 403);
assert.equal((await api('nzonzi', { id: rdv.id, action: 'choisir', slot: day(5) + 'T11:00' })).status, 400);
// La famille ne peut pas confirmer sa propre proposition.
assert.equal((await post('/famille/preparation/rendez-vous', { ...F, action: 'choisir', rdv: rdv.id, moment: day(5) + 'T10:00' }, cookie)).status, 400);
// Le nzonzi propose d'autres moments, la famille en choisit un : confirmation aux deux, avec le téléphone de l'autre.
sent.length = 0;
assert.equal((await api('nzonzi', { id: rdv.id, action: 'proposer', slots: [[day(8), '18:30'], ['', '']] })).status, 200);
assert.equal(sent[0].subject, 'Élodie vous propose un rendez-vous');
assert.deepEqual(sent[0].to, [{ email: FAMILY }]);
rdv = db.prepare("SELECT * FROM appointments WHERE status = 'proposed'").get();
assert.equal(rdv.proposed_by, 'nzonzi');
assert.match((await get('/famille', cookie)).html, /Prochaine étape[\s\S]*Choisir un moment/);
assert.match((await get('/famille/preparation/rendez-vous' + at(F), cookie)).html, /type="radio" name="moment"/);
sent.length = 0;
r = await post('/famille/preparation/rendez-vous', { ...F, action: 'choisir', rdv: rdv.id, moment: day(8) + 'T18:30' }, cookie);
assert.equal(r.status, 303);
assert.match((await get(r.to, cookie)).html, /Le rendez-vous est confirmé\.[\s\S]*tel:0600000001/);
assert.deepEqual(sent.map(m => m.to[0].email), [FAMILY, 'nzonzi@example.test']);
assert.match(sent[0].textContent, /Téléphone : 0600000001/);
assert.match(sent[1].textContent, /Téléphone : 0611223344/);
html = (await get('/famille/preparation' + at(F), cookie)).html;
assert.equal(state(html, 'rendez-vous'), 'done');
assert.match(await space('nzonzi'), /Rendez-vous confirmé/);
// Déjà confirmé : une seconde réponse est refusée.
assert.equal((await post('/famille/preparation/rendez-vous', { ...F, action: 'choisir', rdv: rdv.id, moment: day(8) + 'T18:30' }, cookie)).status, 400);

// Tâche quotidienne : rappel la veille, une seule fois.
const cron = async () => { const tasks = []; await worker.scheduled({}, env, { waitUntil: t => tasks.push(t) }); await Promise.all(tasks); };
const reminders = () => sent.filter(m => m.subject.startsWith('Rappel : rendez-vous demain')).length;
sent.length = 0;
await cron(); assert.equal(reminders(), 0);
db.prepare('UPDATE appointments SET slot = ? WHERE id = ?').run(day(1) + 'T18:30', rdv.id);
await cron(); await cron(); assert.equal(reminders(), 2);
// Annulation par le nzonzi : la famille est prévenue, l'étape redevient à faire.
sent.length = 0;
assert.equal((await api('nzonzi', { id: rdv.id, action: 'annuler' })).status, 200);
assert.equal(sent[0].subject, 'Élodie a annulé votre rendez-vous');
assert.equal(state((await get('/famille/preparation' + at(F), cookie)).html, 'rendez-vous'), 'next');
// Lien d'un email ouvert sans être connecté : la bonne cérémonie s'affiche après la connexion ; une adresse trafiquée est ignorée.
for (const [path, p, title] of [['/famille/preparation/rendez-vous', D, 'Dot'], ['/famille/preparation/rendez-vous', F, 'Fiançailles']]) {
  r = await get(path + at(p));
  const next = new URL(origin + r.to).searchParams.get('suite');
  assert.equal(next, path + at(p));
  assert.ok((await get('/famille/connexion?suite=' + encodeURIComponent(next))).html.includes(`name="suite" value="${next.replace('&', '&amp;')}"`));
  assert.equal((await get('/famille/connexion?suite=' + encodeURIComponent(next), cookie)).to, next);
  assert.match((await get(next, cookie)).html, new RegExp(`class="kicker">${title}<`));
}
for (const query of ['?demande=r1&ceremonie=autre', '?demande=%22%3E%3Cb%3E&ceremonie=dot', '?demande=r1']) assert.equal((await get('/famille/preparation' + query)).to, '/famille/connexion?suite=%2Ffamille%2Fpreparation');
// Limite de propositions par jour.
let last; for (let i = 0; i < 7; i++) last = await propose(F);
assert.equal(last.status, 400);
assert.match(last.html, /Trop de propositions/);
// Réservation remboursée : le nzonzi ne peut plus répondre.
rdv = db.prepare("SELECT * FROM appointments WHERE status = 'proposed'").get();
db.prepare("UPDATE bookings SET status = 'refunded' WHERE id = 'r1fiancailles'").run();
assert.equal((await api('nzonzi', { id: rdv.id, action: 'choisir', slot: day(5) + 'T10:00' })).status, 409);
db.prepare("UPDATE bookings SET status = 'paid' WHERE id = 'r1fiancailles'").run();

// Après la cérémonie : confirmer devient la prochaine étape, puis versement et avis cochés.
db.prepare("UPDATE bookings SET ceremony_date = ? WHERE id = 'r1fiancailles'").run(day(-1));
db.prepare("UPDATE appointments SET status = 'cancelled'").run();
html = (await get('/famille/preparation' + at(F), cookie)).html;
assert.match(html, /id="etape-confirmer"[\s\S]*href="\/reservation\/r1fiancailles/);
db.prepare("UPDATE bookings SET status = 'released' WHERE id = 'r1fiancailles'").run();
assert.equal(state((await get('/famille/preparation' + at(F), cookie)).html, 'confirmer'), 'done');
assert.match((await get('/famille', cookie)).html, /Votre dot, le/);

// Suppression : la préparation disparaît avec le compte ; tout disparaît avec la demande.
db.prepare("INSERT INTO appointments (id, reference, ceremony_type, mode, slots_json, proposed_by, status, created_at, updated_at) VALUES ('vieux', 'disparue', 'dot', 'video', '[]', 'family', 'proposed', ?, ?)").run(now, now);
await cron();
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE reference = 'disparue'").get().n, 0);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM preparations WHERE reference = 'r1'").get().n, 1);
// Tables absentes (migration pas encore passée) : le tableau de bord s'affiche quand même.
db.exec('DROP TABLE appointments');
assert.equal((await get('/famille', cookie)).status, 200);

console.log('Ma préparation : OK');
