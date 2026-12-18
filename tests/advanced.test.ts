import { beforeEach, describe, expect, it } from 'vitest';
import '../src/engine/providers';
import { patchResource } from '../src/engine/arm';
import { assignPolicy } from '../src/engine/services/governance';
import type { Resource } from '../src/engine/types';
import { createInitialState, getState, replaceState, portalPrincipal } from '../src/engine/store';
import { defaultSecurityRules, inboundAllowed, normalizeSecurityRule, peeringBetween } from '../src/engine/providers/network';
import { createPeering, deletePeering, setNicNsg, upsertNsgRule, upsertSubnet } from '../src/engine/services/networkOps';
import { httpGet, tcpProbe, routeHttp } from '../src/engine/services/net';
import { aggregateValues, evaluateAlerts, workspaceTables } from '../src/engine/services/monitor';
import { createDiagnosticSetting } from '../src/engine/services/diagnostics';
import { applyObject, kubeOf, probeService, refreshKube, syncNodes } from '../src/engine/services/kube';

beforeEach(() => {
  replaceState(createInitialState('Practice user'));
  getState().settings.speed='instant';
});
function add(type:string,name:string,properties:Record<string,any>={},data:Record<string,any>={}) {
  const s=getState();
  const subscriptionId=s.currentSubscriptionId;
  const id='/subscriptions/'+subscriptionId+'/resourceGroups/lab/providers/'+type+'/'+name;
  const r:Resource={id,name,subscriptionId,resourceGroup:'lab',location:'centralindia',type,tags:{},
    properties:{provisioningState:'Succeeded',...properties},data,createdAt:new Date(Date.now()-3600000).toISOString()};
  s.resources.push(r);
  return r;
}
function network(name:string,ip:string) {
  const vnet=add('Microsoft.Network/virtualNetworks',name,{addressSpace:{addressPrefixes:[ip+'.0/24']}});
  const subnet=upsertSubnet(vnet.id,{name:'apps',addressPrefix:ip+'.0/25'},portalPrincipal());
  const nsg=add('Microsoft.Network/networkSecurityGroups',name);
  nsg.properties.defaultSecurityRules=defaultSecurityRules(nsg.id);
  const nic=add('Microsoft.Network/networkInterfaces',name,{networkSecurityGroup:{id:nsg.id},
    ipConfigurations:[{properties:{subnet:{id:subnet.id},privateIPAddress:ip+'.4'}}]});
  const vm=add('Microsoft.Compute/virtualMachines',name,{networkProfile:{networkInterfaces:[{id:nic.id}]}},
    {powerState:'running',osType:'Linux',services:{nginx:'active'}});
  return {vnet,subnet,nsg,nic,vm};
}
describe('Private routing and filtering',()=>{
  it('requires both directions and honors disabled peering access',()=>{
    const a=network('hub','10.0.0'), b=network('app','10.1.0');
    const check=()=>tcpProbe('10.1.0.4',22,a.vm).state;
    expect(check()).toBe('timeout');
    createPeering(a.vnet.id,'out',b.vnet.id,{},portalPrincipal());
    expect(check()).toBe('timeout');
    createPeering(b.vnet.id,'back',a.vnet.id,{},portalPrincipal());
    expect(check()).toBe('open');
    createPeering(b.vnet.id,'back',a.vnet.id,{allowVnetAccess:false},portalPrincipal());
    expect(peeringBetween(a.vnet,b.vnet)).toBe(false);
    expect(check()).toBe('timeout');
    deletePeering(b.vnet.id,'back',portalPrincipal());
    expect(check()).toBe('timeout');
  });
  it('rejects attempts to silently repoint a connected peering',()=>{
    const a=network('a','10.1.0'), b=network('b','10.2.0'), c=network('c','10.3.0');
    createPeering(a.vnet.id,'out',b.vnet.id,{},portalPrincipal());
    createPeering(b.vnet.id,'back',a.vnet.id,{},portalPrincipal());
    expect(()=>createPeering(a.vnet.id,'out',c.vnet.id,{},portalPrincipal())).toThrow();
    expect(()=>createPeering(a.vnet.id,'alias',b.vnet.id,{},portalPrincipal())).toThrow();
    expect(peeringBetween(a.vnet,b.vnet)).toBe(true);
  });
  it('applies source outbound rules and destination inbound rules to HTTP and TCP',()=>{
    const a=network('a','10.1.0'), b=network('b','10.2.0');
    createPeering(a.vnet.id,'out',b.vnet.id,{},portalPrincipal());
    createPeering(b.vnet.id,'back',a.vnet.id,{},portalPrincipal());
    const tcp=()=>tcpProbe('10.2.0.4',80,a.vm);
    const http=()=>httpGet('http://10.2.0.4/',{fromVm:a.vm});
    expect(tcp().state).toBe('open');
    upsertNsgRule(a.nsg.id,{name:'block-egress',priority:100,direction:'Outbound',access:'Deny',destinationPortRange:'80'},portalPrincipal());
    expect(tcp().hint).toContain('block-egress');
    expect(http().hint).toContain('block-egress');
    upsertNsgRule(a.nsg.id,{name:'block-egress',priority:100,direction:'Outbound',access:'Deny',destinationPortRange:'81'},portalPrincipal());
    upsertNsgRule(b.nsg.id,{name:'block-in',priority:100,access:'Deny',sourceAddressPrefix:'10.1.0.0/24'},portalPrincipal());
    expect(tcp().hint).toContain('block-in');
    expect(http().hint).toContain('block-in');
  });
  it('ignores rules for another destination or source port',()=>{
    const {nic,nsg}=network('a','10.1.0');
    const open=()=>inboundAllowed(nic,443).allowed;
    const rule={name:'app',priority:100,destinationPortRange:'443'};
    upsertNsgRule(nsg.id,{...rule,destinationAddressPrefix:'10.1.0.5'},portalPrincipal());
    expect(open()).toBe(false);
    upsertNsgRule(nsg.id,{...rule,sourcePortRange:'53'},portalPrincipal());
    expect(open()).toBe(false);
    upsertNsgRule(nsg.id,{...rule,destinationAddressPrefix:'10.1.0.0/24'},portalPrincipal());
    expect(open()).toBe(true);
  });
  it('refuses to resize a live subnet or replace a NIC group from another region',()=>{
    const a=network('a','10.1.0');
    expect(()=>upsertSubnet(a.vnet.id,{name:'apps',addressPrefix:'10.1.0.0/26'},portalPrincipal())).toThrow();
    const other=add('Microsoft.Network/networkSecurityGroups','other');
    other.location='eastus';
    expect(()=>setNicNsg(a.nic.id,other.id,portalPrincipal())).toThrow();
    expect(a.nic.properties.networkSecurityGroup.id).toBe(a.nsg.id);
  });
  it.each([{access:'Alow'},{direction:'Out'},{sourceAddressPrefix:'10.3.500.0/24'},{destinationPortRange:'65000-600'}])('rejects malformed rule %o',bad=>{
    expect(()=>normalizeSecurityRule('nsg',{name:'invalid',priority:150,...bad})).toThrow();
  });
});

describe('Monitoring and diagnostics',()=>{
  it('distinguishes count from total',()=>{
    expect(aggregateValues([0,4,6],'Count')).toBe(3);
    expect(aggregateValues([0,4,6],'Total')).toBe(10);
  });
  it('keeps log categories separate from metrics and handles blob names containing spaces',()=>{
    const ws=add('Microsoft.OperationalInsights/workspaces','ops');
    const storage=add('Microsoft.Storage/storageAccounts','files');
    const setting={name:'log',resourceId:storage.id,workspaceId:ws.id,metrics:[]};
    const logs=()=>workspaceTables(ws).StorageBlobLogs.rows;
    getState().events.push({kind:'blobOp',t:Date.now(),resourceId:storage.id,detail:'PutBlob data/my file.txt'});
    createDiagnosticSetting({...setting,logs:[{category:'StorageRead',enabled:true}]},portalPrincipal());
    expect(logs()).toHaveLength(0);
    createDiagnosticSetting({...setting,logs:[{category:'StorageWrite',enabled:true}]},portalPrincipal());
    expect(logs()[0].Uri).toContain('my file.txt');
    createDiagnosticSetting({...setting,logs:[],metrics:[{category:'AllMetrics',enabled:true}]},portalPrincipal());
    expect(logs()).toHaveLength(0);
  });
  it('prevents duplicate alerts and respects disabled action groups',()=>{
    const vm=add('Microsoft.Compute/virtualMachines','app');
    const action=add('Microsoft.Insights/actionGroups','mail',{enabled:false,emailReceivers:[{emailAddress:'ops@example.org'}]});
    const criteria={metricName:'Percentage CPU',operator:'GreaterThan',timeAggregation:'Average',threshold:-1};
    const second={...criteria,threshold:101};
    add('Microsoft.Insights/metricAlerts','rule',{enabled:true,scopes:[vm.id],windowSize:'PT5M',autoMitigate:true,
      criteria:{allOf:[criteria,second]},severity:2,actions:[{actionGroupId:action.id}]});
    evaluateAlerts();
    expect(getState().alerts).toHaveLength(0);
    second.threshold=-1;
    evaluateAlerts();evaluateAlerts();
    expect(getState().alerts).toHaveLength(1);
    expect(getState().emails).toHaveLength(0);
    criteria.threshold=101;
    evaluateAlerts();
    expect(getState().alerts[0].state).toBe('Resolved');
    expect(getState().emails).toHaveLength(0);
    action.properties.enabled=true;
    criteria.threshold=-1;
    evaluateAlerts();evaluateAlerts();
    expect(getState().emails).toHaveLength(1);
  });
  it('reports the actual namespace and container even after pod cleanup',()=>{
    const ws=add('Microsoft.OperationalInsights/workspaces','ops');
    const c=add('Microsoft.ContainerService/managedClusters','aks',{addonProfiles:{omsagent:{enabled:true,config:{logAnalyticsWorkspaceResourceID:ws.id}}}});
    const k=kubeOf(c);
    syncNodes(k,c.id,[{name:'pool',count:1}],'1.32.6');
    applyObject(c,{kind:'Namespace',metadata:{name:'orders'}});
    applyObject(c,{kind:'Pod',metadata:{name:'front-end',labels:{app:'web'}},spec:{containers:[{name:'proxy',image:'nginx'}]}},'orders');
    for(let i=0;i<3;i++){for(const pod of k.pods)pod.nextTransition=0;refreshKube(c);}
    applyObject(c,{kind:'Service',metadata:{name:'front'},spec:{selector:{app:'web'},ports:[{port:80}]}},'orders');
    expect(probeService(c,k.services.at(-1)!,80,'/').response?.status).toBe(200);
    k.pods=[];
    const tables=workspaceTables(ws);
    expect(tables.ContainerLogV2.rows[0]).toMatchObject({PodNamespace:'orders',ContainerName:'proxy'});
    expect(tables.KubeEvents.rows[0].Namespace).toBe('orders');
  });
});

it('traces Front Door through a gateway, handles failover, and distinguishes route misses from outages',()=>{
  const site=(name:string,state:string)=>add('Microsoft.Web/sites',name,{state,defaultHostName:name+'.azurewebsites.net'});
  const a=site('primary','Stopped'), b=site('standby','Running');
  const gateway=add('Microsoft.Network/applicationGateways','gw',{primary:a.id,secondary:b.id,prefix:'/',probe:'/',host:'gw.gateway.lab'});
  const front=add('Microsoft.Cdn/profiles','edge',{primary:gateway.id,prefix:'/web',probe:'/',host:'edge.frontdoor.lab'});
  expect(routeHttp(front,'/website').status).toBe(404);
  const ok=routeHttp(front,'/web');
  expect(ok.status).toBe(200);
  expect(ok.trace.map(h=>h.origin)).toEqual(['gw','primary','standby']);
  b.properties.state='Stopped';
  expect(routeHttp(front,'/web').status).toBe(503);
  a.properties.state='Running';
  expect(routeHttp(front,'/web').trace.map(h=>h.origin)).toEqual(['gw','primary']);
});

it('distinguishes load balancer health traffic from the client connection and checks the probe path',()=>{
  const {vm,nic,nsg}=network('backend','10.9.1');
  vm.data!.services={W3SVC:'running'};
  nic.properties.virtualMachine={id:vm.id};
  nic.properties.ipConfigurations[0].properties.loadBalancerBackendAddressPools=[{id:'pool'}];
  const pip=add('Microsoft.Network/publicIPAddresses','frontend',{ipAddress:'203.0.113.80'});
  const probe={id:'health',properties:{port:80,protocol:'Http',requestPath:'/'}};
  add('Microsoft.Network/loadBalancers','public',{
    frontendIPConfigurations:[{id:'fe',properties:{publicIPAddress:{id:pip.id}}}],
    probes:[probe],loadBalancingRules:[{properties:{frontendPort:80,backendPort:80,protocol:'Tcp',
      backendAddressPool:{id:'pool'},frontendIPConfiguration:{id:'fe'},probe:{id:probe.id}}}]
  });
  const get=()=>httpGet('http://203.0.113.80/');
  expect(get().hint).toMatch(/client traffic/);
  upsertNsgRule(nsg.id,{name:'allow-web',priority:200,access:'Allow',destinationPortRange:'80'},portalPrincipal());
  expect(get().headers?.['X-Backend-Server']).toBe('backend');
  upsertNsgRule(nsg.id,{name:'deny-probe',priority:100,access:'Deny',sourceAddressPrefix:'AzureLoadBalancer'},portalPrincipal());
  expect(get().hint).toMatch(/No healthy backend/);
  upsertNsgRule(nsg.id,{name:'deny-probe',priority:100,access:'Allow',sourceAddressPrefix:'AzureLoadBalancer'},portalPrincipal());
  vm.data!.services={nginx:'active'};
  probe.properties.requestPath='/missing';
  expect(get().hint).toMatch(/No healthy backend/);
});

it('keeps the prior route when a policy denies an edit',()=>{
  const gateway=add('Microsoft.Network/applicationGateways','gateway',{prefix:'/api'});
  const scope='/subscriptions/'+gateway.subscriptionId;
  assignPolicy({name:'owner',scope,definition:'871b6d14-10aa-478d-b590-94f262ecfa99',params:{tagName:'owner'}},portalPrincipal());
  expect(()=>patchResource(gateway.id,r=>{r.properties.prefix='/other';})).toThrow(/policy/i);
  expect(gateway.properties.prefix).toBe('/api');
  patchResource(gateway.id,r=>{r.tags.owner='test';r.properties.prefix='/other';});
  expect(gateway.properties.prefix).toBe('/other');
});
