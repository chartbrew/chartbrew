# Shopify setup and release guide

## Phase 1 · Release the Chartbrew connection

1. Build the client with `npm --prefix client run build`. Apply the normal migrations with `npm --prefix server run db:migrate` on the target database before the updated API and worker start. Keep Redis and the Shopify report worker running for order imports.
2. Leave `CB_SHOPIFY_CLIENT_ID` and `CB_SHOPIFY_CLIENT_SECRET` unset on this deployment. Keep the development app credentials in the QA environment only. Do not disable the Shopify source. It supplies the connection, datasets and chart template.
3. Check **Integrations**. There should be no Shopify panel. Opening `/integrations/shopify/connect` should return to Integrations. **Connections → Create connection → Shopify** should ask for the Shopify store URL first. Neither app setup option should ask for a dashboard.
4. On a local test system with the client running, run `node server/scripts/shopify-browser-check.js --connection-only` from the repository root. This uses sample data and a simulated configuration. The full browser test also needs the configured development app and built report viewer.
5. Before deploying the updated help panel, verify that the [Shopify tutorial](https://chartbrew.com/blog/how-to-connect-shopify-to-chartbrew) is public. The local client links to the draft on the local marketing site.

### Connect a store with its own Shopify app

1. As a Chartbrew team owner or admin, open **Connections → Create connection → Shopify**. Paste the Shopify admin URL or the store's `myshopify.com` domain and select **Continue**.
2. Confirm the domain. Select **Open Shopify app settings → Build apps in Dev Dashboard** and open **Apps**. The same [Shopify organization must own the store and the app](https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant).
3. In Chartbrew, choose the new or existing app option. Follow the instructions to check that the app has `read_orders` access and is installed on the store.
4. Copy the client ID and secret from the app's **Settings → Credentials** into Chartbrew. Check the suggested connection name and select **Save connection**.
5. Chartbrew checks order access and opens the store template. Select a dashboard and the charts, then select **Add to dashboard**. Open the saved connection to preview orders or create a dataset.
6. To rotate a secret, edit that connection. Leave the secret blank to keep it when you rename the connection. Enter a new secret if the client ID changes. Create a separate connection for a different store.

Use these steps for both Chartbrew Cloud and self-hosted Chartbrew.

## Open the working store report

1. In Chartbrew, open **Connections** in the team that owns the Shopify connection. Select **Edit** on the Shopify card.
2. Select **Preview orders** to check up to three recent orders. Compare them with **Orders** in the same store in Shopify admin.
3. Select **Explore orders**. In the dataset builder, choose **Orders placed**, **Last 7 complete days**, and **Daily totals**. Select **Run test**. The table shows the rows that charts can use from this dataset.
4. Select **Save dataset**, give it a name, and save. In **Create a chart from this dataset**, select a dashboard and create the chart. You can also close the dialog and use the saved dataset later.

Run commands from `server/` unless a step gives another directory. Replace TEAM_ID and CONNECTION_ID with the numeric IDs of your test team and its saved connection. The output contains store and order data. Keep it private.

```sh
node scripts/shopify-preview.js TEAM_ID CONNECTION_ID --scheduled
node scripts/shopify-preview.js TEAM_ID CONNECTION_ID --bulk
node scripts/shopify-health.js
```

The scheduled check submits a one-time Redis job and waits for the normal refresh handler. The bulk check asks Shopify for a history export. If Shopify denies that operation, the check uses cursors and prints `"method": "pages"` and `"bulkUnavailable": true`. Both commands read the same store and preserve its connection. A normal scheduled refresh does not depend on a signed-in user.

## Later release · Set up the embedded app for testing

1. Open the [Shopify Dev Dashboard](https://dev.shopify.com/dashboard). In **Apps**, select a dedicated development app for the hosted installation test.
2. Open the app, then **Settings → Credentials**. Copy **Client ID** to `CB_SHOPIFY_CLIENT_ID` and **Secret** to `CB_SHOPIFY_CLIENT_SECRET` in the ignored root `.env`. Both values belong on the server and its workers. The merchant does not enter them in Chartbrew. **Connections → Shopify** always uses the store's own app.
3. Use a controlled HTTPS hostname that Shopify admin can reach. Route the Shopify app paths to the Chartbrew API. For a local test, `node scripts/shopify-dev-callback.js 4127` supplies a loopback proxy for the permitted paths. A public ingress requires its own authorization. Keep authorization headers, App Home query strings, webhook bodies and signed download URLs out of ingress logs.
4. Copy `server/apps/shopify/shopify.app.development.toml.example` into a Shopify CLI app project as `shopify.app.development.toml`. Replace the client ID and the two example URLs. Use the development app’s credentials. The version declares an embedded App Home, managed installation, `read_orders`, and the webhook endpoint. The production example is a separate file. Review API version changes in both configuration files and `shopify.client.js` together. [Shopify app configuration](https://shopify.dev/docs/apps/build/cli-for-apps/app-configuration)
5. In a fresh checkout, install dependencies in `server/` and `client/`. Check the target development database before running `npm run db:migrate` in `server/`. The normal API starts the Shopify BullMQ worker five seconds after startup in its primary process. Use the existing Chartbrew database, Redis and encryption configuration. Set `VITE_APP_API_HOST` and `VITE_APP_CLIENT_HOST` to the full API and client URLs. Restart the development API after changing its environment.
6. From the Dev Dashboard choose the **development app**, select **Test on development store** or **Install app**, and select the intended development store. Confirm the app name and the order read permission on the Shopify consent page. Follow the first installation steps below.
7. Open **Integrations → Shopify → Connect store** in Chartbrew. Enter the store domain, select the dashboard to show in Shopify, then select **Connect in Shopify**. The pending request expires after ten minutes. Chartbrew checks the originating user, dashboard and store when the merchant returns.
8. For the public distribution test, request protected order data in the app’s API access settings. The source requests orders, amounts, payment status and fulfillment quantities. The optional destination report reads the shipping country. It does not retain street addresses or customer contact details. Capture the effective scope and test one restricted staff account. [Protected customer data](https://shopify.dev/docs/apps/launch/protected-customer-data)

## First installation from Shopify

1. As the store owner, open Chartbrew in a store that has no active connection. Switch between **Sales** and **Orders** in the sample report. These numbers are examples.
2. Select **Connect to Chartbrew**. Create an account or sign in as a Chartbrew team owner or admin. If account creation is restricted, use an existing account.
3. Choose a Chartbrew team if you manage more than one. Select **Create a Shopify dashboard** to use the store report template. If the team has only one dashboard and it is empty and private, select **Set up Shopify dashboard** to use it. To keep your existing charts, select **Use an existing dashboard** and choose a dashboard.
4. Chartbrew returns you to Shopify. Check the team and dashboard. If the link expires after ten minutes, get a new link and sign in with the same account.
5. Select **Connect and show report** to let staff with app access see the report. The report opens after the first order import. Select **Connect only** to keep the report in Chartbrew. Chartbrew creates the connection, any new dashboard and the template charts only after the owner confirms.

## Open Chartbrew from Shopify

With managed reports, store owners and report managers can use three shortcuts. Each opens the linked team in a new tab. Chartbrew checks the user's access after sign-in.

- **Edit dashboard** opens the dashboard for the selected report tab.
- **Create report** opens the Shopify template for this connection. Choose a dashboard and the charts to add. If no reports are available, select **Create your first report**.
- **Manage connection** opens the store's Shopify integration settings in Chartbrew. A team owner or admin can approve a dashboard there. In Shopify, use **Manage reports** to show it to staff.

Find **Create report** and **Manage connection** in the **…** menu or on **Manage reports**. For a self-hosted report source, open the corresponding Chartbrew instance directly.

## Share Chartbrew reports in Shopify

Chartbrew opens the default report first. In Shopify admin, expand the app in the sidebar. On mobile, open the app menu in the title bar. Managers can open **Manage reports**. Only the store owner can open **Settings**. Everyone can open **About** for documentation, support and the privacy policy. The **…** menu next to the report tabs also lets you reload the report.

If you use the local callback, restart it after this update. The callback must serve the new pages under `/apps/shopify/home/` and the stylesheet, logo and scripts under `/apps/shopify/`.

1. Build the client with `npm run build` in `client/`. The API serves the embedded report page and its assets from `client/dist/`. Include that directory in the API deployment. Run `npm run db:migrate` in `server/`.
2. In Chartbrew, open **Integrations → Shopify**. Use **Connect store** for a new store. For a connected store, select **Manage store**. A team owner or admin can approve an existing team report for that store.
3. In Shopify admin, select your development app under **Apps** and open **Manage reports**. Select **Show report → Show in Shopify** for an approved report. Use **Set as default** to choose the report that opens first. The other tabs appear alphabetically. Choose **Back to reports** to return to the tabs. Staff with app access can switch tabs without signing in to Chartbrew.
4. Check the staff view in a separate Shopify staff profile with access to the app and no Chartbrew session. Switch between two reports, then reopen the app and verify the main report opens.
5. A staff member can choose **Request report management**. In **Settings → Report managers**, the owner can approve the request or remove access. A manager can show and hide approved reports and choose the default. Lists with more than five reports have a search field. Only the owner can change the report source and manage staff permissions.
6. Use **Hide** in Shopify to hide a report. Use **Remove access** in Chartbrew to revoke its approval and stop staff from opening it. If you remove the main report, Shopify opens the next shared report. **Disconnect store** ends report access and removes the orders and refunds imported by that connection.

### Use a self-hosted report source

Deploy this version of the Chartbrew API and built client on the self-hosted instance. Build with `npm --prefix client run build`. Apply migrations on the Shopify app host with `npm --prefix server run db:migrate` using its database environment. The self-hosted API must be reachable over public HTTPS and its Data API must be enabled. It serves the report viewer under `/apps/shopify/viewer/` and the report data under `/api/v1/shopify/reports`.

1. In the self-hosted instance, open **Settings → Team → API keys**. Give the Data API key read access to the dashboards the store may use. Add refresh permission if staff will use date or variable filters that query the source.
2. In Shopify, open **Settings → Report source → Self-hosted Chartbrew**. Enter the HTTPS API origin and the key. Select **Save connection**.
3. Open **Manage reports → Available to add**. Show the reports staff should see. A new connection starts with an empty list. Replacing the key keeps the accessible tabs and default when the API address and team match. A different instance or team starts a new selection. For a binding saved on an older version, rotate the key before you revoke the old one so the app can verify the original team.
4. To return to the managed reports, select **Managed Chartbrew** in Settings and save. This restores the managed selection and removes the saved self-hosted key from the Shopify app host. Revoke the key in the self-hosted instance when it is no longer needed.

This setting controls the report source in Shopify. Order imports still use the Shopify source configured in Chartbrew. The Shopify app host stores the self-hosted key encrypted and uses it to request report data. Shopify staff never receive the key.

## Verify changes locally

These tests use disposable database containers. The browser command uses the already running local client and API. It opens an isolated browser, uses generated order data and substitutes a test App Bridge session. It loads the public Polaris component library. Add `--capture` to update the three fixture screenshots.

```sh
npm run test:pure
npm run test:database
CB_DB_DIALECT=postgres CB_DB_DIALECT_DEV=postgres npm run test:database -- tests/integration/shopifyReporting.test.js tests/integration/shopifyInstall.test.js tests/integration/shopifyCapacity.test.js tests/integration/chartTemplateRoute.test.js
node scripts/shopify-browser-check.js
```

In `client/`, run `npm test` and `npm run build`. For a signed webhook replay, run `npm run test:database -- tests/integration/shopifyInstall.test.js`. The fixture signs the exact bytes, resends a delivery, checks erasure and uninstalls a disposable binding. Use that fixture for destructive checks.

## Operate the import

The first import covers 30 shop days. The repair extends coverage to accessible orders from the last 60 days. Incremental refreshes overlap the prior checkpoint by ten minutes. A revision becomes visible only after its last page succeeds. The latest 25 orders use a separate read. Refund totals refer to successful transactions on accessible orders. The backlog counts accessible uncanceled orders with a shippable line and positive Shopify fulfillable quantity. The pinned API exposes this field under `read_orders`. Shopify marks the field deprecated. Recheck it before an API upgrade and assess the fulfillment-order permissions if a replacement becomes necessary. [Shopify line items](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/LineItem) Use the reported coverage start when interpreting either metric.

Run `node scripts/shopify-health.js` to check the last success for each connection and the oldest pending receipt. Exit code 2 indicates an expired import lease, refresh lag above 30 minutes, or a privacy request at least 25 days old. Run it from the same environment as the worker. Monitor the `shopifyReports` queue for failed jobs. The recurring scheduler checks pending work each minute, refreshes active stores every 15 minutes and requests a repair once a day. If the worker stops, restore the database and Redis connection, restart the primary API worker, then run `node scripts/shopify-preview.js TEAM_ID CONNECTION_ID --refresh`. A stalled lease expires after five minutes. Preserve the last published facts while a retry runs.

## Privacy and restore

The handler verifies the HMAC over the raw body and stores a receipt before acknowledgment. It retains only the references needed for work. The store owner can open **Customer data requests**, download the requested order and refund records, deliver them to the verified requester and select **Mark delivered**. Revenue or scheduling access does not grant permission to download a disclosure. Support owns follow-up if a merchant cannot use App Home.

Uninstall, loss of order scope, and owner disconnect disable the hosted credentials and prevent further publication. The worker removes facts and invalidates derived chart data, prepared snapshots and caches. Customer erasure stores keyed order markers so a later import cannot restore those orders. Completed receipts age out after 30 days. Shopify’s compliance window also applies when a worker is unavailable. A delivery acknowledgment alone does not close a deletion request. [Shopify privacy requirements](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance)

For a restore rehearsal, keep ingress, workers, public charts and outbound mail disabled. Restore into an isolated database. Apply the authoritative post-backup revocations and erasure records before any read or publication. Invalidate affected request caches, prepared chart results and dashboard snapshots. Verify the erased IDs with the disclosure and replay fixtures. Restart the importer only after its active credentials and owning team have been reverified. If the authoritative deletion history is unavailable, quarantine the restored Shopify data. The hosting owner must verify backup expiry, downstream copies and restore procedures in the deployed environment. Downloads and reports previously sent to third parties require support follow-up.

For an application rollback, use the existing source availability setting to suspend Shopify reporting on the compatible API and worker. Add `shopify` to `CB_DISABLED_SERVER_SOURCES` and preserve its existing entries. Keep the signed webhook receiver and privacy worker running. The rollback fixture verifies that refresh stops while an outstanding customer erasure completes. Retain the additive tables. Before switching to an older binary, isolate its access to Shopify connections, charts and public snapshots. A version without the Shopify plugin can resolve an unknown subtype to the generic API source. Keep the compatible receiver in service until all pending privacy work is complete. Save a backup before any reviewed schema removal. Removing the Shopify source from a release must not make old public chart snapshots available again.

## App Store review packet

**Proposed listing copy.** Open your team's Chartbrew reports inside Shopify. Choose which reports staff can see, set the default tab, and connect managed or self-hosted Chartbrew.

**Scope.** `read_orders` supplies order dates and status, shop-currency amounts, refund transactions and remaining shippable units. Older history, identified customer cohorts and Shopify Analytics reports require separate product and access decisions.

**Billing.** Development stores can test the app without Partner credentials. For public stores, configure these values in the API and worker environment, then restart both processes.

- Set `CB_SHOPIFY_PARTNER_ID` to the numeric Partner ID from the Partner Dashboard URL.
- Set `CB_SHOPIFY_PARTNER_APP_ID` to the numeric part of the public app's Partner App GID.
- Set `CB_SHOPIFY_PARTNER_TOKEN` to a Partner API client access token with **Manage apps** permission. Create the client in the Partner organization's settings. Keep its token on the server.

The app checks the active subscription for the installed app and store. The owner can open Settings and handle privacy requests during a billing outage or without a plan. Report viewing and order imports still require access. [Partner API setup](https://shopify.dev/docs/api/partner/latest) · [Active subscription](https://shopify.dev/docs/api/partner/latest/queries/activeSubscription)

**Reviewer journey.** Use a disposable store and two Chartbrew reports. Connect the store, approve both reports in Chartbrew, show them in Shopify, and set the default. Open Shopify as a staff viewer without a Chartbrew login and switch tabs. Request report management with a non-owner account. Approve it as the owner, change the default as the manager, and remove the permission. Revoke one open report in Chartbrew and verify the staff tab disappears. For a self-hosted connection, rotate the key and check which tabs remain. Finally disconnect and reinstall on the disposable store. Verify regular-store billing with a test contract. Give reviewers dedicated accounts through the private review channel.

**Owner review.** Confirm the controlled HTTPS host, restricted-staff test, live token rotation, bulk permission, webhook delivery, data access approval, Partner API wiring, backup controls and reviewer accounts. Review the listing and the existing privacy policy for the deployed data flow. Support and privacy pages both resolve. [Chartbrew support](https://chartbrew.com/support) · [Chartbrew privacy policy](https://chartbrew.com/legal/privacy-policy)
