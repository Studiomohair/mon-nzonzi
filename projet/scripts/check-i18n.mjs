// Langues : français par défaut, anglais, allemand ou néerlandais au choix (bandeau en haut de page, cookie mnz_langue),
// proposés (jamais imposés) aux navigateurs réglés dans ces langues.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { createTestDb, familyCookie } from './d1-test-db.mjs';
import { translateHtml as translate, translateMail, browserLanguage } from '../worker/i18n.js';
import { anglais, anglaisEmails } from '../worker/anglais.js';
import { allemand, allemandEmails } from '../worker/allemand.js';
import { neerlandais, neerlandaisEmails } from '../worker/neerlandais.js';

const { db, DB } = createTestDb();
const origin = 'https://test.example';
globalThis.fetch = async () => new Response('{}', { status: 201 });
const env = { DB, NZOZI_OPEN_SIGNUP: 'true', NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr' };
const get = (path, headers = {}) => worker.fetch(new Request(origin + path, { headers }), env);
const NL = { Cookie: 'mnz_langue=nl' };
const switchFor = current => [['fr', 'Français'], ['en', 'English'], ['de', 'Deutsch'], ['nl', 'Nederlands']]
  .map(([code, name]) => `<a href="/langue/${code}" lang="${code}" hreflang="${code}"${code === current ? ' aria-current="true"' : ''}>${name}</a>`).join('');
const SWITCH_FR = switchFor('fr'), SWITCH_NL = switchFor('nl');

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

// Anglais et allemand : mêmes règles que le néerlandais.
const EXPECTED = {
  en: { home: /Find <strong>the right nzonzi<\/strong> for your family\./, legal: />Legal notice</, error: 'Please log in first.', suggest: />View in English<\/a>/, accept: 'en-GB,en;q=0.9,fr;q=0.8' },
  de: { home: /Finden Sie <strong>den Nzonzi<\/strong> für Ihre Familie\./, legal: />Impressum</, error: 'Bitte melden Sie sich zuerst an.', suggest: />Auf Deutsch ansehen<\/a>/, accept: 'de-DE,de;q=0.9,en;q=0.8' },
};
for (const [lang, expected] of Object.entries(EXPECTED)) {
  const headers = { Cookie: 'mnz_langue=' + lang };
  assert.match((await get(`/langue/${lang}?retour=/faq`)).headers.get('Set-Cookie'), new RegExp(`^mnz_langue=${lang}; `));
  r = await get('/', headers);
  assert.equal(r.headers.get('Content-Language'), lang);
  html = await r.text();
  assert.ok(html.includes(`<html lang="${lang}">`) && html.includes(switchFor(lang)));
  assert.match(html, expected.home);
  assert.match(html, expected.legal);
  assert.deepEqual(await (await get('/api/profil', headers)).json(), { error: expected.error });
  html = await (await get('/', { 'Accept-Language': expected.accept })).text();
  assert.match(html, /<html lang="fr">/);
  assert.ok(html.includes(`<aside class="lang-suggest" lang="${lang}"`));
  assert.match(html, expected.suggest);
}
assert.equal(translate('<p>Dot le 12 juin 2027</p>', anglais), '<p>Dowry on 12 June 2027</p>');
assert.equal(translate('<p>Dot le 1er juin 2027</p>', anglais), '<p>Dowry on 1 June 2027</p>');
assert.equal(translate('<p>Fiançailles le 1er mars 2027 · Dot le 12 juin 2027 · Paris</p>', allemand), '<p>Verlobung am 1. März 2027 · Brautpreis am 12. Juni 2027 · Paris</p>');
assert.equal(translate('<p>Avis publié le 18 déc. 2026</p>', allemand), '<p>Bewertung veröffentlicht am 18. Dez. 2026</p>');
// Listes déroulantes : le texte est traduit, la valeur envoyée reste en français (sinon la région ou le lieu seraient refusés).
assert.equal(translate('<option value="">Choisir</option><option selected>Anvers</option><option>Salle de réception</option>', anglais),
  '<option value="">Choose</option><option value="Anvers" selected>Antwerp</option><option value="Salle de réception">Reception hall</option>');
assert.match(await (await get('/', NL)).text(), /<option value="Anvers">Antwerpen<\/option>/);
assert.equal(translate("<script>if(v.value === 'Salle de réception')msg('Réessayer')</script>", anglais), "<script>if(v.value === 'Salle de réception')msg('Try again')</script>");
// Les dictionnaires couvrent les mêmes phrases, avec les mêmes variables et la même mise en forme.
const shape = text => (text.match(/<[^>]+>|\{[a-z]\}/g) || []).sort().join('');
const reference = { site: new Set(), emails: new Set() };
for (const dictionary of [anglais, allemand, neerlandais]) for (const key of Object.keys(dictionary)) if (key !== '1er') reference.site.add(key);
for (const dictionary of [anglaisEmails, allemandEmails, neerlandaisEmails]) for (const key of Object.keys(dictionary)) reference.emails.add(key);
for (const [name, dictionary, keys] of [['anglais', anglais, reference.site], ['allemand', allemand, reference.site], ['néerlandais', neerlandais, reference.site], ['anglais (emails)', anglaisEmails, reference.emails], ['allemand (emails)', allemandEmails, reference.emails], ['néerlandais (emails)', neerlandaisEmails, reference.emails]]) {
  for (const key of keys) assert.ok(dictionary[key], `${name} : phrase manquante « ${key} »`);
  for (const [key, value] of Object.entries(dictionary)) assert.equal(shape(value), shape(key), `${name} : mise en forme différente « ${key} »`);
}

// L'espace admin reste en français.
html = await (await get('/partenaire/admin', { ...NL, 'oai-authenticated-user-id': 'admin', 'oai-authenticated-user-email': 'admin@example.test' })).text();
assert.doesNotMatch(html, /<html lang="nl">/);

// Blog et pages légales : traduits en entier dans chaque langue (la version française des pages légales fait foi).
const PAGES = {
  en: { blog: /<strong>nzonzi<\/strong> is a/, terms: /the French version prevails/, privacy: /Privacy policy/ },
  de: { blog: /Ein <strong>Nzonzi<\/strong> ist ein/, terms: /gilt die französische Fassung/, privacy: /Datenschutzerklärung/ },
  nl: { blog: /Een <strong>nzonzi<\/strong> is een/, terms: /geldt de Franse versie/, privacy: /Privacybeleid/ },
};
const FRENCH = /[^<>]*\b(?:vous|votre|nous|les|une|dans|avec|pour)\b[^<>]*/i;
const visible = page => page.slice(page.indexOf('<main'), page.indexOf('</main>')).replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '\n').split('\n').map(line => line.trim()).filter(Boolean);
for (const [lang, expected] of Object.entries(PAGES)) {
  const headers = { Cookie: 'mnz_langue=' + lang };
  const french = await (await get('/blog')).text();
  const articles = [...new Set([...french.matchAll(/href="(\/blog\/[a-z0-9-]+)"/g)].map(m => m[1]))];
  assert.ok(articles.length >= 6);
  for (const path of ['/blog', ...articles, '/mentions-legales', '/confidentialite', '/cgu']) {
    const lines = visible(await (await get(path, headers)).text());
    // « Les » néerlandais et « dans » n'existent pas dans ces textes : toute ligne contenant deux mots français est un oubli.
    const left = lines.filter(line => FRENCH.test(line) && (line.match(/\b(?:vous|votre|nous|les|une|dans|avec|pour|est|sur|qui)\b/gi) || []).length > 1);
    assert.deepEqual(left, [], `${lang} ${path} : phrases restées en français`);
  }
  assert.match(await (await get('/blog/c-est-quoi-un-nzonzi', headers)).text(), expected.blog);
  assert.match(await (await get('/cgu', headers)).text(), expected.terms);
  assert.match(await (await get('/confidentialite', headers)).text(), expected.privacy);
}

// ——— Emails dans la langue du destinataire ———
const sent = [];
globalThis.fetch = async (url, options) => { sent.push(JSON.parse(options.body)); return new Response('{}', { status: 201 }); };
const post = (path, fields, headers = {}) => worker.fetch(new Request(origin + path, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString() }), env);
const languageOf = email => db.prepare('SELECT lang FROM mail_languages WHERE email = ?').get(email)?.lang;
const signup = (email, language) => post('/famille/inscription', { nom: 'Marie Lukusa', email, mot_de_passe: 'une phrase longue', accord: 'oui' }, language ? { Cookie: 'mnz_langue=' + language } : {});
// Inscription en anglais : bienvenue puis code (mot de passe oublié) en anglais, langue gardée ; en français : rien n'est enregistré.
assert.equal((await signup('marie@example.test', 'en')).status, 303);
assert.equal(sent.shift().subject, 'Welcome to Mon Nzonzi, Marie');
await post('/famille/mot-de-passe-oublie', { email: 'marie@example.test' }, { Cookie: 'mnz_langue=en' });
assert.match(sent[0].subject, /^\d{6} is your Mon Nzonzi code$/);
assert.match(sent[0].htmlContent, /<html lang="en">[\s\S]*Hello Marie Lukusa, <strong>here is your code\.<\/strong>/);
assert.match(sent[0].textContent, /^Hello Marie Lukusa,\n[\s\S]*The Mon Nzonzi team$/);
assert.equal(languageOf('marie@example.test'), 'en');
await signup('paul@example.test');
assert.equal(sent[1].subject, 'Bienvenue sur Mon Nzonzi, Marie');
assert.equal(languageOf('paul@example.test'), undefined);
// La langue suit le dernier choix fait par la personne connectée ; le retour au français efface la ligne.
const session = familyCookie(db, 'famille@example.test', 'Famille Mbemba');
await get('/famille', { Cookie: session + '; mnz_langue=de' });
assert.equal(languageOf('famille@example.test'), 'de');
await get('/famille', { Cookie: session });
assert.equal(languageOf('famille@example.test'), 'de');
// Demande en allemand à un nzonzi qui a choisi le néerlandais : chacun reçoit son email dans sa langue, le message reste
// tel qu'écrit, et la copie de l'équipe part à part en français.
const profile = { firstName: 'Awa', lastName: 'Mbemba', contactEmail: 'awa@example.test', city: 'Anvers', region: 'Anvers', languages: 'français', bio: 'Nzonzi.', rate: '300' };
db.prepare("INSERT INTO nzozi_profiles (user_id, profile_json, published_json, updated_at, email, status, slug, reviewed_at) VALUES ('awa', ?, ?, ?, 'awa@example.test', 'approved', 'awa-mbemba', ?)").run(JSON.stringify(profile), JSON.stringify(profile), new Date().toISOString(), new Date().toISOString());
db.prepare("INSERT INTO mail_languages (email, lang, updated_at) VALUES ('awa@example.test', 'nl', ?)").run(new Date().toISOString());
sent.length = 0;
const message = 'Message :\nLe mariage.';
r = await post('/nzonzi/awa-mbemba', { reference: crypto.randomUUID(), nom: 'Famille Mbemba', pays: 'Belgique', ville: 'Anvers', lieu: 'Autre lieu', ceremonie: 'dot', date: '2027-06-12', message, accord: 'oui' }, { Cookie: session + '; mnz_langue=de' });
assert.equal(r.status, 303);
assert.deepEqual(sent.map(m => m.to[0].email), ['awa@example.test', 'admin@example.test', 'famille@example.test']);
assert.match(sent[0].subject, /^Nieuwe aanvraag van Famille Mbemba · Bruidsschat · Antwerpen \(België\)$/);
assert.equal(sent[0].bcc, undefined);
assert.match(sent[0].textContent, /Ceremonie: Bruidsschat op 12 juni 2027/);
assert.ok(sent[0].textContent.includes('\nBericht:\n' + message + '\n') && sent[0].htmlContent.includes('>' + message + '<'));
assert.match(sent[1].subject, /^Nouvelle demande de Famille Mbemba/);
assert.match(sent[1].textContent, /^Bonjour Awa,/);
assert.equal(sent[2].subject, 'Ihre Anfrage wurde an Awa weitergeleitet');
assert.match(sent[2].textContent, /Zeremonie: Brautpreis am 12\. Juni 2027[\s\S]*Ihr Team von Mon Nzonzi$/);
await get('/famille', { Cookie: session + '; mnz_langue=fr' });
assert.equal(languageOf('famille@example.test'), undefined);
// Tâche quotidienne : la langue d'une adresse sans compte, profil ni demande est effacée, les autres sont gardées.
db.prepare("INSERT INTO mail_languages (email, lang, updated_at) VALUES ('perdu@example.test', 'en', ?)").run(new Date().toISOString());
const tasks = [];
await worker.scheduled({ scheduledTime: Date.now() }, env, { waitUntil: task => tasks.push(task) });
await Promise.all(tasks);
assert.deepEqual(db.prepare('SELECT email FROM mail_languages ORDER BY email').all().map(row => row.email), ['awa@example.test', 'marie@example.test']);
// Un message très court n'empêche pas la traduction du reste ; une phrase inconnue reste en français.
assert.equal(translateMail({ subject: '', text: 'Bonjour a,\n\nMessage : a\nPhrase inconnue.', html: '' }, 'en', ['a']).text, 'Hello a,\n\nMessage: a\nPhrase inconnue.');
// Sans la table (migration pas encore passée), les emails partent en français.
db.exec('DROP TABLE mail_languages');
sent.length = 0;
assert.equal((await signup('table@example.test', null)).status, 303);
assert.equal(sent[0].subject, 'Bienvenue sur Mon Nzonzi, Marie');

console.log('Langues (français / anglais / allemand / néerlandais) : OK');
