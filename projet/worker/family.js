import { catalogHeaders, escapeHtml, formatDate, icon, layout, mailButton, mailColors, mailEnabled, sendMail } from './catalog.js';

// ——— Compte famille (29/11/2026) ———
// Une famille crée son compte (email + mot de passe) pour envoyer une demande à un nzonzi.
// - L'adresse est confirmée par un code à 6 chiffres envoyé par email (saisi sur le site, dans le même navigateur).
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
const FAMILY_PASSWORD_MIN = 8;
const FAMILY_DAY_MS = 24 * 3600 * 1000;
// Fonction (et non constante) : catalog.js et family.js s'importent mutuellement.
const familyHeaders = () => ({ ...catalogHeaders, 'X-Robots-Tag': 'noindex, nofollow' });
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Pages où l'on revient après la connexion (aucune adresse extérieure).
const nextPattern = /^\/(?:nzonzi\/[a-z0-9-]{1,120}|famille|reservation\/[A-Za-z0-9_-]{20,60}|echange\/[A-Za-z0-9_-]{20,60})$/;

const familyChanges = result => Number(result?.meta?.changes ?? result?.changes ?? 0);
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')), c => c.charCodeAt(0));
async function familySha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function hashPassword(password, salt = crypto.getRandomValues(new Uint8Array(16)), iterations = FAMILY_PBKDF2) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
  return `pbkdf2-sha256$${iterations}$${b64u(salt)}$${b64u(bits)}`;
}
async function checkPassword(password, stored) {
  const [scheme, iterations, salt] = String(stored || '').split('$');
  if (scheme !== 'pbkdf2-sha256' || !salt) { await hashPassword(password); return false; }
  return sameText(await hashPassword(password, unb64u(salt), Number(iterations)), stored);
}
const randomToken = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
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
    return await env.DB.prepare('SELECT a.id, a.email, a.name, a.phone FROM family_sessions s JOIN family_accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ? AND a.verified_at IS NOT NULL')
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
async function sendCode(env, request, account, kind) {
  const now = new Date();
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const ipHash = await familySha256('famille|' + ip + '|' + now.toISOString().slice(0, 10));
  const last = await env.DB.prepare('SELECT created_at FROM family_codes WHERE account_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 1').bind(account.id, kind).first();
  if (last && now - new Date(last.created_at) < FAMILY_CODE_GAP_S * 1000) return 'recent';
  const day = await env.DB.prepare('SELECT COUNT(*) AS count FROM family_codes WHERE account_id = ? AND kind = ? AND created_at > ?').bind(account.id, kind, new Date(now - FAMILY_DAY_MS).toISOString()).first();
  const hour = await env.DB.prepare('SELECT COUNT(*) AS count FROM family_codes WHERE ip_hash = ? AND created_at > ?').bind(ipHash, new Date(now - 3600 * 1000).toISOString()).first();
  if (Number(day?.count || 0) >= FAMILY_CODES_PER_DAY || Number(hour?.count || 0) >= FAMILY_CODES_PER_IP_HOUR) return 'limit';
  const code = randomCode();
  await env.DB.prepare('DELETE FROM family_codes WHERE expires_at < ?').bind(new Date(now - FAMILY_DAY_MS).toISOString()).run();
  await env.DB.prepare('UPDATE family_codes SET used_at = ? WHERE account_id = ? AND kind = ? AND used_at IS NULL').bind(now.toISOString(), account.id, kind).run();
  await env.DB.prepare('INSERT INTO family_codes (account_id, kind, code_hash, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(account.id, kind, await familySha256(account.id + '|' + code), ipHash, now.toISOString(), new Date(now.getTime() + FAMILY_CODE_MINUTES * 60000).toISOString()).run();
  const purpose = kind === 'verify' ? 'pour confirmer votre adresse email et activer votre compte famille' : 'pour choisir un nouveau mot de passe';
  const sent = await sendMail(env, {
    to: [account.email],
    subject: `${code} est votre code Mon Nzonzi`,
    html: `<h1 style="margin:0 0 14px;font-size:26px;line-height:1.2;font-weight:normal">Bonjour${account.name ? ' ' + escapeHtml(account.name) : ''}, <strong>voici votre code.</strong></h1>
<p style="margin:0 0 14px">Saisissez ce code sur Mon Nzonzi ${purpose} :</p>
<p style="margin:0 0 18px;font-size:34px;letter-spacing:8px;font-weight:bold;color:${mailColors.bordeaux}">${code}</p>
<p style="margin:0;color:${mailColors.olive};font-size:13px">Ce code est valable ${FAMILY_CODE_MINUTES} minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez cet email : personne ne peut utiliser votre compte sans ce code.</p>`,
    text: `Bonjour${account.name ? ' ' + account.name : ''},\n\nVotre code Mon Nzonzi ${purpose} : ${code}\n\nIl est valable ${FAMILY_CODE_MINUTES} minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez cet email.\n\nL’équipe Mon Nzonzi`,
  });
  return sent ? 'sent' : 'failed';
}
// Vérifie un code : true si correct (il est alors consommé).
async function useCode(env, accountId, kind, code) {
  if (!/^\d{6}$/.test(code)) return false;
  const now = new Date().toISOString();
  const row = await env.DB.prepare('SELECT id, code_hash, attempts FROM family_codes WHERE account_id = ? AND kind = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1').bind(accountId, kind, now).first();
  if (!row || row.attempts >= FAMILY_CODE_ATTEMPTS) return false;
  if (!sameText(await familySha256(accountId + '|' + code), row.code_hash)) {
    await env.DB.prepare('UPDATE family_codes SET attempts = attempts + 1 WHERE id = ?').bind(row.id).run();
    return false;
  }
  return familyChanges(await env.DB.prepare('UPDATE family_codes SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(now, row.id).run()) > 0;
}

// ——— Pages ———
const familyCss = `<style>
.famille .shell{max-width:620px}
.famille-box{padding:clamp(20px,3vw,32px);margin-top:18px;display:grid;gap:14px}
.famille-box form{display:grid;gap:14px}
.famille-box .btn{justify-self:start}
.famille .links{margin-top:16px;display:flex;flex-wrap:wrap;gap:8px 18px;font-size:15px}
.famille .links a,.famille .check a{color:var(--bordeaux)}
.famille .code-input{font-size:26px;letter-spacing:8px;max-width:220px}
.famille-wide .shell{max-width:900px}
.famille-list{display:grid;gap:14px;margin-top:14px}
.famille-item{padding:18px 20px;display:grid;gap:8px}
.famille-item h3{font-size:21px;margin:0}
.famille-item .state{font-weight:500}
.famille-item .state.todo{color:var(--bordeaux)}
.famille-item .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:4px}
.famille details{margin-top:6px}.famille summary{cursor:pointer;color:var(--bordeaux)}
.famille a.btn{color:#fff}.famille a.btn.secondary{color:var(--ink)}.famille a.btn.secondary:hover{color:var(--paper)}
.famille .danger{border-color:var(--bordeaux);color:var(--bordeaux)}
</style>`;
function familyPage(title, body, { wide = false } = {}) {
  return layout(title, `<main class="legal famille${wide ? ' famille-wide' : ''}" id="main"><div class="shell">${body}</div></main>${familyCss}`);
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
    <p class="note">Nous vous envoyons un code par email pour confirmer votre adresse.</p>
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
  const { results: requests } = await env.DB.prepare(`SELECT c.reference, c.profile_slug, c.ceremony_city, c.ceremony_date, c.created_at, c.read_at, c.status, p.published_json, p.profile_json, p.slug AS live_slug, t.token AS talk_token, r.status AS review_status
    FROM contact_requests c LEFT JOIN nzozi_profiles p ON p.slug = c.profile_slug LEFT JOIN conversations t ON t.reference = c.reference LEFT JOIN reviews r ON r.reference = c.reference
    WHERE lower(c.family_email) = ? AND c.status != 'pending' ORDER BY c.created_at DESC LIMIT 50`).bind(email).all();
  let bookings = [];
  try { ({ results: bookings } = await env.DB.prepare('SELECT reference, token, status, amount_cents, deposit_cents, balance_cents, ceremony_date, created_at FROM bookings WHERE lower(family_email) = ? ORDER BY created_at').bind(email).all()); } catch { bookings = []; }
  const latest = new Map(bookings.map(b => [b.reference, b]));
  return requests.map(r => ({ ...r, booking: latest.get(r.reference) || null }));
}
function requestItem(r) {
  const who = nzName(r);
  const b = r.booking;
  const today = new Date().toISOString().slice(0, 10);
  let state;
  let todo = false;
  if (b) {
    [state, todo] = familyBookingState[b.status] || ['', false];
    if (b.status === 'paid' && b.ceremony_date && today > b.ceremony_date) { state = 'À confirmer : la cérémonie s’est-elle bien passée ?'; todo = true; }
  } else if (r.status === 'failed') state = 'L’envoi a échoué. Renvoyez votre demande depuis la fiche du nzonzi.';
  else if (r.read_at) state = `Lue par ${who.split(' ')[0]} le ${formatDate.format(new Date(r.read_at))} · en attente de sa réponse`;
  else state = 'Envoyée · en attente de lecture';
  const date = familyDay(b?.ceremony_date || r.ceremony_date);
  const facts = [date ? 'Cérémonie le ' + date : 'Date à définir', r.ceremony_city, b?.amount_cents ? 'Total ' + familyEuro.format(b.amount_cents / 100) : ''].filter(Boolean).join(' · ');
  const actions = [
    b && !['declined', 'cancelled'].includes(b.status) ? `<a class="btn${todo ? '' : ' secondary'}" href="/reservation/${escapeHtml(b.token)}">${b.status === 'accepted' ? 'Payer l’acompte · ' + familyEuro.format(b.deposit_cents / 100) : 'Voir ma réservation'}</a>` : '',
    r.talk_token ? `<a class="btn secondary" href="/echange/${escapeHtml(r.talk_token)}">Messages</a>` : '',
    r.live_slug ? `<a class="link" href="/nzonzi/${escapeHtml(r.live_slug)}">Voir la fiche</a>` : '',
  ].filter(Boolean).join('');
  const review = r.review_status === 'approved' ? '<p class="note">Votre avis est publié sur sa fiche. Merci !</p>' : r.review_status === 'pending' ? '<p class="note">Votre avis est en cours de vérification.</p>' : '';
  return `<article class="panel famille-item"><h3>${escapeHtml(who)}</h3>
    <p class="muted">Demande envoyée le ${formatDate.format(new Date(r.created_at))} · ${escapeHtml(facts)}</p>
    <p class="state${todo ? ' todo' : ''}">${escapeHtml(state)}</p>${review}
    ${actions ? `<div class="actions">${actions}</div>` : ''}</article>`;
}
function dashboardPage(account, requests, state = {}) {
  const list = requests.length
    ? `<div class="famille-list">${requests.map(requestItem).join('')}</div>`
    : `<section class="panel famille-box"><p>Vous n’avez pas encore envoyé de demande.</p><p><a class="btn" href="/#nzonzi">Trouver un nzonzi ${icon('arrow')}</a></p></section>`;
  return familyPage('Mon espace famille', `<p class="kicker">Espace famille</p><h1>Bonjour ${escapeHtml(account.name || '')}</h1>
  ${feedback(state.notice)}${feedback(state.error, true)}
  <h2>Mes demandes</h2>
  <p class="muted">Quand un nzonzi accepte votre demande, vous la réservez ici en payant l’acompte. Vous recevez aussi chaque étape par email.</p>
  ${list}
  <h2 id="infos">Mes informations</h2>
  <section class="panel famille-box">
  <form method="post" action="/famille"><input type="hidden" name="action" value="infos">
    <p class="muted">Email du compte : <strong>${escapeHtml(account.email)}</strong></p>
    <label class="field">Votre nom<input name="nom" maxlength="100" autocomplete="name" required value="${escapeHtml(account.name || '')}"></label>
    <label class="field"><span>Téléphone <span class="optional">(facultatif)</span></span><input name="telephone" type="tel" maxlength="40" autocomplete="tel" value="${escapeHtml(account.phone || '')}"></label>
    <button class="btn secondary" type="submit">Enregistrer</button>
    <p class="note">Ces informations préremplissent vos prochaines demandes. Elles ne changent pas les demandes déjà envoyées.</p>
  </form>
  <details><summary>Changer mon mot de passe</summary>
  <form method="post" action="/famille"><input type="hidden" name="action" value="mot_de_passe">
    <label class="field">Mot de passe actuel<input name="actuel" type="password" maxlength="200" autocomplete="current-password" required></label>
    <label class="field"><span>Nouveau mot de passe <span class="optional">(${FAMILY_PASSWORD_MIN} caractères minimum)</span></span><input name="mot_de_passe" type="password" minlength="${FAMILY_PASSWORD_MIN}" maxlength="200" autocomplete="new-password" required></label>
    <button class="btn secondary" type="submit">Changer mon mot de passe</button>
  </form></details>
  <details><summary>Supprimer mon compte</summary>
  <form method="post" action="/famille"><input type="hidden" name="action" value="supprimer">
    <p class="note">Votre compte et vos informations sont supprimés tout de suite. Les demandes déjà envoyées restent chez le nzonzi concerné et sont effacées 12 mois après leur envoi (voir la <a class="link" href="/confidentialite">politique de confidentialité</a>). Les liens reçus par email (réservation, messages) restent valables.</p>
    <label class="field">Votre mot de passe<input name="actuel" type="password" maxlength="200" autocomplete="current-password" required></label>
    <button class="btn secondary danger" type="submit">Supprimer définitivement mon compte</button>
  </form></details>
  </section>
  <form method="post" action="/famille/deconnexion" style="margin-top:22px"><button class="btn secondary" type="submit">Me déconnecter</button></form>`, { wide: true });
}

// ——— Routes /famille… ———
export async function familyRoute(request, env, pathname, ctx) {
  const url = new URL(request.url);
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  if (!isRead && request.method !== 'POST') return new Response(null, { status: 405, headers: familyHeaders() });
  const routes = ['/famille', '/famille/inscription', '/famille/connexion', '/famille/code', '/famille/mot-de-passe-oublie', '/famille/nouveau-mot-de-passe', '/famille/deconnexion'];
  const path = pathname === '/famille/' ? '/famille' : pathname;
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
      if (token) await env.DB.prepare('DELETE FROM family_sessions WHERE token_hash = ?').bind(await familySha256(token)).run();
      return redirect('/', clearCookie);
    }
    const account = await familySession(request, env);
    if (path === '/famille') {
      if (!account) return redirect('/famille/connexion');
      const notice = { infos: 'Vos informations sont enregistrées.', mot_de_passe: 'Votre mot de passe a été changé.', bienvenue: 'Votre compte est prêt.' }[url.searchParams.get('ok')] || '';
      if (isRead) return show(dashboardPage(account, await familyRequests(env, account.email), { notice }));
      const action = form.get('action');
      const fail = async message => show(dashboardPage(account, await familyRequests(env, account.email), { error: message }), 400);
      if (action === 'infos') {
        const name = get('nom', 100);
        if (!name) return fail('Indiquez votre nom.');
        await env.DB.prepare('UPDATE family_accounts SET name = ?, phone = ?, updated_at = ? WHERE id = ?').bind(name, get('telephone', 40), new Date().toISOString(), account.id).run();
        return redirect('/famille?ok=infos#infos');
      }
      if (action === 'mot_de_passe' || action === 'supprimer') {
        const row = await env.DB.prepare('SELECT password_hash FROM family_accounts WHERE id = ?').bind(account.id).first();
        if (!row || !await checkPassword(String(form.get('actuel') || ''), row.password_hash)) return fail('Mot de passe actuel incorrect.');
        if (action === 'supprimer') {
          for (const table of ['family_sessions', 'family_codes']) await env.DB.prepare(`DELETE FROM ${table} WHERE account_id = ?`).bind(account.id).run();
          await env.DB.prepare('DELETE FROM family_accounts WHERE id = ?').bind(account.id).run();
          return show(familyPage('Compte supprimé', '<h1>Votre compte est supprimé</h1><p>Merci d’avoir utilisé Mon Nzonzi.</p><p><a class="btn" href="/">Retour à l’accueil</a></p>'), 200, clearCookie);
        }
        const password = String(form.get('mot_de_passe') || '');
        const weak = passwordProblem(password, account.email);
        if (weak) return fail(weak);
        await env.DB.prepare('UPDATE family_accounts SET password_hash = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(password), new Date().toISOString(), account.id).run();
        // Les autres appareils sont déconnectés.
        await env.DB.prepare('DELETE FROM family_sessions WHERE account_id = ? AND token_hash != ?').bind(account.id, await familySha256(readCookie(request))).run();
        return redirect('/famille?ok=mot_de_passe#infos');
      }
      return fail('Action inconnue.');
    }
    // Déjà connectée : inutile de repasser par la connexion.
    if (account && ['/famille/inscription', '/famille/connexion'].includes(path)) return redirect(nextUrl(next));

    if (path === '/famille/inscription') {
      if (isRead) return show(signupPage({ next }));
      const values = { name: get('nom', 100), email: emailIn, phone: get('telephone', 40), consent: form.get('accord') === 'oui' };
      const password = String(form.get('mot_de_passe') || '');
      const error = message => show(signupPage({ next, values, error: message }), 400);
      if (!values.name) return error('Indiquez votre nom.');
      if (!emailPattern.test(values.email)) return error('Vérifiez votre adresse email.');
      const weak = passwordProblem(password, values.email);
      if (weak) return error(weak);
      if (!values.consent) return error('Cochez la case pour accepter les conditions d’utilisation.');
      const now = new Date().toISOString();
      const existing = await env.DB.prepare('SELECT id, email, name, verified_at FROM family_accounts WHERE email = ?').bind(values.email).first();
      if (existing?.verified_at) {
        // Adresse déjà utilisée : on ne le dit pas sur la page (confidentialité), on prévient par email.
        await sendMail(env, { to: [existing.email], subject: 'Vous avez déjà un compte Mon Nzonzi', text: `Bonjour ${existing.name},\n\nQuelqu’un (sans doute vous) a voulu créer un compte famille avec cette adresse, mais vous en avez déjà un.\n\nPour vous connecter : ${url.origin}/famille/connexion\nMot de passe oublié : ${url.origin}/famille/mot-de-passe-oublie\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez cet email.\n\nL’équipe Mon Nzonzi` });
        return redirect(withNext('/famille/code?email=' + encodeURIComponent(values.email), next));
      }
      const id = existing?.id || crypto.randomUUID();
      const hash = await hashPassword(password);
      if (existing) await env.DB.prepare('UPDATE family_accounts SET name = ?, phone = ?, password_hash = ?, updated_at = ? WHERE id = ? AND verified_at IS NULL').bind(values.name, values.phone, hash, now, id).run();
      else await env.DB.prepare('INSERT INTO family_accounts (id, email, name, phone, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING').bind(id, values.email, values.name, values.phone, hash, now, now).run();
      const result = await sendCode(env, request, { id, email: values.email, name: values.name }, 'verify');
      if (result === 'failed') return error('L’email n’a pas pu être envoyé. Réessayez dans quelques minutes.');
      if (result === 'limit') return error('Trop de codes demandés. Réessayez demain ou écrivez-nous.');
      return redirect(withNext('/famille/code?email=' + encodeURIComponent(values.email), next));
    }

    if (path === '/famille/code') {
      if (!emailPattern.test(emailIn)) return redirect(withNext('/famille/inscription', next));
      if (isRead) return show(codePage({ next, email: emailIn }));
      const row = await env.DB.prepare('SELECT id, email, name, verified_at FROM family_accounts WHERE email = ?').bind(emailIn).first();
      if (form.get('action') === 'renvoyer') {
        const result = row && !row.verified_at ? await sendCode(env, request, row, 'verify') : 'sent';
        const notice = { sent: 'Un nouveau code vient de partir. Seul le dernier code reçu est valable.', recent: 'Un code vient déjà de partir. Patientez une minute avant d’en demander un autre.' }[result];
        return show(codePage({ next, email: emailIn, notice, error: notice ? '' : result === 'limit' ? 'Trop de codes demandés. Réessayez demain.' : 'L’email n’a pas pu être envoyé. Réessayez.' }), notice ? 200 : 429);
      }
      if (!row || row.verified_at || !await useCode(env, row.id, 'verify', get('code', 6))) return show(codePage({ next, email: emailIn, error: 'Code incorrect ou expiré. Vérifiez le dernier email reçu, ou demandez un nouveau code.' }), 400);
      const now = new Date().toISOString();
      await env.DB.prepare('UPDATE family_accounts SET verified_at = ?, failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?').bind(now, now, row.id).run();
      return redirect(next ? nextUrl(next) : '/famille?ok=bienvenue', await openSession(env, row.id));
    }

    if (path === '/famille/connexion') {
      if (isRead) return show(loginPage({ next, email: emailIn }));
      const password = String(form.get('mot_de_passe') || '');
      const error = (message, status = 400) => show(loginPage({ next, email: emailIn, error: message }), status);
      const wrong = 'Email ou mot de passe incorrect.';
      const row = emailPattern.test(emailIn) ? await env.DB.prepare('SELECT id, email, name, password_hash, verified_at, failed_logins, locked_until FROM family_accounts WHERE email = ?').bind(emailIn).first() : null;
      if (!row) { await hashPassword(password); return error(wrong); }
      const now = new Date();
      if (row.locked_until && new Date(row.locked_until) > now) return error(`Trop d’essais. Réessayez dans ${FAMILY_LOCK_MINUTES} minutes, ou choisissez un nouveau mot de passe avec « Mot de passe oublié ».`, 429);
      if (!await checkPassword(password, row.password_hash)) {
        const failed = Number(row.failed_logins || 0) + 1;
        if (failed >= FAMILY_MAX_FAILED) await env.DB.prepare('UPDATE family_accounts SET failed_logins = 0, locked_until = ? WHERE id = ?').bind(new Date(now.getTime() + FAMILY_LOCK_MINUTES * 60000).toISOString(), row.id).run();
        else await env.DB.prepare('UPDATE family_accounts SET failed_logins = ? WHERE id = ?').bind(failed, row.id).run();
        return error(wrong);
      }
      await env.DB.prepare('UPDATE family_accounts SET failed_logins = 0, locked_until = NULL WHERE id = ?').bind(row.id).run();
      if (!row.verified_at) {
        // Adresse jamais confirmée : nouveau code, puis retour à la saisie du code.
        await sendCode(env, request, row, 'verify');
        return redirect(withNext('/famille/code?email=' + encodeURIComponent(row.email), next));
      }
      return redirect(nextUrl(next), await openSession(env, row.id));
    }

    if (path === '/famille/mot-de-passe-oublie') {
      if (isRead) return show(forgotPage({ next, email: emailIn }));
      if (!emailPattern.test(emailIn)) return show(forgotPage({ next, email: emailIn, error: 'Vérifiez votre adresse email.' }), 400);
      const row = await env.DB.prepare('SELECT id, email, name FROM family_accounts WHERE email = ? AND verified_at IS NOT NULL').bind(emailIn).first();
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
      const row = await env.DB.prepare('SELECT id FROM family_accounts WHERE email = ? AND verified_at IS NOT NULL').bind(emailIn).first();
      if (!row || !await useCode(env, row.id, 'reset', get('code', 6))) return error('Code incorrect ou expiré. Vérifiez le dernier email reçu, ou demandez un nouveau code.');
      await env.DB.prepare('UPDATE family_accounts SET password_hash = ?, failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?').bind(await hashPassword(password), new Date().toISOString(), row.id).run();
      // Toutes les anciennes sessions sont fermées.
      await env.DB.prepare('DELETE FROM family_sessions WHERE account_id = ?').bind(row.id).run();
      return redirect(next ? nextUrl(next) : '/famille?ok=mot_de_passe', await openSession(env, row.id));
    }
  } catch {
    return show(familyPage('Service indisponible', '<h1>Service momentanément indisponible</h1><p>Réessayez dans quelques minutes.</p><p><a class="link" href="/famille">Mon espace famille</a></p>'), 503);
  }
  return redirect('/famille');
}
function passwordProblem(password, email) {
  if (password.length < FAMILY_PASSWORD_MIN) return `Choisissez un mot de passe d’au moins ${FAMILY_PASSWORD_MIN} caractères.`;
  if (password.length > 200) return 'Mot de passe trop long.';
  if (password.trim().toLowerCase() === email || /^(.)\1+$/.test(password) || ['12345678', '123456789', 'azertyui', 'motdepasse', 'password'].includes(password.toLowerCase())) return 'Ce mot de passe est trop facile à deviner. Choisissez-en un autre.';
  return '';
}
