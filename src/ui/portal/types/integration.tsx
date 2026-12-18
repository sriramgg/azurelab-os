// Blades de Azure DNS (zonas y conjuntos de registros) y Service Bus (colas, temas y explorador de mensajes).
import { useEffect, useState } from 'react';
import type { Resource } from '../../../engine/types';
import { useCloud, useRoute, resourceHref } from '../../hooks';
import { openPane, closePane, toast } from '../../uiStore';
import { CliBox, Callout, CommandBar, CopyButton, DataTable, Field, KeyValueEditor, Select, TextInput, Checkbox, confirmDialog, useAsync } from '../../components/common';
import { Icon } from '../../components/Icons';
import { portalAction, cliText, az, errorText } from '../../portalCli';
import { findResource } from '../../../engine/arm';
import { portalPrincipal } from '../../../engine/store';
import { ciEq } from '../../../engine/util';
import { recordSets, fqdnOf, type RecordSet } from '../../../engine/providers/dns';
import { resolveDns } from '../../../engine/services/net';
import { sbData, SB_SKUS } from '../../../engine/providers/servicebus';
import { sendMessage, peekMessages, receiveMessages, abandonFirst, type EntityRef } from '../../../engine/services/servicebus';
import type { SbMessage } from '../../../engine/providers/servicebus';
import type { TypeBlade } from './shared';
import { Props, gn } from './shared';

// ---------------------------------------------------------------- Azure DNS

const z = (r: Resource) => ['-g', r.resourceGroup, '-z', r.name];

function recordText(rs: RecordSet) {
  if (rs.type === 'MX') return rs.records.map((v) => `${v.split(' ')[0]} ${v.split(' ')[1]}`).join('\n');
  if (rs.type === 'TXT') return rs.records.map((v) => `"${v}"`).join('\n');
  return rs.records.join('\n');
}

function AddRecordSet({ zone }: { zone: Resource }) {
  const s = useCloud();
  const [name, setName] = useState('www');
  const [type, setType] = useState('A');
  const [ttl, setTtl] = useState('3600');
  const [value, setValue] = useState('');
  const [pref, setPref] = useState('10');
  const { busy, run } = useAsync();
  const ips = s.resources.filter((x) => ciEq(x.type, 'Microsoft.Network/publicIPAddresses') && x.properties.ipAddress);
  const sites = s.resources.filter((x) => ciEq(x.type, 'Microsoft.Web/sites'));
  const values = value
    .split(/[,\n]/)
    .map((v) => v.trim())
    .filter(Boolean);
  const rel = name.trim() || '@';
  const base = ['network', 'dns', 'record-set', type.toLowerCase()];
  const cmds: string[][] =
    type === 'CNAME'
      ? [[...base, 'set-record', ...z(zone), '-n', rel, '-c', values[0] ?? '', '--ttl', ttl]]
      : values.map((v) => {
          const opt = type === 'A' ? ['--ipv4-address', v] : type === 'AAAA' ? ['--ipv6-address', v] : type === 'TXT' ? ['--value', v] : ['--exchange', v, '--preference', pref];
          return [...base, 'add-record', ...z(zone), '-n', rel, ...opt, '--ttl', ttl];
        });
  const help: Record<string, string> = {
    A: 'One or more IPv4 addresses separated by commas. Example: the public IP of a VM.',
    AAAA: 'IPv6 addresses separated by commas.',
    CNAME: 'DNS name of destination (alias). Example: miapp.azurewebsites.net. A CNAME cannot live with other records of the same name or be at the top (@).',
    TXT: 'Free text. Used to verify the ownership of a domain (asuid.www) or for SPF.',
    MX: 'Mail server that receives messages from the domain, e.g. mail.contoso-lab.com.',
  };
  return (
    <>
      <div className="pane-body">
        <Field label="Name" help={`FQDN resulting: ${fqdnOf(zone, rel)} · Use @ for the domain itself.`}>
          <TextInput value={name} onChange={setName} autoFocus mono />
        </Field>
        <Field label="Type">
          <Select
            value={type}
            onChange={(v) => {
              setType(v);
              setValue('');
            }}
            options={[
              { value: 'A', label: 'A: IPv4 address' },
              { value: 'AAAA', label: 'AAAA: IPv6 address' },
              { value: 'CNAME', label: 'CNAME: alias another name' },
              { value: 'MX', label: 'MX: mail exchanger' },
              { value: 'TXT', label: 'TXT: text' },
            ]}
          />
        </Field>
        <Field label="TTL (seconds)" help="How long can the DNS solution be cached.">
          <TextInput value={ttl} onChange={setTtl} />
        </Field>
        {type === 'MX' ? (
          <Field label="Preference" help="Lower number = higher priority.">
            <TextInput value={pref} onChange={setPref} />
          </Field>
        ) : null}
        <Field label={type === 'CNAME' ? 'Alias' : type === 'TXT' ? 'Value' : type === 'MX' ? 'Mail Exchanger' : 'IP addresses'} required help={help[type]}>
          <TextInput value={value} onChange={setValue} mono />
        </Field>
        {type === 'A' && ips.length ? (
          <Field label="Use IP from">
            <Select value="" onChange={(v) => v && setValue(values.includes(v) ? value : [...values, v].join(', '))} options={[{ value: '', label: 'Choosing a public IP...' }, ...ips.map((x) => ({ value: x.properties.ipAddress, label: `${x.name} (${x.properties.ipAddress})` }))]} />
          </Field>
        ) : null}
        {type === 'CNAME' && sites.length ? (
          <Field label="Aim for a web application">
            <Select value="" onChange={(v) => v && setValue(v)} options={[{ value: '', label: 'Choose a web app...' }, ...sites.map((x) => ({ value: x.properties.defaultHostName, label: x.properties.defaultHostName }))]} />
          </Field>
        ) : null}
        {cmds.length && values.length ? cmds.map((c, i) => <CliBox key={i} cmd={cliText(c)} />) : null}
      </div>
      <div className="pane-foot">
        <button
          className="btn primary"
          disabled={busy || !values.length || !/^\d+$/.test(ttl)}
          onClick={() =>
            run(async () => {
              for (const c of cmds) if (!(await portalAction('Add Record Set', c, { subscription: zone.subscriptionId, quiet: true }))) return;
              toast(`Registration ${type} ${fqdnOf(zone, rel)} saved`, 'success');
              closePane();
            })
          }
        >
          OK
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function ResolveTester({ zone }: { zone: Resource }) {
  useCloud();
  const [host, setHost] = useState(`www.${zone.name}`);
  const res = host.trim() ? resolveDns(host.trim()) : null;
  return (
    <div className="card" style={{ maxWidth: 820, marginTop: 16 }}>
      <h3>Test the resolution</h3>
      <div className="row" style={{ gap: 8 }}>
        <div style={{ flex: 1 }}>
          <TextInput value={host} onChange={setHost} mono />
        </div>
      </div>
      <div className="small" style={{ marginTop: 8 }}>
        {res ? (
          <>
            <Icon name="success" size={14} style={{ color: 'var(--success)' }} /> <span className="mono">{host}</span> → {res.cname ? <span className="mono">{res.cname} → </span> : null}
            <b className="mono">{res.ip}</b>
          </>
        ) : (
          <>
            <Icon name="error" size={14} style={{ color: 'var(--danger-icon)' }} /> NXDOMAIN: The name does not exist.
          </>
        )}
      </div>
      <div className="muted small" style={{ marginTop: 6 }}>
        It's the same thing you'd get with <span className="mono">nslookup {host || 'www.' + zone.name}</span> from Cloud Shell or a VM.
      </div>
    </div>
  );
}

function RecordSetsSection({ r }: { r: Resource }) {
  useCloud();
  const sets = Object.values(recordSets(r)).sort((a, b) => (a.name === '@' ? -1 : b.name === '@' ? 1 : a.name.localeCompare(b.name)) || a.type.localeCompare(b.type));
  const del = async (rs: RecordSet) => {
    if (!(await confirmDialog({ title: 'Remove Log Set', message: `Delete Log Set ${rs.type} "${rs.name}"? Customers will stop solving ${fqdnOf(r, rs.name)} when the TTL expires.`, confirmText: 'Delete', danger: true }))) return;
    await portalAction('Remove Log Set', ['network', 'dns', 'record-set', rs.type.toLowerCase(), 'delete', ...z(r), '-n', rs.name, '--yes'], { subscription: r.subscriptionId, success: `Record set ${rs.type} ${rs.name} deleted` });
  };
  return (
    <>
      <CommandBar items={[{ label: 'Set of records', icon: 'add', onClick: () => openPane({ title: 'Add a set of records', subtitle: r.name, render: () => <AddRecordSet zone={r} /> }) }]} />
      <DataTable
        rows={sets}
        rowKey={(x) => `${x.type}/${x.name}`}
        columns={[
          { key: 'n', title: 'Name', render: (x) => <b className="mono">{x.name}</b> },
          { key: 't', title: 'Type', render: (x) => x.type },
          { key: 'ttl', title: 'TTL', render: (x) => x.ttl },
          { key: 'v', title: 'Value', render: (x) => <span className="mono small" style={{ whiteSpace: 'pre-line' }}>{recordText(x)}</span> },
          {
            key: 'x',
            title: '',
            render: (x) =>
              x.type === 'SOA' || (x.type === 'NS' && x.name === '@') ? null : (
                <button className="btn small" onClick={() => del(x)}>
                  Delete
                </button>
              ),
          },
        ]}
      />
      <ResolveTester zone={r} />
    </>
  );
}

function DnsOverview({ r }: { r: Resource }) {
  useCloud();
  const ns: string[] = r.properties.nameServers ?? [];
  return (
    <>
      <Callout title="Domain Delegation">
        For the Internet to use this area, in your domain registrar (where you bought <b>{r.name}</b>) changes the name servers for these four. In the simulator the delegation is automatic: the names are already resolved from Cloud Shell and VM.
      </Callout>
      <Props
        rows={ns.map((n, i) => [
          `Name Server ${i + 1}`,
          <span className="row" style={{ gap: 6 }}>
            <span className="mono">{n}</span>
            <CopyButton text={n} />
          </span>,
        ])}
      />
      <h3 className="section-title">Record sets</h3>
      <RecordSetsSection r={r} />
    </>
  );
}

// ---------------------------------------------------------------- Service Bus: entidades

function fresh(r: Resource) {
  return findResource(r.id) ?? r;
}

function AddQueue({ ns }: { ns: Resource }) {
  const [name, setName] = useState('pedidos');
  const [mdc, setMdc] = useState('10');
  const [lock, setLock] = useState('PT1M');
  const { busy, run } = useAsync();
  const args = ['servicebus', 'queue', 'create', '-g', ns.resourceGroup, '--namespace-name', ns.name, '-n', name, '--max-delivery-count', mdc, '--lock-duration', lock];
  return (
    <>
      <div className="pane-body">
        <Field label="Name" required>
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        <Field label="Maximum number of deliveries" help="If a consumer fails (abandone) the message so many times, it passes to the queue of failed messages (dead-letter).">
          <TextInput value={mdc} onChange={setMdc} />
        </Field>
        <Field label="Duration of the blockade" help="Time a consumer has to complete the message before it becomes available again (ISO 8601).">
          <Select value={lock} onChange={setLock} options={['PT30S', 'PT1M', 'PT5M']} />
        </Field>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !name} onClick={() => run(async () => (await portalAction('Create queue', args, { subscription: ns.subscriptionId, success: `Queue ${name} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function QueuesSection({ r }: { r: Resource }) {
  useCloud();
  const d = sbData(r);
  const del = async (name: string) => {
    if (!(await confirmDialog({ title: 'Remove Queue', message: `Remove Queue ${name} And all your messages?`, confirmText: 'Delete', danger: true }))) return;
    await portalAction('Remove Queue', ['servicebus', 'queue', 'delete', '-g', r.resourceGroup, '--namespace-name', r.name, '-n', name], { subscription: r.subscriptionId, success: `Queue ${name} deleted` });
  };
  return (
    <>
      <CommandBar items={[{ label: 'Queue', icon: 'add', onClick: () => openPane({ title: 'Create a queue', subtitle: r.name, render: () => <AddQueue ns={r} /> }) }]} />
      <Callout>A queue delivers each message to <b>a single</b> It is ideal for distributing work between various instances of a service and decouple producer and consumer.</Callout>
      <DataTable
        rows={Object.values(d.queues)}
        rowKey={(q) => q.name}
        columns={[
          { key: 'n', title: 'Name', render: (q) => <b>{q.name}</b> },
          { key: 'a', title: 'Active messages', render: (q) => q.messages.length },
          { key: 'dl', title: 'Failed messages', render: (q) => (q.deadLetter.length ? <span className="pill bad">{q.deadLetter.length}</span> : 0) },
          { key: 'm', title: 'Maximum deliveries', render: (q) => q.maxDeliveryCount },
          { key: 'l', title: 'Lock', render: (q) => q.lockDuration },
          {
            key: 'x',
            title: '',
            render: (q) => (
              <span className="row" style={{ gap: 4 }}>
                <a className="btn small" href={resourceHref(r.id, 'explorer') + `?entity=q:${q.name}`}>
                  Explore
                </a>
                <button className="btn small" onClick={() => del(q.name)}>
                  Delete
                </button>
              </span>
            ),
          },
        ]}
        empty="There are no queues yet. Create one to start sending messages."
      />
    </>
  );
}

function AddTopic({ ns }: { ns: Resource }) {
  const [name, setName] = useState('eventos');
  const { busy, run } = useAsync();
  const args = ['servicebus', 'topic', 'create', '-g', ns.resourceGroup, '--namespace-name', ns.name, '-n', name];
  return (
    <>
      <div className="pane-body">
        <Field label="Name" required>
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !name} onClick={() => run(async () => (await portalAction('Create Theme', args, { subscription: ns.subscriptionId, success: `Topic ${name} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function AddSubscription({ ns, topic }: { ns: Resource; topic: string }) {
  const [name, setName] = useState('');
  const [mdc, setMdc] = useState('10');
  const [filter, setFilter] = useState('');
  const { busy, run } = useAsync();
  const base = ['-g', ns.resourceGroup, '--namespace-name', ns.name, '--topic-name', topic];
  const cmds = [
    ['servicebus', 'topic', 'subscription', 'create', ...base, '-n', name, '--max-delivery-count', mdc],
    ...(filter.trim()
      ? [
          ['servicebus', 'topic', 'subscription', 'rule', 'create', ...base, '--subscription-name', name, '-n', 'filtro', '--filter-sql-expression', filter.trim()],
          ['servicebus', 'topic', 'subscription', 'rule', 'delete', ...base, '--subscription-name', name, '-n', '$Default'],
        ]
      : []),
  ];
  return (
    <>
      <div className="pane-body">
        <Field label="Name" required help="Each subscription receives its own copy of the topic messages (e.g. one for each service concerned).">
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        <Field label="Maximum number of deliveries">
          <TextInput value={mdc} onChange={setMdc} />
        </Field>
        <Field label="SQL filter (optional)" help="Without filter, the subscription receives all messages (rule $Default: 1=1). Examples: priority = 'high' · region IN ('es', 'pt') · sys.Label = 'order'">
          <TextInput value={filter} onChange={setFilter} mono placeholder="priority = 'high'" />
        </Field>
        {cmds.map((c, i) => (
          <CliBox key={i} cmd={cliText(c)} />
        ))}
      </div>
      <div className="pane-foot">
        <button
          className="btn primary"
          disabled={busy || !name}
          onClick={() =>
            run(async () => {
              for (const c of cmds) if (!(await portalAction('Create subscription', c, { subscription: ns.subscriptionId, quiet: true }))) return;
              toast(`Subscription ${topic}/${name} created`, 'success');
              closePane();
            })
          }
        >
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function AddRule({ ns, topic, sub }: { ns: Resource; topic: string; sub: string }) {
  const [name, setName] = useState('filtro2');
  const [sql, setSql] = useState("region = 'is'");
  const { busy, run } = useAsync();
  const args = ['servicebus', 'topic', 'subscription', 'rule', 'create', '-g', ns.resourceGroup, '--namespace-name', ns.name, '--topic-name', topic, '--subscription-name', sub, '-n', name, '--filter-sql-expression', sql];
  return (
    <>
      <div className="pane-body">
        <Callout>A message comes to the subscription if it meets <b>any</b> from its rules (OR between rules). To actually filter, remove the $Default rule (1=1).</Callout>
        <Field label="Rule name" required>
          <TextInput value={name} onChange={setName} />
        </Field>
        <Field label="SQL filter" required help="Propiedades personalizadas del mensaje y sys.Label. Operadores: =, <>, IN, NOT IN, LIKE, AND, OR.">
          <TextInput value={sql} onChange={setSql} mono />
        </Field>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !name || !sql} onClick={() => run(async () => (await portalAction('Create Rule', args, { subscription: ns.subscriptionId, success: `Rule ${name} created` })) && closePane())}>
          Create
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function TopicsSection({ r }: { r: Resource }) {
  useCloud();
  const d = sbData(r);
  const topics = Object.values(d.topics);
  const [sel, setSel] = useState(topics[0]?.name ?? '');
  const topic = d.topics[sel] ?? topics[0];
  const base = ['-g', r.resourceGroup, '--namespace-name', r.name];
  if (!SB_SKUS[r.sku?.name ?? 'Standard']?.topics) {
    return (
      <Callout kind="warn" title="Topics are not available at the Basic level">
        The Basic level only supports queues. Switch to Standard in <a href={resourceHref(r.id, 'config')}>Configuration</a> to use publication/subscription.
      </Callout>
    );
  }
  const delTopic = async (name: string) => {
    if (!(await confirmDialog({ title: 'Remove Theme', message: `Delete Theme ${name} with all your subscriptions?`, confirmText: 'Delete', danger: true }))) return;
    await portalAction('Remove Theme', ['servicebus', 'topic', 'delete', ...base, '-n', name], { subscription: r.subscriptionId, success: `Topic ${name} deleted` });
  };
  const delSub = async (name: string) => {
    if (!(await confirmDialog({ title: 'Remove Subscription', message: `Delete Subscription ${name}?`, confirmText: 'Delete', danger: true }))) return;
    await portalAction('Remove Subscription', ['servicebus', 'topic', 'subscription', 'delete', ...base, '--topic-name', topic.name, '-n', name], { subscription: r.subscriptionId, success: `Subscription ${name} deleted` });
  };
  const delRule = (sub: string, rule: string) => portalAction('Remove Rule', ['servicebus', 'topic', 'subscription', 'rule', 'delete', ...base, '--topic-name', topic.name, '--subscription-name', sub, '-n', rule], { subscription: r.subscriptionId, success: `Rule ${rule} deleted` });
  return (
    <>
      <CommandBar items={[{ label: 'Topic', icon: 'add', onClick: () => openPane({ title: 'Create a theme', subtitle: r.name, render: () => <AddTopic ns={r} /> }) }]} />
      <Callout>A theme delivers a <b>copy</b> of each message to each subscription whose rules match (publication/subscription). Thus, several services react to the same event without knowing each other.</Callout>
      <DataTable
        rows={topics}
        rowKey={(t) => t.name}
        onRowClick={(t) => setSel(t.name)}
        columns={[
          { key: 'n', title: 'Name', render: (t) => (t.name === topic?.name ? <b>▸ {t.name}</b> : t.name) },
          { key: 's', title: 'Subscriptions', render: (t) => Object.keys(t.subscriptions).length },
          { key: 'm', title: 'Pending messages', render: (t) => Object.values(t.subscriptions).reduce((a, x) => a + x.messages.length, 0) },
          {
            key: 'x',
            title: '',
            render: (t) => (
              <button
                className="btn small"
                onClick={(e) => {
                  e.stopPropagation();
                  delTopic(t.name);
                }}
              >
                Delete
              </button>
            ),
          },
        ]}
        empty="There are no issues yet."
      />
      {topic ? (
        <>
          <h3 className="section-title">Subscriptions {topic.name}</h3>
          <CommandBar items={[{ label: 'Subscription', icon: 'add', onClick: () => openPane({ title: 'Create a subscription', subtitle: `${r.name}/${topic.name}`, render: () => <AddSubscription ns={r} topic={topic.name} /> }) }]} />
          <DataTable
            rows={Object.values(topic.subscriptions)}
            rowKey={(x) => x.name}
            columns={[
              { key: 'n', title: 'Name', render: (x) => <b>{x.name}</b> },
              {
                key: 'r',
                title: 'Rules (filters)',
                render: (x) => (
                  <div>
                    {x.rules.map((ru) => (
                      <div key={ru.name} className="row small" style={{ gap: 6 }}>
                        <span className="mono">
                          {ru.name}: {ru.sql}
                        </span>
                        <button title="Remove Rule" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--danger-icon)', padding: 0 }} onClick={() => delRule(x.name, ru.name)}>
                          ✕
                        </button>
                      </div>
                    ))}
                    {!x.rules.length ? <span className="small" style={{ color: 'var(--danger-icon)' }}>No rules: you will not receive any messages</span> : null}
                  </div>
                ),
              },
              { key: 'a', title: 'Active', render: (x) => x.messages.length },
              { key: 'dl', title: 'Failed', render: (x) => (x.deadLetter.length ? <span className="pill bad">{x.deadLetter.length}</span> : 0) },
              {
                key: 'x',
                title: '',
                render: (x) => (
                  <span className="row" style={{ gap: 4 }}>
                    <button className="btn small" onClick={() => openPane({ title: 'Add filter rule', subtitle: `${topic.name}/${x.name}`, render: () => <AddRule ns={r} topic={topic.name} sub={x.name} /> })}>
                      + Rule
                    </button>
                    <a className="btn small" href={resourceHref(r.id, 'explorer') + `?entity=s:${topic.name}/${x.name}`}>
                      Explore
                    </a>
                    <button className="btn small" onClick={() => delSub(x.name)}>
                      Delete
                    </button>
                  </span>
                ),
              },
            ]}
            empty="This topic does not have subscriptions: messages that are posted will be discarded."
          />
        </>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- Service Bus: explorador

function entityOptions(r: Resource) {
  const d = sbData(r);
  return [
    ...Object.values(d.queues).map((q) => ({ value: `q:${q.name}`, label: `Queue · ${q.name}` })),
    ...Object.values(d.topics).flatMap((t) => Object.values(t.subscriptions).map((x) => ({ value: `s:${t.name}/${x.name}`, label: `Subscription · ${t.name}/${x.name}` }))),
  ];
}

const toRef = (v: string): EntityRef | null => (v.startsWith('q:') ? { kind: 'queue', queue: v.slice(2) } : v.startsWith('s:') ? { kind: 'subscription', topic: v.slice(2).split('/')[0], subscription: v.slice(2).split('/')[1] } : null);

function MessagesTable({ rows, deadLetter }: { rows: SbMessage[]; deadLetter?: boolean }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(m) => m.messageId + m.sequenceNumber}
      columns={[
        { key: 's', title: 'No sec.', render: (m) => m.sequenceNumber },
        { key: 'l', title: 'Subject (label)', render: (m) => m.label ?? '—' },
        { key: 'b', title: 'Body', render: (m) => <span className="mono small">{m.body.length > 80 ? m.body.slice(0, 80) + '…' : m.body}</span> },
        { key: 'p', title: 'Properties', render: (m) => <span className="mono small">{Object.entries(m.properties).map(([k, v]) => `${k}=${v}`).join(', ') || '—'}</span> },
        { key: 'd', title: 'Deliveries', render: (m) => m.deliveryCount },
        ...(deadLetter ? [{ key: 'r', title: 'Reason', render: (m: SbMessage) => m.deadLetterReason ?? '—' }] : []),
      ]}
      empty={deadLetter ? 'The queue of failed messages is empty.' : 'No active messages.'}
    />
  );
}

/** Al llegar desde "Explorar" de una cola o suscripción, la entidad viene en ?entity= y el explorador se reinicia. */
function Explorer({ r }: { r: Resource }) {
  const initial = useRoute().query.get('entity') ?? '';
  return <ExplorerView key={initial} r={r} initial={initial} />;
}

function ExplorerView({ r, initial }: { r: Resource; initial: string }) {
  useCloud();
  const d = sbData(r);
  const targets = [...Object.values(d.queues).map((q) => ({ value: `q:${q.name}`, label: `Queue · ${q.name}` })), ...Object.values(d.topics).map((t) => ({ value: `t:${t.name}`, label: `Topic · ${t.name}` }))];
  const sources = entityOptions(r);
  const [target, setTarget] = useState(initial.startsWith('q:') ? initial : initial.startsWith('s:') ? `t:${initial.slice(2).split('/')[0]}` : targets[0]?.value ?? '');
  const [source, setSource] = useState(initial || sources[0]?.value || '');
  const [body, setBody] = useState('{\n  "orderedId": 1001,\n  "importe": 59.9\n}');
  const [label, setLabel] = useState('pedido-creado');
  const [props, setProps] = useState<[string, string][]>([['prioridad', 'alta']]);
  const [dlq, setDlq] = useState(false);
  const [received, setReceived] = useState<SbMessage[] | null>(null);
  useEffect(() => setReceived(null), [source, dlq]);
  if (!targets.length) return <Callout title="No entities yet">Create a <a href={resourceHref(r.id, 'queues')}>queue</a> or a <a href={resourceHref(r.id, 'topics')}>topic</a> to send and receive messages.</Callout>;
  const ref = toRef(source);
  const ns = fresh(r);
  const act = (fn: () => void) => {
    try {
      fn();
    } catch (e: any) {
      toast('Service Bus Explorer Error', 'error', String(e?.message ?? e));
    }
  };
  const send = () =>
    act(() => {
      const to = target.startsWith('q:') ? { queue: target.slice(2) } : { topic: target.slice(2) };
      const n = sendMessage(ns, to, body, Object.fromEntries(props.filter(([k]) => k.trim())), label || undefined, portalPrincipal());
      toast(to.queue ? `Message sent to queue ${to.queue}` : n ? `Message posted in ${to.topic}: came to ${n} subscription(s)` : `Message posted in ${to.topic}but no subscription matches`, n ? 'success' : 'warning');
    });
  const list = ref ? (() => { try { return peekMessages(ns, ref, dlq); } catch { return []; } })() : [];
  return (
    <>
      {r.properties.disableLocalAuth ? (
        <Callout kind="warn">
          Local authentication (SAS) is disabled: to use the browser you need a data role like <b>Azure Service Bus Data Owner</b> in <a href={resourceHref(r.id, 'iam')}>Access control (IAM)</a>.
        </Callout>
      ) : null}
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card">
          <h3>Send a message</h3>
          <Field stack label="Destination">
            <Select value={target} onChange={setTarget} options={targets} />
          </Field>
          <Field stack label="Subject (label)" help="Can be filtered with sys.Label in the subscription rules.">
            <TextInput value={label} onChange={setLabel} />
          </Field>
          <Field stack label="Body">
            <textarea className="textarea mono" rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>
          <Field stack label="Custom Properties" help="The SQL rules of subscriptions filter for these properties.">
            <KeyValueEditor value={props} onChange={setProps} />
          </Field>
          <button className="btn primary" onClick={send}>
            Send
          </button>
        </div>
        <div className="card">
          <h3>Receive messages</h3>
          <Field stack label="Source">
            <Select value={source} onChange={setSource} options={sources.length ? sources : [{ value: '', label: 'No queues or subscriptions' }]} />
          </Field>
          <Checkbox checked={dlq} onChange={setDlq} label="Dead-letter queue" />
          <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
            <button className="btn" disabled={!ref} onClick={() => act(() => setReceived(receiveMessages(ns, ref!, 1, portalPrincipal(), dlq)))}>
              Receive and delete
            </button>
            <button
              className="btn"
              disabled={!ref || dlq}
              title="Simulates a consumer who fails to process the first message"
              onClick={() =>
                act(() => {
                  const before = peekMessages(ns, ref!, true, Infinity).length;
                  const m = abandonFirst(ns, ref!, portalPrincipal());
                  if (!m) toast('No messages to leave', 'warning');
                  else if (peekMessages(ns, ref!, true, Infinity).length > before) toast('Message moved to queue of failed messages', 'warning', 'It exceeded the maximum number of deliveries (MaxDeliveryCountExceeded).');
                  else toast(`Abandoned message (delivery ${m.deliveryCount})`, 'info', 'Return the message to the queue for another attempt.');
                })
              }
            >
              Simulate consumer failure
            </button>
          </div>
          {received ? (
            <div style={{ marginTop: 12 }}>
              <div className="small muted">Received{received.length ? '' : ': the entity was empty'}</div>
              {received.map((m) => (
                <div key={m.messageId} className="code" style={{ marginTop: 4 }}>
                  {JSON.stringify({ messageId: m.messageId, sequenceNumber: m.sequenceNumber, label: m.label, applicationProperties: m.properties, deliveryCount: m.deliveryCount, body: m.body }, null, 2)}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <h3 className="section-title">
        {dlq ? 'Failed messages' : 'Active messages'} in {source.slice(2) || '—'} (peek only)
      </h3>
      <MessagesTable rows={list} deadLetter={dlq} />
    </>
  );
}

// ---------------------------------------------------------------- Service Bus: acceso y configuración

function SasSection({ r }: { r: Resource }) {
  useCloud();
  const [keys, setKeys] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const base = ['servicebus', 'namespace', 'authorization-rule', 'keys'];
  const load = async () => {
    const res = await az([...base, 'list', '-g', r.resourceGroup, '--namespace-name', r.name, '-n', 'RootManageSharedAccessKey'], { subscription: r.subscriptionId });
    if (res.code) {
      setErr(errorText(res));
      setKeys(null);
    } else {
      setErr(null);
      setKeys(res.json);
    }
  };
  useEffect(() => {
    load();
  }, [r.id, r.properties.disableLocalAuth]);
  const renew = async (key: 'PrimaryKey' | 'SecondaryKey') => {
    if (!(await confirmDialog({ title: 'Regenerate key', message: `Applications using the key ${key === 'PrimaryKey' ? 'principal' : 'secundaria'} They'll stop connecting.`, confirmText: 'Regenerate', danger: true }))) return;
    if (await portalAction('Regenerate key', [...base, 'renew', '-g', r.resourceGroup, '--namespace-name', r.name, '-n', 'RootManageSharedAccessKey', '--key', key], { subscription: r.subscriptionId, success: 'Key regenerated' })) load();
  };
  const mask = (v: string) => (show ? v : '•'.repeat(24));
  return (
    <>
      <Callout>
        SAS directives give access with a shared key. It is comfortable to start, but in production it is better to use <b>managed identities</b> with roles <i>Azure Service Bus Data Sender/Receiver</i> and disable local authentication.
      </Callout>
      {r.properties.disableLocalAuth ? <Callout kind="warn">Local authentication is disabled: keys exist but the service rejects them.</Callout> : null}
      {err ? <Callout kind="bad" title="You can't read the keys.">{err}</Callout> : null}
      {keys ? (
        <>
          <Props
            rows={[
              ['Policy', 'RootManageSharedAccessKey'],
              ['Notifications', 'Manage, Send, Listen'],
              ...(
                [
                  ['Primary key', keys.primaryKey],
                  ['Secondary key', keys.secondaryKey],
                  ['Primary connection string', keys.primaryConnectionString],
                  ['Secondary connection string', keys.secondaryConnectionString],
                ] as [string, string][]
              ).map(([k, v]): [string, any] => [
                k,
                <span className="row" style={{ gap: 6 }}>
                  <span className="mono small" style={{ wordBreak: 'break-all' }}>
                    {mask(v)}
                  </span>
                  <CopyButton text={v} />
                </span>,
              ]),
            ]}
          />
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button className="btn" onClick={() => setShow(!show)}>
              {show ? 'Hide Values' : 'Show Values'}
            </button>
            <button className="btn" onClick={() => renew('PrimaryKey')}>
              Regenerate primary key
            </button>
            <button className="btn" onClick={() => renew('SecondaryKey')}>
              Regenerate secondary key
            </button>
          </div>
        </>
      ) : null}
    </>
  );
}

function SbConfig({ r }: { r: Resource }) {
  useCloud();
  const [sku, setSku] = useState(r.sku?.name ?? 'Standard');
  const [local, setLocal] = useState(!r.properties.disableLocalAuth);
  const { busy, run } = useAsync();
  const args = ['servicebus', 'namespace', 'update', ...gn(r), ...(sku !== r.sku?.name ? ['--sku', sku] : []), ...(local === !!r.properties.disableLocalAuth ? ['--disable-local-auth', String(!local)] : [])];
  const dirty = args.length > 7;
  return (
    <div style={{ maxWidth: 640 }}>
      <Field label="Pricing tier">
        <Select value={sku} onChange={setSku} options={Object.entries(SB_SKUS).map(([k, v]) => ({ value: k, label: `${k}: ${v.label}` }))} />
      </Field>
      <Checkbox checked={local} onChange={setLocal} label="Local authentication (SAS keys)" />
      <div className="muted small" style={{ margin: '4px 0 12px 24px' }}>
        If disabled, Microsoft Entra ID identities with Service Bus data roles are accepted only.
      </div>
      {dirty ? <CliBox cmd={cliText(args)} /> : null}
      <button className="btn primary" style={{ marginTop: 10 }} disabled={busy || !dirty} onClick={() => run(() => portalAction('Update Namespace', args, { subscription: r.subscriptionId, success: 'Configuration saved' }))}>
        Save
      </button>
    </div>
  );
}

function SbOverview({ r }: { r: Resource }) {
  useCloud();
  const d = sbData(r);
  const all = [...Object.values(d.queues), ...Object.values(d.topics).flatMap((t) => Object.values(t.subscriptions))];
  return (
    <>
      <Props
        rows={[
          ['Hostname', <span className="row" style={{ gap: 6 }}><span className="mono">{r.name}.servicebus.windows.net</span><CopyButton text={`${r.name}.servicebus.windows.net`} /></span>],
          ['Active messages', String(all.reduce((a, x) => a + x.messages.length, 0))],
          ['Failed messages', String(all.reduce((a, x) => a + x.deadLetter.length, 0))],
          ['Local Authentication', r.properties.disableLocalAuth ? 'Disabled (Microsoft Entra ID only)' : 'Enabled'],
        ]}
      />
      <div className="grid3" style={{ marginTop: 16 }}>
        {[
          ['queues', 'file', 'Queues', 'Point-to-point messaging: each message is processed by a single consumer.'],
          ['topics', 'link', 'Topics', 'Publication/subscription with subscription filters.'],
          ['explorer', 'search', 'Service Bus Explorer', 'Send, inspect and receive messages from the portal.'],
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
}

// ---------------------------------------------------------------- registro

export const INTEGRATION_BLADES: Record<string, TypeBlade> = {
  'microsoft.network/dnszones': {
    Overview: DnsOverview,
    sections: [{ id: 'recordsets', label: 'Record sets', icon: 'network', group: 'DNS management', Comp: RecordSetsSection }],
    cli: (r) => [
      { label: 'List records', cmd: `az network dns record-set list -g ${r.resourceGroup} -z ${r.name} -o table` },
      { label: 'Point www to an IP address', cmd: `az network dns record-set a add-record -g ${r.resourceGroup} -z ${r.name} -n www --ipv4-address 20.1.2.3` },
      { label: 'Alias to a web app', cmd: `az network dns record-set cname set-record -g ${r.resourceGroup} -z ${r.name} -n app -c miapp.azurewebsites.net` },
      { label: 'Check Resolution', cmd: `nslookup www.${r.name}` },
    ],
  },
  'microsoft.servicebus/namespaces': {
    Overview: SbOverview,
    sections: [
      { id: 'queues', label: 'Queues', icon: 'file', group: 'Entities', Comp: QueuesSection },
      { id: 'topics', label: 'Topics', icon: 'link', group: 'Entities', Comp: TopicsSection },
      { id: 'explorer', label: 'Service Bus Explorer', icon: 'search', group: 'Entities', Comp: Explorer },
      { id: 'sas', label: 'Shared access policies', icon: 'key', group: 'Configuration', Comp: SasSection },
      { id: 'config', label: 'Configuration', icon: 'settings2', group: 'Configuration', Comp: SbConfig },
    ],
    cli: (r) => [
      { label: 'Create a queue', cmd: `az servicebus queue create -g ${r.resourceGroup} --namespace-name ${r.name} -n pedidos` },
      { label: 'See the message count', cmd: `az servicebus queue show -g ${r.resourceGroup} --namespace-name ${r.name} -n pedidos --query countDetails` },
      { label: 'Connection string', cmd: `az servicebus namespace authorization-rule keys list -g ${r.resourceGroup} --namespace-name ${r.name} -n RootManageSharedAccessKey --query primaryConnectionString -o tsv` },
    ],
  },
};
