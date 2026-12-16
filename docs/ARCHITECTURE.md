# Implementation map — v1.1

Single lightweight application. A browser UI dynamically renders typed service settings from the backend catalog.

- backend/main.py — REST API management plane, validation, dependency lifecycle, two labs, workspace and training cost.
- backend/store.py — SQLite resources/activity, additive migration.
- backend/security.py — optional actual local password with in-memory expiring HTTP-only same-site session; same-origin mutation check. No public deployment support.
- backend/services/catalog.py — 40 typed service schemas (393 top-level typed fields plus nested record fields), references, tags, locks, field/range/relationship validation.
- backend/services/network.py — inherited IPv4 network engine and NSG/routing/peering trace.
- backend/services/platform.py — operation inventory, modeled edge and WAF, RBAC checks, simulated pipeline gate, training metrics, backup/RPO/RTO, IaC exports, data operations.
- backend/services/runtime.py — opt-in local Docker adapter, fixed image/command templates, local daemon verification and resource ownership.
- frontend/assets/app.js — original resource UI and network lab.
- backend/services/advanced_catalog.py — settings taxonomy, nested origin/listener/rule schemas, metadata.
- backend/services/advanced_engine.py — named routing model, validation, app access checks.
- backend/services/network_review.py — read-only network association and route candidates.
- frontend/assets/wizard.js — stepwise configuration, nonmutating review, nested editors and section navigation.
- frontend/assets/platform.js — service catalog, resource detail settings, actions, authentication UI, platform lab and workspace.
- tests — 34 automated backend tests and optional Node render smoke.
- labs/real-local — manually run real local CLI examples.

## Evidence and references
Use authoritative documentation for real Azure settings:
- Azure VNet routing: https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview
- VNet peering: https://learn.microsoft.com/en-us/azure/virtual-network/virtual-network-manage-peering
- Front Door routing: https://learn.microsoft.com/en-us/azure/frontdoor/routing-methods
- Azurite: https://learn.microsoft.com/en-us/azure/storage/common/storage-use-azurite
- Azure DevOps approvals/checks: https://learn.microsoft.com/en-us/azure/devops/pipelines/process/approvals
- AKS concepts: https://learn.microsoft.com/en-us/azure/aks/concepts-clusters-workloads
- Terraform data resource: https://developer.hashicorp.com/terraform/language/resources/terraform-data

This workbench does not replace Azure documentation or reproduce all settings, quotas, service versions, exceptions and product behavior.
