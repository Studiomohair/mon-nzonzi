// Formulaire « Contactez-nous » (/contact) et bouton « S'inscrire en tant que nzonzi » de l'accueil (Brevo simulé).
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { createTestDb } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const origin = 'https://test.example';
const sent = [];
let brevoUp = true;
globalThis.fetch = async (url, init) => {
  assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
  sent.push(JSON.parse(init.body));
  return new Response('{}', { status: brevoUp ? 201 : 500 });
};
const env = { DB, NZOZI_ADMIN_EMAILS: 'admin@example.test', BREVO_API_KEY: 'cle-test', BREVO_SENDER_EMAIL: 'contact@mon-nzonzi.fr' };
const noMail = { ...env, BREVO_API_KEY: undefined };
const get = async (path, e = env) => (await worker.fetch(new Request(origin + path), e)).text();
const form = { motif: 'probleme', profil: 'famille', nom: 'Famille Mbemba', email: 'famille@example.test', telephone: '', message: 'Je ne reçois pas le code de confirmation.' };
const post = (data, e = env, headers = {}) => worker.fetch(new Request(origin + '/contact', { method: 'POST', redirect: 'manual', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '203.0.113.7', ...headers }, body: new URLSearchParams(data).toString() }), e);

// Accueil : bouton d'inscription nzonzi dans le bandeau ; lien « Contactez-nous » dans le pied de page de toutes les pages.
const home = await get('/');
assert.match(home, /class="hero-actions"><a class="btn" href="\/partenaire\/inscription">S’inscrire en tant que nzonzi <svg/);
assert.match(home, /<a class="btn outline-light" href="#nzonzi">Trouver un nzonzi<\/a>/);
for (const path of ['/', '/faq', '/blog', '/cgu', '/contact']) assert.match(await get(path), /<a class="footer-contact" href="\/contact">Contactez-nous<\/a>/, path);
assert.match(await get('/sitemap.xml'), /\/contact</);

// Page : formulaire avec les deux motifs ; sans Brevo, seulement l'adresse email.
const page = await get('/contact');
assert.match(page, /<form class="panel review-form" method="post" action="\/contact">/);
assert.match(page, /Demande d’informations/);
assert.match(page, /Signaler une difficulté/);
assert.match(page, /name="site"/);
assert.match(await get('/contact?motif=probleme'), /value="probleme" required checked/);
assert.doesNotMatch(await get('/contact', noMail), /<form/);
assert.equal((await post(form, noMail)).status, 405);

// Envoi : email à l'équipe, « Répondre » vers la personne, retour sur la confirmation.
let res = await post(form);
assert.equal(res.status, 303);
assert.equal(res.headers.get('Location'), '/contact?envoye=1');
assert.equal(sent.length, 1);
assert.deepEqual(sent[0].to, [{ email: 'admin@example.test' }]);
assert.equal(sent[0].subject, 'Difficulté signalée : Famille Mbemba');
assert.deepEqual(sent[0].replyTo, { email: 'famille@example.test', name: 'Famille Mbemba' });
assert.match(sent[0].textContent, /Profil : Une famille/);
assert.match(sent[0].textContent, /Je ne reçois pas le code/);
assert.doesNotMatch(sent[0].textContent, /Téléphone/);
assert.match(await get('/contact?envoye=1'), /est bien parti/);
// Le message n'est pas gardé en base : seulement l'empreinte d'IP et l'heure.
const rows = db.prepare('SELECT * FROM contact_form_sends').all();
assert.equal(rows.length, 1);
assert.deepEqual(Object.keys(rows[0]).sort(), ['created_at', 'ip_hash']);
assert.doesNotMatch(rows[0].ip_hash, /203\.0\.113\.7/);

// Demande d'information d'un nzonzi, avec téléphone.
await post({ ...form, motif: 'info', profil: 'nzonzi', telephone: '06 00 00 00 00', message: 'Comment fixer mon tarif ?' });
assert.equal(sent[1].subject, 'Demande d’informations : Famille Mbemba');
assert.match(sent[1].textContent, /Téléphone : 06 00 00 00 00/);

// Erreurs : champs manquants, origine, robot, saisie conservée et échappée.
res = await post({ ...form, motif: '' });
assert.equal(res.status, 400);
assert.match(await res.text(), /Choisissez le motif/);
res = await post({ ...form, email: 'pas-un-email', nom: '<b>X</b>' });
assert.equal(res.status, 400);
const html = await res.text();
assert.match(html, /Vérifiez votre adresse email/);
assert.match(html, /&lt;b&gt;X&lt;\/b&gt;/);
assert.equal((await post({ ...form, message: 'court' })).status, 400);
assert.equal((await post(form, env, { Origin: 'https://ailleurs.example' })).status, 403);
assert.equal((await post({ ...form, site: 'http://spam' })).status, 303);
assert.equal(sent.length, 2);

// Brevo en panne : message d'erreur, la saisie est conservée.
brevoUp = false;
res = await post(form, env, { 'CF-Connecting-IP': '203.0.113.8' });
assert.equal(res.status, 503);
assert.match(await res.text(), /n’a pas pu partir/);
brevoUp = true;

// Limite : 5 messages par heure et par adresse IP.
for (let i = 0; i < 3; i++) assert.equal((await post(form)).status, 303);
res = await post(form);
assert.equal(res.status, 429);
assert.match(await res.text(), /Trop de messages/);
assert.equal((await post(form, env, { 'CF-Connecting-IP': '203.0.113.9' })).status, 303);

console.log('check-contact-us : OK');
