// Langues du site : le français reste la langue par défaut ; le visiteur peut choisir l'anglais,
// l'allemand ou le néerlandais (visiteurs du Royaume-Uni, d'Allemagne, de Suisse, de Belgique…).
//
// Les pages sont toujours écrites en français dans le code. Quand le visiteur a choisi une autre langue
// (cookie mnz_langue, posé par /langue/en, /langue/de ou /langue/nl), la page HTML est traduite juste avant
// d'être envoyée, à partir du dictionnaire de la langue (worker/anglais.js, allemand.js, neerlandais.js).
// Une phrase absente du dictionnaire reste en français : rien ne casse si une traduction manque.
// Un navigateur réglé dans l'une de ces langues voit une proposition dans sa langue (jamais de bascule forcée).
//
// Ce qui est traduit : le texte entre les balises, les blocs avec mise en forme (<p>… <strong>…</strong> …</p>),
// les attributs visibles (placeholder, aria-label, title, alt, meta description), les textes des scripts
// de la page et les messages d'erreur renvoyés en JSON. L'espace admin reste en français.
// Ajouter une langue (ex. lingala) : un dictionnaire de plus dans LANGUAGES et dans scripts/bundle-worker.mjs.
import { anglais, anglaisEmails, anglaisPlanner } from './anglais.js';
import { allemand, allemandEmails, allemandPlanner } from './allemand.js';
import { neerlandais, neerlandaisEmails, neerlandaisPlanner } from './neerlandais.js';

export const LANGUAGE_COOKIE = 'mnz_langue';
// Ordre du sélecteur. suggest : proposition écrite directement dans la langue (jamais montrée en français).
const LANGUAGES = {
  en: { name: 'English', dictionary: anglais, emails: anglaisEmails, planner: anglaisPlanner, suggest: { label: 'Language choice', text: 'This website is also available in <strong>English</strong>.', action: 'View in English' } },
  de: { name: 'Deutsch', dictionary: allemand, emails: allemandEmails, planner: allemandPlanner, suggest: { label: 'Sprachauswahl', text: 'Diese Website ist auch auf <strong>Deutsch</strong> verfügbar.', action: 'Auf Deutsch ansehen' } },
  nl: { name: 'Nederlands', dictionary: neerlandais, emails: neerlandaisEmails, planner: neerlandaisPlanner, suggest: { label: 'Taalkeuze', text: 'Deze website is ook beschikbaar in het <strong>Nederlands</strong>.', action: 'Bekijk in het Nederlands' } },
};
// Langue mesurée par l'outil de collecte (scripts/i18n-collecte.mjs), néerlandais sauf choix contraire (MNZ_I18N_LANGUE).
const auditLanguage = () => LANGUAGES[globalThis.__mnzI18nLanguage] ? globalThis.__mnzI18nLanguage : 'nl';
const SPACES = /\s+/g;
const normalizeKey = value => String(value).replace(SPACES, ' ').trim();
const compiled = new Map();
// Le dictionnaire accepte des modèles avec {n} ou {x} (nombres, noms…) : « {n} demandes » → « {n} aanvragen ».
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
      patterns.push({ re: new RegExp('^' + source + '$'), names, ln, fixed: key.replace(/\{[a-z]\}/g, '').length });
    } else exact.set(key, ln);
  }
  // Les modèles les plus précis (le plus de texte fixe) passent en premier : « Payer le solde · {x} » avant « Payer {x} ».
  patterns.sort((a, b) => b.fixed - a.fixed);
  const table = { exact, patterns };
  compiled.set(dictionary, table);
  return table;
}
// Traduit un segment (texte ou HTML) ; renvoie null s'il est absent du dictionnaire.
// - modèles : les morceaux variables ({x}) sont eux-mêmes traduits s'ils sont connus (« Dot le {x} ») ;
// - lignes « A · B · C » : chaque morceau est traduit séparément si la ligne entière est inconnue.
function lookup(table, raw, depth = 0) {
  const key = normalizeKey(raw);
  if (!key) return null;
  if (table.exact.has(key)) return table.exact.get(key);
  for (const { re, names, ln } of table.patterns) {
    const m = re.exec(key);
    if (m) return names.reduce((out, name, i) => out.split('{' + name + '}').join(name === 'n' || depth > 4 ? m[i + 1] : (lookup(table, m[i + 1], depth + 1) ?? m[i + 1])), ln);
  }
  if (depth < 5 && key.includes(' · ')) {
    let found = false;
    const parts = key.split(' · ').map(part => { const t = lookup(table, part, depth + 1); if (t != null) found = true; return t ?? part; });
    if (found) return parts.join(' · ');
  }
  // Dates : « 12 juin 2027 », « 19 nov. », « Décembre 2026 » → mois traduits par le dictionnaire (clés « juin », « nov. »…).
  if (key.search(DATE_RE) >= 0) {
    let dated = false;
    const out = key.replace(DATE_RE, (whole, before, month, after) => {
      const t = table.exact.get(month.toLowerCase());
      if (t == null) return whole;
      dated = true;
      return dayNumber(before, table) + (month[0] === month[0].toUpperCase() && month[0] !== month[0].toLowerCase() ? t[0].toUpperCase() + t.slice(1) : t) + after;
    });
    if (dated) return out;
  }
  return null;
}
// Jour du mois : « 1er » → « 1 », ou « 12. » si le dictionnaire écrit les jours avec un point (clé « 1er » : « 1. », en allemand).
function dayNumber(before, table) {
  const day = /^\d+/.exec(before);
  return day ? day[0] + (table.exact.get('1er') === '1.' ? '. ' : ' ') : before;
}
const MONTHS = 'janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|janv\\.|févr\\.|avr\\.|juil\\.|sept\\.|oct\\.|nov\\.|déc\\.';
const DATE_RE = new RegExp(`(\\d{1,2}(?:er)? |^)(${MONTHS})((?= \\d{4})|(?=[ ,:)]|$))`, 'gi');
// Segments rencontrés sans traduction (outil scripts/i18n-collecte.mjs, jamais actif en production).
const NEVER = new Set(['Français', 'English', 'Deutsch', 'Nederlands', 'Mon Nzonzi', 'Nzonzi', 'nzonzi', 'Blog', 'FAQ', 'Instagram', '@monnzonzi', 'Langue · Language', 'OK', 'Stripe', 'TikTok', 'WhatsApp', 'Facebook']);
function missed(key, kind) {
  const set = globalThis.__mnzI18nMisses;
  if (NEVER.has(normalizeKey(key))) return;
  // Morceau d'une phrase déjà traduite (bloc traduit d'un tenant) : rien ne manque.
  if (globalThis.__mnzI18nValues === undefined) globalThis.__mnzI18nValues = Object.values(LANGUAGES[auditLanguage()].dictionary).join('\u0001');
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
const ATTRS = /\s(placeholder|aria-label|label|title|alt|content|data-label|data-confirm)="([^"]*)"/g;
const JS_STRING = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.)*)`/g;

function translateMarkup(html, table, audit) {
  // Listes déroulantes : sans attribut value, c'est le texte affiché qui est envoyé. On y garde donc le français,
  // sinon la région ou le lieu traduits (« Antwerp », « Festsaal »…) seraient refusés ou introuvables.
  html = html.replace(/<option((?:\s+(?:selected|disabled))*)>([^<>"]*)<\/option>/g, (whole, attrs, text) => `<option value="${text.trim()}"${attrs}>${text}</option>`);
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
  return code.replace(JS_STRING, (whole, single, double, back, offset) => {
    const value = single ?? double ?? back;
    // Comparaison avec la valeur d'un champ (« venue.value === 'Salle de réception' ») : la valeur reste en français.
    if (/[=!]==?\s*$/.test(code.slice(Math.max(0, offset - 6), offset))) return whole;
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
    const open = part.indexOf('>') + 1;
    // data-i18n="off" : script déjà écrit dans la langue du visiteur (planner, worker/planner.js).
    if (part.startsWith('<style') || /type="application\/ld\+json"|data-i18n="off"/.test(part.slice(0, open))) return part;
    const close = part.lastIndexOf('</script>');
    return part.slice(0, open) + translateScript(part.slice(open, close), table, audit) + part.slice(close);
  }).join('');
}
// Phrases du planner (worker/planner.js), envoyées à la page dans la langue du visiteur ; {} en français.
export const plannerDictionary = lang => LANGUAGES[lang]?.planner || {};
export function translateText(text, dictionary) {
  return lookup(compile(dictionary), text) ?? text;
}

// ——— Emails ———
// Écrits en français dans le code, traduits juste avant l'envoi (sendMail, worker/catalog.js) dans la langue du destinataire,
// avec les phrases du site et celles propres aux emails. keep : textes écrits par une personne (message, commentaire), jamais traduits.
const mailTables = new Map();
function mailTable(lang) {
  if (!mailTables.has(lang)) mailTables.set(lang, compile({ ...LANGUAGES[lang].dictionary, ...LANGUAGES[lang].emails }));
  return mailTables.get(lang);
}
// Une ligne de la version texte. La majuscule de début de ligne n'empêche pas de retrouver la phrase.
function mailLine(table, line) {
  const [, lead, tag, body] = /^(\s*(?:- )?)(\[TEST\] )?(.*)$/s.exec(line);
  if (!/[A-Za-zÀ-ÿ]/.test(body) || /^https?:\/\/\S+$/.test(body)) return line;
  let found = lookup(table, body);
  if (found == null) {
    const lower = lookup(table, body.charAt(0).toLowerCase() + body.slice(1));
    if (lower != null) found = lower.charAt(0).toUpperCase() + lower.slice(1);
  }
  return found == null ? line : lead + (tag || '') + found;
}
export function translateMail({ subject, text, html }, lang, keep = []) {
  if (!LANGUAGES[lang]) return { subject, text, html };
  const table = mailTable(lang);
  const kept = [...new Set(keep.map(value => String(value || '')).filter(value => value.trim()))].sort((a, b) => b.length - a.length);
  const escaped = kept.flatMap(value => {
    const html = value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    return html.includes('\n') ? [html, html.replace(/\n/g, '<br>')] : [html];
  });
  // Les textes à garder sont remplacés par un repère pendant la traduction. Ils sont reconnus seulement en entier
  // (une ligne, un paragraphe, ou la fin d'une ligne « Message : … »), pour qu'un message très court ne touche pas les autres phrases.
  const hide = (value, list) => list.reduce((out, item, i) => out.replace(new RegExp(`(^|[\\n>]| : )${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\n<]|$)`, 'g'), (_, before) => `${before}\uE000${i}\uE001`), value);
  const show = (value, list) => value.replace(/\uE000(\d+)\uE001/g, (_, i) => list[i]);
  return {
    subject: mailLine(table, subject),
    text: show(hide(text, kept).split('\n').map(line => mailLine(table, line)).join('\n'), kept),
    html: show(translateMarkup(hide(html, escaped), table, false), escaped).replace('<html lang="fr">', `<html lang="${lang}">`),
  };
}

// Langue enregistrée par le visiteur (cookie) : 'fr', 'en', 'de', 'nl' ou null s'il n'a jamais choisi.
export function chosenLanguage(request) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + LANGUAGE_COOKIE + '=([a-z]{2})'));
  return m && (m[1] === 'fr' || LANGUAGES[m[1]]) ? m[1] : null;
}
// Langue de traduction de la page, ou null pour le français.
export function requestLanguage(request) {
  if (globalThis.__mnzForceLanguage) return globalThis.__mnzForceLanguage;
  const lang = chosenLanguage(request);
  return lang && lang !== 'fr' ? lang : null;
}
// Première langue du navigateur (en-tête Accept-Language, ex. « nl-BE,nl;q=0.9,fr;q=0.8 » → 'nl').
// Le pays seul ne suffit pas : en Belgique, la diaspora congolaise est surtout francophone.
export function browserLanguage(request) {
  const best = (request.headers.get('Accept-Language') || '').split(',')
    .map((part, i) => { const [tag, ...params] = part.trim().split(';'); const q = params.map(p => /^\s*q=([0-9.]+)/.exec(p)).find(Boolean); return { tag: tag.trim().toLowerCase(), q: q ? Number(q[1]) : 1, i }; })
    .filter(x => x.tag && x.tag !== '*' && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i)[0];
  return best ? best.tag.split('-')[0] : null;
}
// /langue/nl, /langue/fr : mémorise le choix (1 an) et revient sur la page d'où vient le visiteur.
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
  // Le français est aussi mémorisé : la proposition de traduction ne revient plus.
  const cookie = `${LANGUAGE_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
  return new Response(null, { status: 303, headers: { Location: back, 'Set-Cookie': cookie, 'Cache-Control': 'private, no-store' } });
}
// Sélecteur de langue (bandeau en haut de chaque page) : chaque langue écrite dans sa propre langue.
export const languageSwitch = `<nav class="lang-switch" aria-label="Langue · Language"><div class="shell"><span class="lang-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.5 4 5.5 4 9s-1.4 6.5-4 9c-2.6-2.5-4-5.5-4-9s1.4-6.5 4-9z"/></svg></span><a href="/langue/fr" lang="fr" hreflang="fr" aria-current="true">Français</a>${Object.entries(LANGUAGES).map(([code, { name }]) => `<a href="/langue/${code}" lang="${code}" hreflang="${code}">${name}</a>`).join('')}</div></nav>`;
// Proposition affichée sous le sélecteur quand le navigateur est réglé dans une autre langue du site et que rien n'a été choisi.
const languageSuggestion = lang => {
  const { label, text, action } = LANGUAGES[lang].suggest;
  return `<aside class="lang-suggest" lang="${lang}" aria-label="${label}"><div class="shell"><p>${text}</p><span class="lang-suggest-actions"><a class="btn" href="/langue/${lang}" hreflang="${lang}">${action}</a><a class="link" href="/langue/fr" hreflang="fr" lang="fr">Rester en français</a></span></div></aside>`;
};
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
  // Le planner a son propre dictionnaire (…Planner, contrôlé par check-planner.mjs) : rien à mesurer ici.
  if (audit && /^\/(planner\/|boutique\/essai)/.test(path)) return response;
  if (skipTranslation(path) || request.method === 'HEAD' || !response.body) return response;
  const suggest = !lang && !audit && type.startsWith('text/html') && !chosenLanguage(request) && LANGUAGES[browserLanguage(request)] && browserLanguage(request);
  if (suggest) {
    // Navigateur réglé dans une autre langue du site, aucun choix enregistré : proposition sous le sélecteur, page laissée en français.
    const html = await response.text();
    const out = new Response(html.includes(languageSwitch) ? html.replace(languageSwitch, () => languageSwitch + languageSuggestion(suggest)) : html, response);
    out.headers.append('Vary', 'Accept-Language');
    return out;
  }
  if (!lang && !audit) return response;
  // En mode collecte (sans langue choisie), on mesure ce qui manque au dictionnaire sans rien changer.
  const dictionary = LANGUAGES[lang || auditLanguage()].dictionary;
  if (type.startsWith('text/html')) {
    const html = await response.text();
    // La langue actuelle est marquée avant la traduction (le libellé du sélecteur est lui aussi traduit).
    const out = translateHtml(lang ? markCurrent(html, lang) : html, dictionary, audit).replace(/<html lang="fr">/, `<html lang="${lang}">`);
    if (!lang) return new Response(html, response);
    const translated = new Response(out, response);
    translated.headers.set('Content-Language', lang);
    translated.headers.append('Vary', 'Cookie');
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
