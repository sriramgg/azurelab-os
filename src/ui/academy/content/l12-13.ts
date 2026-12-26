// Niveles 12 y 13: observabilidad, costes y gobierno; proyecto final DevOps.
import type { Level } from '../types';
import type { CheckCtx } from '../checks';
import type { DevOpsProject, PipelineRun } from '../../../engine/types';
import { T, rgCheck, siteUrl, kvRefResolved, scLimitedTo } from './helpers';
import { kubeletPrincipal } from '../../../engine/services/kube';

const inRg = (c: CheckCtx, rg: string) => (id: string) => id.toLowerCase().includes(`/resourcegroups/${rg.toLowerCase()}/`) || id.toLowerCase().endsWith(`/resourcegroups/${rg.toLowerCase()}`);
const fp = (c: CheckCtx): DevOpsProject | undefined => c.project('final');
const okRun = (r: PipelineRun) => r.status === 'succeeded' || r.status === 'succeededWithIssues';
const runs = (c: CheckCtx, p?: DevOpsProject) => (p?.runs ?? []).filter((r) => new Date(r.queuedAt).getTime() >= c.since - 1000);

export const LEVEL12: Level = {
  id: 12,
  slug: 'operaciones',
  title: 'Observability, costs and governance',
  subtitle: 'Azure Monitor, alerts, KQL, Cost Management, tags, locks and Azure Policy',
  icon: 'monitor',
  skills: ['Metrics', 'Alerts', 'Action groups', 'Log Analytics', 'KQL', 'Resource Graph', 'Budgets', 'Locks', 'Azure Policy'],
  lessons: [
    {
      id: 'l12-monitor',
      title: 'Azure Monitor metrics, logs and alerts',
      minutes: 8,
      body: `"You can't improve what you don't measure." **Azure Monitor** collects the telemetry of all resources:

- **Metrics**: numbers at regular intervals (CPU, requests, latency, 5xx errors). Free, almost in real time, 93 days are retained. Ideal for alerts and graphics.
- **Registrations (logs)**: detailed events (each request HTTP, each access to a secret, each administration operation). They are sent to a **working area of Log Analytics** through a **diagnostic configuration** and consulted with **KQL**.
- **Activity record**: administration operations (who created, changed or deleted what). Always active.

## Alerts

A **alert rule** monitors a signal and, when the condition is met, alerts a **action group** (mail, SMS, webhook, Azure Function, Logic App...).

\`\`\`bash
az monitor action-group create -g rg-nivel12 -n ag-ops --short-name ops --action email admin {{upn}}
VM_ID=$(az vm show -g rg-nivel12 -n vm-carga --query id -o tsv)
az monitor metrics alert create -g rg-nivel12 -n cpu-alta --scopes $VM_ID \\
  --condition "avg Percentage CPU > 80" --window-size 5m --evaluation-frequency 1m --action ag-ops
\`\`\`

## Test the alert

Generates load in the VM (within the VM or with run-command):

\`\`\`bash
az vm run-command invoke -g rg-nivel12 -n vm-carga --command-id RunShellScript \\
  --scripts "apt-get install -y stress && stress --cpu 2 --timeout 300"
\`\`\`

In the simulator alert time is accelerated: in a couple of minutes the CPU will go up, the alert will be activated and you will get an email to the simulated tray.`,
    },
    {
      id: 'l12-kql',
      title: 'Query logs with KQL',
      minutes: 7,
      body: `Use **Kusto Query Language (KQL)** to query data in Log Analytics, Microsoft Sentinel, Application Insights and Azure Data Explorer. Start with a **table** and separate the operators with \`|\`:

\`\`\`kusto
AzureActivity
| where TimeGenerated > ago(1h)
| where ActivityStatusValue == "Failed"
| project TimeGenerated, OperationNameValue, Caller
| order by TimeGenerated desc
| take 20
\`\`\`

## Essential operators

| Operator | Hace |
| --- | --- |
| \`where\` | Filter rows |
| \`project\` | Choose Columns |
| \`extend\` | Create calculated columns |
| \`summarize ... by\` | Add count(), avg(), max(), dcount()... |
| \`order by\` / \`top\` / \`take\` | Order and limit |
| \`bin(TimeGenerated, 5m)\` | Group by time intervals |
| \`render timechart\` | Graphic |

\`\`\`kusto
AppServiceHTTPLogs
| summarize Peticiones = count(), Errores = countif(ScStatus >= 500) by bin(TimeGenerated, 5m)
\`\`\`

From the CLI:

\`\`\`bash
WS=$(az monitor log-analytics workspace show -g rg-nivel12 -n law-ops --query customerId -o tsv)
az monitor log-analytics query -w $WS --analytics-query "AzureActivity | summarize count() by Caller" -o table
\`\`\`

To get records of a resource (web app, Key Vault, NSG...), create your **diagnostic configuration** towards the work area.`,
    },
    {
      id: 'l12-gobierno',
      title: 'Cost management and governance with budgets, tags, locks and Azure Policy',
      minutes: 8,
      body: `## Cost Management

- **Cost analysis**: by resource group, service, tag...
- **Budgets**: a monthly amount with notices to 50/80/100 %. Avisan, **do not stop** anything (for that, automates with a group of shares).
- **Advisor**: saving recommendations (underutilized VMs, orphaned resources...), safety and reliability.

\`\`\`bash
az consumption budget create -n presupuesto-lab --amount 50 --category cost --time-grain monthly \\
  --start-date 2026-01-01 --end-date 2027-12-31 --thresholds 80 100 --contact-emails {{upn}}
\`\`\`

## Tags for cost allocation

With labels like \`costCenter\`, \`project\` or \`owner\` you can know who spends what. A directive may **require** or **inherit** from the resource group.

## Resource locks

- **CanNotDelete** (Delete): Can be used and modified, but not deleted.
- **ReadOnly** (Read only): neither modify nor delete.

They apply to everyone, including the Owners, and are inherited. Essential in critical production resources.

\`\`\`bash
az lock create -n no-borrar -g rg-nivel12 --lock-type CanNotDelete
\`\`\`

## Azure Policy

Rules that are evaluated in **each** request to ARM. Effects:

- **Deny**: blocks creation or change (\`RequestDisallowedByPolicy\` error).
- **Audit**: allows but marks the resource as not compatible.
- **Modify / DeployIfNotExists**: fix automatically.

Typical examples: *Permitted Locations*, *Require a tag*, *Permitted VM Sizes*. They are assigned to an area (administration group, subscription or resource group).

\`\`\`bash
RG_ID=$(az group show -n rg-nivel12 --query id -o tsv)
az policy assignment create -n solo-europa --policy e56962a6-4747-49cd-b67b-bf8b01975c4c \\
  --scope $RG_ID --params '{"listOfAllowedLocations":{"value":["westeurope","northeurope"]}}'
\`\`\``,
    },
    {
      id: 'l12-graph',
      title: 'Resource Graph: your entire cloud inventory with KQL',
      minutes: 5,
      body: `With dozens of subscriptions and thousands of resources, open them one by one not scale. **Blue Resource Graph** indexes the properties of **all** the resources you have access to and allows you to consult them with KQL in milliseconds.

| Tabla | Content |
|---|---|
| \`Resources\` | All resources: \`name\`, \`type\`, \`location\`, \`resourceGroup\`, \`tags\`, \`sku\`, \`properties\`... |
| \`ResourceContainers\` | Subscriptions and resource groups |

\`\`\`bash
az graph query -q "Resources | summarize total = count() by type | order by total desc" -o table
\`\`\`

- \`type\` and \`resourceGroup\` come in **lowercase letters**: compares with \`=~\` (without distinguishing capitals).
- Enter the JSON with stitches or brackets: \`properties.hardwareProfile.vmSize\`, \`tags['entorno']\`.

\`\`\`bash
az graph query -q "Resources | where type =~ 'microsoft.compute/virtualmachines' | project name, resourceGroup, tamano = properties.hardwareProfile.vmSize" -o table
az graph query -q "Resources | where isempty(tags['entorno']) | project name, type, resourceGroup" -o table
\`\`\`

In the portal you have the same engine in **Resource Graph Explorer**, with example queries and graphics. Difference with Log Analytics: Resource Graph responds «**what is** and how is set up now»; Log Analytics, «**what has happened**» (records and metrics over time).`,
    },
  ],
  exercises: [
    {
      id: 'e12-alert',
      title: 'Email alerts for high CPU usage',
      summary: 'Action group, metric alert rule and actual load test.',
      difficulty: 'Difícil',
      minutes: 20,
      scenario: 'Production suffered a 100% drop in CPU and no one found out. Set up an alert and show it works.',
      steps: [
        { id: 'vm', title: 'Create rg-nivel12 and a VM Linux vm-carga running', check: (c) => { const r = rgCheck(c, 'rg-nivel12'); if (r !== true) return r; const vm = c.vm('rg-nivel12'); return vm && c.powerState(vm) === 'running' ? true : 'There is no VM running in rg-nivel12.'; } },
        { id: 'ag', title: 'Create a group of actions that send an email to your user', check: (c) => (c.one(T.ag, (r) => c.inRg('rg-nivel12')(r) && (r.properties.emailReceivers ?? []).length > 0) ? true : 'There is no stock group with mail in rg-nivel12.') },
        { id: 'rule', title: 'Creates an alert rule: avg Percentage CPU > 80 on the VM, with the stock group', check: (c) => { const rule = c.one(T.alert, (r) => c.inRg('rg-nivel12')(r) && r.properties.criteria?.allOf?.[0]?.metricName === 'Percentage CPU'); if (!rule) return 'There is no Percentage CPU alert rule in rg-nivel12.'; return (rule.properties.actions ?? []).length ? true : 'The rule doesn\'t have any stock groups.'; } },
        { id: 'stress', title: 'Generates load of CPU in the VM (stress)', check: (c) => (c.vm('rg-nivel12')?.data?.stressUntil ? true : 'You have not yet generated stress load on the VM.') },
        { id: 'fired', title: 'Wait until the alert is activated (Monitor > Alerts)', check: (c) => (c.s.alerts.some((a) => inRg(c, 'rg-nivel12')(a.ruleId) && new Date(a.firedAt).getTime() >= c.since) ? true : 'The alert has not yet been activated (it may take a couple of minutes).') },
        { id: 'mail', title: 'Check that you got the alert mail.', check: (c) => (c.s.emails.some((m) => /Fired/.test(m.subject) && new Date(m.time).getTime() >= c.since) ? true : 'No alert mail has arrived yet.') },
      ],
      solution: `\`\`\`bash
az group create -n rg-nivel12 -l westeurope
az vm create -g rg-nivel12 -n vm-carga --image Ubuntu2404 --size Standard_B1s --admin-username azureuser --generate-ssh-keys
az monitor action-group create -g rg-nivel12 -n ag-ops --short-name ops --action email admin $(az account show --query user.name -o tsv)
VM_ID=$(az vm show -g rg-nivel12 -n vm-carga --query id -o tsv)
az monitor metrics alert create -g rg-nivel12 -n cpu-alta --scopes $VM_ID --condition "avg Percentage CPU > 80" --window-size 5m --evaluation-frequency 1m --action ag-ops
az vm run-command invoke -g rg-nivel12 -n vm-carga --command-id RunShellScript --scripts "apt-get install -y stress && stress --cpu 2 --timeout 600"
\`\`\`
Wait a couple of minutes and check **Monitor → Alerts** and the **mail** (over top bar).`,
    },
    {
      id: 'e12-kql',
      title: 'Centralised logs and KQL',
      summary: 'Log Analytics working area, diagnostic configuration and KQL queries.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'Security wants to know who accesses secrets and what operations fail. Centralizes records and learns to consult them.',
      steps: [
        { id: 'law', title: 'Create the Log Analytics law-ops workspace in rg-nivel12', check: (c) => (c.one(T.law, (r) => c.inRg('rg-nivel12')(r)) ? true : 'There is no Log Analytics workspace in rg-nivel12.') },
        { id: 'diag', title: 'Creates a diagnostic configuration of some resource (web app, Key Vault...) to law-ops', check: (c) => { const ws = c.one(T.law, c.inRg('rg-nivel12')); return ws && c.s.diagnosticSettings.some((d) => d.workspaceId?.toLowerCase() === ws.id.toLowerCase()) ? true : 'No resource still sends records to your work area.'; } },
        { id: 'query', title: 'AzureActivity query from the CLI with az monitor log-analytics query', check: (c) => c.ran(/log-analytics query.*AzureActivity/) || 'Run an AzureActivity query with az monitor log-analytics query.' },
        { id: 'summarize', title: 'Make a query that adds summarize ... by', check: (c) => c.ran(/log-analytics query.*summarize/) || 'Include summarize count() by <columna> in your query.' },
      ],
      solution: `\`\`\`bash
az monitor log-analytics workspace create -g rg-nivel12 -n law-ops
WS_ID=$(az monitor log-analytics workspace show -g rg-nivel12 -n law-ops --query id -o tsv)
WS=$(az monitor log-analytics workspace show -g rg-nivel12 -n law-ops --query customerId -o tsv)
KV=$(az keyvault list --query "[0].id" -o tsv)
az monitor diagnostic-settings create -n diag-kv --resource $KV --workspace $WS_ID --logs '[{"category":"AuditEvent","enabled":true}]'
az monitor log-analytics query -w $WS --analytics-query "AzureActivity | take 10" -o table
az monitor log-analytics query -w $WS --analytics-query "AzureActivity | summarize Operaciones=count() by Caller" -o table
\`\`\`
You can also use the query editor in **Monitor → Records**.`,
    },
    {
      id: 'e12-gov',
      title: 'Governance, costs, locks and policies',
      summary: 'Budget, cost center label, lock and location directive.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'Finance and security ask you for minimum rules for rg-nivel12: to know how much it costs, that no one deletes it by mistake and that only Europe is used.',
      steps: [
        { id: 'tag', title: 'Tag rg-nivel12 with costCenter=it-operations', check: (c) => ((c.rg('rg-nivel12')?.tags?.costCenter !== undefined ? c.rg('rg-nivel12')?.tags?.costCenter === 'it-operations' : c.rg('rg-nivel12')?.tags?.centroCoste === 'it-operaciones') ? true : 'The costCenter=it-operations tag is missing in rg-nivel12.') },
        { id: 'budget', title: 'Create a monthly budget with email alerts', check: (c) => (c.s.budgets.length && c.s.budgets.some((b) => b.contactEmails.length) ? true : 'There is no budget with contact mail.') },
        { id: 'policy', title: 'Assigns the "Allowed locations" directive to rg-nivel12 (only westeurope and northeurope)', check: (c) => (c.s.policyAssignments.some((a) => a.policyDefinitionId.includes('e56962a6-4747-49cd-b67b-bf8b01975c4c') && a.scope.toLowerCase().endsWith('/resourcegroups/rg-nivel12')) ? true : 'There is no Allowed locations assignment in the rg-nivel12 domain.') },
        { id: 'denied', title: 'Try to create a resource in easyus within rg-nivel12 and check that the directive denies it', check: (c) => (c.s.activityLog.some((e) => e.category === 'Policy' && e.status === 'Failed' && inRg(c, 'rg-nivel12')(e.resourceId) && new Date(e.time).getTime() >= c.since) ? true : 'There is still no operation denied by Azure Policy in rg-nivel12.') },
        { id: 'lock', title: 'Put a CanNotDelete lock on rg-nivel12 and check that it cannot be removed', check: (c) => { const l = c.s.locks.some((x) => x.level === 'CanNotDelete' && x.scope.toLowerCase().endsWith('/resourcegroups/rg-nivel12')); if (!l) return 'rg-nivel12 does not have a CanNotDelete lock.'; return c.failed(/az group delete.*rg-nivel12/) ? true : 'Try deleting the group (az group delete -n rg-nivel12 --yes) to see the ScopeLocked error.'; } },
      ],
      solution: `\`\`\`bash
az group update -n rg-nivel12 --tags costCenter=it-operations
az consumption budget create -n presupuesto-lab --amount 50 --category cost --time-grain monthly --start-date 2026-01-01 --end-date 2027-12-31 --thresholds 80 100 --contact-emails $(az account show --query user.name -o tsv)
RG_ID=$(az group show -n rg-nivel12 --query id -o tsv)
az policy assignment create -n solo-europa --policy e56962a6-4747-49cd-b67b-bf8b01975c4c --scope $RG_ID --params '{"listOfAllowedLocations":{"value":["westeurope","northeurope"]}}'
az storage account create -n stfuera$RANDOM -g rg-nivel12 -l eastus --sku Standard_LRS   # RequestDisallowedByPolicy
az lock create -n no-borrar -g rg-nivel12 --lock-type CanNotDelete
az group delete -n rg-nivel12 --yes                                                        # ScopeLocked
\`\`\``,
      wrapUp: 'To clean the level you will have to remove the lock first (`az lock delete -n no-borrar -g rg-nivel12`).',
    },
    {
      id: 'e12-graph',
      title: 'Inventory with Resource Graph',
      summary: 'Answer questions about all your resources with KQL queries, from the CLI and portal.',
      difficulty: 'Fácil',
      minutes: 8,
      scenario: 'Address asks for an inventory: how many resources there are of each type, what virtual machines exist and what size, and what resources do not meet the standard of tagging the cost center. Answer it without opening the resources one by one.',
      steps: [
        { id: 'bytype', title: 'Count your resources by type with az graph query', check: (c) => c.ran(/graph query.*summarize.*by\s+type/i) || 'Use az graph query with "summarize count() by type".' },
        { id: 'vmsize', title: 'Lists the VM with its size (properties.hardwareProfile.vmSize)', check: (c) => c.ran(/graph query.*virtualmachines.*hardwareProfile\.vmSize/i, { source: ['shell', 'typed', 'portal'] }) || "Filter by type , 'microsoft.compute/virtualmachines' and project properties.hardwareProfile.vmSize." },
        { id: 'tags', title: 'Find resources that don\'t have the costCenter tag', check: (c) => c.ran(/graph query.*tags.*(?:costCenter|centroCoste)/i, { source: ['shell', 'typed', 'portal'] }) || "Filter with isempty(tags['costCenter'])." },
        { id: 'portal', title: 'Run a query in the Resource Graph Explorer portal', check: (c) => c.ran(/graph query/, { source: 'portal' }) || 'Open All Services → Resource Graph Explorer and run a query.' },
      ],
      solution: `\`\`\`bash
az graph query -q "Resources | summarize total = count() by type | order by total desc" -o table
az graph query -q "Resources | where type =~ 'microsoft.compute/virtualmachines' | project name, resourceGroup, tamano = properties.hardwareProfile.vmSize" -o table
az graph query -q "Resources | where isempty(tags['costCenter']) | project name, type, resourceGroup" -o table
\`\`\`

Then open **Resource Graph Explorer** in the portal (see above), choose an example query and click **Run query**. If the result has a numerical column, you will also see a bar chart.`,
      wrapUp: 'Resource Graph only shows what you can read: with a Reader role user in a single group, the same query returns fewer rows. It is the basis for inventories and many compliance checks.',
    },
  ],
  quiz: [
    { q: 'What do you need to check with KQL for web app logs?', options: ['Nothing, that\'s it.', 'A diagnostic configuration that sends them to Log Analytics', 'A budget', 'A ReadOnly Lock'], answer: 1, explain: 'Resource records are sent to a work area by means of the diagnostic configuration.' },
    { q: 'What does a budget do when it\'s exceeded?', options: ['Stops resources', 'Send notices (and you can shoot a group of actions)', 'Deletes the resource group', 'Block subscription'], answer: 1, explain: 'Budgets warn; stopping resources requires additional automation.' },
    { q: 'An Owner tries to erase a group with CanNotDelete lock. What\'s going on?', options: ['It erases, Owner can all', 'Failure with ScopeLocked until lock is removed', 'It deletes only the lock', 'Moves to Trash'], answer: 1, explain: 'Blocks apply to all users, including Owner.' },
    { q: 'What effect of Azure Policy prevents creating a non-compliant resource?', options: ['Audit', 'Deny', 'Modify', 'Disabled'], answer: 1, explain: 'Deny blocks the request with RequestDisallowedByPolicy.' },
    { q: 'In KQL, which operator adds rows (e.g. count per user)?', options: ['where', 'project', 'summarize', 'take'], answer: 2, explain: 'summarize count() by Caller groups and counts.' },
  ],
};

export const LEVEL13: Level = {
  id: 13,
  slug: 'proyecto-final',
  title: 'Final project — Build a DevOps platform',
  subtitle: 'Combine infrastructure as code, CI/CD approvals, secrets, containers, monitoring and governance',
  icon: 'academy',
  skills: ['Architecture', 'IaC', 'CI/CD', 'Security', 'Containers', 'Observability', 'Governance'],
  lessons: [
    {
      id: 'l13-arquitectura',
      title: 'The project from commit to production',
      minutes: 7,
      body: `The time has come to prove that you are a **authentic engineer DevOps**. You will set up, from start to finish, the platform of an application as a professional team would:

\`\`\`
 Developer ──git push──► Azure Repos (protected main, PR)
                                   │
                                   ▼
                         Azure Pipelines (YAML)
                 ┌───────────┬─────────────┬──────────────────┐
                 │ Build     │ Deploy dev  │ Deploy prod      │
                 │ npm test  │ (automatic)│ (with approval) │
                 └─────┬─────┴──────┬──────┴────────┬─────────┘
                       │ artifact  │               │
                       ▼            ▼               ▼
                 rg-final:  App Service (managed identity) ──► Key Vault (secrets)
                            Log Analytics + alerts + action group
                            Lock + budget + tags
\`\`\`

## Principles to apply

1. **Everything as code**: infrastructure with Bicep/ARM/Terraform and pipeline in YAML within the repository.
2. **Minimum privilege**: Service connection only has access to \`rg-final\`; app reads secrets with its managed identity.
3. ** Zero secrets in code**: Key Vault + references from App Service.
4. **Nothing comes to production without revision**: PR with \`main\` revision and \`prod\` environment approval.
5. **Monitor what you deploy**: alerts about the application with mail notice.
6. **Governance**: owner and cost labels, block against erasure and budget.

## Tips

- Follow the steps in order, but remember that you can use **any tool**: portal, CLI, IAC or pipeline.
- If something fails, read the full error and any hint the simulator provides.
- Reuse what you already have: the examples of \`~/samples\`, your scripts of level 2, your Bicep of level 8 and the YAML of level 11.`,
    },
    {
      id: 'l13-siguientes',
      title: 'And then what?',
      minutes: 4,
      body: `If you've come this far, you master the fundamentals that are asked of an engineer DevOps in Azure. To keep growing:

## Certifications that fit this route

- **AZ-900** (Azure Fundamentals): niveles 1-5.
- **AZ-104** (Azure Administrator): levels 3-7 and 12.
- **AZ-400** (DevOps Engineer Expert): niveles 8-13.

## Topics to explore next

- **GitHub Actions** (the alternative of GitHub to Azure Pipelines, with the same concepts).
- **Workload identity federation (OIDC)** for secretless pipelines.
- **Helm**, **GitOps** (Flux/Argo CD) and **ingress** in Kubernetes.
- **Azure Container Apps** and **Azure Functions** (servers).
- **Private networks**: private endpoints, Azure Firewall, Application Gateway, Front Door.
- **SRE**: SLO/SLI, error budgets, incident management and post-mortems.
- **EndOps**: Continuous cost optimization.

## Practice with a real subscription

Everything you've done here works the same in Azure. Open a free **account**, set up **budgets and cost alerts first** and repeat the labs. And above all: automate, measure and improve a little every day. Congratulations!`,
    },
  ],
  exercises: [
    {
      id: 'e13-plataforma',
      title: 'The complete platform',
      summary: 'Infrastructure, security, CI/CD with approval, supervision and government in rg-final.',
      difficulty: 'Reto',
      minutes: 90,
      scenario: `The startup **Shop Cloud** hires you to mount its platform. Requirements:

- All in the group **rg-final** (\`project=cloud-shop\` and \`owner\` labels).
- The application (\`~/samples/app-node\`) in **App Service**, deployed ** only by a pipeline** of Azure DevOps in the project **final**.
- Phases **Build → dev → prod**, with **approval** for prod.
- The database password in **Key Vault**, read by the app with its **identity managed**.
- **Alert** of HTTP 5xx errors with mail notice.
- **Blocking** against erasing and **budget** monthly.`,
      steps: [
        { id: 'rg', title: 'Create rg-final with project=cloud-shop and owner tags', check: (c) => { const g = c.rg('rg-final'); if (!g) return 'There is no rg-final.'; return (g.tags?.project !== undefined ? g.tags.project === 'cloud-shop' : g.tags?.proyecto === 'tienda-nube') && (g.tags?.owner ?? g.tags?.propietario) ? true : 'rg-final requires project=cloud-shop and owner=<your name>.'; } },
        { id: 'iac', title: 'Create infrastructure (plan + web app) with a ARM/Bicep implementation in rg-final', check: (c) => (c.s.deployments.some((d) => d.resourceGroup.toLowerCase() === 'rg-final' && d.provisioningState === 'Succeeded') && c.site('rg-final') ? true : 'You need a correct implementation (az deployment group create) that creates the web app in rg-final.') },
        { id: 'kv', title: 'Key Vault with the secret DbPassword and the app reading it by reference to your identity', check: (c) => { const site = c.site('rg-final'); if (!site) return false; if (!c.one(T.kv, c.inRg('rg-final'))) return 'There is no Key Vault in rg-final.'; return kvRefResolved(site) ? true : 'The app does not have any Key Vault reference that is resolved.'; } },
        { id: 'repo', title: 'Final project in Azure DevOps with app code and main protected (≥1 reviewer)', check: (c) => { const p = fp(c); if (!p) return 'There is no final project in Azure DevOps.'; const r = p.repos.find((x) => Object.keys(x.branches).length); if (!r) return 'The final project repository is empty.'; return (r.policies?.minReviewers ?? 0) >= 1 ? true : 'Protects main with at least one reviewer.'; } },
        { id: 'sc', title: 'Azure Resource Manager service connection limited to rg-final', check: (c) => (fp(c)?.serviceConnections.some((s) => s.type === 'azurerm' && scLimitedTo(c, s, 'rg-final')) ? true : 'There is no service connection with rg-final scope in the final project.') },
        { id: 'pipeline', title: 'Pipeline with at least 3 phases (Build, Dev, Prod) and approval in the prod environment', check: (c) => { const p = fp(c); if (!p) return false; const env = p.environments.find((e) => e.name.toLowerCase() === 'prod'); if (!env?.requireApproval) return 'The prod environment should require approval.'; return runs(c, p).some((r) => r.stages.length >= 3) ? true : 'There is still no execution with 3 phases or more.'; } },
        { id: 'release', title: 'A complete and approved execution that deploys the app in rg-final', check: (c) => { const p = fp(c); const ok = runs(c, p).some((r) => okRun(r) && r.stages.some((s) => s.approval?.status === 'approved')); if (!ok) return 'There is no correct execution with prod approval.'; const site = c.site('rg-final'); return site && site.data?.content?.by === 'VSTS' && c.httpOk(siteUrl(site)) ? true : 'The web app does not have an Azure Pipelines display that responds.'; } },
        { id: 'monitor', title: 'Http5xx alert on the web app with a group of mail actions', check: (c) => { const site = c.site('rg-final'); const rule = c.one(T.alert, (r) => c.inRg('rg-final')(r) && /Http5xx/i.test(r.properties.criteria?.allOf?.[0]?.metricName ?? '') && String(r.properties.scopes?.[0] ?? '').toLowerCase() === site?.id.toLowerCase()); return rule && (rule.properties.actions ?? []).length ? true : 'There is a missing Http5xx alert rule on the web app with a group of actions.'; } },
        { id: 'gov', title: 'CanNotDelete lock in rg-final and monthly budget', check: (c) => (c.s.locks.some((l) => l.level === 'CanNotDelete' && l.scope.toLowerCase().endsWith('/resourcegroups/rg-final')) ? (c.s.budgets.length ? true : 'Create a monthly budget.') : 'rg-final does not have a CanNotDelete lock.') },
      ],
      solution: `A possible complete solution (adapt it to your names):

\`\`\`bash
# 1. Resource group and infrastructure as code
az group create -n rg-final -l westeurope --tags project=cloud-shop owner={{name}}
az deployment group create -g rg-final -f ~/samples/bicep/main.bicep -p entorno=prod
APP=$(az webapp list -g rg-final --query "[0].name" -o tsv)

# 2. Secrets with managed identity
KV=kv-final-$RANDOM
az keyvault create -g rg-final -n $KV --enable-rbac-authorization true
az role assignment create --assignee $(az ad signed-in-user show --query id -o tsv) --role "Key Vault Secrets Officer" --scope $(az keyvault show -n $KV --query id -o tsv)
az keyvault secret set --vault-name $KV -n DbPassword --value "Pr0d-S3cr3t!"
PID=$(az webapp identity assign -g rg-final -n $APP --query principalId -o tsv)
az role assignment create --assignee $PID --role "Key Vault Secrets User" --scope $(az keyvault show -n $KV --query id -o tsv)
az webapp config appsettings set -g rg-final -n $APP --settings "DB_PASSWORD=@Microsoft.KeyVault(SecretUri=https://$KV.vault.azure.net/secrets/DbPassword/)"

# 3. Azure DevOps
az devops project create --name final
az devops configure --defaults project=final
az repos import create --git-source-url https://github.com/azure-lab/app-node --repository final
\`\`\`
In the DevOps portal: \`sc-azure-lab\` service connection with scope **rg-final**, environment **prod** with approval, and in the repository edits \`azure-pipelines.yml\`: set \`webAppName\` and adds a \`DeployProd\` phase with \`environment: prod\` (as at level 11). Create the pipeline, run it and approve prod. Then protect main with 1 reviewer.

\`\`\`bash
# 4. Monitoring and governance
az monitor action-group create -g rg-final -n ag-final --short-name final --action email admin $(az account show --query user.name -o tsv)
az monitor metrics alert create -g rg-final -n errores-5xx --scopes $(az webapp show -g rg-final -n $APP --query id -o tsv) --condition "total Http5xx > 5" --window-size 5m --action ag-final
az lock create -n no-borrar -g rg-final --lock-type CanNotDelete
az consumption budget create -n presupuesto-final --amount 100 --category cost --time-grain monthly --start-date 2026-01-01 --end-date 2027-12-31 --thresholds 80 100 --contact-emails $(az account show --query user.name -o tsv)
\`\`\``,
      wrapUp: 'You\'ve built a platform with IAC, CI/CD with approvals, passwordless secrets, supervision and government. That\'s exactly the job of an engineer DevOps.',
    },
    {
      id: 'e13-k8s-cicd',
      title: 'Extra challenge — Deploy a container to AKS with CI/CD',
      summary: 'A pipeline that builds the image in ACR (Docker@2) and deploys it in AKS (KubernetesManifest@1).',
      difficulty: 'Reto',
      minutes: 60,
      scenario: 'Cloud Store wants to migrate to Kubernetes. Create a pipeline that, in each push, builds the image with the number of build as a label, uploads it to ACR and updates the AKS Deployment.',
      steps: [
        { id: 'infra', title: 'ACR and AKS (with AcrPull) in rg-final-k8s', check: (c) => { const acr = c.one(T.acr, c.inRg('rg-final-k8s')); const aks = c.one(T.aks, c.inRg('rg-final-k8s')); if (!acr || !aks) return 'You need a ACR and a AKS in rg-final-k8s.'; const kp = kubeletPrincipal(aks); return kp && c.hasRole(kp.objectId, 'AcrPull', acr.name) ? true : 'The cluster doesn\'t have AcrPull on the record.'; } },
        { id: 'sc', title: 'Service connections of Docker Registry (ACR) and Kubernetes (AKS) in the final project', check: (c) => { const p = fp(c); if (!p) return 'There is no final project.'; const types = new Set(p.serviceConnections.map((s) => s.type)); return types.has('dockerregistry') && types.has('kubernetes') ? true : 'The Docker Registry and/or Kubernetes connections are missing.'; } },
        { id: 'yaml', title: 'A YAML with Docker@2 and KubernetesManifest@1 tasks', check: (c) => { const p = fp(c); const r = p?.repos.find((x) => Object.keys(x.branches).length); const tree = r ? r.commits[r.branches[r.defaultBranch]]?.tree ?? {} : {}; return Object.entries(tree).some(([k, v]) => /\.ya?ml$/.test(k) && /Docker@2/.test(v) && /KubernetesManifest@1/.test(v)) ? true : 'No main YAML uses Docker@2 and KubernetesManifest@1.'; } },
        { id: 'image', title: 'Pipeline uploads to ACR an image labeled with build number', check: (c) => { const acr = c.one(T.acr, c.inRg('rg-final-k8s')); const p = fp(c); const ids = new Set((p?.runs ?? []).map((r) => r.id)); return Object.values<any>(acr?.data?.repos ?? {}).some((repo) => Object.keys(repo.tags ?? {}).some((t) => ids.has(t))) ? true : 'The ACR does not have any images tagged with the id of a pipeline execution.'; } },
        { id: 'deploy', title: 'The AKS Deployment executes that image with all pods in Running', check: (c) => { const aks = c.one(T.aks, c.inRg('rg-final-k8s')); const p = fp(c); if (!aks || !p) return false; const k = c.kube(aks); const ids = new Set(p.runs.map((r) => r.id)); const d = k.deployments.find((x) => x.template.containers.some((ct) => ids.has(ct.image.split(':').pop() ?? ''))); if (!d) return 'No Deployment uses an image with the tag of an execution.'; const pods = k.pods.filter((x) => x.owner?.name.startsWith(d.meta.name + '-') && x.status !== 'Terminating'); return pods.length && pods.every((x) => x.status === 'Running') ? true : 'Deployment pods aren\'t all in Running yet.'; } },
      ],
      solution: `\`\`\`bash
az group create -n rg-final-k8s -l westeurope
ACR=acrfinal$RANDOM
az acr create -g rg-final-k8s -n $ACR --sku Basic
az aks create -g rg-final-k8s -n aks-final --node-count 2 --generate-ssh-keys --attach-acr $ACR
\`\`\`
In the **final** project, create \`sc-acr\` (Docker Registry → your ACR) and \`sc-aks\` (Kubernetes → aks-final). In the repository, adjust \`k8s/deployment.yaml\` with \`image: <ACR>.azurecr.io/app-node:v1\` and add \`k8s-pipeline.yml\`:

\`\`\`yaml
trigger:
- main

pool:
  vmImage: ubuntu-latest

variables:
  acr: '<ACR>.azurecr.io'

stages:
- stage: Build
  jobs:
  - job: Imagen
    steps:
    - task: Docker@2
      inputs:
        command: buildAndPush
        containerRegistry: 'sc-acr'
        repository: 'app-node'
        Dockerfile: '**/Dockerfile'
        tags: '$(Build.BuildId)'
    - publish: '$(Build.SourcesDirectory)/k8s'
      artifact: manifiestos

- stage: Deploy
  dependsOn: Build
  jobs:
  - deployment: AKS
    environment: 'aks-prod'
    strategy:
      runOnce:
        deploy:
          steps:
          - task: KubernetesManifest@1
            inputs:
              action: deploy
              kubernetesServiceConnection: 'sc-aks'
              namespace: default
              manifests: |
                $(Pipeline.Workspace)/manifiestos/deployment.yaml
                $(Pipeline.Workspace)/manifiestos/service.yaml
              containers: '$(acr)/app-node:$(Build.BuildId)'
\`\`\`
Create the pipeline with \`/k8s-pipeline.yml\` and run it.`,
      wrapUp: 'You have implemented a professional-level container delivery flow: immutable image by build, private registration and declarative deployment in Kubernetes.',
    },
  ],
  quiz: [
    { q: 'On the final platform, with what identity does the application read the Key Vault password?', options: ['With your user', 'Managed identity of the web app', 'With the key to storage', 'With the service connection of the pipeline'], answer: 1, explain: 'The managed identity of the app has the role of Key Vault Secrets User and resolves the reference.' },
    { q: 'Why should the service connection be limited to rg-final?', options: ['By performance', 'For minimum privilege: if the pipeline is compromised, the damage is limited to that group', 'Because Azure DevOps demands it', 'To make it cheaper'], answer: 1, explain: 'Limiting the scope reduces the radius of impact.' },
    { q: 'What guarantees that a change does not come into production without human revision?', options: ['The CI Trigger', 'Branch directives (PR with reviewers) and approval of the prod environment', 'The budget', 'CanNotDelete Lock'], answer: 1, explain: 'Code revision in the PR and approval of deployment in the environment.' },
    { q: 'Why label the images with the build number instead of "latest"?', options: ['They\'re less busy.', 'Each display is traceable and immutable and can be turned back to a specific version', 'Kubernetes does not support latest', 'It is mandatory in ACR'], answer: 1, explain: 'A unique label by build lets you know what runs and make rollback reliable.' },
    { q: 'Which piece will alert you if the app starts returning 500 errors?', options: ['Advisor', 'A metric alert rule (Http5xx) with a group of actions', 'Azure Policy', 'The Activity Record'], answer: 1, explain: 'Metric alerts monitor signals such as Http5xx and report through action groups.' },
  ],
};

export const _l12 = { rgCheck };
