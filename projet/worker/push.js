// Notifications sur le téléphone (Web Push : app installée depuis le site, Chrome, Safari 16.4+, Firefox).
// - Une famille ou un nzonzi connecté les active depuis son espace (bouton « Activer les notifications ») :
//   l'abonnement du navigateur est gardé dans push_subscriptions (migration 0030), lié à son compte et à sa session.
// - Elles partent avec certains emails (option push de sendMail, worker/catalog.js) : nouvelle demande, message,
//   réservation et paiement, rendez-vous. Jamais pour un code, un mot de passe ou une relance.
// - Le contenu est chiffré pour le seul navigateur abonné (RFC 8291) et signé avec la clé VAPID du site (RFC 8292).
//   Cette clé est créée une fois et gardée en base (push_keys) : aucun réglage ni secret à ajouter dans Cloudflare.
// - Un navigateur connecté aux deux espaces a un abonnement par espace (migration 0031).
// - Déconnexion : l'abonnement de cet appareil est supprimé. Mot de passe ou email changé : ceux des autres appareils,
//   déconnectés eux aussi. Mot de passe oublié, suppression du compte famille : tous ses abonnements.
// Module sans dépendance : placé en tête par scripts/bundle-worker.mjs.

const PUSH_CONTACT = 'mailto:contact@mon-nzonzi.fr';
// Services de notification des navigateurs (le Worker n'envoie jamais ailleurs).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^(?:[a-z0-9-]+\.)*push\.apple\.com$/, /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/];
export const PUSH_ROLES = { nzonzi: 'mnz_nzonzi', famille: 'mnz_famille' };
const PUSH_MAX_PER_ACCOUNT = 10;

const pushEnc = new TextEncoder();
const pushB64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function pushUnb64u(value) {
  const s = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
const pushConcat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
async function pushSha256(value) { return pushB64u(await crypto.subtle.digest('SHA-256', pushEnc.encode(value))); }

export function pushEndpointAllowed(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && endpoint.length <= 1000 && PUSH_HOSTS.some(re => re.test(url.hostname));
  } catch { return false; }
}

// Clé VAPID du site : créée au premier besoin, puis toujours la même (les abonnements y sont liés).
export async function pushKeys(env) {
  const read = () => env.DB.prepare('SELECT public_key, private_jwk FROM push_keys WHERE id = 1').bind().first();
  let row = await read();
  if (!row) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const publicKey = pushB64u(await crypto.subtle.exportKey('raw', pair.publicKey));
    const privateJwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
    await env.DB.prepare('INSERT OR IGNORE INTO push_keys (id, public_key, private_jwk, created_at) VALUES (1, ?, ?, ?)').bind(publicKey, privateJwk, new Date().toISOString()).run();
    row = await read();
  }
  return { publicKey: row.public_key, privateJwk: JSON.parse(row.private_jwk) };
}

export async function vapidHeader(endpoint, keys, now = Date.now()) {
  const header = pushB64u(pushEnc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = pushB64u(pushEnc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: PUSH_CONTACT })));
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, pushEnc.encode(header + '.' + claims));
  return `vapid t=${header}.${claims}.${pushB64u(signature)}, k=${keys.publicKey}`;
}

async function pushHkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}
// Chiffrement « aes128gcm » (RFC 8188 / RFC 8291), un seul enregistrement.
export async function pushEncrypt(payload, p256dh, auth) {
  const uaPublic = pushUnb64u(p256dh);
  const secret = pushUnb64u(auth);
  if (uaPublic.length !== 65 || secret.length !== 16) throw new Error('Clés d’abonnement invalides');
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const remote = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: remote }, local.privateKey, 256));
  const ikm = await pushHkdf(secret, shared, pushConcat(pushEnc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await pushHkdf(salt, ikm, pushEnc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await pushHkdf(salt, ikm, pushEnc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, pushConcat(pushEnc.encode(payload), new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return pushConcat(header, asPublic, cipher);
}

// Envoi à un abonnement. Retourne 'ok', 'gone' (abonnement à supprimer) ou 'error'.
async function pushOne(env, keys, sub, message, fetcher = fetch) {
  if (!pushEndpointAllowed(sub.endpoint)) return 'gone';
  try {
    const body = await pushEncrypt(JSON.stringify(message), sub.p256dh, sub.auth);
    const response = await fetcher(sub.endpoint, {
      method: 'POST',
      headers: { Authorization: await vapidHeader(sub.endpoint, keys), TTL: '86400', Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' },
      body,
    });
    if (response.status === 404 || response.status === 410) return 'gone';
    return response.ok ? 'ok' : 'error';
  } catch { return 'error'; }
}

// Adresse d'une notification : seulement un chemin du site.
export function pushPath(link) {
  try { const url = new URL(String(link || '/'), 'https://mon-nzonzi.fr'); return (url.pathname + url.search + url.hash).slice(0, 300); } catch { return '/'; }
}

// Notifications pour des adresses email : comptes famille, comptes nzonzi, et email de contact de la fiche d'un nzonzi.
export async function sendPush(env, emails, { title, body, url, tag }, fetcher = fetch) {
  if (!env?.DB) return 0;
  const list = [...new Set((emails || []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean))].slice(0, 20);
  if (!list.length) return 0;
  try {
    const marks = list.map(() => '?').join(', ');
    const { results } = await env.DB.prepare(`SELECT DISTINCT endpoint, p256dh, auth FROM push_subscriptions WHERE
      (role = 'famille' AND account_id IN (SELECT id FROM family_accounts WHERE lower(email) IN (${marks})))
      OR (role = 'nzonzi' AND (account_id IN (SELECT id FROM nzonzi_accounts WHERE lower(email) IN (${marks}))
        OR account_id IN (SELECT user_id FROM nzozi_profiles WHERE lower(json_extract(profile_json, '$.contactEmail')) IN (${marks}))))
      LIMIT 40`).bind(...list, ...list, ...list).all();
    if (!results?.length) return 0;
    const keys = await pushKeys(env);
    const message = { title: String(title || 'Mon Nzonzi').slice(0, 120), body: String(body || '').slice(0, 240), url: pushPath(url), tag: tag || undefined };
    let sent = 0;
    const now = new Date().toISOString();
    await Promise.all(results.map(async sub => {
      const result = await pushOne(env, keys, sub, message, fetcher);
      if (result === 'gone') await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(sub.endpoint).run();
      if (result === 'ok') { sent++; await env.DB.prepare('UPDATE push_subscriptions SET last_sent_at = ? WHERE endpoint = ?').bind(now, sub.endpoint).run(); }
    }));
    return sent;
  } catch { return 0; }
}

function pushCookie(request, name) {
  const match = (request.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([A-Za-z0-9_-]{20,80})'));
  return match ? match[1] : '';
}
// Session de cet appareil (empreinte du cookie, comme en base) : sert à retirer l'abonnement à la déconnexion.
export async function pushSessionHash(request, role) {
  const token = pushCookie(request, PUSH_ROLES[role]);
  return token ? pushSha256(token) : '';
}
// Déconnexion : plus de notifications sur cet appareil pour ce compte.
export async function forgetDevicePush(env, request, role) {
  const hash = await pushSessionHash(request, role);
  if (hash && env?.DB) { try { await env.DB.prepare('DELETE FROM push_subscriptions WHERE role = ? AND session_hash = ?').bind(role, hash).run(); } catch {} }
}
// Tous les appareils du compte, sauf celui de cette demande (keep) quand il reste connecté.
export async function forgetAccountPush(env, role, accountId, keep = null) {
  const hash = keep ? await pushSessionHash(keep, role) : '';
  if (env?.DB) { try { await env.DB.prepare("DELETE FROM push_subscriptions WHERE role = ? AND account_id = ? AND (? = '' OR session_hash != ?)").bind(role, accountId, hash, hash).run(); } catch {} }
}

const pushJson = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
// /api/notifications : GET → clé publique ; POST → activer sur cet appareil ; DELETE → désactiver sur cet appareil.
// sessions = { nzonzi, famille } : comptes connectés (vérifiés côté serveur), l'un ou l'autre ou aucun.
export async function pushRoute(request, env, url, sessions) {
  if (!env?.DB) return pushJson({ error: 'Service indisponible.' }, 503);
  if (request.method === 'GET') {
    try { return pushJson({ publicKey: (await pushKeys(env)).publicKey }); } catch { return pushJson({ error: 'Service indisponible.' }, 503); }
  }
  if (!['POST', 'DELETE'].includes(request.method)) return pushJson({ error: 'Méthode non autorisée.' }, 405);
  if (request.headers.get('Origin') !== url.origin) return pushJson({ error: 'Origine non autorisée.' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return pushJson({ error: 'Format non autorisé.' }, 415);
  const raw = await request.text();
  if (raw.length > 3000) return pushJson({ error: 'Requête trop volumineuse.' }, 413);
  let data;
  try { data = JSON.parse(raw); } catch { return pushJson({ error: 'Requête invalide.' }, 400); }
  const endpoint = typeof data?.endpoint === 'string' ? data.endpoint : '';
  if (!pushEndpointAllowed(endpoint)) return pushJson({ error: 'Abonnement invalide.' }, 400);
  if (request.method === 'DELETE') {
    // Seul le propriétaire de l'abonnement (même appareil connecté) peut le retirer.
    const owners = Object.entries(sessions).filter(([, s]) => s).map(([role, s]) => [role, s.id]);
    for (const [role, id] of owners) await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND role = ? AND account_id = ?').bind(endpoint, role, id).run();
    return pushJson({ ok: true });
  }
  const role = data.espace === 'famille' ? 'famille' : data.espace === 'nzonzi' ? 'nzonzi' : '';
  const account = role && sessions[role];
  if (!account) return pushJson({ error: 'Connexion requise.' }, 401);
  const p256dh = typeof data.keys?.p256dh === 'string' ? data.keys.p256dh : '';
  const auth = typeof data.keys?.auth === 'string' ? data.keys.auth : '';
  try { if (pushUnb64u(p256dh).length !== 65 || pushUnb64u(auth).length !== 16) throw 0; } catch { return pushJson({ error: 'Abonnement invalide.' }, 400); }
  const now = new Date().toISOString();
  try {
    await env.DB.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, role, account_id, session_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint, role) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, account_id = excluded.account_id, session_hash = excluded.session_hash, created_at = excluded.created_at`)
      .bind(endpoint, p256dh, auth, role, account.id, await pushSessionHash(request, role), now).run();
    // Au plus PUSH_MAX_PER_ACCOUNT appareils par compte : les plus anciens sont retirés.
    await env.DB.prepare(`DELETE FROM push_subscriptions WHERE role = ? AND account_id = ? AND endpoint NOT IN (SELECT endpoint FROM push_subscriptions WHERE role = ? AND account_id = ? ORDER BY created_at DESC LIMIT ${PUSH_MAX_PER_ACCOUNT})`).bind(role, account.id, role, account.id).run();
    return pushJson({ ok: true });
  } catch { return pushJson({ error: 'Action impossible pour le moment. Réessayez.' }, 503); }
}
