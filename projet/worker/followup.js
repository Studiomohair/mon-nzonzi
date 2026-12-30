import { adminEmails, catalogHeaders, escapeHtml, formatDate, layout, mailButton, mailColors, mailEnabled, mailLanguage, newToken, paymentsPublic, PROFILE_REJECT_REASONS, PROFILE_REMOVE_REASONS, sendMail, sha256, SITE_ORIGIN } from './catalog.js';
import { payLivemode, stripeMode } from './payments.js';

// ——— Suivi des nzonzi par email (09/12/2026, lot 1 de la stratégie d'onboarding) ———
// N1 bienvenue (après le code de vérification, nouveau nzonzi sans profil) : nzonziWelcomeMail, appelé par nzonzi-account.js.
// N4 profil à corriger, avec motif (refus dans l'admin) : nzonziRejectMail, appelé par index.js.
// Tâche quotidienne (nzonziFollowupCron, 8 h UTC) :
//   N2 bis compte créé mais adresse jamais confirmée : 1 jour après la création (un seul envoi, comptes de moins de 30 jours).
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
const FU_SIGNUP_MAX_DAYS = 30;        // N2 et N2 bis : au-delà, plus de rappel
const FU_SIGNUP_CODE_HOURS = 24;      // N2 bis : compte créé, code jamais saisi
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
function fuMail({ to, bcc, subject, name, title, paragraphs, items = [], after = [], button, link, button2, link2, note, unsubscribe, tag = '', keep = [], push = '' }) {
  const html = `${tag ? `<p style="margin:0 0 14px;padding:10px 14px;border:1px dashed ${mailColors.bordeaux};border-radius:10px;font-size:13px"><strong>Mode test</strong> · aucun vrai paiement.</p>` : ''}<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">${escapeHtml(fuHello(name))} <strong>${escapeHtml(title)}</strong></h1>
${paragraphs.map(p => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
${items.length ? `<ul style="margin:0 0 14px;padding-left:20px">${items.map(i => `<li style="margin:0 0 6px"><a href="${escapeHtml(i.link)}" style="color:${mailColors.bordeaux}">${escapeHtml(i.label)}</a>${i.detail ? ' · ' + escapeHtml(i.detail) : ''}</li>`).join('')}</ul>` : ''}
${after.map(p => `<p style="margin:0 0 14px">${escapeHtml(p)}</p>`).join('\n')}
${button ? `<p style="margin:8px 0 18px">${mailButton(button, link)}</p>` : ''}
${button2 ? `<p style="margin:0 0 18px">${mailButton(button2, link2, true)}</p>` : ''}
${note ? `<p style="margin:0 0 14px;color:${mailColors.olive};font-size:13px">${escapeHtml(note)}</p>` : ''}<p style="margin:0">Chaleureusement,<br>${FU_SIGN}</p>${unsubscribe ? `<p style="margin:22px 0 0;color:${mailColors.olive};font-size:12px">Vous ne souhaitez plus recevoir les bilans de visites ni nos petits rappels ? <a href="${escapeHtml(unsubscribe)}" style="color:${mailColors.olive}">Se désinscrire en un clic</a>.</p>` : ''}`;
  const text = [fuHello(name), '', title.charAt(0).toUpperCase() + title.slice(1), '', ...paragraphs.flatMap(p => [p, '']), ...(items.length ? [...items.map(i => `- ${i.label}${i.detail ? ' · ' + i.detail : ''} : ${i.link}`), ''] : []), ...after.flatMap(p => [p, '']), ...(button ? [`${button} : ${link}`, ''] : []), ...(button2 ? [`${button2} : ${link2}`, ''] : []), ...(note ? [note, ''] : []), 'Chaleureusement,', FU_SIGN, ...(unsubscribe ? ['', `Se désinscrire des bilans de visites et des rappels : ${unsubscribe}`] : [])].join('\n');
  return { to, bcc: bcc || [], subject, html, text, keep, ...(push ? { push } : {}), ...(unsubscribe ? { headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}) };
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
    to: [profile.contactEmail], keep: [comment],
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
function fuSignupMail(origin, row, second) {
  return fuMail({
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
}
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
    const mail = fuSignupMail(origin, row, second);
    if (await fuSend(env, kind, row.id, now, mail)) done.signup++;
  }
}

// N2 bis · Compte créé, mais code jamais saisi (30/12/2026) : sans lui, ni connexion ni profil. Le lien ouvre une page
// avec un seul bouton pour recevoir un nouveau code (l'ancien n'est valable que 15 minutes).
function fuSignupCodeMail(origin, row) {
  return fuMail({
    to: [row.email],
    subject: 'Votre inscription sur Mon Nzonzi n’est pas terminée',
    name: fuFirstName(row.name),
    title: 'il manque une petite étape.',
    paragraphs: [
      'Vous avez commencé à créer votre compte nzonzi, et nous en sommes très heureux. Il reste à confirmer votre adresse email avec un code à 6 chiffres.',
      'Cliquez sur le bouton ci-dessous : un nouveau code arrive tout de suite par email. Si vous ne le voyez pas, regardez dans les indésirables.',
      'Ensuite, il ne restera plus que votre profil : une dizaine de minutes, et les familles pourront vous découvrir après notre relecture.',
    ],
    button: 'Recevoir un nouveau code', link: `${origin}/partenaire/code?email=${encodeURIComponent(row.email)}&nouveau=1`,
    note: 'Quelque chose vous bloque ? Répondez simplement à cet email, nous vous aidons avec plaisir. Si vous n’êtes pas à l’origine de cette inscription, ignorez ce message.',
  });
}
async function fuSignupCodeReminders(env, origin, now, today, done) {
  const { results } = await env.DB.prepare(`SELECT a.id, a.email, a.name FROM nzonzi_accounts a WHERE a.verified_at IS NULL AND a.created_at < ? AND a.created_at > ?
    AND NOT EXISTS (SELECT 1 FROM nzozi_profiles p WHERE p.user_id = a.id)
    AND NOT EXISTS (SELECT 1 FROM followup_mails f WHERE f.kind = 'signup-code' AND f.ref = a.id) ORDER BY a.created_at LIMIT 100`)
    .bind(new Date(now - FU_SIGNUP_CODE_HOURS * 3600000).toISOString(), new Date(now - FU_SIGNUP_MAX_DAYS * FU_DAY).toISOString()).all();
  for (const row of results) {
    const mail = fuSignupCodeMail(origin, row);
    if (await fuSend(env, 'signup-code', row.id, now, mail)) done.signupCode++;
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
  if (await fuSend(env, 'digest', today, now, { team: true, to: adminEmails(env), subject: `Résumé du lundi : ${count} point${count > 1 ? 's' : ''} à suivre`, html, text })) done.digest++;
}

// ——— Lots 2 et 3 (09/12/2026) ———
// N3 profil reçu, N5 profil retiré : appelés par index.js. Tâche quotidienne : N6 conseils (3 jours après la mise en ligne),
// N7 activer les paiements (quand ils sont ouverts à tous), N10 préparation (30 jours avant), N11 merci pour la première
// mission, N12 bilan du mois (le 1er, s'il y a eu au moins une visite), N13 relance après 60 puis 120 jours sans connexion.
// N14 bilan de la semaine (28/12/2026) : le lundi, visites de la fiche et pays, et relance si les paiements ne sont pas activés.
// N12, N13 et N14 ont un lien de désinscription en un clic (/partenaire/emails?cle=…) ; les autres emails sont liés au service.
const FU_TIPS_DAYS = 3;
const FU_PAYMENTS_SECOND_DAYS = 7;
const FU_PREPARE_DAYS = 30;
const FU_INACTIVE_DAYS = [60, 120];
const FU_MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const FU_MONTH_TIPS = [
  'Une photo souriante, de face et bien éclairée donne tout de suite confiance aux familles.',
  'Répondre à une demande dans la journée, même pour dire que vous n’êtes pas disponible, fait toute la différence.',
  'Après une cérémonie, n’hésitez pas à rappeler à la famille qu’elle peut laisser un avis : il aide les autres familles à vous choisir.',
  'Précisez dans votre présentation les étapes que vous accompagnez : présentation des familles, liste de la dot, négociation, remise.',
  'Indiquez clairement la zone où vous vous déplacez : les familles cherchent souvent un nzonzi près de chez elles.',
  'Vos langues sont un vrai atout : lingala, kikongo, swahili, tshiluba… dites-le dans votre profil.',
];

// N3 · Profil reçu (nouveau profil ou modifications envoyés à la vérification).
export function nzonziReceivedMail(origin, profile, published) {
  return fuMail({
    to: [profile.contactEmail],
    subject: published ? 'Nous avons bien reçu vos modifications' : 'Nous avons bien reçu votre profil',
    name: profile.firstName,
    title: published ? 'merci d’avoir mis votre profil à jour !' : 'merci, votre profil est bien arrivé !',
    paragraphs: [
      published
        ? `Nous relisons vos modifications avec soin et revenons vers vous sous ${FU_REVIEW_HOURS} h. En attendant, votre fiche actuelle reste en ligne.`
        : `Nous le relisons avec soin pour garantir aux familles des nzonzi de confiance, et revenons vers vous sous ${FU_REVIEW_HOURS} h.`,
      'D’ici là, vous pouvez encore le modifier depuis votre espace.',
    ],
    button: 'Voir mon espace', link: origin + '/partenaire',
  });
}

// N5 · Profil retiré de l'annuaire par l'équipe, avec le motif.
export function nzonziRemovedMail(origin, profile, { reason, comment }) {
  return fuMail({
    to: [profile.contactEmail], keep: [comment],
    subject: 'Votre profil n’est plus visible sur Mon Nzonzi',
    name: profile.firstName,
    title: 'votre profil a été retiré de l’annuaire.',
    paragraphs: [
      'Voici la raison :',
      [reason, comment].filter(Boolean).join(' : '),
      'Vos réservations en cours ne changent pas : nous restons à vos côtés pour les mener à bien.',
      'Pour en parler ou remettre votre profil en ligne, répondez simplement à cet email. Nous serons heureux d’échanger avec vous.',
    ],
    button: 'Voir mon espace', link: origin + '/partenaire',
  });
}

// Lien de désinscription personnel (clé aléatoire créée au premier besoin).
async function fuUnsubscribeLink(env, origin, accountId) {
  let row = await env.DB.prepare('SELECT unsubscribe_token FROM nzonzi_accounts WHERE id = ?').bind(accountId).first();
  if (!row) return '';
  if (!row.unsubscribe_token) {
    const token = [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
    await env.DB.prepare('UPDATE nzonzi_accounts SET unsubscribe_token = ? WHERE id = ? AND unsubscribe_token IS NULL').bind(token, accountId).run();
    row = await env.DB.prepare('SELECT unsubscribe_token FROM nzonzi_accounts WHERE id = ?').bind(accountId).first();
  }
  return origin + '/partenaire/emails?cle=' + row.unsubscribe_token;
}

// Ce qui manque à un profil en ligne pour donner envie (photo seulement si les photos sont activées).
async function fuProfileGaps(env, userId, nz) {
  const gaps = [];
  if (env.BUCKET) { try { if (!await env.BUCKET.head('profile-photos/' + encodeURIComponent(userId))) gaps.push('une photo de vous'); } catch {} }
  if (String(nz.bio || '').length < 200) gaps.push('quelques lignes de plus sur votre parcours');
  if (!nz.services) gaps.push('les étapes que vous accompagnez (vos prestations)');
  if (!nz.experience) gaps.push('vos années d’expérience');
  if (!nz.travelArea) gaps.push('la zone où vous vous déplacez');
  return gaps;
}

// N6 · Conseils, 3 jours après la mise en ligne, si le profil peut être enrichi (une seule fois).
async function fuTipsReminders(env, origin, now, today, done) {
  const { results } = await env.DB.prepare("SELECT user_id, published_json, profile_json FROM nzozi_profiles WHERE published_json IS NOT NULL AND reviewed_at < ? AND reviewed_at > ? AND NOT EXISTS (SELECT 1 FROM followup_mails f WHERE f.kind = 'tips' AND f.ref = user_id) LIMIT 100")
    .bind(new Date(now - FU_TIPS_DAYS * FU_DAY).toISOString(), new Date(now - 30 * FU_DAY).toISOString()).all();
  for (const row of results) {
    const nz = fuProfile(row);
    const gaps = await fuProfileGaps(env, row.user_id, nz);
    if (!gaps.length || !nz.contactEmail) continue;
    const mail = fuMail({
      to: [nz.contactEmail], subject: 'Nos conseils pour que les familles vous choisissent', name: nz.firstName,
      title: 'votre profil est en ligne depuis quelques jours, bravo !',
      paragraphs: [
        'Les familles choisissent plus volontiers un nzonzi qu’elles sentent proche : une photo, un parcours raconté avec vos mots, des prestations claires.',
        'Pour que votre fiche vous ressemble encore plus, vous pourriez ajouter :\n' + gaps.map(g => '· ' + g).join('\n'),
        'Quelques minutes suffisent, et vos modifications sont relues sous 48 h.',
      ],
      button: 'Enrichir mon profil', link: origin + '/partenaire/profil',
    });
    if (await fuSend(env, 'tips', row.user_id, now, mail)) done.tips++;
  }
}

// N7 (suite) : ensuite, le rappel est dans le bilan de la semaine (N14), qui marque ces deux envois comme faits. Le second
// envoi ne part donc qu'aux nzonzi désinscrits des bilans.
// N7 · Activer les paiements, quand les réservations payantes sont ouvertes à tous (PAYMENTS_ENABLED) : 2 envois au plus.
async function fuPaymentsReminders(env, origin, now, today, done) {
  if (env.PAYMENTS_ENABLED !== 'true' || !stripeMode(env)) return;
  const { results } = await env.DB.prepare("SELECT p.user_id, p.published_json, p.profile_json, f.sent_at AS first_at FROM nzozi_profiles p LEFT JOIN followup_mails f ON f.kind = 'payments-1' AND f.ref = p.user_id WHERE p.published_json IS NOT NULL AND NOT EXISTS (SELECT 1 FROM stripe_accounts s WHERE s.user_id = p.user_id AND s.livemode = ? AND s.transfers_active = 1) AND NOT EXISTS (SELECT 1 FROM followup_mails g WHERE g.kind = 'payments-2' AND g.ref = p.user_id) LIMIT 100").bind(payLivemode(env)).all();
  for (const row of results) {
    const kind = !row.first_at ? 'payments-1' : now - Date.parse(row.first_at) >= FU_PAYMENTS_SECOND_DAYS * FU_DAY ? 'payments-2' : '';
    const nz = fuProfile(row);
    if (!kind || !nz.contactEmail) continue;
    const mail = fuMail({
      to: [nz.contactEmail], subject: kind === 'payments-1' ? 'Bonne nouvelle : les familles peuvent réserver sur Mon Nzonzi' : 'Activez vos paiements pour recevoir vos réservations', name: nz.firstName,
      title: kind === 'payments-1' ? 'une belle étape pour Mon Nzonzi !' : 'il ne manque qu’une étape pour vos réservations.',
      paragraphs: [
        'Les familles peuvent maintenant réserver et payer leur nzonzi directement sur le site. L’argent est mis en sécurité jusqu’à la cérémonie, puis il vous est versé : plus besoin de courir après un paiement.',
        'Pour recevoir vos réservations, activez vos paiements depuis votre espace. Cela prend environ 5 minutes avec Stripe, notre partenaire de paiement.',
      ],
      button: 'Activer mes paiements', link: origin + '/partenaire#paiements',
      note: 'Une question sur les paiements ? Répondez à cet email, nous vous expliquons tout.',
    });
    if (await fuSend(env, kind, row.user_id, now, mail)) done.payments++;
  }
}

// N10 · Préparation, 30 jours avant la cérémonie (réservations payées). Entre J-29 et J-8, envoyé au premier passage.
async function fuPrepareReminders(env, origin, now, today, done) {
  if (!stripeMode(env)) return;
  const day = n => new Date(Date.parse(today + 'T12:00:00Z') + n * FU_DAY).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(`SELECT b.id, b.family_name, b.ceremony_date, b.ceremony_type, b.livemode, p.published_json, p.profile_json FROM bookings b LEFT JOIN nzozi_profiles p ON p.user_id = b.user_id
    WHERE b.livemode = ? AND b.status IN ('reserved', 'paid') AND b.ceremony_date >= ? AND b.ceremony_date <= ? AND NOT EXISTS (SELECT 1 FROM followup_mails f WHERE f.kind = 'ceremony-30' AND f.ref = b.id) LIMIT 200`).bind(payLivemode(env), day(8), day(FU_PREPARE_DAYS)).all();
  for (const row of results) {
    const nz = fuProfile(row);
    if (!nz.contactEmail) continue;
    const what = FU_WHAT[row.ceremony_type] || FU_WHAT.dot;
    const mail = fuMail({
      to: [nz.contactEmail], subject: (row.livemode ? '' : '[TEST] ') + `Préparez ${what} de ${row.family_name}`, name: nz.firstName,
      title: `plus qu’un mois avant ${what} de ${row.family_name} !`,
      paragraphs: [
        `La cérémonie a lieu le ${fuFmtDay(row.ceremony_date)}.`,
        'C’est le bon moment pour faire le point ensemble : la liste de la dot, les membres de chaque famille présents, le déroulé de la journée. Votre expérience les rassure.',
      ],
      button: 'Écrire à la famille', link: origin + '/partenaire#demandes',
    });
    if (await fuSend(env, 'ceremony-30', row.id, now, mail)) done.prepare++;
  }
}

// N11 · Merci pour la première mission : le premier versement d'une réservation au nzonzi (une seule fois par nzonzi).
async function fuFirstMission(env, origin, now, today, done) {
  if (!stripeMode(env)) return;
  const { results } = await env.DB.prepare(`SELECT b.user_id, b.family_name, p.published_json, p.profile_json FROM bookings b LEFT JOIN nzozi_profiles p ON p.user_id = b.user_id
    WHERE b.livemode = ? AND b.status = 'released' AND b.balance_released_at > ? AND NOT EXISTS (SELECT 1 FROM followup_mails f WHERE f.kind = 'first-mission' AND f.ref = b.user_id)
      AND NOT EXISTS (SELECT 1 FROM bookings o WHERE o.user_id = b.user_id AND o.livemode = b.livemode AND o.status = 'released' AND o.balance_released_at < b.balance_released_at) LIMIT 100`)
    .bind(payLivemode(env), new Date(now - 7 * FU_DAY).toISOString()).all();
  for (const row of results) {
    const nz = fuProfile(row);
    if (!nz.contactEmail) continue;
    const mail = fuMail({
      to: [nz.contactEmail], subject: 'Merci pour votre première cérémonie sur Mon Nzonzi', name: nz.firstName,
      title: 'merci pour cette première cérémonie !',
      paragraphs: [
        `Votre première mission sur Mon Nzonzi, auprès de ${row.family_name}, est terminée et votre paiement est parti. Merci pour votre confiance.`,
        'La famille va recevoir une invitation à laisser un avis. N’hésitez pas à lui en parler : les avis aident les autres familles à vous choisir.',
        'Et vous, comment cela s’est-il passé ? Répondez simplement à cet email, nous lisons chaque message avec attention.',
      ],
      button: 'Voir mon espace', link: origin + '/partenaire',
    });
    if (await fuSend(env, 'first-mission', row.user_id, now, mail)) done.firstMission++;
  }
}

// N12 · Bilan du mois écoulé, le 1er du mois (heure de Paris ; le 2 si le 1er est un lundi, jour du bilan de la semaine), seulement s'il y a eu au moins une visite.
async function fuMonthlyReport(env, origin, now, today, done) {
  if (!fuIsMonthlyDay(today, now)) return;
  const last = new Date(Date.parse(today + 'T12:00:00Z') - 3 * FU_DAY).toISOString().slice(0, 7);
  const monthName = FU_MONTHS.at(Number(last.slice(5, 7)) - 1);
  const { results } = await env.DB.prepare(`SELECT p.user_id, p.slug, p.published_json, p.profile_json, SUM(v.visits) AS visits FROM nzozi_profiles p
    JOIN nzonzi_accounts a ON a.id = p.user_id JOIN profile_views v ON v.profile_slug = p.slug AND substr(v.day, 1, 7) = ?
    WHERE p.published_json IS NOT NULL AND a.news_opt_out = 0 AND NOT EXISTS (SELECT 1 FROM followup_mails f WHERE f.kind = 'monthly' AND f.ref = p.user_id || ':' || ?)
    GROUP BY p.user_id HAVING SUM(v.visits) > 0 LIMIT 200`).bind(last, last).all();
  for (const row of results) {
    const nz = fuProfile(row);
    if (!nz.contactEmail) continue;
    const requests = await env.DB.prepare("SELECT COUNT(*) AS n FROM contact_requests WHERE profile_slug = ? AND status = 'sent' AND substr(created_at, 1, 7) = ?").bind(row.slug, last).first();
    let ceremonies = { n: 0 };
    try { ceremonies = await env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE user_id = ? AND status IN ('reserved', 'paid', 'released') AND substr(ceremony_date, 1, 7) = ?").bind(row.user_id, last).first(); } catch {}
    const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
    const unsubscribe = await fuUnsubscribeLink(env, origin, row.user_id);
    const mail = fuMail({
      to: [nz.contactEmail], subject: `Votre mois de ${monthName} sur Mon Nzonzi`, name: nz.firstName,
      title: `voici votre mois de ${monthName}.`,
      paragraphs: [
        [`· ${plural(Number(row.visits), 'visite')} sur votre fiche`, `· ${plural(Number(requests?.n || 0), 'demande')} de famille`, ...(Number(ceremonies?.n || 0) ? [`· ${plural(Number(ceremonies.n), 'cérémonie')}`] : [])].join('\n'),
        Number(requests?.n || 0) ? 'Merci pour votre présence auprès des familles, elles comptent sur des nzonzi comme vous.' : 'Des familles découvrent votre fiche : continuez, votre première demande n’est peut-être pas loin !',
        'Le conseil du mois : ' + (tip => tip.charAt(0).toLowerCase() + tip.slice(1))(FU_MONTH_TIPS.at((Number(last.slice(5, 7)) - 1) % FU_MONTH_TIPS.length)),
      ],
      button: 'Voir mon tableau de bord', link: origin + '/partenaire', unsubscribe,
    });
    if (await fuSend(env, 'monthly', row.user_id + ':' + last, now, mail)) done.monthly++;
  }
}

// N14 · Bilan de la semaine (du lundi au dimanche), envoyé le lundi à chaque nzonzi en ligne : visites de sa fiche et pays des
// visiteurs. Paiements pas encore activés : le même email le rappelle, avec un bouton pour nous écrire en cas de difficulté.
// Rien à dire (aucune visite et paiements activés ou pas encore ouverts) : pas d'email. Un lundi manqué est rattrapé mardi ou mercredi.
const FU_WEEK_COUNTRIES = 6;
// Nom d'un pays dans la langue du nzonzi (« BE » → « Belgique », « Belgien »…).
function fuCountryNames(lang) {
  let names = null;
  try { names = new Intl.DisplayNames([lang], { type: 'region' }); } catch {}
  return code => { try { return names?.of(code) || code; } catch { return code; } };
}
const fuIsMonthlyDay = (today, now) => fuIsMonday(now) ? false : today.endsWith('-01') || (today.endsWith('-02') && fuIsMonday(now - FU_DAY));
async function fuWeeklyReport(env, origin, now, today, done) {
  const back = [0, 1, 2].find(n => fuIsMonday(now - n * FU_DAY));
  if (back === undefined) return;
  const dayAt = n => new Date(Date.parse(today + 'T12:00:00Z') - n * FU_DAY).toISOString().slice(0, 10);
  const monday = dayAt(back), from = dayAt(back + 7), to = dayAt(back + 1);
  const payOpen = env.PAYMENTS_ENABLED === 'true' && Boolean(stripeMode(env));
  // Fiches validées avant ce lundi seulement : une fiche toute neuve reçoit son premier bilan la semaine suivante.
  const { results } = await env.DB.prepare(`SELECT p.user_id, p.slug, p.published_json, p.profile_json,
      (SELECT COALESCE(SUM(v.visits), 0) FROM profile_views v WHERE v.profile_slug = p.slug AND v.day >= ? AND v.day <= ?) AS visits,
      EXISTS (SELECT 1 FROM stripe_accounts s WHERE s.user_id = p.user_id AND s.livemode = ? AND s.transfers_active = 1) AS paid
    FROM nzozi_profiles p JOIN nzonzi_accounts a ON a.id = p.user_id
    WHERE p.published_json IS NOT NULL AND p.reviewed_at < ? AND a.news_opt_out = 0
      AND NOT EXISTS (SELECT 1 FROM followup_mails f WHERE f.kind = 'weekly' AND f.ref = p.user_id || ':' || ?) LIMIT 200`)
    .bind(from, to, payLivemode(env), monday, monday).all();
  const plural = n => `${n} visite${n > 1 ? 's' : ''}`;
  for (const row of results) {
    const nz = fuProfile(row);
    const visits = Number(row.visits) || 0;
    const relance = payOpen && !row.paid;
    if (!nz.contactEmail || (!visits && !relance)) continue;
    const paragraphs = [];
    if (visits) {
      const { results: rows } = await env.DB.prepare('SELECT country, SUM(visits) AS visits FROM profile_view_countries WHERE profile_slug = ? AND day >= ? AND day <= ? GROUP BY country ORDER BY visits DESC, country').bind(row.slug, from, to).all();
      const names = fuCountryNames(await mailLanguage(env, nz.contactEmail));
      const shown = rows.slice(0, FU_WEEK_COUNTRIES).map(r => `· ${r.country === 'XX' ? 'Pays inconnu' : names(r.country)} : ${plural(Number(r.visits))}`);
      const others = rows.slice(FU_WEEK_COUNTRIES).reduce((n, r) => n + Number(r.visits), 0);
      if (others) shown.push(`· Autres pays : ${plural(others)}`);
      paragraphs.push(`Du ${fuFmtDay(from)} au ${fuFmtDay(to)} :\n· ${plural(visits)} sur votre fiche`);
      if (shown.length) paragraphs.push('D’où viennent vos visiteurs :\n' + shown.join('\n'));
      // Pays comptés seulement depuis le 28/12/2026 : le premier bilan peut être incomplet.
      if (rows.reduce((n, r) => n + Number(r.visits), 0) < visits) paragraphs.push('Nous venons de commencer à compter les pays : le détail sera complet dans votre prochain bilan.');
    } else paragraphs.push('Votre fiche n’a pas eu de visite la semaine dernière. Partagez son lien autour de vous, par exemple dans vos groupes WhatsApp : les familles vous trouveront plus facilement.');
    if (relance) paragraphs.push(
      'Vos paiements ne sont pas encore activés : pour l’instant, les familles ne peuvent pas vous réserver et vous payer sur le site.',
      'Pour recevoir vos réservations, activez vos paiements depuis votre espace. Cela prend environ 5 minutes avec Stripe, notre partenaire de paiement.',
      'Quelque chose vous bloque ? Écrivez-nous, nous vous aidons étape par étape.');
    const mail = fuMail({
      to: [nz.contactEmail], name: nz.firstName,
      subject: visits ? `Votre semaine sur Mon Nzonzi : ${plural(visits)}` : 'Activez vos paiements pour recevoir vos réservations',
      title: visits ? 'voici le bilan de votre semaine.' : 'il ne manque qu’une étape pour vos réservations.',
      paragraphs,
      ...(relance
        ? { button: 'Activer mes paiements', link: origin + '/partenaire#paiements', button2: 'Une difficulté ? Écrivez-nous', link2: origin + '/contact?motif=probleme&profil=nzonzi' }
        : { button: 'Voir mon tableau de bord', link: origin + '/partenaire' }),
      unsubscribe: await fuUnsubscribeLink(env, origin, row.user_id),
    });
    if (!await fuSend(env, 'weekly', row.user_id + ':' + monday, now, mail)) continue;
    done.weekly++;
    if (relance) for (const kind of ['payments-1', 'payments-2']) await fuClaim(env, kind, row.user_id, now);
  }
}

// N13 · Relance après 60 puis 120 jours sans connexion (profil en ligne). Repart de zéro à chaque nouvelle connexion.
async function fuInactiveReminders(env, origin, now, today, done) {
  if (fuIsMonthlyDay(today, now) || fuIsMonday(now)) return;   // jours des bilans : une seule relance par jour
  const { results } = await env.DB.prepare(`SELECT a.id, a.last_login_at, p.published_json, p.profile_json FROM nzonzi_accounts a JOIN nzozi_profiles p ON p.user_id = a.id
    WHERE p.published_json IS NOT NULL AND a.news_opt_out = 0 AND a.last_login_at IS NOT NULL AND a.last_login_at < ? LIMIT 200`).bind(new Date(now - FU_INACTIVE_DAYS[0] * FU_DAY).toISOString()).all();
  for (const row of results) {
    const away = now - Date.parse(row.last_login_at);
    const step = away >= FU_INACTIVE_DAYS[1] * FU_DAY ? 2 : 1;
    const ref = row.id + '@' + row.last_login_at;
    if (await env.DB.prepare('SELECT 1 AS found FROM followup_mails WHERE kind = ? AND ref = ?').bind('inactive-' + step, ref).first()) continue;
    const nz = fuProfile(row);
    if (!nz.contactEmail) continue;
    const unsubscribe = await fuUnsubscribeLink(env, origin, row.id);
    const mail = fuMail({
      to: [nz.contactEmail], subject: step === 1 ? 'Toujours disponible pour les familles ?' : 'Vous nous manquez sur Mon Nzonzi', name: nz.firstName,
      title: step === 1 ? 'cela fait un moment !' : 'nous pensons à vous.',
      paragraphs: [
        `Votre espace n’a pas été ouvert depuis ${step === 1 ? 'deux mois' : 'quatre mois'}. Pendant ce temps, des familles continuent de découvrir votre fiche.`,
        'Prenez une minute pour vérifier que vos informations, votre zone et votre tarif sont toujours à jour. Et si vous faites une pause, dites-le-nous simplement en répondant à cet email : nous pourrons masquer votre profil le temps qu’il faudra.',
      ],
      button: 'Mettre à jour mon profil', link: origin + '/partenaire/profil', unsubscribe,
    });
    if (await fuSend(env, 'inactive-' + step, ref, now, mail)) done.inactive++;
  }
}

// /partenaire/emails?cle=… : désinscription (ou réinscription) aux bilans de visites et aux relances, sans connexion.
// Un POST sans origine est accepté (désinscription « en un clic » des messageries, en-tête List-Unsubscribe-Post).
export async function nzonziEmailsRoute(request, env, url) {
  const respond = (title, body, status = 200) => new Response(layout(title, `<main class="legal" id="main"><div class="shell"><p class="kicker">Emails Mon Nzonzi</p><h1>${title}</h1>${body}<p style="margin-top:22px"><a class="btn secondary" href="/partenaire">Mon espace nzonzi</a></p></div></main>`), { status, headers: { ...catalogHeaders, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
  if (!['GET', 'POST'].includes(request.method)) return new Response('Méthode non autorisée', { status: 405 });
  const key = url.searchParams.get('cle') || '';
  const row = env.DB && /^[0-9a-f]{48}$/.test(key) ? await env.DB.prepare('SELECT id, news_opt_out FROM nzonzi_accounts WHERE unsubscribe_token = ?').bind(key).first() : null;
  if (!row) return respond('Lien invalide', '<p>Ce lien de désinscription n’est pas valable. Vous pouvez nous écrire à contact@mon-nzonzi.fr.</p>', 404);
  if (request.method === 'POST') {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return respond('Action refusée', '<p>Origine de la demande non autorisée.</p>', 403);
    const form = await request.formData().catch(() => null);
    const resume = form?.get('action') === 'reprendre';
    await env.DB.prepare('UPDATE nzonzi_accounts SET news_opt_out = ? WHERE id = ?').bind(resume ? 0 : 1, row.id).run();
    return respond(resume ? 'C’est noté, merci !' : 'Désinscription confirmée',
      resume ? '<p>Vous recevrez à nouveau les bilans de visites et nos petits rappels.</p>' : '<p>Vous ne recevrez plus les bilans de visites ni les relances. Les emails liés à vos demandes, réservations et à votre profil continuent d’arriver, car ils font partie du service.</p>');
  }
  const action = escapeHtml(url.pathname + '?cle=' + key);
  return row.news_opt_out
    ? respond('Désinscription confirmée', `<p>Vous ne recevez plus les bilans de visites ni les relances.</p><form method="post" action="${action}" style="margin-top:18px"><input type="hidden" name="action" value="reprendre"><button class="btn" type="submit">Recevoir à nouveau ces emails</button></form>`)
    : respond('Se désinscrire', `<p>Vous ne souhaitez plus recevoir les bilans de visites ni les relances après une longue absence ? Les emails liés à vos demandes, réservations et à votre profil continueront d’arriver.</p><form method="post" action="${action}" style="margin-top:18px"><input type="hidden" name="action" value="arreter"><button class="btn" type="submit">Me désinscrire</button></form>`);
}

// Tâche quotidienne (worker/index.js, scheduled). Chaque partie est indépendante : une erreur n'empêche pas les autres.
export async function nzonziFollowupCron(env, origin = SITE_ORIGIN, now = Date.now()) {
  const done = { signupCode: 0, signup: 0, requests: 0, ceremonies: 0, digest: 0, tips: 0, weekly: 0, payments: 0, prepare: 0, firstMission: 0, monthly: 0, inactive: 0 };
  if (!env?.DB || !mailEnabled(env)) return done;
  const today = fuParisDay(now);
  for (const step of [fuSignupCodeReminders, fuSignupReminders, fuRequestReminders, fuCeremonyReminders, fuMondayDigest, fuTipsReminders, fuWeeklyReport, fuPaymentsReminders, fuPrepareReminders, fuFirstMission, fuMonthlyReport, fuInactiveReminders]) {
    try { await step(env, origin, now, today, done); } catch (error) { console.error('Suivi nzonzi', step.name, error?.message); }
  }
  return done;
}

// Passages du lundi après-midi (wrangler.toml) : le bilan de la semaine seul, pour ceux qui ne l'ont pas reçu le matin
// (envoi échoué, mise en ligne dans la journée). Jamais deux bilans la même semaine (table followup_mails).
export const WEEKLY_CRON = '0 13,15,17 * * MON';   // identique dans wrangler.toml
export async function nzonziWeeklyCron(env, origin = SITE_ORIGIN, now = Date.now()) {
  const done = { weekly: 0 };
  if (!env?.DB || !mailEnabled(env)) return done;
  try { await fuWeeklyReport(env, origin, now, fuParisDay(now), done); } catch (error) { console.error('Suivi nzonzi', 'fuWeeklyReport', error?.message); }
  return done;
}

// Relance ponctuelle du 30/12/2026 au soir (wrangler.toml), demandée par le propriétaire : toutes les inscriptions pas
// terminées (code jamais saisi, ou profil jamais envoyé), sans attendre les délais des relances automatiques. Personne n'est
// relancé deux fois le même jour. Un récapitulatif (qui, quoi) part une fois à l'équipe. Sans effet un autre jour.
export const SIGNUP_ALL_CRON = '*/15 19-20 30 12 *';   // identique dans wrangler.toml
const FU_SIGNUP_ALL_DAY = '2026-12-30';
export async function nzonziSignupAllCron(env, origin = SITE_ORIGIN, now = Date.now()) {
  const today = fuParisDay(now);
  if (!env?.DB || !mailEnabled(env) || today !== FU_SIGNUP_ALL_DAY) return;
  try {
    const team = new Set(adminEmails(env));
    const { results } = await env.DB.prepare('SELECT a.id, a.email, a.name, a.verified_at, a.created_at FROM nzonzi_accounts a WHERE NOT EXISTS (SELECT 1 FROM nzozi_profiles p WHERE p.user_id = a.id) ORDER BY a.created_at LIMIT 200').bind().all();
    const lists = { sent: [], before: [], recent: [], failed: [] };
    for (const row of results) {
      if (team.has(row.email.toLowerCase())) continue;
      const line = `${row.name || 'Sans nom'} · ${row.email} · ${row.verified_at ? 'profil pas envoyé' : 'code jamais saisi'}`;
      const { results: mails } = await env.DB.prepare("SELECT kind, sent_at FROM followup_mails WHERE ref = ? AND kind LIKE 'signup-%'").bind(row.id).all();
      const last = mails.filter(m => fuParisDay(Date.parse(m.sent_at)) === today).map(m => m.sent_at).sort().pop();
      if (last) { (Date.parse(last) >= Date.parse(today + 'T19:00:00Z') ? lists.sent : lists.before).push(line); continue; }
      // Inscription peut-être encore en cours.
      if (now - Date.parse(row.created_at) < 3600000) { lists.recent.push(line); continue; }
      const kind = !row.verified_at ? 'signup-code' : ['signup-1', 'signup-2'].find(k => !mails.some(m => m.kind === k)) || 'signup-3';
      const mail = row.verified_at ? fuSignupMail(origin, row, kind !== 'signup-1') : fuSignupCodeMail(origin, row);
      (await fuSend(env, kind, row.id, now, mail) ? lists.sent : lists.failed).push(line);
    }
    const sections = [['Relancés ce soir', lists.sent], ['Déjà relancés ce matin, pas de second email', lists.before], ['Inscrits depuis moins d’une heure, pas relancés', lists.recent], ['Envoi échoué, nouvel essai dans 15 minutes', lists.failed]].filter(([title, lines], i) => !i || lines.length);
    await fuSend(env, 'signup-recap', today, now, { team: true, to: adminEmails(env), subject: `Relance des inscriptions : ${lists.sent.length} envoyée${lists.sent.length > 1 ? 's' : ''} ce soir`,
      text: ['Bonjour,', '', 'Voici le résultat de la relance des nzonzi qui n’ont pas terminé leur inscription.', '', ...sections.flatMap(([title, lines]) => [`${title} (${lines.length})`, ...lines.map(l => '- ' + l), '']), `Tableau de bord : ${origin}/partenaire/admin`, '', 'Mon Nzonzi'].join('\n') });
  } catch (error) { console.error('Suivi nzonzi', 'nzonziSignupAllCron', error?.message); }
}

// Motifs de refus (reject) ou de retrait (unpublish) d'un profil : liste, et libellé d'un index ('' si invalide).
export const profileReasons = action => action === 'unpublish' ? PROFILE_REMOVE_REASONS : PROFILE_REJECT_REASONS;
export function profileReason(action, index) {
  const list = profileReasons(action);
  return Number.isInteger(index) && list[index] ? list[index] : '';
}

// ——— Suivi des familles par email (09/12/2026, lot 1 de la stratégie familles) ———
// F1 bienvenue (après le code, si la famille ne vient pas d'une fiche) : familyWelcomeMail, dans family.js.
//    Si elle vient d'une fiche, la bienvenue est ajoutée à la confirmation de sa première demande (catalog.js).
// E4 « a bien reçu votre demande » : familyReadMail, appelé par index.js.
// F6 réservation annulée faute de paiement : payments.js (bookingsCron).
// Tâche quotidienne (familyFollowupCron, 8 h UTC) :
//   F2 compte créé mais code jamais saisi : 1 jour après (un seul envoi) ; comptes jamais vérifiés supprimés après 30 jours.
//   F4 demande sans réponse du nzonzi : 4 jours après, avec 3 autres nzonzi de la même région (un seul envoi).
//   F5 rappel de paiement : à J-45 puis J-21 (au moins 3 jours entre deux emails de paiement) ; alerte à l'équipe à J-7.
//   F10 rappel d'avis : 10 jours après l'invitation, avec un nouveau lien (celui de l'invitation reste valable).
// Ce sont des emails de service, liés à une demande ou une réservation en cours : pas de lien de désinscription.
// F4 et F10 ne partent qu'aux familles qui ont encore un compte vérifié (rien après une suppression de compte).
const FU_FAMILY_CODE_HOURS = 24;       // F2
const FU_FAMILY_UNVERIFIED_DAYS = 30;  // comptes jamais vérifiés : supprimés au-delà
const FU_FAMILY_NOANSWER_HOURS = 96;   // F4 : 4 jours (le nzonzi a été relancé à 24 h et 72 h)
const FU_FAMILY_NOANSWER_MAX_DAYS = 10;
const FU_PAY_FIRST_DAYS = 45;          // F5 : premier rappel
const FU_PAY_SECOND_DAYS = 21;         // F5 : second rappel
const FU_PAY_ALERT_DAYS = 7;           // alerte à l'équipe
const FU_PAY_GAP_DAYS = 3;             // écart minimum entre deux emails de paiement
const FU_REVIEW_REMINDER_DAYS = 10;    // F10
const FU_REVIEW_REMINDER_MAX_DAYS = 80;
const fuEuro = cents => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format((cents || 0) / 100);
const fuWho = nz => [nz.firstName, nz.lastName].filter(Boolean).join(' ');
const fuHasAccount = "EXISTS (SELECT 1 FROM family_accounts fa WHERE fa.email = lower(%) AND fa.verified_at IS NOT NULL)";

// E4 · Le nzonzi a ouvert la demande.
export function familyReadMail(env, origin, row, nz) {
  const onSite = paymentsPublic(env);
  return fuMail({
    to: [row.family_email],
    subject: `${nz.firstName} a bien reçu votre demande`,
    name: row.family_name,
    title: `${nz.firstName} a bien reçu votre demande.`,
    paragraphs: [
      `Bonne nouvelle : ${fuWho(nz)} a lu votre demande envoyée via Mon Nzonzi. ${onSite ? 'Il ou elle va vous répondre sur Mon Nzonzi : vous recevrez un email à chaque message.' : 'Il ou elle va vous répondre directement, par email ou par téléphone.'}`,
      'Pas de nouvelles d’ici quelques jours ? Nous vous écrirons pour vous proposer d’autres nzonzi.',
    ],
    button: 'Suivre ma demande', link: origin + '/famille', push: origin + '/famille',
    note: `La fiche de ${nz.firstName} : ${origin}/nzonzi/${row.slug}`,
  });
}

// F2 · Compte créé, code jamais saisi : la demande n'est pas partie. Puis ménage des comptes jamais vérifiés.
async function fuFamilyCodeReminders(env, origin, now, today, done) {
  const { results } = await env.DB.prepare('SELECT id, email, name, origin_path, created_at FROM family_accounts WHERE verified_at IS NULL AND created_at < ? AND created_at > ? ORDER BY created_at LIMIT 100')
    .bind(new Date(now - FU_FAMILY_CODE_HOURS * 3600000).toISOString(), new Date(now - FU_FAMILY_UNVERIFIED_DAYS * FU_DAY).toISOString()).all();
  for (const row of results) {
    const slug = (/^\/nzonzi\/([a-z0-9-]{1,120})$/.exec(row.origin_path || '') || [])[1];
    const profile = slug ? await env.DB.prepare('SELECT published_json FROM nzozi_profiles WHERE slug = ? AND published_json IS NOT NULL').bind(slug).first() : null;
    const nz = profile ? fuProfile(profile) : null;
    const next = nz ? '&suite=' + encodeURIComponent(row.origin_path) : '';
    const mail = fuMail({
      to: [row.email],
      subject: nz ? `Votre message à ${nz.firstName} n’est pas encore parti` : 'Votre compte Mon Nzonzi n’est pas encore activé',
      name: fuFirstName(row.name),
      title: 'il manque une petite étape.',
      paragraphs: [
        nz ? `Vous avez commencé à créer votre compte pour écrire à ${fuWho(nz)}, mais le code reçu par email n’a pas été saisi. Sans lui, votre demande ne peut pas partir.` : 'Vous avez commencé à créer votre compte famille, mais le code reçu par email n’a pas été saisi.',
        'Demandez un nouveau code en un clic : il arrive tout de suite par email.' + (nz ? ` Vous serez ensuite ramené(e) sur la fiche de ${nz.firstName}.` : ''),
      ],
      button: 'Recevoir un nouveau code', link: `${origin}/famille/code?email=${encodeURIComponent(row.email)}${next}`,
      note: `Sans action de votre part, ce compte inachevé sera supprimé au bout de ${FU_FAMILY_UNVERIFIED_DAYS} jours. Si vous n’êtes pas à l’origine de cette inscription, ignorez cet email.`,
    });
    if (await fuSend(env, 'family-code', row.id, now, mail)) done.familyCode++;
  }
  const old = new Date(now - FU_FAMILY_UNVERIFIED_DAYS * FU_DAY).toISOString();
  await env.DB.prepare('DELETE FROM family_codes WHERE account_id IN (SELECT id FROM family_accounts WHERE verified_at IS NULL AND created_at < ?)').bind(old).run();
  const removed = await env.DB.prepare('DELETE FROM family_accounts WHERE verified_at IS NULL AND created_at < ?').bind(old).run();
  done.familyRemoved += Number(removed?.meta?.changes ?? removed?.changes ?? 0);
  // Langue des emails (table mail_languages) : gardée seulement pour une adresse qui a un compte, un profil ou une demande.
  await env.DB.prepare(`DELETE FROM mail_languages WHERE email NOT IN (SELECT lower(email) FROM family_accounts) AND email NOT IN (SELECT lower(email) FROM nzonzi_accounts)
    AND email NOT IN (SELECT lower(family_email) FROM contact_requests)
    AND email NOT IN (SELECT lower(json_extract(profile_json, '$.contactEmail')) FROM nzozi_profiles WHERE json_extract(profile_json, '$.contactEmail') IS NOT NULL)
    AND email NOT IN (SELECT lower(json_extract(published_json, '$.contactEmail')) FROM nzozi_profiles WHERE json_extract(published_json, '$.contactEmail') IS NOT NULL)`).bind().run();
}

// F4 · Demande sans réponse du nzonzi après 4 jours : on rassure la famille et on propose 3 nzonzi de la même région.
// Paiements ouverts : les échanges passent par le site, on sait si le nzonzi a répondu (message, acceptation).
// Sinon, seule la confirmation de lecture compte (le nzonzi répond alors par email ou téléphone).
async function fuFamilyNoAnswer(env, origin, now, today, done) {
  const onSite = paymentsPublic(env);
  const { results } = await env.DB.prepare(`SELECT c.reference, c.profile_slug, c.family_name, c.family_email, c.ceremony_type, c.ceremony_city, c.created_at, p.published_json, p.profile_json
    FROM contact_requests c JOIN nzozi_profiles p ON p.slug = c.profile_slug
    WHERE c.status = 'sent' ${onSite ? '' : 'AND c.read_at IS NULL'} AND c.created_at < ? AND c.created_at > ? AND p.published_json IS NOT NULL
      AND (c.ceremony_date = '' OR c.ceremony_date >= ?)
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.reference = c.reference)
      AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.reference = c.reference AND m.sender = 'nzonzi')
      AND NOT EXISTS (SELECT 1 FROM followup_mails f WHERE f.kind = 'family-noanswer' AND f.ref = c.reference)
      AND ${fuHasAccount.replace('%', 'c.family_email')}
    ORDER BY c.created_at LIMIT 100`).bind(new Date(now - FU_FAMILY_NOANSWER_HOURS * 3600000).toISOString(), new Date(now - FU_FAMILY_NOANSWER_MAX_DAYS * FU_DAY).toISOString(), today).all();
  const sentTo = new Set();
  for (const row of results) {
    // Un seul email de ce type par famille et par jour.
    if (sentTo.has(row.family_email.toLowerCase())) continue;
    const nz = fuProfile(row);
    const others = await fuNearby(env, origin, nz.region, row.profile_slug);
    const mail = fuMail({
      to: [row.family_email],
      subject: `Votre demande à ${nz.firstName} : on s’en occupe`,
      name: row.family_name,
      title: `${nz.firstName} n’a pas encore répondu.`,
      paragraphs: [
        `Vous avez écrit à ${fuWho(nz)} il y a ${fuAgo((now - Date.parse(row.created_at)) / 3600000)} et vous n’avez pas encore de réponse. Nous l’avons relancé(e) de notre côté.`,
        others.length ? `Pour ne pas perdre de temps, vous pouvez aussi écrire à un autre nzonzi. Voici ${others.length > 1 ? 'ceux qui accompagnent' : 'un nzonzi qui accompagne'} les familles dans la même région :` : 'Pour ne pas perdre de temps, vous pouvez aussi écrire à un autre nzonzi de l’annuaire.',
      ],
      items: others,
      after: onSite ? [] : [`Si ${nz.firstName} vous a déjà répondu par email ou par téléphone, ignorez simplement ce message.`],
      button: others.length ? 'Voir tous les nzonzi' : 'Voir les nzonzi', link: origin + '/#nzonzi',
      note: 'Une question ? Répondez à cet email, nous sommes là pour vous aider.',
    });
    if (await fuSend(env, 'family-noanswer', row.reference, now, mail)) { done.familyNoAnswer++; sentTo.add(row.family_email.toLowerCase()); }
  }
}
// Jusqu'à 3 nzonzi en ligne dans la même région (sans celui de la demande).
async function fuNearby(env, origin, region, exclude) {
  if (!region) return [];
  const { results } = await env.DB.prepare('SELECT slug, published_json FROM nzozi_profiles WHERE published_json IS NOT NULL AND slug != ? ORDER BY updated_at DESC LIMIT 200').bind(exclude || '').all();
  return results.map(r => ({ slug: r.slug, nz: fuProfile({ published_json: r.published_json }) }))
    .filter(r => r.nz.region === region && r.slug)
    .slice(0, 3)
    .map(r => ({ label: fuWho(r.nz), detail: [r.nz.city, (Array.isArray(r.nz.languages) ? r.nz.languages.join(', ') : String(r.nz.languages || '')).trim()].filter(Boolean).join(' · '), link: origin + '/nzonzi/' + r.slug }));
}

// F5 · Rappel de paiement (J-45 puis J-21) et alerte à l'équipe (J-7), pour les réservations acceptées mais non réglées.
async function fuFamilyPayReminders(env, origin, now, today, done) {
  if (!stripeMode(env)) return;
  const until = new Date(Date.parse(today + 'T12:00:00Z') + FU_PAY_FIRST_DAYS * FU_DAY).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(`SELECT b.id, b.token, b.status, b.family_name, b.family_email, b.ceremony_date, b.ceremony_type, b.ceremony_city, b.balance_cents, b.pay_mail_at, b.livemode, b.reference, p.published_json, p.profile_json, c.family_phone
    FROM bookings b LEFT JOIN nzozi_profiles p ON p.user_id = b.user_id LEFT JOIN contact_requests c ON c.reference = b.reference
    WHERE b.livemode = ? AND (b.status = 'reserved' OR (b.status = 'accepted' AND b.deposit_cents = 0)) AND b.pay_mail_at IS NOT NULL AND b.ceremony_date > ? AND b.ceremony_date <= ?
    ORDER BY b.ceremony_date LIMIT 200`).bind(payLivemode(env), today, until).all();
  for (const row of results) {
    const days = fuDayDiff(today, row.ceremony_date);
    const nz = fuProfile(row);
    const tag = row.livemode ? '' : '[TEST] ';
    const what = FU_WHAT[row.ceremony_type] || FU_WHAT.dot;
    // Alerte à l'équipe : à 7 jours ou moins, toujours pas réglé.
    if (days <= FU_PAY_ALERT_DAYS && adminEmails(env).length) {
      const lines = [`${row.family_name} n’a pas encore réglé ${what} du ${fuFmtDay(row.ceremony_date)}${row.ceremony_city ? ' à ' + row.ceremony_city : ''} avec ${fuWho(nz)} (${fuEuro(row.balance_cents)}).`, `Sans paiement, la réservation sera annulée automatiquement le lendemain de la cérémonie. Un appel peut tout débloquer : ${[row.family_email, row.family_phone].filter(Boolean).join(' · ')}.`];
      if (await fuSend(env, 'pay-alert', row.id, now, { team: true, to: adminEmails(env), subject: `${tag}Réservation non réglée à J-${days} : ${row.family_name}`, text: ['Bonjour,', '', ...lines, '', `Admin : ${origin}/partenaire/admin#paiements`, '', 'Mon Nzonzi'].join('\n') })) done.payAlerts++;
    }
    const kind = days <= FU_PAY_SECOND_DAYS ? 'pay-21' : 'pay-45';
    const { results: sent } = await env.DB.prepare("SELECT kind, sent_at FROM followup_mails WHERE ref = ? AND kind IN ('pay-45', 'pay-21')").bind(row.id).all();
    if (sent.some(s => s.kind === kind)) continue;
    const last = Math.max(Date.parse(row.pay_mail_at) || 0, ...sent.map(s => Date.parse(s.sent_at) || 0));
    if (now - last < FU_PAY_GAP_DAYS * FU_DAY) continue;
    const second = kind === 'pay-21';
    const mail = fuMail({
      to: [row.family_email],
      subject: `${tag}Pensez à régler votre réservation avec ${nz.firstName}`,
      tag,
      name: row.family_name,
      title: `${what} approche${days <= 1 ? '' : ' : plus que ' + days + ' jours'}.`,
      paragraphs: [
        `Pour confirmer votre réservation avec ${fuWho(nz)} le ${fuFmtDay(row.ceremony_date)}, il reste à régler ${fuEuro(row.balance_cents)}.`,
        `L’argent reste bloqué chez notre partenaire de paiement Stripe et n’est versé à ${nz.firstName} qu’après la cérémonie, quand vous aurez confirmé que tout s’est bien passé.`,
        ...(second ? ['Sans paiement avant la cérémonie, la réservation sera annulée automatiquement.'] : []),
      ],
      button: `Payer ${fuEuro(row.balance_cents)}`, link: origin + '/reservation/' + row.token,
      note: 'Un souci pour payer, ou la date a changé ? Répondez à cet email, nous trouverons une solution ensemble.',
    });
    if (await fuSend(env, kind, row.id, now, mail)) done.payReminders++;
  }
}

// F10 · Rappel d'avis, 10 jours après l'invitation, avec un second lien personnel.
async function fuFamilyReviewReminders(env, origin, now, today, done) {
  const { results } = await env.DB.prepare(`SELECT r.reference, r.family_name, r.family_email, p.published_json
    FROM reviews r JOIN nzozi_profiles p ON p.slug = r.profile_slug AND p.published_json IS NOT NULL
    WHERE r.status = 'invited' AND r.reminder_token_hash IS NULL AND r.invited_at < ? AND r.invited_at > ?
      AND ${fuHasAccount.replace('%', 'r.family_email')}
    ORDER BY r.invited_at LIMIT 100`).bind(new Date(now - FU_REVIEW_REMINDER_DAYS * FU_DAY).toISOString(), new Date(now - FU_REVIEW_REMINDER_MAX_DAYS * FU_DAY).toISOString()).all();
  for (const row of results) {
    if (!await fuClaim(env, 'review-reminder', row.reference, now)) continue;
    const token = newToken();
    await env.DB.prepare('UPDATE reviews SET reminder_token_hash = ? WHERE reference = ?').bind(await sha256(token), row.reference).run();
    const nz = fuProfile(row);
    const mail = fuMail({
      to: [row.family_email],
      subject: `Un mot sur ${nz.firstName} ? Il ne vous faudra qu’une minute`,
      name: row.family_name,
      title: `comment s’est passée votre cérémonie avec ${nz.firstName} ?`,
      paragraphs: [
        `Il y a quelques jours, nous vous demandions votre avis sur ${fuWho(nz)}. Votre note et quelques mots aident d’autres familles de la diaspora à choisir leur nzonzi en confiance.`,
      ],
      button: 'Donner mon avis', link: origin + '/avis/' + token,
      note: `Si la cérémonie n’a pas eu lieu avec ${nz.firstName}, ignorez simplement ce message. C’est notre seul rappel.`,
    });
    if (await sendMail(env, mail)) done.reviewReminders++;
    else {
      await env.DB.prepare('UPDATE reviews SET reminder_token_hash = NULL WHERE reference = ?').bind(row.reference).run();
      await fuRelease(env, 'review-reminder', row.reference);
    }
  }
}

// Tâche quotidienne des familles (worker/index.js, scheduled).
export async function familyFollowupCron(env, origin = SITE_ORIGIN, now = Date.now()) {
  const done = { familyCode: 0, familyRemoved: 0, familyNoAnswer: 0, payReminders: 0, payAlerts: 0, reviewReminders: 0 };
  if (!env?.DB || !mailEnabled(env)) return done;
  const today = fuParisDay(now);
  for (const step of [fuFamilyCodeReminders, fuFamilyNoAnswer, fuFamilyPayReminders, fuFamilyReviewReminders]) {
    try { await step(env, origin, now, today, done); } catch (error) { console.error('Suivi familles', step.name, error?.message); }
  }
  return done;
}
