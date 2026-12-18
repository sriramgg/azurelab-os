import { labLabel } from '../../engine/labLabel';
// Monitor, Cost Management, Advisor, Directiva (Policy) y el correo simulado.
import { useState } from 'react';
import { useCloud, useTick, resourceHref, rgHref, navigate } from '../hooks';
import { openPane, closePane } from '../uiStore';
import { BladeLayout, ActivitySection, Crumbs, type MenuItem } from './blade';
import { Callout, CliBox, CommandBar, DataTable, Field, Select, TextInput, Checkbox, confirmDialog, useAsync, Empty } from '../components/common';
import { LineChart, Bars } from '../components/charts';
import { ServiceIcon } from '../components/Icons';
import { portalAction, cliText } from '../portalCli';
import { KqlEditor } from './types/monitor';
import { metricSeries, metricsFor } from '../../engine/services/monitor';
import { LOG_CATEGORIES } from '../../engine/services/diagnostics';
import { advisorRecommendations, costByGroup, forecastMonthly, totalCost } from '../../engine/services/cost';
import { complianceReport } from '../../engine/services/governance';
import { POLICY_DEFINITIONS, LOCATIONS } from '../../engine/catalog';
import { getProvider, providerLabel } from '../../engine/registry';
import { changed, getState } from '../../engine/store';
import { formatDate, formatMoney, relTime } from '../../engine/util';

// ---------------------------------------------------------------- Monitor

function MetricsExplorer() {
  const s = useCloud();
  useTick(5000);
  const candidates = s.resources.filter((r) => metricsFor(r.type).length);
  const [rid, setRid] = useState(candidates[0]?.id ?? '');
  const r = candidates.find((x) => x.id === rid);
  const defs = r ? metricsFor(r.type) : [];
  const [metric, setMetric] = useState('');
  const def = defs.find((d) => d.name === metric) ?? defs[0];
  if (!candidates.length) return <Empty title="No resources with metrics">Create a VM, a App Service or a storage account to view your metrics.</Empty>;
  return (
    <>
      <div className="list-toolbar">
        <div style={{ width: 320 }}>
          <Select value={rid} onChange={(v) => { setRid(v); setMetric(''); }} options={candidates.map((x) => ({ value: x.id, label: `${x.name} (${providerLabel(x.type)})` }))} />
        </div>
        <div style={{ width: 280 }}>
          <Select value={def?.name ?? ''} onChange={setMetric} options={defs.map((d) => ({ value: d.name, label: `${d.label} · ${d.aggregation}` }))} />
        </div>
      </div>
      {r && def ? (
        <div className="card">
          <h3>
            {def.label} of {r.name}
          </h3>
          <LineChart points={metricSeries(r, def.name, 60, 60000)} unit={def.unit} />
        </div>
      ) : null}
      <Callout>Metrics are numerical values that are collected at regular intervals (no cost or configuration). For detailed records you need diagnostic settings and a Log Analytics workspace.</Callout>
    </>
  );
}

function NewAlertRule() {
  const s = useCloud();
  const candidates = s.resources.filter((r) => metricsFor(r.type).length);
  const groups = s.resources.filter((r) => r.type === 'Microsoft.Insights/actionGroups');
  const [rid, setRid] = useState(candidates[0]?.id ?? '');
  const r = candidates.find((x) => x.id === rid);
  const defs = r ? metricsFor(r.type) : [];
  const [metric, setMetric] = useState(defs[0]?.name ?? '');
  const [agg, setAgg] = useState('avg');
  const [op, setOp] = useState('>');
  const [threshold, setThreshold] = useState('80');
  const [name, setName] = useState('alerta-cpu-alta');
  const [sev, setSev] = useState('2');
  const [ag, setAg] = useState(groups[0]?.id ?? '');
  const { busy, run } = useAsync();
  const m = defs.find((d) => d.name === metric) ?? defs[0];
  const args = r ? ['monitor', 'metrics', 'alert', 'create', '-g', r.resourceGroup, '-n', name, '--scopes', r.id, '--condition', `${agg} ${m?.name} ${op} ${threshold}`, '--window-size', '5m', '--evaluation-frequency', '1m', '--severity', sev, ...(ag ? ['--action', ag] : [])] : [];
  return (
    <>
      <div className="pane-body">
        <Field label="Resource" required>
          <Select value={rid} onChange={(v) => { setRid(v); setMetric(''); }} options={candidates.map((x) => ({ value: x.id, label: `${x.name} (${providerLabel(x.type)})` }))} />
        </Field>
        <Field label="Signal (metric)" required>
          <Select value={m?.name ?? ''} onChange={setMetric} options={defs.map((d) => ({ value: d.name, label: d.label }))} />
        </Field>
        <div className="row" style={{ gap: 8 }}>
          <div style={{ flex: 1 }}>
            <Field label="Aggregation">
              <Select value={agg} onChange={setAgg} options={[{ value: 'avg', label: 'Average' }, { value: 'max', label: 'Maximum' }, { value: 'min', label: 'Minimum' }, { value: 'total', label: 'Total' }, { value: 'count', label: 'Count' }]} />
            </Field>
          </div>
          <div style={{ flex: 1 }}>
            <Field label="Operator">
              <Select value={op} onChange={setOp} options={['>', '>=', '<', '<=']} />
            </Field>
          </div>
          <div style={{ flex: 1 }}>
            <Field label="Threshold">
              <TextInput value={threshold} onChange={setThreshold} />
            </Field>
          </div>
        </div>
        <Field label="Action group" help="What to do when activated (send mail, webhook...).">
          <Select value={ag} onChange={setAg} options={[{ value: '', label: 'None' }, ...groups.map((g) => ({ value: g.id, label: g.name }))]} />
        </Field>
        <Field label="Severity">
          <Select value={sev} onChange={setSev} options={[{ value: '0', label: '0 - Criticism' }, { value: '1', label: '1 - Error' }, { value: '2', label: '2 - Warning' }, { value: '3', label: '3 - Informational' }, { value: '4', label: '4 - Verbose' }]} />
        </Field>
        <Field label="Rule name" required>
          <TextInput value={name} onChange={setName} />
        </Field>
        {r ? <CliBox cmd={cliText(args)} /> : null}
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !r || !name} onClick={() => run(async () => (await portalAction('Create alert rule', args, { subscription: r!.subscriptionId, success: `Rule ${name} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function NewActionGroup() {
  const s = useCloud();
  const [rg, setRg] = useState(s.resourceGroups[0]?.name ?? '');
  const [name, setName] = useState('ag-operaciones');
  const [email, setEmail] = useState(s.me.upn);
  const { busy, run } = useAsync();
  const g = s.resourceGroups.find((x) => x.name === rg);
  const args = ['monitor', 'action-group', 'create', '-g', rg, '-n', name, '--short-name', name.slice(0, 12), '--action', 'email', 'admin', email];
  return (
    <>
      <div className="pane-body">
        <Field label="Resource group" required>
          <Select value={rg} onChange={setRg} options={s.resourceGroups.map((x) => x.name)} />
        </Field>
        <Field label="Name" required>
          <TextInput value={name} onChange={setName} />
        </Field>
        <Field label="E-mail" help="The emails arrive at the simulated tray (envelope icon in the top bar).">
          <TextInput value={email} onChange={setEmail} />
        </Field>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !rg || !name} onClick={() => run(async () => (await portalAction('Create group of actions', args, { subscription: g?.subscriptionId, success: `Share group ${name} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function Alerts() {
  const s = useCloud();
  useTick(3000);
  const rules = s.resources.filter((r) => r.type === 'Microsoft.Insights/metricAlerts');
  const groups = s.resources.filter((r) => r.type === 'Microsoft.Insights/actionGroups');
  const fired = s.alerts.filter((a) => a.state === 'Fired');
  return (
    <>
      <CommandBar
        items={[
          { label: 'Create alert rule', icon: 'add', onClick: () => openPane({ title: 'Create an alert rule', render: () => <NewAlertRule /> }) },
          { label: 'Action group', icon: 'add', onClick: () => openPane({ title: 'Create a group of actions', render: () => <NewActionGroup /> }) },
        ]}
      />
      <div className="grid3" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="muted small">Active alerts</div>
          <div style={{ fontSize: 28, fontWeight: 600, color: fired.length ? 'var(--danger)' : undefined }}>{fired.length}</div>
        </div>
        <div className="card">
          <div className="muted small">Alert rules</div>
          <div style={{ fontSize: 28, fontWeight: 600 }}>{rules.length}</div>
        </div>
        <div className="card">
          <div className="muted small">Action groups</div>
          <div style={{ fontSize: 28, fontWeight: 600 }}>{groups.length}</div>
        </div>
      </div>
      <h3 className="section-title">Alerts</h3>
      <DataTable
        rows={s.alerts.slice().reverse()}
        rowKey={(a) => a.id}
        columns={[
          { key: 'n', title: 'Name', render: (a) => <b>{a.ruleName}</b> },
          { key: 'sev', title: 'Severity', render: (a) => `Sev${a.severity}` },
          { key: 's', title: 'Status', render: (a) => <span className={`pill ${a.state === 'Fired' ? 'bad' : 'ok'}`}>{a.state === 'Fired' ? 'Fired' : 'Resolved'}</span> },
          { key: 'c', title: 'Condition', render: (a) => <span className="small">{a.condition}</span> },
          { key: 'r', title: 'Resource', render: (a) => <a href={resourceHref(a.targetResource)}>{a.targetResource.split('/').pop()}</a> },
          { key: 't', title: 'Activation time', render: (a) => relTime(a.firedAt) },
        ]}
        empty="No alerts have been activated. Try creating a CPU &gt; 80 rule and generate stress-loading on a VM."
      />
      <h3 className="section-title">Alert rules</h3>
      <DataTable
        rows={rules}
        rowKey={(r) => r.id}
        columns={[
          { key: 'n', title: 'Name', render: (r) => <a href={resourceHref(r.id)}>{r.name}</a> },
          { key: 'c', title: 'Condition', render: (r) => { const c = r.properties.criteria?.allOf?.[0]; return c ? `${c.timeAggregation} ${c.metricName} ${c.operator} ${c.threshold}` : ''; } },
          { key: 't', title: 'Destination', render: (r) => String(r.properties.scopes?.[0] ?? '').split('/').pop() },
          { key: 'e', title: 'Status', render: (r) => (r.properties.enabled ? 'Enabled' : 'Disabled') },
        ]}
        empty="There are no rules of alerts."
      />
    </>
  );
}

function Logs() {
  const s = useCloud();
  const ws = s.resources.filter((r) => r.type === 'Microsoft.OperationalInsights/workspaces');
  const [id, setId] = useState(ws[0]?.id ?? '');
  const cur = ws.find((w) => w.id === id) ?? ws[0];
  if (!cur)
    return (
      <Empty title="You don't have any Log Analytics workspaces.">
        <p>Records are consulted with KQL within a work area.</p>
        <button className="btn primary" onClick={() => navigate('/create/law')}>
          Create workspace
        </button>
      </Empty>
    );
  return (
    <>
      <div style={{ width: 320, marginBottom: 12 }}>
        <Select value={cur.id} onChange={setId} options={ws.map((w) => ({ value: w.id, label: `Scope: ${w.name}` }))} />
      </div>
      <KqlEditor ws={cur} />
    </>
  );
}

function NewDiagnostic({ resourceId }: { resourceId: string }) {
  const s = useCloud();
  const r = s.resources.find((x) => x.id === resourceId)!;
  const cats = LOG_CATEGORIES[r.type.toLowerCase()] ?? [];
  const ws = s.resources.filter((x) => x.type === 'Microsoft.OperationalInsights/workspaces');
  const [name, setName] = useState(`diag-${r.name}`.slice(0, 60));
  const [sel, setSel] = useState<string[]>(cats);
  const [metrics, setMetrics] = useState(true);
  const [w, setW] = useState(ws[0]?.id ?? '');
  const { busy, run } = useAsync();
  const args = ['monitor', 'diagnostic-settings', 'create', '-n', name, '--resource', r.id, '--workspace', w, '--logs', JSON.stringify(sel.map((c) => ({ category: c, enabled: true }))), ...(metrics ? ['--metrics', JSON.stringify([{ category: 'AllMetrics', enabled: true }])] : [])];
  return (
    <>
      <div className="pane-body">
        <Field label="Name" required>
          <TextInput value={name} onChange={setName} />
        </Field>
        <Field label="Logs">
          {cats.map((c) => (
            <Checkbox key={c} checked={sel.includes(c)} onChange={(v) => setSel(v ? [...sel, c] : sel.filter((x) => x !== c))} label={c} />
          ))}
          <Checkbox checked={metrics} onChange={setMetrics} label="AllMetrics" />
        </Field>
        <Field label="Send to Log Analytics workspace" required>
          <Select value={w} onChange={setW} options={[{ value: '', label: 'Selecciona...' }, ...ws.map((x) => ({ value: x.id, label: x.name }))]} />
        </Field>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !w || !name} onClick={() => run(async () => (await portalAction('Create Diagnostic Settings', args, { subscription: r.subscriptionId, success: 'Saved Diagnostic Settings' })) && closePane())}>
          Save
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function Diagnostics() {
  const s = useCloud();
  const list = s.resources.filter((r) => LOG_CATEGORIES[r.type.toLowerCase()]);
  return (
    <>
      <Callout>The diagnostic configuration sends the records of a resource (HTTP requests, Key Vault audit...) to Log Analytics for consultation with KQL and creating alerts.</Callout>
      <DataTable
        rows={list}
        rowKey={(r) => r.id}
        columns={[
          { key: 'n', title: 'Resource', render: (r) => <a href={resourceHref(r.id)}>{r.name}</a> },
          { key: 't', title: 'Type', render: (r) => providerLabel(r.type) },
          { key: 'g', title: 'Resource group', render: (r) => r.resourceGroup },
          { key: 'd', title: 'Diagnosis', render: (r) => { const d = s.diagnosticSettings.filter((x) => x.resourceUri.toLowerCase() === r.id.toLowerCase()); return d.length ? <span className="pill ok">Enabled ({d.map((x) => x.name).join(', ')})</span> : <span className="pill">Disabled</span>; } },
          { key: 'x', title: '', render: (r) => <button className="btn small" onClick={() => openPane({ title: 'Diagnostic settings', subtitle: r.name, render: () => <NewDiagnostic resourceId={r.id} /> })}>Add Settings</button> },
        ]}
        empty="There are no resources to support diagnostic records."
      />
    </>
  );
}

function MonitorOverview() {
  const s = useCloud();
  return (
    <>
      <p>Azure Monitor collects and analyzes the telemetry of your resources: <b>metrics</b> (numbers at intervals), <b>logs</b> (refer to KQL) and <b>alerts</b> They'll warn you when something's wrong.</p>
      <div className="grid3">
        {[
          ['metrics', 'Metrics', 'chart', 'View CPU, requests and latency'],
          ['alerts', 'Alerts', 'alert', `${s.alerts.filter((a) => a.state === 'Fired').length} active`],
          ['logs', 'Logs', 'loganalytics', 'Run KQL queries in Log Analytics'],
          ['activity', 'Activity log', 'monitor', 'Management operations'],
          ['diagnostics', 'Diagnostic settings', 'policy', 'Send logs to Log Analytics'],
        ].map(([id, label, icon, desc]) => (
          <a key={id} className="card" href={`#/monitor/${id}`} style={{ display: 'flex', gap: 12, color: 'var(--text)', textDecoration: 'none' }}>
            <ServiceIcon name={icon} size={30} />
            <div>
              <b>{label}</b>
              <div className="muted small">{desc}</div>
            </div>
          </a>
        ))}
      </div>
    </>
  );
}

export function MonitorPage({ section }: { section: string }) {
  const s = useCloud();
  const menu: MenuItem[] = [
    { id: 'overview', label: 'Overview', icon: 'overview' },
    { id: 'activity', label: 'Activity log', icon: 'activity' },
    { id: 'alerts', label: 'Alerts', icon: 'warn' },
    { id: 'metrics', label: 'Metrics', icon: 'chart' },
    { id: 'logs', label: 'Logs', icon: 'code' },
    { id: 'diagnostics', label: 'Diagnostic settings', icon: 'settings2', group: 'Configuration' },
  ];
  const body =
    section === 'activity' ? <ActivitySection scope={`/subscriptions/${s.currentSubscriptionId}`} /> : section === 'alerts' ? <Alerts /> : section === 'metrics' ? <MetricsExplorer /> : section === 'logs' ? <Logs /> : section === 'diagnostics' ? <Diagnostics /> : <MonitorOverview />;
  return (
    <BladeLayout crumbs={[{ label: 'Home', href: '#/' }, { label: 'Monitor' }]} icon="monitor" title="Monitor" subtitle="Azure Monitor" menu={menu} active={section || 'overview'} hrefFor={(id) => `#/monitor${id === 'overview' ? '' : '/' + id}`}>
      {body}
    </BladeLayout>
  );
}

// ---------------------------------------------------------------- Cost Management

function NewBudget() {
  const s = useCloud();
  const [name, setName] = useState('presupuesto-lab');
  const [amount, setAmount] = useState('20');
  const [email, setEmail] = useState(s.me.upn);
  const { busy, run } = useAsync();
  const start = new Date();
  const args = ['consumption', 'budget', 'create', '-n', name, '--amount', amount, '--category', 'cost', '--time-grain', 'monthly', '--start-date', `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`, '--end-date', `${start.getFullYear() + 1}-12-31`, '--thresholds', '50', '80', '100', '--contact-emails', email];
  return (
    <>
      <div className="pane-body">
        <Field label="Name" required>
          <TextInput value={name} onChange={setName} />
        </Field>
        <Field label="Importe (USD/mes)" required>
          <TextInput value={amount} onChange={setAmount} />
        </Field>
        <Field label="Email for alerts">
          <TextInput value={email} onChange={setEmail} />
        </Field>
        <Callout>You will receive an email at 50%, 80% and 100% of the budget. <b>does not stop</b> resources: only warns.</Callout>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !name || !Number(amount)} onClick={() => run(async () => (await portalAction('Create Budget', args, { success: `Budget ${name} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

export function CostPage({ section }: { section: string }) {
  const s = useCloud();
  useTick(5000);
  const [by, setBy] = useState<'resourceGroup' | 'type' | 'name'>('resourceGroup');
  const menu: MenuItem[] = [
    { id: 'overview', label: 'Cost analysis', icon: 'chart' },
    { id: 'budgets', label: 'Budgets', icon: 'cost' },
  ];
  const groups = costByGroup(s, by, s.currentSubscriptionId);
  const rows = groups.map((g) => ({ label: g.key, value: g.amount, href: by === 'resourceGroup' ? rgHref(s.currentSubscriptionId, g.key) : undefined })).slice(0, 15);
  const body =
    section === 'budgets' ? (
      <>
        <CommandBar items={[{ label: 'Add', icon: 'add', onClick: () => openPane({ title: 'Create Budget', render: () => <NewBudget /> }) }]} />
        <DataTable
          rows={s.budgets}
          rowKey={(b) => b.id}
          columns={[
            { key: 'n', title: 'Name', render: (b) => <b>{b.name}</b> },
            { key: 'a', title: 'Amount', render: (b) => formatMoney(b.amount) },
            { key: 'c', title: 'Current spend', render: () => formatMoney(totalCost(s, s.currentSubscriptionId)) },
            { key: 'p', title: 'Progress', render: (b) => { const pct = Math.min(100, (totalCost(s, s.currentSubscriptionId) / b.amount) * 100); return <div style={{ width: 160 }}><div className="progress"><div style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--danger-icon)' : pct >= 80 ? 'var(--warning-icon)' : undefined }} /></div><span className="small muted">{pct.toFixed(0)} %</span></div>; } },
            { key: 't', title: 'Thresholds', render: (b) => b.thresholds.map((t) => `${t}%`).join(', ') },
          ]}
          empty="There are no budgets. Create one to receive spending notices."
        />
      </>
    ) : (
      <>
        <div className="grid3" style={{ marginBottom: 16 }}>
          <div className="card">
            <div className="muted small">Cumulative cost (current subscription)</div>
            <div style={{ fontSize: 26, fontWeight: 600 }}>{formatMoney(totalCost(s, s.currentSubscriptionId))}</div>
          </div>
          <div className="card">
            <div className="muted small">Monthly forecast of current resources</div>
            <div style={{ fontSize: 26, fontWeight: 600 }}>{formatMoney(forecastMonthly(s, s.currentSubscriptionId))}</div>
          </div>
          <div className="card">
            <div className="muted small">Budgets</div>
            <div style={{ fontSize: 26, fontWeight: 600 }}>{s.budgets.length}</div>
          </div>
        </div>
        <div className="list-toolbar">
          <span>Group by</span>
          <div style={{ width: 220 }}>
            <Select value={by} onChange={(v) => setBy(v as any)} options={[{ value: 'resourceGroup', label: 'Resource group' }, { value: 'type', label: 'Service type' }, { value: 'name', label: 'Resource' }]} />
          </div>
        </div>
        <div className="card">
          <Bars rows={rows} />
        </div>
        <Callout>
          One minute represents one simulated billing hour. Deallocating a VM stops compute charges. Disk charges continue. An App Service plan still incurs charges when its apps are stopped.
        </Callout>
      </>
    );
  return (
    <BladeLayout crumbs={[{ label: 'Home', href: '#/' }, { label: 'Cost Management' }]} icon="cost" title="Cost Management" subtitle={labLabel(s.subscriptions.find((x) => x.id === s.currentSubscriptionId)?.displayName) ?? ''} menu={menu} active={section || 'overview'} hrefFor={(id) => `#/cost${id === 'overview' ? '' : '/' + id}`}>
      {body}
    </BladeLayout>
  );
}

// ---------------------------------------------------------------- Advisor

export function AdvisorPage() {
  const s = useCloud();
  const recs = advisorRecommendations(s).map(r => ({
    ...r,
    category: ({ Coste: 'Cost', Seguridad: 'Security', Confiabilidad: 'Reliability', 'Excelencia operativa': 'Operational excellence', Rendimiento: 'Performance' })[r.category],
    impact: ({ Alto: 'High', Medio: 'Medium', Bajo: 'Low' })[r.impact],
  }));
  const cats = ['Cost', 'Security', 'Reliability', 'Operational excellence', 'Performance'] as const;
  return (
    <div className="page">
      <Crumbs items={[{ label: 'Home', href: '#/' }, { label: 'Advisor' }]} />
      <div className="page-head">
        <ServiceIcon name="advisor" size={34} />
        <div>
          <h1>Advisor</h1>
          <div className="subtitle">Personalized recommendations according to your resources (Well-Architected Framework)</div>
        </div>
      </div>
      <div className="grid3" style={{ marginBottom: 16, gridTemplateColumns: 'repeat(5, minmax(0,1fr))' }}>
        {cats.map((c) => (
          <div key={c} className="card">
            <div className="muted small">{c}</div>
            <div style={{ fontSize: 24, fontWeight: 600 }}>{recs.filter((r) => r.category === c).length}</div>
          </div>
        ))}
      </div>
      <DataTable
        rows={recs}
        rowKey={(r) => r.id}
        columns={[
          { key: 'i', title: 'Impact', render: (r) => <span className={`pill ${r.impact === 'High' ? 'bad' : r.impact === 'Medium' ? 'warn' : ''}`}>{r.impact}</span> },
          { key: 'c', title: 'Category', render: (r) => r.category },
          { key: 't', title: 'Recommendation', render: (r) => <div><b>{r.title}</b><div className="muted small">{r.detail}</div></div> },
          { key: 'r', title: 'Resource', render: (r) => <a href={resourceHref(r.resource.id)}>{r.resource.name}</a> },
          { key: 'f', title: 'How to fix it', render: (r) => <span className="mono small">{r.fix}</span> },
          { key: 's', title: 'Savings/month', render: (r) => (r.savings ? formatMoney(r.savings) : '') },
        ]}
        empty="All in order! There are no recommendations for your current resources."
      />
    </div>
  );
}

// ---------------------------------------------------------------- Directiva (Policy)

function AssignPolicy() {
  const s = useCloud();
  const [def, setDef] = useState(POLICY_DEFINITIONS[0].name);
  const [scopeKind, setScopeKind] = useState('rg');
  const [rg, setRg] = useState(s.resourceGroups.find((g) => g.subscriptionId === s.currentSubscriptionId)?.name ?? '');
  const [param, setParam] = useState('');
  const [mode, setMode] = useState('Default');
  const [name, setName] = useState('');
  const { busy, run } = useAsync();
  const d = POLICY_DEFINITIONS.find((x) => x.name === def)!;
  const pkey = Object.keys(d.parameters ?? {})[0];
  const ptype = pkey ? d.parameters[pkey].type : null;
  const scope = scopeKind === 'sub' ? `/subscriptions/${s.currentSubscriptionId}` : `/subscriptions/${s.currentSubscriptionId}/resourceGroups/${rg}`;
  const pval = ptype === 'Array' ? param.split(',').map((x) => x.trim()).filter(Boolean) : param;
  const args = ['policy', 'assignment', 'create', '-n', name || d.displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60), '--display-name', d.displayName, '--policy', d.name, '--scope', scope, '--enforcement-mode', mode, ...(pkey ? ['--params', JSON.stringify({ [pkey]: { value: pval } })] : [])];
  return (
    <>
      <div className="pane-body">
        <Field label="Policy definition" required>
          <Select value={def} onChange={setDef} options={POLICY_DEFINITIONS.map((x) => ({ value: x.name, label: `${x.displayName} (${x.effect})` }))} />
        </Field>
        <p className="muted small">{d.description}</p>
        <Field label="Scope">
          <Select value={scopeKind} onChange={setScopeKind} options={[{ value: 'rg', label: 'Resource group' }, { value: 'sub', label: 'Entire subscription' }]} />
        </Field>
        {scopeKind === 'rg' ? (
          <Field label="Resource group">
            <Select value={rg} onChange={setRg} options={s.resourceGroups.filter((g) => g.subscriptionId === s.currentSubscriptionId).map((g) => g.name)} />
          </Field>
        ) : null}
        {pkey ? (
          <Field label={d.parameters[pkey].displayName} required help={ptype === 'Array' ? `Separated by commas. ${pkey.toLowerCase().includes('location') ? LOCATIONS.slice(0, 2).map((l) => l.name).join(', ') : 'Standard_B1s, Standard_B2s'}` : d.parameters[pkey].description}>
            <TextInput value={param} onChange={setParam} />
          </Field>
        ) : null}
        <Field label="Policy enforcement">
          <Select value={mode} onChange={setMode} options={[{ value: 'Default', label: 'Enabled (applies effect)' }, { value: 'DoNotEnforce', label: 'Disabled (only evaluate)' }]} />
        </Field>
        <Field label="Assignment name">
          <TextInput value={name} onChange={setName} />
        </Field>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || (!!pkey && !param) || (scopeKind === 'rg' && !rg)} onClick={() => run(async () => (await portalAction('Assign policy', args, { success: `Policy "${d.displayName}" assigned` })) && closePane())}>
          Assign
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

export function PolicyPage({ section }: { section: string }) {
  const s = useCloud();
  const report = complianceReport();
  const menu: MenuItem[] = [
    { id: 'overview', label: 'Compliance', icon: 'overview' },
    { id: 'assignments', label: 'Assignments', icon: 'policy' },
    { id: 'definitions', label: 'Definitions', icon: 'book' },
  ];
  const nonCompliant = report.reduce((a, r) => a + r.nonCompliant.length, 0);
  let body;
  if (section === 'definitions')
    body = <DataTable rows={POLICY_DEFINITIONS} rowKey={(d) => d.name} columns={[{ key: 'n', title: 'Name', render: (d) => <b>{d.displayName}</b> }, { key: 'c', title: 'Category', render: (d) => d.category }, { key: 'e', title: 'Effect', render: (d) => d.effect }, { key: 'd', title: 'Description', render: (d) => <span className="muted small">{d.description}</span> }]} />;
  else if (section === 'assignments')
    body = (
      <>
        <CommandBar items={[{ label: 'Assign policy', icon: 'add', onClick: () => openPane({ title: 'Assign policy', render: () => <AssignPolicy /> }) }]} />
        <DataTable
          rows={s.policyAssignments}
          rowKey={(a) => a.id}
          columns={[
            { key: 'n', title: 'Name', render: (a) => <b>{a.displayName}</b> },
            { key: 's', title: 'Scope', render: (a) => <span className="small">{a.scope.split('/').slice(-2).join('/')}</span> },
            { key: 'm', title: 'Deployment', render: (a) => (a.enforcementMode === 'Default' ? 'Enabled' : 'Disabled') },
            { key: 'p', title: 'Parameters', render: (a) => <span className="mono small">{JSON.stringify(Object.fromEntries(Object.entries(a.parameters).map(([k, v]) => [k, v.value])))}</span> },
            { key: 'x', title: '', render: (a) => <button className="btn small" onClick={async () => (await confirmDialog({ title: 'Remove Assignment', message: `Delete ${a.displayName}?`, confirmText: 'Delete', danger: true })) && portalAction('Remove Assignment', ['policy', 'assignment', 'delete', '-n', a.name, '--scope', a.scope], { success: 'Assignment removed' })}>Delete</button> },
          ]}
          empty="No policies assigned."
        />
      </>
    );
  else
    body = (
      <>
        <div className="grid3" style={{ marginBottom: 16 }}>
          <div className="card">
            <div className="muted small">Assignments</div>
            <div style={{ fontSize: 26, fontWeight: 600 }}>{report.length}</div>
          </div>
          <div className="card">
            <div className="muted small">Noncompliant resources</div>
            <div style={{ fontSize: 26, fontWeight: 600, color: nonCompliant ? 'var(--danger)' : undefined }}>{nonCompliant}</div>
          </div>
          <div className="card">
            <div className="muted small">Status</div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>{report.length ? (nonCompliant ? 'Noncompliance' : 'Compliant') : 'No policies'}</div>
          </div>
        </div>
        <Callout>Azure Policy evaluates resources against rules. <b>Deny</b> prevents creating non-conforming resources (error RequestDisallowedByPolicy); with <b>Audit</b> only mark them; with <b>Modify</b> fix them (e.g. add tags).</Callout>
        <DataTable
          rows={report}
          rowKey={(r) => r.assignment.id}
          columns={[
            { key: 'n', title: 'Allocation', render: (r) => <b>{r.assignment.displayName}</b> },
            { key: 'e', title: 'Effect', render: (r) => r.def.effect },
            { key: 'c', title: 'Compliant', render: (r) => r.compliant.length },
            { key: 'nc', title: 'Noncompliant', render: (r) => (r.nonCompliant.length ? <span className="pill bad">{r.nonCompliant.length}</span> : 0) },
            { key: 'l', title: 'Noncompliant resources', render: (r) => <span className="small">{r.nonCompliant.map((x) => x.split('/').pop()).join(', ')}</span> },
          ]}
          empty="It assigns a directive to see that it is being implemented."
        />
      </>
    );
  return (
    <BladeLayout crumbs={[{ label: 'Home', href: '#/' }, { label: 'Policy' }]} icon="policy" title="Policy" subtitle="Azure Policy" menu={menu} active={section || 'overview'} hrefFor={(id) => `#/policy${id === 'overview' ? '' : '/' + id}`}>
      {body}
    </BladeLayout>
  );
}

// ---------------------------------------------------------------- correo

export function MailPage() {
  const s = useCloud();
  const [sel, setSel] = useState<string | null>(s.emails[0]?.id ?? null);
  const cur = s.emails.find((m) => m.id === sel);
  if (cur && !cur.read) {
    cur.read = true;
    queueMicrotask(changed);
  }
  return (
    <div className="page">
      <Crumbs items={[{ label: 'Home', href: '#/' }, { label: 'Mail' }]} />
      <div className="page-head">
        <ServiceIcon name="mail" size={34} />
        <div>
          <h1>Inbox</h1>
          <div className="subtitle">{s.me.upn} · Alerts, budgets and pipeline updates</div>
        </div>
        <span className="spacer" />
        <button
          className="btn"
          disabled={!s.emails.length}
          onClick={() => {
            getState().emails = [];
            changed();
          }}
        >
          Clear
        </button>
      </div>
      {!s.emails.length ? (
        <Empty icon={<ServiceIcon name="mail" size={64} />} title="No messages">
          Set up a group of actions with your email in Monitor, a quote in Cost Management or run a pipeline.
        </Empty>
      ) : (
        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
          <div className="file-tree" style={{ width: 380, flex: '0 0 380px', maxHeight: '70vh', overflow: 'auto' }}>
            {s.emails.map((m) => (
              <div key={m.id} className="file-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2, background: m.id === sel ? 'var(--selected)' : undefined }} onClick={() => setSel(m.id)}>
                <span style={{ fontWeight: m.read ? 400 : 700 }}>{m.subject}</span>
                <span className="muted small">{formatDate(m.time)}</span>
              </div>
            ))}
          </div>
          {cur ? (
            <div className="card" style={{ flex: 1, minWidth: 0 }}>
              <h3 style={{ fontSize: 16 }}>{cur.subject}</h3>
              <div className="muted small" style={{ marginBottom: 12 }}>
                From: Microsoft Azure &lt;azure-noreply@microsoft.com&gt; · For: {cur.to} · {formatDate(cur.time)}
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{cur.body}</div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export const _ops = { getProvider };
