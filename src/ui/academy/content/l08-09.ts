// Niveles 8 y 9: infraestructura como código; contenedores y Kubernetes.
import type { Level } from '../types';
import type { CheckCtx } from '../checks';
import type { Resource } from '../../../engine/types';
import { T, rgCheck } from './helpers';
import { kubeletPrincipal } from '../../../engine/services/kube';

const deps = (c: CheckCtx, rg: string) => c.s.deployments.filter((d) => d.resourceGroup.toLowerCase() === rg.toLowerCase() && new Date(d.timestamp).getTime() >= c.since - 1000);
const acr9 = (c: CheckCtx) => c.one(T.acr, c.inRg('rg-nivel9'));
const aks9 = (c: CheckCtx) => c.one(T.aks, c.inRg('rg-nivel9'));
const repoTags = (acr: Resource | undefined, repo: string): string[] => Object.keys(acr?.data?.repos?.[repo]?.tags ?? {});

function appDeployment(c: CheckCtx) {
  const cl = aks9(c);
  if (!cl) return null;
  const k = c.kube(cl);
  const d = k.deployments.find((x) => x.meta.name === 'app-node');
  if (!d) return null;
  const pods = k.pods.filter((p) => p.owner?.name.startsWith('app-node-') && p.status !== 'Terminating');
  return { cl, k, d, pods, ready: pods.filter((p) => p.status === 'Running').length };
}

export const LEVEL8: Level = {
  id: 8,
  slug: 'iac',
  title: 'Infrastructure as code',
  subtitle: 'ARM, Bicep and Terraform templates: versioned, repeatable and reviewable infrastructure',
  icon: 'deployments',
  skills: ['Declarative configuration', 'ARM', 'Bicep', 'what-if', 'Terraform', 'Remote state'],
  lessons: [
    {
      id: 'l8-por-que',
      title: 'Why use infrastructure as code?',
      minutes: 6,
      body: `So far you have created resources with clicks and commands. It works, but:

- How do you create **exactly** the same environment in testing and production?
- Who changed that NSG on Tuesday, and why?
- How does a companion review a change of infrastructure ** before** applying it?

**Infrastructure as code (IaC)**: you describe the infrastructure in text files that you save in Git, check with pull requests and apply with a pipeline.

## Imperative versus declarative

| Imperative (scripts) | Declarative (IaC) |
| --- | --- |
| "Create a group, then a VNet, then..." | "I want this to exist" |
| You manage order and mistakes | The tool calculates what to do |
| Executing it twice may fail | **Impotent**: applying twice gives the same result |

## Tools in Azure

- **ARM** (JSON) plants: the native format of Azure Resource Manager.
- **Bicep**: a more readable language that is compiled to ARM. It is the option recommended by Microsoft for Azure.
- **Terraform** (HashiCorp, HCL): multicloud, with a file of **state** that records what it manages.

All three are declarative and idepotent. Any of them can be executed from a pipeline (level 11).

## Deriva (drift)

If someone changes a resource managed by IAC by hand, the code and reality cease to match. Tools detect that **deriva**: \`az deployment group what-if\` in ARM/Bicep and \`terraform plan\` in Terraform.`,
    },
    {
      id: 'l8-arm-bicep',
      title: 'ARM and Bicep templates',
      minutes: 9,
      body: `## Structure of a template ARM

\`\`\`json
{
  "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
  "contentVersion": "1.0.0.0",
  "parameters": { "prefijo": { "type": "string", "defaultValue": "stlab" } },
  "variables": { "nombre": "[concat(parameters('prefijo'), uniqueString(resourceGroup().id))]" },
  "resources": [{
    "type": "Microsoft.Storage/storageAccounts",
    "apiVersion": "2023-05-01",
    "name": "[variables('nombre')]",
    "location": "[resourceGroup().location]",
    "sku": { "name": "Standard_LRS" },
    "kind": "StorageV2"
  }],
  "outputs": { "cuenta": { "type": "string", "value": "[variables('nombre')]" } }
}
\`\`\`

Expressions between \`[ ]\` are evaluated when deploying: \`parameters()\`, \`variables()\`, \`resourceGroup()\`, \`uniqueString()\`, \`concat()\`, \`reference()\`...

## The same thing in Bicep

\`\`\`bicep
param prefijo string = 'stlab'
var nombre = '\${prefijo}\${uniqueString(resourceGroup().id)}'

resource st 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: nombre
  location: resourceGroup().location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
}

output cuenta string = st.name
\`\`\`

Shorter, self-completion and implicit dependencies (if you use \`st.id\` in another resource, Bicep knows it goes after).

## Desplegar

\`\`\`bash
az deployment group what-if -g rg-nivel8 -f main.bicep -p prefijo=stdemo   # vista previa
az deployment group create  -g rg-nivel8 -f main.bicep -p prefijo=stdemo   # aplicar
az deployment group list -g rg-nivel8 -o table
az bicep build -f main.bicep        # ver el ARM generado
\`\`\`

## Modes

- **Incremental** (default): creates and updates what is in the template; does not touch the rest.
- **Complete**: plus **delete** whatever is in the group and not in the template. Use it very carefully (and always with what-if before).

> Trick: in any resource group of the portal, **Export template** generates the ARM of what already exists (\`az group export -n <rg>\`). It is a good starting point.`,
    },
    {
      id: 'l8-terraform',
      title: 'Terraform init, plan, apply and state',
      minutes: 9,
      body: `Terraform uses \`.tf\` files in HCL. A **supplier** (\`azurerm\`) translates resources to calls to Azure's API.

\`\`\`hcl
provider "azurerm" {
  features {}
}

resource "azurerm_resource_group" "rg" {
  name     = "rg-tflab-dev"
  location = "westeurope"
}
\`\`\`

## The work cycle

\`\`\`bash
cd ~/samples/terraform
export ARM_SUBSCRIPTION_ID=$(az account show --query id -o tsv)   # azurerm 4.x lo exige
terraform init       # descarga proveedores y configura el backend
terraform plan       # qué va a cambiar (+ crear, ~ modificar, - destruir)
terraform apply      # aplicar (pide confirmación; -auto-approve en pipelines)
terraform output     # valores de salida
terraform destroy    # eliminar todo lo gestionado
\`\`\`

## The status file

Terraform saves in **terraform.tfstate** what resources it manages and its attributes. It is critical:

- Without it, Terraform "forget" the infrastructure and would try to create it again.
- May contain **secrets**.
- If two people (or pipelines) apply at the same time with different local states, they step on it.

That's why in team the state goes in a remote **backend**: a blob in an Azure storage account, with lockdown.

\`\`\`hcl
terraform {
  backend "azurerm" {
    resource_group_name  = "rg-tfstate"
    storage_account_name = "sttfstate12345"
    container_name       = "tfstate"
    key                  = "lab.terraform.tfstate"
  }
}
\`\`\`

After adding or changing the backend, run \`terraform init\` again.

## What Terraform files go to Git

| File | Git? | Why |
| --- | --- | --- |
| \`*.tf\` | Yes | It's your infrastructure as code. |
| \`.terraform.lock.hcl\` | **Yes** | Sets supplier versions, such as \`package-lock.json\` |
| \`.terraform/\` | No | Download it \`terraform init\` |
| \`terraform.tfstate\`, \`*.tfstate.backup\` | **Nunca** | Contains secrets in plain text; goes on the remote backend |
| \`*.tfvars\` | Depends | Yes if it has no secrets; secrets, with variables \`TF_VAR_\` |

> In a pipeline, the agent is a new machine in each execution: **without remote backend the status is lost** when finished. You will check at level 11.`,
    },
  ],
  exercises: [
    {
      id: 'e8-arm',
      title: 'Preview an ARM template with what-if and deploy it',
      summary: 'Previews and deploys ~/samples/arm/storage.json.',
      difficulty: 'Fácil',
      minutes: 10,
      scenario: 'You\'re going to deploy a defined storage account into a template, reviewing first what changes it will make.',
      steps: [
        { id: 'rg', title: 'Creates the rg-nivel8 Resource Group', check: (c) => rgCheck(c, 'rg-nivel8') },
        { id: 'whatif', title: 'Run what-if with ~/samples/arm/storage.json', check: (c) => c.ran(/deployment group what-if/) || 'Use az deployment group what-if -g rg-nivel8 -f ~/samples/arm/storage.json' },
        { id: 'deploy', title: 'Deploy the template (correct implementation in rg-nivel8)', check: (c) => (deps(c, 'rg-nivel8').some((d) => d.provisioningState === 'Succeeded') ? true : 'There is no recent correct implementation in rg-nivel8.') },
        { id: 'outputs', title: 'Check the implementation outputs with --query', check: (c) => c.ran(/deployment group (show|list).*--query.*outputs/) || c.ran(/deployment group show/) || 'Az deployment group test show -g rg-nivel8 -n <implementation> --query properties.outputs' },
        { id: 'export', title: 'Exports resource group template', check: (c) => c.ran(/az (group export|deployment group export)/) || 'Use az group export -n rg-nivel8 (or "Export Template" in the portal and then command).' },
      ],
      solution: `\`\`\`bash
az group create -n rg-nivel8 -l westeurope
az deployment group what-if -g rg-nivel8 -f ~/samples/arm/storage.json
az deployment group create -g rg-nivel8 -n despliegue-st -f ~/samples/arm/storage.json
az deployment group show -g rg-nivel8 -n despliegue-st --query properties.outputs
az group export -n rg-nivel8 > ~/rg-nivel8.json
\`\`\``,
    },
    {
      id: 'e8-bicep',
      title: 'Write your own Bicep',
      summary: 'A Bicep file with parameter, resource and output, displayed in Azure.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'Write from scratch a Bicep that creates a App Service plan and a web app, with the name as parameter and the URL as output. (You can be inspired by `~/samples/bicep/main.bicep`).',
      steps: [
        { id: 'file', title: 'Create ~/iac/main.bicep with at least one param, a resource and an output', check: (c) => { const f = c.file('iac/main.bicep'); if (!f) return 'No ~/iac/main.bicep.'; for (const k of ['param ', 'resource ', 'output ']) if (!f.includes(k)) return `The file is missing "${k.trim()}".`; return true; } },
        { id: 'build', title: 'Compare it to ARM with az bicep build', check: (c) => c.ran(/az bicep build/) || 'Run az bicep build -f ~/iac/main.bicep' },
        { id: 'deploy', title: 'Scroll it into rg-nivel8 and the implementation has outputs', check: (c) => { if (!c.ran(/deployment group create.*\.bicep/)) return 'Deploy the .bicep file with az deployment group create.'; return deps(c, 'rg-nivel8').some((d) => d.provisioningState === 'Succeeded' && Object.keys(d.outputs ?? {}).length) ? true : 'The implementation did not finish well or has no outputs (output).'; } },
        { id: 'site', title: 'Check that a web app has been created in rg-nivel8', check: (c) => (c.site('rg-nivel8') ? true : 'There is no web app in rg-nivel8.') },
      ],
      solution: `\`\`\`bash
mkdir -p ~/iac
cat > ~/iac/main.bicep <<'EOF'
param nombre string = 'app-bicep-\${uniqueString(resourceGroup().id)}'
param location string = resourceGroup().location

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'asp-\${nombre}'
  location: location
  sku: { name: 'B1' }
  kind: 'linux'
  properties: { reserved: true }
}

resource web 'Microsoft.Web/sites@2023-12-01' = {
  name: nombre
  location: location
  properties: {
    serverFarmId: plan.id
    siteConfig: { linuxFxVersion: 'NODE|20-lts' }
  }
}

output url string = 'https://\${web.properties.defaultHostName}'
EOF
az bicep build -f ~/iac/main.bicep
az deployment group create -g rg-nivel8 -f ~/iac/main.bicep --query properties.outputs
\`\`\``,
    },
    {
      id: 'e8-terraform',
      title: 'Remote Terraform state in Azure Storage',
      summary: 'Backend azurerm, init, plan and apply from example ~/samples/terraform.',
      difficulty: 'Difícil',
      minutes: 20,
      scenario: 'Your team is going to use Terraform. First of all, the state has to live in Azure Storage so that everyone (and the pipelines) share the same truth.',
      steps: [
        { id: 'state', title: 'Create rg-tfstate with a storage account and a tfstate container', check: (c) => { if (!c.rg('rg-tfstate')) return 'There is no rg-tfstate.'; const st = c.storage('rg-tfstate'); if (!st) return 'There is no storage account in rg-tfstate.'; return st.data?.containers?.tfstate ? true : 'The container tfstate is missing.'; } },
        { id: 'backend', title: 'Add a "zurerm" backend block to ~/samples/terraform/main.tf', check: (c) => (/backend\s+"azurerm"/.test(c.file('samples/terraform/main.tf') ?? '') || /backend\s+"azurerm"/.test(c.file('samples/terraform/backend.tf') ?? '') ? true : 'I can\'t find "zurerm" backends in either main.tf or backend.tf.') },
        { id: 'init', title: 'Run terraform init (with ARM_SUBSCRIPTION_ID exported)', check: (c) => c.ran(/terraform init/) || 'terraform init todavía no ha terminado bien.' },
        { id: 'plan', title: 'Check the plan with terraform plan', check: (c) => c.ran(/terraform plan/) || 'Run terraform plan.' },
        { id: 'apply', title: 'Apply with terraform apply and check that the status is in the blob', check: (c) => { if (!c.ran(/terraform apply/)) return 'terraform apply todavía no ha terminado bien.'; const st = c.storage('rg-tfstate'); return Object.keys(st?.data?.containers?.tfstate?.blobs ?? {}).length ? true : 'There is no status blob in the tfstate container.'; } },
        { id: 'rg', title: 'Verify that Terraform created the rg-tflab-dev group with the label creadoCon=terraform', check: (c) => (c.rg('rg-tflab-dev')?.tags?.creadoCon === 'terraform' ? true : 'There is no rg-tflab-dev labeled by Terraform.') },
      ],
      solution: `\`\`\`bash
az group create -n rg-tfstate -l westeurope
TFST=sttfstate$RANDOM
az storage account create -n $TFST -g rg-tfstate --sku Standard_LRS
az storage container create --account-name $TFST -n tfstate --auth-mode key
cd ~/samples/terraform
cat > backend.tf <<EOF
terraform {
  backend "azurerm" {
    resource_group_name  = "rg-tfstate"
    storage_account_name = "$TFST"
    container_name       = "tfstate"
    key                  = "lab.terraform.tfstate"
  }
}
EOF
export ARM_SUBSCRIPTION_ID=$(az account show --query id -o tsv)
terraform init
terraform plan
terraform apply -auto-approve
az storage blob list --account-name $TFST -c tfstate --auth-mode key -o table
\`\`\``,
      wrapUp: 'Try changing a rg-tflab-dev label by hand on the portal and run `terraform plan`: you will see the drift. To clean: `terraform destroy -auto-approve`.',
    },
  ],
  quiz: [
    { q: 'What does it mean that an IAC tool is idepotent?', options: ['Which is free', 'That applying it multiple times produces the same result', 'That only works once', 'That doesn\'t need state'], answer: 1, explain: 'You can apply the same definition as many times as you want: just change what you need.' },
    { q: 'What\'s `az deployment group what-if` doing?', options: ['Deploy in test mode in another region', 'Shows the changes that deployment would make without applying them', 'Deletes the resources left over', 'Compila Bicep'], answer: 1, explain: 'what-if is the preview of ARM/Bicep, as terraform plan.' },
    { q: 'What is the risk of Complete mode in a ARM deployment?', options: ['None', 'Removes non-staff group resources', 'Does not support parameters', 'It\'s slower.'], answer: 1, explain: 'Complete leaves the group exactly as the template, deleting the rest.' },
    { q: 'Why is Terraform\'s state stored in a remote backend?', options: ['Because it\'s mandatory in azurerm', 'To share it between people and pipelines with lock and not lose it', 'To make it faster', 'To encrypt the code'], answer: 1, explain: 'A local state is lost or diverged; the remote backend is the shared source of truth.' },
    { q: 'Bicep is...', options: ['Runs in a VM', 'Compile to a ARM Template', 'Become Terraform', 'Performs in the browser'], answer: 1, explain: 'Bicep is a language that is transpiled to JSON from ARM before deploying.' },
  ],
};

export const LEVEL9: Level = {
  id: 9,
  slug: 'contenedores',
  title: 'Containers and Kubernetes',
  subtitle: 'Docker, Azure Container Registry, Container Instances and Azure Kubernetes Service',
  icon: 'aks',
  skills: ['Docker', 'Dockerfile', 'ACR', 'ACI', 'AKS', 'kubectl', 'Rolling update'],
  lessons: [
    {
      id: 'l9-docker',
      title: 'Docker: images and containers',
      minutes: 8,
      body: `A **container** pack your application with everything you need (runtime, libraries, settings) to run the same on your laptop, on a pipeline or in production. Unlike a VM, share the core of the operating system: start in seconds and take up megas, not gigas.

- **Image**: immutable template (by layer). Built from a **Dockerfile**.
- **Container**: an instance running an image.
- **Registration**: image storage (Docker Hub, **Azure Container Registry**).

## Dockerfile

\`\`\`dockerfile
FROM node:20-alpine          # imagen base
WORKDIR /app
COPY package*.json ./
RUN npm install --production
COPY . .
EXPOSE 3000
CMD ["node", "server.js"]
\`\`\`

## Basic Commands

\`\`\`bash
cd ~/samples/app-node
docker build -t app-node:v1 .
docker images
docker run -d -p 8080:3000 --name web app-node:v1
curl localhost:8080
docker logs web
docker stop web && docker rm web
\`\`\`

\`-p 8080:3000\` maps port 8080 on the host to port 3000 in the container.

## .dockerignore: what does not enter the image

\`COPY . .\` copies the build context except for files excluded in \`.dockerignore\`. Exclude \`.env\`, \`.git\` and \`node_modules\` to avoid shipping secrets, repository history and local dependencies.

\`\`\`text
node_modules
.git
.env
*.zip
\`\`\`

Two more rules: never put secrets in \`ENV\` or \`ARG\` of the Dockerfile (see \`docker history\`), and remember that a file copied into a layer is still in the image even if you delete it in a back layer.

## Tags

Use version tags like \`app-node:v1\` and \`app-node:v2\`. Avoid \`latest\` in production. Tag builds with a build number or commit hash so you can identify the running version.`,
    },
    {
      id: 'l9-acr-aci',
      title: 'Azure Container Registry and Container Instances',
      minutes: 7,
      body: `## Azure Container Registry (ACR)

Your private image log, integrated with Entra ID.

\`\`\`bash
az acr create -g rg-nivel9 -n acr{{user}}01 --sku Basic
# Opción A: construir en la nube (no necesitas Docker local)
az acr build -r acr{{user}}01 -t app-node:v1 ~/samples/app-node
# Opción B: construir en local y subir
az acr login -n acr{{user}}01
docker tag app-node:v1 acr{{user}}01.azurecr.io/app-node:v1
docker push acr{{user}}01.azurecr.io/app-node:v1
az acr repository list -n acr{{user}}01 -o table
\`\`\`

Roles: **AcrPull** (download), **AcrPush** (upload). The **user administrator** (\`--admin-enabled true\`) is a shared credential: comfortable for testing, not recommended in production.

## Azure Container Instances (ACI)

The fastest way to run a container in Azure: without VMs or orchestrator, you pay per second.

\`\`\`bash
az acr update -n acr{{user}}01 --admin-enabled true
PASS=$(az acr credential show -n acr{{user}}01 --query "passwords[0].value" -o tsv)
az container create -g rg-nivel9 -n aci-app --image acr{{user}}01.azurecr.io/app-node:v1 \\
  --registry-login-server acr{{user}}01.azurecr.io --registry-username acr{{user}}01 --registry-password $PASS \\
  --ports 3000 --dns-name-label app{{user}} --ip-address Public
az container show -g rg-nivel9 -n aci-app --query ipAddress.fqdn -o tsv
az container logs -g rg-nivel9 -n aci-app
\`\`\`

ACI is ideal for spot tasks, testing and batch work. For applications with multiple replicas, scaling and updates without falling, you will use Kubernetes.`,
    },
    {
      id: 'l9-aks',
      title: 'Kubernetes and AKS',
      minutes: 10,
      body: `**Kubernetes** orchestra containers: divides them between **nodes**, restarts them if they fail, scales them and updates them without falling. **AKS** is Kubernetes managed: Azure manages the control plane and you only pay for nodes.

## Main objects

| Objeto | What is it? |
| --- | --- |
| **Pod** | One or more containers running together (minimum unit) |
| **Deployment** | Declare how many replicas of a pod you want and with what image; manage updates |
| **ReplicaSet** | Creates the Deployment to keep N pods from a version |
| **Service** | IP/stable name for a set of pods. \`LoadBalancer\` gives them a public IP |
| **Namespace** | Logical separation within the cluster |

## Create the cluster and connect

\`\`\`bash
az aks create -g rg-nivel9 -n aks-lab --node-count 2 --generate-ssh-keys --attach-acr acr{{user}}01
az aks get-credentials -g rg-nivel9 -n aks-lab
kubectl get nodes
\`\`\`

\`--attach-acr\` grants the kubelet identity the **AcrPull** role. Without pull access to a private registry, pods may report **ErrImagePull** or **ImagePullBackOff**.

## Declarative deployment

\`\`\`bash
kubectl apply -f ~/samples/app-node/k8s/      # deployment.yaml + service.yaml
kubectl get deployments,pods,services
kubectl describe pod <pod>                     # eventos: ¿por qué no arranca?
kubectl logs <pod>
\`\`\`

## Update and go back

\`\`\`bash
kubectl set image deployment/app-node app-node=acr{{user}}01.azurecr.io/app-node:v2
kubectl rollout status deployment/app-node
kubectl rollout history deployment/app-node
kubectl rollout undo deployment/app-node
kubectl scale deployment/app-node --replicas=4
\`\`\`

The **rolling update** creates new pods and removes the old ones gradually: users do not notice the change.`,
    },
  ],
  exercises: [
    {
      id: 'e9-docker',
      title: 'Containerise an application and push it to ACR',
      summary: 'Use docker build and docker run to test locally, then push to Azure Container Registry.',
      difficulty: 'Media',
      minutes: 15,
      scenario: 'The Node.js app is going to move into containers. Build the image, try it in local and publish it in a private register.',
      steps: [
        { id: 'build', title: 'Build the image app-node:v1 with docker build in ~/samples/app-node', check: (c) => c.ran(/docker build/) || 'Run docker build -t app-node:v1. inside ~/samples/app-node' },
        { id: 'run', title: 'Runs a container publishing port 3000 in 8080', check: (c) => (c.s.docker.containers.some((x) => x.status === 'running' && x.ports.some((p) => p.container === 3000)) ? true : 'There is no container in execution with the port 3000 published.') },
        { id: 'curl', title: 'Try the app with localhost curl:8080', check: (c) => c.ran(/curl .*localhost/) || 'Haz curl localhost:8080' },
        { id: 'acr', title: 'Create a container record in rg-nivel9', check: (c) => (rgCheck(c, 'rg-nivel9') === true ? (acr9(c) ? true : 'There is no ACR in rg-nivel9.') : rgCheck(c, 'rg-nivel9')) },
        { id: 'push', title: 'Publish the image app-node:v1 in the ACR (az acr build or docker push)', check: (c) => (repoTags(acr9(c), 'app-node').includes('v1') ? true : 'The app-node:v1 repository is not yet in the registry.') },
      ],
      solution: `\`\`\`bash
cd ~/samples/app-node
docker build -t app-node:v1 .
docker run -d -p 8080:3000 --name web app-node:v1
curl localhost:8080
az group create -n rg-nivel9 -l westeurope
ACR=acr$RANDOM
az acr create -g rg-nivel9 -n $ACR --sku Basic
az acr build -r $ACR -t app-node:v1 .
az acr repository show-tags -n $ACR --repository app-node -o table
\`\`\``,
    },
    {
      id: 'e9-aci',
      title: 'Run the container in Azure Container Instances',
      summary: 'A public container in seconds, with the image of your ACR.',
      difficulty: 'Media',
      minutes: 10,
      scenario: 'You need a public demo of the app in five minutes. Container Installs is perfect.',
      steps: [
        { id: 'admin', title: 'Enables ACR administrator user (only for this test)', check: (c) => (acr9(c)?.properties.adminUserEnabled ? true : 'ACR administrator user is disabled.') },
        { id: 'aci', title: 'Create the aci-app instance with the image of the ACR, IP public and port 3000', check: (c) => { const a = c.one(T.aci, (r) => c.inRg('rg-nivel9')(r)); if (!a) return 'There is no container instance in rg-nivel9.'; return /azurecr\.io\/app-node/.test(a.properties.containers?.[0]?.properties?.image ?? '') ? true : 'The instance must use the app-node image of your ACR.'; } },
        { id: 'http', title: 'Opens the app (http://<IP or FQDN>:3000) and checks that it responds', check: (c) => { const a = c.one(T.aci, c.inRg('rg-nivel9')); const ip = a?.properties.ipAddress?.ip; return ip && c.httpOk(`http://${ip}:3000`) ? true : 'The instance is still not responding at port 3000.'; } },
        { id: 'logs', title: 'Check your records with az container logs', check: (c) => c.ran(/az container logs/) || 'Use az container logs -g rg-nivel9 -n aci-app' },
      ],
      solution: `\`\`\`bash
ACR=$(az acr list -g rg-nivel9 --query "[0].name" -o tsv)
az acr update -n $ACR --admin-enabled true
PASS=$(az acr credential show -n $ACR --query "passwords[0].value" -o tsv)
az container create -g rg-nivel9 -n aci-app --image $ACR.azurecr.io/app-node:v1 --registry-login-server $ACR.azurecr.io --registry-username $ACR --registry-password $PASS --ports 3000 --ip-address Public --dns-name-label app$RANDOM
IP=$(az container show -g rg-nivel9 -n aci-app --query ipAddress.ip -o tsv)
curl http://$IP:3000
az container logs -g rg-nivel9 -n aci-app
\`\`\``,
    },
    {
      id: 'e9-aks',
      title: 'Deploy to Azure Kubernetes Service',
      summary: 'AKS cluster with access to the ACR, 2-repeat Deployment and Service LoadBalancer.',
      difficulty: 'Difícil',
      minutes: 20,
      scenario: 'The app needs high availability and upgrades without falling. Spread it in AKS with two replicas behind a load balancer.',
      steps: [
        { id: 'aks', title: 'Create a AKS cluster in rg-nivel9 and get your credentials', check: (c) => (aks9(c) ? (c.ran(/aks get-credentials/) ? true : 'Run az aks get-credentials to configure kubectl.') : 'There is no AKS cluster in rg-nivel9.') },
        { id: 'acrpull', title: 'Allow the cluster to download images from your ACR (AcrPull)', check: (c) => { const cl = aks9(c); const acr = acr9(c); const kp = cl && kubeletPrincipal(cl); return kp && acr && c.hasRole(kp.objectId, 'AcrPull', acr.name) ? true : 'The cluster identity does not have AcrPull in the registry (use --attach-acr).'; } },
        { id: 'manifest', title: 'Edit ~/samples/app-node/k8s/deployment.yaml to use the image of your ACR', check: (c) => (/image:\s*\S+\.azurecr\.io\/app-node:v1/.test(c.file('samples/app-node/k8s/deployment.yaml') ?? '') && !(c.file('samples/app-node/k8s/deployment.yaml') ?? '').includes('<TU_ACR>') ? true : 'The manifest still uses <TU_ACR> or does not point to your record.') },
        { id: 'deploy', title: 'Apply manifests and get 2 pods of app-node in Running', check: (c) => { const a = appDeployment(c); if (!a) return 'There is no Deployment app-node in the cluster.'; return a.ready >= 2 ? true : `Pods ready: ${a.ready}/2. Check kubectl get pods and kubectl describe pod.`; } },
        { id: 'svc', title: 'Check that the Service LoadBalancer has external IP and the app responds', check: (c) => { const a = appDeployment(c); const svc = a?.k.services.find((x) => x.type === 'LoadBalancer' && x.externalIP); return svc && c.httpOk(`http://${svc.externalIP}:${svc.ports[0]?.port ?? 80}`) ? true : 'The service does not yet have external IP or does not respond.'; } },
      ],
      solution: `\`\`\`bash
ACR=$(az acr list -g rg-nivel9 --query "[0].name" -o tsv)
az aks create -g rg-nivel9 -n aks-lab --node-count 2 --generate-ssh-keys --attach-acr $ACR
az aks get-credentials -g rg-nivel9 -n aks-lab
sed -i "s/<TU_ACR>/$ACR/" ~/samples/app-node/k8s/deployment.yaml
kubectl apply -f ~/samples/app-node/k8s/
kubectl get pods -w
kubectl get service app-node
curl http://$(kubectl get service app-node -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
\`\`\``,
      wrapUp: 'Try removing the AcrPull role (or displaying an image that does not exist) and observe ErrImagePull → ImagePullBackOff with `kubectl describe pod`: it is one of the most common errors in AKS.',
    },
    {
      id: 'e9-rollout',
      title: 'Rolling updates and rollbacks',
      summary: 'Post the v2, update the Deployment without falling and go back.',
      difficulty: 'Difícil',
      minutes: 15,
      scenario: 'Release version 2 with a rolling update and practice turning back in case something fails in production.',
      steps: [
        { id: 'v2', title: 'Publish app-node:v2 on the ACR (change message before server.js)', check: (c) => (repoTags(acr9(c), 'app-node').includes('v2') ? true : 'Registration does not yet have app-node:v2.') },
        { id: 'set', title: 'Update the Deployment to the image v2 (kubectl set image or apply)', check: (c) => { const a = appDeployment(c); return a?.d.template.containers.some((x) => x.image.endsWith(':v2')) || (a?.d.history ?? []).some((h) => h.images.includes(':v2')) ? true : 'The Deployment has not yet used the v2 image.'; } },
        { id: 'status', title: 'Continue deployment with kubectl rollut status', check: (c) => c.ran(/kubectl rollout status/) || 'Runs kubectl rollut status deployment/app-node' },
        { id: 'undo', title: 'Go back to the previous version with kubectl rollout undo', check: (c) => { if (!c.ran(/kubectl rollout undo/)) return 'Run kubectl rollut undo deployment/app-node'; const a = appDeployment(c); return a && a.d.template.containers.every((x) => x.image.endsWith(':v1')) ? true : 'The Deployment has not returned to v1.'; } },
      ],
      solution: `\`\`\`bash
ACR=$(az acr list -g rg-nivel9 --query "[0].name" -o tsv)
cd ~/samples/app-node
sed -i 's/Hola desde Azure Lab v1/Hola desde Azure Lab v2/' server.js
az acr build -r $ACR -t app-node:v2 .
kubectl set image deployment/app-node app-node=$ACR.azurecr.io/app-node:v2
kubectl rollout status deployment/app-node
kubectl rollout history deployment/app-node
kubectl rollout undo deployment/app-node
\`\`\``,
      wrapUp: 'When you finish the level, stop the cluster (`az aks stop`) or delete rg-nivel9 so you don\'t accumulate cost.',
    },
  ],
  quiz: [
    { q: 'Your Dockerfile makes `COPY . .` and you don\'t have `.dockerignore`. What enters the image?', options: ['Only the code', 'All directory: also .env, .git and node_modules', 'Nothing until you do docker push', 'Only the versioned in Git'], answer: 1, explain: 'docker build copia todo el contexto salvo lo que diga .dockerignore; y un secreto copiado queda en una capa aunque lo borres después.' },
    { q: 'What is the main difference between a container and a VM?', options: ['The container includes its own SO core', 'The container shares the host core and is much lighter', 'The VM starts faster', 'No difference.'], answer: 1, explain: 'Containers share the kernel: start in seconds and occupy little.' },
    { q: 'Your pods show ImagePullBackOff with an image of ACR. More likely?', options: ['Memory Missing', 'The cluster does not have AcrPull permission over the record (or image does not exist)', 'The Service is not LoadBalancer', 'The port is wrong'], answer: 1, explain: 'Without AcrPull (or with an incorrect name/tag) kubelet cannot download the image.' },
    { q: 'What object of Kubernetes gives a stable public IP to a set of pods?', options: ['Pod', 'ReplicaSet', 'Service type LoadBalancer', 'ConfigMap'], answer: 2, explain: 'A Service LoadBalancer creates a public IP in Azure that distributes traffic between pods.' },
    { q: 'What\'s `az acr build` doing?', options: ['Create a record', 'Build the image in the cloud and upload it to the registry', 'Deploy in AKS', 'Download an image'], answer: 1, explain: 'ACR Tasks builds the image without needing local Docker.' },
    { q: 'What\'s `kubectl rollout undo` for?', options: ['Delete Deployment', 'Back to previous review of the Deployment', 'Restart nodes', 'Cancel a pod'], answer: 1, explain: 'Returns the Deployment to the template of the previous revision.' },
  ],
};
