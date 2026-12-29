import { readdir, readFile, writeFile } from 'node:fs/promises';

const project = new URL('../', import.meta.url);
const fromRoot = path => new URL(path, project);
const assetDirectory = fromRoot('worker/assets/');
const assets = {};
for (const file of (await readdir(assetDirectory)).sort()) {
  if (!/\.(webp|woff2|txt|png)$/.test(file)) continue;
  assets[file] = (await readFile(new URL(file, assetDirectory))).toString('base64');
}
const blogImport = "import { blogArticles } from './blog.js';";
const catalogSource = await readFile(fromRoot('worker/catalog.js'), 'utf8');
if (!catalogSource.includes(blogImport)) throw new Error('Worker assembly marker missing.');
// Les articles du blog (données seules) sont placés avant le catalogue.
const blog = await readFile(fromRoot('worker/blog.js'), 'utf8');
const catalog = catalogSource.replace(blogImport, () => blog);
const entry = await readFile(fromRoot('worker/index.js'), 'utf8');
const catalogImport = "import { adminEmails, adminPage, layout, catalog, ceremonyDates, comingSoonResponse, consentSnippet, cookiesLink, siteClosed, partnerDashboard, partnerProfilePage, plannerOpen, pwaRoute, regions, rememberLanguage, reviewsAdminApi, sendMail, sendReviewInvitations, spaceGatePage, trackedPath, trackingConfig, trackingCsp, visitorCountry } from './catalog.js';";
const assetMarker = '/* SITE_ASSETS */ {}';
if (!entry.includes(catalogImport) || !catalog.includes(assetMarker)) throw new Error('Worker assembly marker missing.');
// Les modules partagent une seule portée : on retire import/export entre eux.
const unexport = source => source.replace(/^export \{[^}]*\};?\n/gm, '').replace(/^export /gm, '');
const bundledCatalog = unexport(catalog).replace(assetMarker, () => JSON.stringify(assets));
// Paiements Stripe (worker/payments.js) : placés après le catalogue, dont ils utilisent les fonctions.
const paymentsImport = /^import \{[^}]*\} from '\.\/payments\.js';\n/m;
const paymentsSource = await readFile(fromRoot('worker/payments.js'), 'utf8');
const catalogFromPayments = /^import \{[^}]*\} from '\.\/catalog\.js';\n/m;
if (!paymentsImport.test(entry) || !catalogFromPayments.test(paymentsSource)) throw new Error('Worker assembly marker missing.');
// « Ma préparation » et rendez-vous (worker/preparation.js) : placés entre le catalogue et les paiements, qui les utilisent.
const preparationImport = /^import \{[^}]*\} from '\.\/preparation\.js';\n/m;
const preparationSource = await readFile(fromRoot('worker/preparation.js'), 'utf8');
if (!preparationImport.test(entry) || !preparationImport.test(paymentsSource) || !catalogFromPayments.test(preparationSource)) throw new Error('Worker assembly marker missing.');
const bundledPreparation = unexport(preparationSource.replace(catalogFromPayments, ''));
// Planner de la dot (worker/planner.js, planner-content.js) : placé après les paiements. planner-client.js est inséré dans la page.
const plannerImport = /^import \{[^}]*\} from '\.\/planner\.js';\n/m;
const plannerSource = await readFile(fromRoot('worker/planner.js'), 'utf8');
const clientMarker = "/* PLANNER_CLIENT */ ''";
const plannerClient = await readFile(fromRoot('worker/planner-client.js'), 'utf8');
if (!plannerImport.test(entry) || !plannerImport.test(paymentsSource) || !plannerSource.includes(clientMarker) || plannerClient.includes('</script')) throw new Error('Worker assembly marker missing.');
const bundledPlanner = unexport(await readFile(fromRoot('worker/planner-content.js'), 'utf8')) + '\n' + unexport(plannerSource.replace(/^import \{[^}]*\} from '\.\/[a-z0-9-]+\.js';\n/gm, '')).replace(clientMarker, () => JSON.stringify(plannerClient));
const bundledPayments = bundledPreparation + '\n' + unexport(paymentsSource.replace(catalogFromPayments, '').replace(preparationImport, '').replace(plannerImport, '')) + '\n' + bundledPlanner;
// Comptes famille (worker/family.js) : placés après les paiements.
const familyImport = /^import \{[^}]*\} from '\.\/family\.js';\n/m;
const familySource = await readFile(fromRoot('worker/family.js'), 'utf8');
if (!familyImport.test(entry) || !familyImport.test(catalogSource) || !catalogFromPayments.test(familySource)) throw new Error('Worker assembly marker missing.');
const bundledFamily = unexport(familySource.replace(catalogFromPayments, '').replace(preparationImport, ''));
const withoutFamilyImport = source => source.replace(familyImport, '');
// Comptes nzonzi (worker/nzonzi-account.js) : placés après les comptes famille, dont ils utilisent les fonctions.
const accountImport = /^import \{[^}]*\} from '\.\/nzonzi-account\.js';\n/m;
const accountSource = await readFile(fromRoot('worker/nzonzi-account.js'), 'utf8');
if (!accountImport.test(entry) || !catalogFromPayments.test(accountSource) || !familyImport.test(accountSource)) throw new Error('Worker assembly marker missing.');
const bundledAccount = unexport(withoutFamilyImport(accountSource.replace(catalogFromPayments, '')));
// Suivi des nzonzi par email (worker/followup.js) : placé en dernier, il utilise le catalogue, les paiements et les comptes.
const followupImport = /^import \{[^}]*\} from '\.\/followup\.js';\n/m;
const followupSource = await readFile(fromRoot('worker/followup.js'), 'utf8');
if (!followupImport.test(entry) || !followupImport.test(accountSource)) throw new Error('Worker assembly marker missing.');
const bundledFollowup = unexport(followupSource.replace(/^import \{[^}]*\} from '\.\/[a-z-]+\.js';\n/gm, ''));
// Langues (worker/i18n.js et ses dictionnaires) : placées en tête, utilisées par le catalogue et l'entrée.
// Notifications (worker/push.js, sans dépendance) et version téléphone (worker/mobile.js) : placées en tête avec les langues.
const i18nImport = /^import \{[^}]*\} from '\.\/(?:i18n|anglais|allemand|neerlandais|push|mobile)\.js';\n/gm;
const i18nSources = unexport((await Promise.all(['anglais', 'allemand', 'neerlandais'].map(name => readFile(fromRoot(`worker/${name}.js`), 'utf8')))).join('\n') + '\n' + (await readFile(fromRoot('worker/i18n.js'), 'utf8')).replace(i18nImport, '') + '\n' + await readFile(fromRoot('worker/push.js'), 'utf8') + '\n' + (await readFile(fromRoot('worker/mobile.js'), 'utf8')).replace(catalogFromPayments, ''));
if (!/^import \{[^}]*\} from '\.\/i18n\.js';$/m.test(entry) || !/^import \{[^}]*\} from '\.\/i18n\.js';$/m.test(catalogSource)) throw new Error('Worker assembly marker missing.');
const bundled = withoutFamilyImport(entry).replace(preparationImport, '').replace(plannerImport, '').replace(followupImport, '').replace(accountImport, '').replace(catalogImport, () => withoutFamilyImport(bundledCatalog)).replace(paymentsImport, () => bundledPayments + '\n' + bundledFamily + '\n' + bundledAccount.replace(followupImport, '') + '\n' + bundledFollowup);
await writeFile(fromRoot('dist/server/index.js'), i18nSources + '\n' + bundled.replace(i18nImport, ''));
