// Blades de App Service: aplicaciones web, ranuras y planes.
import { useEffect, useRef, useState } from 'react';
import type { Resource } from '../../../engine/types';
import { useCloud, resourceHref, useTick } from '../../hooks';
import { openPane, closePane } from '../../uiStore';
import { Callout, CliBox, CodeBlock, CommandBar, DataTable, Field, KeyValueEditor, Select, TextInput, Checkbox, confirmDialog, useAsync, StatusPill } from '../../components/common';
import { portalAction, cliText } from '../../portalCli';
import { appSettingsList, resolveSetting } from '../../../engine/services/web';
import { planOf, slotsOf, sitesOnPlan, runtimeLabel } from '../../../engine/providers/web';
import { APP_SERVICE_SKUS } from '../../../engine/catalog';
import { formatDate, formatMoney, relTime } from '../../../engine/util';
import { openUrl } from '../../terminal/controller';
import { getState } from '../../../engine/store';
import { makeZip } from '../../../shell/fs';
import { riskyFiles } from '../../../engine/fileRules';
import type { TypeBlade } from './shared';
import { MetricsSection, Props } from './shared';

const isSlot = (r: Resource) => r.type.toLowerCase() === 'microsoft.web/sites/slots';
const siteName = (r: Resource) => (isSlot(r) ? r.name.split('/')[0] : r.name);
const slotName = (r: Resource) => (isSlot(r) ? r.name.split('/')[1] : undefined);
const wa = (r: Resource) => ['-g', r.resourceGroup, '-n', siteName(r), ...(isSlot(r) ? ['--slot', slotName(r)!] : [])];

function SiteOverview({ r }: { r: Resource }) {
  const s = useCloud();
  const plan = planOf(r, s);
  const url = `https://${r.properties.defaultHostName}`;
  const last = r.data?.deployments?.[0];
  return (
    <>
      {r.properties.state !== 'Running' ? <Callout kind="warn">The application is stopped: returns error 403 "Site Disabled" until you start it.</Callout> : null}
      {!r.data?.content ? (
        <Callout title="You haven't deployed code yet.">
          The application shows the default page of App Service. <code>az webapp deploy</code> (zip), from the Implementation Center or with a Azure DevOps Pipeline.
        </Callout>
      ) : null}
      <div className="grid2">
        <div>
          <h3 className="section-title">Web application</h3>
          <Props
            rows={[
              ['Default domain', <a onClick={() => openUrl(url)}>{r.properties.defaultHostName}</a>],
              ['Status', <StatusPill status={r.properties.state === 'Running' ? 'Running' : 'Stopped'} />],
              ['Stack', runtimeLabel(r)],
              ['HTTPS only', r.properties.httpsOnly ? 'Enabled' : 'Disabled'],
              ['Managed identity', r.identity?.principalId ? 'System assigned' : 'Disabled'],
            ]}
          />
        </div>
        <div>
          <h3 className="section-title">Hosting and implementation</h3>
          <Props
            rows={[
              ['App Service plan', plan ? <a href={resourceHref(plan.id)}>{`${plan.name} (${plan.sku?.name})`}</a> : '—'],
              ['Operating system', r.properties.reserved ? 'Linux' : 'Windows'],
              ['Latest implementation', last ? `${relTime(last.end_time)} · ${last.deployer}` : 'None'],
              ['Unfolded version', r.data?.content ? `v${r.data.content.version} (${Object.keys(r.data.content.files ?? {}).length} files)` : '—'],
              ['IP output', <span className="mono small">{r.properties.outboundIpAddresses}</span>],
            ]}
          />
        </div>
      </div>
    </>
  );
}

/** Herramientas avanzadas (Kudu): lo que hay realmente en /home/site/wwwroot tras desplegar. */
function KuduFiles({ r }: { r: Resource }) {
  useCloud();
  const [sel, setSel] = useState<string | null>(null);
  const files: Record<string, string> = r.data?.content?.files ?? {};
  const names = Object.keys(files).sort();
  const risky = riskyFiles(names);
  const flag = (n: string) => risky.find((x) => x.path === n || (x.path.endsWith('/') && n.startsWith(x.path)));
  const host = String(r.properties.defaultHostName ?? '').replace('.azurewebsites.net', '.scm.azurewebsites.net');
  return (
    <>
      <p className="muted small">
        Kudu (<span className="mono">https://{host}</span>) shows the application's file system. What you see in <span className="mono">/home/site/wwwroot</span> is exactly what you deployed: App Service does not remove or add anything.
      </p>
      {risky.filter((x) => x.kind === 'secreto').length ? (
        <Callout kind="bad" title="Deployment includes files that should never be produced">
          {risky
            .filter((x) => x.kind === 'secreto')
            .map((x) => `${x.path} (${x.why})`)
            .join(' · ')}
          . Anyone with access to Kudu or the package can read them. Exclute them from the package, re-deploy and consider the secrets they contained compromised. <a href="#/academy/ficheros">File guide</a>
        </Callout>
      ) : names.length ? (
        <Callout kind="ok">The package does not contain known sensitive files (.env, private keys, local.settings.json, .git...).</Callout>
      ) : null}
      {risky.some((x) => x.kind === 'sobra') ? <Callout kind="warn">The package includes node_modules/: it works if installed on Linux, but it is usually installed by the pipeline or build on the server (SCM_DO_BUILD_DURING_DEPLOYMENT=true).</Callout> : null}
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        <div style={{ width: 340, flex: '0 0 340px' }}>
          <DataTable
            rows={names}
            rowKey={(n) => n}
            onRowClick={(n) => setSel(n)}
            columns={[
              { key: 'n', title: '/home/site/wwwroot', render: (n) => <span className="mono small" style={{ fontWeight: n === sel ? 600 : 400 }}>{n}</span> },
              { key: 's', title: 'Size', render: (n) => `${files[n].length} B` },
              { key: 'f', title: '', render: (n) => { const x = flag(n); return x ? <span className={`pill ${x.kind === 'secreto' ? 'bad' : 'warn'}`}>{x.kind === 'secreto' ? 'Sensitive' : 'Extra'}</span> : null; } },
            ]}
            empty="There's nothing deployed yet."
          />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>{sel && files[sel] !== undefined ? <CodeBlock code={files[sel]} maxHeight={420} /> : <div className="muted small">Select a file to view its contents.</div>}</div>
      </div>
    </>
  );
}

function DeploymentCenter({ r }: { r: Resource }) {
  useCloud();
  const fileRef = useRef<HTMLInputElement>(null);
  const deps: any[] = r.data?.deployments ?? [];
  const deployFiles = async (files: FileList) => {
    const map: Record<string, string> = {};
    for (const f of Array.from(files)) map[(f as any).webkitRelativePath ? (f as any).webkitRelativePath.split('/').slice(1).join('/') : f.name] = await f.text();
    const zip = makeZip(map);
    await portalAction('Implement (zip)', ['webapp', 'deploy', ...wa(r), '--src-path', '/home/portal/deploy/app.zip', '--type', 'zip'], { files: { 'deploy/app.zip': zip }, subscription: r.subscriptionId, success: `Implementation completed in ${siteName(r)}` });
  };
  return (
    <>
      <p>App Service supports various ways to deploy: zip package (<code>az webapp deploy</code>), Azure Pipelines / GitHub Actions (CI/CD), containers, FTP... In the simulator you can deploy from Cloud Shell, from a pipeline or by uploading the app files here.</p>
      <div className="btn-row" style={{ marginBottom: 14 }}>
        <button className="btn primary" onClick={() => fileRef.current?.click()}>
          <span>Upload files and deploy</span>
        </button>
        <input ref={fileRef} type="file" multiple style={{ display: 'none' }} onChange={(e) => e.target.files && deployFiles(e.target.files).then(() => (e.target.value = ''))} />
      </div>
      <CliBox cmd={`cd ~/samples/app-node && zip -r app.zip . && az webapp deploy ${wa(r).join(' ')} --src-path app.zip --type zip`} />
      <h3 className="section-title">Implementation records</h3>
      <DataTable
        rows={deps}
        rowKey={(d) => d.id}
        columns={[
          { key: 't', title: 'Time', render: (d) => formatDate(d.end_time) },
          { key: 's', title: 'Status', render: (d) => <span className={`pill ${d.status === 4 ? 'ok' : 'bad'}`}>{d.status === 4 ? 'Succeeded' : 'Error'}{d.active ? ' (active)' : ''}</span> },
          { key: 'b', title: 'Implemented by', render: (d) => d.deployer },
          { key: 'm', title: 'Message', render: (d) => d.message },
        ]}
        empty="No deployments."
      />
    </>
  );
}

function AppSettings({ r }: { r: Resource }) {
  useCloud();
  const current = appSettingsList(r);
  const [rows, setRows] = useState<[string, string][]>(current.map((x: any) => [x.name, x.value]));
  const [sticky, setSticky] = useState<string[]>(current.filter((x: any) => x.slotSetting).map((x: any) => x.name));
  const [show, setShow] = useState(false);
  const { busy, run } = useAsync();
  useEffect(() => {
    setRows(appSettingsList(r).map((x: any) => [x.name, x.value]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.properties.siteConfig?.appSettings?.length]);
  const valid = rows.filter(([k]) => k.trim());
  const normal = valid.filter(([k]) => !sticky.includes(k));
  const slotS = valid.filter(([k]) => sticky.includes(k));
  const removed = current.map((x: any) => x.name).filter((n: string) => !valid.some(([k]) => k === n));
  const setArgs = ['webapp', 'config', 'appsettings', 'set', ...wa(r), ...(normal.length ? ['--settings', ...normal.map(([k, v]) => `${k}=${v}`)] : []), ...(slotS.length ? ['--slot-settings', ...slotS.map(([k, v]) => `${k}=${v}`)] : [])];
  const save = () =>
    run(async () => {
      if (removed.length) await portalAction('Remove Settings', ['webapp', 'config', 'appsettings', 'delete', ...wa(r), '--setting-names', ...removed], { subscription: r.subscriptionId, quiet: true });
      if (valid.length) await portalAction('Save Settings', setArgs, { subscription: r.subscriptionId, success: 'Saved application configuration (app restarts)' });
    });
  return (
    <>
      <p>
        The configuration of the application is exposed to your code as <b>environment variables</b> (in Node: <code>process.env.NOMBRE</code>For secrets, use references to Key Vault: <code>@Microsoft.KeyVault(SecretUri=https://kv.vault.azure.net/secrets/clave/)</code> with a managed identity.
      </p>
      <div className="btn-row" style={{ marginBottom: 10 }}>
        <button className="btn small" onClick={() => setShow(!show)}>
          {show ? 'Hide Values' : 'Show Values'}
        </button>
      </div>
      <div style={{ maxWidth: 900 }}>
        <KeyValueEditor value={rows.map(([k, v]) => [k, show || !v ? v : v]) as [string, string][]} onChange={setRows} />
      </div>
      {valid.length ? (
        <>
          <h3 className="section-title">Status of references and slots</h3>
          <DataTable
            rows={valid}
            rowKey={(x) => x[0]}
            columns={[
              { key: 'n', title: 'Name', render: ([k]) => <b>{k}</b> },
              { key: 'v', title: 'Actual value', render: ([, v]) => { if (!v.startsWith('@Microsoft.KeyVault')) return show ? v : '••••••'; const res = resolveSetting(r, v); return res.resolved ? <span className="pill ok">Key Vault Reference resolved</span> : <span className="pill bad" title={res.error}>Error: {res.error}</span>; } },
              { key: 's', title: 'Deployment slot setting', render: ([k]) => <Checkbox checked={sticky.includes(k)} onChange={(c) => setSticky(c ? [...sticky, k] : sticky.filter((x) => x !== k))} label="" /> },
            ]}
          />
        </>
      ) : null}
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy} onClick={save}>
          Save
        </button>
      </div>
      {valid.length ? (
        <div style={{ marginTop: 12 }}>
          <CliBox cmd={cliText(setArgs)} />
        </div>
      ) : null}
    </>
  );
}

function GeneralSettings({ r }: { r: Resource }) {
  useCloud();
  const [https, setHttps] = useState(!!r.properties.httpsOnly);
  const [alwaysOn, setAlwaysOn] = useState(!!r.properties.siteConfig?.alwaysOn);
  const [startup, setStartup] = useState(r.properties.siteConfig?.appCommandLine ?? '');
  const { busy, run } = useAsync();
  return (
    <div style={{ maxWidth: 860 }}>
      <Field label="Stack">
        <span>{runtimeLabel(r)}</span>
      </Field>
      <Field label="Startup command" help="Optional. For example: node server.js or gunicorn app:app">
        <TextInput value={startup} onChange={setStartup} mono />
      </Field>
      <Field label="AlwaysOn" help="Keeps the app loaded (not available in the free F1 plan).">
        <Checkbox checked={alwaysOn} onChange={setAlwaysOn} label={alwaysOn ? 'Enabled' : 'Disabled'} />
      </Field>
      <Field label="HTTPS only" help="Redirects all HTTP traffic to HTTPS.">
        <Checkbox checked={https} onChange={setHttps} label={https ? 'Enabled' : 'Disabled'} />
      </Field>
      <div className="btn-row">
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await portalAction('Save General Settings', ['webapp', 'config', 'set', ...wa(r), '--always-on', String(alwaysOn), ...(startup ? ['--startup-file', startup] : [])], { subscription: r.subscriptionId, quiet: true });
              await portalAction('HTTPS only', ['webapp', 'update', ...wa(r), '--https-only', String(https)], { subscription: r.subscriptionId, success: 'General settings saved' });
            })
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}

function NewSlot({ r }: { r: Resource }) {
  const [name, setName] = useState('staging');
  const [clone, setClone] = useState(true);
  const { busy, run } = useAsync();
  const args = ['webapp', 'deployment', 'slot', 'create', '-g', r.resourceGroup, '-n', r.name, '--slot', name, ...(clone ? ['--configuration-source', r.name] : [])];
  return (
    <>
      <div className="pane-body">
        <Field label="Name" required help={`URL: https://${r.name}-${name}.azurewebsites.net`}>
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        <Checkbox checked={clone} onChange={setClone} label={`Clone configuration of ${r.name}`} />
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !name} onClick={() => run(async () => (await portalAction('Add Slot', args, { subscription: r.subscriptionId, success: `Slot ${name} created` })) && closePane())}>
          Add
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function Slots({ r }: { r: Resource }) {
  const s = useCloud();
  const plan = planOf(r, s);
  const sku = APP_SERVICE_SKUS.find((x) => x.name === plan?.sku?.name);
  const slots = slotsOf(r, s);
  const routing: Record<string, number> = r.data?.routing ?? {};
  const [swapFrom, setSwapFrom] = useState(slots[0] ? slots[0].name.split('/')[1] : '');
  const { busy, run } = useAsync();
  const [pct, setPct] = useState<Record<string, string>>(Object.fromEntries(slots.map((x) => [x.name.split('/')[1], String(routing[x.name.split('/')[1]] ?? 0)])));
  if (!sku?.slots) {
    return (
      <Callout kind="warn" title="Implementation slots are not available in this plan">
        The plan <b>{plan?.sku?.name}</b> does not support slots. Scale the plan to Standard (S1) or Premium (P1v3) for use.
      </Callout>
    );
  }
  const total = Object.values(pct).reduce((a, b) => a + Number(b || 0), 0);
  return (
    <>
      <p>Slots are live environments (e.g. <i>staging</i>) with its own host name. Spread in tagging, try it and then <b>swap it</b> with production without downtime.</p>
      <CommandBar
        items={[
          { label: 'Add Slot', icon: 'add', onClick: () => openPane({ title: 'Add Slot', render: () => <NewSlot r={r} /> }) },
          { label: 'Swap', icon: 'refresh', disabled: !slots.length, onClick: () => swapFrom && run(() => portalAction('Swap slots', ['webapp', 'deployment', 'slot', 'swap', '-g', r.resourceGroup, '-n', r.name, '--slot', swapFrom, '--target-slot', 'production'], { subscription: r.subscriptionId, success: `Swap ${swapFrom} Production completed` })) },
        ]}
      />
      <DataTable
        rows={[{ name: r.name, host: r.properties.defaultHostName, state: r.properties.state, prod: true } as any, ...slots.map((x) => ({ name: x.name, host: x.properties.defaultHostName, state: x.properties.state, prod: false, id: x.id }))]}
        rowKey={(x: any) => x.name}
        columns={[
          { key: 'n', title: 'Name', render: (x: any) => (x.prod ? <b>{x.name} (production)</b> : <a href={resourceHref(x.id)}>{x.name.split('/')[1]}</a>) },
          { key: 'h', title: 'Host', render: (x: any) => <a onClick={() => openUrl(`https://${x.host}`)}>{x.host}</a> },
          { key: 's', title: 'Status', render: (x: any) => <StatusPill status={x.state === 'Running' ? 'Running' : 'Stopped'} /> },
          { key: 'p', title: '% traffic', render: (x: any) => (x.prod ? `${Math.max(0, 100 - total)} %` : <input className="input" style={{ width: 70 }} value={pct[x.name.split('/')[1]] ?? '0'} onChange={(e) => setPct({ ...pct, [x.name.split('/')[1]]: e.target.value })} />) },
        ]}
      />
      <div className="row wrap" style={{ marginTop: 12, gap: 8 }}>
        <span>Swap</span>
        <div style={{ width: 180 }}>
          <Select value={swapFrom} onChange={setSwapFrom} options={slots.map((x) => x.name.split('/')[1])} />
        </div>
        <span>with production</span>
        <span className="spacer" />
        <button
          className="btn"
          disabled={busy}
          onClick={() => {
            const dist = Object.entries(pct).filter(([, v]) => Number(v) > 0);
            run(() => (dist.length ? portalAction('Traffic routing', ['webapp', 'traffic-routing', 'set', '-g', r.resourceGroup, '-n', r.name, '-d', ...dist.map(([k, v]) => `${k}=${v}`)], { subscription: r.subscriptionId, success: 'Updated traffic routing' }) : portalAction('Traffic routing', ['webapp', 'traffic-routing', 'clear', '-g', r.resourceGroup, '-n', r.name], { subscription: r.subscriptionId, success: 'All traffic goes to production' })));
          }}
        >
          Save % of traffic
        </button>
      </div>
    </>
  );
}

function SiteIdentity({ r }: { r: Resource }) {
  useCloud();
  const on = !!r.identity?.principalId;
  return (
    <>
      <p>With a the system-assigned managed identity, the application can access Key Vault, Storage or SQL without saving passwords. Then, assign a role (e.g. <i>Key Vault Secrets User</i>) in the destination resource.</p>
      <Props rows={[['Status', on ? 'Enabled' : 'Disabled'], ['Object (principal) ID', on ? <span className="mono">{r.identity!.principalId}</span> : '—']]} />
      <div className="btn-row" style={{ marginTop: 12 }}>
        {on ? (
          <button
            className="btn"
            onClick={async () => {
              if (await confirmDialog({ title: 'Disable identity', message: 'Identity and role assignments will be removed. References to Key Vault will no longer be resolved.', confirmText: 'Disable', danger: true }))
                await portalAction('Disable identity', ['webapp', 'identity', 'remove', ...wa(r)], { subscription: r.subscriptionId, success: 'Identity disabled' });
            }}
          >
            Disable
          </button>
        ) : (
          <button className="btn primary" onClick={() => portalAction('Enable managed identity', ['webapp', 'identity', 'assign', ...wa(r)], { subscription: r.subscriptionId, success: 'Identity assigned by the activated system' })}>
            Enable system-assigned identity
          </button>
        )}
      </div>
      <div style={{ marginTop: 14 }}>
        <CliBox cmd={`az webapp identity assign ${wa(r).join(' ')}`} />
      </div>
    </>
  );
}

function LogStream({ r }: { r: Resource }) {
  useCloud();
  useTick(2000);
  const logs: string[] = getState().resources.find((x) => x.id === r.id)?.data?.logs ?? [];
  return (
    <>
      <p className="muted">Application and platform records (shipping, deployments, rebooting). <code>az webapp log tail</code>.</p>
      <CodeBlock code={logs.length ? logs.slice(-200).join('\n') : 'Waiting for logs…'} maxHeight={520} />
    </>
  );
}

function ScaleUp({ r }: { r: Resource }) {
  useCloud();
  const [sel, setSel] = useState(r.sku?.name ?? 'B1');
  const [workers, setWorkers] = useState(String(r.sku?.capacity ?? 1));
  const { busy, run } = useAsync();
  const cur = APP_SERVICE_SKUS.find((x) => x.name === sel);
  const args = ['appservice', 'plan', 'update', '-g', r.resourceGroup, '-n', r.name, '--sku', sel, '--number-of-workers', workers];
  return (
    <>
      <p><b>Scale up</b> (scale up) changes the level of the plan: plus CPU/memory and functions (scores, automatic scaling). <b>Scale horizontally</b> (scale out) adds instances.</p>
      <DataTable
        rows={APP_SERVICE_SKUS}
        rowKey={(x) => x.name}
        onRowClick={(x) => setSel(x.name)}
        columns={[
          { key: 's', title: '', render: (x) => <input type="radio" checked={sel === x.name} readOnly /> },
          { key: 'n', title: 'Plan', render: (x) => <b>{x.name}</b> },
          { key: 'd', title: 'Description', render: (x) => x.description },
          { key: 'c', title: 'Cores / RAM', render: (x) => `${x.cores} / ${x.memoryGB} GB` },
          { key: 'sl', title: 'Slots', render: (x) => x.slots || '—' },
          { key: 'a', title: 'Autoscale', render: (x) => (x.autoscale ? 'Yes' : '—') },
          { key: 'p', title: 'Cost/month (1 instance)', render: (x) => formatMoney(x.pricePerHour * 730) },
        ]}
      />
      <div className="row wrap" style={{ marginTop: 12, gap: 10 }}>
        <span>Instances:</span>
        <input className="input" style={{ width: 80 }} value={workers} onChange={(e) => setWorkers(e.target.value)} />
        <span className="muted small">(maximum {cur?.maxWorkers})</span>
        <span className="spacer" />
        <button className="btn primary" disabled={busy} onClick={() => run(() => portalAction('Scale the plan', args, { subscription: r.subscriptionId, success: `Plan scaled to ${sel} × ${workers}` }))}>
          Apply
        </button>
      </div>
      <div style={{ marginTop: 12 }}>
        <CliBox cmd={cliText(args)} />
      </div>
    </>
  );
}

function PlanApps({ r }: { r: Resource }) {
  const s = useCloud();
  const apps = sitesOnPlan(r, s);
  return <DataTable rows={apps} rowKey={(x) => x.id} columns={[{ key: 'n', title: 'Name', render: (x) => <a href={resourceHref(x.id)}>{x.name}</a> }, { key: 's', title: 'Status', render: (x) => <StatusPill status={x.properties.state === 'Running' ? 'Running' : 'Stopped'} /> }, { key: 't', title: 'Type', render: (x) => (x.type.toLowerCase().endsWith('slots') ? 'Slot' : x.kind?.includes('functionapp') ? 'Function App' : 'Web App') }]} empty="There are no applications in this plan." />;
}

const siteCmd = (title: string, args: string[], r: Resource) => () => portalAction(title, args, { subscription: r.subscriptionId, success: `${title}: ${r.name}` });

const SITE: TypeBlade = {
  commands: (r) => [
    { label: 'Browse', icon: 'open', onClick: () => openUrl(`https://${r.properties.defaultHostName}`) },
    { label: 'Stop', icon: 'stop', disabled: r.properties.state !== 'Running', onClick: siteCmd('Stop application', ['webapp', 'stop', ...wa(r)], r) },
    { label: 'Start', icon: 'play', disabled: r.properties.state === 'Running', onClick: siteCmd('Start application', ['webapp', 'start', ...wa(r)], r) },
    { label: 'Restart', icon: 'restart', onClick: siteCmd('Restart application', ['webapp', 'restart', ...wa(r)], r) },
  ],
  Overview: SiteOverview,
  sections: [
    { id: 'deployment', label: 'Deployment Center', icon: 'rocket', group: 'Deployment', Comp: DeploymentCenter },
    { id: 'slots', label: 'Deployment slots', icon: 'branch', group: 'Deployment', Comp: Slots },
    { id: 'appsettings', label: 'Environment variables', icon: 'settings2', group: 'Configuration', Comp: AppSettings },
    { id: 'general', label: 'General settings', icon: 'settings2', group: 'Configuration', Comp: GeneralSettings },
    { id: 'identity', label: 'Identity', icon: 'key', group: 'Configuration', Comp: SiteIdentity },
    { id: 'logstream', label: 'Log stream', icon: 'activity', group: 'Monitoring', Comp: LogStream },
    { id: 'kudu', label: 'Advanced tools (Kudu)', icon: 'folder', group: 'Development tools', Comp: KuduFiles },
    { id: 'metrics', label: 'Metrics', icon: 'chart', group: 'Monitoring', Comp: MetricsSection },
  ],
  cli: (r) => [
    { label: 'Deploy a zip', cmd: `az webapp deploy ${wa(r).join(' ')} --src-path app.zip --type zip` },
    { label: 'Configure an Environment Variable', cmd: `az webapp config appsettings set ${wa(r).join(' ')} --settings GREETING="Hola"` },
    { label: 'Live log stream', cmd: `az webapp log tail ${wa(r).join(' ')}` },
  ],
};

export const WEB_BLADES: Record<string, TypeBlade> = {
  'microsoft.web/sites': SITE,
  'microsoft.web/sites/slots': { ...SITE, sections: SITE.sections!.filter((x) => x.id !== 'slots') },
  'microsoft.web/serverfarms': {
    Overview: ({ r }) => {
      const s = useCloud();
      const sku = APP_SERVICE_SKUS.find((x) => x.name === r.sku?.name);
      return (
        <Props
          rows={[
            ['Pricing tier', `${r.sku?.name} · ${sku?.description ?? ''}`],
            ['Instances', String(r.sku?.capacity ?? 1)],
            ['Operating system', r.properties.reserved ? 'Linux' : 'Windows'],
            ['Applications', String(sitesOnPlan(r, s).length)],
            ['Estimated cost', formatMoney((sku?.pricePerHour ?? 0) * 730 * (r.sku?.capacity ?? 1)) + ' / mes'],
          ]}
        />
      );
    },
    sections: [
      { id: 'apps', label: 'Applications', icon: 'webapp', group: 'Configuration', Comp: PlanApps },
      { id: 'scaleup', label: 'Scale up', icon: 'chart', group: 'Configuration', Comp: ScaleUp },
      { id: 'metrics', label: 'Metrics', icon: 'chart', group: 'Monitoring', Comp: MetricsSection },
    ],
    cli: (r) => [{ label: 'Scale to S1 (allow slots)', cmd: `az appservice plan update -g ${r.resourceGroup} -n ${r.name} --sku S1` }],
  },
};
