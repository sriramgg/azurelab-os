import { labLabel } from '../../engine/labLabel';
// Páginas del portal: inicio, todos los servicios, listas de recursos, grupos de recursos y suscripciones.
import { useMemo, useState } from 'react';
import { useCloud, navigate, resourceHref, rgHref, useRoute } from '../hooks';
import { ServiceIcon, Icon } from '../components/Icons';
import { CommandBar, DataTable, Empty, confirmDialog, Select } from '../components/common';
import { Crumbs } from './blade';
import { SERVICES, serviceHref, CREATE_FOR_TYPE, type ServiceDef } from './services';
import { getProvider, providerLabel } from '../../engine/registry';
import { monthlyCost, findResource } from '../../engine/arm';
import { formatMoney, relTime } from '../../engine/util';
import { portalAction } from '../portalCli';
import { setUi } from '../uiStore';
import { academyProgress, currentStop } from '../academy/progress';
import { vmPowerLabel } from './types/compute';
import { forecastMonthly, totalCost } from '../../engine/services/cost';

const HOME_TILES = ['vm', 'webapp', 'storage', 'sqldb', 'aks', 'acr', 'kv', 'vnet', 'monitor', 'devops'];

export function Home() {
  const s = useCloud();
  const prog = academyProgress();
  const stop = currentStop();
  const recent = s.recent.map((id) => findResource(id)).filter((r): r is NonNullable<typeof r> => !!r).slice(0, 8);
  return (
    <div className="page">
      <h1 style={{ fontSize: 20, margin: '4px 0 16px' }}>Azure services</h1>
      <div className="tiles" style={{ marginBottom: 22 }}>
        <a className="tile" href="#/services">
          <span style={{ width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)' }}>
            <Icon name="add" size={30} />
          </span>
          Create a resource
        </a>
        {HOME_TILES.map((id) => {
          const sv = SERVICES.find((x) => x.id === id)!;
          return (
            <a key={id} className="tile" href={serviceHref(sv)}>
              <ServiceIcon name={sv.icon} size={36} />
              {sv.label}
            </a>
          );
        })}
        <a className="tile" href="#/services">
          <span style={{ width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)' }}>
            <Icon name="chevron" size={26} />
          </span>
          More services
        </a>
      </div>

      <div className="card elev" style={{ marginBottom: 22, display: 'flex', gap: 20, alignItems: 'center', background: 'linear-gradient(110deg, var(--xp-soft), var(--accent-soft))', border: 0 }}>
        <ServiceIcon name="academy" size={52} />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>{stop ? `Continue learning: ${stop.levelTitle}` : 'Academy complete!'}</div>
          <div className="muted">
            {stop ? (
              <>
                Next: <b>{stop.title}</b> · Current rank: {prog.rank.icon} {prog.rank.name} · {prog.xp} XP
              </>
            ) : (
              'Continue practicing in the portal and Cloud Shell.'
            )}
          </div>
          <div className="progress xp" style={{ marginTop: 8, maxWidth: 420 }}>
            <div style={{ width: `${prog.percent}%` }} />
          </div>
        </div>
        <button className="btn primary" onClick={() => navigate(stop?.href ?? '/academy')}>
          {stop ? 'Continue' : 'View Academy'}
        </button>
      </div>

      <div className="grid2">
        <div>
          <h2 style={{ fontSize: 16, marginBottom: 10 }}>Recent resources</h2>
          {recent.length ? (
            <DataTable
              rows={recent}
              rowKey={(r) => r.id}
              columns={[
                { key: 'n', title: 'Name', render: (r) => <a href={resourceHref(r.id)} className="row" style={{ gap: 8 }}><ServiceIcon name={getProvider(r.type)?.icon ?? 'all'} />{r.name}</a> },
                { key: 't', title: 'Type', render: (r) => providerLabel(r.type) },
              ]}
            />
          ) : (
            <div className="card muted">Open a resource to see it here. Start with a resource group or a guided lab.</div>
          )}
        </div>
        <div>
          <h2 style={{ fontSize: 16, marginBottom: 10 }}>Browse</h2>
          <div className="card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {[
              ['subscription', 'Subscriptions', '#/subscriptions'],
              ['rg', 'Resource groups', '#/groups'],
              ['all', 'All resources', '#/resources'],
              ['entra', 'Microsoft Entra ID', '#/entra'],
              ['cost', 'Cost Management', '#/cost'],
              ['policy', 'Policy', '#/policy'],
            ].map(([icon, label, href]) => (
              <a key={href} href={href} className="row" style={{ gap: 10 }}>
                <ServiceIcon name={icon} size={22} />
                {label}
              </a>
            ))}
          </div>
          <h2 style={{ fontSize: 16, margin: '18px 0 10px' }}>Tools</h2>
          <div className="card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <a onClick={() => setUi({ shellOpen: true })} className="row" style={{ gap: 10 }}>
              <ServiceIcon name="shell" size={22} />
              Cloud Shell
            </a>
            <a href="#/devops" className="row" style={{ gap: 10 }}>
              <ServiceIcon name="devops" size={22} />
              Azure DevOps
            </a>
            <a href="#/monitor" className="row" style={{ gap: 10 }}>
              <ServiceIcon name="monitor" size={22} />
              Monitor
            </a>
            <a href="#/cost" className="row" style={{ gap: 10 }}>
              <ServiceIcon name="cost" size={22} />
              Cost {formatMoney(totalCost(s))} (forecast {formatMoney(forecastMonthly(s))}/month)
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AllServices() {
  const route = useRoute();
  const [q, setQ] = useState('');
  const rg = route.query.get('rg');
  const cats = useMemo(() => {
    const m = new Map<string, ServiceDef[]>();
    for (const sv of SERVICES.filter((x) => (x.label + ' ' + (x.keywords ?? '') + ' ' + (x.description ?? '')).toLowerCase().includes(q.toLowerCase()))) {
      if (!m.has(sv.category)) m.set(sv.category, []);
      m.get(sv.category)!.push(sv);
    }
    return [...m.entries()];
  }, [q]);
  return (
    <div className="page">
      <Crumbs items={[{ label: 'Home', href: '#/' }, { label: 'All services' }]} />
      <div className="page-head">
        <h1>All services</h1>
      </div>
      <input className="input" style={{ maxWidth: 420, marginBottom: 18 }} placeholder="Filter services" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      {cats.map(([cat, list]) => (
        <div key={cat} style={{ marginBottom: 20 }}>
          <h3 style={{ fontSize: 14, marginBottom: 8 }}>{cat}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
            {list.map((sv) => (
              <div key={sv.id} className="card" style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <ServiceIcon name={sv.icon} size={32} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <a href={serviceHref(sv)} style={{ fontWeight: 600 }}>
                    {sv.label}
                  </a>
                  <div className="muted small">{sv.description}</div>
                  {sv.create ? (
                    <a className="small" href={`#/create/${sv.create}${rg ? `?rg=${encodeURIComponent(rg)}&sub=${encodeURIComponent(route.query.get('sub') ?? '')}` : ''}`}>
                      + Create
                    </a>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ResourceList({ title, type, icon }: { title: string; type?: string; icon: string }) {
  const s = useCloud();
  const [q, setQ] = useState('');
  const [sub, setSub] = useState('all');
  const [sel, setSel] = useState<string[]>([]);
  const list = s.resources.filter((r) => !getProvider(r.type)?.hidden && (!type || r.type.toLowerCase() === type.toLowerCase()) && (sub === 'all' || r.subscriptionId === sub) && (r.name + r.resourceGroup).toLowerCase().includes(q.toLowerCase()));
  const create = type ? CREATE_FOR_TYPE[type.toLowerCase()] : undefined;
  const del = async () => {
    if (!(await confirmDialog({ title: 'Delete resources', message: `Delete ${sel.length} resource(s)? This action cannot be undone.`, confirmText: 'Delete', danger: true }))) return;
    for (const id of sel) {
      const r = findResource(id);
      if (r) await portalAction(`Delete ${r.name}`, ['resource', 'delete', '--ids', id], { subscription: r.subscriptionId, quiet: true });
    }
    setSel([]);
  };
  return (
    <div className="page">
      <Crumbs items={[{ label: 'Home', href: '#/' }, { label: title }]} />
      <div className="page-head">
        <ServiceIcon name={icon} size={34} />
        <div>
          <h1>{title}</h1>
          <div className="subtitle">{labLabel(s.tenant.displayName)}</div>
        </div>
      </div>
      <CommandBar
        items={[
          { label: 'Create', icon: 'add', onClick: () => navigate(create ? `/create/${create}` : '/services') },
          { label: 'Delete', icon: 'delete', disabled: !sel.length, onClick: del },
        ]}
      />
      <div className="list-toolbar">
        <input className="input" placeholder="Filter by any field..." value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ width: 260 }}>
          <Select value={sub} onChange={setSub} options={[{ value: 'all', label: 'All subscriptions' }, ...s.subscriptions.map((x) => ({ value: x.id, label: labLabel(x.displayName) }))]} />
        </div>
        <span className="muted">{list.length} records</span>
      </div>
      <DataTable
        rows={list}
        rowKey={(r) => r.id}
        selectable
        selected={sel}
        onSelect={setSel}
        columns={[
          { key: 'n', title: 'Name', sort: (r) => r.name, render: (r) => <a href={resourceHref(r.id)} className="row" style={{ gap: 8 }}><ServiceIcon name={getProvider(r.type)?.icon ?? 'all'} />{r.name}</a> },
          ...(type ? [] : [{ key: 't', title: 'Type', sort: (r: any) => providerLabel(r.type), render: (r: any) => providerLabel(r.type) }]),
          { key: 'g', title: 'Resource group', sort: (r) => r.resourceGroup, render: (r) => <a href={rgHref(r.subscriptionId, r.resourceGroup)}>{r.resourceGroup}</a> },
          { key: 'l', title: 'Location', sort: (r) => r.location, render: (r) => r.location },
          { key: 's', title: 'Subscription', render: (r) => labLabel(s.subscriptions.find((x) => x.id === r.subscriptionId)?.displayName) ?? r.subscriptionId },
          { key: 'st', title: 'Status', render: (r) => (r.properties.provisioningState && r.properties.provisioningState !== 'Succeeded' ? <span className="pill warn">{r.properties.provisioningState}</span> : vmPowerLabel(r) ?? getProvider(r.type)?.status?.(r) ?? '') },
          { key: 'c', title: 'Cost/month', render: (r) => formatMoney(monthlyCost(r, s)), sort: (r) => monthlyCost(r, s) },
        ]}
        empty={
          <Empty icon={<ServiceIcon name={icon} size={64} />} title={`No ${title.toLowerCase()} to display`}>
            {create ? (
              <>
                <p>Create one from the portal or with Azure CLI in Cloud Shell.</p>
                <button className="btn primary" onClick={() => navigate(`/create/${create}`)}>
                  Create
                </button>
              </>
            ) : null}
          </Empty>
        }
      />
    </div>
  );
}

export function AllResources() {
  return <ResourceList title="All resources" icon="all" />;
}

export function BrowseType({ type }: { type: string }) {
  const prov = getProvider(type);
  const sv = SERVICES.find((x) => x.type?.toLowerCase() === type.toLowerCase());
  return <ResourceList title={sv?.label ?? prov?.labelPlural ?? type} type={prov?.type ?? type} icon={prov?.icon ?? sv?.icon ?? 'all'} />;
}

export function ResourceGroups() {
  const s = useCloud();
  const [q, setQ] = useState('');
  const list = s.resourceGroups.filter((g) => g.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="page">
      <Crumbs items={[{ label: 'Home', href: '#/' }, { label: 'Resource groups' }]} />
      <div className="page-head">
        <ServiceIcon name="rg" size={34} />
        <div>
          <h1>Resource groups</h1>
          <div className="subtitle">{labLabel(s.tenant.displayName)}</div>
        </div>
      </div>
      <CommandBar items={[{ label: 'Create', icon: 'add', onClick: () => navigate('/create/rg') }]} />
      <div className="list-toolbar">
        <input className="input" placeholder="Filter by name..." value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted">{list.length} records</span>
      </div>
      <DataTable
        rows={list}
        rowKey={(g) => g.id}
        columns={[
          { key: 'n', title: 'Name', sort: (g) => g.name, render: (g) => <a href={rgHref(g.subscriptionId, g.name)} className="row" style={{ gap: 8 }}><ServiceIcon name="rg" />{g.name}</a> },
          { key: 's', title: 'Subscription', render: (g) => labLabel(s.subscriptions.find((x) => x.id === g.subscriptionId)?.displayName) },
          { key: 'l', title: 'Location', sort: (g) => g.location, render: (g) => g.location },
          { key: 'r', title: 'Resources', render: (g) => s.resources.filter((r) => r.subscriptionId === g.subscriptionId && r.resourceGroup.toLowerCase() === g.name.toLowerCase() && !getProvider(r.type)?.hidden).length },
          { key: 'e', title: 'Status', render: (g) => (g.provisioningState === 'Deleting' ? <span className="pill warn">Deleting</span> : '') },
          { key: 'c', title: 'Created', render: (g) => relTime(g.createdAt) },
        ]}
        empty={
          <Empty icon={<ServiceIcon name="rg" size={64} />} title="No resource groups to display">
            <p>A resource group contains related resources for a solution. Create your first one.</p>
            <button className="btn primary" onClick={() => navigate('/create/rg')}>
              Create resource group
            </button>
          </Empty>
        }
      />
    </div>
  );
}

export function Subscriptions() {
  const s = useCloud();
  return (
    <div className="page">
      <Crumbs items={[{ label: 'Home', href: '#/' }, { label: 'Subscriptions' }]} />
      <div className="page-head">
        <ServiceIcon name="subscription" size={34} />
        <h1>Subscriptions</h1>
      </div>
      <DataTable
        rows={s.subscriptions}
        rowKey={(x) => x.id}
        columns={[
          { key: 'n', title: 'Subscription name', render: (x) => <a href={resourceHref(`/subscriptions/${x.id}`)}>{labLabel(x.displayName)}</a> },
          { key: 'i', title: 'Subscription ID', render: (x) => <span className="mono small">{x.id}</span> },
          { key: 'r', title: 'My role', render: () => 'Owner' },
          { key: 'c', title: 'Current cost', render: (x) => formatMoney(totalCost(s, x.id)) },
          { key: 'd', title: '', render: (x) => (s.currentSubscriptionId === x.id ? <span className="pill info">Default</span> : null) },
        ]}
      />
    </div>
  );
}
