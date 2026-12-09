import { adminEmails, escapeHtml, formatDate, mailButton, mailColors, mailEnabled, PROFILE_REJECT_REASONS, sendMail, SITE_ORIGIN } from './catalog.js';
import { payLivemode, stripeMode } from './payments.js';

// ——— Suivi des nzonzi par email (09/12/2026, lot 1 de la stratégie d'onboarding) ———
// N1 bienvenue (après le code de vérification, nouveau nzonzi sans profil) : nzonziWelcomeMail, appelé par nzonzi-account.js.
// N4 profil à corriger, avec motif (refus dans l'admin) : nzonziRejectMail, appelé par index.js.
// Tâche quotidienne (nzonziFollowupCron, 8 h UTC) :
//   N2 profil pas encore envoyé : 2 jours après la vérification du compte, puis 7 jours (2 envois au plus).
//   N8 famille sans réponse : 24 h puis 72 h après la demande (copie à l'équipe à 72 h), un seul email par nzonzi et par jour.
//   N9 rappel de cérémonie : 7 jours puis la veille, pour les réservations payées sur le site.
//   Résumé du lundi pour l'équipe (NZOZI_ADMIN_EMAILS) : nzonzi à relancer, profils à valider, cérémonies de la semaine.
// Chaque email n'est envoyé qu'une fois (table followup_mails) ; en cas d'échec d'envoi, il est retenté le lendemain.
// Signature : « L'équipe Mon Nzonzi » sur tous les emails (choix du 09/12/2026).
const FU_DAY = 24 * 3600 * 1000;
const FU_REVIEW_HOURS = 48;           // délai de vérification annoncé aux nzonzi
const FU_SIGNUP_FIRST_DAYS = 2;       // N2 : premier rappel
const FU_SIGNUP_SECOND_DAYS = 7;      // N2 : second rappel
const FU_SIGNUP_MAX_DAYS = 30;        // N2 : au-delà, plus de rappel
const FU_REQUEST_FIRST_HOURS = 24;    // N8 : premier rappel
const FU_REQUEST_SECOND_HOURS = 72;   // N8 : second rappel, copie à l'équipe
const FU_REQUEST_MAX_DAYS = 10;       // N8 : au-delà, plus de rappel (visible dans le résumé du lundi)
const FU_SIGN = 'L’équipe Mon Nzonzi';
const FU_WHAT = { dot: 'la cérémonie de dot', fiancailles: 'les fiançailles', both: 'les fiançailles et la dot' };

const fuParisDay = (time = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
const fuIsMonday = (time = Date.now()) => new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', weekday: 'short' }).format(new Date(time)) === 'Mon';
const fuDayDiff = (from, to) => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / FU_DAY);
const fuFmtDay = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? formatDate.format(new Date(date + 'T12:00:00Z')) : '';
const fuProfile = row => { try { return JSON.parse(row.published_json || row.profile_json) || {}; } catch { return {}; } };
const fuFirstName = name => String(name || '').trim().split(/\s+/)[0] || '';
const fuHello = name => name ? `Bonjour ${name},` : 'Bonjour,';
const fuAgo = hours => hours >= 48 ? `${Math.floor(hours / 24)} jours` : `${Math.max(1, Math.floor(hours))} heures`;

// Email simple à la charte : titre, paragraphes, un bouton. Les paragraphes sont du texte (échappé ici).
function fuMail({ to, bcc, subject, name, title, paragraphs, button, link, note }) {
  const html = `<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">${escapeHtml(fuHello(name))} <strong>${escapeHtml(title)}</strong></h1>
${paragraphs.map(p => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
${button ? `<p style="margin:8px 0 18px">${mailButton(button, link)}</p>` : ''}
${note ? `<p style="margin:0 0 14px;color:${mailColors.olive};font-size:13px">${escapeHtml(note)}</p>` : ''}<p style="margin:0">Chaleureusement,<br>${FU_SIGN}</p>`;
  const text = [fuHello(name), '', title.charAt(0).toUpperCase() + title.slice(1), '', ...paragraphs.flatMap(p => [p, '']), ...(button ? [`${button} : ${link}`, ''] : []), ...(note ? [note, ''] : []), 'Chaleureusement,', FU_SIGN].join('\n');
  return { to, bcc: bcc || [], subject, html, text };
}

// Un email de suivi « réservé » avant l'envoi (jamais deux fois), libéré si l'envoi échoue.
async function fuClaim(env, kind, ref, now) {
  const result = await env.DB.prepare('INSERT OR IGNORE INTO followup_mails (kind, ref, sent_at) VALUES (?, ?, ?)').bind(kind, ref, new Date(now).toISOString()).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0) > 0;
}
async function fuRelease(env, kind, ref) {
  await env.DB.prepare('DELETE FROM followup_mails WHERE kind = ? AND ref = ?').bind(kind, ref).run();
}
async function fuSend(env, kind, ref, now, mail) {
  if (!await fuClaim(env, kind, ref, now)) return false;
  if (await sendMail(env, mail)) return true;
  await fuRelease(env, kind, ref);
  return false;
}

// N1 · Bienvenue : juste après la vérification de l'adresse, pour un nouveau nzonzi (sans profil).
export function nzonziWelcomeMail(origin, account) {
  return fuMail({
    to: [account.email],
    subject: `Bienvenue dans la famille Mon Nzonzi${fuFirstName(account.name) ? ', ' + fuFirstName(account.name) : ''} !`,
    name: fuFirstName(account.name),
    title: 'quelle joie de vous compter parmi nous !',
    paragraphs: [
      'Merci de nous faire confiance. Votre parole a de la valeur : grâce à vous, des familles vont vivre leurs fiançailles et leur dot sereinement, dans le respect des coutumes.',
      'Prochaine étape : votre profil. Racontez votre parcours, les langues que vous parlez et la région où vous vous déplacez. Une dizaine de minutes suffit.',
      `Dès qu’il est envoyé, nous le relisons avec soin et revenons vers vous sous ${FU_REVIEW_HOURS} h.`,
    ],
    button: 'Compléter mon profil', link: origin + '/partenaire/profil',
    note: 'Une question, un doute ? Répondez simplement à cet email, nous serons ravis de vous aider.',
  });
}

// N4 · Profil à corriger : refus d'un nouveau profil ou de modifications, avec le motif choisi par l'équipe.
export function nzonziRejectMail(origin, profile, { reason, comment, published }) {
  const motif = [reason, comment].filter(Boolean).join(' : ');
  return fuMail({
    to: [profile.contactEmail],
    subject: published ? 'Vos modifications de profil : un petit ajustement' : 'Votre profil : un petit ajustement avant la mise en ligne',
    name: profile.firstName,
    title: published ? 'merci d’avoir mis à jour votre profil.' : 'merci pour le temps passé sur votre profil.',
    paragraphs: [
      published
        ? 'Votre fiche actuelle reste en ligne, rien ne change pour les familles. Avant de publier vos modifications, nous vous demandons simplement de revoir ce point :'
        : 'Nous avons hâte de le mettre en ligne. Avant cela, nous vous demandons simplement de revoir ce point :',
      motif,
      'Dès que c’est fait, enregistrez votre profil : nous le relirons en priorité.',
    ],
    button: 'Modifier mon profil', link: origin + '/partenaire/profil',
    note: 'Si quelque chose n’est pas clair, répondez à cet email : nous en parlons volontiers avec vous.',
  });
}

// N2 · Compte vérifié, mais profil jamais envoyé.
async function fuSignupReminders(env, origin, now, today, done) {
  const { results } = await env.DB.prepare('SELECT a.id, a.email, a.name, a.verified_at FROM nzonzi_accounts a WHERE a.verified_at IS NOT NULL AND a.verified_at < ? AND a.verified_at > ? AND NOT EXISTS (SELECT 1 FROM nzozi_profiles p WHERE p.user_id = a.id) ORDER BY a.verified_at LIMIT 100')
    .bind(new Date(now - FU_SIGNUP_FIRST_DAYS * FU_DAY).toISOString(), new Date(now - FU_SIGNUP_MAX_DAYS * FU_DAY).toISOString()).all();
  for (const row of results) {
    const { results: sent } = await env.DB.prepare("SELECT kind, sent_at FROM followup_mails WHERE ref = ? AND kind IN ('signup-1', 'signup-2')").bind(row.id).all();
    const first = sent.find(s => s.kind === 'signup-1');
    let kind = '';
    if (!first) kind = 'signup-1';
    else if (!sent.some(s => s.kind === 'signup-2') && now - Date.parse(row.verified_at) >= FU_SIGNUP_SECOND_DAYS * FU_DAY && now - Date.parse(first.sent_at) >= 4 * FU_DAY) kind = 'signup-2';
    if (!kind) continue;
    const second = kind === 'signup-2';
    const mail = fuMail({
      to: [row.email],
      subject: second ? 'Pouvons-nous vous aider à finir votre profil ?' : 'Votre profil Mon Nzonzi vous attend',
      name: fuFirstName(row.name),
      title: second ? 'nous pensons à vous.' : 'nous sommes heureux de vous avoir parmi nous !',
      paragraphs: [
        second ? 'Votre profil n’est pas encore envoyé, et des familles cherchent un nzonzi comme vous.' : 'Votre compte est bien créé. Il ne manque plus que votre profil pour que les familles puissent vous découvrir dans l’annuaire.',
        'Quelques mots sur votre parcours, vos langues, votre zone et votre tarif : une dizaine de minutes, et c’est parti.',
        ...(second ? ['Quelque chose vous bloque ? Répondez simplement à cet email, nous vous accompagnons avec plaisir.'] : []),
      ],
      button: 'Terminer mon profil', link: origin + '/partenaire/profil',
    });
    if (await fuSend(env, kind, row.id, now, mail)) done.signup++;
  }
}

// Demandes de familles restées sans réponse (ni réception confirmée, ni réservation, ni message du nzonzi).
function fuUnanswered(env, olderThan, newerThan, today) {
  return env.DB.prepare(`SELECT c.reference, c.family_name, c.ceremony_type, c.ceremony_date, c.ceremony_city, c.created_at, p.user_id, p.published_json, p.profile_json
    FROM contact_requests c JOIN nzozi_profiles p ON p.slug = c.profile_slug
    WHERE c.status = 'sent' AND c.read_at IS NULL AND c.created_at < ? AND c.created_at > ? AND p.published_json IS NOT NULL
      AND (c.ceremony_date = '' OR c.ceremony_date >= ?)
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.reference = c.reference)
      AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.reference = c.reference AND m.sender = 'nzonzi')
    ORDER BY c.created_at LIMIT 200`).bind(olderThan, newerThan, today).all();
}
const fuRequestLine = (r, now) => `· ${r.family_name}, ${FU_WHAT[r.ceremony_type] || FU_WHAT.dot}${r.ceremony_date ? (r.ceremony_type === 'both' ? ' (dot le ' + fuFmtDay(r.ceremony_date) + ')' : ' le ' + fuFmtDay(r.ceremony_date)) : ''}${r.ceremony_city ? ' à ' + r.ceremony_city : ''} (demande envoyée il y a ${fuAgo((now - Date.parse(r.created_at)) / 3600000)})`;

// N8 · Une famille attend votre réponse : un email par nzonzi, qui regroupe ses demandes en attente.
async function fuRequestReminders(env, origin, now, today, done) {
  const { results } = await fuUnanswered(env, new Date(now - FU_REQUEST_FIRST_HOURS * 3600000).toISOString(), new Date(now - FU_REQUEST_MAX_DAYS * FU_DAY).toISOString(), today);
  const byNzonzi = new Map();
  for (const row of results) {
    const late = now - Date.parse(row.created_at) >= FU_REQUEST_SECOND_HOURS * 3600000;
    const kind = late ? 'request-72' : 'request-24';
    if (await env.DB.prepare('SELECT 1 AS found FROM followup_mails WHERE kind = ? AND ref = ?').bind(kind, row.reference).first()) continue;
    if (!byNzonzi.has(row.user_id)) byNzonzi.set(row.user_id, []);
    byNzonzi.get(row.user_id).push({ ...row, kind });
  }
  for (const rows of byNzonzi.values()) {
    const nz = fuProfile(rows[0]);
    if (!nz.contactEmail) continue;
    const one = rows.length === 1;
    const late = rows.some(r => r.kind === 'request-72');
    const mail = fuMail({
      to: [nz.contactEmail], bcc: late ? adminEmails(env) : [],
      subject: one ? `${rows[0].family_name} attend votre réponse` : `${rows.length} familles attendent votre réponse`,
      name: nz.firstName,
      title: one ? 'une famille compte sur vous.' : `${rows.length} familles comptent sur vous.`,
      paragraphs: [
        rows.map(r => fuRequestLine(r, now)).join('\n'),
        `${one ? 'Elle vous a choisi' : 'Elles vous ont choisi'} pour un moment important de ${one ? 'sa' : 'leur'} vie. Même si vous n’êtes pas disponible, un petit mot de votre part ${one ? 'la' : 'les'} rassure, et c’est aussi ce qui fait la confiance autour de votre nom.`,
        'Depuis votre espace, un clic suffit pour confirmer la réception ou répondre.',
      ],
      button: one ? 'Répondre à la famille' : 'Répondre aux familles', link: origin + '/partenaire#demandes',
    });
    // Réservé demande par demande ; si l'envoi échoue, tout est libéré pour le lendemain.
    const claimed = [];
    for (const r of rows) if (await fuClaim(env, r.kind, r.reference, now)) claimed.push(r);
    if (!claimed.length) continue;
    if (await sendMail(env, mail)) done.requests++;
    else for (const r of claimed) await fuRelease(env, r.kind, r.reference);
  }
}

// N9 · Rappel avant la cérémonie (7 jours, puis la veille), réservations payées sur le site.
async function fuCeremonyReminders(env, origin, now, today, done) {
  if (!stripeMode(env)) return;
  const until = new Date(Date.parse(today + 'T12:00:00Z') + 7 * FU_DAY).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(`SELECT b.id, b.family_name, b.family_email, b.ceremony_date, b.ceremony_city, b.ceremony_type, b.livemode, p.published_json, p.profile_json, c.family_phone, c.ceremony_venue
    FROM bookings b LEFT JOIN nzozi_profiles p ON p.user_id = b.user_id LEFT JOIN contact_requests c ON c.reference = b.reference
    WHERE b.livemode = ? AND b.status IN ('reserved', 'paid') AND b.ceremony_date > ? AND b.ceremony_date <= ? LIMIT 200`).bind(payLivemode(env), today, until).all();
  for (const row of results) {
    const days = fuDayDiff(today, row.ceremony_date);
    const kind = days === 1 ? 'ceremony-1' : days >= 2 ? 'ceremony-7' : '';
    if (!kind) continue;
    const nz = fuProfile(row);
    if (!nz.contactEmail) continue;
    const what = FU_WHAT[row.ceremony_type] || FU_WHAT.dot;
    const where = [row.ceremony_venue && row.ceremony_venue !== 'Pas encore défini' ? row.ceremony_venue : '', row.ceremony_city].filter(Boolean).join(', ');
    const tag = row.livemode ? '' : '[TEST] ';
    const eve = kind === 'ceremony-1';
    const mail = fuMail({
      to: [nz.contactEmail],
      subject: tag + (eve ? `C’est demain : ${what} avec ${row.family_name}` : `Votre cérémonie avec ${row.family_name} a lieu le ${fuFmtDay(row.ceremony_date)}`),
      name: nz.firstName,
      title: eve ? `${what} de ${row.family_name}, c’est demain !` : `${what} de ${row.family_name} approche !`,
      paragraphs: [
        `Le ${fuFmtDay(row.ceremony_date)}${where ? ', ' + where : ''}.`,
        eve ? 'Un dernier petit appel à la famille pour confirmer l’heure et l’adresse, et tout sera prêt.' : 'C’est le bon moment pour faire le point avec la famille : l’heure, le déroulé, les personnes présentes. Elle compte sur vous, et nous aussi !',
        `Coordonnées de la famille : ${[row.family_email, row.family_phone].filter(Boolean).join(' · ')}`,
      ],
      button: 'Voir la réservation', link: origin + '/partenaire#demandes',
      note: eve ? 'Nous vous souhaitons une très belle cérémonie. Un imprévu ? Prévenez-nous vite en répondant à cet email.' : 'Un imprévu ? Prévenez-nous vite en répondant à cet email, nous trouverons une solution ensemble.',
    });
    if (await fuSend(env, kind, row.id, now, mail)) done.ceremonies++;
  }
}

// Résumé du lundi pour l'équipe : nzonzi à relancer et cérémonies de la semaine (seulement s'il y a quelque chose).
async function fuMondayDigest(env, origin, now, today, done) {
  if (!fuIsMonday(now) || !adminEmails(env).length) return;
  const name = row => { const p = fuProfile(row); return [p.firstName, p.lastName].filter(Boolean).join(' ') || 'Nzonzi'; };
  const sections = [];
  const { results: pending } = await env.DB.prepare("SELECT profile_json, published_json, updated_at FROM nzozi_profiles WHERE status = 'pending' ORDER BY updated_at LIMIT 50").bind().all();
  if (pending.length) sections.push(['Profils à valider', pending.map(r => `${name({ profile_json: r.profile_json })}${r.published_json ? ' (modifications)' : ''}, envoyé le ${formatDate.format(new Date(r.updated_at))}`)]);
  const { results: signups } = await env.DB.prepare('SELECT a.email, a.name, a.verified_at FROM nzonzi_accounts a WHERE a.verified_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM nzozi_profiles p WHERE p.user_id = a.id) ORDER BY a.verified_at DESC LIMIT 50').bind().all();
  if (signups.length) sections.push(['Inscriptions sans profil envoyé', signups.map(r => `${r.name || 'Sans nom'} · ${r.email} · compte créé le ${formatDate.format(new Date(r.verified_at))}`)]);
  const { results: late } = await fuUnanswered(env, new Date(now - FU_REQUEST_SECOND_HOURS * 3600000).toISOString(), new Date(now - 30 * FU_DAY).toISOString(), today);
  if (late.length) sections.push(['Demandes sans réponse depuis plus de 72 h', late.map(r => `${name(r)} ← ${fuRequestLine(r, now).slice(2)}`)]);
  if (stripeMode(env)) {
    const { results: unpaid } = await env.DB.prepare('SELECT p.profile_json, p.published_json FROM nzozi_profiles p WHERE p.published_json IS NOT NULL AND NOT EXISTS (SELECT 1 FROM stripe_accounts s WHERE s.user_id = p.user_id AND s.livemode = ? AND s.transfers_active = 1) ORDER BY p.updated_at LIMIT 50').bind(payLivemode(env)).all();
    if (unpaid.length) sections.push(['Nzonzi en ligne sans paiements activés', unpaid.map(name)]);
    const until = new Date(Date.parse(today + 'T12:00:00Z') + 6 * FU_DAY).toISOString().slice(0, 10);
    const { results: week } = await env.DB.prepare("SELECT b.family_name, b.ceremony_date, b.ceremony_city, b.ceremony_type, p.profile_json, p.published_json FROM bookings b LEFT JOIN nzozi_profiles p ON p.user_id = b.user_id WHERE b.livemode = ? AND b.status IN ('reserved', 'paid') AND b.ceremony_date >= ? AND b.ceremony_date <= ? ORDER BY b.ceremony_date LIMIT 50").bind(payLivemode(env), today, until).all();
    if (week.length) sections.push(['Cérémonies de la semaine', week.map(r => `${fuFmtDay(r.ceremony_date)} · ${FU_WHAT[r.ceremony_type] || FU_WHAT.dot} de ${r.family_name}${r.ceremony_city ? ' à ' + r.ceremony_city : ''} avec ${name(r)}`)]);
  }
  if (!sections.length) return;
  const count = sections.reduce((n, [, lines]) => n + lines.length, 0);
  const html = `<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">Bonjour, <strong>voici le point de la semaine.</strong></h1>
${sections.map(([title, lines]) => `<p style="margin:18px 0 6px;font-weight:bold">${escapeHtml(title)} (${lines.length})</p><ul style="margin:0 0 10px;padding-left:20px">${lines.map(l => `<li style="margin:0 0 4px">${escapeHtml(l)}</li>`).join('')}</ul>`).join('\n')}
<p style="margin:18px 0">${mailButton('Ouvrir le tableau de bord', origin + '/partenaire/admin')}</p><p style="margin:0">Mon Nzonzi</p>`;
  const text = ['Bonjour,', '', 'Voici le résumé de la semaine.', '', ...sections.flatMap(([title, lines]) => [`${title} (${lines.length})`, ...lines.map(l => '- ' + l), '']), `Tableau de bord : ${origin}/partenaire/admin`, '', 'Mon Nzonzi'].join('\n');
  if (await fuSend(env, 'digest', today, now, { to: adminEmails(env), subject: `Résumé du lundi : ${count} point${count > 1 ? 's' : ''} à suivre`, html, text })) done.digest++;
}

// Tâche quotidienne (worker/index.js, scheduled). Chaque partie est indépendante : une erreur n'empêche pas les autres.
export async function nzonziFollowupCron(env, origin = SITE_ORIGIN, now = Date.now()) {
  const done = { signup: 0, requests: 0, ceremonies: 0, digest: 0 };
  if (!env?.DB || !mailEnabled(env)) return done;
  const today = fuParisDay(now);
  for (const step of [fuSignupReminders, fuRequestReminders, fuCeremonyReminders, fuMondayDigest]) {
    try { await step(env, origin, now, today, done); } catch (error) { console.error('Suivi nzonzi', step.name, error?.message); }
  }
  return done;
}

// Motif de refus d'un profil (index dans PROFILE_REJECT_REASONS) ou '' si invalide.
export function profileRejectReason(index) {
  return Number.isInteger(index) && PROFILE_REJECT_REASONS[index] ? PROFILE_REJECT_REASONS[index] : '';
}
export const profileRejectReasons = () => PROFILE_REJECT_REASONS;
export const PROFILE_REJECT_OTHER = PROFILE_REJECT_REASONS.length - 1;   // « Autre motif » : commentaire obligatoire
