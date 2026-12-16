# Advanced settings lab — practice the configurations, not just the service names

## Start

Open Advanced architecture from the Learning section, then Deploy advanced lab. It creates 15 resources in lab-advanced. Open afd-advanced and select a resource settings section. Choose Edit [section] to open that settings step. You can navigate to another step or Review + validate, validate against the server, and then save. Validation does not create real infrastructure.

## 1. AFD → Application Gateway → server

1. Front Door / Basics: Premium, Advanced configuration mode.
2. Origin groups: server-group, review probe protocol/path, interval, sample size and success threshold. These probe tuning values are stored training metadata.
3. Origins: server-origin refers to agw-advanced; verify group, port, priority, weight, enabled, health outcome and Private Link setting.
4. Routes: server-route matches /server and references server-group.
5. Application Gateway / Listeners: https-web on HTTPS/443.
6. Backend pools: web-pool contains vm-web-advanced.
7. Health probes: web-health, a modeled probe result.
8. Backend settings: http-backend forwards HTTP/80 and names web-health.
9. Routing rules: web-rule maps https-web → web-pool → http-backend for /server.
10. Run the /server trace from Advanced architecture. Change the probe to Unhealthy, save, and rerun. Restore healthy. Change listener port to 444 and see the mismatch; restore 443.

### Failover exercise
Add a second origin to server-group targeting another configured web resource, set priority 2, enable it and use a healthy modeled probe. Set the primary gateway health to Unhealthy (Monitoring section). Repeat the request. The selected backup appears in the trace. Restore both resources. If same-priority healthy origins exist, vary the request selection key to explore deterministic weighted selection.

## 2. AFD → App Service authentication

app-route forwards /app directly to app-advanced. In App Service / Authentication, Entra ID is selected and authentication required. The anonymous case must fail, signed-in training flag must pass. Change unauthenticated action (401, 403, 302) and run a test. In Networking, create a deny rule at priority 100 for 198.51.100.0/24 and rerun with the default source IP, then a different training IP. Test unmatched default Deny. The signed-in flag is an educational input; no real token is issued or validated.

## 3. AFD → private/public AKS ingress

/aks goes via Premium Front Door origin, approved modeled Private Link, internal load balancer and private AKS ingress. Inspect the origin's Private Link approval, set Pending, and see a blocked trace. Restore Approved. The /public-aks route goes to an AKS resource with public ingress; set ingress Private to observe the simulated exposure mismatch. Check node pools, DNS service IP, overlapping CIDRs, OIDC and workload identity settings. Additional pool objects are configuration practice; use the AKS deployment actions for rollout/scale simulations, or the supplied local kind lab manually.

## 4. AFD → Storage static website / Static Web App

/storage reaches stadvanced only when Static website hosting is enabled; disable it and repeat the route trace. /static points to swa-advanced. Inspect deployment source, app/API/output locations, app settings and network/auth rules; register a dummy static artifact revision and inspect history.

## 5. DevOps and disaster recovery

In Platform lab, examine ci-cd-platform sections:
- Build: branch, agent pool, artifact, unit-test pass/fail setting
- Code scanning: scenario finding, severity gate
- Approvals and checks: branch-control decision, manual gate
- Deployment: post-deploy check and modeled health

Run pipeline with unit test Fail, then branch blocked, then scan finding at the selected blocking severity. Finally run healthy settings and approve a waiting run. Set modeled post-deploy health Unhealthy and approve another run; it fails the health check.

Open backup-platform / Backup policy and Disaster recovery. Configure recovery point frequency, redundancy, retention, target RPO/RTO, secondary region and replication configuration. Create a point, then run scenarios at 30/45 and 120/45 minutes to compare objectives. Backup inventory and scenario outcomes persist; actual backup storage or replication is not performed.

## 6. VM networking and route inspection

Open a VM / Service operations → Inspect effective network settings. It reports subnet, VNet, route table and associated subnet/NIC security rules. User routes and modeled system/peering candidates are sorted by prefix length. Default internet is illustrative; external packet flow is not implemented. Run the original Guided labs and change a route/NSG to compare actual modeled connectivity.

## Original design and reality boundary

These procedures teach configuration relationships, not pixel-perfect Azure navigation. The simulator stores a subset of cloud settings, evaluates selected dependencies and diagnostic rules and labels practice-only fields. No Azure subscription, credentials or actual cloud charges are involved. Optional real local tools remain separate.
