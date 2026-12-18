import { describe, it, expect, beforeEach } from 'vitest';
import '../src/engine/providers';
import { createCloudShellSession } from '../src/shell/sessions';
import { createInitialState, getState, replaceState } from '../src/engine/store';
import { az } from '../src/ui/portalCli';
import type { ShellIO } from '../src/shell/interp';

const vmArgs = ['vm','create','-g','rg-sample','-n','rg-demo','-l','westeurope','--image','Ubuntu2404','--size','Standard_B1s','--admin-username','azureuser','--storage-sku','StandardSSD_LRS','--generate-ssh-keys','--nsg-rule','SSH'];
const find = (name: string) => getState().resources.find(r => r.name === name)!;
async function run(args: string[]) {
  const r = await az(args);
  expect(r.code,r.err).toBe(0);
}
beforeEach(async () => {
  replaceState(createInitialState('Lab student',{speed:'instant',onboarded:true}));
  await run(['group','create','-n','rg-sample','-l','westeurope']);
});

describe('managed identity creation', () => {
  it('handles the original VM command, including a bare identity flag and spaced tag', async () => {
    const shell = createCloudShellSession({});
    let response = '';
    const io: ShellIO = {stdin:null,out:t=>response+=t,err:t=>response+=t,isTTY:false,signal:new AbortController().signal};
    const status = await shell.run("az vm create -g rg-sample -n rg-demo -l westeurope --image Ubuntu2404 --size Standard_B1s --admin-username azureuser --storage-sku StandardSSD_LRS --generate-ssh-keys --nsg-rule SSH --assign-identity --tags 'project = web'",io);
    expect(status,response).toBe(0);
    const vm=find('rg-demo');
    expect(vm.identity?.principalId).toBeTruthy();
    expect(vm.identity?.type).toBe('SystemAssigned');
    expect(vm.tags).toEqual({project:'web'});
    expect(getState().servicePrincipals.filter(sp=>sp.id===vm.identity?.principalId)).toHaveLength(1);
  });
  it('supports explicit system identity and preserves equals signs in tag values', async () => {
    await run([...vmArgs,'--assign-identity','[system]','--tags','project=web','release = a=b','team name=QA team']);
    expect(find('rg-demo').tags).toEqual({project:'web',release:'a=b','team name':'QA team'});
    const id = find('rg-demo').identity?.principalId;
    expect(id).toBeTruthy();
    await run(['vm','identity','assign','-g','rg-sample','-n','rg-demo']);
    expect(find('rg-demo').identity?.principalId).toBe(id);
    await run(['vm','delete','-g','rg-sample','-n','rg-demo','--yes']);
    expect(getState().servicePrincipals.some(p=>p.id===id)).toBe(false);
  });
  it('accepts a bare identity at end of arguments, without tags',async()=>{
    await run([...vmArgs,'--assign-identity']);
    expect(find('rg-demo').identity?.principalId).toBeTruthy();
  });
  it('keeps identity disabled when the box is off',async()=>{
    await run([...vmArgs,'--tags','project=web']);
    expect(find('rg-demo').identity).toBeUndefined();
  });
  it('still rejects empty required lists',async()=>{
    const result=await az([...vmArgs,'--nics','--tags','project=web']);
    expect(result.code).not.toBe(0);
    expect(result.err).toContain('expected at least one argument');
  });
  it('also accepts the web app identity switch before tags',async()=>{
    await run(['appservice','plan','create','-g','rg-sample','-n','plan','--sku','S1','--is-linux']);
    await run(['webapp','create','-g','rg-sample','-n','app-id-check','-p','plan','--runtime','NODE:20-lts','--assign-identity','--tags','project = web']);
    expect(find('app-id-check').identity?.principalId).toBeTruthy();
    expect(find('app-id-check').tags.project).toBe('web');
  });
});

describe('English portal and legacy cloud compatibility', () => {
  it('accepts both subscription names without rewriting existing state',async()=>{
    const before=JSON.stringify(getState().subscriptions);
    for(const name of ['Azure Lab - Development','Azure Lab - Desarrollo']){
      const result=await az(['account','show','--name',name]);
      expect(result.code,result.err).toBe(0);
      expect(result.json.name).toBe('Azure Lab - Development');
      expect(result.json.id).toBe(getState().currentSubscriptionId);
      const groups=await az(['group','list','--subscription',name]);
      expect(groups.code,groups.err).toBe(0);
      expect(groups.json.map((g: {name:string})=>g.name)).toContain('rg-sample');
    }
    expect(JSON.stringify(getState().subscriptions)).toBe(before);
  });
});
