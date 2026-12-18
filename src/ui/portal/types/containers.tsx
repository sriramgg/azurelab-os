// Blades de contenedores: Container Registry, Kubernetes Service (AKS) e instancias de contenedor.
import { useState } from 'react';
import type { Resource } from '../../../engine/types';
import { useCloud, resourceHref, rgHref } from '../../hooks';
import { Callout, CliBox, CodeBlock, CommandBar, CopyButton, DataTable, Checkbox, StatusPill, confirmDialog, useAsync } from '../../components/common';
import { portalAction } from '../../portalCli';
import { kubeOf, clusterRunning } from '../../../engine/services/kube';
import { Workloads, Services } from './Kubernetes';
import { VM_SIZES, K8S_VERSIONS } from '../../../engine/catalog';
import { formatBytes, relTime } from '../../../engine/util';
import { terminal, openUrl } from '../../terminal/controller';
import type { TypeBlade } from './shared';
import { MetricsSection, Props, gn } from './shared';

// ---------------------------------------------------------------- ACR

function Repositories({ r }: { r: Resource }) {
  useCloud();
  const repos = Object.entries<any>(r.data?.repos ?? {});
  const [open, setOpen] = useState<string | null>(null);
  const cur = open ? r.data?.repos?.[open] : null;
  if (cur && open) {
    const tags = Object.entries<any>(cur.tags ?? {});
    return (
      <>
        <div className="row" style={{ marginBottom: 10 }}>
          <a onClick={() => setOpen(null)}>← Repositories</a>
          <span className="muted">/ {open}</span>
        </div>
        <DataTable
          rows={tags}
          rowKey={([t]) => t}
          columns={[
            { key: 't', title: 'Tag', render: ([t]) => <b>{t}</b> },
            { key: 'd', title: 'Digest', render: ([, v]) => <span className="mono small">{String(v.digest).slice(0, 19)}…</span> },
            { key: 's', title: 'Size', render: ([, v]) => formatBytes((v.size ?? 0) * 1048576) },
            { key: 'c', title: 'Created', render: ([, v]) => relTime(v.created) },
            { key: 'p', title: 'Pull command', render: ([t]) => <span className="row" style={{ gap: 6 }}><span className="mono small">docker pull {r.properties.loginServer}/{open}:{t}</span><CopyButton text={`docker pull ${r.properties.loginServer}/${open}:${t}`} /></span> },
            {
              key: 'x',
              title: '',
              render: ([t]) => (
                <button
                  className="btn small"
                  onClick={async () => {
                    if (await confirmDialog({ title: 'Remove Tag', message: `Delete ${open}:${t}?`, confirmText: 'Delete', danger: true })) await portalAction('Delete Image', ['acr', 'repository', 'delete', '-n', r.name, '--image', `${open}:${t}`, '--yes'], { subscription: r.subscriptionId, success: 'Deleted Image' });
                  }}
                >
                  Delete
                </button>
              ),
            },
          ]}
        />
      </>
    );
  }
  return (
    <>
      <p className="muted">Upload images with <code>az acr build</code> (compiled in the cloud, without local Docker) or with <code>docker push</code> after <code>az acr login</code>.</p>
      <DataTable
        rows={repos}
        rowKey={([n]) => n}
        columns={[
          { key: 'n', title: 'Repository', render: ([n]) => <a onClick={() => setOpen(n)}>{n}</a> },
          { key: 't', title: 'Tags', render: ([, v]) => Object.keys(v.tags ?? {}).join(', ') },
          { key: 'u', title: 'Last update', render: ([, v]) => relTime(v.lastUpdate ?? v.created) },
        ]}
        empty="The registry is empty."
      />
      <div style={{ marginTop: 14 }}>
        <CliBox cmd={`cd ~/samples/app-node && az acr build -r ${r.name} -t app-node:v1 .`} onRun={() => terminal.typeCommand(`cd ~/samples/app-node && az acr build -r ${r.name} -t app-node:v1 .`)} />
      </div>
    </>
  );
}

function AcrKeys({ r }: { r: Resource }) {
  useCloud();
  const admin = !!r.properties.adminUserEnabled;
  const [show, setShow] = useState(false);
  const pw: { name: string; value: string }[] = r.data?.passwords ?? [];
  return (
    <>
      <Callout kind="warn">The admin account has full registry access. Practise using Microsoft Entra identities and the AcrPull or AcrPush role. To attach a registry to AKS, use <code>az aks update --attach-acr</code>.</Callout>
      <Props
        rows={[
          ['Login Server', <span className="row" style={{ gap: 6 }}><span className="mono">{r.properties.loginServer}</span><CopyButton text={r.properties.loginServer} /></span>],
          ['Administrator username', <Checkbox checked={admin} onChange={(v) => portalAction('Administrator username', ['acr', 'update', '-n', r.name, '--admin-enabled', String(v)], { subscription: r.subscriptionId, success: v ? 'Admin user enabled' : 'Admin user disabled' })} label={admin ? 'Enabled' : 'Disabled'} />],
          ...(admin ? ([['Username', <span className="mono">{r.name}</span>]] as [string, any][]) : []),
          ...(admin ? pw.map((p) => [p.name, <span className="row" style={{ gap: 6 }}><span className="mono">{show ? p.value : '••••••••••••'}</span><CopyButton text={p.value} /></span>] as [string, any]) : []),
        ]}
      />
      {admin ? (
        <button className="btn small" style={{ marginTop: 8 }} onClick={() => setShow(!show)}>
          {show ? 'Hide' : 'Show'} passwords
        </button>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- AKS

function NodePools({ r }: { r: Resource }) {
  useCloud();
  const pools: any[] = r.properties.agentPoolProfiles ?? [];
  const k = kubeOf(r);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const { busy, run } = useAsync();
  return (
    <>
      <div className="row">
        <button className="btn primary" disabled={busy || !clusterRunning(r)} onClick={() => setAdding(!adding)}>{adding ? 'Cancel' : '+ Add node pool'}</button>
        <span className="muted">User pools can scale to zero. Keep at least one system node.</span>
      </div>
      {adding && <form className="aks-form" onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        run(async () => {
          const result = await portalAction('Add node pool', ['aks', 'nodepool', 'add', '-g', r.resourceGroup,
            '--cluster-name', r.name, '-n', String(data.get('pool')), '--node-count', String(data.get('count')),
            '--node-vm-size', String(data.get('size')), '--mode', 'User'], { subscription: r.subscriptionId });
          if (result) setAdding(false);
        });
      }}>
        <label>User pool name<input className="input" name="pool" required pattern="[a-z][a-z0-9]{0,11}" placeholder="apps" /></label>
        <label>Node size<select className="select" name="size" defaultValue="Standard_B2s">
          {VM_SIZES.filter((s) => s.vCPUs >= 2).map((s) => <option key={s.name}>{s.name}</option>)}
        </select></label>
        <label>Initial nodes<input className="input" name="count" type="number" min="0" max="1000" required defaultValue="1" /></label>
        <div style={{flexBasis:"100%"}}><button className="btn primary" disabled={busy}>Create pool</button></div>
      </form>}
      <DataTable
        rows={pools}
        rowKey={(p) => p.name}
        columns={[
          { key: 'n', title: 'Node pool', render: (p) => <b>{p.name}</b> },
          { key: 'm', title: 'Mode', render: (p) => p.mode ?? 'System' },
          { key: 's', title: 'Node size', render: (p) => p.vmSize },
          { key: 'v', title: 'Version', render: (p) => p.orchestratorVersion ?? r.properties.kubernetesVersion },
          { key: 'c', title: 'Nodes', render: (p) => <input className="input" style={{ width: 70 }} aria-label={'Nodes in ' + p.name} type="number" min={p.mode === 'System' ? 1 : 0} max={1000} value={counts[p.name] ?? p.count} onChange={(e) => setCounts({ ...counts, [p.name]: e.target.value })} /> },
          { key: 'x', title: '', render: (p) => <button className="btn small" disabled={busy || !clusterRunning(r) || !counts[p.name] || String(p.count) === counts[p.name]} onClick={() => run(() => portalAction('Scale node pool', ['aks', 'nodepool', 'scale', '-g', r.resourceGroup, '--cluster-name', r.name, '-n', p.name, '--node-count', counts[p.name]], { subscription: r.subscriptionId, success: `Pool ${p.name} scaled to ${counts[p.name]} nodes` }))}>Scale</button> },
        ]}
      />
      <h3 className="section-title">Nodes</h3>
      <DataTable rows={k.nodes} rowKey={(n) => n.name} columns={[{ key: 'n', title: 'Name', render: (n) => <span className="mono small">{n.name}</span> }, { key: 's', title: 'Status', render: (n) => <span className={`pill ${n.status === 'Ready' ? 'ok' : 'bad'}`}>{n.status}</span> }, { key: 'v', title: 'Version', render: (n) => n.version }, { key: 'ip', title: 'Internal IP', render: (n) => <span className="mono small">{n.internalIP}</span> }]} empty="There are no nodes (cluster stopped?)." />
    </>
  );
}

function ClusterConfig({ r }: { r: Resource }) {
  const workspaces=useCloud().resources.filter(x=>x.type.toLowerCase()==='microsoft.operationalinsights/workspaces' && x.subscriptionId===r.subscriptionId);
  const agent=r.properties.addonProfiles?.omsagent;
  const linked=workspaces.find(x=>agent?.enabled && x.id===agent.config?.logAnalyticsWorkspaceResourceID);
  const [workspace,select]=useState('');
  const id=workspaces.find(x=>x.id===workspace)?.id ?? linked?.id ?? workspaces[0]?.id;
  const cur = r.properties.kubernetesVersion;
  const newer = K8S_VERSIONS.filter((v) => v.localeCompare(cur, undefined, { numeric: true }) > 0);
  return (
    <>
      <h3>Container monitoring</h3>
      <p>Connect Log Analytics to inspect pod warnings, restarts and container logs in the lab.</p>
      <div className="btn-row">
        <select className="input" aria-label="Monitoring workspace" value={id ?? ''} onChange={e=>select(e.target.value)}>
          {!workspaces.length && <option value="">Create a Log Analytics workspace first</option>}
          {workspaces.map(w=><option key={w.id} value={w.id}>{w.name} ({w.resourceGroup})</option>)}
        </select>
        {id && id!==linked?.id && <button className="btn primary" onClick={()=>portalAction('Enable monitoring',
          ['aks','enable-addons',...gn(r),'--addons','monitoring','--workspace-resource-id',id],{subscription:r.subscriptionId})}>Enable monitoring</button>}
        {agent?.enabled && <button className="btn" onClick={()=>portalAction('Disable monitoring',
          ['aks','disable-addons',...gn(r),'--addons','monitoring'],{subscription:r.subscriptionId})}>Disable monitoring</button>}
        {linked && <a href={resourceHref(linked.id,'logs')}>Open container logs</a>}
      </div>
      <h3>Cluster upgrades</h3>
      <Props rows={[['Kubernetes version', cur], ['Updates available', newer.join(', ') || 'None']]} />
      <div className="btn-row" style={{ marginTop: 12 }}>
        {newer.slice(0, 1).map((v) => (
          <button
            key={v}
            className="btn primary"
            onClick={async () => {
              if (await confirmDialog({ title: `Update to ${v}`, message: 'The lab updates the cluster and node pool versions. Upgrade one minor version at a time.', confirmText: 'Upgrade' }))
                await portalAction('Update Kubernetes', ['aks', 'upgrade', ...gn(r), '-k', v, '--yes'], { subscription: r.subscriptionId, success: `Cluster updated to ${v}` });
            }}
          >
            Update to {v}
          </button>
        ))}
      </div>
    </>
  );
}

function AksConnect({ r }: { r: Resource }) {
  const cmds = [`az aks get-credentials -g ${r.resourceGroup} -n ${r.name}`, 'kubectl get nodes', 'kubectl get deployments --all-namespaces=true'];
  return (
    <>
      <p>Connect to the cluster from Cloud Shell: download the credentials (kubeconfig) and use kubectl.</p>
      {cmds.map((c) => (
        <div key={c} style={{ marginBottom: 8 }}>
          <CliBox cmd={c} onRun={() => terminal.runCommand(c)} />
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- ACI

function AciContainers({ r }: { r: Resource }) {
  useCloud();
  const cs: any[] = r.properties.containers ?? [];
  const logs: string[] = r.data?.logs ?? [];
  return (
    <>
      <DataTable
        rows={cs}
        rowKey={(c) => c.name}
        columns={[
          { key: 'n', title: 'Name', render: (c) => <b>{c.name}</b> },
          { key: 'i', title: 'Image', render: (c) => <span className="mono small">{c.properties.image}</span> },
          { key: 's', title: 'Status', render: (c) => <StatusPill status={c.properties.instanceView?.currentState?.state ?? r.properties.instanceView?.state ?? '—'} /> },
          { key: 'r', title: 'Resources', render: (c) => `${c.properties.resources?.requests?.cpu ?? 1} CPU · ${c.properties.resources?.requests?.memoryInGB ?? 1.5} GB` },
        ]}
      />
      <h3 className="section-title">Logs</h3>
      <CodeBlock code={logs.join('\n') || '(no records)'} maxHeight={320} />
    </>
  );
}

export const CONTAINER_BLADES: Record<string, TypeBlade> = {
  'microsoft.containerregistry/registries': {
    Overview: ({ r }) => (
      <Props
        rows={[
          ['Login Server', <span className="mono">{r.properties.loginServer}</span>],
          ['SKU', r.sku?.name],
          ['Repositories', String(Object.keys(r.data?.repos ?? {}).length)],
          ['Administrator username', r.properties.adminUserEnabled ? 'Enabled' : 'Disabled'],
        ]}
      />
    ),
    sections: [
      { id: 'repos', label: 'Repositories', icon: 'folder', group: 'Services', Comp: Repositories },
      { id: 'keys', label: 'Access keys', icon: 'key', group: 'Configuration', Comp: AcrKeys },
    ],
    cli: (r) => [
      { label: 'Compile and upload an image without local Docker', cmd: `az acr build -r ${r.name} -t app-node:v1 .` },
      { label: 'List Repositories', cmd: `az acr repository list -n ${r.name} -o table` },
    ],
  },
  'microsoft.containerservice/managedclusters': {
    commands: (r) => {
      const running = clusterRunning(r);
      return [
        { label: 'Connect', icon: 'terminal', onClick: () => (location.hash = resourceHref(r.id, 'connect')) },
        { label: running ? 'Stop' : 'Start', icon: running ? 'stop' : 'play', onClick: () => portalAction(running ? 'Stop cluster' : 'Start cluster', ['aks', running ? 'stop' : 'start', ...gn(r)], { subscription: r.subscriptionId, success: running ? 'Cluster stopped (no nodes charged)' : 'Started cluster' }) },
      ];
    },
    Overview: ({ r }) => (
      <Props
        rows={[
          ['Power state', clusterRunning(r) ? <span className="pill ok">Running</span> : <span className="pill bad">Stopped</span>],
          ['Kubernetes version', r.properties.kubernetesVersion],
          ['API Server', <span className="mono small">{r.properties.fqdn}</span>],
          ['Nodes', String((r.properties.agentPoolProfiles ?? []).reduce((a: number, p: any) => a + (p.count ?? 0), 0))],
          ['Node Resource Group', <a href={rgHref(r.subscriptionId, r.properties.nodeResourceGroup)}>{r.properties.nodeResourceGroup}</a>],
          ['Network', r.properties.networkProfile?.networkPlugin ?? 'azure'],
        ]}
      />
    ),
    sections: [
      { id: 'connect', label: 'Connect', icon: 'terminal', group: 'Kubernetes resources', Comp: AksConnect },
      { id: 'workloads', label: 'Workloads', icon: 'overview', group: 'Kubernetes resources', Comp: Workloads },
      { id: 'services', label: 'Services and ingresses', icon: 'network', group: 'Kubernetes resources', Comp: Services },
      { id: 'nodepools', label: 'Node pools', icon: 'vmss', group: 'Configuration', Comp: NodePools },
      { id: 'config', label: 'Cluster configuration', icon: 'settings2', group: 'Configuration', Comp: ClusterConfig },
      { id: 'metrics', label: 'Metrics', icon: 'chart', group: 'Monitoring', Comp: MetricsSection },
    ],
    cli: (r) => [
      { label: 'Get credentials for kubectl', cmd: `az aks get-credentials -g ${r.resourceGroup} -n ${r.name}` },
      { label: 'Allow the cluster to download images from your ACR', cmd: `az aks update -g ${r.resourceGroup} -n ${r.name} --attach-acr <registry-name>` },
    ],
  },
  'microsoft.containerinstance/containergroups': {
    Overview: ({ r }) => (
      <Props
        rows={[
          ['Status', <StatusPill status={r.properties.instanceView?.state ?? r.properties.provisioningState} />],
          ['IP address', r.properties.ipAddress?.ip ? <a onClick={() => openUrl(`http://${r.properties.ipAddress.fqdn ?? r.properties.ipAddress.ip}:${r.properties.ipAddress.ports?.[0]?.port ?? 80}`)}>{r.properties.ipAddress.ip}</a> : '—'],
          ['FQDN', r.properties.ipAddress?.fqdn ?? '—'],
          ['Operating system type', r.properties.osType],
          ['Containers', String((r.properties.containers ?? []).length)],
        ]}
      />
    ),
    sections: [{ id: 'containers', label: 'Containers', icon: 'aci', group: 'Configuration', Comp: AciContainers }],
    cli: (r) => [{ label: 'View logs', cmd: `az container logs ${gn(r).join(' ')}` }],
  },
};
