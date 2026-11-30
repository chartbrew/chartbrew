# Team single sign-on with OIDC and SAML

Status: implemented in Chartbrew OS · 28 November 2026

[Self-hosted setup guide](../../server/docs/agents/user-authentication.md#team-single-sign-on)

## Chartbrew OS scope

Self-hosted team owners can configure OIDC or SAML, publish branded sign-in and invitation pages, and require SSO for their team. Each team can have one active connection and one draft replacement. Setup requires no Cloud account, subscription, or new environment variable.

## Organization branding and sign-in routing

Use the existing team as the organization. Reuse the business profile name, uploaded logo, image validation, and logo editor. Default to the team name when the business name is empty. Show the name alone when there is no logo. Let the owner preview and explicitly publish the public sign-in identity. Use only the approved name and logo on public pages. Changes to the business profile require a new preview and publication before they appear on sign-in pages.

| Entry point | Behavior |
| --- | --- |
| Team sign-in link or private dashboard link | Resolve the team on the server. If SSO is required, start sign-in at its provider and return to the requested page. If SSO is optional, show the branded page with both sign-in methods. |
| Valid invitation | Show “Join {organization}” on the invitation and account creation pages. Apply the invited team's policy even if the recipient uses a different email domain. |
| General sign-in or signup | Start with Chartbrew branding. After email entry, use the exact domain to find teams with verified, enabled discovery. For one match, show its branding. On sign-in, redirect for required SSO or offer both methods for optional SSO. On signup, offer organization sign-in for existing members and require an invitation to join. For zero or multiple matches, keep the normal flow. |

For optional email discovery, give the owner a team-specific DNS TXT challenge. Verify the exact domain before enabling routing. A business profile website or domain is only a suggestion. Recheck ownership periodically and stop routing when proof is removed. Match domains without checking whether the email belongs to a registered user. Branding grants no access. Use the existing auth layouts for all Chartbrew-hosted steps. The provider controls its own sign-in page.

## Porting to Cloud

Keep migrations, protocol adapters, branding resolution, routing, and team access checks in OS. Isolate SSO routes and components in feature files with small changes at the existing registration points. Use one server-side eligibility decision that allows all OS teams. Cloud can supply its Professional plan check at that point and use the server result in the same UI. Keep billing rules, plan names in product copy, and subscription lifecycle tests in the Cloud repo. Loss of eligibility must never turn required SSO into password access automatically.

## Setup and recovery

1. In team settings, the owner selects OIDC or SAML. Show the callback URL and, for SAML, the Chartbrew entity ID and assertion consumer service URL. Derive these from the configured public origin so they also work behind a reverse proxy.
2. For OIDC, enter the issuer, client ID, and client secret. For SAML, import provider metadata and select a persistent subject if the provider uses a custom attribute. Encrypt secrets at rest and make them write-only.
3. Test the draft in a separate sign-in flow tied to the owner and the exact configuration revision. A test grants no team session. Activate only a tested revision. Offer optional sign-in first, with a team-specific sign-in link. Require a successful owner sign-in and a saved recovery code before enabling enforcement.
4. Give the owner single-use recovery codes. Store only hashes. Require fresh account authentication, including configured two-factor authentication, plus a code for recovery. Recovery permits repair or explicit removal of the SSO policy only. Record the action and notify the owner. Support draft testing and atomic replacement while the current provider serves members.

## Identity and access

- Start sign-in from Chartbrew. Bind each short-lived transaction to the browser, team, connection revision, and a local return path. Consume it once across all server instances. Both adapters return a verified external identity to the same team access code.
- Store identity links by connection, issuer, and stable subject. Use OIDC `iss` and `sub`, or the SAML issuer and a persistent `NameID` or immutable attribute. Require fresh proof of the existing Chartbrew account before linking. An email match alone grants no link. Provider replacement requires a new link if the identity namespace changes.
- Use current memberships and the existing invitation flow. New users must complete the invitation sent to their mailbox. Keep the role and project limits from the invitation. Provider claims cannot create memberships, assign roles, or update the account email.
- Attach SSO proof to the current session and team. The server checks the resource's team, current role, active connection revision, and proof expiry on every protected request, including nested resources and exports. Apply enforcement to client members as well as staff. Filter account-wide lists by team access. A team provider cannot authorize another team, platform administration, or a change to global account credentials.
- Limit team proof to eight hours or an earlier provider session deadline. Token renewal cannot extend it. Check membership removal immediately. Existing password sessions and password reset still require SSO to enter a protected team. Public shares and machine credentials retain their own access policies. Document these paths before an owner enables enforcement.

## Protocol requirements

| Adapter | Required behavior |
| --- | --- |
| OIDC | Use a maintained library, authorization code flow, PKCE S256, state, and nonce. Validate the ID token signature, exact issuer, audience, authorized party when applicable, and expiry. Support signing-key rotation. [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html) · [OAuth security guidance](https://www.rfc-editor.org/rfc/rfc9700.html) |
| SAML 2.0 | Use a maintained library and Chartbrew-initiated requests. Read identity only from a verified signed assertion. Validate issuer, audience, destination, recipient, time limits, and request correlation. Reject replay across server instances. Support overlapping signing certificates during renewal. [OWASP SAML guidance](https://cheatsheetseries.owasp.org/cheatsheets/SAML_Security_Cheat_Sheet.html) |

Restrict outbound discovery and key requests to trusted provider destinations. Block loopback, private, and infrastructure metadata destinations, including redirects. Support internal self-hosted providers only when the instance administrator explicitly trusts their destinations. Treat uploaded XML as untrusted and disable external entity resolution. Audit configuration changes, enforcement, recovery, and sign-in failures. Exclude credentials, assertions, and tokens from logs. Directory provisioning (SCIM), group-to-role mapping, and provider-initiated sign-in are outside this release.

## Acceptance checks

- Complete setup, optional sign-in, and required sign-in with each protocol on a self-hosted instance with no Cloud services.
- Verify published branding on sign-in and invited signup, including a missing logo, a contractor invitation, an invalid invitation, and a direct dashboard link. Confirm general signup cannot grant team membership.
- Test exact verified, unverified, ambiguous, and removed domains. Verify that two addresses on the same domain get the same discovery result regardless of account status.
- Substitute an ineligible result in a server test. Check that direct setup and activation requests are denied and protected data still requires the configured policy.
- Test an existing member, an invited client, an uninvited user, and the same email from two providers. Confirm each user can access only the intended team and projects.
- Test team switching, direct dashboard links, account-wide lists, password reset, session renewal, and member removal. Verify that a team-issued sign-in cannot change global credentials or access another team.
- Reject expired, mismatched, unsigned, or replayed responses as applicable. Test SAML browser POST behind a reverse proxy and concurrent callbacks on separate servers.
- Rotate keys and certificates. Test a failed draft, a provider switch, and single-use recovery during an outage. Verify existing installations continue to work after migration with SSO unconfigured.
