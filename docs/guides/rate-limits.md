---
sidebar_position: 5
sidebar_label: "Rate limits"
sidebar_custom_props:
  icon: limits
---

# Rate limits

The KISS API may rate-limit requests to keep it fast and fair for everyone. Design your client to back off when it hits a limit. Sustained abuse can get a token throttled or revoked.

## How throttling works

When a request exceeds a limit, the API returns `429 Too Many Requests`. Read `Retry-After` for the number of seconds to wait. For example, `Retry-After: 23` means affected workers should wait at least 23 seconds before sending more requests.

- Pause workers that share the affected request budget, not just the request that received the `429`.
- If the header is absent, use bounded exponential backoff with jitter. Back off further if repeated attempts are throttled.
- If you cannot tell which budget a partner request hit, pause the partner's workers across all of its keys and companies.
- Do not parse the response message or retry in a tight loop.

## What is throttled today

| Surface | Shared across | Limit |
| --- | --- | --- |
| v2 requests with a bearer credential, except partner keys acting for a company | Requests using the same credential, including unit and tenant reads and writes | 120 requests per minute |
| All v2 routes, without a bearer credential | Requests from the same IP address | 120 requests per minute |
| Partner requests acting for a company | Requests using the same partner key for the company in `KISS-Company` | 120 requests per minute |
| Partner requests across companies | All keys issued to the same partner, on routes that let the partner act for a company | 120 requests per minute times the number of non-revoked company grants, with a minimum of 120 |
| Token exchange (`POST /auth/tokens`) | Requests from the same IP address, in addition to the shared v2 limit | 10 attempts per minute |

The per-company budget is how the shared v2 limit is applied to a partner key acting for a company; it is not an extra allowance. See [One key for many companies](/guides/partner-keys) for details.

Some authentication and lock provisioning routes have additional, stricter limits.

## Staying well under the limits

- **Use conditional reads** with `ETag` / `If-None-Match`. A `304 Not Modified` avoids re-downloading unchanged data, but the request still counts toward the rate limit. For paging access logs this way, see [Reconciling access logs](/guides/access-log-reconciliation).
- **Batch unit updates** through `PATCH /units` (bulk) instead of many per-unit calls.
- **Schedule full reconciliations off-peak**; use targeted events (assign/remove primary user, fact patches) the rest of the time.
- **Reuse one token per integration** rather than minting many. For tenant sign-in, hold each tenant's token until it expires instead of minting one per request.
