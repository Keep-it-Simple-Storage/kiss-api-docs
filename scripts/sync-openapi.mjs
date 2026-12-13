// Fetches the live Scramble OpenAPI spec, keeps only the partner-facing
// endpoints (the curated allowlist), down-converts 3.1 -> 3.0.3 so the
// Docusaurus OpenAPI plugin can render it, and writes openapi/kiss-api.json.
//
// Run: node scripts/sync-openapi.mjs
// The full spec lives at the source URL; this is the curated slice the portal
// renders as Quo-style endpoint pages. The "Full API spec" link points callers
// at the complete surface.

import {writeFileSync, readFileSync, existsSync, mkdirSync} from 'node:fs';
import {dirname} from 'node:path';

// kiss-api serves the partner slice publicly at /docs/partner-api.json. The
// full spec at /docs/api.json is gated on a session user, so a build could
// never fetch it: the fetch 403'd, the catch below kept the committed copy, and
// the portal quietly froze.
//
// This is the app domain, not api-app: bootstrap/app.php scopes routes/web.php
// (where the route lives) to APP_DOMAIN, so the API host 404s it. The API base
// URL partners call is still api-app.
//
// Point OPENAPI_SOURCE at a local file (e.g. the output of
// `php artisan scramble:export`) to regenerate from a spec in hand.
const SOURCE = process.env.OPENAPI_SOURCE || 'https://app.keepitsimplestorage.com/docs/partner-api.json';
const OUT = 'openapi/kiss-api.json';

// Curated, partner-facing endpoints (by Scramble operationId). kiss-api applies
// its own allowlist before serving the spec, so this is an intersection rather
// than the only gate. Kept deliberately: if the two ever disagree, an endpoint
// stays unpublished until both sides list it, which is the safe direction for a
// public site. Consolidate into the app once that side has proven itself.
const ALLOW = new Set([
  'v2.access',
  'v2.auth.tenant-tokens.store',
  'v2.vendor.companies.index',
  'v2.units.index',
  'v2.units.show',
  'v2.units.store',
  'v2.units.sync',
  'v2.units.patch',
  'v2.units.tenancy.put',
  'v2.units.tenancy.delete',
  'v2.tenants.index',
  'v2.tenants.show',
  'v2.tenants.patch',
  'v2.access-logs.index',
  'v2.locks.logs.store',
  'v2.entry-points.logs.store',
  'v2.health',
]);

// Friendly names + blurbs for endpoints the spec doesn't (yet) carry. The
// schemas always come from the live spec; only these human labels are added
// here. Ideal long-term home is the controller docblocks so Scramble emits
// them, at which point this map can shrink.
const META = {
  'v2.access': {
    summary: 'Get user access',
    description:
      "Everything the signed-in user's app needs to operate offline: their units with the evaluated access state, the entry points for their zones, the NFC keys, and the facility timezone. Authenticated with the user's Bearer token. Cache it and refresh on launch / pull-to-refresh.",
  },
  'v2.auth.tenant-tokens.store': {
    summary: 'Sign a tenant in',
    description:
      "Exchange your company API token plus the tenant's ID in your own system (`external_tenant_id`, the same value `GET /tenants` returns) for a short-lived access token scoped to that tenant. Your app sends it as `Authorization: Bearer <token>` on `GET /access` and hands it to the lock SDK, so your users never see a KISS login screen on top of your own. The token lasts 15 minutes, and minting again replaces the tenant's previous token, so a tenant holds one at a time. KISS can end it early when the tenant's access ends. Needs the `tenants:auth` scope.",
  },
  'v2.vendor.companies.index': {
    summary: 'List companies that enabled you',
    description:
      'Start here. This call shows which companies have turned on your partner key, sorted by name. Send it with your partner key and no `KISS-Company` header; it is the only request that goes without one. ' +
      'Every company comes with a `company_id`. Put that in `KISS-Company` on each request you make for that company. ' +
      'You also get the locations you can reach, each with its `location_id`, your `external_location_code` and its address. If the company turned you on for only some locations, `location_scoped` is `true` and `locations` lists just those, which can mean none. ' +
      "The company's facility and lock-support phone numbers come back too, along with the name and email of each administrator. When a company turns you off, it drops out of the list. The [partner keys guide](/guides/partner-keys) walks through the whole flow.",
  },
  'v2.units.index': {
    summary: 'List units',
    description:
      'Lists the units in your company, each carrying both IDs: your own `external_unit_id` and the KISS `unit_id` (a ULID). This is the mapping to store if you want to address single units by ULID. Results are paged (15 per page, `per_page` up to 100) with paging details in `meta.pagination`, and can be narrowed to one store with `filter[location]` or `filter[external_location_code]`. Supports conditional requests via `ETag` / `If-None-Match`.',
  },
  'v2.units.show': {
    summary: 'Get a unit',
    description: 'Fetch a single unit by its KISS `unit_id` (ULID).',
  },
  'v2.units.store': {
    summary: 'Create a unit',
    description:
      'Creates one empty unit with no tenant. Send its `name` and say where it goes with `location_id` or `external_location_code`. You can skip both if your key only reaches one location. Add your own `external_unit_id` if you have one. ' +
      'You get back `201` and the unit, in the same shape as `GET /units`. Hold on to its `unit_id`: `PUT /units/{unit_id}/tenancy` will not create a unit, so the unit has to exist before you move a tenant in. ' +
      'If your `external_unit_id` is already on another unit, you may get a `409` with `code: external_unit_id_conflict`, and nothing is created. If that is the same unit, look it up with `GET /units` and use it. If it is a different unit, pick an `external_unit_id` that is not in use. ' +
      'Needs the `units:write` scope (or its `pms:write` alias) and an `Idempotency-Key` header. Loading or reconciling a lot of units at once? Use `PATCH /units`.',
  },
  'v2.units.sync': {
    summary: 'Create or update units',
    description:
      'Create or update up to 500 units in one idempotent call, matched on your `external_unit_id`. Unknown IDs create units, known IDs update their facts. This is the only write keyed on your own IDs, so you can change any unit fact (occupancy, lockout, balance, auction, move-in) without storing KISS ULIDs; send a single-item `units` array to update one unit by `external_unit_id`. Facts you leave out of an item stay as they are, so a one-fact item changes only that fact. To vacate a unit, send `occupied: false` with the facts to clear, or use `DELETE /units/{unit_id}/tenancy`. Use it for the initial roster load and periodic reconciliation. Every applied unit comes back in `data.results` with its KISS `unit_id`, so you can record the mapping without a second call. Per-item failures come back in `data.errors` with a `200`; a batch where every item failed answers `422` with the same body.',
  },
  'v2.units.patch': {
    summary: 'Update unit facts',
    description:
      "Sparse update of one unit's access facts (overlock, exemption, auction, unrentable, balance, occupancy). Addressed by the KISS `unit_id` (ULID), so reach for it when you already hold the ULID (from `GET /units`). To update by your own `crm_unit_id` instead, send a one-item batch to `PATCH /units`. Send only the fields that changed.",
  },
  'v2.units.tenancy.put': {
    summary: 'Assign primary user',
    description:
      "Addressed by the unit's KISS `unit_id` (ULID). Set the unit's single primary user (the owner). Marks the unit occupied, sets the move-in date, clears any lockout when a different tenant moves in (re-sending the same tenant keeps an existing lockout), and (with a `tenant` block) creates or updates that user so they can claim the unit in the app. If the unit already has a primary user, this REPLACES them — the prior primary link is overwritten (guest / secondary accessors are left attached). Adding a guest is a separate flow, not this endpoint.",
  },
  'v2.units.tenancy.delete': {
    summary: 'Remove primary user',
    description:
      "Addressed by the unit's KISS `unit_id` (ULID). End the primary tenancy and reset the unit to vacant (no request body). Clears occupied, the primary-user link, pms_tenant_id, move_in_date, balance_due (to 0), paid_through_date, pms_lockout, pms_auction, pms_unrentable, and pms_status_raw, and detaches secondary accessors. Returns 404 for an unknown unit.",
  },
  'v2.tenants.index': {
    summary: 'List tenants',
    description:
      "Lists the tenants at your locations, each carrying both ids: your own `external_tenant_id` and the KISS `tenant_id` (a ULID), along with their name, `phone_number`, location, and `type`. Results are paged (15 per page, `per_page` up to 100) with paging details in `meta.pagination`, and can be narrowed with `filter[location]`, `filter[external_location_code]`, `filter[external_tenant_id]`, or `filter[type]`. Supports conditional requests via `ETag` / `If-None-Match`. A row with a null `external_tenant_id` is a tenant KISS holds that carries no id from your system, identified by `phone_number`; see the [sync guide](/guides/pms/quickstart#tenants-you-did-not-create) before writing your own id onto one. Needs the `tenants:read` scope.",
    dropParams: ['filter[full_name]', 'archived', 'include', 'sort'],
    pickResponse: 0,
  },
  'v2.tenants.show': {
    summary: 'Get a tenant',
    description:
      'Fetch a single tenant by their KISS `tenant_id` (ULID), returning the same fields as `GET /tenants`. Supports conditional requests via `ETag` / `If-None-Match`. Returns `404` for a tenant outside the locations your token reaches. Needs the `tenants:read` scope.',
    dropParams: ['include'],
    pickResponse: 0,
  },
  'v2.tenants.patch': {
    summary: 'Update a tenant',
    description:
      "Update a tenant's `first_name`, `last_name`, or `phone`, re-key their `external_tenant_id` when the id you gave earlier has changed, or claim a tenant that carries none of your ids by sending `external_tenant_id` with a `phone` matching what KISS already has on file. Send at least one. Addressed by the KISS `tenant_id` (ULID). A re-key or claim moves the id everywhere the tenant is used, so their units and any linked guests move with it. A claim's `phone` is proof only and is never written; it answers `409 claim_phone_required` when missing, `409 claim_phone_mismatch` when it does not parse or does not match what KISS holds, and `409 claim_raced` if a concurrent write already linked the tenant to a different id first. Both a re-key and a claim answer `409 external_tenant_id_conflict` if another tenant already holds the id. Returns the updated tenant in the same shape as `GET /tenants/{tenant_id}`, plus `meta.warnings`. Answers `409` for a non-claim write to a tenant carrying no id from your system, an ambiguous target, or a change that reaches locations your token cannot; see [Updating a tenant](/guides/pms/quickstart#updating-a-tenant). Needs the `tenants:write` scope.",
  },
  'v2.access-logs.index': {
    summary: 'List access logs',
    description:
      'Paginated feed of access events (lock opens/closes, gate activations, unit-access changes) across your locations. ' +
      'Each log carries three timestamps: `effective_at` is the one to sort and display — it equals `happened_at` when the device reported one, ' +
      'falling back to `created_at` (server receipt) for older hardware or offline-uploaded events where `happened_at` is null. ' +
      'Filter by `location`, `unit`, `key` (e.g. `lock.open_successful`), `log_type` (`units` / `entrypoints` / `locks`), and date range (`from` / `to` on `effective_at`). ' +
      'Each log also says who performed it. `performer_type` is `tenant`, `employee` (your staff), `partner_employee` (staff of a partner organization you have given access to your locations), `consumer`, or `kiss_staff` (KISS support or installation staff). ' +
      '`performer_id` is that person\'s KISS ULID; for an active tenant it is the same value `GET /tenants` returns as `tenant_id`, and a tenant merged into another account is reported as that account. It is null for `kiss_staff` and for an account that no longer exists. ' +
      '`external_tenant_id` is the tenant\'s id in your system at the location where the event happened. If the tenant holds different ids at different locations, it can differ from the single id `GET /tenants` shows. It is null for anyone who is not a tenant, and for a tenant with no id from your system on file (common for guests and secondary tenants, who are reported as themselves, never as the lease holder). ' +
      'Results are paged (15 per page, `per_page` up to 100) with details in `meta.pagination`. Supports conditional requests via `ETag` / `If-None-Match` with a 60-second cache window. ' +
      'Needs the `read:logs` scope.',
  },
  'v2.locks.logs.store': {
    summary: 'Report lock activity',
    description:
      'Record a lock event (open or close: success, failure, or blocked) after an NFC interaction.',
  },
  'v2.entry-points.logs.store': {
    summary: 'Report entry-point activity',
    description:
      'Record an entry-point event (gate or door) after an NFC interaction.',
  },
  'v2.health': {
    summary: 'Health check',
    description:
      'Returns `200` when the API and the services it depends on are answering. Any other status means the API is not fully available; a `503` carries `data.checks`, naming each service as `ok` or `fail`.',
  },
};

// Sidebar/category order for the kept tags.
const TAG_ORDER = ['Units', 'Tenants', 'Access', 'Access Logs', 'Logs', 'Health'];

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace']);

/**
 * Collapse a union 200 body down to one branch. Leaves the operation untouched
 * if the schema is not a union, so a spec change that drops the union does not
 * silently publish the wrong shape.
 */
function pickResponseVariant(op, index) {
  const schema = op.responses?.['200']?.content?.['application/json']?.schema;
  if (!schema || !Array.isArray(schema.anyOf)) return;

  const picked = schema.anyOf[index];
  if (!picked) {
    throw new Error(`${op.operationId}: pickResponse ${index} is out of range (${schema.anyOf.length} variants)`);
  }

  op.responses['200'].content['application/json'].schema = picked;
}

/** Recursively rewrite OpenAPI 3.1 constructs into 3.0.3 equivalents. */
function downConvert(node) {
  if (Array.isArray(node)) {
    node.forEach(downConvert);
    return;
  }
  if (!node || typeof node !== 'object') return;

  // type: ["string","null"] -> type: "string", nullable: true
  if (Array.isArray(node.type)) {
    const nonNull = node.type.filter((t) => t !== 'null');
    if (node.type.includes('null')) node.nullable = true;
    if (nonNull.length === 1) node.type = nonNull[0];
    else if (nonNull.length === 0) delete node.type;
    else node.type = nonNull[0]; // 3.0 has no union types; best-effort
  }

  // const: X -> enum: [X]
  if ('const' in node) {
    node.enum = [node.const];
    delete node.const;
  }

  if (Array.isArray(node.examples)) {
    if (node.examples.length > 0) node.example ??= node.examples[0];
    delete node.examples;
  }

  // 3.1-only keywords with no 3.0 equivalent
  delete node.$schema;

  for (const key of Object.keys(node)) downConvert(node[key]);
}

async function loadSpec() {
  if (!/^https?:/.test(SOURCE)) {
    return JSON.parse(readFileSync(SOURCE, 'utf8'));
  }

  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  return res.json();
}

const STRICT = process.argv.includes('--strict');

function blank(value) {
  return typeof value !== 'string' || value.trim() === '';
}

function strictProblems(spec) {
  const problems = [];
  const seen = new Map();
  for (const [path, item] of Object.entries(spec.paths || {})) {
    for (const [method, op] of Object.entries(item || {})) {
      if (!HTTP_METHODS.has(method.toLowerCase())) continue;
      const where = `${method.toUpperCase()} ${path}`;
      if (!op?.operationId) {
        problems.push(`${where} has no operationId`);
        continue;
      }
      if (!seen.has(op.operationId)) seen.set(op.operationId, []);
      seen.get(op.operationId).push(where);
      if (ALLOW.has(op.operationId)) {
        for (const field of ['summary', 'description']) {
          if (op[field] != null && blank(op[field])) {
            problems.push(`${op.operationId} (${where}) has a blank ${field}`);
          }
        }
      }
    }
  }
  for (const [id, wheres] of seen) {
    if (wheres.length > 1) problems.push(`${id} appears ${wheres.length} times: ${wheres.join(', ')}`);
    if (!ALLOW.has(id)) problems.push(`${id} (${wheres.join(', ')}) is in the source but not in the published set`);
  }
  for (const id of ALLOW) {
    if (!seen.has(id)) problems.push(`${id} is in the published set but missing from the source`);
  }
  return problems;
}

async function main() {
  let spec;
  try {
    spec = await loadSpec();
  } catch (err) {
    if (STRICT) {
      console.error(`[sync-openapi] strict: could not read ${SOURCE} (${err.message}); no fallback in strict mode`);
      process.exit(1);
    }
    if (existsSync(OUT)) {
      console.warn(
        `[sync-openapi] WARNING: fetch of ${SOURCE} failed (${err.message}).\n` +
        `[sync-openapi] Publishing the committed ${OUT} instead, which may be behind the API. ` +
        'The site will build and look healthy either way, so check this if the reference looks stale.'
      );
      return;
    }
    console.error(`[sync-openapi] fetch failed (${err.message}) and no committed spec at ${OUT}`);
    process.exit(1);
  }

  if (STRICT) {
    const problems = strictProblems(spec);
    if (problems.length) {
      console.error(
        `[sync-openapi] strict: ${SOURCE} does not match the published operation set:\n` +
        problems.map((p) => `[sync-openapi]   - ${p}`).join('\n')
      );
      process.exit(1);
    }
  }

  // Keep only allowlisted operations.
  const keptPaths = {};
  let kept = 0;
  for (const [path, item] of Object.entries(spec.paths || {})) {
    const keptItem = {};
    for (const [method, op] of Object.entries(item)) {
      if (!HTTP_METHODS.has(method.toLowerCase())) {
        keptItem[method] = op; // path-level params etc.
        continue;
      }
      if (op && ALLOW.has(op.operationId)) {
        const meta = META[op.operationId];
        if (meta) {
          if (!op.summary) op.summary = meta.summary;
          if (!op.description) op.description = meta.description;
          // Endpoints shared with the staff surface document both callers'
          // parameters. Publishing the staff-only ones here would advertise
          // query params a company token silently ignores.
          if (meta.dropParams && Array.isArray(op.parameters)) {
            op.parameters = op.parameters.filter((p) => !meta.dropParams.includes(p.name));
          }
          // Same reason as dropParams, for the body: an endpoint serving both
          // callers documents its 200 as a union of the two shapes, and only
          // one of them is what a partner will ever receive.
          if (typeof meta.pickResponse === 'number') {
            pickResponseVariant(op, meta.pickResponse);
          }
        }
        keptItem[method] = op;
        kept++;
      }
    }
    if (Object.keys(keptItem).some((m) => HTTP_METHODS.has(m.toLowerCase()))) {
      keptPaths[path] = keptItem;
    }
  }

  const found = new Set();
  for (const item of Object.values(keptPaths))
    for (const [method, op] of Object.entries(item))
      if (HTTP_METHODS.has(method.toLowerCase()) && op?.operationId) found.add(op.operationId);

  const missing = [...ALLOW].filter((id) => !found.has(id));
  if (missing.length) {
    console.warn(
      `[sync-openapi] WARNING: ${missing.length} allowlisted operation(s) are not in ${SOURCE}:\n` +
      missing.map((id) => `[sync-openapi]   - ${id}`).join('\n') + '\n' +
      '[sync-openapi] They will not be published, no reference page is generated for them, and any\n' +
      '[sync-openapi] guide link to one will fail the Docusaurus build as a broken link. Check that\n' +
      '[sync-openapi] the endpoint is deployed and listed in PartnerApiSpec::OPERATIONS in kiss-api.'
    );
  }

  const untitled = [];
  for (const item of Object.values(keptPaths))
    for (const [method, op] of Object.entries(item))
      if (HTTP_METHODS.has(method.toLowerCase()) && (blank(op.summary) || blank(op.description))) untitled.push(op.operationId);

  if (untitled.length) {
    console.error(
      `[sync-openapi] ${untitled.length} published operation(s) have no summary or description:\n` +
      untitled.map((id) => `[sync-openapi]   - ${id}`).join('\n') + '\n' +
      '[sync-openapi] Their reference pages would use the raw operationId as the title. Add an entry to META.'
    );
    process.exit(1);
  }

  const usedTags = new Set();
  for (const item of Object.values(keptPaths))
    for (const [m, op] of Object.entries(item))
      if (HTTP_METHODS.has(m.toLowerCase())) (op.tags || []).forEach((t) => usedTags.add(t));

  const tags = (spec.tags || [])
    .filter((t) => usedTags.has(t.name))
    .sort((a, b) => TAG_ORDER.indexOf(a.name) - TAG_ORDER.indexOf(b.name));
  for (const name of usedTags)
    if (!tags.find((t) => t.name === name)) tags.push({name});

  const out = {
    openapi: '3.0.3',
    info: {
      title: 'KISS API Reference',
      version: spec.info?.version ?? 'v2',
      description:
        'This reference covers the endpoints most integrations use. ' +
        'Need an endpoint that is not here? Contact your KISS rep.',
    },
    servers: spec.servers,
    tags,
    paths: keptPaths,
    components: spec.components,
    security: spec.security,
  };

  downConvert(out);

  mkdirSync(dirname(OUT), {recursive: true});
  const serialized = JSON.stringify(out, null, 2) + '\n';
  writeFileSync(OUT, serialized);
  // Publish the curated spec as a static download too (the reference "Export"
  // button points here). Only the curated slice ships, never the full spec.
  const STATIC_OUT = 'static/openapi/kiss-api.json';
  mkdirSync(dirname(STATIC_OUT), {recursive: true});
  writeFileSync(STATIC_OUT, serialized);
  console.log(`[sync-openapi] wrote ${OUT} (+ ${STATIC_OUT}): ${kept} operations across ${tags.length} tags`);
}

main();
