import crypto from 'node:crypto';

const pepper = crypto.randomBytes(32).toString('hex');
const cronSecret = crypto.randomBytes(32).toString('hex');

console.log('# Salin nilai berikut ke .env.local (dan environment production)');
console.log('# JANGAN ubah SURVEY_ANONYMITY_PEPPER setelah survei mulai berjalan.');
console.log(`SURVEY_ANONYMITY_PEPPER=${pepper}`);
console.log(`SURVEY_CRON_SECRET=${cronSecret}`);
