# Sriram's Azure learning flow

Use the portal before trying production Azure. Learn what each setting does; the UI is an educational approximation, not a substitute for current Microsoft Learn documentation.

## 1 — Network engineering
Deploy Guided labs. Inspect VNet address spaces, subnet ranges, NSG rules, VM private IPs, route table associations, and peering. Test hub-to-app TCP 443 and 22. Add app/data direct peering, test again, then create a route table with a more-specific None route on the source subnet. Inspect effective path. Try overlapping subnets and overlapping VNets when creating peer links. Configure public IP, NAT, private endpoint and DNS records to understand relationships; these configurations do not forward actual packets.

## 2 — AFD → App Gateway → server
Deploy Platform lab. Open afd-platform → Trace modeled request. Default HTTPS port 443 should select agw-platform → app-primary. Mark agw-platform unhealthy and trace again; app-secondary now receives the modeled request. Restore health. Select SQL injection or XSS *category* (no malicious payloads needed), inspect WAF outcome, switch policy from Prevention to Detection, test again. Explore listeners, origin/backend pools, forwarding protocol, probes, path prefix and WAF association.

## 3 — AFD → App Service / AKS / Storage
Create additional Front Door entries using existing lab App Service, AKS or Storage Account as origins. Inspect public/private-style settings and selected backend path. The route model does not enforce actual Azure private-link origin restrictions or DNS. Test protocol mismatch, unhealthy origin, path mismatch, and failover.

## 4 — Authentication and authorization
Open learner → Check effective permissions. Select app-primary and Read; Reader allows the simulated check. Try Write (denied). Inspect reader-app Role Assignment, then change to Contributor and retry. Configure Entra Groups with members and assign groups. This is modeled Azure role/scope behavior, unrelated to the optional actual portal password.

## 5 — App / container / storage
In stplatform, write, list and delete Blob, Queue, Table training entries. In func-platform, choose a built-in handler and invoke it. In aks-platform, simulate deployment, inspect desired/ready replicas, scale and inspect again. Compare modeled configuration to real local examples in LOCAL_LABS.md. Start a real sample container only after opting in to Docker.

## 6 — CI / code scan / approval gate / CD
In ci-cd-platform, run pipeline. Inspect stages and copy the run ID. Approve the waiting run; check deployment stage. Re-run after selecting High severity finding in scan scenario; scan should block deployment before approval. Inspect YAML and repository metadata. Real Azure DevOps approvals are configured on protected environments/checks rather than a fabricated YAML switch.

## 7 — Terraform and Ansible
Open tf-platform, generate plan, inspect target count, confirm apply (simulation). Modify a target and try apply without a fresh plan; it should reject stale plan. Export local terraform_data HCL. Open ansible-platform and preview/export a safe localhost playbook. Use actual CLI files from LOCAL_LABS.md if installed.

## 8 — Monitoring and DR
Open app-primary → Sample synthetic metrics, alert-platform → Evaluate metric alert. Adjust threshold and compare. Open logs-platform to query activity events. Open backup-platform, capture recovery point, set RPO/RTO, and model an incident:
- RPO: maximum acceptable data loss measured as time.
- RTO: target time to restore service.
- Scenario 30-minute point age and 45-minute recovery meet the default 60/120-minute targets.
- Scenario 120-minute point age fails default RPO.
No real service is restored; recorded results teach target comparison.

## 9 — Resource governance
Set an Environment tag on a resource, assess policy-tags compliance, apply a CanNotDelete lock and attempt deletion, then remove the lock. Explore ReadOnly inheritance at resource group scope. Open training cost management, set a budget in Workspace settings and compare arbitrary training credits. Export an inventory JSON for review.
