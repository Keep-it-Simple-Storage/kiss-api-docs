---
sidebar_position: 6
sidebar_label: "Reconciling access logs"
---

# Reconciling access logs

Use `GET /access-logs` to keep a copy of lock activity in your own system. This guide covers how to read it so your copy converges on KISS even when pages shift, locks upload late, or a page repeats.

## Scope and access

- Use a company API token or partner key with `read:logs`. With a partner key, send `KISS-Company` for the company you are reading. A missing scope, an empty location grant, or a valid credential of the wrong type can return `403`.
- A company-wide grant sees all company logs. A location-scoped grant sees only logs at its assigned locations. Two callers can therefore get different rows and ETags for the same query.
- This is a polling read. There is no push delivery to depend on.

## Read a window

Logs come back newest first by `effective_at`. Narrow every sync to an explicit window with `filter[from]` and `filter[to]` (both bounds are inclusive and compared only against `effective_at`), add `filter[location]` or `filter[unit]` where you can, and page with `page` and `per_page` (default 15, maximum 100). `meta.pagination` returns `current_page`, `per_page`, `total` and `last_page`.

```http
GET /access-logs?filter[from]=2026-03-01&filter[to]=2026-03-02&filter[location]=01ARZ3NDEKTSV4RRFFQ69G5FAW&per_page=100&page=1
```

Keep the same filters and `per_page` for every page of one pass. Stop at `last_page`, not at the first short page.

## Fields to store

| Field | Notes |
| --- | --- |
| `id` | Log id. Your idempotency key. |
| `key` | Event key, for example `lock.open_successful`. |
| `effective_at` | The time the list is ordered and windowed by. |
| `happened_at` | Nullable. When the event occurred; not every entry carries it. |
| `created_at` | Receipt timestamp: when KISS received and recorded the entry (may be later than `effective_at` or `happened_at` for offline locks). |
| `unit_id`, `unit_name`, `location_id`, `location_name` | Each nullable. |
| `performer_type`, `performer_id`, `performer_name` | Each nullable. |
| `external_tenant_id` | Nullable. Your PMS id for a tenant. |
| `reason` | Nullable. |

Treat timestamps as ISO 8601 strings exactly as the current response returns them. Store all three; do not derive one from another, and do not assume `happened_at` is present.

### Nullable actors

`performer_type` is one of `tenant`, `employee`, `partner_employee`, `consumer` or `kiss_staff`, or null when KISS cannot classify the performer. `performer_id` is null for `kiss_staff` and for an account that no longer exists. `external_tenant_id` is null for anyone who is not a tenant and when no PMS id is on file. A null actor is valid data: store the row, do not retry it, and do not drop it.

## Conditional reads

Every `200` carries an `ETag`. Send it back as `If-None-Match` on the same request.

- An `ETag` belongs to one specific page of one window for one caller. Keep a separate value per combination of target company (`KISS-Company`), full query (all filters, `page`, `per_page`), and credential. Never reuse one page's `ETag` for another page, another window, another company, or another token.
- `304 Not Modified` means that page is unchanged. No body is sent: keep the rows you stored for it and move on.
- A `304` still counts against your request budget. See [Rate limits](/guides/rate-limits#staying-well-under-the-limits). It saves bandwidth and processing, not requests.
- If any page of a pass changed, fetch it in full and compare the other pages again, because rows move between pages (see below).

## Pagination and late uploads

A lock that was offline can upload events later. Those rows sort by `effective_at` into older positions, so pages you already read shift and rows you saw on page 2 can appear on page 3. A fixed `page` number is not a stable cursor.

To stay correct:

1. Upsert every row by `id`. A row seen twice overwrites itself and never counts twice.
2. Do not assume page boundaries are stable between requests; the overlap is expected.
3. Re-read a trailing window on every run, not only time since your last run, so late uploads that land inside it are picked up. Choose a window that covers how late your locks can be.
4. Reach `last_page`. If `total` changes mid-pass, repeat the same window. An unchanged count does not prove the pages stayed fixed, so keep the overlapping reads and periodic reconciliation.

## Quarantine and reconcile beyond the window

Rows can arrive later than your trailing window. Handle them separately:

- **Quarantine** any row that your checks cannot place, such as an unknown `location_id`, a unit you do not hold, or an `effective_at` outside the window you requested. Keep it with its `id`; do not discard it and do not let it block the rest of the page.
- **Reconcile** on a slower schedule with a wider `filter[from]`/`filter[to]` range, off-peak. Compare the stored ids in that range with the returned ids. Insert what is missing, and update what differs.
- Release quarantined rows once the thing they refer to appears, such as a location you now have access to.
- Do not delete a stored row just because it is absent from a later read. Absence can mean a scope change, not removal.

## Finish line: your fixture

Before you go live, prove your client against a fixture of fictional Northbend data you control. It passes when:

- Replaying the same page twice leaves the same stored rows.
- Rows with null `performer_type`, `performer_id`, `external_tenant_id` and `happened_at` are stored intact.
- A row that appears late, in a page you already read, is added exactly once.
- A `304` for a page leaves its stored rows untouched, and each page uses its own `ETag`.
- A token without `read:logs` fails visibly on `403` and does not loop.
- A `429` pauses every worker that shares the budget; see [Rate limits](/guides/rate-limits).
- A wide reconciliation over a past window converges to the same set of ids.

Use invented ids and names in fixtures. Do not copy real logs.
