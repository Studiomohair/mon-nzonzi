// Planners homme et couple : code exécuté dans le navigateur (page /planner/<lien> et exemples /boutique/essai).
// Ce fichier n'est pas un module du Worker : scripts/bundle-worker.mjs l'insère tel quel dans la page (worker/planner.js).
// Textes : toujours par la fonction t, traduits par les dictionnaires …Planner (anglais.js, allemand.js, neerlandais.js).
// Enregistrement : chaque ligne part seule vers le serveur ; en cas de coupure elle reste dans ce navigateur puis repart.
(() => {
  const boot = JSON.parse(document.getElementById('plan-data').textContent);
  const DEMO = boot.demo, WORDS = boot.words, LOCALE = boot.locale, CURRENCY = boot.currency === 'gbp' ? 'GBP' : 'EUR';
  const $ = id => document.getElementById(id);
  const t = (text, vars = {}) => (WORDS[text] || text).replace('(€)', CURRENCY === 'GBP' ? '(£)' : '(€)').replace(/\{([a-z])\}/g, (whole, name) => name in vars ? vars[name] : whole);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const eur = value => new Intl.NumberFormat(LOCALE, { style: 'currency', currency: CURRENCY, currencyDisplay: 'narrowSymbol', minimumFractionDigits: Number.isInteger(value) ? 0 : 2 }).format(value);
  // Montant saisi à la main : « 1 200 », « 1.200 », « 1,200.50 », « 20 € »… Trois chiffres après un point ou une virgule = des milliers.
  const num = value => {
    let v = String(value ?? '').replace(/[^\d.,-]/g, '');
    if (/^\d{1,3}([.,]\d{3})+$/.test(v)) v = v.replace(/[.,]/g, '');
    else { const cut = Math.max(v.lastIndexOf('.'), v.lastIndexOf(',')); if (cut >= 0) v = v.slice(0, cut).replace(/[.,]/g, '') + '.' + v.slice(cut + 1); }
    return Math.min(1e6, Math.max(0, Math.round((parseFloat(v) || 0) * 100) / 100));
  };
  const sum = (rows, f) => Math.round(rows.reduce((total, x) => total + f(x), 0) * 100) / 100;
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');

  const COUPLE = boot.kind === 'couple';
  const TABS = COUPLE ? { accueil: 'Accueil', taches: 'Nos tâches', prestataires: 'Prestataires', jour: 'Jour J', cortege: 'Cortège', invites: 'Invités', budget: 'Budget', guide: 'Guide', donnees: 'Mes données' } : { accueil: 'Accueil', taches: 'Mes tâches', dot: 'La dot', delegation: 'Ma délégation', budget: 'Budget', guide: 'Guide', donnees: 'Mes données' };
  const EVENTS = COUPLE ? { mairie: 'Mairie', eglise: 'Église', soiree: 'Soirée' } : { fian: 'Fiançailles', dot: 'Dot' };
  const GROUPS = boot.groups, FIRST = Object.keys(EVENTS)[0];
  const STATES = { todo: 'À acheter', ok: 'Acheté', given: 'Remis' };
  // Article dont on donne la valeur en argent au lieu de l'acheter (x.m).
  const MONEY_STATES = { todo: 'À préparer', ok: 'Prêt', given: 'Remis' };
  const stateRows = money => Object.entries(money ? MONEY_STATES : STATES).map(([k, l]) => [k, t(l)]);
  const LISTS = { tasks: 'Tâche', dot: 'Article', team: 'Personne', bud: 'Dépense', cot: 'Cotisation', pro: 'Prestataire', run: 'Moment', inv: 'Invités' };
  const WHO = { couple: 'Les deux', lui: 'Lui', elle: 'Elle' };
  const PRO_STATES = { idee: 'À contacter', devis: 'Devis demandé', ok: 'Réservé' };
  const FILE_KINDS = { devis: 'Devis', signe: 'Devis signé', contrat: 'Contrat signé', recu: 'Facture ou reçu', autre: 'Autre document' };
  const REPLIES = { attente: 'En attente', oui: 'Confirmé', non: 'Ne vient pas' };
  const SIDES = { elle: 'Côté de la mariée', lui: 'Côté du marié', couple: 'Invités du couple' };
  const nameOf = x => x.n || t(x.j || '');

  let state = { items: boot.items, trash: boot.trash, dates: boot.dates, names: boot.names, files: boot.files || [], remind: boot.remind || { on: true, to: '' } };
  let taskFilter = 'tous', dotFilter = 'tous', proFilter = 'tous', editing = null, toastTimer;

  // ——— Enregistrement ———
  const STORE = 'mnz-planner-' + boot.id;
  let notice = '', pending = new Map(), sending = false, retry = 0, retryTimer, changes = 0, closed = false;
  const keep = () => { try { pending.size ? localStorage.setItem(STORE, JSON.stringify([...pending])) : localStorage.removeItem(STORE); } catch {} };
  const status = (text, kind = '') => { for (const n of document.querySelectorAll('[data-save]')) { if (n.textContent !== text) n.textContent = text; n.dataset.save = kind; } };
  function apply(op) {
    const index = state.items.findIndex(x => x.id === op.id);
    if (op.op === 'dates') { state.dates = op.dates; state.names = op.names; }
    else if (op.op === 'remind') state.remind = { on: op.on, to: op.to };
    else if (op.op === 'file') { const f = state.files.find(x => x.id === op.id); if (f) f.x = op.gone ? new Date().toISOString() : ''; }
    else if (op.op === 'save') { const row = { id: op.id, l: op.l, ...op.d }; if (index < 0) state.items.push(row); else state.items[index] = row; state.trash = state.trash.filter(x => x.id !== op.id); }
    else if (op.op === 'delete' && index >= 0) { state.items.splice(index, 1); state.trash.unshift({ id: op.id, l: op.l, ...op.d, at: new Date().toISOString() }); }
  }
  function commit(ops) {
    for (const op of ops) {
      apply(op);
      if (DEMO) continue;
      const key = ['dates', 'remind'].includes(op.op) ? op.op : (op.op === 'file' ? 'file-' : '') + op.id;
      // Une seule opération en attente par ligne : la dernière. Chacune porte toute la ligne, une suppression aussi
      // (la corbeille la retrouve même si la ligne n'était pas encore partie). Remettre une ligne = l'enregistrer à nouveau.
      pending.delete(key); pending.set(key, op);
    }
    changes++;
    if (!DEMO) { keep(); flush(); }
    draw();
  }
  async function flush() {
    if (DEMO || sending || closed || !pending.size) return;
    clearTimeout(retryTimer);
    sending = true; status(t('Enregistrement…'), 'wait');
    const batch = [...pending].slice(0, 60);
    let ok = false;
    try {
      const response = await fetch(boot.api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ops: batch.map(([, op]) => op) }) });
      if (response.status === 404 || response.status === 410) { gone(); return; }
      if (response.ok) {
        const { refused = [] } = await response.json();
        for (const [key, op] of batch) if (pending.get(key) === op) pending.delete(key);
        keep(); ok = true; retry = 0; changes++;
        if (refused.length) { say(t('Une ligne n’a pas pu être enregistrée. Vérifiez-la et recommencez.')); sending = false; pull(true); }
      }
    } catch {}
    sending = false;
    if (ok) { if (pending.size) flush(); else { status(t('Enregistré'), 'ok'); if (notice) { say(notice); notice = ''; } } return; }
    retry++; notice = '';
    status(t('Pas de connexion : vos changements sont gardés ici et partiront tout seuls. Laissez cette page ouverte.'), 'off');
    retryTimer = setTimeout(flush, Math.min(30000, 2000 * retry));
  }
  function gone() { sending = false; closed = true; status(t('Ce lien ne marche plus. Ouvrez le dernier lien reçu par email.'), 'off'); }
  // Changements faits par une autre personne qui a le lien : relus au retour sur la page, puis toutes les 30 secondes.
  async function pull(force = false) {
    if (DEMO || closed || document.hidden || (!force && (pending.size || sending))) return;
    const before = changes;
    try {
      const response = await fetch(boot.api, { headers: { Accept: 'application/json' } });
      if (response.status === 404 || response.status === 410) return gone();
      if (!response.ok) return;
      const data = await response.json();
      if (before !== changes || pending.size) return;
      const next = { items: data.items, trash: data.trash, dates: data.dates, names: data.names, files: data.files, remind: data.remind || state.remind };
      if (JSON.stringify(next) !== JSON.stringify(state)) { state = next; if (!$('plan-dialog').open) draw(); else redraw = true; }
    } catch {}
  }
  let redraw = false;

  // ——— Calculs ———
  const list = (name, test = () => true) => state.items.filter(x => x.l === name && test(x));
  const at = day => new Date(day + 'T12:00:00');
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const days = day => { const now = new Date(); now.setHours(12, 0, 0, 0); return Math.round((at(day) - now) / 864e5); };
  const long = day => day ? at(day).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : t('Date à fixer');
  const short = day => at(day).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
  const due = x => { const base = state.dates[x.c]; if (x.o == null || !base) return ''; const d = at(base); d.setDate(d.getDate() - x.o); return iso(d); };
  const byDue = (a, b) => (due(a) || '9').localeCompare(due(b) || '9');
  const nextEvent = () => Object.keys(EVENTS).filter(k => state.dates[k] && days(state.dates[k]) >= 0).sort((a, b) => at(state.dates[a]) - at(state.dates[b]))[0];
  const bought = x => x.s !== 'todo', spent = x => bought(x) ? x.p || x.e : x.p, left = x => bought(x) ? 0 : Math.max(0, x.e - x.p);
  // Couple : prestataires réservés ; pour un métier sans réservation, le devis le moins cher sert d'estimation.
  const trades = () => [...new Set(list('pro').map(x => x.j))];
  const booked = x => x.s === 'ok', rest = x => Math.max(0, x.e - x.p);
  const proPlanned = () => sum(trades(), j => { const r = list('pro', x => x.j === j), ok = r.filter(booked), quotes = r.filter(x => x.e); return ok.length ? sum(ok, x => x.e) : quotes.length ? Math.min(...quotes.map(x => x.e)) : 0; });
  const payments = () => list('pro', x => booked(x) && rest(x)).sort((a, b) => (a.d || '9').localeCompare(b.d || '9'));
  // Après minuit, un moment appartient encore à la soirée.
  const minutes = h => { const [a, b] = h.split(':').map(Number); return (a < 6 ? a + 24 : a) * 60 + b; };
  const moments = g => list('run', x => x.g === g).sort((a, b) => minutes(a.h) - minutes(b.h));
  const totals = () => {
    const dot = list('dot'), bud = list('bud'), cot = list('cot');
    const dotPlanned = COUPLE ? proPlanned() : sum(dot, x => x.e), dotPaid = COUPLE ? sum(list('pro'), x => x.p) : sum(dot, spent);
    return { dotPlanned, dotPaid, planned: dotPlanned + sum(bud, x => x.e), paid: dotPaid + sum(bud, x => x.p), received: sum(cot, x => x.k ? x.a : 0), promised: sum(cot, x => x.a) };
  };
  const percent = (a, b) => b ? Math.min(100, Math.round(a / b * 100)) : 0;

  // ——— Affichage ———
  const CHECK = '<i><svg viewBox="0 0 16 16" fill="none" stroke-width="2.6" aria-hidden="true"><path d="M2 8.5l4 4 8-9"/></svg></i>';
  const tick = (x, on, label) => `<button type="button" class="pl-tick" data-tick="${x.id}" aria-pressed="${Boolean(on)}" aria-label="${esc(nameOf(x) + ' : ' + label)}">${CHECK}</button>`;
  const edit = (x, top = '') => `<button type="button" class="pl-edit" data-edit="${x.id}" aria-label="${esc(t('Modifier') + ' ' + nameOf(x))}">${top}<small>${t('Modifier')}</small></button>`;
  const bar = (a, b) => `<div class="pl-bar" aria-hidden="true"><i style="width:${percent(a, b)}%"></i></div>`;
  const figures = rows => `<div class="pl-figs">${rows.map(([value, label]) => `<div><b>${value}</b><span>${label}</span></div>`).join('')}</div>`;
  const chips = (name, current, rows) => `<div class="pl-row">${rows.map(([value, label]) => `<button type="button" class="pl-chip" data-${name}="${value}" aria-pressed="${current === value}">${label}</button>`).join('')}</div>`;
  const heading = (title, text, buttons = '') => `<div class="pl-top"><div><h2>${title}</h2><p>${text}</p></div>${buttons ? `<div class="pl-row">${buttons}</div>` : ''}</div>`;
  const guests = test => sum(list('inv', test), x => x.nb);
  const button = (attr, label, secondary) => `<button type="button" class="btn${secondary ? ' secondary' : ''}" ${attr}>${label}</button>`;
  const none = text => `<p class="pl-none">${text}</p>`;
  const card = (title, rows, line, side = '', more = '') => `<div class="pl-card"><div class="pl-hd"><h3>${title}</h3>${side ? `<span>${side}</span>` : ''}</div>${rows.length ? `<ul class="pl-list">${rows.map(line).join('')}</ul>` : none(t('Rien ici pour le moment.'))}${more}</div>`;
  const seeAll = tab => `<a class="link" href="#${tab}">${t('Tout voir')}</a>`;
  const taskLine = x => {
    const day = due(x), late = day && !x.k && days(day) < 0;
    return `<li class="${x.k ? 'done' : ''}">${tick(x, x.k, t('fait'))}<div><b>${esc(x.n)}</b><small>${[t(EVENTS[x.c]), COUPLE && t(WHO[x.w]), day && !x.k && t('avant le {x}', { x: short(day) })].filter(Boolean).join(' · ')}</small>${late ? `<span class="pl-tag strong">${t('En retard')}</span>` : ''}</div>${edit(x)}</li>`;
  };
  const dotLine = x => `<li class="${bought(x) ? 'done' : ''}">${tick(x, bought(x), x.m ? t('prêt') : t('acheté'))}<div><b>${esc(x.n)}</b><small>${[x.q && esc(x.q), x.z && t('taille {x}', { x: esc(x.z) }), x.w && t('par {x}', { x: esc(x.w) })].filter(Boolean).join(' · ')}</small>${x.m ? `<span class="pl-tag money">${t('En argent')}</span> ` : ''}${x.x ? `<span class="pl-tag strong">${t('À discuter avec le nzonzi')}</span>` : ''}${x.s === 'given' ? `<span class="pl-tag">${t('Remis')}</span>` : ''}</div>${edit(x, eur(bought(x) ? x.p || x.e : x.e))}</li>`;

  const teamLine = x => `<li>${tick(x, x.k, t('confirmé'))}<div><b>${esc(x.n)}</b><small>${[x.f && esc(x.f), x.k ? t('confirmé') : t('à confirmer')].filter(Boolean).join(' · ')}</small></div>${edit(x)}</li>`;
  const docs = id => state.files.filter(f => f.i === id && !f.x);
  const size = bytes => new Intl.NumberFormat(LOCALE, bytes < 1e6 ? { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 0 } : { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(Math.max(1, bytes / (bytes < 1e6 ? 1e3 : 1e6)));
  const phone = x => /^[+\d][\d ().-]{5,}$/.test(x.t || '') ? `<a href="tel:${x.t.replace(/[^+\d]/g, '')}">${esc(x.t)}</a>` : '';
  const email = x => /^[^\s@<>"'?&]+@[^\s@<>"'?&]+\.[^\s@<>"'?&]+$/.test(x.m || '') ? `<a href="mailto:${esc(x.m)}">${esc(x.m)}</a>` : '';
  const tag = (text, kind = '') => `<span class="pl-tag ${kind}">${text}</span>`;
  const proLine = x => `<li class="wide"><div><b>${esc(nameOf(x))}</b><small>${[x.h && t('arrive à {x}', { x: x.h }), booked(x) && t('{x} payés sur {y}', { x: eur(x.p), y: eur(x.e) }), booked(x) && rest(x) && (x.d ? t('{x} à régler avant le {y}', { x: eur(rest(x)), y: short(x.d) }) : t('{x} à régler', { x: eur(rest(x)) }))].filter(Boolean).join(' · ')}</small>${tag(booked(x) && x.e && !rest(x) ? t('Soldé') : t(PRO_STATES[x.s]), booked(x) ? 'money' : '')} ${booked(x) ? tag(x.g ? t('Contrat signé') : t('Contrat à signer'), x.g ? '' : 'strong') : ''}<div class="pl-links">${phone(x)}<button type="button" data-sheet="${x.id}">${docs(x.id).length ? t('Fiche et documents ({n})', { n: docs(x.id).length }) : t('Fiche et documents')}</button></div></div>${edit(x, x.e ? eur(x.e) : '')}</li>`;
  const payLine = x => `<li class="wide"><div><b>${esc(nameOf(x))}</b><small>${[x.n && t(x.j), x.d ? t('avant le {x}', { x: long(x.d) }) : t('date à noter')].filter(Boolean).join(' · ')}</small>${x.d && days(x.d) < 0 ? tag(t('En retard'), 'strong') : ''}</div>${edit(x, eur(rest(x)))}</li>`;
  const eventSteps = () => { const next = nextEvent(); return `<div class="pl-steps${COUPLE ? ' three' : ''}">${Object.keys(EVENTS).map(k => `<button type="button" class="${next && state.dates[k] === state.dates[next] ? 'next' : ''}" data-dates><b>${t(EVENTS[k])}</b><span>${long(state.dates[k])}</span></button>`).join('')}</div>`; };
  const copyButton = button('data-copy aria-describedby="pl-copy-note"', t('Copier pour WhatsApp') + ' *', true);
  const copyNote = text => `<p class="pl-note" id="pl-copy-note">* ${text.replace(' :', '\u00a0:')}</p>`;

  const VIEWS = COUPLE ? {
    accueil() {
      const tasks = list('tasks'), done = tasks.filter(x => x.k).length, a = totals(), kinds = trades(), ok = kinds.filter(j => list('pro', x => x.j === j && booked(x)).length).length, dated = Object.values(state.dates).some(Boolean);
      const steps = [[dated, t('Notez vos dates'), t('Les tâches se placent toutes seules avant chaque cérémonie.'), button('data-dates', dated ? t('Modifier') : t('Choisir nos dates'), dated)], [kinds.length, t('Listez vos prestataires'), t('Partez des métiers les plus courants, puis ajoutez vos devis.'), button('data-model="pro"', t('Choisir les métiers'), kinds.length)], [list('run').length, t('Préparez le jour J'), t('Partez d’un déroulé type, puis changez les heures.'), button('data-model="run"', t('Voir le déroulé type'), list('run').length)]];
      const start = steps.every(([on]) => on) ? '' : `<div class="pl-card pl-start"><h2>${t('Pour bien commencer')}</h2><ol>${steps.map(([on, title, text, b]) => `<li class="${on ? 'ok' : ''}"><div><b>${title}</b><p>${text}</p></div>${b}</li>`).join('')}</ol></div>`;
      return start + eventSteps() + `<div class="pl-card pl-gap"><div class="pl-hd"><h2>${t('Où on en est')}</h2><span>${t('{x} tâches faites sur {y}', { x: done, y: tasks.length })}</span></div>${bar(done, tasks.length)}${figures([[ok + ' / ' + kinds.length, t('prestataires réservés')], [guests(x => x.r !== 'non'), t('invités')], [eur(a.planned), t('budget prévu')]])}</div>
      <div class="pl-two">${card(t('À faire bientôt'), tasks.filter(x => !x.k).sort(byDue).slice(0, 4), taskLine, seeAll('taches'))}${card(t('Prochains paiements'), payments().slice(0, 4), payLine, seeAll('prestataires'))}</div>`;
    },
    prestataires() {
      const all = list('pro'), ok = all.filter(booked);
      const filters = { tous: [t('Tous'), () => true], ok: [t('Réservés'), booked], devis: [t('Devis'), x => x.s === 'devis'], idee: [t('À contacter'), x => x.s === 'idee'], docs: [t('Avec documents'), x => docs(x.id).length] };
      const shown = all.filter(filters[proFilter][1]);
      return heading(t('Les prestataires'), t('Une fiche par prestataire : ses coordonnées, le devis, le contrat signé et les paiements, au même endroit. Notez plusieurs devis pour un même métier afin de comparer.'), button('data-add="pro"', t('Ajouter un prestataire')) + button('data-model="pro"', t('Métiers courants'), true))
        + (all.length ? `<div class="pl-card">${figures([[eur(sum(ok, x => x.e)), t('réservés')], [eur(sum(all, x => x.p)), t('déjà payés')], [eur(sum(ok, rest)), t('encore à payer')]])}</div>` + chips('pro-filter', proFilter, Object.entries(filters).map(([k, [label, test]]) => [k, `${label} (${all.filter(test).length})`]))
          + `<div class="pl-two">${proFilter === 'tous' && payments().length ? card(t('Paiements à venir'), payments(), payLine) : ''}${boot.trades.map(j => { const r = shown.filter(x => x.j === j); return r.length ? card(t(j), r, proLine, r.length > 1 ? t('{x} à comparer', { x: r.length }) : '') : ''; }).join('')}</div>${shown.length ? '' : none(t('Aucun prestataire ici.'))}`
          : `<div class="pl-card"><h3>${t('Pas encore de prestataire')}</h3><p class="pl-space">${t('Partez des métiers les plus courants, puis ajoutez vos devis.')}</p>${button('data-model="pro"', t('Choisir les métiers'))}</div>`);
    },
    jour() {
      const any = list('run').length;
      return heading(t('Le déroulé du jour J'), t('De la coiffure à la fin de la soirée. Laissez de la marge entre deux moments.'), button('data-add="run"', t('Ajouter un moment')) + button('data-model="run"', t('Déroulé type'), true) + (any ? copyButton : ''))
        + (any ? copyNote(t('Copie le déroulé en texte, à envoyer à l’animateur, au DJ et au coordinateur : les heures, les moments et qui s’en occupe.'))
          + `<div class="pl-two">${Object.entries(boot.moments).map(([g, label]) => { const r = moments(g); return r.length ? card(t(label), r, x => `<li class="run"><time>${x.h}</time><div><b>${esc(x.n)}</b>${x.w ? `<small>${esc(x.w)}</small>` : ''}</div>${edit(x)}</li>`) : ''; }).join('')}</div>`
          : `<div class="pl-card"><h3>${t('Le déroulé est vide')}</h3><p class="pl-space">${t('Partez d’un déroulé type, puis changez les heures.')}</p>${button('data-model="run"', t('Voir le déroulé type'))}</div>`);
    },
    cortege() {
      const rows = list('team');
      return heading(t('Le cortège et les rôles'), t('Témoins, demoiselles et garçons d’honneur, et les personnes de confiance du jour J.'), button('data-add="team"', t('Ajouter une personne')))
        + card(t('Qui fait quoi le jour J'), rows, teamLine, t('{x} confirmés sur {y}', { x: rows.filter(x => x.k).length, y: rows.length }));
    },
    invites() {
      return heading(t('Les invités'), t('Comptez par famille : c’est souvent un aîné qui confirme pour tout le monde.'), button('data-add="inv"', t('Ajouter un groupe')))
        + `<div class="pl-card">${figures([[guests(x => x.r !== 'non'), t('personnes')], [guests(x => x.r === 'oui'), t('confirmées')], [guests(x => x.r === 'attente'), t('en attente')]])}</div>
        <div class="pl-two">${Object.entries(SIDES).map(([s, label]) => card(t(label), list('inv', x => x.s === s), x => `<li class="${x.r === 'non' ? 'done' : ''}">${tick(x, x.r === 'oui', t('confirmé'))}<div><b>${esc(x.n)}</b><small>${[t(REPLIES[x.r]), x.tb && t('tables {x}', { x: esc(x.tb) })].filter(Boolean).join(' · ')}</small></div>${edit(x, x.nb)}</li>`, t('{x} personnes', { x: guests(x => x.s === s && x.r !== 'non') }))).join('')}</div>`;
    },
  } : {
    accueil() {
      const dot = list('dot'), done = dot.filter(bought).length, a = totals();
      const start = state.dates.dot && dot.length ? '' : `<div class="pl-card pl-start"><h2>${t('Pour bien commencer')}</h2><ol><li class="${state.dates.dot ? 'ok' : ''}"><div><b>${t('Notez vos dates')}</b><p>${t('Les tâches se placent toutes seules avant chaque cérémonie.')}</p></div>${button('data-dates', state.dates.dot ? t('Modifier') : t('Choisir mes dates'), state.dates.dot)}</li><li class="${dot.length ? 'ok' : ''}"><div><b>${t('Remplissez la liste de la dot')}</b><p>${t('Partez des articles les plus courants, puis gardez seulement ceux de votre liste.')}</p></div>${button('data-model="dot"', t('Choisir les articles'), dot.length)}</li></ol></div>`;
      return start + eventSteps() + `
      <div class="pl-card pl-gap"><div class="pl-hd"><h2>${t('La dot')}</h2><span>${t('{x} articles prêts sur {y}', { x: done, y: dot.length })}</span></div>${bar(done, dot.length)}${figures([[eur(a.dotPlanned), t('prévus')], [eur(a.dotPaid), t('dépensés')], [dot.filter(x => x.x).length, t('à discuter')]])}</div>
      <div class="pl-two">${card(t('À faire bientôt'), list('tasks', x => !x.k).sort(byDue).slice(0, 4), taskLine, seeAll('taches'))}${card(t('À acheter'), dot.filter(x => !bought(x) && !x.m).slice(0, 4), dotLine, seeAll('dot'))}</div>`;
    },
    dot() {
      const all = list('dot'), done = all.filter(bought).length, a = totals(), cash = all.filter(x => x.m);
      const filters = { tous: [t('Tout'), () => true], todo: [t('À acheter'), x => !bought(x) && !x.m], money: [t('À donner en argent'), x => x.m], ok: [t('Prêt'), bought], x: [t('À discuter'), x => x.x] };
      const shown = all.filter(filters[dotFilter][1]);
      return heading(t('La liste de la dot'), t('Gardez les articles demandés par la famille, puis suivez chaque achat : qui s’en charge, la taille et le prix.'), button('data-add="dot"', t('Ajouter un article')) + button('data-model="dot"', t('Articles courants'), true) + (all.length ? copyButton : ''))
        + (all.length ? copyNote(t('Copie votre liste en texte, à coller dans WhatsApp : ce qui est prêt, ce qui reste à faire, les tailles et qui s’en charge. Les prix ne sont pas copiés.')) : '')
        + (all.length ? `<div class="pl-card pl-gap">${bar(done, all.length)}${figures([[done + ' / ' + all.length, t('prêts')], [eur(a.dotPaid), t('dépensés')], [eur(sum(all, left)), t('encore à prévoir')]])}${cash.length ? `<p class="pl-cash">${t('À donner en argent : {x}, dont {y} déjà prêts.', { x: eur(sum(cash, x => bought(x) ? x.p || x.e : x.e)), y: eur(sum(cash, spent)) })}</p>` : ''}</div>`
          + chips('dot-filter', dotFilter, Object.entries(filters).map(([k, [label, test]]) => [k, `${label} (${all.filter(test).length})`]))
          + `<div class="pl-two">${Object.entries(GROUPS).map(([g, label]) => { const r = shown.filter(x => x.g === g); return r.length ? card(t(label), r, dotLine, t('{x} prévus', { x: eur(sum(r, x => x.e)) })) : ''; }).join('')}</div>${shown.length ? '' : none(t('Aucun article ici.'))}`
          : `<div class="pl-card"><h3>${t('La liste est vide')}</h3><p class="pl-space">${t('Partez des articles les plus courants, puis gardez seulement ceux de votre liste.')}</p>${button('data-model="dot"', t('Choisir les articles'))}</div>`);
    },
    delegation() {
      const rows = list('team');
      return heading(t('Ma délégation'), t('Ceux qui viennent avec vous, et ce que chacun fait le jour venu.'), button('data-add="team"', t('Ajouter une personne')))
        + `<div class="pl-two">${card(t('Qui vient'), rows, teamLine, t('{x} confirmés sur {y}', { x: rows.filter(x => x.k).length, y: rows.length }))}<div class="pl-card"><h3>${t('Pas encore de nzonzi ?')}</h3><p class="pl-space">${t('Trouvez un porte-parole vérifié sur Mon Nzonzi et envoyez-lui votre demande gratuitement.')}</p><a class="btn secondary" href="/#nzonzi">${t('Voir les nzonzi')}</a></div></div>`;
    },
  };
  Object.assign(VIEWS, {
    taches() {
      const rows = list('tasks', x => taskFilter === 'tous' || x.c === taskFilter), done = rows.filter(x => x.k), groups = new Map();
      for (const x of rows.filter(x => !x.k).sort(byDue)) {
        const day = due(x), name = !day ? t('Sans date') : days(day) < 0 ? t('En retard') : at(day).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' });
        groups.set(name, [...(groups.get(name) || []), x]);
      }
      return heading(COUPLE ? t('Nos tâches') : t('Mes tâches'), COUPLE ? t('Mairie, église et soirée, mois par mois. Si une date change, les échéances suivent.') : t('Tout ce que vous avez à préparer avec votre famille, des fiançailles à la dot. Si une date change, les échéances suivent.'), button('data-add="tasks"', t('Ajouter une tâche')) + button('data-dates', COUPLE ? t('Nos dates') : t('Mes dates'), true))
        + chips('task-filter', taskFilter, [['tous', t('Tout')], ...Object.entries(EVENTS).map(([k, l]) => [k, t(l)])])
        + `<div class="pl-two">${[...groups].map(([name, r]) => card(name[0].toUpperCase() + name.slice(1), r, taskLine)).join('')}${done.length ? card(t('Déjà fait'), done, taskLine, done.length) : ''}</div>${rows.length ? '' : none(t('Aucune tâche ici.'))}`;
    },
    budget() {
      const a = totals(), rows = list('bud'), most = Math.max(a.dotPlanned, ...rows.map(x => x.e), 1);
      const line = (name, planned, paid, action) => `<li class="wide"><div><b>${esc(name)}</b><small>${t('{x} payés sur {y}', { x: eur(paid), y: eur(planned) })}</small><div class="pl-bar" style="width:${Math.max(6, planned / most * 100)}%"><i class="${paid > planned ? 'over' : ''}" style="width:${percent(paid, planned)}%"></i></div></div>${action}</li>`;
      return heading(t('Le budget'), COUPLE ? t('Les prestataires se mettent à jour tout seuls. Sans réservation, c’est le devis le moins cher qui compte.') : t('La dot se met à jour toute seule depuis votre liste.'), button('data-add="bud"', t('Ajouter une dépense')))
        + `<div class="pl-card">${figures([[eur(a.planned), t('budget prévu')], [eur(a.paid), t('déjà payés')], [eur(Math.max(0, a.planned - a.promised)), t('restent après cotisations')]])}</div>
        <div class="pl-two"><div class="pl-card"><h3>${t('Dépenses')}</h3><ul class="pl-list">${line(COUPLE ? t('Les prestataires') : t('La dot'), a.dotPlanned, a.dotPaid, `<a class="link" href="#${COUPLE ? 'prestataires' : 'dot'}">${t('Voir')}</a>`)}${rows.map(x => line(x.n, x.e, x.p, edit(x))).join('')}</ul></div>
        ${card(t('Cotisations de la famille'), list('cot'), x => `<li>${tick(x, x.k, t('reçu'))}<div><b>${esc(x.n)}</b><small>${x.k ? t('Reçu') : t('Promis')}</small></div>${edit(x, eur(x.a))}</li>`, t('{x} reçus', { x: eur(a.received) }), `<p class="pl-space">${button('data-add="cot"', t('Ajouter une cotisation'), true)}</p>`)}</div>`;
    },
    donnees() {
      if (DEMO) return heading(t('Mes données'), t('Dans la version complète, chaque changement est enregistré tout seul. Vous retrouvez ici la corbeille, votre copie à télécharger et votre lien personnel.'));
      return heading(t('Mes données'), t('Tout est enregistré au fur et à mesure. Une ligne supprimée reste 30 jours dans la corbeille.'))
        + `<div class="pl-two"><div class="pl-card"><h3>${t('Garder une copie')}</h3><p class="pl-space">${t('Un fichier avec tout ce que vous avez noté. Il s’ouvre dans Excel ou Google Sheets.')}</p><div class="pl-row"><a class="btn" href="${boot.copy}" download>${t('Télécharger ma copie')}</a>${button('data-print', t('Imprimer la page ouverte'), true)}</div>${state.files.some(f => !f.x) ? `<p class="pl-space">${t('Vos devis et contrats se téléchargent à part, rangés par prestataire.')}</p>${button('data-zip=""', t('Télécharger tous les documents'), true)}` : ''}</div>
        ${card(t('Corbeille'), [...state.trash, ...state.files.filter(f => f.x && state.items.some(x => x.id === f.i)).map(f => ({ ...f, file: true, at: f.x }))], x => x.file ? `<li class="wide"><div><b>${esc(x.n)}</b><small>${t(FILE_KINDS[x.k])} · ${t('supprimé le {x}', { x: short(x.at.slice(0, 10)) })}</small></div><button type="button" class="pl-edit" data-file-back="${x.id}"><small>${t('Remettre')}</small></button></li>` : `<li class="wide"><div><b>${esc(nameOf(x))}</b><small>${t(LISTS[x.l])} · ${t('supprimé le {x}', { x: short(x.at.slice(0, 10)) })}</small></div><button type="button" class="pl-edit" data-restore="${x.id}"><small>${t('Remettre')}</small></button></li>`)}
        <div class="pl-card"><h3>${t('Rappels par email')}</h3><p class="pl-space">${state.remind.on ? (COUPLE ? t('Activés. Nous vous écrivons avant chaque cérémonie, avant chaque paiement, et une fois par semaine s’il y a des tâches à faire.') : t('Activés. Nous vous écrivons avant chaque cérémonie, et une fois par semaine s’il y a des tâches à faire.')) : t('Arrêtés. Vous ne recevez aucun rappel.')}${state.remind.on && state.remind.to ? '<br>' + t('Envoyés aussi à {x}', { x: esc(state.remind.to) }) : ''}</p>${button('data-remind', t('Régler les rappels'), true)}</div>
        <div class="pl-card"><h3>${t('Votre lien personnel')}</h3><p class="pl-space">${t('Toute personne qui a ce lien peut lire et modifier votre planner. S’il est tombé entre de mauvaises mains, changez-le : l’ancien ne marchera plus et le nouveau arrivera sur l’email de l’achat.')}</p>${button('data-rotate', t('Changer mon lien'), true)}</div>
        <div class="pl-card"><h3>${t('Combien de temps')}</h3><p class="pl-space">${t('Votre planner est gardé au moins un an après vos cérémonies. Avant de le supprimer, nous vous prévenons par email. Vous pouvez aussi tout effacer maintenant.')}</p>${button('data-destroy', t('Supprimer mon planner'), true)}</div></div>`;
    },
  });
  function draw() {
    const hash = location.hash.slice(1), tab = TABS[hash] ? hash : 'accueil', next = nextEvent();
    const held = document.activeElement?.closest?.('#plan-view') && document.activeElement;
    const mark = held && ['data-tick', 'data-edit', 'data-task-filter', 'data-dot-filter', 'data-pro-filter', 'data-sheet'].map(n => held.hasAttribute(n) && `[${n}="${held.getAttribute(n)}"]`).find(Boolean);
    const sameDay = Object.keys(EVENTS).filter(k => state.dates[k] === state.dates[next]).map(k => t(EVENTS[k])).join(', ');
    $('plan-title').textContent = COUPLE ? state.names || t('Notre mariage') : t('Ma dot');
    $('plan-next').textContent = next ? sameDay + ' · ' + long(state.dates[next]) : t('Choisissez vos dates');
    $('plan-count').textContent = next ? (days(state.dates[next]) ? t('J-{n}', { n: days(state.dates[next]) }) : t('Jour J')) : '';
    const tabs = $('plan-tabs');
    tabs.innerHTML = Object.entries(TABS).map(([k, label]) => `<a href="#${k}"${k === tab ? ' aria-current="page"' : ''}>${t(label)}</a>`).join('');
    const current = tabs.querySelector('[aria-current]');
    tabs.scrollLeft = current.offsetLeft - tabs.offsetLeft - 60;
    $('plan-view').hidden = tab === 'guide'; $('plan-guide').hidden = tab !== 'guide';
    $('plan-view').innerHTML = VIEWS[tab] ? VIEWS[tab]() : '';
    if (mark) $('plan-view').querySelector(mark)?.focus();
  }
  function say(text, undo) {
    const box = $('plan-toast');
    box.innerHTML = `<span>${esc(text)}</span>${undo ? `<button type="button">${t('Annuler')}</button>` : ''}`;
    if (undo) box.querySelector('button').onclick = () => { box.hidden = true; undo(); };
    box.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { box.hidden = true; }, undo ? 9000 : 3500);
  }

  // « Enregistré » n'est annoncé qu'une fois la ligne arrivée sur le serveur.
  const confirm = text => { if (pending.size) notice = text; else say(text); };

  // ——— Fenêtres ———
  const options = (rows, value) => rows.map(([k, label]) => `<option value="${esc(k)}"${k === value ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const input = (name, label, value, attrs = 'maxlength="80"') => `<label class="field" for="pf-${name}"><span>${label}</span><input id="pf-${name}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
  const select = (name, label, rows, value) => `<label class="field" for="pf-${name}"><span>${label}</span><select id="pf-${name}" name="${name}">${options(rows, value)}</select></label>`;
  const check = (name, label, on, attrs = '') => `<label class="check" for="pf-${name}"><input type="checkbox" id="pf-${name}" name="${name}"${on ? ' checked' : ''} ${attrs}><span>${label}</span></label>`;
  const pair = (...parts) => `<div class="pl-pair">${parts.join('')}</div>`;
  const TITLE = 'maxlength="160" required', MONEY = 'inputmode="decimal" maxlength="12"';
  const pairs = map => Object.entries(map).map(([k, l]) => [k, t(l)]);
  const FORMS = {
    pro: { titles: ['Ajouter un prestataire', 'Modifier le prestataire'], blank: { n: '', j: 'Salle', t: '', m: '', ct: '', ad: '', no: '', e: 0, p: 0, s: 'idee', d: '', h: '', g: false }, html: x => pair(select('j', t('Métier'), boot.trades.map(j => [j, t(j)]), x.j), select('s', t('Où en est-on'), pairs(PRO_STATES), x.s)) + input('n', t('Nom'), x.n, 'maxlength="160"') + pair(input('t', t('Téléphone'), x.t, 'type="tel" maxlength="30"'), input('m', t('Email'), x.m, 'type="email" maxlength="200"')) + pair(input('ct', t('Personne à contacter'), x.ct, 'maxlength="120"'), input('ad', t('Adresse'), x.ad, 'maxlength="200"')) + pair(input('e', t('Prix total (€)'), x.e || '', MONEY), input('p', t('Déjà payé (€)'), x.p || '', MONEY)) + pair(input('d', t('Solde à payer avant le'), x.d, 'type="date"'), input('h', t('Heure d’arrivée'), x.h, 'type="time"')) + `<label class="field" for="pf-no"><span>${t('Notes')}</span><textarea id="pf-no" name="no" maxlength="2000">${esc(x.no)}</textarea></label>` + check('g', t('Contrat signé'), x.g) },
    run: { titles: ['Ajouter un moment', 'Modifier le moment'], blank: { n: '', h: '', g: 'soiree', w: '' }, html: x => input('n', t('Moment'), x.n, TITLE) + pair(input('h', t('Heure'), x.h, 'type="time" required'), select('g', t('Partie'), pairs(boot.moments), x.g)) + input('w', t('Qui s’en occupe'), x.w) },
    inv: { titles: ['Ajouter un groupe', 'Modifier le groupe'], blank: { n: '', s: 'couple', nb: 1, r: 'attente', tb: '' }, html: x => input('n', t('Nom du groupe ou de la famille'), x.n, TITLE) + pair(select('s', t('Côté'), pairs(SIDES), x.s), input('nb', t('Personnes'), x.nb, 'type="number" min="0" max="5000" step="1" required')) + pair(select('r', t('Réponse'), pairs(REPLIES), x.r), input('tb', t('Tables'), x.tb, 'maxlength="60"')) },
    tasks: { titles: ['Ajouter une tâche', 'Modifier la tâche'], blank: { n: '', c: FIRST, o: null, k: false, ...(COUPLE ? { w: 'couple' } : {}) }, html: x => input('n', t('Tâche'), x.n, TITLE) + pair(select('c', t('Étape'), Object.entries(EVENTS).map(([k, l]) => [k, t(l)]), x.c), input('day', t('À faire avant le'), due(x), 'type="date"')) + (COUPLE ? select('w', t('Pour qui'), pairs(WHO), x.w) : '') },
    dot: { titles: ['Ajouter un article', 'Modifier l’article'], blank: { n: '', g: 'pp', q: '1', z: '', w: '', e: 0, p: 0, s: 'todo', x: false, m: false }, html: x => input('n', t('Article'), x.n, TITLE) + pair(select('g', t('Partie'), Object.entries(GROUPS).map(([k, l]) => [k, t(l)]), x.g), input('q', t('Quantité'), x.q, 'maxlength="60"')) + pair(input('z', t('Taille, pointure'), x.z, 'maxlength="60"'), input('w', t('Qui s’en charge'), x.w)) + pair(input('e', t('Prix prévu (€)'), x.e || '', MONEY), input('p', t('Prix payé (€)'), x.p || '', MONEY)) + select('s', t('Où en est-on'), stateRows(x.m), x.s) + check('m', t('Donner la valeur en argent, sans acheter'), x.m) + check('x', t('À discuter avec le nzonzi'), x.x) },
    team: { titles: ['Ajouter une personne', 'Modifier la personne'], blank: { n: '', f: '', k: false }, html: x => input('n', t('Nom'), x.n, TITLE) + input('f', t('Son rôle'), x.f, 'maxlength="120"') },
    bud: { titles: ['Ajouter une dépense', 'Modifier la dépense'], blank: { n: '', e: 0, p: 0 }, html: x => input('n', t('Dépense'), x.n, TITLE) + pair(input('e', t('Prévu (€)'), x.e || '', MONEY), input('p', t('Déjà payé (€)'), x.p || '', MONEY)) },
    cot: { titles: ['Ajouter une cotisation', 'Modifier la cotisation'], blank: { n: '', a: 0, k: false }, html: x => input('n', t('De la part de'), x.n, TITLE) + input('a', t('Montant (€)'), x.a || '', MONEY) },
  };
  const actions = (label, remove) => `<div class="pl-row"><button class="btn" type="submit">${label}</button>${button('data-close', t('Annuler'), true)}${remove ? button('data-delete', t('Supprimer'), true) : ''}</div>`;
  function show(html) { $('plan-form').innerHTML = html; if (!$('plan-dialog').open) $('plan-dialog').showModal(); $('plan-dialog').scrollTop = 0; }
  const title = text => `<h2 id="plan-dialog-title">${text}</h2>`;
  function openItem(l, id) {
    const x = id ? state.items.find(i => i.id === id) : FORMS[l].blank;
    if (!x) return;
    editing = { type: 'item', l, id };
    show(title(t(FORMS[l].titles[id ? 1 : 0])) + FORMS[l].html(x) + actions(t('Enregistrer'), id));
  }
  // Fiche d'un prestataire : coordonnées, paiements et documents au même endroit.
  function openSheet(id, note = '') {
    const x = state.items.find(i => i.id === id);
    if (!x) return;
    const top = editing?.type === 'sheet' && editing.id === id ? $('plan-dialog').scrollTop : 0;
    editing = { type: 'sheet', id };
    const own = docs(id), facts = [[t('Personne à contacter'), esc(x.ct)], [t('Téléphone'), phone(x) || esc(x.t)], [t('Email'), email(x) || esc(x.m)], [t('Adresse'), esc(x.ad)], [t('Prix'), x.e ? t('{x} payés sur {y}', { x: eur(x.p), y: eur(x.e) }) : ''], [t('Solde à payer avant le'), booked(x) && rest(x) && x.d ? long(x.d) : ''], [t('Notes'), esc(x.no)]].filter(([, value]) => value);
    show(title(esc(nameOf(x))) + `<p>${x.n ? tag(t(x.j)) + ' ' : ''}${tag(t(PRO_STATES[x.s]), booked(x) ? 'money' : '')} ${x.g ? tag(t('Contrat signé')) : ''}</p>`
      + (facts.length ? `<dl>${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>` : `<p>${t('Ajoutez son téléphone et son email avec « Modifier ».')}</p>`)
      + `<h3>${t('Documents')}</h3>` + (own.length ? `<ul class="pl-docs">${own.map(f => { const href = f.url || (DEMO ? '' : boot.docs + '/' + f.id), label = t(FILE_KINDS[f.k]); return `<li><div>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${label}</a>` : `<button type="button" class="open" data-fake>${label}</button>`}<small>${esc(f.n)} · ${size(f.s)} · ${t('ajouté le {x}', { x: long(f.at.slice(0, 10)) })}</small></div><button type="button" class="pl-edit" data-file-gone="${f.id}" aria-label="${esc(t('Retirer') + ' ' + f.n)}"><small>${t('Retirer')}</small></button></li>`; }).join('')}</ul>` : none(t('Aucun document pour le moment.'))) + `<p class="pl-error" role="alert">${esc(note)}</p>`
      + (DEMO || boot.docs ? `<div class="pl-add">${select('kind', t('Type de document'), pairs(FILE_KINDS), booked(x) ? 'contrat' : 'devis')}<label class="btn"><span>${t('Ajouter un PDF ou une photo')}</span><input type="file" id="pf-file" multiple accept="application/pdf,image/jpeg,image/png,image/webp"></label><small>${t('10 Mo au plus par document. Le fichier est gardé tel quel, avec sa date d’ajout.')}</small></div>` : '')
      + `<div class="pl-row">${button(`data-edit="${id}"`, t('Modifier'))}${own.length && !DEMO ? button(`data-zip="${id}"`, t('Télécharger le dossier'), true) : ''}${button('data-close', t('Fermer'), true)}</div>`);
    $('plan-dialog').scrollTop = top;
    if (note) $('plan-form').querySelector('.pl-error').scrollIntoView({ block: 'center' });
  }
  // Envoi des documents choisis, l'un après l'autre. Rien n'est gardé hors connexion : le message dit quoi refaire.
  let uploading = false;
  async function addFiles(id, kind, chosen) {
    if (uploading || !chosen.length) return;
    const label = $('pf-file').closest('.btn'), error = $('plan-form').querySelector('.pl-error');
    uploading = true; label.setAttribute('aria-disabled', 'true'); error.textContent = '';
    let note = '', added = 0;
    for (const [index, file] of chosen.entries()) {
      label.firstChild.textContent = chosen.length > 1 ? t('Envoi {x} sur {y}…', { x: index + 1, y: chosen.length }) : t('Envoi en cours…');
      try {
        if (file.size > 10 * 1024 * 1024) throw new Error(t('Ce document dépasse 10 Mo.'));
        if (DEMO) state.files.push({ id: newId(), i: id, k: kind, n: file.name, s: file.size, at: iso(new Date()), x: '', url: URL.createObjectURL(file) });
        else {
          // Le prestataire doit être sur le serveur avant ses documents.
          for (let tries = 0; pending.has(id) && tries < 20; tries++) { flush(); await new Promise(done => setTimeout(done, 250)); }
          const response = await fetch(boot.docs + '?' + new URLSearchParams({ ligne: id, type: kind, nom: file.name }), { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error);
          if (!state.files.some(f => f.id === data.file.id)) state.files.push(data.file);
        }
        added++; changes++;
      } catch (e) { note = file.name + ' : ' + (e instanceof TypeError || e instanceof SyntaxError || !e.message ? t('Le document n’est pas parti. Vérifiez votre connexion et recommencez.') : e.message); }
    }
    uploading = false;
    const x = state.items.find(i => i.id === id);
    if (added && x && !x.g && ['signe', 'contrat'].includes(kind)) commit([{ op: 'save', id, l: 'pro', d: { ...without(x), g: true } }]); else draw();
    if (editing?.type === 'sheet' && editing.id === id) openSheet(id, note);
    else if (note) say(note);
    else if (added) say(t('Document ajouté'));
  }
  // Archive .zip faite dans le navigateur, sans compression : un dossier par prestataire.
  const CRC = Uint32Array.from({ length: 256 }, (_, c) => { for (let k = 0; k < 8; k++) c = c >>> 1 ^ (c & 1 ? 0xEDB88320 : 0); return c; });
  const crc = bytes => { let c = -1; for (let i = 0; i < bytes.length; i++) c = c >>> 8 ^ CRC[(c ^ bytes[i]) & 255]; return ~c >>> 0; };
  async function zip(files) {
    const parts = [], index = [], names = new Set(), clean = s => s.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80);
    let offset = 0, indexSize = 0;
    for (const f of files) {
      const response = await fetch(boot.docs + '/' + f.id);
      if (!response.ok) throw new Error();
      const bytes = new Uint8Array(await response.arrayBuffer()), owner = state.items.find(x => x.id === f.i), when = at(f.at.slice(0, 10));
      const base = clean([t(owner.j), owner.n].filter(Boolean).join(' - ')) + '/' + clean(t(FILE_KINDS[f.k])) + ' - ' + f.at.slice(0, 10), end = ' - ' + clean(f.n.slice(-60));
      let name = base + end; for (let n = 2; names.has(name); n++) name = base + ' (' + n + ')' + end;
      names.add(name);
      const path = new TextEncoder().encode(name), common = new DataView(new ArrayBuffer(26));
      [[20, 2], [0x800, 2], [0, 2], [12 << 11, 2], [when.getFullYear() - 1980 << 9 | when.getMonth() + 1 << 5 | when.getDate(), 2], [crc(bytes), 4], [bytes.length, 4], [bytes.length, 4], [path.length, 2], [0, 2]].reduce((at, [value, width]) => { common['setUint' + width * 8](at, value, true); return at + width; }, 0);
      const tail = new DataView(new ArrayBuffer(14)); tail.setUint32(10, offset, true);
      parts.push(new Uint8Array([80, 75, 3, 4]), common, path, bytes);
      index.push(new Uint8Array([80, 75, 1, 2, 20, 0]), common, tail, path);
      offset += 30 + path.length + bytes.length; indexSize += 46 + path.length;
    }
    const last = new DataView(new ArrayBuffer(22));
    last.setUint32(0, 0x06054b50, true); last.setUint16(8, files.length, true); last.setUint16(10, files.length, true); last.setUint32(12, indexSize, true); last.setUint32(16, offset, true);
    return new Blob([...parts, ...index, last], { type: 'application/zip' });
  }
  async function download(id, b) {
    b.disabled = true;
    try {
      const url = URL.createObjectURL(await zip(state.files.filter(f => !f.x && (id ? f.i === id : state.items.some(x => x.id === f.i)))));
      const link = Object.assign(document.createElement('a'), { href: url, download: t('documents-mariage') + '.zip' });
      document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch { const text = t('Le téléchargement n’a pas marché. Vérifiez votre connexion et recommencez.'), box = $('plan-dialog').open && $('plan-form').querySelector('.pl-error'); if (box) box.textContent = text; else say(text); }
    b.disabled = false;
  }
  function openDates() {
    editing = { type: 'dates' };
    show(title(t('Vos dates')) + `<p>${t('Laissez vide si la date n’est pas encore fixée. Vous pourrez la changer.')} ${t('Vos rappels par email suivent ces dates.')}</p>` + (COUPLE ? input('names', t('Vos prénoms'), state.names) : '') + Object.entries(EVENTS).map(([k, l]) => input('date-' + k, t(l), state.dates[k], 'type="date"')).join('') + actions(t('Enregistrer')));
  }
  // Listes toutes faites, à cocher : articles de la dot, métiers, déroulé type.
  const MODELS = {
    dot: { title: t('Articles courants'), text: t('Décochez ce qui n’est pas dans la liste de la famille. Les quantités et les prix se règlent ensuite.'), label: t('Ajouter à ma liste'), groups: GROUPS,
      rows: () => boot.model.map(m => ({ g: m.g, off: m.off, name: t(m.n), note: [m.q && t(m.q), m.m && t('en argent')], has: state.items.some(x => x.l === 'dot' && x.g === m.g && x.n === t(m.n)), d: { ...FORMS.dot.blank, g: m.g, n: t(m.n), q: t(m.q), m: m.m } })) },
    pro: { title: t('Métiers courants'), text: t('Gardez ceux dont vous avez besoin. Vous ajouterez les noms et les devis ensuite.'), label: t('Ajouter à notre liste'), groups: { '': '' },
      rows: () => boot.trades.slice(0, -1).map(j => ({ g: '', off: ['Orchestre', 'Voitures', 'Garde d’enfants'].includes(j), name: t(j), note: [], has: state.items.some(x => x.l === 'pro' && x.j === j), d: { ...FORMS.pro.blank, j } })) },
    run: { title: t('Déroulé type'), text: t('Un exemple à adapter avec votre famille. Décochez ce que vous ne ferez pas. Les heures se changent ensuite.'), label: t('Ajouter au déroulé'), groups: boot.moments,
      rows: () => boot.run.map(m => ({ g: m.g, name: t(m.n), note: [m.h], has: state.items.some(x => x.l === 'run' && x.g === m.g && x.n === t(m.n)), d: { h: m.h, g: m.g, n: t(m.n), w: m.w && t(m.w) } })) },
  };
  function openModel(l) {
    const model = MODELS[l], rows = model.rows().map((m, i) => [m, i]);
    editing = { type: 'model', l };
    show(title(model.title) + `<p>${model.text}</p>`
      + Object.entries(model.groups).map(([g, label]) => { const own = rows.filter(([m]) => m.g === g); return own.length ? (label ? `<h3>${t(label)}</h3>` : '') + own.map(([m, i]) => check('m' + i, `${esc(m.name)} <small>${[...m.note, m.has && t('déjà dans la liste')].filter(Boolean).map(esc).join(' · ')}</small>`, m.has || !m.off, m.has ? 'disabled' : '')).join('') : ''; }).join('')
      + `<div class="pl-stick">${actions(model.label)}</div>`);
  }
  function openRemind() {
    editing = { type: 'remind' };
    show(title(t('Rappels par email')) + `<p>${t('Ils partent sur l’email de l’achat, le matin.')}</p>` + check('on', t('Recevoir les rappels'), state.remind.on) + (COUPLE ? input('to', t('Envoyer aussi à (facultatif)'), state.remind.to, 'type="email" maxlength="200" aria-describedby="pl-to-note"') + `<p class="pl-note" id="pl-to-note">${t('Par exemple l’email de votre moitié. Chaque rappel contient le lien de votre planner.')}</p>` : '') + actions(t('Enregistrer')));
  }
  function openRotate() {
    editing = { type: 'rotate' };
    show(title(t('Changer mon lien')) + `<p>${t('L’ancien lien cessera de marcher tout de suite, sur tous les appareils. Le nouveau part sur l’email de l’achat.')}${state.remind.to ? ' ' + t('La deuxième adresse des rappels sera retirée.') : ''}</p>` + input('email', t('Email de l’achat'), '', 'type="email" required autocomplete="email" maxlength="200"') + actions(t('Changer mon lien')) + '<p class="pl-error" role="alert"></p>');
  }
  function openDestroy() {
    editing = { type: 'destroy' };
    show(title(t('Supprimer mon planner')) + `<p>${COUPLE ? t('Toutes vos listes et tous vos documents seront effacés, sans retour possible. Téléchargez-les d’abord si vous voulez les garder.') : t('Toutes vos listes seront effacées, sans retour possible. Téléchargez d’abord votre copie si vous voulez la garder.')}</p>` + input('email', t('Email de l’achat, pour confirmer'), '', 'type="email" required autocomplete="email" maxlength="200"') + actions(t('Tout effacer')) + '<p class="pl-error" role="alert"></p>');
  }
  const close = () => { $('plan-dialog').close(); };
  $('plan-dialog').addEventListener('close', () => { editing = null; if (redraw) { redraw = false; draw(); } });
  const without = ({ id, l, at, ...data }) => data;
  const restore = id => { const x = state.trash.find(i => i.id === id); if (x) commit([{ op: 'save', id, l: x.l, d: without(x) }]); confirm(t('Ligne remise')); };

  $('plan-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (editing.type === 'sheet') return;
    const form = new FormData(event.target), read = name => String(form.get(name) || '').trim(), { type, l, id } = editing;
    if (type === 'dates') { commit([{ op: 'dates', dates: Object.fromEntries(Object.keys(EVENTS).map(k => [k, read('date-' + k)])), names: read('names') }]); close(); return confirm(t('Dates enregistrées')); }
    if (type === 'remind') { commit([{ op: 'remind', on: form.has('on'), to: read('to').toLowerCase() }]); close(); return confirm(t('Rappels enregistrés')); }
    if (type === 'model') {
      const chosen = MODELS[l].rows().filter((m, i) => form.has('m' + i) && !m.has);
      close();
      if (chosen.length) commit(chosen.map(m => ({ op: 'save', id: newId(), l, d: m.d })));
      return confirm(chosen.length ? t('Lignes ajoutées : {n}', { n: chosen.length }) : t('Rien à ajouter'));
    }
    if (type === 'rotate' || type === 'destroy') {
      const error = event.target.querySelector('.pl-error'), submit = event.target.querySelector('[type=submit]');
      if (pending.size) { await flush(); if (pending.size) { error.textContent = t('Attendez que vos derniers changements soient enregistrés, puis recommencez.'); return; } }
      submit.disabled = true; error.textContent = '';
      try {
        const response = await fetch(boot.api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: type, email: read('email') }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        closed = true; close();
        document.querySelector('.pl').innerHTML = `<div class="shell pl-end"><h1>${type === 'rotate' ? t('Votre nouveau lien est parti par email') : t('Votre planner est supprimé')}</h1><p>${type === 'rotate' ? t('Ouvrez cet email pour retrouver votre planner. L’ancien lien ne marche plus.') : t('Toutes vos listes sont effacées.')}</p></div>`;
      } catch (e) { error.textContent = e.message && !/fetch|JSON/i.test(e.message) ? t(e.message) : t('L’action n’a pas pu aboutir. Réessayez dans quelques minutes.'); submit.disabled = false; }
      return;
    }
    const current = id ? state.items.find(x => x.id === id) || FORMS[l].blank : FORMS[l].blank;
    const data = { ...without(current) };
    let message = t('Enregistré');
    for (const key of ['n', 'c', 'g', 'q', 'z', 'w', 's', 'f', 'j', 't', 'd', 'h', 'r', 'tb', 'm', 'ct', 'ad', 'no']) if (form.has(key)) data[key] = read(key);
    for (const key of ['e', 'p', 'a']) if (form.has(key)) data[key] = num(read(key));
    if (!data.n && l !== 'pro') return;
    if (l === 'inv') data.nb = Math.min(5000, Math.round(num(read('nb'))));
    if (l === 'pro') data.g = form.has('g');
    if (l === 'dot') { data.x = form.has('x'); data.m = form.has('m'); }
    if (l === 'tasks') {
      const base = state.dates[data.c], day = read('day');
      data.o = day && base ? Math.round((at(base) - at(day)) / 864e5) : id && !base ? current.o : null;
      if (day && !base) message = t('Enregistré. Fixez d’abord la date de cette étape pour garder l’échéance.');
    }
    const saved = id || newId(), sheet = l === 'pro' && (!id || editing.sheet);
    commit([{ op: 'save', id: saved, l, d: data }]);
    if (sheet) return openSheet(saved);
    close();
    if (DEMO) say(t('C’est un exemple : rien n’est gardé après la fermeture de la page.')); else confirm(message);
  });
  function copyText() {
    if (COUPLE) return t('Le déroulé du jour J') + (state.dates.soiree || state.dates.mairie ? ' · ' + long(state.dates.soiree || state.dates.mairie) : '') + '\n' + Object.entries(boot.moments).map(([g, label]) => {
      const rows = moments(g);
      return rows.length ? '\n*' + t(label) + '*\n' + rows.map(x => x.h + ' · ' + x.n + (x.w ? ' (' + x.w + ')' : '')).join('\n') + '\n' : '';
    }).join('');
    return t('La liste de la dot') + '\n' + Object.entries(GROUPS).map(([g, label]) => {
      const rows = list('dot', x => x.g === g);
      return rows.length ? '\n*' + t(label) + '*\n' + rows.map(x => (bought(x) ? '✅ ' : '▫️ ') + x.n + [x.q, x.z && t('taille {x}', { x: x.z }), x.w && t('par {x}', { x: x.w }), x.m && t('en argent')].filter(Boolean).map(v => ' · ' + v).join('')).join('\n') + '\n' : '';
    }).join('');
  }
  $('plan-form').addEventListener('change', event => {
    if (event.target.id === 'pf-file') return addFiles(editing.id, $('pf-kind').value, [...event.target.files]);
    if (event.target.id === 'pf-m' && editing?.l === 'dot') $('pf-s').innerHTML = options(stateRows(event.target.checked), $('pf-s').value);
  });
  document.addEventListener('click', event => {
    const b = event.target.closest('.pl button, .pl-dialog button');
    if (!b) return;
    const a = b.dataset, item = id => state.items.find(x => x.id === id);
    if (a.tick) { const x = item(a.tick); if (x) commit([{ op: 'save', id: x.id, l: x.l, d: { ...without(x), ...(x.l === 'dot' ? { s: bought(x) ? 'todo' : 'ok' } : x.l === 'inv' ? { r: x.r === 'oui' ? 'attente' : 'oui' } : { k: !x.k }) } }]); }
    else if (a.edit) { const x = item(a.edit); const sheet = editing?.type === 'sheet'; if (x) { openItem(x.l, x.id); editing.sheet = sheet; } }
    else if (a.sheet) openSheet(a.sheet);
    else if ('fake' in a) $('plan-form').querySelector('.pl-error').textContent = t('Document fictif : c’est un exemple.');
    else if (a.fileGone) { const id = editing.id; commit([{ op: 'file', id: a.fileGone, gone: true }]); openSheet(id, t('Document retiré. Vous pouvez le remettre pendant 30 jours, dans « Mes données ».')); }
    else if (a.fileBack) { commit([{ op: 'file', id: a.fileBack, gone: false }]); confirm(t('Document remis')); }
    else if ('zip' in a) download(a.zip, b);
    else if (a.add) openItem(a.add);
    else if ('dates' in a) openDates();
    else if (a.model) openModel(a.model);
    else if ('close' in a) close();
    else if ('delete' in a) { const x = item(editing.id); close(); if (x) { commit([{ op: 'delete', id: x.id, l: x.l, d: without(x) }]); say(t('Ligne supprimée'), () => restore(x.id)); } }
    else if (a.restore) restore(a.restore);
    else if (a.taskFilter) { taskFilter = a.taskFilter; draw(); }
    else if (a.dotFilter) { dotFilter = a.dotFilter; draw(); }
    else if (a.proFilter) { proFilter = a.proFilter; draw(); }
    else if ('copy' in a) navigator.clipboard.writeText(copyText()).then(() => say(t('Copié, prêt à coller dans WhatsApp')), () => say(t('La copie n’a pas marché sur cet appareil.')));
    else if ('print' in a) window.print();
    else if ('remind' in a) openRemind();
    else if ('rotate' in a) openRotate();
    else if ('destroy' in a) openDestroy();
  });
  addEventListener('hashchange', () => { if (TABS[location.hash.slice(1)]) { draw(); scrollTo(0, 0); } });
  if (!DEMO) {
    // Changements restés dans ce navigateur après une coupure : remis en place, puis envoyés.
    try { pending = new Map(JSON.parse(localStorage.getItem(STORE) || '[]')); for (const op of pending.values()) apply(op); } catch { pending = new Map(); }
    addEventListener('online', flush);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { flush(); pull(); } });
    addEventListener('beforeunload', event => { if ((pending.size || uploading) && !closed) event.preventDefault(); });
    setInterval(pull, 30000);
    status(t('Enregistré'), 'ok');
  }
  // Lecture dès l'ouverture : c'est elle qui compte la visite (planSeen, planner.js), même si la page est vite refermée.
  draw(); flush(); pull();
})();
