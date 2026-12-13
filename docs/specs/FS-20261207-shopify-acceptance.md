# Shopify acceptance report

See the [product spec](FS-20261207-shopify-production.md), [milestone plan](FS-20261207-shopify-production-implementation-plan.md) and [setup and release guide](FS-20261207-shopify-runbook.md).

## Phase 1 checks with a development store

A Shopify app installed by the store owner granted `read_orders`. Chartbrew used the store's own app credentials. The order preview included a canceled order and a pending order. Draft orders stayed out of the results.

- A new order appeared in the preview and in the current fulfillment backlog. The report for the previous seven complete days excluded it until the shop day ended.
- The report counted one placed order, one cancellation and no successful refunds. With no orders in the comparison period, the report showed the absolute change without a percentage.
- A scheduled Redis job refreshed the connection without an interactive session. The regular worker also completed refreshes.
- Shopify denied bulk export on the development store. Chartbrew switched to paginated reads and completed a 60-day repair. The first shop day had partial coverage. A successful live bulk download still needs verification on an eligible store.

These checks cover the standalone Chartbrew connection. The milestones below also cover the separate embedded app.

## Milestones

| Milestone | Stage on this branch | Evidence and remaining check |
|---|---|---|
| M0 · Store baseline | Complete | Verified the development plan, store identity, granted scope and order preview. |
| M1 · Reporting | Complete for the order source | Real QA import and cursor fallback. Database fixtures cover a second page, free and canceled orders, successful and pending refunds, a late update, restart and failed bulk publication. Calendar and currency fixtures cover daylight-saving time and exact decimal sums. |
| M2 · Hosted app | Implemented, live install pending | Shopify session verification, initiating user and dashboard, store-owner confirmation, single-use links, role and session changes, token rotation and scoped staff reads have fixture tests. The hosted flow requires an approved HTTPS callback and a disposable app registration. |
| M3 · Refresh and privacy | Implemented, live delivery pending | Regular and one-time worker execution verified for QA. Fixtures cover exact-body signatures, duplicates, uninstall during import, customer disclosure, deletion, stale import fencing and cache removal. Positive export, actual hosted webhooks, offline rotation and a backup restore in hosted infrastructure need release verification. |
| M4 · Merchant reporting | Implemented and tested locally | Both interfaces use the same report computation. The Chartbrew fixture exercises the reusable dataset workflow at desktop and 390-pixel mobile widths. The Shopify App Home fixture exercises the aging-backlog drill-down. Template route tests verified saved filters and repeat setup. A fresh merchant’s complete install-to-dashboard journey still needs the hosted app. |
| M5 · Release preparation | Review packet ready | The development plan was verified live. Paid access states use contract fixtures. Development and production TOML examples, the Cloud billing adapter contract, reviewer steps, scope rationale, support contacts and rollback instructions are in the release guide. Pricing, approval and submission remain with the owner. |

## What the fixtures proved

The browser check opened **Templates** on an empty dashboard and added the ten charts selected by default, including four KPIs. It held the create and dashboard requests open to verify both loading states, then checked the rendered charts and table values. The browser loaded the document once. A separate failed create kept the selected chart available for retry.

On 8 December, the browser check followed the standard Chartbrew dataset editor from **Explore orders** through **Run test** and **Save dataset**. It checked that a failed save kept the draft open, retried the save, selected a dashboard in **Create a chart from this dataset**, and verified that the new chart referenced the saved dataset. Reopening the dataset restored the selected configuration. This check used fixture API responses.

The server checks covered unit tests and database tests on MySQL and PostgreSQL. The client suite, OAuth return tests, production client build and browser checks passed.

- **Accounting.** An ordinary order and a free order count twice on their order date. Canceling the free order the next day counts once on the cancellation date. One successful GBP 3 refund counts on its processed date. A duplicate transaction and a pending payment leg add nothing. The two orders have a current value of GBP 17. Excluding canceled orders leaves one.
- **Performance.** On the local arm64 Mac with Docker, 20 warm reads of a three-metric dashboard with 10,000 orders gave a p95 of **110 ms on MySQL** and **125 ms on PostgreSQL**. Twenty signed receipt writes gave a p95 of **7 ms on MySQL** and **8 ms on PostgreSQL**. These figures measure local database work and exclude Shopify network latency.
- **Merchant experience.** The fixture store for the screenshots is Juniper Goods. Its seven-day report shows 47 orders against 15, GBP 26.00 in successful refunds against GBP 10.40, and 16 orders over 48 hours old. The Chartbrew fixture shows a sample of daily order totals in the dataset editor. The sample is the underlying data for a chart. The browser check loads the real Chartbrew builder and Shopify Polaris components using fixture responses. [Chartbrew desktop](shopify-qa/chartbrew-report-fixture.png) · [Chartbrew mobile](shopify-qa/chartbrew-mobile-fixture.png) · [App Home](shopify-qa/app-home-fixture.png)
- **Privacy.** The test creates a disclosure scoped to one store and its supplied order IDs. A staff member cannot download it. The owner can review and mark it delivered. Deletion removes order facts, suppresses replay, and clears prepared chart results, request cache entries, local cache files and the current dashboard image. Uninstall disables the binding immediately. Tests used disposable stores for these operations.

## Remaining checks for the embedded app

| Owner | Evidence to collect |
|---|---|
| Hosting and QA | Supply an approved HTTPS endpoint. Install a disposable app, complete both entry paths, capture a real App Home session, verify restricted staff access, log out, refresh with expiring offline access, then disconnect and reinstall. Record a real signed webhook delivery and token rotation. |
| Shopify app owner | Confirm protected order-data approval and distribution type. Request bulk operation access for the test app if available. Validate the production configuration in the intended registration. |
| Chartbrew Cloud owner | Map app IDs to Partner API billing contracts. Verify trial, cancellation, reinstallation and existing subscriber treatment with test contracts. Approve prices, provision reviewer access and confirm that cached Cloud reports enforce the deployed entitlement. |
| Operations and privacy | Verify worker and reverse-proxy configuration, backup expiry, post-restore deletion replay and downstream report handling. Confirm the deployed privacy notice and operator contact. |
| Product owner | Review the build, reviewer journey and store listing, then decide on deployment and submission. |

## Configuration verification

Both TOML examples parsed and their API versions matched the server. The Shopify CLI's registration-aware validator requires a signed-in CLI session. Run `shopify app config validate --config development` from the linked app project after login. Use a separate development registration for these checks.
