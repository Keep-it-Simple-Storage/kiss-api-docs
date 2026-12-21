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
curl -i "$KISS_BASE/units?per_page=5" \
  -H "Authorization: Bearer $KISS_TOKEN"
```

A `200` with a `data` array, possibly empty for a new test company, proves the key is valid and carries `units:read`.

## 3. Partner key: find your test company, then call it

Discovery takes the partner key and **no** `KISS-Company` header:

```bash
curl -i $KISS_BASE/vendor/companies \
  -H "Authorization: Bearer $KISS_TOKEN"
```

Copy the test company's `company_id` from the response. If it is not listed, the company has not turned you on yet; see [How a company turns you on](/guides/partner-keys#how-a-company-turns-you-on).

Every other call adds the header:

```bash
export KISS_COMPANY=01JATXQ1KZ7P4RN82VC9EWY30M

curl -i "$KISS_BASE/units?per_page=5" \
  -H "Authorization: Bearer $KISS_TOKEN" \
  -H "KISS-Company: $KISS_COMPANY"
```

The header is ignored when you send a per-company key, so the same client code works for both.

## 4. Make a safe write

Only do this in a **disposable test company**. Never create a unit in a live customer's inventory to try the API.

Pick the location explicitly. With a partner key, take a `location_id` from the `locations` of your test company in the discovery response. With a per-company key, take the `location_id` of any unit returned by `GET /units`, or copy it from the test company's dashboard. Then generate the unit id and the idempotency key **once**, so a replay can reuse exactly the same values:

```bash
export KISS_LOCATION_ID="location_id-from-your-test-company"
export FIRST_CALL_ID=$(uuidgen)
export FIRST_CALL_KEY=$(uuidgen)
```

Add the `KISS-Company` header only if you hold a partner key:

```bash
curl -i -X POST $KISS_BASE/units \
  -H "Authorization: Bearer $KISS_TOKEN" \
  -H "KISS-Company: $KISS_COMPANY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $FIRST_CALL_KEY" \
  -d "{\"location_id\": \"$KISS_LOCATION_ID\", \"name\": \"First call\", \"external_unit_id\": \"first-call-$FIRST_CALL_ID\"}"
```

`201` returns the new unit with its `unit_id`. To see an exact replay, run the same command again without changing the variables: the same key and body return the stored response without a second write. Read the unit back with `GET /units` and `filter[location]`. Reuse the original `Idempotency-Key` for retries. A new key starts a separate request, and duplicate external IDs aren't rejected in every company.

## 5. Read the errors

| Status | Check |
| --- | --- |
| `401` on any call | The key is missing, mistyped, expired, or revoked. Confirm the header is exactly `Authorization: Bearer <key>` and that the key was not created more than a year ago. Create a new key if in doubt. |
| `401` on `POST /auth/tenant-tokens` with a partner key | Expected. Partner keys cannot sign tenants in; use a per-company key with `tenants:auth`. |
| `403` with a partner key | Either `KISS-Company` is missing, the company has not enabled you or has disabled you, or the key lacks the needed scope. Run discovery again and compare. |
| `403` with a per-company key | The key lacks the scope the call needs, for example `units:write`. Create a key with it. |
| `403` with "API keys aren't included in the KISS plan" | The company's plan does not include API access. It comes with the Complete plan or the API and MCP add-on; ask KISS to add it. |
| `404` | The unit or location is not reachable for that company, or you named another company's unit. |
| `429` | Slow down and wait the number of seconds in `Retry-After`. See [Rate limits](/guides/rate-limits). |

For the full list, see [Error handling](/guides/error-handling).

## Next

- [Partner keys](/guides/partner-keys) for many companies behind one key.
- [Authentication](/guides/authentication) for scopes and signing in tenants.
- [Concepts](/guides/concepts) for how units, tenants, and access fit together.
