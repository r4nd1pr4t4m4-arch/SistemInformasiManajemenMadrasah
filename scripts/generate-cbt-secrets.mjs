import crypto from 'node:crypto';

const sessionSecret = crypto.randomBytes(32).toString('hex');
const encryptionKey = crypto.randomBytes(32).toString('hex');
const cronSecret = crypto.randomBytes(32).toString('hex');

console.log('# Salin nilai berikut ke .env.local (dan environment production)');
console.log('# JANGAN ubah CBT_CREDENTIAL_ENCRYPTION_KEY setelah akun peserta CBT dibuat.');
console.log(`CBT_SESSION_SECRET=${sessionSecret}`);
console.log(`CBT_CREDENTIAL_ENCRYPTION_KEY=${encryptionKey}`);
console.log(`CBT_CRON_SECRET=${cronSecret}`);
