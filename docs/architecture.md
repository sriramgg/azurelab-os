# How a deployment is saved

A VM deployment starts in the browser. The local Node service persists the simulated state. No Azure credentials or Azure control plane calls are required.

```mermaid
flowchart LR
    UI["React portal"] --> CLI["Simulated CLI"]
    Shell["Cloud Shell"] --> CLI
    CLI --> ARM["Resource engine"]
    ARM --> Store["Browser state"]
    Store --> API["Local Node API"]
    API --> Disk["Primary JSON files"]
    API --> Copy["Optional mirror and inventory"]
```

## Follow a VM through the code

1. [Create.tsx](../src/ui/portal/Create.tsx) validates the form and previews the CLI arguments. Selecting managed identity adds an explicit system identity. The tag editor trims whitespace around the first equals sign.
2. [framework.ts](../src/shell/az/framework.ts) parses options. A bare `--assign-identity` also works in the simulator. Other required list arguments still reject missing values.
3. The [compute provider](../src/engine/providers/compute.ts) uses the [identity provider](../src/engine/providers/identity.ts) to create a principal and clean it up when the VM is deleted.
4. [Persistence](../src/engine/persistence.ts) sends the updated cloud to the [local server](../server/server.mjs). The server compares revisions to reject stale writes from another tab.
5. The server serialises writes for each save key and renames a temporary file into place. The mirror includes the inventory revision used by the Windows checker.

## Storage contract

| File | Purpose |
| --- | --- |
| `nube.json` | Full simulated state including resources, shell files, settings and DevOps data |
| `academia.json` | Lesson and exercise progress |
| `inventory.json` | Readable index generated in the mirror. It cannot restore a lab. |
| `before-removal.json` | Most recent pre-removal snapshot when available. Later removals can replace it. |

The server limits each request body to 50 MiB. A simulated 128 GiB disk does not allocate 128 GiB on the host. File contents, saved command history and resource metadata contribute to the actual save size.

## Runtime boundaries

- **Production Node** serves the compiled portal and API together. The default address is `127.0.0.1:8080`. `GET /api/health` returns the service status.
- **Docker Compose** builds the static bundle from the lockfile and runs the server as the unprivileged Node user. Only the host loopback interface publishes port 8090.
- **Development** uses `npm run dev` for UI work. Use the production server when testing durable saves. The development server alone does not provide the state API.
- **Privacy** depends on the local machine. The server has no multi-user authentication layer. Keep it on loopback, avoid real credentials and protect exported JSON as private data.
