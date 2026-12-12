import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const SCRIPT = fileURLToPath(new URL('./sync-openapi.mjs', import.meta.url));
const OUT = 'openapi/kiss-api.json';
const DOWNLOAD = 'static/openapi/kiss-api.json';

const PUBLISHED = {
  'v2.access': ['/access', 'get', 'Access'],
  'v2.auth.tenant-tokens.store': ['/auth/tenant-tokens', 'post', 'Auth'],
  'v2.vendor.companies.index': ['/vendor/companies', 'get', 'Vendor'],
  'v2.units.index': ['/units', 'get', 'Units'],
  'v2.units.sync': ['/units', 'patch', 'Units'],
  'v2.units.store': ['/units', 'post', 'Units'],
  'v2.units.show': ['/units/{unit}', 'get', 'Units'],
  'v2.units.patch': ['/units/{ulid}', 'patch', 'Units'],
  'v2.units.tenancy.put': ['/units/{ulid}/tenancy', 'put', 'Units'],
  'v2.units.tenancy.delete': ['/units/{ulid}/tenancy', 'delete', 'Units'],
  'v2.tenants.index': ['/tenants', 'get', 'Tenants'],
  'v2.tenants.show': ['/tenants/{tenant}', 'get', 'Tenants'],
  'v2.tenants.patch': ['/tenants/{tenant}', 'patch', 'Tenants'],
  'v2.access-logs.index': ['/access-logs', 'get', 'Access Logs'],
  'v2.locks.logs.store': ['/locks/{lock}/logs', 'post', 'Logs'],
  'v2.entry-points.logs.store': ['/entry-points/{entryPoint}/logs', 'post', 'Logs'],
  'v2.health': ['/health', 'get', 'Health'],
};

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace']);

function operation(operationId, tag) {
  return {
    operationId,
    tags: [tag],
    responses: {
      200: {
        description: 'OK',
        content: {'application/json': {schema: {$ref: '#/components/schemas/Unit'}}},
      },
    },
  };
}

function completeSpec() {
  const paths = {};
  for (const [operationId, [path, method, tag]] of Object.entries(PUBLISHED)) {
    paths[path] ??= {};
    paths[path][method] = operation(operationId, tag);
  }

  return {
    openapi: '3.1.0',
    info: {title: 'KISS', version: '2.0.0'},
    servers: [{url: 'https://api.example.test/api/v2', description: 'Fixture'}],
    tags: ['Auth', 'Vendor', 'Units', 'Tenants', 'Access', 'Access Logs', 'Logs', 'Health'].map((name) => ({name})),
    paths,
    components: {
      schemas: {
        Unit: {
          type: 'object',
          properties: {
            unit_id: {type: 'string'},
            external_unit_id: {type: ['string', 'null']},
          },
        },
      },
      securitySchemes: {http: {type: 'http', scheme: 'bearer'}},
    },
    security: [{http: []}],
  };
}

function findOperation(spec, operationId) {
  for (const item of Object.values(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (HTTP_METHODS.has(method) && op.operationId === operationId) {
        return {item, method, op};
      }
    }
  }
  throw new Error(`fixture has no ${operationId}`);
}

function operationIds(spec) {
  const ids = [];
  for (const item of Object.values(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (HTTP_METHODS.has(method)) ids.push(op.operationId);
    }
  }
  return ids.sort();
}

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sync-openapi-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

function writeSource(dir, spec, name = 'source.json') {
  const path = join(dir, name);
  writeFileSync(path, typeof spec === 'string' ? spec : JSON.stringify(spec));
  return path;
}

function seedPair(dir, external, download = external) {
  mkdirSync(join(dir, 'openapi'), {recursive: true});
  mkdirSync(join(dir, 'static/openapi'), {recursive: true});
  writeFileSync(join(dir, OUT), external);
  writeFileSync(join(dir, DOWNLOAD), download);
}

function readPair(dir) {
  return {
    external: existsSync(join(dir, OUT)) ? readFileSync(join(dir, OUT), 'utf8') : null,
    download: existsSync(join(dir, DOWNLOAD)) ? readFileSync(join(dir, DOWNLOAD), 'utf8') : null,
  };
}

const SNAPSHOT = JSON.stringify({openapi: '3.0.3', info: {title: 'verified snapshot', version: 'v2'}, paths: {}}, null, 2) + '\n';

function run(cwd, source, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      cwd,
      env: {...process.env, OPENAPI_SOURCE: source},
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (status) => resolve({status, stdout, stderr}));
  });
}

async function assertStrictRefusesAndKeepsPair(t, spec, mentions) {
  const dir = workspace(t);
  const source = writeSource(dir, spec);
  seedPair(dir, SNAPSHOT);

  const strict = await run(dir, source, ['--strict']);

  assert.notEqual(strict.status, 0, `strict mode should fail\n${strict.stdout}\n${strict.stderr}`);
  for (const text of mentions) {
    assert.ok(strict.stderr.includes(text), `strict stderr should name ${text}:\n${strict.stderr}`);
  }
  assert.deepEqual(readPair(dir), {external: SNAPSHOT, download: SNAPSHOT});
}

test('strict mode publishes the same reference and download as ordinary mode from a complete source', async (t) => {
  const ordinaryDir = workspace(t);
  const strictDir = workspace(t);
  const spec = completeSpec();

  const ordinary = await run(ordinaryDir, writeSource(ordinaryDir, spec));
  const strict = await run(strictDir, writeSource(strictDir, spec), ['--strict']);

  assert.equal(ordinary.status, 0, ordinary.stderr);
  assert.equal(strict.status, 0, strict.stderr);

  const pair = readPair(strictDir);
  assert.notEqual(pair.external, null);
  assert.equal(pair.download, pair.external);
  assert.deepEqual(pair, readPair(ordinaryDir));

  const published = JSON.parse(pair.external);
  assert.equal(published.openapi, '3.0.3');
  assert.deepEqual(operationIds(published), Object.keys(PUBLISHED).sort());
  for (const id of Object.keys(PUBLISHED)) {
    const {op} = findOperation(published, id);
    assert.ok(op.summary?.trim(), `${id} has no summary`);
    assert.ok(op.description?.trim(), `${id} has no description`);
  }
  assert.deepEqual(published.components.schemas.Unit.properties.external_unit_id, {type: 'string', nullable: true});
});

test('strict mode replaces a diverged reference and download with one identical pair', async (t) => {
  const dir = workspace(t);
  seedPair(dir, SNAPSHOT, '{"stale": true}\n');

  const strict = await run(dir, writeSource(dir, completeSpec()), ['--strict']);

  assert.equal(strict.status, 0, strict.stderr);
  const pair = readPair(dir);
  assert.notEqual(pair.external, SNAPSHOT);
  assert.equal(pair.download, pair.external);
  assert.deepEqual(operationIds(JSON.parse(pair.external)), Object.keys(PUBLISHED).sort());
});

const unreadableSources = {
  'a missing source file': async (dir) => join(dir, 'does-not-exist.json'),
  'a source file that is not JSON': async (dir) => writeSource(dir, '{"openapi": "3.1.0", "paths": {'),
  'a local source URL answering 503': async (dir, t) => {
    const server = createServer((req, res) => {
      res.writeHead(503, {'content-type': 'application/json'});
      res.end('{"message":"unavailable"}');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}/docs/partner-api.json`;
  },
};

for (const [label, makeSource] of Object.entries(unreadableSources)) {
  test(`ordinary mode falls back to the existing pair but strict mode fails for ${label}`, async (t) => {
    const ordinaryDir = workspace(t);
    const strictDir = workspace(t);
    seedPair(ordinaryDir, SNAPSHOT);
    seedPair(strictDir, SNAPSHOT);

    const ordinary = await run(ordinaryDir, await makeSource(ordinaryDir, t));
    const strictSource = await makeSource(strictDir, t);
    const strict = await run(strictDir, strictSource, ['--strict']);

    assert.equal(ordinary.status, 0, ordinary.stderr);
    assert.match(ordinary.stderr, /WARNING/);
    assert.deepEqual(readPair(ordinaryDir), {external: SNAPSHOT, download: SNAPSHOT});

    assert.notEqual(strict.status, 0, `strict mode should fail\n${strict.stdout}\n${strict.stderr}`);
    assert.ok(strict.stderr.includes(strictSource), `strict stderr should name the source:\n${strict.stderr}`);
    assert.doesNotMatch(strict.stdout, /wrote/);
    assert.deepEqual(readPair(strictDir), {external: SNAPSHOT, download: SNAPSHOT});
  });
}

test('ordinary mode still publishes without a missing allowlisted operation but strict mode refuses', async (t) => {
  const spec = completeSpec();
  const {item, method} = findOperation(spec, 'v2.units.show');
  delete item[method];
  assert.equal(operationIds(spec).length, Object.keys(PUBLISHED).length - 1);

  const dir = workspace(t);
  seedPair(dir, SNAPSHOT);
  const ordinary = await run(dir, writeSource(dir, spec));
  assert.equal(ordinary.status, 0, ordinary.stderr);
  assert.ok(ordinary.stderr.includes('v2.units.show'));
  assert.deepEqual(
    operationIds(JSON.parse(readPair(dir).external)),
    Object.keys(PUBLISHED).filter((id) => id !== 'v2.units.show').sort(),
  );

  await assertStrictRefusesAndKeepsPair(t, spec, ['v2.units.show']);
});

test('ordinary mode drops an extra v2 operation but strict mode refuses and names it', async (t) => {
  const spec = completeSpec();
  spec.paths['/units/{ulid}/guests'] = {post: operation('v2.units.guests.store', 'Units')};

  const dir = workspace(t);
  const ordinary = await run(dir, writeSource(dir, spec));
  assert.equal(ordinary.status, 0, ordinary.stderr);
  assert.deepEqual(operationIds(JSON.parse(readPair(dir).external)), Object.keys(PUBLISHED).sort());

  await assertStrictRefusesAndKeepsPair(t, spec, ['v2.units.guests.store']);
});

test('strict mode refuses an operation published under the wrong identity and names both sides', async (t) => {
  const spec = completeSpec();
  findOperation(spec, 'v2.tenants.patch').op.operationId = 'v2.tenants.update';

  await assertStrictRefusesAndKeepsPair(t, spec, ['v2.tenants.patch', 'v2.tenants.update']);
});

test('strict mode refuses a published operation whose source operation has no operationId', async (t) => {
  const spec = completeSpec();
  delete findOperation(spec, 'v2.health').op.operationId;

  await assertStrictRefusesAndKeepsPair(t, spec, ['v2.health']);
});

test('strict mode refuses an allowlisted operation duplicated on a second path', async (t) => {
  const spec = completeSpec();
  spec.paths['/units-legacy'] = {get: operation('v2.units.index', 'Units')};
  assert.equal(new Set(operationIds(spec)).size, Object.keys(PUBLISHED).length);

  await assertStrictRefusesAndKeepsPair(t, spec, ['v2.units.index', '/units-legacy']);
});

test('strict mode refuses an extra operation with an id outside v2', async (t) => {
  const spec = completeSpec();
  spec.paths['/internal/reports'] = {get: operation('reports.index', 'Units')};
  assert.equal(operationIds(spec).length, Object.keys(PUBLISHED).length + 1);

  await assertStrictRefusesAndKeepsPair(t, spec, ['reports.index']);
});

test('strict mode refuses an extra operation with no operationId', async (t) => {
  const spec = completeSpec();
  const anonymous = operation('unused', 'Units');
  delete anonymous.operationId;
  spec.paths['/internal/reports'] = {post: anonymous};
  assert.equal(operationIds(spec).length, Object.keys(PUBLISHED).length + 1);

  await assertStrictRefusesAndKeepsPair(t, spec, ['/internal/reports']);
});

for (const field of ['summary', 'description']) {
  test(`strict mode refuses a published operation whose ${field} is blank`, async (t) => {
    const spec = completeSpec();
    findOperation(spec, 'v2.access-logs.index').op[field] = '   ';

    await assertStrictRefusesAndKeepsPair(t, spec, ['v2.access-logs.index']);
  });

  test(`strict mode refuses a published operation whose ${field} is not text`, async (t) => {
    const spec = completeSpec();
    findOperation(spec, 'v2.access-logs.index').op[field] = 42;

    await assertStrictRefusesAndKeepsPair(t, spec, ['v2.access-logs.index']);
  });
}
