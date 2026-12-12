import test from 'node:test';
import assert from 'node:assert/strict';
import {collectGaps, compareToBaseline, run} from './check-reference-fields.mjs';
import {writeFileSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const json = (schema) => ({content: {'application/json': {schema}}});

const spec = () => ({
  paths: {
    '/units': {
      get: {
        parameters: [
          {name: 'page', in: 'query', description: 'Page', schema: {type: 'integer'}},
          {name: 'filter', in: 'query', schema: {type: 'string'}},
        ],
        responses: {
          200: json({
            type: 'object',
            properties: {
              data: {type: 'array', items: {$ref: '#/components/schemas/Unit'}},
              meta: {description: 'Meta', type: 'object'},
            },
          }),
        },
      },
      post: {
        requestBody: json({
          oneOf: [{type: 'object', properties: {a: {type: 'string'}}}],
        }),
        responses: {},
      },
    },
  },
  components: {
    schemas: {
      Unit: {
        type: 'object',
        properties: {
          id: {description: 'Id', type: 'string'},
          parent: {$ref: '#/components/schemas/Unit'},
          nested: {type: 'object', properties: {deep: {type: 'string'}}},
        },
      },
    },
  },
});

test('reports nested, array, ref, union and parameter gaps with stable paths', () => {
  const {gaps, problems} = collectGaps(spec());
  assert.deepEqual(problems, []);
  assert.deepEqual(gaps, [
    'GET /units parameter query:filter',
    'GET /units response 200 application/json: data',
    'GET /units response 200 application/json: data[].nested',
    'GET /units response 200 application/json: data[].nested.deep',
    'GET /units response 200 application/json: data[].parent',
    'POST /units request body application/json: <oneOf0>.a',
  ].sort());
});

test('baselined gaps pass, unlisted fail, obsolete entries are reported', () => {
  const {gaps} = collectGaps(spec());
  assert.deepEqual(compareToBaseline(gaps, gaps), {unlisted: [], obsolete: []});
  const trimmed = gaps.slice(1);
  assert.deepEqual(compareToBaseline(gaps, trimmed).unlisted, [gaps[0]]);
  assert.deepEqual(compareToBaseline(gaps, [...gaps, 'GET /gone: x']).obsolete, ['GET /gone: x']);
});

test('dangling refs and bad shapes are reported without throwing', () => {
  const bad = {paths: {'/x': {get: {responses: {200: json({properties: {a: {$ref: '#/nope'}}})}}, post: 5}}};
  const {problems} = collectGaps(bad);
  assert.ok(problems.some((p) => p.includes('dangling reference #/nope')));
  assert.ok(problems.some((p) => p.includes('invalid operation')));
  assert.deepEqual(collectGaps({}).gaps, []);
  assert.equal(collectGaps({}).problems.length, 1);
});

test('run exit codes follow the ratchet', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ref-fields-'));
  const specPath = join(dir, 'spec.json');
  const basePath = join(dir, 'base.json');
  const quiet = {log() {}, error() {}};
  writeFileSync(specPath, JSON.stringify(spec()));
  const {gaps} = collectGaps(spec());
  writeFileSync(basePath, JSON.stringify(gaps));
  assert.equal(run(specPath, basePath, quiet), 0);
  writeFileSync(basePath, JSON.stringify(gaps.slice(1)));
  assert.equal(run(specPath, basePath, quiet), 1);
  writeFileSync(basePath, JSON.stringify([...gaps, 'stale']));
  assert.equal(run(specPath, basePath, quiet), 1);
  writeFileSync(basePath, '{}');
  assert.equal(run(specPath, basePath, quiet), 2);
});
