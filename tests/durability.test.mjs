import { it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/server.mjs';
import { createInitialState } from '../src/engine/store';

let root, data, mirror, server, base;
const key='azlab:cloud:v1';
const file='nube.json';
const cloud=JSON.stringify(createInitialState('Example Student'));
const put=(text,rev,which=key)=>fetch(base+'/api/state/'+encodeURIComponent(which),{
  method:'PUT',body:text,headers:rev?{'x-azlab-base':rev}:{}
});
const disk=(dir,name=file)=>readFile(join(dir,name),'utf8');
const app=()=>createApp({distDir:root,dataDir:data,mirrorDir:mirror,requireRevision:true});
beforeEach(async()=>{
  root=await mkdtemp(join(tmpdir(),'azlab-durability-'));
  data=join(root,'data');mirror=join(root,'copy');await mkdir(data);
  server=app();await server.prepare();
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  base='http://127.0.0.1:'+server.address().port;
});
afterEach(async()=>{
  await new Promise(r=>server.close(r));await server.flush();
  await rm(root,{recursive:true,force:true});
});
it('mirrors full cloud, builds a limited inventory and accepts an identical retry',async()=>{
  const {rev,mirror:status}=await (await put(cloud,'new')).json();
  expect(status).toBe('ready');
  expect(await disk(mirror)).toBe(cloud);
  expect(await disk(data)).toBe(cloud);
  expect(JSON.parse(await disk(mirror,'inventory.json')).revision).toBe(rev);
  expect(await disk(mirror,'inventory.json')).not.toContain('password');
  expect((await put(cloud,'new')).status).toBe(200);
});
it('serializes simultaneous edits and refuses the stale one',async()=>{
  const {rev}=await (await put(cloud,'new')).json();
  const changes=[1,2].map(i=>JSON.stringify({...JSON.parse(cloud),costClock:i}));
  const requests=await Promise.all(changes.map(value=>put(value,rev)));
  expect(requests.map(r=>r.status).sort()).toEqual([200,409]);
  expect(await disk(data)).toBe(changes[requests.findIndex(r=>r.ok)]);
  expect(await disk(data)).toBe(await disk(mirror));
});
it('refuses older clients, invalid JSON and incomplete replacement states',async()=>{
  const {rev}=await (await put(cloud,'new')).json();
  expect((await put('{}',rev)).status).toBe(422);
  expect((await put('bad',rev)).status).toBe(400);
  expect((await put(cloud)).status).toBe(428);
  expect(await disk(data)).toBe(cloud);
});
it('retains a snapshot before removing a resource group',async()=>{
  const before=JSON.parse(cloud);before.resourceGroups.push({id:'rg-test',name:'rg-test',subscriptionId:before.currentSubscriptionId});
  const {rev}=await (await put(JSON.stringify(before),'new')).json();
  expect((await put(cloud,rev)).status).toBe(200);
  expect(await disk(data,'before-removal.json')).toBe(JSON.stringify(before));
});
it('does not erase a previous Windows copy on empty volume startup',async()=>{
  await writeFile(join(mirror,file),cloud);
  await expect(app().prepare()).rejects.toThrow('protected');
  expect(await disk(mirror)).toBe(cloud);
});
it('mirrors an existing volume before accepting new requests',async()=>{
  await writeFile(join(data,file),cloud);await app().prepare();
  expect(await disk(mirror)).toBe(cloud);
});
it('keeps corrupt input intact and stops startup',async()=>{
  await writeFile(join(data,file),'{"partial"');
  await expect(app().prepare()).rejects.toThrow();
  expect(await disk(data)).toBe('{"partial"');
});
it('keeps Docker as primary during a mirror outage and repairs it after retry',async()=>{
  await rename(mirror,mirror+'-offline');
  expect((await (await put(cloud,'new')).json()).mirror).toBe('pending');
  expect(await disk(data)).toBe(cloud);
  await rename(mirror+'-offline',mirror);
  expect((await (await put(cloud,'new')).json()).mirror).toBe('ready');
  expect(await disk(mirror)).toBe(cloud);
});
it('keeps Academy and cloud in different files',async()=>{
  const lesson=JSON.stringify({v:1,done:{},quiz:{},lessons:{one:true},steps:{}});
  await Promise.all([put(cloud,'new'),put(lesson,'new','azlab:academy:v1')]);
  expect(await disk(data)).toBe(cloud);
  expect(await disk(mirror,'academia.json')).toBe(lesson);
});


const points = async()=> (await fetch(base+'/api/backups')).json();
it('rotates three snapshots, protects stale writes and restores through a revision checked save',async()=>{
  let rev='new';
  for (let i=0;i<6;i++) {
    const x=JSON.parse(cloud);
    x.me.upn='student'+i+'@lab.test';
    rev=(await (await put(JSON.stringify(x),rev)).json()).rev;
  }
  const list=await points();
  expect(list).toHaveLength(3);
  expect((await put(cloud,'new')).status).toBe(409);
  expect(await points()).toEqual(list);
  const prev=await fetch(base+list[0].url);
  expect(prev.headers.get('content-disposition')).toContain('attachment');
  const text=await prev.text();
  expect(JSON.parse(text).me.upn).toBe('student4@lab.test');
  expect((await put(text,rev)).status).toBe(200);
  expect(await disk(mirror)).toBe(text);
  expect((await fetch(base+list[2].url)).status).toBe(404);
});
it('keeps separate Academy recovery points, throttles regular saves and rejects corrupt downloads',async()=>{
  const academy='azlab:academy:v1';
  const save=async(done,rev)=> (await (await put(JSON.stringify({v:1,steps:{},quiz:{},done}),rev,academy)).json()).rev;
  const a=await save({one:true},'new');
  const b=await save({one:true,two:true},a);
  const c=await save({one:true,two:true,three:true},b);
  expect(await points()).toHaveLength(1);
  await save({},c);
  const list=await points();
  expect(list).toHaveLength(2);
  expect((await (await fetch(base+list[0].url)).json()).done.three).toBe(true);
  for(const p of list) await writeFile(join(data,'snapshots',p.url.split('/')[3]),'{}');
  expect((await fetch(base+(await points())[0].url)).status).toBe(422);
  expect(JSON.parse(await disk(data,'academia.json')).done).toEqual({});
});
