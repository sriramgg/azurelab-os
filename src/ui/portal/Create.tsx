import { GATEWAY, FRONT_DOOR, LOAD_BALANCER, origins } from '../../engine/providers/edge';
import { labLabel } from '../../engine/labLabel';
// Asistentes de creación de recursos (como "Create" en el portal). Cada asistente genera los comandos az
// equivalentes, que se muestran en "Review + Create" y se ejecutan contra la nube simulada.
import { useMemo, useState } from 'react';
import type { CloudState } from '../../engine/types';
import { useCloud, navigate, useRoute, resourceHref, rgHref } from '../hooks';
import { ServiceIcon } from '../components/Icons';
import { Callout, CliBox, Field, Select, TextInput, Checkbox, Spinner } from '../components/common';
import { Crumbs } from './blade';
import { az, cliText, errorText, tipText } from '../portalCli';
import { notify } from '../../engine/arm';
import { getProvider } from '../../engine/registry';
import { resourceId } from '../../engine/ids';
import { LOCATIONS, VM_IMAGES, VM_SIZES, WEB_RUNTIMES, APP_SERVICE_SKUS, SQL_OBJECTIVES, ACR_SKUS, K8S_VERSIONS, STORAGE_SKUS, GLOBALLY_TAKEN } from '../../engine/catalog';
import { formatMoney, guid, parseCidr, cidrContains } from '../../engine/util';
import { SB_SKUS } from '../../engine/providers/servicebus';
import { getState, flushSave } from '../../engine/store';
import { flushRemote, isRemote, hasPendingRemoteWrites } from '../../engine/persistence';
import { toast } from '../uiStore';
import { terminal } from '../terminal/controller';

type V = Record<string, any>;
type Opt = string | { value: string; label: string };

interface F {
  key: string;
  label: string;
  tab: string;
  type?: 'text' | 'password' | 'select' | 'checkbox' | 'textarea';
  options?: (v: V, s: CloudState) => Opt[];
  def?: (s: CloudState, q: URLSearchParams) => any;
  required?: boolean;
  help?: string | ((v: V) => string);
  validate?: (val: any, v: V, s: CloudState) => string | null;
  show?: (v: V) => boolean;
  section?: string;
}

interface Cmd {
  title: string;
  args: string[];
}

function preview(c: Cmd) {
  return cliText(c.args.map((a, i) => c.args[i-1] === '--admin-password' || (c.args[i-1] === '-p' && c.args[0] === 'sql') ? '<password>' : a));
}

function vmSubnets(v: V, s: CloudState): string[] {
  const network = s.resources.find(r => r.type.toLowerCase() === 'microsoft.network/virtualnetworks' &&
    r.name === v.vnet && r.location === v.location && r.subscriptionId === v.sub && r.resourceGroup.toLowerCase() === String(rgName(v)).toLowerCase());
  return (network?.properties.subnets ?? []).map((x: any) => x.name);
}

interface WizardDef {
  id: string;
  title: string;
  icon: string;
  type?: string;
  intro: string;
  tabs: string[];
  fields: F[];
  commands: (v: V, s: CloudState) => Cmd[];
  target: (v: V, s: CloudState) => string;
  cost?: (v: V) => number | null;
}

// ---------------------------------------------------------------- utilidades comunes

const rgName = (v: V) => (v.rg === '__new__' ? v.newRg : v.rg);
const rgCmd = (v: V): Cmd[] => (v.rg === '__new__' ? [{ title: 'Create resource group', args: ['group', 'create', '-n', v.newRg, '-l', v.location] }] : []);
const tagArgs = (v: V) => {
  const t = String(v.tags ?? '')
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter((x) => x.includes('='))
    .map(x => x.slice(0, x.indexOf('=')).trim() + '=' + x.slice(x.indexOf('=')+1).trim());
  return t.length ? ['--tags', ...t] : [];
};

function validateName(type: string, name: string, s: CloudState): string | null {
  if (!name) return 'This field cannot be empty.';
  const p = getProvider(type);
  if (p?.nameRule && !p.nameRule.test(name)) return p.nameRule.message.replace(/\{name\}/g, name).replace(/'\{n\w*\}'/g, `'${name}'`);
  if (p?.global) {
    if (GLOBALLY_TAKEN.has(name.toLowerCase()) || s.resources.some((r) => r.type.toLowerCase() === type.toLowerCase() && r.name.toLowerCase() === name.toLowerCase())) return `The name "${name}" is already in use. Choose a globally unique name by adding initials or a number.`;
  }
  return null;
}

function baseFields(type: string, opts: { nameLabel?: string; nameHelp?: string; locationless?: boolean } = {}): F[] {
  return [
    { key: 'sub', label: 'Subscription', tab: 'Basics', type: 'select', section: 'Project details', options: (_v, s) => s.subscriptions.map((x) => ({ value: x.id, label: labLabel(x.displayName) })), def: (s) => s.currentSubscriptionId, required: true },
    {
      key: 'rg',
      label: 'Resource group',
      tab: 'Basics',
      type: 'select',
      options: (v, s) => [{ value: '', label: 'Select a resource group' }, ...s.resourceGroups.filter((g) => g.subscriptionId === v.sub && !g.managedBy).map((g) => g.name), { value: '__new__', label: '(Create new)' }],
      def: (_s, q) => q.get('rg') ?? '',
      required: true,
      help: 'Logical container for related solution resources.',
    },
    { key: 'newRg', label: 'New resource group name', tab: 'Basics', show: (v) => v.rg === '__new__', required: true, validate: (val, v, s) => (val && s.resourceGroups.some((g) => g.subscriptionId === v.sub && g.name.toLowerCase() === String(val).toLowerCase()) ? 'A group with that name already exists.' : !/^[-\w._()]{1,90}$/.test(val ?? '') || String(val).endsWith('.') ? 'Invalid name.' : null) },
    { key: 'name', label: opts.nameLabel ?? 'Name', tab: 'Basics', section: 'Instance details', required: true, help: opts.nameHelp, validate: (val, _v, s) => validateName(type, val, s) },
    ...(opts.locationless ? [] : [{ key: 'location', label: 'Region', tab: 'Basics', type: 'select' as const, options: () => LOCATIONS.map((l) => ({ value: l.name, label: `(${l.geo}) ${l.displayName}` })), def: () => 'westeurope', required: true }]),
  ];
}

const tagsField: F = { key: 'tags', label: 'Tags', tab: 'Tags', type: 'textarea', help: 'Enter name=value pairs on separate lines or separated by commas, for example environment=dev, project=web.' };

// ---------------------------------------------------------------- definiciones de asistentes

function routeWizard(id:'gateway'|'frontdoor',type:string,label:string):WizardDef {
  const options = (v:V,s:CloudState) => origins(type,v.sub,s).map(r=>({value:r.id,label:r.name+' · '+r.type.split('/').pop()}));
  const validate = (value:string) => /^\/(?!\/)[^\s?#]*$/.test(value) ? null : 'Enter a path beginning with / without a query or fragment.';
  return { id,type,title:'Create '+label,icon:'network',intro:'Configure priority routing and an HTTP health probe. This lab command runs only in the simulator.',
    tabs:['Basics','Routing','Tags'], fields:[
      ...baseFields(type),
      {key:'primary',tab:'Routing',label:'Primary origin',type:'select',required:true,options:(v,s)=>[{value:'',label:'Select an origin'},...options(v,s)],
        help:'Start with an App Service. You can also use a load balancer or AKS ingress.'},
      {key:'secondary',tab:'Routing',label:'Backup origin',type:'select',options:(v,s)=>[{value:'',label:'None'},...options(v,s).filter(o=>o.value!==v.primary)]},
      {key:'prefix',tab:'Routing',label:'Path prefix',required:true,def:()=>'/',validate},
      {key:'probe',tab:'Routing',label:'Probe path',required:true,def:()=>'/',validate,help:'A healthy origin returns HTTP 200.'},tagsField],
    commands:v=>[...rgCmd(v),{title:'Create '+label,args:['network','lab-route','create','--kind',id,'-g',rgName(v),'-n',v.name,'-l',v.location,
      '--primary',v.primary,...(v.secondary?['--secondary',v.secondary]:[]),'--prefix',v.prefix,'--probe',v.probe,...tagArgs(v)]}],
    target:v=>resourceId(v.sub,rgName(v),type,v.name),
  };
}

const WIZARDS: Record<string, WizardDef> = {
  gateway:routeWizard('gateway',GATEWAY,'Application Gateway'),
  frontdoor:routeWizard('frontdoor',FRONT_DOOR,'Front Door profile'),
  lb:{id:'lb',title:'Create load balancer',icon:'lb',type:LOAD_BALANCER,
    intro:'Create a Standard load balancer, a public IP and a backend pool. Add the probe and rule under Traffic.',
    tabs:['Basics','Tags'],fields:[...baseFields(LOAD_BALANCER),tagsField],
    commands:v=>[...rgCmd(v),{title:'Create load balancer',args:['network','lb','create','-g',rgName(v),'-n',v.name,'-l',v.location,
      '--public-ip-address',v.name+'-pip','--sku','Standard',...tagArgs(v)]}],
    target:v=>resourceId(v.sub,rgName(v),LOAD_BALANCER,v.name)},

  rg: {
    id: 'rg',
    title: 'Create a resource group',
    icon: 'rg',
    intro: 'A resource group logically organizes related Azure resources, usually resources that share the same lifecycle.',
    tabs: ['Basics', 'Tags'],
    fields: [
      { key: 'sub', label: 'Subscription', tab: 'Basics', type: 'select', section: 'Project details', options: (_v, s) => s.subscriptions.map((x) => ({ value: x.id, label: labLabel(x.displayName) })), def: (s) => s.currentSubscriptionId, required: true },
      { key: 'name', label: 'Resource group', tab: 'Basics', required: true, validate: (val, v, s) => (!/^[-\w._()]{1,90}$/.test(val ?? '') || String(val).endsWith('.') ? 'The name may contain letters, numbers, hyphens, underscores, periods and parentheses (max 90 characters).' : s.resourceGroups.some((g) => g.subscriptionId === v.sub && g.name.toLowerCase() === String(val).toLowerCase()) ? 'A resource group with that name already exists.' : null) },
      { key: 'location', label: 'Region', tab: 'Basics', type: 'select', section: 'Resource details', options: () => LOCATIONS.map((l) => ({ value: l.name, label: `(${l.geo}) ${l.displayName}` })), def: () => 'westeurope', required: true, help: 'Where group metadata is stored. Its resources can be in other regions.' },
      tagsField,
    ],
    commands: (v) => [{ title: 'Create resource group', args: ['group', 'create', '-n', v.name, '-l', v.location, ...tagArgs(v)] }],
    target: (v) => `/subscriptions/${v.sub}/resourceGroups/${v.name}`,
    cost: () => 0,
  },
  storage: {
    id: 'storage',
    title: 'Create a storage account',
    icon: 'storage',
    type: 'Microsoft.Storage/storageAccounts',
    intro: 'Azure Storage provides scalable storage for blobs, files, queues and tables.',
    tabs: ['Basics', 'Advanced', 'Tags'],
    fields: [
      ...baseFields('Microsoft.Storage/storageAccounts', { nameLabel: 'Storage account name', nameHelp: 'Use a unique name with 3–24 lowercase letters or digits.' }),
      { key: 'perf', label: 'Performance', tab: 'Basics', type: 'select', options: () => [{ value: 'Standard', label: 'Standard: recommended for most scenarios (v2)' }, { value: 'Premium', label: 'Premium: low latency (SSD)' }], def: () => 'Standard' },
      { key: 'redundancy', label: 'Redundancy', tab: 'Basics', type: 'select', options: (v) => (v.perf === 'Premium' ? [{ value: 'LRS', label: STORAGE_SKUS.Premium_LRS?.label ?? 'LRS' }] : ['LRS', 'ZRS', 'GRS', 'RAGRS'].map((x) => ({ value: x, label: STORAGE_SKUS[`Standard_${x}`]?.label ?? x }))), def: () => 'LRS', help: (v) => STORAGE_SKUS[`${v.perf ?? 'Standard'}_${v.redundancy ?? 'LRS'}`]?.copies ?? '' },
      { key: 'tier', label: 'Access tier', tab: 'Advanced', type: 'select', section: 'Blob storage', options: () => [{ value: 'Hot', label: 'Hot: frequently accessed data' }, { value: 'Cool', label: 'Cool: infrequently accessed data' }, { value: 'Cold', label: 'Cold' }], def: () => 'Hot', show: (v) => v.perf !== 'Premium' },
      { key: 'anon', label: 'Allow anonymous access on individual containers', tab: 'Advanced', type: 'checkbox', section: 'Security', def: () => false, help: 'Required for publishing blobs without authentication.' },
      { key: 'sharedKey', label: 'Enable storage account key access', tab: 'Advanced', type: 'checkbox', def: () => true },
      { key: 'tls', label: 'Minimum TLS version', tab: 'Advanced', type: 'select', options: () => ['TLS1_2', 'TLS1_3'], def: () => 'TLS1_2' },
      tagsField,
    ],
    commands: (v) => [
      ...rgCmd(v),
      { title: 'Create storage account', args: ['storage', 'account', 'create', '-n', v.name, '-g', rgName(v), '-l', v.location, '--sku', `${v.perf}_${v.redundancy}`, '--kind', v.perf === 'Premium' ? 'BlockBlobStorage' : 'StorageV2', ...(v.perf !== 'Premium' ? ['--access-tier', v.tier] : []), '--allow-blob-public-access', String(!!v.anon), '--allow-shared-key-access', String(!!v.sharedKey), '--min-tls-version', v.tls, ...tagArgs(v)] },
    ],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.Storage/storageAccounts', v.name),
    cost: (v) => (STORAGE_SKUS[`${v.perf}_${v.redundancy}`]?.priceGB ?? 0.02) * 10,
  },
  vm: {
    id: 'vm',
    title: 'Create a virtual machine',
    icon: 'vm',
    type: 'Microsoft.Compute/virtualMachines',
    intro: 'Create a Linux or Windows virtual machine. Select a simulated Marketplace image and configure SSH or password access, disks and networking.',
    tabs: ['Basics', 'Disks', 'Networking', 'Management', 'Tags'],
    fields: [
      ...baseFields('Microsoft.Compute/virtualMachines', { nameLabel: 'Virtual machine name' }),
      { key: 'image', label: 'Image', tab: 'Basics', type: 'select', options: () => VM_IMAGES.map((i) => ({ value: i.alias, label: i.displayName })), def: () => 'Ubuntu2404' },
      { key: 'size', label: 'Size', tab: 'Basics', type: 'select', options: () => VM_SIZES.map((x) => ({ value: x.name, label: `${x.name} - ${x.vCPUs} vcpu, ${x.memoryGB} GiB RAM (${formatMoney(x.pricePerHour * 730)}/month)` })), def: () => 'Standard_B1s' },
      { key: 'auth', label: 'Authentication type', tab: 'Basics', type: 'select', section: 'Administrator account', options: (v) => (VM_IMAGES.find((i) => i.alias === v.image)?.os === 'Windows' ? [{ value: 'password', label: 'Password' }] : [{ value: 'ssh', label: 'SSH public key (recommended)' }, { value: 'password', label: 'Password' }]), def: () => 'ssh' },
      { key: 'user', label: 'Username', tab: 'Basics', required: true, def: () => 'azureuser', validate: (val) => (['admin', 'administrator', 'root', 'guest', 'user', 'test'].includes(String(val).toLowerCase()) ? `"${val}" is reserved.` : null) },
      { key: 'password', label: 'Password', tab: 'Basics', type: 'password', required: true, show: (v) => v.auth === 'password' || VM_IMAGES.find((i) => i.alias === v.image)?.os === 'Windows', help: 'Use a practice password with at least 12 characters for Windows or 6 for Linux. Include three of uppercase, lowercase, numbers and symbols.' },
      { key: 'ports', label: 'Public inbound ports', tab: 'Basics', type: 'select', section: 'Inbound port rules', options: (v) => (VM_IMAGES.find((i) => i.alias === v.image)?.os === 'Windows' ? [{ value: 'none', label: 'None' }, { value: 'rdp', label: 'Allow RDP (3389)' }, { value: 'rdp-http', label: 'Allow RDP (3389) and HTTP (80)' }] : [{ value: 'none', label: 'None' }, { value: 'ssh', label: 'Allow SSH (22)' }, { value: 'ssh-http', label: 'Allow SSH (22) and HTTP (80)' }]), def: () => 'ssh', help: 'For a private VM choose None. In this lab the rules are simulated.' },
      { key: 'disk', label: 'OS disk type', tab: 'Disks', type: 'select', options: () => [{ value: 'Premium_LRS', label: 'Premium SSD' }, { value: 'StandardSSD_LRS', label: 'Standard SSD' }, { value: 'Standard_LRS', label: 'Standard HDD' }], def: () => 'StandardSSD_LRS' },
      { key: 'vnet', label: 'Virtual network', tab: 'Networking', type: 'select', section: 'Network interface', options: (v, s) => [{ value: '', label: `(new) ${v.name || 'vm'}VNET` }, ...s.resources.filter((r) => r.type === 'Microsoft.Network/virtualNetworks' && r.subscriptionId === v.sub && r.resourceGroup.toLowerCase() === String(rgName(v) ?? '').toLowerCase() && r.location === v.location).map((r) => r.name)], def: () => '', help: 'Select an existing network and subnet or create a network with address space 10.0.0.0/16.' },
      { key: 'subnet', label: 'Subnet', tab: 'Networking', type: 'select', required: true, show: v => !!v.vnet,
        options: (v,s) => [{value:'', label:'Select an existing subnet'}, ...vmSubnets(v,s)],
        validate: (val,v,s) => vmSubnets(v,s).includes(val) ? null : 'Choose a subnet in the selected virtual network.' },
      { key: 'pip', label: 'Public IP', tab: 'Networking', type: 'checkbox', def: () => true, help: 'Without a public IP, the VM is reachable from its private network.' },
      { key: 'identity', label: 'Enable system-assigned managed identity', tab: 'Management', type: 'checkbox', def: () => false },
      { key: 'customData', label: 'Custom data (cloud-init)', tab: 'Management', type: 'textarea', help: 'Runs at first boot, for example #!/bin/bash\\napt-get install -y nginx' },
      tagsField,
    ],
    commands: (v) => {
      const os = VM_IMAGES.find((i) => i.alias === v.image)?.os;
      const args = ['vm', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, '--image', v.image, '--size', v.size, '--admin-username', v.user, '--storage-sku', v.disk];
      if (os === 'Windows' || v.auth === 'password') args.push('--admin-password', v.password ?? '', ...(os !== 'Windows' ? ['--authentication-type', 'password'] : []));
      else args.push('--generate-ssh-keys');
      if (v.vnet) args.push('--vnet-name', v.vnet, '--subnet', v.subnet);
      if (!v.pip) args.push('--public-ip-address', '');
      args.push('--nsg-rule', v.ports === 'none' ? 'NONE' : os === 'Windows' ? 'RDP' : 'SSH');
      if (v.identity) args.push('--assign-identity', '[system]');
      if (v.customData) args.push('--custom-data', String(v.customData).replace(/\\n/g, '\n'));
      args.push(...tagArgs(v));
      const out: Cmd[] = [...rgCmd(v), { title: 'Create virtual machine', args }];
      if (String(v.ports).endsWith('http')) out.push({ title: 'Open port 80', args: ['vm', 'open-port', '-g', rgName(v), '-n', v.name, '--port', '80', '--priority', '1010'] });
      return out;
    },
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.Compute/virtualMachines', v.name),
    cost: (v) => (VM_SIZES.find((x) => x.name === v.size)?.pricePerHour ?? 0) * 730 + 5,
  },
  webapp: {
    id: 'webapp',
    title: 'Create web app',
    icon: 'webapp',
    type: 'Microsoft.Web/sites',
    intro: 'Host web applications and REST APIs on a managed App Service plan.',
    tabs: ['Basics', 'Tags'],
    fields: [
      ...baseFields('Microsoft.Web/sites', { nameLabel: 'Name', nameHelp: 'Unique hostname <name>.azurewebsites.net (globally unique).' }),
      { key: 'runtime', label: 'Runtime stack', tab: 'Basics', type: 'select', options: () => WEB_RUNTIMES.filter((x) => x.os === 'linux').map((x) => ({ value: x.id, label: x.label })), def: () => 'NODE:20-lts' },
      { key: 'plan', label: 'Linux plan', tab: 'Basics', type: 'select', section: 'Pricing tier', options: (v, s) => [{ value: '', label: `(New) ASP-${v.name || 'app'}` }, ...s.resources.filter((r) => r.type.toLowerCase() === 'microsoft.web/serverfarms' && r.subscriptionId === v.sub && r.properties.reserved && r.location === v.location).map((r) => ({ value: r.id, label: `${r.name} (${r.sku?.name})` }))], def: () => '' },
      { key: 'sku', label: 'Pricing plan', tab: 'Basics', type: 'select', show: (v) => !v.plan, options: () => APP_SERVICE_SKUS.filter((x) => x.name !== 'Y1' && x.name !== 'EP1').map((x) => ({ value: x.name, label: `${x.name} · ${x.description} (${formatMoney(x.pricePerHour * 730)}/month)` })), def: () => 'B1', help: 'F1 has limited capacity. Select S1 or above for deployment slots and autoscaling.' },
      { key: 'identity', label: 'Enable system-assigned managed identity', tab: 'Basics', type: 'checkbox', def: () => false },
      tagsField,
    ],
    commands: (v) => {
      const planName = v.plan ? String(v.plan).split('/').pop()! : `ASP-${v.name}`;
      const out: Cmd[] = [...rgCmd(v)];
      if (!v.plan) out.push({ title: 'Create App Service plan', args: ['appservice', 'plan', 'create', '-g', rgName(v), '-n', planName, '-l', v.location, '--sku', v.sku, '--is-linux'] });
      out.push({ title: 'Create web app', args: ['webapp', 'create', '-g', rgName(v), '-n', v.name, '-p', v.plan || planName, '--runtime', v.runtime, ...(v.identity ? ['--assign-identity', '[system]'] : []), ...tagArgs(v)] });
      return out;
    },
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.Web/sites', v.name),
    cost: (v) => (v.plan ? 0 : (APP_SERVICE_SKUS.find((x) => x.name === v.sku)?.pricePerHour ?? 0) * 730),
  },
  plan: {
    id: 'plan',
    title: 'Create an App Service plan',
    icon: 'plan',
    type: 'Microsoft.Web/serverfarms',
    intro: 'Choose the capacity and operating system for one or more web apps.',
    tabs: ['Basics', 'Tags'],
    fields: [
      ...baseFields('Microsoft.Web/serverfarms'),
      { key: 'os', label: 'Operating system', tab: 'Basics', type: 'select', options: () => ['Linux', 'Windows'], def: () => 'Linux' },
      { key: 'sku', label: 'Pricing plan', tab: 'Basics', type: 'select', options: () => APP_SERVICE_SKUS.filter((x) => x.name !== 'Y1' && x.name !== 'EP1').map((x) => ({ value: x.name, label: `${x.name} · ${x.description}` })), def: () => 'B1' },
      tagsField,
    ],
    commands: (v) => [...rgCmd(v), { title: 'Create plan', args: ['appservice', 'plan', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, '--sku', v.sku, ...(v.os === 'Linux' ? ['--is-linux'] : []), ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.Web/serverfarms', v.name),
    cost: (v) => (APP_SERVICE_SKUS.find((x) => x.name === v.sku)?.pricePerHour ?? 0) * 730,
  },
  sql: {
    id: 'sql',
    title: 'Create SQL database',
    icon: 'sqldb',
    type: 'Microsoft.Sql/servers/databases',
    intro: 'Choose a logical SQL server to manage database logins and firewall rules.',
    tabs: ['Basics', 'Networking', 'Tags'],
    fields: [
      ...baseFields('Microsoft.Sql/servers/databases', { nameLabel: 'Database name', locationless: true }).map((f) => (f.key === 'name' ? { ...f, validate: (val: any) => (!val ? 'This field cannot be empty.' : /[<>*%&:\\/?]/.test(val) ? 'Invalid name.' : null) } : f)),
      { key: 'server', label: 'Server', tab: 'Basics', type: 'select', options: (v, s) => [{ value: '', label: '(Create new)' }, ...s.resources.filter((r) => r.type === 'Microsoft.Sql/servers' && r.subscriptionId === v.sub).map((r) => ({ value: r.id, label: `${r.name} (${r.location})` }))], def: (_s, q) => q.get('server') ?? '' },
      { key: 'serverName', label: 'Server name', tab: 'Basics', section: 'New server', show: (v) => !v.server, required: true, help: '<name>.database.windows.net (globally unique).', validate: (val, _v, s) => validateName('Microsoft.Sql/servers', val, s) },
      { key: 'location', label: 'Location', tab: 'Basics', type: 'select', show: (v) => !v.server, options: () => LOCATIONS.map((l) => ({ value: l.name, label: `(${l.geo}) ${l.displayName}` })), def: () => 'westeurope' },
      { key: 'admin', label: 'Server admin login', tab: 'Basics', show: (v) => !v.server, required: true, def: () => 'sqladmin', validate: (val) => (['admin', 'administrator', 'sa', 'root', 'dbmanager'].includes(String(val).toLowerCase()) ? 'That name is reserved.' : null) },
      { key: 'password', label: 'Password', tab: 'Basics', type: 'password', show: (v) => !v.server, required: true, help: 'Use 8–128 characters and three of uppercase, lowercase, numbers or symbols.' },
      { key: 'objective', label: 'Compute and storage', tab: 'Basics', type: 'select', section: 'Database', options: () => Object.entries(SQL_OBJECTIVES).map(([k, x]) => ({ value: k, label: `${x.label} (${formatMoney(x.monthly)}/month)` })), def: () => 'Basic' },
      { key: 'allowAzure', label: 'Allow Azure services and resources to access this server', tab: 'Networking', type: 'checkbox', section: 'Firewall rules', def: () => false, show: (v) => !v.server },
      { key: 'allowShell', label: 'Add the simulated Cloud Shell IP (20.31.118.42) to firewall rules', tab: 'Networking', type: 'checkbox', def: () => true, show: (v) => !v.server },
      tagsField,
    ],
    commands: (v, s) => {
      const server = v.server ? s.resources.find((r) => r.id === v.server) : null;
      const srvName = server?.name ?? v.serverName;
      const srvRg = server?.resourceGroup ?? rgName(v);
      const out: Cmd[] = [...rgCmd(v)];
      if (!server) {
        out.push({ title: 'Create SQL server', args: ['sql', 'server', 'create', '-g', srvRg, '-n', srvName, '-l', v.location, '-u', v.admin, '-p', v.password ?? ''] });
        if (v.allowAzure) out.push({ title: 'Allow Azure services', args: ['sql', 'server', 'firewall-rule', 'create', '-g', srvRg, '-s', srvName, '-n', 'AllowAllWindowsAzureIps', '--start-ip-address', '0.0.0.0', '--end-ip-address', '0.0.0.0'] });
        if (v.allowShell) out.push({ title: 'Allow Cloud Shell', args: ['sql', 'server', 'firewall-rule', 'create', '-g', srvRg, '-s', srvName, '-n', 'CloudShell', '--start-ip-address', '20.31.118.42', '--end-ip-address', '20.31.118.42'] });
      }
      out.push({ title: 'Create database', args: ['sql', 'db', 'create', '-g', srvRg, '-s', srvName, '-n', v.name, '--service-objective', v.objective, ...tagArgs(v)] });
      return out;
    },
    target: (v, s) => {
      const server = v.server ? s.resources.find((r) => r.id === v.server) : null;
      return `${server?.id ?? resourceId(v.sub, rgName(v), 'Microsoft.Sql/servers', v.serverName)}/databases/${v.name}`;
    },
    cost: (v) => SQL_OBJECTIVES[v.objective]?.monthly ?? 0,
  },
  keyvault: {
    id: 'keyvault',
    title: 'Create a key vault',
    icon: 'keyvault',
    type: 'Microsoft.KeyVault/vaults',
    intro: 'Store test secrets and keys for applications to access with managed identities.',
    tabs: ['Basics', 'Access configuration', 'Tags'],
    fields: [
      ...baseFields('Microsoft.KeyVault/vaults', { nameLabel: 'Key vault name', nameHelp: 'Use a unique name with 3–24 letters, digits or hyphens.' }),
      { key: 'sku', label: 'Pricing tier', tab: 'Basics', type: 'select', options: () => [{ value: 'standard', label: 'Standard' }, { value: 'premium', label: 'Premium (HSM-protected keys)' }], def: () => 'standard' },
      { key: 'purge', label: 'Enable purge protection', tab: 'Basics', type: 'checkbox', def: () => false, help: 'Prevents permanent removal of the vault and its secrets during retention. This setting cannot be disabled later.' },
      { key: 'rbac', label: 'Permission model', tab: 'Access configuration', type: 'select', options: () => [{ value: 'rbac', label: 'Azure role-based access control (recommended)' }, { value: 'policy', label: 'Vault access policy' }], def: () => 'rbac', help: 'With RBAC, assign Key Vault Secrets Officer to add secrets. Owner alone does not grant secret access.' },
      tagsField,
    ],
    commands: (v) => [...rgCmd(v), { title: 'Create key vault', args: ['keyvault', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, '--sku', v.sku, '--enable-rbac-authorization', String(v.rbac === 'rbac'), ...(v.purge ? ['--enable-purge-protection', 'true'] : []), ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.KeyVault/vaults', v.name),
    cost: () => 0.5,
  },
  vnet: {
    id: 'vnet',
    title: 'Create virtual network',
    icon: 'vnet',
    type: 'Microsoft.Network/virtualNetworks',
    intro: 'Define a private address space and a subnet for connected resources.',
    tabs: ['Basics', 'IP addresses', 'Tags'],
    fields: [
      ...baseFields('Microsoft.Network/virtualNetworks', { nameLabel: 'Virtual network name' }),
      { key: 'space', label: 'IPv4 address space', tab: 'IP addresses', def: () => '10.0.0.0/16', required: true, validate: (val) => (/^\d+\.\d+\.\d+\.\d+\/\d+$/.test(val ?? '') ? null : 'Use CIDR notation, e.g. 10.0.0.0/16') },
      { key: 'subnet', label: 'Subnet name', tab: 'IP addresses', def: () => 'default', required: true },
      { key: 'subnetPrefix', label: 'Subnet address range', tab: 'IP addresses', def: () => '10.0.0.0/24', required: true, validate: (val) => (/^\d+\.\d+\.\d+\.\d+\/\d+$/.test(val ?? '') ? null : 'Use CIDR notation, e.g. 10.0.0.0/24') },
      tagsField,
    ],
    commands: (v) => [...rgCmd(v), { title: 'Create virtual network', args: ['network', 'vnet', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, '--address-prefixes', v.space, '--subnet-name', v.subnet, '--subnet-prefixes', v.subnetPrefix, ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.Network/virtualNetworks', v.name),
    cost: () => 0,
  },
  nsg: {
    id: 'nsg',
    title: 'Create network security group',
    icon: 'nsg',
    type: 'Microsoft.Network/networkSecurityGroups',
    intro: 'Apply inbound and outbound traffic rules to subnets or network interfaces.',
    tabs: ['Basics', 'Tags'],
    fields: [...baseFields('Microsoft.Network/networkSecurityGroups'), tagsField],
    commands: (v) => [...rgCmd(v), { title: 'Create NSG', args: ['network', 'nsg', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.Network/networkSecurityGroups', v.name),
    cost: () => 0,
  },
  pip: {
    id: 'pip',
    title: 'Create public IP address',
    icon: 'pip',
    type: 'Microsoft.Network/publicIPAddresses',
    intro: 'Assign a public IP to a simulated network resource.',
    tabs: ['Basics', 'Tags'],
    fields: [...baseFields('Microsoft.Network/publicIPAddresses'), { key: 'sku', label: 'SKU', tab: 'Basics', type: 'select', options: () => ['Standard', 'Basic'], def: () => 'Standard' }, { key: 'dns', label: 'DNS name label (optional)', tab: 'Basics', help: '<label>.<region>.cloudapp.azure.com' }, tagsField],
    commands: (v) => [...rgCmd(v), { title: 'Create Public IP', args: ['network', 'public-ip', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, '--sku', v.sku, ...(v.dns ? ['--dns-name', v.dns] : []), ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.Network/publicIPAddresses', v.name),
    cost: () => 3.65,
  },
  acr: {
    id: 'acr',
    title: 'Create a container registry',
    icon: 'acr',
    type: 'Microsoft.ContainerRegistry/registries',
    intro: 'Store private container images for use by applications and clusters.',
    tabs: ['Basics', 'Tags'],
    fields: [...baseFields('Microsoft.ContainerRegistry/registries', { nameLabel: 'Registry name', nameHelp: 'Use 5–50 alphanumeric characters for <name>.azurecr.io.' }), { key: 'sku', label: 'Pricing plan', tab: 'Basics', type: 'select', options: () => Object.entries(ACR_SKUS).map(([k, x]) => ({ value: k, label: `${k} · ${x.label} (${formatMoney(x.monthly)}/month)` })), def: () => 'Basic' }, tagsField],
    commands: (v) => [...rgCmd(v), { title: 'Create registry', args: ['acr', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, '--sku', v.sku, ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.ContainerRegistry/registries', v.name),
    cost: (v) => ACR_SKUS[v.sku]?.monthly ?? 5,
  },
  aks: {
    id: 'aks',
    title: 'Create Kubernetes cluster',
    icon: 'aks',
    type: 'Microsoft.ContainerService/managedClusters',
    intro: 'Configure a simulated Kubernetes cluster and its worker nodes.',
    tabs: ['Basics', 'Node pools', 'Integrations', 'Tags'],
    fields: [
      ...baseFields('Microsoft.ContainerService/managedClusters', { nameLabel: 'Kubernetes cluster name' }),
      { key: 'version', label: 'Kubernetes version', tab: 'Basics', type: 'select', options: () => K8S_VERSIONS.map((x) => ({ value: x, label: x + (x === '1.32.6' ? ' (default)' : '') })), def: () => '1.32.6' },
      { key: 'pool', label: 'System pool name', tab: 'Node pools', required: true, def: () => 'nodepool1', validate: (v) => /^[a-z][a-z0-9]{0,11}$/.test(v) ? null : 'Start with a lowercase letter. Use up to 12 lowercase letters or digits.' },
      { key: 'size', label: 'Node size', tab: 'Node pools', type: 'select', options: () => VM_SIZES.filter((x) => x.vCPUs >= 2).map((x) => ({ value: x.name, label: `${x.name} (${x.vCPUs} vCPU, ${x.memoryGB} GiB)` })), def: () => 'Standard_B2s' },
      { key: 'count', label: 'Node count', tab: 'Node pools', type: 'select', options: () => ['1', '2', '3', '5'], def: () => '2' },
      { key: 'acr', label: 'Container registry', tab: 'Integrations', type: 'select', options: (v, s) => [{ value: '', label: 'None' }, ...s.resources.filter((r) => r.type === 'Microsoft.ContainerRegistry/registries' && r.subscriptionId === v.sub).map((r) => r.name)], def: () => '', help: 'Grant the cluster AcrPull on this registry with --attach-acr.' },
      tagsField,
    ],
    commands: (v) => [...rgCmd(v), { title: 'Create AKS cluster', args: ['aks', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, '-k', v.version, '--nodepool-name', v.pool, '--node-count', v.count, '--node-vm-size', v.size, '--generate-ssh-keys', ...(v.acr ? ['--attach-acr', v.acr] : []), ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.ContainerService/managedClusters', v.name),
    cost: (v) => (VM_SIZES.find((x) => x.name === v.size)?.pricePerHour ?? 0.04) * 730 * Number(v.count ?? 1),
  },
  aci: {
    id: 'aci',
    title: 'Create a container instance',
    icon: 'aci',
    type: 'Microsoft.ContainerInstance/containerGroups',
    intro: 'Run a container image without managing a VM.',
    tabs: ['Basics', 'Networking', 'Tags'],
    fields: [
      ...baseFields('Microsoft.ContainerInstance/containerGroups', { nameLabel: 'Container name' }),
      { key: 'image', label: 'Image', tab: 'Basics', def: () => 'mcr.microsoft.com/azuredocs/aci-helloworld', required: true, help: 'Use a public image such as nginx or mcr.microsoft.com/azuredocs/aci-helloworld, or an image from your ACR (<registry>.azurecr.io/app:v1).' },
      { key: 'cpu', label: 'CPU cores', tab: 'Basics', type: 'select', options: () => ['1', '2'], def: () => '1' },
      { key: 'memory', label: 'Memory (GiB)', tab: 'Basics', type: 'select', options: () => ['1', '1.5', '2'], def: () => '1.5' },
      { key: 'dns', label: 'DNS name label', tab: 'Networking', help: '<label>.<region>.azurecontainer.io' },
      { key: 'port', label: 'Port', tab: 'Networking', def: () => '80' },
      tagsField,
    ],
    commands: (v) => [...rgCmd(v), { title: 'Create a container instance', args: ['container', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, '--image', v.image, '--cpu', v.cpu, '--memory', v.memory, '--ports', v.port, '--ip-address', 'Public', ...(v.dns ? ['--dns-name-label', v.dns] : []), ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.ContainerInstance/containerGroups', v.name),
    cost: (v) => 30 * Number(v.cpu ?? 1),
  },
  law: {
    id: 'law',
    title: 'Create Log Analytics workspace',
    icon: 'loganalytics',
    type: 'Microsoft.OperationalInsights/workspaces',
    intro: 'Collect logs in one workspace to practice queries and alerts.',
    tabs: ['Basics', 'Tags'],
    fields: [...baseFields('Microsoft.OperationalInsights/workspaces'), tagsField],
    commands: (v) => [...rgCmd(v), { title: 'Create workspace', args: ['monitor', 'log-analytics', 'workspace', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.OperationalInsights/workspaces', v.name),
    cost: () => 2.3,
  },
  appinsights: {
    id: 'appinsights',
    title: 'Create Application Insights',
    icon: 'appinsights',
    type: 'Microsoft.Insights/components',
    intro: 'Monitor application requests, dependencies and failures.',
    tabs: ['Basics', 'Tags'],
    fields: [...baseFields('Microsoft.Insights/components'), { key: 'ws', label: 'Log Analytics workspace', tab: 'Basics', type: 'select', options: (v, s) => [{ value: '', label: 'None' }, ...s.resources.filter((r) => r.type === 'Microsoft.OperationalInsights/workspaces' && r.subscriptionId === v.sub).map((r) => ({ value: r.id, label: r.name }))], def: () => '' }, tagsField],
    commands: (v) => [...rgCmd(v), { title: 'Create Application Insights', args: ['monitor', 'app-insights', 'component', 'create', '--app', v.name, '-g', rgName(v), '-l', v.location, ...(v.ws ? ['--workspace', v.ws] : []), ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.Insights/components', v.name),
    cost: () => 0,
  },
  identity: {
    id: 'identity',
    title: 'Create a user-assigned managed identity',
    icon: 'identity',
    type: 'Microsoft.ManagedIdentity/userAssignedIdentities',
    intro: 'Assign one reusable identity to multiple simulated resources.',
    tabs: ['Basics', 'Tags'],
    fields: [...baseFields('Microsoft.ManagedIdentity/userAssignedIdentities'), tagsField],
    commands: (v) => [...rgCmd(v), { title: 'Create identity', args: ['identity', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.ManagedIdentity/userAssignedIdentities', v.name),
    cost: () => 0,
  },
  dns: {
    id: 'dns',
    title: 'Create a DNS zone',
    icon: 'dns',
    type: 'Microsoft.Network/dnsZones',
    intro: 'Host DNS records for a domain in a simulated zone.',
    tabs: ['Basics', 'Tags'],
    fields: [
      ...baseFields('Microsoft.Network/dnsZones', { nameLabel: 'Name', nameHelp: 'Enter the full domain name, such as contoso-lab.com. DNS zones are global.', locationless: true }),
      { key: 'location', label: 'Resource group location', tab: 'Basics', type: 'select', options: () => LOCATIONS.map((l) => ({ value: l.name, label: `(${l.geo}) ${l.displayName}` })), def: () => 'westeurope', show: (v) => v.rg === '__new__' },
      tagsField,
    ],
    commands: (v) => [...rgCmd(v), { title: 'Create DNS zone', args: ['network', 'dns', 'zone', 'create', '-g', rgName(v), '-n', String(v.name ?? '').toLowerCase(), ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.Network/dnsZones', String(v.name ?? '').toLowerCase()),
    cost: () => 0.5,
  },
  servicebus: {
    id: 'servicebus',
    title: 'Create a Service Bus namespace',
    icon: 'servicebus',
    type: 'Microsoft.ServiceBus/namespaces',
    intro: 'Connect applications using queues or publish and subscribe through topics.',
    tabs: ['Basics', 'Tags'],
    fields: [
      ...baseFields('Microsoft.ServiceBus/namespaces', { nameLabel: 'Namespace name', nameHelp: 'Use a unique name of 6–50 characters for <name>.servicebus.windows.net.' }),
      { key: 'sku', label: 'Pricing tier', tab: 'Basics', type: 'select', options: () => Object.entries(SB_SKUS).map(([k, x]) => ({ value: k, label: `${k}: ${x.label}` })), def: () => 'Standard', help: (v) => (v.sku === 'Basic' ? 'Basic does not support topics and subscriptions.' : v.sku === 'Premium' ? 'Dedicated resources with network isolation.' : 'Supports queues and topics. Recommended for practice.') },
      tagsField,
    ],
    commands: (v) => [...rgCmd(v), { title: 'Create namespace', args: ['servicebus', 'namespace', 'create', '-g', rgName(v), '-n', v.name, '-l', v.location, '--sku', v.sku, ...tagArgs(v)] }],
    target: (v) => resourceId(v.sub, rgName(v), 'Microsoft.ServiceBus/namespaces', v.name),
    cost: (v) => SB_SKUS[v.sku]?.monthly ?? 10,
  },
};

export function wizardExists(id: string) {
  return !!WIZARDS[id];
}

// ---------------------------------------------------------------- componente

function initialValues(def: WizardDef, s: CloudState, q: URLSearchParams): V {
  const v: V = {};
  for (const f of def.fields) v[f.key] = f.def ? f.def(s, q) : f.type === 'checkbox' ? false : '';
  const sub = q.get('sub');
  if (sub && s.subscriptions.some(x => x.id === sub)) v.sub = sub;
  else if (v.rg && !s.resourceGroups.some(g => g.name === v.rg && g.subscriptionId === v.sub))
    v.sub = s.resourceGroups.find(g => g.name === v.rg)?.subscriptionId ?? v.sub;
  return v;
}

export function CreateWizard({ id }: { id: string }) {
  const s = useCloud();
  const route = useRoute();
  const def = WIZARDS[id];
  const [v, setV] = useState<V>(() => (def ? initialValues(def, s, route.query) : {}));
  const [tab, setTab] = useState(def?.tabs[0] ?? '');
  const [touched, setTouched] = useState(false);
  const [running, setRunning] = useState<{ step: number; error?: string; tip?: string; done?: boolean } | null>(null);
  const cmds = useMemo(() => (def ? def.commands(v, s) : []), [v, def]);
  if (!def) {
    return (
      <div className="page">
        <Callout kind="bad">Unknown wizard "{id}".</Callout>
      </div>
    );
  }
  const visible = def.fields.filter((f) => !f.show || f.show(v));
  const errors: Record<string, string> = {};
  for (const f of visible) {
    const val = v[f.key];
    if (f.required && (val === '' || val === undefined || val === null)) errors[f.key] = 'This field cannot be empty.';
    else if (f.validate) {
      const e = f.validate(val, v, s);
      if (e) errors[f.key] = e;
    }
  }
  if (id === 'vnet') {
    if (!parseCidr(v.space)) errors.space = 'Enter a valid IPv4 network in CIDR notation.';
    if (!parseCidr(v.subnetPrefix)) errors.subnetPrefix = 'Enter a valid IPv4 subnet.';
    else if (parseCidr(v.subnetPrefix)!.bits > 29) errors.subnetPrefix = 'Choose a subnet of /29 or larger.';
    else if (!cidrContains(v.space, v.subnetPrefix)) errors.subnetPrefix = 'The subnet must be inside the virtual network address space.';
  }
  if (v.rg && v.rg !== '__new__' && !s.resourceGroups.some(g => g.subscriptionId === v.sub && g.name === v.rg))
    errors.rg = 'Select a resource group in this subscription.';
  if (id === 'aci' && (!/^\d+$/.test(v.port) || +v.port < 1 || +v.port > 65535)) errors.port = 'Enter a port from 1 to 65535.';
  if (v.tags && String(v.tags).split(/[,;\n]/).some(t => t.trim() && !/^[^=]+=/u.test(t.trim())))
    errors.tags = 'Use name=value for each tag.';
  const tabErrors = (t: string) => visible.some((f) => f.tab === t && errors[f.key]);
  const allTabs = [...def.tabs, 'Review + Create'];
  const set = (k: string, val: any) => {
    const next = {...v, [k]:val};
    if (k === 'primary') next.secondary = '';
    if (k === 'sub' && ['gateway','frontdoor'].includes(id)) Object.assign(next,{primary:'',secondary:''});
    if (k === 'sub') Object.assign(next, {rg:'', server:'', acr:'', ws:''});
    if (k === 'sub' || k === 'location') next.plan = '';
    if (id === 'vm' && ['sub','rg','location'].includes(k)) {next.vnet = ''; next.subnet = '';}
    if (k === 'vnet') next.subnet = vmSubnets(next, s)[0] ?? '';
    if (k === 'perf' && val === 'Premium') next.redundancy = 'LRS';
    if (id === 'vm' && k === 'image') {
      const windows = VM_IMAGES.find(i => i.alias === val)?.os === 'Windows';
      next.auth = windows ? 'password' : 'ssh';
      if (v.ports !== 'none') next.ports = (windows ? 'rdp' : 'ssh') + (String(v.ports).endsWith('http') ? '-http' : '');
    }
    setV(next);
  };
  const create = async () => {
    setTouched(true);
    if (Object.keys(errors).length) {
      setTab(def.tabs.find((t) => tabErrors(t)) ?? def.tabs[0]);
      return;
    }
    const depName = `Microsoft.${def.id}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`;
    const nid = guid();
    notify({ id: nid, title: 'Deployment in progress...', message: `Deployment "${depName}" in progress.`, level: 'progress' });
    setRunning({ step: 0 });
    for (let i = 0; i < cmds.length; i++) {
      setRunning({ step: i });
      const r = await az(cmds[i].args, { subscription: v.sub });
      if (r.code !== 0) {
        const msg = errorText(r);
        notify({ id: nid, title: 'Deployment error', message: `${cmds[i].title}: ${msg}`, level: 'error' });
        setRunning({ step: i, error: msg, tip: tipText(r) });
        return;
      }
    }
    const target = def.target(v, getState());
    const items = id === 'rg' ? getState().resourceGroups : getState().resources;
    if (!items.some(x => x.id.toLowerCase() === target.toLowerCase())) {
      setRunning({ step: cmds.length, error: 'The resource could not be found after deployment. Check the resource group before retrying.' });
      return;
    }
    // Persist before reporting success: save state in the browser and Docker volume.
    flushSave();
    await flushRemote();
    const saved = isRemote() && !hasPendingRemoteWrites();
    const title = saved ? 'Deployment completed' : isRemote() ? 'Created · save pending' : 'Created in this browser';
    notify({ id: nid, title, message: saved ? 'Saved on the local server.' : 'Open Settings to check storage before closing this tab.', level: saved ? 'success' : 'warning', link: resourceHref(target) });
    toast(title, saved ? 'success' : 'warning', def.title.replace(/^Create (a |an )?/, ''));
    setRunning({ step: cmds.length, done: true });
  };
  if (running) {
    const target = def.target(v, getState());
    return (
      <div className="page narrow">
        <Crumbs items={[{ label: 'Home', href: '#/' }, { label: def.title }]} />
        <div className="page-head">
          <ServiceIcon name={def.icon} size={36} />
          <div>
            <h1>{running.done ? 'Deployment completed' : running.error ? 'Deployment error' : 'Deployment in progress'}</h1>
            <div className="subtitle">{def.title}</div>
          </div>
        </div>
        {running.error ? (
          <Callout kind="bad" title="Deployment failed">
            <div style={{ whiteSpace: 'pre-wrap' }}>{running.error}</div>
            {running.tip ? <div style={{ marginTop: 6 }}>💡 {running.tip}</div> : null}
          </Callout>
        ) : null}
        <div className="card">
          {cmds.map((c, i) => (
            <div key={i} className="row" style={{ padding: '6px 0' }}>
              {i < running.step || running.done ? <span className="status-icon succeeded">✓</span> : i === running.step && running.error ? <span className="status-icon failed">!</span> : i === running.step ? <Spinner /> : <span className="status-icon notStarted" />}
              <span>{c.title}</span>
              <span className="muted mono small" style={{ marginLeft: 'auto', maxWidth: 520, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {preview(c)}
              </span>
            </div>
          ))}
        </div>
        <div className="btn-row" style={{ marginTop: 16 }}>
          {running.done ? (
            <button className="btn primary" onClick={() => navigate(resourceHref(target).slice(1))}>
              Go to resource
            </button>
          ) : null}
          {running.error ? (
            <button className="btn primary" onClick={() => setRunning(null)}>
              Back to wizard
            </button>
          ) : null}
          {running.done && id !== 'rg' ? (
            <button className="btn" onClick={() => navigate(rgHref(v.sub, rgName(v)).slice(1))}>
              Go to resource group
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  const cost = def.cost?.(v);
  return (
    <div className="page narrow" style={{ paddingBottom: 0 }}>
      <Crumbs items={[{ label: 'Home', href: '#/' }, { label: 'All services', href: '#/services' }, { label: def.title }]} />
      <div className="page-head">
        <ServiceIcon name={def.icon} size={36} />
        <h1>{def.title}</h1>
      </div>
      <div className="wizard-tabs">
        {allTabs.map((t) => (
          <button key={t} aria-label={t} className={`${tab === t ? 'active' : ''}${touched && tabErrors(t) ? ' has-error' : ''}`} onClick={() => { if (t === 'Review + Create') setTouched(true); setTab(t); }}>
            {t}
          </button>
        ))}
      </div>
      {tab === def.tabs[0] ? <p style={{ maxWidth: 820 }}>{def.intro}</p> : null}
      {tab !== 'Review + Create' ? (
        <div style={{ minHeight: 300 }}>
          {visible
            .filter((f) => f.tab === tab)
            .map((f) => {
              const err = touched || v[f.key] ? errors[f.key] : undefined;
              const help = typeof f.help === 'function' ? f.help(v) : f.help;
              return (
                <div key={f.key} data-field={f.key}>
                  {f.section ? <div className="section-title">{f.section}</div> : null}
                  {f.type === 'checkbox' ? (
                    <Field label="" help={help}>
                      <Checkbox checked={!!v[f.key]} onChange={(x) => set(f.key, x)} label={f.label} />
                    </Field>
                  ) : (
                    <Field label={f.label} required={f.required} help={help} error={err}>
                      {f.type === 'select' ? (
                        <Select value={String(v[f.key] ?? '')} onChange={(x) => set(f.key, x)} options={f.options?.(v, s) ?? []} />
                      ) : f.type === 'textarea' ? (
                        <textarea className="textarea" rows={3} value={v[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
                      ) : (
                        <TextInput value={v[f.key] ?? ''} onChange={(x) => set(f.key, x)} type={f.type === 'password' ? 'password' : 'text'} invalid={!!err} />
                      )}
                    </Field>
                  )}
                </div>
              );
            })}
        </div>
      ) : (
        <div>
          {Object.keys(errors).length ? (
            <Callout kind="bad" title="Validation error">
              Correct the highlighted fields in these tabs: {def.tabs.filter((t) => tabErrors(t)).join(', ')}.
            </Callout>
          ) : (
            <Callout kind="ok">Validation passed.</Callout>
          )}
          {cost !== null && cost !== undefined ? (
            <div className="review-group">
              <h4>Estimated cost</h4>
              <div>{formatMoney(cost)} per month (approximate). In the simulator, one real minute equals one simulated billing hour.</div>
            </div>
          ) : null}
          {def.tabs.map((t) => (
            <div key={t} className="review-group">
              <h4>{t}</h4>
              {visible
                .filter((f) => f.tab === t && f.type !== 'password')
                .map((f) => {
                  const val = f.key === 'tags' ? tagArgs(v).slice(1).join(', ') : v[f.key];
                  const opt = f.type === 'select' ? (f.options?.(v, s) ?? []).find((o) => (typeof o === 'string' ? o : o.value) === String(val)) : null;
                  const label = opt ? (typeof opt === 'string' ? opt : opt.label) : f.type === 'checkbox' ? (val ? 'Yes' : 'No') : String(val ?? '') || '—';
                  return (
                    <div key={f.key} className="ess-row">
                      <span className="k">{f.label}</span>
                      <span className="v">{label}</span>
                    </div>
                  );
                })}
            </div>
          ))}
          <div className="review-group">
            <h4>Equivalent Azure CLI commands</h4>
            <p className="muted small">This is what the simulator will run. You can copy and run it in Cloud Shell to practise automation.</p>
            {cmds.map((c, i) => {
              const text = preview(c);
              return (
                <div key={i} style={{ marginBottom: 8 }}>
                  <CliBox cmd={text} onRun={() => terminal.typeCommand(text)} />
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="wizard-foot">
        {tab === 'Review + Create' ? (
          <button className="btn primary" onClick={create} disabled={!!Object.keys(errors).length}>
            Create
          </button>
        ) : (
          <button className="btn primary" onClick={() => { setTouched(true); setTab('Review + Create'); }}>
            Review + Create
          </button>
        )}
        <button className="btn" disabled={allTabs.indexOf(tab) === 0} onClick={() => setTab(allTabs[allTabs.indexOf(tab) - 1])}>
          &lt; Previous
        </button>
        <button className="btn" disabled={tab === 'Review + Create'} onClick={() => setTab(allTabs[allTabs.indexOf(tab) + 1])}>
          Next: {allTabs[allTabs.indexOf(tab) + 1] ?? ''} &gt;
        </button>
      </div>
    </div>
  );
}
