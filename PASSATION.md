# Passation technique et fonctionnelle — Mon Nzonzi

## État vérifié à l’export
Le dépôt main a été récupéré le 17/11/2026 ; commit 72d219efdcf8f88500d4947c479dc53db799d1fe. Sites annonce 11 versions. Le site existant a pour URL https://mon-nzonzi.fr et son audience est limitée au propriétaire. L’export ne change pas cet état. Le commit du dépôt est la référence de cet export ; une comparaison spécifique avec l’archive de la publication n’a pas été effectuée.

## Produit
Plateforme francophone de mise en relation familles/nzonzi. Le partenaire choisit sa rémunération nette ; le tarif famille inclut une commission. Dans le prototype, la part partenaire est 85 % du total : total famille = net / 0,85. Exemple : 255 € nets donnent 300 € au total, dont 45 € de commission. Ce taux est une configuration de prototype, à confirmer avant un lancement commercial.

## Fonctionnalités présentes dans le code
- Accueil avec annuaire, filtres combinés (recherche, région, communauté), illustrations et animations.
- Trois profils fictifs : Jean Mavungu, Patrick Ilunga, André Mbuyi ; fiches détaillées.
- Demande de démonstration depuis une fiche, enregistrement D1, reçu et affichage dans l’espace nzonzi du compte demandeur. Pas d’envoi réel à un médiateur.
- Espace partenaire protégé : profil personnel, région, langues, communauté facultative, présentation, prestations, rémunération et conditions.
- Simulateur tarifaire réservé à l’espace nzonzi.
- Photo privée du compte : JPEG/PNG/WebP, maximum 5 Mio ; contrôle du type et de la signature du fichier.
- Page de présentation historique avec formulaire de récapitulatif téléchargeable, distincte du parcours principal actuel.
- Logo versionné, police Playfair Display et licence, CSS responsive et motion design.

## Routes
| Route | Comportement |
|---|---|
| / et /index.html | Annuaire principal et filtres |
| /nzonzi/jean-mavungu (et autres slugs fictifs) | Fiche ; POST pour la demande de démonstration |
| /partenaire | Espace partenaire protégé et boîte des demandes de démonstration du compte |
| /api/profil | GET/PUT du profil du compte |
| /api/photo | GET/PUT/DELETE de sa photo privée |
| /presentation | Ancienne présentation et récapitulatif téléchargeable |
| /assets/* | Logo, police, licence, servis par le Worker |

## Organisation
worker/index.js contient le serveur, les pages partenaire/historique, les validations et les API profil/photo.
worker/catalog.js contient les profils fictifs, le catalogue, les fiches, le thème, les animations et le parcours de demande.
worker/assets/ contient les ressources versionnées.
drizzle/ contient deux migrations : nzozi_profiles et demo_requests.
scripts/ contient l’assemblage et les contrôles existants.
.openai/hosting.json identifie le projet Sites et les bindings DB/BUCKET. Ce fichier n’est pas une configuration universelle d’hébergement.
dist/ est le résultat de construction, pas la source à modifier.

## Données et sécurité à porter
La table nzozi_profiles comporte user_id, profile_json, updated_at. demo_requests comporte user_id, reference, profile_slug, ceremony_city, ceremony_date, message, created_at, avec clé composée et index chronologique.
Les photos sont dans R2 sous profile-photos/<identifiant encodé>. Ces objets et le contenu D1 ne sont pas présents dans le ZIP.
Les profils fictifs ne sont pas alimentés automatiquement par les profils partenaires sauvegardés.
Les routes privées attendent oai-authenticated-user-id et oai-authenticated-user-email, fournis par la plateforme. La variable NZOZI_ALLOWED_EMAILS contient une liste d’adresses autorisées séparées par des virgules. Sa valeur de production n’a pas été exportée.
Hors de Sites, une personne peut falsifier des en-têtes si le serveur les accepte directement : il faut une authentification vérifiée et un middleware qui détermine l’identité côté serveur, sans accepter ces valeurs brutes depuis Internet.

## Reprise locale / autre hébergeur
1. Construire et exécuter les contrôles indiqués dans CLAUDE.md. Ils ne nécessitent pas les données de production.
2. Choisir l’hébergement cible. Cloudflare Workers avec D1/R2 est le plus proche de cette architecture ; un autre serveur implique des adaptateurs de requête, base et stockage.
3. Ajouter une configuration locale propre (par exemple Wrangler), créer une base et un bucket de développement ; appliquer les migrations SQL dans l’ordre. Le ZIP ne contient pas d’identifiants de ressources Cloudflare exploitables dans un autre compte.
4. Ajouter un point d’entrée de développement ou une configuration de serveur local. Aucun démarrage web local prêt à l’emploi n’est fourni par le dépôt actuel.
5. Remplacer l’authentification spécifique à Sites et configurer une liste de partenaires de test.
6. Vérifier le catalogue, les filtres, les reçus, l’enregistrement du profil, les contrôles d’accès et les photos.
7. Avant une migration réelle, exporter séparément D1 et R2 depuis un accès autorisé, puis établir une correspondance des identifiants utilisateurs de l’ancien et du nouveau système.
8. Déployer d’abord sur une URL de test. Le basculement du domaine chez IONOS et la création de nouveaux certificats viennent seulement après validation du propriétaire.

## Limites à conserver visibles
Le prototype n’est pas une plateforme complète de réservation : pas de paiement, agenda de disponibilités confirmé, notification email/SMS réelle, messagerie entre familles et prestataires, ni processus automatique de publication des partenaires. Les profils fictifs et les demandes de démo doivent rester signalés.
La licence Playfair est incluse ; ne pas la supprimer. Le logo et les autres ressources versionnées sont fournis tels quels, sans audit juridique.

## Pistes à faire préciser au propriétaire
Prochain objectif fonctionnel ; maintien ou changement d’hébergement ; authentification cible ; publication de vrais partenaires ; validation des profils ; réservations, commission et paiements ; mentions et modalités de traitement des données.

## Mise à jour du 25/11/2026 (étape 3)
- Restes du prototype supprimés : profils fictifs (`SHOW_DEMO_PROFILES`), demandes de démonstration, bandeau « Prototype privé » et ancienne page `/presentation`. La table `demo_requests` reste en base mais n'est plus utilisée.
- Pages légales : `/mentions-legales`, `/confidentialite`, `/cgu` (objet `legalInfo` dans `worker/catalog.js`).
- Formulaire de contact famille → nzonzi sur chaque fiche validée, et alertes email, via Brevo. Inactifs tant que `BREVO_API_KEY` et `BREVO_SENDER_EMAIL` ne sont pas définis. Voir `projet/DEPLOIEMENT.md`.

## Mise à jour du 26/11/2026 (blog)
- Blog pédagogique `/blog` (5 articles : nzonzi, kinzonzi, dot, étapes du mariage en RDC, qui peut faire le kinzonzi), lien dans l'en-tête, le pied de page et un aperçu sur l'accueil.
- SEO prêt (meta, canonique, Open Graph, JSON-LD, `/sitemap.xml`, `/robots.txt`) mais noindex conservé : interrupteur `SEARCH_INDEXING` dans `worker/catalog.js`. Voir `projet/DEPLOIEMENT.md`.

## Mise à jour du 26/11/2026 (avis des familles)
- Avis vérifiés : invitation par email après la cérémonie (tâche planifiée quotidienne), formulaire `/avis/<lien>`, validation dans `/partenaire/admin`, note moyenne et avis sur les fiches et l'annuaire. Table `reviews` (migration 0006). Détails dans `projet/DEPLOIEMENT.md`, contrôle `scripts/check-reviews.mjs`.
- Réservations payantes (Stripe Connect, désactivées par défaut ; quand elles sont actives pour un nzonzi, email et téléphone de la famille masqués jusqu’au paiement de l’acompte) : le nzonzi accepte une demande et fixe le prix, la famille paie un acompte de 30 % (versé au nzonzi après 14 jours) puis le solde à partir de J-80, bloqué jusqu’à sa confirmation après la cérémonie ; litiges et remboursements dans l’admin. Tables `stripe_accounts` et `bookings` (migration 0007), code `projet/worker/payments.js`, contrôle `scripts/check-payments.mjs`, mise en route dans `projet/DEPLOIEMENT.md`.

## Mise à jour du 29/11/2026 (compte famille)
- Compte famille obligatoire pour envoyer une demande depuis une fiche (email + mot de passe, sans code à l'inscription depuis le 02/01/2027). « Mon espace famille » sur `/famille`. Code `projet/worker/family.js`, migration `0009_family_accounts.sql`, contrôle `scripts/check-family.mjs`. Détails dans `projet/DEPLOIEMENT.md`.

## Mise à jour du 01/12/2026 (espace nzonzi)
- `/partenaire` devient un tableau de bord (résumé du profil, demandes et messages, paiements) ; le formulaire du profil est sur une page dédiée `/partenaire/profil` (onglets « Tableau de bord / Modifier mon profil / Demandes / Paiements »). Les boutons « Créer mon profil » de l'accueil mènent directement à `/partenaire/profil`. Couvert par Cloudflare Access (sous-chemin de `/partenaire`).

## Mise à jour du 01/12/2026 (espace famille)
- `/famille` devient un tableau de bord (profil, demandes, annuaire) avec onglets ; page dédiée `/famille/profil` : informations, changement d’email vérifié par code, mot de passe, suppression du compte. Code `projet/worker/family.js`, contrôle `scripts/check-family.mjs`. Aucune migration ni réglage Cloudflare.

## Mise à jour du 05/12/2026 (tableau de bord admin)
- `/partenaire/admin` devient un tableau de bord à onglets (`#apercu`, `#nzonzi`, `#familles`, `#demandes`, `#paiements`, `#avis`) : vue d'ensemble (à faire, chiffres clés, dernières activités), recherche dans chaque liste. Nouvelle API en lecture seule `/api/admin/familles` (comptes famille avec nombre de demandes et de réservations). Les liens des emails (`#avis`, `#paiements`) ouvrent le bon onglet.

## Mise à jour du 05/12/2026 (compte nzonzi avec mot de passe)
- Les nzonzi ont un vrai compte (email + mot de passe, sans code à l'inscription depuis le 02/01/2027) : `/partenaire/inscription`, `/partenaire/connexion`, `/partenaire/mot-de-passe-oublie`. Code `projet/worker/nzonzi-account.js` (réutilise les fonctions de `family.js`), migration `0011_nzonzi_accounts.sql`, contrôle `scripts/check-nzonzi-account.mjs`.
- Cloudflare Access ne protège plus que l'admin (`/partenaire/admin`, `/api/admin/…`) ; `cloudflare/entry.js` ignore les jetons Access ailleurs. Les anciens nzonzi retrouvent leur profil en créant leur mot de passe avec la même adresse. Réglage Access dans `projet/DEPLOIEMENT.md`.

## Mise à jour du 05/12/2026 (audit avant lancement)
- En-têtes de sécurité sur toutes les réponses (`withSecurityHeaders` dans `worker/index.js`) : HSTS, anti-iframe (X-Frame-Options + `frame-ancestors`), Permissions-Policy, COOP, et une Content-Security-Policy sur les pages HTML (tout vient du site ; formulaires autorisés vers `*.stripe.com` pour le paiement). Ajouter un service externe (script, police, image) demande de modifier `CONTENT_SECURITY_POLICY`.
- Page 404 à la charte, `/favicon.ico` redirigé, ressources (`/assets/*`) en cache navigateur 1 jour.

## Mise à jour du 15/12/2026 (widget iPhone)
- `/widget/chiffres.json` : totaux du site pour le widget iPhone de la propriétaire (demandes, nzonzi, visiteurs). Adresse publique en lecture seule, sans aucune donnée personnelle ni montant : ne rien y ajouter d'autre que des totaux. Elle ne doit pas être protégée par Cloudflare Access. Code `widgetStats` dans `projet/worker/index.js`, contrôle `scripts/check-widget.mjs`. Aucune migration.
- Demandes de test exclues de ces totaux : celles d'avant le 15/12/2026 (`WIDGET_REQUESTS_FROM`) et celles envoyées avec une adresse de `NZOZI_ADMIN_EMAILS`. Elles restent dans la base et dans l'admin.

## Mise à jour du 18/12/2026 (site en néerlandais)
- Bandeau « Français / Nederlands » en haut de chaque page ; le choix est gardé un an (cookie `mnz_langue`, posé par `/langue/nl` ou `/langue/fr`). Le français reste la langue par défaut.
- Un navigateur dont la première langue est le néerlandais voit, tant qu'aucun choix n'est fait, une proposition « Deze website is ook beschikbaar in het Nederlands » (jamais de bascule automatique). Le pays seul ne déclenche rien : en Belgique, la diaspora congolaise est surtout francophone.
- Les pages restent écrites en français dans le code. En néerlandais, chaque page HTML (et les messages d'erreur JSON) est traduite à la sortie par `worker/i18n.js`, avec le dictionnaire `worker/neerlandais.js` (modèles `{n}`/`{x}`, dates, lignes « A · B » traduites morceau par morceau). Une phrase absente reste en français. Espace admin non traduit ; textes écrits par les nzonzi et les familles jamais modifiés.
- Quand un texte français change dans le code, sa traduction doit être mise à jour dans `worker/neerlandais.js` (même texte exact). `node scripts/i18n-collecte.mjs` liste les phrases sans traduction dans `i18n-manquants.tsv`.
- Blog, pages légales et emails : traduits le 21/12/2026 (voir plus bas).
- Approche reprise de la branche lingala (PR 45, en pause) : ajouter le lingala plus tard = un dictionnaire de plus dans `LANGUAGES`.
- Traductions à faire relire par un locuteur natif (flamand de préférence) avant la mise en ligne.

## Mise à jour du 21/12/2026 (site en anglais et en allemand)

- Le sélecteur propose Français / English / Deutsch / Nederlands (`/langue/en`, `/langue/de`). Dictionnaires : `worker/anglais.js` et `worker/allemand.js`, mêmes phrases que `worker/neerlandais.js` (contrôlé par `check-i18n.mjs`). Vocabulaire : dot = dowry / Brautpreis. Relecture par des locuteurs natifs à faire.
- Un navigateur réglé en anglais, allemand ou néerlandais voit une proposition dans sa langue, jamais de bascule automatique.
- Listes déroulantes : la valeur envoyée reste en français quand le texte affiché est traduit. Sans cela, en néerlandais, l'envoi d'une demande et le filtre par région échouaient.
- Restent en français : admin, emails à l'équipe, et les textes écrits par les nzonzi et les familles.

## Mise à jour du 21/12/2026 (blog, pages légales et emails traduits)

- Blog, CGU, confidentialité et mentions légales traduits en anglais, allemand et néerlandais. Une mention sur les pages légales traduites précise que la version française fait foi.
- Emails : écrits en français dans le code, traduits à l'envoi par `sendMail` (`worker/catalog.js`) avec `translateMail` (`worker/i18n.js`). Phrases propres aux emails : `anglaisEmails`, `allemandEmails`, `neerlandaisEmails`, à la fin des dictionnaires ; elles ne s'appliquent jamais aux pages. Toute phrase d'email ajoutée ou modifiée doit l'être aussi dans les trois.
- Langue du destinataire : table `mail_languages` (migration `0023_mail_languages.sql`), remplie par `rememberLanguage` quand une personne s'inscrit, ouvre son espace, envoie une demande ou enregistre son profil avec une langue choisie. Sans ligne : français. Lignes sans compte, profil ni demande effacées chaque jour. Mentionné dans la page confidentialité.
- `sendMail` : `team: true` pour un email à l'équipe (toujours en français), `keep` pour un texte écrit par une personne (jamais traduit). Quand l'email d'un nzonzi part traduit, la copie de l'équipe est envoyée à part, en français (un envoi Brevo de plus).
- La page de paiement Stripe s'ouvre dans la langue choisie.
- Relecture par des locuteurs natifs à faire. Les traductions gardent la même adresse de page (cookie) : Google n'indexe que le français.

## Mise à jour du 21/12/2026 (drapeaux et pays du visiteur)

- Petit drapeau du pays à côté de la ville, sur les cartes et les fiches (`flag` dans `worker/catalog.js`, SVG car les drapeaux emoji ne s'affichent pas sous Windows). Le pays vient de la région du profil ; pas de drapeau pour « Autre territoire ».
- Listes « Pays ou région » (annuaire) et « Région » (profil nzonzi) : le pays du visiteur passe en premier (`visitorCountry`, pays donné par Cloudflare). Rien n'est présélectionné ni enregistré. Pays inconnu ou non ouvert : ordre habituel.
- Ouvrir un nouveau pays : ajouter aussi son code dans `VISITOR_COUNTRIES` et son drapeau dans `FLAGS`.

## Mise à jour du 22/12/2026 (planners homme et couple)
- Boutique `/boutique` avec le planner homme (fiançailles + dot), vendu sans compte, ouvert par un lien personnel `/planner/<lien>` ; exemple à essayer sur `/boutique/essai`. Planner couple (mairie, église, soirée : prestataires avec coordonnées, devis et contrats signés, jour J, cortège, invités, budget) sur le même code, exemple sur `/boutique/essai/couple` ; offre des deux en un paiement. Rappels par email (cérémonies, paiements, tâches), réglables par la personne. Vente fermée tant que `PLANNER_ENABLED` n'est pas `true`. Code `projet/worker/planner.js`, `planner-client.js`, `planner-content.js`, migration `0025_planner.sql`, contrôle `scripts/check-planner.mjs`. Détails dans `projet/DEPLOIEMENT.md`.

## Mise à jour du 22/12/2026 (affichage dans Google)
- `/nzonzi` est une vraie page (annuaire seul, `nzonziListPage` dans `worker/catalog.js`) au lieu d'une redirection vers `/#nzonzi` : Google ne propose pas une ancre comme lien annexe. L'accueil garde son annuaire (même fonction `directorySection`).
- `/partenaire/inscription` est la seule page de `/partenaire` ouverte à Google (« Devenir nzonzi »), dans le sitemap et `robots.txt` ; les autres restent en noindex.
- Descriptions limitées à environ 155 signes (`shortText`), autre nom du site (`alternateName`), fil d'Ariane sur toutes les pages publiques, prix des planners en données structurées. Les liens annexes sont choisis par Google : rien ne permet de les imposer.

## Mise à jour du 29/12/2026 (app installable et notifications)
- Le site s'installe comme une app (manifeste, icônes, service worker, page « Pas de connexion »). Panneau « L'app Mon Nzonzi » dans les espaces nzonzi et famille : installer, activer ou couper les notifications.
- Notifications Web Push (`worker/push.js`) envoyées avec certains emails (option `push` de `sendMail`) : demandes, messages, réservations, paiements, rendez-vous. Clé VAPID créée et gardée en base, aucun secret à ajouter. Migration `0030_push_notifications.sql`. Détails dans `projet/DEPLOIEMENT.md`.
- Étape suivante prévue (février 2027) : apps App Store et Play Store qui reprennent ce site (Capacitor), et suppression du compte par le nzonzi lui-même (exigée par Apple).
