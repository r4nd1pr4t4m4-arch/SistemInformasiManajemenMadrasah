import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkBukuTamuServiceWindow,
  computeGraduationPredicate,
  generateGraduationVerificationCode,
  generateVisitCode,
  resolveKelulusanPublicPhase,
  validateVisitMembers,
} from '../wib';
import { computeLayananAccessFlags, type MinimalLayananSession } from '../rbac-pure';
import { DEFAULT_SERVICE_HOURS } from '../types';

function makeSession(overrides: Partial<MinimalLayananSession> = {}): MinimalLayananSession {
  return {
    userId: 'u-1',
    fullName: 'Test User',
    roles: ['GURU'],
    homeroomClassIds: [],
    isHomeroomTeacher: false,
    isPicketToday: false,
    ...overrides,
  };
}

describe('Buku Tamu — Service Window (WIB)', () => {
  it('opens within weekday service hours WIB', () => {
    // Thursday 2026-12-17 09:30 WIB = 2026-12-17T02:30:00Z
    const res = checkBukuTamuServiceWindow({
      serviceHours: DEFAULT_SERVICE_HOURS,
      closedDates: [],
      now: new Date('2026-12-17T02:30:00Z'),
    });
    assert.equal(res.isOpen, true);
    assert.equal(res.todayDateWib, '2026-12-17');
  });

  it('closes outside service hours WIB', () => {
    // Thursday 2026-12-17 16:30 WIB = 2026-12-17T09:30:00Z
    const res = checkBukuTamuServiceWindow({
      serviceHours: DEFAULT_SERVICE_HOURS,
      closedDates: [],
      now: new Date('2026-12-17T09:30:00Z'),
    });
    assert.equal(res.isOpen, false);
    assert.ok(res.reason?.includes('WIB'));
  });

  it('closes on configured closed date range', () => {
    const res = checkBukuTamuServiceWindow({
      serviceHours: DEFAULT_SERVICE_HOURS,
      closedDates: [
        {
          id: 'c1',
          start_date: '2026-12-16',
          end_date: '2026-12-18',
          reason: 'Libur Semester Ganjil',
          is_active: true,
          created_by: null,
          created_at: '2026-12-01T00:00:00Z',
        },
      ],
      now: new Date('2026-12-17T02:30:00Z'),
    });
    assert.equal(res.isOpen, false);
    assert.equal(res.reason, 'Libur Semester Ganjil');
  });
});

describe('Buku Tamu — Members & Visit Code', () => {
  it('enforces rombongan min 2 and max 25 total guests', () => {
    const tooFew = validateVisitMembers({
      visitType: 'ROMBONGAN',
      leaderInstitution: 'Kemenag',
      members: [],
    });
    assert.equal(tooFew.ok, false);

    const tooMany = validateVisitMembers({
      visitType: 'ROMBONGAN',
      leaderInstitution: 'Kemenag',
      members: Array.from({ length: 25 }, (_, i) => ({
        full_name: `Anggota ${i + 1}`,
        same_institution_as_leader: true,
      })),
    });
    assert.equal(tooMany.ok, false);

    const valid = validateVisitMembers({
      visitType: 'ROMBONGAN',
      leaderInstitution: 'Kemenag',
      members: [
        { full_name: 'Budi', same_institution_as_leader: true },
        { full_name: 'Siti', same_institution_as_leader: false, institution_name: 'Dinas Pendidikan' },
      ],
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.totalGuests, 3);
      assert.equal(valid.normalizedMembers[0].institution_name, 'Kemenag');
      assert.equal(valid.normalizedMembers[1].institution_name, 'Dinas Pendidikan');
    }
  });

  it('requires custom institution when different from leader', () => {
    const res = validateVisitMembers({
      visitType: 'ROMBONGAN',
      leaderInstitution: 'Kemenag',
      members: [{ full_name: 'Andi', same_institution_as_leader: false, institution_name: '' }],
    });
    assert.equal(res.ok, false);
  });

  it('generates non-sequential visit code & graduation verification code', () => {
    const bt = generateVisitCode(new Date('2026-12-17T02:00:00Z'));
    assert.match(bt, /^BT-261217-[A-Z0-9]{4}$/);

    const kls = generateGraduationVerificationCode('2026/2027');
    assert.match(kls, /^KLS-2026-[A-Z0-9]{8}$/);
  });
});

describe('Pengumuman Kelulusan — Predicate & Phase', () => {
  it('computes predicate from custom rules', () => {
    const rules = [
      { label: 'Istimewa', min: 95, max: 100 },
      { label: 'Baik Sekali', min: 85, max: 94.99 },
    ];
    assert.equal(computeGraduationPredicate(96, rules), 'Istimewa');
    assert.equal(computeGraduationPredicate(88.5, rules), 'Baik Sekali');
    assert.equal(computeGraduationPredicate(null, rules), null);
  });

  it('resolves public phase accurately server-side', () => {
    const base = {
      is_active: true,
      is_archived: false,
      open_at: '2026-05-05T10:00:00+07:00',
      close_at: '2026-05-12T23:59:00+07:00',
    };
    assert.equal(
      resolveKelulusanPublicPhase({ period: base, now: new Date('2026-05-05T09:00:00+07:00') }),
      'COUNTDOWN'
    );
    assert.equal(
      resolveKelulusanPublicPhase({ period: base, now: new Date('2026-05-05T10:05:00+07:00') }),
      'OPEN'
    );
    assert.equal(
      resolveKelulusanPublicPhase({ period: base, now: new Date('2026-05-13T00:01:00+07:00') }),
      'CLOSED'
    );
    assert.equal(
      resolveKelulusanPublicPhase({ period: { ...base, is_archived: true } }),
      'NO_PERIOD'
    );
  });
});

describe('Layanan Publik — RBAC Matrix', () => {
  it('grants exact role boundaries', () => {
    const picket = computeLayananAccessFlags(makeSession({ isPicketToday: true }));
    assert.equal(picket.canOperateBukuTamuToday, true);
    assert.equal(picket.canViewAllBukuTamu, false);
    assert.equal(picket.canDeleteBukuTamuPermanent, false);

    const kepmad = computeLayananAccessFlags(makeSession({ roles: ['KEPALA_LEMBAGA'] }));
    assert.equal(kepmad.canViewAllBukuTamu, true);
    assert.equal(kepmad.canOperateAllBukuTamu, false);
    assert.equal(kepmad.canViewAllKelulusan, true);
    assert.equal(kepmad.canManageKelulusan, false);

    const tu = computeLayananAccessFlags(makeSession({ roles: ['STAF_TU'] }));
    assert.equal(tu.canManageBukuTamuSettings, true);
    assert.equal(tu.canTogglePublicFeedback, false);
    assert.equal(tu.canDeleteBukuTamuPermanent, false);
    assert.equal(tu.canManageKelulusan, true);
    assert.equal(tu.canDeleteKelulusanPermanent, false);

    const admin = computeLayananAccessFlags(makeSession({ roles: ['SUPERADMIN'] }));
    assert.equal(admin.canDeleteBukuTamuPermanent, true);
    assert.equal(admin.canTogglePublicFeedback, true);
    assert.equal(admin.canDeleteKelulusanPermanent, true);

    const wali = computeLayananAccessFlags(
      makeSession({ roles: ['WALI_KELAS'], isHomeroomTeacher: true, homeroomClassIds: ['cls-9a'] })
    );
    assert.equal(wali.canViewClassKelulusan, true);
    assert.equal(wali.canViewAllKelulusan, false);
    assert.equal(wali.canManageKelulusan, false);
  });
});
