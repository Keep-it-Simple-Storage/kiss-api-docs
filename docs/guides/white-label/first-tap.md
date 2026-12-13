---
sidebar_position: 2
sidebar_label: "Your first recorded tap"
---

# Your first recorded tap

This walkthrough takes an [app partner](/guides/white-label/quickstart) from an empty test company to one lock tap recorded in KISS, then covers a guest, token renewal, and replaying taps made offline. Every value below is fictional.

## Before you start

- **A test company.** Ask your KISS contact for one (see [Authentication](/guides/authentication)); do not build against live tenants. Ask for a test unit with a lock you can physically tap.
- **A company API token** for it with the `tenants:auth` scope, plus the tenant scopes you need. Create it in **Company Settings → API**, as described in [Authentication](/guides/authentication#create-a-token). Keep it on your backend.
- **A tenant in that company with your id on it.** If the facility runs on a PMS KISS integrates with, the tenant arrives with it. Otherwise push the unit and tenancy yourself with [`PUT /units/{unit_id}/tenancy`](/reference/v-2-units-tenancy-put), then attach your id with [`PATCH /tenants/{tenant_id}`](/reference/v-2-tenants-patch). The rest of this page uses `external_tenant_id` `northbend-1001`.
- **The KISS lock SDK** for the physical tap, in a React Native app built as a custom development client or EAS build (it will not load under Expo Go). You'll need the encryption secret KISS gives you during onboarding. See [The lock SDK](/guides/white-label/quickstart#the-lock-sdk). You can check token scope, access, and log replay without the SDK; this does not prove the lock opened.
- **An NFC-capable phone and an NAC1080 lock** for the physical check. ST25DV locks are not supported by the SDK yet. Disable outbound invitations in the test location before creating a guest with a fictional number.

## 1. Mint a token for the tenant

From your backend, once the tenant has signed in to your app:

```bash
curl -X POST https://api-app.keepitsimplestorage.com/api/v2/auth/tenant-tokens \
  -H "Authorization: Bearer $COMPANY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"external_tenant_id": "northbend-1001"}'
```

`data.token` is the tenant's token and `data.expires_at` is 15 minutes out. The session is scoped to the company that minted it: it reaches only that company's units and gates, and minting again replaces only the previous session for this tenant at your company. Hand `data.token` to the app. The mint [answers](/guides/authentication#mint-a-tenant-token) `403` without the scope, `404` when no tenant carries your id, and `409` when two accounts do.

## 2. Fetch the access bundle

```bash
curl -i https://api-app.keepitsimplestorage.com/api/v2/access \
  -H "Authorization: Bearer $TENANT_TOKEN"
```

Look for a unit with `access_state: "tenant_permitted"` and a lock under `bundles`. A unit that is denied, vacant, or overlocked has no bundle and so nothing to tap; the `access_reason` says why. Store the whole response, unchanged, together with `$TENANT_TOKEN`. The lock `key` is encrypted to that token, so a bundle without its token is unusable.

The response carries an `ETag` and `Cache-Control: private, max-age=0`. Send the `ETag` back as `If-None-Match` to revalidate; an unchanged bundle for the same token answers `304`. You do not need to think about that for a first tap.

## 3. Tap with the SDK

In the app, unwrap the key with `unwrapAccessKey()` (envelope, token, your encryption secret), start a scan, unlock or lock the session with the unwrapped key, and close the session on every path. Do not store the unwrapped key. The result is an outcome, not a boolean: only `confirmed` and `fieldLostAfterStart` are successes you can report as such. See [Results are graded](/guides/white-label/quickstart#results-are-graded-not-passfail) for the rest.

## 4. Record the tap

```bash
curl -X POST https://api-app.keepitsimplestorage.com/api/v2/locks/$LOCK_ID/logs \
  -H "Authorization: Bearer $TENANT_TOKEN" \
  -H "Idempotency-Key: $TAP_KEY" \
  -H "Content-Type: application/json" \
  -d '{"key": "lock.open_successful"}'
```

`$LOCK_ID` is `lock.id` from the bundle. Set `$TAP_KEY` once per tap (for example, `TAP_KEY=$(uuidgen)`) and reuse it if you retry. Send `lock.open_successful` only for a successful open, or as explicitly synthetic data in a disposable test location. A `201` returns the recorded `data.id`, which you can check alongside the unit's activity in ONELock Manager. For other outcomes, see the [quickstart](/guides/white-label/quickstart#the-lock-sdk).

That is the whole loop. The sections below add a guest, token renewal, and offline behaviour.

## Share the unit with a guest

Use the owner's existing primary session from step 1 and the test unit's `unit_id` to [create an inherited guest share](/guides/white-label/quickstart#share-a-unit). Keep `data.share_id` from the `201` response. Don't mint a fresh owner token just to create the share.

- **Lookup:** `GET /units/$UNIT_ID/grants` returns `data.shares`. Find the entry whose `share_id` you stored; its grant's `grantee.id` is the guest's KISS `tenant_id`.
- **Revoke:** `DELETE /units/$UNIT_ID/grants/share/$SHARE_ID`, with an `Idempotency-Key`. The guest's next `GET /access` no longer includes the unit, and when no eligible share remains their session answers `401`.

After authenticating the guest in your app, [mint a guest token](/guides/authentication#mint-a-guest-token) with `{"tenant_id":"<grantee.id>"}`. Use that token, not the owner's, to fetch `GET /access` and report the guest's tap. In a test company with another unit the guest was never given, the guest bundle should omit that unit.

## Renew the token

There is no refresh token. When the token is close to expiry, or a call answers `401`, mint again with the same call as step 1; the new token replaces the old one for that tenant and company.

After renewing:

1. Fetch `GET /access` again **without** `If-None-Match`, and store the new bundle with the new token. The `ETag` of a partner-minted session is tied to the token, so a header from the previous token will not match anyway, but sending none keeps the intent clear.
2. Keep unwrapping with the token the envelope was fetched under. An envelope fetched before renewal still needs the old token, which is why you keep the pair.
3. On `401` after a share is removed, a move-out, or a deactivated account, drop the stored bundle. Mint again only if the tenant should still be signed in.

## Offline taps and replay

The lock needs no network, so a tap can happen with the phone offline. Decide before the tap, on the device:

- Follow the [offline access deadlines](/guides/white-label/quickstart#offline-access): reject an expired resource or bundle, even if the SDK could still unwrap its key.
- When access is still allowed, unwrap the cached envelope with the token that fetched it and tap.

Queue each result locally with a fresh `Idempotency-Key` and the time the tap happened. When the phone is back online, renew the same user's session in the same mode if needed, then replay the queue in order. In this example, `$QUEUED_TAP_KEY` and `$TAP_HAPPENED_AT` (an ISO 8601 timestamp) both come from the queued event:

```bash
curl -X POST https://api-app.keepitsimplestorage.com/api/v2/locks/$LOCK_ID/logs \
  -H "Authorization: Bearer $TENANT_TOKEN" \
  -H "Idempotency-Key: $QUEUED_TAP_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"key\":\"lock.open_successful\",\"happened_at\":\"$TAP_HAPPENED_AT\"}"
```

Use a distinct `Idempotency-Key` for each tap and keep that same key stable across retries of a tap whose response you never saw, so it records once. Use `happened_at` for the real time of the tap, not the time of replay. On `401`, discard the active bundle and pause lock actions; re-authenticate once if the user is still eligible. A revoked or forbidden tap goes to a separate queue for review, not an automatic retry. Honor `Retry-After` on `429`. Fetch a fresh `GET /access` before enabling lock actions again.

## Check it worked

**API-only check:** On test fixtures, confirm the guest sees the shared unit but not an unrelated unit. Report one synthetic event with its queued key and timestamp, then replay the exact request. Both `201` responses should return the same `data.id`. Revoke the share, refresh access, and verify the unit is gone (or the guest gets `401` if this was their last eligible share).

**Physical NFC check:** In the test location, open the lock with the primary tenant's phone, then with the guest's phone before revoking the share. Use a separate event key per tap. Confirm both events appear in the unit's activity in ONELock Manager. An API log alone doesn't prove either lock opened.

## Reference

- [`POST /auth/tenant-tokens`](/reference/v-2-auth-tenant-tokens-store)
- [`GET /access`](/reference/v-2-access)
- [`POST /locks/{lock}/logs`](/reference/v-2-locks-logs-store)
- [`POST /entry-points/{id}/logs`](/reference/v-2-entry-points-logs-store)
