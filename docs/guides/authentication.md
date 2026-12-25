---
sidebar_position: 2
sidebar_custom_props:
  icon: auth
---

# Authentication

Every request carries `Authorization: Bearer <token>`. How you obtain that token depends on who is calling.

| Caller | Credential | Who authenticates |
| --- | --- | --- |
| **Multi-company software partner** | One partner key, plus a `KISS-Company` header naming the company per request | Your server |
| **Single-company or location-scoped integration** | Per-company API token (company key) | Your server |
| **Tenant (your app's user)** | Short-lived KISS access token minted by your backend using a per-company API token (`tenants:auth`) | Your app's own login, then your backend |

## Partner API tokens

API keys and tokens authenticate server-to-server requests. KISS supports two server-to-server credential models:

- **Multi-company partner key + `KISS-Company` header**: if you build software that syncs units and tenants across many companies, KISS issues one partner key that reaches every company that has enabled your integration. Send that key in `Authorization: Bearer <partner-key>`. Add `KISS-Company` for scoped calls, but omit it on `GET /vendor/companies`. See [One key for many companies](/guides/partner-keys) for that flow.
- **Per-company API token (company key)**: scoped to a single company, and optionally to specific locations within that company. Per-company tokens remain supported for single-company integrations, location-scoped access, and minting tenant sign-in sessions (`tenants:auth`).

The sections below cover per-company API tokens, scopes, request headers, and tenant sign-in.

### Create a token

Per-company API tokens come with the Complete plan or the API and MCP add-on. On any other plan, the API refuses the token with `403` and the message "API keys aren't included in the KISS plan for …". Ask KISS to add API access to your plan.

Create a per-company API token in the KISS web admin portal:

1. Sign in to the [KISS Dashboard](https://app.keepitsimplestorage.com) and open **Company Settings**.
2. Click the **API** tab. (This needs company admin permission; if you do not see it, ask KISS to adjust your user or issue the token for you.)
3. Name the token (for example `acme-pms-integration`) and create it. A new token carries the unit and log scopes by default; the tenant scopes are opt-in, so open **Customize permissions** and tick the ones you need — `Tenants Read`, `Tenants Write`, or `Tenant Sign-In`. If your company has more than one location, you can also limit the token to specific ones under **Limit to locations**.
4. **Copy the token immediately.** It is shown once and cannot be retrieved afterwards by anyone, including KISS support. If you lose it, create a new token and revoke the old one.

### Token lifetime

A company API token expires one year after it is created. From then on every request with it answers `401 Unauthenticated`, the same as a revoked token. KISS does not warn you before it lapses, so note the creation date: create the replacement in the **API** tab before the year is out, deploy it, then revoke the old one.

### Location-scoped tokens

By default a token reaches **every location** in its company. You can instead bind it to one or more specific locations — useful when you want a key that touches your test store and cannot reach production.

A location-scoped token behaves as if the other locations do not exist:

| Operation | Out-of-scope location |
| --- | --- |
| `GET /units` and other lists | Filtered out of results |
| `GET /units/{unit_id}` | `404 Not Found` |
| Single-unit writes addressing a unit | `404 Not Found` |
| Single-unit writes naming a location (`location_id`, `external_location_code`) | `422 Unprocessable Entity` |
| Bulk `PATCH /units` | Per-item error in `data.errors`, see below |

Three things worth knowing:

- **Unscoped tokens are unchanged.** A token with no location binding reaches the whole company exactly as before.
- **A token bound to exactly one location can omit the location entirely** on writes — the API infers it, the same way it does for a single-location company. See the [PMS integration guide](/guides/pms/quickstart#identifiers-and-locations).
- **The bulk sync does not fail the whole request.** `PATCH /units` resolves a location per item, so an item pointing at a location your token cannot reach is rejected on its own and reported in `data.errors`, while the rest of the batch applies. The request still answers `200` unless *every* item failed, in which case it answers `422` with the same body. Check `data.failed` and `data.errors` rather than the status code alone.

:::caution A bulk scoping mistake still answers `200`
If you point a location-scoped key at a roster covering several stores, the out-of-scope rows are rejected while the rest apply, and the response still reads `200`. The rejections are reported, not swallowed: every one appears in `data.errors`. It is the status code that will not tell you. After each sync check `data.failed`, and read `data.errors` when it is non-zero. The counts always satisfy `data.total == data.created + data.updated + data.failed`.
:::

:::tip Isolating a test store
If you run a test facility alongside real ones under the same company, issue a separate token bound only to the test location. Without that binding, any unscoped token carrying a write scope (`units:write` or its `pms:write` alias) can write to production, regardless of how it is named.
:::

:::note No account yet?
If you do not have a KISS account, email [dev@keepitsimplestorage.com](mailto:dev@keepitsimplestorage.com) with your company details and integration use case to request a disposable test company and credentials.
:::

:::caution
API tokens and partner keys grant access to company data. Never expose them in client-side code, public repos, or logs. Revoke a per-company token from the **API** tab (or contact KISS to revoke a partner key) if it is ever exposed; revocation takes effect immediately.
:::

For software sync integrations, use the `units:read` and `units:write` scopes (`pms:read` and `pms:write` remain supported aliases). See the [Sync partners guide](/guides/pms/quickstart) for the end-to-end flow.

Add `tenants:read` if you need [`GET /tenants`](/reference/v-2-tenants-index) to reconcile tenant records before writing. It is separate from the unit scopes because that endpoint returns contact phone numbers, so no token reaches it unless you asked for it. `units:read` and `pms:read` do not imply it, and tokens issued before it existed do not carry it. Create a new token, or ask KISS to add it to yours.

Add `tenants:write` if you need [`PATCH /tenants/{tenant_id}`](/reference/v-2-tenants-patch) to claim, re-key, or update a tenant's name or phone number. It is a separate scope from `tenants:read`, `units:write`, and `pms:write`: none of them imply it, so a credential that already syncs units cannot write to a tenant until you add it explicitly.

Add `tenants:auth` to a **per-company API token (company key)** if your app signs its own users in and needs a KISS session for them — see [Signing in your tenants](#signing-in-your-tenants). It is separate from every other scope and distinct from a multi-company partner key because it mints a token that acts as one of a specific company's tenants.

### Use the token

Include your credential in the `Authorization` header of every request. When authenticating with a multi-company partner key, also send `KISS-Company` to select the target company; omit `KISS-Company` when authenticating with a per-company API token.

```bash
# Generate one write key per logical write. Reuse the exact same value only for exact retries.
IDEMPOTENCY_KEY=$(uuidgen)

curl -X PATCH https://api-app.keepitsimplestorage.com/api/v2/units \
  -H "Authorization: Bearer $KISS_PARTNER_KEY" \
  -H "KISS-Company: $KISS_COMPANY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  -d '{"units": [...]}'
```

:::tip Idempotency-Key
Every write accepts an `Idempotency-Key` header: any opaque string up to 255 characters (a UUID works well). Generate **one write key per logical write** and reuse it only for exact retries of that same request payload. The server stores the request hash and response of **successful** writes for 24 hours, so retrying the same key with the same payload returns the cached response without a second write. Failed and timed-out writes are not stored, so a retry re-runs them rather than replaying. Retrying the same key with a *different* payload returns `409 Conflict`.
:::

### Multi-company partners

Use the canonical sync scopes (`units:read`, `units:write`, `tenants:read`, `tenants:write`) on a partner key. `pms:read` and `pms:write` are legacy aliases for per-company keys. See [One key for many companies](/guides/partner-keys) for provisioning and company enablement.

Per-company API tokens remain supported for single-company integrations, location-scoped access to individual facilities, and minting tenant sessions. `POST /auth/tenant-tokens` (`tenants:auth`) requires a **per-company API token (company key)** rather than a multi-company partner key.

### Errors

| Status | Meaning |
| --- | --- |
| `401 Unauthorized` | Missing or invalid token |
| `403 Forbidden` | Token is valid but lacks the required scope |

## Signing in your tenants

Your tenants sign in through **your own app's authentication**. KISS does not add a second login. Instead, your backend turns the user it has already authenticated into a KISS session: holding a **per-company API token (company key)** with `tenants:auth`, it exchanges the tenant's id in your own system for a short-lived, tenant-scoped KISS access token, and hands that to your app. The app then sends it as `Authorization: Bearer <token>` on `GET /access` and passes it to the lock SDK.

Because the token is minted server to server for a tenant your system already knows, the user never sees a KISS login screen, and you keep full control of the experience in your own app.

### Mint a tenant token

`POST /auth/tenant-tokens`, authenticated with a **per-company API token (company key)** carrying the `tenants:auth` scope (not a multi-company partner key).

```bash
curl -X POST https://api-app.keepitsimplestorage.com/api/v2/auth/tenant-tokens \
  -H "Authorization: Bearer YOUR_COMPANY_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"external_tenant_id": "YOUR-TENANT-ID"}'
```

`external_tenant_id` is the id **your** system holds for that tenant — the same value `GET /tenants` returns and `PATCH /tenants/{tenant_id}` writes. The response carries the token, the moment it expires, and the tenant it belongs to:

```json
{
  "message": "User logged in successfully.",
  "data": {
    "token": "1|xxxxxxxx",
    "expires_at": "2026-09-18T15:48:31.000000Z",
    "user": { "id": "01KTSC4X57H4M49E661CW41BXE", "type": "tenant" }
  },
  "meta": {}
}
```

Things to build against:

- **The token lasts 15 minutes.** Minting a replacement ends only the previous KISS session for the same tenant, company, and mode (primary or guest). It does not end direct KISS sign-in. Reuse the current token until renewal rather than minting per device or request.
- **What the expiry is for.** It limits how long a token that leaks (a log, a stale cache) can fetch new data. It is not what decides whether a tenant may open a lock: that is re-evaluated server-side on every `GET /access`, so a tenant who has moved out or fallen behind gets an empty bundle no matter how fresh their token is. A short lifetime therefore costs you a re-mint, not access.
- **The token string and the access bundle it fetched are a pair.** The lock keys in `GET /access` are encrypted against the token that requested them, so the SDK needs that same string to unwrap a key — including after the token has expired for API calls, which is what makes an offline tap work hours later. A bundle without its token cannot be used.
- **KISS can end the session early.** On `401`, pause lock actions and discard the active bundle. Mint again only if the user is still eligible. A device already offline cannot learn about a revocation: apply the [offline deadlines](/guides/white-label/quickstart#offline-access) before allowing any tap.
- **`tenants:auth` is a separate per-company scope.** Neither `tenants:read`, `tenants:write`, nor the unit scopes (`units:read`, `units:write`, `pms:read`, `pms:write`) imply it, and a multi-company partner key cannot substitute for a `tenants:auth` company key. Create a per-company API token with `tenants:auth` explicitly enabled, or ask KISS to add it.
- **A primary tenant must already exist in KISS and carry your external ID.** An ID your token cannot reach answers `404`. Attach your ID to an account that has none with [`PATCH /tenants/{tenant_id}`](/reference/v-2-tenants-patch) first.
- **`409 tenant_profile_ambiguous`** means two separate tenant accounts your token reaches carry that id, so there is no single person to sign in. Reconcile the duplicate ids on your side, or ask your KISS contact to merge the records. A tenant renting at several of your locations under one id is unaffected and signs in normally.
- **What a primary session reaches.** Use it for `GET /access`, SDK activity logs, and [managing guest shares](/guides/white-label/quickstart#guests) on units the tenant owns. It cannot make payments, switch accounts, or use partner or manager endpoints.

| Status | Meaning |
| --- | --- |
| `403 Forbidden` | The token lacks the `tenants:auth` scope |
| `404 Not Found` | No eligible tenant or guest matches at a location your token reaches |
| `409 Conflict` | That external ID matches more than one tenant your token can reach |
| `422 Unprocessable Content` | Supply exactly one selector: `external_tenant_id` or `tenant_id` |

### Mint a guest token

Authenticate the guest in your own app first. From your backend, call the same [`POST /auth/tenant-tokens`](/reference/v-2-auth-tenant-tokens-store) with the company token and `{"tenant_id":"<guest KISS ULID>"}`. Read that ULID from `grantee.id` in the unit's [grant listing](/guides/white-label/quickstart#list-and-remove-guests). Omit `external_tenant_id`. KISS does not send a sign-in code.

The guest needs a current share at a location your company token can reach. The guest session can read the currently shared units and their associated gates and report SDK logs for them. It cannot reach the guest's own rentals or manage anyone's shares. Replacing a guest token leaves their primary session and direct KISS sign-in alone.

## Rate limits

Some requests are subject to rate limits. See **[Rate limits](/guides/rate-limits)** for how throttling works (`429` responses) and what is throttled today.

## Best practices

- **Store partner keys and company tokens securely.** Environment variables or a secrets manager, never source code. Use separate credentials per environment, run integration tests against a disposable test company only, and bind per-company test tokens to a test location so they cannot reach production.
- **A company-minted tenant token is valid for 15 minutes.** Minting again replaces the previous session of the same mode for that tenant and company; there is no refresh-token exchange.
- **Keep tenant tokens on the device.** Server-side operations use partner API tokens.
