# Verification

## Local results for 3.3.0

The production bundle was built using Node.js 24. Tests used temporary data directories, Chromium 158 and a loopback Node server.

| Check | Observed result |
| --- | --- |
| TypeScript and Vite | Type checking passed. The production bundle built without Vite warnings. |
| Vitest | 160 tests passed, including 47 Academy exercises. The fixture reserved for the browser harness ran separately and passed. |
| Creation | All 21 wizards completed across 75 tabs, including Review + Create. The suite checked the saved state, mirror and inventory. |
| Restart | 34 resource IDs including generated dependencies survived a server restart and a fresh browser context. A separate process restart verified matching saved bytes. |
| Identity | The exact VM scenario ran at the default Fast speed. The VM kept its principal ID and tag following restart. The full suite also checked a web app identity. |
| Navigation | 507 distinct routes opened, including 295 resource views, 119 Academy routes, 24 service lists, 21 wizards and 24 DevOps routes. |
| Kubernetes | Created and scaled a node pool, created a namespace and deployment, rolled back a failed image, scaled from three to four replicas and back with simulated demand, configured HTTP probes, inspected logs and events, diagnosed a port mismatch and tested an ingress with matching and nonmatching hosts. The route returned HTTP 200 after a reload and after a server restart. Both saved copies contained the cluster configuration. |
| Networking | Exercised disabled and one-way peering, overlapping prefixes, subnet changes, source and destination rules and an NSG blocking load balancer health checks. |
| Routing | Verified the Front Door → Application Gateway → App Service trace in Chromium. Checked standby selection, 404 versus 503 and rejected changes in engine tests. |
| Logs and alerts | Connected an AKS workspace, recovered from an invalid query and ran all nine example queries. Unit tests checked aggregation, combined conditions, duplicate alerts, disabled action groups and resolution. |
| Recovery | Tested the three-slot limit, separate Academy progress, stale writes, unreadable backups, download and restore. The upgrade check opened an existing 3.2 group in 3.3 and compared group and subscription data before VM creation. |
| DevOps release lab | Checked the five-step exercise, rejection of an invalid branch name, settings for two screen widths, pending approval across restart, completed release across a second restart, service connection access and a separate starter pipeline. |
| Windows launcher | Nine tests passed with mocked Docker commands, including delayed startup, an unavailable engine, incorrect container mode, backup checks and unexpected volumes. |

The full browser run uses Instant provisioning. It also exercises invalid subnet validation, storage configuration, VM shutdown scheduling, tag changes, search, notification controls, theme persistence and backup import. The route checks detect missing content, failed requests and uncaught page errors. They do not cover every combination of settings or permissions.

The local test environment did not run Windows batch files, a live Docker Desktop engine or real Azure resources. Browser screenshots use test accounts and generated identifiers.

## Reproduce the checks

From a development checkout, use Node.js 24 and Python 3.9 or later.

```sh
npm ci
npm run verify
python3 qa/check_launcher.py
python3 qa/restart.py
npm install --no-save --package-lock=false playwright@1.62.1
npx playwright install chromium
npm run test:browser
npm run test:devops
```

On Windows, use `py -3` in place of `python3`. The browser harness starts its own server. The tests do not require a running personal lab.

| Browser environment variable | Behaviour |
| --- | --- |
| `CHROME_PATH` | Use an existing Chromium executable. |
| `AKS_ONLY=1` | Run just the group and AKS wizards, Kubernetes interactions and restart check. Use each test mode separately. |
| `EXACT_VM=1` | Test a West Europe VM with SSH, Standard SSD, system identity and a spaced tag. |
| `PREVIOUS_DIST` | Set this to the full path of a previous build directory and use `EXACT_VM=1` for a cross-version restart. Add `LEGACY_V2=1` only for the older v2 tag spacing. |
| `FAST_ONLY=1` | Run the group, network, storage and VM workflow at Fast speed. |
| `QA_OUTPUT` | Write a JSON report to a chosen path outside the repository. |

For container validation, run `docker compose config --quiet` and `docker build -t azurelab-os:check .`. These commands validate the Compose model and build an image without attaching the personal lab volume.


## Diagnosing a failed run

Use `QA_OUTPUT` to retain a JSON record of wizard tabs, visited routes, successful checks and failures. The browser harness logs console warnings and treats console errors, uncaught exceptions and HTTP errors as failures. Use temporary test data. Review reports before sharing them.

Run the targeted tests from the project directory after installing dependencies.

```sh
npm test -- tests/advanced.test.ts tests/kubernetes.test.ts tests/durability.test.mjs
```

| Symptom | First check |
| --- | --- |
| A peered VM times out | Compare both peering flags, outbound NSG rules, destination rules and power state. |
| An origin is unavailable | Read the route trace and test the probe path directly. Separate blocked load balancer checks from blocked clients. |
| A deployment stalls | Inspect the current revision, readiness status, image errors and liveness events before rolling back. |
| An alert stays silent | Check diagnostic categories, workspace ID, metric window, all conditions and action group status. |
| A save is pending or rejected | Keep the tab open, export, check disk space and look for a stale revision. Never reset the volume as a first step. |
