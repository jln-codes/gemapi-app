/* Diagnostic read-only and server LiDAR management share the same coverage view. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const entry = $('#open-diagnostic'), manage = $('#open-lidar-management');
  const standalone = () => AppHeader.isStandalone(window);
  const request = (path, json) => GemapiEditing.send('/api/diagnostic'+path,
    json === undefined ? {} : {method:'POST',json});
  let rights = {}, context = null, estimate = null, state = 'idle', busy = false, timer, pollGeneration = 0, policyVersion = null, taskRead = null;
  const labels = {ign:'IGN · Fonds cartographiques',ign_lidar:'IGN · LiDAR HD',hubeau:'Hub’Eau',infoclimat:'Infoclimat',
    arome:'Météo-France · AROME',arpege:'Météo-France · ARPEGE',vigicrues:'Vigicrues',topage:'BD TOPAGE',
    mistral:'Mistral AI'};
  const statusLabels = {ok:'Opérationnel',error:'Indisponible',not_configured:'Non configuré',not_verified:'Configuré · non testé',
    auth_refused:'Authentification refusée',access_denied:'Accès au produit refusé',quota:'Quota atteint',timeout:'Délai dépassé'};
  const storageLabels = {tables:'Tables',indexes:'Index',media:'Médias photographiques',cartography:'Caches cartographiques',
    lidar:'Cache LiDAR',environment:'Cache hydrométéorologique'};
  const format = new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1});
  function bytes(value) {
    if (value == null) return 'Indisponible';
    for (const [unit, scale] of [['Gio',2**30],['Mio',2**20],['Kio',1024]])
      if (value >= scale) return `${format.format(value/scale)} ${unit}`;
    return `${format.format(value)} octets`;
  }
  function date(value) { return Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('fr-FR') : 'Non vérifié'; }
  function disclosure(title, content, open = false) {
    return `<details${open?' open':''}><summary>${title}</summary><div class="diagnostic-block">${content}</div></details>`;
  }
  function modal(id,title,content) {
    const dialog = document.createElement('dialog');
    dialog.id=id;
    dialog.className='app-modal-dialog diagnostic-dialog';
    dialog.setAttribute('aria-labelledby',id+'-title');
    dialog.innerHTML=`<div class="app-modal-header"><h2 id="${id}-title">${title}</h2><button type="button" class="app-modal-close" aria-label="Fermer">×</button></div><div class="app-modal-body">${content}<p role="status" class="diagnostic-status" data-status></p></div>`;
    dialog.querySelector('.app-modal-close').onclick=()=>dialog.close();
    dialog.addEventListener('keydown',event=>{if(event.key==='Escape')event.stopPropagation();});
    document.body.append(dialog);
    return dialog;
  }
  const diagnostic=modal('diagnostic-dialog','Diagnostic',`
    <div class="diagnostic-overview">
      <div class="diagnostic-overview-header"><strong data-summary>Mesures locales</strong><button type="button" class="app-modal-primary" data-reload>Actualiser les mesures</button></div>
      <p data-measurement></p>
      <div class="diagnostic-storage-bar" data-bar aria-hidden="true"></div>
      <ul class="diagnostic-storage-key" data-legend></ul>
    </div>
    ${disclosure('Application','<dl data-app></dl>',true)}
    ${disclosure('Base de données','<dl data-database></dl>'+disclosure('Familles et volumes','<div data-families class="diagnostic-table-wrap" role="region" aria-label="Familles et volumes" tabindex="0"></div>'),true)}
    ${disclosure('Stockage GEMAPI-App','<dl data-storage></dl><p data-photos></p>')}
    ${disclosure('Hydrométéorologie','<dl data-hydrometeo></dl>')}
    ${disclosure('Services externes','<dl data-services></dl><button type="button" class="app-modal-primary" data-probe>Vérifier la connectivité</button>')}
    ${disclosure('Couverture LiDAR','<p data-coverage-note></p><dl data-coverage></dl><button type="button" class="app-modal-primary" data-refresh>Actualiser le bilan</button>')}
    ${disclosure('Sauvegardes et infrastructure','<dl data-infrastructure></dl><dl data-certificate></dl>')}`);
  const management=modal('lidar-management-dialog','Gestion du LiDAR',`
    <section><h3>Préchargement serveur à 50 cm</h3><p>SE et AH dotés d’une emprise déclarée. Les blocs déjà valides sont réutilisés.</p><div class="app-modal-actions lidar-buffer-settings"><label>Tampon commun de haute précision (m) <input data-buffer type="number" min="0" max="100" step="any" disabled></label><button type="button" class="secondary" data-save-buffer disabled>Enregistrer le tampon</button></div><dl data-coverage></dl>
    <div class="app-modal-actions"><button type="button" data-refresh class="secondary">Actualiser</button><button type="button" data-estimate class="secondary">Estimer les besoins</button><button type="button" data-start disabled>Précharger</button></div></section>
    <section><h3>Progression</h3><progress data-progress max="1" value="0"></progress><dl data-task></dl>
    <div class="app-modal-actions"><button type="button" data-stop class="secondary" disabled>Interrompre</button></div></section>`);
  function rows(container, values) {
    container.replaceChildren();
    for (const [label,value] of values) {
      const dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=label; dd.textContent=String(value ?? 'Indisponible');container.append(dt,dd);
    }
  }
  function element(tag,text) {
    const node=document.createElement(tag);
    if (text != null) node.textContent=text;
    return node;
  }
  function notice(dialog,value) {dialog.querySelector('[data-status]').textContent=value;}
  function showFromSettings(dialog) {
    $('#interface-settings').close();
    dialog.showModal();
  }
  function services(values={}) {
    rows(diagnostic.querySelector('[data-services]'),Object.entries(labels).filter(([key])=>values[key]).map(([key,label])=>{
      const result=values[key], failure=result.last_failure;
      return [label,[statusLabels[result.status],result.check,result.checked_at && date(result.checked_at),
        result.latency_ms != null && `${format.format(result.latency_ms)} ms`,
        result.last_success_at && 'Dernier succès · '+date(result.last_success_at),
        failure && 'Dernier échec · '+[date(failure.checked_at),failure.check].filter(Boolean).join(' · ')].filter(Boolean).join(' · ')];
    }));
    const certificate=values.https_business;
    rows(diagnostic.querySelector('[data-certificate]'),[['Certificat HTTPS',
      [certificate && statusLabels[certificate.status],certificate?.check,
        certificate?.certificate_expires_at && 'Échéance · '+date(certificate.certificate_expires_at),
        certificate?.checked_at && 'Vérifié le '+date(certificate.checked_at)].filter(Boolean).join(' · ') || null]]);
  }
  function familyTable(families) {
    const host=diagnostic.querySelector('[data-families]');
    host.replaceChildren();
    if (!families.length) {
      host.append(element('p','Effectifs indisponibles.'));
      return;
    }
    const table=element('table'), head=table.createTHead().insertRow(), body=table.createTBody();
    const headers=['Famille','Total','Actifs','Archivés'];
    if (!rights.limited) headers.push('Tables','Index');
    for (const label of headers) {
      const th=element('th',label);th.scope='col';head.append(th);
    }
    for (const family of families) {
      const row=body.insertRow(), label=element('th',family.label);label.scope='row';row.append(label);
      const values=[family.count,family.active,family.archived].map(value=>value==null?'—':format.format(value));
      if (!rights.limited) values.push(bytes(family.table_bytes),bytes(family.index_bytes));
      for (const value of values) row.insertCell().textContent=value;
    }
    host.append(table);
  }
  function storageOverview(storage) {
    const bar=diagnostic.querySelector('[data-bar]'), legend=diagnostic.querySelector('[data-legend]');
    bar.replaceChildren();legend.replaceChildren();
    const groups=[
      ['database','PostgreSQL',['tables','indexes']],
      ['media','Photographies',['media']],
      ['cache','Caches',['cartography','lidar','environment']]
    ];
    for (const [kind,label,keys] of groups) {
      const measured=keys.filter(key=>storage[key].status==='measured');
      if (!measured.length) continue;
      const value=measured.reduce((sum,key)=>sum+storage[key].bytes,0);
      const item=element('li',`${label} · ${bytes(value)}${measured.length<keys.length?' · partiel':''}`);
      item.dataset.kind=kind;legend.append(item);
      if (value>0) {
        const segment=element('span');segment.dataset.kind=kind;
        segment.style.flexGrow=String(value);bar.append(segment);
      }
    }
  }
  function renderDiagnostic(data) {
    const app=data.application, storage=data.storage, infrastructure=data.infrastructure;
    diagnostic.querySelector('[data-summary]').textContent='Application et PostgreSQL disponibles';
    const partial=storage.total.status==='partial'?' · Mesure partielle':'';
    diagnostic.querySelector('[data-measurement]').textContent=`Stockage mesuré · ${bytes(storage.total.bytes)}${partial}`;
    storageOverview(storage);
    const uptime=app.uptime_seconds;
    rows(diagnostic.querySelector('[data-app]'),[['Version applicative',app.version],['Révision Git',app.revision],
      ['Construction frontend',app.build_id],['Durée du service HTTP',uptime==null?null:`${format.format(Math.floor(uptime/60))} min`]]);
    rows(diagnostic.querySelector('[data-database]'),[
      ['Modèle PostgreSQL',app.model && `${app.model} (${app.model_release})`],['Catalogue',app.compatible?'Conforme':'Incompatible'],
      ['Disponibilité','Disponible'],['Latence (SELECT 1)',app.sql_ms==null?null:`${format.format(app.sql_ms)} ms`],
      ['Version PostgreSQL',app.postgresql_version],['Version PostGIS',app.postgis_version],['SCR métier',app.srid && `EPSG:${app.srid}`]]);
    familyTable(app.families);
    rows(diagnostic.querySelector('[data-storage]'),Object.entries(storageLabels).map(([key,label],index)=>[
      label,bytes(storage[key].bytes)+(storage[key].status==='partial'?' · Partiel':'')+' · '+(index<3?'Persistant':'Régénérable')]));
    const media=storage.media;
    diagnostic.querySelector('[data-photos]').textContent=media.referenced_present==null?'Inventaire photographique indisponible.':
      [`Références disponibles : ${format.format(media.referenced_present)}`,
        `Manquantes : ${media.referenced_missing ?? 'indéterminé'}`,
        !data.limited && `Originaux à rapprocher : ${media.managed_unmatched ?? 'indéterminé'}`].filter(Boolean).join(' · ');
    const capacity=infrastructure.cache_capacity;
    rows(diagnostic.querySelector('[data-infrastructure]'),[['Dernière sauvegarde','Mesure indisponible'],
      ['Service de fonds',statusLabels[infrastructure.renderer.status] || 'Indisponible'],
      ['Budget des caches',bytes(capacity.capacity_bytes)],['Réserve des caches',bytes(capacity.reserve_bytes)],
      ['Capacité de cache disponible',bytes(capacity.available_bytes)]]);
    const hydro=diagnostic.querySelector('[data-hydrometeo]');
    hydro.closest('details').hidden=!data.hydrometeo;
    if(data.hydrometeo){
      const {sources,storage:archive,purge,backup,restore,error}=data.hydrometeo;
      const instant=t=>t?date(new Date(t*1000).toISOString()):'—';
      const lines=Object.entries(sources).map(([name,s])=>[name.toUpperCase(),[
        s.status, s.valid && 'Validité '+instant(s.valid), s.run && 'Production '+instant(s.run),
        s.success && 'Succès '+instant(s.success), s.attempt && 'Tentative '+instant(s.attempt),
        s.running && 'En cours', s.error && s.retry && 'Reprise '+instant(s.retry),
        s.present!=null && s.present+' enregistrements', s.invalid && s.invalid+' valeurs invalides',
        s.missing && s.missing+' créneaux manquants',s.revisions && s.revisions+' révisions',
        s.debt && s.debt+' en attente', s.calls && s.calls+' appels', s.hits && s.hits+' mutualisés',
        s.limited && s.limited+' limitations',s.quota && s.quota.used+' appels sur '+s.quota.window+' s'
      ].filter(Boolean).join(' · ')]);
      if(error)lines.push(['Collecte',error]);
      if(archive)lines.push(['Archive',bytes(archive.native)+' · WAL '+bytes(archive.wal)],
        ['Marge',bytes(archive.headroom)],['Purge',instant(purge)],['Copie',instant(backup)],['Restauration',instant(restore)]);
      rows(hydro,lines);
    }
    services(data.services);
    notice(diagnostic,`Mesures du ${date(data.checked_at)}.`);
  }
  function coverage(dialog,c) {
    rows(dialog.querySelector('[data-coverage]'),[
      ['SE admissibles / sans emprise',`${c.roots.SE.admissible} / ${c.roots.SE.sans_emprise}`],
      ['AH admissibles / sans emprise',`${c.roots.AH.admissible} / ${c.roots.AH.sans_emprise}`],
      ['Tampon commun',c.buffer_m==null?'—':`${format.format(c.buffer_m)} m`],['Surface utile',`${format.format(c.area_m2/10000)} ha`],['Blocs utiles',c.blocks],
      ['Blocs avec altitude',`${c.data} (dont ${c.partial_data} avec NoData)`],['Sans altitude',c.no_data],['Sans couverture connue',c.no_coverage],
      ['Manquants / invalides',`${c.missing} / ${c.invalid}`],['Couverture en blocs',c.block_coverage_percent==null?'—':`${c.block_coverage_percent} %`],
      ['Surface utile dans les blocs avec altitude',c.surface_in_data_blocks_percent==null?'—':`${c.surface_in_data_blocks_percent} %`],
      ['Volume Float32 natif',bytes(c.float32_bytes)],['GeoTIFF présents',bytes(c.stored_bytes)],
      ['Transfert restant estimé',bytes(c.estimated_transfer_bytes)],['Budget disponible',bytes(c.available_bytes)],['Bilan du',date(c.checked_at)]
    ]);
  }
  async function action(dialog, task) {
    if (busy || !context || standalone()) return;
    busy=true;updateButtons();
    const owner=context;
    notice(dialog,'Calcul en cours…');
    try {
      // Ne pas faire concourir une commande et la lecture périodique
      // sur la connexion PostgreSQL individuelle.
      await taskRead?.catch(()=>{});
      if(context===owner && dialog.open) await task(()=>context===owner && dialog.open);
    }
    catch (error) {if(context===owner && dialog.open)notice(dialog,error.message || 'Service indisponible.');}
    finally {busy=false;updateButtons();}
  }
  function updateButtons() {
    diagnostic.querySelector('[data-reload]').disabled=busy;
    for (const selector of ['[data-probe]','[data-refresh]']) {
      const button=diagnostic.querySelector(selector);
      button.hidden=!!rights.limited;
      button.disabled=busy;
    }
    const running=['running','stopping'].includes(state);
    management.querySelector('[data-refresh]').disabled=busy || running;
    management.querySelector('[data-estimate]').disabled=busy || running || !rights.preload;
    const start=management.querySelector('[data-start]');
    start.textContent=state==='paused'?'Reprendre':'Précharger';
    start.disabled=busy || running || !estimate?.fits || !rights.preload || state==='paused'&&!rights.control;
    management.querySelector('[data-stop]').disabled=busy || state!=='running' || !rights.control;
    const editable = !busy && !running && rights.preload && rights.control;
    management.querySelector('[data-buffer]').disabled=!editable;
    management.querySelector('[data-save-buffer]').disabled=!editable;
  }
  async function refreshTask(generation = pollGeneration) {
    if (generation !== pollGeneration || !management.open || !context || standalone()) return;
    if (busy) {
      timer=setTimeout(()=>refreshTask(generation),2000);
      return;
    }
    const owner=context, pending=request('/lidar/task');
    taskRead=pending;
    try {
      const job=await pending;
      if (generation!==pollGeneration || context!==owner || !management.open) return;
      if (state==='running' && job.state!=='running') estimate=null;
      state=job.state;
      const progress=management.querySelector('[data-progress]');
      progress.max=job.total || 1; progress.value=job.processed || 0;
      rows(management.querySelector('[data-task]'),[
        ['État',({idle:'Aucune tâche active',running:'En cours',stopping:'Interruption',paused:'Interrompu',completed:'Terminé'})[state] || state],
        ['Blocs traités',`${job.processed || 0} / ${job.total || 0}`],['Présents et validés',job.present || 0],
        ['Nouvellement acquis',job.acquired || 0],['Restants',Math.max(0,(job.total || 0)-(job.processed || 0))],
        ['Sans couverture / sans altitude',`${job.no_coverage || 0} / ${job.no_data || 0}`],['Erreurs',job.errors || 0],
        ['Requêtes IGN',job.requests || 0],['Volume transféré',bytes(job.transferred_bytes || 0)],['Bilan',job.message || 'Estimer les besoins permet également de reprendre après redémarrage.']]);
    } catch (error) {if(generation===pollGeneration && context===owner && management.open) notice(management,error.message);}
    finally {
      if(taskRead===pending)taskRead=null;
      updateButtons();
      if(generation===pollGeneration && management.open && context===owner)timer=setTimeout(()=>refreshTask(generation),2000);
    }
  }
  function clearDiagnostic() {
    diagnostic.querySelectorAll('dl,[data-families],[data-photos],[data-measurement],[data-bar],[data-legend]').forEach(node=>node.replaceChildren());
    diagnostic.querySelector('[data-summary]').textContent='Mesures locales';
    notice(diagnostic,'');
  }
  entry.onclick=()=>{
    if (!rights.read || standalone() || !context) return;
    clearDiagnostic();
    diagnostic.querySelector('[data-coverage-note]').textContent=rights.limited?'Bilan réservé aux comptes habilités.':'Bilan sur demande.';
    updateButtons();showFromSettings(diagnostic);void refreshDiagnostic();
  };
  const refreshDiagnostic=()=>action(diagnostic,async current=>{const data=await request('');if(current())renderDiagnostic(data);});
  diagnostic.querySelector('[data-reload]').onclick=refreshDiagnostic;
  diagnostic.querySelector('[data-probe]').onclick=()=>!rights.limited && action(diagnostic,async current=>{const data=await request('/services',{});if(current()){services(data);notice(diagnostic,'Connectivité vérifiée dans les limites indiquées.');}});
  diagnostic.querySelector('[data-refresh]').onclick=()=>!rights.limited && action(diagnostic,async current=>{const data=await request('/lidar/coverage');if(current()){coverage(diagnostic,data);diagnostic.querySelector('[data-coverage-note]').textContent='';notice(diagnostic,'Couverture en blocs, distincte de la surface utile.');}});
  manage.onclick=()=>{
    if ((!rights.preload && !rights.control)||standalone()||!context)return;
    estimate=null;management.querySelector('[data-coverage]').replaceChildren();showFromSettings(management);notice(management,'');updateButtons();void refreshTask();
    void action(management,async current=>{const data=await GemapiEditing.send('/api/lidar/policy');if(current()){management.querySelector('[data-buffer]').value=data.buffer_m;policyVersion=data.policy_version;notice(management,'');}});
  };
  management.querySelector('[data-save-buffer]').onclick=()=>action(management,async current=>{
    const field=management.querySelector('[data-buffer]');
    if (!field.reportValidity() || !Number.isFinite(field.valueAsNumber)) return;
    const updated=await request('/lidar/policy',{buffer_m:field.valueAsNumber});
    estimate=null;
    if(current()){
      field.value=updated.buffer_m;
      management.querySelector('[data-coverage]').replaceChildren();
      notice(management,'Tampon enregistré. Recalculer le bilan et actualiser les dossiers terrain concernés.');
    }
    if (policyVersion !== updated.policy_version) dispatchEvent(new Event('gemapi:patrimoine-lidar'));
    policyVersion=updated.policy_version;
  });
  management.querySelector('[data-estimate]').onclick=()=>action(management,async current=>{
    estimate=null;const data=await request('/lidar/estimate',{});if(current()){estimate=data;coverage(management,data);notice(management,data.fits?'Estimation à confirmer.':'Budget insuffisant ou indisponible.');}
  });
  management.querySelector('[data-refresh]').onclick=()=>action(management,async current=>{
    estimate=null;const data=await request('/lidar/coverage');if(current()){coverage(management,data);notice(management,'Bilan actualisé. Estimer les besoins pour lancer une acquisition.');}
  });
  management.querySelector('[data-start]').onclick=()=>action(management,async current=>{
    const data=await request('/lidar/start',{estimation:estimate.estimation});estimate=null;if(current()){state=data.state;notice(management,'Préchargement lancé côté serveur.');}
  });
  management.querySelector('[data-stop]').onclick=()=>action(management,async current=>{const data=await request('/lidar/stop',{});if(current()){state=data.state;estimate=null;notice(management,'Interruption demandée.');}});
  management.addEventListener('close',()=>{++pollGeneration;clearTimeout(timer);estimate=null;});
  async function session(account) {
    context=account?.context || null;rights={};entry.hidden=manage.hidden=true;estimate=null;
    if(diagnostic.open)diagnostic.close();if(management.open)management.close();
    clearDiagnostic();
    if(!context||standalone())return;
    const owner=context;
    try {const result=await request('/capabilities');if(context===owner&&!standalone()){rights=result;entry.hidden=!rights.read;manage.hidden=!(rights.preload||rights.control);}}
    catch { /* no permission is inferred from a failed request */ }
  }
  addEventListener('gemapi:session',event=>void session(event.detail));
  addEventListener('gemapi:local-map',()=>void session(null));
  matchMedia('(display-mode: standalone)').addEventListener('change',()=>void session(context?{context}:null));
})();
