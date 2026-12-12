---
sidebar_position: 1
sidebar_label: "Your first API call"
---

# Your first API call

This walkthrough takes you from nothing to a verified read and write against a **test company**. Use a company that KISS provisioned for testing, never a live storage operator. Every example below is safe to repeat.

You need a test key from KISS ([dev@keepitsimplestorage.com](mailto:dev@keepitsimplestorage.com)) in one of two forms:

- A **per-company key**, created in the **API** tab of the test company. It reaches that one company. See [Authentication](/guides/authentication).
- A **partner key**, issued by KISS. It reaches every company that has turned you on, and you pick the company with a `KISS-Company` header. See [Partner keys](/guides/partner-keys).

Keep the key in an environment variable, not in source code:

```bash
export KISS_BASE=https://api-app.keepitsimplestorage.com/api/v2
export KISS_TOKEN="paste-your-key-here"
```

## 1. Check the API is up

The health endpoint needs no key:

```bash
curl -i $KISS_BASE/health
```

`200` means the API and the services behind it are up. `503` means one is not; retry shortly. If you cannot reach it at all, the problem is your network or DNS, not your key.

## 2. Per-company key: read your units

```bash
curl "$KISS_BASE/units?per_page=5" \
  -H "Authorization: Bearer $KISS_TOKEN"
```

A `200` with a `data` array, possibly empty for a new test company, proves the key is valid and carries `units:read`.

## 3. Partner key: find your test company, then call it

Discovery takes the partner key and **no** `KISS-Company` header:

```bash
curl $KISS_BASE/vendor/companies \
  -H "Authorization: Bearer $KISS_TOKEN"
```

Copy the test company's `company_id` from the response. If it is not listed, the company has not turned you on yet; see [How a company turns you on](/guides/partner-keys#how-a-company-turns-you-on).

Every other call adds the header:

```bash
export KISS_COMPANY=01JATXQ1KZ7P4RN82VC9EWY30M

curl "$KISS_BASE/units?per_page=5" \
  -H "Authorization: Bearer $KISS_TOKEN" \
  -H "KISS-Company: $KISS_COMPANY"
```

The header is ignored when you send a per-company key, so the same client code works for both.

## 4. Make a safe write

Create one vacant unit in the test company. Add the `KISS-Company` header if you hold a partner key. The `Idempotency-Key` makes a repeat of the same request harmless:

```bash
curl -X POST $KISS_BASE/units \
  -H "Authorization: Bearer $KISS_TOKEN" \
  -H "KISS-Company: $KISS_COMPANY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: first-call-0001" \
  -d '{
    "external_location_code": "TEST-01",
    "name": "First call",
    "external_unit_id": "FIRST-CALL-1"
  }'
```

Use a location code that exists in your test company. `201` returns the new unit with its `unit_id`. Read it back with `GET /units` and filter on your `external_unit_id`. Running the call again with a new `Idempotency-Key` answers `409 external_unit_id_conflict`, which tells you the unit already exists.

## 5. Read the errors

| Status | Check |
| --- | --- |
| `401` on any call | The key is missing, mistyped, expired, or revoked. Confirm the header is exactly `Authorization: Bearer <key>` and that the key was not created more than a year ago. Create a new key if in doubt. |
| `401` on `POST /auth/tenant-tokens` with a partner key | Expected. Partner keys cannot sign tenants in; use a per-company key with `tenants:auth`. |
| `403` with a partner key | Either `KISS-Company` is missing, the company has not enabled you or has disabled you, or the key lacks the needed scope. Run discovery again and compare. |
| `403` with a per-company key | The key lacks the scope the call needs, for example `units:write`. Create a key with it. |
| `404` | The unit or location is not reachable for that company, or you named another company's unit. |
| `429` | Slow down and wait the number of seconds in `Retry-After`. See [Rate limits](/guides/rate-limits). |

For the full list, see [Error handling](/guides/error-handling).

## Next

- [Partner keys](/guides/partner-keys) for many companies behind one key.
- [Authentication](/guides/authentication) for scopes and signing in tenants.
- [Concepts](/guides/concepts) for how units, tenants, and access fit together.
