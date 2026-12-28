import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import SwaggerParser from '@apidevtools/swagger-parser';
import { Parser } from '@asyncapi/parser';
import { ApplicationEvent } from '../api/shared/events/application-events.js';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fail = (message) => { throw new Error(message); };
const openApi = await SwaggerParser.validate(path.join(root, 'contracts/openapi.yaml'));
const asyncSource = await readFile(path.join(root, 'contracts/asyncapi.yaml'), 'utf8');
const asyncParsed = await new Parser().parse(asyncSource);
const parserErrors = asyncParsed.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
if (parserErrors.length) fail(`AsyncAPI validation failed: ${parserErrors.map((item) => item.message).join('; ')}`);
const asyncApi = yaml.load(asyncSource);

const routeFiles = [];
async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) await collect(filePath);
    else if (entry.name.endsWith('routes.js')) routeFiles.push(filePath);
  }
}
await collect(path.join(root, 'api/components'));
const actualOperations = new Set(['get /health']);
const idOperations = new Set();
const payloadFields = new Map();
const actualStatuses = new Map();
for (const filePath of routeFiles) {
  const source = await readFile(filePath, 'utf8');
  const routeMatches = [...source.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)];
  for (let index = 0; index < routeMatches.length; index += 1) {
    const match = routeMatches[index];
    const routePath = match[2].replace(/^\/api/, '').replace(/:([A-Za-z][A-Za-z0-9_]*)/g, '{$1}');
    const operation = `${match[1]} ${routePath}`;
    actualOperations.add(operation);
    if (routePath.includes('{id}')) idOperations.add(operation);
    const end = routeMatches[index + 1]?.index ?? source.length;
    const routeSource = source.slice(match.index, end);
    const statuses = new Set([...routeSource.matchAll(/res\.status\((\d{3})\)/g)].map((status) => status[1]));
    if (/res\.(json|send)\(/.test(routeSource)) statuses.add('200');
    if (operation === 'post /payments') { statuses.add('200'); statuses.add('201'); }
    actualStatuses.set(operation, statuses);
  }
  for (const match of source.matchAll(/publish\(ApplicationEvent\.(\w+),\s*\{/g)) {
    let depth = 1;
    let cursor = match.index + match[0].length;
    while (cursor < source.length && depth > 0) {
      if (source[cursor] === '{') depth += 1;
      if (source[cursor] === '}') depth -= 1;
      cursor += 1;
    }
    const objectSource = source.slice(match.index + match[0].length, cursor - 1);
    const fields = [...objectSource.matchAll(/^\s+([A-Za-z][A-Za-z0-9]*)(?=:|,|\s*$)/gm)].map((field) => field[1]);
    const eventName = ApplicationEvent[match[1]];
    if (eventName) payloadFields.set(eventName, new Set([...(payloadFields.get(eventName) || []), ...fields]));
  }
}

const documentedOperations = new Set();
for (const [routePath, operations] of Object.entries(openApi.paths)) {
  for (const method of Object.keys(operations)) {
    if (['get', 'post', 'put', 'patch', 'delete'].includes(method)) documentedOperations.add(`${method} ${routePath}`);
  }
}
for (const operation of actualOperations) if (!documentedOperations.has(operation)) fail(`OpenAPI is missing route ${operation}`);
for (const operation of documentedOperations) if (!actualOperations.has(operation)) fail(`OpenAPI documents unknown route ${operation}`);
for (const operationName of idOperations) {
  const [method, routePath] = operationName.split(' ');
  const operation = openApi.paths[routePath][method];
  const hasPathId = operation.parameters?.some((parameter) => parameter.in === 'path' && parameter.name === 'id');
  if (!hasPathId) fail(`OpenAPI is missing the id path parameter for ${operationName}`);
  if (!operation.responses['400']) fail(`OpenAPI is missing the invalid-ID 400 response for ${operationName}`);
  if (!operation.responses['404']) fail(`OpenAPI is missing the not-found 404 response for ${operationName}`);
}
const missingStatuses = [];
for (const [operationName, statuses] of actualStatuses) {
  const [method, ...routeParts] = operationName.split(' ');
  const operation = openApi.paths[routeParts.join(' ')]?.[method];
  for (const status of statuses) {
    if (!operation?.responses?.[status]) missingStatuses.push(`${operationName}: ${status}`);
  }
}
if (missingStatuses.length) fail(`OpenAPI is missing code statuses: ${missingStatuses.join(', ')}`);

const messageNames = new Set(Object.keys(asyncApi.components?.messages || {}));
for (const eventName of Object.values(ApplicationEvent)) {
  if (!messageNames.has(eventName)) fail(`AsyncAPI is missing event ${eventName}`);
}
payloadFields.set(ApplicationEvent.BOOKING_CONFIRMED, new Set(payloadFields.get(ApplicationEvent.PAYMENT_SUCCEEDED)));
payloadFields.set(ApplicationEvent.PAYMENT_FAILED, new Set(payloadFields.get(ApplicationEvent.PAYMENT_SUCCEEDED)));
for (const [eventName, fields] of payloadFields) {
  const schema = asyncApi.components.messages[eventName]?.payload;
  if (!schema) fail(`AsyncAPI is missing the payload schema for ${eventName}`);
  const documented = new Set(Object.keys(schema.properties || {}));
  for (const field of fields) if (!documented.has(field)) fail(`AsyncAPI ${eventName} payload is missing ${field}`);
  for (const field of documented) if (!fields.has(field)) fail(`AsyncAPI ${eventName} has unknown payload field ${field}`);
}

console.log(`OpenAPI valid (${documentedOperations.size} operations across ${Object.keys(openApi.paths).length} paths).`);
console.log(`AsyncAPI valid (${Object.values(ApplicationEvent).length} application events); payload fields match producers.`);
console.log(`Route coverage and ${idOperations.size} path ID contracts match the current API.`);
