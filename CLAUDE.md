# Reprise de Mon Nzonzi
Lire PASSATION.md avant toute modification. Le code se trouve dans projet/.

## Objectif
Continuer un prototype français qui met en relation familles et nzonzi, porte-paroles/médiateurs des cérémonies de dot, dans le respect des coutumes. Orthographe : Mon Nzonzi ; domaine mon-nzonzi.fr. Les anciennes appellations techniques nzozi sont conservées pour compatibilité.

## Méthode
- Inspecter le code avant de proposer une réécriture. Préserver les fonctionnalités existantes et la charte actuelle tant que le propriétaire ne demande pas de changement.
- Travailler sur une copie ou branche indépendante. Ne pas modifier le site Sites, ses DNS ou son audience sans demande explicite.
- Distinguer les profils fictifs des profils utilisateurs sauvegardés. Ne pas présenter les demandes de démonstration comme des réservations réelles.
- Ne jamais faire confiance à des en-têtes d’identité envoyés directement par un navigateur. Hors de Sites, remplacer cette dépendance par une authentification serveur vérifiée.
- Ne jamais intégrer de secrets au frontend ou au dépôt.
- Conserver l’isolation des profils et des photos par compte, le contrôle d’origine et les validations existantes.
- Ne pas déduire une identité culturelle à partir du nom ou d’une photo : la communauté est déclarative.

## Architecture
Cloudflare Worker ES module, JavaScript natif, HTML/CSS/JS générés dans les modules. Aucun framework frontend ni dépendance npm déclaré. DB : D1, binding DB. Photos : R2, binding BUCKET.
Entrée : projet/worker/index.js (Cloudflare : projet/cloudflare/entry.js, voir projet/DEPLOIEMENT.md). Catalogue, thème et animations : projet/worker/catalog.js. Articles du blog : projet/worker/blog.js (inséré dans catalog.js au build). Emails de suivi des nzonzi : projet/worker/followup.js. « Ma préparation » (étapes et rendez-vous de l’espace famille) : projet/worker/preparation.js. Boutique, planner organisation dot (clé homme) et planner mariage (clé couple) : projet/worker/planner.js (serveur), planner-client.js (navigateur, inséré au build), planner-content.js (articles, tâches, déroulé type, guides) ; ses phrases sont dans les exports …Planner des trois dictionnaires. App installable et notifications sur le téléphone : projet/worker/push.js (Web Push, sans dépendance) ; manifeste, service worker et panneau des espaces dans catalog.js (pwaRoute, appPanel). Version téléphone façon application (720 px ou moins : barre de menu, page /menu, styles mobiles) : projet/worker/mobile.js, ajoutée aux pages par withAppNav ; l’ordinateur garde sa mise en page. Langues (français par défaut ; anglais, allemand ou néerlandais au choix) : projet/worker/i18n.js + dictionnaires projet/worker/anglais.js, allemand.js et neerlandais.js (toute phrase ajoutée à l’un doit l’être aux trois, emails compris : exports …Emails en fin de fichier) ; phrases manquantes : MNZ_I18N_LANGUE=en node scripts/i18n-collecte.mjs (en, de ou nl). Assemblage : projet/scripts/bundle-worker.mjs. Sortie : projet/dist/server/index.js.

## Construction et vérification
Depuis projet/, avec Bash et Node.js 24 (v24.22.1 utilisée pour cet export) :
```bash
bash scripts/build.sh
node scripts/check-directory.mjs
node scripts/check-profile.mjs
node scripts/check-photo.mjs
node scripts/check-partner.mjs
node scripts/check-access.mjs
node scripts/check-admin.mjs
node scripts/check-contact.mjs
node scripts/check-blog.mjs
node scripts/check-reviews.mjs
node scripts/check-payments.mjs
node scripts/check-family.mjs
node scripts/check-preparation.mjs
node scripts/check-nzonzi-account.mjs
node scripts/check-visits.mjs
node scripts/check-widget.mjs
node scripts/check-soon.mjs
node scripts/check-followup.mjs
node scripts/check-family-followup.mjs
node scripts/check-signups.mjs
node scripts/check-contact-us.mjs
node scripts/check-i18n.mjs
node scripts/check-bugs.mjs
node scripts/check-planner.mjs
node scripts/check-app.mjs
node scripts/check-mobile.mjs
```
Les tests utilisent node:sqlite. Ne pas éditer seulement dist/ : il est régénéré au build. Aucun script npm start/dev n’existe dans la source. Le script de build supprime puis recrée dist/.

## Première étape attendue
Réaliser un audit bref, expliquer comment exécuter le prototype dans l’environnement choisi, puis attendre le prochain objectif fonctionnel du propriétaire. Ne pas lancer de migration de production ou de refonte complète de sa propre initiative.
