import { CEREMONY_TYPES, PAYMENT_RULES, SITE_ORIGIN, escapeHtml, formatDate, icon, mailButton, mailColors, mailDetails, paymentsPublic, sendMail } from './catalog.js';

// ——— « Ma préparation » (21/12/2026) ———
// Dans l'espace famille : une liste d'étapes par cérémonie (fiançailles, dot), adaptée au côté de la famille
// (futur marié ou future mariée), et un rendez-vous de préparation avec le nzonzi.
// - Étapes connues du site (demande, accord, paiement, rendez-vous, confirmation, avis) : cochées automatiquement.
// - Les autres sont cochées par la famille, qui peut aussi ajouter ses propres tâches.
// - Rendez-vous : ouvert une fois la réservation payée (les coordonnées sont masquées avant, comme dans les messages).
//   La famille propose jusqu'à 3 moments ; le nzonzi en choisit un ou en propose d'autres. Heures : toujours heure de Paris.
// Les pages sont affichées par family.js (/famille/preparation…), le bloc du nzonzi par payments.js (« Mes demandes »).
const PREP_DAY = 864e5;
const PREP_SLOTS = 3;
const PREP_TASKS_MAX = 30;            // tâches personnelles par cérémonie
const PREP_LABEL_MAX = 120;
const PREP_RDV_PER_DAY = 6;           // propositions par demande et par jour (chacune envoie un email)
const PREP_RECENT_DAYS = 60;          // une cérémonie passée reste affichée pendant 60 jours
const PREP_MODES = { telephone: 'Par téléphone', video: 'En vidéo', personne: 'En personne' };
const PREP_TITLES = { fiancailles: 'Vos fiançailles', dot: 'Votre dot' };
const PREP_LIVE = ['accepted', 'reserved', 'paid', 'disputed', 'released'];
const prepIsDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '');
const prepChanges = result => Number(result?.meta?.changes ?? result?.changes ?? 0);
const prepAddDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * PREP_DAY).toISOString().slice(0, 10);
const prepFmt = date => prepIsDate(date) ? formatDate.format(new Date(date + 'T12:00:00Z')) : '';
// Maintenant à Paris, au format des moments proposés : « 2027-01-09T10:00 ».
export const prepNow = (time = Date.now()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(time)).replace(' ', 'T');
export function slotLabel(slot) {
  const date = new Date(slot.slice(0, 10) + 'T12:00:00Z');
  return `${new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'UTC' }).format(date)} ${formatDate.format(date)} · ${slot.slice(11)}`;
}
const prepSlots = row => { try { const list = JSON.parse(row.slots_json); return Array.isArray(list) ? list : []; } catch { return []; } };
const prepProfile = row => { try { return JSON.parse(row.published_json || row.profile_json) || {}; } catch { return {}; } };
const prepName = nz => String(nz.firstName || '').trim() || 'Votre nzonzi';
const prepPaid = b => Boolean(b.deposit_paid_at || b.balance_paid_at) && b.status !== 'refunded';

// État d'un rendez-vous : waiting (l'autre doit répondre), answer (à moi de choisir), confirmed, past, expired, ou '' (aucun).
function rdvState(rdv, me, now = prepNow()) {
  if (!rdv) return '';
  if (rdv.status === 'confirmed') return rdv.slot < now ? 'past' : 'confirmed';
  if (rdv.status !== 'proposed') return '';
  if (!prepSlots(rdv).some(slot => slot > now)) return 'expired';
  return rdv.proposed_by === me ? 'waiting' : 'answer';
}

// ——— Lecture ———
// Une préparation par cérémonie. Une demande acceptée compte toujours ; sans aucune demande acceptée, on montre
// seulement la plus récente encore en attente (une famille peut écrire à plusieurs nzonzi).
export async function familyPlans(env, requests, now = Date.now()) {
  const today = prepNow(now).slice(0, 10);
  const live = r => (r.bookings || []).filter(b => PREP_LIVE.includes(b.status));
  let kept = requests.filter(r => live(r).length);
  if (!kept.length) kept = requests.filter(r => r.status !== 'failed' && !(r.bookings || []).length).slice(0, 1);
  const plans = [];
  for (const r of kept) {
    const nz = prepProfile(r);
    const list = live(r);
    const pair = r.ceremony_type === 'both';
    const paid = (r.bookings || []).some(prepPaid);
    const add = (type, date, booking) => plans.push({ reference: r.reference, type, date: prepIsDate(date) ? date : '', booking, request: r, nz, who: prepName(nz), pair, paid });
    if (list.length) for (const b of list) add(b.ceremony_type === 'fiancailles' ? 'fiancailles' : 'dot', b.ceremony_date, b);
    else if (pair) { add('fiancailles', r.engagement_date, null); add('dot', r.ceremony_date, null); }
    else add(r.ceremony_type === 'fiancailles' ? 'fiancailles' : 'dot', r.ceremony_date, null);
  }
  const shown = plans.filter(p => !p.date || p.date >= prepAddDays(today, -PREP_RECENT_DAYS)).sort((a, b) => (a.date || '9').localeCompare(b.date || '9')).slice(0, 8);
  if (!shown.length) return [];
  const refs = [...new Set(shown.map(p => p.reference))];
  const marks = refs.map(() => '?').join(', ');
  const rows = async sql => (await env.DB.prepare(sql.replace('??', marks)).bind(...refs).all()).results;
  const sides = new Map((await rows('SELECT reference, side FROM preparations WHERE reference IN (??)')).map(row => [row.reference, row.side]));
  const tasks = await rows('SELECT reference, ceremony_type, task_key, label, done_at FROM preparation_tasks WHERE reference IN (??) ORDER BY created_at, task_key');
  const meetings = await rows("SELECT * FROM appointments WHERE reference IN (??) AND status != 'cancelled' ORDER BY created_at");
  for (const p of shown) {
    const mine = row => row.reference === p.reference && row.ceremony_type === p.type;
    p.side = sides.get(p.reference) || '';
    p.done = new Set(tasks.filter(t => mine(t) && !t.label && t.done_at).map(t => t.task_key));
    p.custom = tasks.filter(t => mine(t) && t.label);
    p.rdv = meetings.filter(mine).at(-1) || null;
    p.today = today;
    p.groups = prepGroups(p, env, prepNow(now));
    const steps = [...p.groups.flatMap(g => g.steps), ...p.custom.map(t => ({ done: Boolean(t.done_at) }))];
    p.total = steps.length;
    p.count = steps.filter(s => s.done).length;
    p.next = p.groups.flatMap(g => g.steps).find(s => !s.done && !s.later) || null;
    p.days = p.date ? Math.round((Date.parse(p.date + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / PREP_DAY) : null;
  }
  return shown;
}
export const prepUrl = (p, path = '/famille/preparation') => `${path}?demande=${encodeURIComponent(p.reference)}&ceremonie=${p.type}`;
export const findPlan = (plans, reference, type) => plans.find(p => p.reference === reference && p.type === type) || null;
// Préparation affichée par défaut : la première cérémonie où il reste une étape à faire.
export const mainPlan = plans => plans.find(p => p.next && (p.days == null || p.days >= 0)) || plans.find(p => p.next) || plans.at(-1) || null;

// Étapes d'une cérémonie. auto : cochée par le site ; later : pas encore possible ; button : [texte, lien].
function prepGroups(p, env, now) {
  const { who, side, booking: b, type } = p;
  const talk = p.request.talk_token ? '/echange/' + p.request.talk_token : '';
  const write = talk ? [`Écrire à ${who}`, talk] : null;
  const reservation = b ? '/reservation/' + b.token : '';
  const manual = (key, label, detail = '', more = {}) => ({ key, label, detail, done: p.done.has(key), ...more });
  const auto = (key, label, done, detail = '', more = {}) => ({ key, label, detail, auto: true, done: Boolean(done), ...more });
  const passed = Boolean(p.date) && p.today > p.date;
  const paidAll = b && ['paid', 'disputed', 'released'].includes(b.status);
  const opens = p.date ? prepAddDays(p.date, -PAYMENT_RULES.balanceDays) : '';
  const canPay = b && !paidAll && !passed && (b.status === 'accepted' && Number(b.deposit_cents) > 0 || !opens || p.today >= opens);
  const meetUrl = prepUrl(p, '/famille/preparation/rendez-vous');
  const state = rdvState(p.rdv, 'family', now);
  const meetDetail = !p.paid ? 'S’ouvre une fois la réservation payée. En attendant, écrivez-lui par messages.'
    : { waiting: `En attente de sa réponse.`, answer: `${who} vous propose d’autres moments.`, confirmed: p.rdv ? `Prévu : ${slotLabel(p.rdv.slot || '2027-01-01T00:00')}` : '' }[state] || 'Par téléphone, en vidéo ou en personne.';
  const meetButton = !p.paid ? write : state === 'waiting' || state === 'confirmed' ? ['Voir le rendez-vous', meetUrl] : state === 'answer' ? ['Choisir un moment', meetUrl] : ['Proposer un rendez-vous', meetUrl];
  // Une cérémonie de dot qui suit des fiançailles : le rendez-vous sert à relire la liste, sans étape à part.
  const follow = p.pair && type === 'dot';

  const online = b || paymentsPublic(env);
  const book = [auto('demande', `Envoyer votre demande à ${who}`, true)];
  if (online) book.push(
    auto('accord', 'Recevoir son accord', b, b ? '' : `${who} fixe la date et le prix avec vous.`, { later: true }),
    auto('paiement', 'Payer la réservation', paidAll, paidAll || canPay || !opens ? 'L’argent reste bloqué jusqu’après la cérémonie.' : `Possible à partir du ${prepFmt(opens)}.`, { later: !canPay, button: canPay ? ['Payer', reservation] : null }),
  );
  const groups = [{ title: 'Réserver votre nzonzi', steps: book }];

  const prepare = [auto('cote', 'Dire de quel côté vous êtes', side, side === 'mari' ? 'Famille du futur marié' : side === 'mariee' ? 'Famille de la future mariée' : 'Pour vous montrer les étapes qui vous concernent.', { side: true })];
  if (!follow) prepare.push(
    auto('rendez-vous', 'Planifier le rendez-vous de préparation', state === 'confirmed' || state === 'past', meetDetail, { later: !p.paid || state === 'waiting', button: meetButton }),
    manual('a-dire', `Préparer ce que vous voulez dire à ${who}`, '', { memo: true }),
  );
  // Dot après des fiançailles : le côté, déjà dit pour les fiançailles, n'est pas redemandé.
  if (!follow || !side) groups.push({ title: `Préparer avec ${who}`, steps: prepare });

  if (type === 'fiancailles') {
    const steps = side === 'mari' ? [manual('lettre', 'Écrire la lettre aux parents de la future mariée', 'Le futur marié la remet à sa fiancée. Selon leur réponse, une date est fixée.'), manual('qui-vient', 'Décider qui vient avec vous'), manual('attentes', 'Demander à l’autre famille ce qu’elle attend', 'Boissons, enveloppe : cela dépend des familles.')]
      : side === 'mariee' ? [manual('lettre', 'Recevoir la lettre du futur marié et y répondre', 'Votre réponse permet de fixer la date de la rencontre.'), manual('qui-accueille', 'Décider qui sera là pour accueillir l’autre famille'), manual('nos-attentes', 'Dire à l’autre famille ce que vous attendez', 'Boissons, enveloppe : cela dépend des familles.')] : [];
    groups.push({ title: 'Organiser la rencontre', before: 21, steps: [...steps, manual('lieu', `Confirmer le lieu et l’heure à ${who}`, '', { button: write })] });
    groups.push({ title: 'La dernière semaine', from: -7, steps: [manual('dernier-point', `Faire un dernier point avec ${who}`, '', { button: write })] });
  } else {
    const reread = manual('relire-liste', `Relire la liste avec ${who}`, follow && ['waiting', 'answer', 'confirmed'].includes(state) ? meetDetail : 'Ce qui est clair, ce qui peut se discuter.', { button: follow ? meetButton : write });
    // Une fois la liste remise, les deux nzonzi s'accordent entre eux pour éviter de trop négocier le jour de la dot (coutume précisée par Sanda le 24/12/2026).
    const agree = manual('accord-nzonzi', 'Laisser les deux nzonzi s’accorder sur la liste', 'Une ou plusieurs réunions entre eux, pour éviter de trop négocier le jour de la dot.', { button: write });
    const steps = side === 'mariee' ? [manual('etablir-liste', 'Établir la liste de la dot en famille'), reread, manual('transmettre-liste', 'Transmettre la liste à l’autre famille'), agree]
      : side === 'mari' ? [manual('recevoir-liste', 'Recevoir la liste de l’autre famille'), reread, agree, manual('achats', 'Répartir les achats dans la famille', 'Qui apporte quoi, et pour quand.')] : [reread, agree];
    groups.push({ title: 'Préparer la liste de la dot', steps });
    const people = side === 'mariee' ? [manual('accueil', 'Préparer l’accueil et le repas')] : side === 'mari' ? [manual('qui-accompagne', `Décider qui accompagne ${who} ce jour-là`)] : [];
    groups.push({ title: 'Organiser la cérémonie', before: 21, steps: [manual('lieu', 'Confirmer le lieu, l’heure et le nombre d’invités', '', { button: write }), ...people] });
    groups.push({ title: 'La dernière semaine', from: -7, steps: [manual('dernier-point', `Vérifier la liste et faire un dernier point avec ${who}`, '', { button: write })] });
  }
  const after = [];
  const review = ['pending', 'approved'].includes(p.request.review_status);
  if (online) after.push(auto('confirmer', 'Confirmer que tout s’est bien passé', b && b.status === 'released', b?.status === 'disputed' ? 'Problème signalé · l’équipe Mon Nzonzi vous contacte' : `Après votre confirmation, ${who} reçoit son paiement.`, { later: !(b?.status === 'paid' && passed), button: b?.status === 'paid' && passed ? ['Confirmer', reservation] : null }));
  after.push(auto('avis', 'Donner votre avis', review, review ? '' : 'Vous recevrez un lien par email après la cérémonie.', { later: true }));
  groups.push({ title: type === 'fiancailles' ? 'Après les fiançailles' : 'Après la dot', from: 1, steps: after });
  // Les étapes de la dernière semaine ne sont mises en avant que le moment venu.
  for (const g of groups) if (g.from === -7) for (const s of g.steps) s.later = Boolean(p.date) && p.today < prepAddDays(p.date, -7);
  for (const g of groups) g.hint = g.steps.every(s => s.done) ? 'Terminé' : !p.date ? '' : g.before && p.today <= prepAddDays(p.date, -g.before) ? `Avant le ${prepFmt(prepAddDays(p.date, -g.before))}` : g.from && p.today < prepAddDays(p.date, g.from) ? `À partir du ${prepFmt(prepAddDays(p.date, g.from))}` : '';
  return groups;
}

// ——— Affichage (espace famille) ———
const prepCss = `<style>
.prep-top{padding:clamp(22px,3vw,34px);display:grid;gap:18px;margin-bottom:22px}
.prep-top.dark{background:var(--brun);color:var(--blanc);border:0}
.prep-top.dark .kicker{color:var(--sage)}.prep-top.dark a.link{color:var(--blanc);justify-self:start}
.prep-row{display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px 28px;align-items:center}
.prep-top h2{font-size:clamp(25px,3vw,34px);font-weight:500;margin:4px 0 0;line-height:1.15}
.prep-days{font-size:clamp(34px,4vw,48px);font-weight:600;line-height:1;white-space:nowrap}
.prep-bar{height:8px;border-radius:9px;background:rgba(166,161,138,.35);overflow:hidden}
.prep-bar i{display:block;height:100%;border-radius:9px;background:var(--olive)}.dark .prep-bar i{background:var(--sage)}
.prep-count{margin:9px 0 0;font-size:15px;opacity:.85}
.prep-next{background:rgba(231,229,221,.1);border-radius:18px;padding:18px 20px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px;align-items:center}
.prep-next strong{display:block;font-size:19px;font-weight:600}.prep-next p{margin:2px 0 0;font-size:15px;opacity:.85}.prep-next .kicker{opacity:1;font-size:13px;margin:0}
.prep-choice{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0;padding:0;border:0}
.prep-choice a,.prep-choice button,.prep-choice label>span{display:inline-flex;align-items:center;min-height:42px;padding:8px 16px;border:1px solid var(--line);border-radius:999px;font:400 15px/1.2 var(--font);color:var(--ink);background:none;text-decoration:none;cursor:pointer}
.prep-choice a:hover,.prep-choice button:hover{border-color:var(--ink)}
.prep-choice [aria-current],.prep-choice [aria-pressed=true],.prep-choice input:checked+span{background:var(--ink)!important;border-color:var(--ink);color:var(--paper)!important}
.prep-choice label{position:relative}.prep-choice input{position:absolute;opacity:0;inset:0;width:100%;height:100%;min-height:0;margin:0;cursor:pointer}
.prep-choice input:focus-visible+span{outline:3px solid var(--bordeaux);outline-offset:2px}
.prep-group{margin-top:28px}
.prep-group h2{font-size:22px;font-weight:500;margin:0 0 10px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 12px;align-items:baseline}
.prep-group h2 small{font-size:14px;color:var(--muted);font-weight:400}
.prep-list{padding:4px 20px;margin:0;list-style:none}
.prep-list li{display:grid;grid-template-columns:44px 1fr auto;gap:4px 8px;align-items:center;padding:11px 0;border-top:1px solid var(--line);scroll-margin-top:90px}
.prep-list li:first-child{border:0}
.prep-list form{margin:0;padding:0;display:block}
.prep-tick{display:grid;place-items:center;width:44px;height:44px;margin-left:-9px;padding:0;border:0;background:none;cursor:pointer}
span.prep-tick{cursor:default}
.prep-tick i{display:grid;place-items:center;width:26px;height:26px;border-radius:50%;border:1.7px solid var(--sage);color:transparent}
.prep-tick svg{width:15px;height:15px;stroke-width:2.6}
button.prep-tick:hover i{border-color:var(--olive);color:var(--sage)}
.prep-list .next .prep-tick i{border-color:var(--bordeaux);border-width:2.5px}
.prep-list .done .prep-tick i{background:var(--olive);border-color:var(--olive);color:#fff}
.prep-list strong{display:block;font-weight:500;font-size:17px;overflow-wrap:anywhere}.prep-list .done strong{color:var(--muted);font-weight:400}
.prep-list .detail{display:block;font-size:14.5px;color:var(--muted);margin-top:2px}
.prep-list .btn{min-height:42px;padding:8px 18px;font-size:15px}.prep-tag{font-size:13.5px;color:var(--olive)}
.prep-list details{margin-top:4px;font-size:15px}.prep-list ul{margin:8px 0 4px;padding-left:20px}
.prep-list details li{display:list-item;padding:2px 0;border:0}
.prep-remove{border:0;background:none;min-height:42px;padding:8px;color:var(--muted);font:400 14.5px var(--font);text-decoration:underline;cursor:pointer}
.prep-add{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-top:14px;padding:0}.prep-add .field{flex:1 1 220px}
form.prep-choice,.famille-space form.prep-choice{display:flex;padding:0;gap:8px}.famille-space form.prep-add{display:flex;padding:0}.prep-add .btn{flex:0 0 auto}
.prep-form{padding:clamp(20px,3vw,32px);display:grid;gap:20px;max-width:680px}.prep-form form{display:grid;gap:20px;padding:0;margin:0}
.prep-form h2{font-size:23px;font-weight:500;margin:0}.prep-form .btn{justify-self:start}
.prep-form legend,.prep-form h3{font-size:17px;font-weight:500;margin:0 0 9px;padding:0}.prep-form fieldset{border:0;padding:0;margin:0;min-width:0}
.prep-slot{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,130px);gap:10px;margin-bottom:10px}
.prep-pick{display:grid;gap:10px}.prep-pick label{display:flex;gap:12px;align-items:center;min-height:50px;padding:10px 16px;border:1px solid var(--line);border-radius:14px;cursor:pointer}.prep-pick input{width:20px;height:20px;min-height:0;margin:0;accent-color:var(--bordeaux)}
.prep-form ul{margin:0;padding-left:20px;display:grid;gap:6px}
.prep-actions{display:flex;flex-wrap:wrap;gap:10px}
@media(max-width:600px){.prep-list{padding:2px 16px}.prep-list li{grid-template-columns:44px 1fr}.prep-list .act{grid-column:2}.prep-list .prep-tag{display:none}.prep-next .btn{width:100%}}
</style>`;
const prepTopics = `<ul><li>L’histoire du couple et des deux familles</li><li>Ce qui est négociable, et ce qui ne l’est pas</li><li>Les coutumes à respecter de chaque côté</li><li>Le déroulé et la langue de la cérémonie</li></ul>`;
const prepHidden = p => `<input type="hidden" name="demande" value="${escapeHtml(p.reference)}"><input type="hidden" name="ceremonie" value="${p.type}">`;
const prepProgress = p => `<div><div class="prep-bar" aria-hidden="true"><i style="width:${Math.round(p.count / p.total * 100)}%"></i></div><p class="prep-count">${p.count} étape${p.count > 1 ? "s" : ""} sur ${p.total} ${p.count > 1 ? "terminées" : "terminée"}</p></div>`;
const prepDays = p => p.days == null || p.days < 0 ? '' : `<div class="prep-days">${p.days ? 'J-' + p.days : 'Jour J'}</div>`;
const prepTitle = p => PREP_TITLES[p.type] + (p.date ? `, le ${prepFmt(p.date)}` : '');

// Carte du tableau de bord : compte à rebours, progression, prochaine étape.
export function prepCard(plans) {
  const p = mainPlan(plans);
  if (!p) return '';
  const n = p.next;
  const url = prepUrl(p);
  const [label, href] = n?.button || ['Voir l’étape', `${url}#etape-${n?.key}`];
  return `<section class="panel prep-top dark" aria-labelledby="prep-title">
    <div class="prep-row"><div><p class="kicker">Ma préparation · ${escapeHtml(p.who)}</p><h2 id="prep-title">${escapeHtml(prepTitle(p))}</h2></div>${prepDays(p)}</div>
    ${prepProgress(p)}
    ${n ? `<div class="prep-next"><div><p class="kicker">Prochaine étape</p><strong>${escapeHtml(n.label)}</strong>${n.detail ? `<p>${escapeHtml(n.detail)}</p>` : ''}</div><a class="btn" href="${escapeHtml(href)}">${escapeHtml(label)}</a></div>` : ''}
    <a class="link" href="${escapeHtml(url)}">Voir toutes les étapes</a>
  </section>${prepCss}`;
}
function prepStep(p, s) {
  const tick = icon('check');
  const mark = s.auto
    ? `<span class="prep-tick"><i aria-hidden="true">${tick}</i></span>`
    : `<form method="post" action="/famille/preparation">${prepHidden(p)}<input type="hidden" name="action" value="etape"><input type="hidden" name="etape" value="${escapeHtml(s.key)}"><input type="hidden" name="fait" value="${s.done ? '' : 'oui'}"><button class="prep-tick" type="submit" aria-pressed="${Boolean(s.done)}" aria-label="${escapeHtml((s.done ? 'Décocher : ' : 'Cocher : ') + s.label)}"><i aria-hidden="true">${tick}</i></button></form>`;
  const act = s.custom ? `<form method="post" action="/famille/preparation">${prepHidden(p)}<input type="hidden" name="action" value="retirer"><input type="hidden" name="etape" value="${escapeHtml(s.key)}"><button class="prep-remove" type="submit" aria-label="${escapeHtml('Retirer : ' + s.label)}">Retirer</button></form>`
    : s.button && (!s.done || s.key === 'rendez-vous') ? `<a class="btn${s === p.next ? '' : ' secondary'}" href="${escapeHtml(s.button[1])}">${escapeHtml(s.button[0])}</a>`
    : s.auto && s.done && !s.side ? '<span class="prep-tag">Coché automatiquement</span>' : '';
  return `<li id="etape-${escapeHtml(s.key)}" class="${s.done ? 'done' : s === p.next ? 'next' : ''}">${mark}<div><strong>${escapeHtml(s.label)}</strong>${s.detail ? `<span class="detail">${escapeHtml(s.detail)}</span>` : ''}${s.memo && !s.done ? `<details><summary>Voir l’aide-mémoire</summary>${prepTopics}</details>` : ''}</div>${act ? `<div class="act">${act}</div>` : ''}</li>`;
}
export function prepMain(plans, p, feedback = '') {
  const head = `<div class="space-head"><p class="kicker">Espace famille</p><h1>Ma <strong>préparation</strong></h1><p class="lead">Les étapes jusqu’à la cérémonie. Les délais sont des repères : chaque famille avance à son rythme.</p></div>`;
  if (!p) return [head, `${feedback}<section class="panel famille-box"><p>Votre liste d’étapes apparaîtra ici dès que vous aurez envoyé une demande à un nzonzi.</p><p><a class="btn" href="/nzonzi">Trouver un nzonzi ${icon('arrow')}</a></p></section>${prepCss}`];
  const tabLabel = x => CEREMONY_TYPES[x.type] + (x.date ? ' · ' + prepFmt(x.date) : '') + (plans.some(y => y !== x && y.type === x.type) ? ' · ' + x.who : '');
  const side = (value, label) => `<button type="submit" name="cote" value="${value}" aria-pressed="${p.side === value}">${label}</button>`;
  const custom = p.custom.map(t => ({ key: t.task_key, label: t.label, done: Boolean(t.done_at), custom: true }));
  return [head, `${feedback}<section class="panel prep-top">
    ${plans.length > 1 ? `<nav class="prep-choice" aria-label="Cérémonies">${plans.map(x => `<a href="${escapeHtml(prepUrl(x))}"${x === p ? ' aria-current="page"' : ''}>${escapeHtml(tabLabel(x))}</a>`).join('')}</nav>` : ''}
    <div class="prep-row"><h2>${escapeHtml(plans.length > 1 ? PREP_TITLES[p.type] : prepTitle(p))}</h2>${prepDays(p)}</div>
    ${prepProgress(p)}
    <form method="post" action="/famille/preparation" class="prep-choice" id="etape-cote-choix">${prepHidden(p)}<input type="hidden" name="action" value="cote"><strong style="font-weight:500">Vous êtes la famille :</strong>${side('mari', 'du futur marié')}${side('mariee', 'de la future mariée')}</form>
  </section>
  ${p.groups.map(g => `<section class="prep-group"><h2>${escapeHtml(g.title)}${g.hint ? `<small>${escapeHtml(g.hint)}</small>` : ''}</h2><ul class="panel prep-list">${g.steps.map(s => prepStep(p, s)).join('')}</ul></section>`).join('')}
  <section class="prep-group" id="mes-taches"><h2>Vos propres tâches</h2>
    ${custom.length ? `<ul class="panel prep-list">${custom.map(s => prepStep(p, s)).join('')}</ul>` : ''}
    <form method="post" action="/famille/preparation" class="prep-add">${prepHidden(p)}<input type="hidden" name="action" value="ajouter"><label class="field"><span>Ajouter une tâche</span><input name="tache" maxlength="${PREP_LABEL_MAX}" required placeholder="Ex. Réserver la salle"></label><button class="btn secondary" type="submit">Ajouter</button></form>
    <p class="note">Vous seuls voyez cette liste : votre nzonzi n’y a pas accès.</p>
  </section>${prepCss}`];
}
const slotFields = (values = [], today = '', max = '') => Array.from({ length: PREP_SLOTS }, (_, i) => `<div class="prep-slot"><label class="field"><span>${i ? `Moment ${i + 1} <span class="optional">(facultatif)</span>` : 'Moment 1'}</span><input type="date" name="jour" min="${today}"${max ? ` max="${max}"` : ''}${i ? '' : ' required'} value="${escapeHtml(values[i]?.[0] || '')}"></label><label class="field"><span>Heure</span><input type="time" name="heure"${i ? '' : ' required'} value="${escapeHtml(values[i]?.[1] || '')}"></label></div>`).join('');
// Page du rendez-vous, côté famille. state : { error, values, mode, fresh (nouvelle proposition demandée) }.
export function rdvMain(p, state = {}, feedback = '') {
  const who = escapeHtml(p.who);
  const status = rdvState(p.rdv, 'family');
  const back = `<p style="margin-top:18px"><a class="link" href="${escapeHtml(prepUrl(p))}">Retour à ma préparation</a></p>`;
  const wrap = (lead, body) => [`<div class="space-head"><p class="kicker">${CEREMONY_TYPES[p.type]}</p><h1>Votre rendez-vous <strong>avec ${who}</strong></h1><p class="lead">${lead}</p></div>`, `${feedback}<section class="panel prep-form">${body}</section>${back}${prepCss}`];
  if (!p.paid) return wrap('Le rendez-vous de préparation s’ouvre une fois la réservation payée.', `<p>En attendant, vous pouvez échanger par messages.</p>${p.request.talk_token ? `<a class="btn" href="/echange/${escapeHtml(p.request.talk_token)}">Écrire à ${who}</a>` : ''}`);
  const hidden = (action, id = '') => `${prepHidden(p)}<input type="hidden" name="action" value="${action}">${id ? `<input type="hidden" name="rdv" value="${escapeHtml(id)}">` : ''}`;
  const again = `<a class="btn secondary" href="${escapeHtml(prepUrl(p, '/famille/preparation/rendez-vous'))}&amp;nouveau=1">Proposer d’autres moments</a>`;
  const cancel = p.rdv ? `<form method="post" action="/famille/preparation/rendez-vous">${hidden('annuler', p.rdv.id)}<button class="btn secondary" type="submit">Annuler le rendez-vous</button></form>` : '';
  const topics = `<div><h3>À aborder ensemble</h3>${prepTopics}</div>`;
  const paris = '<p class="note" style="margin:0">Heures affichées à l’heure de Paris.</p>';
  if (!state.fresh && !state.error) {
    if (status === 'waiting') return wrap(`${who} choisit un moment, et vous recevez la confirmation par email.`, `<div><h3>Vos propositions · ${PREP_MODES[p.rdv.mode]}</h3><ul>${prepSlots(p.rdv).map(s => `<li>${slotLabel(s)}</li>`).join('')}</ul></div>${paris}<div class="prep-actions">${again}${cancel}</div>${topics}`);
    if (status === 'answer') return wrap(`${who} vous propose d’autres moments. Choisissez celui qui vous convient.`, `<form method="post" action="/famille/preparation/rendez-vous">${hidden('choisir', p.rdv.id)}<fieldset><legend>${PREP_MODES[p.rdv.mode]}</legend><div class="prep-pick">${prepSlots(p.rdv).filter(s => s > prepNow()).map(s => `<label><input type="radio" name="moment" value="${s}" required><span>${slotLabel(s)}</span></label>`).join('')}</div></fieldset>${paris}<button class="btn" type="submit">Confirmer ce moment</button></form><div class="prep-actions">${again}</div>${topics}`);
    if (status === 'confirmed') {
      const phone = p.nz.phone ? escapeHtml(p.nz.phone) : '';
      const how = p.rdv.mode === 'telephone' && phone ? `<p>Son téléphone : <a class="link" href="tel:${phone.replace(/[^+\d]/g, '')}">${phone}</a></p>` : p.rdv.mode === 'telephone' ? '<p>Convenez par messages de qui appelle.</p>' : p.rdv.mode === 'video' ? '<p>Envoyez-vous le lien de l’appel vidéo par messages.</p>' : '<p>Convenez du lieu par messages.</p>';
      return wrap('C’est confirmé. Nous vous le rappellerons par email la veille.', `<div><h3>${PREP_MODES[p.rdv.mode]}</h3><p style="font-size:21px;margin:0">${slotLabel(p.rdv.slot)}</p></div>${how}${paris}<div class="prep-actions">${p.request.talk_token ? `<a class="btn" href="/echange/${escapeHtml(p.request.talk_token)}">Écrire à ${who}</a>` : ''}${again}${cancel}</div>${topics}`);
    }
  }
  const notice = status === 'expired' && !state.error ? '<p class="note" style="margin:0">Les moments proposés sont passés. Proposez-en de nouveaux.</p>' : '';
  const today = prepNow().slice(0, 10);
  const mode = PREP_MODES[state.mode] ? state.mode : p.rdv?.mode || 'telephone';
  return wrap(`Proposez jusqu’à trois moments. ${who} en choisit un, et vous recevez la confirmation par email.`, `${notice}<form method="post" action="/famille/preparation/rendez-vous">${hidden('proposer')}
    <fieldset><legend>Comment voulez-vous vous parler ?</legend><div class="prep-choice">${Object.entries(PREP_MODES).map(([value, label]) => `<label><input type="radio" name="mode" value="${value}"${value === mode ? ' checked' : ''}><span>${label}</span></label>`).join('')}</div></fieldset>
    <fieldset><legend>Vos propositions</legend>${slotFields(state.values, today, p.date >= today ? p.date : '')}<p class="note" style="margin:0">Heure de Paris.</p></fieldset>
    ${topics}
    <button class="btn" type="submit">Envoyer à ${who}</button>
    <p class="note" style="margin:0">Aucun de ces moments ne lui convient ? ${who} peut vous en proposer d’autres.</p></form>`);
}

// ——— Actions de la famille ———
// Renvoie { to } (redirection) ou { error, values, mode }. Le plan vient toujours des demandes du compte connecté.
export async function prepAction(env, origin, p, form, ctx) {
  const action = form.get('action');
  const now = new Date().toISOString();
  const key = String(form.get('etape') || '').slice(0, 60);
  const back = anchor => ({ to: prepUrl(p) + (anchor ? '#' + anchor : '') });
  if (action === 'cote') {
    const side = form.get('cote');
    if (!['mari', 'mariee'].includes(side)) return { error: 'Action inconnue.' };
    await env.DB.prepare('INSERT INTO preparations (reference, side, updated_at) VALUES (?, ?, ?) ON CONFLICT(reference) DO UPDATE SET side = excluded.side, updated_at = excluded.updated_at').bind(p.reference, side, now).run();
    return back('');
  }
  if (action === 'etape') {
    const done = form.get('fait') === 'oui' ? now : null;
    if (p.custom.some(t => t.task_key === key)) await env.DB.prepare('UPDATE preparation_tasks SET done_at = ? WHERE reference = ? AND ceremony_type = ? AND task_key = ?').bind(done, p.reference, p.type, key).run();
    else {
      if (!p.groups.some(g => g.steps.some(s => s.key === key && !s.auto))) return { error: 'Action inconnue.' };
      await env.DB.prepare('INSERT INTO preparation_tasks (reference, ceremony_type, task_key, done_at, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(reference, ceremony_type, task_key) DO UPDATE SET done_at = excluded.done_at').bind(p.reference, p.type, key, done, now).run();
    }
    return back('etape-' + key);
  }
  if (action === 'ajouter') {
    const label = String(form.get('tache') || '').replace(/\s+/g, ' ').trim().slice(0, PREP_LABEL_MAX);
    if (!label) return { error: 'Écrivez votre tâche.' };
    if (p.custom.length >= PREP_TASKS_MAX) return { error: 'Votre liste est pleine : retirez une tâche avant d’en ajouter une autre.' };
    await env.DB.prepare('INSERT INTO preparation_tasks (reference, ceremony_type, task_key, label, created_at) VALUES (?, ?, ?, ?, ?)').bind(p.reference, p.type, 'perso-' + crypto.randomUUID(), label, now).run();
    return back('mes-taches');
  }
  if (action === 'retirer') {
    await env.DB.prepare("DELETE FROM preparation_tasks WHERE reference = ? AND ceremony_type = ? AND task_key = ? AND label != ''").bind(p.reference, p.type, key).run();
    return back('mes-taches');
  }
  return { error: 'Action inconnue.' };
}
export async function rdvAction(env, origin, p, form, ctx) {
  const action = form.get('action');
  const url = prepUrl(p, '/famille/preparation/rendez-vous');
  if (!p.paid) return { error: 'Le rendez-vous de préparation s’ouvre une fois la réservation payée.' };
  const request = { reference: p.reference, ceremony_type: p.type };
  if (action === 'proposer') {
    const days = form.getAll('jour'), hours = form.getAll('heure');
    const values = days.slice(0, PREP_SLOTS).map((d, i) => [d, hours[i] || '']);
    const mode = form.get('mode');
    const result = await rdvPropose(env, origin, request, 'family', mode, values, p.date, ctx);
    return result.error ? { ...result, values, mode } : { to: url + '&ok=propose' };
  }
  const result = action === 'choisir' ? await rdvChoose(env, origin, request, 'family', form.get('rdv'), form.get('moment'), ctx)
    : action === 'annuler' ? await rdvCancel(env, origin, request, 'family', form.get('rdv'), ctx) : { error: 'Action inconnue.' };
  return result.error ? result : { to: url + (action === 'choisir' ? '&ok=confirme' : '&ok=annule') };
}

// ——— Rendez-vous : règles communes à la famille et au nzonzi ———
function readSlots(values, date) {
  const now = prepNow();
  const slots = [];
  for (const [day, hour] of values) {
    if (!day && !hour) continue;
    if (!prepIsDate(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hour) || Number.isNaN(Date.parse(day + 'T12:00:00Z')) || prepAddDays(day, 0) !== day) return { error: 'Indiquez le jour et l’heure de chaque moment.' };
    const slot = day + 'T' + hour;
    if (slot <= now) return { error: 'Choisissez des moments à venir.' };
    if (date && day > date) return { error: 'Choisissez des moments avant la cérémonie.' };
    if (!slots.includes(slot)) slots.push(slot);
  }
  return slots.length ? { slots: slots.sort().slice(0, PREP_SLOTS) } : { error: 'Proposez au moins un moment.' };
}
async function rdvPropose(env, origin, { reference, ceremony_type: type }, by, mode, values, date, ctx) {
  if (!Object.hasOwn(PREP_MODES, mode || '')) return { error: 'Choisissez comment vous parler.' };
  const { slots, error } = readSlots(values, date);
  if (error) return { error };
  const now = new Date().toISOString();
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM appointments WHERE reference = ? AND created_at > ?').bind(reference, new Date(Date.now() - PREP_DAY).toISOString()).first();
  if (Number(recent?.n || 0) >= PREP_RDV_PER_DAY) return { error: 'Trop de propositions envoyées aujourd’hui. Réessayez demain ou écrivez un message.' };
  // Une nouvelle proposition remplace la précédente.
  await env.DB.prepare("UPDATE appointments SET status = 'cancelled', updated_at = ? WHERE reference = ? AND ceremony_type = ? AND status != 'cancelled' AND NOT (status = 'confirmed' AND slot < ?)").bind(now, reference, type, prepNow()).run();
  const rdv = { id: crypto.randomUUID(), reference, ceremony_type: type, mode, slots_json: JSON.stringify(slots), proposed_by: by, slot: '', status: 'proposed' };
  await env.DB.prepare("INSERT INTO appointments (id, reference, ceremony_type, mode, slots_json, proposed_by, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?, ?)").bind(rdv.id, reference, type, mode, rdv.slots_json, by, now, now).run();
  await rdvNotify(env, origin, rdv, 'proposed', [by === 'family' ? 'nzonzi' : 'family'], ctx);
  return { ok: true };
}
async function rdvChoose(env, origin, { reference, ceremony_type: type }, by, id, slot, ctx) {
  const rdv = await env.DB.prepare("SELECT * FROM appointments WHERE id = ? AND reference = ? AND ceremony_type = ? AND status = 'proposed' AND proposed_by != ?").bind(String(id || ''), reference, type, by).first();
  if (!rdv) return { error: 'Ce rendez-vous a changé. Rechargez la page.' };
  if (!prepSlots(rdv).includes(slot) || slot <= prepNow()) return { error: 'Choisissez un des moments proposés.' };
  const done = await env.DB.prepare("UPDATE appointments SET status = 'confirmed', slot = ?, updated_at = ? WHERE id = ? AND status = 'proposed'").bind(slot, new Date().toISOString(), rdv.id).run();
  if (!prepChanges(done)) return { error: 'Ce rendez-vous a changé. Rechargez la page.' };
  await rdvNotify(env, origin, { ...rdv, slot }, 'confirmed', ['family', 'nzonzi'], ctx);
  return { ok: true };
}
async function rdvCancel(env, origin, { reference, ceremony_type: type }, by, id, ctx) {
  const rdv = await env.DB.prepare("SELECT * FROM appointments WHERE id = ? AND reference = ? AND ceremony_type = ? AND status != 'cancelled'").bind(String(id || ''), reference, type).first();
  if (!rdv || rdvState(rdv, by) === 'past') return { error: 'Ce rendez-vous a changé. Rechargez la page.' };
  const done = await env.DB.prepare("UPDATE appointments SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = ?").bind(new Date().toISOString(), rdv.id, rdv.status).run();
  if (!prepChanges(done)) return { error: 'Ce rendez-vous a changé. Rechargez la page.' };
  await rdvNotify(env, origin, rdv, 'cancelled', [by === 'family' ? 'nzonzi' : 'family'], ctx);
  return { ok: true };
}

// ——— Emails du rendez-vous ———
function rdvMail(rdv, step, target, people, link) {
  const { name, other, to, phone } = people[target];
  const what = CEREMONY_TYPES[rdv.ceremony_type];
  const slot = rdv.slot ? slotLabel(rdv.slot) : '';
  const [subject, title] = {
    proposed: [`${other} vous propose un rendez-vous`, `${other} vous propose un rendez-vous.`],
    confirmed: [`Rendez-vous confirmé avec ${other}`, `votre rendez-vous avec ${other} est confirmé.`],
    cancelled: [`${other} a annulé votre rendez-vous`, `${other} a annulé votre rendez-vous.`],
    reminder: [`Rappel : rendez-vous demain avec ${other}`, `votre rendez-vous avec ${other} est demain.`],
  }[step];
  const text = {
    proposed: 'Choisissez le moment qui vous convient, ou proposez-en d’autres.',
    cancelled: target === 'family' ? 'Vous pouvez proposer d’autres moments depuis votre espace famille.' : 'La famille peut vous proposer d’autres moments. Vous pouvez aussi lui écrire depuis votre espace.',
  }[step] || { telephone: phone ? 'Vous pouvez vous appeler au numéro ci-dessus.' : 'Convenez par messages de qui appelle.', video: 'Envoyez-vous le lien de l’appel vidéo par messages.', personne: 'Convenez du lieu par messages.' }[rdv.mode];
  const button = step === 'proposed' ? 'Choisir un moment' : 'Voir le rendez-vous';
  const slots = step === 'proposed' ? prepSlots(rdv).map(slotLabel) : [];
  const facts = [['Cérémonie', what], ['Rendez-vous', slot], ['Comment', PREP_MODES[rdv.mode]], ['Téléphone', ['confirmed', 'reminder'].includes(step) && rdv.mode === 'telephone' ? phone : '']].filter(([, v]) => v);
  const note = 'Heures affichées à l’heure de Paris.';
  return {
    to: [to], subject, push: link,
    html: `<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">Bonjour ${escapeHtml(name)}, <strong>${escapeHtml(title)}</strong></h1>
${mailDetails(facts)}${slots.length ? `<ul style="margin:0 0 14px;padding-left:20px">${slots.map(s => `<li style="margin:0 0 6px">${s}</li>`).join('')}</ul>` : ''}
<p style="margin:0 0 14px">${escapeHtml(text)}</p>
<p style="margin:8px 0 18px">${mailButton(button, link)}</p>
<p style="margin:0;color:${mailColors.olive};font-size:13px">${note}</p>`,
    text: [`Bonjour ${name},`, '', title.charAt(0).toUpperCase() + title.slice(1), '', ...facts.map(([k, v]) => `${k} : ${v}`), ...slots.map(s => '- ' + s), '', text, '', `${button} : ${link}`, '', note, '', 'L’équipe Mon Nzonzi'].join('\n'),
  };
}
async function rdvNotify(env, origin, rdv, step, targets, ctx) {
  const row = await env.DB.prepare("SELECT c.family_name, c.family_email, c.family_phone, p.published_json, p.profile_json FROM contact_requests c JOIN nzozi_profiles p ON p.slug = c.profile_slug WHERE c.reference = ?").bind(rdv.reference).first();
  if (!row) return false;
  const nz = prepProfile(row);
  // Réservation remboursée entre-temps : les coordonnées ne sont plus partagées.
  const paid = await rdvPaid(env, rdv.reference);
  const people = {
    family: { name: row.family_name, other: prepName(nz), to: row.family_email, phone: paid ? nz.phone : '' },
    nzonzi: { name: prepName(nz), other: row.family_name, to: nz.contactEmail, phone: paid ? row.family_phone : '' },
  };
  const links = {
    family: origin + prepUrl({ reference: rdv.reference, type: rdv.ceremony_type }, '/famille/preparation/rendez-vous'),
    nzonzi: origin + '/partenaire#rendez-vous-' + rdv.reference,
  };
  const work = Promise.all(targets.filter(t => people[t].to).map(t => sendMail(env, rdvMail(rdv, step, t, people, links[t])))).catch(() => []);
  if (ctx?.waitUntil) { ctx.waitUntil(work); return true; }
  return (await work).some(Boolean);
}
async function rdvPaid(env, reference) {
  return Boolean(await env.DB.prepare("SELECT 1 AS ok FROM bookings WHERE reference = ? AND (deposit_paid_at IS NOT NULL OR balance_paid_at IS NOT NULL) AND status != 'refunded' LIMIT 1").bind(reference).first());
}

// ——— Espace nzonzi ———
// Bloc « Rendez-vous de préparation » sous une demande dont la réservation est payée.
export async function rdvBlockForNzonzi(env, reference, familyName, familyPhone) {
  let list;
  try { ({ results: list } = await env.DB.prepare("SELECT * FROM appointments WHERE reference = ? AND status != 'cancelled' ORDER BY created_at").bind(reference).all()); } catch { return ''; }
  const latest = new Map(list.map(rdv => [rdv.ceremony_type, rdv]));
  const today = prepNow().slice(0, 10);
  const blocks = [...latest.values()].map(rdv => {
    const state = rdvState(rdv, 'nzonzi');
    if (!['answer', 'waiting', 'confirmed'].includes(state)) return '';
    const data = `data-rdv="${escapeHtml(rdv.id)}"`;
    const cancel = `<button class="btn secondary" type="button" ${data} data-action="annuler">Annuler le rendez-vous</button>`;
    const other = `<details><summary class="link">Proposer d’autres moments</summary><form class="rdv-form" ${data}>${slotFields([], today)}<p class="note">Heure de Paris.</p><button class="btn" type="submit">Envoyer à la famille</button></form></details>`;
    const title = `${CEREMONY_TYPES[rdv.ceremony_type]} · ${PREP_MODES[rdv.mode]}`;
    const body = state === 'answer'
      ? `<p>${escapeHtml(familyName)} vous propose un rendez-vous. Choisissez un moment :</p><div class="rdv-slots">${prepSlots(rdv).filter(s => s > prepNow()).map(s => `<button class="btn" type="button" ${data} data-action="choisir" data-slot="${s}">${slotLabel(s)}</button>`).join('')}</div>${other}`
      : state === 'waiting' ? `<p>Vous avez proposé ces moments. La famille doit en choisir un.</p><ul>${prepSlots(rdv).map(s => `<li>${slotLabel(s)}</li>`).join('')}</ul><div class="rdv-slots">${cancel}</div>`
      : `<p>Rendez-vous confirmé : <strong>${slotLabel(rdv.slot)}</strong></p>${rdv.mode === 'telephone' && familyPhone ? `<p>Téléphone de la famille : ${escapeHtml(familyPhone)}</p>` : ''}<div class="rdv-slots">${cancel}</div>${other}`;
    return `<div class="rdv"><p class="note">${title}</p>${body}<p class="note">Heures affichées à l’heure de Paris.</p><p class="rdv-status note" role="status" aria-live="polite"></p></div>`;
  }).filter(Boolean);
  return blocks.length ? `<div class="rdv-block" id="rendez-vous-${escapeHtml(reference)}"><h4>Rendez-vous de préparation</h4>${blocks.join('')}</div>` : '';
}
export const RDV_ASSETS = `<style>
.rdv-block{margin-top:14px;padding-top:14px;border-top:1px solid var(--line);display:grid;gap:10px;scroll-margin-top:90px}.rdv-block h4{font-size:17px;margin:0}
.rdv{display:grid;gap:10px;padding:16px;border-radius:16px;background:var(--blanc)}.rdv p,.rdv ul{margin:0}
.rdv-slots{display:flex;flex-wrap:wrap;gap:8px}.rdv .btn{min-height:42px;padding:8px 18px;font-size:15px;justify-self:start}
.rdv summary{cursor:pointer}.rdv-form{display:grid;gap:10px;margin-top:12px;padding:0}
.rdv .prep-slot{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,130px);gap:10px;max-width:460px}
</style><script>
(() => {
  const send = async (box, button, data) => {
    const status = box.querySelector('.rdv-status');
    button.disabled = true; status.textContent = 'Envoi…';
    try {
      const r = await fetch('/api/rendez-vous', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Envoi impossible. Réessayez.');
      window.location.hash = box.closest('.rdv-block').id; window.location.reload();
    } catch (error) { status.textContent = error.message; button.disabled = false; }
  };
  for (const button of document.querySelectorAll('.rdv [data-action]')) button.addEventListener('click', () => send(button.closest('.rdv'), button, { id: button.dataset.rdv, action: button.dataset.action, slot: button.dataset.slot }));
  for (const form of document.querySelectorAll('.rdv-form')) form.addEventListener('submit', event => {
    event.preventDefault();
    const hours = [...form.querySelectorAll('[name=heure]')];
    send(form.closest('.rdv'), form.querySelector('button'), { id: form.dataset.rdv, action: 'proposer', slots: [...form.querySelectorAll('[name=jour]')].map((day, i) => [day.value, hours[i].value]) });
  });
})();
</script>`;
// POST /api/rendez-vous (nzonzi connecté) : { id, action: choisir | proposer | annuler, slot, slots }.
export async function partnerRdvApi(request, env, url, ctx, userId) {
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  if (request.method !== 'POST') return reply({ error: 'Méthode non autorisée.' }, 405);
  if (!env.DB) return reply({ error: 'Service indisponible.' }, 503);
  if (request.headers.get('Origin') !== url.origin) return reply({ error: 'Origine non autorisée.' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return reply({ error: 'Format non autorisé.' }, 415);
  const raw = await request.text();
  if (raw.length > 2000) return reply({ error: 'Requête trop volumineuse.' }, 413);
  let input;
  try { input = JSON.parse(raw); } catch { return reply({ error: 'Requête invalide.' }, 400); }
  if (!input || typeof input.id !== 'string' || input.id.length > 60) return reply({ error: 'Requête invalide.' }, 400);
  try {
    // Le rendez-vous doit porter sur une demande adressée à ce nzonzi.
    const rdv = await env.DB.prepare("SELECT a.*, (SELECT b.ceremony_date FROM bookings b WHERE b.reference = a.reference AND b.ceremony_type = a.ceremony_type AND b.status NOT IN ('cancelled', 'declined') ORDER BY b.created_at DESC LIMIT 1) AS ceremony_date FROM appointments a JOIN contact_requests c ON c.reference = a.reference JOIN nzozi_profiles p ON p.slug = c.profile_slug WHERE a.id = ? AND p.user_id = ? AND a.status != 'cancelled'").bind(input.id, userId).first();
    if (!rdv) return reply({ error: 'Ce rendez-vous a changé. Rechargez la page.' }, 404);
    if (!await rdvPaid(env, rdv.reference)) return reply({ error: 'La réservation n’est plus active.' }, 409);
    let result = { error: 'Requête invalide.' };
    if (input.action === 'choisir') result = await rdvChoose(env, url.origin, rdv, 'nzonzi', rdv.id, input.slot, ctx);
    else if (input.action === 'annuler') result = await rdvCancel(env, url.origin, rdv, 'nzonzi', rdv.id, ctx);
    else if (input.action === 'proposer' && Array.isArray(input.slots) && input.slots.every(s => Array.isArray(s) && s.every(v => typeof v === 'string'))) result = await rdvPropose(env, url.origin, rdv, 'nzonzi', rdv.mode, input.slots.slice(0, PREP_SLOTS).map(s => [s[0] || '', s[1] || '']), rdv.ceremony_date, ctx);
    return reply(result, result.error ? 400 : 200);
  } catch { return reply({ error: 'Action impossible pour le moment. Réessayez.' }, 503); }
}

// ——— Tâche quotidienne ———
// Rappel la veille d'un rendez-vous confirmé (aux deux), puis ménage : les préparations suivent la durée de vie des demandes.
export async function preparationCron(env, origin = SITE_ORIGIN, now = Date.now()) {
  if (!env?.DB) return 0;
  const tomorrow = prepAddDays(prepNow(now).slice(0, 10), 1);
  const { results } = await env.DB.prepare("SELECT * FROM appointments WHERE status = 'confirmed' AND reminded_at IS NULL AND slot >= ? AND slot <= ? LIMIT 200").bind(tomorrow, tomorrow + 'T99').all();
  let sent = 0;
  for (const rdv of results) {
    if (!await rdvPaid(env, rdv.reference)) continue;
    if (!prepChanges(await env.DB.prepare('UPDATE appointments SET reminded_at = ? WHERE id = ? AND reminded_at IS NULL').bind(new Date(now).toISOString(), rdv.id).run())) continue;
    if (await rdvNotify(env, origin, rdv, 'reminder', ['family', 'nzonzi'])) sent++;
  }
  for (const table of ['preparations', 'preparation_tasks', 'appointments']) await env.DB.prepare(`DELETE FROM ${table} WHERE reference NOT IN (SELECT reference FROM contact_requests)`).bind().run();
  return sent;
}
// Suppression du compte famille : la liste et les tâches personnelles sont effacées (les rendez-vous restent, comme les messages).
export async function forgetPreparation(env, email) {
  for (const table of ['preparations', 'preparation_tasks']) await env.DB.prepare(`DELETE FROM ${table} WHERE reference IN (SELECT reference FROM contact_requests WHERE lower(family_email) = ?)`).bind(email).run();
}
