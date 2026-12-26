// Niveles 1 y 2: fundamentos de Azure, portal, Cloud Shell, Azure CLI y Bash.
import type { Level } from '../types';
import { rgCheck } from './helpers';
import type { CheckCtx } from '../checks';

// Preserve the original group name: later exercises use it as a dependency.
function learningTag(c: CheckCtx): boolean {
  const group = c.rg('rg-nivel1');
  if (!group || group.location.toLowerCase() !== 'westeurope') return false;
  const tags = group.tags ?? {};
  // An explicit English tag takes precedence over the legacy tag.
  return tags.environment !== undefined ? tags.environment.toLowerCase() === 'learning' : tags.entorno?.toLowerCase() === 'aprendizaje';
}


export const LEVEL1: Level = {
  id: 1,
  slug: 'fundamentos',
  title: 'First steps in Azure',
  subtitle: 'What is the cloud, how Azure is organized and your two tools: the portal and Cloud Shell',
  icon: 'subscription',
  skills: ['Cloud models', 'Regions', 'Subscriptions', 'Resource groups', 'Tags', 'Azure CLI'],
  lessons: [
    {
      id: 'l1-nube',
      title: 'What is the cloud and what is Azure?',
      minutes: 6,
      body: `**cloud computing** consists of using computer resources (servers, storage, databases, networks...) over the Internet, **on demand** and **paying only for what you use**. Instead of buying and maintaining servers, you "rent" them to a provider like Microsoft Azure.

## Advantages you'll see over and over again

- **Elasticity**: add or remove capacity in minutes (or automatically).
- **Pay as you go**. Deallocating a VM stops its compute charges. Storage charges can continue.
- **Global scope**: Azure has regions all over the world. You can deploy near your users.
- **Managed services**: Azure handles hardware, patches or backups, depending on service.

## IaaS, PaaS and SaaS

| Model | You manage | Azure manages | Example |
| --- | --- | --- | --- |
| **IaaS** (infrastructure) | OS, patches, software, data | Hardware, network, virtualization | Virtual machines |
| **PaaS** (platform) | Your code and your data | Everything else | App Service, Azure SQL |
| **SaaS** (software) | Only use and data | Everything else | Microsoft 365 |

The more "up" you go (IaaS → PaaS → SaaS), the less operational work you have, in exchange for less control. A good engineer DevOps chooses the right level for each piece.

## Shared responsibility model

Security is **shared**: Azure protects data centers and infrastructure; you are responsible for your data, identities, access settings and, in IaaS, the operating system. For example, if you open port 22 of a VM to all Internet with a weak password, the problem is yours, not Azure.

Regions and areas of availability

A **region** is a geographic location with one or more data centres (e.g. *West Europe* in the Netherlands or *Spain Central* in Madrid). Many regions have **available areas**: physically separated data centers within the region, to tolerate failures. In addition, each region has a **coupled region** for disaster recovery (West Europe ★ North Europe).

> In this simulator everything happens in your browser, but the names, regions, commands and errors are those of Azure. What you learn here you can use it as it is in a real subscription.`,
    },
    {
      id: 'l1-jerarquia',
      title: 'Azure hierarchy: tenant, subscriptions and resource groups',
      minutes: 7,
      body: `Everything in Azure is organized into levels. Understanding them is key to security (access permissions are inherited) and costs.

\`\`\`
Microsoft Entra ID tenant  (users, groups and applications)
└── Management groups  (optional groups of subscriptions)
    └── Subscription  (billing and access boundary)
        └── Resource group  (related resources)
            └── Resource         (VM, storage account, web app...)
\`\`\`

## Tenant

It is your directory of **Microsoft Entra ID** (formerly Azure AD). It contains the identities: users, groups and applications. In the simulator your tenant is **{{domain}}** and your user **{{upn}}**.

## Subscription

A subscription is a **billing and management boundary**. Organisations can separate costs and permissions by using different subscriptions. The two lab subscriptions are *Azure Lab - Development* and *Azure Lab - Production*.

## Resource group

A logical **container** for resources that share **lifecycle**: created, managed and eliminated together. Important rules:

- Every resource belongs to ** a single** resource group.
- A group has a region (where its metadata is stored), but its resources may be in other regions.
- **Deleting a group eliminates everything it contains.** That's why it's so useful for laboratories: one group per practice and you delete it when you finish.

## Azure Resource Manager (ARM)

All requests (portal, CLI, PowerShell, Terraform, pipelines...) go through **Azure Resource Manager**, which authenticates, authorizes (RBAC), applies directives and locks, and records the operation in the **activity record**. That's why the tool doesn't matter: the result is the same.

Each resource has a unique **identifier** with this form:

\`\`\`
/subscriptions/<id-suscripción>/resourceGroups/<grupo>/providers/Microsoft.Storage/storageAccounts/<nombre>
\`\`\`

## Tags

Pairs \`key=value\` that you add to groups and resources to organize them: \`environment=prod\`, \`project=store\`, \`costCenter=marketing\`. They are used to filter, to distribute the invoice and in government directives.

> **Names convention**: in Azure it is common to use prefixes by type: \`rg-\` (resource group), \`vm-\`, \`vnet-\`, \`st\` (storage, without scripts), \`app-\`, \`kv-\`...It helps a lot when there are hundreds of resources.`,
    },
    {
      id: 'l1-cli',
      title: 'Cloud Shell and Azure CLI',
      minutes: 8,
      body: `The portal is comfortable to explore, but an engineer DevOps **automatizes**. For that you will use **Azure CLI** (\`az\`) from **Cloud Shell**, a Bash terminal in the browser that already has the session started with your account.

Open it with the \`>_\` icon on the top bar.

## Command structure

\`\`\`
az <grupo> [<subgrupo>] <comando> --parametro valor
\`\`\`

For example:

\`\`\`bash
az group create --name rg-demo --location westeurope
az storage account list --resource-group rg-demo
az vm start -g rg-demo -n vm-web
\`\`\`

Many parameters are short-form: \`-g\` (\`--resource-group\`), \`-n\` (\`--name\`), \`-l\` (\`--location\`), \`-o\` (\`--output\`).

## Integrated aid

You don't need to memorize anything:

\`\`\`bash
az --help
az group --help
az group create --help
az find "create virtual machine"
\`\`\`

## Output formats

By default \`az\` returns **JSON** (ideal for scripts). With \`-o\` / \`--output\` you change the format:

\`\`\`bash
az group list -o table
az group list -o tsv
az account show -o yaml
\`\`\`

## Consultations with --query (JMESPath)

\`--query\` filters and transforms JSON **before** displaying it.

\`\`\`bash
az account show --query name -o tsv
az group list --query "[].name" -o tsv
az group list --query "[?location=='westeurope'].{Name:name, Region:location}" -o table
\`\`\`

- \`[]\` runs a list, \`.name\` takes a field.
- \`[?condición]\` filters.
- \`-o tsv\` removes quotation marks: perfect to save a value in a variable.

## Your account

\`\`\`bash
az account show
az account list -o table
az account set --subscription "Azure Lab - Production"
\`\`\`

> **Tip**: Press \`Tab\` to autocomplete groups, commands and parameters of \`az\`, and \`↑\` to recover previous commands.`,
    },
  ],
  exercises: [
    {
      id: 'e1-portal-rg',
      title: 'Create your first resource group in the portal',
      summary: 'Create a resource group from the portal and tag it.',
      difficulty: 'Fácil',
      minutes: 5,
      scenario: `You will prepare the workspace for this course. Use the **portal** (not Cloud Shell) to create a resource group and label it, just like you would on your first day in a company.`,
      steps: [
        {
          id: 'rg',
          title: 'Creates the rg-nivel1 resource group in the West Europe region',
          detail: 'Portal menu → **Resource groups** → **Create**. Subscription: *Azure Lab - Development*. Region: *(Europe) West Europe*.',
          hint: 'On the home page you also have access **Create a resource** → *Resource groups*.',
          check: (c) => rgCheck(c, 'rg-nivel1', 'westeurope'),
        },
        {
          id: 'tag',
          title: 'Adds environment tag = learning',
          detail: 'Open resource group → **Tags** → name `environment`, value `learning` → **Apply**. Existing labs with `entorno=aprendizaje` are still accepted.',
          check: (c) => (learningTag(c) ? true : 'Add environment=learning to rg-nivel1 in West Europe.'),
        },
        {
          id: 'activity',
          title: 'Check the activity log of the group',
          detail: 'In the resource group, open **Activity log** to review the operations. Return to **Overview** and open **JSON view**.',
          hint: 'This step is completed when the group has its operations registered and already carries the label.',
          check: (c) => learningTag(c) && c.s.activityLog.some((e) => e.status === 'Succeeded' && e.resourceId.toLowerCase() === c.rg('rg-nivel1')?.id.toLowerCase()),
        },
      ],
      solution: `1. **Resource groups** → **Create** → name \`rg-nivel1\`, region *West Europe* → **Review and create** → **Create**.
2. In group → **Tags** → \`environment\` = \`learning\` → **Apply**.
3. **Activity log** shows "Create or update resource group" and "Update resource group tags".

In the *Review and Create* tab of the wizard you will see the equivalent command:

\`\`\`bash
az group create -n rg-nivel1 -l westeurope --tags environment=learning
\`\`\``,
      wrapUp: 'Note that the portal wizard shows you the equivalent Azure CLI command: the portal and the CLI speak with the same API (Azure Resource Manager).',
    },
    {
      id: 'e1-cli',
      title: 'Hello, Azure CLI',
      summary: 'View your account, create and delete a resource pool from Cloud Shell.',
      difficulty: 'Fácil',
      minutes: 10,
      scenario: `Now repeat the same ** without touching the portal**: everything from Cloud Shell with \`az\`. It is the basis of all automation that will come.`,
      steps: [
        {
          id: 'show',
          title: 'Show your active account with az account show',
          detail: 'Open Cloud Shell (`>_` on top bar) and run:\n\n```bash\naz account show\n```',
          check: (c) => c.ran(/^az account show/),
        },
        {
          id: 'table',
          title: 'Lists resource groups in table format',
          detail: '```bash\naz group list -o table\n```',
          check: (c) => c.ran(/az group list.*(-o|--output)\s+table/),
        },
        {
          id: 'create',
          title: 'Create rg-cli-nivel1 in North Europe with the CLI',
          detail: '```bash\naz group create --name rg-cli-nivel1 --location northeurope\n```',
          check: (c) => (c.ran(/az group create.*rg-cli-nivel1/) && c.ran(/az group create.*northeurope/) ? true : c.ran(/az group create/) ? rgCheck(c, 'rg-cli-nivel1', 'northeurope') : 'Believe it with az group create from Cloud Shell.'),
        },
        {
          id: 'query',
          title: 'Get only the names of groups with --query',
          detail: '```bash\naz group list --query "[].name" -o tsv\n```',
          hint: 'The expression `[].name` runs through the list and stays with the `name` field of each group.',
          check: (c) => c.ran(/az group list.*--query/),
        },
        {
          id: 'delete',
          title: 'Elimina rg-cli-nivel1',
          detail: '```bash\naz group delete --name rg-cli-nivel1 --yes\n```\n\nWithout `--yes`, the CLI will ask for confirmation.',
          check: (c) => (c.ran(/az group delete/) && !c.rg('rg-cli-nivel1') ? true : c.rg('rg-cli-nivel1') ? 'rg-cli-nivel1 still exists.' : 'Remove it with az group delete.'),
        },
      ],
      solution: `\`\`\`bash
az account show
az group list -o table
az group create --name rg-cli-nivel1 --location northeurope
az group list --query "[].name" -o tsv
az group delete --name rg-cli-nivel1 --yes
\`\`\``,
      wrapUp: 'You already speak to Azure from the command line! Keep `rg-nivel1`: you will use it again.',
    },
  ],
  quiz: [
    { q: 'What service model is an Azure virtual machine?', options: ['SaaS', 'PaaS', 'IaaS', 'FaaS'], answer: 2, explain: 'With a VM you manage the operating system and software: it is infrastructure as a service (IaaS).' },
    { q: 'What happens when you delete a resource group?', options: ['Only the group is deleted, the resources are transferred to another', 'The group and all its resources are eliminated', 'Azure prevents it if he has resources', 'Archived for 30 days'], answer: 1, explain: 'Removing a resource group removes all its content (unless a block prevents it).' },
    { q: 'What is the billing unit in Azure?', options: ['The tenant', 'The resource group', 'The subscription', 'The region'], answer: 2, explain: 'The invoice is generated by subscription.' },
    { q: 'What does `--query "[].name" -o tsv` do in `az group list`?', options: ['Filter groups by name', 'Returns only the names, without quotation marks', 'Change the name of groups', 'Sort by name'], answer: 1, explain: 'JMESPATH `[].name` takes the name field of each element and `-o tsv` displays it as plain text.' },
    { q: 'What service processes all management requests (portal, CLI, Terraform...)?', options: ['Azure Monitor', 'Azure Resource Manager', 'Microsoft Entra ID', 'Azure Policy'], answer: 1, explain: 'ARM is the common administration layer: it authenticates, authorizes, applies directives and registers each operation.' },
  ],
};

export const LEVEL2: Level = {
  id: 2,
  slug: 'bash',
  title: 'Linux and Bash for the cloud',
  subtitle: 'Master the terminal: files, pipes, variables and scripts that automate Azure',
  icon: 'shell',
  skills: ['File system', 'Pipes and redirects', 'Variables', 'Scripts', 'jq', 'JSON'],
  lessons: [
    {
      id: 'l2-ficheros',
      title: 'Move through the file system',
      minutes: 6,
      body: `Almost all cloud infrastructure (VMs, containers, CI agents) runs in **Linux**, and the universal tool to handle it is **Bash**. Cloud Shell is a Linux with Bash.

## Orientarte

\`\`\`bash
pwd              # ¿dónde estoy?
ls               # qué hay aquí
ls -la           # incluidos los ocultos, con permisos y tamaños
cd ~/samples     # ir a un directorio (~ es tu carpeta personal)
cd ..            # subir un nivel
tree ~/samples   # ver el árbol
\`\`\`

## Create, copy, move and delete

\`\`\`bash
mkdir -p proyectos/web       # -p crea también los directorios intermedios
touch notas.txt              # crea un fichero vacío
cp notas.txt copia.txt
mv copia.txt proyectos/
rm proyectos/copia.txt
rm -r proyectos              # borra un directorio y su contenido (¡cuidado!)
\`\`\`

## View and edit files

\`\`\`bash
cat ~/samples/README.md      # mostrar todo
head -n 5 fichero            # primeras líneas
tail -n 20 fichero           # últimas líneas
code fichero.txt             # abre el editor de Cloud Shell (Ctrl+S guarda)
\`\`\`

## Rutas

- **Absolute**: start with \`/\` → \`/home/{{user}}/samples\`
- **Related**: from where you are → \`samples/app-node\`
- \`~\` = your personal directory, \`.\` = the current one, \`..\` = the parent.

## Permisos

\`ls -l\` shows permissions such as \`-rwxr-xr--\`. The three sets of read (r), write (w) and execute (x) permissions apply to the owner, group and others. To run a script directly, you need \`x\`.

\`\`\`bash
chmod +x script.sh
./script.sh
\`\`\``,
    },
    {
      id: 'l2-tuberias',
      title: 'Pipes, redirections and variables',
      minutes: 7,
      body: `The Unix philosophy: **small tools that combine**. The output of one command can be the input of another.

## Pipes |

\`\`\`bash
cat server.js | grep GREETING          # filtra líneas
az group list -o tsv | wc -l           # cuenta grupos
ls -l | sort -k5 -n | tail -3          # los 3 ficheros más grandes
\`\`\`

## Redirections

\`\`\`bash
echo "hola" > saludo.txt     # escribe (sobrescribe)
echo "adiós" >> saludo.txt   # añade al final
az group list > grupos.json  # guarda la salida de un comando
comando 2> errores.txt       # guarda los errores (stderr)
comando > todo.txt 2>&1      # salida y errores juntos
\`\`\`

## Variables

\`\`\`bash
RG=rg-demo
LOCATION=westeurope
az group create -n $RG -l $LOCATION
echo "Creado $RG en $LOCATION"
\`\`\`

No spaces around the \`=\`. Use double quotes if the value has spaces: \`NAME="My app"\`.

## Command replacement $( )

Saves the output of a command to a variable. It is **the most used pattern** with Azure CLI:

\`\`\`bash
SUB_ID=$(az account show --query id -o tsv)
RG_ID=$(az group show -n rg-nivel1 --query id -o tsv)
echo "El id es $RG_ID"
\`\`\`

## Chain: ||

\`\`\`bash
mkdir web && cd web          # sólo entra si mkdir funcionó
az group show -n rg-x || echo "No existe"
\`\`\`

## JSON with jq

\`--query\` handles many filters. For more complex JSON transformations, use \`jq\`.

\`\`\`bash
az group list | jq '.[].name'
az group list | jq -r '.[] | select(.location=="westeurope") | .name'
\`\`\``,
    },
    {
      id: 'l2-scripts',
      title: 'Automate repetitive tasks with Bash scripts',
      minutes: 7,
      body: `A **script** is a file with commands running in order. It is the first step of automation (and the basis for many CI/CD pipelines).

\`\`\`bash
#!/bin/bash
# crear-entorno.sh — crea un grupo de recursos con etiquetas
set -e                       # para en cuanto un comando falle

RG=\${1:-rg-script}           # primer argumento o valor por defecto
LOCATION=westeurope

echo "Creando $RG en $LOCATION..."
az group create -n "$RG" -l "$LOCATION" --tags creadoPor=script -o none
echo "Listo: $(az group show -n "$RG" --query id -o tsv)"
\`\`\`

- The first line (\`#!/bin/bash\`, *shebang*) indicates the interpreter.
- \`set -e\` avoids continuing to run after an error (highly recommended in automation).
- \`$1\`, \`$2\`... are the arguments; \`\${1:-valor}\` gives a default value.

## Execute it

\`\`\`bash
chmod +x crear-entorno.sh
./crear-entorno.sh rg-pruebas
# o bien, sin permiso de ejecución:
bash crear-entorno.sh rg-pruebas
\`\`\`

## Conditions and loops

\`\`\`bash
if az group show -n "$RG" > /dev/null 2>&1; then
  echo "Ya existe"
else
  az group create -n "$RG" -l westeurope
fi

for entorno in dev test prod; do
  az group create -n "rg-app-$entorno" -l westeurope -o none
done
\`\`\`

> Scripts must be **idepotent** whenever possible: running them twice should not break anything. Many \`az ... create\` commands already are (if they exist, they update it).`,
    },
  ],
  exercises: [
    {
      id: 'e2-ficheros',
      title: 'Exploring Cloud Shell',
      summary: 'Create directories and files, and use grep, wc and pipes.',
      difficulty: 'Fácil',
      minutes: 10,
      scenario: 'You\'ve been given an example project in `~/samples`. Explore it and prepare your own working folder.',
      steps: [
        { id: 'dir', title: 'Creates the directory ~/proyectos/web', detail: '```bash\nmkdir -p ~/proyectos/web\n```', check: (c) => (c.dir('proyectos/web') ? true : 'No ~/proyectos/web.') },
        {
          id: 'html',
          title: 'Create ~/proyectos/web/index.html with a <h1> title',
          detail: 'You can use the editor (`code ~/proyectos/web/index.html`) or redirect:\n\n```bash\necho "<h1>Mi primera web en Azure</h1>" > ~/proyectos/web/index.html\n```',
          check: (c) => (/<h1/i.test(c.file('proyectos/web/index.html') ?? '') ? true : 'The file does not exist or contains a <h1> tag.'),
        },
        { id: 'wc', title: 'Count the lines of ~/samples/app-node/server.js with wc', detail: '```bash\nwc -l ~/samples/app-node/server.js\n```', check: (c) => c.ran(/\bwc\b.*-l/) },
        {
          id: 'grep',
          title: 'Find out which environment variable the app uses (GREETING) with grep',
          detail: '```bash\ngrep -rn "process.env" ~/samples/app-node\n```',
          hint: '`grep -r` recursively searches and `-n` displays the line number.',
          check: (c) => c.ran(/\bgrep\b/),
        },
        { id: 'pipe', title: 'Use a pipe: list ~/samples and count entries', detail: '```bash\nls ~/samples | wc -l\n```', check: (c) => c.ran(/\|\s*wc/) },
      ],
      solution: `\`\`\`bash
mkdir -p ~/proyectos/web
echo "<h1>Mi primera web en Azure</h1>" > ~/proyectos/web/index.html
wc -l ~/samples/app-node/server.js
grep -rn "process.env" ~/samples/app-node
ls ~/samples | wc -l
\`\`\``,
    },
    {
      id: 'e2-script',
      title: 'Your first automation script',
      summary: 'Write a script with variables that creates a resource group and run it.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'Your team creates the resource groups of each project by hand and always forget the tags. Type a reusable script.',
      steps: [
        {
          id: 'file',
          title: 'Create ~/scripts/crear-rg.sh with shebang, set -e and az group create',
          detail: 'Open it with `code ~/scripts/crear-rg.sh` (previously create the folder with `mkdir -p ~/scripts`). You must start with `#!/bin/bash`, use `set -e` and a variable for the group name.',
          hint: 'Look at the example in lesson 3 or `~/samples/scripts/crear-entorno.sh`.',
          check: (c) => {
            const f = c.file('scripts/crear-rg.sh');
            if (!f) return 'No ~/scripts/crear-rg.sh.';
            if (!f.startsWith('#!')) return 'The shebang (#!/bin/bash) is missing on the first line.';
            if (!/set -e/.test(f)) return 'Add set-e.';
            if (!/az group create/.test(f)) return 'The script must create the group with az group create.';
            if (!/\$\{?\w+/.test(f)) return 'Use at least one variable ($RG...).';
            return true;
          },
        },
        {
          id: 'tags',
          title: 'Have the script add the tag creadoPor=script',
          check: (c) => (/--tags[^\n]*creadoPor=script/.test(c.file('scripts/crear-rg.sh') ?? '') ? true : 'Add --tags creadoPor=script to the az group create script.'),
        },
        { id: 'chmod', title: 'Give him execution permission with chmod +x', detail: '```bash\nchmod +x ~/scripts/crear-rg.sh\n```', check: (c) => c.ran(/chmod\s+(\+x|[0-7]*[1357][0-7]{2}|u\+x)/) },
        {
          id: 'run',
          title: 'Execute it to create rg-script (with label)',
          detail: '```bash\n~/scripts/crear-rg.sh rg-script\n```',
          check: (c) => {
            if (!c.ran(/crear-rg\.sh/)) return 'Run the script.';
            const g = c.rg('rg-script');
            if (!g) return 'The rg-script group does not yet exist.';
            return g.tags?.creadoPor === 'script' ? true : 'rg-script exists but does not have the creadoPor=script label.';
          },
        },
      ],
      solution: `\`\`\`bash
mkdir -p ~/scripts
cat > ~/scripts/crear-rg.sh <<'EOF'
#!/bin/bash
set -e
RG=\${1:-rg-script}
LOCATION=\${2:-westeurope}
az group create -n "$RG" -l "$LOCATION" --tags creadoPor=script -o none
echo "Grupo $RG creado en $LOCATION"
EOF
chmod +x ~/scripts/crear-rg.sh
~/scripts/crear-rg.sh rg-script
\`\`\``,
      wrapUp: 'This pattern (script + variables + `set -e`) is exactly what a Azure DevOps pipeline will execute later.',
    },
    {
      id: 'e2-json',
      title: 'JSON data: --query, variables and jq',
      summary: 'Extract information from Azure and save it in variables and files.',
      difficulty: 'Media',
      minutes: 10,
      scenario: 'To automate you need to extract specific data (ids, names, IPs) from Azure\'s JSON responses.',
      steps: [
        { id: 'save', title: 'Saves the list of groups to ~/grupos.json', detail: '```bash\naz group list > ~/grupos.json\n```', check: (c) => { try { return Array.isArray(JSON.parse(c.file('grupos.json') ?? 'x')) ? true : 'grupos.json does not contain a JSON list.'; } catch { return 'No ~/grupos.json or not valid JSON.'; } } },
        { id: 'jq', title: 'Extract the names with jq', detail: '```bash\njq -r \'.[].name\' ~/grupos.json\n```', check: (c) => c.ran(/\bjq\b/) },
        {
          id: 'var',
          title: 'Save the rg-script id in a variable with $( ) and show it',
          detail: '```bash\nRG_ID=$(az group show -n rg-script --query id -o tsv)\necho $RG_ID\n```',
          check: (c) => c.ran(/=\$\(az .*--query/) || c.ran(/\w+=\$\(az\b/) ? true : 'Use VARIABLE, --query, or tsv.',
        },
        { id: 'filter', title: 'List only the groups of westeurope in table format', detail: '```bash\naz group list --query "[?location==\'westeurope\'].name" -o table\n```', check: (c) => c.ran(/az group list.*--query.*\?/) },
      ],
      solution: `\`\`\`bash
az group list > ~/grupos.json
jq -r '.[].name' ~/grupos.json
RG_ID=$(az group show -n rg-script --query id -o tsv)
echo $RG_ID
az group list --query "[?location=='westeurope'].name" -o table
\`\`\``,
      wrapUp: 'You can clean up: `az group delete -n rg-script --yes --no-wait`.',
    },
  ],
  quiz: [
    { q: 'What does `set -e` do at the beginning of a script?', options: ['Enables debug mode', 'Stop the script if a command fails', 'Exports all variables', 'Run the script as root'], answer: 1, explain: 'With set -e the script ends as soon as a command returns an error code.' },
    { q: 'What is the correct way to save a group id in a variable?', options: ['RG_ID = az group show -n rg --query id', 'RG_ID=$(az group show -n rg --query id -o tsv)', 'set RG_ID az group show', 'export $(az group show)'], answer: 1, explain: 'No spaces around = and with $( ) command replacement. -or tsv removes quotes.' },
    { q: 'What\'s the difference between > and >>?', options: ['None', '> adds and >> overwrites', '> overwrites and >> adds at the end', '>> redirects errors'], answer: 2, explain: '> creates or overwrites the file; >> adds at the end.' },
    { q: 'To run ./script.sh you need...', options: ['Execution permission (chmod +x)', 'Ser root', 'That has .exe extension', 'Compile It Before'], answer: 0, explain: 'The file needs the execution bit; you can also run it with script.sh bash.' },
    { q: '`cmd1 && cmd2` runs cmd2...', options: ['Siempre', 'Only if cmd1 fails', 'Only if cmd1 succeeds', 'In parallel with cmd1'], answer: 2, explain: '• Chain only if the previous one ended well; || Only if he failed.' },
  ],
};
