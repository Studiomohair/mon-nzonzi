import assert from 'node:assert/strict';import worker from '../worker/index.js';
const photos=new Map();const env={NZOZI_ALLOWED_EMAILS:'a@test.fr,b@test.fr',BUCKET:{async put(k,v,m){photos.set(k,{body:v,httpMetadata:m.httpMetadata});},async get(k){return photos.get(k)||null;},async delete(k){photos.delete(k);}}};
function req(id,method='GET',body,type='image/png',origin='https://test.fr'){return new Request('https://test.fr/api/photo',{method,headers:{'oai-authenticated-user-id':id,'oai-authenticated-user-email':id+'@test.fr',Origin:origin,'Content-Type':type},...(body?{body}:{} )});}
const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0]);
assert.equal((await worker.fetch(req('a','PUT',png),env)).status,200);
assert.equal((await worker.fetch(req('a'),env)).headers.get('Content-Type'),'image/png');
assert.equal((await worker.fetch(req('b'),env)).status,404);
assert.equal((await worker.fetch(req('c'),env)).status,403);
assert.equal((await worker.fetch(req('a','PUT',png,'image/png','https://evil.fr'),env)).status,403);
assert.equal((await worker.fetch(req('a','PUT','<svg/>','image/svg+xml'),env)).status,415);
assert.equal((await worker.fetch(req('a','PUT','garbage'),env)).status,400);
assert.equal((await worker.fetch(req('a','PUT',new Uint8Array(5*1024*1024+1)),env)).status,413);
assert.equal((await worker.fetch(req('a','DELETE'),env)).status,200);assert.equal((await worker.fetch(req('a'),env)).status,404);
console.log('Photos : ajout, confidentialité, suppression, formats et taille validés.');

// Publication : photo d'un nouveau profil publiée avec sa validation, puis changements de photo publiés sans validation ; retrait immédiat.
{
const { default: site } = await import('../dist/server/index.js');
const { createTestDb } = await import('./d1-test-db.mjs');
const { DB } = createTestDb();
const store=new Map();const BUCKET={async put(k,v,m){store.set(k,{body:new Uint8Array(v),httpMetadata:m.httpMetadata});},async get(k){const o=store.get(k);return o?{body:o.body,httpMetadata:o.httpMetadata}:null;},async delete(k){store.delete(k);}};
const origin='https://test.example';
const env={DB,BUCKET,NZOZI_OPEN_SIGNUP:'true',NZOZI_ADMIN_EMAILS:'admin@example.test'};
const who=id=>({'oai-authenticated-user-id':id,'oai-authenticated-user-email':id+'@example.test'});
const call=(path,id,method='GET',body,type='application/json')=>site.fetch(new Request(origin+path,{method,headers:{...(id?who(id):{}),Origin:origin,'Content-Type':type},...(body?{body:typeof body==='string'||body instanceof Uint8Array?body:JSON.stringify(body)}:{})}),env);
const profile={firstName:'Élodie',lastName:'Nsimba',contactEmail:'contact@example.test',city:'Créteil',region:'Île-de-France',languages:'français, lingala',bio:'Je prépare les échanges entre les familles avec patience.',rate:'255'};
const jpeg=new Uint8Array([255,216,255,224,0,16,74,70,73,70]);
const admin=async()=>(await (await call('/api/admin/profils','admin')).json()).profiles[0];
const approve=async()=>{const p=await admin();return call('/api/admin/profils','admin','POST',{userId:p.userId,action:'approve',updatedAt:p.updatedAt});};
const photoSrc=async()=>{const html=await (await site.fetch(new Request(origin+'/'),env)).text();return (html.match(/href="(\/photo\/nzonzi\/[^"]+)"/)||[])[1]?.replace(/&amp;/g,'&')||null;};

assert.equal((await call('/api/profil','nz','PUT',profile)).status,200);
assert.equal((await call('/api/photo','nz','PUT',jpeg,'image/jpeg')).status,200);
// En attente : l'admin voit la photo, le public non.
let p=await admin();assert.equal(p.status,'pending');assert.equal(p.photo,true);assert.equal(p.photoChanged,true);
assert.equal((await call('/api/admin/photo?user='+encodeURIComponent(p.userId),'admin')).status,200);
assert.equal((await call('/api/admin/photo?user='+encodeURIComponent(p.userId),'nz')).status,403);
assert.equal(await photoSrc(),null);
// Validation : la photo apparaît dans l'annuaire et sur la fiche.
assert.equal((await approve()).status,200);
const src=await photoSrc();assert.ok(src,'photo affichée dans l’annuaire');
const slug=src.split('/')[3].split('?')[0];
assert.match(await (await site.fetch(new Request(origin+'/nzonzi/'+slug),env)).text(),/class="motion-photo"/);
let r=await site.fetch(new Request(origin+src),env);assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),'image/jpeg');assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff');
assert.equal((await site.fetch(new Request(origin+'/photo/nzonzi/'+slug+'?v=autre'),env)).status,404);
assert.equal((await site.fetch(new Request(origin+'/photo/nzonzi/'+slug),env)).status,404);
assert.equal((await site.fetch(new Request(origin+'/photo/nzonzi/inconnu?v=1'),env)).status,404);
// Nouvelle photo sur une fiche en ligne : publiée tout de suite, sans repasser par la validation.
await new Promise(ok=>setTimeout(ok,5));
assert.equal((await call('/api/photo','nz','PUT',new Uint8Array([255,216,255,225,1,2]),'image/jpeg')).status,200);
p=await admin();assert.equal(p.status,'approved');assert.equal(p.photoChanged,false);assert.equal(p.photoPublished,true);
const src2=await photoSrc();assert.ok(src2&&src2!==src);
assert.equal((await site.fetch(new Request(origin+src2),env)).status,200);
assert.equal((await site.fetch(new Request(origin+src),env)).status,404);
assert.equal([...store.keys()].filter(k=>k.startsWith('published-photos/')).length,1,'ancienne photo publiée supprimée');
// Le nzonzi retire sa photo : elle disparaît tout de suite de la fiche publique.
assert.equal((await call('/api/photo','nz','DELETE')).status,200);
assert.equal(await photoSrc(),null);assert.equal((await site.fetch(new Request(origin+src2),env)).status,404);
assert.equal([...store.keys()].length,0);
// Retrait de l'annuaire : la photo publiée est supprimée.
await call('/api/photo','nz','PUT',jpeg,'image/jpeg');await approve();
const src3=await photoSrc();assert.ok(src3);
p=await admin();assert.equal((await call('/api/admin/profils','admin','POST',{userId:p.userId,action:'unpublish',reason:0})).status,200);
assert.equal((await site.fetch(new Request(origin+src3),env)).status,404);
assert.equal([...store.keys()].filter(k=>k.startsWith('published-photos/')).length,0);
// L'admin ajoute, change et retire la photo d'un nzonzi (inscription assistée).
await call('/api/profil','nz2','PUT',{...profile,firstName:'Paul'});
const nz2=(await (await call('/api/admin/profils','admin')).json()).profiles.find(x=>x.email==='nz2@example.test');
assert.equal((await (await call('/api/admin/profils','admin')).json()).photos,true);
const adminPhoto='/api/admin/photo?user='+encodeURIComponent(nz2.userId);
assert.equal((await call(adminPhoto,'nz','PUT',jpeg,'image/jpeg')).status,403,'réservé à l’admin');
assert.equal((await call('/api/admin/photo?user=inconnu','admin','PUT',jpeg,'image/jpeg')).status,404);
assert.equal((await call(adminPhoto,'admin','PUT','<svg/>','image/svg+xml')).status,415);
assert.equal((await site.fetch(new Request(origin+adminPhoto,{method:'PUT',headers:{...who('admin'),Origin:'https://evil.example','Content-Type':'image/jpeg'},body:jpeg}),env)).status,403);
assert.equal((await call(adminPhoto,'admin','PUT',jpeg,'image/jpeg')).status,200);
let q=(await (await call('/api/admin/profils','admin')).json()).profiles.find(x=>x.userId===nz2.userId);assert.equal(q.photo,true);assert.equal(q.status,'pending');
assert.equal((await call('/api/photo','nz2')).status,200,'le nzonzi voit la photo ajoutée par l’admin');
await call('/api/admin/profils','admin','POST',{userId:q.userId,action:'approve',updatedAt:q.updatedAt});
const paulSrc=async()=>{const html=await (await site.fetch(new Request(origin+'/'),env)).text();return (html.match(/href="(\/photo\/nzonzi\/paul[^"]+)"/)||[])[1]?.replace(/&amp;/g,'&')||null;};
const ps1=await paulSrc();assert.ok(ps1);
await new Promise(ok=>setTimeout(ok,5));
assert.equal((await call(adminPhoto,'admin','PUT',new Uint8Array([255,216,255,226,9]),'image/jpeg')).status,200);
const ps2=await paulSrc();assert.ok(ps2&&ps2!==ps1,'nouvelle photo publiée tout de suite');
assert.equal((await call(adminPhoto,'admin','DELETE')).status,200);
assert.equal(await paulSrc(),null);assert.equal((await site.fetch(new Request(origin+ps2),env)).status,404);
// Sans bucket R2 : annuaire normal, sans photo.
delete env.BUCKET;assert.equal((await site.fetch(new Request(origin+'/'),env)).status,200);
console.log('Photos publiques : publication avec le profil, remplacement sans validation, retrait immédiat, retrait de l’annuaire et photo gérée par l’admin : OK.');
}
