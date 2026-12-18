// az storage account / container / blob / share / file / queue / message.
import { register, group, A, cliError, type Args, type AzCtx, type AzArg } from '../framework';
import { getState, changed } from '../../../engine/store';
import { ArmError } from '../../../engine/errors';
import { deleteResource, putResource, findResource } from '../../../engine/arm';
import { GLOBALLY_TAKEN } from '../../../engine/catalog';
import { ciEq, guid, isValidIp, nowIso } from '../../../engine/util';
import { flat, getRes, listInSub, op, requireRg } from '../helpers';
import {
  blobJson, checkBlobAccess, connectionString, containerJson, containersOf, createContainer, createQueue, createShare, deleteBlob, deleteContainer,
  downloadBlob, enableStaticWebsite, findAccount, generateSas, getContainer, listBlobs, listKeys, parseConnectionString, putQueueMessage, renewKey,
  setBlobTier, setContainerPublicAccess, uploadBlob, type StorageAuth,
} from '../../../engine/services/storage';
import { globToRegex } from '../../interp';

const T_ST = 'Microsoft.Storage/storageAccounts';

group('storage', 'Manages Azure Cloud Storage resources.');
group('storage account', 'Manages storage accounts.');
group('storage account keys', 'Manages the account access keys.');
group('storage account network-rule', 'Manages the account\'s network rules.');
group('storage container', 'Manages blob containers.');
group('storage blob', 'Administers blobs (objects).');
group('storage blob service-properties', 'blob service properties (static web site).');
group('storage share', 'Manages shared file resources.');
group('storage file', 'Manages files in shared resources.');
group('storage queue', 'Manage tails.');
group('storage message', 'Manages messages from the queues.');

const stTable = (r: any) => (Array.isArray(r) ? r : [r]).map((s: any) => ({ Name: s.name, ResourceGroup: s.resourceGroup, Location: s.location, Kind: s.kind, Sku: s.sku?.name, AccessTier: s.accessTier ?? '', ProvisioningState: s.provisioningState }));

register({
  path: 'storage account create',
  summary: 'Create a storage account.',
  args: [
    A.name('Nombre de la cuenta: 3-24 caracteres, minúsculas y números, único en todo Azure.'),
    A.rg(),
    A.location(),
    A.sku('Redundancia y rendimiento.', ['Standard_LRS', 'Standard_ZRS', 'Standard_GRS', 'Standard_RAGRS', 'Standard_GZRS', 'Standard_RAGZRS', 'Premium_LRS', 'Premium_ZRS'], 'Standard_RAGRS'),
    { name: 'kind', opts: ['--kind'], help: 'Account type.', choices: ['StorageV2', 'Storage', 'BlobStorage', 'BlockBlobStorage', 'FileStorage'], default: 'StorageV2' },
    { name: 'access_tier', opts: ['--access-tier'], help: 'Default access level of the blobs.', choices: ['Hot', 'Cool', 'Cold', 'Premium'] },
    { name: 'https_only', opts: ['--https-only'], help: 'It only allows HTTPS.', type: 'bool' },
    { name: 'min_tls_version', opts: ['--min-tls-version'], help: 'Minimum version of TLS.', choices: ['TLS1_0', 'TLS1_1', 'TLS1_2', 'TLS1_3'] },
    { name: 'allow_blob_public_access', opts: ['--allow-blob-public-access'], help: 'Allows containers with anonymous access.', type: 'bool' },
    { name: 'allow_shared_key_access', opts: ['--allow-shared-key-access'], help: 'Allows access with shared key.', type: 'bool' },
    { name: 'public_network_access', opts: ['--public-network-access'], help: 'Access from public networks.', choices: ['Enabled', 'Disabled'] },
    { name: 'default_action', opts: ['--default-action'], help: 'Default firewall action.', choices: ['Allow', 'Deny'] },
    { name: 'hns', opts: ['--hns', '--enable-hierarchical-namespace'], help: 'Enables hierarchical namespace (Data Lake Gen2).', type: 'bool' },
    A.tags(),
  ],
  examples: [{ title: 'LRS account for general use v2.', cmd: 'az storage account create -n stlab$RANDOM -g rg-lab -l westeurope --sku Standard_LRS' }],
  table: stTable,
  longRunning: true,
  async run(a, ctx) {
    const rg = requireRg(ctx, a.resource_group);
    const r = await putResource(
      {
        type: T_ST,
        name: a.name,
        location: a.location,
        tags: a.tags,
        sku: { name: a.sku },
        kind: a.kind,
        properties: {
          accessTier: a.access_tier === 'Premium' ? undefined : a.access_tier,
          supportsHttpsTrafficOnly: a.https_only,
          minimumTlsVersion: a.min_tls_version,
          allowBlobPublicAccess: a.allow_blob_public_access,
          allowSharedKeyAccess: a.allow_shared_key_access,
          publicNetworkAccess: a.public_network_access,
          isHnsEnabled: a.hns,
          networkAcls: a.default_action ? { defaultAction: a.default_action } : undefined,
        },
      },
      rg.name,
      op(ctx),
    );
    return flat(r);
  },
});

register({
  path: 'storage account list',
  summary: 'List the storage accounts.',
  args: [A.rg(false)],
  table: stTable,
  run: (a, ctx) => listInSub(ctx, T_ST, a.resource_group).map((r) => flat(r)),
});

register({
  path: 'storage account show',
  summary: 'Displays a storage account.',
  args: [A.name('Nombre de la cuenta.', false), A.rg(false), A.ids()],
  table: stTable,
  run(a, ctx) {
    if (!a.resource_group && a.name && !a.ids?.length) {
      const r = getState().resources.find((x) => ciEq(x.type, T_ST) && ciEq(x.name, a.name) && x.subscriptionId === ctx.subscriptionId);
      if (r) return flat(r);
    }
    return flat(getRes(ctx, a, T_ST));
  },
});

register({
  path: 'storage account check-name',
  summary: 'Check if an account name is available.',
  args: [A.name('Nombre a comprobar.')],
  run(a) {
    if (!/^[a-z0-9]{3,24}$/.test(a.name)) return { message: `${a.name} is not a valid storage account name. Storage account name must be between 3 and 24 characters in length and use numbers and lower-case letters only.`, nameAvailable: false, reason: 'AccountNameInvalid' };
    const taken = GLOBALLY_TAKEN.has(a.name) || getState().resources.some((r) => ciEq(r.type, T_ST) && ciEq(r.name, a.name));
    return taken ? { message: `The storage account named ${a.name} is already taken.`, nameAvailable: false, reason: 'AlreadyExists' } : { message: null, nameAvailable: true, reason: null };
  },
});

register({
  path: 'storage account update',
  summary: 'Updates a storage account settings.',
  args: [
    A.name('Nombre de la cuenta.', false),
    A.rg(false),
    A.ids(),
    { name: 'sku', opts: ['--sku'], help: 'New SKU (change from/to ZRS or Premium is not possible).' },
    { name: 'access_tier', opts: ['--access-tier'], help: 'Access level.', choices: ['Hot', 'Cool', 'Cold'] },
    { name: 'https_only', opts: ['--https-only'], help: 'Just HTTPS.', type: 'bool' },
    { name: 'min_tls_version', opts: ['--min-tls-version'], help: 'Minimum TLS.', choices: ['TLS1_0', 'TLS1_1', 'TLS1_2', 'TLS1_3'] },
    { name: 'allow_blob_public_access', opts: ['--allow-blob-public-access'], help: 'Anonymous access to blobs.', type: 'bool' },
    { name: 'allow_shared_key_access', opts: ['--allow-shared-key-access'], help: 'Access with shared key.', type: 'bool' },
    { name: 'public_network_access', opts: ['--public-network-access'], help: 'Public network access.', choices: ['Enabled', 'Disabled'] },
    { name: 'default_action', opts: ['--default-action'], help: 'Default firewall action.', choices: ['Allow', 'Deny'] },
    A.tags(),
  ],
  table: stTable,
  async run(a, ctx) {
    const st = getRes(ctx, a, T_ST);
    const p = st.properties;
    const r = await putResource(
      {
        type: T_ST,
        name: st.name,
        location: st.location,
        tags: a.tags ?? st.tags,
        sku: a.sku ? { name: a.sku } : st.sku,
        kind: st.kind,
        properties: {
          ...p,
          accessTier: a.access_tier ?? p.accessTier,
          supportsHttpsTrafficOnly: a.https_only ?? p.supportsHttpsTrafficOnly,
          minimumTlsVersion: a.min_tls_version ?? p.minimumTlsVersion,
          allowBlobPublicAccess: a.allow_blob_public_access ?? p.allowBlobPublicAccess,
          allowSharedKeyAccess: a.allow_shared_key_access ?? p.allowSharedKeyAccess,
          publicNetworkAccess: a.public_network_access ?? p.publicNetworkAccess,
          networkRuleSet: { ...p.networkRuleSet, defaultAction: a.default_action ?? p.networkRuleSet?.defaultAction },
        },
      },
      st.resourceGroup,
      op(ctx),
    );
    return flat(r);
  },
});

register({
  path: 'storage account delete',
  summary: 'Removes a storage account (and all your data).',
  args: [A.name('Nombre de la cuenta.', false), A.rg(false), A.ids(), A.yes()],
  confirm: 'The storage account will be permanently deleted. Are you sure you want to perform this operation?',
  async run(a, ctx) {
    await deleteResource(getRes(ctx, a, T_ST).id, op(ctx));
    return undefined;
  },
});

register({
  path: 'storage account keys list',
  summary: 'List the account access keys.',
  args: [{ name: 'account_name', opts: ['--account-name', '-n'], help: 'Account name.', required: true }, A.rg(false)],
  table: (r: any[]) => r.map((k) => ({ CreationTime: k.creationTime, KeyName: k.keyName, Permissions: k.permissions, Value: k.value })),
  run(a, ctx) {
    return listKeys(findAccount(a.account_name), ctx.principal);
  },
});

register({
  path: 'storage account keys renew',
  summary: 'Regenerates an access key (unvalidates SAS signed with it).',
  args: [{ name: 'account_name', opts: ['--account-name', '-n'], help: 'Account name.', required: true }, A.rg(false), { name: 'key', opts: ['--key'], help: 'Clave a regenerar.', choices: ['primary', 'secondary'], required: true }],
  run(a, ctx) {
    return renewKey(findAccount(a.account_name), a.key, ctx.principal);
  },
});

register({
  path: 'storage account show-connection-string',
  summary: 'Gets the connection string from the account.',
  args: [{ name: 'name', opts: ['--name', '-n'], help: 'Account name.', required: true }, A.rg(false)],
  run(a, ctx) {
    return { connectionString: connectionString(findAccount(a.name), ctx.principal) };
  },
});

register({
  path: 'storage account generate-sas',
  summary: 'Generates an account shared access signature (SAS).',
  args: [{ name: 'account_name', opts: ['--account-name'], help: 'Account name.', required: true }, { name: 'permissions', opts: ['--permissions'], help: 'Permisos: (a)dd (c)reate (d)elete (l)ist (r)ead (w)rite...', required: true }, { name: 'expiry', opts: ['--expiry'], help: 'Expiry date UTC (Y-m-d\'T\'H:M\'Z\').', required: true }, { name: 'services', opts: ['--services'], help: 'Services: (b)lob (f)ile (q)ueue (t)able.', default: 'b' }, { name: 'resource_types', opts: ['--resource-types'], help: 'Types: (s)service (c)ontainer (o)bject.', default: 'sco' }, { name: 'https_only', opts: ['--https-only'], help: 'Just HTTPS.', type: 'bool' }, { name: 'account_key', opts: ['--account-key'], help: 'Account key.' }],
  run(a, ctx) {
    const acct = findAccount(a.account_name);
    if (!a.account_key) listKeys(acct, ctx.principal);
    return generateSas(acct, { permissions: a.permissions, expiry: a.expiry, services: a.services, resourceTypes: a.resource_types, httpsOnly: a.https_only !== false });
  },
});

register({
  path: 'storage account network-rule add',
  summary: 'Adds a network rule (IP or allowed range) to the account firewall.',
  args: [{ name: 'account_name', opts: ['--account-name', '-n'], help: 'Account name.', required: true }, A.rg(), { name: 'ip_address', opts: ['--ip-address'], help: 'IP or range CIDR to allow.' }, { name: 'subnet', opts: ['--subnet'], help: 'Subnet ID (requires service connection point).' }],
  run(a, ctx) {
    const acct = findAccount(a.account_name);
    if (a.ip_address && !isValidIp(a.ip_address) && !/\/\d+$/.test(a.ip_address)) throw cliError(`'${a.ip_address}'is not a valid IP or range.`);
    const rules = acct.properties.networkRuleSet;
    if (a.ip_address) rules.ipRules = [...(rules.ipRules ?? []).filter((r: any) => r.value !== a.ip_address), { value: a.ip_address, action: 'Allow' }];
    if (a.subnet) rules.virtualNetworkRules = [...(rules.virtualNetworkRules ?? []), { id: a.subnet, action: 'Allow', state: 'Succeeded' }];
    changed();
    return rules;
  },
});

register({
  path: 'storage account network-rule list',
  summary: 'Lists the network rules of the account.',
  args: [{ name: 'account_name', opts: ['--account-name', '-n'], help: 'Account name.', required: true }, A.rg(false)],
  run(a) {
    const r = findAccount(a.account_name).properties.networkRuleSet;
    return { ipRules: r.ipRules ?? [], virtualNetworkRules: r.virtualNetworkRules ?? [] };
  },
});

register({
  path: 'storage account network-rule remove',
  summary: 'Remove a network rule.',
  args: [{ name: 'account_name', opts: ['--account-name', '-n'], help: 'Account name.', required: true }, A.rg(), { name: 'ip_address', opts: ['--ip-address'], help: 'IP or range.' }],
  run(a) {
    const acct = findAccount(a.account_name);
    acct.properties.networkRuleSet.ipRules = (acct.properties.networkRuleSet.ipRules ?? []).filter((r: any) => r.value !== a.ip_address);
    changed();
    return acct.properties.networkRuleSet;
  },
});

// ---------------------------------------------------------------- autenticación de plano de datos

const authArgs: AzArg[] = [
  { name: 'account_name', opts: ['--account-name'], help: 'Account name. Environment variable: AZURE_STORAGE_ACCOUNT.' },
  { name: 'account_key', opts: ['--account-key'], help: 'Account key. Variable: AZURE_STORAGE_KEY.' },
  { name: 'connection_string', opts: ['--connection-string'], help: 'Connection chain. Variable: AZURE_STORAGE_CONNECTION_STRING.' },
  { name: 'sas_token', opts: ['--sas-token'], help: 'Token SAS. Variable: AZURE_STORAGE_SAS_TOKEN.' },
  { name: 'auth_mode', opts: ['--auth-mode'], help: 'Authentication mode: "key" (check the account key) or "login" (use your ID login identity and require a data role).', choices: ['key', 'login'] },
];

function storageAuth(a: Args, ctx: AzCtx): { account: string; auth: StorageAuth } {
  const env = ctx.sess.env;
  const cs = a.connection_string ?? env.AZURE_STORAGE_CONNECTION_STRING;
  if (cs) {
    const p = parseConnectionString(cs);
    if (!p.account) throw cliError('Connection string is invalid or missing AccountName.');
    return { account: p.account, auth: { mode: 'key', explicitKey: p.key } };
  }
  const account = a.account_name ?? env.AZURE_STORAGE_ACCOUNT;
  if (!account) throw cliError('Missing credentials to access storage service. The following variations are accepted:\n    (1) account name and key (--account-name and --account-key options or\n        set AZURE_STORAGE_ACCOUNT and AZURE_STORAGE_KEY environment variables)\n    (2) account name and SAS token (--sas-token option used with either the --account-name\n        option or AZURE_STORAGE_ACCOUNT environment variable)\n    (3) account name (--account-name option or AZURE_STORAGE_ACCOUNT environment variable;\n        this will make calls to query for a storage account key using login credentials)\n    (4) connection string (--connection-string option or\n        set AZURE_STORAGE_CONNECTION_STRING environment variable); some shells will require\n        quoting to preserve literal character interpretation.', undefined, true);
  const key = a.account_key ?? env.AZURE_STORAGE_KEY;
  if (key) return { account, auth: { mode: 'key', explicitKey: key } };
  const sas = a.sas_token ?? env.AZURE_STORAGE_SAS_TOKEN;
  if (sas) return { account, auth: { mode: 'sas', token: sas } };
  const mode = a.auth_mode ?? env.AZURE_STORAGE_AUTH_MODE;
  if (mode === 'login') return { account, auth: { mode: 'login' } };
  if (!mode) {
    ctx.warn('\nThere are no credentials provided in your command and environment, we will query for account key for your storage account.\nIt is recommended to provide --connection-string, --account-key or --sas-token in your command as credentials.\n\nYou also can add `--auth-mode login` in your command to use Azure Active Directory (Azure AD) for authorization if your login account is assigned required RBAC roles.\nFor more information about RBAC roles in storage, visit https://learn.microsoft.com/azure/storage/common/storage-auth-aad-rbac-cli.\n\nIn addition, setting the corresponding environment variables can avoid inputting credentials in your command. Please use --help to get more information about environment variable usage.');
  }
  return { account, auth: { mode: 'key' } };
}

// ---------------------------------------------------------------- contenedores

register({
  path: 'storage container create',
  summary: 'Creates a container in a storage account.',
  args: [A.name('Nombre del contenedor (3-63 caracteres, minúsculas, números y guiones).'), { name: 'public_access', opts: ['--public-access'], help: 'Level of anonymous access.', choices: ['off', 'blob', 'container'], default: 'off' }, ...authArgs, { name: 'fail_on_exist', opts: ['--fail-on-exist'], help: 'It fails if it already exists.', type: 'bool' }, { name: 'metadata', opts: ['--metadata'], help: 'clave=valor Metadata.', type: 'kv' }],
  examples: [{ title: 'Create a private container using your identity.', cmd: 'az storage container create -n imagenes --account-name stlab123 --auth-mode login' }],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const r = createContainer(account, a.name, a.public_access, auth, ctx.principal);
    if (!r.created && a.fail_on_exist) throw new ArmError('ContainerAlreadyExists', 'The specified container already exists.', 409);
    if (a.metadata) containersOf(findAccount(account))[a.name].metadata = a.metadata;
    return r;
  },
});

register({
  path: 'storage container list',
  summary: 'List the containers in an account.',
  args: [...authArgs, { name: 'prefix', opts: ['--prefix'], help: 'Filter by prefix.' }],
  table: (r: any[]) => r.map((c) => ({ Name: c.name, 'Lease Status': c.properties.lease.status, 'Last Modified': c.properties.lastModified })),
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const acct = findAccount(account);
    checkBlobAccess(acct, auth, 'list', ctx.principal);
    return Object.values(containersOf(acct)).filter((c) => !a.prefix || c.name.startsWith(a.prefix)).map(containerJson);
  },
});

register({
  path: 'storage container show',
  summary: 'Show a container.',
  args: [A.name('Nombre del contenedor.'), ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const acct = findAccount(account);
    checkBlobAccess(acct, auth, 'read', ctx.principal, a.name);
    return containerJson(getContainer(acct, a.name));
  },
});

register({
  path: 'storage container exists',
  summary: 'Check for a container.',
  args: [A.name('Nombre del contenedor.'), ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const acct = findAccount(account);
    checkBlobAccess(acct, auth, 'read', ctx.principal, a.name);
    return { exists: !!containersOf(acct)[a.name] };
  },
});

register({
  path: 'storage container delete',
  summary: 'Removes a container and all your blobs.',
  args: [A.name('Nombre del contenedor.'), ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    return deleteContainer(account, a.name, auth, ctx.principal);
  },
});

register({
  path: 'storage container set-permission',
  summary: 'Change the anonymous access level of a container.',
  args: [A.name('Nombre del contenedor.'), { name: 'public_access', opts: ['--public-access'], help: 'Access level.', choices: ['off', 'blob', 'container'], required: true }, ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const c = setContainerPublicAccess(account, a.name, a.public_access, auth, ctx.principal);
    return { etag: c.etag, lastModified: c.lastModified };
  },
});

register({
  path: 'storage container generate-sas',
  summary: 'It generates a SAS for a container.',
  args: [A.name('Nombre del contenedor.'), { name: 'permissions', opts: ['--permissions'], help: 'Permisos: (r)ead (w)rite (d)elete (l)ist (a)dd (c)reate.', required: true }, { name: 'expiry', opts: ['--expiry'], help: 'Expiration UTC.', required: true }, { name: 'https_only', opts: ['--https-only'], help: 'Just HTTPS.', type: 'bool' }, ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const acct = findAccount(account);
    if (auth.mode === 'key' && !auth.explicitKey) listKeys(acct, ctx.principal);
    getContainer(acct, a.name);
    return generateSas(acct, { permissions: a.permissions, expiry: a.expiry, container: a.name, httpsOnly: a.https_only !== false });
  },
});

// ---------------------------------------------------------------- blobs

const blobTable = (r: any) => (Array.isArray(r) ? r : [r]).map((b: any) => ({ Name: b.name, 'Blob Type': b.properties.blobType, 'Blob Tier': b.properties.blobTier, Length: b.properties.contentLength, 'Content Type': b.properties.contentSettings.contentType, 'Last Modified': b.properties.lastModified, Snapshot: '' }));
const containerArg: AzArg = { name: 'container_name', opts: ['--container-name', '-c'], help: 'Container name.', required: true };

register({
  path: 'storage blob upload',
  summary: 'Upload a file (or text) to a blob.',
  args: [{ name: 'file', opts: ['--file', '-f'], help: 'Local file path.' }, { name: 'data', opts: ['--data'], help: 'Text content (alternative to --file).' }, containerArg, { name: 'name', opts: ['--name', '-n'], help: 'blob name (by default, file name).' }, { name: 'overwrite', opts: ['--overwrite'], help: 'Overwrite if it already exists.', type: 'bool' }, { name: 'content_type', opts: ['--content-type'], help: 'Type MIME.' }, { name: 'tier', opts: ['--tier'], help: 'Access level.', choices: ['Hot', 'Cool', 'Cold', 'Archive'] }, ...authArgs],
  examples: [{ title: 'Upload a file with your identity (requires Storage Blob Data Contributor).', cmd: 'az storage blob upload --account-name stlab123 -c imagenes -n logo.txt -f ./logo.txt --auth-mode login' }],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    let content: string;
    let name = a.name;
    if (a.data !== undefined) {
      content = a.data;
      if (!name) throw cliError('usage error: --name is required when using --data', undefined, true);
    } else {
      if (!a.file) throw cliError('use error: --file | --data', undefined, true);
      try {
        content = ctx.sess.fs.readFile(ctx.sess.resolve(a.file));
      } catch {
        throw cliError(`[Errno 2] No such file or directory: '${a.file}'`);
      }
      name = name ?? String(a.file).split('/').pop();
    }
    return uploadBlob(account, a.container_name, name, content, { auth, principal: ctx.principal, overwrite: a.overwrite, contentType: a.content_type, tier: a.tier });
  },
});

register({
  path: 'storage blob upload-batch',
  summary: 'Upload files from a local directory to a container.',
  args: [{ name: 'destination', opts: ['--destination', '-d'], help: 'Destination container (e.g. $web).', required: true }, { name: 'source', opts: ['--source', '-s'], help: 'Local directory of origin.', required: true }, { name: 'pattern', opts: ['--pattern'], help: 'File pattern, e.g. *.html.' }, { name: 'destination_path', opts: ['--destination-path'], help: 'Destination prefix.' }, { name: 'overwrite', opts: ['--overwrite'], help: 'Sobrescribe.', type: 'bool' }, ...authArgs],
  examples: [{ title: 'Publish a static website.', cmd: "az storage blob upload-batch --account-name stlab123 -s ~/samples/web-estatica -d '$web'" }],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const abs = ctx.sess.resolve(a.source);
    if (!ctx.sess.fs.isDir(abs)) throw cliError(`incorrect usage: source must be an existing directory`);
    const files = ctx.sess.fs.snapshot(abs);
    const re = a.pattern ? globToRegex(a.pattern) : null;
    const out: any[] = [];
    let n = 0;
    for (const [rel, content] of Object.entries(files)) {
      if (re && !re.test(rel) && !re.test(rel.split('/').pop()!)) continue;
      const name = a.destination_path ? `${String(a.destination_path).replace(/\/$/, '')}/${rel}` : rel;
      const r = uploadBlob(account, a.destination, name, content, { auth, principal: ctx.principal, overwrite: a.overwrite ?? true });
      out.push({ Blob: `https://${account}.blob.core.windows.net/${a.destination}/${name}`, Last_Modified: r.lastModified, Type: undefined, eTag: r.etag });
      n++;
    }
    ctx.io.err(`Finished[#############################################################]  100.0000%\n`);
    void n;
    return out;
  },
});

register({
  path: 'storage blob list',
  summary: 'List the blobs in a container.',
  args: [containerArg, { name: 'prefix', opts: ['--prefix'], help: 'Filter by prefix.' }, { name: 'num_results', opts: ['--num-results'], help: 'Maximum number of results.' }, ...authArgs],
  table: blobTable,
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const list = listBlobs(account, a.container_name, auth, ctx.principal, a.prefix);
    return a.num_results && a.num_results !== '*' ? list.slice(0, Number(a.num_results)) : list;
  },
});

register({
  path: 'storage blob show',
  summary: 'Shows the properties of a blob.',
  args: [containerArg, A.name('Nombre del blob.'), ...authArgs],
  table: blobTable,
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const acct = findAccount(account);
    checkBlobAccess(acct, auth, 'read', ctx.principal, a.container_name);
    const b = getContainer(acct, a.container_name).blobs[a.name];
    if (!b) throw new ArmError('BlobNotFound', 'The specified blob does not exist.', 404);
    return blobJson(a.container_name, a.name, b);
  },
});

register({
  path: 'storage blob exists',
  summary: 'Check for a blob.',
  args: [containerArg, A.name('Nombre del blob.'), ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const acct = findAccount(account);
    checkBlobAccess(acct, auth, 'read', ctx.principal, a.container_name);
    return { exists: !!containersOf(acct)[a.container_name]?.blobs[a.name] };
  },
});

register({
  path: 'storage blob download',
  summary: 'Download a blob to a local file.',
  args: [containerArg, A.name('Nombre del blob.'), { name: 'file', opts: ['--file', '-f'], help: 'Fate file.' }, { name: 'overwrite', opts: ['--overwrite'], help: 'Sobrescribe.', type: 'bool' }, ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const b = downloadBlob(account, a.container_name, a.name, auth, ctx.principal);
    const target = ctx.sess.resolve(a.file ?? a.name.split('/').pop()!);
    if (ctx.sess.fs.exists(target) && a.overwrite === false) throw cliError(`The specified path already exists: ${target}`);
    ctx.sess.fs.writeFile(target, b.content);
    return blobJson(a.container_name, a.name, b);
  },
});

register({
  path: 'storage blob download-batch',
  summary: 'Download the blobs from a container to a directory.',
  args: [{ name: 'source', opts: ['--source', '-s'], help: 'Contenedor.', required: true }, { name: 'destination', opts: ['--destination', '-d'], help: 'Local directory.', required: true }, { name: 'pattern', opts: ['--pattern'], help: 'Pattern.' }, ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const acct = findAccount(account);
    checkBlobAccess(acct, auth, 'list', ctx.principal, a.source);
    const c = getContainer(acct, a.source);
    const re = a.pattern ? globToRegex(a.pattern) : null;
    const out: string[] = [];
    for (const name of Object.keys(c.blobs)) {
      if (re && !re.test(name)) continue;
      const b = downloadBlob(account, a.source, name, auth, ctx.principal);
      const target = ctx.sess.resolve(`${a.destination}/${name}`);
      ctx.sess.fs.mkdir(target.split('/').slice(0, -1).join('/'), true);
      ctx.sess.fs.writeFile(target, b.content);
      out.push(name);
    }
    return out;
  },
});

register({
  path: 'storage blob delete',
  summary: 'Remove a blob.',
  args: [containerArg, A.name('Nombre del blob.'), ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    deleteBlob(account, a.container_name, a.name, auth, ctx.principal);
    return undefined;
  },
});

register({
  path: 'storage blob delete-batch',
  summary: 'Removes blobs from a container (optional by pattern).',
  args: [{ name: 'source', opts: ['--source', '-s'], help: 'Contenedor.', required: true }, { name: 'pattern', opts: ['--pattern'], help: 'Pattern.' }, ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const acct = findAccount(account);
    const c = getContainer(acct, a.source);
    const re = a.pattern ? globToRegex(a.pattern) : null;
    for (const name of Object.keys(c.blobs)) if (!re || re.test(name)) deleteBlob(account, a.source, name, auth, ctx.principal);
    return undefined;
  },
});

register({
  path: 'storage blob set-tier',
  summary: 'Change the access level of a blob (Hot, Cool, Cold, Archive).',
  args: [containerArg, A.name('Nombre del blob.'), { name: 'tier', opts: ['--tier'], help: 'Nivel.', required: true, choices: ['Hot', 'Cool', 'Cold', 'Archive'] }, { name: 'type', opts: ['--type', '-t'], help: 'Blob type.', default: 'block' }, ...authArgs],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    setBlobTier(account, a.container_name, a.name, a.tier, auth, ctx.principal);
    return undefined;
  },
});

register({
  path: 'storage blob url',
  summary: 'Generate the URL from a blob.',
  args: [containerArg, A.name('Nombre del blob.'), { name: 'account_name', opts: ['--account-name'], help: 'Count.' }, { name: 'sas_token', opts: ['--sas-token'], help: 'SAS to add.' }, { name: 'protocol', opts: ['--protocol'], help: 'Protocolo.', choices: ['http', 'https'], default: 'https' }],
  run(a, ctx) {
    const acct = a.account_name ?? ctx.sess.env.AZURE_STORAGE_ACCOUNT;
    if (!acct) throw cliError('the following arguments are required: --account-name', undefined, true);
    return `${a.protocol}://${acct}.blob.core.windows.net/${a.container_name}/${a.name}${a.sas_token ? '?' + String(a.sas_token).replace(/^\?/, '') : ''}`;
  },
});

register({
  path: 'storage blob generate-sas',
  summary: 'It generates a SAS for a blob.',
  args: [containerArg, A.name('Nombre del blob.'), { name: 'permissions', opts: ['--permissions'], help: 'Permisos: (r)ead (w)rite (d)elete...', required: true }, { name: 'expiry', opts: ['--expiry'], help: 'Expiration UTC, e.g. 2026-12-31T23:59Z', required: true }, { name: 'full_uri', opts: ['--full-uri'], help: 'Return the complete URL with the SAS.', type: 'bool' }, { name: 'https_only', opts: ['--https-only'], help: 'Just HTTPS.', type: 'bool' }, ...authArgs],
  examples: [{ title: 'URL read valid until end of year.', cmd: 'az storage blob generate-sas --account-name stlab123 -c docs -n informe.pdf --permissions r --expiry 2026-12-31T23:59Z --full-uri -o tsv' }],
  run(a, ctx) {
    const { account, auth } = storageAuth(a, ctx);
    const acct = findAccount(account);
    if (auth.mode === 'login') throw cliError('SAS user delegation: adds --as-user and a data role. In the simulator, use the account key (--auth-mode key).');
    if (auth.mode === 'key' && !auth.explicitKey) listKeys(acct, ctx.principal);
    const c = getContainer(acct, a.container_name);
    if (!c.blobs[a.name]) ctx.warn('The blob does not yet exist; the SAS will be valid when created.');
    const token = generateSas(acct, { permissions: a.permissions, expiry: a.expiry, container: a.container_name, blob: a.name, httpsOnly: a.https_only !== false });
    return a.full_uri ? `https://${account}.blob.core.windows.net/${a.container_name}/${a.name}?${token}` : token;
  },
});

register({
  path: 'storage blob service-properties update',
  summary: 'Updates the properties of the blob service (static web site).',
  args: [{ name: 'account_name', opts: ['--account-name'], help: 'Count.', required: true }, { name: 'static_website', opts: ['--static-website'], help: 'Enables the static website.', type: 'bool' }, { name: 'index_document', opts: ['--index-document'], help: 'Index document.', default: 'index.html' }, { name: 'error_404', opts: ['--404-document'], help: 'Error document 404.' }, { name: 'auth_mode', opts: ['--auth-mode'], help: 'Authentication mode.', choices: ['key', 'login'] }],
  examples: [{ title: 'Enable static website.', cmd: 'az storage blob service-properties update --account-name stlab123 --static-website --index-document index.html --404-document 404.html' }],
  run(a, ctx) {
    const sw = enableStaticWebsite(a.account_name, a.index_document, a.error_404, ctx.principal, a.static_website !== false);
    return { cors: [], deleteRetentionPolicy: { enabled: false }, hourMetrics: { enabled: true }, logging: { delete: false, read: false, write: false }, minuteMetrics: { enabled: false }, staticWebsite: { defaultIndexDocumentPath: null, enabled: sw.enabled, errorDocument404Path: sw.errorDocument404Path, indexDocument: sw.indexDocument } };
  },
});

register({
  path: 'storage blob service-properties show',
  summary: 'Displays the properties of the blob service.',
  args: [{ name: 'account_name', opts: ['--account-name'], help: 'Count.', required: true }, { name: 'auth_mode', opts: ['--auth-mode'], help: 'Modo.', choices: ['key', 'login'] }],
  run(a) {
    const sw = findAccount(a.account_name).data?.staticWebsite ?? {};
    return { staticWebsite: { enabled: !!sw.enabled, indexDocument: sw.indexDocument ?? null, errorDocument404Path: sw.errorDocument404Path ?? null } };
  },
});

// ---------------------------------------------------------------- archivos y colas

register({
  path: 'storage share create',
  summary: 'Creates a file sharing resource (SMB).',
  args: [A.name('Nombre del recurso compartido.'), { name: 'quota', opts: ['--quota', '-q'], help: 'Share in GiB.', type: 'int', default: 5120 }, ...authArgs],
  run(a, ctx) {
    const { account } = storageAuth(a, ctx);
    return createShare(account, a.name, a.quota, ctx.principal);
  },
});

register({
  path: 'storage share list',
  summary: 'Lists shared resources.',
  args: authArgs,
  table: (r: any[]) => r.map((s) => ({ Name: s.name, Quota: s.properties.quota })),
  run(a, ctx) {
    const { account } = storageAuth(a, ctx);
    return Object.values<any>(findAccount(account).data?.shares ?? {}).map((s) => ({ name: s.name, properties: { quota: s.quota, lastModified: s.lastModified } }));
  },
});

register({
  path: 'storage file upload',
  summary: 'Upload a file to a shared resource.',
  args: [{ name: 'share_name', opts: ['--share-name', '-s'], help: 'Shared resource.', required: true }, { name: 'source', opts: ['--source'], help: 'Local file.', required: true }, { name: 'path', opts: ['--path', '-p'], help: 'Route in the shared resource.' }, ...authArgs],
  run(a, ctx) {
    const { account } = storageAuth(a, ctx);
    const acct = findAccount(account);
    const share = acct.data?.shares?.[a.share_name];
    if (!share) throw new ArmError('ShareNotFound', 'The specified share does not exist.', 404);
    const content = ctx.sess.fs.readFile(ctx.sess.resolve(a.source));
    const path = a.path ?? String(a.source).split('/').pop();
    share.files[path] = { content, size: content.length, lastModified: nowIso() };
    changed();
    return { content_md5: null, etag: `"0x${guid().slice(0, 12)}"`, last_modified: nowIso() };
  },
});

register({
  path: 'storage file list',
  summary: 'Lists the files of a shared resource.',
  args: [{ name: 'share_name', opts: ['--share-name', '-s'], help: 'Shared resource.', required: true }, ...authArgs],
  table: (r: any[]) => r.map((f) => ({ Name: f.name, 'Content Length': f.properties.contentLength, Type: f.type })),
  run(a, ctx) {
    const { account } = storageAuth(a, ctx);
    const share = findAccount(account).data?.shares?.[a.share_name];
    if (!share) throw new ArmError('ShareNotFound', 'The specified share does not exist.', 404);
    return Object.entries<any>(share.files).map(([name, f]) => ({ name, properties: { contentLength: f.size }, type: 'file' }));
  },
});

register({
  path: 'storage queue create',
  summary: 'Create a tail.',
  args: [A.name('Nombre de la cola.'), ...authArgs],
  run(a, ctx) {
    const { account } = storageAuth(a, ctx);
    return createQueue(account, a.name, ctx.principal);
  },
});

register({
  path: 'storage queue list',
  summary: 'Get the tails ready.',
  args: authArgs,
  run(a, ctx) {
    const { account } = storageAuth(a, ctx);
    return Object.keys(findAccount(account).data?.queues ?? {}).map((name) => ({ approximateMessageCount: null, metadata: null, name }));
  },
});

register({
  path: 'storage message put',
  summary: 'Add a message to a queue.',
  args: [{ name: 'queue_name', opts: ['--queue-name', '-q'], help: 'Cola.', required: true }, { name: 'content', opts: ['--content'], help: 'Message content.', required: true }, ...authArgs],
  run(a, ctx) {
    const { account } = storageAuth(a, ctx);
    return putQueueMessage(account, a.queue_name, a.content, ctx.principal);
  },
});

register({
  path: 'storage message peek',
  summary: 'Check messages from a queue without removing them.',
  args: [{ name: 'queue_name', opts: ['--queue-name', '-q'], help: 'Cola.', required: true }, { name: 'num_messages', opts: ['--num-messages'], help: 'Number of messages.', type: 'int', default: 1 }, ...authArgs],
  run(a, ctx) {
    const { account } = storageAuth(a, ctx);
    const q = findAccount(account).data?.queues?.[a.queue_name];
    if (!q) throw new ArmError('QueueNotFound', 'The specified queue does not exist.', 404);
    return q.messages.slice(0, a.num_messages);
  },
});

register({
  path: 'storage message get',
  summary: 'Gets (and temporarily hides) messages from a queue.',
  args: [{ name: 'queue_name', opts: ['--queue-name', '-q'], help: 'Cola.', required: true }, ...authArgs],
  run(a, ctx) {
    const { account } = storageAuth(a, ctx);
    const q = findAccount(account).data?.queues?.[a.queue_name];
    if (!q) throw new ArmError('QueueNotFound', 'The specified queue does not exist.', 404);
    const m = q.messages.shift();
    changed();
    return m ? [{ ...m, dequeueCount: (m.dequeueCount ?? 0) + 1 }] : [];
  },
});

export function _storageUnused() {
  return findResource;
}
