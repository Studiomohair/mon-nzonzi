# Déploiement sur Cloudflare

Le site tourne sur Cloudflare Workers, avec une base D1 (binding `DB`) et,
en option, un bucket R2 pour les photos (binding `BUCKET`).

## Mise en place (une seule fois)
1. **Base D1** : tableau de bord Cloudflare → Storage & Databases → D1 → Create
   → nom `mon-nzonzi`. Reporter son *Database ID* dans `wrangler.toml`.
2. **Projet Worker relié à GitHub** : Workers & Pages → Create → Import a
   repository → `mon-nzonzi`.
   - Root directory : `projet`
   - Build command : (vide, `wrangler.toml` lance `scripts/build.sh`)
   - Deploy command : `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy`
3. **Connexion à l'espace nzonzi (Cloudflare Access)** : dans le Worker →
   Settings → Domains & Routes → `workers.dev` → activer Cloudflare Access.
   Noter le *team domain* et l'*AUD tag* affichés.
4. **Variables** (Worker → Settings → Variables and Secrets) :
   - `ACCESS_TEAM_DOMAIN` : ex. `mon-equipe.cloudflareaccess.com`, ou l'URL *JWKS* complète
   - `ACCESS_AUD` : l'AUD tag de l'application Access (plusieurs applications : AUD séparés par des virgules)
   - `NZOZI_ALLOWED_EMAILS` : adresses des partenaires autorisés, séparées par des virgules
   - `NZOZI_ADMIN_EMAILS` : adresses qui peuvent valider les profils sur `/partenaire/admin`, séparées par des virgules
   - `NZOZI_OPEN_SIGNUP` = `true` : tout email vérifié par Cloudflare Access peut créer un profil nzonzi (publié seulement après validation). Sans cette valeur, seule la liste `NZOZI_ALLOWED_EMAILS` a accès.

Ensuite, chaque fusion sur `main` redéploie automatiquement le site.

## Identité
`cloudflare/entry.js` supprime tout en-tête `oai-authenticated-user-*` reçu du
navigateur et ne le recrée qu'à partir d'un jeton Cloudflare Access vérifié
(signature, audience, émetteur, expiration). Sans `ACCESS_TEAM_DOMAIN` /
`ACCESS_AUD`, personne n'est connecté : l'espace nzonzi reste fermé.

## Contrôles
```bash
bash scripts/build.sh
for s in directory profile photo partner access admin contact blog reviews; do node scripts/check-$s.mjs; done
npx wrangler deploy --dry-run   # vérifie l'assemblage Cloudflare
```

## Inscription des nzonzi et validation (étape 2)

1. Application Access « Espace nzonzi » (chemins `/partenaire` et `/api`) : la politique doit autoriser tout le monde (Include → Everyone) avec la connexion par code email (One-time PIN). La sécurité de l'admin est assurée par `NZOZI_ADMIN_EMAILS`, vérifié côté serveur.
2. Secrets du Worker : `NZOZI_ADMIN_EMAILS` (adresse de l'équipe) et `NZOZI_OPEN_SIGNUP` = `true`.
3. La migration `0002_profile_validation.sql` est appliquée automatiquement par la commande de déploiement (`wrangler d1 migrations apply DB --remote`). Elle ajoute des colonnes sans supprimer de données.
4. Page de validation : `https://mon-nzonzi.fr/partenaire/admin`.

## Emails avec Brevo (étape 3)

Le formulaire de contact des fiches et les emails automatiques passent par
l'API transactionnelle de Brevo. **Tant que les deux secrets ci-dessous ne sont
pas définis, rien n'est envoyé** : les fiches affichent « La prise de contact en
ligne ouvre très bientôt » et le reste du site fonctionne normalement.

Emails envoyés :
- **Demande d'une famille** → au nzonzi (email de contact de sa fiche validée),
  copie cachée aux adresses de `NZOZI_ADMIN_EMAILS`. Le bouton « Répondre » du
  nzonzi écrit directement à la famille.
- **Nouveau profil ou profil modifié à valider** → aux adresses de `NZOZI_ADMIN_EMAILS`
  (une seule alerte tant que le profil attend la validation).
- **Profil validé** → au nzonzi, avec le lien de sa fiche.
- **Confirmation à la famille** → récapitulatif de sa demande, juste après l'envoi.
- **Réception confirmée** → à la famille, quand le nzonzi clique « Indiquer à la famille que j’ai reçu la demande » dans
  la section « Mes demandes » de son espace (une seule fois par demande). Dans l'admin,
  les demandes sans confirmation de réception depuis plus de 48 h sont signalées.

Mise en place :
1. Créer un compte sur brevo.com (offre gratuite : 300 emails par jour).
2. Brevo → Paramètres → **Expéditeurs, domaines et IP dédiées** → Domaines →
   ajouter `mon-nzonzi.fr`. Brevo affiche des enregistrements DNS (code Brevo,
   DKIM, DMARC) : les ajouter dans Cloudflare → `mon-nzonzi.fr` → DNS → Records,
   en mode « DNS only » (nuage gris), puis cliquer « Vérifier » dans Brevo.
3. Brevo → Expéditeurs → ajouter l'adresse d'envoi, par exemple `contact@mon-nzonzi.fr`.
4. Brevo → Paramètres → **Clés API et MCP** → Générer une clé API.
5. Cloudflare → Worker `mon-nzonzi` → Settings → Variables and Secrets → ajouter,
   en type **Secret** :
   - `BREVO_API_KEY` : la clé API Brevo
   - `BREVO_SENDER_EMAIL` : l'adresse d'envoi validée (ex. `contact@mon-nzonzi.fr`)
6. La migration `0003_contact_requests.sql` (table des demandes des familles) est
   appliquée automatiquement au déploiement.

Les demandes sont aussi visibles sur `/partenaire/admin` (50 dernières), conservées
12 mois puis purgées. Limite : 5 demandes par heure et par adresse IP.

## Pages légales

`/mentions-legales`, `/confidentialite` et `/cgu`, liées dans le pied de page.
Les informations de l'éditeur (nom, statut, adresse, SIRET, email, directeur de
la publication) se remplissent dans l'objet `legalInfo` de `worker/catalog.js` ;
tant qu'elles sont vides, la page affiche « … à compléter ».

## Blog et référencement (SEO)

- Articles : `/blog` et `/blog/<slug>`, contenu dans `worker/blog.js` (titre de page, description, FAQ, articles liés).
- Chaque page publique a une description, une adresse canonique (`https://mon-nzonzi.fr/...`), des balises de partage (image `/assets/partage.png`) et des données structurées (Article, FAQ, fil d'Ariane).
- `/sitemap.xml` liste l'accueil, le blog, les articles et les fiches validées.
- **Le site reste caché des moteurs** (`noindex` + `robots.txt` qui bloque tout) tant que `SEARCH_INDEXING = false` en haut de `worker/catalog.js`. Au lancement, et seulement avec l'accord de la propriétaire : passer à `true`, fusionner, puis déclarer `https://mon-nzonzi.fr/sitemap.xml` dans Google Search Console. L'espace nzonzi, l'admin et les API restent toujours exclus.

## Avis des familles

- Seules les familles qui ont contacté un nzonzi avec le formulaire de sa fiche (demande transmise) sont invitées. Une tâche planifiée Cloudflare (`[triggers]` dans `wrangler.toml`, chaque jour à 8 h UTC) leur envoie un lien personnel par email 2 jours après la date de la cérémonie, ou 45 jours après la demande sans date. Une seule invitation par demande, et par famille et nzonzi. Le lien vaut 90 jours ; seule son empreinte SHA-256 est stockée.
- Formulaire public : `/avis/<lien>` (note de 1 à 5, commentaire, nom affiché, case de confirmation). Il n'est pas sous `/api` ni `/partenaire`, donc hors Cloudflare Access.
- Validation sur `/partenaire/admin` (section « Avis des familles », API `/api/admin/avis`) : publier, refuser ou retirer avec un motif ; la famille reçoit le motif par email, le nzonzi est prévenu quand un avis est publié. Le bouton « Envoyer maintenant les invitations prévues » lance la tâche sans attendre.
- La note moyenne et les avis publiés s'affichent sur la fiche et sur les cartes de l'annuaire. Règles publiées dans les CGU (`/cgu#avis`).
- La migration `0006_reviews.sql` est appliquée automatiquement au déploiement. Sans Brevo, aucune invitation ne part.

## Réservations et paiements (Stripe Connect)

**Désactivé par défaut.** Sans `STRIPE_SECRET_KEY`, le site fonctionne exactement comme avant. Aucun vrai paiement tant que la propriétaire n'a pas donné son accord : une clé `sk_live_` est refusée sauf si `PAYMENTS_LIVE` vaut `true`.

Parcours (code dans `worker/payments.js`, règles dans `PAYMENT_RULES` de `worker/catalog.js`) :
1. La famille envoie sa demande depuis la fiche (formulaire existant).
2. Dans « Mes demandes », le nzonzi **accepte** (date confirmée, prix de sa fiche + frais éventuels, message) ou **refuse**. La famille reçoit un lien personnel `/reservation/<lien>`.
3. La famille paie un **acompte de 30 %** (Stripe Checkout, carte). Il est versé au nzonzi 14 jours plus tard (délai de rétractation), ou le jour de la cérémonie si elle a lieu avant.
4. Le **solde** se paie à partir de 80 jours avant la cérémonie (email automatique). Il reste sur le compte Stripe de Mon Nzonzi (« separate charges and transfers »).
5. Le lendemain de la cérémonie, la famille confirme (solde versé au nzonzi) ou signale un problème (solde bloqué, décision de l'équipe dans `/partenaire/admin#paiements` : verser ou rembourser, totalement ou en partie). Sans réponse 5 jours après l'email : versement automatique.
6. Commission : 15 % de chaque paiement reste à Mon Nzonzi ; les frais Stripe sont pris dessus.

Limite Stripe : pas de séquestre légal, et les fonds ne doivent pas rester bloqués plus de 90 jours (France). D'où le solde à J-80 et une alerte email à l'équipe pour toute réservation bloquée depuis 75 jours.

Mise en route (mode test d'abord) :
1. Stripe → mode test → Connect → plateforme / place de marché, comptes **Express**, pays France. Compléter le profil de la plateforme.
2. Secrets du Worker (type **Secret**) : `STRIPE_SECRET_KEY` (`sk_test_…`), `PAYMENTS_TEST_EMAILS` (emails de connexion des nzonzi testeurs, séparés par des virgules).
3. Stripe → Développeurs → Webhooks → endpoint `https://mon-nzonzi.fr/stripe/webhook`, événements de **votre compte** : `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`. Copier le secret de signature dans `STRIPE_WEBHOOK_SECRET`.
4. Pour tous les nzonzi : `PAYMENTS_ENABLED` = `true` (affiche aussi la section paiement des CGU). Pour les vrais paiements : clé `sk_live_…`, nouveau webhook en mode live, et `PAYMENTS_LIVE` = `true`, uniquement avec l'accord de la propriétaire.

`/stripe/webhook`, `/reservation/*` et `/echange/*` ne doivent pas être protégés par Cloudflare Access. Les migrations `0007_bookings_payments.sql` et `0008_messages.sql` sont appliquées automatiquement au déploiement. Les versements et emails sont faits par la tâche quotidienne existante (8 h UTC). Contrôle : `node scripts/check-payments.mjs`.

Messagerie (nzonzi testeurs uniquement, même interrupteur) : la famille écrit depuis son lien personnel `/echange/<jeton>` (reçu par email), le nzonzi répond depuis `/partenaire`. Tant que l’acompte n’est pas payé, les emails, numéros, liens et pseudos tapés dans les messages (et dans la première demande) sont remplacés par « [coordonnées masquées] ». Limite : 20 messages par jour et par personne.

## Compte famille (29/11/2026)

Pour envoyer une demande depuis une fiche, la famille crée un compte gratuit : nom, email, téléphone (facultatif) et mot de passe. Depuis le 02/01/2027, le compte est ouvert tout de suite, **sans code** (voir « Inscription sans code »). Code : `projet/worker/family.js`, migration `0009_family_accounts.sql` (appliquée automatiquement au déploiement), contrôle `node scripts/check-family.mjs`.

- Pages : `/famille` (Mon espace famille : demandes, état, bouton « Payer l’acompte », messages, informations, changement de mot de passe, suppression du compte), `/famille/inscription`, `/famille/connexion`, `/famille/code`, `/famille/mot-de-passe-oublie`, `/famille/nouveau-mot-de-passe`.
- Sécurité : mot de passe haché (PBKDF2-SHA256, 100 000 itérations, sel aléatoire) ; 5 essais ratés = connexion bloquée 15 minutes ; 5 essais par code ; au plus 1 code par minute, 6 par jour et par compte, 10 par heure et par adresse IP ; cookie de session `mnz_famille` (HttpOnly, Secure, SameSite=Lax, 30 jours), seule son empreinte est en base ; contrôle d’origine sur chaque formulaire.
- Les demandes sont rattachées au compte par l’email vérifié : les demandes envoyées avant la création du compte apparaissent aussi.
- 01/12/2026 : `/famille` devient un tableau de bord à onglets (« Tableau de bord / Mon profil / Mes demandes », comme l’espace nzonzi) ; la page dédiée `/famille/profil` regroupe nom et téléphone, changement d’adresse email (mot de passe demandé, code à 6 chiffres envoyé à la nouvelle adresse et lié à elle ; l’ancienne adresse est prévenue ; les demandes, réservations et avis de la famille passent à la nouvelle adresse ; autres appareils déconnectés), mot de passe, déconnexion et suppression du compte. Aucune migration.
- Aucun réglage Cloudflare : `/famille` ne doit **pas** être protégé par Cloudflare Access (l’application « Espace nzonzi » couvre seulement `/partenaire` et `/api`). Sans Brevo, l’espace famille et le formulaire de contact restent fermés.
- Les liens personnels déjà envoyés par email (`/reservation/…`, `/echange/…`, `/avis/…`) fonctionnent toujours sans connexion.

## Fiançailles et dot (05/12/2026)

Un nzonzi accompagne souvent la même famille aux fiançailles puis à la dot. Choix de la propriétaire : **forfait unique**.

- Fiche : le prix affiché est le « Forfait fiançailles + dot ». Les nzonzi déjà inscrits doivent vérifier que leur montant correspond bien aux deux cérémonies.
- Demande de la famille : « Pour quelle cérémonie ? » Dot, Fiançailles, ou Fiançailles et dot, avec la date de chacune (facultatives). Les anciens formulaires sans ce choix comptent comme « Dot ».
- Paiement (choix du 05/12/2026) : **plus d’acompte**. Pour chaque cérémonie, la famille paie la totalité à partir de J-80 (tout de suite si la cérémonie est plus proche) ; l’argent reste bloqué chez Stripe jusqu’à ce qu’elle confirme après la cérémonie (ou versement automatique 5 jours après l’email de confirmation). En base : `deposit_cents = 0`, tout est dans la partie « solde », la réservation passe de `accepted` à `paid`. Les réservations plus anciennes avec acompte continuent de fonctionner comme avant.
- Fiançailles et dot : le nzonzi accepte une fois (deux dates, un forfait) et le site crée **deux réservations liées** (même `reference`, `ceremony_type` = `fiancailles` puis `dot`), une moitié du forfait chacune, chacune avec sa date et son paiement. Un seul email à la famille. Ex. fiançailles en janvier, dot en août : 50 % payés fin octobre, 50 % fin mai, chaque moitié versée au nzonzi après sa cérémonie.
- Explication simple (3 étapes + exemple) : sur la fiche (« Comment se passe le paiement ? », quand les paiements sont ouverts) et sur la page de réservation. CGU mises à jour.
- Migration `0010_ceremony_type.sql` (ajout de colonnes `ceremony_type`/`engagement_date` sur les demandes et `ceremony_type` sur les réservations, appliquée automatiquement au déploiement). Aucun réglage Cloudflare ni Stripe. Contrôles : `node scripts/check-contact.mjs`, `node scripts/check-payments.mjs`.

## Comptes nzonzi avec mot de passe (05/12/2026)

Les nzonzi créent leur compte sur `/partenaire/inscription` (prénom, nom, email, mot de passe) et arrivent directement
sur leur profil, sans code depuis le 02/01/2027 ; ensuite ils se connectent sur `/partenaire/connexion`. Mot de passe oublié :
`/partenaire/mot-de-passe-oublie`. Code : `worker/nzonzi-account.js`, migration `0011_nzonzi_accounts.sql`
(appliquée automatiquement au déploiement), contrôle `scripts/check-nzonzi-account.mjs`.

- **Cloudflare Access ne protège plus que l'admin** : `cloudflare/entry.js` n'accepte un jeton Access que sur
  `/partenaire/admin` et `/api/admin/…`. L'espace nzonzi (`/partenaire`, `/partenaire/profil`, `/api/profil`,
  `/api/photo`, `/api/demandes`, `/api/reservations`, `/api/paiements/stripe`, `/api/messages`) utilise la session
  `mnz_nzonzi` du compte.
- **Nzonzi déjà inscrits** (ancienne connexion par code Access) : ils créent leur mot de passe une seule fois sur
  `/partenaire/inscription` avec la même adresse email. Leur compte reprend leur ancien identifiant : profil, photo,
  demandes et paiements Stripe sont retrouvés (un code par email leur est demandé, pour que personne ne prenne leur profil). « Mot de passe oublié » leur envoie aussi le lien d'inscription.
- `NZOZI_OPEN_SIGNUP` = `true` : tout le monde peut créer un compte nzonzi (profil publié seulement après validation).
  Sans cette valeur, seule la liste `NZOZI_ALLOWED_EMAILS` peut s'inscrire.

Réglage Cloudflare Access, **après** le déploiement de ce code :
1. Zero Trust → Access → Applications → « Espace nzonzi » → Modifier.
2. Remplacer les chemins `partenaire` et `api` par `partenaire/admin` et `api/admin` (même domaine `mon-nzonzi.fr`).
3. Politique : remplacer « Everyone » par « Emails » = l'adresse de l'admin (celle de `NZOZI_ADMIN_EMAILS`).
4. Vérifier : `/partenaire` affiche la page de connexion Mon Nzonzi (sans code Cloudflare), `/partenaire/admin`
   demande toujours le code Cloudflare.

## Inscription sans code (02/01/2027)

Le code à 6 chiffres envoyé par email à l'inscription arrêtait trop de monde : il est retiré pour les nzonzi et les familles.

- Un code reste demandé dans trois cas : mot de passe oublié, changement d'adresse (famille), et inscription avec une adresse
  qui a déjà un ancien profil nzonzi, des paiements, des demandes ou des réservations sans compte actif. Sans lui, il suffirait
  de taper l'adresse d'un autre pour voir ses données.
- Comptes restés à l'étape du code : ils s'ouvrent à la prochaine connexion (ou avec « Mot de passe oublié »). Les liens des anciens
  emails de relance mènent à la connexion. `verified_at` veut maintenant dire « compte actif ».
- Adresse déjà inscrite : la page le dit et propose la connexion. Fautes de frappe courantes (`gmail.con`…) signalées.
  Au plus 20 inscriptions par heure et par connexion internet (`signupAllowed`, `worker/family.js`).
- Aucune migration ni réglage Cloudflare. Contrôles : `check-nzonzi-account.mjs`, `check-family.mjs`.

## Compteur de visiteurs (Cloudflare Web Analytics, 05/12/2026)

Gratuit, sans cookie (pas de bandeau de consentement ; mentionné dans la politique de confidentialité).
**Désactivé tant que le secret ci-dessous n'existe pas.**

1. Cloudflare → Analytics & Logs → Web Analytics → **Add a site** → choisir `mon-nzonzi.fr` → Done.
2. **Manage site** → choisir « Enable with JS Snippet installation » (installation manuelle,
   pour éviter un double comptage avec l'injection automatique) → copier le jeton, c'est-à-dire
   les 32 caractères après `"token": "` dans l'extrait de code.
3. Worker `mon-nzonzi` → Settings → Variables and Secrets → ajouter en type **Secret** :
   `CF_WEB_ANALYTICS_TOKEN` = le jeton.

Le Worker ajoute alors le script avant `</body>` sur les pages HTML publiques (pas sur
`/partenaire/admin`). La CSP autorise `static.cloudflareinsights.com` (script) et
`cloudflareinsights.com` (envoi des mesures). Un jeton mal formé est ignoré.

### Visiteurs dans le tableau de bord (onglet « Visites » de /partenaire/admin)

Le Worker lit les chiffres de Web Analytics par l'API GraphQL de Cloudflare (`/api/admin/visites`, admin seulement).

1. Cloudflare → icône profil → **Profil** → **Jetons d'API** → **Créer un jeton** → **Jeton personnalisé**.
   Autorisation : `Compte` · `Account Analytics` · `Lecture`. Ressources du compte : inclure le compte Mon Nzonzi.
2. Worker `mon-nzonzi` → Settings → Variables and Secrets, en type **Secret** :
   - `CF_ANALYTICS_API_TOKEN` : le jeton créé ;
   - `CF_ACCOUNT_ID` : l'identifiant du compte (32 caractères, page d'accueil du compte → « ID de compte »).
3. Facultatif : `CF_WEB_ANALYTICS_SITE_TAG`, si l'onglet indique « Site introuvable » (l'identifiant
   `siteTag` visible dans l'adresse de la page Web Analytics du site).

Sans ces secrets, l'onglet explique ce qu'il manque ; rien d'autre ne change.

### Visites des fiches dans l'espace nzonzi (05/12/2026)

Chaque nzonzi voit sur son tableau de bord (`/partenaire`) combien de personnes ont ouvert sa fiche : aujourd'hui,
(menu « Période » : 30 derniers jours ou un mois précis, `?visites=AAAA-MM`)
7 et 30 derniers jours (avec un graphique jour par jour) et depuis la mise en ligne. Compteur interne au Worker,
indépendant de Cloudflare Web Analytics : **aucun secret ni réglage à faire**. La migration `0012_profile_views.sql`
est appliquée automatiquement au déploiement.

- Une visite = une personne (adresse IP + navigateur) qui ouvre la fiche, comptée une fois par jour (heure de Paris).
- Pas de cookie ni de script : l'adresse IP n'est jamais enregistrée, seulement une empreinte salée avec un sel
  aléatoire du jour ; sel et empreintes sont effacés le lendemain (au premier passage, et par la tâche quotidienne).
- Non comptés : robots et aperçus de liens (Google, WhatsApp, Facebook…), préchargements, le nzonzi connecté sur sa
  propre fiche, l'affichage après l'envoi d'une demande. Les visites de l'admin (non connectée côté nzonzi) comptent.
- Contrôle : `node scripts/check-visits.mjs`.

Onglet « Visites » de l'admin : menu « Période » (30 derniers jours ou l'un des 12 derniers mois, `/api/admin/visites?mois=AAAA-MM`),
appliqué aux chiffres Cloudflare (jours, pages, sources, pays, appareils ; un mois est demandé en fenêtres de 30 jours au plus)
et à la nouvelle liste « Visites des fiches nzonzi » (compteur interne, visible même sans les secrets Cloudflare).
Cloudflare ne garantit qu'environ 31 jours d'historique détaillé sur l'offre gratuite : un mois plus ancien peut être vide.

## Page « Bientôt disponible » (09/12/2026)
- Avant l'ouverture, sur `mon-nzonzi.fr`, l'accueil, les fiches `/nzonzi/*`, `/faq` et `/a-propos` affichent la page « Bientôt disponible » (code 503 + `Retry-After` : Google garde les pages déjà indexées). Le blog, les pages légales, l'inscription et la connexion nzonzi, l'espace famille, l'admin, les réservations, le webhook Stripe et l'API restent ouverts.
- Ouverture automatique le 15/12/2026 à minuit, heure de Paris (`SITE_OPENING` dans `worker/catalog.js`).
- Secret facultatif `SITE_FERME` : `oui` garde le site fermé après la date, `non` l'ouvre tout de suite. Sans secret, seule la date compte. Les autres domaines (aperçus, tests) voient le site normal.
- Contrôle : `node scripts/check-soon.mjs`.

## Suivi des nzonzi par email (09/12/2026, lot 1)
- Code : `worker/followup.js` (assemblé en dernier par `scripts/bundle-worker.mjs`). Migration `0013_nzonzi_followup.sql` (table `followup_mails`, colonne `nzozi_profiles.reject_reason`), appliquée automatiquement au déploiement.
- Bienvenue : envoyée à l'ouverture du compte à un nouveau nzonzi (sans profil).
- Refus d'un profil dans l'admin : motif obligatoire (liste `PROFILE_REJECT_REASONS` dans `worker/catalog.js`, commentaire obligatoire pour « Autre motif »), envoyé au nzonzi par email et affiché dans sa carte admin.
- Tâche quotidienne (8 h UTC) : rappel « profil pas encore envoyé » 2 puis 7 jours après la vérification (comptes de moins de 30 jours) ; « une famille attend votre réponse » 24 h puis 72 h après la demande (copie à l'équipe à 72 h, un seul email par nzonzi, demandes de moins de 10 jours) ; rappel de cérémonie 7 jours puis la veille (réservations payées sur le site) ; le lundi, résumé pour `NZOZI_ADMIN_EMAILS` (profils à valider, inscriptions sans profil, demandes sans réponse, paiements non activés, cérémonies de la semaine), seulement s'il y a quelque chose.
- Une demande compte comme « répondue » dès que le nzonzi a confirmé la réception, accepté ou refusé, ou écrit un message.
- Chaque email n'est envoyé qu'une fois ; si Brevo échoue, il repart le lendemain. Signature « L'équipe Mon Nzonzi ».
- Contrôle : `node scripts/check-followup.mjs`.

### Lots 2 et 3 (09/12/2026)
- Migration `0014_nzonzi_followup_news.sql` : `nzonzi_accounts.last_login_at` (mise à jour à chaque connexion ; les comptes existants partent du 09/12/2026), `news_opt_out`, `unsubscribe_token`.
- Profil envoyé ou modifié : accusé de réception au nzonzi (« sous 48 h »). Retrait de l'annuaire dans l'admin : motif obligatoire (`PROFILE_REMOVE_REASONS`), email au nzonzi.
- Tâche quotidienne : conseils 3 jours après la mise en ligne si le profil peut être enrichi (une fois) ; « activez vos paiements » quand `PAYMENTS_ENABLED=true` (2 envois au plus, à 7 jours) ; préparation 30 jours avant une cérémonie payée ; merci après le premier versement d'une réservation ; le 1er du mois, bilan du mois écoulé s'il y a eu au moins une visite ; relance après 60 puis 120 jours sans connexion (pas le 1er du mois).
- Bilan du mois et relances d'inactivité : lien de désinscription en un clic (`/partenaire/emails?cle=…`, en-têtes `List-Unsubscribe`), avec possibilité de se réabonner. Les emails de service ne sont pas concernés. Politique de confidentialité mise à jour.

### Bilan de la semaine (28/12/2026)
- Chaque lundi (tâche de 8 h UTC ; rattrapage le lundi à 13 h, 15 h et 17 h UTC, puis mardi ou mercredi, pour ceux qui ne l'ont pas reçu), chaque nzonzi en ligne reçoit les visites de sa fiche du lundi au dimanche et les pays des visiteurs (6 premiers pays, puis « Autres pays »).
- Paiements ouverts (`PAYMENTS_ENABLED=true`) mais pas activés par le nzonzi : le même email le relance chaque semaine, avec « Activer mes paiements » et « Une difficulté ? Écrivez-nous » (`/contact?motif=probleme&profil=nzonzi`). Il remplace le second rappel « activez vos paiements ».
- Pas d'email s'il n'y a ni visite ni relance à faire. Désinscription en un clic, commune avec le bilan du mois. Si le 1er tombe un lundi, le bilan du mois part le 2.
- Migration `0028_profile_view_countries.sql` : totaux par fiche, jour et pays (code Cloudflare, sans adresse IP), comptés à partir du déploiement ; aucun historique avant.

## Suivi des familles par email (09/12/2026, lot 1)
- Code : partie « familles » de `worker/followup.js` ; bienvenue dans `worker/family.js` ; annulation faute de paiement dans `worker/payments.js`. Migration `0015_family_followup.sql` (`family_accounts.origin_path`, `reviews.reminder_token_hash`), appliquée automatiquement au déploiement.
- Bienvenue (F1) juste après le code, si la famille ne vient pas d'une fiche ; sinon, une ligne de bienvenue est ajoutée à la confirmation de sa première demande.
- « Prénom a bien reçu votre demande » (E4) : même déclencheur qu'avant, désormais à la charte.
- Tâche quotidienne (8 h UTC) : compte resté à l'ancienne étape du code, 1 jour après l'inscription (une fois, avec la fiche d'origine) ; comptes jamais vérifiés supprimés après 30 jours ; demande sans réponse du nzonzi après 4 jours, avec jusqu'à 3 nzonzi de la même région (paiements ouverts : seule une réponse sur le site compte) ; rappel de paiement à J-45 puis J-21 (3 jours au moins entre deux emails de paiement) et alerte à `NZOZI_ADMIN_EMAILS` à J-7 ; rappel d'avis 10 jours après l'invitation, avec un second lien (le premier reste valable).
- Réservation acceptée jamais réglée : annulée le lendemain de la date prévue (comme avant), et la famille est maintenant prévenue (F6).
- Emails de service, sans lien de désinscription. Les rappels « sans réponse » et « avis » ne partent qu'aux familles qui ont encore un compte vérifié.
- Contrôle : `node scripts/check-family-followup.mjs`.

## Photos des nzonzi (R2, 09/12/2026)

Les nzonzi ajoutent une photo depuis « Mon profil » (`/partenaire/profil`). Stockage : bucket R2 **`mon-nzonzi-photos`**
(binding `BUCKET`, déclaré dans `wrangler.toml`). **Le bucket doit être créé dans Cloudflare avant le déploiement**,
sinon `wrangler deploy` échoue : R2 → Créer un bucket → nom `mon-nzonzi-photos`, emplacement automatique, classe Standard.
Ne pas activer l'accès public du bucket : les photos sont servies par le Worker.

- `profile-photos/<id>` : photo envoyée par le nzonzi (lui et l'admin via `/api/admin/photo?user=<id>`).
- Pas de validation admin des photos (choix de Sanda, 09/12/2026) : si la fiche est en ligne, la photo est copiée tout de suite
  vers `published-photos/<id>/<version>`, servie par `/photo/nzonzi/<slug>?v=<version>` (même origine, CSP inchangée) ;
  pour un nouveau profil, elle est publiée avec sa validation. L'annuaire et la fiche affichent la photo à la place des initiales.
- L'admin peut aussi ajouter, changer ou retirer la photo d'un nzonzi depuis sa carte dans le tableau de bord (`PUT`/`DELETE /api/admin/photo?user=<id>`, 15/12/2026), mêmes règles que le nzonzi.
- Le nzonzi qui retire sa photo la retire immédiatement de sa fiche publique ; le retrait de l'annuaire supprime aussi la photo publiée.
- Migration `0016_profile_photos.sql` (colonnes `photo_at`, `published_photo`), appliquée automatiquement au déploiement.
  Contrôle : `node scripts/check-photo.mjs`. Aperçus : `apercus/photos-nzonzi/`.

### Compteur du site en temps réel (15/12/2026)

En haut de l'onglet Visites, « En direct sur le site » : personnes ayant ouvert une page publique dans les 5 dernières
minutes, visiteurs et pages vues du jour. Compté par le Worker lui-même (migration `0017_site_visits.sql`, appliquée au
déploiement), sans cookie ni adresse IP en base (empreinte salée du jour, effacée le lendemain), robots, préchargements
et admin connectée (cookie Cloudflare Access) exclus. Fonctionne sans Cloudflare Web Analytics ni secret.

### Suivi des inscriptions nzonzi (16/12/2026)

En haut de l'onglet Nzonzi de l'admin, bloc « Inscriptions » (7 jours, 30 jours ou depuis le début) : page d'inscription
ouverte, formulaire commencé, compte créé, profil commencé, profil envoyé, en ligne ; nombre d'abandons à
chaque étape et liste des comptes sans profil envoyé (étape atteinte, relances déjà envoyées). Migration
`0018_signup_funnel.sql`, appliquée au déploiement. Les deux premières étapes et les erreurs d'envoi sont comptées sans cookie
ni adresse IP (empreinte salée du jour, effacée le lendemain) ; « formulaire commencé » et « profil commencé » sont signalés
par la page (`POST /partenaire/suivi`) au premier champ rempli, sans rien envoyer de ce qui est tapé. Comptes de l'équipe
(NZOZI_ADMIN_EMAILS), robots et admin connectée exclus. API : `/api/admin/inscriptions`. Contrôle : `node scripts/check-signups.mjs`.

## Contactez-nous et inscription nzonzi (17/12/2026)

- Accueil : bouton principal « S’inscrire en tant que nzonzi » (vers `/partenaire/inscription`), puis « Trouver un nzonzi » (contour).
- Pied de page de toutes les pages : lien « Contactez-nous » vers `/contact`. Formulaire : motif (demande d’informations ou
  signaler une difficulté ; `/contact?motif=probleme` le pré-coche), profil (famille, nzonzi, autre), nom, email, téléphone
  facultatif, message. Le message part par Brevo aux adresses de `NZOZI_ADMIN_EMAILS`, avec « Répondre » vers la personne.
  Rien n’est enregistré en base sauf une empreinte d’IP et l’heure (limite : 5 messages par heure, lignes effacées après
  24 h). Migration `0019_contact_form.sql`, appliquée au déploiement. Sans Brevo, la page affiche seulement l’adresse email.
  Champ piège anti-robots, contrôle d’origine. Contrôle : `node scripts/check-contact-us.mjs`.

## Belgique, Suisse, Luxembourg (décembre 2026)

- Régions groupées par pays : `REGION_GROUPS` dans `worker/catalog.js` (le pays se déduit de la région ; aucun champ ni migration en plus).
  L'annuaire filtre par pays (« Toute la Belgique ») ou par région ; la carte affiche « Bruxelles-Capitale, Belgique ».
- Demande famille : champ « Pays de la cérémonie » (pays du nzonzi par défaut). Hors de France, le pays est ajouté à la ville
  enregistrée (« Bruxelles (Belgique) »), donc emails, espaces et admin l'affichent sans changement de base.
- Paiements : le compte Stripe du nzonzi est créé dans le pays de sa région (FR, BE, LU, CH ; devise CHF pour la Suisse).
  Un compte suisse n'est jamais créé en Accounts v2 (versement transfrontalier impossible vers un compte « destinataire »).
- CGU et confidentialité : pays couverts, autorités APD (BE), CNPD (LU), PFPDT (CH). Aucun réglage Cloudflare.
  Contrôles : `check-directory`, `check-contact`, `check-payments`. Aperçus : `apercus/international/`.

### Allemagne et Royaume-Uni (21/12/2026)

- Mêmes règles : 16 Länder allemands ; 9 régions d'Angleterre, Écosse, Pays de Galles et Irlande du Nord.
- Prix toujours en euros. Compte Stripe `DE` en euros ; `GB` en livres sterling (conversion par Stripe au versement), jamais
  en Accounts v2, comme la Suisse. L'espace nzonzi l'explique aux nzonzi du Royaume-Uni et de Suisse.
- Confidentialité : autorités des Länder (bfdi.bund.de) et ICO (Royaume-Uni). Aucune migration, aucun réglage Cloudflare.
- À faire vérifier hors du code : TVA sur la commission dans chaque pays, représentant au Royaume-Uni (UK GDPR, art. 27).

### Provenance des visiteurs par le site (17/12/2026)

Migration `0020_site_sources.sql` (`site_sources_daily` : totaux par jour et par source). À la première page du jour
d'un visiteur, le Worker note sa provenance (`?utm_source=…`, sinon le domaine de l'en-tête Referer, regroupé :
Instagram, Facebook, Google…, sinon « Accès direct »). Affichée dans l'onglet Visites même si Cloudflare ne répond pas.
Les statistiques Cloudflare sont demandées en trois petites requêtes ; si l'une échoue, le reste s'affiche et
le message indique le code ou le texte d'erreur renvoyé par Cloudflare.

### Pays des visiteurs par le site (18/12/2026)

Migration `0021_site_countries.sql` (`site_countries_daily` : totaux par jour et par pays). À la première page du jour
d'un visiteur, le Worker note son pays (`request.cf.country`, code à 2 lettres fourni par Cloudflare, « XX » si inconnu).
L'onglet Visites affiche « Pays des visiteurs » (drapeau, nom en français, part en %), même si Cloudflare ne répond pas.
Aucun réglage Cloudflare. Contrôle : `check-visits`. Aperçu : `apercus/visites-pays/`.

Depuis le 19/12/2026, sans Referer ni utm_source, la provenance est déduite du navigateur intégré de l'appli
(User-Agent : `musical_ly`/`BytedanceWebview` = TikTok, `Instagram`, `FBAN`/`FBAV` = Facebook…). Lien de bio conseillé :
`https://mon-nzonzi.fr/?utm_source=tiktok` (idem instagram, facebook).

### Pages vues et actions des visiteurs (19/12/2026)

Migration `0022_site_pages_actions.sql` : `site_pages_daily` (vues et pages d'arrivée par jour), `site_actions_daily`
(personnes et total par jour et par action) et `site_action_seen` (empreinte du jour, effacée le lendemain).
Actions déduites côté serveur de la réponse du site (`siteActionOf` : recherche avec filtres, fiche ouverte, demande
envoyée, compte nzonzi/famille créé, connexion, message Contactez-nous, avis, paiement vers Stripe, page d'inscription
nzonzi). Clics vers WhatsApp, Instagram, TikTok, Facebook, X, téléphone, email : petit script inséré dans les pages
publiques → `POST /suivi {"a":"whatsapp"}` (même origine, liste fermée). Aucun parcours individuel. Aucun réglage Cloudflare.

## Pixels publicitaires et bandeau cookies

Le bandeau cookies n'apparaît que si au moins un identifiant de pixel est actif (Google Tag Manager l'est par défaut). Chaque plateforme reste éteinte tant
que son identifiant n'est pas renseigné. Cloudflare → Workers & Pages → le Worker → Paramètres → Variables et secrets →
Ajouter (type **Secret** : une variable Texte est effacée au déploiement suivant), puis Déployer :

| Variable | Où le trouver | Format |
| --- | --- | --- |
| `META_PIXEL_ID` | Meta Gestionnaire d'événements → Sources de données | 10 à 20 chiffres |
| `TIKTOK_PIXEL_ID` | TikTok Ads Manager → Outils → Événements → Web | ~20 lettres/chiffres, ex. `C1A2B3...` |
| `GOOGLE_TAG_ID` | Google Analytics (Flux de données, `G-...`) et/ou Google Ads (Balise Google, `AW-...`) | `G-XXXX`, plusieurs séparés par des virgules |
| `GOOGLE_TAG_MANAGER_ID` | Google Tag Manager → Espace de travail (`GTM-...`). **Déjà actif sans variable** : `GTM-NHZX5KBW` est le conteneur par défaut ; la variable le remplace, `non` le désactive | `GTM-XXXXXXX` |
| `PINTEREST_TAG_ID` | Pinterest Ads → Conversions → Balise Pinterest | 13 chiffres environ |

Fonctionnement : aucun pixel avant « Accepter » ; choix gardé 6 mois (cookie `mnz_cookies`) ; lien « Gérer mes cookies »
en pied de page ; après un refus, les cookies des pixels sont effacés. Pixels chargés seulement sur les pages publiques
(jamais `/partenaire`, `/famille`, `/reservation`, `/echange`, `/avis`, admin). Événement de conversion « Lead »
(Meta `Lead`, TikTok `SubmitForm`, GA4 `generate_lead`, Pinterest `lead`) quand une famille vient d'envoyer une demande.
Pinterest compte aussi les achats de planners (`checkout`, avec le prix et la devise), en paiement réel seulement : la page
`/boutique/merci` affiche un cadre invisible `/boutique/mesure`, qui charge la balise si le visiteur a accepté les cookies.
La session Stripe, l'email et le lien du planner ne sont jamais transmis.
Dans Meta, laisser désactivée la « correspondance avancée automatique ». La CSP est élargie aux seules plateformes actives.

## Boutique : planners homme et couple (22/12/2026)

Noms changés le 29/12/2026 : « planner homme » est devenu « Planner organisation dot », « planner couple » est devenu « Planner pour organiser votre mariage de A à Z avec votre conjoint » (nom court : « Planner mariage »). Les clés techniques restent `homme` et `couple` (adresses `?planner=…`, `#vue-…`, base, médias) : ne pas les changer.

Deux produits numériques : planner organisation dot (fiançailles et dot, 3,99 €), planner mariage (mairie, église, soirée, 4,99 €), et les deux
ensemble (6,99 €). Prix dans `PLAN_OFFERS`, contenu de chaque planner dans `PLANS` (`worker/planner.js`). Migration `0025_planner.sql` (`planners`,
`planner_items`), appliquée au déploiement. **La vente est fermée par défaut** : `/boutique` répond 404 et rien ne l'annonce.

| Variable (type Secret) | Effet |
| --- | --- |
| `PLANNER_TEST_EMAILS` | Adresses séparées par des virgules : la page `/boutique` existe à son adresse (non référencée, sans lien), et seules ces adresses peuvent acheter |
| `PLANNER_ENABLED` = `true` | Vente ouverte à tous : lien « Boutique » en bas de page, sitemap, référencement |

`PLANNER_ENABLED` se règle uniquement avec l'accord du propriétaire. Stripe : même clé et même webhook que les réservations
(`checkout.session.completed`, `charge.refunded`), rien à ajouter. Attention, avec la clé live un achat de test est un vrai paiement.
Pour essayer sans payer, même vente fermée : admin → Boutique → « Offrir un planner ».

- Achat : choix du planner, email + case (accès immédiat, renonciation aux 14 jours, date gardée dans `waiver_at`) → Stripe Checkout → webhook ou
  retour `/boutique/merci` → planner ouvert une seule fois, lien `/planner/<32 caractères>` par email. Aucun compte, aucun cookie.
- « Les deux planners » : un paiement, un email, deux lignes `planners` avec le même `order_id` et deux liens séparés. La liste de la dot
  n'apparaît jamais dans le planner mariage. Un remboursement partiel les laisse ouverts, un remboursement total ferme les deux.
- Planner organisation dot offert avec un nzonzi réservé sur le site (demande du propriétaire, 22/12/2026) : dès que le nzonzi accepte la demande (`planBookingGift`), la famille
  reçoit le planner organisation dot (fiançailles et dot) par email et le retrouve dans son espace famille. Une seule fois par famille, gardé si la réservation
  est annulée, jamais en double d'un planner organisation dot déjà ouvert à la même adresse. Le planner mariage reste payant (4,99 €). Offre visible et active seulement si `PLANNER_ENABLED` et `PAYMENTS_ENABLED` valent
  `true` (`plannerGift`). La tâche quotidienne rattrape les réservations en cours sans cadeau. Colonne `booking_ref`, migration `0027_planner_booking.sql`.
- Documents des prestataires (planner mariage) : devis, contrats et factures, PDF ou photo, 10 Mo par document, 200 Mo et 150 documents par
  planner. Gardés sans modification dans le bucket R2 privé des photos (`planner-files/<planner>/<id>`), liste dans `planner_files`. Lus
  seulement par `/planner/<lien>/fichiers/<id>`. Type vérifié sur le contenu du fichier. Retirés : 30 jours dans la corbeille, puis effacés
  par la tâche quotidienne ; « Supprimer mon planner » les efface tout de suite. L'admin n'y a pas accès.
- Royaume-Uni (îles comprises, pays donné par Cloudflare) : prix en livres, 3,49 £, 4,49 £ et 5,99 £ les deux (taux BCE du 21/12/2026 : 1 € = 0,837 £,
  arrondi aux 50 pence supérieurs, moins un penny). Prix fixes dans `PLAN_OFFERS`, à revoir si le taux bouge de plus de 10 %. `/boutique?devise=gbp` ou `?devise=eur`
  montre l'autre devise. Le budget du planner s'affiche dans la devise payée (colonne `currency`, migration `0026_planner_currency.sql`). Stripe
  convertit en euros au versement.
- Un lien ouvert sur un appareil sans choix de langue s'affiche dans la langue de l'achat.
- Paiement refusé avant la page Stripe : la raison est dans les journaux Cloudflare (Workers → mon-nzonzi → Logs) et, pour une adresse de
  `PLANNER_TEST_EMAILS`, à l'écran. La version de l'API Stripe est fixée pour les pages de paiement (`STRIPE_CHECKOUT_VERSION`, `worker/payments.js`).
- Exemples (essai gratuit) retirés le 01/01/2027, à la demande du propriétaire : `/boutique/essai` et `/boutique/essai/couple` renvoient vers la boutique.
  `PLANNER_DEMO=true` les rouvre, seulement en local, pour refaire les captures et les vidéos : ne pas l'ajouter dans Cloudflare.
- Le lien donne tous les droits : pages non indexées, sans pixel ni compteur extérieur, chemin jamais écrit dans les statistiques.
  Changer le lien ou tout effacer demande l'adresse de l'achat. L'admin ne voit ni les liens ni le contenu.
- Rappels par email (tâche quotidienne, `planReminder`) : activés par défaut, réglables dans « Mes données ». Une fois par semaine s'il y a
  une tâche ou un paiement dans les 7 jours ; sans attendre la semaine, 30 jours, 7 jours et la veille d'une cérémonie, et 3 jours avant un
  paiement à un prestataire. Planner mariage : une deuxième adresse possible (`remind_to`), retirée quand le lien est changé.
- Enregistrement : une ligne = une ligne en base (`POST /planner/<lien>/api`), validée champ par champ ; hors connexion, le navigateur
  garde les changements et les renvoie. Relecture toutes les 30 secondes pour voir les changements d'un proche.
- Tâche quotidienne (`planCron`) : lien non parti réessayé, corbeille vidée après 30 jours, email puis suppression quand la dernière cérémonie et la
  dernière visite datent de plus d'un an. Remboursement : dans Stripe ; un remboursement total ferme le planner.
- Captures et vidéos de la boutique : `public/medias/boutique/` (une version par langue), publiées avec le Worker (`[assets]` dans
  `wrangler.toml`) et servies par `shopMedia`. Elles sont filmées sur l'exemple du site : à refaire si l'écran du planner change nettement.
- Avant d'ouvrir : faire relire par un nzonzi `worker/planner-content.js` (articles, guides, déroulé type) ; voir avec un comptable la TVA des
  produits numériques vendus à l'étranger (surtout Royaume-Uni) ; indiquer le médiateur de la consommation dans les CGU.

Contrôle : `check-planner` (vérifie aussi que chaque phrase du planner existe dans les trois langues). Aperçus : `apercus/planner-homme/` et `apercus/planner-couple/`.

### Détail par pays et robots écartés (24/12/2026)

Migration `0029_site_country_details.sql` : `site_country_details_daily` (par jour et par pays : provenance et réseau
de chaque nouveau visiteur, pages vues) et `site_robots_daily` (pages non comptées : pays, raison, réseau).
`robotReason` écarte, en plus des User-Agent de robots : les requêtes sans Accept-Language (un vrai navigateur l'envoie
toujours) et celles qui viennent d'un hébergeur / cloud / VPN commercial (`request.cf.asn` dans `HOSTING_ASNS`, ou nom
`request.cf.asOrganization`). Cloudflare, Akamai et Fastly ne sont pas écartés (iCloud Private Relay). Le réseau affiché
est `request.cf.asOrganization` (aucune IP gardée). Aucun réglage Cloudflare. Contrôle : `check-visits`.

## Mise à jour du 21/12/2026 (« Ma préparation » dans l'espace famille)

- `/famille/preparation` : une liste d'étapes par cérémonie, adaptée au côté de la famille (futur marié ou future mariée). Les étapes connues du site (demande, accord, paiement, rendez-vous, confirmation, avis) se cochent seules ; les autres sont cochées par la famille, qui peut ajouter ses tâches (30 au plus). Carte « Prochaine étape » sur `/famille`.
- `/famille/preparation/rendez-vous` : ouvert une fois la réservation payée (coordonnées masquées avant). La famille propose jusqu'à 3 moments ; le nzonzi choisit ou en propose d'autres depuis « Mes demandes » (`POST /api/rendez-vous`). Emails à chaque étape, rappel la veille (tâche quotidienne). Heures : heure de Paris. 6 propositions par jour et par demande au plus.
- Étapes et textes : `prepGroups` dans `worker/preparation.js` ; toute phrase modifiée doit l'être dans les trois dictionnaires.
- Migration `0024_preparation.sql` (`preparations`, `preparation_tasks`, `appointments`), appliquée automatiquement au déploiement. Aucun réglage Cloudflare ni Stripe. Données supprimées avec la demande (12 mois) ; liste effacée avec le compte. Confidentialité mise à jour.
- Contrôle : `node scripts/check-preparation.mjs`.

## Mise à jour du 29/12/2026 (app installable et notifications)

- Le site s'installe sur l'écran d'accueil comme une app : `/manifest.webmanifest` (nom, couleurs, icônes
  `worker/assets/icone-*.png`), service worker `/sw.js` et page `/hors-ligne` montrée quand le réseau manque.
  Le service worker ne garde en cache que cette page, la police, le logo et les icônes : toutes les autres pages
  sont toujours demandées au site (rien de privé sur le téléphone). Changer `PWA_CACHE` (`worker/catalog.js`)
  quand la liste `PWA_OFFLINE_FILES` change.
- Panneau « L'app Mon Nzonzi » dans l'espace nzonzi et l'espace famille (`appPanel`) : bouton « Installer l'app »
  (Android, ordinateur), aide pas à pas sur iPhone (Partager → Sur l'écran d'accueil), « Activer / Couper les
  notifications » sur cet appareil.
- Notifications (Web Push, `worker/push.js`) : elles partent en même temps que certains emails, avec l'option
  `push` de `sendMail` : nouvelle demande et paiements (nzonzi), demande lue, réservation, paiement et messages
  (famille), rendez-vous (les deux). Jamais pour un code, un mot de passe, une relance ou un bilan. Le texte est
  l'objet de l'email, dans la langue de la personne. Elles partent même si Brevo est coupé.
- Clé VAPID : créée automatiquement au premier besoin et gardée en base (`push_keys`). **Aucun secret ni réglage
  Cloudflare.** Ne pas vider cette table : tous les abonnements y sont liés.
- Abonnements : `push_subscriptions` (migration `0030_push_notifications.sql`, appliquée au déploiement), un par
  navigateur, lié au compte et à la session. Retirés à la déconnexion de cet appareil, à la suppression du compte
  famille, et quand le service du navigateur répond 404/410. Le Worker n'envoie qu'aux services Google, Apple,
  Mozilla et Microsoft (`PUSH_HOSTS`).
- iPhone : notifications seulement une fois le site ajouté à l'écran d'accueil (iOS 16.4 ou plus récent).
- API : `/api/notifications` (GET clé publique ; POST activer ; DELETE couper), contrôle d'origine, session
  nzonzi ou famille vérifiée côté serveur.
- Contrôle : `node scripts/check-app.mjs` (déchiffre les notifications avec node:crypto et vérifie la signature).
  Aperçus : `apercus/app-installable/`.

## Version téléphone façon application (essai privé)

- `worker/mobile.js` : tant que `APP_PUBLIC` vaut `false`, le public garde le site habituel. Seul un appareil passé par `/essai/<code>` voit la nouvelle version (cookie `mnz_essai`, 30 jours) ; `/essai/fin` y met fin.
- Seule l'empreinte SHA-256 du code est dans le dépôt (`APP_TEST_HASH`). La changer annule tous les liens déjà donnés.
- L'essai change l'affichage, pas les données : une demande envoyée pendant l'essai est une vraie demande.
- Ouverture à tous : `APP_PUBLIC = true`, après avoir confirmé la source des photos `photo-couple-promenade.webp` et `photo-homme-ordinateur.webp`.
- Contrôle : `node scripts/check-mobile.mjs`.
