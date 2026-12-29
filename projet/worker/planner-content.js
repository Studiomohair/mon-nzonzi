// Planner organisation dot, puis planner mariage : contenu (articles courants, tâches, exemple, guide). Textes en français, traduits par les
// dictionnaires …Planner (anglais.js, allemand.js, neerlandais.js).
// Les guides, les articles et le déroulé type sont à faire relire par un nzonzi avant l'ouverture de la vente.
export const planGroups = { pp: 'Côté papa', pb: 'Boissons, côté papa', mp: 'Côté maman', mb: 'Boissons, côté maman', ar: 'Argent de la dot', on: 'Oncles et tantes', au: 'Autres' };
// planMoney : articles dont on donne le plus souvent la valeur en argent en Europe (modifiable article par article).
// [partie, article, quantité, prix prévu dans l'exemple, pas coché par défaut]
const planMoney = /^(Argent|Part|Chèvre|Marmite|Machette|Allumettes|Sel$|Sucre$|Vin de palme)/;
export const planModel = [
  ['pp', 'Costumes homme', '2', 300], ['pp', 'Chaussures homme', '2 paires', 160], ['pp', 'Chaussettes', '2 paires', 15], ['pp', 'Chemises', '2', 60],
  ['pp', 'Montre', '1', 80], ['pp', 'Super wax hollandais', '3 pièces', 270], ['pp', 'Foulards', '3', 45], ['pp', 'Chaussures femme (mapapa)', '3 paires', 120],
  ['pp', 'Argent pour la couture des wax', '', 100], ['pp', 'Machette', '1', 20], ['pp', 'Café', '5 kg', 60],
  ['pb', 'Whisky', '1 bouteille de 2 L', 50], ['pb', 'Vin rouge', '1 dame-jeanne de 5 L', 25], ['pb', 'Bière', '15 packs de 24', 360],
  ['pb', 'Boissons sucrées', '10 packs de 24', 160], ['pb', 'Vin de palme (nsamba)', '1 bidon de 5 L', 30], ['pb', 'Panaché', '5 packs de 24', 90],
  ['mp', 'Super wax', '2 pièces', 180], ['mp', 'Argent pour la couture des wax', '', 100], ['mp', 'Blouses', '2', 50], ['mp', 'Babouches femme', '2 paires', 50],
  ['mp', 'Ensemble de bijoux en or', '1', 400], ['mp', 'Foulards', '2', 30], ['mp', 'Chèvre (ntaba)', '1', 200], ['mp', 'Grande bassine', '1', 25],
  ['mp', 'Marmite « Ma famille »', '1', 70], ['mp', 'Sel', '5 kg', 5], ['mp', 'Sucre', '5 kg', 8], ['mp', 'Lampe Coleman', '1', 60], ['mp', 'Couverture', '1', 40],
  ['mp', 'Huile d’arachide', '5 L', 20], ['mp', 'Huile de palme', '5 L', 25], ['mp', 'Vin rouge', '5 L', 25], ['mp', 'Lotoko', '5 L', 0, true],
  ['mp', 'Allumettes', '5 paquets', 5], ['mp', 'Café', '5 kg', 60], ['mp', 'Noix de cola (makasu)', '', 20], ['mp', 'Cigarettes', '2 cartouches', 0, true],
  ['mp', 'Lait en poudre (Nido)', '1 boîte de 5 kg', 55], ['mp', 'Riz parfumé', '1 sac de 50 kg', 90],
  ['mb', 'Boissons sucrées', '5 packs de 24', 80], ['mb', 'Bière', '10 packs de 24', 240],
  ['ar', 'Part du papa', '', 1000], ['ar', 'Part de la maman', '', 1000],
].map(([g, n, q, e, off]) => ({ g, n, q, e, off: Boolean(off), m: planMoney.test(n) }));
// [étape, nombre de jours avant, tâche] : écrites d'avance dans chaque planner, modifiables.
export const planTasks = [
  ['fian', 75, 'Prévenir mon père et mes oncles'], ['fian', 70, 'Écrire la lettre de demande'], ['fian', 55, 'Choisir mon nzonzi'], ['fian', 30, 'Demander à l’autre famille ce qu’elle attend'],
  ['fian', 21, 'Décider qui m’accompagne'], ['fian', 7, 'Acheter les boissons et le présent'],
  ['dot', 65, 'Recevoir la liste de la dot'], ['dot', 60, 'Relire la liste avec mon nzonzi'], ['dot', 55, 'Demander les tailles des parents'],
  ['dot', 50, 'Répartir les achats dans ma famille'], ['dot', 45, 'Relancer les cotisations'], ['dot', 30, 'Choisir ma tenue'],
  ['dot', 14, 'Commander les boissons'], ['dot', 7, 'Prévoir une voiture pour transporter la dot'], ['dot', 3, 'Emballer et étiqueter la dot'],
  ['dot', 2, 'Faire le dernier point avec mon nzonzi'],
];
// Exemple à essayer : famille fictive. tr : traduction ; dates calculées par rapport à aujourd'hui.
export function planDemoItems(tr) {
  const rows = [], add = (l, d) => rows.push({ id: 'exemple' + rows.length, l, ...d });
  planTasks.forEach(([c, o, n], i) => add('tasks', { n: tr(n), c, o, k: i < 2 }));
  const who = ['Jonathan', 'Oncle Didier', 'Tante Bibiche', 'Cousin Hervé'], size = { 'Costumes homme': '52', 'Chaussures homme': '43', Chemises: 'L', 'Chaussures femme (mapapa)': '38', Blouses: 'M', 'Babouches femme': '38' };
  const paid = { 0: 280, 2: 12, 5: 255, 10: 58, 17: 175, 24: 22 };
  planModel.filter(m => !m.off).forEach((m, i) => add('dot', { n: tr(m.n), g: m.g, q: tr(m.q), z: size[m.n] || '', w: tr(m.g.endsWith('b') ? who[3] : /wax|Foulard|Blouse|bijoux|femme/.test(m.n) ? who[2] : who[i % 2]), e: m.e, m: m.m, p: paid[i] || 0, s: paid[i] ? 'ok' : 'todo', x: /^(Part|Ensemble|Chèvre)/.test(m.n) }));
  for (const [n, f, k] of [['Papa Simon', 'Père', true], ['Oncle Didier', 'Aîné qui conseille', true], ['Maître Paul', 'Nzonzi', true], ['Tante Bibiche', 'Présente les pagnes', false], ['Cousin Hervé', 'Transport des boissons', false]]) add('team', { n: tr(n), f: tr(f), k });
  for (const [n, e] of [['Nzonzi', 400], ['Fiançailles : présent et boissons', 150], ['Location d’un utilitaire', 90], ['Ma tenue', 200]]) add('bud', { n: tr(n), e, p: 0 });
  for (const [n, a, k] of [['Papa Simon', 500, true], ['Oncle Didier', 200, true], ['Tante Bibiche', 150, false], ['Les cousins', 300, false]]) add('cot', { n: tr(n), a, k });
  return rows;
}
// Guide : [titre, blocs]. Bloc : ['p', texte] ou ['ol' | 'ul', lignes]. Seul le premier chapitre est lisible dans l'exemple.
export const planGuide = [
  ['Dans quel ordre se passent les étapes ?', [
    ['ol', ['<strong>Les fiançailles</strong> : vous remettez une lettre à votre fiancée, pour ses parents. Selon leur réponse, une date est fixée et les deux familles se rencontrent.', '<strong>La liste</strong> : la famille de la future mariée la prépare et la remet.', '<strong>La dot</strong>, ou mariage coutumier : les nzonzi parlent, la dot est présentée et acceptée.', '<strong>La mairie</strong> : en France, c’est le seul mariage reconnu par la loi.', '<strong>L’église et la fête</strong>, si vous le souhaitez.']],
    ['p', 'En RDC, le Code de la famille fait de la dot une condition du mariage. En France, elle n’a pas de valeur légale.']]],
  ['Que faire quand vous recevez la liste ?', [
    ['ol', ['Remerciez, et ne répondez pas tout de suite sur le contenu.', 'Recopiez chaque ligne dans l’onglet « La dot », avec un prix estimé.', 'Lisez-la avec votre père, vos oncles et votre nzonzi. Marquez ce qui est à discuter.', 'Laissez votre nzonzi parler à l’autre famille. Ne négociez pas vous-même.', 'N’achetez les grosses pièces qu’une fois la liste confirmée.', 'Demandez les tailles et les pointures pour les tenues des parents.']]]],
  ['Qu’est-ce qu’on peut trouver dans une liste ?', [
    ['p', 'Elle est souvent en deux parties, <strong>côté papa</strong> et <strong>côté maman</strong>, avec des boissons de chaque côté et l’argent de la dot :'],
    ['ul', ['<strong>Côté papa</strong> : costumes, chaussures, chemises, montre, wax, machette, café.', '<strong>Côté maman</strong> : super wax et argent pour la couture, foulards, bijoux, chèvre, marmite, bassine, lampe, sel, sucre, huile, riz, noix de cola.', '<strong>Boissons</strong> : bière, boissons sucrées, vin rouge, vin de palme, whisky.']],
    ['p', 'En Europe, tout ne s’achète pas : pour la chèvre ou la marmite « Ma famille » par exemple, on donne souvent <strong>la valeur en argent</strong>. Demandez à votre nzonzi pour quels articles, et combien.'],
    ['p', 'Il n’existe pas de liste officielle. Les articles proposés ici sont des exemples à remplacer par <strong>la vraie liste reçue</strong>.']]],
  ['Comment se déroule le jour de la dot ?', [
    ['ol', ['Arrivée et installation des deux familles.', 'Salutations par les nzonzi.', 'Échange entre les nzonzi, avec proverbes et humour.', 'Présentation et vérification de la dot.', 'Arrivée de la future mariée, à qui l’on demande son accord.', 'Remise de l’enveloppe et accord des familles.', 'Conseils des aînés, bénédictions, puis repas et musique.']],
    ['p', 'L’ordre change d’une famille à l’autre. Demandez à votre nzonzi de vous écrire le sien.']]],
  ['Que demander à vos aînés avant de commencer ?', [
    ['ul', ['Quelles sont les coutumes de notre côté, et du leur ?', 'Qui doit être invité, prévenu ou remercié en premier ?', 'Quelle part revient à la famille maternelle ?', 'Peut-on remettre une partie de la dot plus tard ?', 'Dans quelle langue se fera la cérémonie ?']]]],
  ['Et la famille de la future mariée ?', [
    ['p', 'De son côté, elle se prépare aussi. Le savoir vous aide à poser les bonnes questions :'],
    ['ul', ['Elle choisit qui parle en son nom, et qui doit être consulté : souvent les oncles.', 'Elle prévoit l’accueil : places, boissons, repas.', 'La future mariée choisit ses tenues et le pagne porté par ses proches.']]]],
  ['Les mots à connaître', [
    ['ul', ['<strong>Nzonzi</strong> : le porte-parole d’une famille.', '<strong>Kinzonzi</strong> : l’art de parler et de négocier.', '<strong>Kanga lopango</strong> : un des noms des fiançailles en lingala.', '<strong>Makasu</strong> : la noix de cola.', '<strong>Nsamba</strong> : le vin de palme.', '<strong>Ntaba</strong> : la chèvre.', '<strong>Liputa</strong> : le pagne, souvent assorti entre proches.', '<strong>Milolo</strong> : les cris de joie.']]]],
];
export const planGuidePhrases = chapters => chapters.flatMap(([title, blocks]) => [title, ...blocks.flatMap(([, body]) => body)]);

// ——— Planner mariage : mairie, église, soirée ———
// [étape, nombre de jours avant, tâche, pour qui]
export const planCoupleTasks = [
  ['eglise', 300, 'Rencontrer le prêtre ou le pasteur'], ['soiree', 290, 'Réserver la salle'], ['mairie', 240, 'Choisir les témoins'], ['soiree', 210, 'Réserver le traiteur'],
  ['soiree', 185, 'Réserver le DJ'], ['soiree', 180, 'Réserver photo et vidéo'], ['eglise', 180, 'Choisir la robe', 'elle'], ['eglise', 150, 'Commencer la préparation au mariage'],
  ['soiree', 150, 'Choisir le pagne des proches'], ['mairie', 120, 'Demander à la mairie les papiers à fournir'], ['eglise', 120, 'Choisir le costume', 'lui'], ['soiree', 120, 'Envoyer les invitations'],
  ['mairie', 90, 'Déposer le dossier à la mairie'], ['eglise', 90, 'Acheter les alliances'], ['eglise', 75, 'Choisir les chants avec la chorale'], ['soiree', 75, 'Choisir le gâteau'],
  ['soiree', 60, 'Répéter l’entrée dansée du cortège'], ['eglise', 45, 'Faire l’essai coiffure et maquillage', 'elle'], ['soiree', 30, 'Relancer les invités sans réponse'], ['soiree', 21, 'Faire le plan de table'],
  ['soiree', 14, 'Donner le nombre final au traiteur'], ['soiree', 7, 'Confirmer les horaires avec chaque prestataire'], ['soiree', 2, 'Préparer les enveloppes des soldes'], ['soiree', -14, 'Envoyer les remerciements'],
].map(([c, o, n, w = 'couple']) => ({ c, o, n, w }));
export const planTrades = ['Salle', 'Traiteur', 'Boissons', 'DJ', 'Orchestre', 'Animateur', 'Photo', 'Vidéo', 'Décoration', 'Gâteau', 'Coiffure et maquillage', 'Tenues', 'Voitures', 'Chorale', 'Garde d’enfants', 'Autre'];
export const planMoments = { prep: 'Préparatifs', mairie: 'Mairie', eglise: 'Église', photos: 'Photos', soiree: 'Soirée' };
// Déroulé type, à adapter : [heure, partie, moment, qui s'en occupe]
export const planRun = [
  ['07:30', 'prep', 'Coiffure et maquillage', ''], ['10:15', 'mairie', 'Arrivée des familles et des témoins', ''], ['10:30', 'mairie', 'Mariage civil', ''],
  ['13:30', 'eglise', 'Accueil et placement des invités', ''], ['14:00', 'eglise', 'Entrée du cortège, puis de la mariée', 'Chorale'], ['14:40', 'eglise', 'Consentements et alliances', 'Témoins'], ['15:30', 'eglise', 'Sortie des mariés, milolo et danse', ''],
  ['16:15', 'photos', 'Photos du couple et des familles', 'Photographe'],
  ['18:30', 'soiree', 'Accueil des invités', 'Animateur'], ['20:00', 'soiree', 'Entrée des parents', 'Animateur'], ['20:15', 'soiree', 'Entrée dansée du cortège', 'DJ'], ['20:40', 'soiree', 'Entrée des mariés', 'DJ'],
  ['21:00', 'soiree', 'Bénédiction et repas', 'Traiteur'], ['22:15', 'soiree', 'Discours des deux familles', 'Animateur'], ['22:45', 'soiree', 'Ouverture du bal', 'DJ'], ['23:15', 'soiree', 'Changement de tenue, deuxième entrée', ''],
  ['23:45', 'soiree', 'Remise des cadeaux', ''], ['00:30', 'soiree', 'Gâteau', 'Traiteur'], ['01:00', 'soiree', 'Piste ouverte', 'DJ'], ['04:00', 'soiree', 'Fin et rangement de la salle', ''],
].map(([h, g, n, w]) => ({ h, g, n, w }));
// Exemple couple : famille fictive. day(n) : date dans n jours ; le mariage de l'exemple est dans 200 jours.
export function planCoupleDemo(tr, day) {
  const rows = [], add = (l, d) => rows.push({ id: 'exemple' + rows.length, l, ...d });
  for (const { c, o, n, w } of planCoupleTasks) add('tasks', { n: tr(n), c, o, w, k: o > 200 });
  for (const [j, n, e, p, s, d, t, g, h] of [
    ['Salle', 'Espace Les Tilleuls', 2800, 1000, 'ok', day(170), '06 00 00 00 01', true, '10:00'], ['Traiteur', 'Saveurs du Fleuve', 4200, 1200, 'ok', day(186), '06 00 00 00 02', true, '16:00'],
    ['DJ', 'DJ Mokonzi', 700, 0, 'devis', '', '06 00 00 00 03', false, ''], ['DJ', 'Ambiance 243', 850, 0, 'devis', '', '06 00 00 00 04', false, ''], ['Photo', 'Studio Lumière', 1200, 0, 'devis', '', '06 00 00 00 05', false, ''],
    ['Décoration', 'Maison Liputa', 900, 300, 'ok', day(191), '06 00 00 00 06', false, '13:00'], ['Chorale', '', 200, 0, 'idee', '', '', false, ''], ['Gâteau', '', 350, 0, 'idee', '', '', false, ''],
  ]) add('pro', { n, j, e, p, s, d, t, m: n ? `contact@${n.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.example` : '', g, h });
  for (const { h, g, n, w } of planRun) add('run', { h, g, n: tr(n), w: w && tr(w) });
  for (const [n, f, k] of [['Grâce', 'Témoin de la mariée', true], ['Kevin', 'Témoin du marié', true], ['Les amies de Merveille', 'Demoiselles d’honneur, 5 robes', false], ['Les amis de Jonathan', 'Garçons d’honneur, 5 tenues', false], ['Sarah', 'Coordinatrice du jour J', true], ['Tante Bibiche', 'Enveloppes et cadeaux', false]]) add('team', { n: tr(n), f: tr(f), k });
  for (const [n, s, nb, r, tb] of [['Famille maternelle de Merveille', 'elle', 32, 'oui', '1 - 4'], ['Famille paternelle de Merveille', 'elle', 28, 'attente', ''], ['Famille maternelle de Jonathan', 'lui', 24, 'oui', '5 - 7'], ['Famille paternelle de Jonathan', 'lui', 30, 'attente', ''], ['Amis du couple', 'couple', 40, 'oui', '12 - 16'], ['Église et collègues', 'couple', 18, 'attente', '']]) add('inv', { n: tr(n), s, nb, r, tb });
  for (const [n, e, p] of [['Robe et costume', 1400, 400], ['Alliances', 600, 0], ['Pagne des proches', 450, 0], ['Invitations', 120, 0]]) add('bud', { n: tr(n), e, p });
  for (const [n, a, k] of [['Parents de Merveille', 1500, true], ['Parents de Jonathan', 1500, false]]) add('cot', { n: tr(n), a, k });
  return rows;
}
export const planCoupleGuide = [
  ['Mairie, église, soirée : dans quel ordre ?', [
    ['p', 'En France, <strong>la mairie passe toujours avant l’église</strong>. Le prêtre ou le pasteur vous demandera la preuve du mariage civil.'],
    ['p', 'Vous pouvez tout faire le même jour, ou passer à la mairie quelques jours avant pour alléger la journée.'],
    ['p', 'La dot se fait en général avant, parfois plusieurs mois plus tôt. Fixez sa date avec les deux familles avant de réserver la salle.']]],
  ['Que préparer avec la mairie ?', [
    ['ol', ['Demandez la liste des papiers à la mairie : elle change selon votre situation et votre nationalité.', 'Commencez tôt si un acte vient de l’étranger : il faut souvent le faire traduire ou légaliser.', 'Choisissez vos témoins : entre deux et quatre en France.', 'Demandez combien de personnes la salle des mariages peut accueillir.']]]],
  ['Que préparer avec l’église ?', [
    ['ol', ['Prenez rendez-vous tôt, avant de payer la salle : la date dépend aussi de l’église.', 'Demandez les papiers à fournir et les rencontres de préparation prévues.', 'Choisissez les lectures, les chants et la chorale.', 'Réglez les entrées : qui accompagne qui, et sur quelle musique.', 'Demandez ce qui est permis pour les photos, les fleurs et la danse à la sortie.']],
    ['p', 'Pas de cérémonie religieuse ? Laissez la date vide et supprimez les tâches de l’église.']]],
  ['Que vérifier avant de réserver un prestataire ?', [
    ['ul', ['Un devis écrit, avec la date, les horaires et le prix total.', 'Ce qui est compris : installation, transport, heures en plus.', 'Les conditions si vous annulez, ou s’il annule.', '<strong>Arrhes ou acompte ?</strong> Avec des arrhes, vous pouvez annuler en les perdant. Un acompte vous engage à payer la suite.', 'Un reçu pour chaque paiement, même en espèces.']],
    ['p', 'Rangez le devis et le contrat signés dans la fiche du prestataire. En cas de désaccord, vous retrouvez ce qui a été promis, et à quel prix.']]],
  ['Comment se passe une soirée congolaise ?', [
    ['ol', ['Accueil des invités, avec musique.', 'Entrée des parents, puis du cortège, souvent en danse.', 'Entrée des mariés.', 'Repas et discours des familles.', 'Ouverture du bal.', 'Changement de tenue et deuxième entrée.', 'Remise des cadeaux, gâteau, puis piste ouverte.']],
    ['p', 'Prévoyez de la marge : une entrée dansée dure souvent plus longtemps que prévu.']]],
  ['À qui confier quoi le jour J ?', [
    ['ul', ['<strong>Un coordinateur</strong> : il répond aux prestataires à votre place.', '<strong>L’animateur</strong> : il suit le déroulé et annonce les entrées.', '<strong>Une personne de confiance</strong> pour les enveloppes et les cadeaux.', '<strong>Quelqu’un pour les aînés</strong> : transport, places, repas.']]]],
];
