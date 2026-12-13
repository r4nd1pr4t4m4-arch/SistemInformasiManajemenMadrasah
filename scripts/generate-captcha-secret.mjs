import crypto from 'node:crypto';

const signingSecret = crypto.randomBytes(32).toString('hex');

console.log('# Salin nilai berikut ke .env.local (dan environment production)');
console.log('# Digunakan khusus untuk menandatangani token HMAC Smart CAPTCHA (terpisah dari SUPABASE_SERVICE_ROLE_KEY).');
console.log(`CAPTCHA_SIGNING_SECRET=${signingSecret}`);
