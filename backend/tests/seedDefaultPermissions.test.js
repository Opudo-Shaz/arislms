const test = require('node:test');
const assert = require('node:assert/strict');

const Role = require('../models/roleModel');
const SystemConfig = require('../models/systemConfigModel');
const { ALL_PERMISSIONS } = require('../constants/permissions');
const seedDefaultPermissions = require('../scripts/seedDefaultPermissions');

const { mergePermissions } = seedDefaultPermissions;

// ---- mergePermissions (pure) ------------------------------------------------

test('keeps existing permissions and appends only permissions new to the catalogue', () => {
  const { permissions, added } = mergePermissions(
    ['loans:read', 'custom:thing'],
    ['loans:read', 'loans:update', 'loans:send_notification'],
    ['loans:read', 'loans:update'],
  );
  assert.deepEqual(added, ['loans:send_notification']);
  assert.deepEqual(permissions, ['loans:read', 'custom:thing', 'loans:send_notification']);
});

test('a default removed from the role on purpose is not put back', () => {
  const { added } = mergePermissions(['loans:read'], ['loans:read', 'loans:delete'], ['loans:read', 'loans:delete']);
  assert.deepEqual(added, []);
});

test('first run (no catalogue) appends every missing default', () => {
  const { permissions, added } = mergePermissions(['custom:thing'], ['loans:read', 'loans:update'], null);
  assert.deepEqual(added, ['loans:read', 'loans:update']);
  assert.deepEqual(permissions, ['custom:thing', 'loans:read', 'loans:update']);
});

test('wildcard roles are left alone', () => {
  assert.deepEqual(mergePermissions(['*'], ['loans:read'], null), { permissions: ['*'], added: [] });
});

// ---- seeder (stubbed DB) ----------------------------------------------------

const stubDb = (t, { roles, catalogue }) => {
  const updates = {};
  t.mock.method(Role, 'findByPk', async (id) => roles[id] && {
    id,
    name: `role${id}`,
    permissions: roles[id],
    update: async ({ permissions }) => { updates[id] = permissions; },
  });
  t.mock.method(Role, 'findOrCreate', async () => [{ id: 9, name: 'loan_notifications_receiver' }, false]);
  const catalogueRow = catalogue && { value: JSON.stringify(catalogue), update: async () => {} };
  t.mock.method(SystemConfig, 'findOne', async () => catalogueRow);
  const findOrCreate = t.mock.method(SystemConfig, 'findOrCreate', async () => [catalogueRow || {}, !catalogueRow]);
  t.mock.method(console, 'log', () => {});
  return { updates, findOrCreate };
};

test('seed appends a newly introduced permission to manager but not to the read-only role', async (t) => {
  const NEW = 'loans:send_notification';
  const catalogue = ALL_PERMISSIONS.filter((p) => p !== NEW);
  const manager = catalogue.filter((p) => p !== 'loans:delete'); // admin removed loans:delete on purpose
  const { updates, findOrCreate } = stubDb(t, {
    roles: { 1: ['*'], 2: manager, 3: ['loans:read'] },
    catalogue,
  });

  const { results } = await seedDefaultPermissions();

  assert.equal(updates[1], undefined);
  assert.deepEqual(updates[2], [...manager, NEW]);
  assert.ok(!updates[2].includes('loans:delete'), 'removed permission stays removed');
  assert.equal(updates[3], undefined, 'limited role only gets new *:read permissions');
  assert.equal(results.find((r) => r.roleId === 2).status, 'updated');
  assert.equal(findOrCreate.mock.calls[0].arguments[0].where.key, 'permissions.seeded_catalog');
});

test('reset overwrites roles with exactly the defaults', async (t) => {
  const { updates } = stubDb(t, { roles: { 1: ['*'], 2: ['custom:thing'], 3: [] }, catalogue: ALL_PERMISSIONS });
  await seedDefaultPermissions({ reset: true });
  assert.ok(!updates[2].includes('custom:thing'));
  assert.ok(updates[2].includes('loans:send_notification'));
  assert.ok(updates[3].every((p) => p.endsWith(':read')));
});
