// JavaScript render/state smoke with a minimal document stub and live API.
// Not a visual browser or full DOM interaction test.
import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const base=process.env.AZURELAB_TEST_URL||'http://127.0.0.1:8794';
class Element {
  constructor(){this.innerHTML='';this.textContent='';this.value='';this.dataset={};this.classList={remove(){},toggle(){}};this.style={};this.hidden=false;this.open=false;}
  addEventListener(){} showModal(){this.open=true} close(){this.open=false} focus(){}
}
const elements=new Map(),document={getElementById(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id)},addEventListener(){},documentElement:new Element()};
const context=vm.createContext({document,window:{scrollTo(){}},localStorage:{getItem(){return null},setItem(){}},fetch:(p,opt)=>fetch(base+p,opt),setTimeout,clearTimeout,structuredClone,console,confirm:()=>true});
for(const f of ['frontend/assets/platform.js','frontend/assets/wizard.js','frontend/assets/app.js'])vm.runInContext(fs.readFileSync(f,'utf8'),context,{filename:f});
const run=s=>vm.runInContext(s,context);
for(let i=0;i<50&&!run('Object.keys(catalog).length && resources.length');i++)await new Promise(r=>setTimeout(r,100));
assert(run('Object.keys(catalog).length>=40 && resources.length>0'));
for(const p of ['overview','services','resources','activity','topology','connectivity','labs','platform-labs','advanced-labs','settings','cost']){run('page='+JSON.stringify(p)+';render()');assert(document.getElementById('main').innerHTML.includes('pagehead'),p)}
run('page="services";serviceFilter="Front Door";render()');
assert(document.getElementById('main').innerHTML.includes('Front Door'));
assert(!document.getElementById('main').innerHTML.includes('data-kind="Virtual Machine"'));
run('serviceFilter="";serviceCategory="Networking";render()');
assert(document.getElementById('main').innerHTML.includes('data-kind="Front Door"'));
assert(!document.getElementById('main').innerHTML.includes('data-kind="Virtual Machine"'));
run('serviceCategory="All services";query="Front Door";page="search";render()');
assert(document.getElementById('main').innerHTML.includes('Search results'));
assert(document.getElementById('main').innerHTML.includes('Front Door'));
run('query="";page="overview";render()');
assert(document.getElementById('main').innerHTML.includes('Local learning workspace'));
assert(run('isDestructiveAction("storage_delete")&&!isDestructiveAction("inspect")'));
const kinds=run('Object.keys(catalog)');let wizardSections=0,detailSections=0;
for(const k of kinds){
 run('page='+JSON.stringify(k)+';render()');assert(document.getElementById('main').innerHTML.includes('pagehead'),k);
 run('modal('+JSON.stringify(k)+')');assert(document.getElementById('formBody').innerHTML.includes('Mode: Simulated'),k);
 for(const section of run('stepsFor(draft.kind)')){run('wizardStep='+JSON.stringify(section)+';formRenderWizard()');assert(document.getElementById('formBody').innerHTML.includes('wizardcontent'),k+' '+section);wizardSections++}
 document.getElementById('modal').close();
}
const rs=run('resources.map(r=>({id:r.id,actions:catalog[r.kind].actions}))');
for(const r of rs){
 await run('openDetail('+JSON.stringify(r.id)+')');
 for(const section of run('stepsFor(byId(selectedResource).kind).filter(s=>s!=="Review + validate")')){run('detailTab='+JSON.stringify(section)+';render()');assert(document.getElementById('main').innerHTML.includes('resourceworkspace'),section);detailSections++}
 for(const a of r.actions){run('detailTab="Service operations";selectedAction='+JSON.stringify(a)+';render()');assert(document.getElementById('main').innerHTML.includes('Service operations'),a)}
}
assert(run('Object.values(catalog).every(c=>c.actions.every(a=>actions[a]))'));
run('modal("Front Door");wizardStep="Origins";formRenderWizard()');
await run('wizardClick({dataset:{action:"record-add",key:"origins"}})');
assert(run('draft.config.origins.length===1'));
run('wizardSync({dataset:{recordKey:"origins",recordIndex:"0",recordField:"name"},type:"text",value:"ui-origin"})');
assert(run('draft.config.origins[0].name==="ui-origin"'));
await run('wizardClick({dataset:{action:"record-remove",key:"origins",index:"0"}})');
assert(run('draft.config.origins.length===0'));
run('modal("Resource Group");draft.name="ui-review-smoke";wizardStep="Review + validate";formRenderWizard()');
await run('wizardSubmit()');
assert(run('wizardReview.valid===true'));
assert(document.getElementById('formBody').innerHTML.includes('Validation passed'));
await run('wizardSubmit()');
assert(run('resources.some(r=>r.name==="ui-review-smoke")'));
console.log('PASS: '+kinds.length+' service list pages, '+wizardSections+' wizard sections, '+rs.length+' persisted resource pages and '+detailSections+' settings sections, all action mappings and 11 common pages; record add/edit/remove and review/create state transitions passed.');
