import { labLabel } from '../../engine/labLabel';
// Blade de un recurso, de un grupo de recursos o de una suscripción.
import { useState } from 'react';
import type { Resource, ResourceGroup, Subscription } from '../../engine/types';
import { useCloud, navigate, resourceHref, rgHref, useTick } from '../hooks';
import { BladeLayout, Essentials, ActivitySection, IamSection, TagsSection, LocksSection, JsonSection, CliHints, type MenuItem } from './blade';
import { typeBlade } from './types';
import { CommandBar, DataTable, JsonView, Callout, Empty, TagsView, confirmDialog, StatusPill, CodeBlock } from '../components/common';
import { ServiceIcon } from '../components/Icons';
import { portalAction } from '../portalCli';
import { openPane, toast } from '../uiStore';
import { getState, changed } from '../../engine/store';
import { getProvider, providerLabel } from '../../engine/registry';
import { findResource, monthlyCost, resourceToArm, touchRecent, rgToJson } from '../../engine/arm';
import { exportTemplate } from '../../engine/services/deployments';
import { formatDate, formatMoney, relTime } from '../../engine/util';
import { CREATE_FOR_TYPE } from './services';
import { vmPowerLabel } from './types/compute';
import { useEffect } from 'react';

const PROVISIONING_LABELS: Record<string, string> = { Succeeded: 'Succeeded', Creating: 'Creating', Updating: 'Updating', Deleting: 'Deleting', Failed: 'Error', Accepted: 'Accepted', Canceled: 'Canceled' };

export function provisioningLabel(state?: string) {
  return PROVISIONING_LABELS[state ?? 'Succeeded'] ?? state ?? 'Succeeded';
}

function provisioningCallout(state?: string) {
  if (!state || state === 'Succeeded') return null;
  if (state === 'Failed') return <Callout kind="bad" title="Provisioning error">The resource is in Failed status. Check the activity log.</Callout>;
  return (
    <Callout kind="warn" title={state === 'Deleting' ? 'Deleting…' : 'Deployment in progress…'}>
      Provisioning status: {state}. The page will be updated automatically.
    </Callout>
  );
}

// ---------------------------------------------------------------- recurso

function ResourceView({ r, section }: { r: Resource; section: string }) {
  const s = useCloud();
  useTick(3000);
  const prov = getProvider(r.type);
  const tb = typeBlade(r.type);
  useEffect(() => touchRecent(r.id), [r.id]);
  const sub = s.subscriptions.find((x) => x.id === r.subscriptionId);
  const menu: MenuItem[] = [
    { id: 'overview', label: 'Overview', icon: 'overview' },
    { id: 'activity', label: 'Activity log', icon: 'activity' },
    { id: 'iam', label: 'Access control (IAM)', icon: 'people' },
    { id: 'tags', label: 'Tags', icon: 'tag' },
    ...(tb.sections ?? []).map((x) => ({ id: x.id, label: x.label, icon: x.icon, group: x.group })),
    { id: 'locks', label: 'Locks', icon: 'lock', group: 'Configuration' },
    { id: 'export', label: 'Export template', icon: 'braces', group: 'Automation' },
    { id: 'json', label: 'JSON view', icon: 'json', group: 'Automation' },
  ];
  const del = async () => {
    const ok = await confirmDialog({
      title: `Delete ${prov?.label?.toLowerCase() ?? 'resource'}`,
      message: (
        <>
          Are you sure you want to delete <b>{r.name}</b>? This action cannot be undone.
          {r.type.toLowerCase() === 'microsoft.compute/virtualmachines' ? <p className="muted small">The OS disk will be removed with the VM. The network interface and the public IP remain in the resource group.</p> : null}
        </>
      ),
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    navigate(rgHref(r.subscriptionId, r.resourceGroup).slice(1));
    await portalAction(`Delete ${r.name}`, ['resource', 'delete', '--ids', r.id], { subscription: r.subscriptionId, success: `Removed ${r.name}` });
  };
  const sec = tb.sections?.find((x) => x.id === section);
  let extra = section === 'overview' || !menu.some((m) => m.id === section) ? prov?.essentials?.(r, s) ?? [] : [];
  // Si el proveedor ya da un "Estado" más descriptivo, se usa en la columna izquierda y no se repite.
  const provStatus = extra.find(([k, v]) => k === 'Status' && typeof v === 'string')?.[1] as string | undefined;
  extra = extra.filter(([k]) => k !== 'Status');
  const statusText = vmPowerLabel(r) ?? provStatus ?? prov?.status?.(r) ?? provisioningLabel(r.properties.provisioningState);
  let body;
  if (section === 'overview' || !menu.some((m) => m.id === section)) {
    body = (
      <>
        <CommandBar items={[...(tb.commands?.(r) ?? []), { sep: true, label: '' }, { label: 'Delete', icon: 'delete', onClick: del }, { label: 'Refresh', icon: 'refresh', onClick: () => navigate(resourceHref(r.id).slice(1)) }]} />
        {provisioningCallout(r.properties.provisioningState)}
        <Essentials
          left={[
            ['Resource group', { text: r.resourceGroup, link: `#/resource/${encodeURIComponent(`/subscriptions/${r.subscriptionId}/resourceGroups/${r.resourceGroup}`)}` }],
            ['Status', <StatusPill status={statusText} />],
            ['Location', r.location],
            ['Subscription', { text: labLabel(sub?.displayName) ?? r.subscriptionId, link: `#/resource/${encodeURIComponent(`/subscriptions/${r.subscriptionId}`)}` }],
            ['Subscription ID', r.subscriptionId],
            ['Tags', <TagsView tags={r.tags} />],
          ]}
          right={extra}
          onJson={() => openPane({ title: 'Resource JSON view', width: 760, render: () => <div className="pane-body"><JsonView value={resourceToArm(r)} maxHeight={900} /></div> })}
        />
        {tb.Overview ? <tb.Overview r={r} /> : null}
        <CliHints cmds={[...(tb.cli?.(r) ?? []), { label: 'View the full resource as JSON', cmd: `az resource show --ids ${r.id}` }]} />
      </>
    );
  } else if (sec) body = <sec.Comp r={r} />;
  else if (section === 'activity') body = <ActivitySection scope={r.id} />;
  else if (section === 'iam') body = <IamSection scope={r.id} subscriptionId={r.subscriptionId} />;
  else if (section === 'tags') body = <TagsSection kind="resource" id={r.id} name={r.name} tags={r.tags} subscriptionId={r.subscriptionId} />;
  else if (section === 'locks') body = <LocksSection scope={r.id} subscriptionId={r.subscriptionId} />;
  else if (section === 'export') body = <ExportTemplate resources={[r]} />;
  else body = <JsonSection obj={resourceToArm(r)} />;
  return (
    <BladeLayout
      crumbs={[{ label: 'Home', href: '#/' }, { label: r.resourceGroup, href: rgHref(r.subscriptionId, r.resourceGroup) }, { label: r.name }]}
      icon={prov?.icon ?? 'all'}
      title={r.name}
      subtitle={providerLabel(r.type)}
      menu={menu}
      active={section}
      hrefFor={(id) => resourceHref(r.id, id === 'overview' ? undefined : id)}
    >
      {body}
    </BladeLayout>
  );
}

function ExportTemplate({ resources }: { resources: Resource[] }) {
  const tpl = exportTemplate(resources);
  const text = JSON.stringify(tpl, null, 2);
  return (
    <>
      <Callout>This ARM template represents the current resources. Save it, adjust the parameters and deploy it with <code>az deployment group create</code>.</Callout>
      <div className="btn-row" style={{ marginBottom: 10 }}>
        <button
          className="btn"
          onClick={() => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
            a.download = 'template.json';
            a.click();
          }}
        >
          Download
        </button>
      </div>
      <JsonView value={tpl} maxHeight={640} />
    </>
  );
}

// ---------------------------------------------------------------- grupo de recursos

function RgOverview({ rg }: { rg: ResourceGroup }) {
  const s = useCloud();
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const list = s.resources.filter((r) => r.subscriptionId === rg.subscriptionId && r.resourceGroup.toLowerCase() === rg.name.toLowerCase() && !getProvider(r.type)?.hidden && r.name.toLowerCase().includes(q.toLowerCase()));
  const deps = s.deployments.filter((d) => d.subscriptionId === rg.subscriptionId && d.resourceGroup.toLowerCase() === rg.name.toLowerCase());
  const sub = s.subscriptions.find((x) => x.id === rg.subscriptionId);
  const delRg = async () => {
    const ok = await confirmDialog({
      title: 'Delete resource group',
      message: (
        <>
          <Callout kind="bad">Delete <b>{rg.name}</b> and <b>all</b> its resources ({list.length})? This action cannot be undone.</Callout>
        </>
      ),
      confirmText: 'Delete',
      danger: true,
      requireText: rg.name,
    });
    if (!ok) return;
    navigate('/groups');
    await portalAction(`Delete resource group ${rg.name}`, ['group', 'delete', '-n', rg.name, '--yes'], { subscription: rg.subscriptionId, success: `Resource group deleted ${rg.name}` });
  };
  const delSel = async () => {
    if (!(await confirmDialog({ title: 'Delete resources', message: `Delete ${sel.length} resource(s)?`, confirmText: 'Delete', danger: true }))) return;
    await portalAction('Delete resources', ['resource', 'delete', '--ids', ...sel], { subscription: rg.subscriptionId, success: `${sel.length} resource(s) deleted` });
    setSel([]);
  };
  return (
    <>
      <CommandBar
        items={[
          { label: 'Create', icon: 'add', onClick: () => navigate(`/services?rg=${encodeURIComponent(rg.name)}&sub=${encodeURIComponent(rg.subscriptionId)}`) },
          { label: 'Delete resource group', icon: 'delete', onClick: delRg },
          { label: 'Delete', icon: 'delete', disabled: !sel.length, onClick: delSel },
          { label: 'Export template', icon: 'braces', onClick: () => navigate(rgHref(rg.subscriptionId, rg.name, 'export').slice(1)) },
        ]}
      />
      {rg.provisioningState === 'Deleting' ? <Callout kind="warn">Deleting the resource group…</Callout> : null}
      <Essentials
        left={[
          ['Subscription', { text: labLabel(sub?.displayName) ?? rg.subscriptionId, link: `#/resource/${encodeURIComponent(`/subscriptions/${rg.subscriptionId}`)}` }],
          ['Subscription ID', rg.subscriptionId],
          ['Tags', <TagsView tags={rg.tags} />],
        ]}
        right={[
          ['Deployments', <a href={rgHref(rg.subscriptionId, rg.name, 'deployments')}>{deps.length ? `${deps.filter((d) => d.provisioningState === 'Succeeded').length} succeeded` : 'No deployments'}</a>],
          ['Location', rg.location],
          ['Managed by', rg.managedBy ? <a href={resourceHref(rg.managedBy)}>{rg.managedBy.split('/').pop()}</a> : '—'],
        ]}
        onJson={() => openPane({ title: 'JSON view', render: () => <div className="pane-body"><JsonView value={rgToJson(rg)} /></div> })}
      />
      {rg.managedBy ? <Callout kind="warn">This group is managed by another resource (e.g. a AKS cluster). Do not directly modify your resources.</Callout> : null}
      <div className="list-toolbar">
        <input className="input" placeholder="Filter by name..." value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted">
          {list.length} records. Estimated cost {formatMoney(list.reduce((a, r) => a + monthlyCost(r, s), 0))}/month
        </span>
      </div>
      <DataTable
        rows={list}
        rowKey={(r) => r.id}
        selectable
        selected={sel}
        onSelect={setSel}
        columns={[
          {
            key: 'n',
            title: 'Name',
            sort: (r) => r.name,
            render: (r) => (
              <a href={resourceHref(r.id)} className="row" style={{ gap: 8 }}>
                <ServiceIcon name={getProvider(r.type)?.icon ?? 'all'} />
                {r.name}
              </a>
            ),
          },
          { key: 't', title: 'Type', render: (r) => providerLabel(r.type), sort: (r) => providerLabel(r.type) },
          { key: 'l', title: 'Location', render: (r) => r.location, sort: (r) => r.location },
          { key: 's', title: 'Status', render: (r) => (r.properties.provisioningState && r.properties.provisioningState !== 'Succeeded' ? <span className="pill warn">{r.properties.provisioningState}</span> : vmPowerLabel(r) ?? '') },
        ]}
        empty={
          <Empty title="No resources to show">
            Create resources in this group from the portal or with Azure CLI, for example: <code>az storage account create -g {rg.name} ...</code>
          </Empty>
        }
      />
      <CliHints
        cmds={[
          { label: 'List group resources', cmd: `az resource list -g ${rg.name} -o table` },
          { label: 'Delete this group and all its resources', cmd: `az group delete -n ${rg.name} --yes --no-wait` },
        ]}
      />
    </>
  );
}

function Deployments({ rg }: { rg: ResourceGroup }) {
  const s = useCloud();
  const [sel, setSel] = useState<string | null>(null);
  const deps = s.deployments.filter((d) => d.subscriptionId === rg.subscriptionId && d.resourceGroup.toLowerCase() === rg.name.toLowerCase()).slice().reverse();
  const cur = deps.find((d) => d.id === sel);
  return (
    <>
      <p className="muted">Deployments from the portal, ARM templates, Bicep and pipelines appear in this resource group.</p>
      <DataTable
        rows={deps}
        rowKey={(d) => d.id}
        onRowClick={(d) => setSel(d.id === sel ? null : d.id)}
        columns={[
          { key: 'n', title: 'Deployment name', render: (d) => <b>{d.name}</b> },
          { key: 's', title: 'Status', render: (d) => <StatusPill status={d.provisioningState} /> },
          { key: 'o', title: 'Source', render: (d) => d.source },
          { key: 't', title: 'Last modified', render: (d) => relTime(d.timestamp) },
          { key: 'du', title: 'Duration', render: (d) => d.duration ?? '—' },
          { key: 'r', title: 'Resources', render: (d) => d.outputResources.length },
        ]}
        empty="No deployments."
      />
      {cur ? (
        <div className="card" style={{ marginTop: 14 }}>
          <h3>{cur.name}</h3>
          {cur.error ? <Callout kind="bad" title={cur.error.code}>{cur.error.message}</Callout> : null}
          <div className="grid2">
            <div>
              <h4>Resources</h4>
              {cur.outputResources.map((o) => (
                <div key={o.id} className="small">
                  {findResource(o.id) ? <a href={resourceHref(o.id)}>{o.id.split('/').pop()}</a> : o.id.split('/').pop()}
                </div>
              ))}
            </div>
            <div>
              <h4>Outputs</h4>
              {Object.keys(cur.outputs ?? {}).length ? <JsonView value={cur.outputs} /> : <span className="muted">No outputs</span>}
            </div>
          </div>
          {cur.template ? (
            <>
              <h4 style={{ marginTop: 12 }}>Template</h4>
              <CodeBlock code={JSON.stringify(cur.template, null, 2)} maxHeight={320} />
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function RgCost({ rg }: { rg: ResourceGroup }) {
  const s = useCloud();
  const list = s.resources.filter((r) => r.subscriptionId === rg.subscriptionId && r.resourceGroup.toLowerCase() === rg.name.toLowerCase());
  const rows = list.map((r) => ({ r, month: monthlyCost(r, s), acc: s.costs[r.id]?.amount ?? 0 })).sort((a, b) => b.month - a.month);
  return (
    <>
      <Callout>In the simulator, 1 real minute equals 1 billing hour. Stop or remove what you don't use: this is how you learn to control spending.</Callout>
      <DataTable
        rows={rows}
        rowKey={(x) => x.r.id}
        columns={[
          { key: 'n', title: 'Resource', render: (x) => <a href={resourceHref(x.r.id)}>{x.r.name}</a> },
          { key: 't', title: 'Type', render: (x) => providerLabel(x.r.type) },
          { key: 'a', title: 'Cumulative cost', render: (x) => formatMoney(x.acc) },
          { key: 'm', title: 'Monthly forecast', render: (x) => formatMoney(x.month) },
        ]}
      />
    </>
  );
}

function RgView({ rg, section }: { rg: ResourceGroup; section: string }) {
  const s = useCloud();
  const menu: MenuItem[] = [
    { id: 'overview', label: 'Overview', icon: 'overview' },
    { id: 'activity', label: 'Activity log', icon: 'activity' },
    { id: 'iam', label: 'Access control (IAM)', icon: 'people' },
    { id: 'tags', label: 'Tags', icon: 'tag' },
    { id: 'deployments', label: 'Deployments', icon: 'rocket', group: 'Configuration' },
    { id: 'locks', label: 'Locks', icon: 'lock', group: 'Configuration' },
    { id: 'cost', label: 'Cost analysis', icon: 'chart', group: 'Cost Management' },
    { id: 'export', label: 'Export template', icon: 'braces', group: 'Automation' },
  ];
  let body;
  if (section === 'activity') body = <ActivitySection scope={rg.id} />;
  else if (section === 'iam') body = <IamSection scope={rg.id} subscriptionId={rg.subscriptionId} />;
  else if (section === 'tags') body = <TagsSection kind="rg" id={rg.id} name={rg.name} tags={rg.tags} subscriptionId={rg.subscriptionId} />;
  else if (section === 'deployments') body = <Deployments rg={rg} />;
  else if (section === 'locks') body = <LocksSection scope={rg.id} subscriptionId={rg.subscriptionId} />;
  else if (section === 'cost') body = <RgCost rg={rg} />;
  else if (section === 'export') body = <ExportTemplate resources={s.resources.filter((r) => r.subscriptionId === rg.subscriptionId && r.resourceGroup.toLowerCase() === rg.name.toLowerCase())} />;
  else body = <RgOverview rg={rg} />;
  return (
    <BladeLayout crumbs={[{ label: 'Home', href: '#/' }, { label: 'Resource groups', href: '#/groups' }, { label: rg.name }]} icon="rg" title={rg.name} subtitle="Resource group" menu={menu} active={section} hrefFor={(id) => rgHref(rg.subscriptionId, rg.name, id === 'overview' ? undefined : id)}>
      {body}
    </BladeLayout>
  );
}

// ---------------------------------------------------------------- suscripción

function SubView({ sub, section }: { sub: Subscription; section: string }) {
  const s = useCloud();
  const scope = `/subscriptions/${sub.id}`;
  const menu: MenuItem[] = [
    { id: 'overview', label: 'Overview', icon: 'overview' },
    { id: 'activity', label: 'Activity log', icon: 'activity' },
    { id: 'iam', label: 'Access control (IAM)', icon: 'people' },
    { id: 'groups', label: 'Resource groups', icon: 'folder', group: 'Configuration' },
    { id: 'locks', label: 'Locks', icon: 'lock', group: 'Configuration' },
  ];
  const rgs = s.resourceGroups.filter((g) => g.subscriptionId === sub.id);
  let body;
  if (section === 'activity') body = <ActivitySection scope={scope} />;
  else if (section === 'iam') body = <IamSection scope={scope} subscriptionId={sub.id} />;
  else if (section === 'locks') body = <LocksSection scope={scope} subscriptionId={sub.id} />;
  else if (section === 'groups')
    body = <DataTable rows={rgs} rowKey={(g) => g.id} columns={[{ key: 'n', title: 'Name', render: (g) => <a href={rgHref(g.subscriptionId, g.name)}>{g.name}</a> }, { key: 'l', title: 'Location', render: (g) => g.location }]} empty="There are no resource groups." />;
  else
    body = (
      <>
        <CommandBar
          items={[
            {
              label: 'Set as default',
              icon: 'check',
              disabled: s.currentSubscriptionId === sub.id,
              onClick: () => {
                // Afecta al portal (filtros, asistentes); Cloud Shell mantiene la suya (az account set).
                getState().currentSubscriptionId = sub.id;
                changed();
                toast(`${labLabel(sub.displayName)} is now the default portal subscription`, 'success', 'In Cloud Shell change it with az account set --subscription "<name>".');
              },
            },
          ]}
        />
        <Essentials
          left={[
            ['Subscription ID', sub.id],
            ['Directory', `${labLabel(s.tenant.displayName)} (${s.tenant.domain})`],
            ['Status', sub.state === 'Enabled' ? 'Active' : sub.state],
          ]}
          right={[
            ['Offer', labLabel(sub.offer)],
            ['Resource groups', String(rgs.length)],
            ['Resources', String(s.resources.filter((r) => r.subscriptionId === sub.id).length)],
          ]}
        />
        <Callout>
          A subscription defines a billing and management boundary. Resource groups inherit the roles and policies assigned to their subscription.
        </Callout>
      </>
    );
  return (
    <BladeLayout crumbs={[{ label: 'Home', href: '#/' }, { label: 'Subscriptions', href: '#/subscriptions' }, { label: labLabel(sub.displayName) }]} icon="subscription" title={labLabel(sub.displayName)} subtitle="Subscription" menu={menu} active={section} hrefFor={(id) => resourceHref(scope, id === 'overview' ? undefined : id)}>
      {body}
    </BladeLayout>
  );
}

export function ResourceRoute({ id, section }: { id: string; section: string }) {
  const s = useCloud();
  const m = /^\/subscriptions\/([^/]+)(?:\/resourceGroups\/([^/]+))?\/?$/i.exec(id);
  if (m && !m[2]) {
    const sub = s.subscriptions.find((x) => x.id.toLowerCase() === m[1].toLowerCase());
    if (sub) return <SubView sub={sub} section={section} />;
  }
  if (m && m[2]) {
    const rg = s.resourceGroups.find((g) => g.subscriptionId.toLowerCase() === m[1].toLowerCase() && g.name.toLowerCase() === m[2].toLowerCase());
    if (rg) return <RgView rg={rg} section={section} />;
  }
  const r = findResource(id);
  if (r) return <ResourceView r={r} section={section} />;
  return (
    <div className="page">
      <Empty title="Resource not found">
        The resource <span className="mono">{id}</span> does not exist or has been deleted. <a href="#/resources">See all resources</a>
      </Empty>
    </div>
  );
}

export function createKindFor(type: string) {
  return CREATE_FOR_TYPE[type.toLowerCase()];
}
