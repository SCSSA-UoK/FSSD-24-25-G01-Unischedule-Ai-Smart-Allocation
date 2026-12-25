const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

// Exercise the actual TypeScript data/search adapter with the installed compiler.
const filename = path.resolve(__dirname, '../src/lib/facilities/faculty-data.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, resolveJsonModule: true },
}).outputText;
const adapter = new Module(filename, module);
adapter.filename = filename;
adapter.paths = module.paths;
adapter._compile(compiled, filename);
const { matchesFacilitySearch, hasMinimumCapacity } = adapter.exports;
const facultyFacilities = require('../../../data/facilities/faculty-science-rooms.json').map((room) => ({
  ...room, capacity: null, status: 'Unknown', equipment: [],
}));

test('directory search matches repeated room numbers, names, spaces and hyphens', () => {
  const codes = (search) => facultyFacilities.filter((room) => matchesFacilitySearch(room, search)).map((room) => room.code);
  assert.deepEqual(codes('303'), ['A8 303', 'B1 303']);
  assert.deepEqual(codes('Physics'), ['B1 223']);
  assert.deepEqual(codes('B1 223'), ['B1 223']);
  assert.deepEqual(codes('B1-223'), ['B1 223']);
  assert.equal(codes('').length, 15);
});

test('unknown capacities and availability are not advertised as verified', () => {
  assert.ok(facultyFacilities.every((room) => room.capacity === null && room.status === 'Unknown'));
  assert.ok(facultyFacilities.every((room) => !hasMinimumCapacity(room, 1)));
  assert.equal(hasMinimumCapacity({ capacity: 40 }, 41), false);
  assert.equal(hasMinimumCapacity({ capacity: 40 }, 40), true);
});
