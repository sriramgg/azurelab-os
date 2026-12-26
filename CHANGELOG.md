# Changelog

## English consistency, independent probes and dependency security

- Translated remaining Academy explanations, command comments and feedback across all 13 levels. Preserved established resource names, exercise IDs, seeded files and saved progress.
- New English tags and pipeline parameters in Levels 2, 11, 12 and 13 accept legacy equivalents.
- Configure readiness and liveness periods and thresholds independently.
- Updated Vite to 8.3.7 to address GHSA-p4f5-76q4-ffq7 and added an npm audit check to CI.

## Academy and advanced checks

- Aligned Level 1 English tag instructions and validation; existing `rg-nivel1` groups with the legacy tag remain valid. No data migration is needed.
- Added a searchable Academy lab finder with progress filtering and lock status.
- Added adjustable HTTP probe periods and failure thresholds in the AKS workload configuration.
- Added DevOps environment deployment freezes, branch-ref validation and a saved-checks preview.
- Added regression and browser test coverage for these workflows.

## 3.3.0 · 18 December 2026

- Added [guided exercises](docs/advanced-lab.md) for private connectivity, HTTP routing, AKS diagnostics and recovery.
- Validate subnet changes, peer access and NSG rules. A rejected policy update now restores the previous resource configuration.
- Added Application Gateway, Front Door and load balancer wizards, local probes, origin failover and request traces.
- Added workload autoscaling with simulated demand, HTTP readiness and liveness checks, and restart events.
- Connected AKS monitoring to Log Analytics in the portal. Fixed diagnostic category filters, alert aggregation and action group handling.
- Updated English starter projects, CLI help, alerts, deployment errors and query diagnostics. Existing files and saved lab identifiers remain intact.
- Added three rotating recovery points per save file with downloads in Settings. Kept the existing Windows paths and Docker volume.

## 3.2.0 · 18 December 2026

- Added a [Kubernetes troubleshooting lab](docs/kubernetes-lab.md) with namespace selection, node pool creation, deployment scaling, image updates, rollback, logs and events.
- Added service creation and editing, ready endpoints, HTTP diagnostics and ingress routing with Prefix and Exact paths.
- Fixed cross-namespace rollout, log lookup and deletion errors. Duplicate create requests preserve the existing object. The simulator validates replica counts and port assignments and releases generated service IPs.
- Limited stacked success messages and added a dismiss button to keep portal actions accessible.
- Kept the existing Docker volume and Windows copy paths. Rebuild once with `INSTALL_AND_START.bat`.

## 3.1.0 · 18 December 2026

- Added a five-step [production release lab](docs/devops-lab.md) in an isolated practice project.
- Expanded Project settings with repository policies, project-wide CI controls, resource permissions, environment branch checks and approval gates.
- Fixed starter YAML, duplicate pipeline configuration paths, service connection access controls and stale pull request validation.
- Added save status to Azure DevOps and immediate checkpoints at approval and completion. Existing v3 volumes and data paths remain unchanged.

## 3.0.1 · 18 December 2026

This release replaces the previous Python and SQLite application with a TypeScript simulator and a local Node server. Version 3 follows the local save builds. See the [source notes](docs/attribution.md) for the project baseline.

### Lab experience

- Added English labels across the portal and Academy, including VM addresses, identity settings and progress.
- Fixed managed identity creation when the CLI flag has no value or appears before tags.
- Trimmed spaces around the first equals sign in new tags. Existing state is preserved.
- Kept success popups clear of the Notifications panel while it is open.

### Installation and storage

- Added Docker Desktop startup checks to the Windows launchers.
- Switched the repository to a multi-stage Docker build from the npm lockfile. No prebuilt bundle is required.
- Retained the external Docker volume, backup verification, mirror and inventory checks for existing local-save users.
- Added browser regression checks for deployment, saved identities, restarts and import recovery.

### Compatibility

The previous [1.3 application](https://github.com/sriramgg/azurelab-os/tree/archive/pre-v3-1e9a9c4) remains available for opening its SQLite data. Back up that data separately. Version 3 does not convert SQLite files.
