// Planners homme et couple : boutique, achat (Stripe et Brevo simulés), lien personnel, enregistrement, corbeille, suppression, admin, langues.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../dist/server/index.js';
import { createTestDb } from './d1-test-db.mjs';
import * as content from '../worker/planner-content.js';
import { anglais, anglaisPlanner } from '../worker/anglais.js';
import { allemand, allemandPlanner } from '../worker/allemand.js';
import { neerlandais, neerlandaisPlanner } from '../worker/neerlandais.js';

const { db, DB } = createTestDb();
const origin = 'https://test.example';
const sent = [], sessions = new Map();
let mailOk = true, stripeOk = true;
globalThis.fetch = async (url, init = {}) => {
  if (url === 'https://api.brevo.com/v3/smtp/email') { if (!mailOk) return new Response('{}', { status: 500 }); sent.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); }
  assert.ok(url.startsWith('https://api.stripe.com/v1/checkout/sessions'), url);
  if (!stripeOk) return new Response(JSON.stringify({ error: { message: 'panne' } }), { status: 500 });
  if (init.method === 'GET') return new Response(JSON.stringify(sessions.get(url.split('/').at(-1))));
  assert.equal(init.headers['Stripe-Version'], '2026-09-30.endive'); assert.doesNotMatch(decodeURIComponent(init.body), /(^|&)payment_method_types/); assert.match(decodeURIComponent(init.body), /allowed_payment_method_types\[0\]=card/);
  const p = Object.fromEntries(new URLSearchParams(init.body)), id = 'cs_test_' + (sessions.size + 1).toString().padStart(6, '0');
  const session = { id, url: 'https://checkout.stripe.com/c/pay/' + id, status: 'open', payment_status: 'unpaid', payment_intent: 'pi_' + (sessions.size + 1), metadata: { kind: p['metadata[kind]'], planner_id: p['metadata[planner_id]'] }, params: p };
  sessions.set(id, session);
  return new Response(JSON.stringify(session));
};
const files = new Map();
const BUCKET = {
  async put(key, body, meta) { files.set(key, { body: new Uint8Array(body), httpMetadata: meta.httpMetadata }); }, async get(key) { return files.get(key) || null; },
  async delete(keys) { for (const key of [keys].flat()) files.delete(key); }, async list({ prefix }) { return { objects: [...files.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) }; },
};
const closedEnv = { DB, BUCKET, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr', STRIPE_SECRET_KEY: 'sk_test_cle', STRIPE_WEBHOOK_SECRET: 'whsec_test', PAYMENTS_ENABLED: 'true', META_PIXEL_ID: '123456789012345', CF_WEB_ANALYTICS_TOKEN: 'a'.repeat(32) };
const liveEnv = { ...closedEnv, PLANNER_ENABLED: 'true' };
const env = { ...liveEnv, PLANNER_DEMO: 'true' }; // les exemples restent ouverts ici pour vérifier l'affichage du planner
const testEnv = { ...closedEnv, PLANNER_TEST_EMAILS: 'essai@example.test' };
const get = (path, e = env, headers = {}) => worker.fetch(new Request(origin + path, { headers: { 'User-Agent': 'Mozilla/5.0 test', ...headers } }), e);
const form = (path, data, e = env, headers = {}) => worker.fetch(new Request(origin + path, { method: 'POST', redirect: 'manual', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '192.0.2.' + (data.ip || 1), ...headers }, body: new URLSearchParams(data) }), e);
const post = (path, data, headers = {}, e = env) => worker.fetch(new Request(origin + path, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) }), e);
const webhook = (event, secret = 'whsec_test') => {
  const body = JSON.stringify({ livemode: false, ...event }), t = Math.floor(Date.now() / 1000);
  return worker.fetch(new Request(origin + '/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': `t=${t},v1=${createHmac('sha256', secret).update(t + '.' + body).digest('hex')}` }, body }), env);
};
const linkOf = mail => mail.textContent.match(/\/planner\/([A-Za-z0-9_-]{32})/)?.[1];
const row = where => db.prepare('SELECT * FROM planners WHERE ' + where).get();
const order = (email, e = env, extra = {}, headers) => form('/boutique', { planner: 'homme', email, accord: 'oui', ...extra }, e, headers);

// ——— Vente fermée : rien de visible, rien d'achetable ———
for (const path of ['/boutique', '/boutique/essai', '/boutique/essai/couple']) assert.equal((await get(path, closedEnv)).status, 404, path);
assert.equal((await order('client@example.test', closedEnv)).status, 405);
assert.doesNotMatch(await (await get('/', closedEnv)).text(), /href="\/boutique"|<section class="shop-teaser"/);
assert.doesNotMatch(await (await get('/sitemap.xml', closedEnv)).text(), /boutique/);
assert.doesNotMatch(await (await get('/cgu', closedEnv)).text(), /id="planner"/);
// En test : page visible par son adresse, non référencée ; achat réservé aux adresses de test.
let r = await get('/boutique', testEnv), html = await r.text();
assert.equal(r.status, 200);
assert.match(html, /Page en test/); assert.match(html, /noindex/); assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
assert.doesNotMatch(await (await get('/', testEnv)).text(), /href="\/boutique"/);
assert.equal((await order('client@example.test', testEnv)).status, 403);
assert.equal(sessions.size, 0);
// ——— Vente ouverte ———
r = await get('/boutique'); html = await r.text();
assert.match(html, />3,99\s€/); assert.match(html, />4,99\s€/); assert.match(html, />6,99\s€[\s\S]*au lieu de 8,98\s€/); assert.match(html, /index,follow/); assert.doesNotMatch(r.headers.get('X-Robots-Tag'), /noindex/);
// Accueil : bouton à côté de « Se connecter », encart avec les prix, lien en bas de page ; les autres pages ont le bouton sans l'encart.
html = await (await get('/')).text();
assert.match(html, /nav-shop" href="\/boutique">Boutique<\/a><details class="nav-login">/); assert.match(html, /<a href="\/boutique">Boutique<\/a><a href="\/blog">/);
assert.match(html, /<section class="shop-teaser"[\s\S]*Planner organisation dot[\s\S]*>3,99\s€<[\s\S]*Planner pour organiser votre mariage de A à Z avec votre conjoint[\s\S]*>4,99\s€<[\s\S]*Découvrir la boutique/);
html = await (await get('/blog')).text();
assert.match(html, /nav-shop"/); assert.doesNotMatch(html, /<section class="shop-teaser"/);
for (const lang of ['en', 'de', 'nl']) {
  html = (await (await get('/', env, { Cookie: 'mnz_langue=' + lang })).text()).match(/<section class="shop-teaser"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(html, /Découvrir|Préparez|Deux planners|Pour (le|vous)|Voir les/, lang); assert.ok(html.includes(`homme-accueil-${lang}.webp`), lang);
}
html = await (await get('/boutique')).text();
assert.match(await (await get('/sitemap.xml')).text(), /mon-nzonzi\.fr\/boutique</);
// Fiches produit pour Google : prix, description, envoi par email sans frais, pas de retour, et jamais d'avis inventé.
{
  const sheets = [...(await (await get('/boutique')).text()).matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(m => JSON.parse(m[1])).filter(d => d['@type'] === 'Product');
  assert.deepEqual(sheets.map(d => [d.offers.price, d.offers.priceCurrency]), [['3.99', 'EUR'], ['4.99', 'EUR']]);
  for (const d of sheets) {
    assert.ok(d.description.length > 50); assert.equal(d.review, undefined); assert.equal(d.aggregateRating, undefined);
    assert.equal(d.offers.shippingDetails.shippingRate.value, 0); assert.equal(d.offers.shippingDetails.shippingRate.currency, 'EUR');
    assert.match(d.offers.hasMerchantReturnPolicy.returnPolicyCategory, /MerchantReturnNotPermitted$/);
  }
}
assert.match(await (await get('/cgu')).text(), /id="planner"[\s\S]*renoncer à ce droit/);
assert.match(await (await get('/confidentialite')).text(), /<strong>Planners<\/strong>/);
assert.match(html, /value="homme" checked/); assert.match(await (await get('/boutique?planner=deux')).text(), /value="deux" checked/);
// Exemple : sans achat, sans adresse d'enregistrement, et sans le guide complet (réservé aux acheteurs).
// Plus d'essai gratuit sur le site : aucun lien, et les anciennes adresses mènent à la boutique.
for (const lang of ['fr', 'en', 'de', 'nl']) assert.doesNotMatch(await (await get('/boutique', liveEnv, { Cookie: 'mnz_langue=' + lang })).text(), /boutique\/essai|Essayer gratuitement|Essai gratuit|Vous essayez|Try it|Free trial|ostenlos (aus)?probieren|Gratis proberen/, lang);
for (const [path, to] of [['/boutique/essai?utm_source=pinterest', '/boutique?utm_source=pinterest&planner=homme'], ['/boutique/essai/couple', '/boutique?planner=couple']]) {
  const moved = await worker.fetch(new Request(origin + path, { redirect: 'manual' }), liveEnv); assert.equal(moved.status, 302); assert.equal(moved.headers.get('Location'), to);
}
html = await (await get('/boutique/essai')).text();
assert.match(html, /"demo":true/); assert.match(html, /"api":""/);
assert.match(html, /Les fiançailles<\/strong> : vous remettez une lettre/); assert.doesNotMatch(html, /Remerciez, et ne répondez pas/);
for (const lang of ['en', 'de', 'nl']) assert.ok(!(await (await get('/boutique/essai', env, { Cookie: 'mnz_langue=' + lang })).text()).includes('Remerciez, et ne répondez pas'), lang);
html = await (await get('/boutique/essai/couple')).text();
assert.match(html, /"kind":"couple"/); assert.match(html, /DJ Mokonzi/); assert.match(html, /"api":""/); assert.doesNotMatch(html, /Un devis écrit, avec la date/);
// Commande : planner choisi, email, case, origine, robots.
assert.equal((await form('/boutique', { planner: 'homme', email: 'pas-un-email', accord: 'oui' })).status, 400);
assert.equal((await form('/boutique', { planner: 'homme', email: 'client@example.test' })).status, 400);
assert.equal((await order('client@example.test', env, { site: 'x' })).status, 400);
for (const bad of ['', 'autre', 'constructor']) assert.equal((await order('client@example.test', env, { planner: bad })).status, 400, bad);
assert.equal((await order('client@example.test', env, {}, { Origin: 'https://pirate.example' })).status, 403);
assert.match(await (await form('/boutique', { planner: 'homme', email: '"><script>x</script>@a.fr', accord: 'oui' })).text(), /&quot;&gt;&lt;script/);
stripeOk = false;
{ // Raison donnée par Stripe : dans les journaux, et à l'écran seulement pour une adresse de test.
  const logs = [], real = console.error; console.error = (...x) => logs.push(x.join(' '));
  r = await order('client@example.test'); html = await r.text(); assert.equal(r.status, 502); assert.match(html, /momentanément indisponible/); assert.doesNotMatch(html, /panne|Détail pour le test/); assert.match(logs.join('\n'), /panne/);
  r = await order('essai@example.test', testEnv); assert.equal(r.status, 502); assert.match(await r.text(), /Détail pour le test : panne/);
  console.error = real;
}
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM planners').get().n, 0);
stripeOk = true;
r = await order(' Client@Example.test ');
assert.equal(r.status, 303); assert.match(r.headers.get('Location'), /^https:\/\/checkout\.stripe\.com\//);
let session = sessions.get('cs_test_000001');
assert.equal(session.params['line_items[0][price_data][unit_amount]'], '399');
assert.equal(session.params.customer_email, 'client@example.test');
assert.equal(session.params['payment_intent_data[transfer_group]'], undefined);
let planner = row("email = 'client@example.test'");
assert.equal(planner.status, 'pending'); assert.ok(planner.waiver_at);
assert.equal(sent.length, 0);
// Pas encore payé : lien fermé, page de retour prudente.
assert.equal((await get('/planner/' + planner.token)).status, 404);
assert.match(await (await get('/boutique/merci?session=' + session.id)).text(), /Paiement en cours de vérification/);
// Paiement confirmé par Stripe (deux fois) : un seul planner, un seul email.
assert.equal((await webhook({ type: 'checkout.session.completed', data: { object: { ...session, payment_status: 'paid' } } }, 'faux')).status, 400);
session.payment_status = 'paid';
for (let i = 0; i < 2; i++) assert.equal((await webhook({ type: 'checkout.session.completed', data: { object: session } })).status, 200);
planner = row("email = 'client@example.test'");
assert.equal(planner.status, 'active'); assert.equal(planner.stripe_intent, 'pi_1');
const client = sent.filter(m => m.to[0].email === 'client@example.test');
assert.equal(client.length, 1); assert.equal(sent.length, 2);
assert.match(client[0].subject, /^\[TEST\] Votre planner est prêt/);
assert.match(client[0].textContent, /3,99\s€/); assert.match(client[0].textContent, /renoncé à votre droit de rétractation/);
assert.ok(!sent.find(m => m.to[0].email === 'admin@example.test').textContent.includes(planner.token), 'le lien ne part pas à l’équipe');
const token = linkOf(client[0]);
assert.equal(token, planner.token);
html = await (await get('/boutique/merci?session=' + session.id)).text();
assert.ok(html.includes('/planner/' + token)); assert.doesNotMatch(html, /cloudflareinsights|mnz-consent/);
db.prepare("UPDATE planners SET paid_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(planner.id);
assert.ok(!(await (await get('/boutique/merci?session=' + session.id)).text()).includes(token), 'après 24 h, seul l’email donne le lien');
db.prepare('UPDATE planners SET paid_at = ? WHERE id = ?').run(planner.paid_at, planner.id);
// Retour sur le site avant le webhook : la session est vérifiée auprès de Stripe.
await order('retour@example.test', env, { ip: 2 });
sessions.get('cs_test_000002').payment_status = 'paid';
assert.match(await (await get('/boutique/merci?session=cs_test_000002')).text(), /Ouvrir mon planner organisation dot/);
assert.equal(row("email = 'retour@example.test'").status, 'active');
{ // Achat compté par Pinterest : cadre à part, vente réelle seulement, jamais la session, l'email ni le lien du planner.
  const pin = { ...env, PINTEREST_TAG_ID: '2612345678901' }, thanks = '/boutique/merci?session=cs_test_000002';
  assert.doesNotMatch(await (await get(thanks, pin)).text(), /mesure/, 'paiement de test');
  db.prepare("UPDATE planners SET livemode = 1 WHERE email = 'retour@example.test'").run();
  assert.doesNotMatch(await (await get(thanks)).text(), /mesure/, 'balise absente');
  const page = await (await get(thanks, pin)).text();
  assert.doesNotMatch(page, /pinimg|pintrk/);
  const src = page.match(/<iframe src="([^"]+)" referrerpolicy="no-referrer" hidden/)[1].replaceAll('&amp;', '&');
  assert.match(src, /^\/boutique\/mesure\?planner=homme&devise=eur&ref=[a-f0-9]{24}$/);
  const frame = await get(src, pin), code = await frame.text(), paid = row("email = 'retour@example.test'");
  assert.equal(frame.status, 200); assert.equal(frame.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  assert.match(frame.headers.get('Content-Security-Policy'), /script-src 'unsafe-inline' https:\/\/s\.pinimg\.com; .*frame-ancestors 'self'/);
  assert.match(code, /mnz_cookies=oui[\s\S]*'track','checkout',\{[^}]*"value":3\.99,"currency":"EUR"/);
  for (const secret of [paid.token, paid.order_id, 'cs_test', 'retour@', 'mnz-consent', 'cloudflareinsights', '/suivi']) assert.ok(!code.includes(secret), secret);
  for (const bad of ['', '?planner=homme&devise=eur&ref=x', '?planner=constructor&devise=eur&ref=' + 'a'.repeat(24)]) assert.equal((await get('/boutique/mesure' + bad, pin)).status, 404, bad);
  assert.equal((await get(src)).status, 404);
  assert.match(await (await get('/confidentialite', pin)).text(), /un numéro anonyme/); assert.doesNotMatch(await (await get('/confidentialite')).text(), /un numéro anonyme/);
  for (const lang of ['en', 'de', 'nl']) assert.doesNotMatch(await (await get('/confidentialite', pin, { Cookie: 'mnz_langue=' + lang })).text(), /un numéro anonyme/, lang);
  db.prepare("UPDATE planners SET livemode = 0 WHERE email = 'retour@example.test'").run();
}

// ——— Page du planner : privée, sans compteur extérieur ni pixel, tâches écrites d'avance ———
r = await get('/planner/' + token); html = await r.text();
assert.equal(r.status, 200);
assert.match(r.headers.get('X-Robots-Tag'), /noindex/); assert.match(r.headers.get('Cache-Control'), /no-store/);
assert.doesNotMatch(html, /cloudflareinsights|mnz-consent|googletagmanager/);
assert.match(html, /Remerciez, et ne répondez pas/);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM site_pages_daily WHERE path LIKE '/planner%' OR path LIKE '%merci%'").get().n, 0);
for (const bad of ['a'.repeat(32), 'x', token + 'a']) assert.equal((await get('/planner/' + bad)).status, 404);
const api = '/planner/' + token + '/api';
const state = async () => (await get(api)).json();
let s = await state();
assert.equal(s.items.length, content.planTasks.length); assert.ok(s.items.every(x => x.l === 'tasks' && !x.k));
// ——— Enregistrement ligne par ligne ———
const dot = (id, d = {}) => ({ op: 'save', id, l: 'dot', d: { n: 'Chèvre', g: 'mp', q: '1', z: '', w: '', e: 200, p: 0, s: 'todo', x: false, m: false, ...d } });
r = await post(api, { ops: [dot('ligne1'), dot('ligne2', { n: 'Sel' }), { op: 'dates', dates: { fian: '', dot: '2027-04-17' }, names: '' }] });
assert.deepEqual(await r.json(), { ok: true, refused: [] });
await Promise.all([post(api, { ops: [dot('ligne1', { p: 180.5, s: 'ok', m: true })] }), post(api, { ops: [dot('ligne2', { n: 'Sel fin' })] })]);
s = await state();
assert.deepEqual(s.items.filter(x => x.l === 'dot').map(x => [x.id, x.n, x.p, x.s]), [['ligne1', 'Chèvre', 180.5, 'ok'], ['ligne2', 'Sel fin', 0, 'todo']]);
assert.deepEqual(s.dates, { fian: '', dot: '2027-04-17' });
// Lignes invalides refusées une par une, les bonnes passent ; champs inconnus jetés.
r = await post(api, { ops: [dot('mal-1', { n: '' }), dot('mal-2', { e: -1 }), dot('mal-3', { g: 'zz' }), dot('mal-4', { s: 'x' }), dot('mal-5', { n: 'a'.repeat(200) }), dot('MAL 6'), { op: 'save', id: 'mal-7', l: 'autre', d: { n: 'x' } }, { op: 'dates', dates: { fian: '2027-02-31', dot: '' }, names: '' }, { op: 'save', id: 'mal-8', l: 'pro', d: { n: 'x', j: 'Salle', t: '', e: 0, p: 0, s: 'ok', d: '', h: '', g: false } }, dot('bien-1', { intrus: 1 })] });
assert.equal((await r.json()).refused.length, 9);
assert.ok(!('intrus' in (await state()).items.find(x => x.id === 'bien-1')));
assert.equal((await state()).dates.dot, '2027-04-17');
assert.equal((await post(api, { ops: [dot('ligne3')] }, { Origin: 'https://pirate.example' })).status, 403);
assert.equal((await post(api, { ops: [] })).status, 400);
assert.equal((await post(api, null)).status, 400);
// Suppression, corbeille, remise en place.
const gone = { ...dot('ligne2', { n: 'Sel fin' }), op: 'delete' };
await post(api, { ops: [gone] }); s = await state();
assert.ok(!s.items.some(x => x.id === 'ligne2')); assert.equal(s.trash[0].n, 'Sel fin');
await post(api, { ops: [dot('ligne2', { n: 'Sel fin' })] }); s = await state();
assert.ok(s.items.some(x => x.id === 'ligne2')); assert.equal(s.trash.length, 0);
await post(api, { ops: [gone] });
// Isolation : le lien d'un autre planner ne voit rien et n'écrase rien.
const other = '/planner/' + row("email = 'retour@example.test'").token + '/api';
await post(other, { ops: [dot('ligne1', { n: 'Autre famille' })] });
assert.equal((await state()).items.find(x => x.id === 'ligne1').n, 'Chèvre');
// Copie à télécharger, formules neutralisées.
await post(api, { ops: [dot('formule', { n: '=1+1;"x"' })] });
r = await get('/planner/' + token + '/copie.csv'); const csv = await r.text();
assert.match(r.headers.get('Content-Disposition'), /attachment/);
assert.match(csv, /"'=1\+1;""x"""/); assert.match(csv, /Côté maman;Chèvre;1;;;200;180,5;Oui;Prêt/); assert.doesNotMatch(csv, /Sel fin/);
// Limite de lignes : les anciennes restent modifiables.
const many = db.prepare("INSERT INTO planner_items VALUES (?, ?, 'bud', '{\"n\":\"x\",\"e\":0,\"p\":0}', '', '', NULL)");
for (let i = 0; i < 1000; i++) many.run(planner.id, 'masse-' + i);
assert.deepEqual((await (await post(api, { ops: [dot('trop-1'), dot('ligne1')] })).json()).refused, ['trop-1']);
db.prepare("DELETE FROM planner_items WHERE id LIKE 'masse-%'").run();
// ——— Lien perdu : même réponse pour une adresse inconnue, un email toutes les 10 minutes ———
sent.length = 0;
const known = await (await form('/boutique/lien', { email: 'client@example.test' })).text();
const unknown = await (await form('/boutique/lien', { email: 'inconnu@example.test' })).text();
await form('/boutique/lien', { email: 'client@example.test' });
assert.equal(known, unknown); assert.equal(sent.length, 1); assert.equal(linkOf(sent[0]), token);
// Changer le lien : adresse de l'achat exigée ; si l'email ne part pas, l'ancien lien reste bon.
assert.equal((await post(api, { action: 'rotate', email: 'pirate@example.test' })).status, 403);
mailOk = false;
assert.equal((await post(api, { action: 'rotate', email: 'client@example.test' })).status, 503);
assert.equal((await get('/planner/' + token)).status, 200);
mailOk = true; sent.length = 0;
assert.equal((await post(api, { action: 'rotate', email: 'Client@example.test' })).status, 200);
const next = linkOf(sent[0]);
assert.notEqual(next, token); assert.equal((await get('/planner/' + token)).status, 404); assert.equal((await get('/planner/' + next)).status, 200);
assert.equal((await get(api)).status, 404);

// ——— Tâche quotidienne ———
const cron = async at => { const real = Date.now; Date.now = () => at; try { const waits = []; await worker.scheduled({}, { ...env }, { waitUntil: p => waits.push(p) }); await Promise.all(waits); } finally { Date.now = real; } };
const day = 864e5, base = Date.now();
await cron(base + 31 * day);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM planner_items WHERE deleted_at IS NOT NULL').get().n, 0, 'corbeille vidée après 30 jours');
assert.ok((await (await get('/planner/' + next + '/api')).json()).items.length);
// Dot le 17/04/2027 : pas d'email avant le 18/03/2028 environ, puis suppression 30 jours plus tard.
const dotDay = Date.parse('2027-04-17T09:00:00Z');
sent.length = 0;
await cron(dotDay + 330 * day);
assert.ok(!sent.some(m => m.to[0].email === 'client@example.test'));
await cron(dotDay + 337 * day); await cron(dotDay + 340 * day);
assert.equal(sent.filter(m => m.to[0].email === 'client@example.test' && /bientôt supprimé/.test(m.subject)).length, 1);
const keep = row("email = 'client@example.test'");
await get('/planner/' + next + '/api');
assert.equal(row(`id = '${keep.id}'`).warned_at, null, 'une visite annule la suppression');
// La copie compte aussi comme une visite. La page seule ne compte pas (robots des messageries) : c'est son code qui lit les données dès l'ouverture.
db.prepare('UPDATE planners SET warned_at = ?, seen_at = NULL WHERE id = ?').run(keep.warned_at, keep.id);
assert.match(await (await get('/planner/' + next)).text(), /draw\(\); flush\(\); pull\(\);/); assert.equal(row(`id = '${keep.id}'`).seen_at, null);
await get('/planner/' + next + '/copie.csv');
assert.deepEqual([row(`id = '${keep.id}'`).warned_at, Boolean(row(`id = '${keep.id}'`).seen_at)], [null, true], 'la copie annule la suppression');
db.prepare('UPDATE planners SET warned_at = ?, seen_at = ? WHERE id = ?').run(keep.warned_at, planner.paid_at, keep.id);
await cron(dotDay + 370 * day);
const erased = row(`id = '${keep.id}'`);
assert.equal(erased.status, 'deleted'); assert.equal(erased.email, ''); assert.equal(erased.amount_cents, 399);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM planner_items WHERE planner_id = ?').get(keep.id).n, 0);

// Remboursement dans Stripe, suppression par la personne, email de lien réessayé.
await order('rembourse@example.test', env, { ip: 3 });
session = [...sessions.values()].at(-1); session.payment_status = 'paid'; mailOk = false;
await webhook({ type: 'checkout.session.completed', data: { object: session } });
assert.equal(row("email = 'rembourse@example.test'").mail_at, null);
mailOk = true; sent.length = 0; await cron(Date.now());
assert.equal(sent.filter(m => m.to[0].email === 'rembourse@example.test').length, 1);
const back = row("email = 'rembourse@example.test'").token;
await webhook({ type: 'charge.refunded', data: { object: { payment_intent: session.payment_intent, amount_refunded: 200 } } });
assert.equal((await get('/planner/' + back)).status, 200);
await webhook({ type: 'charge.refunded', data: { object: { payment_intent: session.payment_intent, amount_refunded: 399 } } });
assert.equal((await get('/planner/' + back)).status, 410);
await order('efface@example.test', env, { ip: 4 }, { Cookie: 'mnz_langue=nl' });
session = [...sessions.values()].at(-1); session.payment_status = 'paid'; sent.length = 0;
await webhook({ type: 'checkout.session.completed', data: { object: session } });
// Achat en néerlandais : email et tâches dans cette langue.
const dutch = sent.find(m => m.to[0].email === 'efface@example.test');
assert.doesNotMatch(dutch.subject + dutch.textContent + dutch.htmlContent, /Votre|Bonjour|Merci|Gardez|Vendeur|Montant/);
const mine = '/planner/' + linkOf(dutch) + '/api';
assert.equal((await (await get(mine)).json()).items[0].n, neerlandaisPlanner[content.planTasks[0][2]]);
assert.equal((await post(mine, { action: 'destroy', email: 'x@example.test' })).status, 403);
assert.equal((await post(mine, { action: 'destroy', email: 'efface@example.test' })).status, 200);
assert.equal((await get(mine)).status, 404);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM planners WHERE email = 'efface@example.test'").get().n, 0);
// ——— Planner mariage : ses listes, ses règles, sa copie ———
const buy = async (email, extra, ip) => { await order(email, env, { ip, ...extra }); const s = [...sessions.values()].at(-1); s.payment_status = 'paid'; sent.length = 0; await webhook({ type: 'checkout.session.completed', data: { object: s } }); return s; };
session = await buy('couple@example.test', { planner: 'couple' }, 5);
assert.equal(session.params['line_items[0][price_data][unit_amount]'], '499');
const duo = '/planner/' + linkOf(sent.find(m => m.to[0].email === 'couple@example.test'));
html = await (await get(duo)).text();
assert.match(html, /Notre mariage/); assert.match(html, /Un devis écrit, avec la date/); assert.doesNotMatch(html, /Remerciez, et ne répondez pas/);
const pro = (id, d = {}) => ({ op: 'save', id, l: 'pro', d: { n: '', j: 'Salle', t: '06 00 00 00 01', m: 'salle@example.test', e: 2000, p: 500, s: 'ok', d: '2027-05-02', h: '10:00', g: true, ...d } });
const run = (id, d = {}) => ({ op: 'save', id, l: 'run', d: { n: 'Entrée des mariés', h: '20:40', g: 'soiree', w: 'DJ', ...d } });
const inv = (id, d = {}) => ({ op: 'save', id, l: 'inv', d: { n: 'Collègues', s: 'couple', nb: 12, r: 'oui', tb: '3', ...d } });
r = await post(duo + '/api', { ops: [pro('pro-1'), run('run-1'), run('run-2', { n: 'Fin', h: '04:00' }), inv('inv-1'), { op: 'dates', dates: { mairie: '2027-06-04', eglise: '', soiree: '2027-06-05' }, names: ' Merveille et Jonathan ' }] });
assert.deepEqual((await r.json()).refused, []);
s = await (await get(duo + '/api')).json();
assert.equal(s.items.filter(x => x.l === 'tasks').length, content.planCoupleTasks.length); assert.ok(s.items.filter(x => x.l === 'tasks').every(x => ['couple', 'lui', 'elle'].includes(x.w)));
assert.deepEqual([s.dates, s.names], [{ mairie: '2027-06-04', eglise: '', soiree: '2027-06-05' }, 'Merveille et Jonathan']);
assert.equal(row("email = 'couple@example.test'").last_date, '2027-06-05');
const wrong = [pro('w1', { j: 'Autre métier' }), pro('w2', { d: 'demain' }), pro('w3', { h: '25:00' }), pro('w4', { s: 'x' }), run('w5', { h: '' }), run('w6', { g: 'dot' }), run('w7', { n: '' }), inv('w8', { nb: 1.5 }), inv('w9', { nb: -1 }), inv('w10', { r: 'x' }), dot('w11'), { op: 'dates', dates: { mairie: 'x' }, names: '' }, { op: 'dates', dates: {}, names: 'a'.repeat(81) }];
assert.equal((await (await post(duo + '/api', { ops: wrong })).json()).refused.length, wrong.length);
const table = await (await get(duo + '/copie.csv')).text();
assert.match(table, /Salle;;;06 00 00 00 01;salle@example\.test;;Réservé;Oui;2000;500;2027-05-02;10:00/); assert.match(table, /20:40;Entrée des mariés;DJ[\s\S]*04:00;Fin/); assert.match(table, /Invités du couple;Collègues;12;Confirmé;3/);
// ——— Documents d'un prestataire : gardés tels quels, privés, avec corbeille ———
const pdf = new TextEncoder().encode('%PDF-1.4 contrat signé'), photo = Uint8Array.from([255, 216, 255, 1, 2]);
const upload = (path, item, body, { type = 'contrat', name = 'Contrat salle.pdf', from = origin, e = env, method = 'PUT' } = {}) => worker.fetch(new Request(origin + path + '/fichiers?' + new URLSearchParams({ ligne: item, type, nom: name }), { method, headers: { Origin: from }, body }), e);
assert.match(html, /"docs":"\/planner\/[^"]+\/fichiers"/);
r = await upload(duo, 'pro-1', pdf); assert.equal(r.status, 200);
const contract = (await r.json()).file;
assert.deepEqual([contract.i, contract.k, contract.n, contract.s, contract.x], ['pro-1', 'contrat', 'Contrat salle.pdf', pdf.length, '']);
r = await get(duo + '/fichiers/' + contract.id);
assert.deepEqual(new Uint8Array(await r.arrayBuffer()), pdf, 'le fichier rendu est identique');
assert.equal(r.headers.get('Content-Type'), 'application/pdf'); assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff'); assert.match(r.headers.get('Cache-Control'), /no-store/); assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
// Refus : autre origine, page déguisée en PDF, trop lourd, type ou prestataire inconnu, planner organisation dot.
assert.equal((await upload(duo, 'pro-1', pdf, { from: 'https://pirate.example' })).status, 403);
assert.equal((await upload(duo, 'pro-1', new TextEncoder().encode('<script>x</script>'))).status, 415);
assert.equal((await upload(duo, 'pro-1', new Uint8Array(10 * 1024 * 1024 + 1))).status, 413);
assert.equal((await upload(duo, 'pro-1', pdf, { type: 'constructor' })).status, 400);
for (const bad of ['inconnu', 'run-1']) assert.equal((await upload(duo, bad, pdf)).status, 404, bad);
assert.equal((await upload('/planner/' + next, 'ligne1', pdf)).status, 404, 'lien fermé');
assert.equal((await upload(duo, 'pro-1', pdf, { e: { ...env, BUCKET: undefined } })).status, 503);
const image = (await (await upload(duo, 'pro-1', photo, { type: 'devis', name: '../a"b\r\n<img>.jpg' })).json()).file;
assert.equal(image.n, '..a"b<img>.jpg'); assert.match((await get(duo + '/fichiers/' + image.id)).headers.get('Content-Disposition'), /^inline; filename\*=UTF-8''[\w.%-]+$/);
assert.equal(files.size, 2);
assert.match(await (await get(duo + '/copie.csv')).text(), /Contrat signé \(\d{4}-\d\d-\d\d\) Contrat salle\.pdf/);
// Corbeille : retiré, remis, puis effacé pour de bon après 30 jours, comme les documents d'un prestataire supprimé.
await post(duo + '/api', { ops: [{ op: 'file', id: contract.id, gone: true }] });
assert.equal((await get(duo + '/fichiers/' + contract.id)).status, 404);
await post(duo + '/api', { ops: [{ op: 'file', id: contract.id, gone: false }] });
assert.equal((await get(duo + '/fichiers/' + contract.id)).status, 200);
assert.deepEqual((await (await post(duo + '/api', { ops: [{ op: 'file', id: 'inconnu', gone: true }] })).json()).refused, ['inconnu']);
await post(duo + '/api', { ops: [{ op: 'file', id: image.id, gone: true }] });
await cron(Date.now() + 29 * day); assert.equal(files.size, 2);
await cron(Date.now() + 31 * day); assert.equal(files.size, 1);
await post(duo + '/api', { ops: [{ ...pro('pro-1'), op: 'delete' }] });
await cron(Date.now() + 29 * day); assert.equal(files.size, 1);
await cron(Date.now() + 31 * day); assert.equal(files.size, 0); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM planner_files').get().n, 0);
// Tout effacer enlève aussi les fichiers ; si le stockage ne répond pas, rien n'est annoncé comme effacé.
await post(duo + '/api', { ops: [pro('pro-2')] }); await upload(duo, 'pro-2', pdf); files.set('planner-files/autre/x', {});
const erase = e => post(duo + '/api', { action: 'destroy', email: 'couple@example.test' }, {}, e);
assert.equal((await erase({ ...env, BUCKET: { ...BUCKET, list: async () => { throw new Error('panne'); } } })).status, 503); assert.equal((await get(duo)).status, 200);
assert.equal((await erase(env)).status, 200); assert.deepEqual([...files.keys()], ['planner-files/autre/x']);
// ——— Les deux planners : un paiement, un email, deux liens séparés ———
session = await buy('deux@example.test', { planner: 'deux' }, 6);
assert.equal(session.params['line_items[0][price_data][unit_amount]'], '699');
const both = sent.filter(m => m.to[0].email === 'deux@example.test');
assert.equal(both.length, 1); assert.match(both[0].textContent, /6,99\s€/);
const pair = db.prepare("SELECT * FROM planners WHERE email = 'deux@example.test' ORDER BY kind DESC").all();
assert.deepEqual(pair.map(p => [p.kind, p.status, p.amount_cents]), [['homme', 'active', 310], ['couple', 'active', 389]]);
assert.notEqual(pair[0].token, pair[1].token); assert.ok(pair.every(p => p.mail_at && both[0].textContent.includes(p.token)));
html = await (await get('/boutique/merci?session=' + session.id)).text();
assert.ok(pair.every(p => html.includes('/planner/' + p.token)));
await post('/planner/' + pair[0].token + '/api', { ops: [dot('secret-1', { n: 'Costume du père' })] });
html = await (await get('/planner/' + pair[1].token)).text();
assert.ok(!html.includes('Costume du père') && !html.includes(pair[0].token), 'la liste de la dot et son lien n’apparaissent pas dans le planner mariage');
const refund = amount => webhook({ type: 'charge.refunded', data: { object: { payment_intent: session.payment_intent, amount_refunded: amount } } });
await refund(300);
assert.ok((await Promise.all(pair.map(p => get('/planner/' + p.token)))).every(x => x.status === 200), 'remboursement partiel : les deux restent ouverts');
await refund(699);
assert.ok((await Promise.all(pair.map(p => get('/planner/' + p.token)))).every(x => x.status === 410));
assert.equal(db.prepare("SELECT SUM(refunded_cents) AS n FROM planners WHERE email = 'deux@example.test'").get().n, 699);
// Trop d'essais depuis une même connexion.
for (let i = 0; i < 8; i++) await order(`robot${i}@example.test`, env, { ip: 9 });
assert.equal((await order('robot9@example.test', env, { ip: 9 })).status, 429);

// ——— Admin ———
const admin = { 'oai-authenticated-user-id': 'a', 'oai-authenticated-user-email': 'admin@example.test' };
assert.equal((await get('/api/admin/boutique')).status, 401);
assert.equal((await get('/api/admin/boutique', env, { ...admin, 'oai-authenticated-user-email': 'x@example.test' })).status, 403);
assert.match(await (await get('/partenaire/admin', closedEnv, admin)).text(), /data-panel="boutique"/);
sent.length = 0;
assert.equal((await post('/api/admin/boutique', { action: 'offrir', email: 'ami@example.test', kind: 'x' }, admin)).status, 400);
assert.deepEqual(await (await post('/api/admin/boutique', { action: 'offrir', email: 'ami@example.test', kind: 'couple' }, admin, closedEnv)).json(), { sent: true });
assert.match(sent[0].textContent, /vous offre/); assert.doesNotMatch(sent[0].textContent, /rétractation|Montant/);
assert.equal((await get('/planner/' + linkOf(sent[0]), closedEnv)).status, 200, 'un planner offert marche même vente fermée');
r = await (await get('/api/admin/boutique', env, admin)).json();
assert.equal(r.months.reduce((t, m) => t + m.sales, 0), 6); assert.equal(r.months.reduce((t, m) => t + m.cents, 0), 3 * 399 + 499, 'remboursements déduits');
assert.equal(r.planners.find(p => p.email === 'ami@example.test').name, 'Planner mariage');
assert.ok(!JSON.stringify(r).includes(linkOf(sent[0])), 'l’admin ne voit pas les liens');
assert.equal((await post('/api/admin/boutique', { action: 'renvoyer', id: r.planners.find(p => p.email === 'ami@example.test').id }, admin)).status, 200);
assert.equal(sent.length, 2);

// ——— Rappels par email ———
{
  const today = new Date().toISOString().slice(0, 10), plus = n => new Date(Date.parse(today + 'T12:00:00Z') + n * day).toISOString().slice(0, 10), at = n => Date.parse(today + 'T08:00:00Z') + n * day;
  db.prepare('UPDATE planners SET remind = 0').run();
  sent.length = 0;
  await post('/api/admin/boutique', { action: 'offrir', email: 'rappel@example.test', kind: 'couple' }, admin);
  let link = linkOf(sent[0]);
  const api = '/planner/' + link + '/api', mine = () => sent.filter(m => /rappel@|moitie@/.test(m.to[0].email)), ops = async (...list) => (await post(api, { ops: list })).json();
  const data = await (await get(api)).json();
  assert.deepEqual(data.remind, { on: true, to: '' }, 'activés par défaut');
  const task = (id, n, o) => ({ op: 'save', id, l: 'tasks', d: { n, c: 'soiree', o, k: false, w: 'couple' } });
  await ops(...data.items.map(x => ({ op: 'delete', id: x.id, l: 'tasks', d: { n: x.n, c: x.c, o: x.o, k: x.k, w: x.w } })));
  sent.length = 0; await cron(at(8)); assert.equal(mine().length, 0, 'rien à dire, aucun email');
  const pro = { n: 'Saveurs <b>', j: 'Traiteur', t: '', m: '', ct: '', ad: '', no: '', e: 4200, p: 1200, s: 'ok', d: plus(24), h: '', g: true };
  assert.deepEqual((await ops({ op: 'dates', dates: { mairie: '', eglise: plus(60), soiree: plus(60) }, names: '' }, task('rappel-1', 'Essayer la robe', 48), task('rappel-2', 'Plus tard', 10), task('rappel-3', 'Choisir le DJ', 59), { op: 'save', id: 'rappel-4', l: 'pro', d: pro })).refused, []);
  await cron(at(5)); assert.equal(mine().length, 0, 'une semaine d’attente');
  await cron(at(7)); await cron(at(7)); await cron(at(8));
  assert.equal(mine().length, 1, 'un seul email par semaine');
  assert.match(mine()[0].subject, /à faire cette semaine/); assert.match(mine()[0].textContent, /cette semaine\n- Essayer la robe, avant le [\s\S]*En retard\n- Choisir le DJ/); assert.doesNotMatch(mine()[0].textContent, /Plus tard|Saveurs/); assert.ok(mine()[0].textContent.includes(link));
  // Deuxième adresse : validée, un email chacun, retirée quand le lien change.
  assert.deepEqual((await ops({ op: 'remind', on: true, to: 'pas une adresse' })).refused, ['remind']); assert.deepEqual((await ops({ op: 'remind', on: 'oui', to: '' })).refused, ['remind']);
  await ops({ op: 'remind', on: true, to: 'Moitie@example.test' }, { op: 'save', id: 'rappel-1', l: 'tasks', d: { n: 'Essayer la robe', c: 'soiree', o: 48, k: true, w: 'couple' } });
  sent.length = 0; await cron(at(17)); assert.deepEqual(mine().map(m => m.to.map(x => x.email)), [['rappel@example.test'], ['moitie@example.test']]);
  assert.match(mine()[0].subject, /un paiement approche/); assert.match(mine()[0].textContent, /Saveurs <b> : 3\s000\s€ avant le/); assert.ok(!mine()[0].htmlContent.includes('Saveurs <b>'));
  sent.length = 0; await cron(at(18)); assert.equal(mine().length, 0); await cron(at(21)); assert.equal(mine().length, 2, 'trois jours avant un paiement');
  await ops({ op: 'save', id: 'rappel-4', l: 'pro', d: { ...pro, p: 4200 } });
  assert.equal((await post(api, { action: 'rotate', email: 'rappel@example.test' })).status, 200);
  link = db.prepare("SELECT token, remind_to FROM planners WHERE email = 'rappel@example.test'").get(); assert.equal(link.remind_to, '');
  // Cérémonie : 30 jours, 7 jours, la veille. Une panne d'email est rattrapée le lendemain.
  mailOk = false; await cron(at(30)); mailOk = true;
  sent.length = 0; await cron(at(31)); assert.equal(mine().length, 1); assert.match(mine()[0].subject, /Église, Soirée : dans 29 jours/);
  sent.length = 0; await cron(at(53)); assert.match(mine()[0].subject, /dans 7 jours/); await cron(at(59)); assert.match(mine().at(-1).subject, /c’est demain/); await cron(at(61)); await cron(at(70)); assert.equal(mine().length, 2, 'plus rien après la cérémonie');
  // Arrêtés : aucun email.
  db.prepare("UPDATE planners SET reminded_at = NULL WHERE email = 'rappel@example.test'").run();
  assert.deepEqual((await (await post('/planner/' + link.token + '/api', { ops: [{ op: 'remind', on: false, to: '' }] })).json()).refused, []);
  sent.length = 0; await cron(at(53)); assert.equal(mine().length, 0, 'rappels arrêtés');
  // Langue du planner et planner organisation dot : pas de deuxième adresse, articles de la dot restants.
  await post('/api/admin/boutique', { action: 'offrir', email: 'rappel@example.test', kind: 'homme' }, admin);
  const groom = db.prepare("SELECT id, token FROM planners WHERE email = 'rappel@example.test' AND kind = 'homme'").get();
  db.prepare("UPDATE planners SET lang = 'de' WHERE id = ?").run(groom.id);
  r = await (await post('/planner/' + groom.token + '/api', { ops: [{ op: 'remind', on: true, to: 'moitie@example.test' }, { op: 'dates', dates: { fian: '', dot: plus(20) }, names: '' }, { op: 'save', id: 'dot-1', l: 'dot', d: { n: 'Pagne', g: 'pp', q: '', z: '', w: '', e: 0, p: 0, s: 'todo', x: false, m: false } }] })).json();
  assert.deepEqual(r.refused, ['remind']);
  sent.length = 0; await cron(at(13)); assert.match(mine()[0].subject, /in 7 Tagen/); assert.match(mine()[0].textContent, /Guten Tag[\s\S]*Brautpreis: 1[\s\S]*Meinen Brautpreis-Planer öffnen/); assert.doesNotMatch(mine()[0].textContent, /avant le|Vous recevez|jours/);
}

// ——— Livres sterling au Royaume-Uni ———
{
  const from = (country, path, headers = {}, init = {}) => { const q = new Request(origin + path, { redirect: 'manual', ...init, headers: { 'User-Agent': 'Mozilla/5.0 test', ...headers } }); Object.defineProperty(q, 'cf', { value: { country } }); return worker.fetch(q, env); };
  const en = { Cookie: 'mnz_langue=en' }, boot = page => JSON.parse(page.match(/id="plan-data"[^>]*>([^<]*)</)[1]);
  html = await (await from('GB', '/boutique', en)).text();
  for (const price of [/>£3\.49</, />£4\.49</, />£5\.99</, /£7\.98</, /Prices in pounds sterling/, /name="devise" value="gbp"/, /devise=eur#planners/]) assert.match(html, price);
  assert.doesNotMatch(html.replace(/<style[\s\S]*?<\/style>/g, ''), /\d\s?€/);
  for (const country of ['FR', 'BE', 'DE', 'US', 'XX']) { html = await (await from(country, '/boutique')).text(); assert.match(html, />3,99\s€/); assert.doesNotMatch(html, /£|devise=gbp/); }
  assert.match(await (await from('FR', '/boutique', en)).text(), /Prices in euros[\s\S]*devise=gbp#planners/);
  // Choix du visiteur : gardé dans les liens de la page et de l'exemple. Une devise inconnue est ignorée.
  html = await (await from('GB', '/boutique?devise=eur')).text(); assert.match(html, />3,99\s€/); assert.match(html, /planner=couple&amp;devise=eur#acheter/); assert.match(html, /planner=couple&amp;devise=eur#acheter"/);
  assert.match(await (await from('FR', '/boutique?devise=usd')).text(), />3,99\s€/);
  html = await (await from('GB', '/boutique/essai/couple', en)).text(); assert.equal(boot(html).currency, 'gbp'); assert.equal(boot(await (await from('FR', '/boutique/essai')).text()).currency, 'eur');
  // Paiement : la devise affichée est la devise payée, puis celle du planner, de l'email et de l'admin.
  const pay = (country, data, headers) => from(country, '/boutique', { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '192.0.2.77', ...headers }, { method: 'POST', body: new URLSearchParams({ accord: 'oui', ...data }) });
  assert.equal((await pay('GB', { email: 'uk@example.test', planner: 'deux', devise: 'gbp' }, en)).status, 303);
  const paid = [...sessions.values()].at(-1); assert.equal(paid.params['line_items[0][price_data][currency]'], 'gbp'); assert.equal(paid.params['line_items[0][price_data][unit_amount]'], '599');
  paid.payment_status = 'paid'; sent.length = 0; assert.equal((await webhook({ type: 'checkout.session.completed', data: { object: paid } })).status, 200);
  const mail = to => sent.find(m => m.to[0].email === to); assert.match(mail('uk@example.test').textContent, /£5\.99/); assert.match(mail('admin@example.test').subject, /£5\.99/); assert.doesNotMatch(mail('uk@example.test').textContent, /€/);
  const uk = db.prepare("SELECT * FROM planners WHERE email = 'uk@example.test' ORDER BY kind DESC").all(); assert.deepEqual(uk.map(p => [p.kind, p.currency, p.amount_cents]), [['homme', 'gbp', 265], ['couple', 'gbp', 334]]);
  const own = '/planner/' + uk[1].token; assert.equal(boot(await (await get(own, env, en)).text()).currency, 'gbp');
  // Copie à télécharger : colonnes dans la devise payée, dans les deux planners.
  for (const p of uk) for (const headers of [{}, en]) { const copy = await (await get('/planner/' + p.token + '/copie.csv', env, headers)).text(); assert.match(copy, /\(£\)/); assert.doesNotMatch(copy, /€/); }
  assert.match(table, /Prix total \(€\)/); assert.doesNotMatch(table, /£/);
  await pay('GB', { email: 'uk2@example.test', planner: 'homme', devise: 'eur' }); assert.equal([...sessions.values()].at(-1).params['line_items[0][price_data][currency]'], 'eur'); assert.match([...sessions.values()].at(-1).params.cancel_url, /devise=eur#acheter/);
  const books = await (await get('/api/admin/boutique', env, admin)).json(); assert.ok(books.months.some(m => m.currency === 'gbp' && m.cents === 599 && m.sales === 1)); assert.ok(books.months.some(m => m.currency === 'eur'));
  // Lien ouvert sur un appareil sans choix de langue : langue de l'achat, sans boucle si les cookies sont refusés.
  r = await get(own); assert.equal(r.status, 303); assert.equal(r.headers.get('Location'), `/langue/en?retour=${encodeURIComponent(own + '?langue=ok')}`);
  r = await get(r.headers.get('Location')); assert.equal(r.headers.get('Location'), own + '?langue=ok'); assert.match(r.headers.get('Set-Cookie'), /mnz_langue=en/);
  assert.equal((await get(own + '?langue=ok')).status, 200); assert.equal((await get(own, env, { Cookie: 'mnz_langue=fr' })).status, 200);
  // Planner offert en anglais : langue et livres.
  await post('/api/admin/boutique', { action: 'offrir', email: 'uk3@example.test', kind: 'homme', lang: 'en' }, admin); assert.deepEqual({ ...db.prepare("SELECT lang, currency FROM planners WHERE email = 'uk3@example.test'").get() }, { lang: 'en', currency: 'gbp' });
}

// ——— Captures et vidéos de la boutique ———
{
  const ASSETS = { async fetch(req) { try { return new Response(readFileSync(new URL('../public' + new URL(req.url).pathname, import.meta.url))); } catch { return new Response(null, { status: 404 }); } } }, media = { ...env, ASSETS };
  for (const lang of ['fr', 'en', 'de', 'nl']) {
    const page = await (await get('/boutique', media, { Cookie: 'mnz_langue=' + lang })).text(), links = new Set(page.match(/\/medias\/boutique\/[a-z0-9.-]+/g));
    assert.equal(links.size, 14, lang);
    for (const link of links) { assert.ok(link.includes(`-${lang}.`), link); assert.equal((await get(link, media)).status, 200, link); }
  }
  const film = '/medias/boutique/homme-fr.mp4', whole = new Uint8Array(await (await get(film, media)).arrayBuffer());
  r = await get(film, media, { Range: 'bytes=0-1' }); assert.equal(r.status, 206); assert.equal(r.headers.get('Content-Range'), `bytes 0-1/${whole.length}`); assert.equal(r.headers.get('Content-Type'), 'video/mp4'); assert.equal((await r.arrayBuffer()).byteLength, 2);
  r = await get(film, media, { Range: 'bytes=1000-' }); assert.deepEqual(new Uint8Array(await r.arrayBuffer()).slice(0, 9), whole.slice(1000, 1009));
  assert.equal((await get(film, media, { Range: 'bytes=999999999-' })).status, 416);
  for (const path of ['/medias/boutique/x-fr.mp4', '/medias/boutique/..%2f..%2fwrangler.toml', '/medias/']) assert.equal((await get(path, media)).status, 404, path);
  assert.equal((await get(film)).status, 404, 'sans stockage, pas d’erreur');
}

// ——— Langues : toutes les phrases du planner existent dans les trois dictionnaires ———
const phrases = new Set([...Object.values(content.planGroups), ...content.planModel.flatMap(m => [m.n, m.q]), ...content.planTasks.map(x => x[2]), ...content.planGuidePhrases(content.planGuide), ...content.planGuidePhrases(content.planCoupleGuide), ...content.planCoupleTasks.map(x => x.n), ...content.planTrades, ...Object.values(content.planMoments), ...content.planRun.flatMap(x => [x.n, x.w])]);
content.planDemoItems(text => { phrases.add(text); return text; });
content.planCoupleDemo(text => { phrases.add(text); return text; }, () => '');
for (const w of ['Planner organisation dot', 'Planner mariage', 'Planner pour organiser votre mariage de A à Z avec votre conjoint', 'Les deux planners']) phrases.add(w); // nom du produit sur la page de paiement Stripe
for (const file of ['planner-client.js', 'planner.js']) {
  const source = readFileSync(new URL('../worker/' + file, import.meta.url), 'utf8');
  for (const m of source.matchAll(/(?<![\w.])(?:t|tr|table)\('((?:[^'\\]|\\.)*)'/g)) phrases.add(m[1]);
}
const browser = readFileSync(new URL('../worker/planner-client.js', import.meta.url), 'utf8');
for (const name of ['TABS', 'EVENTS', 'STATES', 'MONEY_STATES', 'LISTS', 'WHO', 'PRO_STATES', 'REPLIES', 'SIDES', 'FILE_KINDS']) for (const m of browser.match(new RegExp(`const ${name} = (.*\\})`))[1].matchAll(/'([^']+)'/g)) phrases.add(m[1]);
for (const m of browser.matchAll(/titles: \['([^']+)', '([^']+)'\]/g)) { phrases.add(m[1]); phrases.add(m[2]); }
for (const m of readFileSync(new URL('../worker/planner.js', import.meta.url), 'utf8').matchAll(/table\('[^']+', \[([^\]]+)\]/g)) for (const w of m[1].matchAll(/'([^']+)'/g)) phrases.add(w[1]);
for (const w of ['Oui']) phrases.add(w);
for (const p of [...phrases]) if (!/[A-Za-zÀ-ÿ]/.test(p)) phrases.delete(p);
// Montants saisis à la main, selon les habitudes de chaque pays.
const num = new Function('return ' + browser.match(/const num = ([\s\S]*?\n  \});/)[1])();
for (const [text, value] of [['1 200', 1200], ['1.200', 1200], ['1,200', 1200], ['1.200,50', 1200.5], ['1,200.50', 1200.5], ['12,5', 12.5], ['€ 20', 20], ['', 0], ['-5', 0], ['9999999', 1e6]]) assert.equal(num(text), value, text);
const shape = text => [...(text.match(/<\/?[a-z]+>/g) || []), ...(text.match(/\{[a-z]\}/g) || []).sort()].join();
for (const [name, words] of [['anglais', anglaisPlanner], ['allemand', allemandPlanner], ['néerlandais', neerlandaisPlanner]]) {
  assert.deepEqual([...phrases].filter(p => !words[p]), [], name + ' : phrases manquantes');
  assert.deepEqual(Object.keys(words).filter(k => !phrases.has(k)), [], name + ' : phrases inutiles');
  for (const [key, value] of Object.entries(words)) assert.equal(shape(value), shape(key), name + ' : ' + key);
}
// Boutique et exemple couple traduits, sans reste de français.
for (const [lang, words] of [['en', anglais], ['de', allemand], ['nl', neerlandais]]) {
  html = await (await get('/boutique', env, { Cookie: 'mnz_langue=' + lang })).text();
  html = html.replace(/\/medias\/[a-z0-9./-]+/g, '');
  assert.ok(html.includes(words['Acheter les deux']), lang);
  assert.doesNotMatch(html, /Préparez|Acheter|Votre email|Vous (?:essayez|achetez|recevez)|Rien ne se perd|renonce|Pour vous|prestataires|à comparer|au lieu|Traiteur<\/b>.*Contrat/, lang);
  html = await (await get('/boutique/essai/couple', env, { Cookie: 'mnz_langue=' + lang })).text();
  assert.doesNotMatch(html.replace(/<script[\s\S]*?<\/script>/g, ''), /Notre mariage|Le guide du mariage|Mairie|Acheter le planner/, lang);
  const demo = JSON.parse(html.match(/id="plan-data"[^>]*>([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(demo.items.map(x => x.n).filter(n => /Réserver|Entrée|Famille|marié/.test(n)), [], lang);
}
console.log('Planner : boutique, achat, lien personnel, enregistrement, corbeille, suppression, rappels, admin et langues validés.');
