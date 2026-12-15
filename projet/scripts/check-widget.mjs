// Chiffres du widget iPhone (/widget/chiffres.json) : totaux exacts, et aucune donnée personnelle dans la réponse.
import assert from 'node:assert/strict';
import worker, { parisDay, widgetStats } from '../worker/index.js';
import { createTestDb } from './d1-test-db.mjs';

const { db, DB } = createTestDb();
const env = { DB };
const ctx = { waitUntil() {} };
const get = (init = {}) => worker.fetch(new Request('https://example.test/widget/chiffres.json', init), env, ctx);

// Base vide : des zéros, pas d'erreur.
assert.deepEqual(await (await get()).json(), { v: 1, demandes: { aujourdhui: 0, semaine: 0, mois: 0, sansReponse: 0 }, nzonzi: { enLigne: 0, aValider: 0 }, visiteurs: { aujourdhui: 0, jours: [0, 0, 0, 0, 0, 0, 0] } });

const now = Date.parse('2026-12-15T12:00:00Z');
const profile = db.prepare('INSERT INTO nzozi_profiles (user_id, profile_json, updated_at, email, status, published_json, slug) VALUES (?, ?, ?, ?, ?, ?, ?)');
const json = JSON.stringify({ firstName: 'Prenomsecret', lastName: 'Nomsecret', city: 'Villesecrete' });
profile.run('u1', json, '2026-12-01', 'secret1@example.test', 'approved', json, 'un');
profile.run('u2', json, '2026-12-01', 'secret2@example.test', 'pending', json, 'deux');
profile.run('u3', json, '2026-12-01', 'secret3@example.test', 'pending', null, null);
const request = db.prepare("INSERT INTO contact_requests (reference, profile_slug, family_name, family_email, ceremony_city, message, ip_hash, status, created_at, read_at) VALUES (?, 'un', 'Famillesecrete', 'famille@example.test', 'Villesecrete', 'Messagesecret', 'x', ?, ?, ?)");
request.run('r1', 'sent', '2026-12-15T08:00:00.000Z', null);       // aujourd'hui
request.run('r2', 'sent', '2026-12-14T23:30:00.000Z', null);       // aujourd'hui à Paris (0 h 30)
request.run('r3', 'sent', '2026-12-10T08:00:00.000Z', null);       // cette semaine, sans réponse depuis plus de 48 h
request.run('r4', 'sent', '2026-12-02T08:00:00.000Z', '2026-12-03T08:00:00.000Z'); // ce mois-ci, lue
request.run('r5', 'sent', '2026-11-30T08:00:00.000Z', '2026-12-01T08:00:00.000Z'); // mois dernier
request.run('r6', 'pending', '2026-12-15T09:00:00.000Z', null);    // pas encore envoyée : non comptée
db.prepare("INSERT INTO site_visits_daily (day, visitors, views) VALUES ('2026-12-15', 4, 9), ('2026-12-13', 7, 20), ('2026-12-01', 50, 90)").run();

assert.equal(parisDay(now), '2026-12-15');
const stats = await widgetStats(env, now, '2026-01-01');
assert.deepEqual(stats, { v: 1, demandes: { aujourdhui: 2, semaine: 3, mois: 4, sansReponse: 1 }, nzonzi: { enLigne: 2, aValider: 2 }, visiteurs: { aujourdhui: 4, jours: [0, 0, 0, 0, 7, 0, 4] } });

// Demandes de test exclues : celles d'avant le 15/12/2026 à 0 h (Paris), et celles envoyées avec une adresse de l'équipe.
assert.deepEqual((await widgetStats(env, now)).demandes, { aujourdhui: 2, semaine: 2, mois: 2, sansReponse: 0 });
db.prepare("UPDATE contact_requests SET family_email = 'Equipe@example.test' WHERE reference = 'r1'").run();
assert.deepEqual((await widgetStats({ DB, NZOZI_ADMIN_EMAILS: 'autre@example.test, equipe@example.test' }, now)).demandes, { aujourdhui: 1, semaine: 1, mois: 1, sansReponse: 0 });
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM contact_requests').get().n, 6);

const response = await get();
assert.equal(response.status, 200);
assert.match(response.headers.get('Content-Type'), /application\/json/);
assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow');
assert.doesNotMatch(await response.text(), /secret|example\.test|famille@/i);
assert.equal((await get({ method: 'POST' })).status, 405);
assert.equal((await worker.fetch(new Request('https://example.test/widget/chiffres.json'), {}, ctx)).status, 503);
console.log('Widget : OK');
