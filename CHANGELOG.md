# Changelog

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
