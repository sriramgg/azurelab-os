// Ficheros iniciales del Cloud Shell (directorio home del usuario).
import type { FsDir, FsNode } from './types';

export const SAMPLE_FILES: Record<string, string> = {
  'README.md': `# Welcome to Cloud Shell

This lab saves your home directory between sessions.

Try these commands
  az --help                Show Azure CLI help
  az group list -o table   List resource groups
  ls ~/samples             Find sample projects
  code <file>              Open the built-in editor
  help                     List available commands

Sample folders
  samples/web-estatica   Static website for Storage or App Service
  samples/app-node       Node.js app, Dockerfile, Kubernetes manifests and pipeline
  samples/arm            ARM templates
  samples/bicep          Bicep templates
  samples/terraform      Terraform configuration
  samples/scripts        Azure CLI automation scripts
`,
  'samples/web-estatica/index.html': `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>My first site on Azure</title>
</head>
<body>
  <h1>Hello from Azure Storage!</h1>
  <p>This page is hosted as a static website.</p>
</body>
</html>
`,
  'samples/web-estatica/404.html': `<!DOCTYPE html>
<html lang="en"><body><h1>404 - Page not found</h1></body></html>
`,
  'samples/app-node/package.json': `{
  "name": "app-node",
  "version": "1.0.0",
  "description": "Sample app for Azure Lab",
  "main": "server.js",
  "scripts": {
    "start": "node server.js",
    "test": "node test.js"
  },
  "engines": {
    "node": ">=20"
  },
  "dependencies": {
    "dotenv": "^17.2.3",
    "express": "^4.21.2"
  }
}
`,
  'samples/app-node/package-lock.json': `{
  "name": "app-node",
  "version": "1.0.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "app-node",
      "version": "1.0.0",
      "dependencies": {
        "dotenv": "^17.2.3",
        "express": "^4.21.2"
      },
      "engines": {
        "node": ">=20"
      }
    },
    "node_modules/dotenv": {
      "version": "17.2.3",
      "resolved": "https://registry.npmjs.org/dotenv/-/dotenv-17.2.3.tgz",
      "license": "BSD-2-Clause"
    },
    "node_modules/express": {
      "version": "4.21.2",
      "resolved": "https://registry.npmjs.org/express/-/express-4.21.2.tgz",
      "license": "MIT"
    }
  }
}
`,
  'samples/app-node/.gitignore': `# Reinstall dependencies with npm ci using package-lock.json
node_modules/

# Keep local configuration and secrets out of Git
.env
.env.*
!.env.example

# Logs, generated packages and system files
npm-debug.log*
*.zip
.DS_Store
`,
  'samples/app-node/server.js': `// Load .env for local development. In Azure, use App Settings to supply environment
// variables. Exclude .env from your deployment package.
require('dotenv').config();
const express = require('express');
const app = express();
const port = process.env.PORT || 3000;

// Change this message, redeploy and check the result with curl.
const message = process.env.GREETING || "Hello from Azure Lab v1";

app.get('/', (req, res) => {
  res.send(\`<h1>\${message}</h1><p>Environment: \${process.env.APP_ENV || 'local'}</p>\`);
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.listen(port, () => console.log(\`Server listening on port \${port}\`));
`,
  'samples/app-node/test.js': `// Run these checks with npm test
const fs = require('fs');
const src = fs.readFileSync('server.js', 'utf8');

if (!src.includes("/health")) {
  console.error('✖ Missing /health route');
  process.exit(1);
}
console.log('✔ Found /health route');

if (!src.includes("express")) {
  console.error('✖ The app does not use Express');
  process.exit(1);
}
console.log('✔ The app uses Express');
`,
  'samples/app-node/Dockerfile': `FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
`,
  'samples/app-node/.dockerignore': `node_modules
npm-debug.log
.git
.env
*.zip
`,
  'samples/app-node/k8s/deployment.yaml': `apiVersion: apps/v1
kind: Deployment
metadata:
  name: app-node
  labels:
    app: app-node
spec:
  replicas: 2
  selector:
    matchLabels:
      app: app-node
  template:
    metadata:
      labels:
        app: app-node
    spec:
      containers:
        - name: app-node
          image: <YOUR_ACR>.azurecr.io/app-node:v1
          ports:
            - containerPort: 3000
          env:
            - name: APP_ENV
              value: "aks"
`,
  'samples/app-node/k8s/service.yaml': `apiVersion: v1
kind: Service
metadata:
  name: app-node
spec:
  type: LoadBalancer
  selector:
    app: app-node
  ports:
    - port: 80
      targetPort: 3000
`,
  'samples/app-node/azure-pipelines.yml': `trigger:
  branches:
    include:
      - main

pool:
  vmImage: ubuntu-latest

variables:
  webAppName: '<WEB_APP_NAME>'
  azureSubscription: 'sc-azure-lab'

stages:
  - stage: Build
    displayName: 'Build and test'
    jobs:
      - job: Build
        steps:
          - task: NodeTool@0
            inputs:
              versionSpec: '20.x'
          - script: |
              npm install
              npm test
            displayName: 'Install dependencies and run tests'
          - task: ArchiveFiles@2
            inputs:
              rootFolderOrFile: '$(System.DefaultWorkingDirectory)'
              includeRootFolder: false
              archiveType: zip
              archiveFile: '$(Build.ArtifactStagingDirectory)/app.zip'
          - publish: '$(Build.ArtifactStagingDirectory)/app.zip'
            artifact: drop

  - stage: Deploy
    displayName: 'Deploy to App Service'
    dependsOn: Build
    jobs:
      - deployment: DeployWeb
        environment: 'dev'
        strategy:
          runOnce:
            deploy:
              steps:
                - task: AzureWebApp@1
                  inputs:
                    azureSubscription: '$(azureSubscription)'
                    appType: webAppLinux
                    appName: '$(webAppName)'
                    package: '$(Pipeline.Workspace)/drop/app.zip'
`,
  'samples/arm/storage.json': `{
  "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
  "contentVersion": "1.0.0.0",
  "parameters": {
    "prefijo": {
      "type": "string",
      "defaultValue": "stlab",
      "maxLength": 11
    },
    "sku": {
      "type": "string",
      "defaultValue": "Standard_LRS",
      "allowedValues": ["Standard_LRS", "Standard_GRS", "Standard_ZRS"]
    },
    "location": {
      "type": "string",
      "defaultValue": "[resourceGroup().location]"
    }
  },
  "variables": {
    "nombreCuenta": "[toLower(concat(parameters('prefijo'), uniqueString(resourceGroup().id)))]"
  },
  "resources": [
    {
      "type": "Microsoft.Storage/storageAccounts",
      "apiVersion": "2023-05-01",
      "name": "[variables('nombreCuenta')]",
      "location": "[parameters('location')]",
      "sku": { "name": "[parameters('sku')]" },
      "kind": "StorageV2",
      "properties": {
        "minimumTlsVersion": "TLS1_2",
        "supportsHttpsTrafficOnly": true,
        "allowBlobPublicAccess": false
      },
      "tags": { "entorno": "dev", "creadoCon": "ARM" }
    }
  ],
  "outputs": {
    "nombreCuenta": {
      "type": "string",
      "value": "[variables('nombreCuenta')]"
    },
    "endpointBlob": {
      "type": "string",
      "value": "[reference(resourceId('Microsoft.Storage/storageAccounts', variables('nombreCuenta'))).primaryEndpoints.blob]"
    }
  }
}
`,
  'samples/arm/storage.parameters.json': `{
  "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#",
  "contentVersion": "1.0.0.0",
  "parameters": {
    "prefijo": { "value": "stprod" },
    "sku": { "value": "Standard_GRS" }
  }
}
`,
  'samples/bicep/main.bicep': `@description('Deployment environment')
@allowed([
  'dev'
  'prod'
])
param entorno string = 'dev'

param location string = resourceGroup().location
param prefijo string = 'lab'

var sufijo = uniqueString(resourceGroup().id)

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'asp-\${prefijo}-\${entorno}'
  location: location
  sku: {
    name: entorno == 'prod' ? 'S1' : 'B1'
  }
  kind: 'linux'
  properties: {
    reserved: true
  }
}

resource web 'Microsoft.Web/sites@2023-12-01' = {
  name: 'app-\${prefijo}-\${entorno}-\${sufijo}'
  location: location
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      linuxFxVersion: 'NODE|20-lts'
      appSettings: [
        {
          name: 'APP_ENV'
          value: entorno
        }
      ]
    }
  }
  tags: {
    entorno: entorno
  }
}

output url string = 'https://\${web.properties.defaultHostName}'
`,
  'samples/terraform/main.tf': `terraform {
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

# Set the subscription ID for azurerm 4.x
#   export ARM_SUBSCRIPTION_ID=$(az account show --query id -o tsv)
provider "azurerm" {
  features {}
}

resource "random_string" "sufijo" {
  length  = 6
  special = false
  upper   = false
}

resource "azurerm_resource_group" "rg" {
  name     = "rg-\${var.prefijo}-\${var.entorno}"
  location = var.location
  tags = {
    entorno   = var.entorno
    creadoCon = "terraform"
  }
}

resource "azurerm_storage_account" "st" {
  name                     = "st\${var.prefijo}\${random_string.sufijo.result}"
  resource_group_name      = azurerm_resource_group.rg.name
  location                 = azurerm_resource_group.rg.location
  account_tier             = "Standard"
  account_replication_type = "LRS"
  tags                     = azurerm_resource_group.rg.tags
}
`,
  'samples/terraform/variables.tf': `variable "prefijo" {
  type        = string
  description = "Resource name prefix"
  default     = "tflab"
}

variable "entorno" {
  type    = string
  default = "dev"
}

variable "location" {
  type    = string
  default = "westeurope"
}
`,
  'samples/terraform/outputs.tf': `output "resource_group_id" {
  value = azurerm_resource_group.rg.id
}

output "storage_account_name" {
  value = azurerm_storage_account.st.name
}
`,
  'samples/scripts/crear-entorno.sh': `#!/bin/bash
# Create a lab environment with variables and Azure CLI
set -e
PREFIJO="demo"
LOCATION="westeurope"
RG="rg-\${PREFIJO}-script"

echo "Creating resource group $RG in $LOCATION..."
az group create --name "$RG" --location "$LOCATION" --tags entorno=dev creadoCon=script -o none

echo "Creating virtual network..."
az network vnet create -g "$RG" -n "vnet-\${PREFIJO}" --address-prefix 10.10.0.0/16 \\
  --subnet-name snet-web --subnet-prefix 10.10.1.0/24 -o none

echo "Resources in $RG:"
az resource list -g "$RG" -o table
`,
  'samples/scripts/limpiar.sh': `#!/bin/bash
# Delete resource groups with names that start with the specified prefix
PREFIJO=\${1:-rg-demo}
for rg in $(az group list --query "[?starts_with(name, '$PREFIJO')].name" -o tsv); do
  echo "Deleting $rg..."
  az group delete --name "$rg" --yes --no-wait
done
echo "Deletion requests submitted."
`,
  'clouddrive/.keep': '',
};

/** Ficheros de ejemplo añadidos después de crearse algunas nubes: se copian a las existentes si faltan. */
export const LATER_SAMPLE_FILES = ['samples/app-node/.gitignore', 'samples/app-node/package-lock.json'];

/** Añade a un home existente los ficheros indicados que no tenga (nunca sobrescribe los del usuario). */
export function addMissingFiles(root: FsDir, basePath: string, files: Record<string, string>, only: string[]) {
  for (const rel of only) {
    if (files[rel] === undefined) continue;
    const parts = [...basePath.split('/').filter(Boolean), ...rel.split('/')];
    const name = parts.pop()!;
    let cur: FsDir | null = root;
    for (const p of parts) {
      const n: FsNode | undefined = cur.c[p];
      cur = n && n.t === 'd' ? n : null;
      if (!cur) break;
    }
    // Sólo si la carpeta del ejemplo sigue existiendo y el fichero no está.
    if (cur && !cur.c[name]) cur.c[name] = { t: 'f', d: files[rel], mt: Date.now() };
  }
}

export function buildFsFromMap(files: Record<string, string>, basePath: string): FsDir {
  const root: FsDir = { t: 'd', c: {}, mt: Date.now() };
  const ensureDir = (parts: string[]): FsDir => {
    let cur = root;
    for (const p of parts) {
      if (!p) continue;
      let n = cur.c[p];
      if (!n || n.t !== 'd') {
        n = { t: 'd', c: {}, mt: Date.now() };
        cur.c[p] = n;
      }
      cur = n as FsDir;
    }
    return cur;
  };
  const baseParts = basePath.split('/').filter(Boolean);
  ensureDir(baseParts);
  for (const [rel, content] of Object.entries(files)) {
    const parts = [...baseParts, ...rel.split('/')];
    const name = parts.pop()!;
    const dir = ensureDir(parts);
    const file: FsNode = { t: 'f', d: content, mt: Date.now(), x: rel.endsWith('.sh') };
    dir.c[name] = file;
  }
  ensureDir(['tmp']);
  return root;
}
