// Langues du site : le français reste la langue par défaut ; le visiteur peut choisir le lingala.
//
// Les pages sont toujours écrites en français dans le code. Quand le visiteur a choisi le lingala
// (cookie mnz_langue, posé par /langue/ln), la page HTML est traduite juste avant d'être envoyée,
// à partir du dictionnaire français → lingala de worker/lingala.js. Une phrase absente du
// dictionnaire reste en français : rien ne casse si une traduction manque.
//
// Ce qui est traduit : le texte entre les balises, les blocs avec mise en forme (<p>… <strong>…</strong> …</p>),
// les attributs visibles (placeholder, aria-label, title, alt, meta description), les textes des scripts
// de la page et les messages d'erreur renvoyés en JSON. L'espace admin reste en français.
// Ajouter une langue (ex. kikongo) : un dictionnaire de plus dans LANGUAGES.
import { lingala } from './lingala.js';

export const LANGUAGE_COOKIE = 'mnz_langue';
const LANGUAGES = { ln: { name: 'Lingala', dictionary: lingala } };
const SPACES = /\s+/g;
const normalizeKey = value => String(value).replace(SPACES, ' ').trim();
const compiled = new Map();
// Le dictionnaire accepte des modèles avec {n} ou {x} (nombres, noms…) : « {n} demandes » → « Masɛngi {n} ».
function compile(dictionary) {
  if (compiled.has(dictionary)) return compiled.get(dictionary);
  const exact = new Map(), patterns = [];
  for (const [fr, ln] of Object.entries(dictionary)) {
    const key = normalizeKey(fr);
    if (!ln) continue;
    if (/\{[a-z]\}/.test(key)) {
      const names = [];
      const source = key.split(/(\{[a-z]\})/).map(part => {
        const m = /^\{([a-z])\}$/.exec(part);
        if (m) { names.push(m[1]); return m[1] === 'n' ? '([0-9][0-9 ,.  ]*)' : '(.+?)'; }
        return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }).join('');
      patterns.push({ re: new RegExp('^' + source + '$'), names, ln });
    } else exact.set(key, ln);
  }
  const table = { exact, patterns };
  compiled.set(dictionary, table);
  return table;
}
// Traduit un segment (texte ou HTML) ; renvoie null s'il est absent du dictionnaire.
function lookup(table, raw) {
  const key = normalizeKey(raw);
  if (!key) return null;
  if (table.exact.has(key)) return table.exact.get(key);
  for (const { re, names, ln } of table.patterns) {
    const m = re.exec(key);
    if (m) return names.reduce((out, name, i) => out.split('{' + name + '}').join(m[i + 1]), ln);
  }
  return null;
}
// Segments rencontrés sans traduction (outil scripts/i18n-collecte.mjs, jamais actif en production).
const NEVER = new Set(['Français', 'Lingala', 'Mon Nzonzi', 'Nzonzi', 'nzonzi', 'Blog', 'FAQ', 'Instagram', '@monnzonzi', 'Langue · Lokóta']);
function missed(key, kind) {
  const set = globalThis.__mnzI18nMisses;
  if (NEVER.has(normalizeKey(key))) return;
  // Morceau d'une phrase déjà traduite en lingala (bloc traduit d'un tenant) : rien ne manque.
  if (globalThis.__mnzI18nValues === undefined) globalThis.__mnzI18nValues = Object.values(lingala).join('\u0001');
  if (globalThis.__mnzI18nValues.includes(normalizeKey(key))) return;
  if (set && /[A-Za-zÀ-ÿ]/.test(key) && !/^[\w.+-]+@[\w.-]+$/.test(key)) set.add(kind + '\t' + (globalThis.__mnzI18nPath || '') + '\t' + normalizeKey(key));
}
const keepEdges = (raw, value) => raw.match(/^\s*/)[0] + value + raw.match(/\s*$/)[0];
// Balises dont le contenu (avec mise en forme) peut être traduit d'un bloc.
const BLOCKS = 'p|li|h1|h2|h3|h4|dt|dd|td|th|label|legend|summary|small|figcaption|blockquote|button|span|strong|em|a|div';
// Le contenu d'un bloc ne peut contenir que de la mise en forme : les blocs les plus intérieurs sont trouvés.
const BLOCK_RE = new RegExp(`<(${BLOCKS})(\\s[^>]*)?>((?:[^<]|<(?=\\/?(?:strong|em|a|br|b|i)[\\s>/]))*?)</\\1>`, 'g');
// Mise en forme admise dans un bloc : gras, italique, liens, retours à la ligne (pas d'icônes ni de champs).
const INLINE = /<(?:strong|em|a|br|b|i)\b/;
const OTHER_TAG = /<(?!\/?(?:strong|em|a|br|b|i)[\s>\/])[a-z\/!]/i;
const ATTRS = /\s(placeholder|aria-label|title|alt|content|data-label|data-confirm)="([^"]*)"/g;
const JS_STRING = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.)*)`/g;

function translateMarkup(html, table, audit) {
  // Blocs avec mise en forme : traduits d'un seul tenant pour garder le sens de la phrase.
  html = html.replace(BLOCK_RE, (whole, tag, attrs = '', inner) => {
    if (!INLINE.test(inner) || OTHER_TAG.test(inner)) return whole;
    // Un bloc qui n'est qu'un lien ou qu'un mot en gras est traduit par son texte seul.
    if (!/[A-Za-zÀ-ÿ]/.test(inner.replace(/<(strong|em|a|b|i)\b[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ''))) return whole;
    const found = lookup(table, inner);
    // En collecte, un bloc manquant est noté une fois (sans noter aussi ses morceaux).
    // (si chacun de ses morceaux a déjà sa traduction, le bloc sera traduit morceau par morceau : rien ne manque).
    if (found == null) {
      if (!audit) return whole;
      const parts = inner.split(/<[^>]+>/).filter(t => /[A-Za-zÀ-ÿ]/.test(t));
      if (parts.every(t => lookup(table, t) != null || NEVER.has(normalizeKey(t)))) return whole;
      missed(inner, 'bloc');
      return `<${tag}${attrs}></${tag}>`;
    }
    return `<${tag}${attrs}>${keepEdges(inner, found)}</${tag}>`;
  });
  // Texte entre les balises.
  html = html.replace(/>([^<>]+)</g, (whole, text) => {
    if (!/[A-Za-zÀ-ÿ]/.test(text)) return whole;
    const found = lookup(table, text);
    if (found == null) { if (audit) missed(text, 'texte'); return whole; }
    return '>' + keepEdges(text, found) + '<';
  });
  // Attributs lisibles (bulles d'aide, lecteurs d'écran, champs, description).
  return html.replace(ATTRS, (whole, name, value) => {
    if (name === 'content' && !/[a-zà-ÿ] [a-zà-ÿ]/i.test(value)) return whole;
    const found = lookup(table, value);
    if (found == null) { if (audit && name !== 'content') missed(value, 'attribut'); return whole; }
    return ` ${name}="${found.replace(/"/g, '&quot;')}"`;
  });
}
function translateScript(code, table, audit) {
  return code.replace(JS_STRING, (whole, single, double, back) => {
    const value = single ?? double ?? back;
    if (!value || !/[A-Za-zÀ-ÿ]{2}/.test(value) || !/[ ’'éèàùç]/.test(value) || /^[\w./#?=&-]+$/.test(value)) return whole;
    // Les petits morceaux de HTML écrits dans les scripts sont traduits comme du HTML.
    if (/<[a-z][^>]*>/i.test(value)) return whole.replace(value, () => translateMarkup(value, table, audit));
    const found = lookup(table, value);
    if (found == null) { if (audit && !/[{}();=]|=>|\$\{/.test(value)) missed(value, 'script'); return whole; }
    const quote = single != null ? "'" : double != null ? '"' : '`';
    return quote + found.replace(/\\/g, '\\\\').replace(new RegExp(quote, 'g'), '\\' + quote).replace(/\n/g, '\\n') + quote;
  });
}
export function translateHtml(html, dictionary, audit = false) {
  const table = compile(dictionary);
  // Les scripts et styles sont séparés du reste de la page.
  return html.split(/(<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>)/).map((part, i) => {
    if (i % 2 === 0) return translateMarkup(part, table, audit);
    if (part.startsWith('<style') || /type="application\/ld\+json"/.test(part)) return part;
    const open = part.indexOf('>') + 1, close = part.lastIndexOf('</script>');
    return part.slice(0, open) + translateScript(part.slice(open, close), table, audit) + part.slice(close);
  }).join('');
}
export function translateText(text, dictionary) {
  return lookup(compile(dictionary), text) ?? text;
}

// Langue choisie par le visiteur (cookie), ou null pour le français.
export function requestLanguage(request) {
  if (globalThis.__mnzForceLanguage) return globalThis.__mnzForceLanguage;
  const m = (request.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + LANGUAGE_COOKIE + '=([a-z]{2})'));
  return m && LANGUAGES[m[1]] ? m[1] : null;
}
// /langue/ln, /langue/fr : mémorise le choix (1 an) et revient sur la page d'où vient le visiteur.
export function languageRoute(request) {
  const url = new URL(request.url);
  const m = /^\/langue\/([a-z]{2})\/?$/.exec(url.pathname);
  if (!m) return null;
  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Méthode non autorisée', { status: 405 });
  const lang = m[1];
  if (lang !== 'fr' && !LANGUAGES[lang]) return new Response('Langue inconnue', { status: 404 });
  let back = url.searchParams.get('retour') || '';
  if (!back) {
    try { const ref = new URL(request.headers.get('Referer') || ''); if (ref.origin === url.origin) back = ref.pathname + ref.search; } catch {}
  }
  if (!/^\/(?![/\\])/.test(back) || back.startsWith('/langue/')) back = '/';
  const cookie = lang === 'fr'
    ? `${LANGUAGE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; Secure`
    : `${LANGUAGE_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
  return new Response(null, { status: 303, headers: { Location: back, 'Set-Cookie': cookie, 'Cache-Control': 'private, no-store' } });
}
// Sélecteur de langue (bandeau en haut de chaque page) : chaque langue écrite dans sa propre langue.
export const languageSwitch = `<nav class="lang-switch" aria-label="Langue · Lokóta"><div class="shell"><span class="lang-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.5 4 5.5 4 9s-1.4 6.5-4 9c-2.6-2.5-4-5.5-4-9s1.4-6.5 4-9z"/></svg></span><a href="/langue/fr" lang="fr" hreflang="fr" aria-current="true">Français</a><a href="/langue/ln" lang="ln" hreflang="ln">Lingala</a></div></nav>`;
function markCurrent(html, lang) {
  return html.replace(languageSwitch, () => languageSwitch
    .replace(' aria-current="true">Français', '>Français')
    .replace(`hreflang="${lang}">`, `hreflang="${lang}" aria-current="true">`));
}

const skipTranslation = path => path.startsWith('/partenaire/admin') || path.startsWith('/api/admin');
// Traduit la réponse (HTML ou erreurs JSON) dans la langue du visiteur.
export async function localize(request, response) {
  const path = new URL(request.url).pathname;
  const type = response.headers.get('Content-Type') || '';
  const audit = Boolean(globalThis.__mnzI18nMisses);
  const lang = requestLanguage(request);
  if (audit) globalThis.__mnzI18nPath = path;
  if ((!lang && !audit) || skipTranslation(path) || request.method === 'HEAD' || !response.body) return response;
  // En mode collecte (sans langue choisie), on mesure ce qui manque au dictionnaire lingala sans rien changer.
  const dictionary = LANGUAGES[lang || 'ln'].dictionary;
  if (type.startsWith('text/html')) {
    const html = await response.text();
    let out = translateHtml(html, dictionary, audit);
    if (!lang) return new Response(html, response);
    out = markCurrent(out.replace(/<html lang="fr">/, `<html lang="${lang}">`), lang);
    const translated = new Response(out, response);
    translated.headers.set('Content-Language', lang);
    return translated;
  }
  if (type.startsWith('application/json')) {
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { return new Response(text, response); }
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      for (const key of ['error', 'message']) {
        if (typeof data[key] !== 'string') continue;
        const found = lookup(compile(dictionary), data[key]);
        if (found == null) { if (audit) missed(data[key], 'json'); } else if (lang) data[key] = found;
      }
    }
    return new Response(lang ? JSON.stringify(data) : text, response);
  }
  return response;
}
