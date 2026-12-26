import { useState, type ReactNode } from 'react';
import type { Resource } from '../../../engine/types';
import {
  autoscale, readyPod, updateChecks, applyObject, clusterRunning, createDeployment, deleteObject, deploymentPods, exposeDeployment,
  ingressHttp, kubeOf, podAge, podLogs, podReady, probeService, rolloutUndo, scaleDeployment,
  serviceEndpoints, setImage, type KMeta, type KService, type Probe,
} from '../../../engine/services/kube';
import { checkpoint } from '../../../engine/store';
import { resourceHref, useCloud, useRoute, useTick } from '../../hooks';
import { Callout, CodeBlock, DataTable, confirmDialog } from '../../components/common';
import { toast } from '../../uiStore';
import { openUrl } from '../../terminal/controller';
import './kubernetes.css';

type Props = { r: Resource };
type Scoped = Props & { ns: string };
const key = (row: {meta: KMeta}) => row.meta.uid;
const labelList = (labels: Record<string,string>) => Object.entries(labels).map(([k,v]) => k + '=' + v).join(', ');

function Editor({ title, submit, save, close, children }: {
  title: string; submit: string; save: (value: (field: string) => string) => void; close: () => void; children: ReactNode;
}) {
  const [error, setError] = useState('');
  return <form className="aks-form" aria-label={title} onSubmit={(e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    try {
      save((field) => String(data.get(field) ?? '').trim());
      checkpoint();
      close();
      toast(title + ' completed', 'success');
    } catch (err) { setError((err as Error).message); }
  }}>
    <h3>{title}</h3>
    {children}
    {error && <div role="alert">{error}</div>}
    <div className="row"><button className="btn primary">{submit}</button>
      <button className="btn" type="button" onClick={close}>Cancel</button></div>
  </form>;
}

function Name({ value = '' }: {value?: string}) {
  return <label>Name<input name="name" className="input" required maxLength={63} pattern="[a-z0-9]([a-z0-9\-]*[a-z0-9])?" defaultValue={value} /></label>;
}

function Remove({ r, meta, kind }: Props & { meta: KMeta; kind: string }) {
  return <button className="btn small" onClick={async () => {
    if (!await confirmDialog({title: 'Delete ' + kind, message: 'Delete ' + meta.namespace + '/' + meta.name + ' from this cluster?', danger: true, confirmText: 'Delete'})) return;
    try {
      if (!clusterRunning(r)) throw new Error('Start the cluster first.');
      const message = deleteObject(r, kind, meta.name, meta.namespace);
      checkpoint();
      toast(message, 'success');
    } catch (err) { toast((err as Error).message, 'error'); }
  }}>Delete</button>;
}

function Workspace({r, network = false}: Props & {network?: boolean}) {
  useCloud();
  useTick(1200);
  const k = kubeOf(r);
  const query = useRoute().query;
  const ns = k.namespaces.find((n) => n.name === query.get('ns'))?.name ?? 'default';
  const [adding, setAdding] = useState(false);
  const link = (name: string, services = network) => resourceHref(r.id, services ? 'services' : 'workloads') + '?ns=' + encodeURIComponent(name);
  if (!clusterRunning(r)) return <Callout kind="warn">The cluster is stopped or updating. Start it from Overview or wait for the current operation to finish.</Callout>;
  return <section className="aks-lab">
    <div className="row wrap">
      <label>Namespace <select className="select" value={ns} onChange={(e) => { setAdding(false); location.hash = link(e.target.value); }}>
        {k.namespaces.map((n) => <option key={n.name}>{n.name}</option>)}
      </select></label>
      <button className="btn" onClick={() => setAdding(true)}>+ Namespace</button>
      <span className="spacer" />
      <a href={link(ns, !network)}>{network ? 'Go to workloads' : 'Go to services and ingresses'} →</a>
    </div>
    {adding && <Editor title="Create namespace" submit="Create namespace" close={() => setAdding(false)} save={(v) => {
      applyObject(r, {kind:'Namespace', metadata:{name:v('name')}}, ns, true);
      location.hash = link(v('name'));
    }}><Name /></Editor>}
    {network ? <Networking key={r.id+ns} ns={ns} r={r}/> : <Deployments key={r.id+ns} ns={ns} r={r}/>}
  </section>;
}

export function Workloads({r}: Props) { return <Workspace r={r}/>; }
export function Services({r}: Props) { return <Workspace r={r} network/>; }

function Deployments({r, ns}: Scoped) {
  const k = kubeOf(r);
  const [tab, setTab] = useState('Deployments');
  const [action, setAction] = useState('');
  const [uid, setUid] = useState('');
  const deployments = k.deployments.filter((d) => d.meta.namespace === ns);
  const pods = k.pods.filter((p) => p.meta.namespace === ns);
  const events = k.events.filter((e) => (e.namespace ?? 'default') === ns).sort((a,b) => b.time.localeCompare(a.time));
  const selected = deployments.find((d) => key(d) === uid);
  const hpa=k.hpas.find(h=>h.meta.namespace===ns && h.target===selected?.meta.name);
  const first=selected?.template.containers[0];
  const pod = pods.find((p) => key(p) === uid);
  function edit(next = '', id = '') { setAction(next); setUid(id); }
  const failed = pods.find((p) => p.pullError);
  return <>
    <div className="tabs">{['Deployments','Pods','Events'].map((name,i) =>
      <button key={name} className={tab === name ? 'active' : ''} onClick={() => { edit(); setTab(name); }}>{name} <span className="num">{[deployments,pods,events][i].length}</span></button>)}</div>
    {failed && <Callout kind="bad" title={'Image error on ' + failed.meta.name}>{failed.pullError}
      <div>Check the image tag. For a private registry, grant AcrPull with <code>az aks update -g {r.resourceGroup} -n {r.name} --attach-acr &lt;registry&gt;</code>.</div></Callout>}
    {tab === 'Deployments' && <>
      <div className="row wrap"><button className="btn primary" onClick={() => edit('Deploy')}>+ Create deployment</button>
        <span className="muted">Ready counts show the current revision. Older pods can serve traffic during a rollout.</span></div>
      {(action === 'Deploy' || selected) && <Editor key={action+uid} title={action + ' ' + (selected?.meta.name ?? 'workload')} submit={action} close={() => edit()} save={(v) => {
        if (!selected) createDeployment(r,v('name'),v('image'),Number(v('replicas')),ns,Number(v('port')));
        else if (action==='Autoscale') autoscale(r,selected,+v('min'),+v('max'),+v('cpu'),+v('demand'));
        else if (action==='Probes') updateChecks(r,selected,+v('port'),v('readiness'),v('liveness'),+v('readinessPeriod'),+v('readinessThreshold'),+v('livenessPeriod'),+v('livenessThreshold'));
        else if (action === 'Scale') scaleDeployment(r, selected.meta.name, Number(v('replicas')), ns);
        else if (action === 'Update image') setImage(r, selected.meta.name, v('container'),v('image'),ns);
        else rolloutUndo(r, selected.meta.name, ns, Number(v('revision')));
      }}>
        {action==='Autoscale' && selected && <>
          <label>Minimum replicas<input className="input" type="number" name="min" min="1" max="100" required defaultValue={hpa?.min ?? 1}/></label>
          <label>Maximum replicas<input className="input" type="number" name="max" min="1" max="100" required defaultValue={hpa?.max ?? 5}/></label>
          <label>CPU target (%)<input className="input" type="number" name="cpu" min="1" max="100" required defaultValue={hpa?.cpu ?? 60}/></label>
          <label>Simulated demand (%)<input className="input" type="number" name="demand" min="0" max="10000" required defaultValue={hpa?.demand ?? 240}/></label>
          <p>Demand is the combined CPU load in units of one pod’s CPU request. At 240% demand and a 60% target, the lab requests four pods. Scaling to zero pauses this controller.</p>
        </>}
        {action==='Probes' && first && <>
          <label>HTTP probe port<input className="input" type="number" min="1" max="65535" name="port" required defaultValue={first.readinessProbe?.httpGet.port ?? first.livenessProbe?.httpGet.port ?? first.ports?.[0]?.containerPort ?? 80}/></label>
          <label>Readiness path<input className="input" name="readiness" placeholder="/" defaultValue={first.readinessProbe?.httpGet.path}/></label>
          <label>Liveness path<input className="input" name="liveness" placeholder="/" defaultValue={first.livenessProbe?.httpGet.path}/></label>
          <label>Readiness period (seconds)<input className="input" name="readinessPeriod" type="number" min="1" max="300" required defaultValue={first.readinessProbe?.periodSeconds ?? 5}/></label>
          <label>Readiness failure threshold<input className="input" name="readinessThreshold" type="number" min="1" max="10" required defaultValue={first.readinessProbe?.failureThreshold ?? 3}/></label>
          <label>Liveness period (seconds)<input className="input" name="livenessPeriod" type="number" min="1" max="300" required defaultValue={first.livenessProbe?.periodSeconds ?? 5}/></label>
          <label>Liveness failure threshold<input className="input" name="livenessThreshold" type="number" min="1" max="10" required defaultValue={first.livenessProbe?.failureThreshold ?? 3}/></label>
          <p>Leave a path blank to disable its check. Readiness controls service traffic; repeated liveness failures restart the first container. Each probe has its own period and failure threshold. Watch Events for details.</p>
        </>}
        {!selected && <Name value="web"/>}
        {selected && action === 'Update image' && <label>Container<select className="select" name="container">{selected.template.containers.map((c) => <option key={c.name}>{c.name}</option>)}</select></label>}
        {(!selected || action === 'Update image') && <label>Image<input className="input" name="image" required pattern="\S+" defaultValue={selected?.template.containers[0].image ?? 'nginx'}/></label>}
        {(!selected || action === 'Scale') && <label>Replicas<input className="input" type="number" name="replicas" required min="0" max="100" defaultValue={selected?.replicas ?? 2}/></label>}
        {!selected && <label>Container port<input className="input" name="port" type="number" min="1" max="65535" defaultValue="80" required/></label>}
        {selected && action === 'Roll back' && <label>Revision<select className="select" name="revision">{selected.history.slice(0,-1).reverse().map((h) => <option value={h.revision} key={h.revision}>{h.revision} · {h.images}</option>)}</select></label>}
        {!selected && <p>Try nginx on port 80. Declaring a port does not change the port the application listens on.</p>}
      </Editor>}
      <DataTable rows={deployments} rowKey={key} empty="Create a deployment to run your first pods." columns={[
        {key:'name',title:'Deployment',render:d => <b>{d.meta.name}</b>},
        {key:'ready',title:'Ready',render:d => {
          const ready = deploymentPods(k,d,true).filter(readyPod).length;
          return <span className={'pill ' + (!d.replicas ? '' : ready === d.replicas ? 'ok' : 'warn')}>{ready}/{d.replicas}</span>;
        }},
        {key:'image',title:'Image',render:d => d.template.containers.map((c) => c.image).join(', ')},
        {key:'revision',title:'Revision',render:d => d.revision},
        {key:'actions',title:'Actions',render:d => <div className="row wrap">
          {['Scale','Autoscale','Probes','Update image','Roll back'].map((label) => <button className="btn small" key={label} disabled={label === 'Roll back' && d.history.length < 2} onClick={() => edit(label,key(d))}>{label}</button>)}
          {k.hpas.filter(h=>h.meta.namespace===ns && h.target===d.meta.name).map(h=><button key={key(h)} className="btn small" onClick={()=>{
            deleteObject(r,'hpa',h.meta.name,ns);checkpoint();edit();
          }}>Disable autoscale</button>)}
          <Remove r={r} meta={d.meta} kind="deployment"/>
        </div>},
      ]}/>
    </>}
    {tab === 'Pods' && <>
      <DataTable rows={pods} rowKey={key} empty="No pods in this namespace." columns={[
        {key:'name',title:'Pod',render:p => <b>{p.meta.name}</b>},
        {key:'ready',title:'Ready',render:podReady},
        {key:'status',title:'Status',render:p => <span className={'pill '+(p.status === 'Running' ? 'ok' : /Err|BackOff/.test(p.status) ? 'bad' : 'warn')}>{p.status}</span>},
        {key:'restarts',title:'Restarts',render:p => p.restarts},
        {key:'node',title:'Node',render:p => p.node ?? 'Pending'},
        {key:'ip',title:'Pod IP',render:p => p.ip ?? '—'},
        {key:'age',title:'Age',render:p => podAge(p.meta.creationTimestamp)},
        {key:'logs',title:'',render:p => <button className="btn small" onClick={() => edit('Logs',key(p))}>Logs</button>},
      ]}/>
      {pod && <><div className="row"><b>{pod.meta.name}</b><button className="btn small" onClick={() => edit()}>Close</button></div>
        <CodeBlock code={podLogs(r,pod).join('\n') || 'No logs available.'} wrap maxHeight={300}/></>}
    </>}
    {tab === 'Events' && <DataTable rows={events} rowKey={e => e.object+e.reason+e.message} empty="No events in this namespace." columns={[
      {key:'time',title:'Last seen',render:e => podAge(e.time)},
      {key:'object',title:'Object',render:e => e.object},
      {key:'reason',title:'Reason',render:e => <span className={'pill '+(e.type === 'Warning' ? 'warn' : '')}>{e.reason}</span>},
      {key:'message',title:'Message',render:e => <span className="aks-message">{e.message}</span>},
      {key:'count',title:'Count',render:e => e.count},
    ]}/>}
    <code className="muted">kubectl get {tab.toLowerCase()} -n {ns}</code>
  </>;
}

function Networking({r, ns}: Scoped) {
  const k = kubeOf(r);
  const [routes, setRoutes] = useState(false);
  const [action, setAction] = useState('');
  const [uid, setUid] = useState('');
  const [deployment, setDeployment] = useState('');
  const [result, setResult] = useState<Probe>();
  const services = k.services.filter((s) => s.meta.namespace === ns);
  const ingresses = k.ingresses.filter((i) => i.meta.namespace === ns);
  const deployments = k.deployments.filter((d) => d.meta.namespace === ns);
  const source = deployments.find((d) => key(d) === deployment) ?? deployments[0];
  const selected = services.find((s) => key(s) === uid);
  const managed = (s: KService) => (ns === 'default' && s.meta.name === 'kubernetes') ||
    (ns === 'kube-system' && ['kube-dns','metrics-server'].includes(s.meta.name));
  const backends = services.filter((s) => !managed(s)).flatMap((s) => s.ports.filter((p) => p.protocol === 'TCP').map((p) => s.meta.name + ':' + p.port));
  function edit(next = '', id = '') { setUid(id); setAction(next); setResult(undefined); }
  return <>
    <div className="tabs">{['Services','Ingresses'].map((name,i) =>
      <button key={name} className={routes === !!i ? 'active' : ''} onClick={() => { setRoutes(!!i); edit(); }}>{name} <span className="num">{i ? ingresses.length : services.length}</span></button>)}</div>
    {!routes ? <>
      <div className="row wrap">
        <button className="btn primary" disabled={!source} onClick={() => edit('Create service')}>+ Create service</button>
        <span className="muted">{source ? 'Test HTTP sends a simulated request from inside the cluster.' : 'Create a deployment in this namespace to expose it as a service.'}</span>
      </div>
      {((action === 'Create service' && source) || (action === 'Edit service' && selected)) && <Editor key={action+uid} title={action} submit={selected ? 'Save changes' : 'Create service'} close={() => edit()} save={(v) => {
        const type = v('type') as KService['type'];
        const port = Number(v('port'));
        const targetPort = v('target');
        if (!selected) exposeDeployment(r,source.meta.name,type,port,targetPort,ns,v('name'));
        else applyObject(r,{kind:'Service',metadata:{name:selected.meta.name},spec:{
          type,selector:selected.selector,ports:[{...selected.ports[0],port,targetPort}],
        }},ns);
      }}>
        {selected ? <b>{selected.meta.name}</b> : <>
          <label>Deployment<select className="select" value={key(source)} onChange={(e) => setDeployment(e.target.value)}>
            {deployments.map((d) => <option key={key(d)} value={key(d)}>{d.meta.name}</option>)}</select></label>
          <Name key={key(source)} value={source.meta.name}/>
        </>}
        <label>Service type<select className="select" name="type" defaultValue={selected?.type ?? 'ClusterIP'}>
          <option>ClusterIP</option><option>NodePort</option><option>LoadBalancer</option></select></label>
        <label>Service port<input className="input" name="port" type="number" min="1" max="65535" defaultValue={selected?.ports[0].port ?? 80} required/></label>
        <label>Target port<input className="input" name="target" key={selected?.meta.uid ?? key(source)} defaultValue={selected?.ports[0].targetPort ?? source.template.containers[0].ports?.[0]?.containerPort ?? 80} required/></label>
        <p>Selector <code>{labelList(selected?.selector ?? source.selector)}</code> · ClusterIP stays internal. NodePort assigns a port on each node. LoadBalancer adds a simulated external IP.</p>
      </Editor>}
      <DataTable rows={services} rowKey={key} empty="No services in this namespace." columns={[
        {key:'name',title:'Service',render:s => <><b>{s.meta.name}</b><div className="muted">{s.type}</div></>},
        {key:'ip',title:'Cluster IP',render:s => s.clusterIP},
        {key:'external',title:'External IP',render:s => s.externalIP ? <a onClick={() => openUrl('http://'+s.externalIP+':'+s.ports[0].port)}>{s.externalIP}</a> : s.type === 'LoadBalancer' ? 'Pending' : '—'},
        {key:'port',title:'Port → Target',render:s => s.ports.map((p,i) => <div key={i}>{p.port} → {p.targetPort}/{p.protocol}{p.nodePort && <div className="muted">Node {p.nodePort}</div>}</div>)},
        {key:'ep',title:'Endpoints',render:s => managed(s) ? 'Managed' : s.ports.map((p,i) => {
          const eps = serviceEndpoints(k,s,p);
          return <div key={i}><span className={'pill '+(eps.length ? 'ok' : 'warn')}>{eps.length} ready</span></div>;
        })},
        {key:'actions',title:'Actions',render:s => managed(s) ? null : <div className="row wrap">
          {s.ports.some((p) => p.protocol === 'TCP') && <button className="btn small" onClick={() => edit('Test HTTP',key(s))}>Test HTTP</button>}
          {s.ports.length === 1 && <button className="btn small" onClick={() => edit('Edit service',key(s))}>Edit</button>}
          <Remove r={r} meta={s.meta} kind="service"/>
        </div>},
      ]}/>
    </> : <>
      <div className="row wrap">
        <button className="btn primary" disabled={!backends.length} onClick={() => edit('Create ingress')}>+ Create ingress</button>
        <button className="btn" onClick={() => edit('Test route')}>Test route</button>
        <span className="muted">{backends.length ? 'Local HTTP simulation only. No DNS, TLS or external network access.' : 'Create a TCP service first.'}</span>
      </div>
      {action === 'Create ingress' && <Editor title={action} submit="Create ingress" close={() => edit()} save={(v) => {
        const [name, port] = v('backend').split(':');
        const backend = {service:{name,port:{number:Number(port)}}};
        if (!name) throw new Error('Select a backend service.');
        applyObject(r,{kind:'Ingress',metadata:{name:v('name')},spec:{rules:[
          {host:v('host'),http:{paths:[{path:v('path'),pathType:v('match'),backend}]}},
        ]}},ns,true);
      }}>
        <Name value="web-route"/>
        <label>Host<input name="host" className="input" required defaultValue="web.lab" pattern="[a-z0-9]([a-z0-9.\-]*[a-z0-9])?"/></label>
        <label>Path<input name="path" className="input" required defaultValue="/" pattern="/.*"/></label>
        <label>Path type<select className="select" name="match"><option>Prefix</option><option>Exact</option></select></label>
        <label>Backend service<select className="select" name="backend" required>{backends.map((b) => <option key={b}>{b}</option>)}</select></label>
        <p>Prefix matches a path and its children. Exact matches only that path. Use the service port here.</p>
      </Editor>}
      <DataTable rows={ingresses} rowKey={key} empty="No ingress rules in this namespace." columns={[
        {key:'name',title:'Ingress',render:i => <b>{i.meta.name}</b>},
        {key:'rules',title:'Host and path → Backend',render:i => (Array.isArray(i.rules) ? i.rules : []).map((rule,j) =>
          <div key={j}>{Array.isArray(rule?.http?.paths) && rule.http.paths.map((p:any,l:number) => {
            const svc = p?.backend?.service;
            return <div key={l}>{String(rule.host ?? '*')}{String(p?.path ?? '/')} ({String(p?.pathType ?? 'Prefix')}) → {String(svc?.name ?? 'Unknown')}:{String(svc?.port?.number ?? svc?.port?.name ?? '—')}</div>;
          })}</div>)},
        {key:'actions',title:'Actions',render:i => <Remove r={r} kind="ingress" meta={i.meta}/>},
      ]}/>
    </>}
    {(routes ? action === 'Test route' : action === 'Test HTTP' && selected) && <form className="aks-form" key={uid} onChange={() => setResult(undefined)} onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const path = String(data.get('path'));
      setResult(selected ? probeService(r,selected,Number(data.get('port')),path) : ingressHttp(r,ns,String(data.get('host')),path));
    }}>
      <h3>{selected ? 'Test service · '+selected.meta.name : 'Test ingress routing'}</h3>
      {selected ? <label>Service port<select name="port" className="select">{selected.ports.filter((p) => p.protocol === 'TCP').map((p) => <option key={p.port}>{p.port}</option>)}</select></label>
        : <label>Host<input className="input" name="host" required defaultValue={ingresses[0]?.rules?.[0]?.host ?? 'web.lab'}/></label>}
      <label>Request path<input className="input" name="path" required defaultValue={selected ? '/' : ingresses[0]?.rules?.[0]?.http?.paths?.[0]?.path ?? '/'} pattern="/.*"/></label>
      <button className="btn primary">Send GET</button><button type="button" className="btn" onClick={() => edit()}>Close</button>
      {result && <div role="status" className="aks-result">
        <div>{result.route}</div>
        {result.error && <Callout kind="warn">{result.error}</Callout>}
        {result.response && <><b>HTTP {result.response.status}</b><CodeBlock wrap maxHeight={180} code={result.response.body.slice(0,4000)}/></>}
      </div>}
    </form>}
    <code className="muted">kubectl get {routes ? 'ingress' : 'services,endpoints'} -n {ns}</code>
  </>;
}
