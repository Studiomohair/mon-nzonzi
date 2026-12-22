// Planner homme : code exécuté dans le navigateur (page /planner/<lien> et exemple /boutique/essai).
// Ce fichier n'est pas un module du Worker : scripts/bundle-worker.mjs l'insère tel quel dans la page (worker/planner.js).
// Textes : toujours par la fonction t, traduits par les dictionnaires …Planner (anglais.js, allemand.js, neerlandais.js).
// Enregistrement : chaque ligne part seule vers le serveur ; en cas de coupure elle reste dans ce navigateur puis repart.
(() => {
  const boot = JSON.parse(document.getElementById('plan-data').textContent);
  const DEMO = boot.demo, WORDS = boot.words, LOCALE = boot.locale;
  const $ = id => document.getElementById(id);
  const t = (text, vars = {}) => (WORDS[text] || text).replace(/\{([a-z])\}/g, (whole, name) => name in vars ? vars[name] : whole);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const eur = value => new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'EUR', minimumFractionDigits: Number.isInteger(value) ? 0 : 2 }).format(value);
  const num = value => Math.min(1e6, Math.max(0, Math.round((parseFloat(String(value ?? '').replace(/\s/g, '').replace(',', '.')) || 0) * 100) / 100));
  const sum = (rows, f) => Math.round(rows.reduce((total, x) => total + f(x), 0) * 100) / 100;
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');

  const TABS = { accueil: 'Accueil', taches: 'Mes tâches', dot: 'La dot', delegation: 'Ma délégation', budget: 'Budget', guide: 'Guide', donnees: 'Mes données' };
  const EVENTS = { fian: 'Fiançailles', dot: 'Dot' };
  const GROUPS = boot.groups, MODEL = boot.model;
  const STATES = { todo: 'À acheter', ok: 'Acheté', given: 'Remis' };
  // Article dont on donne la valeur en argent au lieu de l'acheter (x.m).
  const MONEY_STATES = { todo: 'À préparer', ok: 'Prêt', given: 'Remis' };
  const stateRows = money => Object.entries(money ? MONEY_STATES : STATES).map(([k, l]) => [k, t(l)]);
  const LISTS = { tasks: 'Tâche', dot: 'Article', team: 'Personne', bud: 'Dépense', cot: 'Cotisation' };

  let state = { items: boot.items, trash: boot.trash, dates: boot.dates };
  let taskFilter = 'tous', dotFilter = 'tous', editing = null, toastTimer;

  // ——— Enregistrement ———
  const STORE = 'mnz-planner-' + boot.id;
  let notice = '', pending = new Map(), sending = false, retry = 0, retryTimer, changes = 0, closed = false;
  const keep = () => { try { pending.size ? localStorage.setItem(STORE, JSON.stringify([...pending])) : localStorage.removeItem(STORE); } catch {} };
  const status = (text, kind = '') => { for (const n of document.querySelectorAll('[data-save]')) { if (n.textContent !== text) n.textContent = text; n.dataset.save = kind; } };
  function apply(op) {
    const index = state.items.findIndex(x => x.id === op.id);
    if (op.op === 'dates') state.dates = { fian: op.fian, dot: op.dot };
    else if (op.op === 'save') { const row = { id: op.id, l: op.l, ...op.d }; if (index < 0) state.items.push(row); else state.items[index] = row; state.trash = state.trash.filter(x => x.id !== op.id); }
    else if (op.op === 'delete' && index >= 0) { state.items.splice(index, 1); state.trash.unshift({ id: op.id, l: op.l, ...op.d, at: new Date().toISOString() }); }
  }
  function commit(ops) {
    for (const op of ops) {
      apply(op);
      if (DEMO) continue;
      const key = op.op === 'dates' ? 'dates' : op.id;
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
      const next = { items: data.items, trash: data.trash, dates: data.dates };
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
  const totals = () => {
    const dot = list('dot'), bud = list('bud'), cot = list('cot');
    const dotPlanned = sum(dot, x => x.e), dotPaid = sum(dot, spent);
    return { dotPlanned, dotPaid, planned: dotPlanned + sum(bud, x => x.e), paid: dotPaid + sum(bud, x => x.p), received: sum(cot, x => x.k ? x.a : 0), promised: sum(cot, x => x.a) };
  };
  const percent = (a, b) => b ? Math.min(100, Math.round(a / b * 100)) : 0;

  // ——— Affichage ———
  const CHECK = '<i><svg viewBox="0 0 16 16" fill="none" stroke-width="2.6" aria-hidden="true"><path d="M2 8.5l4 4 8-9"/></svg></i>';
  const tick = (x, on, label) => `<button type="button" class="pl-tick" data-tick="${x.id}" aria-pressed="${Boolean(on)}" aria-label="${esc(x.n + ' : ' + label)}">${CHECK}</button>`;
  const edit = (x, top = '') => `<button type="button" class="pl-edit" data-edit="${x.id}" aria-label="${esc(t('Modifier') + ' ' + x.n)}">${top}<small>${t('Modifier')}</small></button>`;
  const bar = (a, b) => `<div class="pl-bar" aria-hidden="true"><i style="width:${percent(a, b)}%"></i></div>`;
  const figures = rows => `<div class="pl-figs">${rows.map(([value, label]) => `<div><b>${value}</b><span>${label}</span></div>`).join('')}</div>`;
  const chips = (name, current, rows) => `<div class="pl-row">${rows.map(([value, label]) => `<button type="button" class="pl-chip" data-${name}="${value}" aria-pressed="${current === value}">${label}</button>`).join('')}</div>`;
  const heading = (title, text, buttons = '') => `<div class="pl-top"><div><h2>${title}</h2><p>${text}</p></div>${buttons ? `<div class="pl-row">${buttons}</div>` : ''}</div>`;
  const button = (attr, label, secondary) => `<button type="button" class="btn${secondary ? ' secondary' : ''}" ${attr}>${label}</button>`;
  const none = text => `<p class="pl-none">${text}</p>`;
  const card = (title, rows, line, side = '', more = '') => `<div class="pl-card"><div class="pl-hd"><h3>${title}</h3>${side ? `<span>${side}</span>` : ''}</div>${rows.length ? `<ul class="pl-list">${rows.map(line).join('')}</ul>` : none(t('Rien ici pour le moment.'))}${more}</div>`;
  const seeAll = tab => `<a class="link" href="#${tab}">${t('Tout voir')}</a>`;
  const taskLine = x => {
    const day = due(x), late = day && !x.k && days(day) < 0;
    return `<li class="${x.k ? 'done' : ''}">${tick(x, x.k, t('fait'))}<div><b>${esc(x.n)}</b><small>${[t(EVENTS[x.c]), day && !x.k && t('avant le {x}', { x: short(day) })].filter(Boolean).join(' · ')}</small>${late ? `<span class="pl-tag strong">${t('En retard')}</span>` : ''}</div>${edit(x)}</li>`;
  };
  const dotLine = x => `<li class="${bought(x) ? 'done' : ''}">${tick(x, bought(x), x.m ? t('prêt') : t('acheté'))}<div><b>${esc(x.n)}</b><small>${[x.q && esc(x.q), x.z && t('taille {x}', { x: esc(x.z) }), x.w && t('par {x}', { x: esc(x.w) })].filter(Boolean).join(' · ')}</small>${x.m ? `<span class="pl-tag money">${t('En argent')}</span> ` : ''}${x.x ? `<span class="pl-tag strong">${t('À discuter avec le nzonzi')}</span>` : ''}${x.s === 'given' ? `<span class="pl-tag">${t('Remis')}</span>` : ''}</div>${edit(x, eur(bought(x) ? x.p || x.e : x.e))}</li>`;

  const VIEWS = {
    accueil() {
      const dot = list('dot'), done = dot.filter(bought).length, a = totals(), next = nextEvent();
      const start = state.dates.dot && dot.length ? '' : `<div class="pl-card pl-start"><h2>${t('Pour bien commencer')}</h2><ol><li class="${state.dates.dot ? 'ok' : ''}"><div><b>${t('Notez vos dates')}</b><p>${t('Les tâches se placent toutes seules avant chaque cérémonie.')}</p></div>${button('data-dates', state.dates.dot ? t('Modifier') : t('Choisir mes dates'), state.dates.dot)}</li><li class="${dot.length ? 'ok' : ''}"><div><b>${t('Remplissez la liste de la dot')}</b><p>${t('Partez des articles les plus courants, puis gardez seulement ceux de votre liste.')}</p></div>${button('data-model', t('Choisir les articles'), dot.length)}</li></ol></div>`;
      return start + `<div class="pl-steps">${Object.keys(EVENTS).map(k => `<button type="button" class="${k === next ? 'next' : ''}" data-dates><b>${t(EVENTS[k])}</b><span>${long(state.dates[k])}</span></button>`).join('')}</div>
      <div class="pl-card pl-gap"><div class="pl-hd"><h2>${t('La dot')}</h2><span>${t('{x} articles prêts sur {y}', { x: done, y: dot.length })}</span></div>${bar(done, dot.length)}${figures([[eur(a.dotPlanned), t('prévus')], [eur(a.dotPaid), t('dépensés')], [dot.filter(x => x.x).length, t('à discuter')]])}</div>
      <div class="pl-two">${card(t('À faire bientôt'), list('tasks', x => !x.k).sort(byDue).slice(0, 4), taskLine, seeAll('taches'))}${card(t('À acheter'), dot.filter(x => !bought(x) && !x.m).slice(0, 4), dotLine, seeAll('dot'))}</div>`;
    },
    taches() {
      const rows = list('tasks', x => taskFilter === 'tous' || x.c === taskFilter), done = rows.filter(x => x.k), groups = new Map();
      for (const x of rows.filter(x => !x.k).sort(byDue)) {
        const day = due(x), name = !day ? t('Sans date') : days(day) < 0 ? t('En retard') : at(day).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' });
        groups.set(name, [...(groups.get(name) || []), x]);
      }
      return heading(t('Mes tâches'), t('Tout ce que vous avez à préparer avec votre famille, des fiançailles à la dot. Si une date change, les échéances suivent.'), button('data-add="tasks"', t('Ajouter une tâche')) + button('data-dates', t('Mes dates'), true))
        + chips('task-filter', taskFilter, [['tous', t('Tout')], ...Object.entries(EVENTS).map(([k, l]) => [k, t(l)])])
        + `<div class="pl-two">${[...groups].map(([name, r]) => card(name[0].toUpperCase() + name.slice(1), r, taskLine)).join('')}${done.length ? card(t('Déjà fait'), done, taskLine, done.length) : ''}</div>${rows.length ? '' : none(t('Aucune tâche ici.'))}`;
    },
    dot() {
      const all = list('dot'), done = all.filter(bought).length, a = totals(), cash = all.filter(x => x.m);
      const filters = { tous: [t('Tout'), () => true], todo: [t('À acheter'), x => !bought(x) && !x.m], money: [t('À donner en argent'), x => x.m], ok: [t('Prêt'), bought], x: [t('À discuter'), x => x.x] };
      const shown = all.filter(filters[dotFilter][1]);
      return heading(t('La liste de la dot'), t('Gardez les articles demandés par la famille, puis suivez chaque achat : qui s’en charge, la taille et le prix.'), button('data-add="dot"', t('Ajouter un article')) + button('data-model', t('Articles courants'), true) + (all.length ? button('data-copy aria-describedby="pl-copy-note"', t('Copier pour WhatsApp') + ' *', true) : ''))
        + (all.length ? `<p class="pl-note" id="pl-copy-note">* ${t('Copie votre liste en texte, à coller dans WhatsApp : ce qui est prêt, ce qui reste à faire, les tailles et qui s’en charge. Les prix ne sont pas copiés.').replace(' :', '\u00a0:')}</p>` : '')
        + (all.length ? `<div class="pl-card pl-gap">${bar(done, all.length)}${figures([[done + ' / ' + all.length, t('prêts')], [eur(a.dotPaid), t('dépensés')], [eur(sum(all, left)), t('encore à prévoir')]])}${cash.length ? `<p class="pl-cash">${t('À donner en argent : {x}, dont {y} déjà prêts.', { x: eur(sum(cash, x => bought(x) ? x.p || x.e : x.e)), y: eur(sum(cash, spent)) })}</p>` : ''}</div>`
          + chips('dot-filter', dotFilter, Object.entries(filters).map(([k, [label, test]]) => [k, `${label} (${all.filter(test).length})`]))
          + `<div class="pl-two">${Object.entries(GROUPS).map(([g, label]) => { const r = shown.filter(x => x.g === g); return r.length ? card(t(label), r, dotLine, t('{x} prévus', { x: eur(sum(r, x => x.e)) })) : ''; }).join('')}</div>${shown.length ? '' : none(t('Aucun article ici.'))}`
          : `<div class="pl-card"><h3>${t('La liste est vide')}</h3><p class="pl-space">${t('Partez des articles les plus courants, puis gardez seulement ceux de votre liste.')}</p>${button('data-model', t('Choisir les articles'))}</div>`);
    },
    delegation() {
      const rows = list('team');
      return heading(t('Ma délégation'), t('Ceux qui viennent avec vous, et ce que chacun fait le jour venu.'), button('data-add="team"', t('Ajouter une personne')))
        + `<div class="pl-two">${card(t('Qui vient'), rows, x => `<li>${tick(x, x.k, t('confirmé'))}<div><b>${esc(x.n)}</b><small>${[x.f && esc(x.f), x.k ? t('confirmé') : t('à confirmer')].filter(Boolean).join(' · ')}</small></div>${edit(x)}</li>`, t('{x} confirmés sur {y}', { x: rows.filter(x => x.k).length, y: rows.length }))}<div class="pl-card"><h3>${t('Pas encore de nzonzi ?')}</h3><p class="pl-space">${t('Trouvez un porte-parole vérifié sur Mon Nzonzi et envoyez-lui votre demande gratuitement.')}</p><a class="btn secondary" href="/#nzonzi">${t('Voir les nzonzi')}</a></div></div>`;
    },
    budget() {
      const a = totals(), rows = list('bud'), most = Math.max(a.dotPlanned, ...rows.map(x => x.e), 1);
      const line = (name, planned, paid, action) => `<li class="wide"><div><b>${esc(name)}</b><small>${t('{x} payés sur {y}', { x: eur(paid), y: eur(planned) })}</small><div class="pl-bar" style="width:${Math.max(6, planned / most * 100)}%"><i class="${paid > planned ? 'over' : ''}" style="width:${percent(paid, planned)}%"></i></div></div>${action}</li>`;
      return heading(t('Le budget'), t('La dot se met à jour toute seule depuis votre liste.'), button('data-add="bud"', t('Ajouter une dépense')))
        + `<div class="pl-card">${figures([[eur(a.planned), t('budget prévu')], [eur(a.paid), t('déjà payés')], [eur(Math.max(0, a.planned - a.promised)), t('restent après cotisations')]])}</div>
        <div class="pl-two"><div class="pl-card"><h3>${t('Dépenses')}</h3><ul class="pl-list">${line(t('La dot'), a.dotPlanned, a.dotPaid, `<a class="link" href="#dot">${t('Voir')}</a>`)}${rows.map(x => line(x.n, x.e, x.p, edit(x))).join('')}</ul></div>
        ${card(t('Cotisations de la famille'), list('cot'), x => `<li>${tick(x, x.k, t('reçu'))}<div><b>${esc(x.n)}</b><small>${x.k ? t('Reçu') : t('Promis')}</small></div>${edit(x, eur(x.a))}</li>`, t('{x} reçus', { x: eur(a.received) }), `<p class="pl-space">${button('data-add="cot"', t('Ajouter une cotisation'), true)}</p>`)}</div>`;
    },
    donnees() {
      if (DEMO) return heading(t('Mes données'), t('Dans la version complète, chaque changement est enregistré tout seul. Vous retrouvez ici la corbeille, votre copie à télécharger et votre lien personnel.'));
      return heading(t('Mes données'), t('Tout est enregistré au fur et à mesure. Une ligne supprimée reste 30 jours dans la corbeille.'))
        + `<div class="pl-two"><div class="pl-card"><h3>${t('Garder une copie')}</h3><p class="pl-space">${t('Un fichier avec votre liste, vos tâches et votre budget. Il s’ouvre dans Excel ou Google Sheets.')}</p><div class="pl-row"><a class="btn" href="${boot.copy}" download>${t('Télécharger ma copie')}</a>${button('data-print', t('Imprimer la page ouverte'), true)}</div></div>
        ${card(t('Corbeille'), state.trash, x => `<li class="wide"><div><b>${esc(x.n)}</b><small>${t(LISTS[x.l])} · ${t('supprimé le {x}', { x: short(x.at.slice(0, 10)) })}</small></div><button type="button" class="pl-edit" data-restore="${x.id}"><small>${t('Remettre')}</small></button></li>`)}
        <div class="pl-card"><h3>${t('Votre lien personnel')}</h3><p class="pl-space">${t('Toute personne qui a ce lien peut lire et modifier votre planner. S’il est tombé entre de mauvaises mains, changez-le : l’ancien ne marchera plus et le nouveau arrivera sur l’email de l’achat.')}</p>${button('data-rotate', t('Changer mon lien'), true)}</div>
        <div class="pl-card"><h3>${t('Combien de temps')}</h3><p class="pl-space">${t('Votre planner est gardé au moins un an après la dot. Avant de le supprimer, nous vous prévenons par email. Vous pouvez aussi tout effacer maintenant.')}</p>${button('data-destroy', t('Supprimer mon planner'), true)}</div></div>`;
    },
  };
  function draw() {
    const hash = location.hash.slice(1), tab = TABS[hash] ? hash : 'accueil', next = nextEvent();
    const held = document.activeElement?.closest?.('#plan-view') && document.activeElement;
    const mark = held && ['data-tick', 'data-edit', 'data-task-filter', 'data-dot-filter'].map(n => held.hasAttribute(n) && `[${n}="${held.getAttribute(n)}"]`).find(Boolean);
    $('plan-next').textContent = next ? t(EVENTS[next]) + ' · ' + long(state.dates[next]) : t('Choisissez vos dates');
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
  const FORMS = {
    tasks: { titles: ['Ajouter une tâche', 'Modifier la tâche'], blank: { n: '', c: 'fian', o: null, k: false }, html: x => input('n', t('Tâche'), x.n, TITLE) + pair(select('c', t('Étape'), Object.entries(EVENTS).map(([k, l]) => [k, t(l)]), x.c), input('day', t('À faire avant le'), due(x), 'type="date"')) },
    dot: { titles: ['Ajouter un article', 'Modifier l’article'], blank: { n: '', g: 'pp', q: '1', z: '', w: '', e: 0, p: 0, s: 'todo', x: false, m: false }, html: x => input('n', t('Article'), x.n, TITLE) + pair(select('g', t('Partie'), Object.entries(GROUPS).map(([k, l]) => [k, t(l)]), x.g), input('q', t('Quantité'), x.q, 'maxlength="60"')) + pair(input('z', t('Taille, pointure'), x.z, 'maxlength="60"'), input('w', t('Qui s’en charge'), x.w)) + pair(input('e', t('Prix prévu (€)'), x.e || '', MONEY), input('p', t('Prix payé (€)'), x.p || '', MONEY)) + select('s', t('Où en est-on'), stateRows(x.m), x.s) + check('m', t('Donner la valeur en argent, sans acheter'), x.m) + check('x', t('À discuter avec le nzonzi'), x.x) },
    team: { titles: ['Ajouter une personne', 'Modifier la personne'], blank: { n: '', f: '', k: false }, html: x => input('n', t('Nom'), x.n, TITLE) + input('f', t('Son rôle'), x.f, 'maxlength="120"') },
    bud: { titles: ['Ajouter une dépense', 'Modifier la dépense'], blank: { n: '', e: 0, p: 0 }, html: x => input('n', t('Dépense'), x.n, TITLE) + pair(input('e', t('Prévu (€)'), x.e || '', MONEY), input('p', t('Déjà payé (€)'), x.p || '', MONEY)) },
    cot: { titles: ['Ajouter une cotisation', 'Modifier la cotisation'], blank: { n: '', a: 0, k: false }, html: x => input('n', t('De la part de'), x.n, TITLE) + input('a', t('Montant (€)'), x.a || '', MONEY) },
  };
  const actions = (label, remove) => `<div class="pl-row"><button class="btn" type="submit">${label}</button>${button('data-close', t('Annuler'), true)}${remove ? button('data-delete', t('Supprimer'), true) : ''}</div>`;
  function show(html) { $('plan-form').innerHTML = html; $('plan-dialog').showModal(); $('plan-dialog').scrollTop = 0; }
  const title = text => `<h2 id="plan-dialog-title">${text}</h2>`;
  function openItem(l, id) {
    const x = id ? state.items.find(i => i.id === id) : FORMS[l].blank;
    if (!x) return;
    editing = { type: 'item', l, id };
    show(title(t(FORMS[l].titles[id ? 1 : 0])) + FORMS[l].html(x) + actions(t('Enregistrer'), id));
  }
  function openDates() {
    editing = { type: 'dates' };
    show(title(t('Vos dates')) + `<p>${t('Laissez vide si la date n’est pas encore fixée. Vous pourrez la changer.')}</p>` + input('fian', t('Fiançailles'), state.dates.fian, 'type="date"') + input('dot', t('Dot'), state.dates.dot, 'type="date"') + actions(t('Enregistrer')));
  }
  const inList = m => state.items.some(x => x.l === 'dot' && x.g === m.g && x.n === t(m.n));
  function openModel() {
    editing = { type: 'model' };
    show(title(t('Articles courants')) + `<p>${t('Décochez ce qui n’est pas dans la liste de la famille. Les quantités et les prix se règlent ensuite.')}</p>`
      + Object.entries(GROUPS).map(([g, label]) => { const rows = MODEL.map((m, i) => [m, i]).filter(([m]) => m.g === g); return rows.length ? `<h3>${t(label)}</h3>` + rows.map(([m, i]) => check('m' + i, `${esc(t(m.n))} <small>${[m.q && esc(t(m.q)), m.m && t('en argent'), inList(m) && t('déjà dans la liste')].filter(Boolean).join(' · ')}</small>`, inList(m) || !m.off, inList(m) ? 'disabled' : '')).join('') : ''; }).join('')
      + `<div class="pl-stick">${actions(t('Ajouter à ma liste'))}</div>`);
  }
  function openRotate() {
    editing = { type: 'rotate' };
    show(title(t('Changer mon lien')) + `<p>${t('L’ancien lien cessera de marcher tout de suite, sur tous les appareils. Le nouveau part sur l’email de l’achat.')}</p>` + input('email', t('Email de l’achat'), '', 'type="email" required autocomplete="email" maxlength="200"') + actions(t('Changer mon lien')) + '<p class="pl-error" role="alert"></p>');
  }
  function openDestroy() {
    editing = { type: 'destroy' };
    show(title(t('Supprimer mon planner')) + `<p>${t('Toutes vos listes seront effacées, sans retour possible. Téléchargez d’abord votre copie si vous voulez la garder.')}</p>` + input('email', t('Email de l’achat, pour confirmer'), '', 'type="email" required autocomplete="email" maxlength="200"') + actions(t('Tout effacer')) + '<p class="pl-error" role="alert"></p>');
  }
  const close = () => { $('plan-dialog').close(); };
  $('plan-dialog').addEventListener('close', () => { editing = null; if (redraw) { redraw = false; draw(); } });
  const without = ({ id, l, at, ...data }) => data;
  const restore = id => { const x = state.trash.find(i => i.id === id); if (x) commit([{ op: 'save', id, l: x.l, d: without(x) }]); confirm(t('Ligne remise')); };

  $('plan-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target), read = name => String(form.get(name) || '').trim(), { type, l, id } = editing;
    if (type === 'dates') { commit([{ op: 'dates', fian: read('fian'), dot: read('dot') }]); close(); return confirm(t('Dates enregistrées')); }
    if (type === 'model') {
      const chosen = MODEL.filter((m, i) => form.has('m' + i) && !inList(m));
      close();
      if (chosen.length) commit(chosen.map(m => ({ op: 'save', id: newId(), l: 'dot', d: { ...FORMS.dot.blank, g: m.g, n: t(m.n), q: t(m.q), m: m.m } })));
      return confirm(chosen.length ? t('Articles ajoutés : {n}', { n: chosen.length }) : t('Rien à ajouter'));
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
    for (const key of ['n', 'c', 'g', 'q', 'z', 'w', 's', 'f']) if (form.has(key)) data[key] = read(key);
    for (const key of ['e', 'p', 'a']) if (form.has(key)) data[key] = num(read(key));
    if (!data.n) return;
    if (l === 'dot') { data.x = form.has('x'); data.m = form.has('m'); }
    if (l === 'tasks') {
      const base = state.dates[data.c], day = read('day');
      data.o = day && base ? Math.round((at(base) - at(day)) / 864e5) : id && !base ? current.o : null;
      if (day && !base) message = t('Enregistré. Fixez d’abord la date de cette étape pour garder l’échéance.');
    }
    commit([{ op: 'save', id: id || newId(), l, d: data }]);
    close();
    if (DEMO) say(t('C’est un exemple : rien n’est gardé après la fermeture de la page.')); else confirm(message);
  });
  function copyText() {
    return t('La liste de la dot') + '\n' + Object.entries(GROUPS).map(([g, label]) => {
      const rows = list('dot', x => x.g === g);
      return rows.length ? '\n*' + t(label) + '*\n' + rows.map(x => (bought(x) ? '✅ ' : '▫️ ') + x.n + [x.q, x.z && t('taille {x}', { x: x.z }), x.w && t('par {x}', { x: x.w }), x.m && t('en argent')].filter(Boolean).map(v => ' · ' + v).join('')).join('\n') + '\n' : '';
    }).join('');
  }
  $('plan-form').addEventListener('change', event => {
    if (event.target.id === 'pf-m') $('pf-s').innerHTML = options(stateRows(event.target.checked), $('pf-s').value);
  });
  document.addEventListener('click', event => {
    const b = event.target.closest('.pl button, .pl-dialog button');
    if (!b) return;
    const a = b.dataset, item = id => state.items.find(x => x.id === id);
    if (a.tick) { const x = item(a.tick); if (x) commit([{ op: 'save', id: x.id, l: x.l, d: { ...without(x), ...(x.l === 'dot' ? { s: bought(x) ? 'todo' : 'ok' } : { k: !x.k }) } }]); }
    else if (a.edit) { const x = item(a.edit); if (x) openItem(x.l, x.id); }
    else if (a.add) openItem(a.add);
    else if ('dates' in a) openDates();
    else if ('model' in a) openModel();
    else if ('close' in a) close();
    else if ('delete' in a) { const x = item(editing.id); close(); if (x) { commit([{ op: 'delete', id: x.id, l: x.l, d: without(x) }]); say(t('Ligne supprimée'), () => restore(x.id)); } }
    else if (a.restore) restore(a.restore);
    else if (a.taskFilter) { taskFilter = a.taskFilter; draw(); }
    else if (a.dotFilter) { dotFilter = a.dotFilter; draw(); }
    else if ('copy' in a) navigator.clipboard.writeText(copyText()).then(() => say(t('Copié, prêt à coller dans WhatsApp')), () => say(t('La copie n’a pas marché sur cet appareil.')));
    else if ('print' in a) window.print();
    else if ('rotate' in a) openRotate();
    else if ('destroy' in a) openDestroy();
  });
  addEventListener('hashchange', () => { if (TABS[location.hash.slice(1)]) { draw(); scrollTo(0, 0); } });
  if (!DEMO) {
    // Changements restés dans ce navigateur après une coupure : remis en place, puis envoyés.
    try { pending = new Map(JSON.parse(localStorage.getItem(STORE) || '[]')); for (const op of pending.values()) apply(op); } catch { pending = new Map(); }
    addEventListener('online', flush);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { flush(); pull(); } });
    addEventListener('beforeunload', event => { if (pending.size && !closed) event.preventDefault(); });
    setInterval(pull, 30000);
    status(t('Enregistré'), 'ok');
  }
  draw(); flush();
})();
