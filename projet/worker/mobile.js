import { escapeHtml, icon, layout, sha256 } from './catalog.js';

// Version téléphone façon application (maquette A choisie par le propriétaire le 29/12/2026).
// Sur un écran de 720 px ou moins : barre de menu en bas, listes compactes, écrans courts. L'ordinateur ne change pas.
// - layout (catalog.js) laisse le repère APP_NAV à la fin des pages ; withAppNav (appelé par index.js, avant la traduction)
//   le remplace par la barre de menu et ajoute à <body> les classes app-… utilisées par mobileCss.
// - Le rôle vient seulement de la présence d'un cookie de session : il choisit les liens affichés, il ne donne aucun droit.
//   Chaque page vérifie elle-même la session.
// - /menu (« Profil ») regroupe les réglages, les langues et les liens du bas de page.
export const APP_NAV = '<!--app-nav-->';

// Essai privé : tant que APP_PUBLIC vaut false, seul un téléphone passé par le lien d'essai voit cette version ;
// tous les autres visiteurs gardent le site habituel. Pour l'ouvrir à tous : APP_PUBLIC = true.
// Lien d'essai : /essai/<code> (30 jours, seule l'empreinte du code est ici) ; /essai/fin revient au site habituel.
// L'essai change seulement l'affichage : il ne donne aucun droit et les pages vérifient toujours la session.
export const APP_PUBLIC = false;
const APP_TEST_HASH = 'c5ff39732d92bdce6b6939e7bf087cd13892f351b877ac6fa5a4c4a6fefde62f';
const appTestCookie = (value, age) => `mnz_essai=${value}; Max-Age=${age}; Path=/; HttpOnly; Secure; SameSite=Lax`;
const appTestCode = async code => code.length < 100 && await sha256(code) === APP_TEST_HASH;
export async function appEnabled(request) {
  if (APP_PUBLIC) return true;
  const code = /(?:^|;\s*)mnz_essai=([\w-]+)/.exec(request.headers.get('Cookie') || '')?.[1];
  return Boolean(code) && appTestCode(code);
}
export async function appTestRoute(request) {
  const code = /^\/essai\/([\w-]+)$/.exec(new URL(request.url).pathname)?.[1];
  if (!code || request.method !== 'GET') return null;
  const redirect = cookie => new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': cookie, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' } });
  if (code === 'fin') return redirect(appTestCookie('', 0));
  return await appTestCode(code) ? redirect(appTestCookie(code, 30 * 86400)) : null;
}
// Photos dont la source reste à confirmer : servies seulement avec l'essai.
export const appHiddenPhoto = async (request, path) => path.startsWith('/assets/photo-') && !await appEnabled(request);

const appHasCookie = (request, name) => new RegExp('(?:^|;\\s*)' + name + '=[^;\\s]').test(request.headers.get('Cookie') || '');
export function appRole(request, path = new URL(request.url).pathname) {
  // Connexion, inscription, mot de passe oublié : pas encore de session.
  if (/^\/partenaire(\/profil)?\/?$/.test(path)) return 'nzonzi';
  if (/^\/famille(\/(profil|preparation|messages)(\/.*)?)?\/?$/.test(path)) return 'famille';
  if (appHasCookie(request, 'mnz_famille')) return 'famille';
  return appHasCookie(request, 'mnz_nzonzi') ? 'nzonzi' : 'visiteur';
}
function appView(path, html) {
  if (path === '/') return 'accueil';
  if (path === '/nzonzi') return 'annuaire';
  if (html.includes('class="contact-bar')) return 'fiche';
  if (/^\/echange\//.test(path) && html.includes('panel talk-page"')) return 'echange';
  if (path === '/menu') return 'menu';
  if (/^\/partenaire(\/profil)?$/.test(path) || /^\/famille(\/(profil|preparation|messages)(\/.*)?)?$/.test(path)) return 'espace';
  return 'page';
}
function appTabs(role, path, html) {
  // Nombre de choses à faire : repris des onglets de l'espace ouvert.
  const count = /class="count"[^>]*>(\d+)</.exec(html)?.[1] || '';
  const prep = path.startsWith('/famille/preparation');
  const messages = path === '/famille/messages' || path.startsWith('/echange/');
  const tabs = role === 'nzonzi'
    ? [['home', 'Accueil', '/partenaire', path === '/partenaire'], ['inbox', 'Demandes', '/partenaire#demandes', false, count], ['card', 'Paiements', '/partenaire#paiements', false], ['user', 'Profil', '/menu', path === '/menu' || path === '/partenaire/profil']]
    : [['home', 'Accueil', '/', path === '/' || path.startsWith('/nzonzi')], ['list', 'Préparation', '/famille/preparation', prep, count], ['mail', 'Messages', '/famille/messages', messages], ['user', 'Profil', '/menu', path === '/menu' || path === '/famille' || path === '/famille/profil']];
  return `<nav class="tabbar" aria-label="Menu de l’application">${tabs.map(([name, label, href, current, n]) => `<a href="${href}"${current ? ' aria-current="page"' : ''}><span class="tab-icon">${icon(name)}${n ? `<span class="tab-count" aria-label="${n} à faire">${n}</span>` : ''}</span>${label}</a>`).join('')}</nav>${role === 'nzonzi' && path === '/partenaire' ? APP_TABS_SCRIPT : ''}`;
}
// Espace nzonzi : Demandes et Paiements sont des parties de la même page, l'onglet actif suit l'adresse (#demandes…).
const APP_TABS_SCRIPT = `<script>(()=>{const tabs=[...document.querySelectorAll('.tabbar a')];const mark=()=>{const h=location.hash;const t=/^#demande/.test(h)?1:h==='#paiements'?2:0;tabs.forEach((a,i)=>i===t?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));};addEventListener('hashchange',mark);mark();})();</script>`;

export async function withAppNav(request, response) {
  if (!response.body || !(response.headers.get('Content-Type') || '').startsWith('text/html')) return response;
  const html = await response.text();
  if (!html.includes(APP_NAV)) return new Response(html, response);
  if (!await appEnabled(request)) return new Response(html.replace(APP_NAV, ''), response);
  const raw = new URL(request.url).pathname;
  const path = raw.length > 1 && raw.endsWith('/') ? raw.slice(0, -1) : raw;
  const role = appRole(request, path);
  const view = appView(path, html);
  // Fiche et conversation : leur propre barre (Contacter, écrire un message) prend la place du menu.
  const bar = view === 'fiche' || view === 'echange' ? '' : appTabs(role, path, html);
  return new Response(html.replace('content="width=device-width, initial-scale=1"', 'content="width=device-width, initial-scale=1, viewport-fit=cover"')
    .replace('</head>', () => `<style>${mobileCss}</style>\n</head>`).replace('<body>', `<body class="app app-${view} app-${role}">`).replace(APP_NAV, () => bar), response);
}

// Page /menu : « Profil » de la barre du bas. person : { name, slug } du compte connecté, ou null.
export function menuPage({ role, person = null, shop = false }) {
  const row = (name, label, href) => `<li><a href="${href}">${icon(name)}<span>${label}</span>${icon('next')}</a></li>`;
  const group = (title, rows) => `<section><h2>${title}</h2><ul class="menu-list">${rows.filter(Boolean).join('')}</ul></section>`;
  const logout = action => `<li><form method="post" action="${action}"><button type="submit">${icon('out')}<span>Se déconnecter</span></button></form></li>`;
  const account = role === 'famille'
    ? group('Espace famille', [row('list', 'Mes demandes', '/famille#demandes'), row('user', 'Mes informations', '/famille/profil'), row('bell', 'Notifications', '/famille#app'), logout('/famille/deconnexion')])
    : role === 'nzonzi'
      ? group('Espace nzonzi', [person?.slug && row('eye', 'Voir ma fiche publique', '/nzonzi/' + encodeURIComponent(person.slug)), row('user', 'Modifier mon profil', '/partenaire/profil'), row('bell', 'Notifications', '/partenaire#app'), row('search', 'Voir les nzonzi', '/'), logout('/partenaire/deconnexion')])
      : `<section class="menu-start"><a class="btn" href="/famille/connexion">Je suis une famille</a><a class="btn secondary" href="/partenaire/connexion">Je suis nzonzi</a>
      <p class="note">Pas encore de compte ? <a href="/famille/inscription">Famille</a> · <a href="/partenaire/inscription">Nzonzi</a></p></section>`;
  const languages = [['fr', 'Français'], ['en', 'English'], ['de', 'Deutsch'], ['nl', 'Nederlands']];
  return layout('Profil', `<main class="space menu-page" id="main"><div class="shell">
  <div class="space-head"><h1>${person?.name ? escapeHtml(person.name) : 'Profil'}</h1></div>
  ${account}
  <section><h2>Langue du site</h2><p class="menu-languages">${languages.map(([code, name]) => `<a href="/langue/${code}?retour=/menu" lang="${code}" hreflang="${code}">${name}</a>`).join('')}</p></section>
  ${group('Découvrir', [shop && row('gift', 'Boutique', '/boutique'), row('list', 'Blog', '/blog'), row('help', 'Questions fréquentes', '/faq'), row('eye', 'À propos', '/a-propos')])}
  ${group('Aide et informations', [row('mail', 'Contactez-nous', '/contact'), row('shield', 'Confidentialité', '/confidentialite'), row('lock', 'Gérer mes cookies', '/confidentialite#cookies'), row('check', 'Conditions d’utilisation', '/cgu'), row('home', 'Mentions légales', '/mentions-legales'), !APP_PUBLIC && row('out', 'Quitter la version d’essai', '/essai/fin')])}
</div></main>`);
}

// Toujours dans la page : ce que seule la version téléphone montre reste caché ailleurs.
export const mobileHidden = `
.m-only,.tabbar,.contact-bar,.form-steps,.step-head,.step-nav{display:none}
`;
// Ajouté par withAppNav.
const mobileCss = `
.menu-page .shell{max-width:620px}
.menu-page section{margin-top:26px}
.menu-page h2{font-size:18px;font-weight:600;margin:0 0 10px}
.menu-list{list-style:none;margin:0;padding:2px 18px;background:var(--card);border:1px solid var(--line);border-radius:22px}
.menu-list li+li{border-top:1px solid var(--line)}
.menu-list form{display:block;margin:0;padding:0}
.menu-list a,.menu-list button{display:flex;align-items:center;gap:14px;width:100%;min-height:58px;padding:0;border:0;background:none;color:var(--ink);font:400 17px/1.3 var(--font);text-align:left;text-decoration:none;cursor:pointer}
.menu-list span{flex:1}
.menu-list svg:first-child{width:22px;height:22px;color:var(--bordeaux)}
.menu-list span+svg{width:18px;height:18px;color:var(--olive)}
.menu-languages{display:flex;flex-wrap:wrap;gap:8px}
.menu-languages a{display:inline-flex;align-items:center;min-height:46px;padding:0 18px;border-radius:15px;border:1px solid var(--line);background:var(--card);text-decoration:none}
html[lang=fr] .menu-languages [lang=fr],html[lang=en] .menu-languages [lang=en],html[lang=de] .menu-languages [lang=de],html[lang=nl] .menu-languages [lang=nl]{background:var(--ink);border-color:var(--ink);color:var(--paper)}
.menu-start{display:grid;gap:10px}
.talk-list{list-style:none;margin:0;padding:2px 18px;background:var(--card);border:1px solid var(--line);border-radius:22px}
.talk-list li+li{border-top:1px solid var(--line)}
.talk-list a{display:grid;grid-template-columns:54px minmax(0,1fr) auto;gap:2px 14px;align-items:center;padding:14px 0;text-decoration:none}
.talk-list .initials{grid-row:1/3;display:grid;place-items:center;width:54px;height:54px;border-radius:18px;background:var(--olive);color:#fff;font-size:18px;font-weight:500}
.talk-list strong{font-size:18px;font-weight:600;align-self:end}
.talk-list time{font-size:14px;color:var(--muted);align-self:end}
.talk-list .last{grid-column:2/4;align-self:start;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--muted);font-size:16px}
@media(min-width:721px){.form-step[hidden]{display:grid!important}.form-step{display:grid;gap:14px}}
@media(max-width:720px){
@view-transition{navigation:auto}
.app{padding-bottom:calc(78px + env(safe-area-inset-bottom));-webkit-tap-highlight-color:transparent}
.app .m-only{display:flex}
.app .lang-switch{display:none}
.app .btn{border-radius:18px}
.app h1,.app h1 strong{font-weight:600}
.app h2{font-weight:500}
.app .panel,.app .card{border-color:transparent}
.app.app-famille .nav-login,.app.app-nzonzi .nav-login{display:none}
.app .consent{bottom:calc(88px + env(safe-area-inset-bottom))}
.app-accueil .site-header,.app-annuaire .site-header{background:var(--blanc)}
/* Barre de menu en bas */
.tabbar{position:fixed;z-index:30;left:0;right:0;bottom:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));padding:7px 8px calc(9px + env(safe-area-inset-bottom));background:var(--card);border-top:1px solid var(--line);view-transition-name:tabbar}
.tabbar a{display:flex;flex-direction:column;align-items:center;gap:3px;min-height:52px;color:var(--muted);font-size:13px;line-height:1.3;text-decoration:none;white-space:nowrap}
.tab-icon{position:relative;display:grid;place-items:center;width:58px;height:31px;border-radius:16px}
.tab-icon svg{width:23px;height:23px}
.tabbar [aria-current]{color:var(--bordeaux);font-weight:600}
.tabbar [aria-current] .tab-icon{background:#F3E1D8}
.tab-count{position:absolute;top:-2px;right:7px;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:var(--bordeaux);color:#fff;font-size:12px;font-weight:600;line-height:18px;text-align:center}
/* Accueil : le titre, puis la recherche */
/* Photos d'illustration, chargées sur téléphone seulement ; jamais présentées comme un nzonzi ou une famille du site */
.app-accueil .hero{width:100%;border-radius:0;color:#fff;padding:0;background:linear-gradient(180deg,rgba(56,45,32,.05) 35%,rgba(56,45,32,.86) 88%),url(/assets/photo-couple-gateau.webp) 50% 12%/cover var(--brun)}
.app-accueil .hero .shell{display:flex;align-items:flex-end;min-height:clamp(250px,76vw,340px);padding-bottom:48px}
.app-accueil .directory .filters{position:relative;margin-top:-30px;padding-top:0;background:none}
.app-accueil .directory .filters .searchbox input{box-shadow:0 6px 20px rgba(56,45,32,.14)}
.app-accueil .directory .filters.open{padding-top:16px;margin-top:-34px;background:var(--blanc);border-radius:28px}
.app-accueil .about-grid:before{content:'';display:block;width:100%;aspect-ratio:1.25;margin-bottom:20px;border-radius:26px;background:url(/assets/photo-couple-promenade.webp) 50% 40%/cover var(--sage)}
.app-accueil .hero :is(.kicker,.lead,.hero-actions,.hero-art){display:none}
.app-accueil .hero h1{margin:0;color:#fff;font-size:30px;line-height:1.12;max-width:15ch}
.app .directory{padding:0 0 40px}
.app-accueil .directory .section-heading{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.app-annuaire .directory .section-heading{margin:0 -16px;padding:4px 16px 0;background:var(--blanc);gap:4px}
.app-annuaire .directory h1{font-size:30px}
.app-annuaire .directory .kicker{display:none}
.app .filters{grid-template-columns:minmax(0,1fr) 54px;gap:10px;margin:0 -16px;padding:16px 16px 20px;border-radius:0 0 28px 28px}
.app .filters .search-field{font-size:0}
.app .filters .searchbox input{min-height:54px;padding-left:46px;border-color:transparent;border-radius:18px;font-size:17px}
.app .filters .searchbox svg{top:16px;left:15px;width:22px;height:22px}
.app .filters .filter-toggle{align-items:center;justify-content:center;width:54px;height:54px;padding:0;border:0;border-radius:18px;background:var(--bordeaux);color:#fff;cursor:pointer}
.app .filters .filter-toggle svg{width:24px;height:24px}
.app .filters:not(.open) .more-filter{display:none}
.app .filters .more-filter{grid-column:1/-1}
.app .quick{gap:8px;margin:16px -16px 0;padding:3px 16px;overflow-x:auto;scrollbar-width:none}
.quick a{flex:none;display:inline-flex;align-items:center;min-height:44px;padding:0 17px;border-radius:15px;background:var(--card);font-size:15px;font-weight:500;text-decoration:none}
.quick [aria-current]{background:var(--ink);color:var(--paper)}
.app .result-bar{min-height:46px;font-size:14px}
.app .cards{gap:12px}
/* Un nzonzi par ligne : portrait, nom, ville, langues, prix */
.app .directory .card:not(.invite-card){display:grid;grid-template-columns:74px minmax(0,1fr) auto;gap:2px 14px;align-content:center;padding:14px;border-radius:22px}
.app .directory .card:not(.invite-card):hover{transform:none;box-shadow:none}
.app .directory .card-image{grid-row:1/4;align-self:center;width:74px;height:74px;aspect-ratio:auto;border-radius:22px;overflow:visible}
.app .directory .card .profile-motion{border-radius:22px;overflow:hidden}
.app .directory .card-image .badge{top:auto;left:auto;right:-6px;bottom:-6px;padding:4px;gap:0;font-size:0;background:var(--card);box-shadow:none}
.app .directory .card-image .badge svg{width:18px;height:18px}
.app :is(.directory .card,.profile-head) .profile-motion svg{animation:none;transform:scale(1.65)}
.app :is(.directory .card,.profile-head) :is(.motion-orbits,.profile-motion svg>circle){display:none}
.app :is(.directory .card,.profile-head) .motion-monogram{font-size:42px;fill:currentColor}
.app :is(.directory .card,.profile-head) .motion-photo{clip-path:none}
.app .directory .card-content{display:contents}
.app .directory .card-content h3{grid-column:2;font-size:18px;line-height:1.2}
.app .directory .card .location{grid-column:2/4;margin:0;font-size:15px;line-height:1.4}
.app .directory .card .location>svg:first-child,.app .directory .card .travel,.app .directory .card-content>p:not(.location):not(.rating),.app .directory .card-bottom small,.app .directory .card-bottom .more{display:none}
.app .directory .card .pills{grid-column:2;display:block;color:var(--muted);font-size:15px;line-height:1.4}
.app .directory .card .pills li{display:inline;padding:0;background:none;font-size:inherit}
.app .directory .card .pills li+li:before{content:', '}
.app .directory .card-bottom{grid-column:3;grid-row:1;margin:0;padding:0;border:0;justify-content:flex-end;align-items:flex-start}
.app .directory .card .price{font-size:18px;line-height:1.2;white-space:nowrap}
.app .directory .card .rating{grid-column:3;grid-row:3;justify-content:flex-end;align-self:start;margin:0;gap:4px;font-size:15px}
.app .directory .card .rating .stars{width:1em;overflow:hidden;white-space:nowrap}
.app .directory .card .rating :is(strong)~*{display:none}
.app .directory .invite-card:before{content:'';display:block;aspect-ratio:1.8;margin-bottom:12px;border-radius:16px;background:url(/assets/photo-homme-ordinateur.webp) 50% 30%/cover}
.app .directory .invite-card{padding:14px 14px 18px;gap:3px;background:#F3E1D8;color:var(--ink);border-radius:22px}
.app .directory .invite-card .kicker{color:var(--ink);font-size:18px;letter-spacing:0;text-transform:none}
.app .directory .invite-card h3{display:none}
.app .directory .invite-card p{color:var(--muted);font-size:15px}
.app .directory .invite-card .more{color:var(--bordeaux)}
.app-accueil .join{display:none}
.app .steps{gap:12px}
.app .steps li{display:grid;grid-template-columns:40px 1fr;gap:0 14px;padding:16px;border:0;border-radius:22px;background:var(--card)}
.app .steps li:before{grid-row:1/3;margin:0;border-radius:14px}
/* Fiche : portrait centré, bouton toujours visible */
.app-fiche{padding-bottom:calc(92px + env(safe-area-inset-bottom))}
.app-fiche .site-header{display:none}
.app-fiche .profile{padding-top:calc(14px + env(safe-area-inset-top))}
.app .fiche-top{display:flex;align-items:center;justify-content:space-between;min-height:48px}
.app .fiche-top .back{margin:0;min-height:46px}
.app .fiche-top .share[hidden]{display:none}
.app .share{align-items:center;justify-content:center;width:46px;height:46px;padding:0;border:0;border-radius:16px;background:var(--card);color:var(--ink);cursor:pointer}
.app .profile-head{display:block;padding:6px 0 0;margin-bottom:16px;background:none;text-align:center;overflow:visible}
.app .profile-head>div:first-child{width:112px;height:112px;min-height:0;aspect-ratio:auto;margin:0 auto;border-radius:34px}
.app .profile-intro{padding:12px 0 0}
.app .profile-intro h1{margin:0 0 8px;font-size:28px}
.app .profile-intro .location,.app .profile-intro .pills,.app .profile-intro .rating{justify-content:center}
.app .profile-intro .lead{display:none}
.app .profile-layout,.app .profile-main{gap:14px}
.app .profile-layout .panel{padding:18px;border-radius:22px}
.app .profile-layout h2{font-size:20px;font-weight:600}
.app .details h3{font-size:17px;margin:20px 0 6px}
.app .contact{background:var(--card);color:var(--ink)}
.app .contact .kicker{color:var(--muted);letter-spacing:0;text-transform:none;font-weight:500;font-size:15px}
.app .contact .price{color:var(--ink);font-size:32px}
.app .contact :is(.muted,.optional,.pay-steps,.pay-example),.app .contact>p{color:var(--muted)}
.app .contact :is(.pay-steps strong,.pay-example strong,.field,legend){color:var(--ink)}
.app .contact .pay-how{background:var(--paper)}
.app .contact .check a{color:var(--bordeaux)}
.app-fiche .contact-bar{position:fixed;z-index:30;left:0;right:0;bottom:0;display:flex;align-items:center;gap:14px;padding:12px 16px calc(14px + env(safe-area-inset-bottom));background:var(--card);border-top:1px solid var(--line)}
.contact-bar strong{display:block;font-size:23px;font-weight:600;line-height:1.2;white-space:nowrap}
.contact-bar small{display:block;font-size:13px;color:var(--muted)}
.contact-bar .btn{flex:1;min-width:0;min-height:54px;padding-inline:12px}
.app .contact:not(:target) :is(form,h2,.feedback,.sheet-close){display:none}
/* Demande : plein écran, en trois étapes */
.app .contact:target{position:fixed;z-index:40;inset:0;overflow-y:auto;overscroll-behavior:contain;scroll-padding:90px 0 130px;border-radius:0;padding:calc(14px + env(safe-area-inset-top)) 16px 0;background:var(--paper)}
.app .contact:target>:is(.kicker,.price,.pay-how,.gift-note,p:not(.muted)){display:none}
.app .contact .sheet-close{align-items:center;gap:7px;min-height:46px;color:var(--bordeaux);font-size:15px;font-weight:600;text-decoration:none}
.app .contact h2{margin:8px 0 4px;font-size:16px;font-weight:500;color:var(--muted)}
.app .contact form{margin:0;padding:0 0 110px;border:0;gap:12px}
.app .contact .form-step{display:grid;gap:16px}
.app .contact .form-step[hidden]{display:none}
.app .contact .step-head{display:grid;gap:12px;margin-bottom:4px}
.app .contact .step-count{font-size:15px;color:var(--muted)}
.app .contact .step-bar{height:6px;border-radius:3px;background:var(--line);overflow:hidden}
.app .contact .step-bar i{display:block;height:100%;border-radius:3px;background:var(--bordeaux)}
.app .contact .step-head h3{margin:4px 0 0;font-size:28px}
.app .contact .field{font-size:16px}
.app .contact :is(input:not([type=checkbox]):not([type=radio]),select,textarea){min-height:54px;border-radius:16px;font-size:17px}
.app .contact textarea{min-height:150px}
.app .contact .two-fields{grid-template-columns:minmax(0,1fr);gap:16px}
.app .contact .ceremony-choice legend{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.app .contact .choice-row{display:grid;gap:12px}
.app .contact .choice{display:block}
.app .contact .choice span{display:flex;min-height:74px;padding:12px 20px;border:2px solid var(--line);border-radius:22px;background:var(--card);font-size:19px;font-weight:600}
.app .contact .choice input:checked+span{border-color:var(--bordeaux);background:#F3E1D8;color:var(--ink)}
.app .contact .choice input:focus-visible+span{outline-color:var(--bordeaux)}
.app .contact .step-nav{position:fixed;z-index:41;left:0;right:0;bottom:0;display:flex;gap:10px;padding:12px 16px calc(14px + env(safe-area-inset-bottom));background:var(--card);border-top:1px solid var(--line)}
.app .contact .step-nav .btn{flex:1;min-height:54px}
.app .contact .step-nav .btn.secondary{flex:0 0 auto;border-color:transparent;background:var(--blanc);color:var(--ink)}
.app .contact .step-nav [hidden]{display:none}
/* Espaces famille et nzonzi : un titre court, puis l'essentiel */
.app:is(.app-espace,.app-menu,.app-echange) :is(.site-header,footer){display:none}
.app-espace .space,.app-menu .space{padding:calc(20px + env(safe-area-inset-top)) 0 24px}
.app :is(.space-head .kicker,.space-head .lead,.space-tabs){display:none}
.app .space-head{margin-bottom:16px}
.app .space-head h1{margin:0;font-size:28px;line-height:1.15}
.app .space-head .back{margin-bottom:6px;min-height:44px}
.app .menu-page section{margin-top:20px}
.app .menu-page .menu-list{border:0}
.app .dash-grid{gap:12px}
.app :is(.dash-card,.app-panel,.request,.famille-item,.famille-box,.pay-step,.prep-top){padding:18px;border-radius:22px}
.app .dash-profile{background:var(--card);color:var(--ink)}
.app .dash-profile :is(h2,.link){color:var(--ink)}
.app .dash-profile :is(.kicker,.note,p){color:var(--muted)}
.app .dash-profile .status{color:var(--ink)}
.app .dash-profile .btn,.app .famille-space .dash-profile .btn{background:var(--bordeaux);border-color:var(--bordeaux);color:#fff}
.app .dash-card .kicker{letter-spacing:0;text-transform:none;font-size:15px;font-weight:500;color:var(--muted)}
/* Nouvelles demandes en premier ; les paiements ont leur onglet */
.app-nzonzi .dash-requests{order:-1}
.app-nzonzi .dash-payments{display:none}
.app-nzonzi .dash-requests.unread{background:var(--bordeaux);color:#fff}
.app-nzonzi .dash-requests.unread :is(.kicker,.note,h2,.big){color:#fff}
.app-nzonzi .dash-requests.unread .link{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;border-radius:18px;background:#fff;color:var(--bordeaux);text-decoration:none}
.app-nzonzi .inbox{margin-top:0}
.app .inbox h2,.app .famille-section>h2{font-size:28px;font-weight:600}
.app-nzonzi.app-espace .space:has(#demandes) #demandes:not(:target):not(:has(:target)),.app-nzonzi.app-espace .space #paiements:not(:target){display:none}
.app-nzonzi.app-espace .space:has(:is(#demandes,#paiements):target,#demandes :target) .shell>:is(.space-head,.dash-grid,.app-panel){display:none}
.app-espace :is(#demandes,#paiements){scroll-margin-top:calc(20px + env(safe-area-inset-top))}
.app .request.unread{border-left:0;box-shadow:inset 0 0 0 2px var(--bordeaux)}
.app .request .btn{min-height:50px;width:100%;font-size:16px}
.app .request .two-fields{grid-template-columns:minmax(0,1fr)}
.app-famille .famille-space>.shell{display:flex;flex-direction:column}
.app-famille .famille-space>.shell>*{min-width:0}
.app-famille .famille-space>.shell>.dash-grid{display:none}
.app-famille .famille-space .app-panel{order:3}
.app .famille-section{margin-top:10px}
.app .famille-section>h2{font-size:20px}
.app .famille-item .actions .btn{flex:1 1 auto;min-height:48px;padding:8px 16px}
.app .prep-top.dark{background:var(--card);color:var(--ink)}
.app .prep-top.dark :is(.kicker,a.link){color:var(--bordeaux)}
.app .prep-top .kicker{letter-spacing:0;text-transform:none;font-size:15px}
.app .prep-top h2{font-size:21px;font-weight:600}
.app .prep-top{margin-bottom:0}
.app .prep-choice:is(nav){display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));gap:4px;padding:4px;border-radius:18px;background:var(--blanc)}
.app nav.prep-choice a{justify-content:center;text-align:center;border:0;border-radius:14px;padding:8px 6px;font-size:14px}
.app .prep-row{flex-wrap:nowrap}
.app .prep-days{font-size:30px;color:var(--bordeaux)}
.app .prep-bar i,.app .dark .prep-bar i{background:var(--bordeaux)}
.app .prep-next{background:#F3E1D8}
.app .prep-list{border-radius:22px}
.app .prep-list li.next{margin:0 -16px;padding:14px 16px;background:#F3E1D8;border-color:transparent;border-radius:18px}
.app .prep-list li.next .btn{width:100%;min-height:50px}
.app .talk-list{border:0}
/* Conversation : le champ pour écrire reste en bas */
.app-echange{padding-bottom:calc(100px + env(safe-area-inset-bottom))}
.app-echange .legal{padding:calc(12px + env(safe-area-inset-top)) 0 0}
.app-echange .legal .kicker{display:none}
.app-echange .legal h1{font-size:24px;margin:2px 0 12px}
.app-echange .legal p>.btn{width:100%}
.app-echange .talk-page{padding:0;border:0;background:none}
.app-echange .talk-msg{max-width:86%;padding:12px 16px;border:0;border-radius:20px 20px 20px 6px;background:var(--card);font-size:17px;line-height:1.4}
.app-echange .talk-msg.mine{border-radius:20px 20px 6px 20px;background:var(--bordeaux);color:#fff}
.app-echange .talk-msg.mine :is(p,.talk-meta){color:#fff}
.app-echange .talk-page form.talk{position:fixed;z-index:30;left:0;right:0;bottom:0;display:flex;align-items:flex-end;gap:10px;margin:0;padding:12px 16px calc(14px + env(safe-area-inset-bottom));background:var(--card);border-top:1px solid var(--line)}
.app-echange form.talk .field{flex:1}
.app-echange form.talk .note{display:none}
.app-echange form.talk .field>span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.app-echange form.talk textarea{min-height:52px;height:52px;max-height:140px;field-sizing:content;resize:none;border:0;border-radius:20px;background:var(--blanc);font-size:17px;padding:14px 18px}
.app-echange form.talk .btn{min-height:52px}
}
@media(max-width:360px){.app .directory .card:not(.invite-card){grid-template-columns:58px minmax(0,1fr) auto;gap:2px 12px}.app .directory .card-image{width:58px;height:58px}}
@media(prefers-reduced-motion:reduce){@view-transition{navigation:none}}
`;
