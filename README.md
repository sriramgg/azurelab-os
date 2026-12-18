# AzureLab OS

**Version 3.3.0** · [Advanced networking, AKS, monitoring and recovery exercises](docs/advanced-lab.md)

**Practise Azure administration and DevOps on a local simulator.** Create a virtual network, attach a VM, inspect its managed identity and compare the portal workflow with the equivalent CLI commands. The lab runs on your computer without an Azure subscription.

[Quick start](#quick-start) · [First lab](#first-lab) · [Kubernetes lab](docs/kubernetes-lab.md) · [DevOps release lab](docs/devops-lab.md) · [Architecture](docs/architecture.md) · [Testing](docs/testing.md) · [Troubleshooting](docs/troubleshooting.md)

![VM overview showing an Ubuntu VM with a private IP, a system-assigned identity and links to the simulated CLI](docs/images/virtual-machine.png)

The screenshot shows a practice VM in Central India. Its private IP belongs to the simulated subnet. The cost shown is an estimate inside the lab.

## What you can practise

| Area | Hands-on task |
| --- | --- |
| Compute and networking | Create a VM in an existing subnet, inspect its NIC, and compare stopping with deallocating. |
| Storage | Upload a simulated blob, switch access tiers and review replication settings. |
| Identity and governance | Enable a managed identity, assign roles, apply policy and inspect activity logs. |
| Kubernetes | Deploy nginx, recover from an image pull failure, repair a service and test ingress routes. |
| Delivery | Explore Git branches, pull requests, YAML pipelines and approvals in simulated Azure DevOps. |
| Operations | Investigate metrics, write log queries and compare estimated costs across resource groups. |

The simulator implements selected Azure behaviours. It creates local records for resources. It cannot boot guest operating systems, enforce real network policies or predict a production bill. Use practice credentials only.

## Quick start

### Windows with Docker Desktop

Use Docker Desktop in Linux container mode with Compose and Python 3.9 or later. The first build needs internet access. Node runs inside Docker.

1. Clone the repository or extract its ZIP. Open the folder containing `INSTALL_AND_START.bat`.
2. **Existing Docker users** should export their lab from **Settings → Data → Export** and close the lab tabs. Keep the existing `azlab-data` volume.
3. **First-time users only** can create the volume in PowerShell with the commands below. If you expect existing data and cannot see the volume, [check Docker first](docs/troubleshooting.md#missing-resources).
4. Double-click **INSTALL_AND_START.bat**. It builds the image, verifies a backup of existing saves and opens [localhost:8090](http://localhost:8090).
5. Use **START_LAB.bat** on later visits. Run **CHECK_STORAGE.bat** to compare Docker saves with the Windows copy.

```powershell
docker desktop start
docker info --format "{{.OSType}}"
docker volume create azlab-data
```

Check that the second command prints `linux` before creating the volume. The Windows launchers attempt to start Docker Desktop if its local engine is unavailable.

> **Upgrading from AzureLab OS 1.3?** That application used SQLite. This version uses a different data model. Keep the old database and use the [archived 1.3 code](https://github.com/sriramgg/azurelab-os/tree/archive/pre-v3-1e9a9c4) to open it. There is no automatic SQLite import.

### Node.js without Docker

Use Node.js 24 and npm. From the project root, run the following commands.

```sh
npm ci
npm run build
npm start
```

Open [localhost:8080](http://localhost:8080). This mode saves under `data/`. It does not read your Docker volume. To move a lab, export from the original instance and import through **Settings → Data** on the destination. Import replaces the corresponding state.

## First lab

In the simulator, open **Cloud Shell** from the top bar. Run these commands **inside the simulator**. A real Azure CLI session could create billable resources.

```sh
az group create -n rg-sample -l westeurope
az vm create -g rg-sample -n rg-demo -l westeurope --image Ubuntu2404 --size Standard_B1s --admin-username azureuser --storage-sku StandardSSD_LRS --generate-ssh-keys --nsg-rule SSH --assign-identity '[system]' --tags project=web
az vm identity show -g rg-sample -n rg-demo
```

Open **All resources → rg-demo → Identity**. Look for **Enabled** and the principal ID returned by the last command. Under **Tags**, verify that `project` is `web`. Save, reopen the lab and compare the ID.

## Guided learning

Open **Kubernetes → your cluster → Workloads**. The [AKS troubleshooting lab](docs/kubernetes-lab.md) walks through namespaces, deployments, services and HTTP routing. Try the wrong target port first, then trace a successful request to the selected pod.

Open **Academy → Azure DevOps release lab → Start release lab** to practise a production release. You will protect a branch, restrict access, investigate a blocked deployment and approve a release from main. The [five-step walkthrough](docs/devops-lab.md) explains the settings and expected outcomes.

On an existing Windows v3 installation, export a backup from **Settings → Data**, close the old lab tabs and run **INSTALL_AND_START.bat** from the updated folder once. Keep your existing Docker volume. Use **START_LAB.bat** for later sessions.

The Academy contains 13 levels, 43 lessons, 47 exercises and 13 quizzes. Each exercise checks your simulated state as you work. The interface defaults to English. Some upstream practice strings, help text and code comments remain in Spanish.

![Academy home with the learning path, progress and lesson topics](docs/images/academy.png)

## Updating a 3.x checkout

Export your lab from Settings and close the portal tabs. In PowerShell, open the project folder and run the following commands.

```powershell
git pull --ff-only
.\INSTALL_AND_START.bat
```

Use the existing volume. The launcher rebuilds the simulator and backs up existing saves. After upgrading, use **Settings → Data → Recovery points** to download earlier versions of your cloud or Academy progress. See [Recovery steps](docs/advanced-lab.md#6-recover-a-previous-save).

## Where saves live

| Mode | Primary store | Additional copy |
| --- | --- | --- |
| Windows launcher | Docker volume `azlab-data` mounted at `/data` | `%USERPROFILE%\AzureLabData\current` |
| Direct Docker Compose | Same external Docker volume | `local-copy/` unless `AZLAB_COPY_DIR` is set |
| Node.js | `data/` in this checkout | Optional `MIRROR_DIR` |

Open **inventory.json** in the mirror for a resource list. **nube.json** contains the simulated cloud and **academia.json** contains learning progress. The live copy follows deletions. Keep independent backups and never commit lab exports, recorded commands or secrets.

---

AzureLab OS is independent of Microsoft. Microsoft Azure and Azure DevOps are trademarks of Microsoft.
