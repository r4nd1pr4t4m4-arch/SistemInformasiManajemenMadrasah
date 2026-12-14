import { NextResponse } from 'next/server';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';

export async function GET() {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const db5 = createKoperasiSupabaseAdminClient();
  const config = await getKoperasiConfig();

  const [
    { count: activeProducts },
    { count: myTrxCount },
    { data: myDoneTrx },
    { count: myWishlistCount },
    { data: notifications },
  ] = await Promise.all([
    db5.from('koperasi_products').select('id', { count: 'exact', head: true }).eq('is_active', true),
    db5
      .from('koperasi_transactions')
      .select('id', { count: 'exact', head: true })
      .eq('member_id', session.memberId),
    db5
      .from('koperasi_transactions')
      .select('grand_total')
      .eq('member_id', session.memberId)
      .eq('status', 'Selesai'),
    db5
      .from('koperasi_wishlists')
      .select('product_id', { count: 'exact', head: true })
      .eq('member_id', session.memberId),
    db5
      .from('koperasi_notifications')
      .select('*')
      .eq('member_id', session.memberId)
      .order('created_at', { ascending: false })
      .limit(10),
  ]);

  const myTotalSpend = (myDoneTrx || []).reduce((acc, r) => acc + Number(r.grand_total || 0), 0);

  let adminStats: Record<string, unknown> | null = null;
  if (session.isStaff) {
    const [
      { count: totalMembers },
      { count: activeMembers },
      { count: pendingMembers },
      { count: totalTrx },
      { data: selesaiTrx },
      { count: criticalStockCount },
      { count: pendingInstallments },
      { count: pendingPayTrx },
      { count: pendingPayInst },
      { data: recentMembers },
    ] = await Promise.all([
      db5.from('koperasi_members').select('id', { count: 'exact', head: true }).is('deleted_at', null),
      db5
        .from('koperasi_members')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Aktif')
        .is('deleted_at', null),
      db5
        .from('koperasi_members')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Pending')
        .is('deleted_at', null),
      db5.from('koperasi_transactions').select('id', { count: 'exact', head: true }),
      db5.from('koperasi_transactions').select('grand_total').eq('status', 'Selesai'),
      db5
        .from('koperasi_products')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true)
        .lt('stock', config.stok_kritis_threshold),
      db5
        .from('koperasi_installments')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Pending'),
      db5
        .from('koperasi_transactions')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Menunggu Konfirmasi'),
      db5
        .from('koperasi_installment_schedules')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Menunggu Verifikasi'),
      db5
        .from('koperasi_members')
        .select('id, member_code, full_name, email, member_category, status, created_at')
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(5),
    ]);

    const totalOmzet = (selesaiTrx || []).reduce((acc, r) => acc + Number(r.grand_total || 0), 0);

    adminStats = {
      totalMembers: totalMembers || 0,
      activeMembers: activeMembers || 0,
      pendingMembers: pendingMembers || 0,
      activeProducts: activeProducts || 0,
      totalTransactions: totalTrx || 0,
      completedTransactions: (selesaiTrx || []).length,
      totalOmzet,
      criticalStockCount: criticalStockCount || 0,
      pendingInstallments: pendingInstallments || 0,
      pendingPaymentVerifications: (pendingPayTrx || 0) + (pendingPayInst || 0),
      recentMembers: recentMembers || [],
    };
  }

  return NextResponse.json({
    memberStats: {
      activeProducts: activeProducts || 0,
      myTransactions: myTrxCount || 0,
      myTotalSpend,
      myPoints: session.poinBalance,
      myWishlist: myWishlistCount || 0,
      mySimpananSukarela: session.simpananSukarela,
    },
    adminStats,
    notifications: notifications || [],
    unreadNotifications: (notifications || []).filter((n) => !n.is_read).length,
  });
}
