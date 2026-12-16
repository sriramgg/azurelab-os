# AzureLab 1.1 — comparison and coverage audit

## What was wrong with v1.0?

The v1.0 ZIP was freshly extracted and its 21 backend tests passed. This did **not** mean that it replicated Microsoft Azure. The previous interface presented long, flat configuration forms and a single backend list for Front Door / Application Gateway. It did not expose named origin groups, separate origins, route-to-group references, gateway listeners, backend pools and HTTP settings as independent editable objects. Static Web Apps were also absent. AzureLab v1.1 addresses these gaps.

This comparison is based on selected official Microsoft Learn configuration documentation (links below), not a visual screenshot-by-screenshot comparison or exhaustive service inventory. An Azure subscription was not used. The interface intentionally remains visually distinct.

## What v1.1 covers

| Azure learning workflow | v1.1 coverage | Important limitation |
|---|---|---|
| Create a resource | Basics, resource-specific sections, Tags, Review + validate; API validation without saving; Create/Save after validation | Local modeled project scope, not Azure ARM deployment |
| Resource management | Resource-specific settings menu, Essentials, Service operations, JSON, Activity, tags and locks | No Azure Resource Manager deployment history or real service portal blade |
| VM | Basics, Disks, Networking, Management, Monitoring, Advanced, disk inventory / LUN validation, reserved addresses and subnet/NSG | Many VM settings are metadata, not hypervisor features; no real Azure VM |
| VNet / subnet | IP addresses, DNS, security, delegation, service endpoints, route/NSG associations, effective network report | Single IPv4 space and simplified system routes, not Azure Network Watcher |
| Front Door Standard/Premium | Named origin groups, origins, group references, ports, priority, weight, enabled/probe outcome, Private Link approval, domain/path route rules | Deterministic training selection; no real health probes, measured latency, session affinity, TLS or CDN/cache |
| Application Gateway | Frontends, named listeners, backend pools, HTTP settings, custom probes, priority routing rules, WAF policy | First healthy modeled backend, no real application gateway, SSL, redirects or network packet flow |
| App Service | Plan/runtime/deployment, App settings, slots, HTTPS, IP access restrictions, modeled authentication and networking, monitoring | No real OAuth/JWT validation, platform deployment slots or cloud identity |
| AKS | Node pool inventory, networking CIDRs, DNS IP, ingress mode/IP/path, OIDC and workload identity validation, auth and monitoring | No actual Kubernetes control plane in simulator; optional kind lab is separate |
| Storage | Redundancy, security, network rules, data protection, static web setting; training data operations | No real Azure storage API unless using optional Azurite; restore policy only validated |
| Static Web Apps | Hosting plan, repo/build paths, auth/access, static deployment revision inventory | No actual build hosting or edge website; dummy revision operation |
| DevOps | Build, unit-test scenario, scan severity gate, branch gate, manual approval, post-deploy health check, history | Simulated state machine, no remote CI agent; supplied YAML examples are optional and unexecuted |
| DR / RTO / RPO | Backup policy, retention, replication and region settings, recovery-point records, RPO/RTO scenario comparison | No real workload replication or failover |
| IAM / monitoring / policy / IaC | Existing RBAC scope check, synthetic metrics, local activity, compliance assessment and safe HCL/Ansible export | Not a real Azure identity provider, Monitor, Policy, or ARM provider |

**Behavior labels:** A field marked Configuration practice saves configuration only. A field marked Modeled behavior participates in selected validation or simulated operations. Named record tables show modeled selectors versus practice-only parameters. This does not recreate all Azure platform features or validation. Settings coverage varies by service.

## Official references used for selected flows

- Azure Linux VM portal quickstart: https://learn.microsoft.com/en-us/azure/virtual-machines/linux/quick-create-portal
- Configure Front Door origins: https://learn.microsoft.com/en-us/azure/frontdoor/how-to-configure-origin
- Front Door traffic routing methods: https://learn.microsoft.com/en-us/azure/frontdoor/routing-methods
- Application Gateway request-routing rules: https://learn.microsoft.com/en-us/azure/application-gateway/configuration-request-routing-rules
- Application Gateway URL path-based routing: https://learn.microsoft.com/en-us/azure/application-gateway/application-gateway-create-url-route-portal
- How Application Gateway works: https://learn.microsoft.com/en-us/azure/application-gateway/how-application-gateway-works
- Configure App Service Microsoft Entra authentication: https://learn.microsoft.com/en-us/azure/app-service/configure-authentication-provider-aad

Azure's configuration and supported service features change. Consult current Microsoft Learn for a real production deployment. The simplified model deliberately fails closed if no healthy origin exists; actual Front Door's all-origins-unhealthy behavior may differ. Front Door weighted choice here uses a repeatable request-key hash, not Azure latency or traffic distribution behavior. Application Gateway rules here use simplified priority/path-prefix matching rather than the full Azure rules engine.
