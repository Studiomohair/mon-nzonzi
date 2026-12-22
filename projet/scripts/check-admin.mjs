import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import { createTestDb } from './d1-test-db.mjs';
const { db, DB } = createTestDb();
const origin='https://test.example';
const env={DB,NZOZI_OPEN_SIGNUP:'true',NZOZI_ADMIN_EMAILS:'admin@example.test'};
const who=id=>({'oai-authenticated-user-id':id,'oai-authenticated-user-email':id+'@example.test'});
const call=(path,id,method='GET',data,from=origin)=>worker.fetch(new Request(origin+path,{method,headers:{...(id?who(id):{}),Origin:from,'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})}),env);
const profile={firstName:'Élodie',lastName:'Nsimba',contactEmail:'contact@example.test',phone:'0600000000',city:'Créteil',region:'Île-de-France',languages:'français, lingala',bio:'Je prépare les échanges entre les familles avec patience.',rate:'255',services:'Préparation\nPrise de parole',community:'Kongo'};
const home=async()=> (await (await worker.fetch(new Request(origin+'/'),env)).text());

// Accès admin réservé.
assert.equal((await call('/partenaire/admin')).status,401);
assert.equal((await call('/partenaire/admin','nzonzi')).status,403);
assert.equal((await call('/api/admin/profils','nzonzi')).status,403);
assert.equal((await call('/partenaire/admin','admin')).status,200);
assert.match(await (await call('/partenaire/admin','admin')).text(),/Tableau de bord/);

// Un nzonzi s'inscrit : rien n'est publié.
assert.equal((await call('/api/profil','nzonzi','PUT',profile)).status,200);
assert.doesNotMatch(await home(),/Nsimba/);
assert.match(await home(),/Les premiers nzonzi arrivent bientôt/);
let list=(await (await call('/api/admin/profils','admin')).json()).profiles;
assert.equal(list.length,1);assert.equal(list[0].status,'pending');assert.equal(list[0].email,'nzonzi@example.test');
const first=list[0];

// Contrôles de la requête admin.
assert.equal((await call('/api/admin/profils','admin','POST',{userId:first.userId,action:'approve',updatedAt:first.updatedAt},'https://evil.test')).status,403);
assert.equal((await call('/api/admin/profils','admin','POST',{userId:first.userId,action:'supprimer'})).status,400);
assert.equal((await call('/api/admin/profils','admin','POST',{userId:'inconnu',action:'approve'})).status,404);
assert.equal((await call('/api/admin/profils','admin','POST',{userId:first.userId,action:'approve',updatedAt:'ancienne'})).status,409);

// Validation : le profil apparaît, sans email ni téléphone.
const approved=await call('/api/admin/profils','admin','POST',{userId:first.userId,action:'approve',updatedAt:first.updatedAt});
assert.equal(approved.status,200);
const {slug}=await approved.json();
assert.equal(slug,'elodie-nsimba');
let page=await home();
assert.match(page,/Élodie Nsimba/);assert.match(page,/1 profil trouvé/);assert.doesNotMatch(page,/Profil de démo/);
assert.doesNotMatch(page,/Prototype privé/);
assert.match(await (await worker.fetch(new Request(origin+'/?communaute=Kongo'),env)).text(),/Élodie Nsimba/);
const fiche=await (await worker.fetch(new Request(origin+'/nzonzi/'+slug),env)).text();
assert.match(fiche,/Prise de parole/);assert.match(fiche,/300\s*€/);assert.match(fiche,/Lingala/);
assert.doesNotMatch(fiche,/contact@example\.test|0600000000|nzonzi@example\.test/);
assert.doesNotMatch(fiche,/name="reference"/);
assert.equal((await worker.fetch(new Request(origin+'/nzonzi/'+slug,{method:'POST',headers:{Origin:origin}}),env)).status,405);
const mine=await (await call('/api/profil','nzonzi')).json();
assert.equal(mine.status,'approved');assert.equal(mine.published,true);assert.equal(mine.slug,slug);

// Modification : l'ancienne version reste en ligne jusqu'à la nouvelle validation.
assert.equal((await call('/api/profil','nzonzi','PUT',{...profile,city:'Vitry-sur-Seine'})).status,200);
page=await home();assert.match(page,/Créteil/);assert.doesNotMatch(page,/Vitry-sur-Seine/);
list=(await (await call('/api/admin/profils','admin')).json()).profiles;
assert.equal(list[0].status,'pending');assert.equal(list[0].published,true);
// Refus : motif obligatoire (« Autre motif » : commentaire obligatoire), gardé dans la liste admin.
assert.equal((await call('/api/admin/profils','admin','POST',{userId:first.userId,action:'reject',updatedAt:list[0].updatedAt})).status,400);
assert.equal((await call('/api/admin/profils','admin','POST',{userId:first.userId,action:'reject',updatedAt:list[0].updatedAt,reason:99})).status,400);
const reasons=(await (await call('/api/admin/profils','admin')).json()).rejectReasons;assert.equal(reasons.at(-1),'Autre motif');
assert.equal((await call('/api/admin/profils','admin','POST',{userId:first.userId,action:'reject',updatedAt:list[0].updatedAt,reason:reasons.length-1})).status,400);
assert.equal((await call('/api/admin/profils','admin','POST',{userId:first.userId,action:'reject',updatedAt:list[0].updatedAt,reason:0,comment:'  Une photo de vous seul, de face. '})).status,200);
assert.equal((await (await call('/api/admin/profils','admin')).json()).profiles[0].rejectReason,'Photo inadaptée : Une photo de vous seul, de face.');
assert.match(await home(),/Créteil/);
assert.equal((await call('/api/profil','nzonzi','PUT',{...profile,city:'Vitry-sur-Seine'})).status,200);
list=(await (await call('/api/admin/profils','admin')).json()).profiles;
assert.equal((await call('/api/admin/profils','admin','POST',{userId:first.userId,action:'approve',updatedAt:list[0].updatedAt})).status,200);
page=await home();assert.match(page,/Vitry-sur-Seine/);assert.doesNotMatch(page,/Créteil/);

// Homonyme : adresse unique.
assert.equal((await call('/api/profil','autre','PUT',profile)).status,200);
list=(await (await call('/api/admin/profils','admin')).json()).profiles;
const other=list.find(p=>p.userId==='autre');
assert.equal((await (await call('/api/admin/profils','admin','POST',{userId:'autre',action:'approve',updatedAt:other.updatedAt})).json()).slug,'elodie-nsimba-2');
assert.match(await home(),/2 profils trouvés/);

// Retrait de l'annuaire.
assert.equal((await call('/api/admin/profils','admin','POST',{userId:'autre',action:'unpublish'})).status,400,'motif du retrait obligatoire');
assert.equal((await (await call('/api/admin/profils','admin')).json()).removeReasons[0],'À votre demande');
assert.equal((await call('/api/admin/profils','admin','POST',{userId:'autre',action:'unpublish',reason:0})).status,200);
assert.match(await home(),/1 profil trouvé/);
assert.equal((await worker.fetch(new Request(origin+'/nzonzi/elodie-nsimba-2'),env)).status,404);
assert.equal(db.prepare("SELECT status FROM nzozi_profiles WHERE user_id='autre'").get().status,'rejected');

// Contenu hostile échappé.
assert.equal((await call('/api/profil','pirate','PUT',{...profile,firstName:'<script>alert(1)</script>',lastName:'X'})).status,200);
list=(await (await call('/api/admin/profils','admin')).json()).profiles;
const pirate=list.find(p=>p.userId==='pirate');
await call('/api/admin/profils','admin','POST',{userId:'pirate',action:'approve',updatedAt:pirate.updatedAt});
page=await home();assert.doesNotMatch(page,/<script>alert/);assert.match(page,/&lt;script&gt;/);
// Tableau de bord : onglets et liste des familles (lecture seule, réservée à l'admin).
const dash=await (await call('/partenaire/admin','admin')).text();
for(const label of ['Vue d’ensemble','Nzonzi','Familles','Demandes','Avis','À faire','Dernières activités','app.brevo.com','dash.cloudflare.com','dashboard.stripe.com'])assert.ok(dash.includes(label),label);
assert.equal((await call('/api/admin/familles')).status,401);
assert.equal((await call('/api/admin/familles','nzonzi')).status,403);
assert.equal((await call('/api/admin/familles','admin','POST',{})).status,405);
const now=new Date().toISOString();
db.prepare("INSERT INTO family_accounts (id,email,name,phone,password_hash,verified_at,created_at,updated_at) VALUES ('f1','famille@example.test','Famille Mbemba','0611111111','secret',?,?,?)").run(now,now,now);
db.prepare("INSERT INTO contact_requests (reference,profile_slug,family_name,family_email,ceremony_city,message,ip_hash,status,created_at) VALUES ('r1','elodie-nsimba','Famille Mbemba','Famille@Example.test','Lyon','Bonjour','x','sent',?)").run(now);
const fam=await (await call('/api/admin/familles','admin')).json();
assert.equal(fam.families.length,1);assert.equal(fam.families[0].requests,1);assert.equal(fam.families[0].verified,true);
assert.doesNotMatch(JSON.stringify(fam),/secret/);
const reqs=(await (await call('/api/admin/profils','admin')).json()).requests;
assert.equal(reqs[0].reference,'r1');
// Visiteurs (Cloudflare Web Analytics) : admin seulement, rien sans secrets, appel GraphQL simulé.
assert.ok(dash.includes('Visiteurs du site')&&dash.includes('data-tab="visites"'));
assert.equal((await call('/api/admin/visites')).status,401);
assert.equal((await call('/api/admin/visites','nzonzi')).status,403);
assert.equal((await call('/api/admin/visites','admin','POST',{})).status,405);
{const v=await (await call('/api/admin/visites','admin')).json();assert.equal(v.configured,false);assert.equal(v.period,'');assert.equal(v.months.length,12);assert.deepEqual(v.fiches,[]);}
// Visites des fiches (compteur interne) : affichées même sans Cloudflare, filtrées par mois.
{const m=new Date().toISOString().slice(0,7);db.prepare("INSERT INTO profile_views (profile_slug, day, visits) VALUES ('elodie-nsimba', ?, 4), ('elodie-nsimba', '2020-01-02', 9)").run(new Date().toISOString().slice(0,10));
const v=await (await call('/api/admin/visites?mois='+m,'admin')).json();assert.equal(v.period,m);assert.equal(v.fiches[0].slug,'elodie-nsimba');assert.equal(v.fiches[0].visits,4);
assert.equal((await (await call('/api/admin/visites?mois=2020-01','admin')).json()).period,'');}
const realFetch=globalThis.fetch;const seen=[];
const group=(dim,rows)=>rows.map(([label,visits,count])=>({count,sum:{visits},dimensions:{[dim]:label}}));
globalThis.fetch=async(url,init={})=>{
 seen.push({url:String(url),auth:init.headers?.Authorization,body:init.body});
 if(String(url).endsWith('/rum/site_info/list?per_page=100'))return Response.json({success:true,result:[{site_tag:'aaaa1111bbbb2222cccc3333dddd4444',site_token:'0123456789abcdef0123456789abcdef',rules:[{host:'mon-nzonzi.fr'}]}]});
 return Response.json({data:{viewer:{accounts:[{live:[{count:4,sum:{visits:2}}],today:[{count:20,sum:{visits:7}}],livePages:group('requestPath',[['/blog',1,3]]),week:[{count:40,sum:{visits:12}}],month:[{count:150,sum:{visits:55}}],
  days:group('date',[['2026-12-04',3,9]]),pages:group('requestPath',[['/',30,80]]),
  sources:group('refererHost',[['l.instagram.com',20,40],['mon-nzonzi.fr',10,50],['',5,7]]),
  countries:group('countryName',[['FR',50,140]]),devices:group('deviceType',[['mobile',45,120]])}]}}});
};
Object.assign(env,{CF_ANALYTICS_API_TOKEN:'jeton-api-test',CF_ACCOUNT_ID:'0123456789abcdef0123456789abcdef',CF_WEB_ANALYTICS_TOKEN:'0123456789abcdef0123456789abcdef'});
const visits=await (await call('/api/admin/visites','admin')).json();
assert.equal(visits.configured,true);assert.deepEqual(visits.live,{visits:2,views:4});assert.deepEqual(visits.today,{visits:7,views:20});assert.equal(visits.livePages[0].label,'/blog');assert.deepEqual(visits.week,{visits:12,views:40});assert.deepEqual(visits.month,{visits:55,views:150});
assert.deepEqual(visits.days,[{date:'2026-12-04',visits:3,views:9}]);
assert.deepEqual(visits.sources.map(s=>s.label),['l.instagram.com','']);
assert.equal(visits.devices[0].label,'mobile');
const gql=seen.find(r=>r.url.endsWith('/graphql'));
assert.equal(gql.auth,'Bearer jeton-api-test');
assert.match(JSON.parse(gql.body).query,/siteTag:"aaaa1111bbbb2222cccc3333dddd4444"/);
assert.match(JSON.parse(gql.body).query,/accountTag:"0123456789abcdef0123456789abcdef"/);
// Mois choisi : requête en fenêtres de 30 jours au plus, résultats additionnés.
{seen.length=0;const months=(await (await call('/api/admin/visites','admin')).json()).months;const past=months.slice(1).find(m=>m.endsWith('-01')||m.endsWith('-03')||m.endsWith('-05')||m.endsWith('-07')||m.endsWith('-08')||m.endsWith('-10')||m.endsWith('-12'));
seen.length=0;const v=await (await call('/api/admin/visites?mois='+past,'admin')).json();assert.equal(v.period,past);
assert.equal(seen.filter(r=>r.url.endsWith('/graphql')).length,3);const q=JSON.parse(seen.find(r=>r.url.endsWith('/graphql')&&/period:rum/.test(r.body)).body).query;assert.match(q,/period:rum/);assert.match(q,/days_1:rum/);
assert.equal(v.range.from,past+'-01');assert.ok(v.range.to.startsWith(past));
const spans=[...q.matchAll(/period(?:_1)?:rumPageloadEventsAdaptiveGroups\(filter:\{[^}]*datetime_geq:"([^"]+)",datetime_lt:"([^"]+)"/g)].map(x=>(Date.parse(x[2])-Date.parse(x[1]))/864e5);assert.ok(spans.length===2&&spans.every(d=>d<=30));
assert.equal(v.days[0].date,'2026-12-04');}
// Dernières 24 h : une seule fenêtre de 24 h, visites par heure.
{seen.length=0;const v=await (await call('/api/admin/visites?mois=24h','admin')).json();assert.equal(v.period,'24h');
const q=JSON.parse(seen.find(r=>r.url.endsWith('/graphql')&&/period:rum/.test(r.body)).body).query;assert.match(q,/dimensions\{datetimeHour\}/);assert.doesNotMatch(q,/days_1:/);
const m=q.match(/period:rumPageloadEventsAdaptiveGroups\(filter:\{[^}]*datetime_geq:"([^"]+)",datetime_lt:"([^"]+)"/);assert.equal(Date.parse(m[2])-Date.parse(m[1]),864e5);
assert.ok(v.range.to>=v.range.from);}
// Une des trois requêtes échoue : le reste s'affiche, avec un avertissement ; réponse non JSON : statut et texte affichés.
{const ok=globalThis.fetch;globalThis.fetch=async(url,init={})=>/live:rum/.test(init.body||'')?new Response('<html>Bad gateway</html>',{status:502}):ok(url,init);
const v=await (await call('/api/admin/visites','admin')).json();assert.equal(v.error,undefined);assert.match(v.warning,/Bad gateway/);assert.deepEqual(v.month,{visits:55,views:150});
globalThis.fetch=async()=>new Response('',{status:500});assert.match((await (await call('/api/admin/visites','admin')).json()).error,/indisponibles pour le moment \(réponse 500\)/);
globalThis.fetch=ok;}
globalThis.fetch=async()=>Response.json({errors:[{message:'not authorized for that account'}]},{status:200});
assert.match((await (await call('/api/admin/visites','admin')).json()).error,/Account Analytics/);
globalThis.fetch=realFetch;
Object.assign(env,{CF_ACCOUNT_ID:'pas-un-id'});
assert.equal((await (await call('/api/admin/visites','admin')).json()).configured,false);
// Estimation des commissions : tarif en ligne seulement, une modification pas encore validée ne compte pas.
{const before=(await (await call('/api/admin/profils','admin')).json()).profiles.find(p=>p.published);assert.ok(before.publishedRate>0);
db.prepare("UPDATE nzozi_profiles SET profile_json = json_set(profile_json, '$.rate', '999'), status = 'pending' WHERE user_id = ?").run(before.userId);
const after=(await (await call('/api/admin/profils','admin')).json()).profiles.find(p=>p.userId===before.userId);
assert.equal(after.profile.rate,'999');assert.equal(after.publishedRate,before.publishedRate);
env.STRIPE_SECRET_KEY='sk_test_x';const html=await (await call('/partenaire/admin','admin')).text();delete env.STRIPE_SECRET_KEY;assert.match(html,/Estimation de mes commissions/);}
console.log('Validation admin : accès réservé, publication, masquage des coordonnées, modifications, refus, retrait, échappement et tableau de bord (familles, visiteurs) : OK.');
