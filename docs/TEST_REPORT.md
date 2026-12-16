# Verification — v1.3 cloud learning portal

- Includes v1.2 responsive layout and all 40 service types.
- Local regression: 34/34 backend tests, all JavaScript syntax checks and live API render/state smoke passed (40 service lists, 213 wizard sections, 54 resource detail pages, 287 settings sections, and 11 common pages plus search/filter safety checks).
- Prior v1.2 GitHub Actions run completed successfully.
- v1.3 introduces global resource/service search, category filtering, direct create actions, expandable navigation, light/dark themes and confirmation for deleting training entries.
- Browser viewport regression extended to check search, catalog filters and theme transitions.
- Real-browser validation is run through GitHub Actions. See the Actions tab for the latest commit result. Local Chromium executable is unavailable.
- Optional portal password and allowlisted Docker actions remain independent of simulated cloud identities; no real Azure account is connected.

---

# Verification — v1.2 responsive workbench

- Regression: all 34 backend tests passed; JavaScript parser checks passed for all three scripts.
- Live API / Node render-state smoke passed: 40 service lists, 213 wizard sections, 54 resource detail pages, 287 settings sections, 11 common pages, all action mappings and create/review/nested record state transitions.
- Layout improvements: independent main/side navigation scroll; fluid full viewport width; accessible desktop collapse and mobile drawer; container-aware settings navigation; local table scrolling; compact header; multi-column forms adapt to width; scrollable create/edit dialog with persistent actions.
- Added a real Chromium regression test covering 8 viewport sizes, all service list pages, common pages, key wizards and settings panels, plus navigation interaction. The installed Chromium launcher is missing its executable and Playwright cannot launch a browser in this environment, so pixel-fit and real interaction tests remain **unverified**. Run `python tests/responsive_browser.py` after installing Playwright Chromium as described in README.
- No backend services, simulation modes or setting definitions were removed or replaced.

---

# Verification — v1.1 advanced settings

## Baseline and regression
- Fresh extraction of the original v1.0 ZIP: 21/21 previous backend tests passed.
- Final v1.1: 34/34 automated tests passed on Linux Python 3.12 (21 existing + 13 advanced).
- Advanced cases cover all six AFD architecture routes, signed-in/anonymous access, unmatched route, named-object references, duplicated priorities, probe sample constraints, private link tier/approval, gateway probe/port mismatch, origin failover, dependency deletion, application IP restrictions, AKS ingress/DNS/OIDC checks, static revisions, invalid data disk LUNs and slot traffic, review without writes, network association report, and pipeline stage gates.
- Live Uvicorn HTTP: all three learning scenarios deployed successfully. HTML, JS, CSS and API docs returned HTTP 200.
- JavaScript syntax and Node render/state smoke: 40 service list pages; 213 wizard section renders; 54 resource detail pages; 287 settings section renders; all action mappings; 11 common pages. Nested record add/edit/remove and live nonmutating review followed by create were exercised.
- JavaScript smoke uses a minimal document stub, not a real browser DOM. Actual visual, pointer/keyboard interaction and responsive screenshot testing could not run: the Chromium launcher is present, but its executable target is missing in this environment.
- Windows launcher, Docker adapter against a live daemon, and external Azure Functions/Ansible/Terraform/kind/remote CI command examples were not executed. Existing Docker safety tests use mocks.

No real Azure resources or costs were created. These checks establish tested learning-software behavior, not equivalence with Microsoft Azure or all its features.
