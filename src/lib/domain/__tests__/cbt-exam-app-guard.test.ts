import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExamAppBlockedPayload,
  CBT_EXAM_APP_DOWNLOAD_PROXY_PATH,
  compareExamAppVersions,
  detectInitialExamAppHeaders,
  evaluateExamAppAccess,
  extractCbtApkObjectKeyFromUrl,
  isSafeExamAppDownloadUrl,
  isValidCbtApkObjectKey,
  isValidExamAppVersion,
  parseExamAppToken,
  resolveEffectiveExamAppRequired,
  resolveExamAppDownloadHref,
  signExamAppGateCookie,
  verifyExamAppGateCookie,
} from '@/lib/cbt/exam-app-guard';
import { filterMonitorRows, type MonitorRow } from '@/lib/cbt/monitoring-helpers';

test('parseExamAppToken extracts UjianGuard version from UA and header', () => {
  assert.deepEqual(
    parseExamAppToken('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 UjianGuard/1.0'),
    { app: 'UjianGuard', version: '1.0' }
  );
  assert.deepEqual(
    parseExamAppToken('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36UjianGuard/1.0'),
    { app: 'UjianGuard', version: '1.0' }
  );
  assert.deepEqual(parseExamAppToken('UjianGuard/1.2.3'), {
    app: 'UjianGuard',
    version: '1.2.3',
  });
  assert.equal(parseExamAppToken('Mozilla/5.0 Chrome/124.0.0.0'), null);
  assert.equal(parseExamAppToken(''), null);
});

test('compareExamAppVersions compares flexible semver numerically', () => {
  assert.equal(compareExamAppVersions('1.0', '1.0.0'), 0);
  assert.equal(compareExamAppVersions('1.2', '1.10'), -1);
  assert.equal(compareExamAppVersions('1.10', '1.2'), 1);
  assert.equal(compareExamAppVersions('2.0', '1.9.9'), 1);
  assert.equal(compareExamAppVersions('1.0.1', '1.0'), 1);
});

test('isValidExamAppVersion validates semver input', () => {
  assert.equal(isValidExamAppVersion('1.0'), true);
  assert.equal(isValidExamAppVersion('1.2.3'), true);
  assert.equal(isValidExamAppVersion('10.20.30'), true);
  assert.equal(isValidExamAppVersion('1'), false);
  assert.equal(isValidExamAppVersion('v1.0'), false);
  assert.equal(isValidExamAppVersion('1.0-beta'), false);
});

test('isSafeExamAppDownloadUrl allows https and safe relative paths only', () => {
  assert.equal(isSafeExamAppDownloadUrl('https://cdn.example.com/cbt-apk/UjianGuard.apk'), true);
  assert.equal(isSafeExamAppDownloadUrl('https://drive.google.com/file/d/abc/view'), true);
  assert.equal(isSafeExamAppDownloadUrl('/downloads/ujianguard.apk'), true);
  assert.equal(isSafeExamAppDownloadUrl(''), true);
  assert.equal(isSafeExamAppDownloadUrl(null), true);
  assert.equal(isSafeExamAppDownloadUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExamAppDownloadUrl('http://insecure.example.com/app.apk'), false);
  assert.equal(isSafeExamAppDownloadUrl('//evil.example.com/app.apk'), false);
  assert.equal(isSafeExamAppDownloadUrl('/downloads/../secret'), false);
  assert.equal(isSafeExamAppDownloadUrl('/\\evil.example.com/app.apk'), false);
});

test('isValidCbtApkObjectKey validates strict R2 cbt-apk object keys', () => {
  assert.equal(isValidCbtApkObjectKey('cbt-apk/1765987200000-UjianGuard_1.0.apk'), true);
  assert.equal(isValidCbtApkObjectKey('cbt-apk/../secret.apk'), false);
  assert.equal(isValidCbtApkObjectKey('other-folder/app.apk'), false);
  assert.equal(isValidCbtApkObjectKey('cbt-apk/app.exe'), false);
});

test('resolveExamAppDownloadHref rewrites R2 URLs to same-origin proxy path', () => {
  assert.equal(
    extractCbtApkObjectKeyFromUrl('https://pub-12345.r2.dev/cbt-apk/1765987200000-UjianGuard.apk'),
    'cbt-apk/1765987200000-UjianGuard.apk'
  );
  assert.equal(
    resolveExamAppDownloadHref(
      'https://pub-12345.r2.dev/cbt-apk/1765987200000-UjianGuard.apk',
      null
    ),
    CBT_EXAM_APP_DOWNLOAD_PROXY_PATH
  );
  assert.equal(
    resolveExamAppDownloadHref(
      'https://cdn.example.com/cbt-apk/1765987200000-UjianGuard.apk',
      'cbt-apk/1765987200000-UjianGuard.apk'
    ),
    CBT_EXAM_APP_DOWNLOAD_PROXY_PATH
  );
  assert.equal(
    resolveExamAppDownloadHref('https://drive.google.com/file/d/abc123/view', null),
    'https://drive.google.com/file/d/abc123/view'
  );
});

test('resolveEffectiveExamAppRequired honors Global + Override per exam', () => {
  assert.equal(resolveEffectiveExamAppRequired(false, 'INHERIT'), false);
  assert.equal(resolveEffectiveExamAppRequired(true, 'INHERIT'), true);
  assert.equal(resolveEffectiveExamAppRequired(false, 'REQUIRED'), true);
  assert.equal(resolveEffectiveExamAppRequired(true, 'OPTIONAL'), false);
});

test('detectInitialExamAppHeaders requires both User-Agent and X-Exam-App to match', () => {
  const validHeaders = new Headers({
    'user-agent': 'Mozilla/5.0 UjianGuard/1.2',
    'x-exam-app': 'UjianGuard/1.2',
  });
  assert.deepEqual(detectInitialExamAppHeaders(validHeaders), {
    app: 'UjianGuard',
    version: '1.2',
  });

  const missingCustomHeader = new Headers({
    'user-agent': 'Mozilla/5.0 UjianGuard/1.2',
  });
  assert.equal(detectInitialExamAppHeaders(missingCustomHeader), null);

  const mismatchedVersion = new Headers({
    'user-agent': 'Mozilla/5.0 UjianGuard/1.2',
    'x-exam-app': 'UjianGuard/1.0',
  });
  assert.equal(detectInitialExamAppHeaders(mismatchedVersion), null);
});

test('evaluateExamAppAccess enforces required, outdated, cookie gate, and optional override', async () => {
  const config = {
    requireExamApp: true,
    minVersion: '1.2',
    downloadUrl: 'https://cdn.example.com/cbt-apk/UjianGuard-1.2.apk',
    mirrorUrl: 'https://drive.google.com/file/d/mirror',
  };

  // 1. Plain browser blocked
  const browserEval = await evaluateExamAppAccess({
    headers: new Headers({ 'user-agent': 'Mozilla/5.0 Chrome/125.0' }),
    config,
    examPolicy: 'INHERIT',
  });
  assert.equal(browserEval.allowed, false);
  assert.equal(browserEval.reason, 'EXAM_APP_REQUIRED');
  assert.equal(browserEval.clientAppName, 'Browser');
  assert.equal(buildExamAppBlockedPayload(browserEval).code, 'EXAM_APP_REQUIRED');

  // 2. Conflicting X-Exam-App header with UjianGuard UA is rejected
  const conflictingHeaderEval = await evaluateExamAppAccess({
    headers: new Headers({
      'user-agent': 'Mozilla/5.0 UjianGuard/1.2',
      'x-exam-app': 'UjianGuard/1.0',
    }),
    config,
    examPolicy: 'INHERIT',
  });
  assert.equal(conflictingHeaderEval.allowed, false);
  assert.equal(conflictingHeaderEval.reason, 'EXAM_APP_REQUIRED');

  // 2b. UjianGuard UA fallback without X-Exam-App (e.g. WebView SPA/SW transition) passes version check
  const uaFallbackEval = await evaluateExamAppAccess({
    headers: new Headers({ 'user-agent': 'Mozilla/5.0 UjianGuard/1.2' }),
    config,
    examPolicy: 'INHERIT',
  });
  assert.equal(uaFallbackEval.allowed, true);
  assert.equal(uaFallbackEval.clientAppName, 'UjianGuard');
  assert.equal(uaFallbackEval.clientAppVersion, '1.2');

  // 3. Valid signed cookie gate + matching UA passes (SPA fetch flow)
  const gateCookie = await signExamAppGateCookie('1.2');
  assert.ok(gateCookie);
  const verifiedPayload = await verifyExamAppGateCookie(gateCookie);
  assert.equal(verifiedPayload?.ver, '1.2');

  const spaEval = await evaluateExamAppAccess({
    headers: new Headers({ 'user-agent': 'Mozilla/5.0 UjianGuard/1.2' }),
    gateCookieValue: gateCookie,
    config,
    examPolicy: 'INHERIT',
  });
  assert.equal(spaEval.allowed, true);
  assert.equal(spaEval.clientAppName, 'UjianGuard');
  assert.equal(spaEval.clientAppVersion, '1.2');

  // 4. Outdated version returns EXAM_APP_OUTDATED
  const outdatedEval = await evaluateExamAppAccess({
    headers: new Headers({
      'user-agent': 'Mozilla/5.0 UjianGuard/1.0',
      'x-exam-app': 'UjianGuard/1.0',
    }),
    config,
    examPolicy: 'INHERIT',
  });
  assert.equal(outdatedEval.allowed, false);
  assert.equal(outdatedEval.reason, 'EXAM_APP_OUTDATED');
  assert.equal(outdatedEval.isOutdated, true);
  assert.equal(buildExamAppBlockedPayload(outdatedEval).code, 'EXAM_APP_OUTDATED');

  // 5. OPTIONAL override allows browser even when global is ON
  const optionalEval = await evaluateExamAppAccess({
    headers: new Headers({ 'user-agent': 'Mozilla/5.0 Chrome/125.0' }),
    config,
    examPolicy: 'OPTIONAL',
  });
  assert.equal(optionalEval.allowed, true);
  assert.equal(optionalEval.required, false);
  assert.equal(optionalEval.clientAppName, 'Browser');
});

test('filterMonitorRows filters by UjianGuard and Browser device app', () => {
  const rows: MonitorRow[] = [
    {
      student_id: '1',
      full_name: 'Ahmad',
      nis: '1001',
      classroom_name: 'X-A',
      username: 'ahmad',
      is_logged_in: true,
      monitor_status: 'MENGERJAKAN',
      attempt_id: 'a1',
      answered_count: 5,
      total_questions: 20,
      violation_count: 0,
      final_score: null,
      client_app_name: 'UjianGuard',
      client_app_version: '1.0',
      logs: [],
    },
    {
      student_id: '2',
      full_name: 'Budi',
      nis: '1002',
      classroom_name: 'X-A',
      username: 'budi',
      is_logged_in: true,
      monitor_status: 'MENGERJAKAN',
      attempt_id: 'a2',
      answered_count: 3,
      total_questions: 20,
      violation_count: 0,
      final_score: null,
      client_app_name: 'Browser',
      client_app_version: null,
      logs: [],
    },
  ];

  assert.equal(filterMonitorRows(rows, 'ALL', '', 'ALL').length, 2);
  assert.equal(filterMonitorRows(rows, 'ALL', '', 'UJIANGUARD').length, 1);
  assert.equal(filterMonitorRows(rows, 'ALL', '', 'UJIANGUARD')[0]?.student_id, '1');
  assert.equal(filterMonitorRows(rows, 'ALL', '', 'BROWSER').length, 1);
  assert.equal(filterMonitorRows(rows, 'ALL', '', 'BROWSER')[0]?.student_id, '2');
});
