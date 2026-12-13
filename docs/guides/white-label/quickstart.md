---
sidebar_position: 1
sidebar_label: "App partners"
sidebar_custom_props:
  icon: mobile
---

import {Cards, Card} from '@site/src/components/Cards';
import Method from '@site/src/components/Method';

# App partners

This guide is for **app partners**: teams building their own tenant-facing app on KISS access. Your app signs users in with your own authentication, reads their access bundle, opens locks over NFC through the KISS SDK, and reports the result. KISS handles the access decisions; you own the sign-in and the whole customer experience.

## What KISS handles for you

You build the tenant app; KISS runs the back office. You keep each unit's facts current, and KISS turns those facts into access decisions: the evaluation stack that handles delinquency, overlocks, auctions, and move-in timing; access grants for sharing a unit with guests; and employee management, including keeping staff out of units they should not enter based on a unit's status. Locks, units, tenants, and logs are managed in the ONELock Manager app and web portal.

:::note Keeping the facts current
KISS decides access from each unit's facts (who rents it, whether they are paid up, whether it is overlocked). If your facilities run on a property management system KISS already integrates with, that prebuilt integration keeps those facts current for you, and your app only needs the tenant-app loop below. **If not, you (or your PMS) have to push unit and tenant facts into KISS yourself**, following the [Sync partners](/guides/pms/quickstart) approach. In that case you build both halves: the sync that keeps facts fresh, and the tenant app that reads access and opens locks.
:::

Operators who use the KISS tenant app (ONELock Access) instead of building their own are on the Full Platform model and do not need this guide.

## The core loop

The tenant app does four things:

1. **Sign the user in.** Your users sign in through your app's own authentication, with no second KISS login. Your backend exchanges its company token plus the tenant's id in your system for a short-lived KISS access token (`POST /auth/tenant-tokens`, see [Authentication](/guides/authentication#mint-a-tenant-token)); the app uses it for the calls below.
2. **Fetch the user's access.** A single call, `GET /access`, returns everything the app needs to operate offline. Cache it, together with the token that fetched it, on launch; refresh it on pull-to-refresh and whenever the app is online before it shows lock actions.
3. **Open the lock.** The `key` on each lock is an **encrypted envelope**, not a usable key. Unwrap it with the KISS SDK, then hand the unwrapped key back to the SDK, which talks to the offline lock during a tap.
4. **Report activity.** After each tap (success, failure, or blocked), report it back through the logs endpoints so managers and support see real lock activity.

If the user is signing in as a guest, [mint a guest token](#signing-a-guest-in) instead. It works with the same access bundle and SDK, with no KISS text code. To run the loop end to end against a test company, follow [Your first recorded tap](/guides/white-label/first-tap).

## Endpoints

| When | Call | What it does |
| --- | --- | --- |
| Sign a tenant in | <Method m="post" /> [`/auth/tenant-tokens`](/guides/authentication#mint-a-tenant-token) | Exchange your company token plus the tenant's id in your system for a short-lived tenant access token. |
| Fetch the user's access | <Method m="get" /> [`/access`](/reference/v-2-access) | The user's units, NFC keys, entry points, and timezone: everything to operate offline. |
| Report a lock tap | <Method m="post" /> [`/locks/{lock}/logs`](/reference/v-2-locks-logs-store) | Record open/close success, failure, or blocked. |
| Report an entry-point tap | <Method m="post" /> [`/entry-points/{id}/logs`](/reference/v-2-entry-points-logs-store) | Record a gate or door tap. |
| Share a unit with a guest | <Method m="post" /> `/units/{unit_id}/grants` | Add a guest by name and phone, as the unit's primary tenant. See [Guests](#guests). |
| List a unit's guests | <Method m="get" /> `/units/{unit_id}/grants` | Every grant on the unit, so you can show and remove guests. |
| Remove one guest | <Method m="delete" /> `/units/{unit_id}/grants/share/{share_id}` | Revoke one guest's access. |

Each call links to its reference page; tenant sign-in is covered in [Authentication](/guides/authentication). The access bundle is the heart of the integration, so it's detailed below.

:::caution Both log endpoints need an `Idempotency-Key`
They are writes, so the header is **required**, not optional: without it the call answers `422 Idempotency-Key header is required.` and the tap is never recorded. Send any opaque string up to 255 characters (a UUID per tap works well), and reuse the same value if you retry that tap. A successful log answers `201`. See the [Idempotency-Key](/guides/authentication#use-the-token) rules for what a retry replays.
:::

Both endpoints take the same body. `key` is required and must be one of the client-reportable values (`lock.open_successful`, `lock.open_failure`, `lock.open_blocked`, `lock.close_successful`, `lock.close_successful_confirmed`, `lock.close_failure`, `lock.close_blocked`, `lock.open_unconfirmed`, `lock.close_unconfirmed`, and the matching `entry_point.*` values). `reason` is required when `key` is either failure value, and optional otherwise. `happened_at` lets you backfill a tap the device recorded while offline. The reference pages list the optional telemetry fields alongside those.

## What `GET /access` returns

Everything the signed-in user's app needs to operate offline, in one call: their units and the keys to open locks.

| | |
| --- | --- |
| Auth | `Authorization: Bearer <token>`, the signed-in user's token |
| Caching | `ETag` + `Cache-Control`; send `If-None-Match` for a cheap `304`. A partner-minted token gets `max-age=0`, so always revalidate |

```bash
curl https://api-app.keepitsimplestorage.com/api/v2/access \
  -H "Authorization: Bearer $USER_TOKEN"
```

The response uses the standard `{ message, data, meta }` envelope; the facility `timezone`, the user's `units`, any `zones` shared with them, and the `entry_points` for their zones all live under `data`:

```json
{
  "message": "...",
  "meta": {},
  "data": {
    "timezone": "America/Denver",
    "units": [
      {
        "unit_id": "01KTSC4X57H4M49E661CW41BXE",
        "unit_name": "B204",
        "access_state": "tenant_permitted",
        "access_reason": null,
        "offline_access_mode": "server_expiry",
        "access_expires_at": "2026-06-21T23:59:59+00:00",
        "access_hours": { "start": "06:00", "end": "22:00" },
        "evaluated_at": "2026-06-16T14:30:00+00:00",
        "bundles": [
          {
            "id": "01KTSD2Q…",
            "display_name": "Unit B204",
            "closed_at": null,
            "lock": { "id": "01KTSD…", "name": "B204 Lock", "serial_number": "KEY-ABC", "key": "<encrypted>" }
          }
        ]
      }
    ],
    "zones": [],
    "entry_points": [
      {
        "id": "01KTSE…",
        "name": "Main Gate",
        "serial_number": "EP-12",
        "type": "gate",
        "key": "<encrypted>",
        "access_state": null,
        "access_reason": null,
        "access_hours": { "start": "06:00", "end": "22:00" },
        "offline_access_mode": "server_expiry",
        "access_expires_at": "2026-06-21T23:59:59+00:00",
        "is_remotely_openable": false,
        "zones": [
          { "id": "01KTSZ…", "name": "Building B", "display_name": "Building B", "access_start_time": "06:00", "access_end_time": "22:00" }
        ]
      }
    ]
  }
}
```

Key things to build against:

- **`access_state` + `access_reason`** per unit are the evaluator's decision (see [How access works](/guides/concepts)). Use the reason to explain *why* a unit is locked, not just that it is.
- **On this endpoint a permitted unit has `access_reason: null`.** The reason is filled in only when the unit is denied. Gate your tap UI on `access_state`, never on a particular reason value.
- **Entry points invert that.** A gate the user may open reports `access_state: null` and `access_reason: null`; a value in either field means the user is blocked, and `key` is then `null` too.
- **`bundles` are present only when access is permitted.** A denied, vacant, auction, or unrentable unit returns no bundles, so there is nothing to tap.
- **The lock `key` is encrypted and bound to the bearer token** that fetched it, so only the session that fetched it can unwrap it. Unwrap it with the SDK before tapping; see [The lock SDK](#the-lock-sdk).
- **On a partner-minted token the `ETag` is bound to the token.** Minting a new token changes the `ETag`, so an `If-None-Match` from the previous token's bundle never answers `304`, and you always receive envelopes the new token can unwrap. Within one token, the `ETag` changes only when the access data changes. These responses carry `Cache-Control: private, max-age=0`: revalidate on every online fetch rather than trusting HTTP caching, and keep each bundle with the token that fetched it.
- **Entry-point `zones` carry `access_start_time` / `access_end_time`** so the app can enforce access hours offline.
- **Enforce any `access_expires_at`.** A time-limited guest share can set a deadline even when the location uses `default` mode. A null deadline does not give the app indefinite offline access.
- **`zones` is the guest sharing section.** It is an empty array for an ordinary renter, and carries a shared zone with its own entry points and keys for someone given access to a zone rather than a unit.

### Offline access

Keep each bundle with the token that fetched it. Unwrap a key only at tap time and never persist the raw key. The SDK and lock cannot check revocation while the phone is offline; the app must enforce the cached access decision and access hours.

For this integration, stop offline taps at the earlier of the resource's non-null `access_expires_at` or 8 hours after the server `Date` on the `200` response that delivered the bundle. A `304` has no new bundle; don't restart the timer from a local cache read. Fetch a fresh bundle without `If-None-Match` before the deadline when online, and discard the cached bundle on `401`. A revoked share can still work on a phone that has not refreshed until the app's deadline.

:::note Machine schema in the reference
`GET /access` is live in production and its contract is settled. Build against the shape above; its [API Reference](/reference/v-2-access) page mirrors the same endpoint.
:::

## The lock SDK

The NFC key from `GET /access` is not something your app sends to the lock directly, and it is not usable as it arrives. A KISS lock is an **offline device with no network**, and opening it is a secure exchange over NFC. The **KISS lock SDK** is the piece that runs that exchange.

What the SDK does:

- **Unwraps the key.** `unwrapAccessKey()` turns the encrypted `lock.key` envelope from the bundle into the plain key the lock expects. It takes the envelope, the same tenant access token you fetched it with, and an encryption secret KISS gives you during onboarding. The token is part of the decryption, so a rotated or expired token cannot unwrap an envelope fetched under a different one.
- **Runs the tap.** You start a scan, the SDK connects to whichever supported lock answers, and you call unlock or lock on the session with the unwrapped key, then close the session (on every path, including errors; it is not automatic). It speaks the lock's own protocol, which is the part you cannot build yourself, and needs no connectivity.
- **Reports structured results and errors.** A genuine failure (wrong key, NFC disabled, scan timeout, wrong lock) rejects with a stable error code you branch on rather than a message.

What it does not do: your sign-in, your API calls, or your UI. Those stay in your app; the SDK is only the lock-communication layer.

### Results are graded, not pass/fail

This is the part most worth designing for. A completed tap does not return a simple success. It returns an outcome, and only one of them is a hard confirmation:

| Outcome | What it means |
| --- | --- |
| `confirmed` | The motor reported completion. The only observed guarantee. |
| `fieldLostAfterStart` | The phone was pulled away mid-cycle. The lock finishes on its own, so this is a real success. |
| Other `unconfirmed*` values | The SDK could not observe the actuation finishing. Most of these probably ran, but not all: `unconfirmedNoMotor` most likely did not, and some leave the bolt position unknown. |

**Do not render anything other than `confirmed` as a failure.** These values exist so your UI and your telemetry can tell an observed success from an inferred one. A few are worth special handling:

- `unconfirmedNoMotor`: the connection held but the motor never moved, most likely because no charge reached it. Ask the tenant to tap again rather than showing the lock as changed.
- `unconfirmedProgressNotDefined`: that lock's firmware never reports progress, so it is deterministic per lock. See it once and you will always see it for that lock.
- `unconfirmedUndervolt` and `unconfirmedLockReset`: the lock lost power mid-run, so the bolt position is genuinely unknown. Never draw either as locked or unlocked.

The SDK reference lists the full set.

The outcomes map onto what you report in step 4:

| Outcome | Log `key` (unlock / lock) | Also send |
| --- | --- | --- |
| `confirmed` | `lock.open_successful` / `lock.close_successful` | |
| `fieldLostAfterStart` | `lock.open_successful` / `lock.close_successful` | `field_lost_after_start: true` |
| Any `unconfirmed*` | `lock.open_unconfirmed` / `lock.close_unconfirmed` | which `unconfirmed*` outcome it was, in `reason` (the outcome name works). It is the only field that tells the causes apart |

`lock.close_successful_confirmed` is not an SDK outcome: send it when the tenant confirms in your UI that the lock is physically shut.

The SDK ships today as a **React Native** package, and it runs on both iOS and Android. The lock protocol inside it is compiled in rather than shipped as source, so the sensitive part stays inside the SDK while you build against a small, documented API. It needs a custom development client or an EAS build, and it will not load under Expo Go. **React Native is the only supported way to integrate right now.** If your app is fully native (Swift or Kotlin) or built with another cross-platform framework, there is no SDK for it yet, so talk to your KISS contact about timing.

:::caution NAC1080 locks only
The SDK opens NAC1080-based locks. ST25DV-based locks are not supported yet: a tap on one is reported through `onUnsupportedChip` and the scan carries on, so the lock never connects. They can still appear in `GET /access`.
:::

:::info Access is by partnership agreement
The SDK isn't on a public package registry. Once your partnership agreement with KISS is signed, we add your team to the private SDK repository as a GitHub collaborator or via a deploy key, and you install it as a normal git dependency, pinned to a release tag. **Reach out to your KISS contact (or [dev@keepitsimplestorage.com](mailto:dev@keepitsimplestorage.com)) to get started.**
:::

## Guests

A tenant can share one of their units with a guest who opens it with their own phone. The inherited shares in this guide follow the primary tenant's access: an overlock blocks them, and a [move-out](/reference/v-2-units-tenancy-delete) revokes them.

Manage guests in the owner's signed-in app session using its [primary tenant token](/guides/authentication#mint-a-tenant-token). Don't mint a second primary token for a share action: that would invalidate the owner's active session. Renew through the normal sign-in flow when needed. The company token stays on the backend and is not used for these tenant-facing share calls. Never give the owner's token to a guest.

### Share a unit

```bash
SHARE_KEY=$(uuidgen) # Set once per new share; keep it for retries.
curl -X POST https://api-app.keepitsimplestorage.com/api/v2/units/$UNIT_ID/grants \
  -H "Authorization: Bearer $PRIMARY_TENANT_TOKEN" \
  -H "Idempotency-Key: $SHARE_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "role": "guest",
    "scope": "inherited",
    "first_name": "Anna",
    "last_name": "Jansen",
    "phone_country_code": "1",
    "phone_number": "2065550142"
  }'
```

- A primary tenant can create a share only on their own unit and only with `role: guest` and `scope: inherited`. Invalid field values are validation errors; a valid share type that the session cannot create is forbidden.
- KISS creates the guest from the name and phone, or reuses the person already on that phone. `first_name` and `last_name` take 3 to 25 characters. To share with someone KISS already knows, send `grantee_user_id` (their `tenant_id`) instead of the name and phone.
- `expires_at` is optional and must be in the future.
- Keep the same `Idempotency-Key` and body if you retry the same share.

A successful share answers `201`. Store `data.share_id` to remove the guest later. To get the guest's KISS `tenant_id`, list the unit's grants and read `grantee.id` from the grant with that `share_id`.

When share notifications are enabled, KISS texts the guest an invitation using the location's share message. Its `{link}` placeholder points to ONELock Access; configure a link to your own app if guests should land there. This invitation is separate from sign-in.

### List and remove guests

<Method m="get" /> `/units/{unit_id}/grants`, with the same token, returns `data.shares`. Each share contains a `share_id` and a `grants` array. To show current guests, select grants with `role: guest`, a null `revoked_at`, and an `expires_at` that is either null or in the future.

<Method m="delete" /> `/units/{unit_id}/grants/share/{share_id}`, with the same token and an `Idempotency-Key`, revokes that share. The guest's next `GET /access` no longer includes the unit. If no eligible shares remain, the session returns `401`. Clear the guest's cached bundle on removal or refresh; honor any `access_expires_at` deadline and the default offline window on the device.

### Signing a guest in

After your app authenticates the guest, [mint a guest token](/guides/authentication#mint-a-guest-token) on your backend using `grantee.id` from the grant listing.

Use `data.token` with `GET /access` and the SDK. The bundle covers the guest's current shares and associated gates, not their own rentals. The guest token cannot add or remove shares.

For the full recorded-tap walkthrough, with test company setup, renewal, and offline replay, see [Your first recorded tap](/guides/white-label/first-tap).

## Keep going

<Cards>
  <Card title="How access works" icon="concepts" href="/guides/concepts">
    The data model and the precedence rules behind every access decision.
  </Card>
  <Card title="Authentication" icon="auth" href="/guides/authentication">
    The token model: partner API tokens and how your tenants get a KISS access token.
  </Card>
  <Card title="API Reference" icon="reference" href="/reference/kiss-api-reference">
    Endpoint and schema reference for the core integration surface.
  </Card>
</Cards>
