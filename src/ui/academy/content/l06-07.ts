// Niveles 6 y 7: identidad y seguridad; App Service y bases de datos.
import type { Level } from '../types';
import type { CheckCtx } from '../checks';
import { T, rgCheck, kvRefResolved, siteUrl, findTable } from './helpers';
import { envFor, deployContent } from '../../../engine/services/web';
import { TEMPLATES } from '../../../engine/services/devops';
import { getState, portalPrincipal } from '../../../engine/store';
import { APP_SERVICE_SKUS } from '../../../engine/catalog';
import { ciEq, ipToInt } from '../../../engine/util';
import { recordSets, rsKey } from '../../../engine/providers/dns';
import { sbData } from '../../../engine/providers/servicebus';

const laura = (c: CheckCtx) => c.s.users.find((u) => u.userPrincipalName.toLowerCase().startsWith('laura@'));
const grpOps = (c: CheckCtx) => c.s.groups.find((g) => g.displayName.toLowerCase() === 'grp-operaciones');
const kv6 = (c: CheckCtx) => c.one(T.kv, c.inRg('rg-nivel6'));
const zone7 = (c: CheckCtx) => c.one(T.dns, (r) => c.inRg('rg-nivel7')(r) && r.name === 'tienda-lab.com');
const sb7 = (c: CheckCtx) => c.one(T.sb, c.inRg('rg-nivel7'));
const urgentes7 = (c: CheckCtx) => {
  const ns = sb7(c);
  return ns ? sbData(ns).topics.pedidos?.subscriptions.urgentes : undefined;
};

export const LEVEL6: Level = {
  id: 6,
  slug: 'identidad',
  title: 'Identity and security',
  subtitle: 'Microsoft Entra ID, access control (RBAC), managed identities and Key Vault',
  icon: 'keyvault',
  skills: ['Entra ID', 'Users and groups', 'RBAC', 'Least privilege', 'Key Vault', 'Managed identity'],
  lessons: [
    {
      id: 'l6-entra',
      title: 'Microsoft Entra ID: identities',
      minutes: 6,
      body: `**Microsoft Entra ID** is Azure's identity service. Answer the question **"Who are you?"** (authentication). It contains:

- **Users**: people, with their UPN (\`laura@{{domain}}\`) and password / MFA.
- **Groups**: user sets (and other identities). Permissions are allocated to groups, not to loose persons.
- **App registrations** and **Service entities** (*main service*): Software identities (scripts, pipelines, applications) authenticated with a secret, certificate or federation (OIDC).
- **Administrated identities**: service entities that Azure creates and rotates for you for a resource (VM, web app, AKS...). No secrets to keep.

\`\`\`bash
az ad user create --display-name "Laura Ops" --user-principal-name laura@{{domain}} --password "L4b-P@ssw0rd!"
az ad group create --display-name grp-operaciones --mail-nickname grp-operaciones
az ad group member add -g grp-operaciones --member-id $(az ad user show --id laura@{{domain}} --query id -o tsv)
az ad sp create-for-rbac --name sp-despliegue --role Contributor --scopes /subscriptions/{{sub}}/resourceGroups/rg-nivel6
\`\`\`

> The last command returns \`appId\`, \`password\` and \`tenant\`: they are credentials. Treat them as a secret (in a pipeline they go on a service connection or in Key Vault, never in the code).`,
    },
    {
      id: 'l6-rbac',
      title: 'Role-based access control (RBAC)',
      minutes: 8,
      body: `RBAC responds to **"What can you do?"** (authorization). A **paper assignment** joins three pieces:

\`\`\`
WHO (security principal)  +  WHAT (role definition)  +  WHERE (scope)
grp-operaciones                   Reader                        /subscriptions/.../resourceGroups/rg-nivel6
\`\`\`

## Common built-in roles

| Role | Puede |
| --- | --- |
| **Owner** (Owner) | Everything, including giving permissions to others |
| **Contributor** (Collaborator) | Create and manage resources, ** but not** give permissions |
| **Reader** (Lector) | See, without changing anything |
| **User Access Administrator** | Manage access (assignments) |
| Specific roles | *Virtual Machine Contributor*, *Storage Blob Data Reader*, *Key Vault Secrets User*, *AcrPull*... |

## Inheritance

A role assigned in the **subscription** is inherited in all its groups and resources; one in the **resource group**, in all its resources. It always assigns in the lowest possible scope**.

## Control plane versus data plane

Roles such as Owner or Contributor manage **resources** (create a storage account, key vault...). Read **data** (blobs, secrets) requires data roles (*Storage Blob Data ...*, *Key Vault Secrets ...*). That's why an Owner can't read a secret if it isn't assigned a data role.

\`\`\`bash
RG_ID=$(az group show -n rg-nivel6 --query id -o tsv)
az role assignment create --assignee $(az ad group show -g grp-operaciones --query id -o tsv) --role Reader --scope $RG_ID
az role assignment list -g rg-nivel6 -o table
\`\`\`

## Principle of minimum privilege

Gives only the necessary permissions, in the required scope, for as long as necessary. A pipeline that only deploys a web app does not need to be Contributor of the entire subscription.`,
    },
    {
      id: 'l6-kv',
      title: 'Key Vault and managed identities',
      minutes: 8,
      body: `**Azure Key Vault** keeps **secrets** (passwords, connection chains, tokens), **encryption keys** and **certificates**, with audit of each access.

## Permission models

- **Azure RBAC (recommended)**: roles *Key Vault Secrets Officer* (read and write secrets) and *Key Vault Secrets User* (read only), assigned in IAM.
- **Access policies** (inherited): defined permits within the vault.

\`\`\`bash
az keyvault create -g rg-nivel6 -n kv-{{user}}-01 --enable-rbac-authorization true
az role assignment create --assignee {{upn}} --role "Key Vault Secrets Officer" \\
  --scope $(az keyvault show -n kv-{{user}}-01 --query id -o tsv)
az keyvault secret set --vault-name kv-{{user}}-01 -n DbPassword --value "S3cr3t0-L4b"
az keyvault secret show --vault-name kv-{{user}}-01 -n DbPassword --query value -o tsv
\`\`\`

## Soft delete

A removed secret or vault is preserved (90 days by default) and can **recover**. With the **purge protection**, no one can permanently delete it before time.

## Managed identity and Key Vault references

How does an application read a secret without having another password to access the store? With a **managed identity**:

1. Activate the web app identity: \`az webapp identity assign\`.
2. Give that identity the role **Key Vault Secrets User** in the vault.
3. In the app settings, use a **reference**:

\`\`\`
DB_PASSWORD = @Microsoft.KeyVault(SecretUri=https://kv-{{user}}-01.vault.azure.net/secrets/DbPassword/)
\`\`\`

App Service resolves the reference with its identity and your code receives the value in \`process.env.DB_PASSWORD\`. **Zero secretes in the code or settings.**`,
    },
  ],
  exercises: [
    {
      id: 'e6-rbac',
      title: 'Least privilege for the operations team',
      summary: 'User, group and role assignments in the scope of a resource group.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'Laura enters the operations team. She must be able to see the resources of `rg-nivel6` and manage her virtual machines, but nothing else (or other subscriptions or permissions).',
      steps: [
        { id: 'rg', title: 'Creates the rg-nivel6 Resource Group', check: (c) => rgCheck(c, 'rg-nivel6') },
        { id: 'user', title: 'Create the user laura@{{domain}} in Microsoft Entra ID', check: (c) => (laura(c) ? true : 'There is no user laura@...') },
        { id: 'group', title: 'Create the grp-operaciones group and add Laura', check: (c) => { const g = grpOps(c); if (!g) return 'There is no grp-operaciones group.'; const u = laura(c); return u && g.members.includes(u.id) ? true : 'Laura is not a member of grp-operaciones.'; } },
        { id: 'reader', title: 'Assign the group to the role Reader in rg-nivel6', check: (c) => { const g = grpOps(c); return g && c.hasRole(g.id, 'Reader', '/resourcegroups/rg-nivel6') ? true : 'grp-operaciones does not have Reader in rg-nivel6.'; } },
        { id: 'vmc', title: 'Assigns the group the role Virtual Machine Contributor in rg-nivel6', check: (c) => { const g = grpOps(c); return g && c.hasRole(g.id, 'Virtual Machine Contributor', '/resourcegroups/rg-nivel6') ? true : 'grp-operaciones does not have Virtual Machine Contributor in rg-nivel6.'; } },
        { id: 'noowner', title: 'Check that the NO group has Owner or Contributor in the subscription', check: (c) => { const g = grpOps(c); if (!g) return false; const bad = c.roleAssignments((a) => a.principalId === g.id && ['Owner', 'Contributor'].includes(a.roleDefinitionName) && !a.scope.toLowerCase().includes('/resourcegroups/')); return bad.length ? 'The group has Owner/Contributor at subscription level: remove it.' : c.ran(/role assignment list/) || 'Review your roles with az role assignment list --assignee <group-id> --all -o table'; } },
      ],
      solution: `\`\`\`bash
az group create -n rg-nivel6 -l westeurope
DOMINIO=$(az account show --query user.name -o tsv | cut -d@ -f2)
az ad user create --display-name "Laura Ops" --user-principal-name laura@$DOMINIO --password "L4b-P@ssw0rd!"
az ad group create --display-name grp-operaciones --mail-nickname grp-operaciones
az ad group member add -g grp-operaciones --member-id $(az ad user show --id laura@$DOMINIO --query id -o tsv)
GRP=$(az ad group show -g grp-operaciones --query id -o tsv)
RG_ID=$(az group show -n rg-nivel6 --query id -o tsv)
az role assignment create --assignee $GRP --role Reader --scope $RG_ID
az role assignment create --assignee $GRP --role "Virtual Machine Contributor" --scope $RG_ID
az role assignment list --assignee $GRP --all -o table
\`\`\`
In the portal: **Microsoft Entra ID** → Users / Groups, and in the resource group → **Access control (IAM)** → *Add role allocation*.`,
    },
    {
      id: 'e6-kv',
      title: 'Keep secrets in Key Vault',
      summary: 'Store with RBAC, data role for you and a secret.',
      difficulty: 'Media',
      minutes: 10,
      scenario: 'The database password is written in a configuration file. Move it to Key Vault.',
      steps: [
        { id: 'kv', title: 'Creates a key vault in rg-nivel6 with the RBAC model', check: (c) => { const kv = kv6(c); if (!kv) return 'There is no key vault in rg-nivel6.'; return kv.properties.enableRbacAuthorization ? true : 'The vault must use the RBAC permission model.'; } },
        { id: 'denied', title: 'Try creating a secret before you have permissions (see Forbidden)', check: (c) => c.tried(/keyvault secret set/) || 'Try az keyvault secret set... to see the error.' },
        { id: 'role', title: 'Assign the role Key Vault Secrets Officer in the vault', check: (c) => { const kv = kv6(c); return kv && c.hasRole(c.me.objectId, 'Key Vault Secrets Officer', kv.name) ? true : 'You don\'t have Key Vault Secrets Officer in the vault.'; } },
        { id: 'secret', title: 'Create the secret DbPassword', check: (c) => { const kv = kv6(c); const sec = kv?.data?.secrets?.DbPassword; return sec && !sec.deleted ? true : 'There is no secret DbPassword.'; } },
        { id: 'read', title: 'Read the value of the secret from the CLI', check: (c) => c.ran(/keyvault secret show/) || 'Use az keyvault secret show... --query value -or tsv' },
      ],
      solution: `\`\`\`bash
KV=kv-$RANDOM
az keyvault create -g rg-nivel6 -n $KV --enable-rbac-authorization true
az keyvault secret set --vault-name $KV -n DbPassword --value "S3cr3t0-L4b"   # Forbidden
az role assignment create --assignee $(az ad signed-in-user show --query id -o tsv) --role "Key Vault Secrets Officer" --scope $(az keyvault show -n $KV --query id -o tsv)
az keyvault secret set --vault-name $KV -n DbPassword --value "S3cr3t0-L4b"
az keyvault secret show --vault-name $KV -n DbPassword --query value -o tsv
\`\`\``,
    },
    {
      id: 'e6-mi',
      title: 'An app without passwords (managed identity)',
      summary: 'The web app reads the secret of Key Vault with its managed identity.',
      difficulty: 'Difícil',
      minutes: 20,
      scenario: 'Unlock a web app that receives the database password as an environment variable **without** no one copying the value: App Service will read it from Key Vault with its own identity.',
      steps: [
        { id: 'app', title: 'Create a plan and web app (Node 20) in rg-nivel6', check: (c) => (c.site('rg-nivel6') ? true : 'There is no web app in rg-nivel6.') },
        { id: 'identity', title: 'Enables the managed identity assigned by the web app system', check: (c) => (c.site('rg-nivel6')?.identity?.principalId ? true : 'The web app has no managed identity.') },
        { id: 'role', title: 'Gives the app\'s identity the role of Key Vault Secrets User in the store', check: (c) => { const site = c.site('rg-nivel6'); const kv = kv6(c); if (!site?.identity?.principalId || !kv) return false; return c.hasRole(site.identity.principalId, 'Key Vault Secrets User', kv.name) || c.hasRole(site.identity.principalId, 'Key Vault Secrets Officer', kv.name) ? true : 'The identity of the app does not have permission to read secrets in the store.'; } },
        { id: 'ref', title: 'Create the DB_PASSWORD configuration with a Key Vault reference that resolves', detail: 'Value: `@Microsoft.KeyVault(SecretUri=https://<vault-name>.vault.azure.net/secrets/DbPassword/)`', check: (c) => { const site = c.site('rg-nivel6'); if (!site) return false; if (!(site.properties.siteConfig?.appSettings ?? []).some((x: any) => x.name === 'DB_PASSWORD')) return 'DB_PASSWORD configuration missing.'; return kvRefResolved(site) ? true : 'The reference is not resolved: review the URI of secrecy, identity and role.'; } },
      ],
      solution: `\`\`\`bash
KV=$(az keyvault list -g rg-nivel6 --query "[0].name" -o tsv)
az appservice plan create -g rg-nivel6 -n plan-nivel6 --sku B1 --is-linux
APP=app-secretos-$RANDOM
az webapp create -g rg-nivel6 -p plan-nivel6 -n $APP --runtime "NODE:20-lts"
PRINCIPAL=$(az webapp identity assign -g rg-nivel6 -n $APP --query principalId -o tsv)
az role assignment create --assignee $PRINCIPAL --role "Key Vault Secrets User" --scope $(az keyvault show -n $KV --query id -o tsv)
az webapp config appsettings set -g rg-nivel6 -n $APP --settings "DB_PASSWORD=@Microsoft.KeyVault(SecretUri=https://$KV.vault.azure.net/secrets/DbPassword/)"
\`\`\`
In the portal, in **Environment variables** of the app you will see "Key Vault reference resolved".`,
      wrapUp: 'This pattern (administered identity + RBAC + reference to Key Vault) is the standard for keeping no secrets in applications or in pipelines.',
    },
  ],
  quiz: [
    { q: 'What is the difference between Contributor and Owner?', options: ['None', 'Contributor cannot assign roles to others', 'Owner cannot delete resources', 'Contributor only reads'], answer: 1, explain: 'Contributor manages resources but not access; Owner can also assign roles.' },
    { q: 'You assign Reader to the subscription. What happens in your resource groups?', options: ['Nada', 'It is inherited in all', 'Only in the new ones', 'It has to be repeated in each group'], answer: 1, explain: 'The assignments are inherited downwards in the hierarchy.' },
    { q: 'You\'re Owner. Why can\'t you read a secret of a Key Vault with RBAC?', options: ['Owner is prohibited in Key Vault', 'Read secrets is data plane and requires Key Vault Secrets User/Officer', 'We have to wait 24 hours.', 'Key Vault does not support RBAC'], answer: 1, explain: 'Management roles do not include secret data actions.' },
    { q: 'What advantage does a managed identity have?', options: ['It\'s free and never expires', 'Azure manages his credentials: no secrets to keep or rotate', 'Gives Owner permissions automatically', 'Works outside Azure'], answer: 1, explain: 'The credentials are managed and rotated by Azure; you only assign roles to identity.' },
    { q: 'Where should a team\'s permits be assigned?', options: ['To each individual', 'To a group of Entra ID', 'The entire tenant', 'In the application code'], answer: 1, explain: 'Assigning to groups simplifies the ups and downs of people.' },
  ],
};

export const LEVEL7: Level = {
  id: 7,
  slug: 'paas',
  title: 'App Service and databases',
  subtitle: 'Deploy an app, configure staging slots, scale the plan and connect to Azure SQL',
  icon: 'webapp',
  skills: ['App Service', 'Plans', 'ZIP deployment', 'Environment variables', 'Slots', 'Azure SQL', 'Azure DNS', 'Service Bus'],
  lessons: [
    {
      id: 'l7-appservice',
      title: 'App Service: plans and applications',
      minutes: 7,
      body: `**Azure App Service** hosts web applications and APIs (Node.js, Python, .NET, Java, PHP or containers) without handling servers: Azure patches the operating system, balances traffic and restarts what fails.

## App Service plan and web app

- The **App Service plan** is the "farm" of machines: region, operating system, price level and number of instances. **Pay the plan**, have an app or ten.
- The **web application** is your code running in the plan, with its URL \`https://<name>.azurewebsites.net\` (global unique name).

| Level | Stop | Slots | Autoscale |
| --- | --- | --- | --- |
| F1 (free) | Testing | No | No |
| B1-B3 (basic) | Development, small apps | No | No |
| S1-S3 (standard) | Production | Yes (5) | Yes |
| P1v3+ (premium) | Demanding production | Yes (20) | Yes |

\`\`\`bash
az appservice plan create -g rg-nivel7 -n plan-web --sku B1 --is-linux
az webapp create -g rg-nivel7 -p plan-web -n app-{{user}}-01 --runtime "NODE:20-lts"
\`\`\`

## Deploy the code

The most direct form is a **zip** with the application. App Service (with its Oryx engine) detects the language, runs \`npm install\` and starts the app.

\`\`\`bash
cd ~/samples/app-node
zip -r app.zip . -x ".env" "node_modules/*"    # sin secretos locales ni dependencias
unzip -l app.zip                              # inspect files before deployment
az webapp deploy -g rg-nivel7 -n app-{{user}}-01 --src-path app.zip --type zip
\`\`\`

> The \`-x\` is not a detail: \`zip -r\` also inserts hidden files, such as \`.env\`, and Azure does not filter anything for you. You will see it thoroughly in the lesson "What travels in a deployment".

Other options: Azure Pipelines / GitHub Actions (you'll see it at level 11), container images, local Git, FTP...

## Diagnosis

\`\`\`bash
az webapp log tail -g rg-nivel7 -n app-{{user}}-01    # registros en directo
az webapp browse -g rg-nivel7 -n app-{{user}}-01      # abrir en el navegador
\`\`\``,
    },
    {
      id: 'l7-config',
      title: 'Configuration, deployment slots and scaling',
      minutes: 8,
      body: `## Environment variables (application configuration)

The code must not carry values that change between environments (URLs, connection strings, *feature flags*). They are configured in the app and arrive as **environment variables** (twelve-factor app):

\`\`\`bash
az webapp config appsettings set -g rg-nivel7 -n <app> --settings GREETING="Hello from production" ENTORNO=prod
\`\`\`

In Node.js: \`process.env.GREETING\`. Changing the settings restarts the app, but **no** requires redeploying.

## Deployment slots

A **ranura** is another instance of your app with its own URL (\`<app>-staging.azurewebsites.net\`). Typical flow:

1. You deploy the new version in **staging**.
2. The evidence (or the "hot").
3. **Exchanges** (*swap*) tagging ↔ production: the change is instantaneous and without falling. If something goes wrong, you trade again.

\`\`\`bash
az webapp deployment slot create -g rg-nivel7 -n <app> --slot staging
az webapp deploy -g rg-nivel7 -n <app> --slot staging --src-path app.zip --type zip
az webapp deployment slot swap -g rg-nivel7 -n <app> --slot staging --target-slot production
\`\`\`

The values marked as **slot configuration** (*sticky*, \`--slot-settings\`) are left in your slot when switching (e.g. the connection string to the test database).

You need a plan **Standard (S1)** or higher.

## Scaling

- **Vertical (scale up)**: change level of plan (B1 → S1 → P1v3): more CPU/RAM and more functions.
- **Horizontal (scale out)**: more instances, manually or with automatic **scale** by metrics (CPU, requests).

\`\`\`bash
az appservice plan update -g rg-nivel7 -n plan-web --sku S1
az appservice plan update -g rg-nivel7 -n plan-web --number-of-workers 3
\`\`\``,
    },
    {
      id: 'l7-paquete',
      title: 'Deployment packages, .env files and app settings',
      minutes: 7,
      body: `**Does the \`.env\` disappear when it deploys? No.** Azure does not filter anything for you: what goes inside the package reaches \`/home/site/wwwroot\` as it is. It is one of the most common (and most expensive) mistakes of who begins.

## Two configuration worlds

| | On your computer | In Azure |
| --- | --- | --- |
| Where values live | A \`.env\` file | **App Settings** or **Key Vault** |
| Who reads them | \`dotenv\` library loads them when booting | App Service injects them as environment variables |
| Are you going to Git? | **Never** (is in the \`.gitignore\`) | No file: live in the resource |

The example app makes \`require('dotenv').config()\`. If the \`.env\` exists, it reads it; if not, nothing happens. And dopenv **never overwrites** a variable that already exists: in Azure, an App Setting always wins the \`.env\`.

## The problem

If the \`.env\` travels in the zip:

- Your local configuration (\`APP_ENV=local\`, the test database...) is placed in production for any variable that is not in App Settings.
- Your passwords remain on the server: anyone with access to **Kudu** (*Advanced tools*) or the package can read them.

## How a professional does it

\`\`\`bash
cd ~/samples/app-node
zip -r ~/app.zip . -x ".env" "node_modules/*"   # el .env y las dependencias, fuera
unzip -l ~/app.zip                               # inspect the file list
az webapp config appsettings set -g rg-nivel7 -n <app> --settings APP_ENV=production
\`\`\`

And better yet: deploy **from a pipeline**. The agent only has what is in the commit, so a \`.env\` ignored by Git doesn't even exist there.

After deploying, the portal lets you check it: web app → **Advanced tools (Kudu)** displays the files in \`/home/site/wwwroot\`. You have the complete list of files and rules in **Academy → File Guide**.`,
    },
    {
      id: 'l7-sql',
      title: 'Azure SQL Database',
      minutes: 7,
      body: `**Azure SQL Database** is SQL Server as a service: Azure handles high availability, automatic backups (restoration at any given time) and patches.

## Logical server + databases

- The * Logical Server** (\`<name>.database.windows.net\`, single global) gathers databases and defines the **Manager** and the **firewall**.
- Each **database** has its performance level: model DTU (*Basic*, *S0*...) or vCore (*General Purpose*, *servers*...).

\`\`\`bash
az sql server create -g rg-nivel7 -n sql-{{user}}-01 -l westeurope -u sqladmin -p 'P@ssw0rd-Lab-2026'
az sql db create -g rg-nivel7 -s sql-{{user}}-01 -n tienda --service-objective Basic
\`\`\`

## Firewall

By default **nobody** can connect. Open only what is needed:

\`\`\`bash
# tu IP de Cloud Shell
az sql server firewall-rule create -g rg-nivel7 -s sql-{{user}}-01 -n cloudshell \\
  --start-ip-address $(curl -s ifconfig.me) --end-ip-address $(curl -s ifconfig.me)
# servicios de Azure (App Service, Functions...) — regla especial 0.0.0.0
az sql server firewall-rule create -g rg-nivel7 -s sql-{{user}}-01 -n AllowAllWindowsAzureIps \\
  --start-ip-address 0.0.0.0 --end-ip-address 0.0.0.0
\`\`\`

In production the ideal are **private endpoints** (the database is only accessible from your VNet) and authentication with **Entra ID / managed identity** instead of user and password.

## Connect

\`\`\`bash
sqlcmd -S sql-{{user}}-01.database.windows.net -d tienda -U sqladmin -P 'P@ssw0rd-Lab-2026' \\
  -Q "CREATE TABLE productos (id INT PRIMARY KEY, nombre NVARCHAR(100), precio DECIMAL(10,2))"
\`\`\``,
    },
    {
      id: 'l7-integracion',
      title: 'Custom domains with Azure DNS and messaging with Service Bus',
      minutes: 8,
      body: `Two pieces appear in almost any real architecture: a **own domain** and a **message agent** that decouples services.

## Azure DNS

One **DNS zone** hosts the registrations of a domain. Azure assigns four **name servers**; in your registrar (where you purchased the domain) **delegates** the domain to them and from there, you manage the records from Azure.

| Registration | What is it for? |
|---|---|
| A / AAAA | name → address IP (e.g. public IP of a VM) |
| CNAME | name → another name (alias), e.g. \`www\` → \`miapp.azurewebsites.net\` |
| TXT | text: domain property verification, SPF... |
| MX | domain mail servers |

\`\`\`bash
az network dns zone create -g rg-nivel7 -n tienda-lab.com
APP=$(az webapp list -g rg-nivel7 --query "[0].name" -o tsv)
az network dns record-set cname set-record -g rg-nivel7 -z tienda-lab.com -n www -c $APP.azurewebsites.net
nslookup www.tienda-lab.com
\`\`\`

For App Service to respond to that name, you must add it as **personalized domain**. Azure checks that the CNAME exists (thus showing that the domain is yours) and requires a plan **B1 or higher** (free F1 does not support own domains):

\`\`\`bash
az webapp config hostname add -g rg-nivel7 --webapp-name $APP --hostname www.tienda-lab.com
\`\`\`

> A CNAME may not be at the top of the domain (\`@\`) or live with other records of the same name. For \`tienda-lab.com\` "dry" a A record is used.

## Service Bus: queues and topics

If one service calls another directly and the second falls or goes slow, the first one also fails. With a **message agent** the producer leaves the message and continues to work; the consumer processes it when he can.

- **Cola**: point to point. Each message processes it ** a single** consumer (work share).
- **Theme + subscriptions**: publication/subscription. Each subscription receives **its own copy**. With **SQL filters** (\`prioridad = 'alta'\`) each subscription chooses which messages interest you.
- **Messages failed (dead-letter)**: if the consumer fails more times than the ** maximum number of deliveries**, the message is moved to a subtail to check it without blocking the rest.

\`\`\`bash
SB=sb-tienda-$RANDOM
az servicebus namespace create -g rg-nivel7 -n $SB --sku Standard
az servicebus queue create -g rg-nivel7 --namespace-name $SB -n facturas --max-delivery-count 3
az servicebus topic create -g rg-nivel7 --namespace-name $SB -n pedidos
\`\`\`

The **Basic** tier only supports queues: topics need **Standard**. CLI manages entities; messages send and receive your applications (with the SDK) or, to test, the portal's **Service Bus Explorer**. In production, instead of connecting strings with SAS keys, use identities managed with *Azure Service Bus Data Sender* / *Data Receiver* roles.`,
    },
  ],
  exercises: [
    {
      id: 'e7-deploy',
      title: 'Deploy the Node.js application',
      summary: 'Linux plan, Node 20 web app and zip deployment.',
      difficulty: 'Fácil',
      minutes: 12,
      scenario: 'The development team passes you the `~/samples/app-node` app. Put it in App Service.',
      steps: [
        { id: 'rg', title: 'Creates the rg-nivel7 Resource Group', check: (c) => rgCheck(c, 'rg-nivel7') },
        { id: 'plan', title: 'Creates a App Service Linux (B1) plan in rg-nivel7', check: (c) => (c.one(T.plan, (r) => c.inRg('rg-nivel7')(r) && !!r.properties.reserved) ? true : 'There is no Linux plan in rg-nivel7.') },
        { id: 'app', title: 'Create a web app with the Node 20 LTS stack', check: (c) => { const s = c.site('rg-nivel7'); if (!s) return 'There is no web app in rg-nivel7.'; return /NODE/i.test(s.properties.siteConfig?.linuxFxVersion ?? '') ? true : 'The web app must use the Node stack.'; } },
        { id: 'deploy', title: 'Deploy ~/samples/app-node as zip', check: (c) => (c.site('rg-nivel7')?.data?.content?.files?.['server.js'] ? true : 'The app does not yet have server.js deployed.') },
        { id: 'http', title: 'Check that the app responds "Hello from Azure Lab"', check: (c) => { const s = c.site('rg-nivel7'); return s && (c.httpOk(siteUrl(s), 'Hello from Azure Lab') || c.httpOk(siteUrl(s), 'Hola desde Azure Lab')) ? true : 'The URL in the app still doesn\'t return the greeting.'; } },
      ],
      solution: `\`\`\`bash
az group create -n rg-nivel7 -l westeurope
az appservice plan create -g rg-nivel7 -n plan-web --sku B1 --is-linux
APP=app-node-$RANDOM
az webapp create -g rg-nivel7 -p plan-web -n $APP --runtime "NODE:20-lts"
cd ~/samples/app-node && zip -r ~/app.zip . && cd ~
az webapp deploy -g rg-nivel7 -n $APP --src-path ~/app.zip --type zip
curl https://$APP.azurewebsites.net
\`\`\``,
    },
    {
      id: 'e7-config',
      title: 'Change behavior without redeploying',
      summary: 'Use the application settings (environment variables).',
      difficulty: 'Fácil',
      minutes: 6,
      scenario: 'Marketing wants another greeting on the cover. The app reads `process.env.GREETING`: change it without touching the code.',
      steps: [
        { id: 'setting', title: 'Create the GREETING configuration with the text you want', check: (c) => { const s = c.site('rg-nivel7'); return s && envFor(s).GREETING ? true : 'The app does not have the GREETING variable.'; } },
        { id: 'http', title: 'Check that the app shows the new greeting', check: (c) => { const s = c.site('rg-nivel7'); const g = s && envFor(s).GREETING; return s && g && c.httpOk(siteUrl(s), g) ? true : 'The app still does not display the value of GREETING.'; } },
      ],
      solution: `\`\`\`bash
APP=$(az webapp list -g rg-nivel7 --query "[0].name" -o tsv)
az webapp config appsettings set -g rg-nivel7 -n $APP --settings GREETING="Autumn sale!"
curl https://$APP.azurewebsites.net
\`\`\``,
    },
    {
      id: 'e7-env',
      title: 'An .env file in production',
      summary: 'Local vs. App Settings, a clean package and Kudu to check it out.',
      difficulty: 'Media',
      minutes: 12,
      scenario: 'Marta has deployed from her laptop with `zip -r app.zip .` and her **.env traveled within the package**. Now production says "Environment: marta-laptop" and her database password is on the server. Fix it as a professional would. *(When you press Start, you simulate the deployment of Marta in your rg-nivel7 web app.)*',
      setup: async () => {
        const site = getState().resources.find((r) => ciEq(r.type, T.site) && ciEq(r.resourceGroup, 'rg-nivel7'));
        if (!site) return;
        const marta = '# Local configuration for Marta\nAPP_ENV=marta-laptop\nDB_PASSWORD=Marta-1234!\n';
        await deployContent(site.id, { ...TEMPLATES['app-node'].files, '.env': marta }, { principal: portalPrincipal(), deployer: 'ZipDeploy', message: 'Manual deployment from Marta\'s laptop' });
      },
      steps: [
        { id: 'see', title: 'Check with curl that production shows ‘Environment: marta-laptop’', detail: 'See also the portal: web app → **Advanced tools (Kudu)**. You will see Marta\'s `.env` in `/home/site/wwwroot`, with its password.', check: (c) => c.ran(/curl\b.*azurewebsites\.net/) || 'Run curl against the URL of your web app.' },
        { id: 'local', title: 'Create a local .env file in ~/samples/app-node (e.g. APP_ENV=local)', check: (c) => (/^\s*APP_ENV\s*=/m.test(c.file('samples/app-node/.env') ?? '') ? true : 'There is no ~/samples/app-node/.env with APP_ENV.') },
        { id: 'setting', title: 'Define APP_ENV=production in the application settings', check: (c) => { const s = c.site('rg-nivel7'); return s && /^produc(?:tion|ci[oó]n)$/i.test(envFor(s).APP_ENV ?? '') ? true : 'The web app does not have the APP_ENV=production configuration.'; } },
        { id: 'clean', title: 'Redeploy without .env after checking the package with unzip -l', check: (c) => { const s = c.site('rg-nivel7'); const ct = s?.data?.content; if (!ct?.files?.['server.js'] || new Date(ct.deployedAt).getTime() < c.since) return 'There hasn\'t been any deployment of yours since you started the lab.'; return ct.files['.env'] === undefined ? true : 'The deployed package continues to include .env: exclude it with zip -x ".env".'; } },
        { id: 'http', title: 'Check that the page shows "Environment: production"', check: (c) => { const s = c.site('rg-nivel7'); return s && c.httpOk(siteUrl(s), /(?:Environment|Entorno): produc(?:tion|ci[oó]n)/i) ? true : 'The page still does not show "Environment: production".'; } },
      ],
      solution: `\`\`\`bash
APP=$(az webapp list -g rg-nivel7 --query "[0].name" -o tsv)
curl -s https://$APP.azurewebsites.net
cd ~/samples/app-node
printf 'APP_ENV=local\\nGREETING=Hello from my laptop\\n' > .env
az webapp config appsettings set -g rg-nivel7 -n $APP --settings APP_ENV=production
zip -qr ~/app-limpia.zip . -x ".env" "node_modules/*"
unzip -l ~/app-limpia.zip
az webapp deploy -g rg-nivel7 -n $APP --src-path ~/app-limpia.zip --type zip
curl -s https://$APP.azurewebsites.net
\`\`\`

Look at the order of priority: even if Marta's \`.env\` remained on the server, the App Setting \`APP_ENV\` would win, because dotenv never overwrites a variable that already exists. That's why you have to do both: set up Azure and remove the \`.env\` from the package.`,
      wrapUp: 'Marta\'s password was on the server: a professional takes it for granted and changes it (and saves it in Key Vault). Always check the package with unzip -l before deploying, or better: deploy only from a pipeline.',
    },
    {
      id: 'e7-slots',
      title: 'Swap staging and production without downtime',
      summary: 'Scale to Standard, create a tagging slot, deploy in it and swap.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'There\'s a new version and you don\'t want to risk breaking production.',
      steps: [
        { id: 'scale', title: 'Scale the plan to Standard S1 (or higher)', check: (c) => { const p = c.one(T.plan, c.inRg('rg-nivel7')); const sku = APP_SERVICE_SKUS.find((x) => x.name === p?.sku?.name); return sku && sku.slots > 0 ? true : 'The plan must be S1 or higher to have slots.'; } },
        { id: 'slot', title: 'Creates slot tagging', check: (c) => (c.one(T.slot, (r) => c.inRg('rg-nivel7')(r) && r.name.endsWith('/staging')) ? true : 'There is no slot tagging.') },
        { id: 'deploy', title: 'Deploy the app to the staging slot and check its URL', check: (c) => { const sl = c.one(T.slot, (r) => c.inRg('rg-nivel7')(r) && r.name.endsWith('/staging')); return sl && sl.data?.content && c.httpOk(siteUrl(sl)) ? true : 'The staging slot still doesn\'t have the app deployed and responding.'; } },
        { id: 'swap', title: 'Exchange tagging with production', check: (c) => (c.s.activityLog.some((e) => e.operationNameValue.includes('slotsswap') && e.resourceId.toLowerCase().includes('/resourcegroups/rg-nivel7/') && new Date(e.time).getTime() >= c.since) ? true : 'You haven\'t made the trade yet.') },
      ],
      solution: `\`\`\`bash
APP=$(az webapp list -g rg-nivel7 --query "[0].name" -o tsv)
az appservice plan update -g rg-nivel7 -n plan-web --sku S1
az webapp deployment slot create -g rg-nivel7 -n $APP --slot staging --configuration-source $APP
az webapp deploy -g rg-nivel7 -n $APP --slot staging --src-path ~/app.zip --type zip
curl https://$APP-staging.azurewebsites.net
az webapp deployment slot swap -g rg-nivel7 -n $APP --slot staging --target-slot production
\`\`\``,
      wrapUp: 'Remember to lower the plan to B1 (or delete the group) when you finish: the S1 level is more expensive.',
    },
    {
      id: 'e7-sql',
      title: 'Your database in Azure SQL',
      summary: 'Logical server, database, firewall and a table with data.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'The store needs a product database. Believe it, protect it with the firewall and load the first data.',
      steps: [
        { id: 'server', title: 'Creates a SQL server in rg-nivel7', check: (c) => (c.one(T.sqlServer, c.inRg('rg-nivel7')) ? true : 'There is no SQL server in rg-nivel7.') },
        { id: 'db', title: 'Create the database named tienda (Basic)', check: (c) => (c.one(T.sqlDb, (r) => c.inRg('rg-nivel7')(r) && r.name.endsWith('/tienda')) ? true : 'There is no store database.') },
        { id: 'blocked', title: 'Try connecting with sqlcmd before opening the firewall (will fail)', check: (c) => c.tried(/sqlcmd/) || 'Try connecting to sqlcmd.' },
        { id: 'fw', title: 'Create a firewall rule for the Cloud Shell IP (20.31.118.42)', check: (c) => (c.res('Microsoft.Sql/servers/firewallRules', (r) => c.inRg('rg-nivel7')(r) && ipToInt(r.properties.startIpAddress) <= ipToInt('20.31.118.42') && ipToInt(r.properties.endIpAddress) >= ipToInt('20.31.118.42') && r.properties.startIpAddress !== '0.0.0.0').length ? true : 'There is no firewall rule that includes 20.31.118.42.') },
        { id: 'table', title: 'Create the productos table and insert at least one product', check: (c) => { const db = c.one(T.sqlDb, (r) => c.inRg('rg-nivel7')(r) && r.name.endsWith('/tienda')); const t = db && findTable(db, 'productos'); return t ? (t.rows.length ? true : 'The product table is empty.') : 'No product table.'; } },
      ],
      solution: `\`\`\`bash
SQL=sql-$RANDOM
az sql server create -g rg-nivel7 -n $SQL -l westeurope -u sqladmin -p 'P@ssw0rd-Lab-2026'
az sql db create -g rg-nivel7 -s $SQL -n tienda --service-objective Basic
MI_IP=$(curl -s ifconfig.me)
az sql server firewall-rule create -g rg-nivel7 -s $SQL -n cloudshell --start-ip-address $MI_IP --end-ip-address $MI_IP
sqlcmd -S $SQL.database.windows.net -d tienda -U sqladmin -P 'P@ssw0rd-Lab-2026' -Q "CREATE TABLE productos (id INT, nombre NVARCHAR(100), precio DECIMAL(10,2)); INSERT INTO productos VALUES (1, 'Taza Azure', 9.95)"
sqlcmd -S $SQL.database.windows.net -d tienda -U sqladmin -P 'P@ssw0rd-Lab-2026' -Q "SELECT * FROM productos"
\`\`\``,
    },
    {
      id: 'e7-dominio',
      title: 'Your own domain for the web app',
      summary: 'DNS Zone, CNAME registry and custom domain in App Service.',
      difficulty: 'Media',
      minutes: 12,
      scenario: 'The store has registered the `tienda-lab.com` domain and wants to publish the website in `www.tienda-lab.com` instead of in `*.azurewebsites.net`. Use the web app of the first exercise of this level (your plan must be B1 or higher).',
      steps: [
        { id: 'zone', title: 'Create DNS tienda-lab.com in rg-nivel7', check: (c) => (zone7(c) ? true : 'Zone DNS tienda-lab.com does not exist in rg-nivel7.') },
        {
          id: 'cname',
          title: 'Create the CNAME www record that points to the host name of the web app (<app>.azurewebsites.net)',
          check: (c) => {
            const z = zone7(c);
            const rs = z && recordSets(z)[rsKey('CNAME', 'www')];
            if (!rs) return 'There is no CNAME record called www in the area.';
            const s = c.site('rg-nivel7');
            return s && rs.records[0]?.toLowerCase() === String(s.properties.defaultHostName).toLowerCase() ? true : `The CNAME points to ${rs.records[0]}; must aim at ${s?.properties.defaultHostName ?? 'the rg-nivel7 web app'}.`;
          },
        },
        { id: 'lookup', title: 'Check with nslookup that www.tienda-lab.com resolves', check: (c) => c.ran(/^(nslookup|dig|host)\b.*www\.tienda-lab\.com/) || 'Run nslookup www.tienda-lab.com in Cloud Shell.' },
        { id: 'hostname', title: 'Add www.tienda-lab.com as a custom domain of the web app', check: (c) => ((c.site('rg-nivel7')?.properties.hostNames ?? []).includes('www.tienda-lab.com') ? true : 'The web app does not have the custom www.tienda-lab.com domain yet.') },
        { id: 'http', title: 'Check that http://www.tienda-lab.com displays your application', check: (c) => (c.httpOk('http://www.tienda-lab.com') ? true : 'http://www.tienda-lab.com does not return your application yet.') },
      ],
      solution: `\`\`\`bash
APP=$(az webapp list -g rg-nivel7 --query "[0].name" -o tsv)
az network dns zone create -g rg-nivel7 -n tienda-lab.com
az network dns record-set cname set-record -g rg-nivel7 -z tienda-lab.com -n www -c $APP.azurewebsites.net
nslookup www.tienda-lab.com
az webapp config hostname add -g rg-nivel7 --webapp-name $APP --hostname www.tienda-lab.com
curl http://www.tienda-lab.com
\`\`\`

If you add the domain before creating the CNAME, Azure rejects it: so check that you control the domain. Also try \`curl\` before the \`hostname add\`: you will see the 404 "Web Site not found", because the DNS already reaches App Service but no app has that name.`,
      wrapUp: 'In real Azure, you would then add a TLS certificate (free App Service certificate) to serve the domain by HTTPS.',
    },
    {
      id: 'e7-servicebus',
      title: 'Decouple the store with Service Bus',
      summary: 'Queue with dead-letter messages, topic subscriptions and SQL filters.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'When an order comes in, the ordering service **publishes** and forgets: warehouse processes all orders and emergency equipment only those of high priority. Invoicing is dealt with one **queue**, and a message that fails repeatedly should not block the rest.',
      steps: [
        { id: 'ns', title: 'Create a standard Service Bus namespace in rg-nivel7', check: (c) => { const ns = sb7(c); if (!ns) return 'There is no Service Bus namespace in rg-nivel7.'; return ns.sku?.name === 'Basic' ? 'Basic tier does not support topics: update it with az servicebus namespace update --sku Standard.' : true; } },
        { id: 'queue', title: 'Create the invoice queue named facturas with a maximum of 3 deliveries', check: (c) => { const ns = sb7(c); const q = ns && sbData(ns).queues.facturas; if (!q) return 'The facturas queue is missing.'; return q.maxDeliveryCount === 3 ? true : `The facturas queue supports ${q.maxDeliveryCount} deliveries; must be 3 (--max-delivery-count 3).`; } },
        { id: 'topic', title: 'Create topic pedidos with subscriptions almacen and urgentes', check: (c) => { const ns = sb7(c); const t = ns && sbData(ns).topics.pedidos; if (!t) return 'The pedidos topic is missing.'; const missing = ['almacen', 'urgentes'].filter((x) => !t.subscriptions[x]); return missing.length ? `Subscription Missing ${missing.join(' and ')}.` : true; } },
        {
          id: 'filter',
          title: "Make urgentes receive only messages with prioridad = 'alta' (high priority)",
          detail: 'Creates a rule with the SQL filter and removes the **$Default** (1=1) rule, which lets everything pass.',
          check: (c) => {
            const sub = urgentes7(c);
            if (!sub) return 'First create the urgent subscription.';
            if (!sub.rules.some((r) => /prioridad\s*=\s*'alta'/i.test(r.sql))) return "The urgent subscription does not have a rule with the filter prioridad = 'alta'.";
            return sub.rules.some((r) => /^(1\s*=\s*1|true)$/i.test(r.sql.trim())) ? 'The $Default rule (1=1) keeps letting all messages pass: delete it.' : true;
          },
        },
        {
          id: 'send',
          title: 'From the Service Bus Explorer, send to pedidos one message with prioridad=alta and another with prioridad=baja',
          detail: 'Portal → your namespace → **Service Bus Explorer**. Add the custom property `prioridad` to every message.',
          check: (c) => {
            const ns = sb7(c);
            const t = ns && sbData(ns).topics.pedidos;
            const alm = t?.subscriptions.almacen;
            const urg = t?.subscriptions.urgentes;
            if (!alm || !urg) return 'The almacen and urgentes subscriptions are missing.';
            if (urg.messages.some((m) => m.properties.prioridad !== 'alta')) return 'urgent has messages that are not of high priority (did you send them before creating the filter?). Receive them to empty the subscription and repost.';
            if (!alm.messages.some((m) => m.properties.prioridad === 'baja')) return 'store still doesn\'t have any messages with prioridad=baja.';
            return urg.messages.some((m) => m.properties.prioridad === 'alta') ? true : 'You have not yet received any messages with prioridad=alta.';
          },
        },
        { id: 'dlq', title: 'Send a message to facturas and simulate consumer failures until it ends in failed messages', check: (c) => { const ns = sb7(c); const q = ns && sbData(ns).queues.facturas; return q?.deadLetter.length ? true : 'The queue of failed invoice messages remains empty. Use "Simulate consumer failure" in the browser.'; } },
        { id: 'count', title: 'Check with the CLI for billing messages (countDetails)', check: (c) => c.ran(/servicebus queue show.*facturas/) || 'Run az servicebus queue show... -n facturas --query countDetails.' },
      ],
      solution: `\`\`\`bash
SB=sb-tienda-$RANDOM
az servicebus namespace create -g rg-nivel7 -n $SB --sku Standard
az servicebus queue create -g rg-nivel7 --namespace-name $SB -n facturas --max-delivery-count 3
az servicebus topic create -g rg-nivel7 --namespace-name $SB -n pedidos
az servicebus topic subscription create -g rg-nivel7 --namespace-name $SB --topic-name pedidos -n almacen
az servicebus topic subscription create -g rg-nivel7 --namespace-name $SB --topic-name pedidos -n urgentes
az servicebus topic subscription rule create -g rg-nivel7 --namespace-name $SB --topic-name pedidos --subscription-name urgentes -n solo-alta --filter-sql-expression "prioridad = 'alta'"
az servicebus topic subscription rule delete -g rg-nivel7 --namespace-name $SB --topic-name pedidos --subscription-name urgentes -n '$Default'
\`\`\`

Look at the simple quotes of \`'$Default'\`: with double quotes, Bash would replace \`$Default\` with an empty variable.

On the portal, open the namespace → **Service Bus Explorer**:

1. Destination *Topics · pedidos*, property \`prioridad = alta\` → **Send** (delivered to both subscriptions).
2. Switch to \`prioridad = baja\` → **Send** (delivered only to almacen).
3. Destination *Queue · facturas* → **Send**. In "Receive messages", origin *Queue · facturas* → **Simulate consumer failure** three times: the message passes to the queue of failed messages.

\`\`\`bash
az servicebus queue show -g rg-nivel7 --namespace-name $SB -n facturas --query countDetails
\`\`\``,
      wrapUp: 'Failed messages are not lost: review them (MaxDeliveryCountExceeded reason), correct the consumer and forward them. The Standard level costs about $10/month: clears the namespace when you finish if you\'re not going to use it.',
    },
  ],
  quiz: [
    { q: 'What do you pay at App Service?', options: ['Each request HTTP', 'The App Service plan, have the apps you have', 'Just exit traffic', 'Nothing if the app is stopped'], answer: 1, explain: 'The cost is of the plan (instances × level), even if apps are stopped.' },
    { q: 'What minimum level do you need to use deployment slots?', options: ['F1', 'B1', 'S1', 'Any'], answer: 2, explain: 'Slots are available from the Standard level.' },
    { q: 'A configuration marked "slot value" (sticky)...', options: ['Switches with slot', 'Stays in your slot when you swap', 'It\'s secret.', 'It only exists in production'], answer: 1, explain: 'The sticky values do not travel with the swap: ideal for connection chains of each environment.' },
    { q: 'How does an application configuration get to your Node.js code?', options: ['Like a config.json file', 'As an environment variable (process.env)', 'For a request HTTP', 'You have to read it from Azure\'s API'], answer: 1, explain: 'App Service exposes the settings as environment variables.' },
    { q: 'By default, who can connect to an Azure SQL server?', options: ['All Internet', 'No one until you create firewall rules', 'Only Azure', 'Only the portal'], answer: 1, explain: 'The server firewall blocks all connections until you allow specific IPs.' },
    { q: 'You deploy with `zip -r app.zip .` and in the folder there is a `.env`. What about it?', options: ['App Service deletes it when deployed', 'Travel in the package and stay in /home/site/wwwroot', 'zip ignores hidden files', 'Azure turns it into App Settings'], answer: 1, explain: 'Azure does not filter anything: what goes in the package comes into production. Exclude it with zip -x ".env" and put the settings in App Settings or Key Vault.' },
    { q: 'There is a `.env` with APP_ENV=local on the server and an App Setting APP_ENV=production. Which value does the app read when it uses dotenv?', options: ['local', 'production', 'Both values', 'None: app fails'], answer: 1, explain: 'By default, dotenv preserves existing variables. App Service sets the environment before the app starts.' },
    { q: 'What DNS record do you use for www.contoso.com to target miapp.azurewebsites.net?', options: ['A', 'CNAME', 'MX', 'TXT'], answer: 1, explain: 'A CNAME is an alias from one name to another name; App Service checks it before accepting the custom domain.' },
    { q: 'Three services must react to the same "order created" event. What do you use in Service Bus?', options: ['One line per service and that the producer sends three times', 'A topic with a service subscription', 'A single shared queue', 'Basic level'], answer: 1, explain: 'In one topic each subscription receives its own copy of the message; in a queue each message is processed by a single consumer.' },
  ],
};
