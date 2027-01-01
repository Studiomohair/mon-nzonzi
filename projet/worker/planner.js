import { SITE_ORIGIN, adminEmails, breadcrumbs, catalogHeaders, escapeHtml, layout, legalInfo, mailButton, mailEnabled, mailLanguage, plannerGift, plannerOpen, plannerVisible, purchaseMeasure, regionCountry, sendMail, sha256, trackingConfig } from './catalog.js';
import { payChanges, payEuro, payHeaders, payJson, payLater, payLivemode, payPage, payReadJson, payRef, payToken, stripeCall, stripeCheckout, stripeMode } from './payments.js';
import { chosenLanguage, plannerDictionary } from './i18n.js';
import { planCoupleDemo, planCoupleGuide, planCoupleTasks, planDemoItems, planGroups, planGuide, planGuidePhrases, planModel, planMoments, planRun, planTasks, planTrades } from './planner-content.js';

// ——— Boutique : planner organisation dot (fiançailles + dot) et planner mariage (mairie, église, soirée) ———
// 1. /boutique : page publique, sans compte. /boutique/essai et /boutique/essai/couple : exemples retirés du site le 01/01/2027, à la demande du propriétaire ; ils mènent à la boutique (voir PLANNER_DEMO).
// 2. Achat : un email, une case à cocher, puis la page sécurisée de Stripe (paiement unique, tout va sur le compte Mon Nzonzi).
// 3. Stripe confirme (webhook, ou retour sur /boutique/merci) : le planner s'ouvre et son lien personnel part par email.
//    « Les deux » : un seul paiement, deux planners (même order_id), chacun avec son lien : la liste de la dot reste privée.
// 4. /planner/<lien> : le planner. Qui a le lien peut lire et modifier. Aucun compte, aucun cookie.
// 5. Réservation d'un nzonzi sur le site : le planner organisation dot est offert dès que le nzonzi accepte la demande (planBookingGift).
// La vente reste fermée tant que PLANNER_ENABLED n'est pas "true" (voir DEPLOIEMENT.md) : /boutique répond 404,
// ou n'est ouverte qu'aux adresses de PLANNER_TEST_EMAILS. Les planners déjà ouverts marchent toujours.
const PLANS = {
  homme: { name: 'Planner organisation dot', open: 'Ouvrir mon planner organisation dot', events: ['fian', 'dot'], lists: ['tasks', 'dot', 'team', 'bud', 'cot'] },
  couple: { name: 'Planner mariage', open: 'Ouvrir notre planner mariage', events: ['mairie', 'eglise', 'soiree'], lists: ['tasks', 'pro', 'run', 'team', 'inv', 'bud', 'cot'] },
};
// Offres en vente : prix de chaque planner en centimes (ou en pence).
// Prix demandés par le propriétaire le 29/12/2026 (homme et couple). Livres : 1 € = 0,837 £ (taux BCE du 21/12/2026), arrondies aux 50 pence supérieurs, moins un penny. À revoir si le taux bouge de plus de 10 %.
const PLAN_OFFERS = {
  homme: { name: 'Planner organisation dot', plans: { homme: { eur: 399, gbp: 349 } } },
  couple: { name: 'Planner mariage', title: 'Planner pour organiser votre mariage de A à Z avec votre conjoint', plans: { couple: { eur: 499, gbp: 449 } } },
  deux: { name: 'Les deux planners', plans: { homme: { eur: 310, gbp: 265 }, couple: { eur: 389, gbp: 334 } } },
};
// Nom complet du produit (fiches de la boutique et de l'accueil, Google, Stripe) ; name : nom court, là où la place manque.
const planTitle = key => PLAN_OFFERS[key].title || PLAN_OFFERS[key].name;
const planOfferCents = (key, currency) => Object.values(PLAN_OFFERS[key].plans).reduce((total, price) => total + price[currency], 0);
// Devise : livres au Royaume-Uni, îles comprises (pays donné par Cloudflare), euros ailleurs. ?devise=eur ou ?devise=gbp : choix du visiteur.
// La devise affichée est celle du paiement, puis celle du budget dans le planner acheté.
const planCurrencies = ['eur', 'gbp'];
const planHomeCurrency = request => ['GB', 'GG', 'JE', 'IM'].includes(String(request.cf?.country || '').toUpperCase()) ? 'gbp' : 'eur';
const planCurrency = (request, asked = new URL(request.url).searchParams.get('devise')) => planCurrencies.includes(asked) ? asked : planHomeCurrency(request);
const planPounds = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const planAmount = (cents, currency) => currency === 'gbp' ? planPounds.format(cents / 100) : payEuro(cents);
const planShort = (cents, currency) => planAmount(cents, currency).replace(/[,.]00/, '');
const PLAN_KEEP_DAYS = 365;         // gardé au moins un an après la dernière cérémonie et la dernière visite
const PLAN_WARN_DAYS = 30;          // email envoyé 30 jours avant la suppression
const PLAN_BIN_DAYS = 30;           // corbeille
const PLAN_REMIND_DAYS = 7;          // rappel par email : une fois par semaine au plus, sauf échéance proche (planReminder)
const PLAN_MAX_ITEMS = 1000;
const PLAN_DAY = 864e5;
// Documents des prestataires : gardés tels quels (jamais recompressés), dans le stockage privé R2.
const PLAN_FILE_KINDS = { devis: 'Devis', signe: 'Devis signé', contrat: 'Contrat signé', recu: 'Facture ou reçu', autre: 'Autre document' };
const PLAN_FILE_MAX = 10 * 1024 * 1024;      // par document
const PLAN_FILES_MAX = 200 * 1024 * 1024;    // par planner
const PLAN_FILES_COUNT = 150;
const PLAN_CLIENT = /* PLANNER_CLIENT */ '';   // worker/planner-client.js, inséré au build
const PLAN_STEPS = { fian: 'Fiançailles', dot: 'Dot', mairie: 'Mairie', eglise: 'Église', soiree: 'Soirée' };
const PLAN_LOCALES = { fr: 'fr-FR', en: 'en-GB', de: 'de-DE', nl: 'nl-NL' };
const planEmail = value => String(value || '').trim().toLowerCase();
const planEmailOk = value => value.length <= 200 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(value);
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
const planDates = row => { let d = {}; try { d = JSON.parse(row.dates); } catch {} return Object.fromEntries(PLANS[row.kind].events.map(k => [k, d[k] || ''])); };
const planContent = async (env, row) => ({ ...await planItems(env, row.id), dates: planDates(row), names: row.names, remind: { on: Boolean(row.remind), to: row.remind_to }, files: row.kind === 'couple' ? await planFiles(env, row.id) : [] });
// i : prestataire, k : type de document, x : date de mise à la corbeille.
const planFiles = async (env, id) => (await env.DB.prepare('SELECT id, item_id, kind, name, size, created_at, deleted_at FROM planner_files WHERE planner_id = ? ORDER BY created_at, id').bind(id).all()).results
  .map(f => ({ id: f.id, i: f.item_id, k: f.kind, n: f.name, s: f.size, at: f.created_at, x: f.deleted_at || '' }));
const planFileKey = (plannerId, id) => `planner-files/${plannerId}/${id}`;
// Vérifie une ligne envoyée par le navigateur. Seuls les champs connus sont gardés ; null si la ligne est invalide.
function planClean(kind, list, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  let bad = false;
  const text = (key, max) => { const v = input[key] ?? ''; if (typeof v !== 'string' || v.length > max) { bad = true; return ''; } return v.trim(); };
  const money = key => { const v = input[key] ?? 0; if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e6) { bad = true; return 0; } return Math.round(v * 100) / 100; };
  const one = (key, allowed) => { if (!allowed.includes(input[key])) bad = true; return input[key]; };
  const n = text('n', 160);
  if (!n && list !== 'pro') return null;
  const day = key => { const v = planDate(input[key] ?? ''); if (v === null) bad = true; return v || ''; };
  const hour = key => { const v = input[key] ?? ''; if (v !== '' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) { bad = true; return ''; } return v; };
  const couple = kind === 'couple';
  const row = {
    tasks: () => { const o = input.o ?? null; if (o !== null && !(Number.isInteger(o) && Math.abs(o) <= 4000)) bad = true; return { n, c: one('c', PLANS[kind].events), o, k: Boolean(input.k), ...(couple ? { w: one('w', ['couple', 'lui', 'elle']) } : {}) }; },
    dot: () => ({ n, g: one('g', Object.keys(planGroups)), q: text('q', 60), z: text('z', 60), w: text('w', 80), e: money('e'), p: money('p'), s: one('s', ['todo', 'ok', 'given']), x: Boolean(input.x), m: Boolean(input.m) }),
    team: () => ({ n, f: text('f', 120), k: Boolean(input.k) }),
    bud: () => ({ n, e: money('e'), p: money('p') }),
    cot: () => ({ n, a: money('a'), k: Boolean(input.k) }),
    pro: () => ({ n, j: one('j', planTrades), t: text('t', 30), m: text('m', 200), ct: text('ct', 120), ad: text('ad', 200), no: text('no', 2000), e: money('e'), p: money('p'), s: one('s', ['idee', 'devis', 'ok']), d: day('d'), h: hour('h'), g: Boolean(input.g) }),
    run: () => { const h = hour('h'); if (!h) bad = true; return { n, h, g: one('g', Object.keys(planMoments)), w: text('w', 80) }; },
    inv: () => { const nb = input.nb; if (!Number.isInteger(nb) || nb < 0 || nb > 5000) bad = true; return { n, s: one('s', ['elle', 'lui', 'couple']), nb, r: one('r', ['attente', 'oui', 'non']), tb: text('tb', 60) }; },
  }[list]();
  return bad ? null : row;
}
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
  // Les fichiers d'abord : si le stockage ne répond pas, rien n'est marqué comme effacé et l'action peut être refaite.
  if (env.BUCKET) for (;;) {
    const { objects } = await env.BUCKET.list({ prefix: planFileKey(id, ''), limit: 500 });
    if (!objects.length) break;
    await env.BUCKET.delete(objects.map(o => o.key));
  } else if (await env.DB.prepare('SELECT 1 FROM planner_files WHERE planner_id = ?').bind(id).first()) throw new Error('Stockage indisponible.');
  await env.DB.prepare('DELETE FROM planner_files WHERE planner_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM planner_items WHERE planner_id = ?').bind(id).run();
  await env.DB.prepare("UPDATE planners SET status = ?, email = '', remind_to = '', token = ?, ip_hash = '', names = '', dates = '{}', last_date = '', closed_at = COALESCE(closed_at, ?) WHERE id = ?").bind(status, 'x-' + id, now, id).run();
}

// ——— Emails ———
function planMail(row, subject, parts, extra = {}) {
  const lines = parts.filter(Boolean);
  const text = lines.map(p => p.href ? `${p.label} : ${p.href}` : p.list ? [p.title, ...p.list.map(line => '- ' + line)].join('\n') : p).join('\n\n');
  const html = lines.map(p => p.list ? `<p style="margin:0 0 6px"><strong>${escapeHtml(p.title)}</strong></p><ul style="margin:0 0 18px;padding-left:20px">${p.list.map(line => `<li style="margin:0 0 4px">${escapeHtml(line)}</li>`).join('')}</ul>` : `<p style="margin:0 0 16px">${p.href ? mailButton(p.label, p.href) : escapeHtml(p)}</p>`).join('');
  return { to: [row.email], subject: (row.gift || row.livemode ? '' : '[TEST] ') + subject, text, html, lang: row.lang, ...extra };
}
const planLink = (row, origin) => ({ label: PLANS[row.kind].open, href: origin + '/planner/' + row.token });
const PLAN_MAIL_CARE = 'Gardez cet email. Toute personne qui a ce lien peut lire et modifier votre planner : ne le partagez qu’avec des proches de confiance.';
// rows : les planners d'un même achat (un, ou deux avec l'offre « Les deux planners »).
const planReadyMail = (rows, origin) => {
  const [row] = rows, two = rows.length > 1;
  return planMail(row, two ? 'Vos deux planners sont prêts' : 'Votre planner est prêt', [
    'Bonjour,',
    row.booking_ref ? 'Votre nzonzi a accepté votre demande sur Mon Nzonzi : nous vous offrons le planner organisation dot, pour préparer les fiançailles et la dot. Votre lien personnel l’ouvre sur votre téléphone et sur votre ordinateur, sans mot de passe.'
      : row.gift ? 'L’équipe Mon Nzonzi vous offre ce planner. Votre lien personnel l’ouvre sur votre téléphone et sur votre ordinateur, sans mot de passe.' : two ? 'Merci pour votre achat. Chaque planner a son lien personnel. Il s’ouvre sur votre téléphone et sur votre ordinateur, sans mot de passe.' : 'Merci pour votre achat. Ce lien personnel ouvre votre planner sur votre téléphone et sur votre ordinateur, sans mot de passe.',
    ...rows.map(r => planLink(r, origin)),
    two ? 'Gardez cet email. Partagez à deux le lien du planner mariage. Celui du planner organisation dot contient la liste de la dot : gardez-le pour vous et votre famille.' : PLAN_MAIL_CARE,
    !row.gift && 'Lien perdu ? Écrivez-nous, ou redemandez-le sur mon-nzonzi.fr/boutique avec cette adresse email.',
    row.booking_ref && 'Lien perdu ? Vous retrouvez votre planner dans votre espace famille, sur mon-nzonzi.fr/famille.',
    !row.gift && `Montant payé : ${planAmount(rows.reduce((total, r) => total + r.amount_cents, 0), row.currency)}`, !row.gift && `Référence : ${payRef(row.order_id)}`,
    !row.gift && `Vendeur : ${legalInfo.tradeName}, SIRET ${legalInfo.siret}, mon-nzonzi.fr`,
    !row.gift && 'Comme vous l’avez demandé en payant, l’accès est ouvert tout de suite et vous avez renoncé à votre droit de rétractation de 14 jours.',
    'L’équipe Mon Nzonzi',
  ]);
};
const planAgainMail = (row, origin) => planMail(row, 'Votre lien vers votre planner', ['Bonjour,', 'Voici le lien personnel de votre planner.', planLink(row, origin), PLAN_MAIL_CARE, 'Si vous n’avez rien demandé, ignorez cet email.', 'L’équipe Mon Nzonzi']);
const planRotateMail = (row, origin) => planMail(row, 'Le nouveau lien de votre planner', ['Bonjour,', 'Voici le nouveau lien de votre planner. L’ancien ne marche plus.', planLink(row, origin), PLAN_MAIL_CARE, 'L’équipe Mon Nzonzi']);
const planWarnMail = (row, origin) => planMail(row, 'Votre planner sera bientôt supprimé', ['Bonjour,', 'Vous n’avez pas ouvert votre planner depuis longtemps. Sans visite de votre part, il sera supprimé dans 30 jours, avec tout son contenu.', 'Ouvrez-le pour le garder un an de plus, ou pour télécharger votre copie.', planLink(row, origin), 'L’équipe Mon Nzonzi']);

// Rappel du jour, ou null s'il n'y a rien à dire. Une fois par semaine, ce qui arrive dans les 7 jours ;
// sans attendre la semaine : 30 jours, 7 jours et la veille d'une cérémonie, et 3 jours avant un paiement à un prestataire.
// Une échéance compte dès qu'elle tombe après le dernier rappel : un jour sans envoi est rattrapé le lendemain.
function planReminder(row, items, origin, today) {
  const tr = planTr(row.lang), dates = planDates(row), since = (row.reminded_at || row.paid_at).slice(0, 10);
  const fill = (text, vars) => text.replace(/\{([a-z])\}/g, (whole, name) => vars[name] ?? whole);
  const move = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * PLAN_DAY).toISOString().slice(0, 10);
  const show = day => new Date(day + 'T12:00:00Z').toLocaleDateString(PLAN_LOCALES[row.lang] || PLAN_LOCALES.fr, { day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(/^1 (?=\p{L}+$)/u, row.lang === 'fr' ? '1er ' : '1 ');
  const reached = (day, before) => before.some(n => move(day, -n) > since && move(day, -n) <= today);
  const week = move(today, 7), of = l => items.filter(x => x.l === l), byDay = (a, b) => a.day.localeCompare(b.day);
  const events = [...new Set(Object.values(dates))].filter(day => day >= today && reached(day, [30, 7, 1])).sort()
    .map(day => { const n = Math.round((Date.parse(day) - Date.parse(today)) / PLAN_DAY), x = Object.keys(dates).filter(k => dates[k] === day).map(k => tr(PLAN_STEPS[k])).join(', '); return n > 1 ? fill(tr('{x} : dans {n} jours'), { x, n }) : fill(n ? tr('{x} : c’est demain') : tr('{x} : c’est aujourd’hui'), { x }); });
  const tasks = of('tasks').filter(x => !x.k && x.o !== null && dates[x.c] >= today).map(x => ({ name: x.n, day: move(dates[x.c], -x.o) })).filter(x => x.day <= week).sort(byDay);
  const soon = tasks.filter(x => x.day >= today), late = tasks.filter(x => x.day < today).reverse();
  const pay = of('pro').filter(x => x.s === 'ok' && x.d && x.e > x.p && x.d <= week && x.d >= move(today, -30)).map(x => ({ name: x.n || tr(x.j), rest: x.e - x.p, day: x.d })).sort(byDay);
  const weekly = since <= move(today, -PLAN_REMIND_DAYS) && (soon.length || pay.length);
  if (!weekly && !events.length && !pay.some(x => x.day >= today && reached(x.day, [3]))) return null;
  const list = (title, rows, line, max = 8) => rows.length ? { title, list: [...rows.slice(0, max).map(line), ...(rows.length > max ? [fill(tr('et {n} de plus dans votre planner'), { n: rows.length - max })] : [])] } : null;
  const dated = x => fill(tr('{x}, avant le {y}'), { x: x.name, y: show(x.day) });
  const left = row.kind === 'homme' && dates.dot >= today && dates.dot <= move(today, 30) ? of('dot').filter(x => x.s === 'todo').length : 0;
  return planMail(row, events[0] || (pay.length ? tr('Votre planner : un paiement approche') : tr('Votre planner : à faire cette semaine')), [
    'Bonjour,', ...events,
    list(tr('À payer'), pay, x => fill(tr('{x} : {y} avant le {z}'), { x: x.name, y: planShort(Math.round(x.rest * 100), row.currency), z: show(x.day) })),
    list(tr('À faire cette semaine'), soon, dated), list(tr('En retard'), late, dated, 3),
    left && fill(tr('Articles de la dot encore à préparer : {n}'), { n: left }),
    planLink(row, origin),
    tr('Vous recevez cet email parce que les rappels sont activés dans ce planner. Pour les arrêter, ouvrez-le puis allez dans « Mes données ».'), 'L’équipe Mon Nzonzi',
  ]);
}

// ——— Achat ———
// Paiement confirmé par Stripe : ouvre le planner une seule fois, même si Stripe prévient plusieurs fois.
export async function planMarkPaid(env, origin, session, ctx) {
  const id = session?.metadata?.planner_id;
  if (!id || session.payment_status !== 'paid') return false;
  const intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || '';
  const rows = await planOpen(env, id, intent);
  if (!rows) return false;
  const [row] = rows, price = planAmount(rows.reduce((total, r) => total + r.amount_cents, 0), row.currency), names = rows.map(r => PLANS[r.kind].name).join(' + ');
  await payLater(ctx, Promise.all([
    planSendReady(env, rows, origin),
    sendMail(env, { team: true, to: adminEmails(env), subject: `${row.livemode ? '' : '[TEST] '}Planner vendu : ${price}`, text: `Bonjour,\n\nUne vente vient d’être payée : ${names} (${price}, référence ${payRef(id)}).\n\nVoir les ventes : ${origin}/partenaire/admin#boutique\n\nMon Nzonzi` }),
  ]));
  return true;
}
// Ouvre tous les planners d'un achat, une seule fois. Renvoie les lignes ouvertes, ou null si c'était déjà fait.
async function planOpen(env, orderId, intent = '') {
  const { results } = await env.DB.prepare("SELECT * FROM planners WHERE order_id = ? AND status = 'pending' ORDER BY kind DESC").bind(orderId).all();
  if (!results.length) return null;
  const now = new Date().toISOString();
  for (const row of results) {
    // Tâches écrites d'avance (identifiants fixes : un second passage n'ajoute rien).
    const tr = planTr(row.lang), tasks = row.kind === 'couple' ? planCoupleTasks.map(({ c, o, n, w }) => ({ n: tr(n), c, o, k: false, w })) : planTasks.map(([c, o, n]) => ({ n: tr(n), c, o, k: false }));
    await planWrite(env, row.id, tasks.map((d, i) => ({ id: 'tache-' + (i + 1), l: 'tasks', d })), now);
  }
  const done = await env.DB.prepare("UPDATE planners SET status = 'active', paid_at = ?, stripe_intent = ? WHERE order_id = ? AND status = 'pending'").bind(now, intent, orderId).run();
  return payChanges(done) ? results.map(row => ({ ...row, status: 'active', paid_at: now, stripe_intent: intent })) : null;
}
async function planSendReady(env, rows, origin) {
  const sent = await sendMail(env, planReadyMail(rows, origin));
  if (sent) await env.DB.prepare("UPDATE planners SET mail_at = ? WHERE order_id = ? AND status = 'active'").bind(new Date().toISOString(), rows[0].order_id).run();
  return sent;
}
// ——— Planner organisation dot offert avec une réservation ———
// Dès que le nzonzi accepte : le planner organisation dot (fiançailles + dot), sans paiement, une seule fois par famille (adresse email) et par réservation.
// S'il est déjà ouvert à cette adresse (acheté ou offert), il n'est pas donné une deuxième fois. Si la réservation est annulée, la famille le garde.
// Le planner mariage reste payant.
export async function planGiftDue(env, reference, familyEmail) {
  if (!plannerGift(env) || !env.DB || !reference) return false;
  return !await env.DB.prepare("SELECT 1 FROM planners WHERE booking_ref = ? OR (email = ? AND kind = 'homme' AND status = 'active' AND (gift = 1 OR livemode = ?))").bind(reference, planEmail(familyEmail), payLivemode(env)).first();
}
// Phrase ajoutée à l'email « … a accepté votre demande » ; le lien part dans un email à part, à garder.
export const PLAN_GIFT_LINE = 'En réservant sur Mon Nzonzi, vous recevez gratuitement notre planner organisation dot, pour préparer les fiançailles et la dot. Son lien arrive dans un autre email.';
// bookings : les réservations de la demande (une, ou deux pour fiançailles + dot). Leurs dates sont déjà écrites dans le planner.
export async function planBookingGift(env, bookings, origin = SITE_ORIGIN) {
  const [booking] = bookings;
  if (!await planGiftDue(env, booking.reference, booking.family_email)) return false;
  const email = planEmail(booking.family_email), id = crypto.randomUUID(), dates = {};
  let region = ''; try { region = JSON.parse(booking.published_json || booking.profile_json).region; } catch {}
  for (const b of bookings) if (planDate(b.ceremony_date || '')) dates[b.ceremony_type === 'fiancailles' ? 'fian' : 'dot'] = b.ceremony_date;
  await env.DB.prepare("INSERT INTO planners (id, order_id, kind, token, email, lang, gift, livemode, amount_cents, currency, booking_ref, dates, last_date, created_at) VALUES (?, ?, 'homme', ?, ?, ?, 1, ?, 0, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(id, id, payToken(), email, await mailLanguage(env, email), payLivemode(env), regionCountry(region) === 'Royaume-Uni' ? 'gbp' : 'eur', booking.reference, JSON.stringify(dates), Object.values(dates).sort().at(-1) || '', new Date().toISOString()).run();
  const rows = await planOpen(env, id);
  return Boolean(rows) && planSendReady(env, rows, origin);
}
// Réservations en cours dont le cadeau n'est pas parti (panne passagère, ou acceptées avant cette offre).
async function planGiftMissing(env, origin, now) {
  if (!plannerGift(env)) return 0;
  const { results } = await env.DB.prepare(`SELECT b.reference, b.family_email, b.ceremony_date, b.ceremony_type, p.published_json, p.profile_json FROM bookings b LEFT JOIN nzozi_profiles p ON p.user_id = b.user_id
    WHERE b.livemode = ? AND b.status IN ('accepted', 'reserved', 'paid') AND b.ceremony_date >= ? AND NOT EXISTS (SELECT 1 FROM planners WHERE booking_ref = b.reference) ORDER BY b.created_at LIMIT 200`).bind(payLivemode(env), new Date(now).toISOString().slice(0, 10)).all();
  let count = 0;
  for (const list of Map.groupBy(results, b => b.reference).values()) if (await planBookingGift(env, list, origin)) count++;
  return count;
}
// Remboursement fait dans Stripe : achat entièrement remboursé = ses planners se ferment (contenu effacé 30 jours plus tard).
export async function planRefunded(env, intent, refunded) {
  const { results } = await env.DB.prepare('SELECT id, amount_cents FROM planners WHERE stripe_intent = ? ORDER BY kind DESC').bind(intent).all();
  let left = Math.max(0, Number(refunded) || 0);
  const full = left >= results.reduce((total, r) => total + r.amount_cents, 0);
  for (const row of results) {
    const part = Math.min(left, row.amount_cents); left -= part;
    await env.DB.prepare('UPDATE planners SET refunded_cents = MAX(refunded_cents, ?) WHERE id = ?').bind(part, row.id).run();
  }
  if (full && results.length) await env.DB.prepare("UPDATE planners SET status = 'refunded', closed_at = ? WHERE stripe_intent = ? AND status = 'active'").bind(new Date().toISOString(), intent).run();
}
async function planOrder(request, env, url) {
  const form = new URLSearchParams(await request.text());
  const email = planEmail(form.get('email')), offer = form.get('planner') || '', currency = planCurrency(request, form.get('devise'));
  const fail = (error, status = 400) => payPage(planShop(request, env, { error, email, offer, currency }), status);
  if (form.get('site')) return fail('Votre commande n’a pas pu partir. Réessayez.');
  if (!Object.hasOwn(PLAN_OFFERS, offer)) return fail('Choisissez votre planner.');
  if (!planEmailOk(email)) return fail('Indiquez une adresse email valide.');
  if (form.get('accord') !== 'oui') return fail('Cochez la case pour continuer.');
  if (!planCanBuy(env, email)) return fail('La vente n’est pas encore ouverte.', 403);
  const now = new Date();
  const ipHash = await sha256((request.headers.get('CF-Connecting-IP') || '') + '|' + now.toISOString().slice(0, 10));
  const recent = await env.DB.prepare('SELECT COUNT(DISTINCT order_id) AS count FROM planners WHERE (ip_hash = ? OR email = ?) AND created_at > ?').bind(ipHash, email, new Date(now - 36e5).toISOString()).first();
  if (Number(recent?.count) >= 8) return fail('Trop d’essais. Réessayez dans une heure.', 429);
  const id = crypto.randomUUID(), lang = chosenLanguage(request) || 'fr', name = planTitle(offer);
  try {
    for (const [kind, price] of Object.entries(PLAN_OFFERS[offer].plans)) {
      await env.DB.prepare('INSERT INTO planners (id, order_id, kind, token, email, lang, livemode, amount_cents, currency, ip_hash, waiver_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), id, kind, payToken(), email, lang, payLivemode(env), price[currency], currency, ipHash, now.toISOString(), now.toISOString()).run();
    }
    const metadata = { kind: 'planner', planner_id: id };
    const session = await stripeCheckout(env, {
      mode: 'payment', locale: lang, customer_email: email, client_reference_id: id,
      expires_at: Math.floor(now / 1000) + 3600,
      success_url: url.origin + '/boutique/merci?session={CHECKOUT_SESSION_ID}', cancel_url: url.origin + '/boutique?planner=' + offer + (currency === planHomeCurrency(request) ? '' : '&devise=' + currency) + '#acheter',
      line_items: [{ quantity: 1, price_data: { currency, unit_amount: planOfferCents(offer, currency), product_data: { name: planTr(lang)(name), description: 'Mon Nzonzi · ' + payRef(id) } } }],
      payment_intent_data: { description: `Mon Nzonzi · ${name} · ${payRef(id)}`, receipt_email: email, metadata },
      metadata,
    });
    await env.DB.prepare('UPDATE planners SET stripe_session = ? WHERE order_id = ?').bind(session.id, id).run();
    return new Response(null, { status: 303, headers: { ...payHeaders, Location: session.url } });
  } catch (error) {
    await env.DB.prepare("DELETE FROM planners WHERE order_id = ? AND status = 'pending' AND stripe_session IS NULL").bind(id).run().catch(() => {});
    // La raison donnée par Stripe va dans les journaux Cloudflare ; elle n'est affichée qu'aux adresses de test.
    const reason = String(error?.message || 'erreur inconnue').slice(0, 300);
    console.error('Boutique : paiement refusé avant la page Stripe.', reason);
    return fail('Le paiement est momentanément indisponible. Réessayez dans quelques minutes.' + (planTestEmails(env).includes(email) ? '<br>Détail pour le test : ' + escapeHtml(reason) : ''), 502);
  }
}
// Lien perdu : même réponse que l'adresse soit connue ou non. Un email toutes les 10 minutes au plus.
async function planLost(request, env, url, ctx) {
  const email = planEmail(new URLSearchParams(await request.text()).get('email'));
  if (!planEmailOk(email)) return payPage(planShop(request, env, { lostError: 'Indiquez une adresse email valide.' }), 400);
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
  const load = async () => (await env.DB.prepare('SELECT * FROM planners WHERE stripe_session = ? ORDER BY kind DESC').bind(session).all()).results;
  let rows = await load(), [row] = rows;
  if (row?.status === 'pending' && stripeMode(env)) {
    // Retour de Stripe : la session est vérifiée tout de suite, sans attendre le webhook.
    try { const checked = await stripeCall(env, 'GET', '/checkout/sessions/' + encodeURIComponent(session)); if (await planMarkPaid(env, url.origin, checked, ctx)) [row] = rows = await load(); } catch {}
  }
  if (!row) return payPage(planNote('Achat introuvable', 'Nous ne retrouvons pas cet achat. Si votre carte a été débitée, écrivez-nous.', '/contact', 'Nous écrire'), 404);
  const open = rows.filter(r => r.status === 'active');
  if (row.status === 'pending') return payPage(planNote('Paiement en cours de vérification', 'Votre banque n’a pas encore confirmé. Le lien de votre planner partira par email dès la confirmation, en général en quelques minutes.', '/boutique', 'Retour à la boutique'));
  // Le bouton direct disparaît après 24 heures : ensuite, seul l'email donne le lien.
  const fresh = open.length && Date.now() - Date.parse(row.paid_at) < PLAN_DAY;
  const links = fresh ? open.map(r => ['/planner/' + r.token, PLANS[r.kind].open]) : [['/boutique', 'Retour à la boutique']];
  // Vente réelle et récente : comptée par Pinterest dans un cadre à part (purchaseMeasure), sans la session ni le lien.
  const measure = fresh && row.livemode && trackingConfig(env).pinterest
    ? `<iframe src="/boutique/mesure?planner=${rows.length > 1 ? 'deux' : row.kind}&amp;devise=${row.currency}&amp;ref=${(await sha256('achat|' + row.order_id)).slice(0, 24)}" referrerpolicy="no-referrer" hidden title="Mesure"></iframe>` : '';
  const note = rows.length > 1
    ? planNote('Merci, vos planners sont prêts', 'Leurs liens personnels viennent aussi de partir par email. Gardez cet email : il ouvre vos planners sur tous vos appareils.', links)
    : planNote('Merci, votre planner est prêt', 'Son lien personnel vient aussi de partir par email. Gardez cet email : il ouvre votre planner sur tous vos appareils.', links);
  return payPage(note.replace('</main>', () => measure + '</main>'));
}
// links : une adresse et son texte, ou une liste [adresse, texte].
function planNote(title, text, links, label) {
  const buttons = (Array.isArray(links) ? links : [[links, label]]).map(([href, name], i) => `<a class="btn${i ? ' secondary' : ''}" href="${escapeHtml(href)}">${name}</a>`).join('');
  return layout(title, `<main class="legal" id="main"><div class="shell"><p class="kicker">Boutique</p><h1>${title}</h1><p>${text}</p><p style="margin-top:22px;display:flex;flex-wrap:wrap;gap:12px">${buttons}</p></div></main>`);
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
// Fiches produit pour Google (données structurées de /boutique), à garder d'accord avec les conditions de vente (/cgu#planner) :
// envoi par email dès le paiement, sans frais ; pas de retour, l'acheteur renonce aux 14 jours avant de payer.
// Jamais de note ni d'avis ici tant que de vrais acheteurs n'en ont pas laissé (Google signale ces champs comme facultatifs).
const planGoogleText = {
  homme: 'Planner en ligne pour le futur marié : liste de la dot, tâches, délégation, budget et guide, des fiançailles au jour de la dot.',
  couple: 'Planner en ligne pour le mariage congolais : professionnels et contrats, déroulé du jour J, invités, budget et guide, de la mairie à la soirée.',
};
const planGoogleCountries = ['FR', 'BE', 'CH', 'LU', 'DE', 'GB'];
function planGoogleDelivery(currency) {
  const sameDay = { '@type': 'QuantitativeValue', minValue: 0, maxValue: 0, unitCode: 'DAY' };
  return {
    shippingDetails: { '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: currency.toUpperCase() },
      shippingDestination: planGoogleCountries.map(addressCountry => ({ '@type': 'DefinedRegion', addressCountry })),
      deliveryTime: { '@type': 'ShippingDeliveryTime', handlingTime: sameDay, transitTime: sameDay } },
    hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: planGoogleCountries, returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted' },
  };
}
const planShopCss = planBaseCss + `
.shop{padding-bottom:72px}.shop section{margin-top:clamp(44px,6vw,72px)}
.shop-hero{width:min(1400px,calc(100% - 32px));margin:0 auto;border-radius:36px;background:#F5E6DC;color:var(--ink);position:relative;overflow:hidden;padding:clamp(28px,5vw,64px) 0}
.shop-hero .shell{position:relative;display:grid;grid-template-columns:1.15fr 1fr;gap:clamp(28px,5vw,72px);align-items:center}
.shop-hero h1{max-width:13ch;margin-top:12px}.shop-hero .kicker{color:var(--bordeaux)}.shop-hero .lead{color:var(--muted);margin:18px 0 26px}
.shop-price{display:flex;align-items:baseline;gap:12px;margin-bottom:22px}.shop-price strong{font-size:56px;font-weight:300;line-height:1}
.shop-actions{display:flex;flex-wrap:wrap;gap:12px}
.shop-phone{background:#fff;border:1px solid #E6D3C7;box-shadow:0 18px 40px #8C3D2018;border-radius:32px;padding:9px;width:min(300px,100%);margin-inline:auto}.shop-phone img,.shop-phone video{display:block;width:100%;height:auto;border-radius:24px;background:var(--paper)}
.shop-film .shop-phone{position:relative}.shop-play{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:84px;height:84px;border-radius:50%;border:4px solid #fff;background:var(--bordeaux);box-shadow:0 10px 30px #382D2040;cursor:pointer;display:grid;place-items:center;padding:0}.shop-play[hidden]{display:none}.shop-play svg{width:40px;height:40px}.shop-play:hover{background:var(--bordeaux-dark)}.shop-play:focus-visible{outline:3px solid var(--bordeaux);outline-offset:3px}
.shop-view{border-radius:32px;padding:clamp(24px,4vw,56px) 0 0;overflow:hidden}.shop-view.homme{background:#F5E6DC}.shop-view.couple{background:var(--success)}
.shop-film{display:grid;grid-template-columns:300px minmax(0,1fr);gap:clamp(24px,5vw,72px);align-items:center;padding:0 clamp(20px,4vw,56px)}.shop-view.couple .shop-film{grid-template-columns:minmax(0,1fr) 300px}.shop-view.couple .shop-film>.shop-phone{order:2}.shop-film h2{margin:0}.shop-film .lead{margin:16px 0 24px;max-width:46ch}.shop-film .muted{margin-top:16px;font-size:15px}
.shop-shots{list-style:none;margin:0;padding:clamp(28px,4vw,48px) clamp(20px,4vw,56px) clamp(28px,4vw,56px);display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px}.shop-shots .shop-phone{width:100%;border-radius:26px;padding:7px;box-shadow:0 10px 26px #382D2014}.shop-shots img{border-radius:20px}.shop-shots p{margin-top:14px;line-height:1.4}
.shop h2{margin-bottom:24px}
.shop-phones{display:flex;align-items:flex-start;gap:16px;justify-content:center}.shop-phones .shop-phone{margin:0;flex:0 1 250px;min-width:0}.shop-phones .second{margin-top:44px}
.shop-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.shop-two article{display:flex;flex-direction:column}.shop-two h3,.shop-both h3{font-size:26px}.shop-two ul{margin:0 0 24px;padding:0;list-style:none}.shop-two li{border-top:1px solid #382D2020;padding:11px 0;font-weight:300}.shop-two li strong{font-weight:500}.shop-two .shop-price{margin:18px 0}.shop-two .shop-actions{margin-top:auto}.shop-two .homme{background:#F5E6DC;border-color:transparent}.shop-two .couple{background:var(--success);border-color:transparent}
.shop-both{margin-top:18px;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:clamp(20px,3vw,32px);display:flex;flex-wrap:wrap;gap:16px 32px;align-items:center;justify-content:space-between}.shop-both>div{flex:1 1 300px}.shop-both .shop-price{margin:0}.shop-free{margin:0 0 18px}.shop-money{margin-top:16px;color:var(--muted)}.shop-money a{display:inline-block;padding:10px 0;color:var(--bordeaux)}
.shop .shop-pick{grid-template-columns:minmax(0,1fr);border:0;margin:0;padding:0;display:grid;gap:8px;min-width:0}.shop-pick legend{font-weight:500;font-size:15px;margin-bottom:8px;padding:0}.shop-pick label{display:flex;gap:12px;align-items:center;min-height:52px;padding:8px 16px;border:1px solid var(--field-border);border-radius:14px;cursor:pointer}.shop-pick label:has(:checked){border-color:var(--bordeaux);background:#F5E6DC}.shop-pick span{flex:1}.shop-pick b{font-weight:500}.shop-pick input{width:20px;height:20px;accent-color:var(--bordeaux);margin:0;flex:none}
.shop-buy{display:grid;grid-template-columns:1.1fr 1fr;gap:clamp(24px,4vw,56px);align-items:start}.shop-buy form,.shop-lost{display:grid;gap:16px}.shop-box h3{text-wrap:balance}.shop-box{background:var(--card);border:1px solid var(--line);border-radius:24px;padding:clamp(20px,3vw,32px)}.shop-box h2{font-size:clamp(26px,3vw,36px)}.shop .check a{color:var(--bordeaux)}
.shop-steps{margin:0;padding:0;list-style:none;display:grid;gap:18px}.shop-steps p{color:var(--muted);font-weight:300;margin-top:4px}
.shop-lost{margin-top:28px;padding-top:22px;border-top:1px solid var(--line)}
.shop-error{background:#F3E1D9;border-radius:12px;padding:12px 16px;font-weight:500}.shop-test{background:var(--blanc);padding:10px 0;font-size:14px;margin-bottom:16px}
.shop-trap{position:absolute;left:-9999px}
@media(max-width:820px){.shop-hero{width:100%;border-radius:0 0 28px 28px}.shop-hero .shell,.shop-buy{grid-template-columns:minmax(0,1fr)}.shop-two{grid-template-columns:minmax(0,1fr)}.shop-phones .second{display:none}.shop-phones .shop-phone{flex:0 1 260px}.shop-film,.shop-view.couple .shop-film{grid-template-columns:minmax(0,1fr)}.shop-view.couple .shop-film>.shop-phone{order:0}.shop-shots{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scroll-padding-left:20px;gap:14px}.shop-shots li{flex:0 0 min(68vw,270px);scroll-snap-align:start}.shop .btn{width:100%}}
`;
// Vidéos : un gros bouton de lecture, puis les commandes du navigateur (là dès le départ sans JavaScript).
// Captures et vidéos : faites sur l'exemple, une version par langue (public/medias/boutique, voir DEPLOIEMENT.md).
function planShop(request, env, { error = '', lostError = '', email = '', offer = '', currency = planCurrency(request) } = {}) {
  const open = plannerOpen(env), usable = Boolean(stripeMode(env)) && mailEnabled(env), count = planModel.length, chosen = Object.hasOwn(PLAN_OFFERS, offer) ? offer : 'homme', gift = plannerGift(env);
  const planPrice = key => planShort(planOfferCents(key, currency), currency), pounds = currency === 'gbp', home = currency === planHomeCurrency(request);
  const buy = key => `/boutique?planner=${key}${home ? '' : '&amp;devise=' + currency}#acheter`;
  const lang = chosenLanguage(request) || 'fr', media = (name, type) => `/medias/boutique/${name}-${lang}.${type}`;
  const shot = (name, alt, loading = 'lazy') => `<img src="${media(name, 'webp')}" alt="${alt}" width="663" height="1190" loading="${loading}" decoding="async">`;
  const views = [
    ['homme', 'Le planner organisation dot <strong>en action</strong>', 'La famille vous remet sa liste. Vous la suivez jusqu’au jour de la dot, sans rien oublier et sans vous perdre dans les messages.', 'Vidéo : le planner organisation dot', [
      ['liste', 'Vous savez ce qui est prêt et ce qui reste à acheter.'], ['fiche', 'Chaque article a sa taille, son prix et la personne qui s’en charge.'],
      ['taches', 'Les tâches se placent toutes seules, avec leurs dates.'], ['budget', 'Vous voyez ce que la dot coûte et ce que la famille apporte.']]],
    ['couple', 'Le planner mariage <strong>en action</strong>', 'La mairie, l’église, la salle, le traiteur, les invités : tout est au même endroit, et vous le remplissez à deux.', 'Vidéo : le planner mariage', [
      ['prestataires', 'Vous voyez les paiements qui approchent.'], ['fiche', 'Téléphone, devis et contrat signé se retrouvent tout de suite.'],
      ['jour', 'Chacun sait quoi faire, et à quelle heure.'], ['invites', 'Vous savez combien de personnes viennent, famille par famille.']]],
  ];
  const products = [
    ['homme', 'Pour le futur marié, des fiançailles au jour de la dot.', [
      `<strong>La liste de la dot</strong> : ${count} articles courants déjà écrits, côté papa et côté maman. Vous suivez qui achète, la taille, le prix, et ce qui se donne en argent.`,
      '<strong>Vos tâches</strong> : de l’annonce aux oncles jusqu’à la dot emballée.', '<strong>Votre délégation</strong> : qui vient, qui fait quoi, qui a confirmé.',
      '<strong>Le budget</strong> : ce qui est prévu, payé, et les cotisations de la famille.', '<strong>Le guide de la dot</strong> : les étapes, les questions à poser aux aînés, les mots à connaître.']],
    ['couple', 'Pour vous deux, de la mairie à la fin de la soirée.', [
      '<strong>Les prestataires</strong> : une fiche pour chacun, avec ses coordonnées, le devis et le contrat signés, les acomptes et les prochains paiements.', '<strong>Le déroulé du jour J</strong> : un modèle heure par heure, à adapter et à envoyer à l’animateur et au DJ.',
      '<strong>Les invités</strong> : comptés par famille, avec les réponses et les tables.', '<strong>Vos tâches, le cortège et le budget</strong> : qui fait quoi, mois par mois, avec les cotisations.',
      '<strong>Le guide du mariage</strong> : la mairie, l’église, les contrats, la soirée congolaise.']],
  ];
  const steps = [
    ['Vous achetez une seule fois', 'Un email suffit. Pas d’abonnement, pas de mot de passe.'],
    ['Vous recevez votre lien', 'Il ouvre votre planner sur votre téléphone et sur votre ordinateur. Vous pouvez le partager avec un proche qui vous aide.'],
    ['Vous recevez des rappels', 'Un email avant chaque cérémonie, chaque paiement et chaque tâche à faire. Vous pouvez les arrêter quand vous voulez.'],
    ['Rien ne se perd', 'Chaque changement est enregistré tout de suite. Une ligne effacée par erreur se retrouve pendant 30 jours.'],
  ];
  return layout('Planners de mariage congolais', `<style>${planShopCss}</style><main class="shop" id="main">
  ${open ? '' : '<div class="shop-test"><div class="shell">Page en test : la vente n’est pas ouverte au public.</div></div>'}
  <div class="shop-hero">${PLAN_PATTERN}<div class="shell"><div><p class="kicker">Boutique</p><h1>Préparez votre mariage <strong>sans rien oublier</strong></h1>
  <p class="lead">Deux planners en ligne pensés pour les mariages congolais : un pour la dot, un pour la mairie, l’église et la soirée.</p>
  <div class="shop-actions"><a class="btn" href="#planners">Choisir mon planner</a><a class="btn secondary" href="#videos">Voir les vidéos</a></div></div>
  <div class="shop-phones" aria-hidden="true">${['homme', 'couple'].map((key, i) => `<div class="shop-phone${i ? ' second' : ''}">${shot(key + '-accueil', '', 'eager')}</div>`).join('')}</div></div></div>
  <div class="shell">${views.map(([key, title, text, label, shots], i) => `<section class="shop-view ${key}" ${i ? '' : 'id="videos" '}aria-labelledby="vue-${key}"><div class="shop-film"><div class="shop-phone"><video controls playsinline preload="none" poster="${media(key + '-affiche', 'webp')}" width="720" height="1280" aria-label="${label}"><source src="${media(key, 'mp4')}" type="video/mp4"></video><button type="button" class="shop-play" aria-label="Lancer la vidéo" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l12 7-12 7z" fill="#fff"/></svg></button></div>
  <div><h2 id="vue-${key}">${title}</h2><p class="lead">${text}</p><div class="shop-actions"><a class="btn" href="${buy(key)}">Acheter</a></div><p class="muted">Vidéo de 35 secondes, sans son. Exemple avec une famille fictive.</p></div></div>
  <ul class="shop-shots" tabindex="0" aria-label="Captures d’écran">${shots.map(([name, line]) => `<li><div class="shop-phone">${shot(key + '-' + name, '')}</div><p>${line}</p></li>`).join('')}</ul></section>`).join('')}
  <section id="planners" aria-labelledby="shop-planners"><h2 id="shop-planners">Choisissez <strong>votre planner</strong></h2>${gift ? `<div class="shop-both shop-free"><div><h3>Planner organisation dot offert avec votre nzonzi</h3><p>Réservez votre nzonzi sur Mon Nzonzi : dès qu’il accepte votre demande, vous recevez le planner organisation dot par email, sans rien payer.</p></div><a class="btn" href="/nzonzi">Voir les nzonzi</a></div>` : ''}<div class="shop-two">${products.map(([key, text, inside]) => `<article class="shop-box ${key}"><h3>${planTitle(key)}</h3><p>${text}</p><p class="shop-price"><strong>${planPrice(key)}</strong><span>en une fois</span></p><ul>${inside.map(line => `<li>${line}</li>`).join('')}</ul><div class="shop-actions"><a class="btn" href="${buy(key)}">Acheter</a></div></article>`).join('')}</div>
  <div class="shop-both"><div><h3>Les deux planners</h3><p>Chacun garde son propre lien : la liste de la dot reste entre vous et votre famille.</p></div><p class="shop-price"><strong>${planPrice('deux')}</strong><span>au lieu de ${planShort(planOfferCents('homme', currency) + planOfferCents('couple', currency), currency)}</span></p><a class="btn" href="${buy('deux')}">Acheter les deux</a></div>
  ${pounds || planHomeCurrency(request) === 'gbp' || lang === 'en' ? `<p class="shop-money"><span>${pounds ? 'Prix en livres sterling.' : 'Prix en euros.'}</span> <a href="/boutique?devise=${pounds ? 'eur' : 'gbp'}#planners">${pounds ? 'Voir les prix en euros' : 'Voir les prix en livres'}</a></p>` : ''}</section>
  <section class="shop-buy" id="acheter" aria-labelledby="shop-buy"><div class="shop-box"><h2 id="shop-buy">Acheter</h2>
  ${error ? `<p class="shop-error" role="alert" style="margin-bottom:16px">${error}</p>` : ''}${usable ? `<form method="post" action="/boutique#acheter"><input type="hidden" name="devise" value="${currency}">
  <fieldset class="shop-pick"><legend>Votre planner</legend>${Object.entries(PLAN_OFFERS).map(([key, o]) => `<label for="offre-${key}"><input type="radio" id="offre-${key}" name="planner" value="${key}"${key === chosen ? ' checked' : ''} required><span>${o.name}</span><b>${planPrice(key)}</b></label>`).join('')}</fieldset>
  <label class="field" for="shop-email"><span>Votre email, pour recevoir votre lien</span><input id="shop-email" name="email" type="email" autocomplete="email" required maxlength="200" placeholder="vous@exemple.fr" value="${escapeHtml(email)}"></label>
  <label class="shop-trap" aria-hidden="true">Site<input name="site" tabindex="-1" autocomplete="off"></label>
  <label class="check" for="shop-ok"><input type="checkbox" id="shop-ok" name="accord" value="oui" required><span>Je veux y accéder tout de suite et je renonce à mon droit de rétractation de 14 jours. J’accepte les <a href="/cgu#planner">conditions de vente</a>.</span></label>
  ${gift ? '<p class="muted">Vous réservez un nzonzi sur Mon Nzonzi ? Ne payez pas le planner organisation dot : il vous est offert.</p>' : ''}<button class="btn" type="submit">Commander et payer</button>
  <p class="muted">Paiement par carte sur la page sécurisée de Stripe. Mon Nzonzi ne voit jamais votre numéro de carte.</p></form>` : '<p>Le paiement est momentanément indisponible. Revenez un peu plus tard.</p>'}
  <form class="shop-lost" id="lien" method="post" action="/boutique/lien"><h3>Vous avez déjà un planner ?</h3>${lostError ? `<p class="shop-error" role="alert">${lostError}</p>` : ''}<label class="field" for="lost-email"><span>Votre email d’achat</span><input id="lost-email" name="email" type="email" autocomplete="email" required maxlength="200"></label><button class="btn secondary" type="submit">Recevoir mon lien</button></form></div>
  <div><h2>Comment <strong>ça marche</strong></h2><ol class="shop-steps">${steps.map(([t, p]) => `<li><h3>${t}</h3><p>${p}</p></li>`).join('')}</ol></div></section>
  ${gift ? '' : '<section class="shop-box"><h3>Et gratuitement sur Mon Nzonzi</h3><p style="margin:8px 0 18px">Trouvez un nzonzi vérifié pour parler au nom de votre famille, et envoyez-lui votre demande.</p><a class="btn secondary" href="/nzonzi">Voir les nzonzi</a></section>'}</div></main>
  <script>
  for (const button of document.querySelectorAll('.shop-play')) {
    const film = button.previousElementSibling;
    film.controls = false; button.hidden = false;
    button.onclick = () => { for (const other of document.querySelectorAll('.shop-film video')) if (other !== film) other.pause(); button.hidden = true; film.controls = true; film.play().catch(() => {}); film.focus(); };
    film.onended = () => { film.controls = false; button.hidden = false; film.load(); };
  }
  </script>`,
  { seo: open ? { fullTitle: 'Planner de mariage congolais : dot, église, soirée · Mon Nzonzi', path: '/boutique', description: 'Préparez votre dot et votre mariage congolais : liste de la dot, prestataires, déroulé du jour J, invités, budget et guide. Paiement unique, sans abonnement.', jsonLd: [
    breadcrumbs([['Accueil', '/'], ['Boutique', '/boutique']]),
    ...products.map(([key]) => ({ '@context': 'https://schema.org', '@type': 'Product', name: planTitle(key) + ' · mariage congolais', description: planGoogleText[key], image: SITE_ORIGIN + media(key + '-affiche', 'webp'), brand: { '@type': 'Brand', name: 'Mon Nzonzi' },
      offers: { '@type': 'Offer', url: SITE_ORIGIN + '/boutique', price: (planOfferCents(key, currency) / 100).toFixed(2), priceCurrency: currency.toUpperCase(), availability: 'https://schema.org/InStock', ...planGoogleDelivery(currency) } })),
  ] } : null });
}

// Encart de la page d'accueil : les deux planners, leur prix dans la devise du visiteur, un lien vers la boutique.
export function shopTeaser(request, env) {
  const currency = planHomeCurrency(request), lang = chosenLanguage(request) || 'fr';
  const offers = [['homme', 'Pour le futur marié, des fiançailles au jour de la dot.'], ['couple', 'Pour vous deux, de la mairie à la fin de la soirée.']];
  return `<section class="shop-teaser" aria-labelledby="shop-teaser-title"><div class="shell"><div class="shop-teaser-box">
  <div><p class="kicker">Boutique</p><h2 id="shop-teaser-title">Préparez votre mariage <strong>sans rien oublier</strong></h2>
  <p>Deux planners en ligne pensés pour les mariages congolais : un pour la dot, un pour la mairie, l’église et la soirée.</p>
  <ul>${offers.map(([key, text]) => `<li><div><h3>${planTitle(key)}</h3><p>${text}</p></div><strong>${planShort(planOfferCents(key, currency), currency)}</strong></li>`).join('')}</ul>
  ${plannerGift(env) ? '<p class="shop-teaser-gift"><strong>Planner organisation dot offert</strong> si vous réservez votre nzonzi sur Mon Nzonzi.</p>' : ''}<div class="shop-teaser-actions"><a class="btn" href="/boutique">Découvrir la boutique</a><a class="btn secondary" href="/boutique#videos">Voir les vidéos</a></div></div>
  <div class="shop-teaser-phones" aria-hidden="true">${['homme', 'couple'].map(key => `<img src="/medias/boutique/${key}-accueil-${lang}.webp" alt="" width="663" height="1190" loading="lazy" decoding="async">`).join('')}</div>
</div></div></section>
`;
}

// Encart dans un article du blog, à la place de <!--planner:homme-->, <!--planner:couple--> ou <!--planner:deux--> (worker/blog.js).
export function blogPlanner(request, env, key) {
  const lang = chosenLanguage(request) || 'fr', currency = planHomeCurrency(request);
  const [title, text, image, main, second] = {
    homme: ['Toute votre dot dans une seule liste', 'Les articles courants sont déjà écrits, côté papa et côté maman. Vous suivez les achats, les tailles, les cotisations et les tâches, avec des rappels par email.', 'homme-liste', ['/boutique?planner=homme#acheter', 'Acheter le planner'], ['/boutique#vue-homme', 'Voir le planner']],
    couple: ['Vos prestataires, vos invités et votre jour J au même endroit', 'Une fiche par prestataire avec ses devis et ses contrats, les paiements à venir, les invités par famille et le déroulé heure par heure. À remplir à deux.', 'couple-prestataires', ['/boutique?planner=couple#acheter', 'Acheter le planner'], ['/boutique#vue-couple', 'Voir le planner']],
    deux: ['Prêts à vous lancer ?', 'Le planner organisation dot pour les fiançailles et la dot, le planner mariage pour la mairie, l’église et la soirée. Les deux ensemble coûtent moins cher.', '', ['/boutique?planner=deux#acheter', 'Prendre les deux planners'], ['/boutique', 'Découvrir la boutique']],
  }[key];
  return `<aside class="blog-planner${image ? '' : ' wide'}" aria-label="${PLAN_OFFERS[key].name}"><div><p class="kicker">${PLAN_OFFERS[key].name}</p><h3>${title}</h3><p>${text}</p>
  <p class="blog-planner-price"><strong>${planShort(planOfferCents(key, currency), currency)}</strong><span>Paiement unique, sans abonnement</span></p>
  ${key === 'homme' && plannerGift(env) ? '<p class="blog-planner-gift"><strong>Planner organisation dot offert</strong> si vous réservez votre nzonzi sur Mon Nzonzi.</p>' : ''}<div class="shop-teaser-actions"><a class="btn" href="${main[0]}">${main[1]}</a><a class="btn secondary" href="${second[0]}">${second[1]}</a></div></div>
  ${image ? `<img src="/medias/boutique/${image}-${lang}.webp" alt="" width="663" height="1190" loading="lazy" decoding="async">` : ''}</aside>`;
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
.pl-figs{display:flex;flex-wrap:wrap;gap:14px}.pl-figs>div{flex:1 1 calc(33.3% - 14px);min-width:min-content}.pl-figs b{display:block;font-size:clamp(20px,4.6vw,34px);font-weight:500;line-height:1.1;white-space:nowrap}.pl-figs span{color:var(--muted);font-size:15px;line-height:1.3;display:block}
.pl-two{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));align-items:start}
.pl-hd{display:flex;justify-content:space-between;gap:10px;align-items:baseline;flex-wrap:wrap}.pl-hd span{color:var(--muted);font-size:15px}
.pl-edit{border:0;background:none;color:inherit;font:inherit;cursor:pointer;text-align:right;min-height:44px;padding:4px 0 4px 8px;white-space:nowrap}.pl-edit small{text-decoration:underline;text-underline-offset:3px}
.pl-steps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.pl-steps.three{grid-template-columns:repeat(3,minmax(0,1fr))}.pl-list li.run{grid-template-columns:52px minmax(0,1fr) auto}.pl-list time{font-weight:500}.pl-tel{display:inline-block;padding:8px 0;color:var(--bordeaux)}.pl-links{display:flex;flex-wrap:wrap;gap:0 18px}.pl-links a,.pl-links button{display:inline-flex;align-items:center;min-height:44px;color:var(--bordeaux);border:0;background:none;padding:0;font:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer;overflow-wrap:anywhere;text-align:left}.pl-dialog dl{margin:0;display:grid;gap:10px}.pl-dialog dt{color:var(--muted);font-size:15px}.pl-dialog dd{margin:0;overflow-wrap:anywhere;white-space:pre-line}.pl-dialog dd a{color:var(--bordeaux)}.pl-docs{list-style:none;margin:0;padding:0}.pl-docs li{display:flex;gap:12px;justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding:8px 0}.pl-docs li>div{min-width:0}.pl-docs a,.pl-docs .open{color:var(--bordeaux);font:inherit;font-weight:500;border:0;background:none;padding:0;text-decoration:underline;text-underline-offset:3px;cursor:pointer}.pl-docs small{display:block;color:var(--muted);overflow-wrap:anywhere}.pl-add{display:grid;gap:12px;background:var(--success);border-radius:16px;padding:16px}.pl-add .btn{position:relative;justify-self:start;cursor:pointer}.pl-add input[type=file]{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer}.pl-add .btn:focus-within{outline:3px solid var(--bordeaux);outline-offset:2px}.pl-add .btn[aria-disabled=true]{opacity:.55;pointer-events:none}.pl-dialog textarea{min-height:92px}.pl-steps button{border:0;text-align:left;border-radius:16px;padding:16px;background:var(--blanc);color:var(--ink);font:inherit;cursor:pointer}.pl-steps b,.pl-steps span{display:block}.pl-steps b{font-weight:500}.pl-steps .next{background:#F5E6DC;box-shadow:inset 0 0 0 1.5px var(--bordeaux)}
.pl-start{background:var(--success);border-color:transparent}.pl-start ol{margin:12px 0 0;padding:0;list-style:none}.pl-start li{display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;justify-content:space-between;padding:14px 0;border-top:1px solid #382D2026}.pl-start li>div{flex:1 1 240px}.pl-start b{font-weight:500}.pl-start li.ok b::after{content:' ✓';color:var(--olive)}
.pl details{border-top:1px solid var(--line)}.pl details:first-child{border:0}.pl summary{cursor:pointer;font-size:19px;font-weight:500;padding:14px 0}.pl details>div{padding-bottom:18px;max-width:68ch}.pl details ol,.pl details ul{margin:8px 0;padding-left:22px}.pl details li{margin:6px 0}.pl details p{margin:8px 0}.pl-locked{display:flex;flex-wrap:wrap;gap:2px 14px;justify-content:space-between;border-top:1px solid var(--line);padding:14px 0;font-size:19px;font-weight:500;color:var(--muted)}.pl-locked small{font-weight:400;font-size:15px}
.pl-dialog{border:0;border-radius:22px;background:var(--card);color:var(--ink);width:min(500px,calc(100vw - 24px));max-height:calc(100dvh - 24px);padding:22px}.pl-dialog::backdrop{background:#382D2066}.pl-dialog form{display:grid;gap:14px}.pl-dialog h2{font-size:28px;font-weight:500}.pl-dialog h3{font-size:18px;margin-top:8px}.pl-dialog .check{font-size:16px}.pl-dialog .check small{color:var(--muted)}.pl-pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:end}.pl-stick{position:sticky;bottom:-22px;background:var(--card);padding:12px 0 22px;margin-bottom:-22px;border-top:1px solid var(--line)}.pl-error{color:var(--bordeaux-dark);font-weight:500}.pl-error:empty{display:none}
#plan-toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#fff;color:var(--ink);border:1px solid var(--line);box-shadow:0 8px 28px #382D2030;border-radius:24px;padding:11px 20px;z-index:9;display:flex;gap:16px;align-items:center;width:max-content;max-width:92vw}#plan-toast[hidden]{display:none}#plan-toast button{border:0;background:none;color:var(--bordeaux);font:inherit;font-weight:600;text-decoration:underline;text-underline-offset:3px;min-height:32px;cursor:pointer}
.pl-end{padding:64px 0}.pl-end p{margin-top:16px}
@media(max-width:720px){.pl .shell{width:calc(100% - 32px)}.pl-card{padding:16px}.pl-hero .shell{padding:20px 0 22px}}
@media print{.lang-switch,.site-header,footer,.pl-nav,.pl-save,.pl-demo,.pl .btn,.pl-edit small,.pl-chip,#plan-toast{display:none!important}.pl-hero{background:none;color:#000}.pl-pattern{display:none}.pl-card{break-inside:avoid}}
`;
function planPageHtml({ lang, kind, row = null, content, files = false, currency = row?.currency || 'eur', asked = '' }) {
  const tr = planTr(lang), demo = !row, couple = kind === 'couple', chaptersOf = couple ? planCoupleGuide : planGuide, words = plannerDictionary(lang);
  // Les phrases du guide complet ne sont pas envoyées avec l'exemple.
  const guide = new Set([...planGuidePhrases(planGuide), ...planGuidePhrases(planCoupleGuide)]);
  const data = {
    demo, kind, id: row?.id || 'exemple', api: row ? `/planner/${row.token}/api` : '', copy: row ? `/planner/${row.token}/copie.csv` : '', docs: row && files ? `/planner/${row.token}/fichiers` : '', locale: PLAN_LOCALES[lang] || PLAN_LOCALES.fr, currency,
    ...(couple ? { trades: planTrades, moments: planMoments, run: planRun } : { groups: planGroups, model: planModel.map(({ g, n, q, off, m }) => ({ g, n, q, off, m })) }), words: Object.fromEntries(Object.entries(words).filter(([key]) => !guide.has(key))), ...content,
  };
  const block = ([kind, body]) => kind === 'p' ? `<p>${tr(body)}</p>` : `<${kind}>${body.map(line => `<li>${tr(line)}</li>`).join('')}</${kind}>`;
  const chapters = chaptersOf.map(([title, blocks], i) => demo && i ? `<p class="pl-locked"><span>${tr(title)}</span><small>${tr('Dans la version complète')}</small></p>` : `<details${i ? '' : ' open'}><summary>${tr(title)}</summary><div>${blocks.map(block).join('')}</div></details>`).join('');
  return layout(PLANS[kind].name, `<style>${planAppCss}</style><main class="pl" id="main">
  ${demo ? `<div class="pl-demo"><div class="shell"><span>${tr('Exemple avec une famille fictive. Touchez à tout : rien n’est gardé.')}</span><a class="btn" href="/boutique?planner=${kind}${asked}#acheter">${tr('Acheter le planner')}</a></div></div>` : ''}
  <div class="pl-hero">${PLAN_PATTERN}<div class="shell"><div><h1 id="plan-title">${couple ? tr('Notre mariage') : tr('Ma dot')}</h1><p id="plan-next"></p></div><output id="plan-count"></output></div></div>
  <nav class="pl-nav" aria-label="${escapeHtml(tr('Rubriques du planner'))}"><div class="shell" id="plan-tabs"></div></nav>
  <div class="shell">${demo ? '' : '<p class="pl-save" role="status"><span data-save></span></p>'}<div id="plan-view"></div>
  <div id="plan-guide" hidden><div class="pl-top"><div><h2>${couple ? tr('Le guide du mariage') : tr('Le guide de la dot')}</h2><p>${couple ? tr('De la mairie à la fin de la soirée. Les usages changent selon les familles, les pays et les églises : vérifiez toujours auprès d’eux.') : tr('L’essentiel pour comprendre et bien préparer. Chaque famille a ses usages : en cas de doute, ce sont vos aînés qui ont raison.')}</p></div></div><div class="pl-card">${chapters}</div></div></div>
  </main><dialog class="pl-dialog" id="plan-dialog" aria-labelledby="plan-dialog-title"><form id="plan-form" method="dialog"></form></dialog><div id="plan-toast" role="status" hidden></div>
  <script type="application/json" id="plan-data" data-i18n="off">${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script data-i18n="off">${PLAN_CLIENT}</script>`, { app: false });
}
function planDemo(request, kind) {
  const lang = chosenLanguage(request) || 'fr', tr = planTr(lang), day = n => new Date(Date.now() + n * PLAN_DAY).toISOString().slice(0, 10);
  const items = kind === 'couple' ? planCoupleDemo(tr, day) : planDemoItems(tr);
  const files = items.filter(x => x.l === 'pro' && x.s !== 'idee').map((x, i) => ({ id: 'document-' + i, i: x.id, k: x.g ? 'contrat' : 'devis', n: `${tr(PLAN_FILE_KINDS[x.g ? 'contrat' : 'devis'])} ${x.n}.pdf`, s: 184000 + i * 21000, at: day(-20 + i), x: '' }));
  const content = kind === 'couple' ? { items, files, dates: { mairie: day(200), eglise: day(200), soiree: day(200) }, names: tr('Merveille et Jonathan') } : { items, dates: { fian: day(40), dot: day(110) }, names: '' };
  const currency = planCurrency(request);
  return payPage(planPageHtml({ lang, kind, currency, asked: currency === planHomeCurrency(request) ? '' : '&amp;devise=' + currency, content: { files: [], ...content, trash: [] } }));
}

// /boutique, /boutique/essai, /boutique/essai/couple, /boutique/merci, /boutique/mesure, /boutique/lien
export async function shopRoute(request, env, url, ctx) {
  const path = url.pathname.replace(/\/+$/, ''), read = ['GET', 'HEAD'].includes(request.method);
  if (!env.DB || !['/boutique', '/boutique/essai', '/boutique/essai/couple', '/boutique/merci', '/boutique/mesure', '/boutique/lien'].includes(path)) return null;
  // Retour de paiement et lien perdu : toujours possibles, même si la vente est refermée ensuite.
  if (path === '/boutique/merci' && request.method === 'GET') return planThanks(env, url, ctx);
  if (path === '/boutique/mesure') {
    const offer = url.searchParams.get('planner') || '', currency = url.searchParams.get('devise'), ref = url.searchParams.get('ref') || '';
    if (request.method !== 'GET' || !Object.hasOwn(PLAN_OFFERS, offer) || !planCurrencies.includes(currency) || !/^[a-f0-9]{24}$/.test(ref)) return null;
    return purchaseMeasure(env, { offer, currency, ref, cents: planOfferCents(offer, currency) });
  }
  if (!plannerVisible(env) && path !== '/boutique/lien') return null;
  if (read) {
    if (path === '/boutique/lien') return new Response(null, { status: 303, headers: { ...payHeaders, Location: '/boutique#lien' } });
    // Les exemples ne s'ouvrent plus sur le site : anciens liens renvoyés vers la boutique. PLANNER_DEMO sert seulement à refaire captures et vidéos, hors ligne.
    if (path.startsWith('/boutique/essai') && env.PLANNER_DEMO !== 'true') {
      const params = new URLSearchParams(url.searchParams); params.set('planner', path.endsWith('/couple') ? 'couple' : 'homme');
      return new Response(null, { status: 302, headers: { ...payHeaders, Location: '/boutique?' + params } });
    }
    const response = path.startsWith('/boutique/essai') ? planDemo(request, path.endsWith('/couple') ? 'couple' : 'homme') : payPage(planShop(request, env, { offer: url.searchParams.get('planner') || '' }));
    if (path === '/boutique' && plannerOpen(env)) response.headers.set('X-Robots-Tag', catalogHeaders['X-Robots-Tag']);
    return request.method === 'HEAD' ? new Response(null, response) : response;
  }
  if (request.method !== 'POST' || !['/boutique', '/boutique/lien'].includes(path)) return new Response(null, { status: 405, headers: payHeaders });
  if (request.headers.get('Origin') !== url.origin) return payPage(planShop(request, env, { error: 'Origine de la demande non autorisée.' }), 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) return new Response(null, { status: 415, headers: payHeaders });
  if (Number(request.headers.get('Content-Length')) > 4000) return new Response(null, { status: 413, headers: payHeaders });
  return path === '/boutique' ? planOrder(request, env, url) : planLost(request, env, url, ctx);
}

// /planner/<lien>, /planner/<lien>/api, /planner/<lien>/copie.csv, /planner/<lien>/fichiers (envoi), /planner/<lien>/fichiers/<id> (lecture)
export async function plannerRoute(request, env, url) {
  const match = /^\/planner\/([A-Za-z0-9_-]{32})(\/api|\/copie\.csv|\/fichiers(?:\/([a-f0-9-]{36}))?)?\/?$/.exec(url.pathname), api = match?.[2] === '/api' || (match?.[2] === '/fichiers' && request.method !== 'GET');
  const row = match && env.DB ? await env.DB.prepare('SELECT * FROM planners WHERE token = ?').bind(match[1]).first() : null;
  if (!row || row.status !== 'active') {
    if (api) return payJson({ error: 'Ce lien ne marche plus.' }, 404);
    if (row?.status === 'refunded') return payPage(planNote('Planner fermé', 'Ce planner a été remboursé, il n’est plus accessible.', '/contact', 'Nous écrire'), 410);
    return payPage(planNote('Ce lien ne marche pas', 'Il a peut-être été remplacé ou mal copié. Ouvrez le dernier lien reçu par email, ou redemandez-le.', plannerVisible(env) ? '/boutique#lien' : '/contact', plannerVisible(env) ? 'Recevoir mon lien' : 'Nous écrire'), 404);
  }
  if (match[2]?.startsWith('/fichiers')) return match[3] ? planFileRead(request, env, row, match[3]) : planFileAdd(request, env, url, row);
  if (api) return planApi(request, env, url, row);
  if (request.method !== 'GET') return new Response(null, { status: request.method === 'HEAD' ? 200 : 405, headers: payHeaders });
  if (match[2]) {
    try { await planSeen(env, row); } catch { /* la copie part quand même */ }
    return planCopy(env, row, chosenLanguage(request) || 'fr');
  }
  // Lien ouvert sur un nouvel appareil : le planner s'affiche dans la langue de l'achat. « langue=ok » évite une boucle si les cookies sont refusés.
  if (!chosenLanguage(request) && row.lang !== 'fr' && !url.searchParams.has('langue')) return new Response(null, { status: 303, headers: { ...payHeaders, Location: `/langue/${row.lang}?retour=${encodeURIComponent(`/planner/${row.token}?langue=ok`)}` } });
  return payPage(planPageHtml({ lang: chosenLanguage(request) || 'fr', kind: row.kind, row, content: await planContent(env, row), files: Boolean(env.BUCKET) }));
}
// Type du fichier d'après son contenu, jamais d'après ce qu'annonce le navigateur.
function planFileType(bytes) {
  const str = (a, b) => String.fromCharCode(...bytes.slice(a, b));
  if (str(0, 1024).includes('%PDF-')) return 'application/pdf';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes[0] === 137 && str(1, 8) === 'PNG\r\n\x1a\n') return 'image/png';
  return str(0, 4) === 'RIFF' && str(8, 12) === 'WEBP' ? 'image/webp' : '';
}
// Envoi d'un document : PUT /planner/<lien>/fichiers?ligne=<prestataire>&type=<type>&nom=<nom>, le fichier dans le corps.
async function planFileAdd(request, env, url, row) {
  if (request.method !== 'PUT' || row.kind !== 'couple') return payJson({ error: 'Méthode non autorisée.' }, 405);
  if (request.headers.get('Origin') !== url.origin) return payJson({ error: 'Origine non autorisée.' }, 403);
  if (!env.BUCKET) return payJson({ error: 'L’ajout de documents est momentanément indisponible.' }, 503);
  if (Number(request.headers.get('Content-Length')) > PLAN_FILE_MAX) return payJson({ error: 'Ce document dépasse 10 Mo.' }, 413);
  const item = url.searchParams.get('ligne') || '', kind = url.searchParams.get('type') || '';
  const name = (url.searchParams.get('nom') || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069/\\]/g, '').trim().slice(-120) || 'document';
  if (!Object.hasOwn(PLAN_FILE_KINDS, kind)) return payJson({ error: 'Requête invalide.' }, 400);
  try {
    if (!await env.DB.prepare("SELECT 1 FROM planner_items WHERE planner_id = ? AND id = ? AND list = 'pro' AND deleted_at IS NULL").bind(row.id, item).first()) return payJson({ error: 'Ce prestataire n’existe plus.' }, 404);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > PLAN_FILE_MAX) return payJson({ error: 'Ce document dépasse 10 Mo.' }, 413);
    const type = planFileType(bytes);
    if (!type) return payJson({ error: 'Choisissez un PDF ou une photo (JPG, PNG, WebP).' }, 415);
    // La corbeille compte double de place au plus : elle se vide après 30 jours.
    const used = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS total, COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN size ELSE 0 END), 0) AS kept, COALESCE(SUM(deleted_at IS NULL), 0) AS active FROM planner_files WHERE planner_id = ?').bind(row.id).first();
    if (used.active >= PLAN_FILES_COUNT || used.n >= 2 * PLAN_FILES_COUNT || used.kept + bytes.length > PLAN_FILES_MAX || used.total + bytes.length > 2 * PLAN_FILES_MAX) return payJson({ error: 'Votre espace de documents est plein. Retirez ceux dont vous n’avez plus besoin.' }, 409);
    const id = crypto.randomUUID(), key = planFileKey(row.id, id), now = new Date().toISOString();
    await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: type } });
    try {
      await env.DB.prepare('INSERT INTO planner_files (planner_id, id, item_id, kind, name, type, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(row.id, id, item, kind, name, type, bytes.length, now).run();
    } catch (error) { await env.BUCKET.delete(key); throw error; }
    return payJson({ file: { id, i: item, k: kind, n: name, s: bytes.length, at: now, x: '' } });
  } catch {
    return payJson({ error: 'Le document n’a pas pu être enregistré. Réessayez.' }, 503);
  }
}
async function planFileRead(request, env, row, id) {
  if (request.method !== 'GET') return payJson({ error: 'Méthode non autorisée.' }, 405);
  const file = await env.DB.prepare('SELECT name, type FROM planner_files WHERE planner_id = ? AND id = ? AND deleted_at IS NULL').bind(row.id, id).first();
  const object = file && env.BUCKET ? await env.BUCKET.get(planFileKey(row.id, id)) : null;
  if (!object) return payPage(planNote('Document introuvable', 'Il a peut-être été retiré. Regardez dans la corbeille, dans « Mes données ».', `/planner/${row.token}#donnees`, 'Retour au planner'), 404);
  return new Response(object.body, { headers: { ...payHeaders, 'Content-Type': file.type, 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.name.toWellFormed()).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}` } });
}
// Dernière visite, notée une fois par jour : c'est elle qui repousse la suppression. Appelée par l'enregistrement, la lecture
// (la page la demande dès son ouverture, planner-client.js) et la copie ; pas par la page seule, que les robots des messageries ouvrent aussi.
const planSeen = (env, row) => !row.seen_at || Date.now() - Date.parse(row.seen_at) > PLAN_DAY || row.warned_at
  ? env.DB.prepare('UPDATE planners SET seen_at = ?, warned_at = NULL WHERE id = ?').bind(new Date().toISOString(), row.id).run() : null;
async function planApi(request, env, url, row) {
  try {
    if (request.method === 'GET') {
      await planSeen(env, row);
      return payJson(await planContent(env, row));
    }
    const { input, error } = await payReadJson(request, url, 300000);
    if (error) return error;
    if (input.action === 'rotate' || input.action === 'destroy') {
      if (planEmail(input.email) !== row.email) return payJson({ error: 'Ce n’est pas l’adresse email de l’achat.' }, 403);
      if (input.action === 'destroy') { await planErase(env, row.id, 'deleted'); return payJson({ ok: true }); }
      const token = payToken();
      await env.DB.prepare("UPDATE planners SET token = ?, remind_to = '' WHERE id = ?").bind(token, row.id).run();   // les rappels contiennent le lien
      if (await sendMail(env, planRotateMail({ ...row, token }, url.origin))) return payJson({ ok: true });
      // Email non parti : l'ancien lien reste valable, sinon le planner serait perdu.
      await env.DB.prepare('UPDATE planners SET token = ?, remind_to = ? WHERE id = ?').bind(row.token, row.remind_to, row.id).run();
      return payJson({ error: 'L’email n’a pas pu partir. Votre lien actuel marche toujours, réessayez plus tard.' }, 503);
    }
    if (!Array.isArray(input.ops) || !input.ops.length || input.ops.length > 100) return payJson({ error: 'Requête invalide.' }, 400);
    const now = new Date().toISOString(), rows = [], refused = [];
    const full = Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM planner_items WHERE planner_id = ?').bind(row.id).first())?.n) + input.ops.length > PLAN_MAX_ITEMS;
    const known = full ? new Set((await env.DB.prepare('SELECT id FROM planner_items WHERE planner_id = ?').bind(row.id).all()).results.map(r => r.id)) : null;
    for (const op of input.ops) {
      if (op?.op === 'dates') {
        const dates = Object.fromEntries(PLANS[row.kind].events.map(k => [k, planDate(op.dates?.[k] ?? '')])), names = op.names ?? '';
        if (Object.values(dates).includes(null) || typeof names !== 'string' || names.length > 80) refused.push('dates');
        else await env.DB.prepare('UPDATE planners SET dates = ?, last_date = ?, names = ? WHERE id = ?').bind(JSON.stringify(dates), Object.values(dates).sort().at(-1), names.trim(), row.id).run();
        continue;
      }
      if (op?.op === 'remind') {
        const to = planEmail(op.to);
        if (typeof op.on !== 'boolean' || (to && (row.kind !== 'couple' || !planEmailOk(to)))) refused.push('remind');
        else await env.DB.prepare('UPDATE planners SET remind = ?, remind_to = ? WHERE id = ?').bind(op.on ? 1 : 0, to === row.email ? '' : to, row.id).run();
        continue;
      }
      // Document retiré ou remis : le fichier reste dans la corbeille 30 jours.
      if (op?.op === 'file') {
        const done = typeof op.id === 'string' && await env.DB.prepare('UPDATE planner_files SET deleted_at = ? WHERE planner_id = ? AND id = ?').bind(op.gone ? now : null, row.id, op.id).run();
        if (!done || !payChanges(done)) refused.push(String(op.id || '').slice(0, 40));
        continue;
      }
      const valid = ['save', 'delete'].includes(op?.op) && typeof op.id === 'string' && /^[a-z0-9-]{4,40}$/.test(op.id) && PLANS[row.kind].lists.includes(op.l) && (!known || known.has(op.id));
      const d = valid && planClean(row.kind, op.l, op.d);
      if (d) rows.push({ id: op.id, l: op.l, d, deleted: op.op === 'delete' ? now : null }); else refused.push(String(op?.id || '').slice(0, 40));
    }
    await planWrite(env, row.id, rows, now);
    await planSeen(env, row);
    return payJson({ ok: true, refused });
  } catch {
    return payJson({ error: 'Enregistrement impossible pour le moment.' }, 503);
  }
}
// Copie à télécharger (tableur). Une cellule qui commence par = + - @ est neutralisée (formules).
async function planCopy(env, row, lang) {
  const tr = planTr(lang), { items, files } = await planContent(env, row), of = l => items.filter(x => x.l === l);
  const cell = value => { let v = typeof value === 'number' ? (lang === 'en' ? String(value) : String(value).replace('.', ',')) : String(value ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const state = { todo: 'À acheter', ok: 'Acheté', given: 'Remis' }, money = { todo: 'À préparer', ok: 'Prêt', given: 'Remis' }, step = PLAN_STEPS;
  const dates = planDates(row), couple = row.kind === 'couple', who = { couple: 'Les deux', lui: 'Lui', elle: 'Elle' }, booking = { idee: 'À contacter', devis: 'Devis demandé', ok: 'Réservé' }, side = { elle: 'Côté de la mariée', lui: 'Côté du marié', couple: 'Invités du couple' }, reply = { attente: 'En attente', oui: 'Confirmé', non: 'Ne vient pas' };
  const when = x => { const base = dates[x.c]; return base && x.o != null ? new Date(Date.parse(base + 'T12:00:00Z') - x.o * PLAN_DAY).toISOString().slice(0, 10) : ''; };
  const table = (title, head, rows) => [[tr(title)], head.map(label => row.currency === 'gbp' ? tr(label).replace('(€)', '(£)') : tr(label)), ...rows, []];
  const lines = [
    ...table('Mes dates', ['Étape', 'Date'], Object.entries(dates).map(([k, v]) => [tr(step[k]), v])),
    ...(couple ? [
      ...table('Les prestataires', ['Métier', 'Nom', 'Personne à contacter', 'Téléphone', 'Email', 'Adresse', 'Où en est-on', 'Contrat signé', 'Prix total (€)', 'Déjà payé (€)', 'Solde à payer avant le', 'Heure d’arrivée', 'Documents', 'Notes'], of('pro').map(x => [tr(x.j), x.n, x.ct, x.t, x.m, x.ad, tr(booking[x.s]), x.g ? tr('Oui') : '', x.e, x.p, x.d, x.h, files.filter(f => f.i === x.id && !f.x).map(f => `${tr(PLAN_FILE_KINDS[f.k])} (${f.at.slice(0, 10)}) ${f.n}`).join('\n'), x.no])),
      ...table('Le déroulé du jour J', ['Partie', 'Heure', 'Moment', 'Qui s’en occupe'], Object.keys(planMoments).flatMap(g => of('run').filter(x => x.g === g).sort((a, b) => ((a.h < '06' ? '2' : '1') + a.h).localeCompare((b.h < '06' ? '2' : '1') + b.h))).map(x => [tr(planMoments[x.g]), x.h, x.n, x.w])),
      ...table('Les invités', ['Côté', 'Nom du groupe ou de la famille', 'Personnes', 'Réponse', 'Tables'], of('inv').map(x => [tr(side[x.s]), x.n, x.nb, tr(reply[x.r]), x.tb])),
    ] : table('La liste de la dot', ['Partie', 'Article', 'Quantité', 'Taille, pointure', 'Qui s’en charge', 'Prix prévu (€)', 'Prix payé (€)', 'En argent', 'Où en est-on', 'À discuter'], of('dot').map(x => [tr(planGroups[x.g]), x.n, x.q, x.z, x.w, x.e, x.p, x.m ? tr('Oui') : '', tr((x.m ? money : state)[x.s]), x.x ? tr('Oui') : '']))),
    ...table('Mes tâches', ['Étape', 'Tâche', 'À faire avant le', 'Fait', ...(couple ? ['Pour qui'] : [])], of('tasks').map(x => [tr(step[x.c]), x.n, when(x), x.k ? tr('Oui') : '', ...(couple ? [tr(who[x.w])] : [])])),
    ...table(couple ? 'Le cortège et les rôles' : 'Ma délégation', ['Nom', 'Son rôle', 'Confirmé'], of('team').map(x => [x.n, x.f, x.k ? tr('Oui') : ''])),
    ...table('Dépenses', ['Dépense', 'Prévu (€)', 'Déjà payé (€)'], of('bud').map(x => [x.n, x.e, x.p])),
    ...table('Cotisations de la famille', ['De la part de', 'Montant (€)', 'Reçu'], of('cot').map(x => [x.n, x.a, x.k ? tr('Oui') : ''])),
  ];
  return new Response('\ufeff' + lines.map(r => r.map(cell).join(';')).join('\r\n'), { headers: { ...payHeaders, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="planner-${row.kind}.csv"` } });
}

// ——— Tâche quotidienne ———
// Rappels, emails de lien non partis, paniers abandonnés, corbeille de plus de 30 jours, planners sans visite depuis un an (après un email).
export async function planCron(env, origin = SITE_ORIGIN, now = Date.now()) {
  const done = { gifts: 0, mails: 0, reminders: 0, bin: 0, warned: 0, erased: 0 };
  if (!env?.DB) return done;
  const ago = days => new Date(now - days * PLAN_DAY).toISOString();
  const { results: unsent } = await env.DB.prepare("SELECT * FROM planners WHERE status = 'active' AND mail_at IS NULL ORDER BY order_id, kind DESC LIMIT 50").bind().all();
  for (const id of new Set(unsent.map(r => r.order_id))) if (await planSendReady(env, unsent.filter(r => r.order_id === id), origin)) done.mails++;
  done.gifts = await planGiftMissing(env, origin, now);
  await env.DB.prepare("DELETE FROM planners WHERE status = 'pending' AND created_at < ?").bind(ago(7)).run();
  done.bin = payChanges(await env.DB.prepare('DELETE FROM planner_items WHERE deleted_at < ?').bind(ago(PLAN_BIN_DAYS)).run());
  // Documents retirés depuis 30 jours, ou dont le prestataire a quitté la corbeille.
  const { results: files } = env.BUCKET ? await env.DB.prepare('SELECT planner_id, id FROM planner_files AS f WHERE deleted_at < ? OR NOT EXISTS (SELECT 1 FROM planner_items WHERE planner_id = f.planner_id AND id = f.item_id) LIMIT 200').bind(ago(PLAN_BIN_DAYS)).all() : { results: [] };
  if (files.length) {
    await env.BUCKET.delete(files.map(f => planFileKey(f.planner_id, f.id)));
    await env.DB.prepare("DELETE FROM planner_files WHERE EXISTS (SELECT 1 FROM json_each(?) WHERE json_extract(value, '$[0]') = planner_files.planner_id AND json_extract(value, '$[1]') = planner_files.id)").bind(JSON.stringify(files.map(f => [f.planner_id, f.id]))).run();
  }
  done.reminders = await planRemindAll(env, origin, now);
  const { results: refunded } = await env.DB.prepare("SELECT id FROM planners WHERE status = 'refunded' AND closed_at < ? AND email != '' LIMIT 50").bind(ago(30)).all();
  for (const row of refunded) await planErase(env, row.id, 'refunded');
  const limit = ago(PLAN_KEEP_DAYS - PLAN_WARN_DAYS), day = limit.slice(0, 10);
  const { results: old } = await env.DB.prepare("SELECT * FROM planners WHERE status = 'active' AND paid_at < ? AND COALESCE(seen_at, paid_at) < ? AND last_date < ? LIMIT 50").bind(limit, limit, day).all();
  for (const row of old) {
    if (!row.warned_at) {
      if (await sendMail(env, planWarnMail(row, origin))) { await env.DB.prepare('UPDATE planners SET warned_at = ? WHERE id = ?').bind(new Date(now).toISOString(), row.id).run(); done.warned++; }
    } else if (row.warned_at < ago(PLAN_WARN_DAYS)) { await planErase(env, row.id, 'deleted', new Date(now).toISOString()); done.erased++; }
  }
  return done;
}

// Rappels : planners par paquets de 100, lignes utiles lues en une requête. 200 envois par jour au plus, le reste part le lendemain.
async function planRemindAll(env, origin, now) {
  const at = new Date(now).toISOString(), today = at.slice(0, 10);
  let count = 0, last = '';
  while (count < 200) {
    const { results: rows } = await env.DB.prepare("SELECT * FROM planners WHERE status = 'active' AND remind = 1 AND mail_at IS NOT NULL AND id > ? ORDER BY id LIMIT 100").bind(last).all();
    if (!rows.length) break;
    last = rows.at(-1).id;
    const { results: lines } = await env.DB.prepare("SELECT planner_id, list, data FROM planner_items WHERE planner_id IN (SELECT value FROM json_each(?)) AND list IN ('tasks', 'pro', 'dot') AND deleted_at IS NULL").bind(JSON.stringify(rows.map(r => r.id))).all();
    const items = Map.groupBy(lines, x => x.planner_id);
    for (const row of rows) {
      if (count >= 200) break;
      const mail = planReminder(row, (items.get(row.id) || []).map(x => ({ l: x.list, ...JSON.parse(x.data) })), origin, today);
      if (!mail || !await sendMail(env, mail)) continue;
      // Un email par adresse : chacun part dans la langue du planner et personne ne voit l'adresse de l'autre.
      if (row.remind_to) await sendMail(env, { ...mail, to: [row.remind_to] });
      await env.DB.prepare('UPDATE planners SET reminded_at = ? WHERE id = ?').bind(at, row.id).run();
      count++;
    }
  }
  return count;
}

// ——— Administration ———
// Ventes et planners offerts. Le contenu des planners et leurs liens ne sont jamais montrés à l'équipe.
export async function adminPlannerApi(request, env, url) {
  if (!env.DB) return payJson({ error: 'Base de données indisponible.' }, 503);
  try {
    if (request.method === 'GET') {
      const { results } = await env.DB.prepare("SELECT * FROM planners WHERE status != 'pending' AND (gift = 1 OR livemode = ?) ORDER BY paid_at DESC LIMIT 300").bind(payLivemode(env)).all();
      const { results: totals } = await env.DB.prepare("SELECT substr(paid_at, 1, 7) AS month, currency, COUNT(DISTINCT order_id) AS sales, SUM(amount_cents - refunded_cents) AS cents FROM planners WHERE status != 'pending' AND gift = 0 AND livemode = ? GROUP BY month, currency ORDER BY month DESC, currency").bind(payLivemode(env)).all();
      return payJson({
        open: plannerOpen(env), test: !plannerOpen(env) && plannerVisible(env), live: stripeMode(env) === 'live', months: totals.map(m => ({ month: m.month, currency: m.currency, sales: Number(m.sales), cents: Number(m.cents) })),
        planners: results.map(r => ({ id: r.id, name: PLANS[r.kind].name, ref: payRef(r.order_id), email: r.email, gift: Boolean(r.gift), booking: Boolean(r.booking_ref), status: r.status, amount: r.amount_cents, currency: r.currency, refunded: r.refunded_cents, intent: r.stripe_intent, paidAt: r.paid_at, mailed: Boolean(r.mail_at), seenAt: r.seen_at })),
      });
    }
    const { input, error } = await payReadJson(request, url);
    if (error) return error;
    if (input.action === 'offrir') {
      const email = planEmail(input.email);
      if (!planEmailOk(email)) return payJson({ error: 'Adresse email invalide.' }, 400);
      if (!Object.hasOwn(PLANS, input.kind || '')) return payJson({ error: 'Choisissez le planner à offrir.' }, 400);
      const lang = Object.hasOwn(PLAN_LOCALES, input.lang || '') ? input.lang : 'fr';
      const id = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO planners (id, order_id, kind, token, email, lang, gift, livemode, amount_cents, currency, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?)").bind(id, id, input.kind, payToken(), email, lang, payLivemode(env), lang === 'en' ? 'gbp' : 'eur', new Date().toISOString()).run();
      return payJson({ sent: await planSendReady(env, await planOpen(env, id), url.origin) });
    }
    if (input.action === 'renvoyer' && typeof input.id === 'string') {
      const row = await env.DB.prepare("SELECT * FROM planners WHERE id = ? AND status = 'active'").bind(input.id).first();
      if (!row) return payJson({ error: 'Planner introuvable.' }, 404);
      return payJson({ sent: row.mail_at ? await sendMail(env, planAgainMail(row, url.origin)) : await planSendReady(env, [row], url.origin) });
    }
    return payJson({ error: 'Requête invalide.' }, 400);
  } catch { return payJson({ error: 'Action impossible pour le moment. Réessayez.' }, 503); }
}
export function adminPlannerSection() {
  return `<section aria-labelledby="planner-title" class="admin-first"><h2 id="planner-title">Planners</h2>
  <p id="planner-mode" class="muted" role="status">Chargement…</p>
  <div class="kpi-group"><div id="planner-kpis" class="kpi-row"></div></div>
  <form id="planner-gift" class="admin-actions" style="align-items:end;margin:18px 0"><label class="field" style="flex:1 1 240px;max-width:360px"><span>Offrir un planner (pour essayer, ou pour un nzonzi qui relit)</span><input type="email" name="email" required maxlength="200" placeholder="email@exemple.fr" style="width:100%"></label><label class="field" style="flex:0 1 200px"><span>Lequel</span><select name="kind" style="width:100%"><option value="homme">Planner organisation dot</option><option value="couple">Planner mariage</option></select></label><label class="field" style="flex:0 1 200px"><span>Langue</span><select name="lang" style="width:100%"><option value="fr">Français</option><option value="en">Anglais (en livres)</option><option value="de">Allemand</option><option value="nl">Néerlandais</option></select></label><button class="btn" type="submit">Envoyer le lien</button></form>
  <div id="list-planners" class="admin-list"></div></section>
  <script>
  (() => {
    const money = (c, currency) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(c / 100);
    // Euros et livres ne s'additionnent pas : un total par devise.
    const cash = rows => ['eur', 'gbp'].map(c => [rows.filter(m => m.currency === c).reduce((t, m) => t + m.cents, 0), c]).filter(([cents, c]) => cents || c === 'eur').map(([cents, c]) => money(cents, c)).join(' + ');
    const mk = (tag, text, cls) => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
    const date = v => v ? new Date(v).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : '';
    const mode = document.getElementById('planner-mode');
    const post = async data => { const r = await fetch('/api/admin/boutique', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Action impossible.'); return d; };
    const states = { active: 'Ouvert', refunded: 'Remboursé', deleted: 'Supprimé' };
    async function load() {
      const r = await fetch('/api/admin/boutique').catch(() => null);
      if (!r || !r.ok) { mode.textContent = 'Ventes indisponibles pour le moment.'; return; }
      const d = await r.json();
      mode.textContent = (d.open ? 'La vente est ouverte à tous.' : d.test ? 'Page en test : seules vos adresses de test peuvent acheter.' : 'La vente est fermée : la boutique n’est pas visible sur le site.') + (d.live ? '' : ' Stripe est en mode test ou coupé.');
      const sales = d.months.reduce((t, m) => t + m.sales, 0), now = new Date().toISOString().slice(0, 7), month = d.months.filter(m => m.month === now);
      document.getElementById('planner-kpis').replaceChildren(...[[String(month.reduce((t, m) => t + m.sales, 0)), 'ventes ce mois-ci'], [cash(month), 'encaissés ce mois-ci, avant frais Stripe'], [String(sales), 'ventes en tout'], [cash(d.months), 'encaissés en tout, avant frais Stripe']].map(([v, l]) => { const k = mk('div', '', 'kpi'); k.append(mk('strong', v), mk('span', l)); return k; }));
      document.getElementById('list-planners').replaceChildren(...(d.planners.length ? d.planners.map(p => {
        const a = mk('article', '', 'panel admin-card'), dl = document.createElement('dl'), actions = mk('div', '', 'admin-actions');
        a.append(mk('span', (states[p.status] || p.status) + (p.booking ? ' · offert avec une réservation' : p.gift ? ' · offert' : ''), 'admin-state'), mk('h3', p.email || 'Adresse effacée'));
        for (const [k, v] of [['Planner', p.name], ['Référence', p.ref], ['Montant', p.gift ? 'Offert' : money(p.amount, p.currency) + (p.refunded ? ' · ' + money(p.refunded, p.currency) + ' remboursé' : '')], ['Date', date(p.paidAt)], ['Email du lien', p.mailed ? 'Envoyé' : 'Pas encore parti'], ['Dernière visite', date(p.seenAt) || 'Pas encore ouvert']]) dl.append(mk('dt', k), mk('dd', v));
        if (p.status === 'active') { const b = mk('button', 'Renvoyer le lien', 'btn secondary'); b.type = 'button'; b.onclick = async () => { b.disabled = true; try { mode.textContent = (await post({ action: 'renvoyer', id: p.id })).sent ? 'Lien renvoyé à ' + p.email + '.' : 'L’email n’a pas pu partir.'; } catch (e) { mode.textContent = e.message; } b.disabled = false; }; actions.append(b); }
        if (p.intent) { const l = mk('a', 'Voir ou rembourser dans Stripe', 'btn secondary'); l.href = 'https://dashboard.stripe.com/' + (d.live ? '' : 'test/') + 'payments/' + encodeURIComponent(p.intent); l.target = '_blank'; l.rel = 'noopener'; actions.append(l); }
        a.append(dl, actions); return a;
      }) : [mk('p', 'Aucun planner pour le moment.', 'muted')]));
    }
    document.getElementById('planner-gift').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, b = f.querySelector('button'), email = f.email.value, kind = f.kind.value, lang = f.lang.value; b.disabled = true;
      try { const { sent } = await post({ action: 'offrir', email, kind, lang }); f.reset(); await load(); mode.textContent = sent ? 'Planner offert : le lien est parti à ' + email + '.' : 'Planner créé, mais l’email n’a pas pu partir. Il sera réessayé demain matin.'; } catch (err) { mode.textContent = err.message; }
      b.disabled = false;
    });
    load();
  })();
  </script>`;
}

// ——— Captures et vidéos de la boutique ———
// Fichiers de public/ (Workers Static Assets, binding ASSETS). Les morceaux (en-tête Range) sont servis ici : Safari en a besoin pour lire une vidéo.
export async function shopMedia(request, env, url) {
  const match = /^\/medias\/boutique\/[a-z]+(?:-[a-z]+)?-(?:fr|en|de|nl)\.(webp|mp4)$/.exec(url.pathname);
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: payHeaders });
  const file = match && env.ASSETS ? await env.ASSETS.fetch(new Request(url.origin + url.pathname)) : null;
  if (!file || file.status !== 200) return new Response(null, { status: 404, headers: payHeaders });
  const body = await file.arrayBuffer(), size = body.byteLength, headers = { ...payHeaders, 'Content-Type': match[1] === 'mp4' ? 'video/mp4' : 'image/webp', 'Cache-Control': 'public, max-age=86400', 'Accept-Ranges': 'bytes' };
  const send = (part, status, extra) => new Response(request.method === 'HEAD' ? null : part, { status, headers: { ...headers, 'Content-Length': String(part.byteLength), ...extra } });
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') || '');
  if (!range || (!range[1] && !range[2])) return send(body, 200);
  const from = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2])), to = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (from > to || from >= size) return new Response(null, { status: 416, headers: { ...payHeaders, 'Content-Range': `bytes */${size}` } });
  return send(body.slice(from, to + 1), 206, { 'Content-Range': `bytes ${from}-${to}/${size}` });
}
