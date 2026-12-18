import { ConnectionTest } from './Routing';
// Blades de proceso: máquinas virtuales y discos.
import { useState } from 'react';
import type { Resource } from '../../../engine/types';
import { useCloud, resourceHref } from '../../hooks';
import { Callout, CliBox, CodeBlock, DataTable, Field, Select, StatusPill, TextInput, Checkbox, useAsync, confirmDialog } from '../../components/common';
import { portalAction, cliText } from '../../portalCli';
import { vmNetworkInfo, vmPowerState, powerStateLabel } from '../../../engine/providers/compute';
import { VM_SIZES } from '../../../engine/catalog';
import { findResource } from '../../../engine/arm';
import { ciEq, formatMoney } from '../../../engine/util';
import { terminal } from '../../terminal/controller';
import type { TypeBlade } from './shared';
import { MetricsSection, Props, gn } from './shared';
import { NsgRulesTable, openAddRule } from './network';

function VmOverview({ r }: { r: Resource }) {
  const s = useCloud();
  const net = vmNetworkInfo(r, s);
  const size = VM_SIZES.find((x) => x.name === r.properties.hardwareProfile?.vmSize);
  const ps = vmPowerState(r);
  return (
    <>
      {ps === 'stopped' ? (
        <Callout kind="warn" title="The VM is stopped but still allocated">
          If you shut down the guest operating system (or use <code>az vm stop</code>), compute charges continue. Select <b>Stop</b> in the portal or run <code>az vm deallocate</code> to release the hardware and stop compute charges.
        </Callout>
      ) : null}
      <div className="grid2">
        <div>
          <h3 className="section-title">Virtual machine</h3>
          <Props
            rows={[
              ['Computer name', r.properties.osProfile?.computerName],
              ['Operating system', `${r.data?.osType ?? ''} (${r.data?.image?.label ?? r.properties.storageProfile?.imageReference?.offer ?? ''})`],
              ['Status', <StatusPill status={powerStateLabel(ps)} />],
              ['Administrator username', r.properties.osProfile?.adminUsername],
              ['Managed identity', r.identity?.principalId ? 'System assigned' : 'Disabled'],
            ]}
          />
        </div>
        <div>
          <h3 className="section-title">Size and networking</h3>
          <Props
            rows={[
              ['Size', size ? `${size.name} (${size.vCPUs} vCPU, ${size.memoryGB} GiB)` : r.properties.hardwareProfile?.vmSize],
              ['Estimated cost', size ? `${formatMoney(size.pricePerHour * 730)} / month while running` : '—'],
              ['Public IP', net.publicIp ? <span className="mono">{net.publicIp}</span> : 'None'],
              ['Private IP', <span className="mono">{net.privateIp}</span>],
              ['Network/subnet', net.vnet ? <a href={resourceHref(net.vnet.id)}>{`${net.vnet.name}/${net.subnet?.name}`}</a> : '—'],
            ]}
          />
        </div>
      </div>
    </>
  );
}

function VmConnect({ r }: { r: Resource }) {
  const s = useCloud();
  const net = vmNetworkInfo(r, s);
  const user = r.properties.osProfile?.adminUsername ?? 'azureuser';
  const host = net.publicIp ?? net.privateIp;
  const cmd = `ssh ${user}@${host}`;
  if (r.data?.osType === 'Windows') {
    return (
      <>
        <Callout title="RDP connection">Windows VMs use Remote Desktop on port 3389. This simulator has no RDP client. Use <b>Run command</b> (PowerShell) to manage it, for example, to install IIS with <code>Install-WindowsFeature -Name Web-Server</code>.</Callout>
        <Props rows={[['IP address', host ?? '—'], ['Port', '3389'], ['User', user]]} />
      </>
    );
  }
  return (
    <>
      <p>Connect from Cloud Shell over SSH. Start the VM, assign a public IP and allow TCP port 22 from your IP address in the network security group.</p>
      <CliBox cmd={cmd} onRun={() => terminal.runCommand(cmd)} />
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={!net.publicIp} onClick={() => terminal.runCommand(cmd)}>
          Connect using Cloud Shell
        </button>
      </div>
      <h3 className="section-title">Checks</h3>
      <Props
        rows={[
          ['VM status', <StatusPill status={powerStateLabel(vmPowerState(r))} />],
          ['Public IP', net.publicIp ?? 'Not available (only accessible from virtual network)'],
          ['Authentication', r.properties.osProfile?.linuxConfiguration?.disablePasswordAuthentication === false ? 'Password' : 'SSH key (~/.ssh/id_rsa from your Cloud Shell)'],
        ]}
      />
    </>
  );
}

function VmNetworking({ r }: { r: Resource }) {
  const s = useCloud();
  const net = vmNetworkInfo(r, s);
  const nicNsg = net.nic?.properties.networkSecurityGroup?.id ? findResource(net.nic.properties.networkSecurityGroup.id) : undefined;
  const subnetNsg = net.subnet?.properties?.networkSecurityGroup?.id ? findResource(net.subnet.properties.networkSecurityGroup.id) : undefined;
  return (
    <>
      <Props
        rows={[
          ['Network interface', net.nic ? <a href={resourceHref(net.nic.id)}>{net.nic.name}</a> : '—'],
          ['Public IP', net.publicIp ? <span className="mono">{net.publicIp}</span> : '—'],
          ['Private IP', <span className="mono">{net.privateIp}</span>],
          ['Network/subnet', net.vnet ? `${net.vnet.name}/${net.subnet?.name}` : '—'],
        ]}
      />
      <ConnectionTest r={r}/>
      {!nicNsg && !subnetNsg ? <Callout kind="warn">No NSG is attached. The lab blocks public inbound traffic by default. Private traffic still requires a valid network path.</Callout> : null}
      {[
        ['Subnet network security group', subnetNsg],
        ['Network interface security group', nicNsg],
      ].map(([label, nsg]) =>
        nsg ? (
          <div key={(nsg as Resource).id}>
            <h3 className="section-title row" style={{ gap: 10 }}>
              {label as string}: <a href={resourceHref((nsg as Resource).id)}>{(nsg as Resource).name}</a>
              <span className="spacer" />
              <button className="btn small primary" onClick={() => openAddRule(nsg as Resource, 'Inbound')}>
                Add inbound port rule
              </button>
            </h3>
            <NsgRulesTable nsg={nsg as Resource} direction="Inbound" />
          </div>
        ) : null,
      )}
      <Callout>When both the subnet and network interface have an NSG, inbound traffic must be allowed by <b>both</b> (the subnet NSG is evaluated first, then the NIC NSG).</Callout>
    </>
  );
}

function VmSize({ r }: { r: Resource }) {
  useCloud();
  const cur = r.properties.hardwareProfile?.vmSize;
  const [sel, setSel] = useState(cur);
  const { busy, run } = useAsync();
  const args = ['vm', 'resize', ...gn(r), '--size', sel];
  return (
    <>
      <p className="muted">Resizing restarts the VM. Compute charges depend on the VM size and apply while it is allocated.</p>
      <DataTable
        rows={VM_SIZES}
        rowKey={(x) => x.name}
        onRowClick={(x) => setSel(x.name)}
        columns={[
          { key: 'sel', title: '', render: (x) => <input type="radio" checked={sel === x.name} readOnly /> },
          { key: 'n', title: 'VM size', render: (x) => <b>{x.name}</b> },
          { key: 'f', title: 'Family', render: (x) => x.family },
          { key: 'c', title: 'vCPU', render: (x) => x.vCPUs },
          { key: 'm', title: 'RAM (GiB)', render: (x) => x.memoryGB },
          { key: 'd', title: 'Data disks', render: (x) => x.maxDataDisks },
          { key: 'p', title: 'Cost/month', render: (x) => formatMoney(x.pricePerHour * 730) },
          { key: 'cur', title: '', render: (x) => (x.name === cur ? <span className="pill info">Current</span> : null) },
        ]}
      />
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={busy || sel === cur} onClick={() => run(() => portalAction('Resize virtual machine', args, { subscription: r.subscriptionId, success: `Resized to ${sel}` }))}>
          {busy ? 'Cambiando...' : 'Resize'}
        </button>
        <span className="mono small muted">{cliText(args)}</span>
      </div>
    </>
  );
}

function VmAutoShutdown({ r }: { r: Resource }) {
  useCloud();
  const cfg = r.data?.autoShutdown;
  const [on, setOn] = useState(!!cfg);
  const [time, setTime] = useState(cfg?.time ? `${cfg.time.slice(0, 2)}:${cfg.time.slice(2)}` : '19:00');
  const [email, setEmail] = useState(cfg?.email ?? '');
  const { busy, run } = useAsync();
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const args = on ? ['vm', 'auto-shutdown', ...gn(r), '--time', time.replace(':', ''), ...(email ? ['--email', email] : [])] : ['vm', 'auto-shutdown', ...gn(r), '--off'];
  const utcNow = new Date().toISOString().slice(11, 16);
  const dirty = on !== !!cfg || (on && (time.replace(':', '') !== cfg?.time || (email || null) !== (cfg?.email ?? null)));
  return (
    <div style={{ maxWidth: 640 }}>
      <Callout>
        Automatically stop and <b>deallocate</b> the VM at the selected time each day. Current time (<span className="mono">{utcNow}</span> UTC).
      </Callout>
      <Checkbox checked={on} onChange={setOn} label="Enable auto-shutdown" />
      {on ? (
        <>
          <Field label="Scheduled shutdown time (UTC)" required error={valid ? null : 'Use HH:MM, for example 19:00'}>
            <TextInput value={time} onChange={setTime} mono />
          </Field>
          <Field label="Notification email" help="A message appears in the simulated inbox when the VM shuts down.">
            <TextInput value={email} onChange={setEmail} placeholder="you@example.com" />
          </Field>
        </>
      ) : null}
      {cfg?.lastRun ? <div className="muted small">Last run: {cfg.lastRun}</div> : null}
      <CliBox cmd={cliText(args)} />
      <button className="btn primary" style={{ marginTop: 10 }} disabled={busy || (on && !valid) || !dirty} onClick={() => run(() => portalAction('Configure auto-shutdown', args, { subscription: r.subscriptionId, success: on ? `Auto-shutdown at ${time} UTC` : 'Auto-shutdown disabled' }))}>
        Save
      </button>
    </div>
  );
}

function VmRunCommand({ r }: { r: Resource }) {
  const win = r.data?.osType === 'Windows';
  const [script, setScript] = useState(win ? 'Install-WindowsFeature -Name Web-Server' : 'apt-get update\napt-get install -y nginx\nsystemctl status nginx --no-pager');
  const [out, setOut] = useState<string | null>(null);
  const { busy, run } = useAsync();
  const args = ['vm', 'run-command', 'invoke', ...gn(r), '--command-id', win ? 'RunPowerShellScript' : 'RunShellScript', '--scripts', script];
  return (
    <>
      <p className="muted">Run a script through the Azure VM agent without opening SSH or other inbound ports. The script runs as {win ? 'administrator' : 'root'}.</p>
      <Field stack label={win ? 'PowerShell script' : 'Shell script (Bash)'}>
        <textarea className="textarea" rows={8} value={script} onChange={(e) => setScript(e.target.value)} />
      </Field>
      <div className="btn-row">
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              setOut(null);
              const res = await portalAction('Run command', args, { subscription: r.subscriptionId, quiet: true });
              if (res) {
                const msg = res.json?.value?.map((v: any) => v.message).join('\n') ?? res.out;
                setOut(msg);
              }
            })
          }
        >
          {busy ? 'Running…' : 'Run'}
        </button>
      </div>
      {out !== null ? (
        <>
          <h3 className="section-title">Output</h3>
          <CodeBlock code={out} wrap />
        </>
      ) : null}
    </>
  );
}

function VmDisks({ r }: { r: Resource }) {
  const s = useCloud();
  const os = r.properties.storageProfile?.osDisk;
  const data = r.properties.storageProfile?.dataDisks ?? [];
  const rows = [{ ...os, kind: 'OS' }, ...data.map((d: any) => ({ ...d, kind: 'Data' }))].filter(Boolean);
  return (
    <DataTable
      rows={rows}
      rowKey={(d: any) => d.name}
      columns={[
        { key: 'n', title: 'Disk name', render: (d: any) => (d.managedDisk?.id && findResource(d.managedDisk.id) ? <a href={resourceHref(d.managedDisk.id)}>{d.name}</a> : d.name) },
        { key: 'k', title: 'Type', render: (d: any) => d.kind },
        { key: 'lun', title: 'LUN', render: (d: any) => d.lun ?? '—' },
        { key: 'sku', title: 'Storage type', render: (d: any) => d.managedDisk?.storageAccountType ?? findResource(d.managedDisk?.id ?? '', s)?.sku?.name ?? '—' },
        { key: 'sz', title: 'Size (GiB)', render: (d: any) => d.diskSizeGB ?? findResource(d.managedDisk?.id ?? '', s)?.properties.diskSizeGB ?? '—' },
      ]}
    />
  );
}

function VmIdentity({ r }: { r: Resource }) {
  useCloud();
  const on = !!r.identity?.principalId;
  return (
    <>
      <p>A system-assigned managed identity lets apps on this VM access Azure services such as Key Vault and Storage without storing credentials. Deleting the VM also deletes its identity.</p>
      <Props rows={[['Status', on ? 'Enabled' : 'Disabled'], ['Object (principal) ID', on ? <span className="mono">{r.identity!.principalId}</span> : '—']]} />
      <div className="btn-row" style={{ marginTop: 12 }}>
        {!on ? (
          <button className="btn primary" onClick={() => portalAction('Enable managed identity', ['vm', 'identity', 'assign', ...gn(r)], { subscription: r.subscriptionId, success: 'System-assigned identity enabled' })}>
            Enable system-assigned identity
          </button>
        ) : (
          <span className="muted">To grant permissions, open <i>Access control (IAM)</i> on the target resource and assign a role to the identity "{r.name}".</span>
        )}
      </div>
    </>
  );
}

const vmCmd = (label: string, title: string, args: string[], r: Resource, confirm?: string) => async () => {
  if (confirm && !(await confirmDialog({ title, message: confirm, confirmText: label }))) return;
  await portalAction(title, args, { subscription: r.subscriptionId, success: `${title}: ${r.name}` });
};

export const COMPUTE_BLADES: Record<string, TypeBlade> = {
  'microsoft.compute/virtualmachines': {
    commands: (r) => {
      const ps = vmPowerState(r);
      return [
        { label: 'Connect', icon: 'terminal', onClick: () => (location.hash = resourceHref(r.id, 'connect')) },
        { label: 'Start', icon: 'play', disabled: ps === 'running' || ps === 'starting', onClick: vmCmd('Start', 'Start virtual machine', ['vm', 'start', ...gn(r)], r) },
        { label: 'Restart', icon: 'restart', disabled: ps !== 'running', onClick: vmCmd('Restart', 'Restart Virtual Machine', ['vm', 'restart', ...gn(r)], r) },
        { label: 'Stop', icon: 'stop', disabled: ps === 'deallocated' || ps === 'deallocating', onClick: vmCmd('Stop', 'Stop (deallocate) virtual machine', ['vm', 'deallocate', ...gn(r)], r, 'The VM will stop and disengage: you will stop paying for the process. If the public IP is dynamic, it can change.') },
      ];
    },
    Overview: VmOverview,
    sections: [
      { id: 'connect', label: 'Connect', icon: 'terminal', group: 'Connect', Comp: VmConnect },
      { id: 'networking', label: 'Networking', icon: 'network', group: 'Configuration', Comp: VmNetworking },
      { id: 'disks', label: 'Disks', icon: 'file', group: 'Configuration', Comp: VmDisks },
      { id: 'size', label: 'Size', icon: 'chart', group: 'Configuration', Comp: VmSize },
      { id: 'identity', label: 'Identity', icon: 'key', group: 'Configuration', Comp: VmIdentity },
      { id: 'autoshutdown', label: 'Auto-shutdown', icon: 'stop', group: 'Operations', Comp: VmAutoShutdown },
      { id: 'runcommand', label: 'Run command', icon: 'code', group: 'Operations', Comp: VmRunCommand },
      { id: 'metrics', label: 'Metrics', icon: 'chart', group: 'Monitoring', Comp: MetricsSection },
    ],
    cli: (r) => [
      { label: 'See the public IP', cmd: `az vm show -d ${gn(r).join(' ')} --query publicIps -o tsv` },
      { label: 'Open port 80', cmd: `az vm open-port ${gn(r).join(' ')} --port 80` },
      { label: 'Deallocate to stop compute charges', cmd: `az vm deallocate ${gn(r).join(' ')}` },
    ],
  },
  'microsoft.compute/disks': {
    Overview: ({ r }) => (
      <Props
        rows={[
          ['Size', `${r.properties.diskSizeGB} GiB`],
          ['Type', r.sku?.name],
          ['Status', r.properties.diskState],
          ['Operating system', r.properties.osType ?? '—'],
          ['Owner', r.managedBy ? <a href={resourceHref(r.managedBy)}>{r.managedBy.split('/').pop()}</a> : 'Unattached'],
        ]}
      />
    ),
  },
  'microsoft.compute/virtualmachinescalesets': {
    Overview: ({ r }) => <Props rows={[['Capacity', String(r.sku?.capacity ?? 0)], ['Size', r.sku?.name]]} />,
    sections: [{ id: 'metrics', label: 'Metrics', icon: 'chart', group: 'Monitoring', Comp: MetricsSection }],
  },
};

export function vmPowerLabel(r: Resource) {
  return ciEq(r.type, 'Microsoft.Compute/virtualMachines') ? powerStateLabel(vmPowerState(r)) : null;
}
