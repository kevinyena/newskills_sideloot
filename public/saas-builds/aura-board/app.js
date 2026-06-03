const $=s=>document.querySelector(s),$$=s=>document.querySelectorAll(s);
const api=(u,o)=>fetch('api/'+u,o).then(r=>r.json()).catch(()=>null);
const orb=$('#orb'),bars=$('#bars'),cap=$('#caption');

// DEMO conversation simulée
const demo=[
 {role:'agent',t:"Bonjour 👋 je suis Aura, votre vendeur IA. En quoi puis-je vous aider ?"},
 {role:'user',t:"Je cherche à augmenter mes conversions."},
 {role:'agent',t:"Excellent choix. Aura accueille chaque visiteur et le guide vers l'achat ou la prise de RDV."},
 {role:'user',t:"Et l'installation ?"},
 {role:'agent',t:"Un seul snippet dans votre <head>. Prêt en 30 secondes. Je vous génère ça ?"}
];
let talking=false;
const setState=s=>{orb.className='orb '+(s||'');bars.classList.toggle('active',!!s);};
const type=(el,txt)=>new Promise(r=>{el.textContent='';let i=0;const id=setInterval(()=>{el.textContent=txt.slice(0,++i);if(i>=txt.length){clearInterval(id);r();}},22);});
const wait=ms=>new Promise(r=>setTimeout(r,ms));

async function runDemo(){
 if(talking)return;talking=true;
 await api('voice/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:'demo'})});
 for(const m of demo){
  if(m.role==='user'){setState('listening');cap.style.opacity=.6;await type(cap,'🎤 '+m.t);await wait(500);}
  else{
   setState('speaking');cap.style.opacity=1;
   const rep=await api('agent/respond',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:m.t})});
   const txt=(rep&&rep.text)||m.t;
   await api('agent/speak',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:txt})}).catch(()=>{});
   await type(cap,txt);await wait(700);
  }
 }
 setState('');cap.textContent='Cliquez pour reparler à Aura';talking=false;
 await api('leads/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'demo_complete'})});
}
orb.onclick=runDemo;$('#talkBtn').onclick=runDemo;

// MODALES
const open=id=>$('#'+id).classList.add('open');
window.closeModal=id=>$('#'+id).classList.remove('open');
window.openSnippet=()=>{open('snippetModal');genSnippet();};
$('#navCta').onclick=openSnippet;$('#heroCta').onclick=openSnippet;
$('#navDash').onclick=e=>{e.preventDefault();open('dashModal');loadDash();};
$$('.modal').forEach(m=>m.onclick=e=>{if(e.target===m)m.classList.remove('open');});
document.onkeydown=e=>{if(e.key==='Escape')$$('.modal').forEach(m=>m.classList.remove('open'));};

// GENERATEUR SNIPPET
const F={n:$('#fName'),v:$('#fVoice'),g:$('#fGoal'),c:$('#fColor')};
let lastSnip='';
async function genSnippet(){
 const cfg={name:F.n.value||'Aura',voice:F.v.value,goal:F.g.value,color:F.c.value};
 $('#pvName').textContent=cfg.name;$('#pvGoal').textContent=cfg.goal;
 $('#pvOrb').style.background=`linear-gradient(120deg,${cfg.color},#22D3EE)`;
 const res=await api('snippet/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(cfg)});
 const id=(res&&res.id)||Math.random().toString(36).slice(2,10);
 lastSnip=(res&&res.snippet)||`<script src="https://cdn.auraboard.ai/v1.js" data-agent="${id}" data-name="${cfg.name}" data-voice="${cfg.voice}" data-goal="${cfg.goal}" data-color="${cfg.color}" async><\/script>`;
 $('#snippetCode').textContent=lastSnip;
}
$('#snippetForm').oninput=genSnippet;
$('#copyBtn').onclick=function(){
 navigator.clipboard.writeText(lastSnip);
 const b=this,h=b.innerHTML;b.innerHTML='<i class="fa-solid fa-check"></i> Copié !';
 setTimeout(()=>b.innerHTML=h,1800);
};

// BILLING TOGGLE
$('#billing').onchange=e=>$$('.price b').forEach(b=>b.textContent=e.target.checked?b.dataset.y:b.dataset.m);

// DASHBOARD
const dot=s=>s==='positif'||s==='pos'?'pos':s==='négatif'||s==='neg'?'neg':'neu';
async function loadDash(){
 const st=await api('dashboard/stats');
 if(st){const k=$$('.kpi b'),map=[st.conversations,st.conversions,st.conversionRate,st.appointments];
  k.forEach((el,i)=>{if(map[i]!=null)el.textContent=typeof map[i]==='number'&&i===2?map[i]+'%':map[i].toLocaleString('fr-FR');});}
 const sp=$('#spark');sp.innerHTML='';
 const trend=(st&&st.trend)||[40,55,48,70,62,85,92];
 const mx=Math.max(...trend);
 trend.forEach(v=>{const s=document.createElement('span');s.style.height='8px';sp.appendChild(s);requestAnimationFrame(()=>s.style.height=(v/mx*100)+'%');});
 const cs=await api('conversations');
 const list=(cs&&cs.items)||(cs&&Array.isArray(cs)?cs:null)||[
  {visitor:'Visiteur #4821',outcome:'RDV pris',sentiment:'pos'},
  {visitor:'Visiteur #4820',outcome:'Achat',sentiment:'pos'},
  {visitor:'Visiteur #4819',outcome:'En réflexion',sentiment:'neu'},
  {visitor:'Visiteur #4818',outcome:'Abandon',sentiment:'neg'},
  {visitor:'Visiteur #4817',outcome:'Abonnement',sentiment:'pos'}
 ];
 const ul=$('#convList');ul.innerHTML='';
 list.forEach(c=>{const li=document.createElement('li');
  li.innerHTML=`<span class="dot ${dot(c.sentiment)}"></span><span>${c.visitor||c.name||'Visiteur'}</span><span>${c.outcome||c.issue||'—'}</span>`;
  ul.appendChild(li);});
}

// SMOOTH SCROLL
$$('a[href^="#"]').forEach(a=>a.onclick=e=>{const t=a.getAttribute('href');if(t.length>1){e.preventDefault();$(t)?.scrollIntoView({behavior:'smooth'});}});
