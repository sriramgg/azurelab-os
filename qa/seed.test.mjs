import {it,expect} from 'vitest';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import '../src/engine/providers';
import {createCloudShellSession} from '../src/shell/sessions';
import '../src/shell/pipelines';
import {getState,checkedCloud,replaceState} from '../src/engine/store';
import {LEVELS} from '../src/ui/academy/content';
import {SERVICES,serviceHref} from '../src/ui/portal/services';
import {typeBlade} from '../src/ui/portal/types';
import {resourceHref} from '../src/ui/hooks';

it.runIf(!!process.env.AZLAB_TEST_FIXTURE)('creates additional simulated content for the browser test',async()=>{
  const dir=process.env.AZLAB_TEST_FIXTURE;
  const file=join(dir,'input.json');
  replaceState(checkedCloud(JSON.parse(readFileSync(file,'utf8'))));
  const session=createCloudShellSession({});
  for(const command of [
    'echo lab-storage-check > persisted.txt',
    'az storage container create --account-name stlabpractice22 -n files --auth-mode key',
    'az storage blob upload --account-name stlabpractice22 -c files -n saved.txt --data sample-content --auth-mode key',
    'az webapp deployment slot create -g rg-lab -n web-labpractice22 --slot staging',
    'az network lb create -g rg-lab -n lab-balancer --sku Standard',
    'az monitor action-group create -g rg-lab -n ag1 --short-name ag1 --action email admin demo@example.org',
    'az monitor metrics alert create -g rg-lab -n cpu --scopes $(az vm show -g rg-lab -n vm-lab --query id -o tsv) --condition "avg Percentage CPU > 80" --action ag1',
    'az devops project create --name ui-proj && az devops configure --defaults project=ui-proj',
    'az repos import create --git-source-url https://github.com/azure-lab/app-node --repository ui-proj',
    'az pipelines create --name ci --repository ui-proj --branch main --yml-path /azure-pipelines.yml',
  ]) {
    let output='';
    const io={stdin:null,out:s=>output+=s,err:s=>output+=s,isTTY:false,signal:new AbortController().signal,prompt:async()=> 'y'};
    expect(await session.run(command,io),command+' '+output).toBe(0);
  }
  await new Promise(r=>setTimeout(r,500));
  const s=getState();
  const routes=new Set(['#/','#/services','#/resources','#/groups','#/subscriptions','#/mail','#/advisor','#/cost','#/cost/budgets','#/graph','#/academy','#/academy/guide','#/academy/ficheros','#/devops']);
  for(const service of SERVICES) routes.add(serviceHref(service));
  for(const [name,list] of Object.entries({monitor:['activity','alerts','metrics','logs','diagnostics'],policy:['assignments','definitions'],entra:['users','groups','apps','enterprise']}))for(const sec of list)routes.add('#/'+name+'/'+sec);
  for(const sub of s.subscriptions) for(const sec of ['overview','activity','iam','groups','locks'])routes.add(resourceHref('/subscriptions/'+sub.id,sec));
  for(const rg of s.resourceGroups)for(const sec of ['overview','activity','iam','tags','deployments','locks','cost','export'])routes.add(resourceHref(rg.id,sec));
  const types=new Set();
  for(const r of s.resources){
    if(types.has(r.type))continue;
    types.add(r.type);
    for(const sec of ['overview','activity','iam','tags','locks','export','json',...(typeBlade(r.type).sections??[]).map(x=>x.id)])routes.add(resourceHref(r.id,sec));
  }
  for(const level of LEVELS){
    const base='#/academy/level/'+level.id;
    routes.add(base);routes.add(base+'/quiz');
    for(const lesson of level.lessons)routes.add(base+'/lesson/'+lesson.id);
    for(const lab of level.exercises)routes.add(base+'/exercise/'+lab.id);
  }
  for(const project of s.devops.projects){
    const base='#/devops/'+project.name;
    for(const page of ['','/boards','/repos','/repos/ui-proj/files','/repos/ui-proj/files?path=server.js','/repos/ui-proj/files?path=k8s','/repos/ui-proj/commits','/repos/ui-proj/branches','/repos/ui-proj/prs','/repos/ui-proj/policies','/pipelines','/environments','/library','/settings','/learn','/settings/general','/settings/repositories','/settings/pipelines','/settings/checks','/settings/permissions','/settings/connections'])routes.add(base+page);
    for(const run of project.runs)routes.add(base+'/pipelines/runs/'+run.id);
    for(const def of project.pipelines)routes.add(base+'/pipelines/edit/'+def.id);
  }
  writeFileSync(join(dir,'fixture.json'), JSON.stringify({cloud:s,routes:[...routes],types:[...types]}));
},30000);
