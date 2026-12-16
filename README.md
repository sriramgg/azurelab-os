# AzureLab OS 1.3 — Cloud learning portal

One independent Azure-inspired project for learning cloud engineering, networking, DevOps, identity and operations. The interface is original. It does not reproduce the Microsoft Azure Portal pixel-for-pixel or access a real Azure subscription.

**Windows 11 / 8 GB laptop:** simulation runs on lightweight Python + SQLite + browser JavaScript. Optional real local infrastructure is separate. No Azure account, credentials or cloud charges are required for the simulator.

## Start now

1. Extract this ZIP to a normal folder.
2. Ensure Python 3.10+ is installed.
3. Double-click **start-windows.bat**. It creates a Python virtual environment and installs dependencies (internet needed for first installation).
4. After startup, open **http://127.0.0.1:8000**.
5. Use **All services** to browse 40 service types. Open a service to create resources through its multi-step wizard. Review + validate before creating. Click a resource name to open its section-by-section settings and Service operations.
6. Deploy **Guided labs** (hub/spoke), **Platform lab** (CI/CD, identity, DR, compute) and **Advanced architecture** (named Front Door + Application Gateway, AKS and static origins). All three scenarios can coexist.
7. Press Ctrl+C to stop.

### New in v1.3
- Default light engineering console with an original navy/blue color system, optional dark mode, and responsive layouts.
- Home shortcuts, recent resources, guided labs, grouped expandable navigation, searchable service catalog, and global resource/service search.
- Direct create actions and clearer local-simulation guidance. Removing simulated data entries requires user confirmation. Real local Docker actions retain explicit opt-in and server-side ownership safeguards.
- No real Azure login, charges, credentials or resource deployment. Optional local password and Docker configuration are described below; use dummy data.

### Screen fit and navigation

The workbench uses your available browser height and width rather than a fixed-size desktop canvas. The navigation toggle hides the sidebar on desktop and opens a drawer on narrow screens. Resource settings tabs and configuration forms adapt to available space; wide data tables scroll inside their panels, and the create/edit dialog keeps its action buttons visible. Use browser zoom at 100% as a starting point. Vertical scrolling is expected for long pages.

Manual PowerShell:
```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Linux/macOS:
```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

API explorer: http://127.0.0.1:8000/docs.

## Upgrade from earlier releases

Stop the previous server, back up its azurelab.db file and copy it into this release's azurelab-os folder before starting. The previous v0.3 and v1.0 resources are preserved and new operations tables are added. For Milestone 1, explicit resource groups and configuration columns are migrated. Old VMs without a subnet must be attached to one before simulation. Do not overwrite the old folder or run two versions against the same database. No database is bundled.

## Service coverage

All 40 listed types have validated, persisted configuration pages. Not every setting reproduces Azure's service implementation; some are configuration/inspection exercises.

| Area | Services and implemented learning experience |
|---|---|
| Management | Resource groups, workspace (single modeled subscription/directory), tags, inherited resource locks, activity log, cost learning credits, policy compliance |
| Networking | VNet, subnet, NSG, route table, VNet peering, Public IP, NIC, NAT Gateway, VPN Gateway, private endpoint, DNS, Load Balancer, App Gateway, Front Door |
| Compute | VM, App Service plan, App Service, Function App; modeled lifecycle; real local built-in function handlers |
| Storage/data | Storage account, simulated blob/queue/table inventories, SQL training record inventory |
| Containers | ACR training image inventory, container instance, AKS deployment/replica exercise |
| Identity/security | Entra users/groups, managed identity, role assignments, role/scope permission checks, WAF policy category testing, Key Vault dummy secret names |
| Operations | Log Analytics activity search, synthetic metrics/alert evaluation, recovery points and RTO/RPO scenario |
| DevOps | DevOps project, Git repository metadata/commit inventory, CI/CD build/scan/approval/deploy state machine, Terraform plan/apply simulation and HCL export, Ansible preview/export |

The three interactive sample scenarios create actual database resource records. Settings can be edited, dependencies protected, and operations rerun. Each field labels configuration practice versus modeled behavior. Previous release records display new schema defaults until saved; server validation runs on edits.

Read **docs/AZURE_COMPARISON.md** for an honest Azure comparison and **docs/ADVANCED_LABS.md** for the detailed setting-by-setting practice sequence.

## Optional real local runtime

Only supported real operations: start/inspect/remove an explicitly allowlisted Docker container for App Service / Container Instance (sample Nginx, not the configured runtime) or Storage Account (Azurite). A separate real execution action is required; simulated resources never provision real infrastructure automatically.

1. Install Docker Desktop for Windows from its official source and use a local Linux-container context. Ensure the daemon is running.
2. As a deliberate setup step, manually pull the image(s) you want:
```powershell
docker pull nginxinc/nginx-unprivileged:stable-alpine
docker pull mcr.microsoft.com/azure-storage/azurite:latest
```
3. Start the portal with **start-hybrid.ps1** in PowerShell (if execution policy blocks it, use the environment-variable method below; do not weaken system-wide policy). It asks for a new local password and enables Docker operations in the portal process. This is NOT an Azure password.
4. Sign in with that local password and create a resource or open a lab App Service / Storage Account. Select **Start real local sample container**, read the confirmation, and run.
5. Inspect the real container. The response includes actual loopback port mappings from Docker. Open the mapped web port, or connect an Azurite-compatible client to the three mapped ports.
6. Select **Remove real local sample container** and confirm when finished. Temporary container data is lost. The simulation record remains.

Alternative PowerShell launcher:
```powershell
$env:AZURELAB_PASSWORD = Read-Host "Choose a local password"
$env:AZURELAB_ENABLE_DOCKER = "1"
.\start-windows.bat
```
Clear these environment variables when finished. Opt-in Docker actions refuse remote contexts or host/context overrides, never pull images automatically, use fixed image names, loopback-only published ports, resource limits, no privileged mode or host filesystem mounts, and verify resource ownership. No actual Docker daemon was available in the development environment: adapter command construction and refusal paths were tested using mocks. Real container execution remains unverified on Windows.

## Additional practice files

See [docs/LOCAL_LABS.md](docs/LOCAL_LABS.md) for actual optional Terraform CLI, localhost Ansible, Azure Functions Core Tools, and local kind Kubernetes examples. These run manually on your machine; they are not automatic real AKS, Azure DevOps or Azure deployments. The root azure-pipelines.yml illustrates build/scan/deploy stages; configure approval checks on the environment separately. No Git service account is needed to use the simulator.

## Testing

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```
Tests use temporary databases, not yours. Optional JavaScript syntax checks use Node.js. For real browser responsive checks (optional; downloads Chromium):
```powershell
.\.venv\Scripts\python.exe -m pip install playwright
.\.venv\Scripts\python.exe -m playwright install chromium
.\.venv\Scripts\python.exe tests/responsive_browser.py
```
This test uses its own temporary lab database and checks 8 viewport sizes from 320×568 to 1920×1080. See docs/TEST_REPORT.md.

## Important scope and safety

- The portal is loopback-only; do not expose it publicly. Optional actual local password session is independent of simulated Entra/RBAC. Use strong local password and a trusted machine for Docker.
- **No exact or exhaustive A–Z Microsoft Azure replica. The interface intentionally uses an original visual design and groups settings by familiar cloud concepts.** One modeled subscription; no real tenant, ARM, billing, cloud management, identity federation or actual Azure service infrastructure. Required settings and behavior are a curated educational subset.
- Network simulation: IPv4, one VNet range, subnet/NIC NSGs, address selectors and route priority, direct peering. No return-path state, BGP, NAT, VPN packet forwarding, DNS packet queries or full Azure default system behavior. NIC, NAT, VPN and private endpoint screens primarily validate and store configuration.
- Edge trace: Simple mode preserves first-healthy selection; Advanced mode models named routes, origin groups, priority, deterministic weighted selection, listener/pool/settings relationships, private link approval and health. No measured latency, TLS termination, real HTTP requests, certificates, global POPs or actual load-balancing. All-unhealthy is modeled fail-closed; detailed Azure service behavior can differ.
- AKS, CI/CD, Terraform plan/apply, identity and DR are simulations. SQL inventory is not an SQL server, DNS is not a DNS server, ACR is not a registry, and simulated storage is not protocol compatible. The optional Azurite adapter is separate and actual.
- Costs are arbitrary training credits, metrics synthetic, DR times user-specified scenario values. No real Azure price, availability guarantees or telemetry.
- Never enter actual passwords, keys, production secrets or customer data into resource configuration fields. Key Vault stores dummy secret names only. SQLite learning data is not encrypted.

See docs/LEARNING_GUIDE.md for practical sequences and docs/ARCHITECTURE.md for the implementation map.
