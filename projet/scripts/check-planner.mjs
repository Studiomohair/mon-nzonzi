// Planner de la dot : boutique, achat (Stripe et Brevo simulés), lien personnel, enregistrement, corbeille, suppression, admin, langues.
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
  const p = Object.fromEntries(new URLSearchParams(init.body)), id = 'cs_test_' + (sessions.size + 1).toString().padStart(6, '0');
  const session = { id, url: 'https://checkout.stripe.com/c/pay/' + id, status: 'open', payment_status: 'unpaid', payment_intent: 'pi_' + (sessions.size + 1), metadata: { kind: p['metadata[kind]'], planner_id: p['metadata[planner_id]'] }, params: p };
  sessions.set(id, session);
  return new Response(JSON.stringify(session));
};
const closedEnv = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr', STRIPE_SECRET_KEY: 'sk_test_cle', STRIPE_WEBHOOK_SECRET: 'whsec_test', PAYMENTS_ENABLED: 'true', META_PIXEL_ID: '123456789012345', CF_WEB_ANALYTICS_TOKEN: 'a'.repeat(32) };
const env = { ...closedEnv, PLANNER_ENABLED: 'true' };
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
const order = (email, e = env, extra = {}, headers) => form('/boutique', { email, accord: 'oui', ...extra }, e, headers);

// ——— Vente fermée : rien de visible, rien d'achetable ———
for (const path of ['/boutique', '/boutique/essai']) assert.equal((await get(path, closedEnv)).status, 404, path);
assert.equal((await order('client@example.test', closedEnv)).status, 405);
assert.doesNotMatch(await (await get('/', closedEnv)).text(), /href="\/boutique"/);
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
assert.match(html, /19\s€/); assert.match(html, /index,follow/); assert.doesNotMatch(r.headers.get('X-Robots-Tag'), /noindex/);
assert.match(await (await get('/')).text(), /href="\/boutique">Boutique/);
assert.match(await (await get('/sitemap.xml')).text(), /mon-nzonzi\.fr\/boutique</);
assert.match(await (await get('/cgu')).text(), /id="planner"[\s\S]*renoncer à ce droit/);
assert.match(await (await get('/confidentialite')).text(), /Planner de la dot/);
// Exemple : sans achat, sans adresse d'enregistrement, et sans le guide complet (réservé aux acheteurs).
html = await (await get('/boutique/essai')).text();
assert.match(html, /"demo":true/); assert.match(html, /"api":""/);
assert.match(html, /Les fiançailles<\/strong> : la famille/); assert.doesNotMatch(html, /Remerciez, et ne répondez pas/);
for (const lang of ['en', 'de', 'nl']) assert.ok(!(await (await get('/boutique/essai', env, { Cookie: 'mnz_langue=' + lang })).text()).includes('Remerciez, et ne répondez pas'), lang);
// Commande : email, case, origine, robots.
assert.equal((await form('/boutique', { email: 'pas-un-email', accord: 'oui' })).status, 400);
assert.equal((await form('/boutique', { email: 'client@example.test' })).status, 400);
assert.equal((await order('client@example.test', env, { site: 'x' })).status, 400);
assert.equal((await order('client@example.test', env, {}, { Origin: 'https://pirate.example' })).status, 403);
assert.match(await (await form('/boutique', { email: '"><script>x</script>@a.fr', accord: 'oui' })).text(), /&quot;&gt;&lt;script/);
stripeOk = false;
assert.equal((await order('client@example.test')).status, 502);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM planners').get().n, 0);
stripeOk = true;
r = await order(' Client@Example.test ');
assert.equal(r.status, 303); assert.match(r.headers.get('Location'), /^https:\/\/checkout\.stripe\.com\//);
let session = sessions.get('cs_test_000001');
assert.equal(session.params['line_items[0][price_data][unit_amount]'], '1900');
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
assert.match(client[0].subject, /^\[TEST\] Votre planner de la dot est prêt/);
assert.match(client[0].textContent, /19,00\s€/); assert.match(client[0].textContent, /renoncé à votre droit de rétractation/);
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
assert.match(await (await get('/boutique/merci?session=cs_test_000002')).text(), /Ouvrir mon planner/);
assert.equal(row("email = 'retour@example.test'").status, 'active');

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
r = await post(api, { ops: [dot('ligne1'), dot('ligne2', { n: 'Sel' }), { op: 'dates', fian: '', dot: '2027-04-17' }] });
assert.deepEqual(await r.json(), { ok: true, refused: [] });
await Promise.all([post(api, { ops: [dot('ligne1', { p: 180.5, s: 'ok', m: true })] }), post(api, { ops: [dot('ligne2', { n: 'Sel fin' })] })]);
s = await state();
assert.deepEqual(s.items.filter(x => x.l === 'dot').map(x => [x.id, x.n, x.p, x.s]), [['ligne1', 'Chèvre', 180.5, 'ok'], ['ligne2', 'Sel fin', 0, 'todo']]);
assert.deepEqual(s.dates, { fian: '', dot: '2027-04-17' });
// Lignes invalides refusées une par une, les bonnes passent ; champs inconnus jetés.
r = await post(api, { ops: [dot('mal-1', { n: '' }), dot('mal-2', { e: -1 }), dot('mal-3', { g: 'zz' }), dot('mal-4', { s: 'x' }), dot('mal-5', { n: 'a'.repeat(200) }), dot('MAL 6'), { op: 'save', id: 'mal-7', l: 'autre', d: { n: 'x' } }, { op: 'dates', fian: '2027-02-31', dot: '' }, dot('bien-1', { intrus: 1 })] });
assert.equal((await r.json()).refused.length, 8);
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
db.prepare('UPDATE planners SET warned_at = ?, seen_at = ? WHERE id = ?').run(keep.warned_at, planner.paid_at, keep.id);
await cron(dotDay + 370 * day);
const erased = row(`id = '${keep.id}'`);
assert.equal(erased.status, 'deleted'); assert.equal(erased.email, ''); assert.equal(erased.amount_cents, 1900);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM planner_items WHERE planner_id = ?').get(keep.id).n, 0);

// Remboursement dans Stripe, suppression par la personne, email de lien réessayé.
await order('rembourse@example.test', env, { ip: 3 });
session = [...sessions.values()].at(-1); session.payment_status = 'paid'; mailOk = false;
await webhook({ type: 'checkout.session.completed', data: { object: session } });
assert.equal(row("email = 'rembourse@example.test'").mail_at, null);
mailOk = true; sent.length = 0; await cron(Date.now());
assert.equal(sent.filter(m => m.to[0].email === 'rembourse@example.test').length, 1);
const back = row("email = 'rembourse@example.test'").token;
await webhook({ type: 'charge.refunded', data: { object: { payment_intent: session.payment_intent, amount_refunded: 500 } } });
assert.equal((await get('/planner/' + back)).status, 200);
await webhook({ type: 'charge.refunded', data: { object: { payment_intent: session.payment_intent, amount_refunded: 1900 } } });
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
// Trop d'essais depuis une même connexion.
for (let i = 0; i < 8; i++) await order(`robot${i}@example.test`, env, { ip: 9 });
assert.equal((await order('robot9@example.test', env, { ip: 9 })).status, 429);

// ——— Admin ———
const admin = { 'oai-authenticated-user-id': 'a', 'oai-authenticated-user-email': 'admin@example.test' };
assert.equal((await get('/api/admin/boutique')).status, 401);
assert.equal((await get('/api/admin/boutique', env, { ...admin, 'oai-authenticated-user-email': 'x@example.test' })).status, 403);
assert.match(await (await get('/partenaire/admin', closedEnv, admin)).text(), /data-panel="boutique"/);
sent.length = 0;
assert.deepEqual(await (await post('/api/admin/boutique', { action: 'offrir', email: 'ami@example.test' }, admin, closedEnv)).json(), { sent: true });
assert.match(sent[0].textContent, /vous offre/); assert.doesNotMatch(sent[0].textContent, /rétractation|Montant/);
assert.equal((await get('/planner/' + linkOf(sent[0]), closedEnv)).status, 200, 'un planner offert marche même vente fermée');
r = await (await get('/api/admin/boutique', env, admin)).json();
assert.equal(r.months.reduce((t, m) => t + m.sales, 0), 4); assert.equal(r.months.reduce((t, m) => t + m.cents, 0), 3 * 1900);
assert.ok(!JSON.stringify(r).includes(linkOf(sent[0])), 'l’admin ne voit pas les liens');
assert.equal((await post('/api/admin/boutique', { action: 'renvoyer', id: r.planners.find(p => p.email === 'ami@example.test').id }, admin)).status, 200);
assert.equal(sent.length, 2);

// ——— Langues : toutes les phrases du planner existent dans les trois dictionnaires ———
const phrases = new Set([...Object.values(content.planGroups), ...content.planModel.flatMap(m => [m.n, m.q]), ...content.planTasks.map(x => x[2]), ...content.planGuidePhrases(content.planGuide)]);
content.planDemoItems(text => { phrases.add(text); return text; });
for (const file of ['planner-client.js', 'planner.js']) {
  const source = readFileSync(new URL('../worker/' + file, import.meta.url), 'utf8');
  for (const m of source.matchAll(/(?<![\w.])(?:t|tr|table)\('((?:[^'\\]|\\.)*)'/g)) phrases.add(m[1]);
}
const browser = readFileSync(new URL('../worker/planner-client.js', import.meta.url), 'utf8');
for (const name of ['TABS', 'EVENTS', 'STATES', 'MONEY_STATES', 'LISTS']) for (const m of browser.match(new RegExp(`const ${name} = (\\{.*\\})`))[1].matchAll(/'([^']+)'/g)) phrases.add(m[1]);
for (const m of browser.matchAll(/titles: \['([^']+)', '([^']+)'\]/g)) { phrases.add(m[1]); phrases.add(m[2]); }
for (const m of readFileSync(new URL('../worker/planner.js', import.meta.url), 'utf8').matchAll(/table\('[^']+', \[([^\]]+)\]/g)) for (const w of m[1].matchAll(/'([^']+)'/g)) phrases.add(w[1]);
for (const w of ['Oui']) phrases.add(w);
for (const p of [...phrases]) if (!/[A-Za-zÀ-ÿ]/.test(p)) phrases.delete(p);
const shape = text => [...(text.match(/<\/?[a-z]+>/g) || []), ...(text.match(/\{[a-z]\}/g) || []).sort()].join();
for (const [name, words] of [['anglais', anglaisPlanner], ['allemand', allemandPlanner], ['néerlandais', neerlandaisPlanner]]) {
  assert.deepEqual([...phrases].filter(p => !words[p]), [], name + ' : phrases manquantes');
  assert.deepEqual(Object.keys(words).filter(k => !phrases.has(k)), [], name + ' : phrases inutiles');
  for (const [key, value] of Object.entries(words)) assert.equal(shape(value), shape(key), name + ' : ' + key);
}
// Boutique traduite, sans reste de français.
for (const [lang, words] of [['en', anglais], ['de', allemand], ['nl', neerlandais]]) {
  html = await (await get('/boutique', env, { Cookie: 'mnz_langue=' + lang })).text();
  assert.ok(html.includes(words['Acheter le planner']), lang);
  assert.doesNotMatch(html, /Préparez|Acheter|Votre email|Vous (?:essayez|achetez|recevez)|Rien ne se perd|renonce/, lang);
}
console.log('Planner : boutique, achat, lien personnel, enregistrement, corbeille, suppression, admin et langues validés.');
