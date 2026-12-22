import { SITE_ORIGIN, adminEmails, catalogHeaders, escapeHtml, layout, legalInfo, mailButton, mailEnabled, plannerOpen, plannerVisible, sendMail, sha256 } from './catalog.js';
import { payChanges, payEuro, payHeaders, payJson, payLater, payLivemode, payPage, payReadJson, payRef, payToken, stripeCall, stripeMode } from './payments.js';
import { chosenLanguage, plannerDictionary } from './i18n.js';
import { planDemoItems, planGroups, planGuide, planGuidePhrases, planModel, planTasks } from './planner-content.js';

// ——— Boutique : planner homme (fiançailles + dot) ———
// 1. /boutique : page publique, sans compte. /boutique/essai : exemple à manipuler, rien n'est gardé.
// 2. Achat : un email, une case à cocher, puis la page sécurisée de Stripe (paiement unique, tout va sur le compte Mon Nzonzi).
// 3. Stripe confirme (webhook, ou retour sur /boutique/merci) : le planner s'ouvre et son lien personnel part par email.
// 4. /planner/<lien> : le planner. Qui a le lien peut lire et modifier. Aucun compte, aucun cookie.
// La vente reste fermée tant que PLANNER_ENABLED n'est pas "true" (voir DEPLOIEMENT.md) : /boutique répond 404,
// ou n'est ouverte qu'aux adresses de PLANNER_TEST_EMAILS. Les planners déjà ouverts marchent toujours.
export const PLAN_PRICE_CENTS = 1900;
const PLAN_KEEP_DAYS = 365;         // gardé au moins un an après la dot et la dernière visite
const PLAN_WARN_DAYS = 30;          // email envoyé 30 jours avant la suppression
const PLAN_BIN_DAYS = 30;           // corbeille
const PLAN_MAX_ITEMS = 1000;
const PLAN_DAY = 864e5;
const PLAN_CLIENT = /* PLANNER_CLIENT */ '';   // worker/planner-client.js, inséré au build
const PLAN_LOCALES = { fr: 'fr-FR', en: 'en-GB', de: 'de-DE', nl: 'nl-NL' };
const planEmail = value => String(value || '').trim().toLowerCase();
const planEmailOk = value => value.length <= 200 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(value);
const planPrice = () => payEuro(PLAN_PRICE_CENTS).replace(/[,.]00/, '');
const planTr = lang => { const words = plannerDictionary(lang); return text => words[text] || text; };
const planTestEmails = env => String(env?.PLANNER_TEST_EMAILS || '').split(',').map(planEmail).filter(Boolean);
const planCanBuy = (env, email) => Boolean(stripeMode(env)) && mailEnabled(env) && (plannerOpen(env) || planTestEmails(env).includes(email));

// ——— Données ———
const planItems = async (env, id) => {
  const { results } = await env.DB.prepare('SELECT id, list, data, deleted_at FROM planner_items WHERE planner_id = ? ORDER BY rowid').bind(id).all();
  const items = [], trash = [];
  for (const r of results) {
    let d; try { d = JSON.parse(r.data); } catch { continue; }
    if (r.deleted_at) trash.push({ id: r.id, l: r.list, ...d, at: r.deleted_at }); else items.push({ id: r.id, l: r.list, ...d });
  }
  return { items, trash: trash.sort((a, b) => b.at.localeCompare(a.at)) };
};
const planDate = value => value === '' || (/^20\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().startsWith(value)) ? value : null;
// Vérifie une ligne envoyée par le navigateur. Seuls les champs connus sont gardés ; null si la ligne est invalide.
function planClean(list, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  let bad = false;
  const text = (key, max) => { const v = input[key] ?? ''; if (typeof v !== 'string' || v.length > max) { bad = true; return ''; } return v.trim(); };
  const money = key => { const v = input[key] ?? 0; if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e6) { bad = true; return 0; } return Math.round(v * 100) / 100; };
  const one = (key, allowed) => { if (!allowed.includes(input[key])) bad = true; return input[key]; };
  const n = text('n', 160);
  if (!n) return null;
  const row = {
    tasks: () => { const o = input.o ?? null; if (o !== null && !(Number.isInteger(o) && Math.abs(o) <= 4000)) bad = true; return { n, c: one('c', ['fian', 'dot']), o, k: Boolean(input.k) }; },
    dot: () => ({ n, g: one('g', Object.keys(planGroups)), q: text('q', 60), z: text('z', 60), w: text('w', 80), e: money('e'), p: money('p'), s: one('s', ['todo', 'ok', 'given']), x: Boolean(input.x), m: Boolean(input.m) }),
    team: () => ({ n, f: text('f', 120), k: Boolean(input.k) }),
    bud: () => ({ n, e: money('e'), p: money('p') }),
    cot: () => ({ n, a: money('a'), k: Boolean(input.k) }),
  }[list]();
  return bad ? null : row;
}
const PLAN_LISTS = ['tasks', 'dot', 'team', 'bud', 'cot'];
// Écrit plusieurs lignes en une seule requête. deleted : date de mise à la corbeille, ou null.
async function planWrite(env, plannerId, rows, now = new Date().toISOString()) {
  if (!rows.length) return;
  await env.DB.prepare(`INSERT INTO planner_items (planner_id, id, list, data, created_at, updated_at, deleted_at)
    SELECT ?, json_extract(value, '$.id'), json_extract(value, '$.l'), json_extract(value, '$.data'), ?, ?, json_extract(value, '$.deleted') FROM json_each(?) WHERE true
    ON CONFLICT(planner_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at WHERE planner_items.list = excluded.list`)
    .bind(plannerId, now, now, JSON.stringify(rows.map(r => ({ id: r.id, l: r.l, data: JSON.stringify(r.d), deleted: r.deleted || null })))).run();
}
// Efface le contenu et l'email ; la ligne de vente (montant, date, référence Stripe) reste pour la comptabilité.
async function planErase(env, id, status, now = new Date().toISOString()) {
  await env.DB.prepare('DELETE FROM planner_items WHERE planner_id = ?').bind(id).run();
  await env.DB.prepare("UPDATE planners SET status = ?, email = '', token = ?, ip_hash = '', date_fian = '', date_dot = '', closed_at = COALESCE(closed_at, ?) WHERE id = ?").bind(status, 'x-' + id, now, id).run();
}

// ——— Emails ———
function planMail(row, subject, parts, extra = {}) {
  const lines = parts.filter(Boolean);
  const text = lines.map(p => p.href ? `${p.label} : ${p.href}` : p).join('\n\n');
  const html = lines.map(p => `<p style="margin:0 0 16px">${p.href ? mailButton(p.label, p.href) : escapeHtml(p)}</p>`).join('');
  return { to: [row.email], subject: (row.gift || row.livemode ? '' : '[TEST] ') + subject, text, html, lang: row.lang, ...extra };
}
const planLink = (row, origin) => ({ label: 'Ouvrir mon planner', href: origin + '/planner/' + row.token });
const PLAN_MAIL_CARE = 'Gardez cet email. Toute personne qui a ce lien peut lire et modifier votre planner : ne le partagez qu’avec des proches de confiance.';
const planReadyMail = (row, origin) => planMail(row, 'Votre planner de la dot est prêt', [
  'Bonjour,',
  row.gift ? 'L’équipe Mon Nzonzi vous offre le planner de la dot. Ce lien personnel l’ouvre sur votre téléphone et sur votre ordinateur, sans mot de passe.' : 'Merci pour votre achat. Ce lien personnel ouvre votre planner sur votre téléphone et sur votre ordinateur, sans mot de passe.',
  planLink(row, origin), PLAN_MAIL_CARE,
  !row.gift && 'Lien perdu ? Écrivez-nous, ou redemandez-le sur mon-nzonzi.fr/boutique avec cette adresse email.',
  !row.gift && `Montant payé : ${payEuro(row.amount_cents)}`, !row.gift && `Référence : ${payRef(row.id)}`,
  !row.gift && `Vendeur : ${legalInfo.tradeName}, SIRET ${legalInfo.siret}, mon-nzonzi.fr`,
  !row.gift && 'Comme vous l’avez demandé en payant, le planner est ouvert tout de suite et vous avez renoncé à votre droit de rétractation de 14 jours.',
  'L’équipe Mon Nzonzi',
]);
const planAgainMail = (row, origin) => planMail(row, 'Votre lien vers votre planner', ['Bonjour,', 'Voici le lien personnel de votre planner de la dot.', planLink(row, origin), PLAN_MAIL_CARE, 'Si vous n’avez rien demandé, ignorez cet email.', 'L’équipe Mon Nzonzi']);
const planRotateMail = (row, origin) => planMail(row, 'Le nouveau lien de votre planner', ['Bonjour,', 'Voici le nouveau lien de votre planner de la dot. L’ancien ne marche plus.', planLink(row, origin), PLAN_MAIL_CARE, 'L’équipe Mon Nzonzi']);
const planWarnMail = (row, origin) => planMail(row, 'Votre planner sera bientôt supprimé', ['Bonjour,', 'Vous n’avez pas ouvert votre planner de la dot depuis longtemps. Sans visite de votre part, il sera supprimé dans 30 jours, avec tout son contenu.', 'Ouvrez-le pour le garder un an de plus, ou pour télécharger votre copie.', planLink(row, origin), 'L’équipe Mon Nzonzi']);

// ——— Achat ———
// Paiement confirmé par Stripe : ouvre le planner une seule fois, même si Stripe prévient plusieurs fois.
export async function planMarkPaid(env, origin, session, ctx) {
  const id = session?.metadata?.planner_id;
  if (!id || session.payment_status !== 'paid') return false;
  const row = await env.DB.prepare("SELECT * FROM planners WHERE id = ? AND status = 'pending'").bind(id).first();
  if (!row) return false;
  const intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || '';
  const paid = await planOpen(env, row, intent);
  if (!paid) return false;
  await payLater(ctx, Promise.all([
    planSendReady(env, paid, origin),
    sendMail(env, { team: true, to: adminEmails(env), subject: `${row.livemode ? '' : '[TEST] '}Planner vendu : ${payEuro(row.amount_cents)}`, text: `Bonjour,\n\nUn planner de la dot vient d’être vendu (${payEuro(row.amount_cents)}, référence ${payRef(id)}).\n\nVoir les ventes : ${origin}/partenaire/admin#boutique\n\nMon Nzonzi` }),
  ]));
  return true;
}
async function planOpen(env, row, intent = '') {
  const now = new Date().toISOString(), tr = planTr(row.lang);
  // Tâches écrites d'avance (identifiants fixes : un second passage n'ajoute rien).
  await planWrite(env, row.id, planTasks.map(([c, o, n], i) => ({ id: 'tache-' + (i + 1), l: 'tasks', d: { n: tr(n), c, o, k: false } })), now);
  const done = await env.DB.prepare("UPDATE planners SET status = 'active', paid_at = ?, stripe_intent = ? WHERE id = ? AND status = 'pending'").bind(now, intent, row.id).run();
  return payChanges(done) ? { ...row, status: 'active', paid_at: now, stripe_intent: intent } : null;
}
async function planSendReady(env, row, origin) {
  const sent = await sendMail(env, planReadyMail(row, origin));
  if (sent) await env.DB.prepare('UPDATE planners SET mail_at = ? WHERE id = ?').bind(new Date().toISOString(), row.id).run();
  return sent;
}
// Remboursement fait dans Stripe : total remboursé = le planner se ferme (contenu effacé 30 jours plus tard).
export async function planRefunded(env, intent, refunded) {
  await env.DB.prepare('UPDATE planners SET refunded_cents = MAX(refunded_cents, ?) WHERE stripe_intent = ?').bind(refunded, intent).run();
  await env.DB.prepare("UPDATE planners SET status = 'refunded', closed_at = ? WHERE stripe_intent = ? AND status = 'active' AND refunded_cents >= amount_cents").bind(new Date().toISOString(), intent).run();
}
async function planOrder(request, env, url) {
  const form = new URLSearchParams(await request.text());
  const email = planEmail(form.get('email'));
  const fail = (error, status = 400) => payPage(planShop(env, { error, email }), status);
  if (form.get('site')) return fail('Votre commande n’a pas pu partir. Réessayez.');
  if (!planEmailOk(email)) return fail('Indiquez une adresse email valide.');
  if (form.get('accord') !== 'oui') return fail('Cochez la case pour continuer.');
  if (!planCanBuy(env, email)) return fail('La vente n’est pas encore ouverte.', 403);
  const now = new Date();
  const ipHash = await sha256((request.headers.get('CF-Connecting-IP') || '') + '|' + now.toISOString().slice(0, 10));
  const recent = await env.DB.prepare('SELECT COUNT(*) AS count FROM planners WHERE (ip_hash = ? OR email = ?) AND created_at > ?').bind(ipHash, email, new Date(now - 36e5).toISOString()).first();
  if (Number(recent?.count) >= 8) return fail('Trop d’essais. Réessayez dans une heure.', 429);
  const id = crypto.randomUUID(), lang = chosenLanguage(request) || 'fr';
  try {
    await env.DB.prepare('INSERT INTO planners (id, token, email, lang, livemode, amount_cents, ip_hash, waiver_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, payToken(), email, lang, payLivemode(env), PLAN_PRICE_CENTS, ipHash, now.toISOString(), now.toISOString()).run();
    const metadata = { kind: 'planner', planner_id: id };
    const session = await stripeCall(env, 'POST', '/checkout/sessions', {
      mode: 'payment', locale: lang, customer_email: email, client_reference_id: id, payment_method_types: ['card'],
      expires_at: Math.floor(now / 1000) + 3600,
      success_url: url.origin + '/boutique/merci?session={CHECKOUT_SESSION_ID}', cancel_url: url.origin + '/boutique#acheter',
      line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: PLAN_PRICE_CENTS, product_data: { name: planTr(lang)('Planner de la dot'), description: 'Mon Nzonzi · ' + payRef(id) } } }],
      payment_intent_data: { description: 'Mon Nzonzi · planner de la dot · ' + payRef(id), receipt_email: email, metadata },
      metadata,
    });
    await env.DB.prepare('UPDATE planners SET stripe_session = ? WHERE id = ?').bind(session.id, id).run();
    return new Response(null, { status: 303, headers: { ...payHeaders, Location: session.url } });
  } catch {
    await env.DB.prepare("DELETE FROM planners WHERE id = ? AND status = 'pending' AND stripe_session IS NULL").bind(id).run().catch(() => {});
    return fail('Le paiement est momentanément indisponible. Réessayez dans quelques minutes.', 502);
  }
}
// Lien perdu : même réponse que l'adresse soit connue ou non. Un email toutes les 10 minutes au plus.
async function planLost(request, env, url, ctx) {
  const email = planEmail(new URLSearchParams(await request.text()).get('email'));
  if (!planEmailOk(email)) return payPage(planShop(env, { lostError: 'Indiquez une adresse email valide.' }), 400);
  const now = Date.now();
  const { results } = await env.DB.prepare("SELECT * FROM planners WHERE email = ? AND status = 'active' AND (resent_at IS NULL OR resent_at < ?) ORDER BY paid_at DESC LIMIT 5").bind(email, new Date(now - 6e5).toISOString()).all();
  await payLater(ctx, (async () => {
    for (const row of results) {
      const claimed = await env.DB.prepare('UPDATE planners SET resent_at = ? WHERE id = ? AND (resent_at IS NULL OR resent_at < ?)').bind(new Date(now).toISOString(), row.id, new Date(now - 6e5).toISOString()).run();
      if (payChanges(claimed)) await sendMail(env, planAgainMail(row, url.origin));
    }
  })());
  return payPage(planNote('Vérifiez vos emails', 'Si un planner a été acheté avec cette adresse, son lien vient de partir. Pensez à regarder dans les courriers indésirables.', '/boutique', 'Retour à la boutique'));
}
async function planThanks(env, url, ctx) {
  const session = url.searchParams.get('session') || '';
  if (!/^cs_[A-Za-z0-9_]{5,200}$/.test(session)) return new Response(null, { status: 303, headers: { ...payHeaders, Location: '/boutique' } });
  const load = () => env.DB.prepare('SELECT * FROM planners WHERE stripe_session = ?').bind(session).first();
  let row = await load();
  if (row?.status === 'pending' && stripeMode(env)) {
    // Retour de Stripe : la session est vérifiée tout de suite, sans attendre le webhook.
    try { const checked = await stripeCall(env, 'GET', '/checkout/sessions/' + encodeURIComponent(session)); if (await planMarkPaid(env, url.origin, checked, ctx)) row = await load(); } catch {}
  }
  if (!row) return payPage(planNote('Achat introuvable', 'Nous ne retrouvons pas cet achat. Si votre carte a été débitée, écrivez-nous.', '/contact', 'Nous écrire'), 404);
  if (row.status !== 'active') return payPage(planNote('Paiement en cours de vérification', 'Votre banque n’a pas encore confirmé. Le lien de votre planner partira par email dès la confirmation, en général en quelques minutes.', '/boutique', 'Retour à la boutique'));
  // Le bouton direct disparaît après 24 heures : ensuite, seul l'email donne le lien.
  const fresh = Date.now() - Date.parse(row.paid_at) < PLAN_DAY;
  return payPage(planNote('Merci, votre planner est prêt', 'Son lien personnel vient aussi de partir par email. Gardez cet email : il ouvre votre planner sur tous vos appareils.', fresh ? '/planner/' + row.token : '/boutique', fresh ? 'Ouvrir mon planner' : 'Retour à la boutique'));
}
function planNote(title, text, href, label) {
  return layout(title, `<main class="legal" id="main"><div class="shell"><p class="kicker">Boutique</p><h1>${title}</h1><p>${text}</p><p style="margin-top:22px"><a class="btn" href="${escapeHtml(href)}">${label}</a></p></div></main>`);
}

// ——— Pages publiques ———
const PLAN_PATTERN = '<svg class="pl-pattern" aria-hidden="true"><defs><pattern id="pl-motif" width="92" height="92" patternUnits="userSpaceOnUse"><g fill="none" stroke="#8C3D20" stroke-width="5"><circle cx="46" cy="46" r="30"/><circle cx="46" cy="46" r="17"/><path d="M0 18Q18 18 18 0M74 0Q74 18 92 18M0 74Q18 74 18 92M74 92Q74 74 92 74"/></g><circle cx="46" cy="46" r="6" fill="#8C3D20"/></pattern></defs><rect width="100%" height="100%" fill="url(#pl-motif)"/></svg>';
const planBaseCss = `
/* Tons clairs, à la demande du propriétaire : les couleurs foncées ne servent qu'au texte et aux boutons. */
.pl-pattern{position:absolute;inset:0;width:100%;height:100%;opacity:.07}
.pl-list{list-style:none;margin:8px 0 0;padding:0}.pl-list li{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:2px 8px;align-items:center;border-top:1px solid var(--line);padding:9px 0}.pl-list li:first-child{border:0}.pl-list li.wide{grid-template-columns:minmax(0,1fr) auto}
.pl-list b{display:block;font-weight:500;line-height:1.35;overflow-wrap:anywhere}.pl-list small{display:block;color:var(--muted);font-size:14.5px;line-height:1.4;overflow-wrap:anywhere}.pl-list .done b{color:var(--muted)}
.pl-tick{width:44px;height:44px;border:0;background:none;padding:0;cursor:pointer;display:grid;place-items:center}.pl-tick i{width:27px;height:27px;border-radius:50%;border:2px solid var(--olive);display:grid;place-items:center}.pl-tick svg{width:15px;height:15px;opacity:0;stroke:#fff}.pl-tick[aria-pressed=true] i{background:var(--olive)}.pl-tick[aria-pressed=true] svg{opacity:1}
.pl-tag{display:inline-block;border-radius:6px;padding:1px 8px;font-size:13.5px;background:var(--blanc);margin-top:4px}.pl-tag.money{background:var(--success)}.pl-tag.strong{background:var(--bordeaux);color:#fff}
.pl-bar{height:12px;border-radius:9px;background:var(--blanc);overflow:hidden;display:flex}.pl-bar i{background:var(--olive)}.pl-bar i.over{background:var(--bordeaux)}
`;
const planShopCss = planBaseCss + `
.shop{padding-bottom:72px}.shop section{margin-top:clamp(44px,6vw,72px)}
.shop-hero{width:min(1400px,calc(100% - 32px));margin:0 auto;border-radius:36px;background:#F5E6DC;color:var(--ink);position:relative;overflow:hidden;padding:clamp(28px,5vw,64px) 0}
.shop-hero .shell{position:relative;display:grid;grid-template-columns:1.15fr 1fr;gap:clamp(28px,5vw,72px);align-items:center}
.shop-hero h1{max-width:13ch;margin-top:12px}.shop-hero .kicker{color:var(--bordeaux)}.shop-hero .lead{color:var(--muted);margin:18px 0 26px}
.shop-price{display:flex;align-items:baseline;gap:12px;margin-bottom:22px}.shop-price strong{font-size:56px;font-weight:300;line-height:1}
.shop-actions{display:flex;flex-wrap:wrap;gap:12px}
.shop-phone{background:#fff;border:1px solid #E6D3C7;box-shadow:0 18px 40px #8C3D2018;border-radius:36px;padding:11px;width:min(320px,100%);margin-inline:auto;color:var(--ink)}.shop-phone>div{border-radius:26px;background:var(--card);overflow:hidden}.shop-phone header{background:var(--success);color:var(--ink);padding:20px 18px}.shop-phone header b{display:block;font-size:40px;font-weight:300;line-height:1}.shop-phone ul{padding:0 12px 14px}
.shop h2{margin-bottom:24px}
.shop-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin:0;padding:0;list-style:none}.shop-grid li{background:var(--card);border:1px solid var(--line);border-radius:22px;padding:22px}.shop-grid li:first-child{grid-column:span 2;background:var(--success);border-color:transparent}.shop-grid p{margin-top:8px;color:var(--muted);font-weight:300}
.shop-buy{display:grid;grid-template-columns:1.1fr 1fr;gap:clamp(24px,4vw,56px);align-items:start}.shop-buy form,.shop-lost{display:grid;gap:16px}.shop-box{background:var(--card);border:1px solid var(--line);border-radius:24px;padding:clamp(20px,3vw,32px)}.shop-box h2{font-size:clamp(26px,3vw,36px)}.shop .check a{color:var(--bordeaux)}
.shop-steps{margin:0;padding:0;list-style:none;display:grid;gap:18px}.shop-steps p{color:var(--muted);font-weight:300;margin-top:4px}
.shop-lost{margin-top:28px;padding-top:22px;border-top:1px solid var(--line)}
.shop-error{background:#F3E1D9;border-radius:12px;padding:12px 16px;font-weight:500}.shop-test{background:var(--blanc);padding:10px 0;font-size:14px;margin-bottom:16px}
.shop-trap{position:absolute;left:-9999px}
@media(max-width:820px){.shop-hero{width:100%;border-radius:0 0 28px 28px}.shop-hero .shell,.shop-buy{grid-template-columns:minmax(0,1fr)}.shop-grid{grid-template-columns:minmax(0,1fr)}.shop-grid li:first-child{grid-column:auto}.shop .btn{width:100%}}
`;
function planShop(env, { error = '', lostError = '', email = '' } = {}) {
  const open = plannerOpen(env), usable = Boolean(stripeMode(env)) && mailEnabled(env), count = planModel.length;
  const demo = [['Costumes homme', 'taille 52 · par Jonathan', true], ['Super wax hollandais', '3 pièces · par Tante Bibiche', true], ['Vin de palme (nsamba)', '1 bidon de 5 L', false], ['Chèvre (ntaba)', 'par Oncle Didier', false]];
  const inside = [
    ['La liste de la dot, déjà commencée', `${count} articles courants écrits d’avance, côté papa et côté maman. Vous gardez ceux de votre liste, puis vous cochez chaque achat : qui s’en charge, la taille, le prix.`],
    ['Vos tâches, au bon moment', 'De l’annonce aux oncles jusqu’à la dot emballée. Elles se placent toutes seules avant vos dates.'],
    ['Le budget et les cotisations', 'Ce qui est prévu, payé, promis par la famille et déjà reçu.'],
    ['Votre délégation', 'Qui vient avec vous, qui fait quoi, qui a confirmé.'],
    ['Le guide de la dot', 'Les étapes, le jour de la dot, les questions à poser aux aînés, les mots à connaître.'],
  ];
  const steps = [
    ['Vous essayez', 'Sur un exemple, sans compte et sans payer.'],
    ['Vous achetez une seule fois', 'Un email suffit. Pas d’abonnement, pas de mot de passe.'],
    ['Vous recevez votre lien', 'Il ouvre votre planner sur votre téléphone et sur votre ordinateur. Vous pouvez le partager avec un frère ou un oncle qui vous aide.'],
    ['Rien ne se perd', 'Chaque changement est enregistré tout de suite. Une ligne effacée par erreur se retrouve pendant 30 jours.'],
  ];
  return layout('Planner de la dot', `<style>${planShopCss}</style><main class="shop" id="main">
  ${open ? '' : '<div class="shop-test"><div class="shell">Page en test : la vente n’est pas ouverte au public.</div></div>'}
  <div class="shop-hero">${PLAN_PATTERN}<div class="shell"><div><p class="kicker">Planner homme</p><h1>Préparez votre dot <strong>sans rien oublier</strong></h1>
  <p class="lead">La liste, les achats, les dates, le budget et votre délégation, au même endroit. Des fiançailles au jour de la dot.</p>
  <p class="shop-price"><strong>${planPrice()}</strong><span>en une fois</span></p>
  <div class="shop-actions"><a class="btn" href="#acheter">Acheter le planner</a><a class="btn secondary" href="/boutique/essai">Essayer gratuitement</a></div></div>
  <div class="shop-phone" aria-hidden="true"><div><header><b>J-62</b>La liste de la dot</header><ul class="pl-list">${demo.map(([n, d, on]) => `<li><span class="pl-tick" aria-pressed="${on}"><i><svg viewBox="0 0 16 16" fill="none" stroke-width="2.6"><path d="M2 8.5l4 4 8-9"/></svg></i></span><div><b>${n}</b><small>${d}</small></div></li>`).join('')}</ul></div></div></div></div>
  <div class="shell"><section aria-labelledby="shop-inside"><h2 id="shop-inside">Ce qu’il y a <strong>dedans</strong></h2><ul class="shop-grid">${inside.map(([t, p]) => `<li><h3>${t}</h3><p>${p}</p></li>`).join('')}</ul></section>
  <section class="shop-buy" id="acheter" aria-labelledby="shop-buy"><div class="shop-box"><h2 id="shop-buy">Acheter le planner</h2>
  ${error ? `<p class="shop-error" role="alert" style="margin-bottom:16px">${error}</p>` : ''}${usable ? `<form method="post" action="/boutique#acheter">
  <label class="field" for="shop-email"><span>Votre email, pour recevoir votre lien</span><input id="shop-email" name="email" type="email" autocomplete="email" required maxlength="200" placeholder="vous@exemple.fr" value="${escapeHtml(email)}"></label>
  <label class="shop-trap" aria-hidden="true">Site<input name="site" tabindex="-1" autocomplete="off"></label>
  <label class="check" for="shop-ok"><input type="checkbox" id="shop-ok" name="accord" value="oui" required><span>Je veux y accéder tout de suite et je renonce à mon droit de rétractation de 14 jours. J’accepte les <a href="/cgu#planner">conditions de vente</a>.</span></label>
  <button class="btn" type="submit">Commander et payer ${planPrice()}</button>
  <p class="muted">Paiement par carte sur la page sécurisée de Stripe. Mon Nzonzi ne voit jamais votre numéro de carte.</p></form>` : '<p>Le paiement est momentanément indisponible. Revenez un peu plus tard.</p>'}
  <form class="shop-lost" id="lien" method="post" action="/boutique/lien"><h3>Vous avez déjà le planner ?</h3>${lostError ? `<p class="shop-error" role="alert">${lostError}</p>` : ''}<label class="field" for="lost-email"><span>Votre email d’achat</span><input id="lost-email" name="email" type="email" autocomplete="email" required maxlength="200"></label><button class="btn secondary" type="submit">Recevoir mon lien</button></form></div>
  <div><h2>Comment <strong>ça marche</strong></h2><ol class="shop-steps">${steps.map(([t, p]) => `<li><h3>${t}</h3><p>${p}</p></li>`).join('')}</ol></div></section>
  <section class="shop-box"><h3>Et gratuitement sur Mon Nzonzi</h3><p style="margin:8px 0 18px">Trouvez un nzonzi vérifié pour parler au nom de votre famille, et envoyez-lui votre demande.</p><a class="btn secondary" href="/#nzonzi">Voir les nzonzi</a></section></div></main>`,
  { seo: open ? { fullTitle: 'Planner de la dot : liste, achats, budget · Mon Nzonzi', path: '/boutique', description: 'Préparez vos fiançailles et votre dot congolaise : liste de la dot à cocher, tâches, budget, cotisations et guide. Essai gratuit, paiement unique.' } : null });
}

// ——— Page du planner (achat ou exemple) ———
const planAppCss = planBaseCss + `
.pl h2{font-size:clamp(26px,3.4vw,36px);font-weight:500}.pl h3{font-size:19px;font-weight:500}
.pl [hidden],.pl-dialog [hidden]{display:none!important}
.pl-demo{background:var(--success)}.pl-demo .shell{display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;justify-content:space-between;padding:12px 0}.pl-demo .btn{min-height:44px;padding:8px 18px;font-size:15px}
.pl-hero{background:#F5E6DC;color:var(--ink);position:relative;overflow:hidden}.pl-hero .shell{position:relative;display:flex;flex-wrap:wrap;gap:10px 24px;justify-content:space-between;align-items:end;padding:26px 0 28px}.pl-hero h1{font-size:clamp(38px,6vw,60px);font-weight:400}.pl-hero p{margin-top:8px}.pl-hero output{font-size:clamp(46px,8vw,76px);font-weight:300;line-height:.95;white-space:nowrap;color:var(--bordeaux)}
.pl-nav{background:var(--card);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:5}.pl-nav .shell{display:flex;overflow-x:auto;gap:4px;scrollbar-width:none;padding:0}.pl-nav a{flex:none;padding:15px 13px 12px;text-decoration:none;color:var(--muted);border-bottom:3px solid transparent}.pl-nav a[aria-current]{color:var(--ink);border-color:var(--bordeaux);font-weight:500}
.pl-save{min-height:44px;display:flex;align-items:center;font-size:14.5px;color:var(--muted);padding-top:10px}.pl-save [data-save]::before{content:'';display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--sage);margin-right:8px}.pl-save [data-save=ok]::before{background:#5E7A3A}.pl-save [data-save=off]{color:var(--bordeaux-dark);font-weight:500}.pl-save [data-save=off]::before{background:var(--bordeaux)}
.pl-save:has([data-save=off]){position:sticky;top:55px;z-index:4;background:var(--paper);padding:8px 0;border-bottom:1px solid var(--line)}
#plan-view,#plan-guide{display:grid;gap:22px;padding:14px 0 64px}
.pl-top{display:flex;flex-wrap:wrap;gap:14px 24px;justify-content:space-between;align-items:end}.pl-top p{color:var(--muted);max-width:60ch;margin-top:8px}
.pl-card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:20px;min-width:0}.pl-gap{display:grid;gap:14px}.pl-space{margin:6px 0 14px}.pl-none{color:var(--muted);margin-top:8px}.pl-note{color:var(--muted);font-size:14.5px;line-height:1.45;max-width:70ch}.pl-cash{border-top:1px solid var(--line);padding-top:12px}
.pl-row{display:flex;flex-wrap:wrap;gap:8px}.pl .btn,.pl-dialog .btn{min-height:46px;padding:9px 20px}
.pl-chip{border:0;border-radius:99px;min-height:44px;padding:8px 16px;background:var(--blanc);color:var(--ink);font:inherit;font-size:16px;cursor:pointer}.pl-chip[aria-pressed=true]{background:#F5E6DC;color:var(--bordeaux-dark);font-weight:500;box-shadow:inset 0 0 0 1.5px var(--bordeaux)}
.pl-figs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}.pl-figs b{display:block;font-size:clamp(20px,4.6vw,34px);font-weight:500;line-height:1.1;white-space:nowrap}.pl-figs span{color:var(--muted);font-size:15px;line-height:1.3;display:block}
.pl-two{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));align-items:start}
.pl-hd{display:flex;justify-content:space-between;gap:10px;align-items:baseline;flex-wrap:wrap}.pl-hd span{color:var(--muted);font-size:15px}
.pl-edit{border:0;background:none;color:inherit;font:inherit;cursor:pointer;text-align:right;min-height:44px;padding:4px 0 4px 8px;white-space:nowrap}.pl-edit small{text-decoration:underline;text-underline-offset:3px}
.pl-steps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.pl-steps button{border:0;text-align:left;border-radius:16px;padding:16px;background:var(--blanc);color:var(--ink);font:inherit;cursor:pointer}.pl-steps b,.pl-steps span{display:block}.pl-steps b{font-weight:500}.pl-steps .next{background:#F5E6DC;box-shadow:inset 0 0 0 1.5px var(--bordeaux)}
.pl-start{background:var(--success);border-color:transparent}.pl-start ol{margin:12px 0 0;padding:0;list-style:none}.pl-start li{display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;justify-content:space-between;padding:14px 0;border-top:1px solid #382D2026}.pl-start li>div{flex:1 1 240px}.pl-start b{font-weight:500}.pl-start li.ok b::after{content:' ✓';color:var(--olive)}
.pl details{border-top:1px solid var(--line)}.pl details:first-child{border:0}.pl summary{cursor:pointer;font-size:19px;font-weight:500;padding:14px 0}.pl details>div{padding-bottom:18px;max-width:68ch}.pl details ol,.pl details ul{margin:8px 0;padding-left:22px}.pl details li{margin:6px 0}.pl details p{margin:8px 0}.pl-locked{display:flex;flex-wrap:wrap;gap:2px 14px;justify-content:space-between;border-top:1px solid var(--line);padding:14px 0;font-size:19px;font-weight:500;color:var(--muted)}.pl-locked small{font-weight:400;font-size:15px}
.pl-dialog{border:0;border-radius:22px;background:var(--card);color:var(--ink);width:min(500px,calc(100vw - 24px));max-height:calc(100dvh - 24px);padding:22px}.pl-dialog::backdrop{background:#382D2066}.pl-dialog form{display:grid;gap:14px}.pl-dialog h2{font-size:28px;font-weight:500}.pl-dialog h3{font-size:18px;margin-top:8px}.pl-dialog .check{font-size:16px}.pl-dialog .check small{color:var(--muted)}.pl-pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:end}.pl-stick{position:sticky;bottom:-22px;background:var(--card);padding:12px 0 22px;margin-bottom:-22px;border-top:1px solid var(--line)}.pl-error{color:var(--bordeaux-dark);font-weight:500}.pl-error:empty{display:none}
#plan-toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#fff;color:var(--ink);border:1px solid var(--line);box-shadow:0 8px 28px #382D2030;border-radius:24px;padding:11px 20px;z-index:9;display:flex;gap:16px;align-items:center;width:max-content;max-width:92vw}#plan-toast[hidden]{display:none}#plan-toast button{border:0;background:none;color:var(--bordeaux);font:inherit;font-weight:600;text-decoration:underline;text-underline-offset:3px;min-height:32px;cursor:pointer}
.pl-end{padding:64px 0}.pl-end p{margin-top:16px}
@media(max-width:720px){.pl .shell{width:calc(100% - 32px)}.pl-card{padding:16px}.pl-hero .shell{padding:20px 0 22px}}
@media print{.lang-switch,.site-header,footer,.pl-nav,.pl-save,.pl-demo,.pl .btn,.pl-edit small,.pl-chip,#plan-toast{display:none!important}.pl-hero{background:none;color:#000}.pl-pattern{display:none}.pl-card{break-inside:avoid}}
`;
function planPageHtml({ lang, row = null, content }) {
  const tr = planTr(lang), demo = !row, words = plannerDictionary(lang);
  // Les phrases du guide complet ne sont pas envoyées avec l'exemple.
  const guide = new Set(planGuidePhrases(planGuide));
  const data = {
    demo, id: row?.id || 'exemple', api: row ? `/planner/${row.token}/api` : '', copy: row ? `/planner/${row.token}/copie.csv` : '', locale: PLAN_LOCALES[lang] || PLAN_LOCALES.fr,
    groups: planGroups, model: planModel.map(({ g, n, q, off, m }) => ({ g, n, q, off, m })), words: Object.fromEntries(Object.entries(words).filter(([key]) => !guide.has(key))), ...content,
  };
  const block = ([kind, body]) => kind === 'p' ? `<p>${tr(body)}</p>` : `<${kind}>${body.map(line => `<li>${tr(line)}</li>`).join('')}</${kind}>`;
  const chapters = planGuide.map(([title, blocks], i) => demo && i ? `<p class="pl-locked"><span>${tr(title)}</span><small>${tr('Dans la version complète')}</small></p>` : `<details${i ? '' : ' open'}><summary>${tr(title)}</summary><div>${blocks.map(block).join('')}</div></details>`).join('');
  return layout('Planner de la dot', `<style>${planAppCss}</style><main class="pl" id="main">
  ${demo ? `<div class="pl-demo"><div class="shell"><span>${tr('Exemple avec une famille fictive. Touchez à tout : rien n’est gardé.')}</span><a class="btn" href="/boutique#acheter">${tr('Acheter le planner')}</a></div></div>` : ''}
  <div class="pl-hero">${PLAN_PATTERN}<div class="shell"><div><h1>${tr('Ma dot')}</h1><p id="plan-next"></p></div><output id="plan-count"></output></div></div>
  <nav class="pl-nav" aria-label="${escapeHtml(tr('Rubriques du planner'))}"><div class="shell" id="plan-tabs"></div></nav>
  <div class="shell">${demo ? '' : '<p class="pl-save" role="status"><span data-save></span></p>'}<div id="plan-view"></div>
  <div id="plan-guide" hidden><div class="pl-top"><div><h2>${tr('Le guide de la dot')}</h2><p>${tr('L’essentiel pour comprendre et bien préparer. Chaque famille a ses usages : en cas de doute, ce sont vos aînés qui ont raison.')}</p></div></div><div class="pl-card">${chapters}</div></div></div>
  </main><dialog class="pl-dialog" id="plan-dialog" aria-labelledby="plan-dialog-title"><form id="plan-form" method="dialog"></form></dialog><div id="plan-toast" role="status" hidden></div>
  <script type="application/json" id="plan-data" data-i18n="off">${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script data-i18n="off">${PLAN_CLIENT}</script>`);
}
function planDemo(request) {
  const lang = chosenLanguage(request) || 'fr', day = n => new Date(Date.now() + n * PLAN_DAY).toISOString().slice(0, 10);
  return payPage(planPageHtml({ lang, content: { items: planDemoItems(planTr(lang)), trash: [], dates: { fian: day(40), dot: day(110) } } }));
}

// /boutique, /boutique/essai, /boutique/merci, /boutique/lien
export async function shopRoute(request, env, url, ctx) {
  const path = url.pathname.replace(/\/+$/, ''), read = ['GET', 'HEAD'].includes(request.method);
  if (!env.DB || !['/boutique', '/boutique/essai', '/boutique/merci', '/boutique/lien'].includes(path)) return null;
  // Retour de paiement et lien perdu : toujours possibles, même si la vente est refermée ensuite.
  if (path === '/boutique/merci' && request.method === 'GET') return planThanks(env, url, ctx);
  if (!plannerVisible(env) && path !== '/boutique/lien') return null;
  if (read) {
    if (path === '/boutique/lien') return new Response(null, { status: 303, headers: { ...payHeaders, Location: '/boutique#lien' } });
    const response = path === '/boutique/essai' ? planDemo(request) : payPage(planShop(env));
    if (path === '/boutique' && plannerOpen(env)) response.headers.set('X-Robots-Tag', catalogHeaders['X-Robots-Tag']);
    return request.method === 'HEAD' ? new Response(null, response) : response;
  }
  if (request.method !== 'POST' || !['/boutique', '/boutique/lien'].includes(path)) return new Response(null, { status: 405, headers: payHeaders });
  if (request.headers.get('Origin') !== url.origin) return payPage(planShop(env, { error: 'Origine de la demande non autorisée.' }), 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) return new Response(null, { status: 415, headers: payHeaders });
  if (Number(request.headers.get('Content-Length')) > 4000) return new Response(null, { status: 413, headers: payHeaders });
  return path === '/boutique' ? planOrder(request, env, url) : planLost(request, env, url, ctx);
}

// /planner/<lien>, /planner/<lien>/api, /planner/<lien>/copie.csv
export async function plannerRoute(request, env, url) {
  const match = /^\/planner\/([A-Za-z0-9_-]{32})(\/api|\/copie\.csv)?\/?$/.exec(url.pathname), api = match?.[2] === '/api';
  const row = match && env.DB ? await env.DB.prepare('SELECT * FROM planners WHERE token = ?').bind(match[1]).first() : null;
  if (!row || row.status !== 'active') {
    if (api) return payJson({ error: 'Ce lien ne marche plus.' }, 404);
    if (row?.status === 'refunded') return payPage(planNote('Planner fermé', 'Ce planner a été remboursé, il n’est plus accessible.', '/contact', 'Nous écrire'), 410);
    return payPage(planNote('Ce lien ne marche pas', 'Il a peut-être été remplacé ou mal copié. Ouvrez le dernier lien reçu par email, ou redemandez-le.', plannerVisible(env) ? '/boutique#lien' : '/contact', plannerVisible(env) ? 'Recevoir mon lien' : 'Nous écrire'), 404);
  }
  if (api) return planApi(request, env, url, row);
  if (request.method !== 'GET') return new Response(null, { status: request.method === 'HEAD' ? 200 : 405, headers: payHeaders });
  if (match[2]) return planCopy(env, row, chosenLanguage(request) || 'fr');
  return payPage(planPageHtml({ lang: chosenLanguage(request) || 'fr', row, content: { ...await planItems(env, row.id), dates: { fian: row.date_fian, dot: row.date_dot } } }));
}
async function planApi(request, env, url, row) {
  // Dernière visite, notée une fois par jour : c'est elle qui repousse la suppression.
  const seen = () => !row.seen_at || Date.now() - Date.parse(row.seen_at) > PLAN_DAY || row.warned_at
    ? env.DB.prepare('UPDATE planners SET seen_at = ?, warned_at = NULL WHERE id = ?').bind(new Date().toISOString(), row.id).run() : null;
  try {
    if (request.method === 'GET') {
      await seen();
      return payJson({ ...await planItems(env, row.id), dates: { fian: row.date_fian, dot: row.date_dot } });
    }
    const { input, error } = await payReadJson(request, url, 300000);
    if (error) return error;
    if (input.action === 'rotate' || input.action === 'destroy') {
      if (planEmail(input.email) !== row.email) return payJson({ error: 'Ce n’est pas l’adresse email de l’achat.' }, 403);
      if (input.action === 'destroy') { await planErase(env, row.id, 'deleted'); return payJson({ ok: true }); }
      const token = payToken();
      await env.DB.prepare('UPDATE planners SET token = ? WHERE id = ?').bind(token, row.id).run();
      if (await sendMail(env, planRotateMail({ ...row, token }, url.origin))) return payJson({ ok: true });
      // Email non parti : l'ancien lien reste valable, sinon le planner serait perdu.
      await env.DB.prepare('UPDATE planners SET token = ? WHERE id = ?').bind(row.token, row.id).run();
      return payJson({ error: 'L’email n’a pas pu partir. Votre lien actuel marche toujours, réessayez plus tard.' }, 503);
    }
    if (!Array.isArray(input.ops) || !input.ops.length || input.ops.length > 100) return payJson({ error: 'Requête invalide.' }, 400);
    const now = new Date().toISOString(), rows = [], refused = [];
    const full = Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM planner_items WHERE planner_id = ?').bind(row.id).first())?.n) + input.ops.length > PLAN_MAX_ITEMS;
    const known = full ? new Set((await env.DB.prepare('SELECT id FROM planner_items WHERE planner_id = ?').bind(row.id).all()).results.map(r => r.id)) : null;
    for (const op of input.ops) {
      if (op?.op === 'dates') {
        const fian = planDate(op.fian), dot = planDate(op.dot);
        if (fian === null || dot === null) refused.push('dates');
        else await env.DB.prepare('UPDATE planners SET date_fian = ?, date_dot = ? WHERE id = ?').bind(fian, dot, row.id).run();
        continue;
      }
      const valid = ['save', 'delete'].includes(op?.op) && typeof op.id === 'string' && /^[a-z0-9-]{4,40}$/.test(op.id) && PLAN_LISTS.includes(op.l) && (!known || known.has(op.id));
      const d = valid && planClean(op.l, op.d);
      if (d) rows.push({ id: op.id, l: op.l, d, deleted: op.op === 'delete' ? now : null }); else refused.push(String(op?.id || '').slice(0, 40));
    }
    await planWrite(env, row.id, rows, now);
    await seen();
    return payJson({ ok: true, refused });
  } catch {
    return payJson({ error: 'Enregistrement impossible pour le moment.' }, 503);
  }
}
// Copie à télécharger (tableur). Une cellule qui commence par = + - @ est neutralisée (formules).
async function planCopy(env, row, lang) {
  const tr = planTr(lang), { items } = await planItems(env, row.id), of = l => items.filter(x => x.l === l);
  const cell = value => { let v = typeof value === 'number' ? (lang === 'en' ? String(value) : String(value).replace('.', ',')) : String(value ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const state = { todo: 'À acheter', ok: 'Acheté', given: 'Remis' }, money = { todo: 'À préparer', ok: 'Prêt', given: 'Remis' }, step = { fian: 'Fiançailles', dot: 'Dot' };
  const when = x => { const base = x.c === 'fian' ? row.date_fian : row.date_dot; return base && x.o != null ? new Date(Date.parse(base + 'T12:00:00Z') - x.o * PLAN_DAY).toISOString().slice(0, 10) : ''; };
  const table = (title, head, rows) => [[tr(title)], head.map(tr), ...rows, []];
  const lines = [
    ...table('Mes dates', ['Étape', 'Date'], [[tr('Fiançailles'), row.date_fian], [tr('Dot'), row.date_dot]]),
    ...table('La liste de la dot', ['Partie', 'Article', 'Quantité', 'Taille, pointure', 'Qui s’en charge', 'Prix prévu (€)', 'Prix payé (€)', 'En argent', 'Où en est-on', 'À discuter'], of('dot').map(x => [tr(planGroups[x.g]), x.n, x.q, x.z, x.w, x.e, x.p, x.m ? tr('Oui') : '', tr((x.m ? money : state)[x.s]), x.x ? tr('Oui') : ''])),
    ...table('Mes tâches', ['Étape', 'Tâche', 'À faire avant le', 'Fait'], of('tasks').map(x => [tr(step[x.c]), x.n, when(x), x.k ? tr('Oui') : ''])),
    ...table('Ma délégation', ['Nom', 'Son rôle', 'Confirmé'], of('team').map(x => [x.n, x.f, x.k ? tr('Oui') : ''])),
    ...table('Dépenses', ['Dépense', 'Prévu (€)', 'Déjà payé (€)'], of('bud').map(x => [x.n, x.e, x.p])),
    ...table('Cotisations de la famille', ['De la part de', 'Montant (€)', 'Reçu'], of('cot').map(x => [x.n, x.a, x.k ? tr('Oui') : ''])),
  ];
  return new Response('\ufeff' + lines.map(r => r.map(cell).join(';')).join('\r\n'), { headers: { ...payHeaders, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="mon-planner-dot.csv"' } });
}

// ——— Tâche quotidienne ———
// Emails de lien non partis, paniers abandonnés, corbeille de plus de 30 jours, planners sans visite depuis un an (après un email).
export async function planCron(env, origin = SITE_ORIGIN, now = Date.now()) {
  const done = { mails: 0, bin: 0, warned: 0, erased: 0 };
  if (!env?.DB) return done;
  const ago = days => new Date(now - days * PLAN_DAY).toISOString();
  const { results: unsent } = await env.DB.prepare("SELECT * FROM planners WHERE status = 'active' AND mail_at IS NULL LIMIT 50").bind().all();
  for (const row of unsent) if (await planSendReady(env, row, origin)) done.mails++;
  await env.DB.prepare("DELETE FROM planners WHERE status = 'pending' AND created_at < ?").bind(ago(7)).run();
  done.bin = payChanges(await env.DB.prepare('DELETE FROM planner_items WHERE deleted_at < ?').bind(ago(PLAN_BIN_DAYS)).run());
  const { results: refunded } = await env.DB.prepare("SELECT id FROM planners WHERE status = 'refunded' AND closed_at < ? AND email != '' LIMIT 50").bind(ago(30)).all();
  for (const row of refunded) await planErase(env, row.id, 'refunded');
  const limit = ago(PLAN_KEEP_DAYS - PLAN_WARN_DAYS), day = limit.slice(0, 10);
  const { results: old } = await env.DB.prepare("SELECT * FROM planners WHERE status = 'active' AND paid_at < ? AND COALESCE(seen_at, paid_at) < ? AND date_dot < ? AND date_fian < ? LIMIT 50").bind(limit, limit, day, day).all();
  for (const row of old) {
    if (!row.warned_at) {
      if (await sendMail(env, planWarnMail(row, origin))) { await env.DB.prepare('UPDATE planners SET warned_at = ? WHERE id = ?').bind(new Date(now).toISOString(), row.id).run(); done.warned++; }
    } else if (row.warned_at < ago(PLAN_WARN_DAYS)) { await planErase(env, row.id, 'deleted', new Date(now).toISOString()); done.erased++; }
  }
  return done;
}

// ——— Administration ———
// Ventes et planners offerts. Le contenu des planners et leurs liens ne sont jamais montrés à l'équipe.
export async function adminPlannerApi(request, env, url) {
  if (!env.DB) return payJson({ error: 'Base de données indisponible.' }, 503);
  try {
    if (request.method === 'GET') {
      const { results } = await env.DB.prepare("SELECT * FROM planners WHERE status != 'pending' AND (gift = 1 OR livemode = ?) ORDER BY paid_at DESC LIMIT 300").bind(payLivemode(env)).all();
      const { results: totals } = await env.DB.prepare("SELECT substr(paid_at, 1, 7) AS month, COUNT(*) AS sales, SUM(amount_cents - refunded_cents) AS cents FROM planners WHERE status != 'pending' AND gift = 0 AND livemode = ? GROUP BY month ORDER BY month DESC").bind(payLivemode(env)).all();
      return payJson({
        open: plannerOpen(env), test: !plannerOpen(env) && plannerVisible(env), live: stripeMode(env) === 'live', price: PLAN_PRICE_CENTS, months: totals.map(m => ({ month: m.month, sales: Number(m.sales), cents: Number(m.cents) })),
        planners: results.map(r => ({ id: r.id, ref: payRef(r.id), email: r.email, gift: Boolean(r.gift), status: r.status, amount: r.amount_cents, refunded: r.refunded_cents, intent: r.stripe_intent, paidAt: r.paid_at, mailed: Boolean(r.mail_at), seenAt: r.seen_at })),
      });
    }
    const { input, error } = await payReadJson(request, url);
    if (error) return error;
    if (input.action === 'offrir') {
      const email = planEmail(input.email);
      if (!planEmailOk(email)) return payJson({ error: 'Adresse email invalide.' }, 400);
      const now = new Date().toISOString();
      const row = { id: crypto.randomUUID(), token: payToken(), email, lang: 'fr', gift: 1, livemode: payLivemode(env), amount_cents: 0 };
      await env.DB.prepare('INSERT INTO planners (id, token, email, lang, gift, livemode, amount_cents, created_at) VALUES (?, ?, ?, ?, 1, ?, 0, ?)').bind(row.id, row.token, email, row.lang, row.livemode, now).run();
      return payJson({ sent: await planSendReady(env, await planOpen(env, row), url.origin) });
    }
    if (input.action === 'renvoyer' && typeof input.id === 'string') {
      const row = await env.DB.prepare("SELECT * FROM planners WHERE id = ? AND status = 'active'").bind(input.id).first();
      if (!row) return payJson({ error: 'Planner introuvable.' }, 404);
      return payJson({ sent: row.mail_at ? await sendMail(env, planAgainMail(row, url.origin)) : await planSendReady(env, row, url.origin) });
    }
    return payJson({ error: 'Requête invalide.' }, 400);
  } catch { return payJson({ error: 'Action impossible pour le moment. Réessayez.' }, 503); }
}
export function adminPlannerSection() {
  return `<section aria-labelledby="planner-title" class="admin-first"><h2 id="planner-title">Planner de la dot</h2>
  <p id="planner-mode" class="muted" role="status">Chargement…</p>
  <div class="kpi-group"><div id="planner-kpis" class="kpi-row"></div></div>
  <form id="planner-gift" class="admin-actions" style="align-items:end;margin:18px 0"><label class="field" style="flex:1 1 240px;max-width:360px"><span>Offrir un planner (pour essayer, ou pour un nzonzi qui relit)</span><input type="email" name="email" required maxlength="200" placeholder="email@exemple.fr" style="width:100%"></label><button class="btn" type="submit">Envoyer le lien</button></form>
  <div id="list-planners" class="admin-list"></div></section>
  <script>
  (() => {
    const eur = c => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(c / 100);
    const mk = (tag, text, cls) => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
    const date = v => v ? new Date(v).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : '';
    const mode = document.getElementById('planner-mode');
    const post = async data => { const r = await fetch('/api/admin/boutique', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Action impossible.'); return d; };
    const states = { active: 'Ouvert', refunded: 'Remboursé', deleted: 'Supprimé' };
    async function load() {
      const r = await fetch('/api/admin/boutique').catch(() => null);
      if (!r || !r.ok) { mode.textContent = 'Ventes indisponibles pour le moment.'; return; }
      const d = await r.json();
      mode.textContent = (d.open ? 'La vente est ouverte à tous, à ' + eur(d.price) + '.' : d.test ? 'Page en test : seules vos adresses de test peuvent acheter.' : 'La vente est fermée : la boutique n’est pas visible sur le site.') + (d.live ? '' : ' Stripe est en mode test ou coupé.');
      const sales = d.months.reduce((t, m) => t + m.sales, 0), now = new Date().toISOString().slice(0, 7), month = d.months.find(m => m.month === now) || { sales: 0, cents: 0 };
      document.getElementById('planner-kpis').replaceChildren(...[[String(month.sales), 'ventes ce mois-ci'], [eur(month.cents), 'encaissés ce mois-ci, avant frais Stripe'], [String(sales), 'ventes en tout'], [eur(d.months.reduce((t, m) => t + m.cents, 0)), 'encaissés en tout, avant frais Stripe']].map(([v, l]) => { const k = mk('div', '', 'kpi'); k.append(mk('strong', v), mk('span', l)); return k; }));
      document.getElementById('list-planners').replaceChildren(...(d.planners.length ? d.planners.map(p => {
        const a = mk('article', '', 'panel admin-card'), dl = document.createElement('dl'), actions = mk('div', '', 'admin-actions');
        a.append(mk('span', (states[p.status] || p.status) + (p.gift ? ' · offert' : ''), 'admin-state'), mk('h3', p.email || 'Adresse effacée'));
        for (const [k, v] of [['Référence', p.ref], ['Montant', p.gift ? 'Offert' : eur(p.amount) + (p.refunded ? ' · ' + eur(p.refunded) + ' remboursé' : '')], ['Date', date(p.paidAt)], ['Email du lien', p.mailed ? 'Envoyé' : 'Pas encore parti'], ['Dernière visite', date(p.seenAt) || 'Pas encore ouvert']]) dl.append(mk('dt', k), mk('dd', v));
        if (p.status === 'active') { const b = mk('button', 'Renvoyer le lien', 'btn secondary'); b.type = 'button'; b.onclick = async () => { b.disabled = true; try { mode.textContent = (await post({ action: 'renvoyer', id: p.id })).sent ? 'Lien renvoyé à ' + p.email + '.' : 'L’email n’a pas pu partir.'; } catch (e) { mode.textContent = e.message; } b.disabled = false; }; actions.append(b); }
        if (p.intent) { const l = mk('a', 'Voir ou rembourser dans Stripe', 'btn secondary'); l.href = 'https://dashboard.stripe.com/' + (d.live ? '' : 'test/') + 'payments/' + encodeURIComponent(p.intent); l.target = '_blank'; l.rel = 'noopener'; actions.append(l); }
        a.append(dl, actions); return a;
      }) : [mk('p', 'Aucun planner pour le moment.', 'muted')]));
    }
    document.getElementById('planner-gift').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, b = f.querySelector('button'), email = f.email.value; b.disabled = true;
      try { const { sent } = await post({ action: 'offrir', email }); f.reset(); await load(); mode.textContent = sent ? 'Planner offert : le lien est parti à ' + email + '.' : 'Planner créé, mais l’email n’a pas pu partir. Il sera réessayé demain matin.'; } catch (err) { mode.textContent = err.message; }
      b.disabled = false;
    });
    load();
  })();
  </script>`;
}
