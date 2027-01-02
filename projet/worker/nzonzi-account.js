import { breadcrumbs, catalogHeaders, escapeHtml, icon, layout, mailEnabled, rememberLanguage, sendMail } from './catalog.js';
import { forgetAccountPush, forgetDevicePush } from './push.js';
import { ACCOUNT_EXISTS_TEXT, checkPassword, emailPattern, emailProblem, familyChanges, familySha256, hashPassword, NO_CODE_TEXT, passwordProblem, randomToken, sendCode, SIGNUP_LIMIT_TEXT, signupAllowed, useCode } from './family.js';
import { nzonziWelcomeMail } from './followup.js';

// ——— Compte nzonzi (05/12/2026) ———
// Les nzonzi créent leur compte avec email + mot de passe, sur les pages /partenaire/inscription, /partenaire/connexion…
// Même fonctionnement que le compte famille (worker/family.js) : compte ouvert tout de suite, sans code (02/01/2027),
// mot de passe haché (PBKDF2-SHA256), 5 essais ratés = connexion bloquée 15 minutes, mot de passe oublié par code.
// - Session : cookie mnz_nzonzi (HttpOnly, Secure, SameSite=Lax, 30 jours), seule son empreinte est en base (nzonzi_sessions).
// - Reprise des nzonzi inscrits avec l'ancienne connexion Cloudflare Access (code à usage unique) : en créant leur compte
//   avec la même adresse email, ils retrouvent leur profil, leurs demandes et leurs paiements (le compte reprend leur user_id).
//   Dans ce seul cas, un code par email est demandé : sans lui, n'importe qui pourrait prendre le profil d'un autre.
// - Cloudflare Access ne protège plus que l'admin (/partenaire/admin et /api/admin/…) : voir cloudflare/entry.js et DEPLOIEMENT.md.
const NZ_COOKIE = 'mnz_nzonzi';
const NZ_SESSION_DAYS = 30;
const NZ_MAX_FAILED = 5;
const NZ_LOCK_MINUTES = 15;
const NZ_PASSWORD_MIN = 8;
const NZ_DAY_MS = 24 * 3600 * 1000;
const NZ_CODES = { table: 'nzonzi_codes', ip: 'nzonzi', purposes: { verify: 'pour confirmer votre adresse email et activer votre espace nzonzi', reset: 'pour choisir un nouveau mot de passe pour votre espace nzonzi' } };
// Pages où l'on revient après la connexion (aucune adresse extérieure).
const nzNextPattern = /^\/partenaire(?:\/profil)?$/;
const nzSafeNext = value => nzNextPattern.test(value || '') ? value : '';
const nzWithNext = (path, next) => next ? path + (path.includes('?') ? '&' : '?') + 'suite=' + encodeURIComponent(next) : path;
const nzHeaders = () => ({ ...catalogHeaders, 'X-Robots-Tag': 'noindex, nofollow' });

function nzReadCookie(request) {
  const match = (request.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + NZ_COOKIE + '=([A-Za-z0-9_-]{20,80})'));
  return match ? match[1] : '';
}
// Nzonzi connecté (compte vérifié, session valide), ou null.
export async function nzonziSession(request, env) {
  const token = nzReadCookie(request);
  if (!token || !env?.DB) return null;
  try {
    return await env.DB.prepare('SELECT a.id, a.email, a.name FROM nzonzi_sessions s JOIN nzonzi_accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ? AND a.verified_at IS NOT NULL')
      .bind(await familySha256(token), new Date().toISOString()).first();
  } catch { return null; }
}
async function nzOpenSession(env, accountId) {
  const token = randomToken();
  const now = new Date();
  await env.DB.prepare('DELETE FROM nzonzi_sessions WHERE expires_at < ?').bind(now.toISOString()).run();
  // Dernière connexion : sert à la relance après une longue absence (worker/followup.js).
  await env.DB.prepare('UPDATE nzonzi_accounts SET last_login_at = ? WHERE id = ?').bind(now.toISOString(), accountId).run();
  await env.DB.prepare('INSERT INTO nzonzi_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await familySha256(token), accountId, now.toISOString(), new Date(now.getTime() + NZ_SESSION_DAYS * NZ_DAY_MS).toISOString()).run();
  return `${NZ_COOKIE}=${token}; Path=/; Max-Age=${NZ_SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;
}
const nzClearCookie = `${NZ_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
const nzRedirect = (location, cookie) => new Response(null, { status: 303, headers: { ...nzHeaders(), Location: location, ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
const nzResponse = (html, status = 200, cookie) => new Response(html, { status, headers: { ...nzHeaders(), 'Content-Type': 'text/html; charset=utf-8', ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
// Identifiant d'un nzonzi inscrit avant les mots de passe (Cloudflare Access), retrouvé par son email de connexion.
async function legacyNzonziId(env, email) {
  const free = 'AND user_id NOT IN (SELECT id FROM nzonzi_accounts)';
  const profile = await env.DB.prepare(`SELECT user_id FROM nzozi_profiles WHERE lower(email) = ? ${free} ORDER BY updated_at DESC LIMIT 1`).bind(email).first();
  if (profile) return profile.user_id;
  try {
    const stripe = await env.DB.prepare(`SELECT user_id FROM stripe_accounts WHERE lower(email) = ? ${free} ORDER BY updated_at DESC LIMIT 1`).bind(email).first();
    return stripe?.user_id || '';
  } catch { return ''; }
}
// Ce compte donnerait-il accès à un profil ou à des paiements déjà enregistrés ? Il faut alors prouver l'adresse par un code.
async function nzNeedsCode(env, id) {
  if (await env.DB.prepare('SELECT 1 AS found FROM nzozi_profiles WHERE user_id = ?').bind(id).first()) return true;
  return Boolean(await env.DB.prepare('SELECT 1 AS found FROM stripe_accounts WHERE user_id = ?').bind(id).first());
}
// Mot de passe : 'ok', 'wrong' ou 'locked' (5 essais ratés = 15 minutes de blocage).
async function nzPasswordCheck(env, row, password) {
  const now = new Date();
  if (row.locked_until && new Date(row.locked_until) > now) return 'locked';
  if (!await checkPassword(password, row.password_hash)) {
    const failed = Number(row.failed_logins || 0) + 1;
    if (failed >= NZ_MAX_FAILED) await env.DB.prepare('UPDATE nzonzi_accounts SET failed_logins = 0, locked_until = ? WHERE id = ?').bind(new Date(now.getTime() + NZ_LOCK_MINUTES * 60000).toISOString(), row.id).run();
    else await env.DB.prepare('UPDATE nzonzi_accounts SET failed_logins = ? WHERE id = ?').bind(failed, row.id).run();
    return 'wrong';
  }
  await env.DB.prepare('UPDATE nzonzi_accounts SET failed_logins = 0, locked_until = NULL WHERE id = ?').bind(row.id).run();
  return 'ok';
}
// Compte rendu actif (inscription, première connexion d'un ancien compte resté au code, ou code saisi) : session ouverte.
async function nzActivate(env, request, row, next) {
  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE nzonzi_accounts SET verified_at = ?, failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?').bind(now, now, row.id).run();
  // Nouveau nzonzi : directement à la création de son profil. Ancien nzonzi (profil repris) : son tableau de bord.
  const hasProfile = await env.DB.prepare('SELECT 1 AS found FROM nzozi_profiles WHERE user_id = ?').bind(row.id).first();
  await rememberLanguage(env, request, row.email);
  // Nouveau nzonzi : email de bienvenue (N1, worker/followup.js). Un échec d'envoi ne bloque pas la connexion.
  if (!hasProfile) await sendMail(env, nzonziWelcomeMail(new URL(request.url).origin, row));
  return nzRedirect(next || (hasProfile ? '/partenaire' : '/partenaire/profil'), await nzOpenSession(env, row.id));
}
const allowedEmails = env => new Set((env.NZOZI_ALLOWED_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
const signupOpenFor = (env, email) => env.NZOZI_OPEN_SIGNUP === 'true' || allowedEmails(env).has(email);

// ——— Pages (charte Mon Nzonzi : brun, bordeaux, olive, vert pâle, blanc cassé, Outfit) ———
const nzCss = `<style>
.nz-auth{padding:20px 0 88px}
.nz-auth-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);gap:clamp(20px,3vw,40px);align-items:stretch}
.nz-auth-intro{background:var(--brun);color:var(--blanc);border-radius:36px;padding:clamp(28px,4vw,56px);display:flex;flex-direction:column;gap:22px;position:relative;overflow:hidden}
.nz-auth-intro::after{content:"";position:absolute;right:-90px;bottom:-90px;width:260px;height:260px;border-radius:50%;background:var(--stage);opacity:.55}
.nz-auth-intro>*{position:relative;z-index:1}
.nz-auth-intro .kicker{color:var(--sage)}
.nz-auth-intro h1{font-size:clamp(36px,4.2vw,58px);max-width:13ch;text-wrap:balance}
.nz-auth-intro .lead{color:#D9D5C8;margin:0}
.nz-points{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:14px}
.nz-points li{display:flex;gap:14px;align-items:flex-start;font-weight:300}
.nz-points li strong{display:block;font-weight:600;color:#fff}
.nz-points .dot{display:grid;place-items:center;width:38px;height:38px;flex:none;border-radius:50%;background:var(--bordeaux);color:#fff}
.nz-points .dot svg{width:18px;height:18px}
.nz-auth-card{padding:clamp(24px,3.4vw,48px);display:grid;gap:18px;align-content:start;border-radius:36px}
.nz-auth-card h2{font-size:clamp(28px,3vw,38px)}
.nz-auth-card form{display:grid;gap:16px}
.nz-auth-card .two{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.nz-auth-card input:not([type=checkbox]){width:100%;min-height:52px;padding:12px 16px;border:1px solid var(--field-border);border-radius:14px;background:#fff;color:var(--ink);font:400 17px var(--font)}
.nz-auth-card input:focus{border-color:var(--bordeaux);outline:none;box-shadow:0 0 0 3px #8C3D2033}
.nz-auth-card .btn{width:100%}
.nz-auth-card .feedback{margin:0}
.nz-auth-card .check a,.nz-auth-links a{color:var(--bordeaux);font-weight:500}
.nz-auth-card .code-input{font-size:30px;letter-spacing:10px;text-align:center;max-width:260px}
.nz-auth-links{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 18px;font-size:15px;padding-top:4px;border-top:1px solid var(--line)}
.nz-auth-links p{margin-top:12px}
.nz-pw{position:relative}
.nz-pw input{padding-right:110px!important}
.nz-pw button{position:absolute;right:8px;top:50%;transform:translateY(-50%);border:0;background:var(--blanc);color:var(--brun);border-radius:999px;padding:8px 14px;font:500 14px var(--font);cursor:pointer}
.nz-legacy{background:var(--blanc);border-radius:16px;padding:14px 16px;font-size:14px;font-weight:300}
.nz-legacy strong{font-weight:600}
.nz-legacy a{color:var(--bordeaux);font-weight:500}
@media(max-width:860px){
 .nz-auth{padding-top:8px}
 .nz-auth-grid{grid-template-columns:1fr}
 .nz-auth-intro{border-radius:28px;padding:26px 24px;gap:14px}
 .nz-auth-intro h1{font-size:clamp(32px,8.5vw,44px)}
 .nz-auth-intro::after{width:160px;height:160px;right:-60px;bottom:-60px}
 .nz-auth.short .nz-points,.nz-auth.short .nz-auth-intro .lead{display:none}
 .nz-auth-card{border-radius:28px;padding:24px 20px}
 .nz-auth-card .two{grid-template-columns:1fr}
}
@media(max-width:720px){.shell.nz-auth-grid{width:calc(100% - 28px)}}
</style>`;
const nzFeedback = (text, error = false) => text ? `<div class="feedback${error ? ' error' : ''}" role="${error ? 'alert' : 'status'}">${escapeHtml(text)}</div>` : '';
const nzNextField = next => next ? `<input type="hidden" name="suite" value="${escapeHtml(next)}">` : '';
const nzPoints = [
  ['check', 'Gratuit, sans engagement', 'Créer votre profil ne coûte rien. Vous fixez vous-même votre rémunération.'],
  ['chat', 'Les demandes des familles', 'Fiançailles, dot : les familles vous écrivent depuis votre fiche.'],
  ['lock', 'Paiement protégé', 'Les familles paient sur Mon Nzonzi : vous êtes payé après la cérémonie.'],
];
// Mot de passe : bouton « Afficher » (sans JavaScript, le champ reste masqué et fonctionne normalement).
const nzPassword = (label, autocomplete, hint = '') => `<label class="field"><span>${label}${hint ? ` <span class="optional">${hint}</span>` : ''}</span><span class="nz-pw"><input name="mot_de_passe" type="password" ${autocomplete === 'new-password' ? `minlength="${NZ_PASSWORD_MIN}" ` : ''}maxlength="200" autocomplete="${autocomplete}" required><button type="button" class="nz-show" hidden>Afficher</button></span></label>`;
const nzScript = `<script>
for (const b of document.querySelectorAll('.nz-show')) { b.hidden = false; b.addEventListener('click', () => { const i = b.previousElementSibling; const show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'Masquer' : 'Afficher'; }); }
</script>`;
function nzPage(title, { kicker = 'Espace nzonzi', heading, lead = '', short = false, seo = null }, card) {
  return layout(title, `<main class="nz-auth${short ? ' short' : ''}" id="main"><div class="shell nz-auth-grid">
  <section class="nz-auth-intro" aria-label="Mon Nzonzi">
    <p class="kicker">${kicker}</p>
    <h1>${heading}</h1>
    ${lead ? `<p class="lead">${lead}</p>` : ''}
    <ul class="nz-points">${nzPoints.map(([glyph, title, text]) => `<li><span class="dot">${icon(glyph)}</span><span><strong>${title}</strong>${text}</span></li>`).join('')}</ul>
  </section>
  <section class="panel nz-auth-card">${card}</section>
</div></main>${nzCss}${nzScript}`, { seo });
}
const legacyNote = next => `<p class="nz-legacy"><strong>Vous aviez déjà un espace nzonzi</strong> (connexion par code reçu par email) ? Créez votre mot de passe une seule fois avec la <strong>même adresse email</strong> : vous retrouvez votre profil et vos demandes. <a href="${escapeHtml(nzWithNext('/partenaire/inscription', next))}">Créer mon mot de passe</a></p>`;

// Seule page de l'espace nzonzi ouverte à Google (« Devenir nzonzi ») : elle ne contient aucune donnée de compte.
const signupSeo = { path: '/partenaire/inscription', fullTitle: 'Devenir nzonzi : créer mon profil gratuitement · Mon Nzonzi', description: 'Vous portez la parole des familles aux fiançailles et à la dot ? Créez votre profil gratuitement, fixez votre prix et recevez les demandes des familles.', jsonLd: [
  breadcrumbs([['Accueil', '/'], ['Devenir nzonzi', '/partenaire/inscription']]),
] };
function nzSignupPage(state = {}) {
  const v = state.values || {};
  return nzPage('Créer mon compte nzonzi', { heading: 'Rejoignez <strong>Mon Nzonzi</strong>', lead: 'Créez votre compte en une minute, puis votre profil. Il est publié dans l’annuaire après une vérification par notre équipe.', seo: state.error ? null : signupSeo }, `
    <div><h2>Créer mon <strong>compte</strong></h2><p class="note">Déjà inscrit ? <a class="link" href="${escapeHtml(nzWithNext('/partenaire/connexion', state.next))}">Me connecter</a></p></div>
    ${nzFeedback(state.error, true)}
    <form method="post" action="/partenaire/inscription">${nzNextField(state.next)}
      <div class="two">
        <label class="field">Prénom<input name="prenom" maxlength="80" autocomplete="given-name" required value="${escapeHtml(v.firstName || '')}"></label>
        <label class="field">Nom<input name="nom" maxlength="80" autocomplete="family-name" required value="${escapeHtml(v.lastName || '')}"></label>
      </div>
      <label class="field">Votre email<input name="email" type="email" maxlength="200" autocomplete="email" required value="${escapeHtml(v.email || '')}"></label>
      ${nzPassword('Mot de passe', 'new-password', `(${NZ_PASSWORD_MIN} caractères minimum)`)}
      <label class="check"><input type="checkbox" name="accord" value="oui" required${v.consent ? ' checked' : ''}><span>J’accepte les <a href="/cgu" target="_blank">conditions d’utilisation</a> et la <a href="/confidentialite" target="_blank">politique de confidentialité</a>.</span></label>
      <button class="btn" type="submit">Créer mon compte ${icon('arrow')}</button>
      <p class="note">Vérifiez bien votre adresse email : c’est là que nous vous écrirons.</p>
    </form>
    <script>
    // Suivi des inscriptions (admin) : signale une seule fois que la personne a commencé à remplir. Rien de ce qu’elle tape n’est envoyé.
    (() => { const f = document.querySelector('form[action="/partenaire/inscription"]'); let sent = false; if (f) f.addEventListener('input', () => { if (sent) return; sent = true; fetch('/partenaire/suivi', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"etape":"debut"}', keepalive: true }).catch(() => {}); }); })();
    </script>
    <p class="note">Vous cherchez un nzonzi pour votre famille ? <a class="link" href="/famille/inscription">Espace famille</a></p>`);
}
function nzLoginPage(state = {}) {
  return nzPage('Connexion à mon espace nzonzi', { heading: 'Bon retour <strong>parmi nous</strong>', lead: 'Retrouvez votre profil, les demandes des familles et vos paiements.', short: true }, `
    <div><h2>Me <strong>connecter</strong></h2><p class="note">Pas encore de compte ? <a class="link" href="${escapeHtml(nzWithNext('/partenaire/inscription', state.next))}">Créer mon compte nzonzi</a></p></div>
    ${nzFeedback(state.notice)}${nzFeedback(state.error, true)}
    <form method="post" action="/partenaire/connexion">${nzNextField(state.next)}
      <label class="field">Votre email<input name="email" type="email" maxlength="200" autocomplete="email" required value="${escapeHtml(state.email || '')}"></label>
      ${nzPassword('Mot de passe', 'current-password')}
      <button class="btn" type="submit">Me connecter ${icon('arrow')}</button>
    </form>
    <div class="nz-auth-links"><p><a href="${escapeHtml(nzWithNext('/partenaire/mot-de-passe-oublie', state.next))}">Mot de passe oublié ?</a></p><p><a href="${escapeHtml(nzWithNext('/partenaire/inscription', state.next))}">Créer mon compte</a></p></div>
    ${legacyNote(state.next)}`);
}
function nzCodePage(state = {}) {
  return nzPage('Confirmer mon adresse email', { heading: 'Plus qu’une <strong>étape</strong>', lead: 'Confirmez votre adresse email : c’est là que vous recevrez les demandes des familles.', short: true }, `
    <div><h2>Confirmer mon <strong>adresse</strong></h2></div>
    ${nzFeedback(state.notice || `Nous avons envoyé un code à 6 chiffres à ${state.email}. Il est valable 15 minutes. Pensez à regarder dans les indésirables.`)}${nzFeedback(state.error, true)}
    <form method="post" action="/partenaire/code">${nzNextField(state.next)}<input type="hidden" name="email" value="${escapeHtml(state.email || '')}">
      <label class="field">Code reçu par email<input class="code-input" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
      <button class="btn" type="submit">Confirmer ${icon('arrow')}</button>
    </form>
    <form method="post" action="/partenaire/code">${nzNextField(state.next)}<input type="hidden" name="email" value="${escapeHtml(state.email || '')}"><input type="hidden" name="action" value="renvoyer">
      <button class="btn secondary" type="submit">Renvoyer un code</button>
    </form>
    <div class="nz-auth-links"><p><a href="${escapeHtml(nzWithNext('/partenaire/inscription', state.next))}">Changer d’adresse email</a></p></div>`);
}
function nzForgotPage(state = {}) {
  return nzPage('Mot de passe oublié', { heading: 'Mot de passe <strong>oublié ?</strong>', lead: 'Pas de souci : un code par email suffit pour en choisir un nouveau.', short: true }, `
    <div><h2>Recevoir un <strong>code</strong></h2></div>
    ${nzFeedback(state.error, true)}
    <p>Indiquez l’email de votre compte nzonzi : nous vous envoyons un code pour choisir un nouveau mot de passe.</p>
    <form method="post" action="/partenaire/mot-de-passe-oublie">${nzNextField(state.next)}
      <label class="field">Votre email<input name="email" type="email" maxlength="200" autocomplete="email" required value="${escapeHtml(state.email || '')}"></label>
      <button class="btn" type="submit">Recevoir un code ${icon('arrow')}</button>
    </form>
    <div class="nz-auth-links"><p><a href="${escapeHtml(nzWithNext('/partenaire/connexion', state.next))}">Retour à la connexion</a></p></div>`);
}
function nzResetPage(state = {}) {
  return nzPage('Nouveau mot de passe', { heading: 'Nouveau <strong>mot de passe</strong>', lead: 'Saisissez le code reçu par email et choisissez votre nouveau mot de passe.', short: true }, `
    <div><h2>Choisir un nouveau <strong>mot de passe</strong></h2></div>
    ${nzFeedback(state.notice || `Si un compte nzonzi existe avec l’adresse ${state.email}, un code à 6 chiffres vient de lui être envoyé. Il est valable 15 minutes.`)}${nzFeedback(state.error, true)}
    <form method="post" action="/partenaire/nouveau-mot-de-passe">${nzNextField(state.next)}<input type="hidden" name="email" value="${escapeHtml(state.email || '')}">
      <label class="field">Code reçu par email<input class="code-input" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
      ${nzPassword('Nouveau mot de passe', 'new-password', `(${NZ_PASSWORD_MIN} caractères minimum)`)}
      <button class="btn" type="submit">Enregistrer et me connecter ${icon('arrow')}</button>
    </form>
    <div class="nz-auth-links"><p><a href="${escapeHtml(nzWithNext('/partenaire/mot-de-passe-oublie', state.next))}">Renvoyer un code</a></p></div>`);
}

// ——— Routes /partenaire/inscription, /connexion, /code, /mot-de-passe-oublie, /nouveau-mot-de-passe, /deconnexion ———
export const NZONZI_AUTH_PATHS = ['/partenaire/inscription', '/partenaire/connexion', '/partenaire/code', '/partenaire/mot-de-passe-oublie', '/partenaire/nouveau-mot-de-passe', '/partenaire/deconnexion'];
export const nzonziLoginPath = next => next === '/partenaire/profil' ? nzWithNext('/partenaire/inscription', next) : '/partenaire/connexion';
export async function nzonziAuthRoute(request, env, path) {
  const url = new URL(request.url);
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  if (!isRead && request.method !== 'POST') return new Response(null, { status: 405, headers: nzHeaders() });
  const show = (html, status = 200, cookie) => nzResponse(request.method === 'HEAD' ? null : html, status, cookie);
  if (!env.DB || !mailEnabled(env)) return show(nzPage('Espace nzonzi', { heading: 'Espace nzonzi', lead: 'Les inscriptions ouvrent très bientôt.' }, '<p>Revenez dans quelques jours, ou écrivez-nous à <a class="link" href="mailto:contact@mon-nzonzi.fr">contact@mon-nzonzi.fr</a>.</p>'), 503);
  let form = new URLSearchParams();
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return show(nzPage('Action refusée', { heading: 'Action refusée' }, '<p>Origine de la demande non autorisée.</p>'), 403);
    if (!(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) return new Response(null, { status: 415, headers: nzHeaders() });
    const raw = await request.text();
    if (raw.length > 4000) return new Response(null, { status: 413, headers: nzHeaders() });
    form = new URLSearchParams(raw);
  }
  const get = (name, max) => (form.get(name) || '').trim().slice(0, max);
  const next = nzSafeNext(request.method === 'POST' ? form.get('suite') : url.searchParams.get('suite'));
  const emailIn = (request.method === 'POST' ? get('email', 200) : (url.searchParams.get('email') || '').trim().slice(0, 200)).toLowerCase();
  const after = next || '/partenaire';
  try {
    if (path === '/partenaire/deconnexion') {
      if (request.method !== 'POST') return nzRedirect('/partenaire');
      const token = nzReadCookie(request);
      await forgetDevicePush(env, request, 'nzonzi');
      if (token) await env.DB.prepare('DELETE FROM nzonzi_sessions WHERE token_hash = ?').bind(await familySha256(token)).run();
      return nzRedirect('/partenaire/connexion?ok=deconnexion', nzClearCookie);
    }
    const account = await nzonziSession(request, env);
    // Déjà connecté : inutile de repasser par la connexion.
    if (account && ['/partenaire/inscription', '/partenaire/connexion'].includes(path)) return nzRedirect(after);

    if (path === '/partenaire/inscription') {
      if (isRead) {
        const response = show(nzSignupPage({ next, values: { email: emailIn } }));
        response.headers.set('X-Robots-Tag', catalogHeaders['X-Robots-Tag']);
        return response;
      }
      const values = { firstName: get('prenom', 80), lastName: get('nom', 80), email: emailIn, consent: form.get('accord') === 'oui' };
      const password = String(form.get('mot_de_passe') || '');
      const error = message => show(nzSignupPage({ next, values, error: message }), 400);
      if (!values.firstName || !values.lastName) return error('Indiquez votre prénom et votre nom.');
      const badEmail = emailProblem(values.email);
      if (badEmail) return error(badEmail);
      const weak = passwordProblem(password, values.email);
      if (weak) return error(weak);
      if (!values.consent) return error('Cochez la case pour accepter les conditions d’utilisation.');
      if (!signupOpenFor(env, values.email)) return error('Les inscriptions ne sont pas encore ouvertes pour cette adresse. Écrivez-nous à contact@mon-nzonzi.fr.');
      const name = values.firstName + ' ' + values.lastName;
      const now = new Date().toISOString();
      const find = () => env.DB.prepare('SELECT id, email, name, password_hash, verified_at, failed_logins, locked_until FROM nzonzi_accounts WHERE email = ?').bind(values.email).first();
      let existing = await find();
      if (!existing?.verified_at) {
        // Nzonzi déjà inscrit avec l'ancienne connexion : le compte reprend son identifiant (profil, demandes, paiements), après un code.
        const id = existing?.id || await legacyNzonziId(env, values.email) || 'nz-' + crypto.randomUUID();
        const proof = await nzNeedsCode(env, id);
        if (!proof && !await signupAllowed(env, request, id, NZ_CODES)) return error(SIGNUP_LIMIT_TEXT);
        const hash = await hashPassword(password);
        const saved = existing
          ? await env.DB.prepare('UPDATE nzonzi_accounts SET name = ?, password_hash = ?, updated_at = ? WHERE id = ? AND verified_at IS NULL').bind(name, hash, now, id).run()
          : await env.DB.prepare('INSERT INTO nzonzi_accounts (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING').bind(id, values.email, name, hash, now, now).run();
        if (familyChanges(saved)) {
          if (!proof) return await nzActivate(env, request, { id, email: values.email, name }, next);
          await rememberLanguage(env, request, values.email);
          const result = await sendCode(env, request, { id, email: values.email, name: values.firstName }, 'verify', '', NZ_CODES);
          if (result === 'failed') return error('L’email n’a pas pu être envoyé. Réessayez dans quelques minutes.');
          if (result === 'limit') return error('Trop de codes demandés. Réessayez demain ou écrivez-nous.');
          return nzRedirect(nzWithNext('/partenaire/code?email=' + encodeURIComponent(values.email), next));
        }
        // Bouton touché deux fois : le compte vient d'être créé par l'autre envoi.
        existing = await find();
      }
      // Adresse déjà inscrite : avec le bon mot de passe, la personne est simplement connectée ; sinon, la page de connexion.
      if (existing?.verified_at && await nzPasswordCheck(env, existing, password) === 'ok') return nzRedirect(after, await nzOpenSession(env, existing.id));
      return nzRedirect(nzWithNext('/partenaire/connexion?ok=existe&email=' + encodeURIComponent(values.email), next));
    }

    if (path === '/partenaire/code') {
      if (!emailPattern.test(emailIn)) return nzRedirect(nzWithNext('/partenaire/inscription', next));
      const row = await env.DB.prepare('SELECT id, email, name, verified_at FROM nzonzi_accounts WHERE email = ?').bind(emailIn).first();
      // Liens des anciens emails de relance : sans profil à protéger, le code ne sert plus, la connexion suffit.
      if ((isRead || form.get('action') === 'renvoyer') && row && !row.verified_at && !await nzNeedsCode(env, row.id)) return nzRedirect(nzWithNext('/partenaire/connexion?ok=sans-code&email=' + encodeURIComponent(row.email), next));
      if (isRead) return show(nzCodePage({ next, email: emailIn }));
      if (form.get('action') === 'renvoyer') {
        const result = row && !row.verified_at ? await sendCode(env, request, { ...row, name: row.name.split(' ')[0] }, 'verify', '', NZ_CODES) : 'sent';
        const notice = { sent: 'Un nouveau code vient de partir. Seul le dernier code reçu est valable.', recent: 'Un code vient déjà de partir. Patientez une minute avant d’en demander un autre.' }[result];
        return show(nzCodePage({ next, email: emailIn, notice, error: notice ? '' : result === 'limit' ? 'Trop de codes demandés. Réessayez demain.' : 'L’email n’a pas pu être envoyé. Réessayez.' }), notice ? 200 : 429);
      }
      if (!row || row.verified_at || !await useCode(env, row.id, 'verify', get('code', 6), '', NZ_CODES.table)) return show(nzCodePage({ next, email: emailIn, error: 'Code incorrect ou expiré. Vérifiez le dernier email reçu, ou demandez un nouveau code.' }), 400);
      return await nzActivate(env, request, row, next);
    }

    if (path === '/partenaire/connexion') {
      if (isRead) return show(nzLoginPage({ next, email: emailIn, notice: { deconnexion: 'Vous êtes déconnecté. À bientôt !', existe: ACCOUNT_EXISTS_TEXT, 'sans-code': NO_CODE_TEXT }[url.searchParams.get('ok')] || '' }));
      const password = String(form.get('mot_de_passe') || '');
      const error = (message, status = 400) => show(nzLoginPage({ next, email: emailIn, error: message }), status);
      const wrong = 'Email ou mot de passe incorrect.';
      const row = emailPattern.test(emailIn) ? await env.DB.prepare('SELECT id, email, name, password_hash, verified_at, failed_logins, locked_until FROM nzonzi_accounts WHERE email = ?').bind(emailIn).first() : null;
      if (!row) { await hashPassword(password); return error(wrong); }
      const check = await nzPasswordCheck(env, row, password);
      if (check === 'locked') return error(`Trop d’essais. Réessayez dans ${NZ_LOCK_MINUTES} minutes, ou choisissez un nouveau mot de passe avec « Mot de passe oublié ».`, 429);
      if (check !== 'ok') return error(wrong);
      if (!row.verified_at) {
        // Compte d'avant le 02/01/2027 resté à l'étape du code : ouvert maintenant, sauf s'il reprend un ancien profil.
        if (!await nzNeedsCode(env, row.id)) return await nzActivate(env, request, row, next);
        await sendCode(env, request, { ...row, name: row.name.split(' ')[0] }, 'verify', '', NZ_CODES);
        return nzRedirect(nzWithNext('/partenaire/code?email=' + encodeURIComponent(row.email), next));
      }
      return nzRedirect(after, await nzOpenSession(env, row.id));
    }

    if (path === '/partenaire/mot-de-passe-oublie') {
      if (isRead) return show(nzForgotPage({ next, email: emailIn }));
      if (!emailPattern.test(emailIn)) return show(nzForgotPage({ next, email: emailIn, error: 'Vérifiez votre adresse email.' }), 400);
      const row = await env.DB.prepare('SELECT id, email, name FROM nzonzi_accounts WHERE email = ?').bind(emailIn).first();
      // Même réponse que l'adresse ait un compte ou non.
      if (row) await sendCode(env, request, { ...row, name: row.name.split(' ')[0] }, 'reset', '', NZ_CODES);
      else if (await legacyNzonziId(env, emailIn)) {
        // Nzonzi inscrit avec l'ancienne connexion par code : il n'a pas encore de mot de passe, on lui explique par email.
        await sendMail(env, { to: [emailIn], subject: 'Créez votre mot de passe Mon Nzonzi', text: `Bonjour,\n\nL’espace nzonzi de Mon Nzonzi fonctionne maintenant avec un mot de passe. Créez le vôtre une seule fois, avec cette même adresse email : vous retrouverez votre profil, vos demandes et vos paiements.\n\n${url.origin}/partenaire/inscription?email=${encodeURIComponent(emailIn)}\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez cet email.\n\nL’équipe Mon Nzonzi` });
      }
      return nzRedirect(nzWithNext('/partenaire/nouveau-mot-de-passe?email=' + encodeURIComponent(emailIn), next));
    }

    if (path === '/partenaire/nouveau-mot-de-passe') {
      if (!emailPattern.test(emailIn)) return nzRedirect(nzWithNext('/partenaire/mot-de-passe-oublie', next));
      if (isRead) return show(nzResetPage({ next, email: emailIn }));
      const password = String(form.get('mot_de_passe') || '');
      const error = message => show(nzResetPage({ next, email: emailIn, error: message }), 400);
      const weak = passwordProblem(password, emailIn);
      if (weak) return error(weak);
      const row = await env.DB.prepare('SELECT id FROM nzonzi_accounts WHERE email = ?').bind(emailIn).first();
      if (!row || !await useCode(env, row.id, 'reset', get('code', 6), '', NZ_CODES.table)) return error('Code incorrect ou expiré. Vérifiez le dernier email reçu, ou demandez un nouveau code.');
      await env.DB.prepare('UPDATE nzonzi_accounts SET password_hash = ?, verified_at = COALESCE(verified_at, ?), failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?').bind(await hashPassword(password), new Date().toISOString(), new Date().toISOString(), row.id).run();
      // Toutes les anciennes sessions sont fermées.
      await env.DB.prepare('DELETE FROM nzonzi_sessions WHERE account_id = ?').bind(row.id).run();
      await forgetAccountPush(env, 'nzonzi', row.id);
      return nzRedirect(after, await nzOpenSession(env, row.id));
    }
  } catch {
    return show(nzPage('Service indisponible', { heading: 'Service momentanément <strong>indisponible</strong>' }, '<p>Réessayez dans quelques minutes.</p><p><a class="link" href="/partenaire/connexion">Espace nzonzi</a></p>'), 503);
  }
  return nzRedirect('/partenaire');
}
