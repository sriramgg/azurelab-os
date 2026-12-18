import { Routing, Balancing } from './Routing';
// Blades de red: redes virtuales, NSG, IP públicas, interfaces de red y equilibradores de carga.
import { useState } from 'react';
import type { Resource } from '../../../engine/types';
import { useCloud, resourceHref } from '../../hooks';
import { openPane, closePane } from '../../uiStore';
import { CliBox, Callout, CommandBar, DataTable, Field, Select, TextInput, confirmDialog, useAsync, Checkbox } from '../../components/common';
import { portalAction, cliText } from '../../portalCli';
import { ruleValues, findSubnet } from '../../../engine/providers/network';
import { findResource } from '../../../engine/arm';
import { ciEq } from '../../../engine/util';
import type { TypeBlade } from './shared';
import { Props, gn } from './shared';

// ---------------------------------------------------------------- reglas NSG

function AddNsgRule({ nsg, direction, presetPort }: { nsg: Resource; direction: 'Inbound' | 'Outbound'; presetPort?: string }) {
  const existing = (nsg.properties.securityRules ?? []).filter((r: any) => r.properties.direction === direction).map((r: any) => r.properties.priority as number);
  const nextPrio = String(Math.max(100, ...existing.map((p: number) => p + 10)) > 4096 ? 4096 : existing.length ? Math.max(...existing) + 10 : 100);
  const [service, setService] = useState(presetPort ? 'Custom' : 'Custom');
  const [port, setPort] = useState(presetPort ?? '8080');
  const [source, setSource] = useState('*');
  const [proto, setProto] = useState('Tcp');
  const [access, setAccess] = useState('Allow');
  const [prio, setPrio] = useState(nextPrio);
  const [name, setName] = useState(`Allow-${direction === 'Inbound' ? 'In' : 'Out'}-${presetPort ?? '8080'}`);
  const { busy, run } = useAsync();
  const SERVICES: Record<string, string> = { HTTP: '80', HTTPS: '443', SSH: '22', RDP: '3389', 'MS SQL': '1433' };
  const args = ['network', 'nsg', 'rule', 'create', '-g', nsg.resourceGroup, '--nsg-name', nsg.name, '-n', name, '--priority', prio, '--direction', direction, '--access', access, '--protocol', proto, '--source-address-prefixes', source, '--destination-port-ranges', port];
  return (
    <>
      <div className="pane-body">
        <Field label="Source">
          <Select
            value={source === '*' ? 'Any' : source === 'Internet' ? 'Internet' : 'ip'}
            onChange={(v) => setSource(v === 'Any' ? '*' : v === 'Internet' ? 'Internet' : '20.31.118.42')}
            options={[
              { value: 'Any', label: 'Any (*)' },
              { value: 'Internet', label: 'Service tag: Internet' },
              { value: 'ip', label: 'IP addresses' },
            ]}
          />
        </Field>
        {source !== '*' && source !== 'Internet' ? (
          <Field label="Source IP addresses or CIDR ranges" help="The public IP of your simulated Cloud Shell is 20.31.118.42 (check with curl ifconfig.me).">
            <TextInput value={source} onChange={setSource} mono />
          </Field>
        ) : null}
        <Field label="Service">
          <Select
            value={service}
            onChange={(v) => {
              setService(v);
              if (SERVICES[v]) {
                setPort(SERVICES[v]);
                setName(`Allow-${v.replace(/\s/g, '')}`);
              }
            }}
            options={['Custom', ...Object.keys(SERVICES)]}
          />
        </Field>
        <Field label="Destination port ranges" required help="One port (80), one interval (8000-8100) or * for all.">
          <TextInput value={port} onChange={setPort} mono />
        </Field>
        <Field label="Protocol">
          <Select value={proto} onChange={setProto} options={[{ value: '*', label: 'Any' }, 'Tcp', 'Udp', 'Icmp']} />
        </Field>
        <Field label="Action">
          <Select
            value={access}
            onChange={setAccess}
            options={[
              { value: 'Allow', label: 'Allow' },
              { value: 'Deny', label: 'Deny' },
            ]}
          />
        </Field>
        <Field label="Priority" required help="100-4096. The lower the number, the sooner the rule is evaluated.">
          <TextInput value={prio} onChange={setPrio} />
        </Field>
        <Field label="Name" required>
          <TextInput value={name} onChange={setName} />
        </Field>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button
          className="btn primary"
          disabled={busy || !name || !port}
          onClick={() =>
            run(async () => {
              if (await portalAction('Create Security Rule', args, { subscription: nsg.subscriptionId, success: `Rule ${name} created in ${nsg.name}` })) closePane();
            })
          }
        >
          Add
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

export function openAddRule(nsg: Resource, direction: 'Inbound' | 'Outbound' = 'Inbound', presetPort?: string) {
  openPane({ title: `Add security rule for ${direction === 'Inbound' ? 'inbound' : 'outbound'}`, subtitle: nsg.name, render: () => <AddNsgRule nsg={nsg} direction={direction} presetPort={presetPort} /> });
}

export function NsgRulesTable({ nsg, direction, editable = true }: { nsg: Resource; direction: 'Inbound' | 'Outbound'; editable?: boolean }) {
  useCloud();
  const rules = [...(nsg.properties.securityRules ?? []).map((r: any) => ({ ...r, custom: true })), ...(nsg.properties.defaultSecurityRules ?? [])]
    .filter((r: any) => r.properties.direction === direction)
    .sort((a: any, b: any) => a.properties.priority - b.properties.priority);
  const del = async (name: string) => {
    if (!(await confirmDialog({ title: 'Remove Rule', message: `Delete Rule ${name}?`, confirmText: 'Delete', danger: true }))) return;
    await portalAction('Delete security rule', ['network', 'nsg', 'rule', 'delete', '-g', nsg.resourceGroup, '--nsg-name', nsg.name, '-n', name], { subscription: nsg.subscriptionId, success: `Rule ${name} deleted` });
  };
  return (
    <DataTable
      rows={rules}
      rowKey={(r: any) => r.name}
      columns={[
        { key: 'p', title: 'Priority', render: (r: any) => r.properties.priority },
        { key: 'n', title: 'Name', render: (r: any) => (r.custom ? <b>{r.name}</b> : <span className="muted">{r.name}</span>) },
        { key: 'port', title: 'Port', render: (r: any) => ruleValues(r, 'destinationPortRange').join(', ') || '*' },
        { key: 'pr', title: 'Protocol', render: (r: any) => (r.properties.protocol === '*' ? 'Any' : r.properties.protocol) },
        { key: 's', title: 'Source', render: (r: any) => ruleValues(r, 'sourceAddressPrefix').join(', ') },
        { key: 'd', title: 'Destination', render: (r: any) => ruleValues(r, 'destinationAddressPrefix').join(', ') },
        { key: 'a', title: 'Action', render: (r: any) => <span className={`pill ${r.properties.access === 'Allow' ? 'ok' : 'bad'}`}>{r.properties.access === 'Allow' ? 'Allow' : 'Deny'}</span> },
        {
          key: 'x',
          title: '',
          render: (r: any) =>
            r.custom && editable ? (
              <button className="btn small" onClick={() => del(r.name)}>
                Delete
              </button>
            ) : null,
        },
      ]}
    />
  );
}

// ---------------------------------------------------------------- NSG

function NsgRulesSection({ r, direction }: { r: Resource; direction: 'Inbound' | 'Outbound' }) {
  useCloud();
  return (
    <>
      <CommandBar items={[{ label: 'Add', icon: 'add', onClick: () => openAddRule(r, direction) }]} />
      <Callout>
        The rules are evaluated in order of <b>priority</b> The default rules (65000+) cannot be deleted, but they can be cancelled with lower priority rules.
      </Callout>
      <NsgRulesTable nsg={r} direction={direction} />
    </>
  );
}

function NsgAssociations({ r }: { r: Resource }) {
  const s = useCloud();
  const subnets: { vnet: Resource; sn: any }[] = [];
  for (const v of s.resources.filter((x) => ciEq(x.type, 'Microsoft.Network/virtualNetworks') && x.subscriptionId === r.subscriptionId)) {
    for (const sn of v.properties.subnets ?? []) if (ciEq(sn.properties?.networkSecurityGroup?.id, r.id)) subnets.push({ vnet: v, sn });
  }
  const nics = s.resources.filter((x) => ciEq(x.type, 'Microsoft.Network/networkInterfaces') && ciEq(x.properties.networkSecurityGroup?.id, r.id));
  const [vnetId, setVnetId] = useState('');
  const [subnet, setSubnet] = useState('');
  const vnets = s.resources.filter((x) => ciEq(x.type, 'Microsoft.Network/virtualNetworks') && x.subscriptionId === r.subscriptionId && ciEq(x.location, r.location));
  const vnet = vnets.find((v) => v.id === vnetId);
  const assoc = () =>
    vnet && subnet
      ? portalAction('Associate subnet', ['network', 'vnet', 'subnet', 'update', '-g', vnet.resourceGroup, '--vnet-name', vnet.name, '-n', subnet, '--nsg', r.id], { subscription: r.subscriptionId, success: `NSG associated with the subnet ${subnet}` })
      : undefined;
  return (
    <>
      <h3 className="section-title">Subnets</h3>
      <DataTable
        rows={subnets}
        rowKey={(x) => x.sn.id}
        columns={[
          { key: 'n', title: 'Name', render: (x) => x.sn.name },
          { key: 'v', title: 'Virtual network', render: (x) => <a href={resourceHref(x.vnet.id)}>{x.vnet.name}</a> },
          { key: 'a', title: 'Range', render: (x) => x.sn.properties.addressPrefix },
          {
            key: 'x',
            title: '',
            render: (x) => (
              <button className="btn small" onClick={() => portalAction('Disassociate subnet', ['network', 'vnet', 'subnet', 'update', '-g', x.vnet.resourceGroup, '--vnet-name', x.vnet.name, '-n', x.sn.name, '--remove', 'networkSecurityGroup'], { subscription: r.subscriptionId, success: 'Subnet dissociated' })}>
                Dissociate
              </button>
            ),
          },
        ]}
        empty="This NSG is not associated with any subnet."
      />
      <div className="row wrap" style={{ marginTop: 10, gap: 8 }}>
        <div style={{ width: 240 }}>
          <Select value={vnetId} onChange={setVnetId} options={[{ value: '', label: 'Virtual network...' }, ...vnets.map((v) => ({ value: v.id, label: v.name }))]} />
        </div>
        <div style={{ width: 200 }}>
          <Select value={subnet} onChange={setSubnet} options={[{ value: '', label: 'Subnet…' }, ...(vnet?.properties.subnets ?? []).map((sn: any) => sn.name)]} />
        </div>
        <button className="btn" disabled={!vnet || !subnet} onClick={assoc}>
          Associate
        </button>
      </div>
      <h3 className="section-title">Network interfaces</h3>
      <DataTable rows={nics} rowKey={(x) => x.id} columns={[{ key: 'n', title: 'Name', render: (x) => <a href={resourceHref(x.id)}>{x.name}</a> }, { key: 'v', title: 'Virtual machine', render: (x) => (x.properties.virtualMachine?.id ? x.properties.virtualMachine.id.split('/').pop() : '—') }]} empty="No network interface uses this NSG." />
    </>
  );
}

// ---------------------------------------------------------------- VNet

function AddSubnet({ vnet }: { vnet: Resource }) {
  const used = (vnet.properties.subnets ?? []).length;
  const base = (vnet.properties.addressSpace?.addressPrefixes?.[0] ?? '10.0.0.0/16').split('/')[0].split('.');
  const [name, setName] = useState(used ? `subnet${used + 1}` : 'default');
  const [prefix, setPrefix] = useState(`${base[0]}.${base[1]}.${used}.0/24`);
  const [nsg, setNsg] = useState('');
  const s = useCloud();
  const nsgs = s.resources.filter((x) => ciEq(x.type, 'Microsoft.Network/networkSecurityGroups') && ciEq(x.location, vnet.location) && x.subscriptionId === vnet.subscriptionId);
  const { busy, run } = useAsync();
  const args = ['network', 'vnet', 'subnet', 'create', '-g', vnet.resourceGroup, '--vnet-name', vnet.name, '-n', name, '--address-prefixes', prefix, ...(nsg ? ['--nsg', nsg] : [])];
  return (
    <>
      <div className="pane-body">
        <Field label="Name" required>
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        <Field label="Address range (CIDR)" required help={`It must be within the address space of the network: ${(vnet.properties.addressSpace?.addressPrefixes ?? []).join(', ')}. Azure reserves 5 addresses for each subnet.`}>
          <TextInput value={prefix} onChange={setPrefix} mono />
        </Field>
        <Field label="Network security group">
          <Select value={nsg} onChange={setNsg} options={[{ value: '', label: 'None' }, ...nsgs.map((x) => ({ value: x.id, label: x.name }))]} />
        </Field>
        <CliBox cmd={cliText(args)} />
      </div>
      <div className="pane-foot">
        <button className="btn primary" disabled={busy || !name || !prefix} onClick={() => run(async () => (await portalAction('Add Subnet', args, { subscription: vnet.subscriptionId, success: `Subnet ${name} created` })) && closePane())}>
          Save
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function VnetSubnets({ r }: { r: Resource }) {
  const s = useCloud();
  const subnets = r.properties.subnets ?? [];
  return (
    <>
      <CommandBar items={[{ label: 'Subnet', icon: 'add', onClick: () => openPane({ title: 'Add Subnet', subtitle: r.name, render: () => <AddSubnet vnet={r} /> }) }]} />
      <DataTable
        rows={subnets}
        rowKey={(x: any) => x.id}
        columns={[
          { key: 'n', title: 'Name', render: (x: any) => <b>{x.name}</b> },
          { key: 'a', title: 'IPv4 range', render: (x: any) => <span className="mono">{x.properties.addressPrefix}</span> },
          { key: 'u', title: 'Available IPs', render: (x: any) => { const bits = Number(String(x.properties.addressPrefix).split('/')[1]); const used = s.resources.filter((n) => ciEq(n.type, 'Microsoft.Network/networkInterfaces') && (n.properties.ipConfigurations ?? []).some((c: any) => ciEq(c.properties?.subnet?.id, x.id))).length; return 2 ** (32 - bits) - 5 - used; } },
          { key: 'g', title: 'Security group', render: (x: any) => (x.properties.networkSecurityGroup?.id ? <a href={resourceHref(x.properties.networkSecurityGroup.id)}>{x.properties.networkSecurityGroup.id.split('/').pop()}</a> : '—') },
          {
            key: 'x',
            title: '',
            render: (x: any) => (
              <button
                className="btn small"
                onClick={async () => {
                  if (await confirmDialog({ title: 'Remove Subnet', message: `Delete Subnet ${x.name}?`, confirmText: 'Delete', danger: true })) await portalAction('Remove Subnet', ['network', 'vnet', 'subnet', 'delete', '-g', r.resourceGroup, '--vnet-name', r.name, '-n', x.name], { subscription: r.subscriptionId, success: `Subnet ${x.name} deleted` });
                }}
              >
                Delete
              </button>
            ),
          },
        ]}
        empty="No subnets in this network."
      />
    </>
  );
}

function AddPeering({ vnet }: { vnet: Resource }) {
  const s = useCloud();
  const others = s.resources.filter((x) => ciEq(x.type, 'Microsoft.Network/virtualNetworks') && x.id !== vnet.id);
  const [remote, setRemote] = useState(others[0]?.id ?? '');
  const rv = others.find((x) => x.id === remote);
  const [name, setName] = useState(rv ? `${vnet.name}-to-${rv.name}` : '');
  const [both, setBoth] = useState(true);
  const [fwd, setFwd] = useState(false);
  const { busy, run } = useAsync();
  const a1 = ['network', 'vnet', 'peering', 'create', '-g', vnet.resourceGroup, '--vnet-name', vnet.name, '-n', name, '--remote-vnet', remote, '--allow-vnet-access', ...(fwd ? ['--allow-forwarded-traffic'] : [])];
  const a2 = rv ? ['network', 'vnet', 'peering', 'create', '-g', rv.resourceGroup, '--vnet-name', rv.name, '-n', `${rv.name}-to-${vnet.name}`, '--remote-vnet', vnet.id, '--allow-vnet-access', ...(fwd ? ['--allow-forwarded-traffic'] : [])] : [];
  return (
    <>
      <div className="pane-body">
        <Field label="Remote virtual network" required>
          <Select
            value={remote}
            onChange={(v) => {
              setRemote(v);
              const x = others.find((o) => o.id === v);
              if (x) setName(`${vnet.name}-to-${x.name}`);
            }}
            options={others.map((x) => ({ value: x.id, label: `${x.name} (${x.resourceGroup})` }))}
          />
        </Field>
        <Field label="Peering name" required>
          <TextInput value={name} onChange={setName} />
        </Field>
        <Checkbox checked={both} onChange={setBoth} label="Also create pairing on the remote (bidirectional) network" />
        <Checkbox checked={fwd} onChange={setFwd} label="Allow forwarded traffic" />
        <Callout kind="warn">Pairing requires that address spaces do not overlap and must exist in both directions for the state to be "Connected".</Callout>
        <CliBox cmd={cliText(a1)} />
        {both && rv ? (
          <div style={{ marginTop: 8 }}>
            <CliBox cmd={cliText(a2)} />
          </div>
        ) : null}
      </div>
      <div className="pane-foot">
        <button
          className="btn primary"
          disabled={busy || !remote || !name}
          onClick={() =>
            run(async () => {
              const ok = await portalAction('Add peering', a1, { subscription: vnet.subscriptionId, success: 'Peering created' });
              if (ok && both && rv && !await portalAction('Add remote peering', a2, { subscription: rv.subscriptionId, success: 'Remote peering created' })) return;
              if (ok) closePane();
            })
          }
        >
          Add
        </button>
        <button className="btn" onClick={closePane}>
          Cancel
        </button>
      </div>
    </>
  );
}

function VnetPeerings({ r }: { r: Resource }) {
  useCloud();
  const peerings = r.properties.virtualNetworkPeerings ?? [];
  return (
    <>
      <CommandBar items={[{ label: 'Add', icon: 'add', onClick: () => openPane({ title: 'Add peering', subtitle: r.name, render: () => <AddPeering vnet={r} /> }) }]} />
      <DataTable
        rows={peerings}
        rowKey={(x: any) => x.name}
        columns={[
          { key: 'n', title: 'Name', render: (x: any) => <b>{x.name}</b> },
          { key: 's', title: 'Status', render: (x: any) => <span className={`pill ${x.properties.peeringState === 'Connected' ? 'ok' : 'warn'}`}>{x.properties.peeringState}</span> },
          { key: 'r', title: 'Remote network', render: (x: any) => { const id = x.properties.remoteVirtualNetwork?.id; return id && findResource(id) ? <a href={resourceHref(id)}>{id.split('/').pop()}</a> : id?.split('/').pop(); } },
          { key:'access',title:'Network access',render:(x:any)=>x.properties.allowVirtualNetworkAccess===false?'Blocked':'Allowed' },
          { key: 'f', title: 'Forwarded traffic', render: (x: any) => (x.properties.allowForwardedTraffic ? 'Allowed' : 'Blocked') },
        ]}
        empty="No peerings configured."
      />
    </>
  );
}

function VnetDevices({ r }: { r: Resource }) {
  const s = useCloud();
  const nics = s.resources.filter((n) => ciEq(n.type, 'Microsoft.Network/networkInterfaces') && (n.properties.ipConfigurations ?? []).some((c: any) => findSubnet(c.properties?.subnet?.id ?? '', s)?.vnet.id === r.id));
  return (
    <DataTable
      rows={nics}
      rowKey={(n) => n.id}
      columns={[
        { key: 'd', title: 'Device', render: (n) => <a href={resourceHref(n.id)}>{n.name}</a> },
        { key: 't', title: 'Type', render: () => 'Network interface' },
        { key: 'ip', title: 'IP address', render: (n) => n.properties.ipConfigurations?.[0]?.properties?.privateIPAddress },
        { key: 's', title: 'Subnet', render: (n) => String(n.properties.ipConfigurations?.[0]?.properties?.subnet?.id ?? '').split('/').pop() },
      ]}
      empty="There are no devices connected to this network."
    />
  );
}

// ---------------------------------------------------------------- registro

export const NETWORK_BLADES: Record<string, TypeBlade> = {
  'microsoft.network/virtualnetworks': {
    Overview: ({ r }) => (
      <Props
        rows={[
          ['Address space', (r.properties.addressSpace?.addressPrefixes ?? []).join(', ')],
          ['Subnets', (r.properties.subnets ?? []).map((x: any) => `${x.name} (${x.properties.addressPrefix})`).join(', ') || '—'],
          ['Peerings', String((r.properties.virtualNetworkPeerings ?? []).length)],
          ['DNS servers', 'Provided by Azure'],
        ]}
      />
    ),
    sections: [
      { id: 'subnets', label: 'Subnets', icon: 'network', group: 'Configuration', Comp: VnetSubnets },
      { id: 'peerings', label: 'Peerings', icon: 'link', group: 'Configuration', Comp: VnetPeerings },
      { id: 'devices', label: 'Connected devices', icon: 'network', group: 'Configuration', Comp: VnetDevices },
    ],
    cli: (r) => [
      { label: 'View subnets', cmd: `az network vnet subnet list -g ${r.resourceGroup} --vnet-name ${r.name} -o table` },
      { label: 'Create a subnet', cmd: `az network vnet subnet create -g ${r.resourceGroup} --vnet-name ${r.name} -n backend --address-prefixes 10.0.2.0/24` },
    ],
  },
  'microsoft.network/networksecuritygroups': {
    Overview: ({ r }) => (
      <>
        <h3 className="section-title">Inbound security rules</h3>
        <NsgRulesTable nsg={r} direction="Inbound" />
      </>
    ),
    sections: [
      { id: 'inbound', label: 'Inbound security rules', icon: 'lock', group: 'Configuration', Comp: ({ r }) => <NsgRulesSection r={r} direction="Inbound" /> },
      { id: 'outbound', label: 'Outbound security rules', icon: 'lock', group: 'Configuration', Comp: ({ r }) => <NsgRulesSection r={r} direction="Outbound" /> },
      { id: 'assoc', label: 'Associations', icon: 'link', group: 'Configuration', Comp: NsgAssociations },
    ],
    cli: (r) => [
      { label: 'Allow HTTP (80) from the Internet', cmd: `az network nsg rule create -g ${r.resourceGroup} --nsg-name ${r.name} -n allow-http --priority 100 --destination-port-ranges 80 --access Allow --protocol Tcp` },
      { label: 'List rules', cmd: `az network nsg rule list -g ${r.resourceGroup} --nsg-name ${r.name} -o table` },
    ],
  },
  'microsoft.network/publicipaddresses': {
    Overview: ({ r }) => (
      <Props
        rows={[
          ['IP address', <span className="mono">{r.properties.ipAddress ?? '(assigned when associated)'}</span>],
          ['SKU', r.sku?.name ?? 'Standard'],
          ['Allocation', r.properties.publicIPAllocationMethod],
          ['DNS name', r.properties.dnsSettings?.fqdn ?? '—'],
        ]}
      />
    ),
    cli: (r) => [{ label: 'See the IP', cmd: `az network public-ip show ${gn(r).join(' ')} --query ipAddress -o tsv` }],
  },
  'microsoft.network/networkinterfaces': {
    Overview: ({ r }) => {
      const ic = r.properties.ipConfigurations?.[0]?.properties ?? {};
      return (
        <Props
          rows={[
            ['Private IP', <span className="mono">{ic.privateIPAddress}</span>],
            ['Public IP', ic.publicIPAddress?.id ? <a href={resourceHref(ic.publicIPAddress.id)}>{ic.publicIPAddress.id.split('/').pop()}</a> : '—'],
            ['Subnet', String(ic.subnet?.id ?? '').split('/').slice(-3).join('/')],
            ['NSG', r.properties.networkSecurityGroup?.id ? <a href={resourceHref(r.properties.networkSecurityGroup.id)}>{r.properties.networkSecurityGroup.id.split('/').pop()}</a> : '—'],
            ['Virtual machine', r.properties.virtualMachine?.id ? <a href={resourceHref(r.properties.virtualMachine.id)}>{r.properties.virtualMachine.id.split('/').pop()}</a> : '—'],
          ]}
        />
      );
    },
    cli: (r) => [{ label: 'Effective security rules', cmd: `az network nic list-effective-nsg ${gn(r).join(' ')}` }],
  },
  'microsoft.network/applicationgateways': {Overview: Routing},
  'microsoft.cdn/profiles': {Overview: Routing},
  'microsoft.network/loadbalancers': {
    sections: [{id:'traffic',label:'Traffic',icon:'network',group:'Configuration',Comp:Balancing}],
    Overview: ({ r }) => (
      <Props
        rows={[
          ['SKU', r.sku?.name ?? 'Standard'],
          ['Front-end', (r.properties.frontendIPConfigurations ?? []).map((f: any) => f.name).join(', ')],
          ['Backend pools', (r.properties.backendAddressPools ?? []).map((b: any) => b.name).join(', ')],
          ['Rules', (r.properties.loadBalancingRules ?? []).map((x: any) => `${x.name} (${x.properties.frontendPort}→${x.properties.backendPort})`).join(', ') || '—'],
          ['Probes', (r.properties.probes ?? []).map((x: any) => `${x.name} (${x.properties.protocol}:${x.properties.port})`).join(', ') || '—'],
        ]}
      />
    ),
  },
};
