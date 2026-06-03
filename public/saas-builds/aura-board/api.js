const services=[{id:1,name:'Coupe Signature',desc:'Coupe sur-mesure & finitions',price:45,duration:45,icon:'fa-scissors'},{id:2,name:'Taille de Barbe',desc:'Sculptage & huile précieuse',price:30,duration:30,icon:'fa-user-tie'},{id:3,name:"Rasage à l'ancienne",desc:'Lame chaude & serviette vapeur',price:40,duration:40,icon:'fa-fire'},{id:4,name:'Soin Complet',desc:'Coupe + barbe + soin visage',price:80,duration:90,icon:'fa-crown'}];
const barbers=[{id:1,name:'Antoine R.',spec:'Maître rasage',note:4.9,photo:'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?w=300&q=80'},{id:2,name:'Léo M.',spec:'Coupe moderne',note:4.8,photo:'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=300&q=80'},{id:3,name:'Sami K.',spec:'Barbe & contours',note:5.0,photo:'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=300&q=80'}];
const ALL_SLOTS=['09:00','09:45','10:30','11:15','12:00','14:00','14:45','15:30','16:15','17:00','17:45','18:30'];

const bookings=[];
const payments=[];
let seq=1000;

function seed(){
  const d=new Date();const iso=n=>{const x=new Date(d);x.setDate(x.getDate()+n);return x.toISOString().slice(0,10);};
  [{name:'Julien Marais',serviceId:1,barberId:1,date:iso(1),slot:'10:30',status:'confirmed'},
   {name:'Karim Benali',serviceId:3,barberId:3,date:iso(1),slot:'14:00',status:'pending'},
   {name:'Thomas Roy',serviceId:4,barberId:2,date:iso(2),slot:'16:15',status:'pending'}]
   .forEach(b=>{const sv=services.find(s=>s.id===b.serviceId);bookings.push({id:String(++seq),...b,service:sv.name,price:sv.price,duration:sv.duration,createdAt:new Date().toISOString()});});
}
seed();

const send=(res,code,data)=>{res.statusCode=code;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};

export default function handler(req,res){
  const method=req.method;
  const url=new URL(req.url,'http://x');
  let path=url.pathname.replace(/^\/?api\/?/,'').replace(/^\/+|\/+$/g,'');
  const q=url.searchParams;

  if(method==='GET'&&path==='services')return send(res,200,services);
  if(method==='GET'&&path==='barbers')return send(res,200,barbers);

  if(method==='GET'&&path==='availability'){
    const barberId=q.get('barberId');const date=q.get('date');
    const taken=new Set(bookings.filter(b=>String(b.barberId)===String(barberId)&&b.date===date&&b.status!=='cancelled').map(b=>b.slot));
    let seed2=0;if(date)for(const c of date)seed2+=c.charCodeAt(0);seed2+=Number(barberId)||0;
    const slots=ALL_SLOTS.map((time,i)=>({time,available:!taken.has(time)&&((seed2+i)%4!==2)}));
    return send(res,200,{slots});
  }

  if(method==='POST'&&path==='bookings'){
    const b=req.body||{};
    const sv=services.find(s=>s.id===Number(b.serviceId))||{};
    const br=barbers.find(x=>x.id===Number(b.barberId))||{};
    const booking={id:String(++seq),name:b.name||'Client',email:b.email||'',phone:b.phone||'',serviceId:Number(b.serviceId)||null,barberId:Number(b.barberId)||null,service:sv.name||'',barber:br.name||'',price:sv.price||0,duration:sv.duration||0,date:b.date||'',slot:b.slot||'',status:'pending',createdAt:new Date().toISOString()};
    bookings.push(booking);
    return send(res,201,booking);
  }

  if(method==='POST'&&path==='payments'){
    const p=req.body||{};
    const last4=String(p.card||'').replace(/\s/g,'').slice(-4);
    const payment={id:'pi_'+(++seq),bookingId:p.bookingId||null,amount:p.amount||0,currency:'eur',last4,status:'succeeded',createdAt:new Date().toISOString()};
    payments.push(payment);
    const bk=bookings.find(b=>String(b.id)===String(p.bookingId));
    if(bk)bk.status='confirmed';
    return send(res,200,{...payment,clientSecret:'sec_'+payment.id});
  }

  if(method==='GET'&&path==='admin/bookings'){
    const list=[...bookings].sort((a,b)=>(a.date+a.slot).localeCompare(b.date+b.slot));
    return send(res,200,list);
  }

  if(method==='PATCH'&&path.startsWith('admin/bookings/')){
    const id=path.split('/')[2];
    const bk=bookings.find(b=>String(b.id)===String(id));
    if(!bk)return send(res,404,{error:'Réservation introuvable'});
    const s=(req.body||{}).status;
    if(s&&['pending','confirmed','cancelled'].includes(s))bk.status=s;
    return send(res,200,bk);
  }

  return send(res,404,{error:'Route inconnue'});
}
