import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';

export async function sendKoperasiWaMessage(params: {
  provider: 'fonnte' | 'wablas';
  apiToken: string;
  phone: string;
  message: string;
}): Promise<{ ok: boolean; statusText: string }> {
  const cleanPhone = params.phone.replace(/\D/g, '').replace(/^0/, '62');
  if (!cleanPhone || !params.apiToken) {
    return { ok: false, statusText: 'Nomor tujuan atau API Token WA kosong.' };
  }

  let ok = false;
  let respText = '';

  try {
    if (params.provider === 'wablas') {
      const res = await fetch('https://pati.wablas.com/api/send-message', {
        method: 'POST',
        headers: {
          Authorization: params.apiToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ phone: cleanPhone, message: params.message }),
      });
      respText = await res.text();
      ok = res.ok;
    } else {
      const form = new URLSearchParams();
      form.set('target', cleanPhone);
      form.set('message', params.message);
      const res = await fetch('https://api.fonnte.com/send', {
        method: 'POST',
        headers: { Authorization: params.apiToken },
        body: form,
      });
      respText = await res.text();
      ok = res.ok;
    }
  } catch (err) {
    respText = String(err);
    ok = false;
  }

  try {
    const db5 = createKoperasiSupabaseAdminClient();
    await db5.from('koperasi_wa_logs').insert({
      phone: cleanPhone,
      message_preview: params.message.slice(0, 200),
      provider: params.provider,
      status: ok ? 'SENT' : 'FAILED',
      response_body: respText.slice(0, 500),
    });
  } catch {
    // ignore log failure
  }

  return { ok, statusText: ok ? 'Terkirim' : respText.slice(0, 160) };
}
