/* Diagnostic read-only and server LiDAR management share the same coverage view. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const entry = $('[data-tool-action=diagnostic]'), manage = $('#open-lidar-management');
  const standalone = () => AppHeader.isStandalone(window);
  const request = (path, json) => GemapiEditing.send('/api/diagnostic'+path,
    json === undefined ? {} : {method:'POST',json});
  let rights = {}, context = null, estimate = null, state = 'idle', busy = false, timer, pollGeneration = 0, policyVersion = null, taskRead = null;
  const labels = {ign:'IGN WMTS',ign_lidar:'IGN LiDAR',hubeau:'Hub’Eau',infoclimat:'Infoclimat',arome:'AROME',arpege:'ARPEGE',
    vigicrues:'Vigicrues',topage:'TOPAGE',mistral:'Mistral AI',https_business:'Certificat HTTPS'};
  const statusLabels = {ok:'Disponible',error:'Indisponible',not_configured:'Non configuré',not_verified:'Non vérifié'};
  const format = new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1});
  function bytes(value) {
    if (value == null) return 'Indisponible';
    for (const [unit, scale] of [['Gio',2**30],['Mio',2**20],['Kio',1024]])
      if (value >= scale) return `${format.format(value/scale)} ${unit}`;
    return `${format.format(value)} octets`;
  }
  function date(value) { return value ? new Date(value).toLocaleString('fr-FR') : 'Non vérifié'; }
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
    <section><h3>Application et base de données</h3><dl data-app></dl></section>
    <section><h3>Stockage GEMAPI-App</h3><dl data-storage></dl><p data-photos></p></section>
    <section><h3>Services externes</h3><dl data-services></dl><button type="button" class="app-modal-primary" data-probe>Vérifier la connectivité</button></section>
    <section><h3>Couverture LiDAR</h3><dl data-coverage></dl><button type="button" class="app-modal-primary" data-refresh>Actualiser le bilan</button></section>`);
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
  function notice(dialog,value) {dialog.querySelector('[data-status]').textContent=value;}
  function services(values={}) {
    rows(diagnostic.querySelector('[data-services]'),Object.entries(labels).map(([key,label])=>{
      const result=values[key];return [label,result ? [statusLabels[result.status] || 'Non vérifié',result.check,result.checked_at ? date(result.checked_at) : null].filter(Boolean).join(' · ') : 'Non vérifié'];
    }));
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
  function open() {
    if (!rights.read || standalone() || !context) return;
    diagnostic.showModal();services();
    diagnostic.querySelector('[data-app]').replaceChildren();diagnostic.querySelector('[data-storage]').replaceChildren();
    diagnostic.querySelector('[data-coverage]').replaceChildren();diagnostic.querySelector('[data-photos]').textContent='';
    void action(diagnostic,async current=>{
      const data=await request('');if(!current())return;
      const app=data.application;
      rows(diagnostic.querySelector('[data-app]'),[['Version applicative',app.version],['Construction frontend',app.build_id],['Modèle PostgreSQL',`${app.model} (${app.model_release})`],['Catalogue',app.compatible?'Conforme':'Incompatible'],['SCR métier',`EPSG:${app.srid}`],['PostgreSQL',`Disponible · ${format.format(app.sql_ms)} ms (SELECT 1)`]]);
      const names={tables:'Tables',indexes:'Index',media:'Médias',cartography:'Caches cartographiques',lidar:'Cache LiDAR',environment:'Cache environnemental',total:'Total mesuré'};
      rows(diagnostic.querySelector('[data-storage]'),Object.entries(names).map(([key,label])=>[label,bytes(data.storage[key].bytes)+(data.storage[key].status==='partial'?' · Partiel':'')]));
      const media=data.storage.media;
      diagnostic.querySelector('[data-photos]').textContent=media.referenced_present==null?'Inventaire photographique indisponible.':`Références disponibles : ${media.referenced_present} · manquantes : ${media.referenced_missing ?? 'indéterminé'} · originaux gérés à rapprocher : ${media.managed_unmatched ?? 'indéterminé'}`;
      services(data.services);notice(diagnostic,`Mesures du ${date(data.checked_at)}. Bilan LiDAR sur demande.`);
    });
  }
  diagnostic.querySelector('[data-probe]').onclick=()=>action(diagnostic,async current=>{const data=await request('/services',{});if(current()){services(data);notice(diagnostic,'Connectivité vérifiée dans les limites indiquées.');}});
  diagnostic.querySelector('[data-refresh]').onclick=()=>action(diagnostic,async current=>{const data=await request('/lidar/coverage');if(current()){coverage(diagnostic,data);notice(diagnostic,'Couverture en blocs, distincte de la surface utile.');}});
  manage.onclick=()=>{
    if ((!rights.preload && !rights.control)||standalone()||!context)return;
    $('#interface-settings').close();estimate=null;management.querySelector('[data-coverage]').replaceChildren();management.showModal();notice(management,'');updateButtons();void refreshTask();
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
    if(!context||standalone())return;
    const owner=context;
    try {const result=await request('/capabilities');if(context===owner&&!standalone()){rights=result;entry.hidden=!rights.read;manage.hidden=!(rights.preload||rights.control);}}
    catch { /* no permission is inferred from a failed request */ }
  }
  addEventListener('gemapi:session',event=>void session(event.detail));
  addEventListener('gemapi:local-map',()=>void session(null));
  matchMedia('(display-mode: standalone)').addEventListener('change',()=>void session(context?{context}:null));
  window.GemapiDiagnostic={open};
})();
