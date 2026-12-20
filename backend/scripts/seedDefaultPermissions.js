/**
 * Seed script: keeps the built-in roles' default permission sets up to date.
 *
 *   Role 1 (Admin)   → ['*']  (wildcard super-bypass; handled implicitly in
 *                              auth too, but stored for visibility in the UI)
 *   Role 2 (Manager) → everything except the destructive/admin-only actions
 *                      (users:delete, roles:delete, users:reset_password,
 *                      system_config:reveal_secret, clients:manage_devices)
 *   Role 3 (Limited) → read-only permissions (every `*:read`)
 *
 * Additive by default: a role keeps every permission it already has, and only
 * permissions that are NEW to the catalogue since the last run are appended to
 * the roles whose defaults include them. So a permission an admin deliberately
 * removed from a role is not put back. The catalogue seen on each run is kept in
 * the read-only SystemConfig `permissions.seeded_catalog`. On the first run
 * (no catalogue recorded yet) every missing default is appended.
 *
 * Pass `{ reset: true }` (CLI: `--reset`) to overwrite roles 1-3 with exactly the
 * computed defaults, discarding any customisation.
 *
 * Also ensures the `loan_notifications_receiver` companion role exists (no
 * permissions — it only marks users who receive staff-side loan notifications).
 *
 * Only updates roles 1-3 that already exist. Safe to re-run.
 *
 * Usage:
 *   node backend/scripts/seedDefaultPermissions.js [--reset]
 */

const Role = require('../models/roleModel');
const SystemConfig = require('../models/systemConfigModel');
const { ALL_PERMISSIONS } = require('../constants/permissions');
const { LOAN_NOTIFICATIONS_RECEIVER, LOAN_NOTIFICATIONS_RECEIVER_DESCRIPTION } = require('../constants/roles');

const MANAGER_EXCLUDED = ['users:delete', 'roles:delete', 'users:reset_password', 'system_config:reveal_secret', 'clients:manage_devices'];

const CATALOGUE_KEY = 'permissions.seeded_catalog';

const defaults = {
  1: ['*'],
  2: ALL_PERMISSIONS.filter((p) => !MANAGER_EXCLUDED.includes(p)),
  3: ALL_PERMISSIONS.filter((p) => p.endsWith(':read')),
};

/**
 * Pure: a role's permissions after an additive seed.
 * @param {string[]} current - the role's permissions now
 * @param {string[]} roleDefaults - the role's computed defaults
 * @param {string[]|null} knownCatalogue - permissions that existed at the last seed (null = never seeded)
 * @returns {{ permissions: string[], added: string[] }}
 */
function mergePermissions(current, roleDefaults, knownCatalogue) {
  const existing = Array.isArray(current) ? current : [];
  if (existing.includes('*')) return { permissions: existing, added: [] };

  const have = new Set(existing);
  const known = knownCatalogue ? new Set(knownCatalogue) : null;
  const added = roleDefaults.filter((p) => !have.has(p) && (!known || !known.has(p)));
  return { permissions: [...existing, ...added], added };
}

async function readCatalogue() {
  const row = await SystemConfig.findOne({ where: { key: CATALOGUE_KEY } });
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function writeCatalogue() {
  const value = JSON.stringify([...ALL_PERMISSIONS]);
  const [row, created] = await SystemConfig.findOrCreate({
    where: { key: CATALOGUE_KEY },
    defaults: {
      label: 'Seeded permission catalogue',
      value,
      category: 'general',
      description: 'Permissions known at the last default-permissions seed. The seeder appends only permissions missing from this list, so ones removed from a role on purpose stay removed. Maintained automatically.',
      isReadOnly: true,
    },
  });
  if (!created && row.value !== value) await row.update({ value });
}

/**
 * @param {object} [opts]
 * @param {boolean} [opts.reset=false] - overwrite roles 1-3 with exactly the defaults
 */
async function seedDefaultPermissions({ reset = false } = {}) {
  const knownCatalogue = reset ? null : await readCatalogue();
  const results = [];

  for (const [roleId, roleDefaults] of Object.entries(defaults)) {
    const role = await Role.findByPk(Number(roleId));
    if (!role) {
      console.log(`  role ${roleId}: not found (skipped)`);
      results.push({ roleId: Number(roleId), status: 'skipped' });
      continue;
    }

    if (reset) {
      await role.update({ permissions: roleDefaults });
      console.log(`  role ${roleId} (${role.name}): reset to ${roleDefaults.length} default permission(s)`);
      results.push({ roleId: Number(roleId), roleName: role.name, permissionCount: roleDefaults.length, status: 'reset' });
      continue;
    }

    const { permissions, added } = mergePermissions(role.permissions, roleDefaults, knownCatalogue);
    if (added.length) {
      await role.update({ permissions });
      console.log(`  role ${roleId} (${role.name}): added ${added.join(', ')}`);
    } else {
      console.log(`  role ${roleId} (${role.name}): up to date`);
    }
    results.push({
      roleId: Number(roleId),
      roleName: role.name,
      permissionCount: permissions.length,
      added,
      status: added.length ? 'updated' : 'unchanged',
    });
  }

  await writeCatalogue();

  const [receiver, created] = await Role.findOrCreate({
    where: { name: LOAN_NOTIFICATIONS_RECEIVER },
    defaults: { description: LOAN_NOTIFICATIONS_RECEIVER_DESCRIPTION, permissions: [], isActive: true },
  });
  console.log(`  role ${receiver.id} (${receiver.name}): ${created ? 'created' : 'already exists'}`);
  results.push({ roleId: receiver.id, roleName: receiver.name, status: created ? 'created' : 'exists' });

  return { results };
}

module.exports = seedDefaultPermissions;
module.exports.mergePermissions = mergePermissions;

// Allow standalone execution: node backend/scripts/seedDefaultPermissions.js [--reset]
if (require.main === module) {
  const loadEnv = require('../config/env');
  loadEnv({ path: require('path').join(__dirname, '../.env') });
  const sequelize = require('../config/sequalize_db');
  const reset = process.argv.includes('--reset');

  (async () => {
    try {
      await sequelize.authenticate();
      console.log(`DB connected.${reset ? ' Resetting roles 1-3 to defaults.' : ''}`);
      await seedDefaultPermissions({ reset });
      console.log('Done.');
      await sequelize.close();
    } catch (err) {
      console.error(err);
      process.exit(1);
    }
  })();
}
