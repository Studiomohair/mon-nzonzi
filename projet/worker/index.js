import { adminEmails, adminPage, layout, catalog, ceremonyDates, comingSoonResponse, consentSnippet, cookiesLink, siteClosed, partnerDashboard, partnerProfilePage, plannerOpen, pwaRoute, regions, rememberLanguage, reviewsAdminApi, sendMail, sendReviewInvitations, spaceGatePage, trackedPath, trackingConfig, trackingCsp, visitorCountry } from './catalog.js';
import { familyRoute, familySession, familySha256 } from './family.js';
import { pushRoute } from './push.js';
import { appEnabled, appHiddenPhoto, appTestRoute, menuPage, withAppNav } from './mobile.js';
import { familyFollowupCron, familyReadMail, nzonziEmailsRoute, nzonziFollowupCron, nzonziReceivedMail, nzonziRejectMail, nzonziRemovedMail, nzonziSignupCodeCron, nzonziWeeklyCron, profileReason, profileReasons, SIGNUP_CODE_CRON, WEEKLY_CRON } from './followup.js';
import { NZONZI_AUTH_PATHS, nzonziAuthRoute, nzonziLoginPath, nzonziSession } from './nzonzi-account.js';
import { languageRoute, localize } from './i18n.js';
import { partnerRdvApi, preparationCron } from './preparation.js';
import { adminPaymentsApi, adminPaymentsSection, bookingRoute, bookingsCron, conversationRoute, partnerBookings, partnerMessagesApi, partnerPaymentsApi, paymentsEnabledFor, stripeWebhook } from './payments.js';
import { adminPlannerApi, adminPlannerSection, blogPlanner, planCron, plannerRoute, shopMedia, shopRoute, shopTeaser } from './planner.js';

function page(html,status=200,privatePage=false){return new Response(html,{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':privatePage?'private, no-store':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Robots-Tag':privatePage?'noindex, nofollow':'all'}});}

// Régions et pays : REGION_GROUPS dans worker/catalog.js.
const fields={firstName:80,lastName:80,contactEmail:200,phone:40,city:100,travelArea:250,region:120,languages:250,experience:4,traditions:500,community:200,bio:2000,services:2000,rate:20,duration:120,conditions:1500};
function validateProfile(data){
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Profil invalide.');
 const clean={};for(const [key,max] of Object.entries(fields)){if(data[key]!=null&&typeof data[key]!=='string')throw Error('Champ invalide : '+key);const value=(data[key]||'').trim();if(value.length>max)throw Error('Champ trop long : '+key);clean[key]=value;}
 for(const k of ['firstName','lastName','contactEmail','city','region','languages','bio','rate'])if(!clean[k])throw Error('Complétez les champs obligatoires.');
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean.contactEmail))throw Error('Adresse email invalide.');
 if(!regions.includes(clean.region))throw Error('Choisissez une région de la liste.');
 const n=Number(clean.rate);if(!Number.isFinite(n)||n<1||n>100000||Math.abs(n*100-Math.round(n*100))>0.000001)throw Error('Rémunération invalide.');
 if(clean.experience&&(!/^\d+$/.test(clean.experience)||Number(clean.experience)>80))throw Error('Expérience invalide.');
 return clean;
}
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
function emailSet(value){return new Set((value||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean));}
function slugify(value){return value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60)||'nzonzi';}
async function uniqueSlug(env,profile){
 const base=slugify([profile.firstName,profile.lastName].join(' '));
 for(let n=1;n<=20;n++){const slug=n===1?base:base+'-'+n;if(!await env.DB.prepare('SELECT 1 AS taken FROM nzozi_profiles WHERE slug = ?').bind(slug).first())return slug;}
 return base+'-'+crypto.randomUUID().slice(0,8);
}
// Alertes email (Brevo) : envoyées après la réponse, sans jamais bloquer l'action.
async function background(ctx,promise){const safe=Promise.resolve(promise).catch(()=>false);if(ctx?.waitUntil)ctx.waitUntil(safe);else await safe;}
function alertAdmins(env,url,profile,update){const name=[profile.firstName,profile.lastName].join(' ');return sendMail(env,{team:true,to:adminEmails(env),subject:(update?'Profil modifié à valider : ':'Nouveau profil à valider : ')+name,text:'Bonjour,\n\n'+name+' ('+profile.city+', '+profile.region+') '+(update?'a modifié son profil.':'vient de créer son profil.')+'\n\nPour le vérifier et le publier : '+url.origin+'/partenaire/admin\n\nMon Nzonzi'});}
function notifyPublished(env,url,profile,slug){return sendMail(env,{to:[profile.contactEmail],subject:'Votre profil Mon Nzonzi est en ligne',text:'Bonjour '+profile.firstName+',\n\nVotre profil a été vérifié et il est maintenant visible dans l’annuaire :\n'+url.origin+'/nzonzi/'+slug+'\n\nLes familles peuvent vous contacter depuis votre fiche. Vous recevrez leurs demandes à cette adresse email.\n\nL’équipe Mon Nzonzi'});}
// Validation des profils par l'équipe (NZOZI_ADMIN_EMAILS). Seule la version validée est publiée.
// Photos des nzonzi (R2, binding BUCKET).
// - profile-photos/<id> : photo envoyée par le nzonzi, privée (lui et l'admin seulement).
// - published-photos/<id>/<version> : copie publique, servie par /photo/nzonzi/<slug>?v=<version>. Pas de validation admin des photos :
//   publiée dès l'envoi si la fiche est en ligne, sinon à la validation du profil. Retirée tout de suite si le nzonzi la retire.
const draftPhotoKey=id=>'profile-photos/'+encodeURIComponent(id);
const publishedPhotoKey=(id,version)=>'published-photos/'+encodeURIComponent(id)+'/'+version;
const photoVersion=photoAt=>String(photoAt||'').replace(/[^0-9A-Za-z]/g,'');
async function publishPhoto(env,userId,row){
 if(!env.BUCKET)return row.published_photo||null;
 const draft=await env.BUCKET.get(draftPhotoKey(userId));
 if(!draft)return null;
 const version=photoVersion(row.photo_at||new Date().toISOString());
 if(row.published_photo===version)return version;
 await env.BUCKET.put(publishedPhotoKey(userId,version),await new Response(draft.body).arrayBuffer(),{httpMetadata:{contentType:draft.httpMetadata?.contentType||'image/jpeg'}});
 return version;
}
async function publicPhoto(request,env,slug,version){
 if(!['GET','HEAD'].includes(request.method))return new Response('Méthode non autorisée',{status:405});
 const missing=()=>new Response('Photo introuvable',{status:404,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
 if(!env.DB||!env.BUCKET||!/^[a-z0-9-]{1,120}$/.test(slug)||!/^[0-9A-Za-z]{1,64}$/.test(version||''))return missing();
 try{
  const row=await env.DB.prepare('SELECT user_id, published_photo FROM nzozi_profiles WHERE slug = ? AND published_json IS NOT NULL').bind(slug).first();
  if(!row||row.published_photo!==version)return missing();
  const object=await env.BUCKET.get(publishedPhotoKey(row.user_id,version));
  if(!object)return missing();
  const type=['image/jpeg','image/png','image/webp'].includes(object.httpMetadata?.contentType)?object.httpMetadata.contentType:'application/octet-stream';
  return new Response(request.method==='HEAD'?null:object.body,{headers:{'Content-Type':type,'Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff','Content-Disposition':'inline','Cross-Origin-Resource-Policy':'same-origin'}});
 }catch{return missing();}
}
// Photo d'un nzonzi : lecture, envoi et retrait. Utilisée par le nzonzi (/api/photo) et par l'admin (/api/admin/photo?user=<id>).
async function photoRoute(request,env,url,id){
  if(!['GET','PUT','DELETE'].includes(request.method))return json({error:'Méthode non autorisée.'},405);
  if(!env.BUCKET)return json({error:'Photos temporairement indisponibles.'},503);
  const key=draftPhotoKey(id);
  try{
   if(request.method==='GET'){const object=await env.BUCKET.get(key);if(!object)return json({error:'Aucune photo.'},404);return new Response(object.body,{headers:{'Content-Type':object.httpMetadata?.contentType||'application/octet-stream','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
   if(request.headers.get('Origin')!==url.origin)return json({error:'Origine non autorisée.'},403);
   if(request.method==='DELETE'){await env.BUCKET.delete(key);const mine=env.DB?await env.DB.prepare('SELECT published_photo FROM nzozi_profiles WHERE user_id = ?').bind(id).first():null;if(env.DB)await env.DB.prepare('UPDATE nzozi_profiles SET photo_at = NULL, published_photo = NULL WHERE user_id = ?').bind(id).run();if(mine?.published_photo)await env.BUCKET.delete(publishedPhotoKey(id,mine.published_photo));return json({saved:true});}
   const type=request.headers.get('Content-Type');if(!['image/jpeg','image/png','image/webp'].includes(type))return json({error:'Format de photo non autorisé.'},415);
   if(Number(request.headers.get('Content-Length')||0)>5*1024*1024)return json({error:'Photo trop volumineuse.'},413);
   const bytes=new Uint8Array(await request.arrayBuffer());if(!bytes.length||bytes.length>5*1024*1024)return json({error:'Photo invalide ou trop volumineuse.'},413);
   const str=(a,b)=>String.fromCharCode(...bytes.slice(a,b));
   const valid=type==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:type==='image/png'?bytes[0]===137&&str(1,4)==='PNG'&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10:str(0,4)==='RIFF'&&str(8,12)==='WEBP';
   if(!valid)return json({error:'Le fichier ne correspond pas à une image autorisée.'},400);
   await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:type}});
   // Nouvelle photo : publiée tout de suite si la fiche est déjà en ligne (pas de validation admin pour les photos, choix du 09/12/2026).
   // Sinon, elle sera publiée avec le profil lors de sa validation.
   if(env.DB){const now=new Date().toISOString();await env.DB.prepare('UPDATE nzozi_profiles SET photo_at = ? WHERE user_id = ?').bind(now,id).run();
    const mine=await env.DB.prepare('SELECT published_json IS NOT NULL AS published, photo_at, published_photo FROM nzozi_profiles WHERE user_id = ?').bind(id).first();
    if(mine?.published){const version=await publishPhoto(env,id,mine);await env.DB.prepare('UPDATE nzozi_profiles SET published_photo = ? WHERE user_id = ?').bind(version,id).run();if(mine.published_photo&&mine.published_photo!==version)await env.BUCKET.delete(publishedPhotoKey(id,mine.published_photo));}}
   return json({saved:true});
  }catch{return json({error:'Impossible de sauvegarder la photo.'},503);}
}
// Tarif en ligne d'un nzonzi (€), pour l'estimation des commissions : une modification pas encore validée ne compte pas.
function publishedRate(json){try{return Number(JSON.parse(json||'{}').rate)||0;}catch{return 0;}}
async function adminApi(request,env,url,ctx){
 if(!env.DB)return json({error:'Base de données indisponible.'},503);
 try{
  if(request.method==='GET'){
   const {results}=await env.DB.prepare("SELECT user_id, email, status, profile_json, published_json, published_json IS NOT NULL AS published, slug, updated_at, reviewed_at, reject_reason, photo_at, published_photo FROM nzozi_profiles ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, updated_at DESC LIMIT 500").bind().all();
   let requests=[];try{({results:requests}=await env.DB.prepare('SELECT reference, profile_slug, family_name, family_email, family_phone, ceremony_city, ceremony_venue, ceremony_address, ceremony_date, ceremony_type, engagement_date, message, status, created_at, read_at FROM contact_requests ORDER BY created_at DESC LIMIT 500').bind().all());}catch{requests=[];}
   return json({photos:Boolean(env.BUCKET),rejectReasons:profileReasons('reject'),removeReasons:profileReasons('unpublish'),profiles:results.map(r=>({userId:r.user_id,email:r.email,status:r.status,profile:JSON.parse(r.profile_json),published:Boolean(r.published),publishedRate:publishedRate(r.published_json),slug:r.slug,updatedAt:r.updated_at,reviewedAt:r.reviewed_at,rejectReason:r.status==='rejected'?r.reject_reason||'':'',photo:Boolean(env.BUCKET&&r.photo_at),photoPublished:Boolean(r.published_photo),photoChanged:Boolean(env.BUCKET&&r.photo_at&&photoVersion(r.photo_at)!==r.published_photo)})),requests:requests.map(r=>({reference:r.reference,slug:r.profile_slug,ceremonyType:r.ceremony_type,name:r.family_name,email:r.family_email,phone:r.family_phone,city:r.ceremony_city,venue:r.ceremony_venue,address:r.ceremony_address,date:r.ceremony_date,ceremony:ceremonyDates(r),message:r.message,status:r.status,createdAt:r.created_at,readAt:r.read_at}))});
  }
  if(request.method!=='POST')return json({error:'Méthode non autorisée.'},405);
  if(request.headers.get('Origin')!==url.origin)return json({error:'Origine non autorisée.'},403);
  if(!(request.headers.get('Content-Type')||'').startsWith('application/json'))return json({error:'Format non autorisé.'},415);
  const body=await request.text();if(body.length>2000)return json({error:'Requête trop volumineuse.'},413);
  let input;try{input=JSON.parse(body);}catch{return json({error:'Requête invalide.'},400);}
  const {userId,action,updatedAt,reason,comment}=input||{};
  if(typeof userId!=='string'||!userId||userId.length>200||!['approve','reject','unpublish'].includes(action))return json({error:'Requête invalide.'},400);
  // Refus et retrait : motif obligatoire (envoyé au nzonzi par email), commentaire facultatif sauf pour « Autre motif ».
  const label=action==='approve'?'':profileReason(action,reason);const note=typeof comment==='string'?comment.trim().slice(0,500):'';
  if(action!=='approve'&&!label)return json({error:action==='reject'?'Choisissez le motif du refus.':'Choisissez le motif du retrait.'},400);
  if(action!=='approve'&&reason===profileReasons(action).length-1&&!note)return json({error:'Précisez le motif dans le commentaire.'},400);
  const motif=[label,note].filter(Boolean).join(' : ');
  const row=await env.DB.prepare('SELECT profile_json, published_json IS NOT NULL AS published, slug, updated_at, photo_at, published_photo FROM nzozi_profiles WHERE user_id = ?').bind(userId).first();
  if(!row)return json({error:'Profil introuvable.'},404);
  if(action!=='unpublish'&&updatedAt!==row.updated_at)return json({error:'Ce profil vient d’être modifié. Rechargez la page avant de décider.'},409);
  const now=new Date().toISOString();
  if(action==='approve'){const slug=row.slug||await uniqueSlug(env,JSON.parse(row.profile_json));const photoVersion=await publishPhoto(env,userId,row);await env.DB.prepare("UPDATE nzozi_profiles SET status = 'approved', published_json = profile_json, published_photo = ?, slug = ?, reviewed_at = ? WHERE user_id = ? AND updated_at = ?").bind(photoVersion,slug,now,userId,row.updated_at).run();if(env.BUCKET&&row.published_photo&&row.published_photo!==photoVersion)await env.BUCKET.delete(publishedPhotoKey(userId,row.published_photo));await background(ctx,notifyPublished(env,url,JSON.parse(row.profile_json),slug));return json({status:'approved',slug});}
  if(action==='reject'){await env.DB.prepare("UPDATE nzozi_profiles SET status = 'rejected', reject_reason = ?, reviewed_at = ? WHERE user_id = ?").bind(motif,now,userId).run();await background(ctx,sendMail(env,nzonziRejectMail(url.origin,JSON.parse(row.profile_json),{reason:label,comment:note,published:Boolean(row.published)})));return json({status:'rejected'});}
  await env.DB.prepare("UPDATE nzozi_profiles SET status = 'rejected', published_json = NULL, published_photo = NULL, reject_reason = ?, reviewed_at = ? WHERE user_id = ?").bind(motif,now,userId).run();if(env.BUCKET&&row.published_photo)await env.BUCKET.delete(publishedPhotoKey(userId,row.published_photo));await background(ctx,sendMail(env,nzonziRemovedMail(url.origin,JSON.parse(row.profile_json),{reason:label,comment:note})));return json({status:'rejected'});
 }catch{return json({error:'Action impossible pour le moment. Réessayez.'},503);}
}
// Tableau de bord admin : comptes famille (lecture seule), avec le nombre de demandes et de réservations de chacun.
async function adminFamiliesApi(request,env){
 if(request.method!=='GET')return json({error:'Méthode non autorisée.'},405);
 if(!env.DB)return json({error:'Base de données indisponible.'},503);
 try{
  const {results}=await env.DB.prepare('SELECT id, email, name, phone, verified_at, created_at FROM family_accounts ORDER BY created_at DESC LIMIT 1000').bind().all();
  const count=async sql=>{try{const {results:rows}=await env.DB.prepare(sql).bind().all();return new Map(rows.map(r=>[String(r.email).toLowerCase(),{n:r.n,last:r.last}]));}catch{return new Map();}};
  const requests=await count('SELECT lower(family_email) AS email, COUNT(*) AS n, MAX(created_at) AS last FROM contact_requests GROUP BY lower(family_email)');
  const bookings=await count("SELECT lower(family_email) AS email, COUNT(*) AS n, MAX(created_at) AS last FROM bookings WHERE status NOT IN ('declined','cancelled') GROUP BY lower(family_email)");
  return json({families:results.map(r=>({email:r.email,name:r.name,phone:r.phone,verified:Boolean(r.verified_at),createdAt:r.created_at,requests:requests.get(r.email)?.n||0,lastRequest:requests.get(r.email)?.last||null,bookings:bookings.get(r.email)?.n||0}))});
 }catch{return json({families:[],error:'Comptes famille indisponibles.'});}
}
// Visiteurs du site pour le tableau de bord (/api/admin/visites, admin seulement), lus dans Cloudflare Web Analytics
// par l'API GraphQL. Secrets : CF_ANALYTICS_API_TOKEN (jeton API en lecture seule « Account Analytics: Read ») et
// CF_ACCOUNT_ID ; CF_WEB_ANALYTICS_SITE_TAG est facultatif (sinon retrouvé grâce à CF_WEB_ANALYTICS_TOKEN).
const CF_API='https://api.cloudflare.com/client/v4';
const HEX32=/^[0-9a-f]{32}$/i;
let siteTagCache='';
async function cloudflareApi(env,path,init={}){
 const res=await fetch(CF_API+path,{...init,headers:{Authorization:'Bearer '+String(env.CF_ANALYTICS_API_TOKEN).trim(),'Content-Type':'application/json'}});
 const text=await res.text().catch(()=>'');
 let data={};try{data=JSON.parse(text);}catch{data={message:text.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,120)};}
 return {ok:res.ok,status:res.status,data};
}
async function findSiteTag(env,account){
 const given=String(env.CF_WEB_ANALYTICS_SITE_TAG||'').trim();
 if(/^[0-9a-z]{8,64}$/i.test(given))return given;
 if(siteTagCache)return siteTagCache;
 const {ok,data}=await cloudflareApi(env,`/accounts/${account}/rum/site_info/list?per_page=100`);
 const sites=ok&&Array.isArray(data.result)?data.result:[];
 const token=String(env.CF_WEB_ANALYTICS_TOKEN||'').trim();
 const ours=s=>(s.rules||[]).some(r=>/(^|\.)mon-nzonzi\.fr$/.test(r.host||''))||/(^|\.)mon-nzonzi\.fr$/.test(s.ruleset?.zone_name||'');
 const site=sites.find(s=>token&&s.site_token===token)||sites.find(ours)||(sites.length===1?sites[0]:null);
 siteTagCache=/^[0-9a-z]{8,64}$/i.test(site?.site_tag||'')?site.site_tag:'';
 return siteTagCache;
}
// Minuit (heure de Paris) du jour « AAAA-MM-JJ », en millisecondes.
function parisMidnight(day){
 const t=Date.parse(day+'T00:00:00Z');
 const offset=Date.parse(new Date(t).toLocaleString('sv-SE',{timeZone:'Europe/Paris'}).replace(' ','T')+'Z')-t;
 return t-offset;
}
// Mois proposés dans l'onglet Visites : le mois en cours et les 11 précédents.
export function adminVisitMonths(now=Date.now()){
 const [y,m]=parisDay(now).split('-').map(Number);
 return Array.from({length:12},(_,i)=>{const d=new Date(Date.UTC(y,m-1-i,1));return d.toISOString().slice(0,7);});
}
// Visites des fiches nzonzi (compteur interne du site, table profile_views) sur la période, de la plus vue à la moins vue.
async function adminProfileVisits(env,fromDay,toDay){
 if(!env.DB)return [];
 try{
  const {results}=await env.DB.prepare('SELECT v.profile_slug AS slug, SUM(v.visits) AS visits, p.published_json FROM profile_views v LEFT JOIN nzozi_profiles p ON p.slug = v.profile_slug WHERE v.day >= ? AND v.day <= ? GROUP BY v.profile_slug ORDER BY visits DESC LIMIT 200').bind(fromDay,toDay).all();
  return results.map(r=>{let name='';try{const p=JSON.parse(r.published_json||'null');name=p?[p.firstName,p.lastName].filter(Boolean).join(' '):'';}catch{}return {slug:r.slug,name,visits:Number(r.visits)||0,online:Boolean(r.published_json)};});
 }catch{return [];}
}
// Provenance des visiteurs (compteur du site, table site_sources_daily) sur la période, de la plus fréquente à la moins fréquente.
async function adminSiteSources(env,fromDay,toDay){
 if(!env.DB)return [];
 try{
  const {results}=await env.DB.prepare('SELECT source, SUM(visitors) AS visitors FROM site_sources_daily WHERE day >= ? AND day <= ? GROUP BY source ORDER BY visitors DESC, source LIMIT 15').bind(fromDay,toDay).all();
  return results.map(r=>({source:r.source,visitors:Number(r.visitors)||0}));
 }catch{return [];}
}
// Pays des visiteurs (compteur du site, table site_countries_daily) sur la période.
// Détail des 15 premiers pays (provenance, pages, réseaux : 6 premiers de chaque) et robots écartés, sur la période.
async function adminCountryDetails(env,fromDay,toDay,countries){
 const out={};
 if(!env.DB||!countries.length)return out;
 try{
  const list=countries.slice(0,15);
  const {results}=await env.DB.prepare('SELECT country, kind, value, SUM(n) AS n FROM site_country_details_daily WHERE day >= ? AND day <= ? AND country IN ('+list.map(()=>'?').join(',')+') GROUP BY country, kind, value ORDER BY n DESC, value').bind(fromDay,toDay,...list).all();
  for(const r of results){const c=out[r.country]||(out[r.country]={source:[],page:[],reseau:[]});const rows=c[r.kind];if(rows&&rows.length<6)rows.push({value:r.value,n:Number(r.n)||0});}
 }catch{}
 return out;
}
async function adminRobots(env,fromDay,toDay){
 const empty={total:0,reasons:[],countries:[],networks:[]};
 if(!env.DB)return empty;
 try{
  const q=async(col,limit)=>(await env.DB.prepare('SELECT '+col+' AS value, SUM(hits) AS n FROM site_robots_daily WHERE day >= ? AND day <= ? GROUP BY '+col+' ORDER BY n DESC, value LIMIT '+limit).bind(fromDay,toDay).all()).results.map(r=>({value:r.value,n:Number(r.n)||0}));
  const reasons=await q('reason',5);
  return {total:reasons.reduce((t,r)=>t+r.n,0),reasons,countries:await q('country',8),networks:await q('network',8)};
 }catch{return empty;}
}
async function adminSiteCountries(env,fromDay,toDay){
 if(!env.DB)return [];
 try{
  const {results}=await env.DB.prepare('SELECT country, SUM(visitors) AS visitors FROM site_countries_daily WHERE day >= ? AND day <= ? GROUP BY country ORDER BY visitors DESC, country LIMIT 30').bind(fromDay,toDay).all();
  return results.map(r=>({country:r.country,visitors:Number(r.visitors)||0}));
 }catch{return [];}
}
// Pages les plus vues et actions des visiteurs (compteur du site) sur la période.
async function adminSitePages(env,fromDay,toDay){
 if(!env.DB)return [];
 try{
  const {results}=await env.DB.prepare('SELECT path, SUM(views) AS views, SUM(entries) AS entries FROM site_pages_daily WHERE day >= ? AND day <= ? GROUP BY path ORDER BY views DESC, path LIMIT 40').bind(fromDay,toDay).all();
  return results.map(r=>({path:r.path,views:Number(r.views)||0,entries:Number(r.entries)||0}));
 }catch{return [];}
}
async function adminSiteActions(env,fromDay,toDay){
 if(!env.DB)return [];
 try{
  const {results}=await env.DB.prepare('SELECT action, SUM(people) AS people, SUM(total) AS total FROM site_actions_daily WHERE day >= ? AND day <= ? GROUP BY action ORDER BY people DESC, total DESC, action').bind(fromDay,toDay).all();
  return results.filter(r=>SITE_ACTIONS[r.action]).map(r=>({action:r.action,label:SITE_ACTIONS[r.action],people:Number(r.people)||0,total:Number(r.total)||0}));
 }catch{return [];}
}
// ?mois=AAAA-MM (un des 12 derniers mois) : jours, pages, sources, pays et appareils de ce mois ; sinon les 30 derniers jours.
// Cloudflare limite une requête à 30 jours : un mois de 31 jours est demandé en deux morceaux, additionnés ensuite.
export async function adminVisitsApi(request,env,now=Date.now()){
 if(request.method!=='GET')return json({error:'Méthode non autorisée.'},405);
 const months=adminVisitMonths(now);
 const asked=new URL(request.url).searchParams.get('mois')||'';
 // ?mois=24h : les dernières 24 heures (graphique heure par heure).
 const hours24=asked==='24h';
 const period=hours24?'24h':months.includes(asked)?asked:'';
 const today=parisDay(now);
 let from=parisMidnight(new Date(Date.parse(today+'T00:00:00Z')-29*864e5).toISOString().slice(0,10)),to=now,fromDay=new Date(Date.parse(today+'T00:00:00Z')-29*864e5).toISOString().slice(0,10),toDay=today;
 if(hours24){from=now-864e5;fromDay=parisDay(from);}
 else if(period){
  const [y,m]=period.split('-').map(Number);const next=new Date(Date.UTC(y,m,1)).toISOString().slice(0,10);
  from=parisMidnight(period+'-01');to=Math.min(now,parisMidnight(next));fromDay=period+'-01';toDay=period===today.slice(0,7)?today:new Date(Date.parse(next+'T00:00:00Z')-864e5).toISOString().slice(0,10);
 }
 const site=await siteLiveVisits(env,now);
 // ?direct=1 : seulement le compteur du site (actualisé toutes les 15 secondes par l'onglet), sans appel à Cloudflare.
 if(new URL(request.url).searchParams.get('direct')==='1')return json({site});
 const siteCountries=await adminSiteCountries(env,fromDay,toDay);
 const base={period,months,range:{from:fromDay,to:toDay},fiches:await adminProfileVisits(env,fromDay,toDay),site,siteSources:await adminSiteSources(env,fromDay,toDay),siteCountries,countryDetails:await adminCountryDetails(env,fromDay,toDay,siteCountries.map(r=>r.country)),robots:await adminRobots(env,fromDay,toDay),sitePages:await adminSitePages(env,fromDay,toDay),siteActions:await adminSiteActions(env,fromDay,toDay)};
 const account=String(env.CF_ACCOUNT_ID||'').trim();
 if(!String(env.CF_ANALYTICS_API_TOKEN||'').trim()||!HEX32.test(account))return json({configured:false,...base});
 try{
  const siteTag=await findSiteTag(env,account);
  if(!siteTag)return json({configured:true,...base,error:'Site introuvable dans Cloudflare Web Analytics. Ajoute le secret CF_WEB_ANALYTICS_SITE_TAG.'});
  const until=new Date(now).toISOString();
  const between=(a,b)=>`{siteTag:${JSON.stringify(siteTag)},datetime_geq:"${new Date(a).toISOString()}",datetime_lt:"${new Date(b).toISOString()}"}`;
  const last=days=>between(now-days*864e5,now);
  const parisToday=(now-parisMidnight(today))/864e5;
  const group=(name,filter,limit,dimension,order)=>`${name}:rumPageloadEventsAdaptiveGroups(filter:${filter},limit:${limit}${order?`,orderBy:[${order}]`:''}){count sum{visits}${dimension?` dimensions{${dimension}}`:''}}`;
  // Fenêtres de 30 jours au plus pour la période choisie.
  const windows=[];for(let a=from;a<to;a+=30*864e5)windows.push([a,Math.min(to,a+30*864e5)]);
  const periodGroups=windows.flatMap(([a,b],i)=>{const k=i?'_'+i:'';const f=between(a,b);return [
   group('period'+k,f,1),(hours24?group('days'+k,f,30,'datetimeHour','datetimeHour_ASC'):group('days'+k,f,40,'date','date_ASC')),group('pages'+k,f,10,'requestPath','count_DESC'),group('sources'+k,f,12,'refererHost','count_DESC'),
   group('countries'+k,f,8,'countryName','count_DESC'),group('devices'+k,f,5,'deviceType','count_DESC')];});
  // Trois petites requêtes plutôt qu'une grosse : si l'une échoue, les autres s'affichent quand même.
  const ask=async groups=>{
   try{
    const {ok,status,data}=await cloudflareApi(env,'/graphql',{method:'POST',body:JSON.stringify({query:`{viewer{accounts(filter:{accountTag:${JSON.stringify(account)}}){${groups.join(' ')}}}}`})});
    const errors=Array.isArray(data?.errors)?data.errors:[];
    if(ok&&!errors.length&&data?.data)return {a:data.data.viewer?.accounts?.[0]||{}};
    return {status,message:String(errors[0]?.message||data?.message||'').trim()};
   }catch(e){return {status:0,message:String(e?.message||e||'')};}
  };
  const parts=await Promise.all([
   ask([group('live',last(30/1440),1),group('today',last(parisToday),1),group('livePages',last(30/1440),5,'requestPath','count_DESC')]),
   ask([group('week',last(7),1),group('month',last(29.9),1)]),
   ask(periodGroups),
  ]);
  const failed=parts.filter(p=>!p.a);
  if(failed.length===parts.length||(failed.length&&period&&!parts[2].a)){
   const {status,message}=failed[0];
   const old=period&&/time range|too far|retention|out of range|limit|older/i.test(message);
   return json({configured:true,...base,error:status===401||status===403||/auth|permission|not authorized/i.test(message)?'Cloudflare refuse le jeton API : vérifie qu’il a l’autorisation « Account Analytics : Read » sur ton compte.':old?'Cloudflare ne garde pas les statistiques détaillées aussi loin. Choisis un mois plus récent (les visites des fiches nzonzi, comptées par le site, restent disponibles ci-dessous).':'Statistiques Cloudflare indisponibles pour le moment ('+(message?message.slice(0,160):'réponse '+(status||'absente'))+').'});
  }
  const partial=failed.length?'Une partie des statistiques Cloudflare n’a pas pu être chargée ('+(failed[0].message?failed[0].message.slice(0,120):'réponse '+(failed[0].status||'absente'))+').':'';
  const a=Object.assign({},...parts.map(p=>p.a||{}));
  const num=g=>({visits:Number(g?.sum?.visits)||0,views:Number(g?.count)||0});
  const list=(rows,key)=>(rows||[]).map(r=>({label:String(r.dimensions?.[key]??''),...num(r)}));
  // Morceaux additionnés (même libellé = même ligne), puis triés.
  const merged=(name,key,limit)=>{const all=new Map();windows.forEach((_,i)=>{for(const r of list(a[name+(i?'_'+i:'')],key)){const o=all.get(r.label)||{label:r.label,visits:0,views:0};o.visits+=r.visits;o.views+=r.views;all.set(r.label,o);}});return [...all.values()].sort((x,y)=>y.views-x.views).slice(0,limit);};
  const periodTotal=windows.reduce((t,_,i)=>{const n=num(a['period'+(i?'_'+i:'')]?.[0]);return {visits:t.visits+n.visits,views:t.views+n.views};},{visits:0,views:0});
  return json({configured:true,...base,...(partial?{warning:partial}:{}),at:until,live:num(a.live?.[0]),today:num(a.today?.[0]),livePages:list(a.livePages,'requestPath'),week:num(a.week?.[0]),month:num(a.month?.[0]),periodTotal,
   days:merged('days',hours24?'datetimeHour':'date',62).sort((x,y)=>x.label<y.label?-1:1).map(d=>({date:d.label,visits:d.visits,views:d.views})),
   pages:merged('pages','requestPath',10),sources:merged('sources','refererHost',12).filter(r=>!/(^|\.)mon-nzonzi\.fr$/.test(r.label)),
   countries:merged('countries','countryName',8),devices:merged('devices','deviceType',5)});
 }catch(e){return json({configured:true,...base,error:'Statistiques Cloudflare indisponibles pour le moment ('+String(e?.message||'erreur inconnue').slice(0,120)+').'});}
}
// Visites des fiches nzonzi (migration 0012), montrées à chaque nzonzi dans son espace. Compteur interne, sans cookie
// ni traceur : une visite = une personne (adresse IP + navigateur) qui ouvre la fiche, comptée une fois par jour (heure
// de Paris). L'adresse IP n'est jamais enregistrée : seule une empreinte salée avec un sel aléatoire du jour, effacée
// (avec le sel) le lendemain. Ne sont pas comptés : robots et aperçus de liens, préchargements, le nzonzi connecté sur
// sa propre fiche, les rechargements après l'envoi d'une demande.
export const BOT_AGENT=/bot|crawl|spider|slurp|archiver|facebookexternalhit|meta-external|whatsapp|telegram|skype|discord|slack|preview|embed|curl|wget|python|httpx|go-http|java\/|node|axios|headless|phantom|lighthouse|pagespeed|gtmetrix|monitor|uptime|pingdom|scan|scrap|fetch/i;
export const parisDay=(time=Date.now())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time));
const changed=result=>Number(result?.meta?.changes??result?.changes??0);
async function forgetOldViews(env,day){
 await env.DB.prepare('DELETE FROM profile_view_seen WHERE day < ?').bind(day).run();
 await env.DB.prepare('DELETE FROM site_presence WHERE day < ?').bind(day).run().catch(()=>{});
 await env.DB.prepare('DELETE FROM signup_funnel_seen WHERE day < ?').bind(day).run().catch(()=>{});
 await env.DB.prepare('DELETE FROM site_action_seen WHERE day < ?').bind(day).run().catch(()=>{});
 await env.DB.prepare('DELETE FROM profile_view_salts WHERE day < ?').bind(day).run();
}
// Sel aléatoire du jour (table profile_view_salts), créé à la première visite du jour ; les données de la veille sont alors effacées.
async function daySalt(env,day){
 let row=await env.DB.prepare('SELECT salt FROM profile_view_salts WHERE day = ?').bind(day).first();
 if(!row){
  const salt=[...crypto.getRandomValues(new Uint8Array(32))].map(b=>b.toString(16).padStart(2,'0')).join('');
  if(changed(await env.DB.prepare('INSERT OR IGNORE INTO profile_view_salts (day, salt) VALUES (?, ?)').bind(day,salt).run()))await forgetOldViews(env,day);
  row=await env.DB.prepare('SELECT salt FROM profile_view_salts WHERE day = ?').bind(day).first();
 }
 return row.salt;
}
// Réseaux d'hébergeurs (serveurs loués, clouds, VPN commerciaux) : une vraie personne y navigue rarement, les robots
// qui se font passer pour un navigateur très souvent. Numéros d'AS donnés par Cloudflare (request.cf.asn). Pas
// Cloudflare, Akamai ni Fastly : iCloud Private Relay (vrais utilisateurs d'iPhone) passe par eux.
const HOSTING_ASNS=new Set([16509,14618,8987,396982,19527,8075,8068,14061,16276,24940,213230,63949,45102,37963,132203,45090,136907,55990,31898,20473,51167,40021,60781,28753,9009,12876,60068,212238,21859,135377,36352,53667,62240,46606,47583,202425,206264,49505,57523,200019,210644,43357,174,3223,35916,8100,46844,138915,141995,152194,149440]);
const HOSTING_NAMES=/amazon|aws|google cloud|microsoft|azure|digitalocean|ovh|hetzner|linode|alibaba|aliyun|tencent|huawei|oracle|vultr|choopa|contabo|leaseweb|m247|scaleway|datacamp|cdn77|zenlayer|ucloud|colocrossing|frantech|clouvider|hostinger|kamatera|netcup|psychz|quadranet|g-core|gcore|hosting|datacenter|data center|servers?\b|vps|dedicated/i;
export function hostingNetwork(request){
 const asn=Number(request.cf?.asn)||0;const name=String(request.cf?.asOrganization||'');
 return HOSTING_ASNS.has(asn)||(name&&HOSTING_NAMES.test(name)&&!/cloudflare|akamai|fastly|apple/i.test(name));
}
// Pourquoi une requête ressemble à un robot ('' si elle ressemble à une vraie personne) :
// agent = se présente comme un robot ou un outil ; entetes = pas de langue (Accept-Language), qu'un vrai navigateur envoie
// toujours ; hebergeur = vient d'un serveur loué, d'un cloud ou d'un VPN commercial.
export function robotReason(request){
 const agent=request.headers.get('User-Agent')||'';
 if(!/^Mozilla\//.test(agent)||BOT_AGENT.test(agent))return 'agent';
 if(!(request.headers.get('Accept-Language')||'').trim())return 'entetes';
 if(hostingNetwork(request))return 'hebergeur';
 return '';
}
const prefetched=request=>/prefetch|prerender/i.test((request.headers.get('Sec-Purpose')||'')+(request.headers.get('Purpose')||'')+(request.headers.get('X-Purpose')||''));
const humanPageView=request=>request.method==='GET'&&!robotReason(request)&&!prefetched(request);
// Nom du réseau d'un visiteur (fournisseur d'accès ou hébergeur, donné par Cloudflare), pour les statistiques par pays.
export function visitNetwork(request){
 const name=String(request.cf?.asOrganization||'').replace(/[^\p{L}\p{N} .,&()'-]/gu,'').trim().slice(0,60);
 return name||(request.cf?.asn?'AS'+Number(request.cf.asn):'Réseau inconnu');
}
// Compteur de visiteurs du site en temps réel (migration 0017), pour l'onglet Visites de l'admin. Pages publiques
// seulement (pas l'admin, l'espace nzonzi, l'API ni les paiements), sans robots ni préchargements, et pas l'admin
// connectée (cookie Cloudflare Access). Une personne = une empreinte du jour (sel + IP + navigateur), jamais l'IP.
const SITE_VISIT_SKIP=/^\/(partenaire|api|stripe|assets|essai|medias|cdn-cgi|planner|boutique\/merci|boutique\/mesure|hors-ligne)(\/|$)/;
// Pages dont l'adresse contient un secret (lien du planner, session de paiement) : jamais envoyée à un compteur extérieur.
const SECRET_PATH=/^\/(planner|boutique\/merci)(\/|$)/;
// Provenance d'un visiteur : ?utm_source=… (liens partagés), sinon le site d'où il vient (en-tête Referer), regroupé
// par réseau ; « Accès direct » sans provenance (lien tapé, favori, beaucoup d'applis comme WhatsApp).
const SOURCE_NAMES=[[/(^|\.)instagram\.com$|^ig$|^instagram$/,'Instagram'],[/(^|\.)facebook\.com$|(^|\.)fb\.me$|^fb$|^facebook$/,'Facebook'],[/(^|\.)tiktok\.com$|^tiktok$/,'TikTok'],[/(^|\.)snapchat\.com$|^snapchat$/,'Snapchat'],[/(^|\.)whatsapp\.(com|net)$|^wa\.me$|^whatsapp$/,'WhatsApp'],[/^t\.co$|(^|\.)(x|twitter)\.com$|^twitter$|^x$/,'X (Twitter)'],[/(^|\.)linkedin\.com$|^lnkd\.in$|^linkedin$/,'LinkedIn'],[/(^|\.)youtube\.com$|^youtu\.be$|^youtube$/,'YouTube'],[/(^|\.)google\.[a-z.]+$|^google$/,'Google'],[/(^|\.)bing\.com$|^bing$/,'Bing'],[/(^|\.)(duckduckgo\.com|qwant\.com|ecosia\.org)$/,'Autre moteur de recherche'],[/(^|\.)yahoo\.[a-z.]+$/,'Yahoo']];
// Navigateurs intégrés aux applis : TikTok, Instagram, Facebook… n'envoient souvent pas de Referer, mais se
// reconnaissent à leur User-Agent (ex. « musical_ly » / « BytedanceWebview » pour TikTok, « Instagram », « FBAN »).
const IN_APP_NAMES=[[/musical_ly|BytedanceWebview|trill_|TikTok/i,'TikTok'],[/Instagram/,'Instagram'],[/FBAN|FBAV|FB_IAB|FBIOS/,'Facebook'],[/Snapchat/i,'Snapchat'],[/LinkedInApp/i,'LinkedIn'],[/Pinterest/i,'Pinterest'],[/\bWhatsApp\b/i,'WhatsApp']];
export function inAppSource(userAgent){
 for(const [test,name] of IN_APP_NAMES)if(test.test(userAgent))return name;
 return '';
}
export function visitSource(request){
 const url=new URL(request.url);
 const tagged=(url.searchParams.get('utm_source')||'').trim().toLowerCase().slice(0,60);
 let host='';
 try{host=new URL(request.headers.get('Referer')||'').hostname.toLowerCase();}catch{}
 const raw=tagged||host;
 if(!raw||/(^|\.)mon-nzonzi\.fr$/.test(raw)||raw===url.hostname)return inAppSource(request.headers.get('User-Agent')||'')||'Accès direct';
 for(const [test,name] of SOURCE_NAMES)if(test.test(raw))return name;
 return raw.replace(/^(www|m|l|lm)\./,'').replace(/[^a-z0-9.\-]/g,'').slice(0,60)||'Accès direct';
}
// Pays d'un visiteur : code à 2 lettres fourni par Cloudflare (request.cf.country), « XX » s'il est inconnu (T1 = Tor).
export function visitCountry(request){
 const c=String(request.cf?.country||'').toUpperCase();
 return /^[A-Z][A-Z0-9]$/.test(c)&&c!=='T1'?c:'XX';
}
// Empreinte du jour d'un visiteur (sel du jour + IP + navigateur), jamais l'IP elle-même.
async function siteVisitorHash(request,env,day){
 return familySha256([await daySalt(env,day),request.headers.get('CF-Connecting-IP')||'',request.headers.get('User-Agent')||'','site'].join('|'));
}
// Chemin d'une page pour les statistiques : sans « / » final ni paramètres, 120 caractères au plus.
export function pagePath(pathname){
 const p=String(pathname||'/').replace(/\/+$/,'')||'/';
 return p.slice(0,120);
}
// Actions des visiteurs (onglet Visites de l'admin). Côté serveur : déduites de la réponse du site (formulaire accepté,
// compte créé…). Côté navigateur : clics vers WhatsApp, les réseaux, le téléphone ou l'email (POST /suivi).
export const SITE_ACTIONS={
 recherche:'Recherche dans l’annuaire (filtres)',fiche:'Ouverture d’une fiche nzonzi',demande:'Demande envoyée à un nzonzi',
 page_inscription_nzonzi:'Page « S’inscrire comme nzonzi » ouverte',compte_nzonzi:'Compte nzonzi créé',connexion_nzonzi:'Connexion à l’espace nzonzi',
 compte_famille:'Compte famille créé',connexion_famille:'Connexion à l’espace famille',contact:'Message « Contactez-nous » envoyé',
 avis:'Avis laissé',paiement:'Paiement commencé (vers Stripe)',essai_planner:'Exemple du planner ouvert',achat_planner:'Achat du planner commencé (vers Stripe)',
 whatsapp:'Clic vers WhatsApp',instagram:'Clic vers Instagram',tiktok:'Clic vers TikTok',facebook:'Clic vers Facebook',x:'Clic vers X (Twitter)',
 telephone:'Clic sur un numéro de téléphone',email:'Clic sur une adresse email'
};
const CLIENT_ACTIONS=['whatsapp','instagram','tiktok','facebook','x','telephone','email'];
const SEARCH_PARAMS=['region','pays','communaute','ethnie','q','langue','ceremonie'];
// Action déduite d'une requête et de la réponse du site ('' si aucune).
export function siteActionOf(request,response){
 const url=new URL(request.url);const path=pagePath(url.pathname);const status=response.status;const to=response.headers.get('Location')||'';
 if(request.method==='GET'&&status===200){
  if(path==='/'&&SEARCH_PARAMS.some(k=>url.searchParams.get(k)))return 'recherche';
  if(/^\/nzonzi\/[a-z0-9-]{1,80}$/.test(path)&&!url.searchParams.has('envoye'))return 'fiche';
  if(path==='/partenaire/inscription')return 'page_inscription_nzonzi';
  if(path.startsWith('/boutique/essai'))return 'essai_planner';
  return '';
 }
 if(request.method!=='POST'||status!==303)return '';
 if(/^\/nzonzi\/[a-z0-9-]{1,80}$/.test(path)&&to.includes('envoye=1'))return 'demande';
 if(path==='/contact'&&to.includes('envoye=1'))return 'contact';
 if(path==='/partenaire/inscription'&&to.startsWith('/partenaire/code'))return 'compte_nzonzi';
 if(path==='/famille/inscription'&&to.startsWith('/famille/code'))return 'compte_famille';
 if(path==='/partenaire/connexion'&&response.headers.has('Set-Cookie'))return 'connexion_nzonzi';
 if(path==='/famille/connexion'&&response.headers.has('Set-Cookie'))return 'connexion_famille';
 if(path.startsWith('/avis/')&&to.startsWith('/avis/'))return 'avis';
 if(path==='/boutique'&&/^https:\/\/[a-z0-9.-]*stripe\.com\//.test(to))return 'achat_planner';
 if(path.startsWith('/reservation/')&&/^https:\/\/[a-z0-9.-]*stripe\.com\//.test(to))return 'paiement';
 return '';
}
export async function recordSiteAction(request,env,action,now=Date.now()){
 if(!env?.DB||!SITE_ACTIONS[action])return false;
 if(robotReason(request)||/(^|;\s*)CF_Authorization=/.test(request.headers.get('Cookie')||''))return false;
 try{
  const day=parisDay(now);const hash=await siteVisitorHash(request,env,day);
  const fresh=changed(await env.DB.prepare('INSERT OR IGNORE INTO site_action_seen (hash, day, action) VALUES (?, ?, ?)').bind(hash,day,action).run());
  await env.DB.prepare('INSERT INTO site_actions_daily (day, action, people, total) VALUES (?, ?, ?, 1) ON CONFLICT(day, action) DO UPDATE SET people = people + excluded.people, total = total + 1').bind(day,action,fresh?1:0).run();
  return true;
 }catch{return false;}
}
// POST /suivi {"a":"whatsapp"} : clic vers un site extérieur, envoyé par le petit script des pages publiques.
async function siteActionRoute(request,env,url){
 const none=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
 if(request.method!=='POST')return none(405);
 if(request.headers.get('Origin')!==url.origin)return none(403);
 if(!(request.headers.get('Content-Type')||'').startsWith('application/json'))return none(415);
 const body=await request.text();if(body.length>100)return none(413);
 let action;try{({a:action}=JSON.parse(body));}catch{return none(400);}
 if(!CLIENT_ACTIONS.includes(action))return none(400);
 await recordSiteAction(request,env,action);
 return none(204);
}
// Script des pages publiques : signale les clics vers WhatsApp, les réseaux, un téléphone ou un email (aucune donnée personnelle).
export const SITE_ACTION_SCRIPT='<script>document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=String(a.href||"").toLowerCase(),k="";if(h.indexOf("tel:")===0)k="telephone";else if(h.indexOf("mailto:")===0)k="email";else if(h.indexOf("wa.me/")>-1||h.indexOf("whatsapp.")>-1)k="whatsapp";else if(h.indexOf("instagram.com")>-1)k="instagram";else if(h.indexOf("tiktok.com")>-1)k="tiktok";else if(h.indexOf("facebook.com")>-1||h.indexOf("fb.me")>-1)k="facebook";else if(h.indexOf("//x.com")>-1||h.indexOf("twitter.com")>-1)k="x";if(!k)return;try{fetch("/suivi",{method:"POST",keepalive:true,headers:{"Content-Type":"application/json"},body:JSON.stringify({a:k})}).catch(function(){});}catch(_){}},true);</script>';
export async function recordSiteVisit(request,env,response,now=Date.now()){
 if(!env?.DB||request.method!=='GET'||prefetched(request))return false;
 if(!(response.status===200||(response.status===503&&siteClosed(request,env)))||!(response.headers.get('Content-Type')||'').startsWith('text/html'))return false;
 const url=new URL(request.url);
 if(SITE_VISIT_SKIP.test(url.pathname)||/(^|;\s*)CF_Authorization=/.test(request.headers.get('Cookie')||''))return false;
 const robot=robotReason(request);
 if(robot){
  // Non comptée comme visite, mais notée (pays, raison, réseau) pour que l'admin voie ce qui a été écarté.
  await env.DB.prepare('INSERT INTO site_robots_daily (day, country, reason, network, hits) VALUES (?, ?, ?, ?, 1) ON CONFLICT(day, country, reason, network) DO UPDATE SET hits = hits + 1').bind(parisDay(now),visitCountry(request),robot,visitNetwork(request)).run().catch(()=>{});
  return false;
 }
 try{
  const day=parisDay(now);const country=visitCountry(request);
  const detail=(kind,value)=>env.DB.prepare('INSERT INTO site_country_details_daily (day, country, kind, value, n) VALUES (?, ?, ?, ?, 1) ON CONFLICT(day, country, kind, value) DO UPDATE SET n = n + 1').bind(day,country,kind,value).run().catch(()=>{});
  const hash=await siteVisitorHash(request,env,day);
  const path=url.pathname.slice(0,200);
  const fresh=changed(await env.DB.prepare('INSERT OR IGNORE INTO site_presence (hash, day, last_at, path) VALUES (?, ?, ?, ?)').bind(hash,day,now,path).run());
  if(!fresh)await env.DB.prepare('UPDATE site_presence SET last_at = ?, path = ? WHERE hash = ?').bind(now,path,hash).run();
  else{
   await env.DB.prepare('INSERT INTO site_sources_daily (day, source, visitors) VALUES (?, ?, 1) ON CONFLICT(day, source) DO UPDATE SET visitors = visitors + 1').bind(day,visitSource(request)).run().catch(()=>{});
   await env.DB.prepare('INSERT INTO site_countries_daily (day, country, visitors) VALUES (?, ?, 1) ON CONFLICT(day, country) DO UPDATE SET visitors = visitors + 1').bind(day,country).run().catch(()=>{});
   await detail('source',visitSource(request));await detail('reseau',visitNetwork(request));
  }
  await detail('page',pagePath(url.pathname));
  await env.DB.prepare('INSERT INTO site_pages_daily (day, path, views, entries) VALUES (?, ?, 1, ?) ON CONFLICT(day, path) DO UPDATE SET views = views + 1, entries = entries + excluded.entries').bind(day,pagePath(url.pathname),fresh?1:0).run().catch(()=>{});
  await env.DB.prepare('INSERT INTO site_visits_daily (day, visitors, views) VALUES (?, ?, 1) ON CONFLICT(day) DO UPDATE SET visitors = visitors + excluded.visitors, views = views + 1').bind(day,fresh?1:0).run();
  return true;
 }catch{return false;}
}
// Chiffres du compteur du site : personnes actives dans les 5 dernières minutes (et leurs pages), aujourd'hui, jours récents.
export async function siteLiveVisits(env,now=Date.now()){
 if(!env?.DB)return null;
 try{
  const since=now-5*6e4;const day=parisDay(now);
  const active=await env.DB.prepare('SELECT COUNT(*) AS n FROM site_presence WHERE last_at >= ?').bind(since).first();
  const {results:pages}=await env.DB.prepare('SELECT path, COUNT(*) AS n FROM site_presence WHERE last_at >= ? GROUP BY path ORDER BY n DESC, path LIMIT 8').bind(since).all();
  const {results:days}=await env.DB.prepare('SELECT day, visitors, views FROM site_visits_daily ORDER BY day DESC LIMIT 30').bind().all();
  const today=days.find(d=>d.day===day)||{visitors:0,views:0};
  return {at:new Date(now).toISOString(),date:day,active:Number(active?.n)||0,activePages:pages.map(p=>({path:p.path,visitors:Number(p.n)||0})),today:{date:day,visitors:Number(today.visitors)||0,views:Number(today.views)||0},days:days.map(d=>({date:d.day,visitors:Number(d.visitors)||0,views:Number(d.views)||0})).reverse()};
 }catch{return null;}
}
// Suivi des inscriptions nzonzi (migration 0018), bloc « Inscriptions » de l'onglet Nzonzi de l'admin. Sans cookie, comme le
// compteur du site : une personne = une empreinte du jour (sel + IP + navigateur), jamais l'IP, effacée le lendemain.
// Étapes anonymes comptées une fois par personne et par jour : page (ouvre /partenaire/inscription), debut (premier champ
// rempli, signalé par la page), erreur (envoi refusé). La suite (compte, code, profil) se lit dans les comptes nzonzi.
// Ni robots, ni préchargements, ni l'admin connectée (cookie Cloudflare Access).
const SIGNUP_STEPS=['page','debut','erreur'];
export const SIGNUP_FUNNEL_FROM='2026-12-16';
export async function recordSignupStep(request,env,step,now=Date.now()){
 if(!env?.DB||!SIGNUP_STEPS.includes(step))return false;
 const agent=request.headers.get('User-Agent')||'';
 if(robotReason(request)||prefetched(request))return false;
 if(/(^|;\s*)CF_Authorization=/.test(request.headers.get('Cookie')||''))return false;
 try{
  const day=parisDay(now);
  const hash=await familySha256([await daySalt(env,day),request.headers.get('CF-Connecting-IP')||'',agent,'inscription'].join('|'));
  if(!changed(await env.DB.prepare('INSERT OR IGNORE INTO signup_funnel_seen (hash, step, day) VALUES (?, ?, ?)').bind(hash,step,day).run()))return false;
  await env.DB.prepare('INSERT INTO signup_funnel_daily (day, step, people) VALUES (?, ?, 1) ON CONFLICT(day, step) DO UPDATE SET people = people + 1').bind(day,step).run();
  return true;
 }catch{return false;}
}
// Étapes vues par le Worker lui-même : page d'inscription affichée (200), envoi refusé (400).
async function recordSignupPage(request,env,response){
 const path=new URL(request.url).pathname.replace(/\/$/,'');
 if(path!=='/partenaire/inscription')return false;
 if(request.method==='GET'&&response.status===200)return recordSignupStep(request,env,'page');
 if(request.method==='POST'&&response.status===400)return recordSignupStep(request,env,'erreur');
 return false;
}
// POST /partenaire/suivi {"etape":"debut"} : premier champ rempli sur la page d'inscription (anonyme).
// {"etape":"profil"} : premier champ rempli dans le formulaire de profil par un nzonzi connecté qui n'a pas encore envoyé de profil.
async function signupTrackRoute(request,env,url){
 const none=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
 if(request.method!=='POST')return none(405);
 if(request.headers.get('Origin')!==url.origin)return none(403);
 if(!(request.headers.get('Content-Type')||'').startsWith('application/json'))return none(415);
 const body=await request.text();if(body.length>100)return none(413);
 let step;try{({etape:step}=JSON.parse(body));}catch{return none(400);}
 if(!env.DB)return none(204);
 if(step==='debut'){await recordSignupStep(request,env,'debut');return none(204);}
 if(step==='profil'){
  const session=await nzonziSession(request,env);if(!session)return none(401);
  try{await env.DB.prepare('UPDATE nzonzi_accounts SET profile_started_at = ? WHERE id = ? AND profile_started_at IS NULL AND NOT EXISTS (SELECT 1 FROM nzozi_profiles p WHERE p.user_id = nzonzi_accounts.id)').bind(new Date().toISOString(),session.id).run();}catch{}
  return none(204);
 }
 return none(400);
}
// Entonnoir pour l'admin (/api/admin/inscriptions?periode=7|30|tout). Les comptes de l'équipe (NZOZI_ADMIN_EMAILS) sont exclus.
// abandons : comptes créés sans profil envoyé, avec l'étape où la personne s'est arrêtée et les relances déjà envoyées.
export async function adminSignupsApi(request,env,url,now=Date.now()){
 if(request.method!=='GET')return json({error:'Méthode non autorisée.'},405);
 if(!env.DB)return json({error:'Base de données indisponible.'},503);
 const period=['7','30','tout'].includes(url.searchParams.get('periode'))?url.searchParams.get('periode'):'30';
 const today=parisDay(now);
 const fromDay=period==='tout'?'':new Date(Date.parse(today+'T00:00:00Z')-(Number(period)-1)*864e5).toISOString().slice(0,10);
 const fromIso=fromDay?new Date(parisMidnight(fromDay)).toISOString():'';
 try{
  const {results:steps}=await env.DB.prepare('SELECT step, SUM(people) AS n FROM signup_funnel_daily WHERE day >= ? GROUP BY step').bind(fromDay).all();
  const step=name=>Number(steps.find(r=>r.step===name)?.n)||0;
  const team=emailSet(env.NZOZI_ADMIN_EMAILS);
  const {results}=await env.DB.prepare(`SELECT a.id, a.name, a.email, a.created_at, a.verified_at, a.profile_started_at, p.user_id IS NOT NULL AS has_profile, p.published_json IS NOT NULL AS published,
   (SELECT COUNT(*) FROM followup_mails f WHERE f.ref = a.id AND f.kind LIKE 'signup-%') AS reminders
   FROM nzonzi_accounts a LEFT JOIN nzozi_profiles p ON p.user_id = a.id WHERE a.created_at >= ? ORDER BY a.created_at DESC LIMIT 2000`).bind(fromIso).all();
  const accounts=results.filter(a=>!team.has(String(a.email).toLowerCase()));
  const verified=accounts.filter(a=>a.verified_at);
  const sent=accounts.filter(a=>a.has_profile);
  return json({period,from:fromDay||null,trackedFrom:SIGNUP_FUNNEL_FROM,
   steps:{page:step('page'),debut:step('debut'),erreur:step('erreur'),comptes:accounts.length,confirmes:verified.length,profilCommence:verified.filter(a=>a.has_profile||a.profile_started_at).length,profilEnvoye:sent.length,enLigne:sent.filter(a=>a.published).length},
   abandons:accounts.filter(a=>!a.has_profile).slice(0,300).map(a=>({name:a.name,email:a.email,createdAt:a.created_at,stage:!a.verified_at?'code':a.profile_started_at?'profil-commence':'profil-vide',profileStartedAt:a.profile_started_at||null,reminders:Number(a.reminders)||0}))});
 }catch{return json({error:'Suivi des inscriptions indisponible.'},503);}
}
// Chiffres du widget iPhone de la propriétaire (/widget/chiffres.json). Adresse publique, car un widget ne peut pas se
// connecter à Cloudflare Access : elle ne donne donc que des totaux. Jamais de nom, email, ville, date, message ni montant.
// Demandes comptées à partir du 15/12/2026 à 0 h (Paris) : celles d'avant étaient des tests de la propriétaire. Les demandes
// envoyées avec une adresse de l'équipe (NZOZI_ADMIN_EMAILS) sont aussi des tests. Rien n'est supprimé de la base.
const WIDGET_REQUESTS_FROM='2026-12-14T23:00:00.000Z';
export async function widgetStats(env,now=Date.now(),countFrom=WIDGET_REQUESTS_FROM){
 const site=await siteLiveVisits(env,now);
 const day=parisDay(now);const start=Date.parse(day+'T00:00:00Z');const dayAt=n=>new Date(start-n*864e5).toISOString().slice(0,10);
 const since=d=>new Date(parisMidnight(d)).toISOString();
 const n=async(sql,...args)=>Number((await env.DB.prepare(sql).bind(...args).first())?.n)||0;
 const team=[...emailSet(env.NZOZI_ADMIN_EMAILS)];
 const requests="SELECT COUNT(*) AS n FROM contact_requests WHERE status != 'pending' AND created_at >= ?"+(team.length?' AND lower(trim(family_email)) NOT IN ('+team.map(()=>'?').join(',')+')':'');
 const asked=(sql,...args)=>n(requests+sql,countFrom,...team,...args);
 const byDay=new Map((site?.days||[]).map(d=>[d.date,d.visitors]));
 return {
  v:1,
  demandes:{aujourdhui:await asked(' AND created_at >= ?',since(day)),semaine:await asked(' AND created_at >= ?',since(dayAt(6))),mois:await asked(' AND created_at >= ?',since(day.slice(0,7)+'-01')),sansReponse:await asked(' AND read_at IS NULL AND created_at < ?',new Date(now-2*864e5).toISOString())},
  nzonzi:{enLigne:await n('SELECT COUNT(*) AS n FROM nzozi_profiles WHERE published_json IS NOT NULL'),aValider:await n("SELECT COUNT(*) AS n FROM nzozi_profiles WHERE status = 'pending'")},
  visiteurs:site?{aujourdhui:site.today.visitors,jours:Array.from({length:7},(_,i)=>byDay.get(dayAt(6-i))||0)}:null,
 };
}
async function widgetRoute(request,env){
 if(!['GET','HEAD'].includes(request.method))return json({error:'Méthode non autorisée.'},405);
 if(!env.DB)return json({error:'Base de données indisponible.'},503);
 try{
  const response=json(await widgetStats(env));
  response.headers.set('Cache-Control','public, max-age=60');response.headers.set('X-Robots-Tag','noindex, nofollow');
  return request.method==='HEAD'?new Response(null,response):response;
 }catch{return json({error:'Chiffres indisponibles.'},503);}
}
export async function recordProfileView(request,env,slug,now=Date.now()){
 if(!env?.DB||request.method!=='GET')return false;
 if(robotReason(request)||prefetched(request))return false;
 const agent=request.headers.get('User-Agent')||'';
 try{
  const owner=await env.DB.prepare('SELECT user_id FROM nzozi_profiles WHERE slug = ? AND published_json IS NOT NULL').bind(slug).first();
  if(!owner)return false;
  if(/(^|;\s*)mnz_nzonzi=/.test(request.headers.get('Cookie')||'')){const session=await nzonziSession(request,env);if(session?.id===owner.user_id)return false;}
  const day=parisDay(now);
  const hash=await familySha256([await daySalt(env,day),request.headers.get('CF-Connecting-IP')||'',agent,slug].join('|'));
  if(!changed(await env.DB.prepare('INSERT OR IGNORE INTO profile_view_seen (hash, day) VALUES (?, ?)').bind(hash,day).run()))return false;
  await env.DB.prepare('INSERT INTO profile_views (profile_slug, day, visits) VALUES (?, ?, 1) ON CONFLICT(profile_slug, day) DO UPDATE SET visits = visits + 1').bind(slug,day).run();
  // Pays du visiteur (migration 0028), pour le bilan de la semaine : une erreur ici n'empêche pas de compter la visite.
  try{await env.DB.prepare('INSERT INTO profile_view_countries (profile_slug, day, country, visits) VALUES (?, ?, ?, 1) ON CONFLICT(profile_slug, day, country) DO UPDATE SET visits = visits + 1').bind(slug,day,visitCountry(request)).run();}catch{}
  return true;
 }catch{return false;}
}
// Visites d'une fiche : aujourd'hui, 7 et 30 derniers jours, depuis la mise en ligne, et le détail jour par jour de la
// période choisie (month = « AAAA-MM » : un mois passé ou en cours ; sinon les 30 derniers jours).
export async function profileVisits(env,slug,now=Date.now(),month=''){
 if(!env?.DB||!slug)return null;
 try{
  const todayDay=parisDay(now);
  const today=Date.parse(todayDay+'T00:00:00Z');
  const dayAt=t=>new Date(t).toISOString().slice(0,10);
  const last30=Array.from({length:30},(_,i)=>dayAt(today-(29-i)*864e5));
  const {results:months}=await env.DB.prepare('SELECT DISTINCT substr(day, 1, 7) AS month FROM profile_views WHERE profile_slug = ? ORDER BY month DESC LIMIT 24').bind(slug).all();
  const monthList=[...new Set([todayDay.slice(0,7),...months.map(r=>r.month)])].filter(m=>m<=todayDay.slice(0,7)).sort().reverse();
  const period=/^\d{4}-(0[1-9]|1[0-2])$/.test(month||'')&&monthList.includes(month)?month:'';
  let days=last30;
  if(period){const first=Date.parse(period+'-01T00:00:00Z');days=[];for(let t=first;dayAt(t).startsWith(period)&&t<=today;t+=864e5)days.push(dayAt(t));}
  const from=days[0]<last30[0]?days[0]:last30[0];
  const {results}=await env.DB.prepare('SELECT day, visits FROM profile_views WHERE profile_slug = ? AND day >= ?').bind(slug,from).all();
  const byDay=new Map(results.map(r=>[r.day,Number(r.visits)||0]));
  const series=list=>list.map(day=>({day,visits:byDay.get(day)||0}));
  const total=await env.DB.prepare('SELECT COALESCE(SUM(visits), 0) AS total FROM profile_views WHERE profile_slug = ?').bind(slug).first();
  const sum=list=>list.reduce((n,d)=>n+d.visits,0);
  const recent=series(last30);const chosen=series(days);
  return {period,months:monthList,days:chosen,periodTotal:sum(chosen),today:recent.at(-1).visits,week:sum(recent.slice(-7)),month:sum(recent),total:Number(total?.total)||0,todayDay};
 }catch{return null;}
}
// En-têtes de sécurité ajoutés à toutes les réponses (sans écraser ceux déjà définis par une route).
// CSP : tout le site est servi par le Worker (polices, images, scripts) ; seuls les formulaires peuvent mener à Stripe
// (paiement, après redirection). 'unsafe-inline' reste nécessaire : les pages contiennent leurs scripts et styles.
// Exception : le compteur de visiteurs Cloudflare Web Analytics (script static.cloudflareinsights.com, envoi vers cloudflareinsights.com).
export const CONTENT_SECURITY_POLICY="default-src 'self'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://cloudflareinsights.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self' https://*.stripe.com; upgrade-insecure-requests";
const SECURITY_HEADERS={'Strict-Transport-Security':'max-age=31536000','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=(), usb=(), interest-cohort=()','Cross-Origin-Opener-Policy':'same-origin'};
export function withSecurityHeaders(response){
 const secured=new Response(response.body,response);
 for(const [name,value] of Object.entries(SECURITY_HEADERS))if(!secured.headers.has(name))secured.headers.set(name,value);
 if((secured.headers.get('Content-Type')||'').startsWith('text/html')&&!secured.headers.has('Content-Security-Policy'))secured.headers.set('Content-Security-Policy',CONTENT_SECURITY_POLICY);
 return secured;
}
// Compteur de visiteurs Cloudflare Web Analytics (gratuit, sans cookie) : actif seulement si le secret
// CF_WEB_ANALYTICS_TOKEN est défini (jeton « Manage site » du tableau de bord Cloudflare, 32 caractères hexadécimaux).
// Ajouté aux pages HTML publiques réussies, pas à l'administration.
export function analyticsBeacon(env){
 const token=String(env?.CF_WEB_ANALYTICS_TOKEN||'').trim();
 return /^[0-9a-f]{32}$/i.test(token)?`<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${token}"}'></script>`:'';
}
async function withWebAnalytics(request,env,response){
 const path0=new URL(request.url).pathname;
 const beacon=(env?.DB&&!SITE_VISIT_SKIP.test(path0)?SITE_ACTION_SCRIPT:'')+analyticsBeacon(env);
 if(!beacon||request.method!=='GET'||(response.status!==200&&!(response.status===503&&siteClosed(request,env)))||!(response.headers.get('Content-Type')||'').startsWith('text/html'))return response;
 const path=new URL(request.url).pathname;
 if(path.startsWith('/partenaire/admin')||SECRET_PATH.test(path))return response;
 const page=await response.text();
 const end=page.lastIndexOf('</body>');
 if(end<0)return new Response(page,response);
 return new Response(page.slice(0,end)+beacon+page.slice(end),response);
}
// Boutique, seulement quand la vente des planners est ouverte : bouton à côté de « Se connecter », lien en bas de page,
// encart sur la page d'accueil (shopTeaser, planner.js) et encarts dans les articles du blog (blogPlanner).
async function withShopLink(request,env,response){
 if(!plannerOpen(env)||!(response.headers.get('Content-Type')||'').startsWith('text/html'))return response;
 const html=await response.text();
 return new Response(html
  .replace('<details class="nav-login">','<a class="btn secondary nav-shop" href="/boutique">Boutique</a><details class="nav-login">')
  .replace('<section class="about" aria-labelledby="about-title">',match=>shopTeaser(request,env)+match)
  .replace(/<!--planner:(homme|couple|deux)-->/g,(_,key)=>blogPlanner(request,env,key))
  .replace('<a href="/blog">Blog</a><a href="/famille">','<a href="/boutique">Boutique</a><a href="/blog">Blog</a><a href="/famille">'),response);
}
// Bandeau cookies et pixels publicitaires (catalog.js, TRACKING_PLATFORMS) : seulement si au moins un identifiant est
// défini, sur les pages HTML publiques réussies. Aucun pixel n'est chargé avant « Accepter » ; la CSP de la page
// est élargie aux seules plateformes actives. « Lead » est envoyé quand une famille vient d'envoyer une demande.
async function withTracking(request,env,response){
 const config=trackingConfig(env);
 if(!Object.keys(config).length||request.method!=='GET'||response.status!==200||!(response.headers.get('Content-Type')||'').startsWith('text/html'))return response;
 const url=new URL(request.url);
 if(!trackedPath(url.pathname))return response;
 let page=await response.text();
 const end=page.lastIndexOf('</body>');
 if(end<0)return new Response(page,response);
 const lead=url.pathname.startsWith('/nzonzi/')&&url.searchParams.get('envoye')==='1';
 page=page.slice(0,end)+consentSnippet(config,{lead})+page.slice(end);
 page=page.replace('</nav></div></footer>',cookiesLink+'</nav></div></footer>');
 const tracked=new Response(page,response);
 tracked.headers.set('Content-Security-Policy',trackingCsp(CONTENT_SECURITY_POLICY,config));
 return tracked;
}
const notFoundHtml=()=>layout('Page introuvable','<main class="article" id="main"><div class="shell"><h1>Page introuvable</h1><p>Cette page n’existe pas ou a été déplacée.</p><div style="display:flex;flex-wrap:wrap;align-items:center;gap:14px 22px;margin:24px 0 64px"><a class="btn" href="/">Voir les nzonzi</a><a class="link" href="/blog">Lire le blog</a></div></div></main>');
const app = {
// Tâche planifiée quotidienne (wrangler.toml, [triggers]) : invitations à donner un avis après la cérémonie.
// Suivi des nzonzi (worker/followup.js) : rappels d'inscription, demandes sans réponse, rappels de cérémonie, résumé du lundi.
// Réservations payantes : versements, emails de solde et de confirmation (sans effet si Stripe n'est pas configuré).
async scheduled(event,env,ctx){
 // Lundi après-midi : seulement le bilan de la semaine, pour les nzonzi qui ne l'ont pas encore reçu.
 if(event?.cron===WEEKLY_CRON)return background(ctx,nzonziWeeklyCron(env));
 if(event?.cron===SIGNUP_CODE_CRON)return background(ctx,nzonziSignupCodeCron(env));
 await background(ctx,sendReviewInvitations(env));if(env.DB)await background(ctx,forgetOldViews(env,parisDay()));await background(ctx,bookingsCron(env,undefined,Date.now(),ctx));await background(ctx,nzonziFollowupCron(env));await background(ctx,familyFollowupCron(env));await background(ctx,planCron(env));await background(ctx,preparationCron(env));},
// Langue : /langue/nl ou /langue/fr mémorise le choix ; les pages sont traduites à la sortie (worker/i18n.js).
async fetch(request,env,ctx){const choice=languageRoute(request);if(choice)return withSecurityHeaders(choice);const response=await app.route(request,env,ctx);await background(ctx,recordSiteVisit(request,env,response));{const action=siteActionOf(request,response);if(action)await background(ctx,recordSiteAction(request,env,action));}await background(ctx,recordSignupPage(request,env,response));return withSecurityHeaders(await withWebAnalytics(request,env,await localize(request,await withAppNav(request,await withShopLink(request,env,await withTracking(request,env,response))))));},
async route(request,env,ctx){
 const url=new URL(request.url);
 const trial=await appTestRoute(request);if(trial)return trial;
 if(await appHiddenPhoto(request,url.pathname))return new Response('Introuvable',{status:404,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'private, no-store'}});
 if(url.pathname==='/favicon.ico')return new Response(null,{status:301,headers:{Location:'/assets/favicon.png','Cache-Control':'public, max-age=86400'}});const readApi=url.pathname==='/api/demandes';const photo=url.pathname==='/api/photo';const api=url.pathname==='/api/profil';const profileView=url.pathname==='/partenaire/profil'||url.pathname==='/partenaire/profil/';const partner=url.pathname==='/partenaire'||url.pathname==='/partenaire/'||profileView;
 const adminView=url.pathname==='/partenaire/admin';const reviewsApiPath=url.pathname==='/api/admin/avis';const paymentsAdminPath=url.pathname==='/api/admin/paiements';const familiesAdminPath=url.pathname==='/api/admin/familles';const visitsAdminPath=url.pathname==='/api/admin/visites';const signupsAdminPath=url.pathname==='/api/admin/inscriptions';const adminPhotoPath=url.pathname==='/api/admin/photo';const shopAdminPath=url.pathname==='/api/admin/boutique';const adminApiPath=shopAdminPath||url.pathname==='/api/admin/profils'||adminPhotoPath||reviewsApiPath||paymentsAdminPath||familiesAdminPath||visitsAdminPath||signupsAdminPath;
 const messagesApi=url.pathname==='/api/messages';const rdvApi=url.pathname==='/api/rendez-vous';
 const paymentsApi=url.pathname==='/api/reservations'||url.pathname==='/api/paiements/stripe'||messagesApi||rdvApi;
 // Pages publiques des réservations (lien personnel de la famille) et webhook Stripe (signé) : hors de Cloudflare Access.
 // Avant l'ouverture : page « Bientôt disponible » à la place de l'accueil, des fiches, de la FAQ et d'« À propos ».
 // Photo publique d'un nzonzi (validée par l'admin), affichée dans l'annuaire et sur sa fiche.
 // App installable (manifeste, service worker, page « Pas de connexion ») et notifications (worker/push.js).
 {const pwa=pwaRoute(request,url.pathname);if(pwa)return pwa;}
 if(url.pathname==='/api/notifications')return pushRoute(request,env,url,{nzonzi:await nzonziSession(request,env),famille:await familySession(request,env)});
 const photoMatch=url.pathname.match(/^\/photo\/nzonzi\/([^/]+)$/);if(photoMatch)return publicPhoto(request,env,photoMatch[1],url.searchParams.get('v'));
 if(url.pathname==='/widget/chiffres.json')return widgetRoute(request,env);
 if(siteClosed(request,env))return comingSoonResponse(request);
 if(url.pathname==='/stripe/webhook')return stripeWebhook(request,env,ctx);
 if(url.pathname.startsWith('/reservation/'))return bookingRoute(request,env,url.pathname.slice(13),ctx);
 // Planners : boutique publique et liens personnels (worker/planner.js).
 if(url.pathname.startsWith('/medias/'))return shopMedia(request,env,url);
 if(url.pathname.startsWith('/planner/'))return plannerRoute(request,env,url);
 if(url.pathname==='/boutique'||url.pathname.startsWith('/boutique/')){const shop=await shopRoute(request,env,url,ctx);if(shop)return shop;}
 if(url.pathname.startsWith('/echange/'))return conversationRoute(request,env,url.pathname.slice(9),ctx);
 // « Profil » de la barre du bas sur téléphone (worker/mobile.js) : réglages, langues, liens du bas de page.
 if((url.pathname==='/menu'||url.pathname==='/menu/')&&await appEnabled(request)){
  if(!['GET','HEAD'].includes(request.method))return new Response('Méthode non autorisée',{status:405});
  const family=await familySession(request,env);const nzonzi=family?null:await nzonziSession(request,env);let person=family?{name:family.name}:null;
  if(nzonzi&&env.DB){try{const row=await env.DB.prepare('SELECT slug, profile_json, published_json IS NOT NULL AS published FROM nzozi_profiles WHERE user_id = ?').bind(nzonzi.id).first();if(row){const p=JSON.parse(row.profile_json);person={name:[p.firstName,p.lastName].filter(Boolean).join(' '),slug:row.published?row.slug:null};}}catch{person=null;}}
  return page(request.method==='HEAD'?null:menuPage({role:family?'famille':nzonzi?'nzonzi':'visiteur',person,shop:plannerOpen(env)}),200,true);
 }
 // Compte famille (email + mot de passe, worker/family.js) : hors de Cloudflare Access.
 if(url.pathname==='/famille'||url.pathname.startsWith('/famille/'))return familyRoute(request,env,url.pathname,ctx);
 // Compte nzonzi (email + mot de passe, worker/nzonzi-account.js) : inscription, connexion, code, mot de passe oublié.
 const authPath=url.pathname.length>12&&url.pathname.endsWith('/')?url.pathname.slice(0,-1):url.pathname;
 if(NZONZI_AUTH_PATHS.includes(authPath))return nzonziAuthRoute(request,env,authPath);
 // Désinscription des bilans de visites et des relances (lien personnel dans ces emails, sans connexion).
 if(url.pathname==='/partenaire/emails')return nzonziEmailsRoute(request,env,url);
 // Suivi des inscriptions : premier champ rempli (page d'inscription, formulaire de profil). Sans cookie ni donnée personnelle.
 if(url.pathname==='/partenaire/suivi')return signupTrackRoute(request,env,url);
 // Clics vers WhatsApp, réseaux, téléphone, email (statistiques de l'admin, sans donnée personnelle).
 if(url.pathname==='/suivi')return siteActionRoute(request,env,url);
 if(adminView||adminApiPath){
  const id=request.headers.get('oai-authenticated-user-id');const email=(request.headers.get('oai-authenticated-user-email')||'').trim().toLowerCase();
  if(!id||!email)return adminApiPath?json({error:'Connexion requise.'},401):page(spaceGatePage('login'),401,true);
  if(!emailSet(env.NZOZI_ADMIN_EMAILS).has(email))return adminApiPath?json({error:'Accès non autorisé.'},403):page(spaceGatePage('denied'),403,true);
  if(reviewsApiPath)return reviewsAdminApi(request,env,url);
  if(paymentsAdminPath)return adminPaymentsApi(request,env,url,ctx);
  if(shopAdminPath)return adminPlannerApi(request,env,url);
  if(familiesAdminPath)return adminFamiliesApi(request,env);
 if(visitsAdminPath)return adminVisitsApi(request,env);
  if(signupsAdminPath)return adminSignupsApi(request,env,url);
  // Photo envoyée par un nzonzi, pour la vérifier avant de valider son profil.
  // Photo d'un nzonzi : l'admin peut la voir, l'ajouter, la changer ou la retirer (inscription assistée).
  if(adminPhotoPath){const userId=url.searchParams.get('user')||'';if(!userId||userId.length>200)return json({error:'Requête invalide.'},400);if(request.method!=='GET'){if(!env.DB)return json({error:'Base de données indisponible.'},503);if(!await env.DB.prepare('SELECT 1 AS found FROM nzozi_profiles WHERE user_id = ?').bind(userId).first())return json({error:'Profil introuvable.'},404);}return photoRoute(request,env,url,userId);}
  if(adminApiPath)return adminApi(request,env,url,ctx);
  if(!['GET','HEAD'].includes(request.method))return new Response('Méthode non autorisée',{status:405});
  return page(request.method==='HEAD'?null:adminPage(adminPaymentsSection(env),adminPlannerSection()),200,true);
 }
 if(api||partner||photo||readApi||paymentsApi){
  // Identité du nzonzi : sa session (cookie mnz_nzonzi). En production, cloudflare/entry.js ne fournit les en-têtes
  // oai-authenticated-user-* (Cloudflare Access vérifié) que pour l'admin ; ils ne servent ici qu'aux tests.
  const session=await nzonziSession(request,env);
  const id=session?.id||request.headers.get('oai-authenticated-user-id');const email=(session?.email||request.headers.get('oai-authenticated-user-email')||'').trim().toLowerCase();
  if(!id||!email)return (api||photo||readApi||paymentsApi)?json({error:'Connexion requise.'},401):new Response(null,{status:303,headers:{Location:nzonziLoginPath(profileView?'/partenaire/profil':'/partenaire'),'Cache-Control':'private, no-store'}});
  // NZOZI_OPEN_SIGNUP="true" : tout email vérifié par Cloudflare Access peut créer un profil (publié seulement après validation).
  if(env.NZOZI_OPEN_SIGNUP!=='true'&&!emailSet(env.NZOZI_ALLOWED_EMAILS).has(email))return (api||photo||readApi||paymentsApi)?json({error:'Accès non autorisé.'},403):page(spaceGatePage('denied'),403,true);
  if(rdvApi)return partnerRdvApi(request,env,url,ctx,id);
  if(messagesApi)return partnerMessagesApi(request,env,url,ctx,id,email);
  if(paymentsApi)return partnerPaymentsApi(request,env,url,ctx,id,email);

  if(photo)return photoRoute(request,env,url,id);
  // Le nzonzi confirme avoir reçu une demande : la famille est prévenue par email (une seule fois).
  if(readApi){
   if(request.method!=='POST')return json({error:'Méthode non autorisée.'},405);
   if(!env.DB)return json({error:'Service indisponible.'},503);
   if(request.headers.get('Origin')!==url.origin)return json({error:'Origine non autorisée.'},403);
   if(!(request.headers.get('Content-Type')||'').startsWith('application/json'))return json({error:'Format non autorisé.'},415);
   const body=await request.text();if(body.length>500)return json({error:'Requête trop volumineuse.'},413);
   let reference;try{({reference}=JSON.parse(body));}catch{return json({error:'Requête invalide.'},400);}
   if(typeof reference!=='string'||!reference||reference.length>100)return json({error:'Requête invalide.'},400);
   try{
    const row=await env.DB.prepare("SELECT c.family_name, c.family_email, c.read_at, p.published_json, p.profile_json, p.slug FROM contact_requests c JOIN nzozi_profiles p ON p.slug = c.profile_slug WHERE c.reference = ? AND p.user_id = ? AND c.status != 'pending'").bind(reference,id).first();
    if(!row)return json({error:'Demande introuvable.'},404);
    if(row.read_at)return json({readAt:row.read_at});
    const readAt=new Date().toISOString();
    await env.DB.prepare('UPDATE contact_requests SET read_at = ? WHERE reference = ? AND read_at IS NULL').bind(readAt,reference).run();
    const nz=JSON.parse(row.published_json||row.profile_json);
    await background(ctx,sendMail(env,familyReadMail(env,url.origin,row,nz)));
    return json({readAt});
   }catch{return json({error:'Action impossible pour le moment. Réessayez.'},503);}
  }
  if(api){
   if(!['GET','PUT'].includes(request.method))return json({error:'Méthode non autorisée.'},405);
   if(!env.DB)return json({error:'Enregistrement temporairement indisponible.'},503);
   try{
    if(request.method==='GET'){const row=await env.DB.prepare('SELECT profile_json, updated_at, status, published_json IS NOT NULL AS published, slug FROM nzozi_profiles WHERE user_id = ?').bind(id).first();return json({profile:row?JSON.parse(row.profile_json):null,updatedAt:row?.updated_at||null,status:row?.status||null,published:Boolean(row?.published),slug:row?.published?row.slug:null});}
    if(request.headers.get('Origin')!==url.origin)return json({error:'Origine non autorisée.'},403);
    if(!(request.headers.get('Content-Type')||'').startsWith('application/json'))return json({error:'Format non autorisé.'},415);
    const body=await request.text();if(body.length>16000)return json({error:'Profil trop volumineux.'},413);
    let profile;try{profile=validateProfile(JSON.parse(body));}catch(e){return json({error:e.message},400);}
    const before=await env.DB.prepare('SELECT status, published_json IS NOT NULL AS published FROM nzozi_profiles WHERE user_id = ?').bind(id).first();
    const updatedAt=new Date().toISOString();await env.DB.prepare("INSERT INTO nzozi_profiles (user_id, profile_json, updated_at, email, status) VALUES (?, ?, ?, ?, 'pending') ON CONFLICT(user_id) DO UPDATE SET profile_json = excluded.profile_json, updated_at = excluded.updated_at, email = excluded.email, status = 'pending'").bind(id,JSON.stringify(profile),updatedAt,email).run();
    await rememberLanguage(env,request,email,profile.contactEmail);
    // Une seule alerte tant que le profil attend la validation (pas à chaque enregistrement).
    if(before?.status!=='pending'){await background(ctx,alertAdmins(env,url,profile,Boolean(before?.published)));await background(ctx,sendMail(env,nzonziReceivedMail(url.origin,profile,Boolean(before?.published))));}
    return json({updatedAt,status:'pending'});
   }catch{return json({error:'Impossible d’accéder au profil. Réessayez.'},503);}
  }
  if(!['GET','HEAD'].includes(request.method))return new Response('Méthode non autorisée',{status:405});
  if(request.method==='HEAD')return page(null,200,true);
  // Sans stockage R2 (binding BUCKET), le champ photo est masqué.
  // Demandes des familles reçues par ce nzonzi (via le slug de sa fiche), 12 derniers mois.
  let requests=null,mine=null;
  if(env.DB){try{mine=await env.DB.prepare('SELECT slug, status, profile_json, published_json IS NOT NULL AS published FROM nzozi_profiles WHERE user_id = ?').bind(id).first();if(mine?.slug){({results:requests}=await env.DB.prepare("SELECT reference, family_name, family_email, family_phone, ceremony_city, ceremony_venue, ceremony_address, ceremony_date, ceremony_type, engagement_date, message, created_at, read_at FROM contact_requests WHERE profile_slug = ? AND status != 'pending' ORDER BY created_at DESC LIMIT 50").bind(mine.slug).all());}}catch{requests=null;}}
  // Langue des emails : gardée pour l'adresse de connexion et l'adresse de contact du profil.
  if(env.DB){let contact='';try{contact=JSON.parse(mine?.profile_json||'{}').contactEmail||'';}catch{}await rememberLanguage(env,request,email,contact);}
  // Page dédiée « Modifier mon profil » : formulaire seul, chargé et enregistré via /api/profil.
  if(profileView)return page(partnerProfilePage({account:{email},country:visitorCountry(request),regions,photo:Boolean(env.BUCKET),payments:paymentsEnabledFor(env,email),unread:(requests||[]).filter(r=>!r.read_at).length}),200,true);
  // Réservations payantes (si activées pour ce nzonzi) : bouton Accepter/Refuser sous chaque demande.
  const bookings=await partnerBookings(env,url,id,email,requests);
  // Coordonnées de la famille masquées jusqu'au paiement de l'acompte.
  if(requests)requests=requests.map(r=>({...r,extra:bookings.extras.get(r.reference)||'',masked:bookings.masked(r.reference)}));
  let profile=null;try{if(mine?.profile_json)profile={profile:JSON.parse(mine.profile_json),status:mine.status,published:Boolean(mine.published),slug:mine.published?mine.slug:null};}catch{profile=null;}
  const visits=profile?.published&&mine?.slug?await profileVisits(env,mine.slug,Date.now(),url.searchParams.get('visites')||''):null;
  return page(partnerDashboard({profile,requests,payments:bookings.section,photo:Boolean(env.BUCKET),visits}),200,true);
 }
 const catalogPage=await catalog(request,env,regions);
 if(catalogPage){
  const viewed=/^\/nzonzi\/([a-z0-9-]{1,80})$/.exec(url.pathname);
  if(viewed&&request.method==='GET'&&catalogPage.status===200&&!url.searchParams.has('envoye')&&!url.searchParams.has('compte'))await background(ctx,recordProfileView(request,env,viewed[1]));
  return catalogPage;
 }
 if(!['GET','HEAD'].includes(request.method))return new Response('Méthode non autorisée',{status:405});
 return page(request.method==='HEAD'?null:notFoundHtml(),404,true);
}};
export default app;
