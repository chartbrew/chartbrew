# User Authentication

This document covers all authentication and user management flows in Chartbrew.

## Signup Flow

- **Endpoint**: `POST /user` in [`server/api/UserRoute.js`](../api/UserRoute.js)
- Uses `UserController.createUser()`
- Returns a token created with `jwt.sign(..., app.settings.encryptionKey, ...)`
- The first user becomes a platform admin only after Chartbrew creates a `teamOwner` role for that user.
- The platform-settings migration applies the same check to an existing instance.

## Login Flow

- **Endpoint**: `POST /user/login` in [`server/api/UserRoute.js`](../api/UserRoute.js)
- Uses `UserController.login(email, password)`
- Supports:
  - bcrypt passwords (`$2a$`, `$2b$`, `$2y$`)
  - legacy `simplecrypt` passwords (auto-migrated to bcrypt on successful login)
- If 2FA is enabled for the user, the route returns a **2FA challenge** payload instead of a token:
  - `{ user_id, method_id, method }`

## Token Verification

- **Module**: [`server/modules/verifyToken.js`](../modules/verifyToken.js)
- Verifies HS256 session tokens only with `settings.encryptionKey`
- Rejects tokens with a `newEmail` claim, including previously issued email-change tokens, for API and socket authentication. These tokens remain valid for email confirmation.
- Loads the user from DB and places a sanitized user on `req.user`
- Compares the session version in the token with the stored user version. Tokens without a version use version 0. Password resets increase the stored version and disconnect active user sockets.

## 2FA Endpoints

- **2FA challenge** happens via `POST /user/login` (see above)
- **Validate 2FA login**: `POST /user/:id/2fa/:method_id/login`
  - Calls `UserController.validate2FaLogin(userId, methodId, token)`
  - On success, issues a normal tokenized user response
  - Implementation note: the route currently reads `method_id` from the **request body** (`req.body.method_id`), even though `:method_id` is also present in the path.

## Password Reset Flow

- **Request reset**: `POST /user/password/reset`
  - Always returns `{ "success": true }` immediately and handles rejected reset requests without exposing account or mail errors.
  - Controller path: `UserController.requestPasswordReset(email)`
    - Sets `User.passwordResetToken` to a new UUID-based token with a 30-minute expiry
    - Emails a reset URL like:
      - `${settings.client}/passwordReset?token=${passwordResetToken}`
- **Change password**: `PUT /user/password/change`
  - Controller path: `UserController.changePassword({ token, password })`
  - Finds the user by the non-expired `passwordResetToken`, then:
    - Updates password (bcrypt)
    - Clears `passwordResetToken`
    - Increases `sessionVersion` in the same update to revoke existing sessions

## Email Update Flow

- **Request email update**: `POST /user/:id/email/verify`
  - Protected by [`server/modules/verifyUser.js`](../modules/verifyUser.js) (token user must match `:id`)
  - Calls `UserController.requestEmailUpdate(id, newEmail)`
    - Rejects if `newEmail` already exists
    - Generates a JWT signed with `settings.encryptionKey` that includes:
      - `{ id, email, newEmail }`
    - Sends an email to the **new email address** with a URL like:
      - `${settings.client}/settings/profile?email=${token}`
- **Apply email update**: `PUT /user/:id/email/update`
  - Protected by [`server/modules/verifyUser.js`](../modules/verifyUser.js)
  - Calls `UserController.updateEmail(id, token)`
    - Verifies JWT and validates that the request `id` matches token `id`
    - Checks `newEmail` is still available
    - Updates `User.email` to `newEmail`

## User Management Endpoints

- **Get user by id**: `GET /user/:id`
  - Protected by [`server/modules/verifyUser.js`](../modules/verifyUser.js) (token user id must match `:id`)
- **Update user**: `PUT /user/:id`
  - Protected by [`server/modules/verifyUser.js`](../modules/verifyUser.js)
  - Only `name`, `icon`, and `tutorials` are accepted from this route.
  - `UserController.update()` also removes `admin` before all normal user updates.
- **Delete user**: `DELETE /user/:id`
  - Protected by [`server/modules/verifyToken.js`](../modules/verifyToken.js) and additionally checks `req.user.id === :id`
- **Admin listing**: `GET /user`
  - Protected by `verifyToken` and checks `req.user.admin`
  - No API route can grant the platform-admin role.

## Platform Administration

- `User.admin` is a global platform-admin flag. It is not a team role.
- The authenticated user response includes this flag so the client can show the Platform tab.
- Every platform-settings route reloads the user from the database and checks `req.user.admin === true`.
- Hiding the Platform tab is not an authorization control.
- See [`server/docs/agents/platform-settings.md`](./platform-settings.md) for the settings registry and API boundary.


## Team-wide roles

`shared/roles.json` defines team, admin, editor, and viewer role groups.

- `teamEditor` has Client Editor permissions across all current and future team dashboards. It can also create dashboards. It cannot delete dashboards, manage members, change connection settings, or edit dataset queries.
- `teamViewer` can read all current and future team dashboards. It cannot write through the UI, API, AI, or MCP.
- All four team roles can export charts and data without a project selection or export flag.
- Client roles keep their selected-dashboard scope. A change from a team role to a client role requires an explicit dashboard selection; exports default to disabled for that change.
- Onboarding offers team roles only and defaults to `teamEditor`.

Role values use the existing string column. No database migration or new configuration is needed. API key scopes are checked against the current role, so a role change also removes stale write access.

## Team single sign-on

Run `npm ci` and `npm run db:migrate` in `server/`. Restart the API and rebuild the client for deployment. Set the existing public API and client URLs to their HTTPS addresses. Configure the existing SMTP settings for team invitations and recovery notices.

1. As team owner, open **Settings → Single sign-on**. Register the displayed redirect URI with the OIDC provider, or use the displayed SAML entity ID and assertion consumer service URL. For SAML, configure the provider to sign both the response and the assertion. Import its metadata, including overlapping signing certificates during renewal.
2. Save the draft, test it, and activate it. Use the team sign-in link to link your account. Save the recovery link and recovery codes before requiring SSO.
3. Use **Business profile** to edit the organization name and logo. Return to **Single sign-on** to preview and publish them. To enable discovery from the general sign-in page, add the displayed TXT record to the exact email domain and select **Verify domain**.
4. Invite members from team settings. Active SSO teams send a single-use invitation to each recipient. Sign-in uses the membership and project access that the owner or admin assigned.

For an internal OIDC provider, the instance administrator can mount a JSON array of exact trusted HTTPS origins at `server/config/sso-trusted-origins.json`. Include the issuer origin and each private token or key endpoint origin. Chartbrew still checks resolved addresses, blocks metadata services, and rejects redirects on backend provider requests.

The OS eligibility decision is in `server/modules/teamSso/access.js`. Both adapters use the same account linking, session, and recovery rules. A change to the active provider revision ends existing team sessions.
