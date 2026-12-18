import { useState } from 'react';
import type { Resource } from '../../../engine/types';
import { origins, validateRoute } from '../../../engine/providers/edge';
import { patchResource } from '../../../engine/arm';
import { checkpoint } from '../../../engine/store';
import { httpGet, privatePath, routeHttp, tcpProbe, type RouteResult } from '../../../engine/services/net';
import { vmNetworkInfo } from '../../../engine/providers/compute';
import { useCloud } from '../../hooks';
import { Callout, DataTable, useAsync } from '../../components/common';
import { portalAction } from '../../portalCli';
import { toast } from '../../uiStore';

type Props={r:Resource};
export function Routing({r}:Props) {
  const state=useCloud();
  const [result,setResult]=useState<RouteResult>();
  const [error,setError]=useState('');
  const [edit,setEdit]=useState(false);
  const choices=origins(r.type,r.subscriptionId,state);
  return <div className="aks-lab">
    <div className="row wrap"><b>{r.properties.host}</b>
      <button className="btn" onClick={()=>setEdit(!edit)}>{edit?'Cancel':'Edit routing'}</button>
    </div>
    <div>Path prefix <code>{r.properties.prefix}</code> · Probe <code>{r.properties.probe}</code> · Healthy response <b>HTTP 200</b></div>
    <div>Primary origin <b>{r.properties.primary?.split('/').pop()}</b> · Backup <b>{r.properties.secondary?.split('/').pop() || 'None'}</b></div>
    {edit && <form className="aks-form" onSubmit={e=>{
      e.preventDefault();
      const config=Object.fromEntries(new FormData(e.currentTarget));
      try {
        validateRoute(r.type,r.subscriptionId,config,state);
        patchResource(r.id,resource=>Object.assign(resource.properties,config),{opName:'Update routing'});
        checkpoint();setEdit(false);setResult(undefined);setError('');toast('Routing saved','success');
      } catch(ex){setError((ex as Error).message);}
    }}>
      {['primary','secondary'].map((field,i)=><label key={field}>{i?'Backup origin':'Primary origin'}
        <select className="select" name={field} defaultValue={r.properties[field]} required={!i}>
          <option value="">{i?'None':'Select an origin'}</option>
          {choices.map(o=><option key={o.id} value={o.id}>{o.name} · {o.resourceGroup}</option>)}
        </select></label>)}
      <label>Path prefix<input className="input" name="prefix" required defaultValue={r.properties.prefix}/></label>
      <label>Probe path<input className="input" name="probe" required defaultValue={r.properties.probe}/></label>
      {choices.some(o=>o.type.endsWith('/managedClusters')) && <>
        <label>AKS namespace<input className="input" name="namespace" defaultValue={r.properties.namespace || 'default'}/></label>
        <label>AKS ingress host<input className="input" name="ingressHost" defaultValue={r.properties.ingressHost || 'web.lab'}/></label>
      </>}
      <button className="btn primary">Save routing</button>
      {error && <div role="alert">{error}</div>}
    </form>}
    <form className="aks-form" onSubmit={e=>{
      e.preventDefault();setResult(routeHttp(r,String(new FormData(e.currentTarget).get('path'))));
    }}>
      <label>Request path<input className="input" name="path" pattern="/.*" defaultValue="/" required onChange={()=>setResult(undefined)}/></label>
      <button className="btn primary">Test routing</button>
      <p>Each request probes the primary origin first. A failed probe sends the request to the backup if configured. No external connection is made.</p>
    </form>
    {result && <><b role="status">HTTP {result.status} · {result.status===200?'Request served':result.trace.length?'Check the origin response and probe results.':'Check the path prefix.'}</b>
      <DataTable rows={result.trace} rowKey={h=>h.layer+h.origin} empty="No origin matched this path." columns={[
        {key:'layer',title:'Routing layer',render:h=>h.layer},{key:'origin',title:'Origin',render:h=>h.origin},
        {key:'status',title:'Probe',render:h=>h.status||'No reply'},{key:'message',title:'Result',render:h=>h.message}
      ]}/></>}
  </div>;
}

export function Balancing({r}:Props) {
  const s=useCloud();
  const {busy,run}=useAsync();
  const [output,setOutput]=useState('');
  const pool=r.properties.backendAddressPools?.[0];
  const pip=s.resources.find(x=>x.id===r.properties.frontendIPConfigurations?.[0]?.properties.publicIPAddress?.id);
  const nics=s.resources.filter(n=>n.type.endsWith('/networkInterfaces') && n.properties.virtualMachine?.id &&
    n.subscriptionId===r.subscriptionId && n.location===r.location);
  const members=nics.filter(n=>n.properties.ipConfigurations[0].properties.loadBalancerBackendAddressPools?.some((p:any)=>p.id===pool?.id));
  if (!pool || !pip || r.name==='kubernetes') return <Callout>Use a standalone load balancer with a public frontend and a backend pool for this exercise.</Callout>;
  return <div className="aks-lab">
    <b>{pip.properties.ipAddress} · {pool.name}</b>
    <div>Backend interfaces · {members.map(n=>n.name).join(', ')||'None'}</div>
    <form className="aks-form" onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      const nic=nics.find(n=>n.id===data.get('nic'));
      if (!nic) return;
      const args=['-g',r.resourceGroup,'--lb-name',r.name];
      const opts={subscription:r.subscriptionId};
      run(async()=>{
        if (!await portalAction('Attach backend',['network','nic','ip-config','address-pool','add','-g',nic.resourceGroup,'--nic-name',nic.name,'-n',nic.properties.ipConfigurations[0].name,'--address-pool',pool.id],opts)) return;
        if (!await portalAction('Create health probe',['network','lb','probe','create',...args,'-n','lab-http','--protocol','Http','--port','80','--path',String(data.get('path'))],opts)) return;
        if (await portalAction('Create TCP rule',['network','lb','rule','create',...args,'-n','lab-web','--protocol','Tcp','--frontend-port','80','--backend-port','80','--probe-name','lab-http'],opts)) {
          checkpoint();setOutput('Rule saved. Test port 80 to check the selected backend.');
        }
      });
    }}>
      <label>Backend NIC<select className="select" name="nic" required>
        {nics.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
      <label>HTTP probe path<input className="input" name="path" required pattern="/.*" defaultValue={r.properties.probes?.find((p:any)=>p.name==='lab-http')?.properties.requestPath ?? '/'}/></label>
      <button className="btn primary" disabled={busy || !nics.length}>Configure HTTP</button>
      <p>Attach a VM in this region, update the lab-http probe and map TCP port 80 to backend port 80. Start a web server and allow inbound HTTP on the VM.</p>
    </form>
    <div><button className="btn" disabled={busy} onClick={()=>{
      const response=httpGet('http://'+pip.properties.ipAddress+'/');
      setOutput(response.ok?'HTTP '+response.status+' · '+response.headers?.['X-Backend-Server']:response.hint||response.error||'No response');
    }}>Test port 80</button></div>
    <div role="status">{output}</div>
  </div>;
}

export function ConnectionTest({r}:Props) {
  const s=useCloud();
  const [report,setReport]=useState<string[]>([]);
  const sources=s.resources.filter(x=>x.type===r.type && x.id!==r.id);
  const net=vmNetworkInfo(r,s);
  return <form className="aks-form" onChange={()=>setReport([])} onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const from=sources.find(x=>x.id===data.get('source'));
    const port=Number(data.get('port'));
    const ip=from?net.privateIp:net.publicIp;
    if (!ip) return setReport([from?'The VM has no private address.':'The VM has no public IP. Select a source VM to test private access.']);
    const path=from?privatePath(from,r,port,s):undefined;
    const test=tcpProbe(ip,port,from);
    setReport([...(path?.steps ?? []), ip+':'+port+' · '+(path && !path.allowed ? path.reason : test.hint ?? test.state)]);
  }}>
    <h3>Connection troubleshoot</h3>
    <label>Source<select className="select" name="source"><option value="">Cloud Shell · public IP</option>
      {sources.map(vm=><option key={vm.id} value={vm.id}>{vm.name} · {vm.resourceGroup}</option>)}</select></label>
    <label>TCP port<input name="port" className="input" type="number" required min="1" max="65535" defaultValue="22"/></label>
    <button className="btn primary">Check connection</button>
    <p>Private tests check direct peering, outbound and inbound NSGs and the destination listener. The simulated source port is 49152.</p>
    {report.length>0 && <div role="status" className="aks-result">{report.map((line,i)=><div key={i}>{line}</div>)}</div>}
  </form>;
}
