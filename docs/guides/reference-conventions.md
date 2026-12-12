---
unlisted: true
---

# Reference conventions

Maintainer notes for the API reference. Not part of the partner guides.

## Runtime API source

The reference is generated from the public partner spec the running API serves at `https://app.keepitsimplestorage.com/docs/partner-api.json`. That is the app domain, not the API host partners call. `scripts/sync-openapi.mjs` fetches it, keeps the published operations, converts OpenAPI 3.1 to 3.0.3 and writes `openapi/kiss-api.json` and the identical download copy `static/openapi/kiss-api.json`.

The full spec is gated on a staff session. Never fetch it, link it, or publish the output of the gated `scramble:export` command. Set `OPENAPI_SOURCE` to a local file only to regenerate from a spec you already hold.

Ordinary runs fall back to the committed spec with a warning when the source is down. `--strict` (`npm run sync:api:strict`) never falls back: it fails, before writing any file, unless the source operations match the published set exactly. A missing operation, an extra one, a duplicate id, an operation with no id, an id outside `v2.*`, or a blank summary or description all fail it.

## Aliases

An operation has one `operationId`. Aliases such as `pms:write` for `units:write` are scope aliases, documented in the operation text. They are not separate operations.

## Caller-specific schemas and headers

Where one endpoint serves both staff and partner callers, the reference documents only the partner shape: staff-only query parameters are dropped and a union 200 body is reduced to the partner variant.

Authentication differs by operation:

- Company-scoped operations (`/units`, `/tenants`, `/access-logs`) are authenticated by a partner key and carry the `KISS-Company` header. Writes that need it also carry `Idempotency-Key`.
- Discovery (`GET /vendor/companies`) and health (`GET /health`) do not take the company-scoped partner key flow: discovery goes without `KISS-Company`, and health needs no company.
- Tenant sign-in (`POST /auth/tenant-tokens`), `GET /access`, and the lock and entry-point log writes use a company API token or a tenant session token, never the partner key with `KISS-Company`. Do not document them as company-scoped.

## Status, nullable and examples

- Document every status the endpoint can return, with the error `code` where one exists.
- Nullable fields are written as `nullable: true` after conversion. Say in the description when null has a meaning, such as `external_tenant_id`.
- Examples must come from real response shapes and never contain real customer data.
