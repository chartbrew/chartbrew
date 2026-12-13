# Shopify reporting for Chartbrew

## Phase 1 · Shopify connection in Chartbrew

On Chartbrew Cloud and self-hosted Chartbrew, a team owner or admin connects a store from **Connections → Create connection → Shopify**. The same Shopify organization must own the store and its installed app. The app needs `read_orders`. Chartbrew uses its client ID and secret to read orders, refunds and fulfillment data.

The team can preview orders, save datasets and add selected charts to an existing dashboard. Reports use the store's time zone and currency. Keep the hosted app credentials unset for this release. See the [setup guide](FS-20261207-shopify-runbook.md) and [acceptance report](FS-20261207-shopify-acceptance.md).

## Later release · Embedded Shopify app

The embedded app lets a merchant link a Chartbrew team and view approved reports inside Shopify admin. It shares the connection, datasets and templates with the standalone source. Public installation, billing and App Store submission require a separate release.

## Product goals across both releases

| Merchant task | Product behavior | Release test |
|---|---|---|
| Connect a store | Start in either app. Verify access on both sides. Select the team and project explicitly. Return to the selected store after sign-in. | Repeating both install paths produces one active binding. A second team cannot view, claim, or detach it. |
| Understand the business | Embedded App Home shows order count, refund amount, data freshness, and outstanding fulfillment work. Offer 7-day and 30-day ranges and an order drill-down. | A merchant can answer a question inside Shopify before opening Chartbrew. Empty, incomplete, and disconnected states each give the correct next action. |
| Build a client report | In Chartbrew, choose a metric or a row dataset, period, and filters. Add selected charts to an authorized dashboard. Use existing scheduling, sharing, and permissions. | Preview, chart, scheduled refresh, and embedded summary agree for the same store, period, filters, and currency. |
| Trust the numbers | Count orders, refunds, and line items at their own grain. Show coverage and store time zone. A refund recorded today against last week's order belongs to today’s refund report. | Reconciliation fixture balances to the penny. More than 25 orders, a late update, and a duplicate delivery each produce the expected total. |
| Leave or reconnect | Stop access on uninstall, process privacy requests, and preserve authorized dashboard definitions where possible. Reconnect requires consent. | Uninstall during a refresh prevents further publication. Reinstall cannot recover deleted data from cache or bind a different team silently. |

## Advanced uses and scope

| Use case | Question and proposed data | Delivery |
|---|---|---|
| Agency portfolio | Show weekly orders, refunds, and aging backlog across authorized client stores. Keep stores and currencies separate. | First release supports separate connections and charts on an authorized dashboard. Add portfolio rollups after testing access per connection. |
| Refund monitoring | Alert when successful refunds exceed a shop-currency threshold. Drill into refund date and affected orders. | First release provides the metric. Reuse existing Chartbrew alert delivery where available. |
| Product performance | Rank variants by ordered units and allocated discounts. Split refunded units from refunded money. | Next pack. Requires complete line-item and refund-line pagination, stable variant IDs, and support for deleted variants. |
| Paid acquisition | Compare daily store results with ad spend. Show a blended ratio only for aligned dates and currencies. | Next pack. Use Chartbrew joins on aggregated daily datasets. Campaign attribution needs separate source evidence. |
| Retention | Compare repeat purchase rates by first purchase month. | Later. Requires approved customer access, adequate order history, and a documented guest-order rule. |
| Margin and cash | Compare product contribution after cost, or collections with provider payouts. | Later. Requires effective-dated costs or a separate payout source. Keep estimates labeled and reconcile each source independently. |
| Shopify-native reports | Offer Shopify-defined sales metrics where exact Shopify Analytics parity matters. | Optional ShopifyQL adapter. Its extra permissions have a separate approval and product decision. [ShopifyQL requirements](https://shopify.dev/docs/apps/build/shopifyql/graphql-admin-api) |

## The first session in the embedded app

A store operator opens Chartbrew in Shopify on Monday morning. They see seven complete days of orders, the change from the previous seven days, and orders still waiting for shipment. They select **Over 48 hours** and open the oldest order in Shopify. A team admin saves the same report to the client’s Chartbrew dashboard. On Friday the client receives it through an existing report schedule. The merchant can use the store report without access to the agency’s other charts.

Build the following three interactions into M4. Each must work on real report results and have a fixture with enough data to demonstrate it.

| Interaction | Behavior | Acceptance example |
|---|---|---|
| **What changed?** | Compare the selected complete days with the immediately preceding period of equal length in the shop time zone. Show current value, previous value, absolute change, and percent change where defined. Give a link to each period’s contributing records. Use deterministic arithmetic. | With 12 orders after 8, show “12 orders, up 4 (50%)”. With 3 after zero, show “3 orders, up 3”. If prior coverage is missing, show the dates available and omit the comparison. A 30-day comparison needs 60 complete local days. |
| **Which orders need attention?** | List open orders oldest first. Show order number, age, remaining shippable units and the last update. Open the selected order in the correct Shopify admin. Show the observation time and the earliest covered order date. | Of three orders aged 23h, 48h and 49h, two still have shippable units. If only the 48h and 49h orders qualify, the over-48h card opens exactly the 49h order. A canceled or fully fulfilled order disappears on refresh. |
| **Use this in my client report** | From Shopify App Home, offer chart templates for an authorized dashboard. In the Chartbrew dataset builder, preview the underlying rows and save the reusable dataset. Use the standard chart and dashboard selection after save. Offer the dashboard’s existing schedule controls after save. | Save Daily orders and Successful refunds twice. The dashboard contains one copy of each chart. A user with access only to Store A cannot discover Store B by opening the dashboard link or changing an order identifier. |

For the marketplace version use a **hosted iframe App Home** with Shopify App Bridge and Polaris web components. Shopify supports public distribution for that surface. The extension-only App Home supports custom distribution. Keep Chartbrew sign-in in a top-level window. After linking, a Shopify staff member with order access can use the embedded report without signing in to Chartbrew each day. [App Home models](https://shopify.dev/docs/apps/build/app-home) · [Distribution methods](https://shopify.dev/docs/apps/launch/distribution)

## Expansion after the first release

| Next deliverable | Product and data contract | Test that unlocks release |
|---|---|---|
| **Refund watch** | A merchant chooses a shop-currency amount and a complete-day period. Show successful refund transactions, the orders involved, and the comparison period. Reuse Chartbrew’s metric alerts. A later Shopify Flow trigger can send a merchant-configured notification with the amount, currency, shop-local date and report link. | For a GBP 50 threshold, GBP 49 produces no event. Crossing to GBP 51 produces one event. A repeated import produces none. Test delivery only to a disposable destination. [Shopify Flow triggers](https://shopify.dev/docs/apps/build/flow/triggers) |
| **Order context inside Shopify** | An order-details block shows when the order entered a report, its outstanding shippable units and its successful refunds. Resolve the order in the current installation and check staff order access on every request. | The same order number in two stores resolves to different records. Revoked order access removes the detail. A deleted order has an empty state. [Shopify admin extensions](https://shopify.dev/docs/apps/build/admin) |
| **Product movers** | Compare units per variant across equal periods. Store line IDs, variant IDs, ordered quantity, refunded quantity and discount allocations separately. Show unlinked or deleted variants under their retained order-line label. | A split refund changes refunded units only once. Order count and order value remain identical before and after expanding line data. |
| **Agency spend and orders** | Join daily ad spend and Shopify order value after aggregating each source to one row per shop, currency and aligned day. Show sources, coverage, spend and the ratio of order value to spend. Let the agency select which stores a client can see. | Missing spend shows unknown. Zero spend leaves the ratio empty. Different currencies require separate series. A client export enforces the same store access as the dashboard. |
| **Returning buyers** | With approved customer access and sufficient history, group identified customers by the shop-local month of their first known order. Report guest orders separately. Label the first observed purchase when earlier history is unavailable. | A guest order changes the guest count only. Removing a customer clears identifying and derived cohort records according to the retention policy. |
| **Profit and payout reconciliation** | Add effective-dated unit cost, discounts and refund facts for a contribution estimate. Separately reconcile payment processor balance transactions, fees and payout IDs to bank-settlement dates. | Missing historical cost shows incomplete coverage. A split payout can reconcile across two dates without counting the original order twice. |

These packs can be assigned independently after M5. Price, protected access, long-term retention, and public listing approval stay with the product owner. The period comparison and fulfillment drill-down use the existing order scope.

## Delivery boundary

Use the [implementation plan](FS-20261207-shopify-production-implementation-plan.md) for the data model, test cases and recovery procedures. The [App Store checklist](shopify-app-store-checklist.md) applies to the later embedded release.
