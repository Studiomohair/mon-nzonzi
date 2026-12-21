// Liste les phrases du site absentes d'un dictionnaire (néerlandais par défaut, worker/neerlandais.js).
// Utilisation (depuis projet/, après bash scripts/build.sh) :
//   node scripts/i18n-collecte.mjs            → relance les contrôles et écrit i18n-manquants.tsv
//   MNZ_I18N_LANGUE=en node scripts/i18n-collecte.mjs   → même chose pour l'anglais (de : allemand)
// Les contrôles s'exécutent en français comme d'habitude ; chaque page visitée est passée au dictionnaire
// sans être modifiée, et les phrases sans traduction sont notées (type, page, texte).
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';

if (process.env.MNZ_I18N_OUT) {
  // Mode « préchargement » : appelé par node --import pour un contrôle.
  globalThis.__mnzI18nMisses = new Set();
  globalThis.__mnzI18nLanguage = process.env.MNZ_I18N_LANGUE || 'nl';
  process.on('exit', () => {
    const previous = existsSync(process.env.MNZ_I18N_OUT) ? readFileSync(process.env.MNZ_I18N_OUT, 'utf8') : '';
    writeFileSync(process.env.MNZ_I18N_OUT, previous + [...globalThis.__mnzI18nMisses].join('\n') + '\n');
  });
} else {
  const out = new URL('../i18n-manquants.tmp', import.meta.url).pathname;
  rmSync(out, { force: true });
  const self = new URL(import.meta.url).pathname;
  for (const file of readdirSync(new URL('.', import.meta.url)).filter(f => /^check-.*\.mjs$/.test(f)).sort()) {
    spawnSync(process.execPath, ['--no-warnings', '--import', self, new URL(file, import.meta.url).pathname], { env: { ...process.env, MNZ_I18N_OUT: out }, stdio: 'ignore' });
  }
  const rows = new Map();
  for (const line of readFileSync(out, 'utf8').split('\n').filter(Boolean)) {
    const [kind, path, text] = line.split('\t');
    if (!rows.has(text)) rows.set(text, { kind, paths: new Set() });
    rows.get(text).paths.add(path);
  }
  rmSync(out, { force: true });
  const tsv = [...rows].sort((a, b) => [...a[1].paths][0].localeCompare([...b[1].paths][0])).map(([text, r]) => [r.kind, [...r.paths].slice(0, 3).join(' '), text].join('\t'));
  writeFileSync(new URL('../i18n-manquants.tsv', import.meta.url), 'type\tpages\ttexte\n' + tsv.join('\n') + '\n');
  console.log(rows.size + ' phrases sans traduction → i18n-manquants.tsv');
}
