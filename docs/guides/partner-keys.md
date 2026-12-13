---
sidebar_position: 2
sidebar_label: "Partner keys"
sidebar_custom_props:
  icon: manager
---

# One key for many companies

This guide is for a partner that sends data for many storage companies, for example a property management or operations platform that works with several storage operators. Instead of holding one API key per company, you get a single partner key from KISS and pick the company per request with a header.

New to the API? Walk through [Your first API call](/guides/first-api-call) against a test company first.

## Getting a partner key

A partner key is issued by KISS. Email [dev@keepitsimplestorage.com](mailto:dev@keepitsimplestorage.com) and we will set one up for you.

**Copy it as soon as you receive it.** Like a per-company token, it is shown once and cannot be retrieved afterwards by anyone, including KISS support. Store it in a secrets manager, not in source code. A partner key expires one year after it is created, like a company token; see [Token lifetime](/guides/authentication#token-lifetime).

A partner key can carry these scopes:

| Scope | Lets you |
| --- | --- |
| `units:read` | Read units |
| `units:write` | Create and update units |
| `tenants:read` | Read tenants |
| `tenants:write` | Update tenants |
| `read:logs` | Read access logs |
| `read:events` | Read events |

A partner key can never carry `tenants:auth`, the scope that signs a tenant in. That stays on per-company keys, so a partner key cannot sign tenants in and `POST /auth/tenant-tokens` answers `401` for one. See [Signing in your tenants](/guides/authentication#signing-in-your-tenants) if your app also needs that flow for a company you hold a per-company key for.

::::note Legacy scopes
The older `pms:*` scope names are not available on partner keys. Use `units:read` and `units:write` instead.
::::

## How a company turns you on

A partner key only reaches a company once that company turns you on. No key is ever shared with the company, only an on/off switch and a location list.

1. A company admin opens their company in the [KISS Dashboard](https://app.keepitsimplestorage.com) and goes to the **Connectors** tab.
2. Under **Data partners**, they choose **Enable** on your card to let you reach every location, or **Choose locations** to pick specific ones.
3. They can edit the location list, or choose **Disable** and confirm with **Turn off**, at any time. The change takes effect on your next request.

::::tip You cannot force this
There is no call that turns a company on for you. If a company is not showing up in the discovery call below, ask the company admin to enable you from their Connectors tab.
::::

## Discovering companies

`GET /vendor/companies`, authenticated with your partner key and no extra header, lists the companies that have turned you on, ordered by name:

```bash
curl https://api-app.keepitsimplestorage.com/api/v2/vendor/companies \
  -H "Authorization: Bearer $KISS_PARTNER_TOKEN"
```

```json
{
  "message": "Request successful.",
  "data": [
    {
      "company_id": "01JATXQ1KZ7P4RN82VC9EWY30M",
      "name": "Lakeside Storage",
      "enabled_at": "2026-10-05T14:03:11+00:00",
      "location_scoped": false,
      "locations": [
        {
          "location_id": "01JATXQ7M4T2B9VK3RD6NQ8XPE",
          "name": "Lakeside Downtown",
          "external_location_code": "LS-01",
          "address": {
            "street_address_1": "1420 Harbor Ave",
            "street_address_2": null,
            "city": "Tacoma",
            "state": "WA",
            "zip_code": "98402",
            "full_address": "1420 Harbor Ave, Tacoma, WA 98402"
          }
        },
        {
          "location_id": "01JATXQ9R6C5N3WZ8YK2TV7BHM",
          "name": "Lakeside South Hill",
          "external_location_code": "LS-02",
          "address": {
            "street_address_1": "8810 Canyon Rd E",
            "street_address_2": "Suite 200",
            "city": "Puyallup",
            "state": "WA",
            "zip_code": "98375",
            "full_address": "8810 Canyon Rd E Suite 200, Puyallup, WA 98375"
          }
        }
      ],
      "facility_phone_number": {
        "country_code": "+1",
        "phone_number": "2535550147",
        "full_phone_number": "+12535550147"
      },
      "lock_support_phone_number": {
        "country_code": "+1",
        "phone_number": "8005550123",
        "full_phone_number": "+18005550123"
      },
      "administrators": [
        { "name": "Dana Whitfield", "email": "dana@lakesidestorage.com" }
      ]
    },
    {
      "company_id": "01JATXQ8H6D3KXW0B7T5MN2VRF",
      "name": "Northbend Self Storage",
      "enabled_at": "2026-09-28T09:12:44+00:00",
      "location_scoped": true,
      "locations": [
        {
          "location_id": "01JATXR2P9F7Q3VZC8H1WM5KBN",
          "name": "Northbend Main St",
          "external_location_code": "NB-01",
          "address": {
            "street_address_1": "1180 Northbend Way",
            "street_address_2": null,
            "city": "Bellingham",
            "state": "WA",
            "zip_code": "98225",
            "full_address": "1180 Northbend Way, Bellingham, WA 98225"
          }
        }
      ],
      "facility_phone_number": {
        "country_code": "+1",
        "phone_number": "3605550182",
        "full_phone_number": "+13605550182"
      },
      "lock_support_phone_number": null,
      "administrators": [
        { "name": "Marcus Reyes", "email": "marcus@northbendselfstorage.com" },
        { "name": "Sofia Ellison", "email": "sofia@northbendselfstorage.com" }
      ]
    }
  ],
  "meta": {}
}
```

`location_scoped` is `false` when the company allowed all of its locations, as with Lakeside Storage above, and `true` when it picked specific ones, as with Northbend Self Storage. `locations` always lists what you can reach: every location for a whole-company grant, only the chosen ones otherwise, sorted by name. Each location has its `address`, which is `null` if the company hasn't entered one. `facility_phone_number` and `lock_support_phone_number` are the company's phone numbers and can be `null`. `administrators` lists the name and email of each admin at the company, so you can match the account to one on your side. Poll this endpoint on a schedule, or whenever a call for a company you expected starts answering `403`, rather than assuming the roster never changes.

## Calling the API for a company

Every other partner request adds one header: `KISS-Company: <company_id>`, using the `company_id` from the discovery call above. The rest of the request is identical to a per-company key: same endpoints, same bodies, same responses, same `Idempotency-Key` rules.

### List units

```bash
curl "https://api-app.keepitsimplestorage.com/api/v2/units?per_page=100" \
  -H "Authorization: Bearer $KISS_PARTNER_TOKEN" \
  -H "KISS-Company: 01JATXQ1KZ7P4RN82VC9EWY30M"
```

### Look up a tenant by your id

```bash
curl "https://api-app.keepitsimplestorage.com/api/v2/tenants?filter[external_tenant_id]=LKS-T-20931" \
  -H "Authorization: Bearer $KISS_PARTNER_TOKEN" \
  -H "KISS-Company: 01JATXQ1KZ7P4RN82VC9EWY30M"
```

### Move a tenant in

```bash
curl -X PUT https://api-app.keepitsimplestorage.com/api/v2/units/01JATXS4N6WXK8T2VC0H9PQB3L/tenancy \
  -H "Authorization: Bearer $KISS_PARTNER_TOKEN" \
  -H "KISS-Company: 01JATXQ1KZ7P4RN82VC9EWY30M" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{
    "external_tenant_id": "LKS-T-20931",
    "move_in_date": "2026-10-05",
    "tenant": {
      "external_tenant_id": "LKS-T-20931",
      "first_name": "Priya",
      "last_name": "Nolan",
      "phone": "+15125550199"
    }
  }'
```

See [Assign primary user](/reference/v-2-units-tenancy-put) for the full field list. This call only updates a unit that already exists. A `unit_id` the company does not have, or one outside the locations it allowed you, answers `404` and nothing is created. Create units first with `POST /units` below.

### Move a tenant out

```bash
curl -X DELETE https://api-app.keepitsimplestorage.com/api/v2/units/01JATXS4N6WXK8T2VC0H9PQB3L/tenancy \
  -H "Authorization: Bearer $KISS_PARTNER_TOKEN" \
  -H "KISS-Company: 01JATXQ1KZ7P4RN82VC9EWY30M" \
  -H "Idempotency-Key: $(uuidgen)"
```

### Create a vacant unit

`POST /units` creates one unit with no tenant attached. Send `location_id` or `external_location_code` to place it, a `name`, and optionally your own `external_unit_id`:

```bash
curl -X POST https://api-app.keepitsimplestorage.com/api/v2/units \
  -H "Authorization: Bearer $KISS_PARTNER_TOKEN" \
  -H "KISS-Company: 01JATXQ8H6D3KXW0B7T5MN2VRF" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{
    "external_location_code": "NB-01",
    "name": "214",
    "external_unit_id": "NB-214"
  }'
```

It answers `201` with the new unit, in the same shape `GET /units` returns. Keep its `unit_id` for later calls:

```json
{
  "message": "Request successful.",
  "data": {
    "unit_id": "01JATXT6V2N9K4HQ7B1M8RWC5X",
    "unit_name": "214",
    "external_unit_id": "NB-214",
    "occupied": false
  },
  "meta": {}
}
```

The response above is shortened. If you receive `409 external_unit_id_conflict`, look up the existing unit with `GET /units` and use its `unit_id` if it matches your record. Don't rely on this error to prevent duplicates: check your roster before creating a unit and reuse the original idempotency key when retrying the same request.

## Location limits

If a company only enabled specific locations, your partner key behaves exactly like a location-scoped company key for that company: list calls are filtered to those locations, a unit outside them answers `404`, a write naming an out-of-scope location answers `422`, and a bulk `PATCH /units` reports the out-of-scope items in `data.errors` while the rest of the batch applies. See [Location-scoped tokens](/guides/authentication#location-scoped-tokens) for the full behavior; it applies here company by company, based on what each company chose.

## Rate limits

The per-company budget is keyed by your partner key and the `KISS-Company` header. Across companies, all keys issued to your partner share a cap based on its non-revoked company grants. The partner-wide cap also counts requests that reach it but are refused because the company has not enabled you. Either limit can return `429` with a `Retry-After` header. See [Rate limits](/guides/rate-limits) for the current budgets and retry guidance.

## Errors

| Status | Meaning |
| --- | --- |
| `401` | The partner key is missing, invalid, or has been revoked |
| `403` | `KISS-Company` is missing from the request; the company named has not enabled you, has disabled you, or has been closed; or the key lacks the scope the call needs |
| `404` | The unit or location is not reachable for that company, including a location the company did not allow, and a unit that belongs to a different company than the one named in `KISS-Company` |
| `429` | You went over the per-company budget or the cap shared across all keys issued to your partner |

Partner-wide `429` responses use the envelope below. Per-company throttle responses may contain only `message`. Use `Retry-After` for the wait time; see [Error handling](/guides/error-handling).

```json
{ "message": "...", "data": [], "meta": [] }
```

A partner key answers `401` on `POST /auth/tenant-tokens`, since partner keys cannot carry `tenants:auth`.

## Moving from per-company keys

Existing per-company keys keep working unchanged. Getting a partner key does not revoke or affect them, and you can move one company at a time rather than all at once. `KISS-Company` is ignored when the request carries a per-company key, so it is safe to add the header to your client before you have a partner key at all.

For each company:

1. **Keep per-company tenant auth separate.** A partner key cannot carry `tenants:auth`, so `POST /auth/tenant-tokens` must keep using the per-company key. Plan to move only the data calls.
2. **Confirm the grant.** The company appears in `GET /vendor/companies`. Compare its `location_scoped` and `locations` with what your per-company key reaches. A per-company key may reach locations the company did not allow you.
3. **Compare scopes.** The company key's scopes are listed in that company's **API** tab. If you cannot open the dashboard, ask the company admin to share them. Map each one: `pms:read` becomes `units:read`, `pms:write` becomes `units:write`, and optional tenant scopes map to `tenants:read` and `tenants:write`; read and write scopes are separate, so check which ones you need. `tenants:auth` has no partner equivalent.
4. **Test in a disposable test company.** Run the illustrative write from [Your first API call](/guides/first-api-call) only there. Never create a fake unit or other test fixture in a customer's live inventory.
5. **Verify production with scoped reads.** Before switching writes, check the partner key in production with `GET /units` and, if you sync tenants, `GET /tenants` using `KISS-Company` and confirm the returned locations match the grant.
6. **Drain and reconcile previous writes.** Idempotency is not shared between key types: a request retried with the partner key is not deduplicated against one sent with the company key, so it can apply twice. Stop sending data writes with the old key, let in-flight requests finish, and reconcile any whose outcome is unknown by reading the unit or tenant back before sending it again. Never replay against the new key assuming dedupe.
7. **Switch data calls and watch genuine business writes.** Route data traffic to the partner key and watch your next genuine business writes succeed. A `403` can mean a missing scope, a missing `KISS-Company` header, or that the company has not enabled you; a `404` or `422` can mean a location outside the grant, or a missing resource or validation error.
8. **Keep the cutover reversible and revoke only when no callers remain.** Leave the old key active while you run on the partner key for a full cycle of your jobs; switching back is a one-line change, with the same drain-and-reconcile care. Ask the company admin, or KISS, to revoke the old key only after the partner key has run cleanly and no callers (including `tenants:auth`) still use it. A revoked key cannot be restored.

### Expiry and rotation

A partner key expires one year after it is created, and KISS does not warn you before it lapses. Record the creation date and contact KISS well before it. Confirm with KISS whether they can issue a replacement while the old key stays valid. Drain old-key writes and reconcile unknown outcomes before moving traffic. If both overlap, switch your callers to the replacement and verify discovery, reads, and writes before asking KISS to revoke the old key. If there is no overlap window, coordinate the cutover time with KISS so you can swap the secret and verify immediately. A lapsed key answers `401` exactly like a revoked one.

## Security

Treat a partner key like a password, and a more sensitive one than a single per-company key: it reaches every company that has enabled you, not just one. Keep it server-side, store it in a secrets manager, and ask KISS to rotate it if it is ever exposed.
