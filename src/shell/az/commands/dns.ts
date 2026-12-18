// az network dns zone / record-set y az webapp config hostname (dominios personalizados).
import { register, group, A, cliError, type Args, type AzCtx, type AzArg } from '../framework';
import { getState } from '../../../engine/store';
import { ArmError } from '../../../engine/errors';
import { deleteResource, patchResource, putResource, findResource } from '../../../engine/arm';
import { ciEq, isValidIp } from '../../../engine/util';
import { flat, getRes, listInSub, op, requireRg } from '../helpers';
import { T_DNS, recordSets, recordSetJson, rsKey, type DnsType } from '../../../engine/providers/dns';
import { resolveDns } from '../../../engine/services/net';
import { APP_SERVICE_SKUS } from '../../../engine/catalog';

group('network dns', 'Manages Azure DNS zones and records.');
group('network dns zone', 'It administers DNS zones.');
group('network dns record-set', 'Manages DNS log sets.');
group('webapp config hostname', 'Manages the host names (customized domains) of a web application.');

const zoneArg: AzArg = { name: 'zone_name', opts: ['--zone-name', '-z'], help: 'Name of zone DNS (e.g. contoso.com).', required: true };
const rsName: AzArg = { name: 'record_set_name', opts: ['--record-set-name', '-n', '--name'], help: 'Relative name of the set of records ("@" for the vertex of the area).', required: true };
const ttlArg: AzArg = { name: 'ttl', opts: ['--ttl'], help: 'Lifetime (seconds).', type: 'int', default: 3600 };

const zoneTable = (r: any) => (Array.isArray(r) ? r : [r]).map((z) => ({ ZoneName: z.name, ResourceGroup: z.resourceGroup, RecordSets: z.numberOfRecordSets, MaxRecordSets: z.maxNumberOfRecordSets }));
const rsTable = (r: any) =>
  (Array.isArray(r) ? r : [r]).map((x) => ({
    Name: x.name,
    ResourceGroup: x.resourceGroup,
    Ttl: x.TTL,
    Type: String(x.type).split('/').pop(),
    Metadata: '',
    Records: x.ARecords?.map((a: any) => a.ipv4Address).join(', ') ?? x.AAAARecords?.map((a: any) => a.ipv6Address).join(', ') ?? x.CNAMERecord?.cname ?? x.TXTRecords?.map((t: any) => t.value.join('')).join(', ') ?? x.MXRecords?.map((m: any) => `${m.preference} ${m.exchange}`).join(', ') ?? x.NSRecords?.map((n: any) => n.nsdname).join(', ') ?? x.SOARecord?.host ?? '',
  }));

function zone(ctx: AzCtx, a: Args) {
  return getRes(ctx, { resource_group: a.resource_group, name: a.zone_name }, T_DNS);
}

// ---------------------------------------------------------------- zonas

register({
  path: 'network dns zone create',
  summary: 'Creates a public DNS zone.',
  args: [A.rg(), A.name('Nombre de la zona, p. ej. contoso.com.'), A.tags()],
  examples: [{ title: 'Create a domain area.', cmd: 'az network dns zone create -g rg-dns -n contoso-lab.com' }],
  table: zoneTable,
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const r = await putResource({ type: T_DNS, name: String(a.name).toLowerCase(), location: 'global', tags: a.tags, properties: {} }, rg.name, op(ctx));
    ctx.warn(`For the Internet to use this area, delegate the domain to your registrar by pointing to the name servers: ${(r.properties.nameServers ?? []).join(', ')} (in the simulator the area is directly resolved).`);
    return flat(r);
  },
});

register({ path: 'network dns zone list', summary: 'List zones DNS.', args: [A.rg(false)], table: zoneTable, run: (a, ctx) => listInSub(ctx, T_DNS, a.resource_group).map((r) => flat(r)) });
register({ path: 'network dns zone show', summary: 'Shows a DNS zone.', args: [A.rg(), A.name('Nombre de la zona.')], table: zoneTable, run: (a, ctx) => flat(getRes(ctx, a, T_DNS)) });

register({
  path: 'network dns zone delete',
  summary: 'Removes a DNS zone and all its records.',
  args: [A.rg(), A.name('Nombre de la zona.'), A.yes()],
  confirm: 'Are you sure you want to perform this operation?',
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, T_DNS).id, op(ctx));
    return undefined;
  },
});

// ---------------------------------------------------------------- conjuntos de registros

function upsertRecord(ctx: AzCtx, a: Args, type: DnsType, value: string, mode: 'add' | 'set' | 'remove') {
  const z = zone(ctx, a);
  const name = String(a.record_set_name).toLowerCase();
  if (type === 'CNAME' && name === '@') throw new ArmError('BadRequest', 'A CNAME record cannot be created at the zone apex (@).', 400, 'En el vértice de la zona usa un registro A (o un alias). Los CNAME sólo valen para subdominios como www.');
  const rs = recordSets(z);
  if (type === 'CNAME' && Object.values(rs).some((x) => x.name === name && x.type !== 'CNAME')) throw new ArmError('BadRequest', `The record set ${name} of type CNAME conflicts with an existing record set of another type with the same name.`, 400, 'Un nombre con CNAME no puede tener otros registros (RFC 1034).');
  if (type !== 'CNAME' && rs[rsKey('CNAME', name)]) throw new ArmError('BadRequest', `A record set of type ${type} cannot be created with name ${name} because a CNAME record set with the same name already exists.`, 400);
  patchResource(
    z.id,
    (r) => {
      const sets = recordSets(r);
      const key = rsKey(type, name);
      const cur = sets[key] ?? { name, type, ttl: a.ttl ?? 3600, records: [] };
      if (mode === 'set') cur.records = [value];
      else if (mode === 'add') {
        if (!cur.records.includes(value)) cur.records.push(value);
      } else cur.records = cur.records.filter((x) => x !== value);
      if (a.ttl) cur.ttl = a.ttl;
      if (cur.records.length) sets[key] = cur;
      else if (mode === 'remove' && !a.keep_empty_record_set) delete sets[key];
      else sets[key] = cur;
    },
    { ...op(ctx), action: `Microsoft.Network/dnsZones/${type}/write`, opName: `Update Log Set ${type} ${name}` },
  );
  const out = recordSets(z)[rsKey(type, name)];
  return out ? recordSetJson(z, out) : undefined;
}

const recordTypes: { t: DnsType; lower: string; add: { opt: string; key: string; help: string; validate?: (v: string) => string | null }[] }[] = [
  { t: 'A', lower: 'a', add: [{ opt: '--ipv4-address', key: 'ipv4_address', help: 'IPv4 address.', validate: (v) => (isValidIp(v) ? null : `'${v}' no es una dirección IPv4 válida.`) }] },
  { t: 'AAAA', lower: 'aaaa', add: [{ opt: '--ipv6-address', key: 'ipv6_address', help: 'IPv6 address.' }] },
  { t: 'TXT', lower: 'txt', add: [{ opt: '--value', key: 'value', help: 'Registration text.' }] },
  { t: 'MX', lower: 'mx', add: [{ opt: '--exchange', key: 'exchange', help: 'Mail server.' }] },
];

for (const rt of recordTypes) {
  const valueArgs: AzArg[] = rt.add.map((x) => ({ name: x.key, opts: [x.opt], help: x.help, required: true }));
  if (rt.t === 'MX') valueArgs.push({ name: 'preference', opts: ['--preference'], help: 'Preference (minor = more priority).', type: 'int', required: true });
  const value = (a: Args) => {
    const raw = String(a[rt.add[0].key]);
    const err = rt.add[0].validate?.(raw);
    if (err) throw cliError(err);
    return rt.t === 'MX' ? `${a.preference} ${raw}` : raw;
  };
  group(`network dns record-set ${rt.lower}`, `Manages records ${rt.t}.`);
  register({
    path: `network dns record-set ${rt.lower} add-record`,
    summary: `Adds a record ${rt.t} (create the set if it does not exist).`,
    args: [A.rg(), zoneArg, rsName, ...valueArgs, ttlArg],
    examples: rt.t === 'A' ? [{ title: 'Aim www at the public IP of a VM.', cmd: 'az network dns record-set a add-record -g rg-dns -z contoso-lab.com -n www --ipv4-address 20.1.2.3' }] : [],
    table: rsTable,
    run: (a, ctx) => upsertRecord(ctx, a, rt.t, value(a), 'add'),
  });
  register({
    path: `network dns record-set ${rt.lower} remove-record`,
    summary: `Remove a record ${rt.t}.`,
    args: [A.rg(), zoneArg, rsName, ...valueArgs, { name: 'keep_empty_record_set', opts: ['--keep-empty-record-set'], help: 'Keeps the set empty.', type: 'bool' }],
    run: (a, ctx) => upsertRecord(ctx, a, rt.t, value(a), 'remove'),
  });
}

group('network dns record-set cname', 'Manages CNAME records.');
register({
  path: 'network dns record-set cname set-record',
  summary: 'Sets the CNAME record of a name (a.k.a. to another DNS name).',
  args: [A.rg(), zoneArg, rsName, { name: 'cname', opts: ['--cname', '-c'], help: 'Canonical name of destination, e.g. miapp.azurewebsites.net.', required: true }, ttlArg],
  examples: [{ title: 'Aim www at a web app.', cmd: 'az network dns record-set cname set-record -g rg-dns -z contoso-lab.com -n www -c miapp.azurewebsites.net' }],
  table: rsTable,
  run: (a, ctx) => upsertRecord(ctx, a, 'CNAME', String(a.cname).replace(/\.$/, ''), 'set'),
});

for (const t of ['a', 'aaaa', 'cname', 'txt', 'mx', 'ns', 'soa']) {
  if (t === 'ns' || t === 'soa') group(`network dns record-set ${t}`, `Logs ${t.toUpperCase()}.`);
  const T = t.toUpperCase() as DnsType;
  register({
    path: `network dns record-set ${t} list`,
    summary: `Lists records ${T} from an area.`,
    args: [A.rg(), zoneArg],
    table: rsTable,
    run: (a, ctx) => {
      const z = zone(ctx, a);
      return Object.values(recordSets(z)).filter((x) => x.type === T).map((x) => recordSetJson(z, x));
    },
  });
  register({
    path: `network dns record-set ${t} show`,
    summary: `Displays a set of records ${T}.`,
    args: [A.rg(), zoneArg, rsName],
    table: rsTable,
    run: (a, ctx) => {
      const z = zone(ctx, a);
      const rs = recordSets(z)[rsKey(T, a.record_set_name)];
      if (!rs) throw new ArmError('NotFound', `The resource record '${a.record_set_name}' does not exist in resource group '${z.resourceGroup}' of subscription '${ctx.subscriptionId}'.`, 404);
      return recordSetJson(z, rs);
    },
  });
  if (t !== 'soa')
    register({
      path: `network dns record-set ${t} delete`,
      summary: `Removes a set of records ${T}.`,
      args: [A.rg(), zoneArg, rsName, A.yes()],
      confirm: 'Are you sure you want to perform this operation?',
      run: (a, ctx) => {
        const z = zone(ctx, a);
        if (T === 'NS' && a.record_set_name === '@') throw new ArmError('BadRequest', 'The NS record set at the zone apex cannot be deleted.', 400);
        patchResource(
          z.id,
          (r) => {
            delete recordSets(r)[rsKey(T, a.record_set_name)];
          },
          { ...op(ctx), action: `Microsoft.Network/dnsZones/${T}/delete`, opName: `Remove Log Set ${T} ${a.record_set_name}` },
        );
        return undefined;
      },
    });
}

register({
  path: 'network dns record-set list',
  summary: 'Lists all sets of records in a zone.',
  args: [A.rg(), zoneArg],
  table: rsTable,
  run: (a, ctx) => {
    const z = zone(ctx, a);
    return Object.values(recordSets(z)).map((x) => recordSetJson(z, x));
  },
});

// ---------------------------------------------------------------- dominios personalizados de App Service

const hostArgs: AzArg[] = [{ name: 'webapp_name', opts: ['--webapp-name'], help: 'Name of the web application.', required: true }, A.rg()];

function siteFor(ctx: AzCtx, a: Args) {
  return getRes(ctx, { resource_group: a.resource_group, name: a.webapp_name }, 'Microsoft.Web/sites');
}

register({
  path: 'webapp config hostname add',
  summary: 'Links a custom domain to a web application.',
  args: [...hostArgs, { name: 'hostname', opts: ['--hostname'], help: 'Domain, e.g. www.contoso.com.', required: true }],
  examples: [{ title: 'Link www (with a CNAME to the already created app).', cmd: 'az webapp config hostname add --webapp-name miapp -g rg-web --hostname www.contoso-lab.com' }],
  run(a, ctx) {
    const site = siteFor(ctx, a);
    const host = String(a.hostname).toLowerCase();
    const plan = getState().resources.find((r) => ciEq(r.id, site.properties.serverFarmId));
    const sku = APP_SERVICE_SKUS.find((x) => x.name === plan?.sku?.name);
    if (sku && !sku.customDomains) throw new ArmError('BadRequest', `Custom domains are not supported for the ${plan!.sku!.name} pricing tier.`, 400, 'El plan gratuito (F1) no admite dominios personalizados: escala el plan a B1 o superior.');
    const dns = resolveDns(host);
    if (!dns || dns.cname?.toLowerCase() !== String(site.properties.defaultHostName).toLowerCase()) {
      throw new ArmError(
        'BadRequest',
        `A CNAME record pointing from ${host} to ${site.properties.defaultHostName} was not found. Alternative record awverify.${host} to awverify.${site.properties.defaultHostName} was not found either.`,
        400,
        `Crea primero el CNAME en tu zona DNS: az network dns record-set cname set-record -g <grupo> -z <zona> -n <subdominio> -c ${site.properties.defaultHostName}`,
      );
    }
    patchResource(
      site.id,
      (r) => {
        r.properties.hostNames = [...new Set([...(r.properties.hostNames ?? []), host])];
        r.properties.hostNameSslStates = [...(r.properties.hostNameSslStates ?? []).filter((x: any) => x.name !== host), { name: host, sslState: 'Disabled', hostType: 'Standard' }];
      },
      { ...op(ctx), action: 'Microsoft.Web/sites/hostNameBindings/write', opName: `Add Custom Domain ${host}` },
    );
    ctx.warn('The domain is linked without a certificate: the browser will notify in HTTPS until you add one (administered App Service certificate).');
    return { customHostNameDnsRecordType: 'CName', hostNameType: 'Verified', id: `${site.id}/hostNameBindings/${host}`, name: host, resourceGroup: site.resourceGroup, siteName: site.name, sslState: null, type: 'Microsoft.Web/sites/hostNameBindings' };
  },
});

register({
  path: 'webapp config hostname list',
  summary: 'Lists the host names of a web application.',
  args: hostArgs,
  table: (r: any[]) => r.map((x) => ({ Name: x.name, ResourceGroup: x.resourceGroup, SslState: x.sslState ?? '' })),
  run(a, ctx) {
    const site = siteFor(ctx, a);
    return (site.properties.hostNames ?? []).map((h: string) => ({ name: h, resourceGroup: site.resourceGroup, hostNameType: h.endsWith('.azurewebsites.net') ? 'Managed' : 'Verified', sslState: null }));
  },
});

register({
  path: 'webapp config hostname delete',
  summary: 'Remove a custom domain from a web application.',
  args: [...hostArgs, { name: 'hostname', opts: ['--hostname'], help: 'Dominio.', required: true }],
  run(a, ctx) {
    const site = siteFor(ctx, a);
    const host = String(a.hostname).toLowerCase();
    if (host === String(site.properties.defaultHostName).toLowerCase()) throw new ArmError('BadRequest', 'The default hostname cannot be removed.', 400);
    patchResource(
      site.id,
      (r) => {
        r.properties.hostNames = (r.properties.hostNames ?? []).filter((x: string) => x !== host);
      },
      { ...op(ctx), action: 'Microsoft.Web/sites/hostNameBindings/delete', opName: `Remove Custom Domain ${host}` },
    );
    return undefined;
  },
});

export const _dnsUnused = { findResource };
