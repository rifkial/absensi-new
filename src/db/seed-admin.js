'use strict';

/**
 * Seeder khusus akun admin (tanpa data demo).
 *
 * Pakai:
 *   npm run seed:admin
 *
 * Opsional (disarankan untuk production):
 *   SEED_ADMIN_USERNAME=admin \
 *   SEED_ADMIN_PASSWORD='PasswordKuatProduksi!' \
 *   SEED_ADMIN_FULL_NAME='Administrator' \
 *   npm run seed:admin
 */

process.argv.push('--admin-only');
require('./seed').seed()
  .then(async () => {
    const db = require('./pool');
    await db.closePool();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('[seed:admin] GAGAL:', err.message);
    try {
      const db = require('./pool');
      await db.closePool();
    } catch {}
    process.exit(1);
  });
