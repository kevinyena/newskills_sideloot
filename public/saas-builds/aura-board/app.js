const $=s=>document.querySelector(s),$$=s=>document.querySelectorAll(s);
const api=(u,o)=>fetch('api/'+u,o).then(r=>r.json()).catch(()=>null);
const eur=n=>n.toFixed(0)+' €';
let SERVICES=[],BARBERS=[];
const st={step:1,service:null,barber:null,date:'',slot:'',name:'',email:'',phone:'',card:''};

const fallS=[{id:1,name:'Coupe Signature',desc:'Coupe sur-mesure & finitions',price:45,duration:45,icon:'fa-scissors'},{id:2,name:'Taille de Barbe',desc:'Sculptage & huile précieuse',price:30,duration:30,icon:'fa-user-tie'},{id:3,name:'Rasage à l\'ancienne',desc:'Lame chaude & serviette vapeur',price:40,duration:40,icon:'fa-fire'},{id:4,name:'Soin Complet',desc:'Coupe + barbe + soin visage',price:80,duration:90,icon:'fa-crown'}];
const fallB=[{id:1,name:'Antoine R.',spec:'Maître rasage',note:4.9,photo:'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?w=300&q=80'},{id:2,name:'Léo M.',spec:'Coupe moderne',note:4.8,photo:'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=300&q=80'},{id:3,name:'Sami K.',spec:'Barbe & contours',note:5.0,photo:'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=300&q=80'}];

async function init(){
  SERVICES=await api('services')||fallS;if(!SERVICES.length)SERVICES=fallS;
  BARBERS=await api('barbers')||fallB;if(!BARBERS.length)BARBERS=fallB;
  $('.services-grid').innerHTML=SERVICES.map(s=>`<div class="card"><div class="ico"><i class="fa-solid ${s.icon||'fa-scissors'}"></i></div><h3>${s.name}</h3><p>${s.desc||''}</p><div class="meta"><span class="price">${eur(s.price)}</span><span class="dur">${s.duration} min</span></div></div>`).join('');
  $('.team-grid').innerHTML=BARBERS.map(b=>`<div class="card t-card"><img src="${b.photo}" alt=""><h3>${b.name}</h3><div class="spec">${b.spec||''}</div><div class="note"><i class="fa-solid fa-star" style="color:var(--gold)"></i> ${b.note||'5.0'}</div></div>`).join('');
}
init();

window.openBooking=()=>{Object.assign(st,{step:1,service:null,barber:null,date:'',slot:'',name:'',email:'',phone:'',card:''});$('#bookingOverlay').classList.add('open');render();};
window.closeBooking=()=>$('#bookingOverlay').classList.remove('open');
window.openAdmin=async e=>{e&&e.preventDefault();$('#adminOverlay').classList.add('open');loadAdmin();};
window.closeAdmin=()=>$('#adminOverlay').classList.remove('open');

const total=()=>st.service?st.service.price:0;
const dur=()=>st.service?st.service.duration:0;

function render(){
  const dots=[1,2,3,4,5].map(i=>`<div class="dot ${i<=st.step?'active':''}"></div>`).join('');
  $('#stepper').innerHTML=dots;
  const b=$('#stepBody');
  $('#backBtn').style.visibility=st.step>1&&st.step<5?'visible':'hidden';
  $('#nextBtn').style.display=st.step<5?'inline-flex':'none';
  $('#nextBtn').textContent=st.step===4?'Payer '+eur(total()):'Continuer';
  $('#summary').innerHTML=st.service&&st.step<5?`<small>${dur()} min · ${st.service.name}</small><div class="tot">${eur(total())}</div>`:'';
  if(st.step===1){
    b.innerHTML=`<h3>Choisissez votre prestation</h3><div class="sub">Prix et durée calculés instantanément.</div>`+
      SERVICES.map(s=>`<div class="opt ${st.service&&st.service.id===s.id?'sel':''}" onclick="pickS(${s.id})"><div class="l">${s.name}<small>${s.duration} min · ${s.desc||''}</small></div><div class="p">${eur(s.price)}</div></div>`).join('');
  }else if(st.step===2){
    b.innerHTML=`<h3>Votre maître-barbier</h3><div class="sub">Sélectionnez l'artisan de votre choix.</div>`+
      BARBERS.map(x=>`<div class="opt ${st.barber&&st.barber.id===x.id?'sel':''}" onclick="pickB(${x.id})"><div class="l">${x.name}<small>${x.spec||''}</small></div><div class="p"><i class="fa-solid fa-star" style="font-size:.8rem"></i> ${x.note||'5.0'}</div></div>`).join('');
  }else if(st.step===3){
    b.innerHTML=`<h3>Date & créneau</h3><div class="sub">Choisissez votre moment idéal.</div><div class="field"><label>Date</label><input type="date" id="dt" min="${new Date().toISOString().slice(0,10)}" value="${st.date}"></div><div class="slots" id="slots"></div>`;
    $('#dt').onchange=e=>{st.date=e.target.value;st.slot='';loadSlots();};
    if(st.date)loadSlots();else $('#slots').innerHTML='<p style="grid-column:1/-1;color:var(--mut);font-size:.85rem">Sélectionnez une date.</p>';
  }else if(st.step===4){
    b.innerHTML=`<h3>Vos coordonnées</h3><div class="sub">Dernière étape avant confirmation.</div>
      <div class="recap"><div>Service<span>${st.service.name}</span></div><div>Barbier<span>${st.barber.name}</span></div><div>Quand<span>${st.date} · ${st.slot}</span></div><div>Total<span style="color:var(--gold)">${eur(total())}</span></div></div>
      <div class="field"><label>Nom complet</label><input id="f_name" value="${st.name}" placeholder="Jean Dupont"></div>
      <div class="row"><div class="field"><label>Email</label><input id="f_email" type="email" value="${st.email}" placeholder="jean@mail.com"></div><div class="field"><label>Téléphone</label><input id="f_phone" value="${st.phone}" placeholder="06 12 34 56 78"></div></div>
      <div class="field"><label><i class="fa-solid fa-lock" style="color:var(--gold)"></i> Carte bancaire</label><input id="f_card" value="${st.card}" placeholder="4242 4242 4242 4242" maxlength="19"></div>`;
    ['name','email','phone','card'].forEach(k=>$('#f_'+k).oninput=e=>st[k]=e.target.value);
  }else if(st.step===5){
    b.innerHTML=`<div class="confirm"><div class="chk"><i class="fa-solid fa-check"></i></div><h3>Réservation confirmée</h3><div class="sub">Merci ${st.name.split(' ')[0]||''} ! Un email de confirmation vient de partir.</div><div class="recap" style="text-align:left"><div>Service<span>${st.service.name}</span></div><div>Barbier<span>${st.barber.name}</span></div><div>Quand<span>${st.date} · ${st.slot}</span></div><div>Payé<span style="color:var(--gold)">${eur(total())}</span></div></div><button class="btn-gold" style="margin-top:6px" onclick="closeBooking()">Terminer</button></div>`;
  }
}

window.pickS=id=>{st.service=SERVICES.find(s=>s.id===id);render();};
window.pickB=id=>{st.barber=BARBERS.find(b=>b.id===id);render();};
window.pickSlot=t=>{st.slot=t;render();};

async function loadSlots(){
  const c=$('#slots');c.innerHTML='<p style="grid-column:1/-1;color:var(--mut);font-size:.85rem">Chargement…</p>';
  let av=await api(`availability?barberId=${st.barber.id}&date=${st.date}`);
  let slots;
  if(av&&Array.isArray(av))slots=av.map(s=>typeof s==='string'?{time:s,available:true}:s);
  else if(av&&av.slots)slots=av.slots;
  else slots=['09:00','09:45','10:30','11:15','12:00','14:00','14:45','15:30','16:15','17:00','17:45','18:30'].map((t,i)=>({time:t,available:i%4!==2}));
  c.innerHTML=slots.map(s=>`<div class="slot ${s.available===false?'off':''} ${st.slot===s.time?'sel':''}" ${s.available===false?'':`onclick="pickSlot('${s.time}')"`}>${s.time}</div>`).join('');
}

window.nextStep=async()=>{
  if(st.step===1&&!st.service)return;
  if(st.step===2&&!st.barber)return;
  if(st.step===3&&(!st.date||!st.slot))return;
  if(st.step===4){
    if(!st.name||!st.email||!st.phone||!st.card){[...$$('#stepBody input')].forEach(i=>{if(!i.value)i.style.borderColor='var(--wine)';});return;}
    $('#nextBtn').textContent='Traitement…';
    const bk=await api('bookings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({serviceId:st.service.id,barberId:st.barber.id,date:st.date,slot:st.slot,name:st.name,email:st.email,phone:st.phone})});
    await api('payments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({bookingId:bk&&bk.id,amount:total(),card:st.card})});
    st.step=5;render();return;
  }
  st.step++;render();
};
window.prevStep=()=>{if(st.step>1){st.step--;render();}};

async function loadAdmin(){
  const l=$('#adminList');l.innerHTML='<p style="color:var(--mut)">Chargement…</p>';
  let bks=await api('admin/bookings');
  if(!bks||!bks.length){l.innerHTML='<p style="color:var(--mut)">Aucune réservation à venir.</p>';return;}
  l.innerHTML=bks.map(b=>{
    const s=b.status||'pending';
    return `<div class="adm-row"><div class="info"><b>${b.name||b.clientName||'Client'}</b><small>${b.service||b.serviceName||''} · ${b.date||''} ${b.slot||b.time||''}</small></div><span class="tag ${s}">${s}</span><div class="adm-act"><button title="Confirmer" onclick="admAct('${b.id}','confirmed')"><i class="fa-solid fa-check"></i></button><button title="Annuler" onclick="admAct('${b.id}','cancelled')"><i class="fa-solid fa-xmark"></i></button></div></div>`;
  }).join('');
}
window.admAct=async(id,status)=>{
  await api('admin/bookings/'+id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status})});
  loadAdmin();
};

document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeBooking();closeAdmin();}});
$$('.overlay').forEach(o=>o.addEventListener('click',e=>{if(e.target===o)o.classList.remove('open');}));
addEventListener('scroll',()=>{$('#nav').style.background=scrollY>40?'rgba(12,10,9,.85)':'rgba(12,10,9,.55)';});
