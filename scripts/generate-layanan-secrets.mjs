import crypto from 'node:crypto';

const cronSecret = crypto.randomBytes(32).toString('hex');

console.log('# Tambahkan ke .env.local untuk DB-6 Layanan Publik (Buku Tamu & Pengumuman Kelulusan)');
console.log('LAYANAN_SUPABASE_URL=https://your-layanan-project-id.supabase.co');
console.log('LAYANAN_SUPABASE_SERVICE_ROLE_KEY=your-layanan-supabase-service-role-key');
console.log(`LAYANAN_CRON_SECRET=${cronSecret}`);
