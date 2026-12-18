# Verification

## Local results for 3.1.0

The production bundle was built using Node.js 24. Tests used temporary data directories, Chromium 158 and a loopback Node server.

| Check | Observed result |
| --- | --- |
| TypeScript and Vite | Build passed. Three overlapping static and dynamic imports generated bundler warnings. |
| Vitest | 129 tests passed, including 47 Academy exercises. The fixture reserved for the browser harness ran separately and passed. |
| Creation | All 18 wizards completed across 64 tabs, including Review + Create. The suite checked the saved state, mirror and inventory. |
| Restart | 28 resource IDs including generated dependencies survived a server restart and a fresh browser context. A separate process restart verified matching saved bytes. |
| Identity | The exact VM scenario ran at the default Fast speed. The VM kept its principal ID and tag following restart. The full suite also checked a web app identity. |
| Navigation | 485 distinct routes opened, including 278 resource views, 119 Academy routes, 22 service lists, 18 wizards and 24 DevOps routes. |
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
| `EXACT_VM=1` | Test a West Europe VM with SSH, Standard SSD, system identity and a spaced tag. |
| `FAST_ONLY=1` | Run the group, network, storage and VM workflow at Fast speed. |
| `QA_OUTPUT` | Write a JSON report to a chosen path outside the repository. |

For container validation, run `docker compose config --quiet` and `docker build -t azurelab-os:check .`. These commands validate the Compose model and build an image without attaching the personal lab volume.
