'use strict';
// ROOMITY: navegación, componentes reutilizables y formularios.
const app = document.querySelector('#app');
const phoneFrame = document.querySelector('.phone-frame');
const fullscreenButton = document.querySelector('#present-fullscreen');
if (document.fullscreenEnabled) {
 fullscreenButton.hidden = false;
 fullscreenButton.addEventListener('click', async () => {
  try {
   if (document.fullscreenElement) await document.exitFullscreen();
   else await document.documentElement.requestFullscreen();
  } catch {
   toast('No se pudo cambiar el modo de pantalla completa.');
  }
 });
 document.addEventListener('fullscreenchange', () => {
  fullscreenButton.textContent = document.fullscreenElement ? 'Salir de pantalla completa' : 'Pantalla completa';
 });
}
let taskTab = 'pending', completedDay = 'all';
let state = {user:null}, page = 'login', params = {}, category = 'Todas', expenseTab = 'expenses', modal = null, busy = false;
const categories = ['Baño','Cocina','Salón','Otros'];
const statuses = ['Por hacer','Completado','Muy retrasado'];
const paths = {
 home:'<path d="M3 10 12 3l9 7v11h-7v-7h-4v7H3z"/><path d="M16 5V3h3v5"/>',
 tasks:'<path d="m15 3 6 6-7 7-6-6zM8 10l-5 5v6h6l5-5M3 17l4 4M6 13l5 5"/>',
 money:'<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M12 4v16M6 8h3m-3 4h3m-3 4h3m6-8h3m-3 4h3m-3 4h3"/>',
 user:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
 userplus:'<circle cx="8" cy="7" r="4"/><path d="M1 21v-2a7 7 0 0 1 14 0v2M19 8v8m-4-4h8"/>',
 cash:'<rect x="4" y="7" width="16" height="11" rx="2"/><path d="M7 7V4h15v11h-2M2 10H4m8 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z"/>',
 edit:'<path d="m15 5 4 4M4 16 16 4a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20H4z"/>',
 tick:'<path d="m4 12 5 5L20 6"/>',
 group:'<circle cx="12" cy="5" r="3"/><circle cx="5" cy="15" r="3"/><circle cx="19" cy="15" r="3"/><path d="M12 8v3l-5 2m5-2 5 2M1 22a4 4 0 0 1 8 0m6 0a4 4 0 0 1 8 0"/>',
 trash:'<path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6"/>',
 arrow:'<path d="m9 6 6 6-6 6"/>',
 copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>'
};
function icon(name, cls=''){return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||''}</svg>`;}
function esc(v=''){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
const money = n => new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(n/100);
const amountInput = n => (n/100).toFixed(2).replace('.',',');
function cents(value){let v=String(value).trim().replace(',','.'); if(!/^\d+(\.\d{1,2})?$/.test(v))return NaN; return Math.round(Number(v)*100);}
function today(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function dayLabel(value){if(value===today())return 'Hoy';return new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'long'}).format(new Date(value+'T12:00:00'));}
const person = id => state.members?.find(m=>m.id===id)?.name || 'Integrante';
const total = () => state.expenses.reduce((s,e)=>s+e.amount,0);
const me = () => state.balances.find(b=>b.id===state.user.id)?.balance || 0;
const flatName = flat => flat.name || flat.address;
const flatLocation = flat => flatName(flat)!==flat.address ? `${flat.address} · ${flat.city}` : flat.city;
function btn(label,action,style='',attrs=''){return `<button type="button" class="button ${style}" data-action="${action}" ${attrs}>${label}</button>`;}
function link(label,action,style='',attrs=''){return `<button type="button" class="link ${style}" data-action="${action}" ${attrs}>${label}</button>`;}
function field(label,key,value='',options={}){
 const {type='text',placeholder='',required=false,help='',autocomplete='',max=100}=options;
 return `<label class="field" data-field="${key}">${label}${required?' *':''}<input name="${key}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="${max}" ${autocomplete?`autocomplete="${autocomplete}"`:''} ${required?'required':''} ${type==='email'?'inputmode="email"':''} ${options.decimal?'inputmode="decimal"':''}><span class="field-error" hidden></span>${help?`<span class="field-help">${help}</span>`:''}</label>`;
}
function selectField(label,key,options,value,required=false){return `<label class="field" data-field="${key}">${label}${required?' *':''}<select name="${key}" ${required?'required':''}>${options.map(o=>`<option value="${esc(o.value)}" ${String(o.value)===String(value)?'selected':''}>${esc(o.label)}</option>`).join('')}</select><span class="field-error" hidden></span></label>`;}
function form(id,body,submit,cancel='',note=''){return `<form class="form" data-form="${id}" novalidate><div class="error" role="alert"></div>${body}<button class="button" type="submit">${submit}</button>${cancel?btn('Cancelar',cancel,'secondary'):''}${note?`<p class="muted tiny">${note}</p>`:''}</form>`;}
function notice(title,text){return `<div class="notice" role="status"><div><h3>${title}</h3><p>${text}</p></div>${icon('tick')}</div>`;}
function brand(large=false){return large?`<span class="brand large"><img src="/logo.png" alt="ROOMITY"></span>`:`<span class="brand"><img class="brand-symbol" src="/symbol.png" alt=""><img class="brand-wordmark" src="/wordmark.png" alt="ROOMITY"></span>`;}
function layout(title,body,nav='',extra=''){
 app.className='phone'+(nav?' with-nav':'');
 app.innerHTML=`<header class="header"><div class="top">${brand()}</div><div class="headrow"><h1>${title}</h1>${extra}</div></header><main class="content">${body}</main>${nav?`<nav class="nav" aria-label="Navegación principal">${[['home','Inicio','home'],['tasks','Tareas','tasks'],['expenses','Gastos','money'],['profile','Mi perfil','user']].map(([p,label,i])=>`<button type="button" data-action="nav" data-page="${p}" class="${nav===p?'active':''}" ${nav===p?'aria-current="page"':''}>${icon(i)}${label}</button>`).join('')}</nav>`:''}`;
}
function go(next,options={}){page=next;params=options;modal=null;render();app.scrollTop=0;window.scrollTo(0,0);}
function clearError(f){f.querySelector('.error').textContent='';f.querySelectorAll('.field.invalid').forEach(el=>{el.classList.remove('invalid');el.querySelector('.field-error').hidden=true;el.querySelector('input,select,textarea')?.removeAttribute('aria-invalid');});}
function error(f,message,key){if(!f){toast(message);return;}f.querySelector('.error').textContent=message;if(key){const el=f.querySelector(`[data-field="${key}"]`);if(el){el.classList.add('invalid');const err=el.querySelector('.field-error');err.textContent=message;err.hidden=false;el.querySelector('input,select,textarea')?.setAttribute('aria-invalid','true');el.querySelector('input,select,textarea')?.focus();}}}
function toast(msg){document.querySelector('.toast')?.remove();const el=document.createElement('div');el.className='toast';el.setAttribute('role','status');el.textContent=msg;phoneFrame.appendChild(el);setTimeout(()=>el.remove(),3500);}
async function request(action,data={}){const response=await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,flat_id:state.flat?.id??null,...data})});const result=await response.json();if(!response.ok)throw new Error(result.error||'No se ha podido guardar.');state=result.state;return result;}
async function refresh(){const r=await fetch('/api/state',{cache:'no-store'});if(!r.ok)throw new Error('No se pudo conectar con el servidor.');state=await r.json();}
async function perform(action,data,after,f=null,key=null){if(busy)return;busy=true;const button=f?.querySelector('[type=submit]');if(button)button.disabled=true;try{const result=await request(action,data);after?.(result);}catch(e){error(f,e.message||'No se pudo conectar con el servidor.',key);}finally{busy=false;if(button)button.disabled=false;}}
function empty(title,description){return `<div class="card"><h3>${title}</h3><p class="muted">${description}</p></div>`;}
function noFlatButton(){return btn('Crear o unirme a un piso','choose');}
function auth(){
 if(page==='login'){
  app.className='phone';app.innerHTML=`<div class="auth-status" aria-hidden="true"></div><main class="content auth">${brand(true)}<h1>Iniciar sesión</h1><p class="muted">Tu piso te espera. Accede a tu cuenta.</p>${form('login',field('Correo electrónico','email','',{type:'email',placeholder:'Tu correo electrónico',autocomplete:'email'})+field('Contraseña','password','',{type:'password',placeholder:'Introduce tu contraseña',autocomplete:'current-password',max:128})+link('¿Has olvidado tu contraseña?','reset'),'Iniciar sesión')}<div class="row"><span class="divider" style="flex:1"></span><span class="muted tiny">o prueba ROOMITY</span><span class="divider" style="flex:1"></span></div>${btn('Acceder a la cuenta de demostración','demo','secondary')}<p class="muted small">¿Aún no tienes una cuenta? ${link('Registrarse','register')}</p></main>`;return;
 }
 if(page==='register')layout('Regístrate',`<p class="muted">Crea tu cuenta para organizar la vida en tu piso.</p>${form('register',field('Nombre','name','',{placeholder:'Tu nombre',autocomplete:'name'})+field('Correo electrónico','email','',{type:'email',placeholder:'Tu correo electrónico',autocomplete:'email'})+field('N.º de teléfono','phone','',{type:'tel',placeholder:'Tu número de teléfono',autocomplete:'tel',max:30})+field('Contraseña','password','',{type:'password',placeholder:'Crea una contraseña',autocomplete:'new-password',max:128,help:'Mínimo 8 caracteres.'})+field('Confirmar contraseña','confirm','',{type:'password',placeholder:'Repite la contraseña',autocomplete:'new-password',max:128}),'Registrarse')}<p class="muted">¿Ya tienes una cuenta?</p>${btn('Iniciar sesión','login','secondary')}`);
 if(page==='reset')layout('Recuperar contraseña',`<p class="muted">Introduce el código de recuperación que guardaste al crear tu cuenta o en tu perfil.</p>${form('reset',field('Correo electrónico','email','',{type:'email'})+field('Código de recuperación','code','',{placeholder:'Código de 16 caracteres'})+field('Nueva contraseña','password','',{type:'password',max:128})+field('Confirmar contraseña','confirm','',{type:'password',max:128}),'Cambiar contraseña','login')}`);
}
function recoveryScreen(){layout('Código de recuperación',`<div class="card"><h3>Guarda este código</h3><p class="muted">Podrás recuperar tu contraseña si la olvidas. Solo se muestra una vez; guárdalo en un lugar seguro.</p><p class="code-display" id="recovery-code">${esc(params.code)}</p>${btn('Copiar código','copy-recovery','secondary')}</div>${btn('Continuar','recovery-next')}`);}
function choose(){
 layout('Mi piso',`<h2 class="title">¿Qué quieres hacer?</h2>
  <p class="muted">Crea un piso o únete al de tus compañeros.</p>
  <div class="card">${icon('home','option-icon')}<h3>Crear piso</h3><p class="muted">Empieza a organizar un nuevo piso.</p>${link('Crear piso','create-flat')}</div>
  <div class="card">${icon('userplus','option-icon')}<h3>Unirme a un piso</h3><p class="muted">Introduce el código para unirte a un piso.</p>${link('Unirme a un piso','join-flat')}</div>`,
  '',link(params.onboard?'Omitir':'Volver','leave-flat-chooser'));
}
function myFlats(){
 const cards=state.flats.map(flat=>{
  const active=flat.id===state.flat?.id;
  return `<article class="card${active?' outline':''}">
   <h2 class="title break">${esc(flatName(flat))}</h2>
   <p class="muted break">${esc(flatLocation(flat))}</p>
   <p class="muted tiny break">Código del piso: ${esc(flat.code)}</p>
   ${active?'<p class="green small strong">Piso activo</p>':btn('Entrar en este piso','switch-flat','secondary',`data-id="${flat.id}" aria-label="Entrar en ${esc(flatName(flat))}"`)}
  </article>`;
 }).join('');
 const back=params.back==='profile'?'profile':'home';
 layout('Mis pisos',`${cards||empty('Aún no tienes pisos','Crea un piso o únete al de tus compañeros.')}${noFlatButton()}`,back,link('Volver',back));
}
function flatForm(){let create=page==='create-flat';layout(create?'Crear piso':'Unirme a un piso',create?`<p class="muted">Prepara el espacio que compartirás con tus compañeros.</p>${form('create-flat',field('Nombre del piso (opcional)','name','',{placeholder:'Ej. Piso de estudiantes'})+field('Dirección del piso','address','',{placeholder:'Calle, número y piso',max:180})+field('Ciudad','city','',{placeholder:'Escribe la ciudad'})+field('Código postal','postal','',{placeholder:'Escribe el código postal',max:5})+field('Código para unirse al grupo','code','',{placeholder:'Crea un código para tu piso',max:24,help:'Crea un código de 4–24 letras, números o guiones que tus compañeros puedan usar.'}),'Crear','choose')}`:`<h2 class="title">Tu piso ya tiene un espacio en ROOMITY.</h2><p class="muted">Pide el código a uno de tus compañeros e introdúcelo aquí.</p>${form('join-flat',field('Código del piso','code','',{placeholder:'Introduce el código del piso'}),'Acceder','choose')}`);}
function home(){
 const name=state.flat?flatName(state.flat):'Ninguno';
 const title=`<button type="button" class="text-button active-flat-title" data-action="my-flats"><span>PISO ACTIVO: ${esc(name)}</span>${icon('arrow')}</button>`;
 if(!state.flat){layout(title,`<h2 class="title">Todavía no tienes un piso</h2><p class="muted">Puedes explorar la app y añadir tu piso cuando quieras.</p>${empty('Sin tareas pendientes','Únete o crea un piso para poder añadir una tarea.')}${empty('Sin gastos añadidos','Únete o crea un piso para compartir y registrar gastos.')}${empty('Lista de la compra vacía','Cuando tengas un piso, podrás organizar la compra juntos.')}${noFlatButton()}`,'home');return;}
 const next=state.tasks.find(t=>t.assignee===state.user.id&&t.status!=='Completado')||state.tasks.find(t=>t.status!=='Completado');const pending=state.shopping.filter(i=>!i.done);
 layout(title,`<p class="muted">Tu piso, de un vistazo.</p><div class="card blue"><div class="row"><span class="small">${me()>0?'Te deben':me()<0?'Tu saldo pendiente':'Estás al día'}</span>${icon('cash')}</div><div class="amount">${money(Math.abs(me()))}</div><p class="muted tiny">Piso compartido · ${state.members.map(m=>esc(m.name)).join(', ')}</p></div>${btn('Consultar gastos','expenses')}<h3 class="small">Lo que necesita tu atención</h3>${next?taskCard(next,true):empty('Sin tareas pendientes','No hay tareas de limpieza por hacer.')}${pending.length?`<div class="card"><h3>${pending.length} producto${pending.length===1?'':'s'} pendiente${pending.length===1?'':'s'}</h3><p class="muted break">${pending.map(x=>esc(x.name)).join(' · ')}</p>${link('Ver lista de la compra','shopping')}</div>`:`<div class="card"><h3>Lista de la compra</h3><p class="muted">No hay productos pendientes.</p>${link('Ver lista de la compra','shopping')}</div>`}`,'home');
}
function statusClass(s){return s==='Completado'?'green':s==='Muy retrasado'?'red':'';}
function cardClass(s){return s==='Completado'?'green-card':s==='Muy retrasado'?'red-card':'';}
function check(t,type){return `<button class="check ${t.status==='Completado'?'checked':''}" type="button" aria-label="${t.status==='Completado'?'Marcar como pendiente':'Marcar como completado'}" aria-pressed="${t.status==='Completado'}" data-action="toggle-status" data-type="${type}" data-id="${t.id}"></button>`;}
function statusButton(t,type){return `<button class="status ${statusClass(t.status)}" data-action="status" data-type="${type}" data-id="${t.id}">${esc(t.status)} ▾</button>`;}
function taskCard(t,homeCard=false){return `<article class="card outline ${cardClass(t.status)}"><div class="row"><button class="text-button" data-action="task-detail" data-id="${t.id}">${homeCard?'<p class="tiny">Próxima tarea</p>':''}<h3>${esc(t.name)}</h3></button>${check(t,'task')}</div><p class="muted">${esc(person(t.assignee))}${t.status!=='Completado'?` · ${dayLabel(t.due)}`:''}</p><div class="row">${statusButton(t,'task')}<span class="tiny blue-text">${esc(t.category)}</span></div></article>`;}
const completedDateLabel = day => day === 'unknown' ? 'Sin fecha registrada'
 : new Intl.DateTimeFormat('es-ES',{dateStyle:'full'}).format(new Date(day+'T12:00:00'));

function completedTasks(){
 const groups = new Map();
 const completed = state.tasks.filter(t=>t.status==='Completado')
  .sort((a,b)=>(b.completedOn||'').localeCompare(a.completedOn||'')||b.id-a.id);
 for(const task of completed){
  const day=task.completedOn||'unknown';
  if(!groups.has(day))groups.set(day,[]);
  groups.get(day).push(task);
 }
 if(!groups.size)return empty('Aún no hay tareas realizadas','Por ejemplo, al completar «Limpiar la cocina», aparecerá aquí bajo la fecha de ese día.');
 if(completedDay!=='all'&&!groups.has(completedDay))completedDay='all';
 const options=[{value:'all',label:'Todos los días'},...[...groups.keys()].map(day=>({value:day,label:completedDateLabel(day)}))];
 return selectField('Filtrar por día','completed-day',options,completedDay)
  + [...groups].filter(([day])=>completedDay==='all'||completedDay===day).map(([day,tasks])=>`
   <section aria-label="${esc(completedDateLabel(day))}"><h2 class="title">${esc(completedDateLabel(day))}</h2>
   ${tasks.map(t=>taskCard(t)).join('')}</section>`).join('');
}

function tasks(){
 if(!state.flat){layout('Tareas del piso',`${empty('Aún no hay tareas','Únete o crea un piso para poder añadir una tarea.')}${noFlatButton()}`,'tasks');return;}
 const tabs=`<div class="tabs" role="group" aria-label="Estado de las tareas">
  ${[['pending','Pendientes'],['done','Tareas realizadas']].map(([value,label])=>`<button type="button" class="${taskTab===value?'active':''}" data-action="task-tab" data-tab="${value}" aria-pressed="${taskTab===value}">${label}</button>`).join('')}
 </div>`;
 if(taskTab==='done'){layout('Tareas del piso',tabs+completedTasks(),'tasks');return;}
 const visible=state.tasks.filter(t=>t.status!=='Completado'&&(category==='Todas'||t.category===category));
 layout('Tareas del piso',tabs+`<h2 class="title">Pendientes (${visible.length})</h2><p class="muted tiny">Filtrar por etiquetas</p>
  <div class="chips">${['Todas',...categories].map(c=>`<button class="chip ${c===category?'active':''}" data-action="filter" data-category="${c}" aria-pressed="${c===category}">${c}</button>`).join('')}</div>
  ${visible.length?visible.map(t=>taskCard(t)).join(''):empty('Aún no hay tareas pendientes','No hay tareas pendientes en esta categoría.')}
  ${btn('Añadir tarea','task-new')}`,'tasks');
}
function taskForm(){const t=params.id?state.tasks.find(t=>t.id===params.id):null;if(params.id&&!t){go('tasks');return;}const editing=!!t;const options=state.members.map(m=>({value:m.id,label:m.name}));const fields=field('Nombre de la tarea','name',t?.name||'',{placeholder:'Ej. Limpiar el salón',required:true})+selectField('Responsable','assignee',options,t?.assignee||state.user.id,true)+field('Fecha','due',t?.due||today(),{type:'date',required:true})+selectField('Etiqueta','category',categories.map(c=>({value:c,label:c})),t?.category||(category==='Todas'?'Otros':category))+`<label class="field" data-field="description">Descripción (opcional)<textarea name="description" placeholder="Añade los detalles de la tarea" maxlength="1000">${esc(t?.description||'')}</textarea><span class="field-error" hidden></span></label>`;
 layout(editing?'Editar tarea':'Nueva tarea',`<p class="muted">${editing?'Modifica los datos de esta tarea.':'Asigna una tarea a alguien del piso.'}</p>${editing?'':'<p class="muted tiny">Los campos con * son obligatorios.</p>'}${form('task',fields,editing?'Guardar cambios':'Guardar tarea','cancel-task',editing?'Al cancelar, se conservan los datos anteriores.':'La tarea se compartirá con tu piso.')}`,'tasks');}
function taskDetail(){const t=state.tasks.find(t=>t.id===params.id);if(!t){go('tasks');return;}layout('Detalle de tarea',`${params.success?notice(params.success,params.success==='Tarea creada'?'La tarea se ha añadido a las pendientes del piso.':'La tarea se ha actualizado para todo el piso.'):''}<div class="card outline ${cardClass(t.status)}"><div class="row"><h2 class="title">${esc(t.name)}</h2>${check(t,'task')}</div>${statusButton(t,'task')}<div><p class="detail-label">Responsable</p><p>${esc(person(t.assignee))}</p></div><div><p class="detail-label">Fecha</p><p>${dayLabel(t.due)} · ${esc(t.due.slice(0,4))}</p></div><div><p class="detail-label">Etiqueta</p><p>${esc(t.category)}</p></div><div><p class="detail-label">Descripción</p><p class="break">${esc(t.description||'Sin descripción')}</p></div></div>${t.shoppingReminder?btn('Abrir lista de la compra','shopping'):''}${btn('Editar tarea','task-edit','',`data-id="${t.id}"`)}${btn('Volver a tareas','tasks','secondary')}<p class="muted tiny">Los cambios son visibles para todos los compañeros.</p>`,'tasks');}
function expenseCard(e,detail=false){return `<article class="card outline ${cardClass(e.status)}"><div class="row">${detail?`<h3>${esc(e.concept)}</h3>`:`<button class="text-button" data-action="expense-detail" data-id="${e.id}"><h3>${esc(e.concept)} - ${money(e.amount)}</h3></button>`}</div>${detail?`<div class="amount">${money(e.amount)}</div>`:''}<div class="row"><p class="muted tiny">Pagado por ${esc(person(e.payer))} · ${dayLabel(e.day)}</p><span class="small strong ${statusClass(e.status)}">${esc(e.status)}</span></div>${detail?`<p class="small strong">Reparto a partes iguales</p>${e.shares.map(s=>`<p class="small">${esc(person(s.user_id))} · ${money(s.amount)}${s.user_id===e.payer?' · Pagó el gasto':s.pending?' · Pendiente '+money(s.pending):' · Liquidado'}</p>`).join('')}`:''}</article>`;}
function paymentCard(payment){
 const sender=esc(person(payment.sender)), receiver=esc(person(payment.receiver));
 const amount=money(payment.amount);
 const reversed=!!payment.reversedOn;
 return `<article class="card" data-payment-id="${payment.id}"${reversed?' tabindex="-1"':''}>
  <div class="row"><span class="small break">${sender} → ${receiver}</span><strong class="${reversed?'muted':'green'}">${amount}</strong></div>
  <p class="muted tiny">${dayLabel(payment.day)}${payment.simulated?' · Bizum simulado':''}</p>
  ${reversed?'<p class="muted small strong">Revertido</p>':btn('Revertir','reverse-payment','secondary',`data-id="${payment.id}" aria-label="Revertir pago de ${sender} a ${receiver} por ${amount}"`)}
 </article>`;
}
function expenses(){if(!state.flat){layout('Gastos del piso',`<h2 class="title">Gastos (0)</h2>${empty('Sin gastos añadidos','Únete o crea un piso para poder añadir un gasto y repartirlo con tus compañeros.')}${noFlatButton()}`,'expenses');return;}
 let body=`<div class="tabs"><button class="${expenseTab==='expenses'?'active':''}" data-action="tab" data-tab="expenses" aria-pressed="${expenseTab==='expenses'}">Gastos</button><button class="${expenseTab==='balances'?'active':''}" data-action="tab" data-tab="balances" aria-pressed="${expenseTab==='balances'}">Balances</button></div><div class="card blue"><div class="row"><span class="small">Gasto general</span>${icon('cash')}</div><div class="amount">${money(total())}</div><p class="muted tiny">${state.expenses.length} gastos · Reparto a partes iguales</p></div>`;
 if(expenseTab==='expenses'){body+=btn('Añadir gasto','expense-new')+'<h2 class="title">Movimientos</h2>'+(state.expenses.length?state.expenses.map(e=>expenseCard(e)).join(''):empty('Sin movimientos','Todavía no se ha registrado ningún gasto.'));body+='<p class="muted tiny">Los gastos con pagos pendientes pasan a «Muy retrasado» al cabo de cinco días.</p>';}
 else {body+='<h3 class="small">Balance por integrante</h3><div>'+state.balances.map(b=>`<div class="balance"><div class="row ${b.balance>0?'green':b.balance<0?'red':'blue-text'}"><strong>${esc(b.name)}</strong><strong>${b.balance>0?'Le deben '+money(b.balance):b.balance<0?'Debe '+money(-b.balance):'Al día'}</strong></div><p class="muted">Pagó ${money(b.paid)} · Le toca ${money(b.share)}</p></div>`).join('')+'</div><p class="muted tiny">Verde: le deben · Azul: al día · Rojo: debe</p>'+(state.balances.some(b=>b.balance<0)?btn('Pagar o registrar un pago','payment'):'<p class="green small">Todos los saldos están al día.</p>')+'<p class="muted tiny">Puedes simular un Bizum o registrar un pago ya realizado.</p>';if(state.payments.length)body+='<h3>Pagos registrados</h3>'+state.payments.map(paymentCard).join('');}
 layout('Gastos del piso',body,'expenses');}
function expenseForm(){const e=params.id?state.expenses.find(e=>e.id===params.id):null;if(params.id&&!e){go('expenses');return;}const editing=!!e;const members=e?e.shares.map(s=>s.user_id):state.members.map(m=>m.id);const fields=field('Concepto','concept',e?.concept||'',{placeholder:'Ej. Compra común'})+field('Importe','amount',e?amountInput(e.amount):'',{placeholder:'0,00 €',decimal:true,max:12})+selectField('Pagado por','payer',state.members.map(m=>({value:m.id,label:m.name})),e?.payer||state.user.id)+`<div class="card" data-field="members"><div class="row"><span class="small strong">Repartir entre</span><span class="blue-text">${icon('group')}</span></div><p class="small" id="split-names"></p><p class="muted tiny" id="split-preview"></p>${link('Seleccionar integrantes','choose-members')}<input type="hidden" name="members" value="${members.join(',')}"><span class="field-error" hidden></span></div>`;
 layout(editing?'Editar gasto':'Añadir gasto',`<p class="muted">${editing?'Modifica los datos de este gasto.':'Registra y reparte el gasto del piso.'}</p>${form('expense',fields,editing?'Guardar cambios':'Guardar gasto','cancel-expense',editing?'Al cancelar, se conservan los datos anteriores.':'')}`,'expenses');updateSplit();}
function updateSplit(){const f=app.querySelector('[data-form=expense]');if(!f)return;const ids=f.elements.members.value.split(',').filter(Boolean).map(Number), amount=cents(f.elements.amount.value);f.querySelector('#split-names').textContent=ids.map(person).join(' · ')||'Ningún integrante seleccionado';f.querySelector('#split-preview').textContent=ids.length&&amount>0?`A partes iguales: ${money(Math.floor(amount/ids.length))}${amount%ids.length?'–'+money(Math.ceil(amount/ids.length)):''} por persona`:'El reparto se calculará al introducir el importe.';}
function expenseDetail(){const e=state.expenses.find(e=>e.id===params.id);if(!e){go('expenses');return;}layout(params.success==='Gasto guardado'?'Gasto registrado':params.success?'Gasto actualizado':'Detalle del gasto',`${params.success?notice(params.success,params.success==='Gasto guardado'?'La compra se ha añadido a los movimientos del piso.':'El gasto y su reparto se han actualizado.'):''}${expenseCard(e,true)}${e.pending?'<p class="small">Pendiente de reembolso: '+money(e.pending)+'</p>':e.status==='Completado'?'':'<p class="muted">No queda ningún importe por abonar en este movimiento.</p>'}${e.shares.some(s=>s.user_id===state.user.id&&s.pending>0)?btn('Simular pago por Bizum','expense-bizum','',`data-id="${e.id}"`):''}${params.success?btn('Volver a gastos','expense-list')+btn('Editar gasto','expense-edit','secondary',`data-id="${e.id}"`):btn('Editar gasto','expense-edit','',`data-id="${e.id}"`)+btn('Añadir gasto','expense-new','secondary')+btn('Volver a gastos','expense-list','secondary')}`,'expenses');}
function payment(){const debtors=state.balances.filter(b=>b.balance<0), creditors=state.balances.filter(b=>b.balance>0);if(!debtors.length||!creditors.length){go('expenses');return;}const sender=debtors.find(b=>b.id===state.user.id)||debtors[0],receiver=creditors[0];layout('Pagar o registrar un pago',`<p class="muted">Selecciona a quién se devuelve el dinero y cuánto.</p>${form('payment',selectField('Quién paga','sender',debtors.map(b=>({value:b.id,label:b.name})),sender.id)+selectField('Quién recibe','receiver',creditors.map(b=>({value:b.id,label:b.name})),receiver.id)+field('Importe','amount',amountInput(Math.min(-sender.balance,receiver.balance)),{decimal:true})+'<p class="muted tiny" id="payment-limit"></p>','Continuar','balance-list')}`,'expenses');updatePayment(false);}
function updatePayment(reset=true){const f=app.querySelector('[data-form=payment]');if(!f)return;const s=state.balances.find(b=>b.id===Number(f.elements.sender.value)),r=state.balances.find(b=>b.id===Number(f.elements.receiver.value));const max=Math.min(-s.balance,r.balance);f.querySelector('#payment-limit').textContent='Importe máximo: '+money(max);if(reset)f.elements.amount.value=amountInput(max);}
function paymentDone(){
 const title=params.simulated?'Bizum simulado':'Pago registrado';
 layout(title,`<div class="card"><p class="small">${esc(person(params.sender))} paga a ${esc(person(params.receiver))}</p>
 <p class="amount blue-text">${money(params.amount)}</p>
 <p class="muted">${params.simulated?'La simulación se registró en ROOMITY. No se ha movido dinero.':'El pago se ha registrado y los saldos se han actualizado.'}</p>
 ${params.expense_id?btn('Volver al gasto','expense-detail','',`data-id="${params.expense_id}"`):btn('Volver al balance','balance-list')}</div>`,'expenses');
}
function profile(){const u=state.user;layout('Mi perfil',`<div class="card blue"><div class="row"><p class="small">Tu cuenta</p>${icon('user')}</div><div class="profile-name">${esc(u.name)}</div><p class="muted tiny">Gestiona tus datos y tu cuenta.</p></div><h3 class="small">Datos personales</h3><div class="card"><p class="small strong">Nombre</p><p class="muted">${esc(u.name)}</p></div><div class="card"><p class="small strong">Correo electrónico</p><p class="muted break">${esc(u.email)}</p></div>${u.phone?`<div class="card"><p class="small strong">N.º de teléfono</p><p class="muted">${esc(u.phone)}</p></div>`:''}${btn('Editar perfil '+icon('edit'),'profile-edit')}${btn('Cambiar contraseña','password','secondary')}${btn('Mis pisos','my-flats','secondary')}${btn('Crear o unirme a un piso','choose','secondary')}${state.flat?`<div class="card"><h3>Piso activo</h3><p class="small strong break">${esc(flatName(state.flat))}</p><p class="muted break">${esc(flatLocation(state.flat))}</p><p class="small">Código para compartir</p><div class="row"><strong class="code-display">${esc(state.flat.code)}</strong>${link('Copiar','copy-flat')}</div><p class="muted tiny">Integrantes: ${state.members.map(m=>esc(m.name)).join(', ')}</p></div>`:''}${btn('Código de recuperación','recovery-new','secondary')}${btn('Cerrar sesión','logout','secondary')}`,'profile');}
function profileForm(){const u=state.user;const body=page==='profile-edit'?form('profile',field('Nombre','name',u.name)+field('Correo electrónico','email',u.email,{type:'email'})+field('N.º de teléfono','phone',u.phone,{type:'tel',max:30}),'Guardar cambios','profile'):page==='password'?form('password',field('Contraseña actual','current','',{type:'password',max:128})+field('Nueva contraseña','password','',{type:'password',max:128,help:'Mínimo 8 caracteres.'})+field('Confirmar contraseña','confirm','',{type:'password',max:128}),'Guardar cambios','profile'):form('recovery',field('Contraseña actual','current','',{type:'password',max:128}),'Generar código','profile');layout(page==='profile-edit'?'Editar perfil':page==='password'?'Cambiar contraseña':'Código de recuperación',`<p class="muted">${page==='profile-edit'?'Modifica tus datos personales.':page==='password'?'Introduce tu contraseña actual y la nueva.':'Al generar un código nuevo, el anterior deja de funcionar.'}</p>${body}`,'profile');}
function shopping(){if(!state.flat){go('home');return;}const reminder=state.tasks.find(t=>t.shoppingReminder&&t.status!=='Completado');layout('Lista de la compra',`<p class="muted">Añade productos y marca lo que ya se ha comprado.</p>${reminder?btn('Ver recordatorio en tareas','task-detail','secondary',`data-id="${reminder.id}"`):btn('Añadir lista a tareas','shopping-reminder')}<form class="form" data-form="shopping" novalidate><div class="error" role="alert"></div><div class="inline-form">${field('Nuevo producto','name','',{placeholder:'Ej. Detergente'})}<button class="button" type="submit">Añadir</button></div></form><h3>Productos (${state.shopping.filter(i=>!i.done).length} pendientes)</h3>${state.shopping.length?state.shopping.map(i=>`<div class="card"><div class="row"><button class="check ${i.done?'checked':''}" data-action="shopping-toggle" data-id="${i.id}" aria-label="${i.done?'Marcar como pendiente':'Marcar como comprado'}" aria-pressed="${!!i.done}"></button><span class="shopping-name ${i.done?'done':''}" style="flex:1;overflow-wrap:anywhere">${esc(i.name)}</span><button class="danger-icon" data-action="shopping-delete" data-id="${i.id}" aria-label="Eliminar ${esc(i.name)}">${icon('trash')}</button></div></div>`).join(''):empty('Lista de la compra vacía','Añade el primer producto que necesitéis.')}${btn('Volver a inicio','home','secondary')}`,'home');}
function render(){if(!state.user){if(!['login','register','reset'].includes(page))page='login';auth();return;}switch(page){case 'recovery-screen':recoveryScreen();break;case 'choose':choose();break;case 'my-flats':myFlats();break;case 'create-flat':case 'join-flat':flatForm();break;case 'home':home();break;case 'tasks':tasks();break;case 'task-form':taskForm();break;case 'task-detail':taskDetail();break;case 'expenses':expenses();break;case 'expense-form':expenseForm();break;case 'expense-detail':expenseDetail();break;case 'payment':payment();break;case 'payment-done':paymentDone();break;case 'profile':profile();break;case 'profile-edit':case 'password':case 'recovery-new':profileForm();break;case 'shopping':shopping();break;default:go('home');}}
function openModal(title,body){document.querySelector('.modal-backdrop')?.remove();const el=document.createElement('div');el.className='modal-backdrop';el.innerHTML=`<section class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2 class="title">${title}</h2>${body}</section>`;app.append(el);el.querySelector('button,input')?.focus();}
function closeModal(){document.querySelector('.modal-backdrop')?.remove();modal=null;}
function stateModal(type,id){modal={type,id};openModal('Cambiar estado',`<p class="muted small">Selecciona un estado.</p>${statuses.map((s,i)=>btn(s,'set-status',['soft-btn','green-btn','red-btn'][i],`data-status="${s}"`)).join('')}${btn('Cancelar','close-modal','secondary')}`);}
function membersModal(){const selected=app.querySelector('[name=members]').value.split(',').map(Number);openModal('Repartir entre',`<p class="muted">Selecciona los integrantes que comparten este gasto.</p><div>${state.members.map(m=>`<label class="checkbox-row"><input type="checkbox" value="${m.id}" ${selected.includes(m.id)?'checked':''}>${esc(m.name)}</label>`).join('')}</div>${btn('Aplicar reparto','apply-members')}${btn('Cancelar','close-modal','secondary')}`);}
function paymentPortal(data, simulation=false){
 modal = data;
 openModal(simulation?'Bizum de prueba':'Registrar un pago',`
  <p class="small"><strong>De</strong> ${esc(person(data.sender))}</p>
  <p class="small"><strong>Para</strong> ${esc(person(data.receiver))}</p>
  <p class="amount blue-text">${money(data.amount)}</p>
  ${simulation?`
   <p class="muted">Pago de prueba. Al confirmar, el importe quedará registrado en ROOMITY como Bizum simulado. No se moverá dinero.</p>
   ${btn('Confirmar Bizum simulado','confirm-bizum')}`:`
   ${data.sender===state.user.id?btn('Simular pago por Bizum','preview-bizum'):''}
   <p class="muted">Usa «Registrar pago realizado» si el dinero ya se ha enviado.</p>
   ${btn('Registrar pago realizado','confirm-payment','secondary')}`}
  ${btn('Volver','close-modal','secondary')}`);
}
async function copyText(value){try{await navigator.clipboard.writeText(value);toast('Código copiado.');}catch{const t=document.createElement('textarea');t.value=value;t.style.position='fixed';t.style.opacity='0';document.body.append(t);t.select();const ok=document.execCommand('copy');t.remove();toast(ok?'Código copiado.':'No se pudo copiar. Puedes seleccionar el código manualmente.');}}
async function navigate(next,options={}){if(!state.user){go('login');return;}try{await refresh();if(!state.user){go('login');return;}if(next==='tasks'){category='Todas';taskTab='pending';completedDay='all';}if(next==='expenses')expenseTab='expenses';go(next,options);}catch(e){toast(e.message);}}
async function changeStatus(type,id,status){
 await perform(type+'_status',{id,status},()=>{
  if(type==='task'&&status==='Completado'){
   taskTab='done';
   completedDay='all';
   go('tasks');
  }else{
   closeModal();
   render();
  }
 });
}
app.addEventListener('click',async ev=>{
 const b=ev.target.closest('[data-action]');if(!b||busy)return;const a=b.dataset.action,id=Number(b.dataset.id),type=b.dataset.type;
 if(a==='nav'){await navigate(b.dataset.page);return;}
 if(['login','register','reset','home','tasks','expenses','profile','profile-edit','password','recovery-new','shopping'].includes(a)){if(a==='expenses')expenseTab='expenses';go(a);return;}
 switch(a){
  case 'demo':await perform('login',{email:'alejandro@example.com',password:'Roomity2026'},()=>go('home'),app.querySelector('form'));break;
  case 'my-flats':await navigate('my-flats',{back:page==='profile'?'profile':'home'});break;
  case 'choose':go('choose',{...params,returnPage:page==='create-flat'||page==='join-flat'?params.returnPage:page});break;
  case 'leave-flat-chooser':go(params.onboard?'home':params.returnPage||'home',{back:params.back});break;
  case 'create-flat':case 'join-flat':go(a,params);break;
  case 'switch-flat':await perform('switch_flat',{id},()=>{category='Todas';taskTab='pending';completedDay='all';expenseTab='expenses';go('home');});break;
  case 'recovery-next':go(params.next||'profile',params.next==='choose'?{onboard:true}:{});break;
  case 'copy-recovery':copyText(params.code);break;
  case 'copy-flat':copyText(state.flat.code);break;
  case 'logout':openModal('¿Cerrar sesión?',`<p class="muted">Podrás volver a acceder con tu cuenta.</p>${btn('Cerrar sesión','confirm-logout')}${btn('Cancelar','close-modal','secondary')}`);break;
  case 'confirm-logout':await perform('logout',{},()=>{category='Todas';expenseTab='expenses';go('login');});break;
  case 'task-tab':taskTab=b.dataset.tab;render();break;
  case 'filter':category=b.dataset.category;render();break;
  case 'task-new':go('task-form');break;
  case 'task-edit':go('task-form',{id});break;
  case 'task-detail':go('task-detail',{id});break;
  case 'cancel-task':params.id?go('task-detail',{id:params.id}):go('tasks');break;
  case 'toggle-status':{
   const item=(type==='task'?state.tasks:state.expenses).find(t=>t.id===id);
   if(item)await changeStatus(type,id,item.status==='Completado'?'Por hacer':'Completado');
   break;
  }
  case 'status':stateModal(type,id);break;
  case 'set-status':await changeStatus(modal.type,modal.id,b.dataset.status);break;
  case 'tab':expenseTab=b.dataset.tab;try{await refresh();if(!state.user)go('login');else render();}catch(e){toast(e.message);}break;
  case 'expense-new':go('expense-form');break;
  case 'expense-edit':go('expense-form',{id});break;
  case 'expense-detail':go('expense-detail',{id});break;
  case 'expense-list':expenseTab='expenses';go('expenses');break;
  case 'cancel-expense':params.id?go('expense-detail',{id:params.id}):go('expenses');break;
  case 'choose-members':membersModal();break;
  case 'apply-members':{const ids=[...app.querySelectorAll('.modal input:checked')].map(e=>e.value);if(!ids.length){toast('Selecciona al menos un integrante.');break;}app.querySelector('[name=members]').value=ids.join(',');closeModal();updateSplit();break;}
  case 'payment':go('payment');break;
  case 'balance-list':expenseTab='balances';go('expenses');break;
  case 'expense-bizum':{
   const expense=state.expenses.find(e=>e.id===id);
   const share=expense?.shares.find(s=>s.user_id===state.user.id);
   if(share?.pending>0)paymentPortal({expense_id:id,sender:state.user.id,receiver:expense.payer,amount:share.pending,simulation_id:crypto.randomUUID()},true);
   break;
  }
  case 'preview-bizum':paymentPortal({...modal,simulation_id:crypto.randomUUID()},true);break;
  case 'confirm-bizum':{
   const data=modal;
   await perform('simulate_bizum',data,()=>go('payment-done',{...data,simulated:true}));
   break;
  }
  case 'confirm-payment':{const data=modal;await perform('payment',data,()=>go('payment-done',data));break;}
  case 'reverse-payment':{
   const payment=state.payments.find(p=>p.id===id);
   if(!payment||payment.reversedOn||!state.flat)break;
   modal={id,flat_id:state.flat.id};
   openModal('¿Revertir este pago?',`
    <p class="small break">${esc(person(payment.sender))} → ${esc(person(payment.receiver))} · ${money(payment.amount)}</p>
    <p class="muted">Se actualizarán los saldos del piso. El pago quedará marcado como revertido en el historial.</p>
    ${payment.simulated?'':'<p class="muted">Si el dinero ya se envió, su devolución se gestiona fuera de ROOMITY.</p>'}
    ${btn('Cancelar','close-modal','secondary')}${btn('Revertir pago','confirm-reverse-payment','danger')}`);
   break;
  }
  case 'confirm-reverse-payment':{
   const payment=modal;
   await perform('reverse_payment',payment,()=>{
    expenseTab='balances';
    go('expenses');
    app.querySelector(`[data-payment-id="${payment.id}"]`)?.focus();
    toast('Pago revertido. Se han actualizado los saldos.');
   });
   break;
  }
  case 'shopping-reminder':
   await perform('add_shopping_reminder',{},({id,alreadyPending})=>{
    category='Todas';
    taskTab='pending';
    go('task-detail',{id,success:alreadyPending?null:'Tarea creada'});
   });
   break;
  case 'shopping-toggle':await perform('toggle_shopping',{id},()=>render());break;
  case 'shopping-delete':modal={id};openModal('Eliminar producto',`<p class="muted">¿Quieres eliminar este producto de la lista?</p>${btn('Eliminar','confirm-delete','danger')}${btn('Cancelar','close-modal','secondary')}`);break;
  case 'confirm-delete':await perform('delete_shopping',{id:modal.id},()=>{closeModal();render();});break;
  case 'close-modal':closeModal();break;
 }
});
app.addEventListener('input',ev=>{if(ev.target.closest('[data-form=expense]')&&ev.target.name==='amount')updateSplit();});
app.addEventListener('change',ev=>{if(ev.target.name==='completed-day'){completedDay=ev.target.value;render();app.querySelector('[name=completed-day]')?.focus();return;}if(ev.target.closest('[data-form=payment]')&&['sender','receiver'].includes(ev.target.name))updatePayment();});
app.addEventListener('submit',async ev=>{
 const f=ev.target.closest('[data-form]');if(!f)return;ev.preventDefault();if(busy)return;clearError(f);const v=Object.fromEntries(new FormData(f)),kind=f.dataset.form;
 const fail=(message,key)=>error(f,message,key);const required=(key,msg)=>{if(!String(v[key]||'').trim()){fail(msg,key);return false;}return true;};
 if(['login','register','reset','profile'].includes(kind)&&!/^\S+@\S+\.\S+$/.test(v.email)){fail('Introduce un correo electrónico válido.','email');return;}
 if(['register','reset','password'].includes(kind)){if(v.password.length<8){fail('La contraseña debe tener al menos 8 caracteres.','password');return;}if(v.password!==v.confirm){fail('Las contraseñas no coinciden.','confirm');return;}}
 switch(kind){
  case 'login':if(!required('password','Introduce tu contraseña.'))return;await perform('login',v,()=>go('home'),f);break;
  case 'register':if(!required('name','Escribe tu nombre.')||!required('phone','Introduce tu número de teléfono.'))return;await perform('register',v,r=>go('recovery-screen',{code:r.recovery,next:'choose'}),f);break;
  case 'reset':if(!required('code','Introduce el código de recuperación.'))return;await perform('reset',v,r=>go('recovery-screen',{code:r.recovery,next:state.flat?'home':'choose'}),f);break;
  case 'create-flat':if(!required('address','Escribe la dirección.')||!required('city','Escribe la ciudad.'))return;if(!/^\d{5}$/.test(v.postal)){fail('Introduce un código postal de 5 cifras.','postal');return;}if(!/^[A-Z0-9-]{4,24}$/i.test(v.code.trim())){fail('Introduce un código de 4–24 letras, números o guiones.','code');return;}await perform('create_flat',v,()=>go('home'),f,'code');break;
  case 'join-flat':if(!required('code','Introduce el código del piso.'))return;await perform('join_flat',v,()=>go('home'),f,'code');break;
  case 'task':if(!required('name','Escribe un nombre para la tarea.')||!required('due','Selecciona una fecha.'))return;{const editing=!!params.id;await perform('save_task',{...v,assignee:Number(v.assignee),id:params.id},r=>go('task-detail',{id:r.id,success:editing?'Cambios guardados':'Tarea creada'}),f);break;}
  case 'expense':{if(!required('concept','Escribe un concepto.'))return;const amount=cents(v.amount);if(!Number.isSafeInteger(amount)||amount<=0||amount>100000000){fail('El importe debe ser mayor que cero y no superar 1.000.000 €.','amount');return;}const members=v.members.split(',').filter(Boolean).map(Number);if(!members.length){fail('Selecciona al menos un integrante.','members');return;}const editing=!!params.id;await perform('save_expense',{concept:v.concept,amount,payer:Number(v.payer),members,id:params.id},r=>go('expense-detail',{id:r.id,success:editing?'Cambios guardados':'Gasto guardado'}),f);break;}
  case 'payment':{const sender=Number(v.sender),receiver=Number(v.receiver),amount=cents(v.amount);const s=state.balances.find(b=>b.id===sender),r=state.balances.find(b=>b.id===receiver);if(!s||!r||!Number.isSafeInteger(amount)||amount<=0||amount>Math.min(-s.balance,r.balance)){fail('Introduce un importe válido dentro del saldo pendiente.','amount');return;}paymentPortal({sender,receiver,amount});break;}
  case 'profile':if(!required('name','Escribe tu nombre.'))return;await perform('profile',v,()=>{go('profile');toast('Perfil actualizado.');},f);break;
  case 'password':await perform('password',v,()=>{go('profile');toast('Contraseña actualizada.');},f,'current');break;
  case 'recovery':await perform('recovery',v,r=>go('recovery-screen',{code:r.recovery,next:'profile'}),f,'current');break;
  case 'shopping':if(!required('name','Escribe el nombre del producto.'))return;await perform('add_shopping',{name:v.name},()=>render(),f,'name');break;
 }
});
document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&app.querySelector('.modal'))closeModal();});
// Actualiza los datos compartidos al volver a la aplicación. No borra formularios en edición.
window.addEventListener('focus',async()=>{if(busy||app.querySelector('.modal')||app.querySelector('form')||!state.user||page==='recovery-screen')return;try{await refresh();render();}catch{}});
(async()=>{try{await refresh();go(state.user?'home':'login');}catch{go('login');toast('No se pudo conectar con ROOMITY. Comprueba que el servidor esté en ejecución.');}})();

// El registro del service worker necesita HTTPS (o localhost). La red local HTTP funciona sin él.
if (window.isSecureContext && 'serviceWorker' in navigator) {
 window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
