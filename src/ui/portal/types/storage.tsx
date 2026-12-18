// Blade de cuentas de almacenamiento: contenedores y blobs, claves, SAS, sitio web estático y redes.
import { useRef, useState } from 'react';
import type { Resource } from '../../../engine/types';
import { useCloud } from '../../hooks';
import { openPane, closePane } from '../../uiStore';
import { Callout, CliBox, CodeBlock, CommandBar, CopyButton, DataTable, Field, Select, TextInput, Checkbox, confirmDialog, useAsync } from '../../components/common';
import { portalAction, cliText, az } from '../../portalCli';
import { containersOf, type ContainerItem } from '../../../engine/services/storage';
import { formatBytes, relTime } from '../../../engine/util';
import { openUrl } from '../../terminal/controller';
import type { TypeBlade } from './shared';
import { MetricsSection, Props, gn } from './shared';

const keyAuth = (r: Resource) => ['--account-name', r.name, '--auth-mode', 'key'];

function NewContainer({ r }: { r: Resource }) {
  const [name, setName] = useState('');
  const [access, setAccess] = useState('off');
  const { busy, run } = useAsync();
  const args = ['storage', 'container', 'create', '-n', name, '--public-access', access, ...keyAuth(r)];
  return (
    <>
      <div className="pane-body">
        <Field label="Name" required help="3-63 characters: lowercase, numbers and scripts.">
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        <Field label="Level of anonymous access">
          <Select
            value={access}
            onChange={setAccess}
            options={[
              { value: 'off', label: 'Private (no anonymous access)' },
              { value: 'blob', label: 'Blob (anonymous reading access only for blobs)' },
              { value: 'container', label: 'Container (anonymous reading of containers and blobs)' },
            ]}
          />
        </Field>
        {access !== 'off' && !r.properties.allowBlobPublicAccess ? <Callout kind="warn">The account has anonymous access to blobs ("Allow anonymous blob access" in Settings) disabled. The creation will fail until you enable it.</Callout> : null}
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !name} onClick={() => run(async () => (await portalAction('Create container', args, { subscription: r.subscriptionId, success: `Container ${name} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function ContainerView({ r, c, onBack }: { r: Resource; c: ContainerItem; onBack: () => void }) {
  useCloud();
  const fileRef = useRef<HTMLInputElement>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [view, setView] = useState<string | null>(null);
  const blobs = Object.entries(c.blobs).map(([name, b]) => ({ name, ...b }));
  const blobUrl = (n: string) => `https://${r.name}.blob.core.windows.net/${c.name}/${n}`;
  const upload = async (files: FileList) => {
    for (const f of Array.from(files)) {
      const text = await f.text();
      await portalAction('Upload blob', ['storage', 'blob', 'upload', '-c', c.name, '-n', f.name, '-f', `/home/portal/upload/${f.name}`, '--overwrite', ...keyAuth(r)], { files: { [`upload/${f.name}`]: text }, subscription: r.subscriptionId, success: `Blob ${f.name} uploaded` });
    }
  };
  const del = async () => {
    if (!(await confirmDialog({ title: 'Remove blobs', message: `Delete ${sel.length} blob(s)?`, confirmText: 'Delete', danger: true }))) return;
    for (const n of sel) await portalAction('Remove blob', ['storage', 'blob', 'delete', '-c', c.name, '-n', n, ...keyAuth(r)], { subscription: r.subscriptionId, quiet: true });
    setSel([]);
  };
  const viewed = view ? c.blobs[view] : null;
  return (
    <>
      <div className="row" style={{ marginBottom: 8 }}>
        <a onClick={onBack}>← Containers</a>
        <span className="muted">/ {c.name}</span>
        <span className="pill">{c.publicAccess === 'off' ? 'Private' : c.publicAccess === 'blob' ? 'Blob (anonymous)' : 'Container (anonymous)'}</span>
      </div>
      <CommandBar
        items={[
          { label: 'Load', icon: 'upload', onClick: () => fileRef.current?.click() },
          { label: 'Delete', icon: 'delete', disabled: !sel.length, onClick: del },
        ]}
      />
      <input ref={fileRef} type="file" multiple style={{ display: 'none' }} onChange={(e) => e.target.files && upload(e.target.files).then(() => (e.target.value = ''))} />
      <p className="muted small">Authentication method: access key (such as the portal when you have permission to list keys).</p>
      <DataTable
        rows={blobs}
        rowKey={(b) => b.name}
        selectable
        selected={sel}
        onSelect={setSel}
        columns={[
          { key: 'n', title: 'Name', render: (b) => <a onClick={() => setView(b.name)}>{b.name}</a>, sort: (b) => b.name },
          { key: 'm', title: 'Modified', render: (b) => relTime(b.lastModified) },
          { key: 't', title: 'Access level', render: (b) => b.tier },
          { key: 'ty', title: 'Content type', render: (b) => b.contentType },
          { key: 's', title: 'Size', render: (b) => formatBytes(b.size), sort: (b) => b.size },
        ]}
        empty="There are no blobs in this container. Use Load or az storage blob upload."
      />
      {view && viewed ? (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="row">
            <h3 style={{ margin: 0 }}>{view}</h3>
            <span className="spacer" />
            <button className="btn small" onClick={() => openUrl(blobUrl(view))}>
              Open URL in browser
            </button>
            <button className="btn small" onClick={() => setView(null)}>
              Close
            </button>
          </div>
          <div className="row small muted" style={{ margin: '6px 0 10px' }}>
            <span className="mono">{blobUrl(view)}</span>
            <CopyButton text={blobUrl(view)} />
          </div>
          {c.publicAccess === 'off' ? <Callout>The container is private: open the URL without a token SAS will return ResourceNotFound/PublicAccessNotPermitted. Generates a SAS in the "Shared access signature" section.</Callout> : null}
          <CodeBlock code={viewed.content.length > 20000 ? viewed.content.slice(0, 20000) + '\n...' : viewed.content} maxHeight={360} wrap />
        </div>
      ) : null}
    </>
  );
}

function FileShares({ r }: { r: Resource }) {
  useCloud();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('documentos');
  const [open, setOpen] = useState<string | null>(null);
  const { busy, run } = useAsync();
  const shares = Object.values<any>(r.data?.shares ?? {});
  const share = open ? r.data?.shares?.[open] : null;
  const args = ['storage', 'share', 'create', '-n', name, '--quota', '100', ...keyAuth(r)];
  const upload = async (files: FileList) => {
    for (const f of Array.from(files)) {
      const text = await f.text();
      await portalAction('Upload file', ['storage', 'file', 'upload', '-s', open!, '--source', `/home/portal/upload/${f.name}`, '--path', f.name, ...keyAuth(r)], { files: { [`upload/${f.name}`]: text }, subscription: r.subscriptionId, success: `File ${f.name} uploaded` });
    }
  };
  if (share) {
    return (
      <>
        <div className="row" style={{ marginBottom: 8 }}>
          <a onClick={() => setOpen(null)}>← File shares</a>
          <span className="muted">/ {share.name}</span>
        </div>
        <CommandBar items={[{ label: 'Load', icon: 'upload', onClick: () => fileRef.current?.click() }]} />
        <input ref={fileRef} type="file" multiple style={{ display: 'none' }} onChange={(e) => e.target.files && upload(e.target.files).then(() => (e.target.value = ''))} />
        <DataTable
          rows={Object.entries<any>(share.files).map(([n, f]) => ({ name: n, ...f }))}
          rowKey={(f) => f.name}
          columns={[
            { key: 'n', title: 'Name', render: (f) => f.name },
            { key: 's', title: 'Size', render: (f) => formatBytes(f.size ?? 0) },
            { key: 'm', title: 'Modified', render: (f) => relTime(f.lastModified) },
          ]}
          empty="This file share is empty."
        />
        <h3 className="section-title">Connect</h3>
        <p className="muted small">From a Linux VM is mounted by SMB 3 (port 445) with the account key:</p>
        <CodeBlock code={`mkdir -p /mnt/${share.name}\nsudo mount -t cifs //${r.name}.file.core.windows.net/${share.name} /mnt/${share.name} \\\n  -o username=${r.name},password=<clave>,serverino,vers=3.0`} />
      </>
    );
  }
  return (
    <>
      <Callout>Azure Files offers SMB/NFS shared folders managed: several VM (or your PC) can be mounted at once, as a serverless file server.</Callout>
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <div style={{ width: 240 }}>
          <TextInput value={name} onChange={setName} placeholder="File share name" />
        </div>
        <button className="btn primary" disabled={busy || !name} onClick={() => run(() => portalAction('Create file share', args, { subscription: r.subscriptionId, success: `Share ${name} created` }))}>
          + Share
        </button>
      </div>
      <DataTable
        rows={shares}
        rowKey={(x) => x.name}
        columns={[
          { key: 'n', title: 'Name', render: (x) => <a onClick={() => setOpen(x.name)}>{x.name}</a> },
          { key: 'q', title: 'Quota', render: (x) => `${x.quota} GiB` },
          { key: 'f', title: 'Files', render: (x) => Object.keys(x.files ?? {}).length },
          { key: 'm', title: 'Modified', render: (x) => relTime(x.lastModified) },
        ]}
        empty="No file shares."
      />
      <CliBox cmd={cliText(args)} />
    </>
  );
}

function StorageQueues({ r }: { r: Resource }) {
  useCloud();
  const [name, setName] = useState('tareas');
  const [sel, setSel] = useState<string>(Object.keys(r.data?.queues ?? {})[0] ?? '');
  const [msg, setMsg] = useState('procesar-pedido-1001');
  const { busy, run } = useAsync();
  const queues = Object.entries<any>(r.data?.queues ?? {}).map(([n, q]) => ({ name: n, ...q }));
  const q = r.data?.queues?.[sel];
  const args = ['storage', 'queue', 'create', '-n', name, ...keyAuth(r)];
  return (
    <>
      <Callout>Storage queues are the easiest and cheapest messaging (millions of messages up to 64 KB). For failed themes, filters, sessions or messages, use Service Bus.</Callout>
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <div style={{ width: 240 }}>
          <TextInput value={name} onChange={setName} placeholder="Queue name" />
        </div>
        <button
          className="btn primary"
          disabled={busy || !name}
          onClick={() =>
            run(async () => {
              if (await portalAction('Create queue', args, { subscription: r.subscriptionId, success: `Queue ${name} created` })) setSel(name);
            })
          }
        >
          + Queue
        </button>
      </div>
      <DataTable
        rows={queues}
        rowKey={(x) => x.name}
        onRowClick={(x) => setSel(x.name)}
        columns={[
          { key: 'n', title: 'Name', render: (x) => (x.name === sel ? <b>▸ {x.name}</b> : x.name) },
          { key: 'c', title: 'Messages', render: (x) => (x.messages ?? []).length },
          { key: 'u', title: 'URL', render: (x) => <span className="mono small">https://{r.name}.queue.core.windows.net/{x.name}</span> },
        ]}
        empty="No queues."
      />
      {q ? (
        <>
          <h3 className="section-title">Messages from {sel}</h3>
          <div className="row" style={{ gap: 8, marginBottom: 8 }}>
            <div style={{ width: 300 }}>
              <TextInput value={msg} onChange={setMsg} />
            </div>
            <button className="btn" disabled={!msg} onClick={() => portalAction('Add Message', ['storage', 'message', 'put', '-q', sel, '--content', msg, ...keyAuth(r)], { subscription: r.subscriptionId, success: 'Added message' })}>
              Add Message
            </button>
            <button className="btn" disabled={!q.messages?.length} onClick={() => portalAction('Remove from the queue', ['storage', 'message', 'get', '-q', sel, ...keyAuth(r)], { subscription: r.subscriptionId, success: 'Message removed from the queue' })}>
              Remove from the queue
            </button>
          </div>
          <DataTable
            rows={q.messages ?? []}
            rowKey={(m: any) => m.id}
            columns={[
              { key: 'id', title: 'Id.', render: (m: any) => <span className="mono small">{m.id.slice(0, 8)}</span> },
              { key: 'c', title: 'Message Text', render: (m: any) => m.content },
              { key: 'i', title: 'Insertion time', render: (m: any) => relTime(m.insertionTime) },
              { key: 'd', title: 'Dequeue count', render: (m: any) => m.dequeueCount ?? 0 },
            ]}
            empty="The queue is empty."
          />
        </>
      ) : null}
    </>
  );
}

function Containers({ r }: { r: Resource }) {
  useCloud();
  const [open, setOpen] = useState<string | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const cs = Object.values(containersOf(r));
  const cur = open ? cs.find((c) => c.name === open) : undefined;
  if (cur) return <ContainerView r={r} c={cur} onBack={() => setOpen(null)} />;
  const del = async () => {
    if (!(await confirmDialog({ title: 'Remove Containers', message: `Delete ${sel.join(', ')} and all the blobs in it?`, confirmText: 'Delete', danger: true }))) return;
    for (const n of sel) await portalAction('Remove container', ['storage', 'container', 'delete', '-n', n, ...keyAuth(r)], { subscription: r.subscriptionId, quiet: true });
    setSel([]);
  };
  return (
    <>
      <CommandBar
        items={[
          { label: 'Container', icon: 'add', onClick: () => openPane({ title: 'New container', render: () => <NewContainer r={r} /> }) },
          { label: 'Delete', icon: 'delete', disabled: !sel.length, onClick: del },
        ]}
      />
      <DataTable
        rows={cs}
        rowKey={(c) => c.name}
        selectable
        selected={sel}
        onSelect={setSel}
        columns={[
          { key: 'n', title: 'Name', render: (c) => <a onClick={() => setOpen(c.name)}>{c.name}</a>, sort: (c) => c.name },
          { key: 'm', title: 'Last modified', render: (c) => relTime(c.lastModified) },
          { key: 'a', title: 'Anonymous access', render: (c) => (c.publicAccess === 'off' ? 'Private' : c.publicAccess === 'blob' ? 'Blob' : 'Container') },
          { key: 'b', title: 'Blobs', render: (c) => Object.keys(c.blobs).length },
        ]}
        empty="No containers."
      />
    </>
  );
}

function AccessKeys({ r }: { r: Resource }) {
  useCloud();
  const [show, setShow] = useState(false);
  const keys: { keyName: string; value: string }[] = r.data?.keys ?? [];
  const cs = (k: string) => `DefaultEndpointsProtocol=https;AccountName=${r.name};AccountKey=${k};EndpointSuffix=core.windows.net`;
  return (
    <>
      <Callout kind="warn">Access keys give full control over account data. Save them in Key Vault and rotate them periodically; better yet, use Microsoft Entra ID (data rolls) or managed identities.</Callout>
      <div className="btn-row" style={{ marginBottom: 12 }}>
        <button className="btn" onClick={() => setShow(!show)}>
          {show ? 'Hide' : 'Show'} keys
        </button>
      </div>
      {keys.map((k) => (
        <div key={k.keyName} className="card" style={{ marginBottom: 12 }}>
          <div className="row">
            <h3 style={{ margin: 0 }}>{k.keyName}</h3>
            <span className="spacer" />
            <button
              className="btn small"
              onClick={async () => {
                if (await confirmDialog({ title: `Rotate ${k.keyName}`, message: 'Applications using this key will stop working until you update their settings.', confirmText: 'Rotate key' }))
                  await portalAction('Rotate key', ['storage', 'account', 'keys', 'renew', ...gn(r).map((x) => (x === '-n' ? '--account-name' : x)), '--key', k.keyName === 'key1' ? 'primary' : 'secondary'], { subscription: r.subscriptionId, success: `${k.keyName} regenerated` });
              }}
            >
              Rotate key
            </button>
          </div>
          <Field stack label="Key">
            <div className="row">
              <input className="input mono" readOnly value={show ? k.value : '•'.repeat(40)} />
              <CopyButton text={k.value} />
            </div>
          </Field>
          <Field stack label="Connection string">
            <div className="row">
              <input className="input mono" readOnly value={show ? cs(k.value) : '•'.repeat(60)} />
              <CopyButton text={cs(k.value)} />
            </div>
          </Field>
        </div>
      ))}
    </>
  );
}

function Sas({ r }: { r: Resource }) {
  const [perms, setPerms] = useState<Record<string, boolean>>({ r: true, l: true, w: false, d: false, c: false });
  const [hours, setHours] = useState('8');
  const [container, setContainer] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const { busy, run } = useAsync();
  const expiry = new Date(Date.now() + Number(hours) * 3600000).toISOString().slice(0, 16) + 'Z';
  const p = ['r', 'w', 'd', 'l', 'c'].filter((x) => perms[x]).join('');
  const args = container
    ? ['storage', 'container', 'generate-sas', '-n', container, '--permissions', p, '--expiry', expiry, '--https-only', ...keyAuth(r).slice(0, 2), '-o', 'tsv']
    : ['storage', 'account', 'generate-sas', '--account-name', r.name, '--services', 'b', '--resource-types', 'sco', '--permissions', p, '--expiry', expiry, '--https-only', '-o', 'tsv'];
  const cs = Object.keys(containersOf(r));
  return (
    <>
      <p>A shared access signature (SAS) is a token that grants limited access (permissions and expiration) without sharing the account key.</p>
      <Field label="Scope">
        <Select value={container} onChange={setContainer} options={[{ value: '', label: 'Account (all containers)' }, ...cs.map((c) => ({ value: c, label: `Container: ${c}` }))]} />
      </Field>
      <Field label="Permissions">
        <div className="row wrap">
          {[
            ['r', 'Read'],
            ['l', 'List'],
            ['w', 'Write'],
            ['c', 'Create'],
            ['d', 'Delete'],
          ].map(([k, l]) => (
            <Checkbox key={k} checked={!!perms[k]} onChange={(v) => setPerms({ ...perms, [k]: v })} label={l} />
          ))}
        </div>
      </Field>
      <Field label="Expiration (hours from now)">
        <TextInput value={hours} onChange={setHours} />
      </Field>
      <CliBox cmd={cliText(args)} />
      <div className="btn-row" style={{ margin: '12px 0' }}>
        <button
          className="btn primary"
          disabled={busy || !p}
          onClick={() =>
            run(async () => {
              const res = await az(args, { subscription: r.subscriptionId });
              setResult(res.code === 0 ? res.out.trim().replace(/^"|"$/g, '') : `Error: ${res.err}`);
            })
          }
        >
          Generate SAS and connection string
        </button>
      </div>
      {result ? (
        <>
          <Field stack label="SAS token">
            <div className="row">
              <input className="input mono" readOnly value={result} />
              <CopyButton text={result} />
            </div>
          </Field>
          <Field stack label={`URL for ${container ? 'container' : 'Blob service'} with SAS`}>
            <div className="row">
              <input className="input mono" readOnly value={`https://${r.name}.blob.core.windows.net/${container ? container + '?restype=container&comp=list&' : '?'}${result}`} />
              <CopyButton text={`https://${r.name}.blob.core.windows.net/${container ? container + '?restype=container&comp=list&' : '?'}${result}`} />
            </div>
          </Field>
        </>
      ) : null}
    </>
  );
}

function StaticWebsite({ r }: { r: Resource }) {
  useCloud();
  const sw = r.data?.staticWebsite ?? { enabled: false };
  const [index, setIndex] = useState(sw.indexDocument ?? 'index.html');
  const [err404, setErr404] = useState(sw.errorDocument404Path ?? '');
  const { busy, run } = useAsync();
  const args = ['storage', 'blob', 'service-properties', 'update', '--account-name', r.name, '--static-website', '--index-document', index, ...(err404 ? ['--404-document', err404] : []), '--auth-mode', 'key'];
  const url = r.properties.primaryEndpoints?.web;
  return (
    <>
      <p>Hosts a static web (HTML, CSS, JavaScript, images) directly from storage. Files are uploaded to the special container <code>$web</code>.</p>
      <Props
        rows={[
          ['Status', sw.enabled ? <span className="pill ok">Enabled</span> : <span className="pill">Disabled</span>],
          ['Primary endpoint', sw.enabled ? <a onClick={() => openUrl(url)}>{url}</a> : '—'],
        ]}
      />
      <div style={{ maxWidth: 760, marginTop: 14 }}>
        <Field label="Index document name">
          <TextInput value={index} onChange={setIndex} />
        </Field>
        <Field label="Error document path">
          <TextInput value={err404} onChange={setErr404} placeholder="404.html" />
        </Field>
      </div>
      <div className="btn-row">
        <button className="btn primary" disabled={busy} onClick={() => run(() => portalAction('Enable static website', args, { subscription: r.subscriptionId, success: 'Static website enabled' }))}>
          {sw.enabled ? 'Save' : 'Enable'}
        </button>
        {sw.enabled ? (
          <button className="btn" onClick={() => portalAction('Disable static website', ['storage', 'blob', 'service-properties', 'update', '--account-name', r.name, '--static-website', 'false', '--auth-mode', 'key'], { subscription: r.subscriptionId })}>
            Disable
          </button>
        ) : null}
      </div>
      <div style={{ marginTop: 16 }}>
        <CliBox cmd={`az storage blob upload-batch --account-name ${r.name} -s ./mi-web -d '$web' --auth-mode key`} />
      </div>
    </>
  );
}

function Configuration({ r }: { r: Resource }) {
  useCloud();
  const [publicBlob, setPublicBlob] = useState(!!r.properties.allowBlobPublicAccess);
  const [sharedKey, setSharedKey] = useState(r.properties.allowSharedKeyAccess !== false);
  const [tier, setTier] = useState(r.properties.accessTier ?? 'Hot');
  const [sku, setSku] = useState(r.sku?.name ?? 'Standard_LRS');
  const { busy, run } = useAsync();
  const args = ['storage', 'account', 'update', ...gn(r), '--allow-blob-public-access', String(publicBlob), '--allow-shared-key-access', String(sharedKey), ...(tier ? ['--access-tier', tier] : []), '--sku', sku];
  return (
    <div style={{ maxWidth: 860 }}>
      <Field label="Redundancy" help="LRS stores local copies. ZRS uses three zones. GRS adds a second region. RA-GRS allows reads there too.">
        <Select value={sku} onChange={setSku} options={['Standard_LRS', 'Standard_ZRS', 'Standard_GRS', 'Standard_RAGRS', 'Standard_GZRS', 'Standard_RAGZRS', 'Premium_LRS']} />
      </Field>
      <Field label="Default access tier" help="Hot suits frequent reads. Cool and Cold trade lower storage costs for higher access costs.">
        <Select
          value={tier}
          onChange={setTier}
          options={[
            { value: 'Hot', label: 'Hot' },
            { value: 'Cool', label: 'Cool' },
            { value: 'Cold', label: 'Cold' },
          ]}
        />
      </Field>
      <Field label="Allow anonymous blob access">
        <Checkbox checked={publicBlob} onChange={setPublicBlob} label={publicBlob ? 'Enabled' : 'Disabled'} />
      </Field>
      <Field label="Allow storage account key access">
        <Checkbox checked={sharedKey} onChange={setSharedKey} label={sharedKey ? 'Enabled' : 'Disabled (Entra ID only)'} />
      </Field>
      <CliBox cmd={cliText(args)} />
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy} onClick={() => run(() => portalAction('Update configuration', args, { subscription: r.subscriptionId, success: 'Configuration saved' }))}>
          Save
        </button>
      </div>
    </div>
  );
}

function Networking({ r }: { r: Resource }) {
  useCloud();
  const rules = r.properties.networkRuleSet ?? { defaultAction: 'Allow', ipRules: [] };
  const [ip, setIp] = useState('20.31.118.42');
  return (
    <>
      <Field label="Public network access">
        <Select
          value={rules.defaultAction === 'Allow' ? 'all' : 'selected'}
          onChange={(v) => portalAction('Update network rules', ['storage', 'account', 'update', ...gn(r), '--default-action', v === 'all' ? 'Allow' : 'Deny'], { subscription: r.subscriptionId, success: 'Updated network rules' })}
          options={[
            { value: 'all', label: 'Enabled from all networks' },
            { value: 'selected', label: 'Enabled from selected virtual networks and IP addresses' },
          ]}
        />
      </Field>
      {rules.defaultAction === 'Deny' ? (
        <>
          <h3 className="section-title">Firewall address ranges</h3>
          <DataTable rows={rules.ipRules ?? []} rowKey={(x: any) => x.value ?? x.ipAddressOrRange} columns={[{ key: 'v', title: 'Address: IP or CIDR', render: (x: any) => <span className="mono">{x.value ?? x.ipAddressOrRange}</span> }]} empty="No rules: access is only allowed from trusted services." />
          <div className="row" style={{ marginTop: 10, gap: 8 }}>
            <input className="input mono" style={{ maxWidth: 220 }} value={ip} onChange={(e) => setIp(e.target.value)} />
            <button className="btn" onClick={() => portalAction('Add IP Rule', ['storage', 'account', 'network-rule', 'add', '--account-name', r.name, '-g', r.resourceGroup, '--ip-address', ip], { subscription: r.subscriptionId, success: `IP ${ip} allowed` })}>
              Add IP address
            </button>
            <span className="muted small">Cloud Shell IP address (20.31.118.42)</span>
          </div>
        </>
      ) : null}
    </>
  );
}

export const STORAGE_BLADES: Record<string, TypeBlade> = {
  'microsoft.storage/storageaccounts': {
    Overview: ({ r }) => (
      <div className="grid2">
        <div>
          <h3 className="section-title">Properties</h3>
          <Props
            rows={[
              ['Performance', r.sku?.tier ?? 'Standard'],
              ['Replication', r.sku?.name?.split('_')[1]],
              ['Account type', r.kind],
              ['Access level', r.properties.accessTier ?? '—'],
              ['Anonymous access to blobs', r.properties.allowBlobPublicAccess ? 'Enabled' : 'Disabled'],
              ['Minimum TLS', r.properties.minimumTlsVersion],
            ]}
          />
        </div>
        <div>
          <h3 className="section-title">Endpoints</h3>
          <Props
            rows={[
              ['Blob', <span className="mono small">{r.properties.primaryEndpoints?.blob}</span>],
              ['File', <span className="mono small">{r.properties.primaryEndpoints?.file}</span>],
              ['Queue', <span className="mono small">{r.properties.primaryEndpoints?.queue}</span>],
              ['Static website', r.data?.staticWebsite?.enabled ? <a onClick={() => openUrl(r.properties.primaryEndpoints?.web)}>{r.properties.primaryEndpoints?.web}</a> : 'Disabled'],
              ['Containers', String(Object.keys(containersOf(r)).length)],
            ]}
          />
        </div>
      </div>
    ),
    sections: [
      { id: 'containers', label: 'Containers', icon: 'folder', group: 'Data storage', Comp: Containers },
      { id: 'shares', label: 'File shares', icon: 'folder', group: 'Data storage', Comp: FileShares },
      { id: 'queues', label: 'Queues', icon: 'file', group: 'Data storage', Comp: StorageQueues },
      { id: 'keys', label: 'Access keys', icon: 'key', group: 'Security and networking', Comp: AccessKeys },
      { id: 'sas', label: 'Shared access signature', icon: 'link', group: 'Security and networking', Comp: Sas },
      { id: 'networking', label: 'Networking', icon: 'network', group: 'Security and networking', Comp: Networking },
      { id: 'static', label: 'Static website', icon: 'cloud', group: 'Data management', Comp: StaticWebsite },
      { id: 'config', label: 'Configuration', icon: 'settings2', group: 'Configuration', Comp: Configuration },
      { id: 'metrics', label: 'Metrics', icon: 'chart', group: 'Monitoring', Comp: MetricsSection },
    ],
    cli: (r) => [
      { label: 'Create a container (with your ID login identity)', cmd: `az storage container create --account-name ${r.name} -n data --auth-mode login` },
      { label: 'Upload a File', cmd: `az storage blob upload --account-name ${r.name} -c data -f ./file.txt -n file.txt --auth-mode login` },
      { label: 'List blobs in table format', cmd: `az storage blob list --account-name ${r.name} -c data --auth-mode login -o table` },
    ],
  },
};
