// Blog pédagogique : pages, liens, SEO (meta, données structurées, sitemap) et indexation ouverte (pages publiques seulement).
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { blogArticles } from '../worker/blog.js';
import { createTestDb } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const data = { firstName: 'Jean', lastName: 'Mavungu', contactEmail: 'prive@example.test', city: 'Saint-Denis', region: 'Île-de-France', languages: 'français, lingala', bio: 'J’accompagne les familles.', rate: '255' };
db.prepare("INSERT INTO nzozi_profiles (user_id, profile_json, updated_at, email, status, published_json, slug, reviewed_at) VALUES ('u1', ?, '2026-11-20', 'u1@example.test', 'approved', ?, 'jean-mavungu', '2026-11-20')").run(JSON.stringify(data), JSON.stringify(data));
const env = { DB };
const visit = (path, init) => worker.fetch(new Request('https://test.example' + path, init), env);
const jsonLd = html => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(m => JSON.parse(m[1]));

assert.equal(blogArticles.length, 7);
assert.equal(new Set(blogArticles.map(a => a.slug)).size, 7);

// Index du blog
const index = await visit('/blog');
assert.equal(index.status, 200);
assert.equal(index.headers.get('X-Robots-Tag'), 'all');
const indexHtml = await index.text();
assert.match(indexHtml, /<meta name="robots" content="index,follow">/);
assert.match(indexHtml, /<link rel="canonical" href="https:\/\/mon-nzonzi\.fr\/blog">/);
for (const a of blogArticles) assert.ok(indexHtml.includes('href="/blog/' + a.slug + '"'), a.slug);
assert.deepEqual(jsonLd(indexHtml).map(d => d['@type']), ['Blog', 'BreadcrumbList']);
assert.equal((await visit('/blog/')).status, 301);

// Chaque article : titre < 70 signes, description 110-170, canonical, JSON-LD valide, liens internes existants.
const slugs = new Set(blogArticles.map(a => a.slug));
for (const a of blogArticles) {
  assert.ok(a.seoTitle.length <= 70, a.slug + ' title ' + a.seoTitle.length);
  assert.ok(a.description.length >= 110 && a.description.length <= 170, a.slug + ' description ' + a.description.length);
  for (const s of a.related) assert.ok(slugs.has(s), s);
  for (const [, s] of a.body.matchAll(/href="\/blog\/([^"]+)"/g)) assert.ok(slugs.has(s), 'lien ' + s);
  const res = await visit('/blog/' + a.slug);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('X-Robots-Tag'), 'all');
  const html = await res.text();
  assert.equal((html.match(/<h1/g) || []).length, 1);
  assert.match(html, /<meta name="robots" content="index,follow">/);
  assert.ok(html.includes(`<link rel="canonical" href="https://mon-nzonzi.fr/blog/${a.slug}">`));
  assert.ok(html.includes('<meta property="og:type" content="article">'));
  const types = jsonLd(html);
  assert.deepEqual(types.map(d => d['@type']), ['Article', 'FAQPage', 'BreadcrumbList']);
  assert.equal(types[1].mainEntity.length, a.faq.length);
  assert.match(html, /Les coutumes varient/);
  assert.match(html, /href="\/nzonzi"/);
}
// Encarts vers les planners : seulement quand la vente est ouverte, prix dans la devise du visiteur, traduits.
const guide = '/blog/organiser-son-mariage-congolais';
assert.doesNotMatch(await (await visit(guide)).text(), /class="blog-planner|\/boutique/);
const shopEnv = { DB, PLANNER_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_x' };
const guideWith = async headers => (await worker.fetch(new Request('https://test.example' + guide, { headers }), shopEnv)).text();
const guideHtml = await guideWith({});
assert.equal((guideHtml.match(/<aside class="blog-planner/g) || []).length, 3);
for (const link of ['/boutique?planner=homme#acheter', '/boutique?planner=couple#acheter', '/boutique?planner=deux#acheter', '/boutique#vue-homme', '/boutique#vue-couple']) assert.ok(guideHtml.includes(`href="${link}"`), link);
assert.doesNotMatch(guideHtml, /<!--planner:/);
for (const lang of ['en', 'de', 'nl']) {
  const html = await guideWith({ Cookie: 'mnz_langue=' + lang });
  assert.ok(html.includes(`/medias/boutique/couple-prestataires-${lang}.webp`));
  assert.doesNotMatch(html.split('<main')[1].split('</main>')[0].replace(/<[^>]+>/g, ' '), /Essayer gratuitement|Paiement unique|mairie|prestataire/, lang);
}
assert.equal((await visit('/blog/inconnu')).status, 404);
assert.equal((await visit('/blog', { method: 'POST' })).status, 405);
assert.equal((await visit('/blog/c-est-quoi-un-nzonzi', { method: 'HEAD' })).status, 200);

// Accueil : lien Blog, aperçu des articles, indexable.
const home = await (await visit('/')).text();
assert.match(home, /<a href="\/blog">Blog<\/a>/);
assert.match(home, /Comprendre <strong>la dot<\/strong>/);
assert.match(home, /<meta name="robots" content="index,follow">/);
assert.match(home, /<meta name="description"/);
// Accueil : texte sur le rôle du nzonzi ; la FAQ est sur sa propre page /faq (affichée et en données structurées).
assert.match(home, /Le nzonzi, <strong>porte-parole<\/strong> de votre famille/);
assert.ok(home.includes('href="/blog/fiancailles-congolaises-pre-dot"'));
assert.deepEqual(jsonLd(home).map(d => d['@type']), ['WebSite']);
assert.doesNotMatch(home, /Combien coûte un nzonzi/);
assert.match(home, /href="\/faq">FAQ<\/a>/);
const faq = await (await visit('/faq')).text();
assert.match(faq, /<h2 id="verification">Les profils sont-ils vérifiés/);
assert.match(faq, /badge « Nzonzi vérifié »/);
const faqLd = jsonLd(faq);
assert.deepEqual(faqLd.map(d => d['@type']), ['FAQPage', 'BreadcrumbList']);
assert.equal(faqLd[0].mainEntity.length, 5);
for (const q of faqLd[0].mainEntity) assert.ok(faq.includes(q.name), q.name);
assert.match(faq, /<link rel="canonical" href="https:\/\/mon-nzonzi\.fr\/faq">/);
// Fiche : description, sans email ni téléphone.
const fiche = await (await visit('/nzonzi/jean-mavungu')).text();
assert.match(fiche, /<link rel="canonical" href="https:\/\/mon-nzonzi\.fr\/nzonzi\/jean-mavungu">/);
assert.doesNotMatch(fiche, /prive@example\.test/);
assert.match(fiche, /<title>Jean M\.?[^<]*, nzonzi à Saint-Denis · fiançailles et dot<\/title>/);

// robots.txt : site ouvert, espaces privés exclus, sitemap déclaré.
const robots = await (await visit('/robots.txt')).text();
assert.doesNotMatch(robots, /Disallow: \/\n/);
assert.match(robots, /Disallow: \/partenaire/);
assert.match(robots, /Disallow: \/api\//);
assert.match(robots, /Sitemap: https:\/\/mon-nzonzi.fr\/sitemap.xml/);
// Une page privée ou sans SEO reste noindex.
assert.match(await (await visit('/mentions-legales')).text(), /<meta name="robots" content="noindex,nofollow">/);
const map = await visit('/sitemap.xml');
assert.match(map.headers.get('Content-Type'), /application\/xml/);
const xml = await map.text();
assert.match(xml, /<loc>https:\/\/mon-nzonzi\.fr\/blog<\/loc>/);
for (const a of blogArticles) assert.ok(xml.includes(`<loc>https://mon-nzonzi.fr/blog/${a.slug}</loc>`));
assert.match(xml, /nzonzi\/jean-mavungu/);
assert.match(xml, /<loc>https:\/\/mon-nzonzi\.fr\/nzonzi<\/loc>/);
// Seule l’inscription des nzonzi est ouverte à Google dans /partenaire.
assert.match(xml, /<loc>https:\/\/mon-nzonzi\.fr\/partenaire\/inscription<\/loc>/);
assert.doesNotMatch(xml.replace('/partenaire/inscription', ''), /partenaire|api/);
assert.match(robots, /Allow: \/partenaire\/inscription\n/);
// Page /nzonzi : annuaire avec sa propre adresse, filtres compris (une seule adresse canonique).
const list = await (await visit('/nzonzi?ethnie=Kongo')).text();
assert.match(list, /<title>Les nzonzi : [^<]*<\/title>/);
assert.match(list, /<h1 id="directory-title">/);
assert.match(list, /<form class="filters(?: open)?" role="search" action="\/nzonzi"/);
assert.match(list, /href="\/nzonzi">Effacer les filtres/);
assert.match(list, /<link rel="canonical" href="https:\/\/mon-nzonzi\.fr\/nzonzi">/);
assert.match(list, /<meta name="robots" content="index,follow">/);
assert.deepEqual(jsonLd(list).map(d => d['@type']), ['BreadcrumbList']);
assert.equal((await visit('/nzonzi', { method: 'POST' })).status, 405);
// Descriptions courtes : Google coupe au-delà d’environ 155 signes.
for (const page of [home, list, fiche, faq]) { const text = page.match(/<meta name="description" content="([^"]*)"/)[1]; assert.ok(text.length <= 160, text); }

// Image de partage
const og = await visit('/assets/partage.png');
assert.equal(og.status, 200);
assert.equal(og.headers.get('Content-Type'), 'image/png');

console.log('Blog OK');
