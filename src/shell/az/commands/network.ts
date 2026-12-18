// az network vnet / subnet / peering / nsg / public-ip / nic / lb / watcher.
import { register, group, A, cliError, type Args, type AzCtx } from '../framework';
import { getState, changed } from '../../../engine/store';
import { ArmError } from '../../../engine/errors';
import { deleteResource, findResource, patchResource, putResource } from '../../../engine/arm';
import { resourceId } from '../../../engine/ids';
import { ciEq, cidrContainsIp, isValidIp, parseCidr, intToIp } from '../../../engine/util';
import { flat, getRes, listInSub, op, requireRg, refId } from '../helpers';
import { upsertSubnet, deleteSubnet, upsertNsgRule, deleteNsgRule, createPeering, deletePeering, setNicNsg } from '../../../engine/services/networkOps';
import { evaluateNsg, findSubnet, nicsInSubnet, ruleValues } from '../../../engine/providers/network';
import { vmNic } from '../../../engine/providers/compute';

const T_VNET = 'Microsoft.Network/virtualNetworks';
const T_NSG = 'Microsoft.Network/networkSecurityGroups';
const T_PIP = 'Microsoft.Network/publicIPAddresses';
const T_NIC = 'Microsoft.Network/networkInterfaces';
const T_LB = 'Microsoft.Network/loadBalancers';

group('network', 'Manages Azure network resources.');
group('network vnet', 'Manages Azure virtual networks.');
group('network vnet subnet', 'Manages subnets from a virtual network.');
group('network vnet peering', 'Manages pairings between virtual networks.');
group('network nsg', 'Manages network security groups (NSG).');
group('network nsg rule', 'Manages security rules for a NSG.');
group('network public-ip', 'Manages public IP addresses.');
group('network nic', 'Manages network interfaces.');
group('network lb', 'Manages load balancers.');
group('network watcher', 'Network Diagnostic Tools (Network Watcher).');

const vnetTable = (r: any) => (Array.isArray(r) ? r : [r.newVNet ?? r]).map((v: any) => ({ Name: v.name, ResourceGroup: v.resourceGroup, Location: v.location, NumSubnets: v.subnets?.length ?? 0, Prefixes: (v.addressSpace?.addressPrefixes ?? []).join(', '), DnsServers: (v.dhcpOptions?.dnsServers ?? []).join(', '), DDOSProtection: v.enableDdosProtection ?? false }));

// ---------------------------------------------------------------- vnet

register({
  path: 'network vnet create',
  summary: 'Create a virtual network, optionally with a subnet.',
  args: [
    A.rg(),
    A.name('Virtual network name.'),
    A.location(),
    { name: 'address_prefixes', opts: ['--address-prefixes', '--address-prefix'], help: 'Address space in CIDR, separated by spaces. Default 10.0.0.0/16.', type: 'list' },
    { name: 'subnet_name', opts: ['--subnet-name'], help: 'Name of a subnet that is created next to the network.' },
    { name: 'subnet_prefixes', opts: ['--subnet-prefixes', '--subnet-prefix'], help: 'Subnet CIDR prefix. Defaults to 10.0.0.0/24.', type: 'list' },
    { name: 'nsg', opts: ['--network-security-group', '--nsg'], help: 'NSG (name or ID) for the initial subnet.' },
    { name: 'dns_servers', opts: ['--dns-servers'], help: 'Custom DNS servers.', type: 'list' },
    A.tags(),
  ],
  examples: [{ title: 'Red with a subnet.', cmd: 'az network vnet create -g rg-lab -n vnet-lab --address-prefix 10.0.0.0/16 --subnet-name snet-web --subnet-prefix 10.0.1.0/24' }],
  table: vnetTable,
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const prefixes = a.address_prefixes ?? ['10.0.0.0/16'];
    const subnets = a.subnet_name ? [{ name: a.subnet_name, properties: { addressPrefix: a.subnet_prefixes?.[0] ?? '10.0.0.0/24', networkSecurityGroup: a.nsg ? { id: refId(ctx, a.nsg, T_NSG, rg.name) } : undefined } }] : [];
    const r = await putResource({ type: T_VNET, name: a.name, location: a.location, tags: a.tags, properties: { addressSpace: { addressPrefixes: prefixes }, subnets, dhcpOptions: { dnsServers: a.dns_servers ?? [] } } }, rg.name, op(ctx));
    return { newVNet: flat(r) };
  },
});

register({
  path: 'network vnet list',
  summary: 'List virtual networks.',
  args: [A.rg(false)],
  table: vnetTable,
  run: (a, ctx) => listInSub(ctx, T_VNET, a.resource_group).map((r) => flat(r)),
});

register({
  path: 'network vnet show',
  summary: 'It gets the details of a virtual network.',
  args: [A.rg(false), A.name('Virtual network name.', false), A.ids()],
  table: vnetTable,
  run: (a, ctx) => flat(getRes(ctx, a, T_VNET)),
});

register({
  path: 'network vnet update',
  summary: 'Updates a virtual network (address space, DNS, tags).',
  args: [A.rg(false), A.name('Virtual network name.', false), A.ids(), { name: 'address_prefixes', opts: ['--address-prefixes'], help: 'New address space.', type: 'list' }, { name: 'dns_servers', opts: ['--dns-servers'], help: 'DNS servers.', type: 'list' }, A.tags()],
  async run(a, ctx) {
    const v = getRes(ctx, a, T_VNET);
    const r = await putResource({ type: T_VNET, name: v.name, location: v.location, tags: a.tags ?? v.tags, properties: { ...v.properties, addressSpace: { addressPrefixes: a.address_prefixes ?? v.properties.addressSpace.addressPrefixes }, dhcpOptions: { dnsServers: a.dns_servers ?? v.properties.dhcpOptions?.dnsServers ?? [] } } }, v.resourceGroup, op(ctx));
    return flat(r);
  },
});

register({
  path: 'network vnet delete',
  summary: 'Removes a virtual network.',
  args: [A.rg(false), A.name('Virtual network name.', false), A.ids(), A.noWait()],
  longRunning: true,
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, T_VNET).id, op(ctx, a));
    return undefined;
  },
});

register({
  path: 'network vnet check-ip-address',
  summary: 'Check if a private IP is available on the virtual network.',
  args: [A.rg(), A.name('Virtual network name.'), { name: 'ip_address', opts: ['--ip-address'], help: 'Private IP to check.', required: true }],
  run(a, ctx) {
    const v = getRes(ctx, a, T_VNET);
    if (!isValidIp(a.ip_address)) throw cliError(`'${a.ip_address}' is not a valid IP address.`);
    const used = new Set<string>();
    for (const sn of v.properties.subnets ?? []) for (const n of nicsInSubnet(sn.id)) used.add(n.properties.ipConfigurations?.[0]?.properties?.privateIPAddress);
    const sn = (v.properties.subnets ?? []).find((x: any) => cidrContainsIp(x.properties.addressPrefix, a.ip_address));
    if (!sn) return { available: false, availableIPAddresses: [] };
    const c = parseCidr(sn.properties.addressPrefix)!;
    const reserved = new Set([0, 1, 2, 3, c.size - 1].map((i) => intToIp(c.base + i)));
    const available = !used.has(a.ip_address) && !reserved.has(a.ip_address);
    const alt: string[] = [];
    for (let i = 4; i < c.size - 1 && alt.length < 5; i++) {
      const ip = intToIp(c.base + i);
      if (!used.has(ip)) alt.push(ip);
    }
    return available ? { available: true } : { available: false, availableIPAddresses: alt };
  },
});

// ---------------------------------------------------------------- subnet

const subnetTable = (r: any) => (Array.isArray(r) ? r : [r]).map((s: any) => ({ Name: s.name, ResourceGroup: s.resourceGroup, AddressPrefix: s.addressPrefix, PrivateEndpointNetworkPolicies: s.privateEndpointNetworkPolicies, ProvisioningState: s.provisioningState }));

function subnetJson(vnet: any, sn: any) {
  return { ...sn.properties, id: sn.id, name: sn.name, resourceGroup: vnet.resourceGroup, type: sn.type, ipConfigurations: nicsInSubnet(sn.id).map((n) => ({ id: `${n.id}/ipConfigurations/ipconfig1`, resourceGroup: n.resourceGroup })) };
}

function vnetArg(ctx: AzCtx, a: Args) {
  const rg = requireRg(ctx, a.resource_group);
  const v = findResource(resourceId(ctx.subscriptionId, rg.name, T_VNET, a.vnet_name));
  if (!v) throw new ArmError('ResourceNotFound', `The Resource 'Microsoft.Network/virtualNetworks/${a.vnet_name}' under resource group '${rg.name}' was not found. For more details please go to https://aka.ms/ARMResourceNotFoundFix`, 404);
  return v;
}

const vnetNameArg = { name: 'vnet_name', opts: ['--vnet-name'], help: 'Virtual network name.', required: true };

register({
  path: 'network vnet subnet create',
  summary: 'Creates a subnet and associates it with an existing virtual network.',
  args: [A.rg(), vnetNameArg, A.name('Subnet name.'), { name: 'address_prefixes', opts: ['--address-prefixes', '--address-prefix'], help: 'CIDR of the subnet (must be inside the VNet space and not overlap).', type: 'list', required: true }, { name: 'nsg', opts: ['--network-security-group', '--nsg'], help: 'NSG (name or ID) which is associated with the subnet.' }, { name: 'service_endpoints', opts: ['--service-endpoints'], help: 'Service connection points, e.g. Microsoft.Storage.', type: 'list' }],
  examples: [{ title: 'Create a subnet with NSG.', cmd: 'az network vnet subnet create -g rg-lab --vnet-name vnet-lab -n snet-app --address-prefixes 10.0.2.0/24 --nsg nsg-app' }],
  table: subnetTable,
  run(a, ctx) {
    const v = vnetArg(ctx, a);
    const sn = upsertSubnet(v.id, { name: a.name, addressPrefix: a.address_prefixes[0], nsgId: a.nsg ? refId(ctx, a.nsg, T_NSG, v.resourceGroup) : undefined, serviceEndpoints: a.service_endpoints }, ctx.principal);
    return subnetJson(v, sn);
  },
});

register({
  path: 'network vnet subnet update',
  summary: 'Updates a subnet (prefix, NSG, connection points).',
  args: [A.rg(), vnetNameArg, A.name('Subnet name.'), { name: 'address_prefixes', opts: ['--address-prefixes', '--address-prefix'], help: 'New prefix.', type: 'list' }, { name: 'nsg', opts: ['--network-security-group', '--nsg'], help: 'NSG to associate ("" to remove it).' }, { name: 'remove', opts: ['--remove'], help: 'Remove a property, e.g. networkSecurityGroup.' }, { name: 'service_endpoints', opts: ['--service-endpoints'], help: 'Service connection points.', type: 'list' }],
  table: subnetTable,
  run(a, ctx) {
    const v = vnetArg(ctx, a);
    const existing = (v.properties.subnets ?? []).find((x: any) => ciEq(x.name, a.name));
    if (!existing) throw new ArmError('NotFound', `Subnet '${a.name}' not found.`, 404);
    let nsgId: string | null | undefined = undefined;
    if (a.nsg === '' || a.remove === 'networkSecurityGroup') nsgId = null;
    else if (a.nsg) nsgId = refId(ctx, a.nsg, T_NSG, v.resourceGroup);
    const sn = upsertSubnet(v.id, { name: a.name, addressPrefix: a.address_prefixes?.[0], nsgId, serviceEndpoints: a.service_endpoints }, ctx.principal);
    return subnetJson(v, sn);
  },
});

register({
  path: 'network vnet subnet list',
  summary: 'List the subnets of a virtual network.',
  args: [A.rg(), vnetNameArg],
  table: subnetTable,
  run(a, ctx) {
    const v = vnetArg(ctx, a);
    return (v.properties.subnets ?? []).map((sn: any) => subnetJson(v, sn));
  },
});

register({
  path: 'network vnet subnet show',
  summary: 'Shows a subnet.',
  args: [A.rg(), vnetNameArg, A.name('Subnet name.')],
  table: subnetTable,
  run(a, ctx) {
    const v = vnetArg(ctx, a);
    const sn = (v.properties.subnets ?? []).find((x: any) => ciEq(x.name, a.name));
    if (!sn) throw new ArmError('NotFound', `Resource ${v.id}/subnets/${a.name} not found.`, 404);
    return subnetJson(v, sn);
  },
});

register({
  path: 'network vnet subnet delete',
  summary: 'Removes a subnet.',
  args: [A.rg(), vnetNameArg, A.name('Subnet name.')],
  run(a, ctx) {
    deleteSubnet(vnetArg(ctx, a).id, a.name, ctx.principal);
    return undefined;
  },
});

// ---------------------------------------------------------------- peering

register({
  path: 'network vnet peering create',
  summary: 'Create a pairing between two virtual networks (it must be created in both directions).',
  args: [A.rg(), A.name('Peering name.'), vnetNameArg, { name: 'remote_vnet', opts: ['--remote-vnet'], help: 'Name (same group) or ID of the remote network.', required: true }, { name: 'allow_vnet_access', opts: ['--allow-vnet-access'], help: 'Allows access from the remote network.', type: 'bool' }, { name: 'allow_forwarded_traffic', opts: ['--allow-forwarded-traffic'], help: 'Allows forward traffic.', type: 'bool' }, { name: 'allow_gateway_transit', opts: ['--allow-gateway-transit'], help: 'It allows gateway traffic.', type: 'bool' }, { name: 'use_remote_gateways', opts: ['--use-remote-gateways'], help: 'Use the remote gateways.', type: 'bool' }],
  examples: [{ title: 'Pair hub and spoke (execute in both directions).', cmd: 'az network vnet peering create -g rg-lab -n hub-a-spoke --vnet-name vnet-hub --remote-vnet vnet-spoke --allow-vnet-access' }],
  table: (p: any) => ({ Name: p.name, PeeringState: p.peeringState, AllowVirtualNetworkAccess: p.allowVirtualNetworkAccess, ResourceGroup: p.resourceGroup }),
  run(a, ctx) {
    const v = vnetArg(ctx, a);
    const p = createPeering(v.id, a.name, refId(ctx, a.remote_vnet, T_VNET, v.resourceGroup)!, { allowVnetAccess: a.allow_vnet_access ?? true, allowForwardedTraffic: a.allow_forwarded_traffic, allowGatewayTransit: a.allow_gateway_transit, useRemoteGateways: a.use_remote_gateways }, ctx.principal);
    if (p.properties.peeringState === 'Initiated') ctx.warn('Pairing is in "Initiated" status: it also creates pairing on the remote network to move to "Connected".');
    return { ...p.properties, id: p.id, name: p.name, resourceGroup: v.resourceGroup, type: p.type };
  },
});

register({
  path: 'network vnet peering list',
  summary: 'List the pairings of a virtual network.',
  args: [A.rg(), vnetNameArg],
  table: (r: any[]) => r.map((p) => ({ Name: p.name, PeeringState: p.peeringState, RemoteVnet: p.remoteVirtualNetwork?.id?.split('/').pop(), AllowVirtualNetworkAccess: p.allowVirtualNetworkAccess })),
  run(a, ctx) {
    const v = vnetArg(ctx, a);
    return (v.properties.virtualNetworkPeerings ?? []).map((p: any) => ({ ...p.properties, id: p.id, name: p.name, resourceGroup: v.resourceGroup, type: p.type }));
  },
});

register({
  path: 'network vnet peering show',
  summary: 'Shows a pairing.',
  args: [A.rg(), vnetNameArg, A.name('Peering name.')],
  run(a, ctx) {
    const v = vnetArg(ctx, a);
    const p = (v.properties.virtualNetworkPeerings ?? []).find((x: any) => ciEq(x.name, a.name));
    if (!p) throw new ArmError('NotFound', `Peering '${a.name}' not found.`, 404);
    return { ...p.properties, id: p.id, name: p.name, resourceGroup: v.resourceGroup, type: p.type };
  },
});

register({
  path: 'network vnet peering delete',
  summary: 'Eliminates a pairing.',
  args: [A.rg(), vnetNameArg, A.name('Peering name.')],
  run(a, ctx) {
    deletePeering(vnetArg(ctx, a).id, a.name, ctx.principal);
    return undefined;
  },
});

// ---------------------------------------------------------------- nsg

register({
  path: 'network nsg create',
  summary: 'Creates a network security group.',
  args: [A.rg(), A.name('Name of NSG.'), A.location(), A.tags()],
  table: (r: any) => ({ Name: r.NewNSG.name, ResourceGroup: r.NewNSG.resourceGroup, Location: r.NewNSG.location }),
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const r = await putResource({ type: T_NSG, name: a.name, location: a.location, tags: a.tags, properties: { securityRules: [] } }, rg.name, op(ctx));
    return { NewNSG: flat(r) };
  },
});

register({
  path: 'network nsg list',
  summary: 'List the network security groups.',
  args: [A.rg(false)],
  table: (r: any[]) => r.map((n) => ({ Name: n.name, ResourceGroup: n.resourceGroup, Location: n.location, ProvisioningState: n.provisioningState })),
  run: (a, ctx) => listInSub(ctx, T_NSG, a.resource_group).map((r) => flat(r)),
});

register({
  path: 'network nsg show',
  summary: 'Show a NSG.',
  args: [A.rg(false), A.name('Name of NSG.', false), A.ids()],
  run: (a, ctx) => flat(getRes(ctx, a, T_NSG)),
});

register({
  path: 'network nsg delete',
  summary: 'Removes a NSG.',
  args: [A.rg(false), A.name('Name of NSG.', false), A.ids(), A.noWait()],
  longRunning: true,
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, T_NSG).id, op(ctx, a));
    return undefined;
  },
});

const ruleTable = (r: any) =>
  (Array.isArray(r) ? r : [r]).map((x: any) => ({
    Name: x.name,
    ResourceGroup: x.resourceGroup,
    Priority: x.priority,
    SourcePortRanges: (x.sourcePortRanges?.length ? x.sourcePortRanges : [x.sourcePortRange]).join(' '),
    SourceAddressPrefixes: (x.sourceAddressPrefixes?.length ? x.sourceAddressPrefixes : [x.sourceAddressPrefix]).join(' '),
    SourceASG: 'None',
    Access: x.access,
    Protocol: x.protocol,
    Direction: x.direction,
    DestinationPortRanges: (x.destinationPortRanges?.length ? x.destinationPortRanges : [x.destinationPortRange]).join(' '),
    DestinationAddressPrefixes: (x.destinationAddressPrefixes?.length ? x.destinationAddressPrefixes : [x.destinationAddressPrefix]).join(' '),
    DestinationASG: 'None',
  }));

function nsgArg(ctx: AzCtx, a: Args) {
  const rg = requireRg(ctx, a.resource_group);
  const n = findResource(resourceId(ctx.subscriptionId, rg.name, T_NSG, a.nsg_name));
  if (!n) throw new ArmError('ResourceNotFound', `The Resource 'Microsoft.Network/networkSecurityGroups/${a.nsg_name}' under resource group '${rg.name}' was not found.`, 404);
  return n;
}

const nsgNameArg = { name: 'nsg_name', opts: ['--nsg-name'], help: 'Name of NSG.', required: true };
const ruleArgs = [
  { name: 'priority', opts: ['--priority'], help: 'Priority (100-4096). Less number = is evaluated earlier.', type: 'int' as const },
  { name: 'direction', opts: ['--direction'], help: 'Traffic management.', choices: ['Inbound', 'Outbound'] },
  { name: 'access', opts: ['--access'], help: 'Allow or deny.', choices: ['Allow', 'Deny'] },
  { name: 'protocol', opts: ['--protocol'], help: 'Network protocol.', choices: ['Tcp', 'Udp', 'Icmp', 'Esp', 'Ah', '*'] },
  { name: 'source_address_prefixes', opts: ['--source-address-prefixes'], help: 'Source prefixes: CIDR, IP, * or tags (Internet, VirtualNetwork, AzureLoadBalancer).', type: 'list' as const },
  { name: 'source_port_ranges', opts: ['--source-port-ranges'], help: 'Ports of origin (normally *).', type: 'list' as const },
  { name: 'destination_address_prefixes', opts: ['--destination-address-prefixes'], help: 'Destination prefix.', type: 'list' as const },
  { name: 'destination_port_ranges', opts: ['--destination-port-ranges'], help: 'Destination ports, e.g. 80 443 or 8000-8080.', type: 'list' as const },
  { name: 'description', opts: ['--description'], help: 'Description.' },
];

function ruleJson(nsg: any, r: any) {
  return { ...r.properties, id: r.id, name: r.name, resourceGroup: nsg.resourceGroup, type: r.type };
}

register({
  path: 'network nsg rule create',
  summary: 'Creates a security rule in a NSG.',
  args: [A.rg(), nsgNameArg, A.name('Rule name.'), ...ruleArgs.map((x) => (x.name === 'priority' ? { ...x, required: true } : x))],
  examples: [
    { title: 'Allow HTTP from the Internet.', cmd: 'az network nsg rule create -g rg-lab --nsg-name nsg-web -n allow-http --priority 100 --destination-port-ranges 80 --access Allow --protocol Tcp' },
    { title: 'Allow SSH only from your IP.', cmd: 'az network nsg rule create -g rg-lab --nsg-name nsg-web -n allow-ssh --priority 110 --source-address-prefixes $(curl -s ifconfig.me) --destination-port-ranges 22 --protocol Tcp' },
  ],
  table: ruleTable,
  run(a, ctx) {
    const nsg = nsgArg(ctx, a);
    const r = upsertNsgRule(nsg.id, { name: a.name, properties: { priority: a.priority, direction: a.direction ?? 'Inbound', access: a.access ?? 'Allow', protocol: a.protocol ?? '*', sourceAddressPrefixes: a.source_address_prefixes ?? ['*'], sourcePortRanges: a.source_port_ranges ?? ['*'], destinationAddressPrefixes: a.destination_address_prefixes ?? ['*'], destinationPortRanges: a.destination_port_ranges ?? ['80'], description: a.description } }, ctx.principal);
    return ruleJson(nsg, r);
  },
});

register({
  path: 'network nsg rule update',
  summary: 'Updates a security rule.',
  args: [A.rg(), nsgNameArg, A.name('Rule name.'), ...ruleArgs],
  table: ruleTable,
  run(a, ctx) {
    const nsg = nsgArg(ctx, a);
    const cur = (nsg.properties.securityRules ?? []).find((x: any) => ciEq(x.name, a.name));
    if (!cur) throw new ArmError('NotFound', `Security rule '${a.name}' not found.`, 404);
    const p = cur.properties;
    const r = upsertNsgRule(nsg.id, {
      name: a.name,
      properties: {
        priority: a.priority ?? p.priority,
        direction: a.direction ?? p.direction,
        access: a.access ?? p.access,
        protocol: a.protocol ?? p.protocol,
        sourceAddressPrefixes: a.source_address_prefixes ?? ruleValues(cur, 'sourceAddressPrefix'),
        sourcePortRanges: a.source_port_ranges ?? ruleValues(cur, 'sourcePortRange'),
        destinationAddressPrefixes: a.destination_address_prefixes ?? ruleValues(cur, 'destinationAddressPrefix'),
        destinationPortRanges: a.destination_port_ranges ?? ruleValues(cur, 'destinationPortRange'),
        description: a.description ?? p.description,
      },
    }, ctx.principal);
    return ruleJson(nsg, r);
  },
});

register({
  path: 'network nsg rule list',
  summary: 'Lists the rules of a NSG.',
  args: [A.rg(), nsgNameArg, { name: 'include_default', opts: ['--include-default'], help: 'It includes the default rules.', type: 'bool' }],
  table: ruleTable,
  run(a, ctx) {
    const nsg = nsgArg(ctx, a);
    const rules = [...(nsg.properties.securityRules ?? []), ...(a.include_default ? nsg.properties.defaultSecurityRules ?? [] : [])];
    return rules.map((r: any) => ruleJson(nsg, r));
  },
});

register({
  path: 'network nsg rule show',
  summary: 'Shows a safety rule.',
  args: [A.rg(), nsgNameArg, A.name('Rule name.')],
  table: ruleTable,
  run(a, ctx) {
    const nsg = nsgArg(ctx, a);
    const r = (nsg.properties.securityRules ?? []).find((x: any) => ciEq(x.name, a.name));
    if (!r) throw new ArmError('NotFound', `Security rule '${a.name}' not found.`, 404);
    return ruleJson(nsg, r);
  },
});

register({
  path: 'network nsg rule delete',
  summary: 'Eliminates a safety rule.',
  args: [A.rg(), nsgNameArg, A.name('Rule name.')],
  run(a, ctx) {
    deleteNsgRule(nsgArg(ctx, a).id, a.name, ctx.principal);
    return undefined;
  },
});

// ---------------------------------------------------------------- public ip

register({
  path: 'network public-ip create',
  summary: 'Creates a public IP address.',
  args: [A.rg(), A.name('Public IP name.'), A.location(), A.sku('Public IP SKU.', ['Basic', 'Standard'], 'Standard'), { name: 'allocation_method', opts: ['--allocation-method'], help: 'Method of allocation.', choices: ['Static', 'Dynamic'] }, { name: 'dns_name', opts: ['--dns-name'], help: 'Etiqueta DNS: <etiqueta>.<region>.cloudapp.azure.com' }, { name: 'zone', opts: ['--zone', '-z'], help: 'Areas of availability.', type: 'list' }, A.tags()],
  table: (r: any) => ({ Name: r.publicIp.name, IpAddress: r.publicIp.ipAddress, Sku: r.publicIp.sku?.name, Fqdn: r.publicIp.dnsSettings?.fqdn ?? '' }),
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const r = await putResource({ type: T_PIP, name: a.name, location: a.location, tags: a.tags, sku: { name: a.sku }, zones: a.zone, properties: { publicIPAllocationMethod: a.allocation_method ?? 'Static', dnsSettings: a.dns_name ? { domainNameLabel: a.dns_name } : undefined } }, rg.name, op(ctx));
    return { publicIp: flat(r) };
  },
});

register({
  path: 'network public-ip list',
  summary: 'List the public IP.',
  args: [A.rg(false)],
  table: (r: any[]) => r.map((p) => ({ Name: p.name, ResourceGroup: p.resourceGroup, Location: p.location, Zones: (p.zones ?? []).join(','), Address: p.ipAddress, IdleTimeoutInMinutes: p.idleTimeoutInMinutes, ProvisioningState: p.provisioningState })),
  run: (a, ctx) => listInSub(ctx, T_PIP, a.resource_group).map((r) => flat(r)),
});

register({
  path: 'network public-ip show',
  summary: 'Shows a public IP.',
  args: [A.rg(false), A.name('Public IP name.', false), A.ids()],
  run: (a, ctx) => flat(getRes(ctx, a, T_PIP)),
});

register({
  path: 'network public-ip update',
  summary: 'Updates a public IP.',
  args: [A.rg(false), A.name('Public IP name.', false), A.ids(), { name: 'dns_name', opts: ['--dns-name'], help: 'Etiqueta DNS.' }, A.tags()],
  async run(a, ctx) {
    const p = getRes(ctx, a, T_PIP);
    const r = await putResource({ type: T_PIP, name: p.name, location: p.location, tags: a.tags ?? p.tags, sku: p.sku, properties: { ...p.properties, dnsSettings: a.dns_name !== undefined ? (a.dns_name ? { domainNameLabel: a.dns_name } : undefined) : p.properties.dnsSettings } }, p.resourceGroup, op(ctx));
    return flat(r);
  },
});

register({
  path: 'network public-ip delete',
  summary: 'Eliminates a public IP.',
  args: [A.rg(false), A.name('Public IP name.', false), A.ids(), A.noWait()],
  longRunning: true,
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, T_PIP).id, op(ctx, a));
    return undefined;
  },
});

// ---------------------------------------------------------------- nic

register({
  path: 'network nic create',
  summary: 'Creates a network interface.',
  args: [A.rg(), A.name('NIC name.'), A.location(), { name: 'vnet_name', opts: ['--vnet-name'], help: 'Virtual network (if --subnet is a name).' }, { name: 'subnet', opts: ['--subnet'], help: 'Subnet name or ID.', required: true }, { name: 'public_ip_address', opts: ['--public-ip-address'], help: 'Name or ID of a public IP.' }, { name: 'nsg', opts: ['--network-security-group'], help: 'Name or ID of a NSG.' }, { name: 'private_ip_address', opts: ['--private-ip-address'], help: 'IP private static.' }, A.tags()],
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const subnetId = a.subnet.startsWith('/') ? a.subnet : `${resourceId(ctx.subscriptionId, rg.name, T_VNET, a.vnet_name ?? '')}/subnets/${a.subnet}`;
    if (!a.subnet.startsWith('/') && !a.vnet_name) throw cliError('usage error: --subnet NAME --vnet-name NAME | --subnet ID', undefined, true);
    const r = await putResource({ type: T_NIC, name: a.name, location: a.location, tags: a.tags, properties: { ipConfigurations: [{ name: 'ipconfig1', properties: { subnet: { id: subnetId }, publicIPAddress: a.public_ip_address ? { id: refId(ctx, a.public_ip_address, T_PIP, rg.name) } : undefined, privateIPAddress: a.private_ip_address, privateIPAllocationMethod: a.private_ip_address ? 'Static' : 'Dynamic' } }], networkSecurityGroup: a.nsg ? { id: refId(ctx, a.nsg, T_NSG, rg.name) } : undefined } }, rg.name, op(ctx));
    return { NewNIC: flat(r) };
  },
});

register({
  path: 'network nic list',
  summary: 'Lists network interfaces.',
  args: [A.rg(false)],
  table: (r: any[]) => r.map((n) => ({ Name: n.name, ResourceGroup: n.resourceGroup, Location: n.location, MacAddress: n.macAddress, Primary: n.primary, ProvisioningState: n.provisioningState })),
  run: (a, ctx) => listInSub(ctx, T_NIC, a.resource_group).map((r) => flat(r)),
});

register({
  path: 'network nic show',
  summary: 'Displays a network interface.',
  args: [A.rg(false), A.name('NIC name.', false), A.ids()],
  run: (a, ctx) => flat(getRes(ctx, a, T_NIC)),
});

register({
  path: 'network nic update',
  summary: 'Updates a network interface (e.g. your NSG).',
  args: [A.rg(false), A.name('NIC name.', false), A.ids(), { name: 'nsg', opts: ['--network-security-group'], help: 'NSG to associate ("" to remove it).' }, A.tags()],
  run(a, ctx) {
    const nic = getRes(ctx, a, T_NIC);
    if (a.nsg !== undefined) setNicNsg(nic.id, a.nsg ? refId(ctx, a.nsg, T_NSG, nic.resourceGroup)! : null, ctx.principal);
    if (a.tags) patchResource(nic.id, (r) => (r.tags = a.tags), { principal: ctx.principal });
    return flat(nic);
  },
});

register({
  path: 'network nic delete',
  summary: 'Removes a network interface.',
  args: [A.rg(false), A.name('NIC name.', false), A.ids(), A.noWait()],
  longRunning: true,
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, T_NIC).id, op(ctx, a));
    return undefined;
  },
});

register({
  path: 'network nic list-effective-nsg',
  summary: 'Displays the effective safety rules applied to a NIC (subred + NIC).',
  args: [A.rg(), A.name('NIC name.')],
  run(a, ctx) {
    const nic = getRes(ctx, a, T_NIC);
    const s = getState();
    const sn = findSubnet(nic.properties.ipConfigurations?.[0]?.properties?.subnet?.id ?? '');
    const ids = [sn?.subnet.properties.networkSecurityGroup?.id, nic.properties.networkSecurityGroup?.id].filter(Boolean);
    return {
      value: ids.map((id) => {
        const nsg = s.resources.find((r) => ciEq(r.id, id));
        const assoc = ciEq(id, nic.properties.networkSecurityGroup?.id) ? { networkInterface: { id: nic.id } } : { subnet: { id: sn!.subnet.id } };
        return {
          association: assoc,
          effectiveSecurityRules: [...(nsg?.properties.securityRules ?? []).map((r: any) => ({ ...r, name: `securityRules/${r.name}` })), ...(nsg?.properties.defaultSecurityRules ?? []).map((r: any) => ({ ...r, name: `defaultSecurityRules/${r.name}` }))].map((r: any) => ({
            access: r.properties.access,
            destinationAddressPrefix: ruleValues(r, 'destinationAddressPrefix').join(','),
            destinationPortRange: ruleValues(r, 'destinationPortRange').join(','),
            direction: r.properties.direction,
            name: r.name,
            priority: r.properties.priority,
            protocol: r.properties.protocol === '*' ? 'All' : r.properties.protocol,
            sourceAddressPrefix: ruleValues(r, 'sourceAddressPrefix').join(','),
            sourcePortRange: ruleValues(r, 'sourcePortRange').join(','),
          })),
          networkSecurityGroup: { id, resourceGroup: nsg?.resourceGroup },
        };
      }),
    };
  },
});

register({
  path: 'network nic ip-config address-pool add',
  summary: 'Add the IP configuration of a NIC to a back-end group of a load balancer.',
  args: [A.rg(), { name: 'nic_name', opts: ['--nic-name'], help: 'Name of the NIC.', required: true }, { name: 'ip_config_name', opts: ['--ip-config-name', '-n'], help: 'IP configuration name (usually ipconfig1).', required: true }, { name: 'lb_name', opts: ['--lb-name'], help: 'Name of load balancer.' }, { name: 'address_pool', opts: ['--address-pool'], help: 'Name or ID of the back-end group.', required: true }],
  run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const nic = findResource(resourceId(ctx.subscriptionId, rg.name, T_NIC, a.nic_name));
    if (!nic) throw new ArmError('ResourceNotFound', `Network interface '${a.nic_name}' not found.`, 404);
    const poolId = a.address_pool.startsWith('/') ? a.address_pool : `${resourceId(ctx.subscriptionId, rg.name, T_LB, a.lb_name ?? '')}/backendAddressPools/${a.address_pool}`;
    const lb = findResource(poolId.split('/backendAddressPools/')[0]);
    if (!lb || !(lb.properties.backendAddressPools ?? []).some((p: any) => ciEq(p.id, poolId))) throw new ArmError('NotFound', `Backend address pool '${a.address_pool}' not found.`, 404);
    patchResource(nic.id, (r) => {
      const ic = r.properties.ipConfigurations[0].properties;
      ic.loadBalancerBackendAddressPools = [...(ic.loadBalancerBackendAddressPools ?? []).filter((p: any) => !ciEq(p.id, poolId)), { id: poolId }];
    }, { principal: ctx.principal, opName: 'Add NIC to the back-end group' });
    const ic = nic.properties.ipConfigurations[0];
    return { ...ic.properties, id: ic.id, name: ic.name, resourceGroup: nic.resourceGroup };
  },
});

// ---------------------------------------------------------------- load balancer

function lbArg(ctx: AzCtx, a: Args) {
  const rg = requireRg(ctx, a.resource_group);
  const lb = findResource(resourceId(ctx.subscriptionId, rg.name, T_LB, a.lb_name ?? a.name));
  if (!lb) throw new ArmError('ResourceNotFound', `The Resource 'Microsoft.Network/loadBalancers/${a.lb_name ?? a.name}' under resource group '${rg.name}' was not found.`, 404);
  return lb;
}

register({
  path: 'network lb create',
  summary: 'Create a Standard load balancer.',
  args: [A.rg(), A.name('Load balancer name.'), A.location(), A.sku('SKU.', ['Basic', 'Standard', 'Gateway'], 'Standard'), { name: 'public_ip_address', opts: ['--public-ip-address'], help: 'Name or ID of the public IP of the front-end (created if it does not exist).' }, { name: 'frontend_ip_name', opts: ['--frontend-ip-name'], help: 'front-end configuration name.', default: 'LoadBalancerFrontEnd' }, { name: 'backend_pool_name', opts: ['--backend-pool-name'], help: 'Name of the back-end group.', default: `bepool` }, A.tags()],
  longRunning: true,
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    if (a.sku === 'Basic') throw new ArmError('BasicSkuLoadBalancerRetired', 'Basic SKU load balancers were retired on September 30, 2025. Use the Standard SKU.', 400);
    let pipId = a.public_ip_address ? refId(ctx, a.public_ip_address, T_PIP, rg.name)! : undefined;
    if (pipId && !findResource(pipId)) {
      const pip = await putResource({ type: T_PIP, name: pipId.split('/').pop()!, location: a.location ?? rg.location, sku: { name: 'Standard' }, properties: {} }, rg.name, op(ctx));
      pipId = pip.id;
    }
    const lbId = resourceId(ctx.subscriptionId, rg.name, T_LB, a.name);
    const r = await putResource({ type: T_LB, name: a.name, location: a.location, tags: a.tags, sku: { name: 'Standard' }, properties: { frontendIPConfigurations: [{ name: a.frontend_ip_name, properties: { publicIPAddress: pipId ? { id: pipId } : undefined } }], backendAddressPools: [{ name: a.backend_pool_name, properties: {} }], loadBalancingRules: [], probes: [] } }, rg.name, op(ctx));
    void lbId;
    return { loadBalancer: flat(r) };
  },
});

register({
  path: 'network lb list',
  summary: 'List the load balancers.',
  args: [A.rg(false)],
  table: (r: any[]) => r.map((x) => ({ Name: x.name, ResourceGroup: x.resourceGroup, Location: x.location, ProvisioningState: x.provisioningState })),
  run: (a, ctx) => listInSub(ctx, T_LB, a.resource_group).map((r) => flat(r)),
});

register({
  path: 'network lb show',
  summary: 'Shows a load balancer.',
  args: [A.rg(false), A.name('Load balancer name.', false), A.ids()],
  run: (a, ctx) => flat(getRes(ctx, a, T_LB)),
});

register({
  path: 'network lb delete',
  summary: 'Eliminates a load balancer.',
  args: [A.rg(false), A.name('Load balancer name.', false), A.ids()],
  longRunning: true,
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, T_LB).id, op(ctx));
    return undefined;
  },
});

register({
  path: 'network lb probe create',
  summary: 'Creates a state poll.',
  args: [A.rg(), { name: 'lb_name', opts: ['--lb-name'], help: 'Load balancer.', required: true }, A.name('Health probe name.'), { name: 'protocol', opts: ['--protocol'], help: 'Protocol.', choices: ['Http', 'Tcp', 'Https'], required: true }, { name: 'port', opts: ['--port'], help: 'Port.', type: 'int', required: true }, { name: 'path', opts: ['--path'], help: 'Route (HTTP).' }, { name: 'interval', opts: ['--interval'], help: 'Interval in seconds.', type: 'int', default: 15 }],
  run(a, ctx) {
    const lb = lbArg(ctx, a);
    if (!Number.isInteger(a.port) || a.port<1 || a.port>65535 || (a.path && !a.path.startsWith('/'))) throw cliError('Use a valid probe port and path.');
    const probe = { name: a.name, id: `${lb.id}/probes/${a.name}`, properties: { protocol: a.protocol, port: a.port, requestPath: a.path ?? (a.protocol !== 'Tcp' ? '/' : undefined), intervalInSeconds: a.interval, numberOfProbes: 1, probeThreshold: 1 } };
    patchResource(lb.id, (r) => (r.properties.probes = [...(r.properties.probes ?? []).filter((p: any) => !ciEq(p.name, a.name)), probe]), { principal: ctx.principal, opName: 'Create State Survey' });
    return { ...probe.properties, id: probe.id, name: probe.name, resourceGroup: lb.resourceGroup };
  },
});

register({
  path: 'network lb rule create',
  summary: 'Create a load balance rule.',
  args: [A.rg(), { name: 'lb_name', opts: ['--lb-name'], help: 'Load balancer.', required: true }, A.name('Rule name.'), { name: 'protocol', opts: ['--protocol'], help: 'Protocol.', choices: ['Tcp', 'Udp', 'All'], required: true }, { name: 'frontend_port', opts: ['--frontend-port'], help: 'Port of front-end.', type: 'int', required: true }, { name: 'backend_port', opts: ['--backend-port'], help: 'Port of back-end.', type: 'int', required: true }, { name: 'frontend_ip_name', opts: ['--frontend-ip-name', '--frontend-ip'], help: 'Front-end.' }, { name: 'backend_pool_name', opts: ['--backend-pool-name'], help: 'back-end Group.' }, { name: 'probe_name', opts: ['--probe-name', '--probe'], help: 'State survey.' }, { name: 'disable_outbound_snat', opts: ['--disable-outbound-snat'], help: 'Disables SNAT output.', type: 'bool' }],
  run(a, ctx) {
    const lb = lbArg(ctx, a);
    if (![a.frontend_port,a.backend_port].every(n=>Number.isInteger(n) && n>=1 && n<=65535)) throw cliError('Use ports from 1 to 65535.');
    const fe = a.frontend_ip_name ?? lb.properties.frontendIPConfigurations?.[0]?.name;
    const be = a.backend_pool_name ?? lb.properties.backendAddressPools?.[0]?.name;
    if (!lb.properties.frontendIPConfigurations.some((x:any)=>ciEq(x.name,fe)) || !lb.properties.backendAddressPools.some((x:any)=>ciEq(x.name,be)))
      throw cliError('Choose an existing frontend and backend pool.');
    if (lb.properties.loadBalancingRules.some((x:any)=>!ciEq(x.name,a.name) && x.properties.frontendPort===a.frontend_port &&
        ciEq(x.properties.frontendIPConfiguration?.id,lb.id+'/frontendIPConfigurations/'+fe) && ciEq(x.properties.protocol,a.protocol)))
      throw cliError('A rule already uses this frontend port and protocol.');
    if (a.probe_name && !(lb.properties.probes ?? []).some((p: any) => ciEq(p.name, a.probe_name))) throw new ArmError('NotFound', `Probe '${a.probe_name}' not found.`, 404);
    const rule = { name: a.name, id: `${lb.id}/loadBalancingRules/${a.name}`, properties: { protocol: a.protocol, frontendPort: a.frontend_port, backendPort: a.backend_port, frontendIPConfiguration: { id: `${lb.id}/frontendIPConfigurations/${fe}` }, backendAddressPool: { id: `${lb.id}/backendAddressPools/${be}` }, probe: a.probe_name ? { id: `${lb.id}/probes/${a.probe_name}` } : undefined, idleTimeoutInMinutes: 4, enableFloatingIP: false, loadDistribution: 'Default', disableOutboundSnat: !!a.disable_outbound_snat } };
    patchResource(lb.id, (r) => (r.properties.loadBalancingRules = [...(r.properties.loadBalancingRules ?? []).filter((x: any) => !ciEq(x.name, a.name)), rule]), { principal: ctx.principal, opName: 'Create load balance rule' });
    return { ...rule.properties, id: rule.id, name: rule.name, resourceGroup: lb.resourceGroup };
  },
});

register({
  path: 'network lb address-pool list',
  summary: 'List the back-end groups.',
  args: [A.rg(), { name: 'lb_name', opts: ['--lb-name'], help: 'Load balancer.', required: true }],
  run(a, ctx) {
    const lb = lbArg(ctx, a);
    const s = getState();
    return (lb.properties.backendAddressPools ?? []).map((p: any) => ({ id: p.id, name: p.name, resourceGroup: lb.resourceGroup, backendIPConfigurations: s.resources.filter((n) => ciEq(n.type, T_NIC) && (n.properties.ipConfigurations?.[0]?.properties?.loadBalancerBackendAddressPools ?? []).some((x: any) => ciEq(x.id, p.id))).map((n) => ({ id: `${n.id}/ipConfigurations/ipconfig1`, resourceGroup: n.resourceGroup })) }));
  },
});

// ---------------------------------------------------------------- network watcher

register({
  path: 'network watcher test-ip-flow',
  summary: 'Check if traffic to or from a VM is allowed or denied by the NSG rules (IP flow check).',
  args: [A.rg(false), { name: 'vm', opts: ['--vm'], help: 'Name or ID of the VM.', required: true }, { name: 'direction', opts: ['--direction'], help: 'Address.', choices: ['Inbound', 'Outbound'], required: true }, { name: 'protocol', opts: ['--protocol'], help: 'Protocol.', choices: ['TCP', 'UDP'], required: true }, { name: 'local', opts: ['--local'], help: 'IP: local port (from VM).', required: true }, { name: 'remote', opts: ['--remote'], help: 'IP: remote port.', required: true }, { name: 'nic', opts: ['--nic'], help: 'NIC of the VM.' }],
  examples: [{ title: 'Can HTTP arrive from the Internet to VM?', cmd: 'az network watcher test-ip-flow -g rg-lab --vm vm-web --direction Inbound --protocol TCP --local 10.0.1.4:80 --remote 20.1.2.3:60000' }],
  run(a, ctx) {
    const s = getState();
    const vm = a.vm.startsWith('/') ? findResource(a.vm) : s.resources.find((r) => ciEq(r.type, 'Microsoft.Compute/virtualMachines') && ciEq(r.name, a.vm) && (!a.resource_group || ciEq(r.resourceGroup, a.resource_group)));
    if (!vm) throw new ArmError('ResourceNotFound', `Virtual machine '${a.vm}' not found.`, 404);
    const nic = vmNic(vm, s);
    if (!nic) throw new ArmError('NotFound', 'The VM has no NIC.', 404);
    const [, lport] = String(a.local).split(':');
    const [rip] = String(a.remote).split(':');
    const sn = findSubnet(nic.properties.ipConfigurations?.[0]?.properties?.subnet?.id ?? '');
    const ids = [sn?.subnet.properties.networkSecurityGroup?.id, nic.properties.networkSecurityGroup?.id].filter(Boolean) as string[];
    if (!ids.length) return { access: a.direction === 'Inbound' ? 'Allow' : 'Allow', ruleName: 'No associated NSG (with public IP Standard incoming traffic is still blocked by default)' };
    const proto = a.protocol === 'UDP' ? 'Udp' : 'Tcp';
    const internal = /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(rip);
    for (const id of ids) {
      const nsg = s.resources.find((r) => ciEq(r.id, id))!;
      if (a.direction === 'Outbound') {
        const rules = [...(nsg.properties.securityRules ?? []), ...(nsg.properties.defaultSecurityRules ?? [])].filter((r: any) => r.properties.direction === 'Outbound').sort((x: any, y: any) => x.properties.priority - y.properties.priority);
        const hit = rules[0];
        return { access: hit?.properties.access ?? 'Allow', ruleName: `${(nsg.properties.securityRules ?? []).includes(hit) ? 'securityRules' : 'defaultSecurityRules'}/${hit?.name}` };
      }
      const d = evaluateNsg(nsg, Number(lport), proto, rip, internal ? 'VirtualNetwork' : 'Internet', 'nic');
      if (!d.allowed) return { access: 'Deny', ruleName: `${(nsg.properties.securityRules ?? []).some((r: any) => r.name === d.rule) ? 'securityRules' : 'defaultSecurityRules'}/${d.rule}` };
      if (id === ids[ids.length - 1]) return { access: 'Allow', ruleName: `${(nsg.properties.securityRules ?? []).some((r: any) => r.name === d.rule) ? 'securityRules' : 'defaultSecurityRules'}/${d.rule}` };
    }
    return { access: 'Allow', ruleName: '' };
  },
});

register({
  path: 'network watcher configure',
  summary: 'Enable Network Watcher in one region.',
  args: [A.rg(), { name: 'locations', opts: ['--locations', '-l'], help: 'Regiones.', type: 'list', required: true }, { name: 'enabled', opts: ['--enabled'], help: 'Enabled.', type: 'bool' }],
  run(a, ctx) {
    return (a.locations as string[]).map((l) => ({ id: `/subscriptions/${ctx.subscriptionId}/resourceGroups/${a.resource_group}/providers/Microsoft.Network/networkWatchers/NetworkWatcher_${l}`, location: l, name: `NetworkWatcher_${l}`, provisioningState: 'Succeeded', resourceGroup: a.resource_group, type: 'Microsoft.Network/networkWatchers' }));
  },
});

export function _changedNetwork() {
  changed();
}

// Local training command for the simplified HTTP routing model.
group('network lab-route','Configure a simulated application gateway or Front Door profile.');
register({
  path:'network lab-route create', summary:'Create an HTTP routing exercise in AzureLab OS.',
  args:[A.rg(),A.name('Profile name.'),A.location(),A.tags(),
    {name:'kind',opts:['--kind'],choices:['gateway','frontdoor'],required:true,help:'Routing layer.'},
    {name:'primary',opts:['--primary'],required:true,help:'Origin resource ID.'},
    {name:'secondary',opts:['--secondary'],help:'Optional failover resource ID.'},
    {name:'prefix',opts:['--prefix'],default:'/',help:'Path prefix.'},
    {name:'probe',opts:['--probe'],default:'/',help:'HTTP health probe path.'}],
  async run(a,ctx) {
    const type=a.kind==='gateway'?'Microsoft.Network/applicationGateways':'Microsoft.Cdn/profiles';
    return flat(await putResource({type,name:a.name,location:a.location,tags:a.tags,
      properties:{primary:a.primary,secondary:a.secondary,prefix:a.prefix,probe:a.probe}},a.resource_group,op(ctx)));
  },
});
