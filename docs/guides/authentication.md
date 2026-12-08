---
sidebar_position: 2
sidebar_custom_props:
  icon: auth
---

# Authentication

Every request carries `Authorization: Bearer <token>`. How you obtain that token depends on who is calling.

| Caller | Token | Who authenticates |
| --- | --- | --- |
| **Partner / PMS server** | Per-company API token | Your server |
| **Partner serving many companies** | One partner key, plus a `KISS-Company` header naming the company per request | Your server |
| **Tenant (your app's user)** | A short-lived KISS access token your backend obtains for them | Your app's own login, then your backend |

## Partner API tokens

API tokens authenticate server-to-server requests. A per-company token is scoped to a single company, and optionally to specific locations within that company.

If you serve many companies and do not want to hold one token per company, KISS also issues a single partner key that reaches every company that has enabled you. See [One key for many companies](/guides/partner-keys) for that flow; the rest of this page covers the per-company token.

### Create a token

You can self-serve in the KISS web admin portal:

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
If you do not have a KISS account, email [dev@keepitsimplestorage.com](mailto:dev@keepitsimplestorage.com) with your company details and why you want to integrate, and we will set you up with a sandbox company to build against.
:::

:::caution
API tokens grant access to your company's data. Never expose them in client-side code, public repos, or logs. Revoke a token from the same **API** tab if it is ever exposed; revocation takes effect immediately.
:::

For PMS integrations, scope the token to `pms:read` and `pms:write`. See the [PMS integration guide](/guides/pms/quickstart) for the end-to-end flow.

Add `tenants:read` if you need [`GET /tenants`](/reference/v-2-tenants-index) to reconcile tenant records before writing. It is separate from the unit scopes because that endpoint returns contact phone numbers, so no token reaches it unless you asked for it. `pms:read` and `units:read` do not imply it, and tokens issued before it existed do not carry it. Create a new token, or ask KISS to add it to yours.

Add `tenants:write` if you need [`PATCH /tenants/{tenant_id}`](/reference/v-2-tenants-patch) to update a tenant's name or phone number. It is a separate scope from `tenants:read`, `units:write`, and `pms:write`: none of them imply it, so a token that already syncs units cannot write to a tenant until you add it explicitly.

Add `tenants:auth` if your app signs its own users in and needs a KISS session for them — see [Signing in your tenants](#signing-in-your-tenants). It is separate from every other scope for the same reason: it mints a token that acts as one of your tenants.

### Use the token

Include it in the `Authorization` header of every request:

```bash
# Generate one key per logical write. Reuse the same value when retrying.
IDEMPOTENCY_KEY=$(uuidgen)

curl -X PATCH https://api-app.keepitsimplestorage.com/api/v2/units \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
  -d '{"units": [...]}'
```

:::tip Idempotency-Key
Every write accepts an `Idempotency-Key` header: any opaque string up to 255 characters (a UUID works well). The server stores the request hash and response of **successful** writes for 24 hours, so retrying the same key with the same payload returns the cached response without a second write. Failed and timed-out writes are not stored, so a retry re-runs them rather than replaying. Retrying the same key with a *different* payload returns `409 Conflict`. Use a fresh value per logical operation; reuse it only when retrying that operation.
:::

### Multi-company partners

A partner that serves many companies (a PMS vendor with dozens of operators, for example) still authenticates with a per-company token: you hold one token per company and send the matching one on each request. There is no cross-company token or refresh-token flow today. If you are integrating at this scale, contact KISS so we can help you provision and manage tokens across your operators. All tokens accept the same scopes and hit the same routes.

:::info Coming soon
OAuth 2.0 for multi-company partners (cross-company scopes and refresh tokens) is planned. Until it ships, use one per-company token each as above.
:::

### Errors

| Status | Meaning |
| --- | --- |
| `401 Unauthorized` | Missing or invalid token |
| `403 Forbidden` | Token is valid but lacks the required scope |

## Signing in your tenants

Your tenants sign in through **your own app's authentication**. KISS does not add a second login. Instead, your backend turns the user it has already authenticated into a KISS session: holding your company API token, it exchanges the tenant's id in your own system for a short-lived, tenant-scoped KISS access token, and hands that to your app. The app then sends it as `Authorization: Bearer <token>` on `GET /access` and passes it to the lock SDK.

Because the token is minted server to server for a tenant your system already knows, the user never sees a KISS login screen, and you keep full control of the experience in your own app.

### Mint a tenant token

`POST /auth/tenant-tokens`, authenticated with your company API token carrying the `tenants:auth` scope.

```bash
curl -X POST https://api-app.keepitsimplestorage.com/api/v2/auth/tenant-tokens \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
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

Eight things to build against:

- **The token lasts 15 minutes.** Minting again refreshes the session and replaces the previous token for this tenant at your company. It does not end sessions at other companies or the tenant's direct KISS sign-in. Mint once per sign-in rather than per device or request.
- **What the expiry is for.** It limits how long a token that leaks (a log, a stale cache) can fetch new data. It is not what decides whether a tenant may open a lock: that is re-evaluated server-side on every `GET /access`, so a tenant who has moved out or fallen behind gets an empty bundle no matter how fresh their token is. A short lifetime therefore costs you a re-mint, not access.
- **The token string and the access bundle it fetched are a pair.** The lock keys in `GET /access` are encrypted against the token that requested them, so the SDK needs that same string to unwrap a key — including after the token has expired for API calls, which is what makes an offline tap work hours later. A bundle without its token cannot be used.
- **KISS can end the session early.** A token can stop working when the tenant loses their last access at your company, their account is archived or deactivated, or KISS support ends their sessions. On `401`, drop the stored access bundle and mint again if the tenant should still be signed in.
- **`tenants:auth` is a separate scope.** Neither `tenants:read`, `tenants:write`, nor the unit scopes imply it, so a token that already syncs units cannot sign a tenant in until you add it explicitly. Tokens issued before it existed do not carry it — create a new one, or ask KISS to add it.
- **For a primary tenant, KISS must already have your external id.** An id your token cannot reach answers `404`. Attach your id to the primary tenant with [`PATCH /tenants/{tenant_id}`](/reference/v-2-tenants-patch) before signing them in.
- **`409 tenant_profile_ambiguous`** means two separate tenant accounts your token reaches carry that id, so there is no single person to sign in. Reconcile the duplicate ids on your side, or ask your KISS contact to merge the records. A tenant renting at several of your locations under one id is unaffected and signs in normally.
- **What a primary session reaches.** Use it for `GET /access`, guest management on the tenant's own units, and SDK lock and entry-point logs at your company. It cannot make payments, switch accounts, or use the partner or manager endpoints.

When company-bound sessions roll out, previously issued tenant tokens will return `401`. Mint a new token and fetch a new access bundle.

| Status | Meaning |
| --- | --- |
| `403 Forbidden` | The token lacks the `tenants:auth` scope |
| `404 Not Found` | No eligible tenant or guest matches at a location your token reaches |
| `409 Conflict` | That id answers for more than one tenant your token can reach |
| `422 Unprocessable Content` | Supply exactly one of `external_tenant_id` or `tenant_id` |

### Mint a guest token

After your app authenticates the guest, call the same `POST /auth/tenant-tokens` from your backend with your company token and `{"tenant_id":"<guest grantee.id>"}`. Read `grantee.id` from the guest's entry in the unit grant listing. Do not send `external_tenant_id` in this request. KISS does not send a sign-in code.

The guest needs a current share at a location your company token can reach. Use the returned token to fetch `GET /access` and send SDK activity logs. The bundle includes only the units currently shared with that guest and their gates at locations the token can reach. It does not include units the guest rents themselves. A guest token cannot manage shares.

Re-minting replaces only that guest session at your company; it leaves any primary-tenant or direct KISS sign-in alone. Clear the access bundle on `401` and refresh it whenever the device comes online so it can pick up ended shares.

Honor `access_expires_at` on each unit and gate before an offline tap. A time-limited share can set this deadline even at a facility that normally uses the default offline timer.

## Rate limits

Some requests are subject to rate limits. See **[Rate limits](/guides/rate-limits)** for how throttling works (`429` responses) and what is throttled today.

## Best practices

- **Store partner tokens securely.** Environment variables or a secrets manager, never source code. Use separate tokens per environment, and scope a test token to your test location so it cannot reach production.
- **A tenant token is valid for 15 minutes.** Minting again replaces the previous token for the same tenant, company, and session type. There is no refresh-token exchange.
- **Keep tenant tokens on the device.** Server-side operations use partner API tokens.
