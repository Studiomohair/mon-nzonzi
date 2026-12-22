// Planner homme : contenu (articles courants, tâches, exemple, guide). Textes en français, traduits par les
// dictionnaires …Planner (anglais.js, allemand.js, neerlandais.js).
// Le guide et les articles sont à faire relire par un nzonzi avant l'ouverture de la vente.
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
  ['fian', 75, 'Prévenir mon père et mes oncles'], ['fian', 55, 'Choisir mon nzonzi'], ['fian', 30, 'Demander à l’autre famille ce qu’elle attend'],
  ['fian', 21, 'Décider qui m’accompagne'], ['fian', 14, 'Écrire la lettre de demande'], ['fian', 7, 'Acheter les boissons et le présent'],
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
    ['ol', ['<strong>Les fiançailles</strong> : la famille du futur marié vient se présenter et demander la main.', '<strong>La liste</strong> : la famille de la future mariée la prépare et la remet.', '<strong>La dot</strong>, ou mariage coutumier : les nzonzi parlent, la dot est présentée et acceptée.', '<strong>La mairie</strong> : en France, c’est le seul mariage reconnu par la loi.', '<strong>L’église et la fête</strong>, si vous le souhaitez.']],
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
