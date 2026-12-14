import crypto from 'node:crypto';

const sessionSecret = crypto.randomBytes(32).toString('hex');
const cronSecret = crypto.randomBytes(32).toString('hex');

console.log('# Salin nilai berikut ke .env.local (dan environment production)');
console.log('# Secret ini khusus untuk Modul Koperasi Madrasah/Sekolah (DB-5).');
console.log(`KOPERASI_SESSION_SECRET=${sessionSecret}`);
console.log(`KOPERASI_CRON_SECRET=${cronSecret}`);
