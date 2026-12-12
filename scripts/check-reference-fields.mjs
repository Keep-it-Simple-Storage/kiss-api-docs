import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const UNION_KEYS = ['allOf', 'oneOf', 'anyOf'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasText = (value) => typeof value === 'string' && value.trim() !== '';

function resolveRef(spec, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) {
    return undefined;
  }
  let node = spec;
  for (const part of ref.slice(2).split('/')) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isObject(node) && !Array.isArray(node)) {
      return undefined;
    }
    node = node[key];
  }
  return node;
}

function describedByRef(spec, schema) {
  const seen = new Set();
  let node = schema;
  while (isObject(node) && typeof node.$ref === 'string' && !seen.has(node.$ref)) {
    seen.add(node.$ref);
    node = resolveRef(spec, node.$ref);
    if (isObject(node) && hasText(node.description)) {
      return true;
    }
  }
  return false;
}

function walkSchema(spec, schema, path, refStack, gaps, problems) {
  if (!isObject(schema)) {
    return;
  }
  if (typeof schema.$ref === 'string') {
    if (refStack.includes(schema.$ref)) {
      return;
    }
    const target = resolveRef(spec, schema.$ref);
    if (target === undefined) {
      problems.push(`${path}: dangling reference ${schema.$ref}`);
      return;
    }
    walkSchema(spec, target, path, [...refStack, schema.$ref], gaps, problems);
    return;
  }
  if (isObject(schema.properties)) {
    for (const [name, property] of Object.entries(schema.properties)) {
      const propertyPath = path === '' ? name : `${path}.${name}`;
      if (!isObject(property)) {
        problems.push(`${propertyPath}: invalid schema`);
        continue;
      }
      if (!hasText(property.description) && !describedByRef(spec, property)) {
        gaps.add(propertyPath);
      }
      walkSchema(spec, property, propertyPath, refStack, gaps, problems);
    }
  }
  if (schema.items !== undefined) {
    walkSchema(spec, schema.items, `${path}[]`, refStack, gaps, problems);
  }
  if (isObject(schema.additionalProperties)) {
    walkSchema(spec, schema.additionalProperties, `${path}{}`, refStack, gaps, problems);
  }
  for (const key of UNION_KEYS) {
    if (Array.isArray(schema[key])) {
      schema[key].forEach((branch, index) => {
        walkSchema(spec, branch, `${path}<${key}${index}>`, refStack, gaps, problems);
      });
    }
  }
}

function walkContent(spec, content, label, gaps, problems) {
  if (!isObject(content)) {
    return;
  }
  for (const [mediaType, media] of Object.entries(content)) {
    if (!isObject(media) || media.schema === undefined) {
      continue;
    }
    const local = new Set();
    walkSchema(spec, media.schema, '', [], local, problems.local);
    for (const field of local) {
      gaps.add(`${label} ${mediaType}: ${field}`);
    }
  }
}

function resolveNode(spec, node, label, problems) {
  if (isObject(node) && typeof node.$ref === 'string') {
    const target = resolveRef(spec, node.$ref);
    if (!isObject(target)) {
      problems.push(`${label}: dangling reference ${node.$ref}`);
      return undefined;
    }
    return target;
  }
  return node;
}

export function collectGaps(spec) {
  const gaps = new Set();
  const problems = [];
  const sink = {push: (message) => problems.push(message), local: problems};
  if (!isObject(spec) || !isObject(spec.paths)) {
    problems.push('spec: missing paths object');
    return {gaps: [], problems};
  }
  for (const [route, item] of Object.entries(spec.paths)) {
    if (!isObject(item)) {
      problems.push(`${route}: invalid path item`);
      continue;
    }
    const shared = Array.isArray(item.parameters) ? item.parameters : [];
    for (const method of METHODS) {
      const operation = item[method];
      if (operation === undefined) {
        continue;
      }
      const base = `${method.toUpperCase()} ${route}`;
      if (!isObject(operation)) {
        problems.push(`${base}: invalid operation`);
        continue;
      }
      const own = Array.isArray(operation.parameters) ? operation.parameters : [];
      const byKey = new Map();
      for (const raw of [...shared, ...own]) {
        const parameter = resolveNode(spec, raw, base, problems);
        if (!isObject(parameter) || typeof parameter.name !== 'string') {
          if (parameter !== undefined) {
            problems.push(`${base}: invalid parameter`);
          }
          continue;
        }
        byKey.set(`${parameter.in}:${parameter.name}`, parameter);
      }
      for (const [key, parameter] of byKey) {
        const label = `${base} parameter ${key}`;
        if (!['query', 'path', 'header'].includes(parameter.in)) {
          continue;
        }
        if (!hasText(parameter.description) && !describedByRef(spec, parameter.schema)) {
          gaps.add(label);
        }
        const local = new Set();
        walkSchema(spec, parameter.schema, '', [], local, problems);
        for (const field of local) {
          gaps.add(`${label}: ${field}`);
        }
      }
      const body = resolveNode(spec, operation.requestBody, `${base} request body`, problems);
      if (isObject(body)) {
        walkContent(spec, body.content, `${base} request body`, gaps, sink);
      }
      if (isObject(operation.responses)) {
        for (const [status, rawResponse] of Object.entries(operation.responses)) {
          const label = `${base} response ${status}`;
          const response = resolveNode(spec, rawResponse, label, problems);
          if (isObject(response)) {
            walkContent(spec, response.content, label, gaps, sink);
          }
        }
      }
    }
  }
  return {gaps: [...gaps].sort(), problems: [...new Set(problems)].sort()};
}

export function compareToBaseline(gaps, baseline) {
  const allowed = new Set(baseline);
  const found = new Set(gaps);
  return {
    unlisted: gaps.filter((gap) => !allowed.has(gap)),
    obsolete: [...allowed].filter((entry) => !found.has(entry)).sort(),
  };
}

export function parseBaseline(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data) || !data.every((entry) => typeof entry === 'string')) {
    throw new Error('baseline must be a JSON array of strings');
  }
  return data;
}

export function run(specPath, baselinePath, out = console) {
  let spec;
  let baseline;
  try {
    spec = JSON.parse(readFileSync(specPath, 'utf8'));
    baseline = parseBaseline(readFileSync(baselinePath, 'utf8'));
  } catch (error) {
    out.error(`Cannot read inputs: ${error.message}`);
    return 2;
  }
  const {gaps, problems} = collectGaps(spec);
  const {unlisted, obsolete} = compareToBaseline(gaps, baseline);
  for (const problem of problems) {
    out.error(`invalid spec: ${problem}`);
  }
  for (const gap of unlisted) {
    out.error(`missing description: ${gap}`);
  }
  for (const entry of obsolete) {
    out.error(`obsolete baseline entry (remove it): ${entry}`);
  }
  if (problems.length || unlisted.length || obsolete.length) {
    return 1;
  }
  out.log(`Field descriptions OK (${gaps.length} baselined gaps).`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [specPath, baselinePath] = process.argv.slice(2);
  if (!specPath || !baselinePath) {
    console.error('Usage: node scripts/check-reference-fields.mjs <spec.json> <baseline.json>');
    process.exit(2);
  }
  process.exit(run(specPath, baselinePath));
}
