# Chartbrew for the Shopify App Store

Submission checklist · 13 December 2026

This checklist applies to the future public app. Phase 1 only releases the Shopify connection in Chartbrew. Use a separate test store with sample orders for installation, recordings and removal. Keep credentials and private recordings out of this repository.

## 1. Resolve before recording

- [ ] **Distribution.** Check the Partner organization's App Store registration and submission eligibility. Register if necessary. The one-time fee is USD 19 per Partner account. Select public distribution on the production app. A custom distribution selection cannot be changed. [Distribution](https://shopify.dev/docs/apps/launch/distribution) · [Registration](https://shopify.dev/docs/apps/launch/distribution/revenue-share)
- [ ] **Pricing.** Decide what a merchant gets with a new account and an existing Chartbrew subscription. Avoid duplicate charges. Use Shopify billing for app charges unless Shopify approves an exception. Document how a merchant can start, change or cancel a plan. [Billing rules](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements) · [Shopify App Pricing](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing)
- [ ] **Plan selection.** Development stores bypass the subscription check in `server/apps/shopify/billing.js`. A regular store without a plan currently gets a support message. For Shopify App Pricing, send the owner to plan selection and verify the return to setup. For a free release, verify access with the actual free configuration. Test without a real charge.
- [ ] **Installation.** Start public installation in Shopify. Remove manual store-domain entry from any public installation or configuration path, including the managed connection form in Chartbrew. Keep the separate own-app option distinct. Test Shopify authentication before showing setup, including after reinstall. [Requirements 2.2 and 2.3](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements)
- [ ] **Embedded experience.** Check the external Chartbrew sign-in, team selection and dashboard shortcuts against requirement 2.2.2. Show how a merchant returns to Shopify to confirm, view and manage reports. Ask Shopify for clarification if an essential step must stay outside the admin.
- [ ] **Data accuracy.** Compare the same dates, time zone, currency and sales definition in Shopify and both dashboards. Check how each chart refreshes before comparing totals. Verify a new order and a refund after the next scheduled refresh.
- [ ] **Reconnect.** Test a reconnect during cleanup. Show progress and a clear retry action. Verify that the previous connection cannot expose reports after removal.

## 2. Configure and test the production app

- [ ] Set the actual client ID, HTTPS app URL, redirects and webhook destinations in the [production configuration](../../server/apps/shopify/shopify.app.production.toml.example). Verify that all links work outside the development network. Deploy the client, API and worker. Check the [release guide](FS-20261207-shopify-runbook.md) for billing configuration and import checks.
- [ ] Request [protected customer data access](https://shopify.dev/docs/apps/launch/protected-customer-data) before submission. Explain why reports need `read_orders`, order dates, amounts, refunds, fulfillment and the optional shipping country code. Test what happens when a field is unavailable. Exclude unnecessary customer identifiers and older order history.
- [ ] Test signed delivery and processing for `customers/data_request`, `customers/redact` and `shop/redact`. Verify invalid signatures fail. Test uninstall, loss of scope, order changes, deletion and refund updates. Check saved reports, cached results and backup recovery after deletion. [Privacy requirements](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance)
- [ ] Verify the current App Bridge loads first, session renewal works, offline tokens rotate and the app uses the GraphQL Admin API. Test an idle tab, Chrome Incognito with third-party cookies blocked, and a phone.
- [ ] Test a first installation with a new account, then an existing account. Choose a team, create the template, confirm sharing and wait for the first import. Repeat with an existing dashboard and **Connect only**. Test a store with no orders.
- [ ] Test all three shortcuts and the return after sign-in. Test report switching without a Chartbrew login, manager approval, hide/show, default selection, access removal, and a staff member without order permissions. Check that the Shopify sidebar works after every dialog.
- [ ] Test uninstall and reinstall on the disposable store. For paid plans, verify approval, decline, trial expiry, plan changes, cancellation and renewed approval. Check all advertised self-hosted features if offered.

## 3. Prepare the public listing

- [ ] Choose a consistent name, regular app category, accurate tags, primary language and supported languages. Write the subtitle, introduction, features, setup prerequisites and pricing. Explain which actions require a Chartbrew account. Keep pricing in the pricing section. Avoid unverified claims and testimonials.
- [ ] Publish working support, setup and privacy pages. Verify that the privacy policy covers Shopify data use, retention, sharing and deletion. Add support, API and emergency contacts, including the emergency phone number.
- [ ] Prepare a **1200 × 1200** PNG or JPEG Chartbrew icon and a **1600 × 900** feature image. A public promotional video is optional.
- [ ] Prepare **3–6 distinct desktop screenshots at 1600 × 900** and a mobile view for the responsive app. Use real interface screens with fictional store data. Remove browser controls, desktop backgrounds, personal information, pricing and Shopify logos. Write descriptive alt text. [Media guidance](https://shopify.dev/docs/apps/launch/shopify-app-store/best-practices) · [Image requirements](https://shopify.dev/changelog/posts/clearer-standards-for-app-listing-images)

| Suggested file | Capture | Suggested alt text |
| --- | --- | --- |
| 01-store-report.png | Populated report in the embedded app | Sales, orders and orders awaiting shipment in the store report |
| 02-template.png | Template chart selection in Chartbrew | A merchant selects charts for a store dashboard |
| 03-report-management.png | Two populated reports and one available report | A store owner chooses visible reports and the default tab |
| 04-shipping.png | Shipping map and country breakdown | Orders grouped by shipping destination |
| 05-report-access.png | Report access in Chartbrew | A team administrator chooses dashboards for a store |
| 06-mobile.png | Separate mobile capture | A merchant reviews orders on a phone |

Save the sample store and capture sequence now. Use the [existing QA images](shopify-qa/) as references. Capture final images after the interface and data are stable. Keep all public files separate from reviewer material.

## 4. Give reviewers a complete test

- [ ] Supply a dedicated Chartbrew test account with full access to an isolated team. Keep it usable after publication. Avoid a login that needs an employee, an SSO provider or a one-time email. Put access details only in Shopify's private testing instructions.
- [ ] Provide numbered steps and expected results for a store with orders and an empty store. Explain store-owner and staff permissions, account requirements, sample data, any import delay and how to test pricing. Include working test access to every advertised integration.
- [ ] Record a **required reviewer walkthrough** in English or with English subtitles. Use the release build. Hide passwords, tokens, personal data and unrelated tabs. Verify that a reviewer can play the link in a signed-out browser. [Review requirements 4.5.3–4.5.6](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements)

| Suggested recording order | Show the result |
| --- | --- |
| 1. Install from Shopify and approve access | The merchant sees setup and any applicable plan selection. |
| 2. Sign in to Chartbrew and choose the team | The merchant can create a template dashboard or use an existing one. |
| 3. Return to Shopify and confirm sharing | The first store report loads with sample orders. |
| 4. Open Edit dashboard, Create report and Manage connection | Each action opens the correct team and destination. |
| 5. Approve a second report and change its visibility | Staff can switch tabs. Hiding a report removes it from their view. |
| 6. Show settings and any other listed features | The owner can manage access and find support or disconnect. |

## 5. Submit

- [ ] Open the [App Store review page](https://shopify.dev/docs/apps/launch/app-store-review/submit-app-for-review). Verify that the organization is eligible, complete the listing and access requests, and pass all automated checks.
- [ ] Repeat the reviewer steps in a clean browser. Verify all links, test credentials, privacy pages and the recording. Choose [full visibility](https://shopify.dev/docs/apps/launch/distribution/visibility) for discovery in App Store search.
- [ ] Submit the production app. Monitor the review contact email. Keep the test environment available and record each requested change before resubmission.
