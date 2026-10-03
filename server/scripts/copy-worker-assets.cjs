const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, 'dist', 'workers'), { recursive: true });
for (const name of fs.readdirSync(path.join(root, 'src', 'workers'))) {
  if (name.endsWith('.py')) fs.copyFileSync(path.join(root, 'src', 'workers', name), path.join(root, 'dist', 'workers', name));
}

fs.cpSync(path.join(root, "assets"), path.join(root, "dist", "assets"), { recursive: true });

// Source annotations are available only while building, never in a runtime package.
const swaggerJsdoc = require('swagger-jsdoc');
const { swaggerOptions } = require(path.join(root, 'dist', 'config', 'swaggerDefinition.js'));
const specs = swaggerJsdoc({ ...swaggerOptions, apis: [path.join(root, 'src/routes/*.ts'), path.join(root, 'src/controllers/*.ts')] });
specs.paths['/api/health/live'] = { get: { tags: ['Health'], security: [], summary: 'HTTP process liveness', responses: { 200: { description: 'Alive' } } } };
specs.paths['/api/health/ready'] = { get: { tags: ['Health'], security: [], summary: 'Schema, storage, processor and PDF readiness', responses: { 200: { description: 'All checks passed' }, 503: { description: 'Readiness checks failed; includes codes and requestId' } } } };
fs.writeFileSync(path.join(root, 'dist', 'assets', 'openapi.json'), JSON.stringify(specs, null, 2) + '\n');
