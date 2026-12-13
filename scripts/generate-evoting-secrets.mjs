import crypto from 'node:crypto';

const sessionSecret = crypto.randomBytes(32).toString('hex');
const encryptionKey = crypto.randomBytes(32).toString('hex');
const cronSecret = crypto.randomBytes(32).toString('hex');

console.log('# Salin nilai berikut ke .env.local (dan environment production)');
console.log('# JANGAN ubah EVOTING_CREDENTIAL_ENCRYPTION_KEY setelah data pemilih eVoting dibuat.');
console.log(`EVOTING_SESSION_SECRET=${sessionSecret}`);
console.log(`EVOTING_CREDENTIAL_ENCRYPTION_KEY=${encryptionKey}`);
console.log(`EVOTING_CRON_SECRET=${cronSecret}`);
