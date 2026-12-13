import { NextResponse } from 'next/server';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { hasActiveEvotingAssignment } from '@/lib/evoting/access';

export async function GET() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ user: null }, { status: 401 });
  }
  const hasEvotingAssignment = await hasActiveEvotingAssignment(session.userId);
  return NextResponse.json({ user: { ...session, hasEvotingAssignment } });
}
