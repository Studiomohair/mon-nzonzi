// Bugs corrigés après l'audit du 22/12/2026 : avis, messagerie, remboursements, demandes conservées, adresses (Stripe et Brevo simulés).
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import worker from '../dist/server/index.js';
import { createTestDb, familyCookie } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const origin = 'https://test.example';
const sent = [];
const stripe = [];
const accountReady = true;
let sessionCount = 0;
const sessions = new Map();
let onRefund = null;   // réponse simulée de Stripe à un remboursement
globalThis.fetch = async (url, init = {}) => {
  if (url === 'https://api.brevo.com/v3/smtp/email') { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); }
  assert.equal(init.headers.Authorization, 'Bearer sk_test_cle');
  assert.ok(url.startsWith('https://api.stripe.com/v1/'), url);
  const path = url.slice('https://api.stripe.com/v1'.length).split('?')[0];
  const params = Object.fromEntries(new URLSearchParams(init.body || ''));
  stripe.push({ method: init.method, path, params, idem: init.headers['Idempotency-Key'] });
  const ok = data => new Response(JSON.stringify(data), { status: 200 });
  if (path === '/accounts' && init.method === 'POST') return ok({ id: 'acct_nz' });
  if (path === '/account_links') return ok({ url: 'https://connect.stripe.com/setup/e/acct_nz' });
  if (path === '/accounts/acct_nz') return ok({ id: 'acct_nz', details_submitted: accountReady, payouts_enabled: accountReady, capabilities: { transfers: accountReady ? 'active' : 'inactive' }, requirements: { currently_due: accountReady ? [] : ['external_account'] } });
  if (path === '/accounts/acct_nz/login_links') return ok({ url: 'https://connect.stripe.com/express/x' });
  if (path === '/checkout/sessions' && init.method === 'POST') {
    const id = 'cs_test_' + (++sessionCount);
    const session = { id, url: 'https://checkout.stripe.com/c/pay/' + id, status: 'open', payment_status: 'unpaid', metadata: { booking_id: params['metadata[booking_id]'], part: params['metadata[part]'] }, client_reference_id: params.client_reference_id, payment_intent: 'pi_' + sessionCount };
    sessions.set(id, session);
    return ok(session);
  }
  if (path.startsWith('/checkout/sessions/')) return ok(sessions.get(path.split('/')[3]));
  if (path.startsWith('/payment_intents/')) return ok({ id: path.split('/')[2], latest_charge: 'ch_' + path.split('_')[2] });
  if (path === '/transfers') return ok({ id: 'tr_' + stripe.length });
  if (path.startsWith('/transfers/')) return ok({ id: 'trr_1' });
  if (path === '/refunds') return (await onRefund?.(params)) || ok({ id: 're_' + stripe.length });
  throw new Error('Appel Stripe inattendu : ' + init.method + ' ' + path);
};
const base = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr' };
const env = { ...base, STRIPE_SECRET_KEY: 'sk_test_cle', STRIPE_WEBHOOK_SECRET: 'whsec_test', PAYMENTS_ENABLED: 'true' };
const who = id => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.test' });
const api = (path, id, method = 'GET', data, e = env) => worker.fetch(new Request(origin + path, { method, headers: { ...(id ? who(id) : {}), Origin: origin, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) }), e);
const page = async (path, id, e = env) => (await worker.fetch(new Request(origin + path, { headers: id ? who(id) : {} }), e)).text();
const form = (path, data, e = env) => worker.fetch(new Request(origin + path, { method: 'POST', redirect: 'manual', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data) }), e);
const day = 24 * 3600 * 1000;
const isoDay = offset => new Date(Date.now() + offset * day).toISOString().slice(0, 10);
const realNow = Date.now;
const travel = days => { Date.now = () => realNow() + days * day; };
const signed = (event, secret = 'whsec_test') => {
  const body = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', secret).update(t + '.' + body).digest('hex');
  return new Request(origin + '/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': `t=${t},v1=${sig}`, 'Content-Type': 'application/json' }, body });
};
const pay = async (sessionId, e = env) => {
  const s = sessions.get(sessionId);
  s.status = 'complete'; s.payment_status = 'paid';
  return worker.fetch(signed({ type: 'checkout.session.completed', livemode: false, data: { object: s } }), e);
};
const booking = id => db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
// Un nzonzi publié (rate 255 € → prix fiche 300 €) et deux demandes de familles.
const profile = { firstName: 'Élodie', lastName: 'Nsimba', contactEmail: 'elodie@example.test', phone: '0600000000', city: 'Créteil', region: 'Île-de-France', languages: 'français, lingala', bio: 'Je prépare les échanges entre les familles.', rate: '255' };
assert.equal((await api('/api/profil', 'nzonzi', 'PUT', profile)).status, 200);
const mine = (await (await api('/api/admin/profils', 'admin')).json()).profiles[0];
const { slug } = await (await api('/api/admin/profils', 'admin', 'POST', { userId: 'nzonzi', action: 'approve', updatedAt: mine.updatedAt })).json();
let ip = 0;
const contact = async data => {
  const f = { reference: crypto.randomUUID(), nom: 'Famille Mbemba', email: 'famille@example.test', ville: 'Paris', lieu: 'Pas encore défini', message: 'Bonjour, nous préparons une dot.', accord: 'oui', site: '', ...data };
  const r = await worker.fetch(new Request(origin + '/nzonzi/' + slug, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '203.0.113.' + (++ip), Cookie: familyCookie(db, f.email, f.nom) }, body: new URLSearchParams(f) }), env);
  if (r.status !== 303) return { status: r.status, html: await r.text() };
  return f.reference;
};

await api('/api/paiements/stripe', 'nzonzi', 'POST', { action: 'onboard' });
await page('/partenaire?stripe=retour', 'nzonzi');
const cron = async days => {
  travel(days);
  const waits = [];
  await worker.scheduled({}, env, { waitUntil: p => waits.push(p) });
  await Promise.all(waits);
  Date.now = realNow;
};
const accept = async (reference, date) => {
  const r = await api('/api/reservations', 'nzonzi', 'POST', { action: 'accept', reference, date, base: '300' });
  assert.equal(r.status, 200);
  return (await r.json()).id;
};
const payNow = async id => {
  await form('/reservation/' + booking(id).token, { action: 'pay', part: 'balance', accord: 'oui' });
  assert.equal((await pay(booking(id).balance_session)).status, 200);
  assert.equal(booking(id).status, 'paid');
};
const refunded = (intent, amount) => worker.fetch(signed({ type: 'charge.refunded', livemode: false, data: { object: { payment_intent: intent, amount_refunded: amount } } }), env);
const invited = email => sent.filter(m => m.to[0].email === email && /Comment s’est passée votre cérémonie/.test(m.subject)).length;

// Avis : jamais après un refus, ni avant la cérémonie réservée.
const refused = await contact({ email: 'refus@example.test', date: isoDay(3) });
assert.equal((await api('/api/reservations', 'nzonzi', 'POST', { action: 'decline', reference: refused })).status, 200);
const undated = await contact({ email: 'sansdate@example.test' });
await accept(undated, isoDay(120));
const moved = await contact({ email: 'reporte@example.test', date: isoDay(5) });
const movedId = await accept(moved, isoDay(20));
await payNow(movedId);
await cron(8);
assert.equal(invited('refus@example.test'), 0);
assert.equal(invited('reporte@example.test'), 0, 'cérémonie reportée : pas encore');
await cron(23);
assert.equal(invited('reporte@example.test'), 1, 'invitation après la vraie date');
await cron(46);
assert.equal(invited('sansdate@example.test'), 0);

// Remboursement partiel : le webhook de Stripe arrive avant la fin du remboursement demandé dans l'admin.
const partial = await accept(await contact({ email: 'partiel@example.test', date: isoDay(5) }), isoDay(5));
await payNow(partial);
onRefund = async () => { await refunded(booking(partial).balance_intent, 10000); };
let r = await api('/api/admin/paiements', 'admin', 'POST', { id: partial, action: 'refund', amount: '100', reason: 5 });
assert.equal(r.status, 200);
assert.equal(booking(partial).balance_refunded, 10000);
assert.equal(booking(partial).status, 'paid');
onRefund = null;
r = await api('/api/admin/paiements', 'admin', 'POST', { id: partial, action: 'refund', amount: '50', reason: 5 });
assert.equal(booking(partial).balance_refunded, 15000);
// Totaux du nzonzi, sans acompte : 150 € restants moins 15 % de commission ; réservation reportée déjà versée (255 €).
assert.match(await page('/partenaire', 'nzonzi'), /à recevoir : <strong>127,50\s€<\/strong> · Déjà versé : <strong>255,00/);

// Double paiement : l'email à l'équipe dit la vérité si le remboursement échoue.
const twice = intent => worker.fetch(signed({ type: 'checkout.session.completed', livemode: false, data: { object: { id: 'cs_' + intent, payment_status: 'paid', payment_intent: intent, metadata: { booking_id: partial, part: 'balance' } } } }), env);
const refuse = message => () => new Response(JSON.stringify({ error: { message } }), { status: 400 });
sent.length = 0;
onRefund = refuse('Solde insuffisant');
assert.equal((await twice('pi_double1')).status, 200);
assert.deepEqual(sent.map(m => m.subject), ['À faire : paiement en double à rembourser']);
assert.match(sent[0].textContent, /pi_double1/);
sent.length = 0;
onRefund = refuse('Charge ch_1 has already been refunded.');
await twice('pi_double2');
assert.deepEqual(sent.map(m => m.subject), ['Paiement en double remboursé automatiquement']);
onRefund = null;

// Remboursement total fait dans Stripe : réservation close, la famille n'est plus sollicitée.
const outside = await accept(await contact({ email: 'stripe@example.test', date: isoDay(3) }), isoDay(3));
await payNow(outside);
await refunded(booking(outside).balance_intent, 10000);
assert.equal(booking(outside).status, 'paid', 'remboursement partiel : toujours payée');
await refunded(booking(outside).balance_intent, 30000);
assert.equal(booking(outside).status, 'refunded');
sent.length = 0;
await cron(6);
assert.equal(sent.filter(m => m.to[0].email === 'stripe@example.test').length, 0);

// Demande de plus de 12 mois : gardée tant que la réservation est en cours, supprimée sinon.
const long = await contact({ email: 'loin@example.test', date: isoDay(430) });
await accept(long, isoDay(430));
const old = await contact({ email: 'vieux@example.test' });
db.prepare('UPDATE contact_requests SET created_at = ? WHERE reference IN (?, ?)').run(new Date(Date.now() - 370 * day).toISOString(), long, old);
await contact({ email: 'nouveau@example.test' });
const kept = ref => db.prepare('SELECT COUNT(*) AS n FROM contact_requests WHERE reference = ?').get(ref).n;
assert.equal(kept(long), 1);
assert.equal(kept(old), 0);

// Date passée refusée, date du jour acceptée.
r = await contact({ email: 'passe@example.test', date: isoDay(-2) });
assert.equal(r.status, 400);
assert.match(r.html, /La date de la cérémonie est déjà passée/);
r = await contact({ email: 'passe@example.test', ceremonie: 'fiancailles', date_fiancailles: isoDay(-2) });
assert.equal(r.status, 400);
assert.equal(typeof await contact({ email: 'jour@example.test', date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()) }), 'string');

// Messagerie : numéros de tous les pays masqués, dates et prix lisibles.
const talk = '/echange/' + db.prepare('SELECT token FROM conversations WHERE reference = ?').get(undated).token;
const masks = async text => {
  db.prepare('DELETE FROM messages').run();
  assert.ok((await form(talk, { body: text })).status < 400, text);
  return db.prepare('SELECT * FROM messages').get();
};
for (const phone of ['06 12 34 56 78', '06/12/34/56/78', '06.12.34.56.78', '0470/12.34.56', '079 123 45 67', '+41 79 123 45 67', '07911 123456', '+44 7911 123456', '0151 23456789', '+49 151 23456789', '+352 621 123 456', '621 123 456', '+243 812 345 678', '+33 (0)6 12 34 56 78', '06 - 12 - 34 - 56 - 78']) {
  const row = JSON.stringify(await masks('Mon numéro : ' + phone + ' merci'));
  assert.ok(row.includes('[coordonnées masquées]') && !row.includes(phone.slice(-4)), phone + ' → ' + row);
}
for (const text of ['Rendez-vous le 05/12/2026 à 14h30, salle 12', 'Le 05/12/2026 14 h', 'Libre 05/12, 06/12, 07/12', 'Entre le 05/12/2026 et le 08/12/2026', 'Dates : 05/12/2026, 06/01/2027', 'Prix : 1 500 € ou 1 000 000 FC', '93400 Saint-Ouen, 2 rue du 8 mai 1945', 'De 08 h 00 à 10 h 30'])
  assert.ok(JSON.stringify(await masks(text)).includes(text), text);

// Adresses finissant par « / ».
const goes = async path => { const x = await worker.fetch(new Request(origin + path), env); return x.status === 301 ? x.headers.get('Location') : x.status; };
for (const path of ['/faq', '/contact', '/a-propos', '/cgu', '/nzonzi/' + slug]) assert.equal(await goes(path + '/'), path);
assert.equal(await goes('/faq/?utm_source=tiktok'), '/faq?utm_source=tiktok');
assert.equal(await goes('/nzonzi/'), '/nzonzi');
assert.equal(await goes('/'), 200);
assert.equal(await goes('//evil.example/'), 404);
assert.equal(await goes('/inconnue/'), 404);

// Admin : plus de mention d'acompte pour les nouvelles réservations ; lien lisible sur fond brun.
const admin = await page('/partenaire/admin', 'admin');
assert.doesNotMatch(admin, /en attente de l’acompte|solde bloqué/);
assert.match(await page('/nzonzi/' + slug), /\.family-who a\{white-space:nowrap;color:inherit\}/);

console.log('Bugs de l’audit : OK');
