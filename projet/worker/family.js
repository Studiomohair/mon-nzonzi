import { appEnabled } from './mobile.js';
import { CEREMONY_TYPES, PAYMENT_RULES, appPanel, catalogHeaders, ceremonyDates, escapeHtml, formatDate, icon, layout, mailButton, mailColors, mailEnabled, paymentsPublic, plannerGift, rememberLanguage, sendMail } from './catalog.js';
import { forgetAccountPush, forgetDevicePush } from './push.js';
import { chosenLanguage } from './i18n.js';
import { familyPlans, findPlan, forgetPreparation, mainPlan, prepAction, prepCard, prepMain, prepUrl, rdvAction, rdvMain } from './preparation.js';

// ——— Compte famille (29/11/2026) ———
// Une famille crée son compte (email + mot de passe) pour envoyer une demande à un nzonzi.
// - Le compte est ouvert tout de suite, sans code (02/01/2027 : le code arrêtait trop de monde). Un code à 6 chiffres par email
//   reste demandé quand l'adresse a déjà des demandes ou des réservations (personne ne peut ainsi lire celles d'un autre),
//   pour un mot de passe oublié et pour un changement d'adresse. verified_at : compte actif.
// - Mot de passe haché (PBKDF2-SHA256, sel aléatoire), jamais stocké en clair. 5 essais ratés : connexion bloquée 15 minutes.
// - Session : cookie mnz_famille (HttpOnly, Secure, SameSite=Lax, 30 jours), seule son empreinte est en base.
// - « Mon espace famille » (/famille) : demandes envoyées avec cet email (même avant la création du compte),
//   réservation et paiement, messages, informations, suppression du compte.
// Les liens personnels déjà envoyés par email (/reservation/…, /echange/…, /avis/…) continuent de fonctionner.
// Indépendant de Cloudflare Access (réservé à l'espace nzonzi) : /famille ne doit pas être protégé par Access.
const FAMILY_COOKIE = 'mnz_famille';
const FAMILY_SESSION_DAYS = 30;
const FAMILY_PBKDF2 = 100000;          // maximum accepté par Cloudflare Workers
const FAMILY_MAX_FAILED = 5;           // essais de mot de passe avant blocage
const FAMILY_LOCK_MINUTES = 15;
const FAMILY_CODE_MINUTES = 15;        // validité d'un code
const FAMILY_CODE_ATTEMPTS = 5;        // essais par code
const FAMILY_CODE_GAP_S = 60;          // au plus un nouveau code par minute
const FAMILY_CODES_PER_DAY = 6;        // et 6 par jour et par compte
const FAMILY_CODES_PER_IP_HOUR = 10;
const SIGNUPS_PER_IP_HOUR = 20;         // comptes ouverts sans code, par connexion internet
const FAMILY_PASSWORD_MIN = 8;
const FAMILY_DAY_MS = 24 * 3600 * 1000;
// Fonction (et non constante) : catalog.js et family.js s'importent mutuellement.
const familyHeaders = () => ({ ...catalogHeaders, 'X-Robots-Tag': 'noindex, nofollow' });
export const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Pages où l'on revient après la connexion (aucune adresse extérieure).
const nextPattern = /^\/(?:nzonzi\/[a-z0-9-]{1,120}|famille(?:\/profil|\/preparation(?:\/rendez-vous)?(?:\?demande=[A-Za-z0-9-]{1,60}&ceremonie=(?:fiancailles|dot))?)?|reservation\/[A-Za-z0-9_-]{20,60}|echange\/[A-Za-z0-9_-]{20,60})$/;

export const familyChanges = result => Number(result?.meta?.changes ?? result?.changes ?? 0);
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')), c => c.charCodeAt(0));
export async function familySha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
export function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export async function hashPassword(password, salt = crypto.getRandomValues(new Uint8Array(16)), iterations = FAMILY_PBKDF2) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
  return `pbkdf2-sha256$${iterations}$${b64u(salt)}$${b64u(bits)}`;
}
export async function checkPassword(password, stored) {
  const [scheme, iterations, salt] = String(stored || '').split('$');
  if (scheme !== 'pbkdf2-sha256' || !salt) { await hashPassword(password); return false; }
  return sameText(await hashPassword(password, unb64u(salt), Number(iterations)), stored);
}
export const randomToken = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
const randomCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
const safeNext = value => nextPattern.test(value || '') ? value : '';
const nextUrl = next => next ? (next.startsWith('/nzonzi/') ? next + '?compte=1#contact' : next) : '/famille';
const withNext = (path, next) => next ? path + (path.includes('?') ? '&' : '?') + 'suite=' + encodeURIComponent(next) : path;
export const familyLoginPath = next => withNext('/famille/inscription', safeNext(next));

function readCookie(request) {
  const match = (request.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + FAMILY_COOKIE + '=([A-Za-z0-9_-]{20,80})'));
  return match ? match[1] : '';
}
// Famille connectée (compte vérifié, session valide), ou null.
export async function familySession(request, env) {
  const token = readCookie(request);
  if (!token || !env?.DB) return null;
  try {
    return await env.DB.prepare('SELECT a.id, a.email, a.name, a.phone, a.created_at FROM family_sessions s JOIN family_accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ? AND a.verified_at IS NOT NULL')
      .bind(await familySha256(token), new Date().toISOString()).first();
  } catch { return null; }
}
async function openSession(env, accountId) {
  const token = randomToken();
  const now = new Date();
  await env.DB.prepare('DELETE FROM family_sessions WHERE expires_at < ?').bind(now.toISOString()).run();
  await env.DB.prepare('INSERT INTO family_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await familySha256(token), accountId, now.toISOString(), new Date(now.getTime() + FAMILY_SESSION_DAYS * FAMILY_DAY_MS).toISOString()).run();
  return `${FAMILY_COOKIE}=${token}; Path=/; Max-Age=${FAMILY_SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;
}
const clearCookie = `${FAMILY_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
const redirect = (location, cookie) => new Response(null, { status: 303, headers: { ...familyHeaders(), Location: location, ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
const familyResponse = (html, status = 200, cookie) => new Response(html, { status, headers: { ...familyHeaders(), 'Content-Type': 'text/html; charset=utf-8', ...(cookie ? { 'Set-Cookie': cookie } : {}) } });

// ——— Codes envoyés par email ———
// Les codes de l'espace nzonzi (worker/nzonzi-account.js) passent par les mêmes fonctions, avec leur propre table.
const FAMILY_CODES = { table: 'family_codes', ip: 'famille', purposes: { verify: 'pour confirmer votre adresse email et activer votre compte famille', reset: 'pour choisir un nouveau mot de passe', email: 'pour confirmer votre nouvelle adresse email' } };
export async function sendCode(env, request, account, kind, bind = '', space = FAMILY_CODES) {
  const table = space.table;
  const now = new Date();
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const ipHash = await familySha256(space.ip + '|' + ip + '|' + now.toISOString().slice(0, 10));
  const last = await env.DB.prepare(`SELECT created_at FROM ${table} WHERE account_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 1`).bind(account.id, kind).first();
  if (last && now - new Date(last.created_at) < FAMILY_CODE_GAP_S * 1000) return 'recent';
  const day = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE account_id = ? AND kind = ? AND created_at > ?`).bind(account.id, kind, new Date(now - FAMILY_DAY_MS).toISOString()).first();
  const hour = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ip_hash = ? AND kind != 'signup' AND created_at > ?`).bind(ipHash, new Date(now - 3600 * 1000).toISOString()).first();
  if (Number(day?.count || 0) >= FAMILY_CODES_PER_DAY || Number(hour?.count || 0) >= FAMILY_CODES_PER_IP_HOUR) return 'limit';
  const code = randomCode();
  await env.DB.prepare(`DELETE FROM ${table} WHERE expires_at < ?`).bind(new Date(now - FAMILY_DAY_MS).toISOString()).run();
  await env.DB.prepare(`UPDATE ${table} SET used_at = ? WHERE account_id = ? AND kind = ? AND used_at IS NULL`).bind(now.toISOString(), account.id, kind).run();
  await env.DB.prepare(`INSERT INTO ${table} (account_id, kind, code_hash, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(account.id, kind, await familySha256(familyCodeKey(account.id, code, bind)), ipHash, now.toISOString(), new Date(now.getTime() + FAMILY_CODE_MINUTES * 60000).toISOString()).run();
  const purpose = space.purposes[kind];
  const sent = await sendMail(env, {
    to: [account.email], lang: chosenLanguage(request),
    subject: `${code} est votre code Mon Nzonzi`,
    html: `<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">Bonjour${account.name ? ' ' + escapeHtml(account.name) : ''}, <strong>voici votre code.</strong></h1>
<p style="margin:0 0 14px">Saisissez ce code sur Mon Nzonzi ${purpose} :</p>
<p style="margin:0 0 18px;font-size:34px;letter-spacing:8px;font-weight:bold;color:${mailColors.bordeaux}">${code}</p>
<p style="margin:0;color:${mailColors.olive};font-size:13px">Ce code est valable ${FAMILY_CODE_MINUTES} minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez cet email : personne ne peut utiliser votre compte sans ce code.</p>`,
    text: `Bonjour${account.name ? ' ' + account.name : ''},\n\nVotre code Mon Nzonzi ${purpose} : ${code}\n\nIl est valable ${FAMILY_CODE_MINUTES} minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez cet email.\n\nL’équipe Mon Nzonzi`,
  });
  return sent ? 'sent' : 'failed';
}
// ——— Inscription sans code ———
// Compte les ouvertures de compte par connexion internet (kind = 'signup' dans la table des codes, sans code utilisable).
// false : trop d'inscriptions depuis cette connexion en une heure.
export async function signupAllowed(env, request, accountId, space = FAMILY_CODES) {
  const now = new Date();
  const ipHash = await familySha256(space.ip + '|' + (request.headers.get('CF-Connecting-IP') || '') + '|' + now.toISOString().slice(0, 10));
  const hour = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${space.table} WHERE ip_hash = ? AND kind = 'signup' AND created_at > ?`).bind(ipHash, new Date(now - 3600 * 1000).toISOString()).first();
  if (Number(hour?.count || 0) >= SIGNUPS_PER_IP_HOUR) return false;
  await env.DB.prepare(`INSERT INTO ${space.table} (account_id, kind, code_hash, ip_hash, created_at, expires_at, used_at) VALUES (?, 'signup', '', ?, ?, ?, ?)`).bind(accountId, ipHash, now.toISOString(), now.toISOString(), now.toISOString()).run();
  return true;
}
export const ACCOUNT_EXISTS_TEXT = 'Vous avez déjà un compte avec cette adresse. Connectez-vous avec votre mot de passe, ou choisissez-en un nouveau avec « Mot de passe oublié ».';
export const NO_CODE_TEXT = 'Plus besoin de code : connectez-vous avec votre email et votre mot de passe.';
export const SIGNUP_LIMIT_TEXT = 'Trop d’inscriptions depuis cette connexion internet. Réessayez dans une heure, ou écrivez-nous à contact@mon-nzonzi.fr.';
// Fautes de frappe courantes dans l'adresse (le code ne les arrête plus) : adresse corrigée à proposer, ou ''.
const MAIL_TYPOS = { 'gmail.con': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmail.fr': 'gmail.com', 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmaill.com': 'gmail.com', 'hotmial.com': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hormail.com': 'hotmail.com', 'outlook.con': 'outlook.com', 'outlok.com': 'outlook.com', 'yahoo.con': 'yahoo.com', 'yaho.fr': 'yahoo.fr', 'yaho.com': 'yahoo.com', 'icloud.con': 'icloud.com', 'iclou.com': 'icloud.com', 'orange.com.fr': 'orange.fr', 'ornage.fr': 'orange.fr' };
export function emailProblem(email) {
  if (!emailPattern.test(email)) return 'Vérifiez votre adresse email.';
  const at = email.lastIndexOf('@'), fixed = MAIL_TYPOS[email.slice(at + 1)];
  return fixed ? `Vérifiez votre adresse email : vouliez-vous écrire ${email.slice(0, at + 1)}${fixed} ?` : '';
}
// L'adresse a-t-elle déjà des demandes, réservations ou avis ? Le compte les montrerait : il faut alors prouver, par un code,
// que l'adresse est bien la sienne.
async function familyHasHistory(env, email) {
  for (const table of ['contact_requests', 'bookings', 'reviews']) {
    if (await env.DB.prepare(`SELECT 1 AS found FROM ${table} WHERE lower(family_email) = ? LIMIT 1`).bind(email).first()) return true;
  }
  return false;
}
// Mot de passe d'un compte actif ou non : 'ok', 'wrong' ou 'locked' (5 essais ratés = 15 minutes de blocage).
async function familyPasswordCheck(env, row, password) {
  const now = new Date();
  if (row.locked_until && new Date(row.locked_until) > now) return 'locked';
  if (!await checkPassword(password, row.password_hash)) {
    const failed = Number(row.failed_logins || 0) + 1;
    if (failed >= FAMILY_MAX_FAILED) await env.DB.prepare('UPDATE family_accounts SET failed_logins = 0, locked_until = ? WHERE id = ?').bind(new Date(now.getTime() + FAMILY_LOCK_MINUTES * 60000).toISOString(), row.id).run();
    else await env.DB.prepare('UPDATE family_accounts SET failed_logins = ? WHERE id = ?').bind(failed, row.id).run();
    return 'wrong';
  }
  await env.DB.prepare('UPDATE family_accounts SET failed_logins = 0, locked_until = NULL WHERE id = ?').bind(row.id).run();
  return 'ok';
}
// Compte rendu actif (inscription, première connexion d'un ancien compte resté au code, ou code saisi) : bienvenue et session.
async function activateFamily(env, request, row, next) {
  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE family_accounts SET verified_at = ?, failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?').bind(now, now, row.id).run();
  await rememberLanguage(env, request, row.email);
  // F1 · Bienvenue. Famille venue d'une fiche : la bienvenue accompagne la confirmation de sa demande (pas deux emails d'affilée).
  if (!next.startsWith('/nzonzi/')) await sendMail(env, familyWelcomeMail(env, new URL(request.url).origin, row));
  return redirect(next ? nextUrl(next) : '/famille?ok=bienvenue', await openSession(env, row.id));
}

// F1 · Bienvenue, à l'ouverture du compte (stratégie de suivi des familles, voir worker/followup.js).
export function familyWelcomeMail(env, origin, account) {
  const first = String(account.name || '').trim().split(/\s+/)[0] || '';
  const paragraphs = [
    'Depuis votre espace, vous suivez vos demandes, échangez avec votre nzonzi et retrouvez vos réservations.',
    paymentsPublic(env)
      ? 'Comment ça se passe : vous écrivez au nzonzi de votre choix, il ou elle vous répond sur Mon Nzonzi, puis vous convenez ensemble de la date et du prix. Vous réglez sur le site, et l’argent n’est versé au nzonzi qu’après la cérémonie, quand vous avez confirmé que tout s’est bien passé.'
      : 'Comment ça se passe : vous écrivez au nzonzi de votre choix, il ou elle vous répond, puis vous convenez ensemble de la date et du prix.',
    'Pour bien préparer la suite, nos articles sur la dot, les fiançailles et le rôle du nzonzi répondent aux questions que se posent beaucoup de familles.',
  ];
  const note = 'Une question ? Répondez simplement à cet email, nous vous aidons avec plaisir.';
  return {
    to: [account.email],
    subject: `Bienvenue sur Mon Nzonzi${first ? ', ' + first : ''}`,
    html: `<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">Bonjour${first ? ' ' + escapeHtml(first) : ''}, <strong>votre compte famille est prêt.</strong></h1>
${paragraphs.map(p => `<p style="margin:0 0 14px">${escapeHtml(p)}</p>`).join('\n')}
<p style="margin:8px 0 18px">${mailButton('Trouver mon nzonzi', origin + '/#nzonzi')} ${mailButton('Lire le blog', origin + '/blog', true)}</p>
<p style="margin:0 0 14px;color:${mailColors.olive};font-size:13px">${note}</p><p style="margin:0">Chaleureusement,<br>L’équipe Mon Nzonzi</p>`,
    text: [`Bonjour${first ? ' ' + first : ''},`, '', 'Votre compte famille est prêt.', '', ...paragraphs.flatMap(p => [p, '']), `Trouver mon nzonzi : ${origin}/#nzonzi`, `Le blog : ${origin}/blog`, '', note, '', 'Chaleureusement,', 'L’équipe Mon Nzonzi'].join('\n'),
  };
}
// Empreinte d'un code. bind : valeur liée au code (la nouvelle adresse pour un changement d'email).
const familyCodeKey = (accountId, code, bind = '') => accountId + '|' + (bind ? bind + '|' : '') + code;
// Vérifie un code : true si correct (il est alors consommé).
export async function useCode(env, accountId, kind, code, bind = '', table = FAMILY_CODES.table) {
  if (!/^\d{6}$/.test(code)) return false;
  const now = new Date().toISOString();
  const row = await env.DB.prepare(`SELECT id, code_hash, attempts FROM ${table} WHERE account_id = ? AND kind = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1`).bind(accountId, kind, now).first();
  if (!row || row.attempts >= FAMILY_CODE_ATTEMPTS) return false;
  if (!sameText(await familySha256(familyCodeKey(accountId, code, bind)), row.code_hash)) {
    await env.DB.prepare(`UPDATE ${table} SET attempts = attempts + 1 WHERE id = ?`).bind(row.id).run();
    return false;
  }
  return familyChanges(await env.DB.prepare(`UPDATE ${table} SET used_at = ? WHERE id = ? AND used_at IS NULL`).bind(now, row.id).run()) > 0;
}

// ——— Pages ———
const familyCss = `<style>
.famille:not(.famille-space) .shell{max-width:620px}
.famille-box{padding:clamp(20px,3vw,32px);margin-top:18px;display:grid;gap:14px}
.famille-box form{display:grid;gap:14px}
.famille-box .btn{justify-self:start}
.famille .links{margin-top:16px;display:flex;flex-wrap:wrap;gap:8px 18px;font-size:15px}
.famille .links a,.famille .check a{color:var(--bordeaux)}
.famille .code-input{font-size:26px;letter-spacing:8px;max-width:220px}
.famille-list{display:grid;gap:14px;margin-top:14px}
.famille-item{padding:18px 20px;display:grid;gap:8px}
.famille-item h3{font-size:21px;margin:0}
.famille-item .state{font-weight:500}
.famille-item .state.todo{color:var(--bordeaux)}
.famille-item .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:4px}
.famille details{margin-top:6px}.famille summary{cursor:pointer;color:var(--bordeaux)}
.famille a.btn{color:#fff}.famille a.btn.secondary{color:var(--ink)}.famille a.btn.secondary:hover{color:var(--paper)}
.famille .danger{border-color:var(--bordeaux);color:var(--bordeaux)}
.famille .danger:hover{background:var(--bordeaux);color:#fff}
.famille-space>.shell>.feedback{margin:0 0 22px}
.famille-space .famille-box{margin-top:0}
.famille-space .famille-box h2{font-size:22px;margin:0}
.famille-space .famille-box form{padding:0}
.famille-space .famille-box .feedback{margin-top:0}
.famille-stack{display:grid;gap:18px;align-content:start}
.famille-section{margin-top:44px}
.famille-section>h2{font-size:clamp(26px,3vw,34px);font-weight:500;margin:0 0 6px}
.famille-space .dash-profile form{padding:0}
.famille-space .dash-profile .btn{justify-self:start}
.famille-space .dash-profile a.btn,.famille-space .dash-profile .btn{color:var(--brun)}
.famille-space .famille-item .actions{align-items:center}
</style>`;
function familyPage(title, body) {
  return layout(title, `<main class="legal famille" id="main"><div class="shell">${body}</div></main>${familyCss}`);
}
const feedback = (text, error = false) => text ? `<div class="feedback${error ? ' error' : ''}" role="${error ? 'alert' : 'status'}">${escapeHtml(text)}</div>` : '';
const nextField = next => next ? `<input type="hidden" name="suite" value="${escapeHtml(next)}">` : '';
const whyAccount = next => next?.startsWith('/nzonzi/') ? '<p>Un compte famille gratuit est demandé pour envoyer une demande à un nzonzi. Vous y retrouvez ensuite vos demandes, vos messages et votre réservation. Votre message est gardé dans ce navigateur pendant ce temps.</p>' : '';

function signupPage(state = {}) {
  const v = state.values || {};
  return familyPage('Créer mon compte famille', `<p class="kicker">Espace famille</p><h1>Créer mon compte</h1>${whyAccount(state.next)}
  <section class="panel famille-box">${feedback(state.error, true)}
  <form method="post" action="/famille/inscription">${nextField(state.next)}
    <label class="field">Votre nom<input name="nom" maxlength="100" autocomplete="name" required value="${escapeHtml(v.name || '')}" placeholder="Ex. Famille Mbemba"></label>
    <label class="field">Votre email<input name="email" type="email" maxlength="200" autocomplete="email" required value="${escapeHtml(v.email || '')}"></label>
    <label class="field"><span>Téléphone <span class="optional">(facultatif)</span></span><input name="telephone" type="tel" maxlength="40" autocomplete="tel" value="${escapeHtml(v.phone || '')}"></label>
    <label class="field"><span>Mot de passe <span class="optional">(${FAMILY_PASSWORD_MIN} caractères minimum)</span></span><input name="mot_de_passe" type="password" minlength="${FAMILY_PASSWORD_MIN}" maxlength="200" autocomplete="new-password" required></label>
    <label class="check"><input type="checkbox" name="accord" value="oui" required${v.consent ? ' checked' : ''}><span>J’accepte les <a href="/cgu" target="_blank">conditions d’utilisation</a> et la <a href="/confidentialite" target="_blank">politique de confidentialité</a>.</span></label>
    <button class="btn" type="submit">Créer mon compte ${icon('arrow')}</button>
    <p class="note">Vérifiez bien votre adresse email : c’est là que nous vous écrirons.</p>
  </form></section>
  <p class="links"><a href="${escapeHtml(withNext('/famille/connexion', state.next))}">J’ai déjà un compte</a></p>`);
}
function loginPage(state = {}) {
  return familyPage('Connexion à mon espace famille', `<p class="kicker">Espace famille</p><h1>Me connecter</h1>${whyAccount(state.next)}
  <section class="panel famille-box">${feedback(state.notice)}${feedback(state.error, true)}
  <form method="post" action="/famille/connexion">${nextField(state.next)}
    <label class="field">Votre email<input name="email" type="email" maxlength="200" autocomplete="email" required value="${escapeHtml(state.email || '')}"></label>
    <label class="field">Mot de passe<input name="mot_de_passe" type="password" maxlength="200" autocomplete="current-password" required></label>
    <button class="btn" type="submit">Me connecter ${icon('arrow')}</button>
  </form></section>
  <p class="links"><a href="${escapeHtml(withNext('/famille/inscription', state.next))}">Créer mon compte</a><a href="${escapeHtml(withNext('/famille/mot-de-passe-oublie', state.next))}">Mot de passe oublié ?</a></p>
  <p class="note">Vous êtes nzonzi ? Votre espace est ici : <a class="link" href="/partenaire">espace nzonzi</a>.</p>`);
}
function codePage(state = {}) {
  return familyPage('Confirmer mon adresse email', `<p class="kicker">Espace famille</p><h1>Confirmer mon adresse</h1>
  <section class="panel famille-box">${feedback(state.notice || `Nous avons envoyé un code à 6 chiffres à ${state.email}. Il est valable ${FAMILY_CODE_MINUTES} minutes. Pensez à regarder dans les indésirables.`)}${feedback(state.error, true)}
  <form method="post" action="/famille/code">${nextField(state.next)}<input type="hidden" name="email" value="${escapeHtml(state.email || '')}">
    <label class="field">Code reçu par email<input class="code-input" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
    <button class="btn" type="submit">Confirmer ${icon('arrow')}</button>
  </form>
  <form method="post" action="/famille/code">${nextField(state.next)}<input type="hidden" name="email" value="${escapeHtml(state.email || '')}"><input type="hidden" name="action" value="renvoyer">
    <button class="btn secondary" type="submit">Renvoyer un code</button>
  </form></section>
  <p class="links"><a href="${escapeHtml(withNext('/famille/inscription', state.next))}">Changer d’adresse email</a></p>`);
}
function forgotPage(state = {}) {
  return familyPage('Mot de passe oublié', `<p class="kicker">Espace famille</p><h1>Mot de passe oublié</h1>
  <section class="panel famille-box">${feedback(state.error, true)}
  <p>Indiquez l’email de votre compte : nous vous envoyons un code pour choisir un nouveau mot de passe.</p>
  <form method="post" action="/famille/mot-de-passe-oublie">${nextField(state.next)}
    <label class="field">Votre email<input name="email" type="email" maxlength="200" autocomplete="email" required value="${escapeHtml(state.email || '')}"></label>
    <button class="btn" type="submit">Recevoir un code ${icon('arrow')}</button>
  </form></section>
  <p class="links"><a href="${escapeHtml(withNext('/famille/connexion', state.next))}">Retour à la connexion</a></p>`);
}
function resetPage(state = {}) {
  return familyPage('Nouveau mot de passe', `<p class="kicker">Espace famille</p><h1>Nouveau mot de passe</h1>
  <section class="panel famille-box">${feedback(state.notice || `Si un compte existe avec l’adresse ${state.email}, un code à 6 chiffres vient de lui être envoyé. Il est valable ${FAMILY_CODE_MINUTES} minutes.`)}${feedback(state.error, true)}
  <form method="post" action="/famille/nouveau-mot-de-passe">${nextField(state.next)}<input type="hidden" name="email" value="${escapeHtml(state.email || '')}">
    <label class="field">Code reçu par email<input class="code-input" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
    <label class="field"><span>Nouveau mot de passe <span class="optional">(${FAMILY_PASSWORD_MIN} caractères minimum)</span></span><input name="mot_de_passe" type="password" minlength="${FAMILY_PASSWORD_MIN}" maxlength="200" autocomplete="new-password" required></label>
    <button class="btn" type="submit">Enregistrer et me connecter ${icon('arrow')}</button>
  </form></section>
  <p class="links"><a href="${escapeHtml(withNext('/famille/mot-de-passe-oublie', state.next))}">Renvoyer un code</a></p>`);
}

// ——— Mon espace famille ———
const familyBookingState = {
  accepted: ['Acceptée · payez l’acompte pour réserver', true], reserved: ['Réservée · acompte payé', false],
  paid: ['Réglée · le solde reste bloqué jusqu’après la cérémonie', false], disputed: ['Problème signalé · l’équipe Mon Nzonzi vous contacte', true],
  released: ['Terminée', false], refunded: ['Remboursée', false], cancelled: ['Annulée', false], declined: ['Le nzonzi n’est pas disponible', false],
};
const familyEuro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const familyDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? formatDate.format(new Date(value + 'T12:00:00Z')) : '';
const nzName = row => { try { const nz = JSON.parse(row.published_json || row.profile_json); return [nz.firstName, nz.lastName].filter(Boolean).join(' ') || 'Votre nzonzi'; } catch { return 'Votre nzonzi'; } };

async function familyRequests(env, email) {
  const { results: requests } = await env.DB.prepare(`SELECT c.reference, c.profile_slug, c.ceremony_city, c.ceremony_date, c.ceremony_type, c.engagement_date, c.created_at, c.read_at, c.status, p.published_json, p.profile_json, p.slug AS live_slug, t.token AS talk_token, r.status AS review_status
    FROM contact_requests c LEFT JOIN nzozi_profiles p ON p.slug = c.profile_slug LEFT JOIN conversations t ON t.reference = c.reference LEFT JOIN reviews r ON r.reference = c.reference
    WHERE lower(c.family_email) = ? AND c.status != 'pending' ORDER BY c.created_at DESC LIMIT 50`).bind(email).all();
  let bookings = [];
  try { ({ results: bookings } = await env.DB.prepare('SELECT reference, token, status, amount_cents, deposit_cents, balance_cents, ceremony_date, ceremony_type, created_at, deposit_paid_at, balance_paid_at FROM bookings WHERE lower(family_email) = ? ORDER BY created_at').bind(email).all()); } catch { bookings = []; }
  // Dernières réservations de chaque demande (deux, créées ensemble, pour fiançailles + dot), dans l'ordre des cérémonies.
  const latest = new Map();
  for (const b of bookings) {
    const list = latest.get(b.reference);
    if (!list || list[0].created_at !== b.created_at) latest.set(b.reference, [b]);
    else list.push(b);
  }
  return requests.map(r => {
    const list = (latest.get(r.reference) || []).sort((x, y) => (x.ceremony_date || '').localeCompare(y.ceremony_date || ''));
    return { ...r, booking: list[0] || null, bookings: list };
  });
}
// État d'une réservation pour la famille : [texte, à faire ?].
// Sans acompte : la famille paie tout à partir de 80 jours avant la cérémonie (PAYMENT_RULES.balanceDays).
const payOpens = b => /^\d{4}-\d{2}-\d{2}$/.test(b.ceremony_date || '') ? new Date(new Date(b.ceremony_date + 'T12:00:00Z').getTime() - PAYMENT_RULES.balanceDays * 864e5).toISOString().slice(0, 10) : '';
const noDeposit = b => !Number(b.deposit_cents);
function bookingState(b) {
  const today = new Date().toISOString().slice(0, 10);
  if (b.status === 'accepted' && noDeposit(b)) return today >= payOpens(b) ? ['Acceptée · payez pour confirmer la réservation', true] : [`Acceptée · paiement à partir du ${familyDay(payOpens(b))}`, false];
  if (b.status === 'paid' && noDeposit(b) && !(b.ceremony_date && today > b.ceremony_date)) return ['Payée · l’argent reste bloqué jusqu’après la cérémonie', false];
  if (b.status === 'paid' && b.ceremony_date && today > b.ceremony_date) return ['À confirmer : la cérémonie s’est-elle bien passée ?', true];
  return familyBookingState[b.status] || ['', false];
}
function requestItem(r) {
  const who = nzName(r);
  const list = r.bookings || (r.booking ? [r.booking] : []);
  const b = list[0];
  const pair = list.length > 1;
  let state = '';
  let todo = false;
  if (b && !pair) [state, todo] = bookingState(b);
  else if (pair) todo = list.some(x => bookingState(x)[1]);
  else if (r.status === 'failed') state = 'L’envoi a échoué. Renvoyez votre demande depuis la fiche du nzonzi.';
  else if (r.read_at) state = `Lue par ${who.split(' ')[0]} le ${formatDate.format(new Date(r.read_at))} · en attente de sa réponse`;
  else state = 'Envoyée · en attente de lecture';
  const total = list.reduce((sum, x) => sum + (x.amount_cents || 0), 0);
  const facts = [ceremonyDates(b && !pair && b.status !== 'declined' ? b : r, familyDay), r.ceremony_city, total ? (pair ? 'Forfait ' : 'Total ') + familyEuro.format(total / 100) : ''].filter(Boolean).join(' · ');
  const label = x => pair ? CEREMONY_TYPES[x.ceremony_type] + ' · ' : '';
  const bookingLink = x => {
    if (['declined', 'cancelled'].includes(x.status)) return '';
    const [, xTodo] = bookingState(x);
    return `<a class="btn${xTodo ? '' : ' secondary'}" href="/reservation/${escapeHtml(x.token)}">${escapeHtml(label(x))}${x.status === 'accepted' && !noDeposit(x) ? 'Payer l’acompte · ' + familyEuro.format(x.deposit_cents / 100) : x.status === 'accepted' && xTodo ? 'Payer · ' + familyEuro.format(x.balance_cents / 100) : 'Voir ma réservation'}</a>`;
  };
  // Fiançailles + dot : une ligne d'état par réservation.
  const states = pair ? list.map(x => { const [text, xTodo] = bookingState(x); return `<p class="state${xTodo ? ' todo' : ''}">${escapeHtml(CEREMONY_TYPES[x.ceremony_type] + ' (' + familyDay(x.ceremony_date) + ') : ' + text)}</p>`; }).join('') : `<p class="state${todo ? ' todo' : ''}">${escapeHtml(state)}</p>`;
  const actions = [
    ...list.map(bookingLink),
    r.talk_token ? `<a class="btn secondary" href="/echange/${escapeHtml(r.talk_token)}">Messages</a>` : '',
    r.live_slug ? `<a class="link" href="/nzonzi/${escapeHtml(r.live_slug)}">Voir la fiche</a>` : '',
  ].filter(Boolean).join('');
  const review = r.review_status === 'approved' ? '<p class="note">Votre avis est publié sur sa fiche. Merci !</p>' : r.review_status === 'pending' ? '<p class="note">Votre avis est en cours de vérification.</p>' : '';
  return `<article class="panel famille-item"><h3>${escapeHtml(who)}</h3>
    <p class="muted">Demande envoyée le ${formatDate.format(new Date(r.created_at))} · ${escapeHtml(facts)}</p>
    ${states}${review}
    ${actions ? `<div class="actions">${actions}</div>` : ''}</article>`;
}
// Ce qui reste à faire pour une demande (payer un acompte, confirmer une cérémonie, problème signalé).
const familyTodo = r => (r.bookings || (r.booking ? [r.booking] : [])).some(b => bookingState(b)[1]);
const familyInitials = name => {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  const kept = words.length > 1 && /^famille$/i.test(words[0]) ? words.slice(1) : words;
  return kept.slice(0, 2).map(w => w[0]).join('').toUpperCase();
};
// Onglets de l'espace famille, comme ceux de l'espace nzonzi.
function familyTabs(active, todo = 0) {
  const tab = (href, label, current) => `<a href="${href}"${current ? ' aria-current="page"' : ''}>${label}</a>`;
  const onDash = active === 'dashboard';
  const count = todo ? ` <span class="count" aria-label="${todo} à faire">${todo}</span>` : '';
  return `<nav class="space-tabs" aria-label="Espace famille">
    ${tab('/famille', 'Tableau de bord', onDash)}
    ${tab('/famille/preparation', 'Ma préparation', active === 'preparation')}
    ${tab('/famille/profil', 'Mon profil', active === 'profile')}
    ${tab(onDash ? '#demandes' : '/famille#demandes', 'Mes demandes' + count, false)}
  </nav>`;
}
function familySpacePage(title, body) {
  return layout(title, `<main class="space famille famille-space" id="main"><div class="shell">${body}</div></main>${familyCss}`);
}

// Tableau de bord : profil, demandes (et ce qui reste à faire), trouver un nzonzi, puis la liste des demandes.
// Planner organisation dot offert à cette adresse (vérifiée par un code) : son lien, ou '' (worker/planner.js, planBookingGift).
async function giftedPlanner(env, email) {
  const row = await env.DB.prepare("SELECT token FROM planners WHERE email = ? AND booking_ref != '' AND status = 'active' LIMIT 1").bind(email).first();
  return row ? '/planner/' + row.token : '';
}
// Le lien du planner une fois le nzonzi d'accord, l'offre avant.
function giftSection({ gift, planner = '' }) {
  if (!planner && !gift) return '';
  return `<section class="panel famille-box famille-gift" style="margin-top:18px" aria-labelledby="gift-title"><h2 id="gift-title">${planner ? 'Votre planner organisation dot offert' : 'Planner organisation dot offert avec votre nzonzi'}</h2>
  <p>${planner ? 'Votre nzonzi a accepté votre demande : ce planner est à vous, pour préparer les fiançailles et la dot.' : 'Dès qu’un nzonzi accepte votre demande, vous recevez gratuitement un planner pour préparer les fiançailles et la dot.'}</p>
  <div class="actions">${planner ? `<a class="btn secondary" href="${escapeHtml(planner)}">Ouvrir mon planner organisation dot</a>` : '<a class="link" href="/boutique">Voir le planner</a>'}</div></section>`;
}
function dashboardPage(account, requests, state = {}) {
  const todo = requests.filter(familyTodo).length;
  const total = requests.length;
  const talks = requests.filter(r => r.talk_token).length;
  const list = total
    ? `<div class="famille-list">${requests.map(requestItem).join('')}</div>`
    : `<section class="panel famille-box"><p>Vous n’avez pas encore envoyé de demande.</p><p><a class="btn" href="/nzonzi">Trouver un nzonzi ${icon('arrow')}</a></p></section>`;
  const firstName = String(account.name || '').trim();
  return familySpacePage('Mon espace famille', `<div class="space-head">
    <p class="kicker">Espace famille</p>
    <h1>Bonjour <strong>${escapeHtml(firstName)}</strong></h1>
    <p class="lead">Retrouvez ici vos demandes, vos réservations et vos messages avec les nzonzi.</p>
  </div>
  ${feedback(state.notice)}${feedback(state.error, true)}
  ${familyTabs('dashboard', todo)}
  ${prepCard(state.plans || [])}
  <div class="dash-grid">
    <section class="panel dash-card dash-profile" aria-labelledby="dash-profile-title">
      <p class="kicker">Mon profil</p>
      <div class="dash-who"><span class="initials" aria-hidden="true">${escapeHtml(familyInitials(account.name))}</span><div><h2 id="dash-profile-title">${escapeHtml(account.name || '')}</h2><p class="note">${escapeHtml(account.email)}${account.phone ? ' · ' + escapeHtml(account.phone) : ''}</p></div></div>
      <p class="note">Ces informations préremplissent vos demandes aux nzonzi.</p>
      <div class="actions"><a class="btn" href="/famille/profil">Modifier mon profil ${icon('arrow')}</a></div>
    </section>
    <section class="panel dash-card" aria-labelledby="dash-requests-title">
      <p class="kicker">Mes demandes</p>
      <h2 id="dash-requests-title"><span class="big">${total}</span> ${total > 1 ? 'demandes' : 'demande'}</h2>
      <p class="note">${total ? (todo ? `${todo} ${todo > 1 ? 'demandes attendent' : 'demande attend'} une action de votre part.` : 'Rien à faire pour le moment : vous êtes à jour.') : 'Envoyez une demande depuis la fiche d’un nzonzi : elle apparaîtra ici.'}${talks ? ` ${talks} ${talks > 1 ? 'échanges' : 'échange'} par messages.` : ''}</p>
      <div class="actions"><a class="link" href="#demandes">Voir mes demandes</a></div>
    </section>
    <section class="panel dash-card" aria-labelledby="dash-find-title">
      <p class="kicker">Trouver un nzonzi</p>
      <h2 id="dash-find-title">Comparer les nzonzi</h2>
      <p class="note">Langues, coutumes, ville et tarif : comparez les profils vérifiés.</p>
      <div class="actions"><a class="link" href="/nzonzi">Voir les nzonzi</a></div>
    </section>
  </div>
  ${appPanel('famille')}
  ${giftSection(state)}
  <section id="demandes" class="famille-section" aria-labelledby="demandes-title">
    <h2 id="demandes-title">Mes demandes</h2>
    <p class="muted">Quand un nzonzi accepte votre demande, vous la payez ici à partir de 80 jours avant la cérémonie (l’argent reste bloqué jusqu’après la cérémonie). Vous recevez aussi chaque étape par email.</p>
    ${list}
  </section>`);
}

// Page dédiée « Mon profil » : informations, adresse email, mot de passe, déconnexion, suppression du compte.
function familyProfilePage(account, todo, state = {}) {
  const pending = state.newEmail || '';
  const emailBlock = pending
    ? `<form method="post" action="/famille/profil#email"><input type="hidden" name="action" value="email_code"><input type="hidden" name="nouvel_email" value="${escapeHtml(pending)}">
      ${state.error ? '' : feedback(`Nous avons envoyé un code à 6 chiffres à ${pending}. Il est valable ${FAMILY_CODE_MINUTES} minutes. Pensez à regarder dans les indésirables.`)}
      <label class="field">Code reçu à ${escapeHtml(pending)}<input class="code-input" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
      <button class="btn" type="submit">Confirmer ma nouvelle adresse</button>
      <p class="note">Rien reçu ? Vérifiez l’adresse, attendez une minute, puis <a class="link" href="/famille/profil#email">recommencez</a>.</p>
    </form>`
    : `<form method="post" action="/famille/profil#email"><input type="hidden" name="action" value="email">
      <label class="field">Nouvelle adresse email<input name="nouvel_email" type="email" maxlength="200" autocomplete="email" required value="${escapeHtml(state.emailValue || '')}"></label>
      <label class="field">Votre mot de passe<input name="actuel" type="password" maxlength="200" autocomplete="current-password" required></label>
      <button class="btn secondary" type="submit">Recevoir un code</button>
      <p class="note">Nous envoyons un code à la nouvelle adresse pour la confirmer. Vos demandes et réservations suivent votre compte.</p>
    </form>`;
  const since = account.created_at ? formatDate.format(new Date(account.created_at)) : '';
  const at = section => state.section === section ? feedback(state.notice) + feedback(state.error, true) : '';
  return familySpacePage('Mon profil famille', `<div class="space-head">
    <a class="back" href="/famille">← Retour au tableau de bord</a>
    <p class="kicker">Espace famille</p>
    <h1>Mon <strong>profil</strong></h1>
    <p class="lead">Vos informations préremplissent vos demandes. Elles ne sont transmises qu’aux nzonzi que vous contactez.</p>
  </div>
  ${familyTabs('profile', todo)}
  ${state.section ? '' : feedback(state.notice) + feedback(state.error, true)}
  <div class="space-grid">
    <div class="famille-stack">
      <section class="panel famille-box" id="infos" aria-labelledby="infos-title">
        <h2 id="infos-title">Mes informations</h2>${at('infos')}
        <form method="post" action="/famille/profil#infos"><input type="hidden" name="action" value="infos">
          <label class="field">Votre nom<input name="nom" maxlength="100" autocomplete="name" required value="${escapeHtml(state.nameValue ?? account.name ?? '')}" placeholder="Ex. Famille Mbemba"></label>
          <label class="field"><span>Téléphone <span class="optional">(facultatif)</span></span><input name="telephone" type="tel" maxlength="40" autocomplete="tel" value="${escapeHtml(state.phoneValue ?? account.phone ?? '')}"></label>
          <button class="btn" type="submit">Enregistrer</button>
          <p class="note">Les demandes déjà envoyées ne changent pas.</p>
        </form>
      </section>
      <section class="panel famille-box" id="email" aria-labelledby="email-title">
        <h2 id="email-title">Adresse email</h2>${at('email')}
        <p>Adresse du compte : <strong>${escapeHtml(account.email)}</strong></p>
        ${emailBlock}
      </section>
      <section class="panel famille-box" id="mot-de-passe" aria-labelledby="password-title">
        <h2 id="password-title">Mot de passe</h2>${at('mot_de_passe')}
        <form method="post" action="/famille/profil#mot-de-passe"><input type="hidden" name="action" value="mot_de_passe">
          <label class="field">Mot de passe actuel<input name="actuel" type="password" maxlength="200" autocomplete="current-password" required></label>
          <label class="field"><span>Nouveau mot de passe <span class="optional">(${FAMILY_PASSWORD_MIN} caractères minimum)</span></span><input name="mot_de_passe" type="password" minlength="${FAMILY_PASSWORD_MIN}" maxlength="200" autocomplete="new-password" required></label>
          <button class="btn secondary" type="submit">Changer mon mot de passe</button>
          <p class="note">Vos autres appareils seront déconnectés.</p>
        </form>
      </section>
    </div>
    <aside class="famille-stack">
      <section class="panel dash-card dash-profile" aria-labelledby="account-title">
        <p class="kicker">Mon compte</p>
        <div class="dash-who"><span class="initials" aria-hidden="true">${escapeHtml(familyInitials(account.name))}</span><div><h2 id="account-title">${escapeHtml(account.name || '')}</h2><p class="note">${since ? 'Compte créé le ' + escapeHtml(since) : ''}</p></div></div>
        <form method="post" action="/famille/deconnexion" class="actions"><button class="btn" type="submit">Me déconnecter</button></form>
      </section>
      <section class="panel famille-box" id="supprimer" aria-labelledby="delete-title">
        <h2 id="delete-title">Supprimer mon compte</h2>${at('supprimer')}
        <details${state.section === 'supprimer' ? ' open' : ''}><summary>Je veux supprimer mon compte</summary>
        <form method="post" action="/famille/profil#supprimer"><input type="hidden" name="action" value="supprimer">
          <p class="note">Votre compte et vos informations sont supprimés tout de suite. Les demandes déjà envoyées restent chez le nzonzi concerné et sont effacées 12 mois après leur envoi (voir la <a class="link" href="/confidentialite">politique de confidentialité</a>). Les liens reçus par email (réservation, messages) restent valables.</p>
          <label class="field">Votre mot de passe<input name="actuel" type="password" maxlength="200" autocomplete="current-password" required></label>
          <button class="btn secondary danger" type="submit">Supprimer définitivement mon compte</button>
        </form></details>
      </section>
    </aside>
  </div>`);
}

// Messages : une ligne par échange avec un nzonzi (onglet « Messages » du téléphone, worker/mobile.js).
async function familyTalks(env, requests) {
  const talks = [];
  for (const r of requests.filter(r => r.talk_token)) {
    const last = await env.DB.prepare('SELECT sender, body, created_at FROM messages WHERE reference = ? ORDER BY created_at DESC LIMIT 1').bind(r.reference).first().catch(() => null);
    talks.push({ name: nzName(r), token: r.talk_token, mine: !last || last.sender === 'family', text: last?.body || 'Demande envoyée', at: last?.created_at || r.created_at });
  }
  return talks.sort((a, b) => b.at.localeCompare(a.at));
}
function familyMessagesPage(talks, todo) {
  const shortDate = at => new Date(at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });
  return familySpacePage('Mes messages', `<div class="space-head">
    <p class="kicker">Espace famille</p>
    <h1>Mes <strong>messages</strong></h1>
    <p class="lead">Vos échanges avec les nzonzi que vous avez contactés.</p>
  </div>
  ${familyTabs('messages', todo)}
  ${talks.length
    ? `<ul class="talk-list">${talks.map(t => `<li><a href="/echange/${escapeHtml(t.token)}"><span class="initials" aria-hidden="true">${escapeHtml(familyInitials(t.name))}</span><strong>${escapeHtml(t.name)}</strong><time datetime="${escapeHtml(t.at)}">${escapeHtml(shortDate(t.at))}</time><span class="last">${t.mine ? '<span>Vous :</span> ' : ''}<span>${escapeHtml(t.text)}</span></span></a></li>`).join('')}</ul>`
    : `<section class="panel famille-box"><p>Aucun message pour le moment. Vos échanges apparaissent ici dès que vous contactez un nzonzi.</p><p><a class="btn" href="/nzonzi">Trouver un nzonzi ${icon('arrow')}</a></p></section>`}`);
}

// ——— Routes /famille… ———
export async function familyRoute(request, env, pathname, ctx) {
  const url = new URL(request.url);
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  if (!isRead && request.method !== 'POST') return new Response(null, { status: 405, headers: familyHeaders() });
  const routes = ['/famille', '/famille/profil', '/famille/messages', '/famille/preparation', '/famille/preparation/rendez-vous', '/famille/inscription', '/famille/connexion', '/famille/code', '/famille/mot-de-passe-oublie', '/famille/nouveau-mot-de-passe', '/famille/deconnexion'];
  const path = pathname.length > 8 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (!routes.includes(path)) return familyResponse(familyPage('Page introuvable', '<h1>Page introuvable</h1><p><a class="link" href="/famille">Mon espace famille</a></p>'), 404);
  if (!env.DB || !mailEnabled(env)) return familyResponse(familyPage('Espace famille', '<h1>Espace famille</h1><p>L’espace famille ouvre très bientôt.</p>'), 503);
  const show = (html, status = 200, cookie) => familyResponse(request.method === 'HEAD' ? null : html, status, cookie);
  let form = new URLSearchParams();
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return show(familyPage('Action refusée', '<h1>Action refusée</h1><p>Origine de la demande non autorisée.</p>'), 403);
    if (!(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) return new Response(null, { status: 415, headers: familyHeaders() });
    const raw = await request.text();
    if (raw.length > 4000) return new Response(null, { status: 413, headers: familyHeaders() });
    form = new URLSearchParams(raw);
  }
  const get = (name, max) => (form.get(name) || '').trim().slice(0, max);
  const next = safeNext(request.method === 'POST' ? form.get('suite') : url.searchParams.get('suite'));
  const emailIn = (request.method === 'POST' ? get('email', 200) : (url.searchParams.get('email') || '').trim().slice(0, 200)).toLowerCase();
  try {
    if (path === '/famille/deconnexion') {
      if (request.method !== 'POST') return redirect('/famille');
      const token = readCookie(request);
      await forgetDevicePush(env, request, 'famille');
      if (token) await env.DB.prepare('DELETE FROM family_sessions WHERE token_hash = ?').bind(await familySha256(token)).run();
      return redirect('/', clearCookie);
    }
    const account = await familySession(request, env);
    if (account) await rememberLanguage(env, request, account.email);
    // « Ma préparation » : étapes, tâches personnelles et rendez-vous avec le nzonzi (worker/preparation.js).
    const preparationRoute = async () => {
      const meeting = path === '/famille/preparation/rendez-vous';
      const read = name => (isRead ? url.searchParams : form).get(name) || '';
      // Lien d'un email ouvert sans être connecté : la demande et la cérémonie sont gardées jusqu'après la connexion.
      if (!account) return redirect(withNext('/famille/connexion', safeNext(prepUrl({ reference: read('demande'), type: read('ceremonie') }, path)) || path));
      const requests = await familyRequests(env, account.email);
      const plans = await familyPlans(env, requests);
      const asked = findPlan(plans, read('demande'), read('ceremonie'));
      const plan = asked || (isRead ? mainPlan(plans) : null);
      const todo = requests.filter(familyTodo).length;
      const view = ([head, body], status) => show(familySpacePage(meeting ? 'Mon rendez-vous' : 'Ma préparation', head + familyTabs('preparation', todo) + body), status);
      if (!isRead) {
        if (!plan) return view(prepMain(plans, mainPlan(plans), feedback('Demande introuvable. Rechargez la page.', true)), 404);
        const result = await (meeting ? rdvAction : prepAction)(env, url.origin, plan, form, ctx);
        if (result.to) return redirect(result.to);
        return view(meeting ? rdvMain(plan, result, feedback(result.error, true)) : prepMain(plans, plan, feedback(result.error, true)), 400);
      }
      if (meeting && !plan) return redirect('/famille/preparation');
      const notice = { propose: 'Votre proposition est envoyée.', confirme: 'Le rendez-vous est confirmé.', annule: 'Le rendez-vous est annulé.' }[url.searchParams.get('ok')] || '';
      return view(meeting ? rdvMain(plan, { fresh: url.searchParams.get('nouveau') === '1' }, feedback(notice)) : prepMain(plans, plan));
    };
    if (path.startsWith('/famille/preparation')) return await preparationRoute();
    if (path === '/famille/messages') {
      if (!await appEnabled(request)) return redirect('/famille');
      if (!account) return redirect(withNext('/famille/connexion', path));
      if (!isRead) return new Response(null, { status: 405, headers: familyHeaders() });
      const requests = await familyRequests(env, account.email);
      return show(familyMessagesPage(await familyTalks(env, requests), requests.filter(familyTodo).length));
    }
    if (path === '/famille' || path === '/famille/profil') {
      if (!account) return redirect(path === '/famille' ? '/famille/connexion' : withNext('/famille/connexion', path));
      const requests = await familyRequests(env, account.email);
      const todo = requests.filter(familyTodo).length;
      const ok = url.searchParams.get('ok');
      if (isRead && path === '/famille') return show(dashboardPage(account, requests, { plans: await familyPlans(env, requests).catch(() => []), gift: plannerGift(env), planner: await giftedPlanner(env, account.email).catch(() => ''), notice: { bienvenue: 'Votre compte est prêt.', mot_de_passe: 'Votre mot de passe a été changé.' }[ok] || '' }));
      if (isRead) {
        const notices = { infos: ['infos', 'Vos informations sont enregistrées.'], email: ['email', 'Votre nouvelle adresse email est confirmée.'], mot_de_passe: ['mot_de_passe', 'Votre mot de passe a été changé.'] };
        const [section, notice] = notices[ok] || ['', ''];
        return show(familyProfilePage(account, todo, { section, notice }));
      }
      // Les formulaires (y compris ceux de l'ancienne page /famille) sont traités ici, puis renvoient vers /famille/profil.
      const action = form.get('action');
      const fail = (section, message, extra = {}) => show(familyProfilePage(account, todo, { section, error: message, ...extra }), 400);
      const done = (ok, anchor) => redirect(`/famille/profil?ok=${ok}#${anchor}`);
      if (action === 'infos') {
        const name = get('nom', 100);
        const phone = get('telephone', 40);
        if (!name) return fail('infos', 'Indiquez votre nom.', { nameValue: name, phoneValue: phone });
        await env.DB.prepare('UPDATE family_accounts SET name = ?, phone = ?, updated_at = ? WHERE id = ?').bind(name, phone, new Date().toISOString(), account.id).run();
        return done('infos', 'infos');
      }
      if (action === 'email_code') {
        // Étape 2 du changement d'email : le code envoyé à la nouvelle adresse (lié à cette adresse).
        const newEmail = get('nouvel_email', 200).toLowerCase();
        const again = message => fail('email', message, { newEmail });
        if (!emailPattern.test(newEmail) || newEmail === account.email) return fail('email', 'Recommencez le changement d’adresse.');
        if (!await useCode(env, account.id, 'email', get('code', 6), newEmail)) return again('Code incorrect ou expiré. Vérifiez le dernier email reçu, ou recommencez.');
        const taken = await env.DB.prepare('SELECT id, verified_at FROM family_accounts WHERE email = ? AND id != ?').bind(newEmail, account.id).first();
        if (taken?.verified_at) return fail('email', 'Cette adresse ne peut pas être utilisée. Choisissez-en une autre.');
        const now = new Date().toISOString();
        if (taken) {
          // Inscription jamais confirmée avec cette adresse : elle est abandonnée.
          for (const table of ['family_sessions', 'family_codes']) await env.DB.prepare(`DELETE FROM ${table} WHERE account_id = ?`).bind(taken.id).run();
          await env.DB.prepare('DELETE FROM family_accounts WHERE id = ? AND verified_at IS NULL').bind(taken.id).run();
        }
        await env.DB.prepare('UPDATE family_accounts SET email = ?, updated_at = ? WHERE id = ?').bind(newEmail, now, account.id).run();
        // Les demandes, réservations et invitations à laisser un avis suivent le compte (et les prochains emails partent à la nouvelle adresse).
        for (const table of ['contact_requests', 'bookings', 'reviews']) {
          try { await env.DB.prepare(`UPDATE ${table} SET family_email = ? WHERE lower(family_email) = ?`).bind(newEmail, account.email).run(); } catch { /* table absente : rien à déplacer */ }
        }
        try { await env.DB.prepare("UPDATE planners SET email = ? WHERE email = ? AND booking_ref != ''").bind(newEmail, account.email).run(); } catch { /* table absente */ }
        await env.DB.prepare('DELETE FROM family_sessions WHERE account_id = ? AND token_hash != ?').bind(account.id, await familySha256(readCookie(request))).run();
        await forgetAccountPush(env, 'famille', account.id, request);
        await rememberLanguage(env, request, newEmail);
        // L'ancienne adresse est prévenue (au cas où ce changement ne viendrait pas de la famille).
        await sendMail(env, { to: [account.email], subject: 'L’adresse email de votre compte Mon Nzonzi a changé', text: `Bonjour ${account.name},\n\nL’adresse email de votre compte famille Mon Nzonzi vient d’être remplacée par ${newEmail}. Vos demandes et réservations suivent votre compte : les prochains emails partiront à cette adresse.\n\nSi vous n’êtes pas à l’origine de ce changement, répondez vite à cet email ou écrivez à contact@mon-nzonzi.fr.\n\nL’équipe Mon Nzonzi` });
        return done('email', 'email');
      }
      if (['email', 'mot_de_passe', 'supprimer'].includes(action)) {
        const section = action;
        const row = await env.DB.prepare('SELECT password_hash FROM family_accounts WHERE id = ?').bind(account.id).first();
        const emailValue = action === 'email' ? get('nouvel_email', 200).toLowerCase() : '';
        if (!row || !await checkPassword(String(form.get('actuel') || ''), row.password_hash)) return fail(section, 'Mot de passe actuel incorrect.', { emailValue });
        if (action === 'supprimer') {
          await forgetPreparation(env, account.email);
          await forgetAccountPush(env, 'famille', account.id);
          for (const table of ['family_sessions', 'family_codes']) await env.DB.prepare(`DELETE FROM ${table} WHERE account_id = ?`).bind(account.id).run();
          await env.DB.prepare('DELETE FROM family_accounts WHERE id = ?').bind(account.id).run();
          return show(familyPage('Compte supprimé', '<h1>Votre compte est supprimé</h1><p>Merci d’avoir utilisé Mon Nzonzi.</p><p><a class="btn" href="/">Retour à l’accueil</a></p>'), 200, clearCookie);
        }
        if (action === 'email') {
          if (!emailPattern.test(emailValue)) return fail(section, 'Vérifiez la nouvelle adresse email.', { emailValue });
          if (emailValue === account.email) return fail(section, 'C’est déjà l’adresse de votre compte.', { emailValue });
          const taken = await env.DB.prepare('SELECT email, name FROM family_accounts WHERE email = ? AND verified_at IS NOT NULL').bind(emailValue).first();
          if (taken) {
            // Adresse déjà utilisée par un autre compte : on ne le dit pas sur la page, son titulaire est prévenu.
            await sendMail(env, { to: [taken.email], subject: 'Votre adresse est déjà liée à un compte Mon Nzonzi', text: `Bonjour ${taken.name},\n\nQuelqu’un a voulu utiliser cette adresse pour un autre compte famille Mon Nzonzi. Elle reste liée à votre compte et rien n’a changé.\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez cet email.\n\nL’équipe Mon Nzonzi` });
            return show(familyProfilePage(account, todo, { section, newEmail: emailValue }));
          }
          const result = await sendCode(env, request, { id: account.id, email: emailValue, name: account.name }, 'email', emailValue);
          if (result === 'recent') return fail(section, 'Un code vient déjà de partir. Patientez une minute avant d’en demander un autre.', { emailValue });
          if (result === 'limit') return fail(section, 'Trop de codes demandés. Réessayez demain ou écrivez-nous.', { emailValue });
          if (result === 'failed') return fail(section, 'L’email n’a pas pu être envoyé. Vérifiez l’adresse, ou réessayez dans quelques minutes.', { emailValue });
          return show(familyProfilePage(account, todo, { section, newEmail: emailValue }));
        }
        const password = String(form.get('mot_de_passe') || '');
        const weak = passwordProblem(password, account.email);
        if (weak) return fail(section, weak);
        await env.DB.prepare('UPDATE family_accounts SET password_hash = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(password), new Date().toISOString(), account.id).run();
        // Les autres appareils sont déconnectés.
        await env.DB.prepare('DELETE FROM family_sessions WHERE account_id = ? AND token_hash != ?').bind(account.id, await familySha256(readCookie(request))).run();
        await forgetAccountPush(env, 'famille', account.id, request);
        return done('mot_de_passe', 'mot-de-passe');
      }
      return fail('', 'Action inconnue.');
    }
    // Déjà connectée : inutile de repasser par la connexion.
    if (account && ['/famille/inscription', '/famille/connexion'].includes(path)) return redirect(nextUrl(next));

    if (path === '/famille/inscription') {
      if (isRead) return show(signupPage({ next }));
      const values = { name: get('nom', 100), email: emailIn, phone: get('telephone', 40), consent: form.get('accord') === 'oui' };
      const password = String(form.get('mot_de_passe') || '');
      const error = message => show(signupPage({ next, values, error: message }), 400);
      if (!values.name) return error('Indiquez votre nom.');
      const badEmail = emailProblem(values.email);
      if (badEmail) return error(badEmail);
      const weak = passwordProblem(password, values.email);
      if (weak) return error(weak);
      if (!values.consent) return error('Cochez la case pour accepter les conditions d’utilisation.');
      const now = new Date().toISOString();
      const find = () => env.DB.prepare('SELECT id, email, name, password_hash, verified_at, failed_logins, locked_until FROM family_accounts WHERE email = ?').bind(values.email).first();
      let existing = await find();
      if (!existing?.verified_at) {
        const proof = await familyHasHistory(env, values.email);
        const id = existing?.id || crypto.randomUUID();
        if (!proof && !await signupAllowed(env, request, id)) return error(SIGNUP_LIMIT_TEXT);
        const hash = await hashPassword(password);
        // origin_path : la fiche d'où vient la famille, pour la relance si le compte reste inactif (worker/followup.js).
        const saved = existing
          ? await env.DB.prepare('UPDATE family_accounts SET name = ?, phone = ?, password_hash = ?, origin_path = ?, updated_at = ? WHERE id = ? AND verified_at IS NULL').bind(values.name, values.phone, hash, next || '', now, id).run()
          : await env.DB.prepare('INSERT INTO family_accounts (id, email, name, phone, password_hash, origin_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING').bind(id, values.email, values.name, values.phone, hash, next || '', now, now).run();
        if (familyChanges(saved)) {
          const row = { id, email: values.email, name: values.name };
          if (!proof) return await activateFamily(env, request, row, next);
          await rememberLanguage(env, request, values.email);
          const result = await sendCode(env, request, row, 'verify');
          if (result === 'failed') return error('L’email n’a pas pu être envoyé. Réessayez dans quelques minutes.');
          if (result === 'limit') return error('Trop de codes demandés. Réessayez demain ou écrivez-nous.');
          return redirect(withNext('/famille/code?email=' + encodeURIComponent(values.email), next));
        }
        // Bouton touché deux fois : le compte vient d'être créé par l'autre envoi.
        existing = await find();
      }
      // Adresse déjà inscrite : avec le bon mot de passe, la personne est simplement connectée ; sinon, la page de connexion.
      if (existing?.verified_at && await familyPasswordCheck(env, existing, password) === 'ok') return redirect(nextUrl(next), await openSession(env, existing.id));
      return redirect(withNext('/famille/connexion?ok=existe&email=' + encodeURIComponent(values.email), next));
    }

    if (path === '/famille/code') {
      if (!emailPattern.test(emailIn)) return redirect(withNext('/famille/inscription', next));
      const row = await env.DB.prepare('SELECT id, email, name, verified_at FROM family_accounts WHERE email = ?').bind(emailIn).first();
      // Liens des anciens emails de relance : sans demande à protéger, le code ne sert plus, la connexion suffit.
      if ((isRead || form.get('action') === 'renvoyer') && row && !row.verified_at && !await familyHasHistory(env, row.email)) return redirect(withNext('/famille/connexion?ok=sans-code&email=' + encodeURIComponent(row.email), next));
      if (isRead) return show(codePage({ next, email: emailIn }));
      if (form.get('action') === 'renvoyer') {
        const result = row && !row.verified_at ? await sendCode(env, request, row, 'verify') : 'sent';
        const notice = { sent: 'Un nouveau code vient de partir. Seul le dernier code reçu est valable.', recent: 'Un code vient déjà de partir. Patientez une minute avant d’en demander un autre.' }[result];
        return show(codePage({ next, email: emailIn, notice, error: notice ? '' : result === 'limit' ? 'Trop de codes demandés. Réessayez demain.' : 'L’email n’a pas pu être envoyé. Réessayez.' }), notice ? 200 : 429);
      }
      if (!row || row.verified_at || !await useCode(env, row.id, 'verify', get('code', 6))) return show(codePage({ next, email: emailIn, error: 'Code incorrect ou expiré. Vérifiez le dernier email reçu, ou demandez un nouveau code.' }), 400);
      return await activateFamily(env, request, row, next);
    }

    if (path === '/famille/connexion') {
      if (isRead) return show(loginPage({ next, email: emailIn, notice: { existe: ACCOUNT_EXISTS_TEXT, 'sans-code': NO_CODE_TEXT }[url.searchParams.get('ok')] || '' }));
      const password = String(form.get('mot_de_passe') || '');
      const error = (message, status = 400) => show(loginPage({ next, email: emailIn, error: message }), status);
      const wrong = 'Email ou mot de passe incorrect.';
      const row = emailPattern.test(emailIn) ? await env.DB.prepare('SELECT id, email, name, password_hash, verified_at, failed_logins, locked_until FROM family_accounts WHERE email = ?').bind(emailIn).first() : null;
      if (!row) { await hashPassword(password); return error(wrong); }
      const check = await familyPasswordCheck(env, row, password);
      if (check === 'locked') return error(`Trop d’essais. Réessayez dans ${FAMILY_LOCK_MINUTES} minutes, ou choisissez un nouveau mot de passe avec « Mot de passe oublié ».`, 429);
      if (check !== 'ok') return error(wrong);
      if (!row.verified_at) {
        // Compte d'avant le 02/01/2027 resté à l'étape du code : ouvert maintenant, sauf si l'adresse a déjà des demandes.
        if (!await familyHasHistory(env, row.email)) return await activateFamily(env, request, row, next);
        await sendCode(env, request, row, 'verify');
        return redirect(withNext('/famille/code?email=' + encodeURIComponent(row.email), next));
      }
      return redirect(nextUrl(next), await openSession(env, row.id));
    }

    if (path === '/famille/mot-de-passe-oublie') {
      if (isRead) return show(forgotPage({ next, email: emailIn }));
      if (!emailPattern.test(emailIn)) return show(forgotPage({ next, email: emailIn, error: 'Vérifiez votre adresse email.' }), 400);
      const row = await env.DB.prepare('SELECT id, email, name FROM family_accounts WHERE email = ?').bind(emailIn).first();
      // Même réponse que l'adresse ait un compte ou non.
      if (row) await sendCode(env, request, row, 'reset');
      return redirect(withNext('/famille/nouveau-mot-de-passe?email=' + encodeURIComponent(emailIn), next));
    }

    if (path === '/famille/nouveau-mot-de-passe') {
      if (!emailPattern.test(emailIn)) return redirect(withNext('/famille/mot-de-passe-oublie', next));
      if (isRead) return show(resetPage({ next, email: emailIn }));
      const password = String(form.get('mot_de_passe') || '');
      const error = message => show(resetPage({ next, email: emailIn, error: message }), 400);
      const weak = passwordProblem(password, emailIn);
      if (weak) return error(weak);
      const row = await env.DB.prepare('SELECT id FROM family_accounts WHERE email = ?').bind(emailIn).first();
      if (!row || !await useCode(env, row.id, 'reset', get('code', 6))) return error('Code incorrect ou expiré. Vérifiez le dernier email reçu, ou demandez un nouveau code.');
      await env.DB.prepare('UPDATE family_accounts SET password_hash = ?, verified_at = COALESCE(verified_at, ?), failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?').bind(await hashPassword(password), new Date().toISOString(), new Date().toISOString(), row.id).run();
      // Toutes les anciennes sessions sont fermées.
      await env.DB.prepare('DELETE FROM family_sessions WHERE account_id = ?').bind(row.id).run();
      await forgetAccountPush(env, 'famille', row.id);
      return redirect(next ? nextUrl(next) : '/famille?ok=mot_de_passe', await openSession(env, row.id));
    }
  } catch {
    return show(familyPage('Service indisponible', '<h1>Service momentanément indisponible</h1><p>Réessayez dans quelques minutes.</p><p><a class="link" href="/famille">Mon espace famille</a></p>'), 503);
  }
  return redirect('/famille');
}
export function passwordProblem(password, email) {
  if (password.length < FAMILY_PASSWORD_MIN) return `Choisissez un mot de passe d’au moins ${FAMILY_PASSWORD_MIN} caractères.`;
  if (password.length > 200) return 'Mot de passe trop long.';
  if (password.trim().toLowerCase() === email || /^(.)\1+$/.test(password) || ['12345678', '123456789', 'azertyui', 'motdepasse', 'password'].includes(password.toLowerCase())) return 'Ce mot de passe est trop facile à deviner. Choisissez-en un autre.';
  return '';
}
