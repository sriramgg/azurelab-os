// Blades de datos y seguridad: Key Vault, servidores y bases de datos de Azure SQL.
import { useState } from 'react';
import type { Resource } from '../../../engine/types';
import { useCloud, resourceHref } from '../../hooks';
import { openPane, closePane } from '../../uiStore';
import { Callout, CliBox, CodeBlock, CommandBar, CopyButton, DataTable, Field, TextInput, Checkbox, confirmDialog, useAsync, Select } from '../../components/common';
import { portalAction, cliText } from '../../portalCli';
import { kvAllowed } from '../../../engine/services/keyvault';
import { connect, execSql, formatSqlResults } from '../../../engine/services/sql';
import { databasesOf, firewallRulesOf } from '../../../engine/providers/sql';
import { portalPrincipal, getState } from '../../../engine/store';
import { principalDisplay } from '../../../engine/services/identity';
import { relTime, formatDate } from '../../../engine/util';
import type { TypeBlade } from './shared';
import { MetricsSection, Props, gn } from './shared';
import { Icon } from '../../components/Icons';

// ---------------------------------------------------------------- Key Vault

function NewSecret({ r }: { r: Resource }) {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const { busy, run } = useAsync();
  const args = ['keyvault', 'secret', 'set', '--vault-name', r.name, '-n', name, '--value', value];
  return (
    <>
      <div className="pane-body">
        <Field label="Name" required help="Letters, numbers and scripts (1-127 characters).">
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        <Field label="Value of secrecy" required>
          <TextInput value={value} onChange={setValue} type="password" />
        </Field>
        <CliBox cmd={cliText(args.map((a) => (a === value && value ? '<valor>' : a)))} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !name || !value} onClick={() => run(async () => (await portalAction('Create Secret', args, { subscription: r.subscriptionId, success: `Secret ${name} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function Secrets({ r }: { r: Resource }) {
  useCloud();
  const me = portalPrincipal();
  const canList = kvAllowed(r, me, 'list');
  const canGet = kvAllowed(r, me, 'get');
  const [shown, setShown] = useState<Record<string, string>>({});
  const secrets = Object.entries<any>(r.data?.secrets ?? {}).filter(([, v]) => !v.deleted);
  const deleted = Object.entries<any>(r.data?.secrets ?? {}).filter(([, v]) => v.deleted);
  if (!canList) {
    return (
      <>
        <CommandBar items={[{ label: 'Generate or import', icon: 'add', onClick: () => openPane({ title: 'Create a secret', render: () => <NewSecret r={r} /> }) }]} />
        <Callout kind="bad" title={r.properties.enableRbacAuthorization ? 'You are not authorized to view this content.' : "The 'List' operation is not enabled in the access directive of this key store."}>
          {r.properties.enableRbacAuthorization ? (
            <>
              This warehouse uses the permission model <b>Azure Role-Based Access Control</b>. Owner gives permissions on the <i>resource</i>but not about the <i>data</i>: assign the role <b>Key Vault Secrets Officer</b> In Access Control (IAM) of the warehouse.
            </>
          ) : (
            <>Add a login directive for your user with secret permissions (Get, List, Set...) in the section <b>Access policies</b>.</>
          )}
        </Callout>
      </>
    );
  }
  const reveal = async (name: string) => {
    const res = await portalAction('Show Secret', ['keyvault', 'secret', 'show', '--vault-name', r.name, '-n', name], { subscription: r.subscriptionId, quiet: true });
    if (res?.json) setShown({ ...shown, [name]: res.json.value });
  };
  return (
    <>
      <CommandBar items={[{ label: 'Generate or import', icon: 'add', onClick: () => openPane({ title: 'Create a secret', render: () => <NewSecret r={r} /> }) }]} />
      <DataTable
        rows={secrets}
        rowKey={([n]) => n}
        columns={[
          { key: 'n', title: 'Name', render: ([n]) => <b>{n}</b> },
          { key: 's', title: 'Status', render: ([, v]) => (v.versions[v.versions.length - 1]?.enabled === false ? <span className="pill bad">Disabled</span> : <span className="pill ok">Enabled</span>) },
          { key: 'v', title: 'Versions', render: ([, v]) => v.versions.length },
          { key: 'm', title: 'Updated', render: ([, v]) => relTime(v.versions[v.versions.length - 1]?.created ?? v.versions[v.versions.length - 1]?.attributes?.created ?? new Date().toISOString()) },
          {
            key: 'val',
            title: 'Value',
            render: ([n]) =>
              shown[n] !== undefined ? (
                <span className="row" style={{ gap: 6 }}>
                  <span className="mono">{shown[n]}</span>
                  <CopyButton text={shown[n]} />
                </span>
              ) : (
                <button className="btn small" disabled={!canGet} onClick={() => reveal(n)} title={canGet ? '' : 'No permission Get'}>
                  Show Value
                </button>
              ),
          },
          {
            key: 'x',
            title: '',
            render: ([n]) => (
              <button
                className="btn small"
                onClick={async () => {
                  if (await confirmDialog({ title: 'Remove Secret', message: `Delete ${n}? With the temporary removal enabled you will be able to recover it during the retention period.`, confirmText: 'Delete', danger: true }))
                    await portalAction('Remove Secret', ['keyvault', 'secret', 'delete', '--vault-name', r.name, '-n', n], { subscription: r.subscriptionId, success: `Secret ${n} deleted` });
                }}
              >
                Delete
              </button>
            ),
          },
        ]}
        empty="There are no secrets in this warehouse."
      />
      {deleted.length ? (
        <>
          <h3 className="section-title">Secrets removed (recoverable)</h3>
          <DataTable
            rows={deleted}
            rowKey={([n]) => n}
            columns={[
              { key: 'n', title: 'Name', render: ([n]) => n },
              { key: 'r', title: '', render: ([n]) => <button className="btn small" onClick={() => portalAction('Recover Secret', ['keyvault', 'secret', 'recover', '--vault-name', r.name, '-n', n], { subscription: r.subscriptionId, success: `Secret ${n} recovered` })}>Recover</button> },
            ]}
          />
        </>
      ) : null}
    </>
  );
}

function AccessConfig({ r }: { r: Resource }) {
  useCloud();
  const rbac = !!r.properties.enableRbacAuthorization;
  return (
    <>
      <p>Key Vault has two permission models for the data plane (secrets, keys and certificates):</p>
      <ul>
        <li>
          <b>Azure role-based access control (recommended)</b>: roles as <i>Key Vault Secrets User</i> u <i>Officer</i> assigned in IAM.
        </li>
        <li>
          <b>Vault access policy</b>: the legacy model, with user/application permissions defined in the warehouse itself.
        </li>
      </ul>
      <Props rows={[['Permission model', rbac ? 'Azure Role-Based Access Control' : 'Vault access policy'], ['Soft delete', 'Enabled (90 days)'], ['Purge protection', r.properties.enablePurgeProtection ? 'Enabled' : 'Disabled']]} />
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => portalAction('Change permission model', ['keyvault', 'update', '-n', r.name, '-g', r.resourceGroup, '--enable-rbac-authorization', String(!rbac)], { subscription: r.subscriptionId, success: 'Updated permission model' })}>
          Switch to {rbac ? 'access policies' : 'Azure RBAC'}
        </button>
      </div>
    </>
  );
}

function AccessPolicies({ r }: { r: Resource }) {
  const s = useCloud();
  const [who, setWho] = useState('');
  const [perms, setPerms] = useState<Record<string, boolean>>({ get: true, list: true, set: false, delete: false });
  const policies: any[] = r.properties.accessPolicies ?? [];
  if (r.properties.enableRbacAuthorization) return <Callout>This store uses Azure RBAC: access directives do not apply. Use Access Control (IAM).</Callout>;
  const candidates = [...s.users.map((u) => ({ id: u.id, label: `${u.displayName} (${u.userPrincipalName})` })), ...s.servicePrincipals.map((x) => ({ id: x.id, label: `${x.displayName} (${x.servicePrincipalType === 'ManagedIdentity' ? 'managed identity' : 'implementation'})` }))];
  const p = Object.keys(perms).filter((k) => perms[k]);
  const args = ['keyvault', 'set-policy', '-n', r.name, '--object-id', who, '--secret-permissions', ...p];
  return (
    <>
      <DataTable
        rows={policies}
        rowKey={(x) => x.objectId}
        columns={[
          { key: 'n', title: 'Name', render: (x) => principalDisplay(x.objectId).name },
          { key: 't', title: 'Type', render: (x) => principalDisplay(x.objectId).type },
          { key: 'p', title: 'Secret permissions', render: (x) => (x.permissions?.secrets ?? []).join(', ') },
          { key: 'd', title: '', render: (x) => <button className="btn small" onClick={() => portalAction('Remove policy', ['keyvault', 'delete-policy', '-n', r.name, '--object-id', x.objectId], { subscription: r.subscriptionId, success: 'Policy deleted' })}>Delete</button> },
        ]}
        empty="No access policies."
      />
      <h3 className="section-title">Create an access policy</h3>
      <div style={{ maxWidth: 760 }}>
        <Field label="Principal">
          <Select value={who} onChange={setWho} options={[{ value: '', label: 'Selecciona...' }, ...candidates.map((c) => ({ value: c.id, label: c.label }))]} />
        </Field>
        <Field label="Secret permissions">
          <div className="row wrap">
            {['get', 'list', 'set', 'delete', 'recover', 'purge'].map((k) => (
              <Checkbox key={k} checked={!!perms[k]} onChange={(v) => setPerms({ ...perms, [k]: v })} label={k} />
            ))}
          </div>
        </Field>
        <CliBox cmd={cliText(args)} />
        <div className="btn-row" style={{ marginTop: 10 }}>
          <button className="btn primary" disabled={!who || !p.length} onClick={() => portalAction('Create access policy', args, { subscription: r.subscriptionId, success: 'Access policy created' })}>
            Create
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- SQL

function Firewall({ r }: { r: Resource }) {
  const s = useCloud();
  const rules = firewallRulesOf(r, s.resources);
  const [name, setName] = useState('ClientIPAddress');
  const [ip, setIp] = useState('20.31.118.42');
  const allowAzure = rules.some((x: Resource) => x.properties.startIpAddress === '0.0.0.0' && x.properties.endIpAddress === '0.0.0.0');
  const args = ['sql', 'server', 'firewall-rule', 'create', '-g', r.resourceGroup, '-s', r.name, '-n', name, '--start-ip-address', ip, '--end-ip-address', ip];
  return (
    <>
      <Callout>
        By default the server rejects all connections. Add firewall rules for your clients' IP. The IP of your simulated Cloud Shell is <b className="mono">20.31.118.42</b>.
      </Callout>
      <Checkbox
        checked={allowAzure}
        onChange={(v) =>
          v
            ? portalAction('Allow Azure services', ['sql', 'server', 'firewall-rule', 'create', '-g', r.resourceGroup, '-s', r.name, '-n', 'AllowAllWindowsAzureIps', '--start-ip-address', '0.0.0.0', '--end-ip-address', '0.0.0.0'], { subscription: r.subscriptionId, success: 'Azure services can access the server' })
            : portalAction('Remove access from Azure services', ['sql', 'server', 'firewall-rule', 'delete', '-g', r.resourceGroup, '-s', r.name, '-n', 'AllowAllWindowsAzureIps'], { subscription: r.subscriptionId })
        }
        label="Allow Azure services and resources to access this server"
      />
      <h3 className="section-title">Firewall rules</h3>
      <DataTable
        rows={rules}
        rowKey={(x: Resource) => x.id}
        columns={[
          { key: 'n', title: 'Rule name', render: (x: Resource) => x.name.split('/').pop() },
          { key: 'a', title: 'Start IP address', render: (x: Resource) => <span className="mono">{x.properties.startIpAddress}</span> },
          { key: 'b', title: 'End IP', render: (x: Resource) => <span className="mono">{x.properties.endIpAddress}</span> },
          { key: 'd', title: '', render: (x: Resource) => <button className="btn small" onClick={() => portalAction('Remove Firewall Rule', ['sql', 'server', 'firewall-rule', 'delete', '-g', r.resourceGroup, '-s', r.name, '-n', x.name.split('/').pop()!], { subscription: r.subscriptionId, success: 'Rule deleted' })}>Delete</button> },
        ]}
        empty="There are no rules: no one can connect from outside."
      />
      <div className="row wrap" style={{ marginTop: 10, gap: 8 }}>
        <input className="input" style={{ width: 200 }} value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input mono" style={{ width: 180 }} value={ip} onChange={(e) => setIp(e.target.value)} />
        <button className="btn" onClick={() => portalAction('Add Firewall Rule', args, { subscription: r.subscriptionId, success: `Rule ${name} created` })}>
          Add Rule
        </button>
      </div>
      <div style={{ marginTop: 10 }}>
        <CliBox cmd={cliText(args)} />
      </div>
    </>
  );
}

function Databases({ r }: { r: Resource }) {
  const s = useCloud();
  const dbs = databasesOf(r, s.resources);
  return (
    <>
      <CommandBar items={[{ label: 'Create Database', icon: 'add', onClick: () => (location.hash = `#/create/sql?server=${encodeURIComponent(r.id)}`) }]} />
      <DataTable
        rows={dbs}
        rowKey={(x: Resource) => x.id}
        columns={[
          { key: 'n', title: 'Name', render: (x: Resource) => <a href={resourceHref(x.id)}>{x.name.split('/').pop()}</a> },
          { key: 's', title: 'Status', render: (x: Resource) => <span className="pill ok">{x.properties.status ?? 'Online'}</span> },
          { key: 'p', title: 'Pricing tier', render: (x: Resource) => x.sku?.name },
        ]}
        empty="The server does not have databases."
      />
    </>
  );
}

function QueryEditor({ r }: { r: Resource }) {
  const server = getState().resources.find((x) => x.id.toLowerCase() === r.id.split('/databases/')[0].toLowerCase());
  const [user, setUser] = useState(server?.properties.administratorLogin ?? '');
  const [pw, setPw] = useState('');
  const [sql, setSql] = useState('SELECT name FROM sys.tables;');
  const [out, setOut] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const clientIp = '88.21.144.37';
  const run = () => {
    setErr(null);
    try {
      const conn = connect(`${server?.name}.database.windows.net`, r.name.split('/').pop(), user, pw, clientIp);
      setConnected(true);
      setOut(formatSqlResults(execSql(conn, sql)));
    } catch (e: any) {
      setErr(String(e?.message ?? e));
      setOut(null);
    }
  };
  return (
    <>
      <p>Database query editor (client: your browser, IP <span className="mono">{clientIp}</span>). Log in with SQL Server authentication.</p>
      {!connected ? (
        <div style={{ maxWidth: 520 }}>
          <Field label="Login">
            <TextInput value={user} onChange={setUser} />
          </Field>
          <Field label="Password">
            <TextInput value={pw} onChange={setPw} type="password" onEnter={run} />
          </Field>
        </div>
      ) : null}
      <Field stack label="Query">
        <textarea className="textarea" rows={6} value={sql} onChange={(e) => setSql(e.target.value)} />
      </Field>
      <div className="btn-row">
        <button className="btn primary" onClick={run}>
          Run
        </button>
        {connected ? (
          <button className="btn" onClick={() => setConnected(false)}>
            Logout
          </button>
        ) : null}
      </div>
      {err ? (
        <div style={{ marginTop: 12 }}>
          <Callout kind="bad" title="Error">
            <div style={{ whiteSpace: 'pre-wrap' }}>{err}</div>
            {/not allowed to access the server/i.test(err) ? (
              <div style={{ marginTop: 8 }}>
                <button className="btn small" onClick={() => server && portalAction('Allow IP client', ['sql', 'server', 'firewall-rule', 'create', '-g', server.resourceGroup, '-s', server.name, '-n', 'ClientIP-Portal', '--start-ip-address', clientIp, '--end-ip-address', clientIp], { subscription: server.subscriptionId, success: `IP ${clientIp} allowed in the firewall` })}>
                  Allow IP {clientIp} in the server firewall
                </button>
              </div>
            ) : null}
          </Callout>
        </div>
      ) : null}
      {out !== null ? (
        <div style={{ marginTop: 12 }}>
          <CodeBlock code={out || '(0 rows)'} />
        </div>
      ) : null}
    </>
  );
}

function ConnectionStrings({ r }: { r: Resource }) {
  const server = r.id.split('/databases/')[0].split('/').pop();
  const db = r.name.split('/').pop();
  const ado = `Server=tcp:${server}.database.windows.net,1433;Initial Catalog=${db};Persist Security Info=False;User ID={your_username};Password={your_password};MultipleActiveResultSets=False;Encrypt=True;TrustServerCertificate=False;Connection Timeout=30;`;
  return (
    <>
      <Field stack label="ADO.NET (SQL authentication)">
        <CodeBlock code={ado} wrap />
      </Field>
      <Field stack label="sqlcmd (Cloud Shell)">
        <CliBox cmd={`sqlcmd -S ${server}.database.windows.net -d ${db} -U <username> -P '<password>' -Q "SELECT 1"`} />
      </Field>
    </>
  );
}

export const DATA_BLADES: Record<string, TypeBlade> = {
  'microsoft.keyvault/vaults': {
    Overview: ({ r }) => {
      useCloud();
      const canList = kvAllowed(r, portalPrincipal(), 'list');
      return (
        <>
          <div className="row" style={{ gap: 8, marginBottom: 12 }}>
            <span className="mono small">{r.properties.vaultUri}</span>
            <CopyButton text={r.properties.vaultUri} label="Copy URI" />
          </div>
          {r.properties.enableRbacAuthorization && !canList ? (
            <Callout kind="warn" title="You still can't see the secrets of this warehouse.">
              The warehouse uses Azure's RBAC. To manage secrets you need the role <b>Key Vault Secrets Officer</b> (or <i>Key Vault Administrator</i>) in <a href={resourceHref(r.id, 'iam')}>Access control (IAM)</a>: being Owner is not enough.
            </Callout>
          ) : null}
          <div className="grid3">
            {[
              ['secrets', 'key', 'Secrets', 'Passwords, connection strings and tokens that read your apps.'],
              ['accessconfig', 'settings2', 'Access configuration', 'Azure\'s RBAC or warehouse access directives.'],
              ['iam', 'people', 'Access control (IAM)', 'Who can manage the warehouse and read its secrets.'],
            ].map(([id, icon, title, desc]) => (
              <a key={id} className="card" href={resourceHref(r.id, id)} style={{ color: 'var(--text)', textDecoration: 'none' }}>
                <div className="row" style={{ gap: 8 }}>
                  <Icon name={icon} style={{ color: 'var(--accent)' }} />
                  <b>{title}</b>
                </div>
                <div className="muted small" style={{ marginTop: 4 }}>
                  {desc}
                </div>
              </a>
            ))}
          </div>
        </>
      );
    },
    sections: [
      { id: 'secrets', label: 'Secrets', icon: 'key', group: 'Objects', Comp: Secrets },
      { id: 'accessconfig', label: 'Access configuration', icon: 'settings2', group: 'Configuration', Comp: AccessConfig },
      { id: 'policies', label: 'Access policies', icon: 'people', group: 'Configuration', Comp: AccessPolicies },
      { id: 'metrics', label: 'Metrics', icon: 'chart', group: 'Monitoring', Comp: MetricsSection },
    ],
    cli: (r) => [
      { label: 'Give you permission to manage secrets (model RBAC)', cmd: `az role assignment create --assignee $(az ad signed-in-user show --query id -o tsv) --role "Key Vault Secrets Officer" --scope $(az keyvault show -n ${r.name} --query id -o tsv)` },
      { label: 'Create a secret', cmd: `az keyvault secret set --vault-name ${r.name} -n DbPassword --value "S3cr3t0!"` },
      { label: 'Read a secret', cmd: `az keyvault secret show --vault-name ${r.name} -n DbPassword --query value -o tsv` },
    ],
  },
  'microsoft.sql/servers': {
    Overview: ({ r }) => {
      const s = useCloud();
      return (
        <Props
          rows={[
            ['Server name', <span className="mono">{r.properties.fullyQualifiedDomainName}</span>],
            ['Administrator of SQL', r.properties.administratorLogin],
            ['Databases', String(databasesOf(r, s.resources).length)],
            ['Firewall rules', String(firewallRulesOf(r, s.resources).length)],
            ['Version', r.properties.version ?? '12.0'],
          ]}
        />
      );
    },
    sections: [
      { id: 'databases', label: 'SQL databases', icon: 'file', group: 'Configuration', Comp: Databases },
      { id: 'networking', label: 'Networking', icon: 'network', group: 'Security', Comp: Firewall },
    ],
    cli: (r) => [{ label: 'Allow your IP of Cloud Shell', cmd: `az sql server firewall-rule create -g ${r.resourceGroup} -s ${r.name} -n cloudshell --start-ip-address $(curl -s ifconfig.me) --end-ip-address $(curl -s ifconfig.me)` }],
  },
  'microsoft.sql/servers/databases': {
    Overview: ({ r }) => (
      <Props
        rows={[
          ['Server', <a href={resourceHref(r.id.split('/databases/')[0])}>{r.id.split('/databases/')[0].split('/').pop()}</a>],
          ['Pricing tier', `${r.sku?.name} (${r.sku?.tier})`],
          ['Status', r.properties.status ?? 'Online'],
          ['Maximum size', r.properties.maxSizeBytes ? `${Math.round(r.properties.maxSizeBytes / 1024 ** 3)} GB` : '—'],
          ['Created', formatDate(r.createdAt)],
        ]}
      />
    ),
    sections: [
      { id: 'query', label: 'Query editor', icon: 'code', group: 'General', Comp: QueryEditor },
      { id: 'connstr', label: 'Connection strings', icon: 'link', group: 'Configuration', Comp: ConnectionStrings },
      { id: 'metrics', label: 'Metrics', icon: 'chart', group: 'Monitoring', Comp: MetricsSection },
    ],
  },
};

export const _gn = gn;
