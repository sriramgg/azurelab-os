// Run from project root after npm run build. Requires playwright and Chromium.
// All writes are isolated in a new, temporary directory on localhost.
const { chromium } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert=require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const work = fs.mkdtempSync(path.join(os.tmpdir(),'azlab-check-'));
const data = path.join(work,'data'), mirror=path.join(work,'copy');
fs.mkdirSync(data); fs.mkdirSync(mirror);
let srv, page, browser, base, port=0;
const failures=[], opened=[], flows=[], details=[], checks=[];
const names={rg:'rg-lab',vnet:'vnet-lab',storage:'stlabpractice22',vm:'vm-lab',plan:'lab-plan',webapp:'web-labpractice22',sql:'labdb1',keyvault:'vault-labpractice22',nsg:'nsg-lab',pip:'pip-lab',acr:'acrlabpractice22',aks:'aks-lab',aci:'aci-lab',law:'law-lab',appinsights:'insights-lab',identity:'id-lab',dns:'practice22.example.org',servicebus:'bus-labpractice22',lb:'web-lb',gateway:'app-gateway',frontdoor:'front-door'};
const exact=process.env.EXACT_VM==='1';
if(exact) { names.rg='rg-sample'; names.vm='rg-demo'; }
async function launch(distDir='dist'){
  const {createApp}=await import('../server/server.mjs');
  srv=createApp({distDir,dataDir:data,mirrorDir:mirror,requireRevision:true});
  await srv.prepare();
  await new Promise(r=>srv.listen(port,'127.0.0.1',r));
  port=srv.address().port; base='http://127.0.0.1:'+port+'/';
}
async function close(){if(srv?.listening){await new Promise(r=>srv.close(r)); await srv.flush();}}
function read(dir=data,name='nube.json'){return JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));}
function field(x){return page.locator('[data-field="'+x+'"] input, [data-field="'+x+'"] select, [data-field="'+x+'"] textarea').first();}
async function tab(name){await page.locator('.wizard-tabs button').filter({hasText:name}).first().click();}
async function goto(hash){
  await page.evaluate(hash=>{location.hash=hash;},hash);
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
  await page.waitForSelector('.app-content',{timeout:3000});
  const info=await page.evaluate(()=>({title:document.querySelector('main h1,main h2,main .ado-crumbs')?.innerText?.split('\n')[0], text:document.querySelector('main')?.innerText?.trim().slice(0,120),active:!!document.querySelector('.blade-menu-item.active'),blade:!!document.querySelector('.blade-menu')}));
  if (!info.text || /Nivel bloqueado|Level locked|No se encontró|no encontrad[ao]|Could not find|not found/i.test(info.text) || (info.blade&&!info.active)) throw Error(hash+' failed '+JSON.stringify(info));
  if(process.env.QA_TEXT){
    const content=await page.evaluate(()=> {
      const main=document.querySelector('main').cloneNode(true);
      main.querySelectorAll('code,pre,script,style').forEach(node=>node.remove());
      const texts=[];
      const w=document.createTreeWalker(main,NodeFilter.SHOW_TEXT);
      while(w.nextNode()) if(w.currentNode.textContent.trim())texts.push(w.currentNode.textContent.trim());
      main.querySelectorAll('[title],[placeholder],[aria-label]').forEach(node=>texts.push(node.title||node.placeholder||node.getAttribute('aria-label')));
      return texts;
    });
    fs.appendFileSync(process.env.QA_TEXT,JSON.stringify([hash,content])+'\n');
  }
  opened.push([hash,info.title||info.text.split('\n')[0]]);
}
async function create(id,name){
  await goto('#/create/'+id);
  await page.locator('.wizard-tabs').waitFor();
  if(!process.env.PREVIOUS_DIST || id==='vm') {
    assert.ok((await field('sub').locator('option').allTextContents()).includes('Azure Lab - Development'));
  }
  const tabs=await page.locator('.wizard-tabs button').allInnerTexts();
  if (id!=='rg') await field('rg').selectOption(names.rg);
  await field('name').fill(name);
  if(await field('location').count()) await field('location').selectOption(exact?'westeurope':'centralindia');
  if(id==='sql'){await field('serverName').fill('sql-labpractice22');await field('password').fill('Example-Lab38!');}
  if(id==='vm')await field('ports').selectOption(exact?'ssh':'none');
  if(id==='webapp') await field('identity').check();
  if(id==='storage')await field('redundancy').selectOption('ZRS');
  if(id==='plan')await field('sku').selectOption('S1');
  if(id==='webapp')await field('plan').selectOption({index:1});
  for (const t of tabs.slice(1,-1)){
    await tab(t);
    if(t==='Routing'){
      const primary=read().resources.find(x=>x.name===(id==='frontdoor'?names.gateway:names.webapp));
      await field('primary').selectOption(primary.id);
    }
    if(t==='Tags') await field('tags').fill(exact?'project = web':'environment=practice');
    if(id==='vm' && t==='Management')await field('identity').check();
    if(id==='vnet'&&t==='IP addresses'){
      await field('space').fill('10.21.0.0/16');
      await field('subnetPrefix').fill('10.22.0.0/24');
      await tab('Review + Create');assert.ok(await page.locator('.wizard-foot .primary').isDisabled());
      await tab(t); await field('subnet').fill('snet-lab'); await field('subnetPrefix').fill('10.21.1.0/24');
      checks.push('Out-of-range subnet rejected before deployment');
    }
    if(!exact&&id==='vm'&&t==='Networking'){await field('vnet').selectOption('vnet-lab');assert.equal(await field('subnet').inputValue(),'snet-lab');await field('pip').uncheck({force:true});}
    if(!exact&&id==='vm'&&t==='Disks')await field('disk').selectOption('Premium_LRS');
    if(id==='storage'&&t==='Advanced'){await field('tier').selectOption('Cool');await field('tls').selectOption('TLS1_3');}
  }
  await page.locator('.wizard-foot .primary').click();
  if(exact && id==='vm'){
    const preview=await page.locator('main').innerText();
    const command=preview.split('\n').find(x=>x.includes('az vm create'));
    assert.match(command||'',/az vm create -g rg-sample -n rg-demo -l westeurope --image Ubuntu2404 --size Standard_B1s --admin-username azureuser --storage-sku StandardSSD_LRS --generate-ssh-keys --nsg-rule SSH --assign-identity '?\[system\]'? --tags '?project=web'?/);
    checks.push('Reviewed '+command);
  }
  assert.equal(await page.locator('.wizard-foot .primary').innerText(),'Create');
  assert.ok(await page.locator('.wizard-foot .primary').isEnabled(),await page.locator('main').innerText());
  await page.locator('.wizard-foot .primary').click();
  await page.waitForFunction(()=>/Deployment completed|Deployment error/.test(document.querySelector('main h1')?.innerText||''),null,{timeout:35000});
  const final=await page.locator('main').innerText();
  assert.ok(final.includes('Deployment completed'),final);
  assert.ok(!final.includes('Example-Lab38!'));
  const db=read(), stored=read(mirror);
  function entry(s){return id==='rg'?s.resourceGroups.find(g=>g.name===name):s.resources.find(r=>r.name.split('/').at(-1)===name);}
  const item=entry(db);
  // Preserve the exact original tag in an old group, including v2's surrounding spaces.
  const legacyGroup=process.env.PREVIOUS_DIST && process.env.LEGACY_V2==='1' && id==='rg';
  assert.deepEqual(item?.tags,legacyGroup?{'project ':' web'}:exact?{project:'web'}:{environment:'practice'});
  assert.ok(item,'missing from server '+name);assert.equal(entry(stored)?.id,item.id,'missing from mirror');
  assert.ok(entry(read(mirror,'inventory.json')),'missing in inventory');
  if(id==='vm'||id==='webapp') {
    assert.equal(item.identity?.type,'SystemAssigned');
    assert.ok(item.identity.principalId);
    assert.deepEqual(entry(stored).identity,item.identity);
    assert.equal(db.servicePrincipals.filter(x=>x.id===item.identity.principalId).length,1);
    checks.push(name+' has one system-assigned principal and mirrored identity');
  }
  if(exact && id==='vm'){
    const nic=db.resources.find(r=>r.name===name+'VMNic');
    assert.ok(nic.properties.ipConfigurations[0].properties.publicIPAddress.id);
    assert.equal(item.properties.storageProfile.osDisk.managedDisk.storageAccountType,'StandardSSD_LRS');
    assert.equal(item.location,'westeurope');
    assert.equal(item.properties.hardwareProfile.vmSize,'Standard_B1s');
    assert.equal(item.properties.osProfile.adminUsername,'azureuser');
    assert.ok(db.resources.some(r=>r.type.endsWith('/virtualNetworks')));
    assert.ok(db.resources.some(r=>r.type.endsWith('/networkSecurityGroups') && r.properties.securityRules.some(x=>x.properties.destinationPortRange==='22')));
    checks.push('Public IP, SSH rule, network, VM settings and spaced tag saved');
  }
  if(!exact&&id==='vm'){
    const nic=db.resources.find(r=>r.name===name+'VMNic');
    assert.ok(nic.properties.ipConfigurations[0].properties.subnet.id.endsWith('/snet-lab'));
    assert.ok(!nic.properties.ipConfigurations[0].properties.publicIPAddress);
    assert.equal(item.properties.storageProfile.osDisk.managedDisk.storageAccountType,'Premium_LRS');
  }
  if(id==='storage'){
    assert.equal(item.properties.minimumTlsVersion,'TLS1_3');assert.equal(item.properties.accessTier,'Cool');assert.equal(item.sku.name,'Standard_ZRS');
  }
  await page.getByRole('button',{name:'Go to resource',exact:true}).click();
  await page.locator('.blade-header h1').waitFor();
  flows.push({id,name,tabs,tag:legacyGroup?item.tags?.['project ']:exact?item.tags?.project:item.tags?.environment||null,region:item.location});
  console.log('OK',id);
}
async function newPage(){
  page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(4000);
  page.on('console',m=>{
    if(!['error','warning'].includes(m.type()))return;
    const message=m.text().slice(0,275);
    console.log('BROWSER',m.type(),page.url().split('#')[1],message);
    if(m.type()==='error') failures.push(['console',message]);
  });
  page.on('pageerror',e=>{failures.push([page.url(),e.message]);console.log('Page exception',e.message)});
  page.on('response',r=>{if(r.status()>=400)failures.push([r.url(),r.status()])});
  await page.goto(base);
}
(async()=>{
  console.log('Tests isolated in',work);
  const previous=process.env.PREVIOUS_DIST;
  if(previous)assert.ok(exact,'Only use PREVIOUS_DIST with EXACT_VM=1');
  await launch(previous||'dist');
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
  await newPage();
  console.log("Chromium",browser.version());
  await page.locator('.onboarding input[type=text]').fill('Lab student');
  await page.locator('.onboarding .btn.primary').click();
  await page.locator('[title="Settings"]').click();
  if (!process.env.FAST_ONLY && !exact) await page.locator('.flyout .radio').filter({hasText:'Instant'}).click();
  await page.locator('.flyout').getByText('Free mode: unlock all levels',{exact:true}).click();
  await page.getByRole('button',{name:'Save now'}).click();
  await page.locator('[data-save=mirrored]').waitFor();
  await page.locator('.flyout .close-x').click();
  for (const [id,name] of Object.entries(names)){
    if(process.env.AKS_ONLY && !['rg','aks'].includes(id))continue;
    if(exact && !['rg','vm'].includes(id))continue;
    if(process.env.FAST_ONLY && !['rg','vnet','storage','vm'].includes(id))continue;
    if(previous && id==='vm'){
      const old=read();
      const savedGroup=old.resourceGroups.find(g=>g.name===names.rg);
      assert.ok(savedGroup);
      await page.close(); await close(); await launch(); await newPage();
      await goto('#/groups');
      await page.getByText(names.rg,{exact:true}).first().waitFor();
      assert.deepEqual(read().resourceGroups,old.resourceGroups);
      assert.deepEqual(read().subscriptions,old.subscriptions);
      checks.push('Reopened a group created with the previous bundle. Stored group and subscription data are unchanged.');
    }
    try {await create(id,name);}
    catch(e){console.log('FAIL',id,e.message.slice(0,480),(await page.locator('main').innerText({timeout:1000}).catch(()=>'' )).slice(0,360));failures.push([id,e.message.slice(0,480)]);}
  }
  if (!exact && !process.env.FAST_ONLY && !process.env.PREVIOUS_DIST) {
    const aks = read().resources.find(r=>r.name===names.aks);
    const externalIP = await require('./kubernetes.cjs')(page,goto,aks.id);
    checks.push('AKS pool, namespace, rollout recovery, logs, endpoints, port repair and ingress probes');
    await page.close();await close();await launch();await newPage();
    await goto('#/resource/'+encodeURIComponent(aks.id)+'/services?ns=training');
    await page.locator('.aks-lab .tabs button').filter({hasText:'Ingresses'}).click();
    await page.getByText('Test route',{exact:true}).click();
    await page.getByText('Send GET',{exact:true}).click();
    await page.getByText('HTTP 200',{exact:true}).waitFor();
    for(const dir of [data,mirror]){
      const k=read(dir).resources.find(r=>r.id===aks.id).data.k8s;
      assert.equal(k.deployments.find(d=>d.meta.namespace==='training').replicas,3);
      assert.equal(k.services.find(s=>s.meta.namespace==='training').externalIP,externalIP);
      assert.equal(k.ingresses.find(i=>i.meta.namespace==='training').meta.name,'web-route');
    }
    checks.push('AKS route still serves HTTP 200 after a server restart, with both copies verified');
    if(process.env.AKS_ONLY)return;
  }
  if(exact){
    await page.locator('[title="Notifications"]').click();
    const messages=await page.locator('.flyout').innerText();
    assert.ok(messages.includes('Deployment completed') && messages.includes('Saved on the local server.'),messages);
    assert.doesNotMatch(messages,/Deployment error|expected at least one argument/);
    assert.equal(await page.locator('.toast:visible').count(),0);
    await page.locator('.flyout .close-x').click();
    checks.push('Closed Notifications immediately after deployment without a popup blocking the control');
    checks.push('Successful local save in Notifications, no deployment error');
  }
  await page.close();
  await close();
  const before=read();
  await launch();await newPage();
  await goto('#/groups');await page.getByText(names.rg,{exact:true}).first().waitFor();
  await goto('#/resources');await page.getByText(names.vm,{exact:true}).first().waitFor();
  assert.deepEqual(read().resources.map(r=>r.id),before.resources.map(r=>r.id));
  assert.deepEqual(read(mirror).resourceGroups,before.resourceGroups);
  checks.push('Server restart plus fresh browser context restored all resource IDs');
  console.log('RESTART OK',before.resources.length);
  for(const name of [names.vm,...(exact || process.env.FAST_ONLY?[]:[names.webapp])]){
    const orig=before.resources.find(r=>r.name===name);
    for(const state of [read(),read(mirror)]){
      const current=state.resources.find(r=>r.id===orig.id);
      assert.deepEqual(current.identity,orig.identity);
      assert.deepEqual(current.tags,orig.tags);
      assert.equal(state.servicePrincipals.filter(x=>x.id===current.identity.principalId).length,1);
    }
    if(name===names.vm) {
      await goto('#/resource/'+encodeURIComponent(orig.id)+'/identity');
      const text=await page.locator('main').innerText();
      assert.ok(text.includes(orig.identity.principalId),text);
      assert.ok(text.includes('Enabled') && text.includes('Object (principal) ID'),text);
      assert.doesNotMatch(text,/Activado|Id\. de objeto|identidad administrada|asignada por el sistema/i);
      if(exact) checks.push('English Identity page shows Enabled and the saved principal ID');
    }
    checks.push(name+' identity, principal and tags retained after restart');
  }
  if (!exact && !process.env.FAST_ONLY && process.env.QUICK!=='1') await more();
})().catch(e=>{console.log(e);failures.push(['fatal',e.message])}).finally(async()=>{
  await browser?.close();await close();
  const report={flows,checks,opened:[...new Map(opened)],failures};
  fs.writeFileSync(process.env.QA_OUTPUT||path.join(work,'report.json'),JSON.stringify(report,null,2));
  console.log('Completed',flows.length,'wizards',report.opened.length,'routes',failures.length,'failures');
  if(failures.length)process.exitCode=1;
  else if(process.env.QA_OUTPUT)fs.rmSync(work,{force:true,recursive:true});
});
async function more() {
  await page.close();await close();
  fs.writeFileSync(path.join(work,'input.json'),JSON.stringify(read()));
  execFileSync(process.execPath,['node_modules/vitest/vitest.mjs','run','qa/seed.test.mjs'],{stdio:'inherit',env:{...process.env,AZLAB_TEST_FIXTURE:work}});
  const fixture=read(work,'fixture.json');
  await launch();
  const endpoint=base+'api/state';
  const state=await (await fetch(endpoint)).json();
  const response=await fetch(endpoint+'/azlab%3Acloud%3Av1',{method:'PUT',headers:{'x-azlab-base':state.revs['azlab:cloud:v1']},body:JSON.stringify(fixture.cloud)});
  assert.equal(response.status,200);
  await close();await launch();await newPage();
  await page.waitForSelector('.app-content');
  assert.ok(JSON.stringify(read().fs).includes('lab-storage-check'));
  assert.ok(JSON.stringify(read(mirror).resources).includes('sample-content'));
  checks.push('Simulated Cloud Shell file and storage blob retained after restart');
  console.log('Testing',fixture.routes.length,'routes for',fixture.types.length,'resource types');
  for (const hash of fixture.routes) {
    try{ await goto(hash); }
    catch(e) { console.error('ROUTE',hash,e.message.slice(0,200));failures.push([hash,e.message]);if(failures.length>20) throw e;await page.goto(base);await page.locator('main').waitFor(); }
  }
  const resource = (name,sec) => '#/resource/'+encodeURIComponent(fixture.cloud.resources.find(x=>x.name===name).id)+'/'+sec;
  await goto(resource(names.aks,'config'));
  await page.getByLabel('Monitoring workspace').selectOption({label:names.law+' ('+names.rg+')'});
  await page.getByRole('button',{name:'Enable monitoring',exact:true}).click();
  await page.getByText('Open container logs',{exact:true}).click();
  const query=page.getByLabel('Log query');
  await query.fill('MissingTable | take 5');
  await query.press('Shift+Enter');
  await page.getByText(/Unknown table or expression/).waitFor();
  const samples=page.locator('[data-query]');
  assert.equal(await samples.count(),9);
  for (const sample of await samples.all()) {
    await sample.click();
    await query.press('Shift+Enter');
    const body=await page.locator('main').innerText();
    assert.ok(!body.includes('The query is invalid') && /[0-9]+ results/.test(body),body.slice(-620));
  }
  checks.push('AKS monitoring linked to a workspace, invalid KQL recovery and all nine examples');
  await goto(resource(names.frontdoor,'overview'));
  await page.getByText('Test routing',{exact:true}).click();
  await page.getByText('HTTP 200 · Request served',{exact:true}).waitFor();
  assert.equal(await page.getByText('Healthy',{exact:true}).count(),2);
  checks.push('Front Door via Application Gateway to App Service returned HTTP 200');
  await goto(resource(names.lb,'traffic'));
  await page.getByText('Configure HTTP',{exact:true}).click();
  await page.getByText(/Rule saved/).waitFor();
  await page.getByText('Test port 80',{exact:true}).click();
  await page.getByText(/No healthy backend/).waitFor();
  checks.push('Load balancer detects a missing web server');
  await goto(resource(names.vm,'networking'));
  await page.getByText('Check connection',{exact:true}).click();
  await page.getByText(/The VM has no public IP/).waitFor();
  checks.push('Network troubleshooting distinguishes a VM without a public IP');
  async function untilDisk(check,label,file='nube.json') {
    for(let i=0;i<60;i++){
      if ([data,mirror].every(dir => fs.existsSync(path.join(dir,file)) && check(read(dir,file)))) {
        checks.push(label);
        return;
      }
      await page.waitForTimeout(110);
    }
    throw Error(label+' did not persist');
  }
  await goto(resource('stlabpractice22','config'));
  await page.locator('.blade-body select').nth(1).selectOption('Hot');
  await page.locator('.blade-body .btn-row .primary').first().click();
  await untilDisk(s=>s.resources.find(x=>x.name==='stlabpractice22').properties.accessTier==='Hot','Storage configuration changed from Cool to Hot');
  await goto(resource('vm-lab','autoshutdown'));
  await page.locator('.blade-body input[type=checkbox]').first().check();
  await page.locator('.blade-body input[type=text]').first().fill('22:15');
  await page.locator('.blade-body button.btn.primary').last().click();
  await untilDisk(s=>s.resources.find(x=>x.name==='vm-lab').data.autoShutdown?.time==='2215','VM auto-shutdown saved for 22:15 UTC');
  await goto(resource('vm-lab','tags'));
  await page.locator('.blade-body input[type=text],.blade-body input.input').nth(1).fill('qa-edited');
  await page.locator('.blade-body .btn-row .primary').first().click();
  await untilDisk(s=>s.resources.find(x=>x.name==='vm-lab').tags?.environment==='qa-edited','Existing VM tag edited and saved');
  await goto('#/academy');
  await page.getByRole('searchbox',{name:'Search labs'}).fill('resource group');
  await page.getByRole('link',{name:'Create your first resource group in the portal',exact:true}).waitFor();
  await page.getByRole('searchbox',{name:'Search labs'}).fill('no-such-lab-qa');
  await page.getByRole('status').filter({hasText:'0 matching labs'}).waitFor();
  await goto('#/academy/level/1/lesson/l1-nube');
  await page.locator('main .btn-row .btn.primary').last().click();
  await untilDisk(s=>s.lessons['l1-nube'],'Lesson completion synced to academia.json','academia.json');
  assert.deepEqual(read(mirror,'academia.json'),read(data,'academia.json'));
  await goto('#/resources');
  await page.locator('.list-toolbar input').first().fill('vm-lab');
  await page.locator('main').getByText('vm-lab',{exact:true}).first().waitFor();
  assert.equal(await page.locator('main').getByText('stlabpractice22',{exact:true}).count(),0);
  checks.push('All resources filter matches VM');
  await page.locator('.topbar-search input').fill('stlabpractice22');
  await page.locator('.search-item').first().click();
  await page.locator('.blade-header h1').getByText('stlabpractice22',{exact:true}).first().waitFor({timeout:1200}).catch(async()=>assert.ok((await page.locator('.blade-header h1').innerText()).includes('stlabpractice22')));
  checks.push('Global search navigates to the saved storage account');

  await goto('#/');
  for(const selector of ['Cloud Shell','Notifications','Settings']){
    const button=page.locator('.topbar [title="'+selector+'"]');
    await button.click();
    await page.locator(selector==='Cloud Shell'?'.shell-dock':'.flyout').first().waitFor();
    await button.click(); checks.push(selector+' opens and closes');
  }
  await page.locator('.topbar-account').click();
  await page.locator('.app > .menu').first().waitFor();
  await page.locator('.topbar-account').click();checks.push('Account menu opens and closes');
  await page.locator('[title="Settings"]').click();
  await page.locator('.flyout .radio').filter({hasText:'Dark'}).click();
  await page.getByRole('button',{name:'Save now'}).click();
  await page.locator('[data-save=mirrored]').waitFor();
  await page.reload();
  await page.locator('.app-content').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  checks.push('Dark theme remains after reload');
  await page.locator('[title="Settings"]').click();
  await page.getByRole('button',{name:'Recovery points'}).click();
  const backup=page.waitForEvent('download');
  await page.locator('a[href^="/api/backups/nube.json"]').first().click();
  const snapshot=JSON.parse(fs.readFileSync(await (await backup).path(),'utf8'));
  assert.equal(snapshot.schema,1);
  checks.push('An automatic cloud recovery point downloaded and parsed');
  const dl=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export',exact:true}).click();
  const download=await dl;
  const exported=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
  assert.ok(exported.cloud.resources.some(x=>x.name==='vm-lab'));
  checks.push('Settings export contains the saved VM');
  const importFile=page.locator('.flyout input[type=file]');
  const cancelled=page.waitForEvent('dialog').then(d=>d.dismiss());
  await importFile.setInputFiles({name:'wrong.json',mimeType:'application/json',buffer:Buffer.from('{"cloud":{"schema":1}}')});
  await cancelled;
  assert.ok(read().resources.some(x=>x.name==='vm-lab'));
  checks.push('Malformed import refused without losing the VM');
  const imported=page.waitForEvent('dialog').then(d=>d.accept());
  exported.cloud.settings.theme='light';
  const nav=page.waitForEvent('load');
  await importFile.setInputFiles({name:'restore.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(exported))});
  await imported;await nav;
  await page.locator('main').waitFor();
  assert.equal(read().settings.theme,'light');
  assert.equal(read(mirror).resources.length,exported.cloud.resources.length);
  checks.push('Settings backup import writes disk and reopens the lab');
  await page.close();
  console.log('All checks completed');
}
