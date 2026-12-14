// Langues : français par défaut, lingala au choix (bandeau en haut de page, cookie mnz_langue).
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { createTestDb } from './d1-test-db.mjs';
import { translateHtml as translate } from '../worker/i18n.js';
import { lingala } from '../worker/lingala.js';

const { DB } = createTestDb();
const origin = 'https://test.example';
globalThis.fetch = async () => new Response('{}', { status: 201 });
const env = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr' };
const get = (path, headers = {}) => worker.fetch(new Request(origin + path, { headers }), env);
const LN = { Cookie: 'mnz_langue=ln' };

// Français par défaut : page inchangée, bandeau de langue présent, français marqué comme langue actuelle.
let html = await (await get('/partenaire/inscription')).text();
assert.match(html, /<html lang="fr">/);
assert.match(html, /<nav class="lang-switch"[^>]*>[\s\S]*href="\/langue\/fr" lang="fr" hreflang="fr" aria-current="true">Français<\/a><a href="\/langue\/ln" lang="ln" hreflang="ln">Lingala<\/a>/);
assert.match(html, /Rejoignez <strong>Mon Nzonzi<\/strong>/);
assert.match(html, /Créer mon compte/);

// Choix du lingala : cookie d'un an, retour à la page d'origine (paramètre retour ou Referer du même site).
let r = await get('/langue/ln?retour=/partenaire/inscription');
assert.equal(r.status, 303);
assert.equal(r.headers.get('Location'), '/partenaire/inscription');
assert.match(r.headers.get('Set-Cookie'), /^mnz_langue=ln; Path=\/; Max-Age=31536000; SameSite=Lax; Secure/);
r = await get('/langue/ln', { Referer: origin + '/famille/connexion?suite=%2Ffamille' });
assert.equal(r.headers.get('Location'), '/famille/connexion?suite=%2Ffamille');
// Pas de redirection vers un autre site.
for (const bad of ['//pirate.example', 'https://pirate.example', '/\\pirate.example', '/langue/fr']) assert.equal((await get('/langue/ln?retour=' + encodeURIComponent(bad))).headers.get('Location'), '/');
assert.equal((await get('/langue/ln', { Referer: 'https://pirate.example/x' })).headers.get('Location'), '/');
assert.equal((await get('/langue/xx')).status, 404);
// Retour au français : cookie effacé.
assert.match((await get('/langue/fr?retour=/')).headers.get('Set-Cookie'), /^mnz_langue=; Path=\/; Max-Age=0/);

// En lingala : page traduite, langue déclarée, lingala marqué comme langue actuelle.
r = await get('/partenaire/inscription', LN);
assert.equal(r.headers.get('Content-Language'), 'ln');
assert.equal(r.headers.get('X-Robots-Tag'), 'noindex, nofollow');
html = await r.text();
assert.match(html, /<html lang="ln">/);
assert.match(html, /href="\/langue\/fr" lang="fr" hreflang="fr">Français<\/a><a href="\/langue\/ln" lang="ln" hreflang="ln" aria-current="true">Lingala<\/a>/);
assert.match(html, /Kota na <strong>Mon Nzonzi<\/strong>/);
assert.match(html, /Fungola compte na ngai/);
assert.doesNotMatch(html, /Rejoignez|Créer mon compte</);
// Les champs, les liens et les scripts de la page restent intacts.
assert.match(html, /name="prenom"/);
assert.match(html, /autocomplete="new-password"/);
assert.match(html, /href="\/partenaire\/connexion"/);
// Accueil : bloc avec mise en forme traduit d'un tenant, attributs traduits.
html = await (await get('/', LN)).text();
assert.match(html, /Ba <strong>nzonzi<\/strong>/);
assert.match(html, /placeholder="Nkombo, engumba to nkota"/);
assert.match(html, /aria-label="Luka nzonzi"/);
// Une phrase absente du dictionnaire reste en français (rien ne casse).
assert.match(html, /Île-de-France/);

// Messages d'erreur JSON traduits.
r = await get('/api/profil', LN);
assert.equal(r.status, 401);
assert.deepEqual(await r.json(), { error: 'Esengeli kokota liboso.' });
assert.deepEqual(await (await get('/api/profil')).json(), { error: 'Connexion requise.' });

// Modèles avec nombres : « {n} profils trouvés ».
const translateHtml = html => translate(html, lingala);
assert.equal(translateHtml('<p>3 profils trouvés</p>'), '<p>Ba profil 3 ezwami</p>');
assert.equal(translateHtml('<p>Dot le 12 juin 2027</p>'), '<p>Dot na 12 juin 2027</p>');
assert.equal(translateHtml('<p>Fiançailles le 3 avril 2027 · Dot le 12 juin 2027</p>'), '<p>Fiançailles na 3 avril 2027 · Dot na 12 juin 2027</p>');
// Texte des scripts : les chaînes connues sont traduites, le code reste valide.
assert.equal(translateHtml("<script>msg('Réessayer');x='btn secondary'</script>"), "<script>msg('Meka lisusu');x='btn secondary'</script>");
// Le contenu des styles et du JSON-LD n'est jamais touché.
assert.equal(translateHtml('<style>.a::after{content:"Recherche"}</style>'), '<style>.a::after{content:"Recherche"}</style>');

// L'espace admin reste en français.
html = await (await get('/partenaire/admin', { ...LN, 'oai-authenticated-user-id': 'admin', 'oai-authenticated-user-email': 'admin@example.test' })).text();
assert.doesNotMatch(html, /<html lang="ln">/);

console.log('Langues : OK');
