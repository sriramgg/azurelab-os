// Niveles 3, 4 y 5: almacenamiento, redes y máquinas virtuales.
import type { Level } from '../types';
import type { Resource } from '../../../engine/types';
import type { CheckCtx } from '../checks';
import { T, rgCheck, lastCurlUrl, vmIp, vmPortOpen } from './helpers';
import { ruleValues } from '../../../engine/providers/network';

const containers = (st: Resource) => (st.data?.containers ?? {}) as Record<string, { publicAccess: string; blobs: Record<string, any> }>;

function nsgRule(nsg: Resource, port: string, pred: (r: any) => boolean = () => true) {
  return (nsg.properties.securityRules ?? []).find((r: any) => r.properties.direction === 'Inbound' && r.properties.access === 'Allow' && ruleValues(r, 'destinationPortRange').some((p) => p === port || p === '*' || (p.includes('-') && Number(p.split('-')[0]) <= Number(port) && Number(p.split('-')[1]) >= Number(port))) && pred(r));
}

function subnetOf(c: CheckCtx, vnet: string, subnet: string) {
  const v = c.one(T.vnet, (r) => r.name.toLowerCase() === vnet.toLowerCase());
  return v ? (v.properties.subnets ?? []).find((s: any) => s.name.toLowerCase() === subnet.toLowerCase()) : undefined;
}

export const LEVEL3: Level = {
  id: 3,
  slug: 'almacenamiento',
  title: 'Storage in Azure',
  subtitle: 'Storage accounts, blobs, static websites and secure access with SAS and Entra ID',
  icon: 'storage',
  skills: ['Storage accounts', 'Redundancy', 'Blobs', 'Static websites', 'SAS', 'Data access roles'],
  lessons: [
    {
      id: 'l3-cuentas',
      title: 'Storage accounts and redundancy',
      minutes: 7,
      body: `One **Storage Account** is the entry point for Azure Storage data services:

| Service | Why | Example: |
| --- | --- | --- |
| **Blobs** | Objects and files of any kind | Images, backups, static webs, Terraform status |
| **Files** | SMB/NFS shared resources | Network unit shared between VMs |
| **Queues** | Messages between components | Queue of pending orders |
| **Tables** | Simple NoSQL key-value store | Catalogs, configurations |

## The name is global

The name is part of the URL (\`https://<name>.blob.core.windows.net\`), so it must be **globally unique**: 3-24 characters, only **lowercase letters and numbers**. A common trick: prefix + initials + number, e.g. \`stweb{{user}}01\`.

## Performance and redundancy

- **Standard** (HDD/SSD, general use) or **Premium** (Low latency SSD).
- **Redundance** (how many copies and where):

| Option | Copias | Protects against |
| --- | --- | --- |
| **LRS** | 3 in a data centre | Disk/Server failure |
| **ZRS** | 3 in different areas | Data centre fall |
| **GRS** | 6 (3 + 3 in the paired region) | Regional disaster |
| **RA-GRS** | GRS with read access to the secondary region | Regional disaster, with reading |

More redundancy = more availability and more cost. For a lab, LRS; for critical data, ZRS/GRS.

\`\`\`bash
az storage account create -n <name> -g rg-nivel3 -l westeurope --sku Standard_LRS --kind StorageV2
\`\`\``,
    },
    {
      id: 'l3-blobs',
      title: 'Containers, blobs and access levels',
      minutes: 6,
      body: `The blobs are saved within **containers** (similar to first-level folders):

\`\`\`
account (stweb01) → container (imagenes) → blob (logo.png)
https://stweb01.blob.core.windows.net/imagenes/logo.png
\`\`\`

## Core operations

\`\`\`bash
az storage container create --account-name <account> -n imagenes --auth-mode login
az storage blob upload --account-name <account> -c imagenes -f logo.png -n logo.png --auth-mode login
az storage blob list --account-name <account> -c imagenes --auth-mode login -o table
az storage blob upload-batch --account-name <account> -d imagenes -s ./folder --auth-mode login
\`\`\`

## Access levels

- **Frequently (Hot)**: data for daily use. Store is more expensive, read cheaper.
- **Sporadic (Cool)** and **Fry (Cold)**: data that are not read much (30/90 minimum days).
- **File**: the cheapest, but you have to "rehydrate" the blob (hours) before reading it.

You can automate the passage between levels with **life cycle guidelines**.

## Static website

A StorageV2 account can serve a static web (HTML, CSS, JS) from a special container called **\`$web\`**, without servers:

\`\`\`bash
az storage blob service-properties update --account-name <account> --static-website --index-document index.html
az storage blob upload-batch --account-name <account> -s ~/samples/web-estatica -d '$web'
\`\`\`

The website is published in \`https://<account>.z6.web.core.windows.net\`.`,
    },
    {
      id: 'l3-seguridad',
      title: 'Security: Keys, SAS and Microsoft Entra ID',
      minutes: 8,
      body: `There are three ways to allow access to account data:

## 1. Access keys (--auth-mode key)

Each account has two keys that give **total control** over all data. They are comfortable but dangerous: whoever has the key can do it all. If they filter, **rotate them** (there are two to change one while you use the other).

## 2. Shared Access Signatures (SAS)

A **token SAS** is added to the URL and gives access **limited**: to what (account, container, blob), what permissions (\`r\` read, \`w\` write, \`l\` list...), until when and from which IP.

\`\`\`bash
FIN=$(date -u -d "+2 hours" +%Y-%m-%dT%H:%MZ)
SAS=$(az storage blob generate-sas --account-name <account> -c privado -n informe.txt --permissions r --expiry $FIN -o tsv)
curl "https://<account>.blob.core.windows.net/privado/informe.txt?$SAS"
\`\`\`

It's the way to share a private file without delivering the key.

## 3. Microsoft Entra ID + RBAC (--auth-mode login) — recommended

You use your identity (or that of an application) and Azure checks your **data roles**:

- **Storage Blob Data Reader**: leer blobs.
- **Storage Blob Data Contributor**: read, write and delete.
- **Storage Blob Data Owner**: in addition, manage POSIX permissions (ACL).

> ⚠️ The **Owner** role lets you manage the account on the control plane. To read blob data with \`--auth-mode login\`, grant a data plane role such as **Storage Blob Data Reader**.

\`\`\`bash
ID=$(az storage account show -n <account> --query id -o tsv)
az role assignment create --assignee {{upn}} --role "Storage Blob Data Contributor" --scope $ID
\`\`\`

When everyone uses Entra ID, you can **disable access with key** (\`--allow-shared-key-access false\`) and greatly reduce risk.`,
    },
  ],
  exercises: [
    {
      id: 'e3-web',
      title: 'Publish a static website',
      summary: 'Storage account + container $web = published web without servers.',
      difficulty: 'Fácil',
      minutes: 12,
      scenario: 'The marketing department needs a campaign page for tomorrow. It is static HTML: you don’t need any VM. In `~/samples/web-estatica` you have the website.',
      steps: [
        { id: 'rg', title: 'Create the rg-nivel3 Resource Group', check: (c) => rgCheck(c, 'rg-nivel3') },
        { id: 'st', title: 'Create a StorageV2 (Standard_LRS) storage account in rg-nivel3', detail: 'Choose a unique name (lowercase letters and numbers), for example `stweb{{user}}01`.', check: (c) => { const st = c.storage('rg-nivel3'); if (!st) return 'There is no storage account in rg-nivel3.'; return st.kind === 'StorageV2' ? true : 'The account must be of type StorageV2.'; } },
        { id: 'static', title: 'Enables static website with index.html as index document', check: (c) => (c.storage('rg-nivel3')?.data?.staticWebsite?.enabled ? true : 'The static website is not enabled.') },
        { id: 'upload', title: 'Upload the ~/samples/web-estatica files to the $web container', detail: '```bash\naz storage blob upload-batch --account-name <account> -s ~/samples/web-estatica -d \'$web\' --auth-mode key\n```', check: (c) => { const st = c.storage('rg-nivel3'); return st && containers(st)['$web']?.blobs?.['index.html'] ? true : 'There is no index.html in the $web container.'; } },
        { id: 'http', title: 'Check that the website responds (navigator or curl)', detail: 'The URL is in the account → **Static website** → *Primary endpoint*. From Cloud Shell: `curl https://<account>.z6.web.core.windows.net`', check: (c) => { const st = c.storage('rg-nivel3'); return st && c.httpOk(st.properties.primaryEndpoints?.web) ? true : 'The website is still not responding with HTTP 200.'; } },
      ],
      solution: `\`\`\`bash
az group create -n rg-nivel3 -l westeurope
ST=stweb$RANDOM
az storage account create -n $ST -g rg-nivel3 -l westeurope --sku Standard_LRS --kind StorageV2
az storage blob service-properties update --account-name $ST --static-website --index-document index.html --auth-mode key
az storage blob upload-batch --account-name $ST -s ~/samples/web-estatica -d '$web' --auth-mode key
curl $(az storage account show -n $ST --query primaryEndpoints.web -o tsv)
\`\`\``,
      wrapUp: 'A static website on Storage costs cents per month and scales alone. For a proprietary domain with HTTPS, Azure Front Door or a CDN is placed in front.',
    },
    {
      id: 'e3-sas',
      title: 'Share a private file with SAS',
      summary: 'Private container, blob without anonymous access and a read-only SAS token.',
      difficulty: 'Media',
      minutes: 12,
      scenario: 'You have to send a report to an external provider. It cannot be public or you can give it the account key: it generates a temporary read-only link.',
      steps: [
        { id: 'container', title: 'Create a private container called private in your rg-nivel3 account', check: (c) => { const st = c.storage('rg-nivel3'); const ct = st && containers(st).privado; return ct ? (ct.publicAccess === 'off' ? true : 'The private container should not allow anonymous access.') : 'There is no "private" container.'; } },
        { id: 'blob', title: 'Upload a informe.txt file to the container', detail: '```bash\necho "Q3 sales: 1.2M" > informe.txt\naz storage blob upload --account-name <account> -c privado -f informe.txt -n informe.txt --auth-mode key\n```', check: (c) => { const st = c.storage('rg-nivel3'); return st && containers(st).privado?.blobs?.['informe.txt'] ? true : 'There\'s no informe.txt in the private container.'; } },
        { id: 'anon', title: 'Check that without token cannot be downloaded (curl to the blob URL)', detail: '```bash\ncurl https://<account>.blob.core.windows.net/privado/informe.txt\n```\nYou must receive a XML error (ResourceNotFound or PublicAccessNotPermitted).', check: (c) => (c.cmds(['shell', 'typed']).some((x) => /^curl\s/.test(x.cmd) && /\/privado\/informe\.txt/.test(x.cmd) && !/sig=/.test(x.cmd)) ? true : 'Make a curl to the URL of the blob without token.') },
        { id: 'sas', title: 'Generates a read-only SAS (r permit) that expires in a few hours', check: (c) => (c.ran(/generate-sas.*--permissions\s+['"]?r['"]?(\s|$)/) ? true : 'Generates the SAS with az storage blob generate-sas ... --permissions r --expiry <date>.') },
        { id: 'use', title: 'Download the blob with curl using the URL with the SAS', check: (c) => { const url = lastCurlUrl(c, /informe\.txt\?.*sig=/); return url && c.httpOk(url) ? true : 'Make curl "https://<account>.blob.core.windows.net/privado/informe.txt?<token>" (in quotation marks).'; } },
      ],
      solution: `\`\`\`bash
ST=$(az storage account list -g rg-nivel3 --query "[0].name" -o tsv)
az storage container create --account-name $ST -n privado --auth-mode key
echo "Q3 sales: 1.2M" > informe.txt
az storage blob upload --account-name $ST -c privado -f informe.txt -n informe.txt --auth-mode key
curl https://$ST.blob.core.windows.net/privado/informe.txt        # falla
FIN=$(date -u -d "+2 hours" +%Y-%m-%dT%H:%MZ)
SAS=$(az storage blob generate-sas --account-name $ST -c privado -n informe.txt --permissions r --expiry $FIN -o tsv)
curl "https://$ST.blob.core.windows.net/privado/informe.txt?$SAS"   # funciona
\`\`\``,
      wrapUp: 'If you regenerate the key with which the SAS was signed, the SAS ceases to function instantly: it is the way to revoke it in an emergency.',
    },
    {
      id: 'e3-entra',
      title: 'Access storage with an identity instead of keys',
      summary: 'Assign a data role, upload a blob with your identity and disable keys.',
      difficulty: 'Media',
      minutes: 10,
      scenario: 'Audit has detected that the account keys are in several scripts. Go to Entra ID identities and disable key access.',
      steps: [
        { id: 'fail', title: 'Try to list the blobs with --auth-mode login (you\'ll see it fails even if you\'re Owner)', check: (c) => c.tried(/storage blob list.*--auth-mode login/) || c.tried(/storage (blob|container) .*--auth-mode login/) },
        { id: 'role', title: 'Assign the role Storage Blob Data Contributor in the storage account', check: (c) => { const st = c.storage('rg-nivel3'); return st && c.hasRole(c.me.objectId, 'Storage Blob Data Contributor', st.name) ? true : 'You don\'t have the Storage Blob Data Contributor role in the account (or inherited from the group).'; } },
        { id: 'login', title: 'Upload a blob using --auth-mode login', check: (c) => (c.ran(/storage blob upload.*--auth-mode login/) ? true : 'Upload a file with az storage blob upload ... --auth-mode login.') },
        { id: 'nokey', title: 'Disables account key access', detail: '```bash\naz storage account update -n <account> -g rg-nivel3 --allow-shared-key-access false\n```', check: (c) => (c.storage('rg-nivel3')?.properties.allowSharedKeyAccess === false ? true : 'Key access is still enabled.') },
      ],
      solution: `\`\`\`bash
ST=$(az storage account list -g rg-nivel3 --query "[0].name" -o tsv)
az storage blob list --account-name $ST -c privado --auth-mode login     # AuthorizationPermissionMismatch
ID=$(az storage account show -n $ST --query id -o tsv)
az role assignment create --assignee $(az ad signed-in-user show --query id -o tsv) --role "Storage Blob Data Contributor" --scope $ID
echo hola > hola.txt
az storage blob upload --account-name $ST -c privado -f hola.txt -n hola.txt --auth-mode login
az storage account update -n $ST -g rg-nivel3 --allow-shared-key-access false
\`\`\``,
      wrapUp: 'Now `--auth-mode key` and SAS signed with key stop working on that account. It is the recommended configuration in production.',
    },
  ],
  quiz: [
    { q: 'What redundancy protects against the fall of a complete data center within the region?', options: ['LRS', 'ZRS', 'None', 'Premium'], answer: 1, explain: 'ZRS replicates in three areas of availability (separate data centers).' },
    { q: 'You\'re a subscription owner. Can you read blobs with --auth-mode login?', options: ['Yes, the Owner role grants all permissions.', 'No, you need a data role like Storage Blob Data Reader', 'Only if the account is Premium', 'Only from the portal'], answer: 1, explain: 'Management roles grant control plane access. Blob access requires data plane permissions.' },
    { q: 'What is the main advantage of a SAS token versus the account key?', options: ['It\'s faster.', 'Limits permissions, scope and expiration', 'Never expires', 'Works without the Internet'], answer: 1, explain: 'A SAS grants only what is necessary and for a limited time.' },
    { q: 'In which container is a static website published?', options: ['public', 'www', '$web', 'static'], answer: 2, explain: 'By enabling the static website, Azure creates the $web container.' },
    { q: 'What storage account name is valid?', options: ['St-Web-01', 'stweb01', 'st_web_01', 'stweb01.prod'], answer: 1, explain: 'Only lowercases and numbers, between 3 and 24 characters.' },
  ],
};

export const LEVEL4: Level = {
  id: 4,
  slug: 'redes',
  title: 'Azure networking',
  subtitle: 'Virtual networks, subnets, network security groups, public IPs and peering',
  icon: 'vnet',
  skills: ['VNet', 'CIDR', 'Subnets', 'NSG', 'Peering', 'Public IP'],
  lessons: [
    {
      id: 'l4-vnet',
      title: 'Virtual networks, subnets and CIDR',
      minutes: 8,
      body: `A **virtual network (VNet)** is your private network in Azure. Connected resources (VMs, AKS, private endpoints...) communicate with each other with private IPs.

## CIDR notation

A range is written as \`address/prefix\`. The prefix indicates how many bits are fixed:

| CIDR | Direcciones | Typical use |
| --- | --- | --- |
| \`10.0.0.0/16\` | 65 536 | Space of a VNet |
| \`10.0.1.0/24\` | 256 | A subnet |
| \`10.0.1.0/27\` | 32 | Small Subnet |

Always use private ranges (RFC 1918): \`10.0.0.0/8\`, \`172.16.0.0/12\`, \`192.168.0.0/16\`.

## Subnets

You divide the VNet into **subnets** to separate layers (web, application, data) and apply different rules to them. Subnets must be **inside** the VNet space and **do not overlap**.

> Azure reserve **5 addresses** for each subnet (the first and the last and three for internal services): in a /24 you have 251 IPs usable.

\`\`\`bash
az network vnet create -g rg-nivel4 -n vnet-app --address-prefixes 10.10.0.0/16 \\
  --subnet-name web --subnet-prefixes 10.10.1.0/24
az network vnet subnet create -g rg-nivel4 --vnet-name vnet-app -n datos --address-prefixes 10.10.2.0/24
\`\`\`

## Plan address space first

Changing the address after is expensive. Avoid overlaps with your local network and other VNets you want to connect (peering or VPN): **two networks with overlapping ranges cannot be paired**.`,
    },
    {
      id: 'l4-nsg',
      title: 'Network security groups (NSG)',
      minutes: 8,
      body: `A **NSG** is a layer 4 firewall with rules that **allow or deny** traffic by origin, destination, port and protocol. It is associated with a **subred** and/or a **network interface (NIC)**.

## How rules are evaluated

- Each rule has a **priority** (100-4096). They are evaluated from **minor to higher** number and applied **the first matching**.
- There are **default rules** (65000+) that cannot be deleted:
  - \`AllowVnetInBound\`: traffic within the VNet allowed.
  - \`AllowAzureLoadBalancerInBound\`.
  - \`DenyAllInBound\`: ** everything else from the Internet is denied**.
- If there is NSG in the subnet ** and** in the NIC, incoming traffic must be allowed in ** both**.

\`\`\`bash
az network nsg create -g rg-nivel4 -n nsg-web
az network nsg rule create -g rg-nivel4 --nsg-name nsg-web -n allow-http \\
  --priority 100 --direction Inbound --access Allow --protocol Tcp \\
  --source-address-prefixes Internet --destination-port-ranges 80 443
az network vnet subnet update -g rg-nivel4 --vnet-name vnet-app -n web --nsg nsg-web
\`\`\`

## Best practices

- **Minimum privilege**: opens only the necessary ports and, if you can, only from specific sources (your IP, another subnet).
- Never open SSH (22) or RDP (3389) to \`*\` in production: use Azure Bastion, VPN or at least restrict the origin.
- Use **Service tags** (\`Internet\`, \`VirtualNetwork\`, \`AzureLoadBalancer\`...) instead of IPs lists.

## Diagnosis

\`\`\`bash
az network nic list-effective-nsg -g <rg> -n <nic>     # reglas efectivas de una NIC
az network watcher test-ip-flow ...                     # would this packet be allowed?
\`\`\``,
    },
    {
      id: 'l4-conectividad',
      title: 'Public IP addresses, DNS and VNet peering',
      minutes: 6,
      body: `## IP public

A resource is only accessible from the Internet if it has a public **IP** (or is behind a load balancer/gateway that has it). Standard public IP are static and secure by default (requires NSG to allow traffic).

\`\`\`bash
az network public-ip create -g rg-nivel4 -n pip-web --sku Standard --dns-name web{{user}}
\`\`\`

With \`--dns-name\` you get a name: \`web{{user}}.westeurope.cloudapp.azure.com\`.

## Peering

The **VNet peering** connects two virtual networks through Microsoft's backbone network, with low latency and without going through the Internet. It is the basis of architecture **hub-spoke**: a central network (hub) with shared services (firewall, VPN, DNS) and application networks (spokes) paired with it.

Rules:

- It must be created **in both directions** (A→B and B→A); until then the state is *Initiated* and there is no traffic.
- Address spaces ** cannot overlap**.
- **It is not transitive**: if A↔Hub and Hub∫B, A does not talk to B (except for a firewall/NVA that marries).

\`\`\`bash
az network vnet peering create -g rg-nivel4 -n app-a-hub --vnet-name vnet-app \\
  --remote-vnet vnet-hub --allow-vnet-access
az network vnet peering create -g rg-nivel4 -n hub-a-app --vnet-name vnet-hub \\
  --remote-vnet vnet-app --allow-vnet-access
\`\`\``,
    },
  ],
  exercises: [
    {
      id: 'e4-vnet',
      title: 'Design a two-tier network',
      summary: 'A VNet with separate subnets for the web and data layers.',
      difficulty: 'Fácil',
      minutes: 10,
      scenario: 'You will prepare the network of an application with a web layer (exposed) and a data layer (private).',
      steps: [
        { id: 'rg', title: 'Create the rg-nivel4 Resource Group', check: (c) => rgCheck(c, 'rg-nivel4') },
        { id: 'vnet', title: 'Create the vnet-app virtual network with the 10.10.0.0/16 space', check: (c) => { const v = c.one(T.vnet, (r) => r.name === 'vnet-app' && c.inRg('rg-nivel4')(r)); if (!v) return 'There is no vnet-app in rg-nivel4.'; return (v.properties.addressSpace?.addressPrefixes ?? []).includes('10.10.0.0/16') ? true : 'Address space must be 10.10.0.0/16.'; } },
        { id: 'web', title: 'Create the web subnet with 10.10.1.0/24', check: (c) => (subnetOf(c, 'vnet-app', 'web')?.properties.addressPrefix === '10.10.1.0/24' ? true : 'The web subnet (10.10.1.0/24) is missing.') },
        { id: 'datos', title: 'Create the data subnet named datos with 10.10.2.0/24', check: (c) => (subnetOf(c, 'vnet-app', 'datos')?.properties.addressPrefix === '10.10.2.0/24' ? true : 'Data subnet missing (10.10.2.0/24).') },
      ],
      solution: `\`\`\`bash
az group create -n rg-nivel4 -l westeurope
az network vnet create -g rg-nivel4 -n vnet-app --address-prefixes 10.10.0.0/16 --subnet-name web --subnet-prefixes 10.10.1.0/24
az network vnet subnet create -g rg-nivel4 --vnet-name vnet-app -n datos --address-prefixes 10.10.2.0/24
\`\`\``,
    },
    {
      id: 'e4-nsg',
      title: 'Protect subnets with NSGs',
      summary: 'Entry rules with minimum privilege for each layer.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'The web subnet must accept HTTP/HTTPS from the Internet. The data subnet must only accept SQL (1433) from the web subnet.',
      steps: [
        { id: 'nsgweb', title: 'Create nsg-web with a rule that allows 80 and 443 from the Internet', check: (c) => { const n = c.one(T.nsg, (r) => r.name === 'nsg-web'); if (!n) return 'There is no nsg-web.'; return nsgRule(n, '80') && nsgRule(n, '443') ? true : 'nsg-web must allow ports 80 and 443 of entry.'; } },
        { id: 'assocweb', title: 'Associates nsg-web to the web subnet', check: (c) => (String(subnetOf(c, 'vnet-app', 'web')?.properties.networkSecurityGroup?.id ?? '').toLowerCase().endsWith('/nsg-web') ? true : 'The web subnet has no nsg-web associated.') },
        { id: 'nsgdatos', title: 'Create nsg-datos with a rule that allows 1433 only from 10.10.1.0/24', check: (c) => { const n = c.one(T.nsg, (r) => r.name === 'nsg-datos'); if (!n) return 'There is no nsg-datos.'; const r = nsgRule(n, '1433'); if (!r) return 'nsg-datos must allow port 1433.'; return ruleValues(r, 'sourceAddressPrefix').every((x) => x === '10.10.1.0/24') ? true : 'The origin of rule 1433 should be only 10.10.1.0/24 (the web subnet).'; } },
        { id: 'assocdatos', title: 'nsg-datos associates to the data subnet', check: (c) => (String(subnetOf(c, 'vnet-app', 'datos')?.properties.networkSecurityGroup?.id ?? '').toLowerCase().endsWith('/nsg-datos') ? true : 'The subnet data has no nsg-datos associated.') },
      ],
      solution: `\`\`\`bash
az network nsg create -g rg-nivel4 -n nsg-web
az network nsg rule create -g rg-nivel4 --nsg-name nsg-web -n allow-web --priority 100 --access Allow --protocol Tcp --source-address-prefixes Internet --destination-port-ranges 80 443
az network vnet subnet update -g rg-nivel4 --vnet-name vnet-app -n web --nsg nsg-web
az network nsg create -g rg-nivel4 -n nsg-datos
az network nsg rule create -g rg-nivel4 --nsg-name nsg-datos -n allow-sql-from-web --priority 100 --access Allow --protocol Tcp --source-address-prefixes 10.10.1.0/24 --destination-port-ranges 1433
az network vnet subnet update -g rg-nivel4 --vnet-name vnet-app -n datos --nsg nsg-datos
\`\`\``,
      wrapUp: 'Note that you don\'t need a "denial everything" rule: the default DenyAllInBound rule already blocks what you haven\'t allowed.',
    },
    {
      id: 'e4-peering',
      title: 'Connect two networks (hub-spoke)',
      summary: 'Create a hub network and pair both networks in both directions.',
      difficulty: 'Media',
      minutes: 10,
      scenario: 'Security is going to deploy a central firewall on a hub network. Your application network must be able to communicate with it.',
      steps: [
        { id: 'hub', title: 'Create vnet-hub with the 10.0.0.0/16 space in rg-nivel4', check: (c) => { const v = c.one(T.vnet, (r) => r.name === 'vnet-hub'); return v ? ((v.properties.addressSpace?.addressPrefixes ?? []).includes('10.0.0.0/16') ? true : 'vnet-hub must use 10.0.0.0/16.') : 'There is no vnet-hub.'; } },
        { id: 'p1', title: 'Create vnet-app pairing to vnet-hub', check: (c) => (c.one(T.vnet, (r) => r.name === 'vnet-app')?.properties.virtualNetworkPeerings ?? []).some((p: any) => String(p.properties.remoteVirtualNetwork?.id).toLowerCase().endsWith('/vnet-hub')) || 'vnet-app does not have a pairing to vnet-hub.' },
        { id: 'p2', title: 'Creates reverse pairing and checks the status is Connected', check: (c) => (c.one(T.vnet, (r) => r.name === 'vnet-app')?.properties.virtualNetworkPeerings ?? []).some((p: any) => p.properties.peeringState === 'Connected') || 'The pairing is still not Connected (missing the meaning vnet-hub → vnet-app?).' },
      ],
      solution: `\`\`\`bash
az network vnet create -g rg-nivel4 -n vnet-hub --address-prefixes 10.0.0.0/16 --subnet-name compartida --subnet-prefixes 10.0.1.0/24
az network vnet peering create -g rg-nivel4 -n app-a-hub --vnet-name vnet-app --remote-vnet vnet-hub --allow-vnet-access
az network vnet peering create -g rg-nivel4 -n hub-a-app --vnet-name vnet-hub --remote-vnet vnet-app --allow-vnet-access
az network vnet peering list -g rg-nivel4 --vnet-name vnet-app -o table
\`\`\``,
    },
  ],
  quiz: [
    { q: 'How many usable addresses does a subnet /24 have in Azure?', options: ['256', '254', '251', '128'], answer: 2, explain: 'Azure reserves 5 addresses for each subnet: 256 - 5 = 251.' },
    { q: 'One NSG rule with priority 100 allows port 22 and another with priority 200 denies it. What happens?', options: ['He refuses.', 'Allowed', 'Configuration Error', 'Depends on the protocol'], answer: 1, explain: 'The first rule that matches in order of priority (minor number first) applies.' },
    { q: 'What does the default DenyAllInBound rule do?', options: ['It also blocks the internal VNet traffic', 'Denies incoming traffic not allowed by previous rules', 'Can be deleted', 'It only affects UDP'], answer: 1, explain: 'It is the last rule (65500): it blocks what has not been allowed before. AllowVnetInBound (65000) allows internal traffic.' },
    { q: 'Hub∫A and Hub∫B are paired. A can you talk to B directly?', options: ['Yeah, peering is transitive.', 'No, peering is not transitive.', 'Only if they\'re in the same region', 'Only by IPv6'], answer: 1, explain: 'Pairing is not transitive; you need an A↔B peering or a firewall/NVA on the hub that is tying.' },
    { q: 'Can two VNets be paired with 10.0.0.0/16 each?', options: ['Yes', 'No, spaces cannot overlap', 'Only in different regions', 'Yes, with automatic NAT'], answer: 1, explain: 'Peering requires address spaces without overlap.' },
  ],
};

export const LEVEL5: Level = {
  id: 5,
  slug: 'maquinas-virtuales',
  title: 'Virtual machines',
  subtitle: 'Deploy, connect, configure and control the cost of Linux servers in Azure',
  icon: 'vm',
  skills: ['VM', 'SSH', 'nginx', 'NSG', 'Deallocate', 'run-command', 'cloud-init'],
  lessons: [
    {
      id: 'l5-anatomia',
      title: 'Anatomy of a virtual machine',
      minutes: 7,
      body: `An Azure VM is not a single resource, but several working together:

\`\`\`
VM (size, CPU and RAM)
├── OS disk and data disks     → Microsoft.Compute/disks
└── Network interface (NIC)                → Private IP in a subnet
    ├── Public IP (optional)
    └── NSG (optional, on the NIC or subnet)
\`\`\`

When you just run \`az vm create\`, the CLI creates **all** for you: VNet, subnet, NSG (with SSH open), IP public, NIC and disk.

\`\`\`bash
az vm create -g rg-nivel5 -n vm-web --image Ubuntu2404 --size Standard_B1s \\
  --admin-username azureuser --generate-ssh-keys
\`\`\`

## Size

The size defines vCPU, memory, maximum disks and price.

- **B (expandable)**: cheap, accumulate credits from CPU. Perfect for small tests and websites.
- **D (uso general)**, **E (memoria)**, **F (CPU)**, **N (GPU)**.

You can resize later (\`az vm resize\`), with a restart.

## Images

Ubuntu, Debian, RHEL, Windows Server... With short aliases on the CLI (\`Ubuntu2404\`, \`Debian12\`, \`Win2022Datacenter\`) or the complete URN \`Publisher:Offer:Sku:Version\`.

## Availability

A single VM has a limited SLA. For high availability: multiple VMs in ** availabilities zones** behind a **load balancer**, or a **scale set (VMSS)**.`,
    },
    {
      id: 'l5-acceso',
      title: 'Secure access: SSH, keys and ports',
      minutes: 7,
      body: `## SSH keys instead of passwords

With \`--generate-ssh-keys\` the CLI creates (if it does not exist) the pair \`~/.ssh/id_rsa\` / \`~/.ssh/id_rsa.pub\` in your Cloud Shell and copies the public one in the VM. Connecting is as easy as:

\`\`\`bash
IP=$(az vm show -d -g rg-nivel5 -n vm-web --query publicIps -o tsv)
ssh azureuser@$IP
\`\`\`

The private key never leaves your Cloud Shell. It's much safer than a password.

## Open ports

By default only 22 is allowed (if requested). To serve a website you need to open 80:

\`\`\`bash
az vm open-port -g rg-nivel5 -n vm-web --port 80 --priority 1010
\`\`\`

This adds a rule to the NSG of the VM. Remember: if the subnet also has NSG, it must also allow it.

## Administer without SSH: run-command

The Azure **agent within the VM can run scripts as root without opening any ports:

\`\`\`bash
az vm run-command invoke -g rg-nivel5 -n vm-web --command-id RunShellScript \\
  --scripts "apt-get update && apt-get install -y nginx"
\`\`\`

## cloud-init: Set up on first boot

With \`--custom-data\` you pass a script (or a cloud-init file) that is executed when creating the VM. It is the "unchangeable" way to configure servers: the VM is already created.

\`\`\`bash
az vm create ... --custom-data cloud-init.sh
\`\`\``,
    },
    {
      id: 'l5-coste',
      title: 'VM costs when stopping and deallocating',
      minutes: 5,
      body: `VM billing depends on the **power state**:

| Status | Compute charges? | Disk charges? | How to get there |
| --- | --- | --- | --- |
| **Running** | Yes | Yes | \`az vm start\` |
| **Stopped (allocated)** | **Yes** | Yes | \`az vm stop\` or \`shutdown\` inside the VM |
| **Stopped (deallocated)** | **No** | Yes | \`az vm deallocate\` or **Stop** in the portal |

> ⚠️ Shutting down the operating system or running \`az vm stop\` leaves the VM **stopped but allocated**. You still pay for reserved compute capacity until you **deallocate** the VM.

When desabling, the dynamic public IP can change (use a static IP if you need to keep it).

## Other cost levers

- **Timed off** (ideal for development environments).
- **Size**: Advisor warns you of underutilized VMs.
- **Reservations** and **saving plan** for stable charges (up to ~70 % off).
- **VMs point access (Spot)** for loads that tolerate interruptions.

In this simulator 1 real minute = 1 time billed: look **Cost Management** after leaving a VM on for a while.`,
    },
  ],
  exercises: [
    {
      id: 'e5-web',
      title: 'Linux web server in Azure',
      summary: 'VM Ubuntu with nginx accessible from the Internet.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'You need a classic web server (IaaS) for an inherited application. Unleash a Linux VM with nginx and post it to port 80.',
      steps: [
        { id: 'rg', title: 'Create the rg-nivel5 Resource Group', check: (c) => rgCheck(c, 'rg-nivel5') },
        { id: 'vm', title: 'Create the VM vm-web (Ubuntu, Standard_B1s, authentication with SSH key)', check: (c) => { const vm = c.vm('rg-nivel5', 'vm-web'); if (!vm) return 'There is no vm-web in rg-nivel5.'; if (vm.data?.osType !== 'Linux') return 'vm-web must be Linux.'; return c.powerState(vm) === 'running' ? true : `vm-web is ${c.powerState(vm)}.`; } },
        { id: 'nginx', title: 'Install nginx in the VM (run-command or SSH + sudo apt)', check: (c) => (c.vm('rg-nivel5', 'vm-web')?.data?.services?.nginx === 'active' ? true : 'nginx is not installed and running in vm-web.') },
        { id: 'port', title: 'Opens port 80 in the NSG of the VM', check: (c) => { const vm = c.vm('rg-nivel5', 'vm-web'); return vm && vmPortOpen(c, vm, 80) ? true : 'Port 80 is not allowed from the Internet.'; } },
        { id: 'http', title: 'Check with curl (or browser) that http://<public-IP> responds', check: (c) => { const vm = c.vm('rg-nivel5', 'vm-web'); const ip = vm && vmIp(c, vm); return ip && c.httpOk(`http://${ip}`) ? true : 'The IP public vm-web is not yet responsible for HTTP.'; } },
      ],
      solution: `\`\`\`bash
az group create -n rg-nivel5 -l westeurope
az vm create -g rg-nivel5 -n vm-web --image Ubuntu2404 --size Standard_B1s --admin-username azureuser --generate-ssh-keys
az vm run-command invoke -g rg-nivel5 -n vm-web --command-id RunShellScript --scripts "apt-get update && apt-get install -y nginx"
az vm open-port -g rg-nivel5 -n vm-web --port 80 --priority 1010
curl http://$(az vm show -d -g rg-nivel5 -n vm-web --query publicIps -o tsv)
\`\`\``,
    },
    {
      id: 'e5-ssh',
      title: 'Connect over SSH and customise the website',
      summary: 'Connect to the VM, edit the nginx page using sudo and verify the result.',
      difficulty: 'Media',
      minutes: 10,
      scenario: 'The client wants to see its own home page instead of the nginx page. Enter the server and change it.',
      steps: [
        { id: 'ssh', title: 'Connect by SSH to vm-web from Cloud Shell', detail: '```bash\nssh azureuser@$(az vm show -d -g rg-nivel5 -n vm-web --query publicIps -o tsv)\n```', check: (c) => c.ran(/^ssh\b.*@/, { source: ['shell', 'typed'] }) || c.tried(/^ssh\b/) || 'Usa ssh azureuser@<IP>.' },
        { id: 'edit', title: 'Inside the VM, type your own /var/www/html/index.html (containing "Azure Lab")', detail: 'You need root permissions:\n\n```bash\necho "<h1>Hello from Azure Lab</h1>" | sudo tee /var/www/html/index.html\n```', check: (c) => { const vm = c.vm('rg-nivel5', 'vm-web'); const ip = vm && vmIp(c, vm); return ip && c.httpOk(`http://${ip}`, /Azure Lab/i) ? true : 'The VM page does not yet contain "Azure Lab".'; } },
        { id: 'exit', title: 'Exit SSH session with exit', check: (c) => c.cmds(['typed']).some((x) => /^\s*(exit|logout)\s*$/.test(x.cmd)) || 'Write exit to return to Cloud Shell.' },
      ],
      solution: `\`\`\`bash
ssh azureuser@$(az vm show -d -g rg-nivel5 -n vm-web --query publicIps -o tsv)
echo "<h1>Hello from Azure Lab</h1>" | sudo tee /var/www/html/index.html
exit
curl http://$(az vm show -d -g rg-nivel5 -n vm-web --query publicIps -o tsv)
\`\`\``,
      wrapUp: 'Switching servers by hand to SSH does not scale or leave a trace. At later levels you will do so with cloud-init, container images and infrastructure as code.',
    },
    {
      id: 'e5-coste',
      title: 'Compare stopping and deallocating a VM',
      summary: 'Check the difference between stop and spot.',
      difficulty: 'Fácil',
      minutes: 6,
      scenario: 'It\'s Friday afternoon and the VM test won\'t be used until Monday. Turn it off so you don\'t pay for the process.',
      steps: [
        { id: 'stop', title: 'Stop vm-web with az vm stop and observe its state (stopped)', check: (c) => c.ran(/az vm stop/) || 'Run az vm stop -g rg-nivel5 -n vm-web.' },
        { id: 'status', title: 'Check power status with az vm get-instance-view or az vm show -d', check: (c) => c.ran(/az vm (get-instance-view|show.*-d|list.*-d|show.*--show-details)/) || 'Check the status with az vm show -d ... --query powerState.' },
        { id: 'dealloc', title: 'Deallocate the VM and check its power state', check: (c) => { const vm = c.vm('rg-nivel5', 'vm-web'); return vm && c.powerState(vm) === 'deallocated' ? true : 'vm-web is still allocated.'; } },
      ],
      solution: `\`\`\`bash
az vm stop -g rg-nivel5 -n vm-web
az vm show -d -g rg-nivel5 -n vm-web --query powerState -o tsv   # VM stopped (compute charges continue)
az vm deallocate -g rg-nivel5 -n vm-web
az vm show -d -g rg-nivel5 -n vm-web --query powerState -o tsv   # VM deallocated
\`\`\``,
      wrapUp: 'Watch Cost Management or Advisor: Stopped VMs that are still allocated appear as a saving recommendation. When you finish the level, you can delete everything with `az group delete -n rg-nivel5 --yes --no-wait`.',
    },
  ],
  quiz: [
    { q: 'In what state do you stop paying for compute (CPU/RAM) of a VM?', options: ['Stopped', 'Deallocated', 'Restarting', 'Running with 0 % CPU'], answer: 1, explain: 'Only when deallocated will the hardware be released and the process stopped being billed.' },
    { q: 'What does `az vm create` create if you don\'t indicate network?', options: ['Nothing, miss.', 'Only the VM', 'VNet, subnet, NSG, IP public, NIC and disk', 'A load balancer'], answer: 2, explain: 'The CLI automatically creates all the necessary network resources.' },
    { q: 'What does `az vm run-command invoke` allow?', options: ['Run scripts on the VM without SSH through the agent', 'Open a Remote Desktop', 'Resize', 'Copy files by FTP'], answer: 0, explain: 'run-command uses the Azure agent to run scripts as root without opening ports.' },
    { q: 'You have NSG on the subnet that allows 80 and NSG on the NIC without that rule. Does HTTP traffic arrive?', options: ['Yes', 'No, it must be allowed in both', 'HTTPS only', 'Depends on the size of the VM'], answer: 1, explain: 'Incoming traffic is first evaluated in the NSG of subnet and then in that of the NIC: both must allow it.' },
    { q: 'What is --custom-data (cloud-init) for?', options: ['To label the VM', 'To run configuration on first boot', 'To Encrypt Disk', 'To choose the region'], answer: 1, explain: 'cloud-init automatically configures the VM when creating it.' },
  ],
};
