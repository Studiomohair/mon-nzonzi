// Langues : français par défaut, néerlandais au choix (bandeau en haut de page, cookie mnz_langue),
// proposé (jamais imposé) aux navigateurs réglés en néerlandais.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { createTestDb } from './d1-test-db.mjs';
import { translateHtml as translate, browserLanguage } from '../worker/i18n.js';
import { neerlandais } from '../worker/neerlandais.js';

const { DB } = createTestDb();
const origin = 'https://test.example';
globalThis.fetch = async () => new Response('{}', { status: 201 });
const env = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr' };
const get = (path, headers = {}) => worker.fetch(new Request(origin + path, { headers }), env);
const NL = { Cookie: 'mnz_langue=nl' };
const SWITCH_FR = 'href="/langue/fr" lang="fr" hreflang="fr" aria-current="true">Français</a><a href="/langue/nl" lang="nl" hreflang="nl">Nederlands</a>';
const SWITCH_NL = 'href="/langue/fr" lang="fr" hreflang="fr">Français</a><a href="/langue/nl" lang="nl" hreflang="nl" aria-current="true">Nederlands</a>';

// Français par défaut : page inchangée, bandeau de langue présent, français marqué comme langue actuelle.
let r = await get('/partenaire/inscription');
let html = await r.text();
assert.match(html, /<html lang="fr">/);
assert.ok(html.includes(SWITCH_FR));
assert.match(html, /Rejoignez <strong>Mon Nzonzi<\/strong>/);
assert.doesNotMatch(html, /<aside class="lang-suggest"/);

// Choix du néerlandais : cookie d'un an, retour à la page d'origine (paramètre retour ou Referer du même site).
r = await get('/langue/nl?retour=/partenaire/inscription');
assert.equal(r.status, 303);
assert.equal(r.headers.get('Location'), '/partenaire/inscription');
assert.match(r.headers.get('Set-Cookie'), /^mnz_langue=nl; Path=\/; Max-Age=31536000; SameSite=Lax; Secure/);
assert.ok(r.headers.get('Strict-Transport-Security'));
r = await get('/langue/nl', { Referer: origin + '/famille/connexion?suite=%2Ffamille' });
assert.equal(r.headers.get('Location'), '/famille/connexion?suite=%2Ffamille');
// Pas de redirection vers un autre site.
for (const bad of ['//pirate.example', 'https://pirate.example', '/\\pirate.example', '/langue/fr']) assert.equal((await get('/langue/nl?retour=' + encodeURIComponent(bad))).headers.get('Location'), '/');
assert.equal((await get('/langue/nl', { Referer: 'https://pirate.example/x' })).headers.get('Location'), '/');
assert.equal((await get('/langue/xx')).status, 404);
assert.equal((await get('/langue/ln')).status, 404); // lingala pas encore en ligne
// Retour au français : choix mémorisé (la proposition ne revient plus).
assert.match((await get('/langue/fr?retour=/')).headers.get('Set-Cookie'), /^mnz_langue=fr; Path=\/; Max-Age=31536000/);

// En néerlandais : page traduite, langue déclarée, néerlandais marqué comme langue actuelle.
r = await get('/partenaire/inscription', NL);
assert.equal(r.headers.get('Content-Language'), 'nl');
assert.match(r.headers.get('Vary') || '', /Cookie/);
html = await r.text();
assert.match(html, /<html lang="nl">/);
assert.ok(html.includes(SWITCH_NL));
assert.match(html, /Sluit u aan bij <strong>Mon Nzonzi<\/strong>/);
assert.match(html, /Mijn <strong>account<\/strong> aanmaken/);
assert.doesNotMatch(html, /Rejoignez|Créer mon compte</);
// Les champs, les liens et les scripts de la page restent intacts.
assert.match(html, /name="prenom"/);
assert.match(html, /autocomplete="new-password"/);
assert.match(html, /href="\/partenaire\/connexion/);
// Accueil : bloc avec mise en forme traduit d'un tenant, attributs traduits.
html = await (await get('/', NL)).text();
assert.match(html, /Vind <strong>de nzonzi<\/strong> van uw familie\./);
assert.match(html, /placeholder="Naam, stad of taal"/);
assert.match(html, /aria-label="Een nzonzi zoeken"/);
assert.match(html, />Heel België</);
assert.match(html, />Antwerpen</);
assert.match(html, />Wettelijke vermeldingen</);

// Messages d'erreur JSON traduits.
r = await get('/api/profil', NL);
assert.equal(r.status, 401);
assert.deepEqual(await r.json(), { error: 'U moet eerst inloggen.' });
assert.deepEqual(await (await get('/api/profil')).json(), { error: 'Connexion requise.' });

// Modèles, dates et lignes « A · B ».
const translateHtml = html => translate(html, neerlandais);
assert.equal(translateHtml('<p>3 profils trouvés</p>'), '<p>3 profielen gevonden</p>');
assert.equal(translateHtml('<p>Dot le 12 juin 2027</p>'), '<p>Bruidsschat op 12 juni 2027</p>');
assert.equal(translateHtml('<p>Fiançailles le 3 avril 2027 · Dot le 12 juin 2027 · Paris</p>'), '<p>Verloving op 3 april 2027 · Bruidsschat op 12 juni 2027 · Paris</p>');
assert.equal(translateHtml('<p>Vous · 18 déc. 2026, 13:49</p>'), '<p>U · 18 dec. 2026, 13:49</p>');
assert.equal(translateHtml('<p>Décembre 2026</p>'), '<p>December 2026</p>');
assert.equal(translateHtml('<p>Se déplace : Île-de-France et Belgique</p>'), '<p>Verplaatst zich: Île-de-France en België</p>');
assert.equal(translateHtml('<p>Payer le solde · 210,00 €</p>'), '<p>Saldo betalen · 210,00 €</p>');
// Texte libre (présentation d'un nzonzi) : jamais modifié.
assert.equal(translateHtml('<p>Je prépare les échanges entre les familles.</p>'), '<p>Je prépare les échanges entre les familles.</p>');
// Texte des scripts : les chaînes connues sont traduites, le code reste valide.
assert.equal(translateHtml("<script>msg('Réessayer');x='btn secondary'</script>"), "<script>msg('Opnieuw proberen');x='btn secondary'</script>");
// Le contenu des styles n'est jamais touché.
assert.equal(translateHtml('<style>.a::after{content:"Recherche"}</style>'), '<style>.a::after{content:"Recherche"}</style>');

// Navigateur réglé en néerlandais, aucun choix : proposition sous le sélecteur, page laissée en français.
assert.equal(browserLanguage(new Request(origin, { headers: { 'Accept-Language': 'nl-BE,nl;q=0.9,fr;q=0.8' } })), 'nl');
assert.equal(browserLanguage(new Request(origin, { headers: { 'Accept-Language': 'fr-BE,fr;q=0.9,nl;q=0.8' } })), 'fr');
assert.equal(browserLanguage(new Request(origin, { headers: { 'Accept-Language': 'fr;q=0.5, nl;q=0.8' } })), 'nl');
r = await get('/', { 'Accept-Language': 'nl-BE,nl;q=0.9' });
assert.match(r.headers.get('Vary') || '', /Accept-Language/);
html = await r.text();
assert.match(html, /<html lang="fr">/);
assert.match(html, /<aside class="lang-suggest" lang="nl"/);
assert.match(html, /href="\/langue\/nl" hreflang="nl">Bekijk in het Nederlands<\/a>/);
assert.match(html, /href="\/langue\/fr" hreflang="fr" lang="fr">Rester en français<\/a>/);
// Belge francophone (le pays seul ne suffit pas), choix déjà fait, ou néerlandais déjà actif : pas de proposition.
assert.doesNotMatch(await (await get('/', { 'Accept-Language': 'fr-BE,fr;q=0.9,nl;q=0.8', 'CF-IPCountry': 'BE' })).text(), /<aside class="lang-suggest"/);
assert.doesNotMatch(await (await get('/', { 'Accept-Language': 'nl-BE', Cookie: 'mnz_langue=fr' })).text(), /<aside class="lang-suggest"/);
assert.doesNotMatch(await (await get('/', { 'Accept-Language': 'nl-BE', ...NL })).text(), /<aside class="lang-suggest"/);

// L'espace admin reste en français.
html = await (await get('/partenaire/admin', { ...NL, 'oai-authenticated-user-id': 'admin', 'oai-authenticated-user-email': 'admin@example.test' })).text();
assert.doesNotMatch(html, /<html lang="nl">/);

console.log('Langues (français / néerlandais) : OK');
