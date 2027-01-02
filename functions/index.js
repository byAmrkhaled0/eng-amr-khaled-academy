'use strict';
const {motivationRankingPage}=require('./lib/motivation-ranking-page');
const {nextMotivationTotal}=require('./lib/v72-ledger-boundary');
const {readLockedRankings,publishLockedRankings}=require('./lib/frozen-ranking');

const crypto = require('crypto');
const {gradeFillAnswer}=require('./lib/fill-answer');
const zlib = require('zlib');
const admin = require('firebase-admin');
const {encodeOrderValue,restoreOrderValue}=require('./lib/admin-page-cursor');
const {Timestamp:CursorTimestamp}=require('firebase-admin/firestore');
const { version: PLATFORM_VERSION } = require('./package.json');
const { money, paymentStatus, paymentTotals, paymentPeriodStatus, resolveExpectedAmount, reviewPaymentState, resolvePaymentState, resolvePricedPaymentState, aggregatePaymentState, combinePaymentStates, canCollectPayment } = require('./payment-domain');
const { parseCoursePrice, coursePriceSnapshot, resolveCoursePrice, hasLockedPayment } = require('./lib/course-pricing');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated, onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onTaskDispatched } = require('firebase-functions/v2/tasks');
const { setGlobalOptions } = require('firebase-functions/v2/options');
const { scheduledTimeMillis, assignmentIsReleased, assignmentDueDatePassed } = require('./lib/assignment-schedule');
const {
  ACADEMIC_GRADES,
  canonicalAcademicLabel,
  isSupportedAcademicGrade,
  sameAcademicValue,
  scheduleMatchesStudent,
  learningTargetMatchesStudent,
  academicAudienceKeysForStudent,
  academicAudienceKeysForItem
} = require('./lib/academic-targeting');
const { studentCanOpenPortal, studentIsApproved, studentIsEnrolled } = require('./lib/student-access');
const { reusableLearningContentIsVisible, reusableContentAccessAllowed, learningContentAccessAllowed } = require('./lib/content-visibility');
const {
  homeworkLockId,
  submissionIdForAttempt,
  decideHomeworkAttempt,
  publicHomeworkProjection,
  objectiveIndex
} = require('./lib/homework-domain');
const {
  normalizeUnifiedResults,
  homeworkMetrics,
  configurableOverallAverage
} = require('./lib/portal-results');
const { attendanceDateInWindow, configuredScheduleDays, cairoWeekdayForDate, attendanceDayDecision } = require('./lib/attendance-domain');
const { calculateMonthlyReport, attachTrend, membershipAt, rowMatchesMonth, actualSessionsForStudent, homeworkRowsForPeriod } = require('./lib/monthly-report');
const {
  studentNameKey,
  recordNameKey,
  phoneMatchesStudent,
  studentRecordIsRejected
} = require('./lib/student-identity');

admin.initializeApp();
setGlobalOptions({ region: 'europe-west1', maxInstances: 10, memory: '256MiB' });

const db = admin.firestore();
const { FieldValue, Timestamp, FieldPath } = require('firebase-admin/firestore');
const PAYMENT_MONTH_NAMES = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
// Callable endpoints must accept the browser's unauthenticated CORS preflight.
// Sensitive operations still enforce staff authentication inside each handler.
const CALLABLE_OPTIONS = { region: 'europe-west1', timeoutSeconds: 30, invoker: 'public' };
// Exam entry points have a separate capacity ceiling. No idle instances
// are reserved; cold-start latency still requires production measurement.
const EXAM_ENTRY_OPTIONS = {
  ...CALLABLE_OPTIONS,
  maxInstances: 20,
  concurrency: 80,
  memory: '512MiB'
};
const API_SCHEMA_VERSION = 'portal-v64.0.0';

function apiMetadata() {
  return { frontendVersion: PLATFORM_VERSION, backendVersion: PLATFORM_VERSION, apiSchemaVersion: API_SCHEMA_VERSION };
}

function cleanDocId(value) {
  return String(value || '').trim().replace(/[\\/#?\[\]]/g, '-');
}

function normalizeCode(value) {
  return normalizeDigits(value).trim().toUpperCase().replace(/\s+/g, '');
}

function validLegacyOrStrongCode(value) {
  return /^[A-Z0-9_-]{6,40}$/.test(normalizeCode(value));
}

function text(value, max = 200) {
  return String(value || '').trim().slice(0, max);
}

function normalizeDigits(value) {
  return String(value || '')
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776));
}

function digits(value) {
  return normalizeDigits(value).replace(/\D/g, '');
}

function validPhone(value) {
  const phone = digits(value);
  return phone.length >= 10 && phone.length <= 15 && !/^(\d)\1+$/.test(phone);
}

function safePublicUrl(value) {
  const url = text(value, 2000);
  return /^https:\/\//i.test(url) ? url : '';
}

function safeGoogleDriveUrl(value) {
  try {
    const url = new URL(text(value, 2000));
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && ['drive.google.com', 'docs.google.com'].includes(host) ? url.href : '';
  } catch (_) {
    return '';
  }
}

function hash(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function randomCode(prefix, bytes = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const raw = crypto.randomBytes(bytes);
  let body = '';
  for (let i = 0; i < raw.length; i += 1) body += alphabet[raw[i] % alphabet.length];
  return `${prefix}-${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

function randomNumericCode(length = 8) {
  // Keep the first digit non-zero so spreadsheet/phone copy does not trim it.
  const first = String(crypto.randomInt(1, 10));
  let rest = '';
  while (rest.length < length - 1) rest += String(crypto.randomInt(0, 10));
  return first + rest;
}

function randomAttendanceCode() {
  return `ATT-${crypto.randomBytes(9).toString('base64url').toUpperCase()}`;
}

async function createPortalSession(studentCode, mode, request) {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hash(token);
  const now = Date.now();
  const expiresAt = now + 30 * 60 * 1000;
  await db.collection('_portal_sessions').doc(tokenHash).create({
    studentCode,
    mode: mode === 'parent' ? 'parent' : 'student',
    ipHash: hash(requestIp(request)).slice(0, 32),
    userAgentHash: hash(text(request.rawRequest?.headers?.['user-agent'], 500)).slice(0, 32),
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromMillis(expiresAt)
  });
  return { token, expiresAt };
}

async function requirePortalSession(request, expectedStudentCode, allowedModes = ['student']) {
  const token = request.data?.portalSessionToken;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpsError('unauthenticated', 'انتهت جلسة البوابة. افتح حساب الطالب من جديد.');
  const ref = db.collection('_portal_sessions').doc(hash(token));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('unauthenticated', 'جلسة البوابة غير صالحة.');
  const session = snap.data() || {};
  const expiresAt = typeof session.expiresAt?.toMillis === 'function' ? session.expiresAt.toMillis() : 0;
  const issuedAt = typeof session.createdAt?.toMillis === 'function' ? session.createdAt.toMillis() : undefined;
  const now = Date.now();
  if (!Number.isFinite(expiresAt) || expiresAt <= now
      || (Number.isFinite(issuedAt) ? issuedAt > now || expiresAt > issuedAt + 30 * 60 * 1000 : expiresAt > now + 30 * 60 * 1000)) {
    await ref.delete().catch(() => {});
    throw new HttpsError('unauthenticated', 'انتهت جلسة البوابة. افتح الحساب من جديد.');
  }
  if (normalizeCode(session.studentCode) !== normalizeCode(expectedStudentCode) || !allowedModes.includes(session.mode)) {
    throw new HttpsError('permission-denied', 'الجلسة لا تخص هذا الحساب.');
  }
  // A bearer session does not freeze account approval. Read the current
  // canonical account even for exam progress/submission and upload registration.
  let account = await db.collection('students').doc(cleanDocId(session.studentCode)).get();
  if (!account.exists) {
    // Some imported canonical rows use an old document ID. Resolve their
    // current state with the same bounded legacy identity fields as login.
    for (const field of ['studentCode', 'code', 'id']) {
      const matches = await db.collection('students').where(field, '==', normalizeCode(session.studentCode)).limit(1).get();
      if (!matches.empty) { account = matches.docs[0]; break; }
    }
  }
  if (!account.exists) {
    // Retain old projection-only student accounts; never prefer a projection
    // over a present canonical row (which may have been revoked).
    account = await db.collection('student_portal').doc(cleanDocId(session.studentCode)).get();
  }
  if (!account.exists || !studentIsApproved(account.data())) throw new HttpsError('permission-denied', 'حساب الطالب غير متاح لهذه الخدمة.');
  return {...session,student:account.data()};
}

function publicStudentName(value) {
  // The teacher requested the leaderboard to use the exact full student name
  // saved on the platform instead of shortening the family name to an initial.
  return text(value, 80).replace(/\s+/g, ' ').trim();
}

function studentNameRegistryRef(nameKey) {
  return db.collection('_student_names').doc(hash(nameKey).slice(0, 48));
}

function existingStudentCode(record = {}, fallbackId = '') {
  return normalizeCode(record.studentCode || record.code || record.bookingCode || record.id || fallbackId);
}

function existingBookingResponse(record = {}, fallbackId = '') {
  const studentCode = existingStudentCode(record, fallbackId);
  return {
    code: studentCode,
    bookingCode: normalizeCode(record.bookingCode || record.code || studentCode),
    studentCode,
    parentCode: studentCode,
    status: text(record.approvalStatus || record.status || (record.active === false ? 'قيد التسجيل' : 'تم القبول والتسجيل كطالب'), 100),
    alreadyExists: true
  };
}

async function registeredStudentForName(name, nameKey, studentPhone = '', parentPhone = '') {
  const registryRef = studentNameRegistryRef(nameKey);
  const registrySnap = await registryRef.get().catch(() => null);
  if (registrySnap?.exists) {
    const registeredCode = existingStudentCode(registrySnap.data());
    const registeredSnap = registeredCode
      ? await db.collection('students').doc(cleanDocId(registeredCode)).get().catch(() => null)
      : null;
    if (registeredSnap?.exists) {
      const record = { id: registeredSnap.id, ...registeredSnap.data(), _documentId: registeredSnap.id };
      if (recordNameKey(record) === nameKey && !studentRecordIsRejected(record)) {
        return { record, registryRef };
      }
    }
    // An edited/deleted/rejected student must not keep an old name reserved.
    await registryRef.delete().catch(() => {});
  }

  // Older records predate the normalized name registry. Exact indexed queries
  // migrate them lazily without scanning the whole students collection.
  const normalizedStudentPhone = digits(studentPhone);
  const normalizedParentPhone = digits(parentPhone);
  const phoneQueries = [...new Set([normalizedStudentPhone, normalizedParentPhone].filter(Boolean))]
    .flatMap(phone => [
      db.collection('students').where('studentPhone', '==', phone).limit(3).get().catch(() => null),
      db.collection('students').where('parentPhone', '==', phone).limit(3).get().catch(() => null)
    ]);
  const [keySnap, studentNameSnap, nameSnap, ...phoneSnaps] = await Promise.all([
    db.collection('students').where('nameKey', '==', nameKey).limit(3).get().catch(() => null),
    db.collection('students').where('studentName', '==', name).limit(3).get().catch(() => null),
    db.collection('students').where('name', '==', name).limit(3).get().catch(() => null),
    ...phoneQueries
  ]);
  const candidates = new Map();
  for (const snap of [keySnap, studentNameSnap, nameSnap, ...phoneSnaps]) {
    if (snap) snap.docs.forEach(doc => candidates.set(doc.id, { id: doc.id, ...doc.data(), _documentId: doc.id }));
  }
  const record = [...candidates.values()].find(item =>
    recordNameKey(item) === nameKey && !studentRecordIsRejected(item) && existingStudentCode(item)
  );
  return record ? { record, registryRef } : { record: null, registryRef };
}

async function returnExistingStudent(record, registryRef, requestRef, requestId, name, nameKey, studentPhone, parentPhone) {
  if (!phoneMatchesStudent(record, studentPhone, parentPhone)) {
    throw new HttpsError(
      'already-exists',
      'الطالب موجود بالفعل. اكتب رقم الطالب أو ولي الأمر المسجل لاسترجاع الكود، أو تواصل مع الإدارة.'
    );
  }
  const response = existingBookingResponse(record);
  if (!validLegacyOrStrongCode(response.studentCode)) {
    throw new HttpsError('failed-precondition', 'الطالب موجود بالفعل، لكن يلزم التواصل مع الإدارة لاسترجاع الكود.');
  }
  const batch = db.batch();
  batch.set(registryRef, {
    name,
    nameKey,
    studentCode: response.studentCode,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  const studentRef = db.collection('students').doc(cleanDocId(record._documentId || response.studentCode));
  const oldParentCode = normalizeCode(record.parentCode);
  const unified = { ...record, studentCode: response.studentCode, code: response.studentCode, parentCode: response.studentCode, nameKey };
  const portal = portalResponse(unified, []);
  batch.set(studentRef, { studentCode: response.studentCode, code: response.studentCode, parentCode: response.studentCode, nameKey, accessCodeVersion: 2, accessUnifiedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  batch.set(db.collection('student_portal').doc(cleanDocId(response.studentCode)), { ...portal, studentCode: response.studentCode, parentCode: response.studentCode, active: record.active !== false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  batch.set(db.collection('parent_portal').doc(cleanDocId(response.studentCode)), { ...portal, studentCode: response.studentCode, parentCode: response.studentCode, active: record.active !== false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  if (oldParentCode && oldParentCode !== response.studentCode) batch.delete(db.collection('parent_portal').doc(cleanDocId(oldParentCode)));
  if (requestRef) {
    batch.set(requestRef, {
      requestId,
      response,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000)
    }, { merge: true });
  }
  await batch.commit();
  return response;
}

async function uniqueNumericCode(collection, length = 8) {
  for (let i = 0; i < 12; i += 1) {
    const code = randomNumericCode(length);
    const snap = await db.collection(collection).doc(code).get();
    if (!snap.exists) return code;
  }
  throw new HttpsError('resource-exhausted', 'تعذر إنشاء كود رقمي فريد، حاول مرة أخرى.');
}

async function uniqueUnifiedAccessCode(length = 8) {
  for (let i = 0; i < 12; i += 1) {
    const code = randomNumericCode(length);
    // Every current booking and approved account owns a students/{code}
    // document. One indexed lookup is enough; atomic create() writes below
    // remain the final collision guard under heavy concurrent registration.
    const studentRecord = await db.collection('students').doc(code).get();
    if (!studentRecord.exists) return code;
  }
  throw new HttpsError('resource-exhausted', 'تعذر إنشاء كود موحد فريد، حاول مرة أخرى.');
}

async function uniqueCode(collection, prefix) {
  for (let i = 0; i < 8; i += 1) {
    const code = randomCode(prefix, 8);
    const snap = await db.collection(collection).doc(cleanDocId(code)).get();
    if (!snap.exists) return code;
  }
  throw new HttpsError('resource-exhausted', 'تعذر إنشاء كود فريد، حاول مرة أخرى.');
}

async function rateLimit(action, identity, limit, windowMs) {
  const key = hash(`${action}:${identity}`).slice(0, 40);
  const ref = db.collection('_rate_limits').doc(key);
  const now = Date.now();
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : {};
    const started = Number(data.windowStartedAt || 0);
    const count = Number(data.count || 0);
    if (!started || now - started >= windowMs) {
      tx.set(ref, { action, count: 1, windowStartedAt: now, expiresAt: Timestamp.fromMillis(now + windowMs * 2) });
      return;
    }
    if (count >= limit) throw new HttpsError('resource-exhausted', 'محاولات كثيرة. انتظر قليلًا ثم حاول مرة أخرى.');
    tx.update(ref, { count: count + 1 });
  });
}

const { requestIp } = require('./lib/request-ip');
const canLimitByVisitorNetwork = !process.env.K_SERVICE || /^[1-5]$/.test(process.env.TM_TRUSTED_PROXY_HOPS || '');

async function rateLimitPublic(action, identity, request, identityLimit, ipLimit, windowMs) {
  const normalizedIdentity = text(identity || 'empty', 160);
  const ip = requestIp(request);
  await Promise.all([
    rateLimit(`${action}-identity`, normalizedIdentity, identityLimit, windowMs),
    rateLimit(`${action}-ip`, ip, ipLimit, windowMs)
  ]);
}

// Classroom actions are keyed by a unique student/session (the initial portal
// login uses the student's code; later actions also require a signed portal
// session). Keep a sharded shared-IP ceiling for abuse detection without
// creating one hot Firestore document when an entire class taps at once.
async function rateLimitStudentAction(action, identity, request, identityLimit, sharedIpLimit, windowMs) {
  const normalizedIdentity = text(identity || 'empty', 160);
  const ip = requestIp(request);
  const shardCount = 32;
  const sharedShard = Number.parseInt(hash(normalizedIdentity).slice(0, 2), 16) % shardCount;
  const sharedShardLimit = Math.max(10, Math.ceil(sharedIpLimit / shardCount));
  await Promise.all([
    rateLimit(`${action}-student-v678`, normalizedIdentity, identityLimit, windowMs),
    rateLimit(`${action}-shared-network-v678-${sharedShard}`, ip, sharedShardLimit, windowMs)
  ]);
}

function jsonByteSize(value) {
  try { return Buffer.byteLength(JSON.stringify(value), 'utf8'); }
  catch (_) { return Number.MAX_SAFE_INTEGER; }
}

async function requireStaff(request) {
  if (!request.auth || !request.auth.uid) throw new HttpsError('unauthenticated', 'يجب تسجيل دخول الإدارة.');
  if (request.auth.token?.email_verified !== true || request.auth.token?.admin !== true) {
    throw new HttpsError('permission-denied', 'الحساب غير مصرح له بهذه العملية.');
  }
  const userSnap = await db.collection('users').doc(request.auth.uid).get();
  const profile = userSnap.exists ? userSnap.data() : {};
  if (!userSnap.exists || profile.active === false || profile.role !== 'admin') {
    throw new HttpsError('permission-denied', 'الحساب غير مصرح له بهذه العملية.');
  }
  return { ...profile, uid: request.auth.uid, email: request.auth.token?.email || '' };
}

// Bootstrap is deliberately claim-only. An email address is not an authorization
// boundary: Firebase Console/Admin SDK must set the `admin` custom claim once.
exports.activateOwnerAccount = onCall(CALLABLE_OPTIONS, async request => {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'سجّل الدخول أولًا.');
  const email = String(request.auth.token?.email || '').trim().toLowerCase();
  if (request.auth.token?.email_verified !== true || request.auth.token?.admin !== true) {
    throw new HttpsError('permission-denied', 'تفعيل حساب المالك يتطلب بريدًا موثقًا وصلاحية Admin من Firebase.');
  }
  const profile = {
    uid: request.auth.uid,
    email,
    name: 'Amr Khaled',
    role: 'admin',
    active: true,
    updatedAt: FieldValue.serverTimestamp()
  };
  await db.runTransaction(async tx => {
    const ref=db.collection('users').doc(request.auth.uid),existing=await tx.get(ref);
    if(existing.exists&&(existing.data().role!=='admin'||existing.data().active===false))throw new HttpsError('permission-denied','صلاحية الحساب سُحبت؛ يلزم مراجعة إدارة الصلاحيات.');
    tx.set(ref,profile,{merge:true});
  });
  return { ok: true, role: 'admin', active: true };
});

async function notifyStaffAboutBooking(booking) {
  return notifyStaffAboutActivity({type:'new-booking',code:text(booking.code,40),title:'حجز طالب جديد',body:`${text(booking.name,80)} · ${text(booking.grade,60)} · ${text(booking.group,80)}`,section:'bookings'});
}

async function notifyStaffAboutActivity({type,code,title,body,section}) {
  const snap = await db.collection('staff_push_tokens').where('active', '==', true).limit(500).get();
  const owners = [...new Set(snap.docs.map(doc => text(doc.data().uid, 128)).filter(Boolean))];
  if (!owners.length) return;
  // Push registration is not permanent authorization: recheck distinct owners
  // at delivery, without polling or one read per device token.
  const profiles = await db.getAll(...owners.map(uid => db.collection('users').doc(uid)));
  const allowed = new Set(profiles.filter(doc => doc.exists && doc.data().role === 'admin' && doc.data().active !== false).map(doc => doc.id));
  const tokens = [...new Set(snap.docs.filter(doc => allowed.has(doc.data().uid)).map(doc => text(doc.data().token, 500)).filter(Boolean))];
  if (!tokens.length) return;
  const response = await admin.messaging().sendEachForMulticast({
    tokens,
    data: { type, bookingCode: code, title, body, url: '/teacher-login.html?section='+section },
    webpush: {
      notification: {
        title,
        body,
        icon: '/assets/technominds-logo.png',
        badge: '/assets/technominds-logo.png',
        tag: `${type}-${code}`,
        renotify: false,
        data: { url: '/teacher-login.html?section='+section }
      }
    }
  });
  const invalid = [];
  response.responses.forEach((item, index) => {
    if (!item.success && /registration-token-not-registered|invalid-registration-token/.test(String(item.error?.code || ''))) invalid.push(tokens[index]);
  });
  if (invalid.length) {
    const batch = db.batch();
    snap.docs.filter(doc => invalid.includes(doc.data().token)).forEach(doc => batch.set(doc.ref, { active: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
    await batch.commit();
  }
}

exports.registerTeacherPushToken = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const token = text(request.data && request.data.token, 500);
  if (token.length < 40) throw new HttpsError('invalid-argument', 'رمز الإشعارات غير صالح.');
  const tokenId = hash(token).slice(0, 48);
  await db.collection('staff_push_tokens').doc(tokenId).set({ token, uid: staff.uid, role: staff.role || '', active: true, userAgent: text(request.data?.userAgent, 250), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { registered: true };
});

exports.unregisterTeacherPushToken = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const token = text(request.data && request.data.token, 500);
  if (token.length < 40) return { unregistered: false };
  const tokenId = hash(token).slice(0, 48);
  const ref = db.collection('staff_push_tokens').doc(tokenId);
  const snap = await ref.get();
  if (snap.exists && snap.data().uid === staff.uid) {
    await ref.set({ active: false, disabledAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  return { unregistered: true };
});

// Push delivery runs independently from the public booking request. The
// student sees the success screen as soon as Firestore commits, even if FCM is
// temporarily slow or unavailable.
exports.notifyStaffOnBookingCreated = onDocumentCreated({ document: 'bookings/{bookingCode}', region: 'europe-west1', memory: '256MiB' }, async event => {
  const booking = event.data && event.data.data();
  if (booking) await notifyStaffAboutBooking({...booking,code:booking.code||event.params.bookingCode});
});

async function notifyStaffAboutTransferRequest(event){
  if(event.data?.before.exists||event.data?.after.data()?.status!=='pending')return;
  await notifyStaffAboutActivity({type:'new-transfer',code:text(event.params.id,100),title:'طلب نقل جديد',body:'يوجد طلب نقل طالب يحتاج مراجعتك.',section:'studentRequests'});
}

function validPaymentDate(value) {
  const normalized = normalizeDigits(value).trim();
  if (!normalized) return cairoDateKey(new Date());
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3]) ? normalized : '';
}

function validPaymentMethod(value) {
  const method = text(value || 'cash', 40);
  return ['cash', 'transfer', 'wallet', 'card', 'legacy', 'other'].includes(method) ? method : '';
}

function validPaymentAcademicYear(value) {
  const match = text(value, 30).match(/^(20\d{2})\/(20\d{2})$/);
  return match && Number(match[2]) === Number(match[1]) + 1;
}

function paymentPeriodId(studentCode, academicYear, month, course) {
  return hash([normalizeCode(studentCode), text(academicYear, 30), text(month, 40), text(course, 100)].join('|')).slice(0, 48);
}

function paymentAudit(staff, action, meta) {
  return {
    action,
    meta,
    actorUid: staff.uid,
    actorEmail: staff.email || '',
    actorRole: staff.role || '',
    createdAt: FieldValue.serverTimestamp()
  };
}

function invalidateStudentReportInTransaction(tx, studentCode, academicYear, month, reason) {
  const normalized = normalizeCode(studentCode);
  if (!normalized) return;
  try {
    const monthKey = leaderboardPeriod(academicYear, month).monthKey;
    tx.set(db.collection('monthly_reports').doc(cleanDocId(`${normalized}_${monthKey}`)), {
      studentCode: normalized,
      monthKey,
      invalidatedAt: FieldValue.serverTimestamp(),
      invalidationReason: text(reason, 80),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  } catch (_) {
    // Legacy rows with unknown periods remain covered by collection triggers.
  }
}

function paymentLegacyMirrorWrites(tx, student, summary, paymentDate) {
  const studentCode = normalizeCode(student.studentCode || student.code);
  const legacy = {
    paid: summary.status === 'paid',
    paymentDate,
    paymentAmount: summary.paidAmount,
    paymentCourse: summary.course,
    paymentMonth: summary.month,
    paymentAcademicYear: summary.academicYear,
    updatedAt: FieldValue.serverTimestamp()
  };
  tx.set(db.collection('students').doc(cleanDocId(studentCode)), legacy, { merge: true });
  tx.set(db.collection('student_portal').doc(cleanDocId(studentCode)), legacy, { merge: true });
  tx.set(db.collection('payments').doc(cleanDocId(studentCode)), {
    ...legacy,
    studentCode,
    studentName: text(student.studentName || student.name, 100),
    grade: text(student.grade, 80),
    group: text(student.group, 100)
  }, { merge: true });
  const parentCode = studentCode;
  if (parentCode) tx.set(db.collection('parent_portal').doc(cleanDocId(parentCode)), { ...legacy, studentCode, parentCode }, { merge: true });
  // Do not let a parent receive the previous payment while a trigger is pending.
  invalidateStudentReportInTransaction(tx, studentCode, summary.academicYear, summary.month, 'payment-updated');
}

const { resolvePaymentPeriod,periodQuery,periodDocuments } = require('./lib/payment-period');
const { buildPaymentDashboard } = require('./lib/payment-dashboard');
const paymentDashboardCache=new Map();
const paymentDashboardInFlight=new Map();
let paymentDashboardGeneration=0;
function invalidatePaymentDashboardCache(){
  paymentDashboardGeneration++;
  paymentDashboardCache.clear();
  paymentDashboardInFlight.clear();
}
// Update only explicitly edited courses. A field-level map replacement removes
// equivalent legacy aliases without deleting unrelated settings or ledger data.
exports.saveCoursePricesAdmin = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin']);
  const changes = request.data?.changes;
  if (!Array.isArray(changes) || !changes.length || changes.length > ACADEMIC_GRADES.length)
    throw new HttpsError('invalid-argument', 'تغييرات الأسعار غير صالحة.');
  const seen = new Set();
  const edits = changes.map(change => {
    if (!change || !isSupportedAcademicGrade(change.course)) throw new HttpsError('invalid-argument', 'المسار غير صالح.');
    const course = canonicalAcademicLabel(change.course), amount = parseCoursePrice(change.amount);
    if (seen.has(course) || amount === null || (amount === 0 && change.free !== true) || (amount > 0 && change.free === true))
      throw new HttpsError('invalid-argument', 'أدخل سعرًا صالحًا أو اختر أن المسار مجاني صراحةً.');
    seen.add(course);
    return { course, amount, free: change.free === true, expected: change.expected };
  });
  const ref = db.collection('settings').doc('platform');
  let result;
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref), data = snap.data() || {};
    const prices = { ...(data.coursePrices || {}) }, modes = { ...(data.coursePriceModes || {}) };
    for (const edit of edits) {
      const current = coursePriceSnapshot(prices, modes, edit.course, sameAcademicValue);
      if (JSON.stringify(current) !== JSON.stringify(edit.expected))
        throw new HttpsError('aborted', 'اتغير سعر المسار عند مسؤول آخر. حدّث الأسعار وراجعها قبل الحفظ.');
      for (const key of Object.keys(prices)) if (sameAcademicValue(key, edit.course)) delete prices[key];
      for (const key of Object.keys(modes)) if (sameAcademicValue(key, edit.course)) delete modes[key];
      prices[edit.course] = edit.amount;
      if (edit.free) modes[edit.course] = 'free';
    }
    const fields = { coursePrices: prices, coursePriceModes: modes, updatedAt: FieldValue.serverTimestamp() };
    if (snap.exists) tx.update(ref, fields); else tx.set(ref, fields);
    tx.set(db.collection('activityLog').doc(), paymentAudit(staff, 'تحديث أسعار المسارات', { courses: edits.map(e => e.course) }));
    tx.set(db.doc('_system/report_content'), {version:FieldValue.increment(1),updatedAt:FieldValue.serverTimestamp()}, {merge:true});
    result = { coursePrices: prices, coursePriceModes: modes };
  });
  invalidatePaymentDashboardCache();
  return result;
});
exports.getPaymentDashboard = onCall({...CALLABLE_OPTIONS,timeoutSeconds:60,memory:'512MiB'}, async request => {
  await requireStaff(request);
  const body=request.data||{},filters={month:text(body.month,40)||'all',academicYear:text(body.academicYear,30)||'all',grade:text(body.grade,100)||'all',status:['paid','partial','unpaid'].includes(body.status)?body.status:'all',query:text(body.query,100)};
  if(filters.month!=='all'&&!PAYMENT_MONTH_NAMES.includes(filters.month))throw new HttpsError('invalid-argument','الشهر غير صالح.');
  const dashboardDate=cairoDateKey(),cacheKey=JSON.stringify([filters.month,filters.academicYear,dashboardDate]);
  let cached=paymentDashboardCache.get(cacheKey);
  if(!cached||Date.now()-cached.at>15000||body.force===true){
    let loading=paymentDashboardInFlight.get(cacheKey);
    // A force request may join another force load, but never an older ordinary
    // load. Per-entry identity prevents that older load from winning the race.
    const refreshToken=body.force===true?text(body.refreshToken,100):'';
    if(!loading||(body.force===true&&(!loading.force||(refreshToken&&loading.refreshToken!==refreshToken)))){
      loading={generation:paymentDashboardGeneration,force:body.force===true,refreshToken};
      const entry=loading;
      entry.promise=Promise.resolve().then(async()=>{
        const scope=q=>{if(filters.month!=='all')q=q.where('month','==',filters.month);if(filters.academicYear!=='all')q=q.where('academicYear','==',filters.academicYear);return q;};
        const [students,summaries,today,settings]=await Promise.all([fetchAllCollectionDocuments('students'),fetchAllCollectionDocuments('monthly_payments',scope),fetchAllCollectionDocuments('payment_transactions',q=>scope(q).where('paymentDate','==',dashboardDate).where('status','==','active')),db.collection('settings').doc('platform').get()]);
        const rows=result=>result.docs.map(doc=>({id:doc.id,...doc.data()}));
        const data={at:Date.now(),students:rows(students),summaries:rows(summaries),todayTransactions:rows(today),prices:settings.data()?.coursePrices||{},modes:settings.data()?.coursePriceModes||{}};
        if(entry.generation===paymentDashboardGeneration&&paymentDashboardInFlight.get(cacheKey)===entry){
          if(paymentDashboardCache.size>=8)paymentDashboardCache.clear();paymentDashboardCache.set(cacheKey,data);
        }
        return data;
      }).finally(()=>{
        if(paymentDashboardInFlight.get(cacheKey)===entry)paymentDashboardInFlight.delete(cacheKey);
      });
      paymentDashboardInFlight.set(cacheKey,entry);
    }
    cached=await loading.promise;
  }
  let result=buildPaymentDashboard({...cached,filters,canonical:canonicalAcademicLabel});
  // Query only students whose selected ledger needs review. Share identical
  // requests across cached views without scanning the entire receipt ledger.
  if(result.totals.reviewCount){
    const codes=[...new Set(result.rows.filter(row=>row.status==='review').map(row=>row.student.studentCode))].sort();
    const key=JSON.stringify(codes);
    if(!cached.reviewReceiptRequests)cached.reviewReceiptRequests=new Map();
    let pending=cached.reviewReceiptRequests.get(key);
    if(!pending){
      pending=(async()=>{
        const receipts=[];
        for(let i=0;i<codes.length;i+=30){
          const batch=codes.slice(i,i+30);
          const snap=await fetchAllCollectionDocuments('payment_transactions',q=>q.where('studentCode','in',batch));
          receipts.push(...snap.docs.map(doc=>({...doc.data(),id:doc.id})).filter(r=>
            r.status==='active'&&(filters.month==='all'||r.month===filters.month)&&
            (filters.academicYear==='all'||r.academicYear===filters.academicYear)));
        }
        return receipts;
      })().catch(error=>{cached.reviewReceiptRequests.delete(key);throw error;});
      if(cached.reviewReceiptRequests.size>=8)cached.reviewReceiptRequests.clear();
      cached.reviewReceiptRequests.set(key,pending);
    }
    result=buildPaymentDashboard({...cached,periodTransactions:await pending,filters,canonical:canonicalAcademicLabel});
  }
  const after=text(body.cursor,500),pageSize=40,rows=result.rows.filter(row=>!after||row.key.localeCompare(after,'en')>0).slice(0,pageSize);
  return {...result,rows,nextCursor:rows.length===pageSize?rows.at(-1).key:null,generatedAt:new Date(cached.at).toISOString(),maxStalenessSeconds:15};
});
exports.getPaymentHistory = onCall(CALLABLE_OPTIONS, async request => {
  await requireStaff(request);
  const body=request.data||{},studentCode=normalizeCode(body.studentCode);
  if(!validLegacyOrStrongCode(studentCode)||!validPaymentAcademicYear(body.academicYear)||!PAYMENT_MONTH_NAMES.includes(body.month)||!text(body.course,100))
    throw new HttpsError('invalid-argument','بيانات فترة الدفع غير صالحة.');
  const records=periodDocuments(await periodQuery(db,studentCode,body.academicYear,body.month).get());
  const resolved=resolvePaymentPeriod(records,body.course,sameAcademicValue);
  if(resolved.state.status==='review')throw new HttpsError('failed-precondition','سجل الدفع يحتاج مراجعة يدوية.');
  if(!resolved.record)return {rows:[],nextCursor:null};
  const periodId=resolved.record.id;
  let query=db.collection('payment_transactions').where('periodId','==',periodId).orderBy(FieldPath.documentId()).limit(41);
  if(body.cursor)query=query.startAfter(text(body.cursor,100));
  const snap=await query.get(),docs=snap.docs.slice(0,40);
  return {rows:docs.map(doc=>({id:doc.id,...doc.data(),createdAt:reportIso(doc.data().createdAt),updatedAt:reportIso(doc.data().updatedAt)})),nextCursor:snap.size>40?docs.at(-1).id:null};
});

exports.createPaymentTransaction = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const body = request.data || {};
  const studentCode = normalizeCode(body.studentCode);
  const amount = money(body.amount);
  const requestId = text(body.requestId, 100);
  if (!validLegacyOrStrongCode(studentCode)) throw new HttpsError('invalid-argument', 'كود الطالب غير صالح.');
  if (!requestId || amount <= 0 || amount > 1000000) throw new HttpsError('invalid-argument', 'قيمة الدفعة أو رقم الطلب غير صالح.');

  const studentRef = db.collection('students').doc(cleanDocId(studentCode));
  const studentSnap = await studentRef.get();
  if (!studentSnap.exists || studentSnap.data().active === false) throw new HttpsError('not-found', 'الطالب غير موجود أو غير نشط.');
  const student = studentSnap.data();
  const academicYear = text(body.academicYear || student.academicYear, 30);
  const month = text(body.month || student.month, 40);
  const requestedCourse = text(body.course || student.grade, 100);
  const course = sameAcademicValue(requestedCourse, student.grade) ? text(canonicalAcademicLabel(student.grade),100) : text(canonicalAcademicLabel(requestedCourse),100);
  if (!validPaymentAcademicYear(academicYear) || !PAYMENT_MONTH_NAMES.includes(month) || !course) throw new HttpsError('failed-precondition', 'حدد الشهر والعام الدراسي وسعر الكورس أولًا.');
  const paidOn = validPaymentDate(body.paymentDate);
  const paymentMethod = validPaymentMethod(body.paymentMethod);
  if (!paidOn || !paymentMethod) throw new HttpsError('invalid-argument', 'تاريخ الدفع أو طريقة الدفع غير صالحين.');
  const canonicalPeriodId = paymentPeriodId(studentCode, academicYear, month, course);
  const canonicalRef = db.collection('monthly_payments').doc(canonicalPeriodId);
  const transactionRef = db.collection('payment_transactions').doc(hash(`${staff.uid}|${requestId}`).slice(0, 48));
  const requestFingerprint=hash(JSON.stringify({studentCode,academicYear,month,course,amount,paidOn,paymentMethod,notes:text(body.notes,1000),expectedAmount:money(body.expectedAmount)}));
  let result;

  await db.runTransaction(async tx => {
    const [existingTransaction, canonicalSnap, periodSnap, settingsSnap] = await Promise.all([
      tx.get(transactionRef), tx.get(canonicalRef), tx.get(periodQuery(db,studentCode,academicYear,month)), tx.get(db.collection('settings').doc('platform'))
    ]);
    if (existingTransaction.exists) {
      const existing = existingTransaction.data();
      if(existing.requestFingerprint!==requestFingerprint)throw new HttpsError('already-exists','معرّف الطلب مستخدم لبيانات أخرى. راجع السجل وابدأ عملية جديدة.');
      if(existing.status!=='active')throw new HttpsError('failed-precondition','العملية السابقة ملغاة؛ ابدأ دفعة جديدة بمعرّف جديد.');
      const prior=existing.periodId===canonicalPeriodId?canonicalSnap:await tx.get(db.collection('monthly_payments').doc(existing.periodId));
      const summary=prior.exists?prior.data():{},duplicateExpected=money(summary.expectedAmount||existing.expectedAmount),duplicatePaid=money(summary.paidAmount||existing.amount),duplicateRemaining=Math.max(0,money(summary.remainingAmount??duplicateExpected-duplicatePaid));
      result = { id: existingTransaction.id, duplicate: true, transactionStatus:'active', periodId: existing.periodId, studentCode: existing.studentCode, amount: money(existing.amount), expectedAmount:duplicateExpected, paidAmount:duplicatePaid, remainingAmount:duplicateRemaining, status:paymentStatus(duplicateExpected,duplicatePaid), lastPaymentDate:summary.lastPaymentDate || existing.paymentDate };
      return;
    }
    const records=periodDocuments(periodSnap);
    if(canonicalSnap.exists&&!records.some(row=>row.id===canonicalPeriodId))
      throw new HttpsError('failed-precondition','هوية سجل الدفع غير واضحة. راجع السجل يدويًا.');
    const settings = settingsSnap.data() || {};
    const price = resolveCoursePrice(settings.coursePrices, settings.coursePriceModes, course, sameAcademicValue);
    const resolved=resolvePaymentPeriod(records,course,sameAcademicValue,price);
    if(resolved.state.status==='review'||canonicalSnap.exists&&resolved.record?.id!==canonicalPeriodId)throw new HttpsError('failed-precondition','سجل الدفع متعارض أو غير متوازن. راجعه يدويًا.');
    const periodId=resolved.record?.id||canonicalPeriodId;
    const summaryRef=db.collection('monthly_payments').doc(periodId);
    const current=resolved.record||{};
    const paymentState = resolved.state;
    const periodExpected = paymentState.expectedAmount;
    if (paymentState.status === 'paid' && periodExpected > 0 && paymentState.paidAmount >= periodExpected)
      throw new HttpsError('failed-precondition', `المبلغ أكبر من المتبقي (${paymentState.remainingAmount}).`);
    if (!canCollectPayment(paymentState)) throw new HttpsError('failed-precondition', 'لا توجد قيمة موجبة مستحقة لهذا الكورس والشهر.');
    if (body.expectedAmount != null && money(body.expectedAmount) !== periodExpected)
      throw new HttpsError('failed-precondition', 'اتغير السعر المستحق. حدّث كشف الدفع وراجع المبلغ قبل التسجيل.');
    const totals = paymentTotals(current, amount, periodExpected);
    if (totals.paidAmount > periodExpected) throw new HttpsError('failed-precondition', `المبلغ أكبر من المتبقي (${money(periodExpected - money(current.paidAmount))}).`);
    const transaction = {
      studentCode,
      studentName: text(student.studentName || student.name, 100),
      academicYear,
      month,
      course,
      expectedAmount: periodExpected,
      amount,
      paymentDate: paidOn,
      paymentMethod,
      notes: text(body.notes, 1000),
      status: 'active',
      periodId,
      requestId,
      requestFingerprint,
      recordedByUid: staff.uid,
      recordedByEmail: staff.email || '',
      recordedByRole: staff.role || '',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };
    const summary = {
      periodId,
      studentCode,
      studentName: transaction.studentName,
      academicYear,
      month,
      course: current.course || course,
      expectedAmount: totals.expectedAmount,
      paidAmount: totals.paidAmount,
      remainingAmount: totals.remainingAmount,
      status: totals.status,
      active: student.active !== false,
      transactionCount: Number(current.transactionCount || 0) + 1,
      activeTransactionCount: Number(current.activeTransactionCount || 0) + 1,
      lastPaymentDate: paidOn,
      createdAt: current.createdAt || FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };
    tx.create(transactionRef, transaction);
    tx.set(summaryRef, summary, { merge: true });
    paymentLegacyMirrorWrites(tx, { ...student, studentCode }, summary, paidOn);
    tx.set(db.collection('activityLog').doc(), paymentAudit(staff, 'تم تسجيل دفعة شهرية', { transactionId: transactionRef.id, studentCode, amount, academicYear, month, course }));
    result = { id: transactionRef.id, duplicate: false, transactionStatus:'active', periodId, studentCode, amount, expectedAmount: summary.expectedAmount, paidAmount: summary.paidAmount, remainingAmount: summary.remainingAmount, status: summary.status, lastPaymentDate:summary.lastPaymentDate };
  });
  if (!result.duplicate) invalidatePaymentDashboardCache();
  return result;
});

// An ordinary mutation must never repair or rewrite an ambiguous ledger.
async function requireMutablePaymentPeriod(tx,original,summarySnap){
  if(!summarySnap.exists||!original.studentCode||!original.academicYear||!original.month||!original.course||
    typeof original.amount!=='number'||!Number.isFinite(original.amount)||original.amount<=0)
    throw new HttpsError('failed-precondition','سجل الدفعة يحتاج مراجعة مالية يدوية.');
  const current=summarySnap.data();
  if(current.studentCode!==original.studentCode||current.academicYear!==original.academicYear||
    current.month!==original.month||!sameAcademicValue(current.course,original.course))
    throw new HttpsError('failed-precondition','هوية سجل الدفع غير متطابقة. راجعه يدويًا.');
  const amounts=['expectedAmount','paidAmount','remainingAmount'];
  const recordedStatus=String(current.status||'').trim().toLowerCase();
  if(amounts.some(key=>current[key]===null||current[key]===undefined||current[key]===''||
      typeof current[key]!=='number'||!Number.isFinite(current[key])||current[key]<0)||
    (recordedStatus&&!['paid','partial','unpaid'].includes(recordedStatus))||
    (recordedStatus&&recordedStatus!==paymentStatus(current.expectedAmount,current.paidAmount)))
    throw new HttpsError('failed-precondition','سجل الدفعة يحتاج مراجعة مالية يدوية.');
  const rows=periodDocuments(await tx.get(periodQuery(db,original.studentCode,original.academicYear,original.month)));
  const resolved=resolvePaymentPeriod(rows,original.course,sameAcademicValue);
  if(resolved.state.status==='review'||resolved.record?.id!==original.periodId||
    ['exempt','free'].includes(resolved.state.status)||resolved.state.paidAmount<original.amount||
    resolved.state.expectedAmount<=0)
    throw new HttpsError('failed-precondition','سجل الدفع متعارض أو غير متوازن. راجعه يدويًا.');
  return current;
}

exports.editPaymentTransaction = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin']);
  const transactionId = cleanDocId(text(request.data?.transactionId, 100));
  const newAmount = money(request.data?.amount);
  if (!transactionId || newAmount <= 0 || newAmount > 1000000) throw new HttpsError('invalid-argument', 'بيانات تعديل الدفعة غير صالحة.');
  const transactionRef = db.collection('payment_transactions').doc(transactionId);
  let result;
  await db.runTransaction(async tx => {
    const transactionSnap = await tx.get(transactionRef);
    if (!transactionSnap.exists) throw new HttpsError('not-found', 'عملية الدفع غير موجودة.');
    const original = transactionSnap.data();
    if (original.status !== 'active') throw new HttpsError('failed-precondition', 'لا يمكن تعديل عملية ملغاة.');
    if ((request.data?.month && request.data.month !== original.month) ||
        (request.data?.academicYear && request.data.academicYear !== original.academicYear) ||
        (request.data?.course && !sameAcademicValue(request.data.course, original.course)))
      throw new HttpsError('invalid-argument', 'نقل الدفعة إلى شهر أو كورس آخر غير مدعوم في محرر العملية الحالي.');
    if(typeof original.periodId!=='string'||!original.periodId||original.periodId.includes('/')||!cleanDocId(original.studentCode))throw new HttpsError('failed-precondition','سجل الدفعة يحتاج مراجعة مالية يدوية.');
    const summaryRef = db.collection('monthly_payments').doc(original.periodId);
    const [summarySnap, studentSnap] = await Promise.all([tx.get(summaryRef), tx.get(db.collection('students').doc(cleanDocId(original.studentCode)))]);
    if (!summarySnap.exists || !studentSnap.exists) throw new HttpsError('failed-precondition', 'ملخص الشهر أو الطالب غير موجود.');
    const current = await requireMutablePaymentPeriod(tx,original,summarySnap);
    const totals = paymentTotals(current, newAmount - money(original.amount), current.expectedAmount);
    if (totals.paidAmount > totals.expectedAmount) throw new HttpsError('failed-precondition', 'القيمة الجديدة أكبر من إجمالي المطلوب لهذا الشهر.');
    const paidOn = validPaymentDate(request.data?.paymentDate || original.paymentDate);
    const paymentMethod = validPaymentMethod(request.data?.paymentMethod || original.paymentMethod);
    if (!paidOn || !paymentMethod) throw new HttpsError('invalid-argument', 'تاريخ الدفع أو طريقة الدفع غير صالحين.');
    let lastPaymentDate = paidOn > (current.lastPaymentDate || '') ? paidOn : current.lastPaymentDate || paidOn;
    if (original.paymentDate === current.lastPaymentDate && paidOn < original.paymentDate) {
      const active = await tx.get(db.collection('payment_transactions').where('periodId', '==', original.periodId));
      lastPaymentDate = active.docs.filter(doc => doc.id !== transactionId && doc.data().status === 'active')
        .reduce((latest, doc) => doc.data().paymentDate > latest ? doc.data().paymentDate : latest, paidOn);
    }
    const summary = { ...current, ...totals, lastPaymentDate, updatedAt: FieldValue.serverTimestamp() };
    tx.set(transactionRef, {
      amount: newAmount,
      paymentDate: paidOn,
      paymentMethod,
      notes: text(request.data?.notes ?? original.notes, 1000),
      editedByUid: staff.uid,
      editedByEmail: staff.email || '',
      editedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    tx.set(summaryRef, summary, { merge: true });
    paymentLegacyMirrorWrites(tx, studentSnap.data(), summary, paidOn);
    tx.set(db.collection('activityLog').doc(), paymentAudit(staff, 'تم تعديل دفعة شهرية', { transactionId, oldAmount: money(original.amount), newAmount }));
    result = { id: transactionId, amount: newAmount, expectedAmount: summary.expectedAmount, paidAmount: summary.paidAmount, remainingAmount: summary.remainingAmount, status: summary.status, lastPaymentDate:summary.lastPaymentDate };
  });
  invalidatePaymentDashboardCache();
  return result;
});

exports.cancelPaymentTransaction = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin']);
  const transactionId = cleanDocId(text(request.data?.transactionId, 100));
  if (!transactionId) throw new HttpsError('invalid-argument', 'رقم عملية الدفع غير صالح.');
  const transactionRef = db.collection('payment_transactions').doc(transactionId);
  let result;
  await db.runTransaction(async tx => {
    const transactionSnap = await tx.get(transactionRef);
    if (!transactionSnap.exists) throw new HttpsError('not-found', 'عملية الدفع غير موجودة.');
    const original = transactionSnap.data();
    if(typeof original.periodId!=='string'||!original.periodId||original.periodId.includes('/')||!cleanDocId(original.studentCode))throw new HttpsError('failed-precondition','سجل الدفعة يحتاج مراجعة مالية يدوية.');
    if (original.status === 'cancelled') {
      const existingSummary=await tx.get(db.collection('monthly_payments').doc(original.periodId));
      const summary=existingSummary.exists?existingSummary.data():{};
      const state=existingSummary.exists?resolvePaymentState(summary,undefined):reviewPaymentState('missing-summary');
      result={id:transactionId,cancelled:true,alreadyCancelled:true,...state,lastPaymentDate:summary.lastPaymentDate||''};
      return;
    }
    if(typeof original.periodId!=='string'||!original.periodId||original.periodId.includes('/')||!cleanDocId(original.studentCode))throw new HttpsError('failed-precondition','سجل الدفعة يحتاج مراجعة مالية يدوية.');
    const summaryRef = db.collection('monthly_payments').doc(original.periodId);
    const [summarySnap, studentSnap] = await Promise.all([tx.get(summaryRef), tx.get(db.collection('students').doc(cleanDocId(original.studentCode)))]);
    if (!summarySnap.exists || !studentSnap.exists) throw new HttpsError('failed-precondition', 'ملخص الشهر أو الطالب غير موجود.');
    if(original.status!=='active')throw new HttpsError('failed-precondition','لا يمكن إلغاء عملية غير نشطة.');
    const current = await requireMutablePaymentPeriod(tx,original,summarySnap);
    const totals = paymentTotals(current, -money(original.amount), current.expectedAmount);
    let lastPaymentDate = totals.paidAmount > 0 ? current.lastPaymentDate || '' : '';
    if (lastPaymentDate && original.paymentDate === lastPaymentDate) {
      const active = await tx.get(db.collection('payment_transactions').where('periodId', '==', original.periodId));
      lastPaymentDate = active.docs.filter(doc => doc.id !== transactionId && doc.data().status === 'active')
        .reduce((latest, doc) => doc.data().paymentDate > latest ? doc.data().paymentDate : latest, '');
    }
    const summary = { ...current, ...totals, activeTransactionCount: Math.max(0, Number(current.activeTransactionCount || 1) - 1), lastPaymentDate, updatedAt: FieldValue.serverTimestamp() };
    tx.set(transactionRef, {
      status: 'cancelled',
      cancellationReason: text(request.data?.reason, 500),
      cancelledByUid: staff.uid,
      cancelledByEmail: staff.email || '',
      cancelledAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    tx.set(summaryRef, summary, { merge: true });
    paymentLegacyMirrorWrites(tx, studentSnap.data(), summary, validPaymentDate(original.paymentDate) || cairoDateKey(new Date()));
    tx.set(db.collection('activityLog').doc(), paymentAudit(staff, 'تم إلغاء دفعة شهرية', { transactionId, amount: money(original.amount), reason: text(request.data?.reason, 500) }));
    result = { id: transactionId, cancelled: true, expectedAmount: summary.expectedAmount, paidAmount: summary.paidAmount, remainingAmount: summary.remainingAmount, status: summary.status, lastPaymentDate:summary.lastPaymentDate };
  });
  if (!result.alreadyCancelled) invalidatePaymentDashboardCache();
  return result;
});

function motivationTotalOrThrow(current,delta){
  const next=nextMotivationTotal(current,delta);
  if(next===null)throw new HttpsError('failed-precondition','رصيد النقاط غير صالح أو العملية تتجاوز الحد المسموح.');
  return next;
}

function motivationPeriodId(studentCode, academicYear, month) {
  return hash([normalizeCode(studentCode), text(academicYear, 30), text(month, 40)].join('|')).slice(0, 48);
}

function publicMotivationTransaction(id, row = {}) {
  return {
    id: text(id, 100),
    studentCode: text(row.studentCode, 40),
    academicYear: text(row.academicYear, 30),
    month: text(row.month, 40),
    points: Math.max(-1000, Math.min(1000, Number(row.points || 0))),
    reason: text(row.reason, 160),
    source: row.source || (row.reversalOf ? 'manual_reversal' : 'manual'),
    referenceId: text(row.referenceId||row.reversalOf, 100),
    recordedByRole: text(row.recordedByRole, 40),
    notes: text(row.notes, 800),
    createdAt: firestoreMillis(row.createdAt) ? new Date(firestoreMillis(row.createdAt)).toISOString() : '',
    reversed: row.reversed === true,
    reversalOf: text(row.reversalOf, 100),
    reversedByTransactionId: text(row.reversedByTransactionId, 100)
  };
}

exports.addStudentMotivationPoints = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin']);
  await rateLimit('admin-motivation-points', staff.uid, 120, 60 * 1000);
  const body = request.data || {}, studentCode = normalizeCode(body.studentCode), requestId = text(body.requestId, 100);
  const points = body.points;
  if (!validLegacyOrStrongCode(studentCode)) throw new HttpsError('invalid-argument', 'كود الطالب غير صالح.');
  if (!requestId || !Number.isSafeInteger(points) || points === 0 || Math.abs(points) > 1000) throw new HttpsError('invalid-argument', 'النقاط يجب أن تكون عددًا صحيحًا من -1000 إلى 1000 وألا تساوي صفرًا.');
  const reason = text(body.reason, 160), notes = text(body.notes, 800);
  if (!reason) throw new HttpsError('invalid-argument', 'اكتب سبب إضافة أو خصم النقاط.');
  const studentRef = db.collection('students').doc(cleanDocId(studentCode));
  const studentSnap = await studentRef.get();
  if (!studentSnap.exists || studentSnap.data().active === false) throw new HttpsError('not-found', 'الطالب غير موجود أو غير نشط.');
  const student = studentSnap.data(), academicYear = text(body.academicYear || student.academicYear, 30), month = text(body.month || student.month, 40);
  if (!validPaymentAcademicYear(academicYear) || !PAYMENT_MONTH_NAMES.includes(month)) throw new HttpsError('invalid-argument', 'حدد العام الدراسي والشهر.');
  const periodId = motivationPeriodId(studentCode, academicYear, month), summaryRef = db.collection('motivation_monthly').doc(periodId);
  const transactionRef = db.collection('motivation_transactions').doc(hash(`${staff.uid}|${requestId}`).slice(0, 48));
  let result;
  await db.runTransaction(async tx => {
    const [existing, summarySnap] = await Promise.all([tx.get(transactionRef), tx.get(summaryRef)]);
    if (existing.exists) {
      const row = existing.data();
      if (row.studentCode !== studentCode || row.academicYear !== academicYear || row.month !== month || Number(row.points) !== points || row.reason !== reason || String(row.notes||'') !== notes)
        throw new HttpsError('already-exists', 'معرّف الطلب مستخدم لحركة تحفيز أخرى.');
      result = { duplicate: true, transaction: {...publicMotivationTransaction(existing.id, row),recordedByUid:text(row.recordedByUid,100)}, totalPoints: Number(summarySnap.data()?.totalPoints || 0) };return;
    }
    const current = summarySnap.exists ? summarySnap.data() : {}, totalPoints = motivationTotalOrThrow(summarySnap.exists?current.totalPoints:0,points);
    const transaction = {
      studentCode, studentName: text(student.studentName || student.name, 100), grade: text(student.grade, 80), group: text(student.group, 100),
      scheduleId: text(student.scheduleId || student.groupId, 100), academicYear, month, periodId, points, reason, notes,
      totalAfter: totalPoints, requestId, recordedByUid: staff.uid, recordedByEmail: staff.email || '', recordedByRole: 'admin',
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    };
    const summary = {
      periodId, studentCode, studentName: transaction.studentName, grade: transaction.grade, group: transaction.group, scheduleId: transaction.scheduleId,
      academicYear, month, totalPoints, transactionCount: Number(current.transactionCount || 0) + 1,
      lastReason: reason, lastPoints: points, createdAt: current.createdAt || FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    };
    tx.create(transactionRef, transaction);tx.set(summaryRef, summary, { merge: true });
    invalidateStudentReportInTransaction(tx, studentCode, academicYear, month, 'motivation-updated');
    tx.create(db.collection('activityLog').doc(), { action: points > 0 ? 'إضافة نقاط تحفيز' : 'خصم نقاط تحفيز', actorUid: staff.uid, actorEmail: staff.email || '', actorRole: 'admin', metadata: { studentCode, academicYear, month, points, reason, totalAfter: totalPoints }, createdAt: FieldValue.serverTimestamp() });
    result = { duplicate: false, transaction: { ...publicMotivationTransaction(transactionRef.id, transaction), recordedByUid: staff.uid, createdAt: new Date().toISOString() }, totalPoints };
  });
  if (!result?.duplicate) await markLeaderboardDirty('motivation-points');
  await refreshFrozenMotivationMonth(academicYear, month);
  return result;
});

exports.getStudentMotivationAdmin = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin']);
  await rateLimit('admin-motivation-read', staff.uid, 180, 60 * 1000);
  const studentCode = normalizeCode(request.data?.studentCode);
  if (!validLegacyOrStrongCode(studentCode)) throw new HttpsError('invalid-argument', 'كود الطالب غير صالح.');
  const [summariesSnap, transactionsSnap] = await Promise.all([
    db.collection('motivation_monthly').where('studentCode', '==', studentCode).limit(60).get(),
    db.collection('motivation_transactions').where('studentCode', '==', studentCode).limit(160).get()
  ]);
  const summaries = summariesSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })).sort((a,b)=>firestoreMillis(b.updatedAt)-firestoreMillis(a.updatedAt)).map(row => ({ id: text(row.id, 100), academicYear: text(row.academicYear, 30), month: text(row.month, 40), totalPoints: Number(row.totalPoints || 0), paperExamPoints:Number(row.paperExamPoints||0), transactionCount: Number(row.transactionCount || 0), lastReason: text(row.lastReason, 160) }));
  const transactions = transactionsSnap.docs.map(doc => ({...publicMotivationTransaction(doc.id, doc.data()),recordedByUid:text(doc.data().recordedByUid,100),recordedByEmail:text(doc.data().recordedByEmail,160)})).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  return { studentCode, summaries, transactions };
});

exports.reverseStudentMotivationTransaction = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin']);
  await rateLimit('admin-motivation-reverse', staff.uid, 60, 60 * 1000);
  const transactionId = cleanDocId(text(request.data?.transactionId, 100));
  const requestId = text(request.data?.requestId, 100);
  const reason = text(request.data?.reason, 300) || 'تصحيح حركة تحفيز';
  if (!transactionId || !requestId) throw new HttpsError('invalid-argument', 'حدد حركة التحفيز وسبب التراجع.');
  const originalRef = db.collection('motivation_transactions').doc(transactionId);
  const reversalRef = db.collection('motivation_transactions').doc(hash(`${staff.uid}|reverse|${requestId}`).slice(0, 48));
  let result;
  await db.runTransaction(async tx => {
    const originalSnap = await tx.get(originalRef);
    if (!originalSnap.exists) throw new HttpsError('not-found', 'حركة التحفيز غير موجودة.');
    const original = originalSnap.data();
    if (original.reversalOf) throw new HttpsError('failed-precondition', 'لا يمكن عكس حركة التراجع نفسها.');
    if(original.source==='paper_exam')throw new HttpsError('failed-precondition','درجة الامتحان الورقي تُعدّل من شاشة درجات الامتحان فقط.');
    if (original.reversed === true) { result = { duplicate: true, transactionId: original.reversedByTransactionId || '', academicYear: original.academicYear, month: original.month }; return; }
    const existing = await tx.get(reversalRef);
    if (existing.exists) {
      if (existing.data().reversalOf !== transactionId) throw new HttpsError('already-exists', 'معرّف الطلب مستخدم لتراجع مختلف.');
      result = { duplicate: true, transactionId: existing.id, academicYear: original.academicYear, month: original.month }; return;
    }
    const summaryRef = db.collection('motivation_monthly').doc(original.periodId);
    const summarySnap = await tx.get(summaryRef);
    if (!summarySnap.exists) throw new HttpsError('failed-precondition', 'ملخص نقاط الشهر غير موجود.');
    if(!Number.isSafeInteger(original.points)||original.points===0)throw new HttpsError('failed-precondition','قيمة الحركة الأصلية غير صالحة للتراجع.');
    const current = summarySnap.data(), points = -original.points;
    const totalPoints = motivationTotalOrThrow(current.totalPoints,points);
    const reversal = { ...original, points, reason, notes: `عملية عكسية للحركة ${transactionId}`, totalAfter: totalPoints, requestId, reversalOf: transactionId, reversed: false, recordedByUid: staff.uid, recordedByEmail: staff.email || '', recordedByRole: 'admin', createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
    delete reversal.reversedByTransactionId; delete reversal.reversedAt;
    tx.create(reversalRef, reversal);
    tx.set(originalRef, { reversed: true, reversedAt: FieldValue.serverTimestamp(), reversedByUid: staff.uid, reversedByTransactionId: reversalRef.id, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(summaryRef, { totalPoints, transactionCount: Number(current.transactionCount || 0) + 1, lastReason: reason, lastPoints: points, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    invalidateStudentReportInTransaction(tx, original.studentCode, original.academicYear, original.month, 'motivation-updated');
    tx.create(db.collection('activityLog').doc(), { action: 'عكس حركة تحفيز', actorUid: staff.uid, actorEmail: staff.email || '', actorRole: 'admin', metadata: { transactionId, reversalId: reversalRef.id, studentCode: original.studentCode, points, totalAfter: totalPoints }, createdAt: FieldValue.serverTimestamp() });
    result = { duplicate: false, transactionId: reversalRef.id, totalPoints, academicYear: original.academicYear, month: original.month };
  });
  if (!result?.duplicate) await markLeaderboardDirty('motivation-reversal');
  await refreshFrozenMotivationMonth(result.academicYear, result.month);
  return result;
});

exports.getMotivationLeaderboardAdmin = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin']);
  await rateLimit('admin-motivation-leaderboard', staff.uid, 120, 60 * 1000);
  const academicYear = text(request.data?.academicYear, 30), month = text(request.data?.month, 40), grade = text(canonicalAcademicLabel(request.data?.grade), 80), scheduleId = text(request.data?.scheduleId, 100);
  if (!academicYear || !month) throw new HttpsError('invalid-argument', 'حدد العام الدراسي والشهر.');
  const period=leaderboardPeriod(academicYear,month),previous=previousPeriodFor(period);
  let [rows,previousRows]=await Promise.all([leaderboardRowsForPeriod(academicYear,month,{frozenOnly:true}),leaderboardRowsForPeriod(previous.academicYear,previous.monthName,{frozenOnly:true})]);
  const filter=row=>scheduleId?String(row.scheduleId||'')===scheduleId:grade?canonicalLeaderboardGrade(row.grade)===canonicalLeaderboardGrade(grade):true;
  rows=enrichLeaderboardRows(rows.filter(filter),previousRows.filter(filter));
  if(request.data?.view==='page'&&request.data?.alertsOnly!==true){
    const page=motivationRankingPage(rows,request.data);
    if(Number(request.data.offset)>0&&request.data.revision!==page.revision)throw new HttpsError('failed-precondition','الترتيب اتغير؛ حدّث القائمة.');
    return page;
  }
  const visible=request.data?.alertsOnly===true?rows.filter(row=>row.maxAbsenceStreak>=2||row.missingHomeworkCount>0||row.missedExamCount>0):rows.slice(0,100);
  return visible.map(row=>({...row,studentName:row.name,name:undefined,totalPoints:Number(row.motivationPoints||0)}));
});

exports.getMotivationSettingsAdmin = onCall(CALLABLE_OPTIONS, async request => {
  await requireStaff(request,['admin']);
  const snap=await db.collection('settings').doc('platform').get();
  return motivationConfigFromSettings(snap.exists?snap.data():{});
});

exports.saveMotivationSettingsAdmin = onCall(CALLABLE_OPTIONS, async request => {
  const staff=await requireStaff(request,['admin']);
  const motivationConfig=motivationConfigFromSettings({motivationConfig:request.data||{}});
  await db.collection('settings').doc('platform').set({motivationConfig,motivationConfigUpdatedAt:FieldValue.serverTimestamp(),motivationConfigUpdatedBy:staff.uid},{merge:true});
  await markLeaderboardDirty('motivation-settings');
  return motivationConfig;
});

async function archiveLeaderboardPeriod(period,{publishCongratulations=false}={}){
  const existing=await db.collection('leaderboard_archives').where('monthKey','==',period.monthKey).limit(ACADEMIC_GRADES.length).get();
  const publishLocked=()=>publishLockedRankings(db,period,ACADEMIC_GRADES,hash,(p,rankings)=>accountPlatform.publishMonthlyRankingNotifications(p,rankings));
  if(existing.docs.some(doc=>doc.data()?.lockedAt)){
    const congratulations=publishCongratulations?await publishLocked():null;
    return {ok:true,monthKey:period.monthKey,alreadyFrozen:true,...(congratulations?{congratulations}:{})};
  }
  const rows=await leaderboardRowsForPeriod(period.academicYear,period.monthName,{recalculate:true,forceFresh:true}),entries=[];
  const source=await leaderboardStateRef.get(),sourceVersion=Number(source.data()?.version||0);
  ACADEMIC_GRADES.forEach(grade=>{const gradeRows=enrichLeaderboardRows(rows.filter(row=>canonicalLeaderboardGrade(row.grade)===canonicalLeaderboardGrade(grade))),id=`${period.monthKey}_${hash(grade).slice(0,12)}`;entries.push({ref:db.collection('leaderboard_archives').doc(id),data:{academicYear:period.academicYear,month:period.monthName,monthKey:period.monthKey,grade,rows:gradeRows,studentCount:gradeRows.length,sourceVersion,attendancePolicyVersion:'monthly-v12-scheduled-session-attendance',lockedAt:FieldValue.serverTimestamp()}});});
  const frozen=await db.runTransaction(async tx=>{const snapshots=await tx.getAll(...entries.map(entry=>entry.ref));if(snapshots.some(snap=>snap.exists&&snap.data()?.lockedAt))return false;for(const entry of entries)tx.set(entry.ref,entry.data,{merge:true});return true;});
  const congratulations=publishCongratulations?await publishLocked():null;
  if(!frozen)return {ok:true,monthKey:period.monthKey,alreadyFrozen:true,...(congratulations?{congratulations}:{})};
  return {ok:true,monthKey:period.monthKey,studentCount:rows.length,...(congratulations?{congratulations}:{})};
}

async function refreshFrozenMotivationMonth(academicYear,month){
  const period=leaderboardPeriod(academicYear,month);
  if(period.monthKey===leaderboardPeriod().monthKey)return;
  const archived=await db.collection('leaderboard_archives').where('monthKey','==',period.monthKey).limit(1).get();
  // Locked snapshots are never rewritten by later activity. Legacy unlocked archives retain their existing refresh behavior.
  if(!archived.empty&&!archived.docs.some(doc=>doc.data()?.lockedAt))await archiveLeaderboardPeriod(period);
}

exports.freezeLeaderboardMonthAdmin = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds:120, memory:'512MiB' },async request=>{await requireStaff(request,['admin']);return archiveLeaderboardPeriod(leaderboardPeriod(text(request.data?.academicYear,30),text(request.data?.month,40)));});
exports.freezeMonthlyLeaderboard = onSchedule({region:'europe-west1',schedule:'10 0 1 * *',timeZone:'Africa/Cairo',retryCount:5,minBackoffSeconds:30,maxBackoffSeconds:300,maxDoublings:3,maxRetrySeconds:1800,timeoutSeconds:180,memory:'512MiB'},async()=>archiveLeaderboardPeriod(previousLeaderboardPeriod(),{publishCongratulations:true}));

function examAnswerLimit(question){
  return question?.type==='code'?20000:question?.type==='mcq'||question?.type==='truefalse'?4000:5000;
}
function readExamAnswer(question,value,index){
  const answer=String(value??''),limit=examAnswerLimit(question);
  if(answer.length>limit)throw new HttpsError('invalid-argument',`إجابة السؤال ${Number(index)+1} تتجاوز ${limit} حرفًا. لم يتم قصّ الإجابة.`);
  return answer;
}

function publicExamSession(sessionId, exam, questions, startedAtMs, expiresAtMs, progress = {}) {
  const draftAnswers = progress.draftAnswers && typeof progress.draftAnswers === 'object' && !Array.isArray(progress.draftAnswers)
    ? Object.fromEntries(Object.entries(progress.draftAnswers).slice(0, questions.length).map(([key,value]) => [text(key, 8), String(value ?? '')]))
    : {};
  return {
    sessionId,
    exam: {
      id: text(exam.id, 100),
      title: text(exam.title, 200),
      instructions: text(exam.instructions, 1500),
      encouragement: text(exam.encouragement, 300),
      duration: Math.max(1, Math.min(240, Number(exam.duration || 20))),
      questionMode: 'interactive'
    },
    startedAt: new Date(startedAtMs).toISOString(),
    expiresAt: expiresAtMs,
    serverNow: Date.now(),
    draft: {
      answers: draftAnswers,
      current: Math.max(0, Math.min(questions.length - 1, Number(progress.draftCurrent || 0))),
      revision: Math.max(0, Number(progress.draftRevision || 0))
    },
    questions: questions.map(q => ({
      type: q.type,
      question: q.question,
      options: q.options,
      optionLabels: q.optionLabels,
      mark: q.mark
    }))
  };
}

function cleanAnswerLine(line) {
  return String(line || '').replace(/^(answer|correct|الإجابة|الاجابة|الإجابة الصحيحة|الاجابة الصحيحة)\s*[:=：-]?\s*/i, '').trim();
}

function parseOptionLine(line) {
  const raw = normalizeDigits(line).trim();
  let match = raw.match(/^([A-Da-dأإابجدهـه]|[1-4])\s*[\)\.\-:：]\s*(.+)$/);
  if (match) return { label: match[1].replace('إ', 'أ').replace('هـ', 'ه'), text: match[2].trim() };
  match = raw.match(/^-\s*(.+)$/);
  if (match) return { label: '', text: match[1].trim() };
  return null;
}

function parseExamQuestions(source) {
  const lines = normalizeDigits(source).replace(/\r\n?/g, '\n').split('\n');
  const questions = [];
  let cursor = 0;
  const typePattern = /^(type|النوع)\s*[:=：-]?/i;
  const markPattern = /^(mark|points|الدرجة)\s*[:=：-]?/i;
  const answerPattern = /^(answer|correct|الإجابة|الاجابة|الإجابة الصحيحة|الاجابة الصحيحة)\s*[:=：-]?/i;
  const modelPattern = /^(model|النموذج|الإجابة النموذجية)\s*[:=：-]?/i;
  const findMetadata = start => {
    for (let index = start; index < lines.length; index += 1) {
      const current = lines[index].trim();
      if (!typePattern.test(current)) continue;
      let markIndex = index + 1;
      while (markIndex < lines.length && !lines[markIndex].trim()) markIndex += 1;
      if (markIndex < lines.length && markPattern.test(lines[markIndex].trim())) return { typeIndex: index, markIndex };
    }
    return null;
  };
  while (cursor < lines.length && questions.length < 200) {
    while (cursor < lines.length && !lines[cursor].trim()) cursor += 1;
    if (cursor >= lines.length) break;
    const metadata = findMetadata(cursor);
    if (!metadata) break;
    const { typeIndex, markIndex } = metadata;
    const rawQuestionLines = lines.slice(cursor, typeIndex);
    while (rawQuestionLines.length && !rawQuestionLines[0].trim()) rawQuestionLines.shift();
    while (rawQuestionLines.length && !rawQuestionLines[rawQuestionLines.length - 1].trim()) rawQuestionLines.pop();
    if (rawQuestionLines.length) rawQuestionLines[0] = rawQuestionLines[0].replace(/^(\s*)س\d*\s*[:\-]?\s*/, '$1');
    const question = text(rawQuestionLines.join('\n'), 1500);
    const declaredType = lines[typeIndex].trim().replace(typePattern, '').trim().toLowerCase();
    const mark = Math.max(0.25, Math.min(1000, Number(lines[markIndex].trim().replace(markPattern, '').trim()) || 1));
    const choiceType = ['mcq','truefalse','اختياري','صح وخطأ','صح أو غلط'].includes(declaredType);
    const options = [];
    let answer = '';
    let modelAnswer = '';
    let blockEnd = markIndex + 1;
    if (choiceType) {
      for (let index = markIndex + 1; index < lines.length; index += 1) {
        const trimmed = lines[index].trim();
        if (!trimmed) { blockEnd = index; break; }
        if (answerPattern.test(trimmed)) {
          answer = cleanAnswerLine(trimmed);
          blockEnd = index + 1;
          break;
        }
        const option = parseOptionLine(lines[index]);
        if (option) options.push(option);
        blockEnd = index + 1;
      }
    } else {
      const candidate = markIndex + 1;
      if (candidate < lines.length && modelPattern.test(lines[candidate].trim())) {
        const firstModelLine = lines[candidate].trim().replace(modelPattern, '').trim();
        let end = candidate + 1;
        while (end < lines.length && lines[end].trim()) end += 1;
        modelAnswer = text([firstModelLine, ...lines.slice(candidate + 1, end)].join('\n'), 2000);
        blockEnd = end;
      }
    }
    if (choiceType && options.length) {
      questions.push({
        type: declaredType === 'truefalse' || declaredType === 'صح وخطأ' || declaredType === 'صح أو غلط' ? 'truefalse' : 'mcq',
        question,
        options: options.slice(0, 8).map(option => text(option.text, 700)),
        optionLabels: options.slice(0, 8).map(option => text(option.label, 10)),
        answer: text(answer, 700),
        mark
      });
    } else {
      questions.push({
        type: declaredType === 'code' || declaredType === 'كود' ? 'code' : declaredType === 'fill' || declaredType === 'أكمل' ? 'fill' : 'essay',
        question,
        options: [],
        optionLabels: [],
        answer: '',
        modelAnswer,
        mark
      });
    }
    cursor = Math.max(blockEnd, markIndex + 1);
  }
  return questions.filter(item => item.question);
}
function normalizeAnswer(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[\)\.\-:：]/g, '').replace(/إ/g, 'أ').replace(/هـ/g, 'ه');
}

function mcqCorrect(question, chosenIndex) {
  const index = Number(chosenIndex);
  if (!Number.isInteger(index) || index < 0 || index >= question.options.length) return false;
  const chosen = question.options[index] || '';
  const label = question.optionLabels[index] || String(index + 1);
  const correct = String(question.answer || '').trim();
  if (!correct) return null;
  const answerToken = (correct.match(/^([A-Da-dأإابجدهـه]|[1-4])/) || [])[1] || '';
  const normalized = normalizeAnswer(correct);
  return normalized === normalizeAnswer(label)
    || normalized === normalizeAnswer(chosen)
    || normalized === String(index + 1)
    || (answerToken && normalizeAnswer(answerToken) === normalizeAnswer(label));
}

function portalResponse(data, attempts, records = {}) {
  const attendance = Array.isArray(records.attendance) ? records.attendance.slice(-120) : (Array.isArray(data.attendance) ? data.attendance.slice(-120) : []);
  const grades = Array.isArray(records.grades) ? records.grades.slice(-120) : (Array.isArray(data.grades) ? data.grades.slice(-120) : []);
  const rawHomeworks = Array.isArray(records.homeworks) ? records.homeworks.slice(-160) : (Array.isArray(data.homeworks) ? data.homeworks.slice(-160) : []);
  const recitations = Array.isArray(records.recitations) ? records.recitations.slice(-120) : (Array.isArray(data.recitations) ? data.recitations.slice(-120) : []);
  const allAssignments = Array.isArray(records.assignments) ? records.assignments : [];
  const assignments = allAssignments.slice(0, 250);
  const openHomeworkGrants = Array.isArray(records.homeworkGrants)
    ? records.homeworkGrants.filter(row => row.status === 'open' && !row.usedAt)
    : [];
  const openGrantByAssignment = new Map(openHomeworkGrants.map(row => [String(row.assignmentId), row]));
  const examAttempts = Array.isArray(attempts) ? attempts.slice(-120) : [];
  const results = normalizeUnifiedResults({ grades, examAttempts, homeworks: rawHomeworks, practicals: recitations });
  const homeworkSummary = homeworkMetrics(allAssignments, rawHomeworks);
  const gradingWeights = records.platformSettings?.gradingWeights || data.gradingWeights || {};
  const overall = configurableOverallAverage(results, gradingWeights);
  const paymentPeriod = periodFromMonthKey(cairoDateKey().slice(0,7));
  // Derive the account alert from data already loaded by studentRecords.
  const prices=records.platformSettings?.coursePrices||{};
  const price=resolveCoursePrice(prices,records.platformSettings?.coursePriceModes,data.grade,sameAcademicValue);
  const ledger=Array.isArray(records.monthlyPayments)?records.monthlyPayments:(Array.isArray(data.monthlyPayments)?data.monthlyPayments:[]);
  const periodRows=Array.isArray(records.currentPaymentPeriod)?records.currentPaymentPeriod:
    ledger.filter(row=>row.__periodTruncated||row.academicYear===paymentPeriod.academicYear&&row.month===paymentPeriod.monthName&&(!row.course||sameAcademicValue(row.course,data.grade)));
  const paymentAccountState={monthKey:cairoDateKey().slice(0,7),...resolvePaymentPeriod(periodRows,data.grade,sameAcademicValue,price).state};
  if(paymentAccountState.expectedAmount===0&&paymentAccountState.status==='unpaid'&&price.state==='free'&&!periodRows.some(hasLockedPayment))paymentAccountState.status='free';
  else if(paymentAccountState.expectedAmount===0&&paymentAccountState.status==='unpaid'&&!periodRows.some(hasLockedPayment))paymentAccountState.status='unconfigured';

  return {
    ...apiMetadata(),
    studentCode: text(data.studentCode || data.code, 40),
    name: text(data.studentName || data.name, 100),
    studentName: text(data.studentName || data.name, 100),
    grade: text(canonicalAcademicLabel(data.grade), 80),
    group: text(data.group, 100),
    groupId: text(data.groupId || data.scheduleId, 100),
    scheduleId: text(data.scheduleId || data.groupId, 100),
    month: text(data.month, 40),
    academicYear: text(data.academicYear, 20),
    term: text(data.term, 40),
    bookingCode: text(data.bookingCode, 40),
    approvalStatus: text(data.approvalStatus || data.status, 100),
    active: data.active !== false,
    contentAccessMode: ['full','from_joining','custom'].includes(data.contentAccessMode) ? data.contentAccessMode : 'from_joining',
    scheduleDays: text(data.scheduleDays, 100),
    scheduleStartTime: text(data.scheduleStartTime, 20),
    scheduleEndTime: text(data.scheduleEndTime, 20),
    attendanceCode: text(data.attendanceCode, 40),
    paymentAccountState,
    paid: paymentAccountState.status === 'paid',
    paymentDate: text(data.paymentDate, 40),
    notes: text(data.parentNotes, 1500),
    attendance,
    grades,
    homeworks: rawHomeworks.map(row => publicHomeworkProjection(row)),
    recitations,
    monthlyPayments: (() => {
      const groups=[];
      for(const row of ledger.filter(r=>!r.__periodTruncated).slice(-120)){
        let group=groups.find(g=>g.year===row.academicYear&&g.month===row.month&&sameAcademicValue(g.course,row.course||data.grade));
        if(!group){group={year:row.academicYear,month:row.month,course:row.course||data.grade,rows:[]};groups.push(group);}
        group.rows.push(row);
      }
      return groups.map(group=>{
        // Include unknown-course records when checking the same month.
        const period=Array.isArray(records.currentPaymentPeriod)&&group.year===paymentPeriod.academicYear&&group.month===paymentPeriod.monthName?
          records.currentPaymentPeriod:ledger.filter(r=>r.__periodTruncated||r.academicYear===group.year&&r.month===group.month);
        const current=group.year===paymentPeriod.academicYear&&group.month===paymentPeriod.monthName&&sameAcademicValue(group.course,data.grade);
        const {state,record}=resolvePaymentPeriod(period,group.course,sameAcademicValue,current?price:undefined);
        const row=record||group.rows[0];
        return {id:text(row.id||row.periodId,100),academicYear:text(group.year,30),month:text(group.month,40),
          course:text(group.course,100),...state,lastPaymentDate:text(row.lastPaymentDate,40)};
      });
    })(),
    assignments: assignments.map(row => ({
      ...publicAssignmentPayload(row, row.id),
      extraAttemptAvailable: openGrantByAssignment.has(String(row.id)),
      extraAttemptNumber: Math.max(0, Number(openGrantByAssignment.get(String(row.id))?.attemptNumber || 0))
    })),
    materials: (Array.isArray(records.materials) ? records.materials : []).slice(0, 120),
    motivation: {
      summaries: (Array.isArray(records.motivationSummaries) ? records.motivationSummaries : []).slice(0, 36).map(row => ({
        id: text(row.id || row.periodId, 100), academicYear: text(row.academicYear, 30), month: text(row.month, 40),
        totalPoints: Number(row.totalPoints || 0), transactionCount: Number(row.transactionCount || 0), lastReason: text(row.lastReason, 160)
      })),
      transactions: (Array.isArray(records.motivationTransactions) ? records.motivationTransactions : []).slice(0, 80).map(row => publicMotivationTransaction(row.id, row))
    },
    examAttempts,
    results,
    homeworkMetrics: homeworkSummary,
    gradingPolicy: {
      overallPercentage: overall.percentage,
      weights: overall.weights,
      typeAverages: overall.typeAverages
    }
  };
}

function requireApprovedStudent(data = {}) {
  if (!studentIsApproved(data)) throw new HttpsError('permission-denied', 'هذه الخدمة تتاح بعد قبول الحجز.');
  return data;
}

async function ensureUnifiedStudentAccess(studentSnap, requestedCode = '') {
  if (!studentSnap?.exists) throw new HttpsError('not-found', 'لم يتم العثور على الطالب بهذا الكود.');
  const raw = studentSnap.data() || {};
  const studentCode = normalizeCode(raw.studentCode || raw.code || requestedCode || studentSnap.id);
  if (!validLegacyOrStrongCode(studentCode)) throw new HttpsError('failed-precondition', 'كود الطالب المسجل غير صالح.');
  const oldParentCode = normalizeCode(raw.parentCode);
  const unified = { ...raw, id: studentCode, code: studentCode, studentCode, parentCode: studentCode };
  const portal = portalResponse(unified, []);
  const projection = { ...portal, studentCode, code: studentCode, parentCode: studentCode, active: raw.active !== false, updatedAt: FieldValue.serverTimestamp() };
  const batch = db.batch();
  batch.set(studentSnap.ref, { studentCode, code: studentCode, parentCode: studentCode, accessUnifiedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  batch.set(db.collection('student_portal').doc(cleanDocId(studentCode)), projection, { merge: true });
  batch.set(db.collection('parent_portal').doc(cleanDocId(studentCode)), projection, { merge: true });
  if (oldParentCode && oldParentCode !== studentCode) batch.delete(db.collection('parent_portal').doc(cleanDocId(oldParentCode)));
  await batch.commit();
  return unified;
}

async function getStudentPortalByCode(code) {
  const normalized = normalizeCode(code);
  if (!validLegacyOrStrongCode(normalized)) throw new HttpsError('invalid-argument', 'كود غير صالح.');
  const id = cleanDocId(normalized);
  const portalRef = db.collection('student_portal').doc(id);
  const portalSnap = await portalRef.get();
  if (portalSnap.exists) {
    const portal = portalSnap.data() || {};
    // student_portal is a compact access projection. Older admin releases did
    // not always refresh it when a student moved to another grade, so using it
    // as the only source could hide grade-scoped assignments. Reconcile it
    // with the canonical student row on every portal login and repair the
    // projection lazily without exposing the student collection to the client.
    let canonicalSnap = await db.collection('students').doc(id).get().catch(() => null);
    if (!canonicalSnap?.exists) {
      for (const field of ['studentCode', 'code', 'id']) {
        const match = await db.collection('students').where(field, '==', normalized).limit(1).get().catch(() => null);
        if (match && !match.empty) { canonicalSnap = match.docs[0]; break; }
      }
    }
    if (canonicalSnap && canonicalSnap.exists) {
      const canonicalRaw = canonicalSnap.data() || {};
      const alreadyUnified = normalizeCode(canonicalRaw.studentCode || canonicalRaw.code) === normalized
        && normalizeCode(canonicalRaw.parentCode) === normalized
        && Boolean(canonicalRaw.accessUnifiedAt);
      const canonical = alreadyUnified
        ? { ...canonicalRaw, id: normalized, code: normalized, studentCode: normalized, parentCode: normalized }
        : await ensureUnifiedStudentAccess(canonicalSnap, normalized);
      if (!studentCanOpenPortal(canonical)) throw new HttpsError('not-found', 'حساب الطالب غير نشط.');
      const current = { ...portal, ...canonical, grade: canonicalAcademicLabel(canonical.grade || portal.grade), studentCode: normalized, parentCode: normalized, code: normalized, id: normalized };
      const projection = {
        studentCode: normalized,
        code: normalized,
        parentCode: normalized,
        name: text(current.studentName || current.name, 100),
        studentName: text(current.studentName || current.name, 100),
        grade: text(canonicalAcademicLabel(current.grade), 80),
        group: text(current.group, 100),
        groupId: text(current.groupId || current.scheduleId, 100),
        scheduleId: text(current.scheduleId || current.groupId, 100),
        scheduleDays: text(current.scheduleDays, 100),
        scheduleStartTime: text(current.scheduleStartTime, 20),
        scheduleEndTime: text(current.scheduleEndTime, 20),
        month: text(current.month, 40),
        academicYear: text(current.academicYear, 20),
        term: text(current.term, 40),
        approvalStatus: text(current.approvalStatus || current.status, 100),
        active: current.active !== false
      };
      const needsRepair = Object.entries(projection).some(([key, value]) => String(portal[key] ?? '') !== String(value ?? ''));
      if (needsRepair) await portalRef.set({ ...projection, repairedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return { code: normalized, data: current };
    }
    if (!studentCanOpenPortal(portal)) throw new HttpsError('not-found', 'حساب الطالب غير نشط.');
    const legacyParentCode = normalizeCode(portal.parentCode);
    const repairedPortal = { ...portal, grade: canonicalAcademicLabel(portal.grade), studentCode: normalized, parentCode: normalized, code: normalized };
    const batch = db.batch();
    batch.set(portalRef, { ...repairedPortal, accessUnifiedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    batch.set(db.collection('parent_portal').doc(id), { ...repairedPortal, accessUnifiedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (legacyParentCode && legacyParentCode !== normalized) batch.delete(db.collection('parent_portal').doc(cleanDocId(legacyParentCode)));
    await batch.commit();
    return { code: normalized, data: repairedPortal };
  }
  // Older releases sometimes created the student record before the dedicated
  // portal document. Keep those real accounts working and repair them lazily.
  let studentSnap = await db.collection('students').doc(id).get();
  // Imported/older student rows may have a random Firestore document id even
  // though the code shown in the admin panel is valid. Resolve those records by
  // their stored code and repair the canonical portal document automatically.
  if (!studentSnap.exists) {
    for (const field of ['studentCode', 'code', 'id']) {
      const match = await db.collection('students').where(field, '==', normalized).limit(1).get().catch(() => null);
      if (match && !match.empty) { studentSnap = match.docs[0]; break; }
    }
  }
  if (!studentSnap.exists || !studentCanOpenPortal(studentSnap.data())) throw new HttpsError('not-found', 'لم يتم العثور على الطالب بهذا الكود.');
  const unified = await ensureUnifiedStudentAccess(studentSnap, normalized);
  const student = { ...unified, grade: canonicalAcademicLabel(unified.grade), studentCode: normalized, parentCode: normalized, code: normalized, id: normalized };
  const repaired = portalResponse(student, []);
  await portalRef.set({ ...repaired, parentCode: normalized, active: student.active !== false, repairedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { code: normalized, data: student };
}

async function getParentPortalByCode(code) {
  const normalized = normalizeCode(code);
  if (!validLegacyOrStrongCode(normalized)) throw new HttpsError('invalid-argument', 'كود غير صالح.');
  // Resolve the canonical student first. A legacy parent-only code is accepted
  // once so the account can be migrated without losing access; after repair the
  // student's single code opens both portals.
  let studentSnap = await db.collection('students').doc(cleanDocId(normalized)).get().catch(() => null);
  if (!studentSnap?.exists) {
    for (const field of ['studentCode', 'code', 'parentCode']) {
      const match = await db.collection('students').where(field, '==', normalized).limit(1).get().catch(() => null);
      if (match && !match.empty) { studentSnap = match.docs[0]; break; }
    }
  }
  if (!studentSnap?.exists) {
    const legacyPortal = await db.collection('parent_portal').doc(cleanDocId(normalized)).get().catch(() => null);
    const legacyStudentCode = normalizeCode(legacyPortal?.exists ? legacyPortal.data().studentCode : '');
    if (legacyStudentCode) studentSnap = await db.collection('students').doc(cleanDocId(legacyStudentCode)).get().catch(() => null);
    if (!studentSnap?.exists && legacyPortal?.exists && studentCanOpenPortal(legacyPortal.data())) {
      const portalStudentCode = legacyStudentCode || normalized;
      const repaired = { ...legacyPortal.data(), studentCode: portalStudentCode, code: portalStudentCode, parentCode: portalStudentCode };
      await db.collection('parent_portal').doc(cleanDocId(portalStudentCode)).set({ ...repaired, accessUnifiedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return { code: portalStudentCode, data: repaired };
    }
  }
  if (!studentSnap?.exists || !studentCanOpenPortal(studentSnap.data())) throw new HttpsError('not-found', 'لم يتم العثور على التقرير.');
  const rawStudent = studentSnap.data() || {};
  const storedCode = normalizeCode(rawStudent.studentCode || rawStudent.code || studentSnap.id);
  const alreadyUnified = normalizeCode(rawStudent.parentCode) === storedCode && Boolean(rawStudent.accessUnifiedAt);
  const student = alreadyUnified
    ? { ...rawStudent, id: storedCode, code: storedCode, studentCode: storedCode, parentCode: storedCode }
    : await ensureUnifiedStudentAccess(studentSnap, normalized);
  const studentCode = normalizeCode(student.studentCode || student.code);
  return { code: studentCode, data: { ...student, studentCode, parentCode: studentCode, code: studentCode } };
}

async function attemptSummaries(studentCode) {
  const parentRef = db.collection('student_attempts').doc(cleanDocId(studentCode));
  const [canonical,sub] = await Promise.all([
    db.collection('exam_attempts').where('studentCode','==',studentCode).limit(180).get(),
    parentRef.collection('attempts').orderBy('submittedAt', 'desc').limit(120).get().catch(() => null)
  ]);
  const summaries=(sub?.docs||[]).map(doc=>({id:doc.id,...doc.data()})),summaryById=new Map(summaries.map(row=>[row.id,row]));
  const official=(canonical?.docs||[]).map(doc=>{const row={id:doc.id,...doc.data()},mirror=summaryById.get(doc.id)||{};return {...mirror,...row,review:Array.isArray(row.answers)?row.answers.map(answer=>({question:answer.question,type:answer.type,answer:answer.answer,mark:answer.mark,awardedMark:answer.awardedMark,correct:answer.correct,...(mirror.answersRevealed===true?{correctAnswer:answer.correctAnswer}:{})})):mirror.review||[],answersRevealed:mirror.answersRevealed===true};});
  let attempts=[...official,...summaries.filter(row=>!official.some(item=>item.id===row.id||String(item.examId)===String(row.examId)))];
  if (!summaries.length) {
    const legacy = await parentRef.get();
    if(legacy.exists&&Array.isArray(legacy.data().attempts))attempts.push(...legacy.data().attempts.filter(row=>!official.some(item=>String(item.examId)===String(row.examId))));
  }
  return attempts.sort((a,b)=>String(b.submittedAt||'').localeCompare(String(a.submittedAt||''))).slice(0,120).map(a => ({
    id: text(a.id, 120),
    examId: text(a.examId, 100),
    examTitle: text(a.examTitle, 200),
    submittedAt: text(a.submittedAt, 60),
    reviewedAt: a.reviewedAt ? reportIso(a.reviewedAt) : '',
    assessmentMode: a.assessmentMode === 'paper' ? 'paper' : 'online',
    score: a.score === null || a.score === undefined ? null : Number(a.score),
    attemptNumber: Math.max(1, Number(a.attemptNumber || a.attemptSequence || 1)),
    autoScore: a.autoScore === null || a.autoScore === undefined ? null : Number(a.autoScore),
    maxScore: Number(a.maxScore || 100),
    review: Array.isArray(a.review) ? a.review.slice(0, 200).map(answer => ({
      question: text(answer.question, 1500),
      type: text(answer.type, 30),
      answer: String(answer.answer ?? ''),
      mark: Math.max(0.25, Number(answer.mark || 1)),
      awardedMark: answer.awardedMark === null || answer.awardedMark === undefined ? null : Number(answer.awardedMark),
      correct: answer.correct === true ? true : answer.correct === false ? false : null,
      ...(a.answersRevealed === true ? { correctAnswer: text(answer.correctAnswer, 4000) } : {})
    })) : [],
    answersRevealed: a.answersRevealed === true,
    needsManualReview: a.needsManualReview === true,
    status: text(a.status, 40)
  }));
}

function publicAssignmentPayload(data = {}, id = '') {
  const type = ['mcq', 'truefalse', 'code', 'text', 'file', 'multi'].includes(data.type) ? data.type : 'text';
  const questions = Array.isArray(data.questions) ? data.questions.slice(0, 100).map(question => ({
    type: ['mcq','truefalse','code','text','fill'].includes(question.type) ? question.type : 'text',
    question: text(question.question, 1500),
    mark: Math.max(0.25, Math.min(100, Number(question.mark || 1))),
    language: text(question.language, 40),
    starterCode: question.type === 'code' ? text(question.starterCode, 12000) : '',
    choices: ['mcq','truefalse'].includes(question.type) && Array.isArray(question.choices) ? question.choices.slice(0, 8).map(choice => text(choice, 700)) : []
  })) : [];
  return {
    id: text(id || data.id, 120),
    title: text(data.title, 200),
    description: text(data.description || data.desc, 3000),
    grade: text(canonicalAcademicLabel(data.grade), 80),
    group: text(data.group, 100),
    scheduleId: text(data.scheduleId || data.groupId, 100),
    academicYear: text(data.academicYear, 30),
    term: text(data.term, 40),
    lessonTitle: text(data.lessonTitle, 200),
    lessonNumber: text(data.lessonNumber, 30),
    type,
    submissionMode: type === 'file' && data.submissionMode === 'file' ? 'file' : 'download',
    dueDate: text(data.dueDate, 40),
    publishAt: text(data.publishAt, 60),
    submissionClosed: data.submissionClosed === true,
    fileUrl: safePublicUrl(data.fileUrl || data.url),
    fileName: text(data.fileName, 220),
    language: text(data.language, 40),
    starterCode: type === 'code' ? text(data.starterCode, 12000) : '',
    choices: (type === 'mcq' || type === 'truefalse') && Array.isArray(data.choices) ? data.choices.slice(0, 8).map(choice => text(choice, 700)) : [],
    questionCount: questions.length || Number(data.questionCount || 1),
    totalScore: questions.reduce((sum, question) => sum + question.mark, 0) || Number(data.totalScore || 1),
    questions
  };
}

const ACADEMIC_GRADE_QUERY_VALUES = Object.freeze({
  'أولى ثانوي بكالوريا': ['أولى ثانوي بكالوريا','اولي ثانوي بكالوريا','أولى ثانوي برمجة','اولي ثانوي برمجة','أولى ثانوي','اولي ثانوي'],
  'تانية ثانوي بكالوريا': ['تانية ثانوي بكالوريا','تانيه ثانوي بكالوريا','ثانية ثانوي بكالوريا','ثانيه ثانوي بكالوريا','تانية ثانوي','تانيه ثانوي','ثانية ثانوي','ثانيه ثانوي'],
  'أساسيات برمجة': ['أساسيات برمجة','اساسيات برمجة','أساسيات برمجه','اساسيات برمجه','أساسيات Python','اساسيات Python','تطبيقات ومراجعة','مبتدئين برمجة','مبتدئين برمجه','مبتدئين']
});

function academicGradeQueryValues(grade) {
  const canonical = canonicalAcademicLabel(grade);
  return [...new Set([...(ACADEMIC_GRADE_QUERY_VALUES[canonical] || [canonical]), 'كل المسارات', 'كل الصفوف', 'all'])].filter(Boolean).slice(0, 30);
}

async function targetedLearningDocs(collection, student, limit = 750) {
  const keys = academicAudienceKeysForStudent(student).slice(0, 10);
  const grades = academicGradeQueryValues(student.grade);
  const ref = db.collection(collection);
  const [targetedSnap, legacySnap] = await Promise.all([
    keys.length ? ref.where('audienceKeys', 'array-contains-any', keys).limit(limit).get() : Promise.resolve(null),
    grades.length ? ref.where('grade', 'in', grades).limit(limit).get() : Promise.resolve(null)
  ]);
  const rows = new Map();
  for (const snap of [targetedSnap, legacySnap]) {
    if (snap) snap.docs.forEach(doc => rows.set(doc.id, doc));
  }
  return [...rows.values()];
}

function contentAvailableAfterStudentJoined(item={},student={},atTime=Date.now()){
  const mode=['full','from_joining','custom'].includes(student.contentAccessMode)?student.contentAccessMode:'from_joining';
  if(mode==='full')return true;
  if(mode==='custom'&&Array.isArray(item.targetStudentCodes)&&item.targetStudentCodes.map(normalizeCode).includes(normalizeCode(student.studentCode||student.code||student.id)))return true;
  const joined=firestoreMillis(student.acceptedAt||student.activatedAt||student.enrolledAt||student.createdAt);
  if(joined>atTime)return false;
  if(!joined)return true;
  const published=firestoreMillis(item.publishAt||item.openAt||item.createdAt||item.updatedAt);
  if(published>0&&published>=joined-5*60*1000)return true;
  // A student who joins while a class assessment is still open must receive
  // it even if it was published before enrolment. Finished historic work stays
  // hidden, preserving the default from-joining policy.
  const today=cairoDateKey(new Date(atTime)),dueDate=String(item.dueDate||'').trim();
  if(/^\d{4}-\d{2}-\d{2}$/.test(dueDate)&&today<=dueDate&&assignmentIsReleased(item))return true;
  const now=atTime,openAt=scheduledTimeMillis(item.openAt),closeAt=scheduledTimeMillis(item.closeAt);
  if(closeAt>now&&(!openAt||openAt<=now)&&item.active!==false&&item.published!==false&&item.archived!==true)return true;
  return false;
}

async function assignmentsForStudent(student = {}) {
  const docs = await targetedLearningDocs('assignments', student);
  return docs
    .map(doc => ({ id: doc.id, ...doc.data() }))
    .filter(item => assignmentIsReleased(item) && learningTargetMatchesStudent(item, student) && contentAvailableAfterStudentJoined(item, student))
    .map(item => ({ ...item, submissionClosed: assignmentDueDatePassed(item, cairoDateKey(new Date())) }))
    .sort((a, b) => String(b.publishAt || b.createdAt || b.dueDate || '').localeCompare(String(a.publishAt || a.createdAt || a.dueDate || '')))
    .slice(0, 250);
}

async function materialsForStudent(student = {}) {
  const studentCode = normalizeCode(student.studentCode || student.code || student.id);
  const [docs, progressSnap] = await Promise.all([
    targetedLearningDocs('materials', student),
    studentCode ? db.collection('student_progress').doc(studentCode).collection('lectures').limit(500).get().catch(() => null) : Promise.resolve(null)
  ]);
  const progress = new Map((progressSnap?.docs || []).map(doc => [doc.id, doc.data() || {}]));
  return docs
    .filter(doc => reusableLearningContentIsVisible(doc.data() || {}) && learningTargetMatchesStudent(doc.data() || {}, student) && learningContentAccessAllowed(doc.data() || {}, student, 'materials'))
    .map(doc => studentResourcePayload(doc, 'material', progress.get(doc.id)))
    .sort((a, b) => Number(a.order || 0) - Number(b.order || 0) || String(a.title || '').localeCompare(String(b.title || ''), 'ar', { numeric:true }))
    .slice(0, 120);
}

async function studentRecords(studentCode, student = {}) {
  const normalized = normalizeCode(studentCode);
  const orderFields = {
    attendance: 'date',
    grades: 'date',
    homework_submissions: 'submittedAt',
    recitations: 'date',
    monthly_payments: 'updatedAt'
  };
  const load = async collection => {
    const base = db.collection(collection).where('studentCode', '==', normalized);
    // orderBy excludes legacy documents without updatedAt. Merge a bounded
    // unordered read for payment records so historical locks cannot disappear.
    if (collection === 'monthly_payments') {
      const [ordered, legacy] = await Promise.all([
        base.orderBy('updatedAt', 'desc').limit(160).get().catch(() => null),
        base.limit(160).get()
      ]);
      const rows = new Map();
      for (const snap of [legacy, ordered]) if (snap) for (const doc of snap.docs) rows.set(doc.id, { ...doc.data(), id: doc.id });
      const result=[...rows.values()];
      // A bounded history may omit a conflicting legacy record. Never treat it as complete.
      if(legacy?.size>=160||ordered?.size>=160)result.push({__periodTruncated:true});
      return result;
    }
    const ordered = await base.orderBy(orderFields[collection] || 'updatedAt', 'desc').limit(160).get().catch(() => null);
    const snap = ordered || await base.limit(160).get().catch(() => null);
    return snap ? snap.docs.map(doc => ({ id: doc.id, ...doc.data() })) : [];
  };
  // Attendance existed in several legacy schemas (studentCode/studentId/code).
  // Merge all matching rows by document id so every class date remains visible
  // after upgrading, without duplicating the same attendance record.
  const loadAttendance = async () => {
    const snapshots = await Promise.all(['studentCode','studentId','code'].map(field =>
      db.collection('attendance').where(field, '==', normalized).limit(240).get().catch(() => null)
    ));
    const rows = new Map();
    snapshots.filter(Boolean).forEach(snap => snap.docs.forEach(doc => rows.set(doc.id, { id: doc.id, ...doc.data() })));
    return [...rows.values()];
  };
  const [attendance, grades, homeworks, recitations, monthlyPayments, assignments, materials, platformSettingsSnap, homeworkGrantsSnap, motivationSummariesSnap, motivationTransactionsSnap] = await Promise.all([
    loadAttendance(), load('grades'), load('homework_submissions'), load('recitations'), load('monthly_payments'), assignmentsForStudent(student), materialsForStudent(student), db.collection('settings').doc('platform').get().catch(() => null), db.collection('homework_attempt_grants').where('studentCode', '==', normalized).where('status', '==', 'open').limit(30).get().catch(() => null), db.collection('motivation_monthly').where('studentCode', '==', normalized).limit(36).get().catch(() => null), db.collection('motivation_transactions').where('studentCode', '==', normalized).limit(80).get().catch(() => null)
  ]);
  // Only a truncated history needs an exact current-period lookup.
  let currentPaymentPeriod=null;
  if(monthlyPayments.some(row=>row.__periodTruncated)){
    const period=periodFromMonthKey(cairoDateKey().slice(0,7));
    currentPaymentPeriod=periodDocuments(await periodQuery(db,normalized,period.academicYear,period.monthName).get());
  }
  const byDate = rows => rows.sort((a, b) => String(a.date || a.submittedAt || a.createdAt || '').localeCompare(String(b.date || b.submittedAt || b.createdAt || '')));
  const motivationSummaries = motivationSummariesSnap ? motivationSummariesSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })).sort((a,b)=>firestoreMillis(b.updatedAt)-firestoreMillis(a.updatedAt)) : [];
  const motivationTransactions = motivationTransactionsSnap ? motivationTransactionsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })).sort((a,b)=>firestoreMillis(b.createdAt)-firestoreMillis(a.createdAt)) : [];
  return { attendance: byDate(attendance), grades: byDate(grades), homeworks: byDate(homeworks), recitations: byDate(recitations), currentPaymentPeriod, monthlyPayments: monthlyPayments.sort((a, b) => String(a.academicYear + a.month).localeCompare(String(b.academicYear + b.month))), assignments, materials, motivationSummaries, motivationTransactions, platformSettings: platformSettingsSnap?.exists ? platformSettingsSnap.data() : {}, homeworkGrants: homeworkGrantsSnap ? homeworkGrantsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })) : [] };
}

function publicSchedule(schedule = {}) {
  return {
    id: text(schedule.id, 100),
    name: text(schedule.name, 100),
    grade: text(canonicalAcademicLabel(schedule.grade), 80),
    days: text(schedule.days, 100),
    startTime: text(schedule.startTime, 20),
    endTime: text(schedule.endTime, 20),
    capacity: Math.max(0, Math.min(500, Number(schedule.capacity || 0))),
    availableSeats: schedule.availableSeats === null || schedule.availableSeats === undefined ? null : Math.max(0, Number(schedule.availableSeats) || 0)
  };
}

let bookingSchedulesCache;
exports.getPublicBookingSchedules = onCall(CALLABLE_OPTIONS, async request => {
  if (canLimitByVisitorNetwork) await rateLimit('public-booking-schedules-ip', requestIp(request), 120, 60_000);
  if (bookingSchedulesCache && bookingSchedulesCache.expiresAt > Date.now()) return bookingSchedulesCache.result;
  const result = db.collection('groups').limit(300).get().then(snapshot => ({
    schedules: snapshot.docs.filter(doc => doc.data().active !== false).map(doc => {
      const { id, name, grade, days, startTime, endTime } = publicSchedule({ ...doc.data(), id: doc.id });
      return { id, name, grade, days, startTime, endTime };
    }).filter(schedule => schedule.name && schedule.grade)
  }));
  bookingSchedulesCache = { result, expiresAt: Date.now() + 30_000 };
  try { return await result; }
  catch (error) {
    if (bookingSchedulesCache?.result === result) bookingSchedulesCache = null;
    throw error;
  }
});

function firestoreMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return Number(value.toMillis()) || 0;
  const millis = Date.parse(String(value));
  return Number.isFinite(millis) ? millis : 0;
}

function publicTransferRequest(item = {}) {
  return {
    id: text(item.id, 120),
    studentCode: text(item.studentCode, 40),
    studentName: text(item.studentName, 100),
    studentPhone: digits(item.studentPhone),
    parentPhone: digits(item.parentPhone),
    grade: text(item.grade, 80),
    currentGroup: text(item.currentGroup, 100),
    currentScheduleId: text(item.currentScheduleId, 100),
    targetGroup: text(item.targetGroup, 100),
    targetScheduleId: text(item.targetScheduleId, 100),
    targetScheduleDays: text(item.targetScheduleDays, 100),
    targetScheduleStartTime: text(item.targetScheduleStartTime, 20),
    targetScheduleEndTime: text(item.targetScheduleEndTime, 20),
    reason: text(item.reason, 800),
    teacherNote: text(item.teacherNote, 800),
    status: ['approved', 'rejected'].includes(item.status) ? item.status : 'pending',
    createdAt: firestoreMillis(item.createdAt) ? new Date(firestoreMillis(item.createdAt)).toISOString() : '',
    reviewedAt: firestoreMillis(item.reviewedAt) ? new Date(firestoreMillis(item.reviewedAt)).toISOString() : ''
  };
}

async function scheduleEnrollment(schedule, scheduleId, excludeStudentCode = '') {
  const groupName = text(schedule.name, 100);
  if (!groupName) return [];
  const snap = await db.collection('students').where('group', '==', groupName).limit(1000).get();
  return snap.docs.map(doc => ({ id: doc.id, ...doc.data() })).filter(student =>
    student.active !== false
    && normalizeCode(student.studentCode || student.id) !== normalizeCode(excludeStudentCode)
    && scheduleMatchesStudent(schedule, student)
    && (!student.scheduleId || text(student.scheduleId, 100) === scheduleId)
  );
}

exports.getPortalStudent = onCall(EXAM_ENTRY_OPTIONS, async request => {
  const code = normalizeCode(request.data && request.data.code);
  const mode = request.data && request.data.mode === 'parent' ? 'parent' : 'student';
  const includeTransfers = mode === 'student' && request.data?.includeTransfers === true;
  const resumedSession=request.data?.resumeOnly===true||request.data?.portalSessionToken!==undefined
    ? await requirePortalSession(request,code,[mode]) : null;
  if (resumedSession) await rateLimitStudentAction(`portal-${mode}`, code, request, 20, 3000, 60_000);
  else {
    if (!validLegacyOrStrongCode(code)) throw new HttpsError('invalid-argument', 'كود غير صالح.');
    if (canLimitByVisitorNetwork) {
      await rateLimit('portal-login-ip', requestIp(request), 120, 60_000);
      await rateLimit('portal-login-identity', code, 10, 60_000);
    } else {
      // Cloud Run may present the same proxy peer for many visitors.
      await rateLimitStudentAction('portal-login', code, request, 10, 3000, 60_000);
    }
  }
  const found = mode === 'parent' ? await getParentPortalByCode(code) : await getStudentPortalByCode(code);
  const studentCode = normalizeCode(found.data.studentCode || found.data.code);
  const canonicalFound = mode === 'parent' ? await getStudentPortalByCode(studentCode).catch(() => null) : null;
  const canonicalSnap = await db.collection('students').doc(cleanDocId(studentCode)).get().catch(() => null);
  const student = canonicalFound?.data || (canonicalSnap?.exists ? { ...found.data, ...canonicalSnap.data(), grade: canonicalAcademicLabel(canonicalSnap.data().grade || found.data.grade) } : found.data);
  let attendanceCode = text(student.attendanceCode, 40);
  if (!attendanceCode && canonicalSnap?.exists) {
    attendanceCode = randomAttendanceCode();
    const securityPatch = { attendanceCode, securitySchemaVersion: 63, securityMigratedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
    const securityBatch = db.batch();
    securityBatch.set(canonicalSnap.ref, securityPatch, { merge: true });
    securityBatch.set(db.collection('student_portal').doc(cleanDocId(studentCode)), securityPatch, { merge: true });
    securityBatch.set(db.collection('parent_portal').doc(cleanDocId(studentCode)), securityPatch, { merge: true });
    await securityBatch.commit();
  }
  const secureStudent = { ...student, attendanceCode };
  const approved = studentIsApproved(secureStudent);
  let attempts = [];
  let records = { attendance: [], grades: [], homeworks: [], recitations: [], monthlyPayments: [], assignments: [], materials: [] };
  let groupSnap = null;
  let transferSnap = null;
  let assignmentDocs = null;
  if (approved) {
    [attempts, records, groupSnap, transferSnap, assignmentDocs] = await Promise.all([
      attemptSummaries(studentCode),
      studentRecords(studentCode, secureStudent),
      includeTransfers ? db.collection('groups').limit(300).get().catch(() => null) : Promise.resolve(null),
      includeTransfers ? db.collection('student_transfer_requests').where('studentCode', '==', studentCode).limit(20).get().catch(() => null) : Promise.resolve(null),
      targetedLearningDocs('assignments', student).catch(() => null)
    ]);
  }
  const schedules = groupSnap ? groupSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }))
    .filter(item => scheduleMatchesStudent(item, secureStudent))
    .filter(item => secureStudent.scheduleId ? item.id !== secureStudent.scheduleId : !sameAcademicValue(item.name, secureStudent.group)) : [];
  const transferOptions = schedules.map(schedule => {
    const capacity = Math.max(0, Math.min(500, Number(schedule.capacity || 0)));
    if (!capacity) return publicSchedule({ ...schedule, availableSeats: null });
    const enrolledCount = Math.max(0, Number(schedule.enrolledCount || 0));
    return enrolledCount >= capacity ? null : publicSchedule({ ...schedule, capacity, availableSeats: capacity - enrolledCount });
  }).filter(Boolean).sort((a, b) => `${a.days} ${a.startTime}`.localeCompare(`${b.days} ${b.startTime}`, 'ar'));
  const requests = transferSnap ? transferSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => firestoreMillis(b.createdAt) - firestoreMillis(a.createdAt)) : [];
  const nextAssignment = assignmentDocs ? assignmentDocs.map(doc => ({ id: doc.id, ...doc.data() }))
    .filter(item => learningTargetMatchesStudent(item, secureStudent))
    .map(item => scheduledTimeMillis(item.publishAt)).filter(value => value > Date.now()).sort((a, b) => a - b)[0] || 0 : 0;
  const portalSession = resumedSession?{token:request.data.portalSessionToken,expiresAt:resumedSession.expiresAt.toMillis()}:await createPortalSession(studentCode, mode, request);
  let monthlyReport=null,monthlyReportError=false;
  if(approved&&mode==='student'){
    try{monthlyReport=await buildStudentMonthlyReport(secureStudent,cairoDateKey(new Date()).slice(0,7));}
    catch(_){monthlyReportError=true;}
  }
  return {
    ...portalResponse(secureStudent, attempts, records),
    accessStatus: approved ? 'approved' : 'pending',
    portalSessionToken: portalSession.token,
    portalSessionExpiresAt: portalSession.expiresAt,
    transferOptions,
    transferRequest: requests.length ? publicTransferRequest(requests[0]) : null,
    transferDataLoaded: includeTransfers,
    monthlyReport,
    monthlyReportError,
    nextAssignmentPublishAt: nextAssignment ? new Date(nextAssignment).toISOString() : ''
  };
});

exports.createStudentTransferRequest = onCall(CALLABLE_OPTIONS, async request => {
  const body = request.data || {};
  const studentCode = normalizeCode(body.studentCode);
  await requirePortalSession(request, studentCode, ['student']);
  await rateLimitPublic('student-transfer', studentCode, request, 3, 8, 60 * 60 * 1000);
  const found = await getStudentPortalByCode(studentCode);
  const canonicalSnap = await db.collection('students').doc(cleanDocId(studentCode)).get().catch(() => null);
  const student = canonicalSnap?.exists ? { ...found.data, ...canonicalSnap.data() } : found.data;
  requireApprovedStudent(student);
  const targetScheduleId = cleanDocId(text(body.targetScheduleId, 100));
  const reason = text(body.reason, 800);
  if (!targetScheduleId) throw new HttpsError('invalid-argument', 'اختر المجموعة المطلوب النقل إليها.');
  if (reason.length < 3) throw new HttpsError('invalid-argument', 'اكتب سبب طلب النقل باختصار.');
  const [targetSnap, existingSnap] = await Promise.all([
    db.collection('groups').doc(targetScheduleId).get(),
    db.collection('student_transfer_requests').where('studentCode', '==', studentCode).limit(20).get()
  ]);
  if (!targetSnap.exists || targetSnap.data().active === false) throw new HttpsError('not-found', 'المجموعة المطلوبة لم تعد متاحة.');
  const target = { id: targetSnap.id, ...targetSnap.data() };
  if (!scheduleMatchesStudent(target, student)) throw new HttpsError('permission-denied', 'هذه المجموعة ليست مخصصة لمسار الطالب أو الترم الحالي.');
  if ((student.scheduleId && target.id === student.scheduleId) || (!student.scheduleId && sameAcademicValue(target.name, student.group))) throw new HttpsError('already-exists', 'الطالب موجود بالفعل في هذه المجموعة.');
  if (existingSnap.docs.some(doc => doc.data().status === 'pending')) throw new HttpsError('already-exists', 'يوجد طلب نقل قيد المراجعة بالفعل.');
  const capacity = Math.max(0, Math.min(500, Number(target.capacity || 0)));
  if (capacity && Math.max(0, Number(target.enrolledCount || 0)) >= capacity) throw new HttpsError('resource-exhausted', 'اكتمل عدد الطلاب في هذه المجموعة.');
  const ref = db.collection('student_transfer_requests').doc();
  const payload = {
    id: ref.id,
    studentCode,
    studentName: text(student.studentName || student.name, 100),
    studentPhone: digits(student.studentPhone),
    parentPhone: digits(student.parentPhone),
    grade: text(student.grade, 80),
    academicYear: text(student.academicYear, 20),
    term: text(student.term, 40),
    currentGroup: text(student.group, 100),
    currentScheduleId: text(student.scheduleId, 100),
    targetGroup: text(target.name, 100),
    targetScheduleId: target.id,
    targetScheduleDays: text(target.days, 100),
    targetScheduleStartTime: text(target.startTime, 20),
    targetScheduleEndTime: text(target.endTime, 20),
    reason,
    status: 'pending',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  };
  await ref.create(payload);
  return publicTransferRequest({ ...payload, createdAt: new Date() });
});

exports.reviewStudentTransferRequest = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const requestId = cleanDocId(text(request.data?.requestId, 120));
  const action = request.data?.action === 'approve' ? 'approve' : request.data?.action === 'reject' ? 'reject' : '';
  const teacherNote = text(request.data?.teacherNote, 800);
  if (!requestId || !action) throw new HttpsError('invalid-argument', 'بيانات مراجعة طلب النقل غير مكتملة.');
  const requestRef = db.collection('student_transfer_requests').doc(requestId);
  const result = await db.runTransaction(async tx => {
    const transferSnap = await tx.get(requestRef);
    if (!transferSnap.exists) throw new HttpsError('not-found', 'طلب النقل غير موجود.');
    const transfer = { id: transferSnap.id, ...transferSnap.data() };
    if (transfer.status !== 'pending') throw new HttpsError('failed-precondition', 'تم التعامل مع طلب النقل بالفعل.');
    if (action === 'reject') {
      tx.update(requestRef, { status: 'rejected', teacherNote, reviewedBy: staff.email || staff.uid, reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      return { ...transfer, status: 'rejected', teacherNote, reviewedAt: new Date() };
    }
    const studentCode = normalizeCode(transfer.studentCode);
    const studentRef = db.collection('students').doc(cleanDocId(studentCode));
    const scheduleRef = db.collection('groups').doc(cleanDocId(transfer.targetScheduleId));
    const [studentSnap, scheduleSnap] = await Promise.all([tx.get(studentRef), tx.get(scheduleRef)]);
    if (!studentSnap.exists || studentSnap.data().active === false) throw new HttpsError('not-found', 'حساب الطالب غير موجود أو غير نشط.');
    if (!scheduleSnap.exists || scheduleSnap.data().active === false) throw new HttpsError('failed-precondition', 'المجموعة المطلوبة لم تعد متاحة.');
    const student = { id: studentSnap.id, ...studentSnap.data() };
    const schedule = { id: scheduleSnap.id, ...scheduleSnap.data() };
    if (!scheduleMatchesStudent(schedule, student)) throw new HttpsError('failed-precondition', 'المجموعة لم تعد مطابقة لمسار الطالب.');
    const capacity = Math.max(0, Math.min(500, Number(schedule.capacity || 0)));
    const enrolled = Math.max(0, Number(schedule.enrolledCount || 0));
    if (capacity && enrolled >= capacity) throw new HttpsError('resource-exhausted', 'اكتمل عدد الطلاب في المجموعة قبل اعتماد الطلب.');
    const patch = {
      group: text(schedule.name, 100),
      groupId: schedule.id,
      scheduleId: schedule.id,
      scheduleDays: text(schedule.days, 100),
      scheduleStartTime: text(schedule.startTime, 20),
      scheduleEndTime: text(schedule.endTime, 20),
      schedulePending: false,
      updatedAt: FieldValue.serverTimestamp()
    };
    const legacyParentCode = normalizeCode(student.parentCode);
    const parentCode = studentCode;
    tx.set(studentRef, { ...patch, parentCode }, { merge: true });
    tx.set(scheduleRef, { enrolledCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    const previousScheduleId = cleanDocId(text(student.scheduleId || student.groupId, 100));
    if (previousScheduleId && previousScheduleId !== schedule.id) {
      tx.set(db.collection('groups').doc(previousScheduleId), { enrolledCount: FieldValue.increment(-1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    tx.set(db.collection('student_portal').doc(cleanDocId(studentCode)), { ...patch, studentCode, parentCode }, { merge: true });
    tx.set(db.collection('parent_portal').doc(cleanDocId(parentCode)), { ...patch, studentCode, parentCode }, { merge: true });
    if (legacyParentCode && legacyParentCode !== parentCode) tx.delete(db.collection('parent_portal').doc(cleanDocId(legacyParentCode)));
    tx.set(db.collection('payments').doc(cleanDocId(studentCode)), { group: patch.group, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.update(requestRef, {
      status: 'approved',
      targetGroup: patch.group,
      targetScheduleDays: patch.scheduleDays,
      targetScheduleStartTime: patch.scheduleStartTime,
      targetScheduleEndTime: patch.scheduleEndTime,
      teacherNote,
      reviewedBy: staff.email || staff.uid,
      reviewedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return { ...transfer, status: 'approved', targetGroup: patch.group, teacherNote, reviewedAt: new Date() };
  });
  await db.collection('activityLog').add({ action: action === 'approve' ? 'تم اعتماد طلب نقل طالب' : 'تم رفض طلب نقل طالب', meta: { requestId, studentCode: result.studentCode, targetGroup: result.targetGroup }, actorUid: staff.uid, actorEmail: staff.email || '', createdAt: FieldValue.serverTimestamp() }).catch(() => {});
  return publicTransferRequest(result);
});

async function commitServerWrites(writes, chunkSize = 420) {
  for (let index = 0; index < writes.length; index += chunkSize) {
    const batch = db.batch();
    writes.slice(index, index + chunkSize).forEach(write => write(batch));
    await batch.commit();
  }
}

const { groupScheduleFields } = require('./lib/group-schedule');
exports.upsertGroupSchedule = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const body = request.data || {};
  const id = cleanDocId(text(body.id, 100));
  const name = text(body.name || body.group, 100);
  const previousName = text(body.previousName, 100);
  const grade = text(canonicalAcademicLabel(body.grade), 80);
  if (!id || !name || !isSupportedAcademicGrade(grade)) throw new HttpsError('invalid-argument', 'بيانات المجموعة غير مكتملة.');
  const groupRef = db.collection('groups').doc(id);
  const existing = await groupRef.get();
  let schedule;
  try { schedule = groupScheduleFields(body, existing.exists ? existing.data() : {}); }
  catch (error) { throw new HttpsError('invalid-argument', error.message); }
  const payload = {
    id, name, grade, ...schedule, active: body.active !== false,
    updatedAt: FieldValue.serverTimestamp(), updatedBy: staff.uid
  };
  const effectivePreviousName = previousName || (existing.exists ? text(existing.data().name, 100) : '');
  await groupRef.set({ ...payload, createdAt: existing.exists ? (existing.data().createdAt || FieldValue.serverTimestamp()) : FieldValue.serverTimestamp() }, { merge: true });

  const [studentsById, studentsByName, bookingsById] = await Promise.all([
    db.collection('students').where('scheduleId', '==', id).limit(1500).get().catch(() => null),
    effectivePreviousName && effectivePreviousName !== name ? db.collection('students').where('group', '==', effectivePreviousName).limit(1500).get().catch(() => null) : Promise.resolve(null),
    db.collection('bookings').where('scheduleId', '==', id).limit(500).get().catch(() => null)
  ]);
  const studentDocs = new Map();
  for (const snap of [studentsById, studentsByName]) if (snap) snap.docs.forEach(doc => studentDocs.set(doc.id, doc));
  const writes = [];
  for (const doc of studentDocs.values()) {
    const student = doc.data() || {};
    if (student.grade && !sameAcademicValue(student.grade, grade)) continue;
    const patch = { group: name, groupId: id, scheduleId: id, scheduleDays: payload.days, scheduleStartTime: payload.startTime, scheduleEndTime: payload.endTime, updatedAt: FieldValue.serverTimestamp() };
    const studentCode = normalizeCode(student.studentCode || doc.id);
    const legacyParentCode = normalizeCode(student.parentCode);
    const parentCode = studentCode;
    writes.push(batch => batch.set(doc.ref, { ...patch, parentCode }, { merge: true }));
    if (studentCode) writes.push(batch => batch.set(db.collection('student_portal').doc(cleanDocId(studentCode)), { ...patch, studentCode, parentCode }, { merge: true }));
    if (parentCode) writes.push(batch => batch.set(db.collection('parent_portal').doc(cleanDocId(parentCode)), { ...patch, studentCode, parentCode }, { merge: true }));
    if (legacyParentCode && legacyParentCode !== parentCode) writes.push(batch => batch.delete(db.collection('parent_portal').doc(cleanDocId(legacyParentCode))));
    if (studentCode) writes.push(batch => batch.set(db.collection('payments').doc(cleanDocId(studentCode)), { group: name, scheduleId: id, updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
  }
  if (bookingsById) bookingsById.docs.forEach(doc => writes.push(batch => batch.set(doc.ref, { group: name, scheduleId: id, scheduleDays: payload.days, scheduleStartTime: payload.startTime, scheduleEndTime: payload.endTime, updatedAt: FieldValue.serverTimestamp() }, { merge: true })));

  const targetCollections = ['assignments','exams','materials','questions','lectures','lecture_materials','assignments_v2','bank_questions','monthly_exams'];
  const targetSnaps = await Promise.all(targetCollections.flatMap(collection => [
    db.collection(collection).where('scheduleId', '==', id).limit(1000).get().catch(() => null),
    effectivePreviousName && effectivePreviousName !== name ? db.collection(collection).where('group', '==', effectivePreviousName).limit(1000).get().catch(() => null) : Promise.resolve(null)
  ]));
  targetCollections.forEach((collection, collectionIndex) => {
    const docs = new Map();
    for (const snap of [targetSnaps[collectionIndex * 2], targetSnaps[collectionIndex * 2 + 1]]) if (snap) snap.docs.forEach(doc => docs.set(doc.id, doc));
    docs.forEach(doc => {
      const current = doc.data() || {};
      if (current.grade && !sameAcademicValue(current.grade, grade)) return;
      const next = { ...current, group: name, groupId: id, scheduleId: id };
      writes.push(batch => batch.set(doc.ref, { group: name, groupId: id, scheduleId: id, audienceKeys: academicAudienceKeysForItem(next), updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
    });
  });
  if (writes.length) await commitServerWrites(writes);
  await serverActivity(staff, existing.exists ? 'تعديل مجموعة وتحديث الاستهداف' : 'إنشاء مجموعة', { groupId: id, name, affectedStudents: studentDocs.size });
  return { ...payload, updatedAt: new Date().toISOString(), affectedStudents: studentDocs.size };
});

const VERSIONED_CONTENT_COLLECTIONS = new Set(['assignments', 'exams', 'materials']);

function versionedContentStatus(collection, payload) {
  if (payload.archived === true) return 'archived';
  const now = Date.now();
  const opens = scheduledTimeMillis(payload.publishAt || payload.openAt);
  if (collection === 'assignments' && assignmentDueDatePassed(payload, cairoDateKey(new Date()))) return 'ended';
  const closes = scheduledTimeMillis(payload.closeAt || (/^\d{4}-\d{2}-\d{2}$/.test(String(payload.dueDate || '')) ? '' : payload.dueDate));
  if (opens && opens > now) return 'scheduled';
  if (closes && closes < now) return 'ended';
  if (payload.active === false || payload.published === false) return 'draft';
  return collection === 'materials' ? 'published' : 'open';
}

function contentQuestionsFingerprint(collection, value = {}) {
  const sensitive = collection === 'exams'
    ? { text: value.text || value.questionsText || '', questions: value.questions || [] }
    : collection === 'assignments' ? { type: value.type, questions: value.questions || [], choices: value.choices || [], correctIndex: value.correctIndex, modelAnswer: value.modelAnswer || '' } : {};
  return hash(JSON.stringify(sensitive));
}

exports.upsertVersionedContent = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const collection = text(request.data?.collection, 40);
  let input = request.data?.item && typeof request.data.item === 'object' ? request.data.item : {};
  if (!VERSIONED_CONTENT_COLLECTIONS.has(collection)) throw new HttpsError('invalid-argument', 'نوع المحتوى غير مدعوم.');
  if (collection === 'materials' && text(input.linkUrl, 2000)) {
    const linkUrl = safeGoogleDriveUrl(input.linkUrl);
    if (!linkUrl) throw new HttpsError('invalid-argument', 'رابط المحاضرة يجب أن يكون رابط Google Drive صحيحًا.');
    input = { ...input, linkUrl };
  }
  const id = cleanDocId(text(input.id, 120));
  if (!id) throw new HttpsError('invalid-argument', 'رقم المحتوى غير صالح.');
  if (collection === 'assignments' && Object.hasOwn(input, 'submissionMode')) {
    if (!['questions','download','file'].includes(input.submissionMode)
      || (input.submissionMode === 'file' && (input.type !== 'file' || !Number.isFinite(input.totalScore) || input.totalScore < 0.25 || input.totalScore > 10000))) {
      throw new HttpsError('invalid-argument', 'طريقة تسليم الواجب أو درجته غير صالحة.');
    }
  }
  if (jsonByteSize(input) > 900 * 1024) throw new HttpsError('invalid-argument', 'حجم بيانات المحتوى أكبر من الحد المسموح.');
  const ref = db.collection(collection).doc(id);
  // Explicit teacher recovery is exam/student/attempt scoped; no invented schedule history.
  if (request.data?.examRecoveryOnly === true) {
    const codes = request.data.reopenExpiredStudentCodes;
    if (collection !== 'exams' || !Array.isArray(codes) || !codes.length || codes.length > 25) throw new HttpsError('invalid-argument', 'حدد من 1 إلى 25 كود طالب لاستعادة جلساتهم المنتهية.');
    const studentCodes = [...new Set(codes.map(normalizeCode))];
    if (studentCodes.some(code => !validLegacyOrStrongCode(code))) throw new HttpsError('invalid-argument', 'أحد أكواد الطلاب غير صالح.');
    const recovered = await db.runTransaction(async tx => {
      const examSnap = await tx.get(ref);
      if (!examSnap.exists || examSnap.data().assessmentMode === 'paper' || !examIsOpen(examSnap.data())) throw new HttpsError('failed-precondition', 'يجب أن يكون الامتحان الإلكتروني متاحًا قبل تفويض الاستعادة.');
      const roots = studentCodes.map(code => db.collection('exam_sessions').doc(cleanDocId(`${id}_${code}`)));
      const rootSnaps = await Promise.all(roots.map(root => tx.get(root)));
      const activeRefs = rootSnaps.map((snap, i) => snap.exists && snap.data().activeSessionId ? db.collection('exam_sessions').doc(snap.data().activeSessionId) : roots[i]);
      const activeSnaps = await Promise.all(activeRefs.map(active => tx.get(active)));
      const locks = await Promise.all(roots.map(root => tx.get(db.collection('exam_locks').doc(root.id))));
      const grants = { ...(examSnap.data().examRecoveryGrants || {}) };
      for (let i = 0; i < studentCodes.length; i += 1) {
        const session = activeSnaps[i].exists ? activeSnaps[i].data() : null;
        const expiresAt = session?.expiresAt?.toMillis?.() || 0;
        if (locks[i].exists || !session || session.status !== 'started' || session.supersededBy || session.examId !== id || normalizeCode(session.studentCode) !== studentCodes[i] || !expiresAt || expiresAt >= Date.now()) throw new HttpsError('failed-precondition', 'الاستعادة متاحة فقط لجلسات منتهية لم يتم تسليمها. لم يُطبق أي تفويض.');
        grants[studentCodes[i]] = { sessionId: activeRefs[i].id, authorizedAt: FieldValue.serverTimestamp(), authorizedBy: staff.uid };
      }
      tx.set(ref, { examRecoveryGrants: grants, updatedAt: FieldValue.serverTimestamp(), updatedBy: staff.uid }, { merge: true });
      return { id, collection, recoveryAuthorized: studentCodes.length };
    });
    console.info('exam-recovery-authorized', { count: recovered.recoveryAuthorized });
    return recovered;
  }
  // Recovery grants may only be written by the dedicated authorized branch above.
  input = { ...input };
  delete input.examRecoveryGrants;
  // Image ownership and replacement are handled only by the transactional
  // summary-image callable. A stale content editor must not restore an old path.
  delete input.summaryImagePath;
  delete input.summaryImageUpdatedAt;
  delete input.summaryImageUpdatedBy;
  const activitySnap = collection === 'assignments'
    ? await db.collection('homework_submissions').where('assignmentId', '==', id).limit(1).get()
    : collection === 'exams' ? await db.collection('exam_attempts').where('examId', '==', id).limit(1).get() : null;
  const sessionSnap=collection==='exams'?await db.collection('exam_sessions').where('examId','==',id).limit(1).get():null;
  const hasStudentActivity = !!activitySnap && !activitySnap.empty || !!sessionSnap && !sessionSnap.empty;
  const result = await db.runTransaction(async tx => {
    const currentSnap = await tx.get(ref);
    const current = currentSnap.exists ? currentSnap.data() : {};
    const oldFingerprint = contentQuestionsFingerprint(collection, current);
    const newFingerprint = contentQuestionsFingerprint(collection, { ...current, ...input });
    const questionChanged = currentSnap.exists && oldFingerprint !== newFingerprint;
    const currentVersion = Math.max(1, Number(current.version || 1));
    const nextVersion = questionChanged ? currentVersion + 1 : currentVersion;

    const nextOpenAt = Object.prototype.hasOwnProperty.call(input, 'openAt')
      ? input.openAt
      : current.openAt;
    const nextCloseAt = Object.prototype.hasOwnProperty.call(input, 'closeAt')
      ? input.closeAt
      : current.closeAt;

    const scheduleChanged = collection === 'exams'
      && currentSnap.exists
      && (
        scheduledTimeMillis(current.openAt) !== scheduledTimeMillis(nextOpenAt)
        || scheduledTimeMillis(current.closeAt) !== scheduledTimeMillis(nextCloseAt)
      );

    const currentScheduleRevision = Math.max(
      0,
      Number(current.scheduleRevision || 0)
    );

    const nextScheduleRevision = collection === 'exams'
      ? currentScheduleRevision + (scheduleChanged ? 1 : 0)
      : currentScheduleRevision;
    if (currentSnap.exists && questionChanged) {
      const versionRef = db.collection('assessment_versions').doc(cleanDocId(`${collection}_${id}_v${currentVersion}`));
      tx.set(versionRef, {
        id: versionRef.id,
        collection,
        contentId: id,
        version: currentVersion,
        snapshot: current,
        preservedBecauseStudentActivity: hasStudentActivity,
        supersededByVersion: nextVersion,
        createdAt: FieldValue.serverTimestamp(),
        createdBy: staff.email || staff.uid
      });
    }
    const scheduleId = text(Object.hasOwn(input,'scheduleId')?input.scheduleId:Object.hasOwn(input,'groupId')?input.groupId:current.scheduleId||current.groupId,100);
    const assessment=collection==='assignments'||collection==='exams';
    const rawTargets=assessment?(Object.hasOwn(input,'targetStudentCodes')?input.targetStudentCodes:current.targetStudentCodes||[]):[];
    if(!Array.isArray(rawTargets)||rawTargets.length>500||rawTargets.some(code=>!validLegacyOrStrongCode(normalizeCode(code))))throw new HttpsError('invalid-argument','قائمة الطلاب المستهدفين غير صالحة؛ اختر حتى 500 طالب.');
    const targetStudentCodes=[...new Set(rawTargets.map(normalizeCode))];
    const targetingMode=Object.hasOwn(input,'targetingMode')?input.targetingMode:targetStudentCodes.length?'students':'class';
    if(assessment&&(!['class','students'].includes(targetingMode)||targetingMode==='students'&&!targetStudentCodes.length||targetingMode==='class'&&targetStudentCodes.length))throw new HttpsError('invalid-argument','حدد الطلاب أو اختر الصف/المجموعة؛ لن ينشر التقييم بقائمة فارغة.');
    const audienceFingerprint=row=>JSON.stringify([row.targetStudentCodes?.length?'students':'class',[...new Set((row.targetStudentCodes||[]).map(normalizeCode))].sort(),canonicalAcademicLabel(row.grade||'كل المسارات'),String(row.scheduleId||row.groupId||''),row.scheduleId||row.groupId?'':String(row.group||'كل المجموعات'),row.academicYear||'',row.term||'']);
    if(assessment&&hasStudentActivity&&audienceFingerprint(current)!==audienceFingerprint({...current,...input,targetStudentCodes}))throw new HttpsError('failed-precondition','لا يمكن تغيير الطلاب أو الصف بعد بدء التقييم أو وجود تسليمات؛ أنشئ تقييمًا جديدًا.');
    const payload = {
      ...input,
      id,
      ...(collection === 'exams'
        ? {
            scheduleRevision: nextScheduleRevision,
            scheduleChangedAt: scheduleChanged
              ? FieldValue.serverTimestamp()
              : (current.scheduleChangedAt || FieldValue.delete())
          }
        : {}),
      grade: canonicalAcademicLabel(Object.hasOwn(input,'grade')?input.grade:current.grade||''),
      groupId: scheduleId,
      scheduleId,
      targetStudentCodes,
      ...(assessment?{targetingMode}:{}),
      version: nextVersion,
      previousVersion: questionChanged ? currentVersion : Number(current.previousVersion || 0),
      audienceKeys: collection === 'materials' || collection === 'assignments' || collection === 'exams' ? academicAudienceKeysForItem({ ...current, ...input, scheduleId, groupId: scheduleId, targetStudentCodes }) : [],
      archived: false,
      archivedAt: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: staff.email || staff.uid
    };
    payload.lifecycleStatus = versionedContentStatus(collection, payload);
    if (!currentSnap.exists) payload.createdAt = FieldValue.serverTimestamp();
    tx.set(ref, payload, { merge: true });
    return { ...input, id, version: nextVersion, previousVersion: payload.previousVersion, lifecycleStatus: payload.lifecycleStatus, hasStudentActivity, versionCreated: questionChanged };
  });
  await serverActivity(staff, result.versionCreated ? 'تعديل محتوى مع حفظ نسخة تاريخية' : 'حفظ محتوى', { collection, id, version: result.version, hasStudentActivity });
  return { ...result, updatedAt: new Date().toISOString() };
});

exports.getHomeworkAdminWorkspace = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin']);
  await rateLimit('admin-homework-workspace', staff.uid, 120, 60 * 1000);
  const assignmentId = cleanDocId(text(request.data?.assignmentId, 120));
  if (!assignmentId) {
    const snapshot = await fetchAllCollectionDocuments('assignments');
    return snapshot.docs.map(doc => {
      const row = doc.data() || {};
      return { id: doc.id, title: text(row.title, 200), lessonTitle: text(row.lessonTitle, 200), lessonNumber: text(row.lessonNumber, 30), grade: text(canonicalAcademicLabel(row.grade), 80), group: text(row.group, 100), targetStudentCodes: Array.isArray(row.targetStudentCodes) ? row.targetStudentCodes.slice(0, 500).map(normalizeCode) : [], questionCount: Number(row.questionCount || (Array.isArray(row.questions) ? row.questions.length : 1)), totalScore: Number(row.totalScore || 1), dueDate: text(row.dueDate, 40), publishAt: text(row.publishAt, 60), lifecycleStatus: text(row.lifecycleStatus, 30), active: row.active !== false, archived: row.archived === true, updatedAt: row.updatedAt || row.createdAt || '' };
    }).sort((a,b)=>String(b.updatedAt||b.publishAt||'').localeCompare(String(a.updatedAt||a.publishAt||''))).slice(0,500);
  }
  const assignmentSnap = await db.collection('assignments').doc(assignmentId).get();
  if (!assignmentSnap.exists) throw new HttpsError('not-found', 'الواجب غير موجود.');
  const assignment = { id: assignmentSnap.id, ...assignmentSnap.data() };
  const [studentsSnap, submissionsSnap] = await Promise.all([
    fetchAllCollectionDocuments('students', query => query.where('active', '==', true)),
    fetchAllCollectionDocuments('homework_submissions', query => query.where('assignmentId', '==', assignmentId))
  ]);
  const submissionByStudent = new Map();
  submissionsSnap.docs.forEach(doc => { const row={id:doc.id,...doc.data()},code=normalizeCode(row.studentCode);if(code&&!submissionByStudent.has(code))submissionByStudent.set(code,row); });
  const students = studentsSnap.docs.map(doc => ({ id:doc.id,...doc.data() })).filter(student => learningTargetMatchesStudent(assignment, student)).map(student => {
    const studentCode=normalizeCode(student.studentCode||student.code||student.id),submission=submissionByStudent.get(studentCode)||null;
    return { studentCode, name:text(student.studentName||student.name,100), grade:text(canonicalAcademicLabel(student.grade),80), group:text(student.group,100), submission };
  });
  return { assignment, students };
});

const homeworkReminders=require('./lib/homework-reminders').createHomeworkReminders({
  db,Timestamp,HttpsError,
  fetchStudents:async()=>{const snap=await fetchAllCollectionDocuments('students');return snap.docs.map(doc=>({...doc.data(),id:doc.id}));},
  fetchSubmissions:async assignmentId=>{const snap=await fetchAllCollectionDocuments('homework_submissions',q=>q.where('assignmentId','==',assignmentId));return snap.docs.map(doc=>doc.data());},
  canAccess:(assignment,student)=>contentAvailableAfterStudentJoined(assignment,student)&&learningContentAccessAllowed(assignment,student,'assignments')
});
exports.remindMissingHomeworkAdmin = onCall({...CALLABLE_OPTIONS,timeoutSeconds:120},async request=>{
  const staff=await requireStaff(request,['admin']);
  await rateLimit('remind-missing-homework',staff.uid,12,60*60*1000);
  const assignmentId=String(request.data?.assignmentId||'').trim();
  if(!assignmentId||assignmentId.length>120||/[\\/#?\[\]]/.test(assignmentId))throw new HttpsError('invalid-argument','اختر واجبًا صحيحًا.');
  return homeworkReminders(assignmentId,staff);
});

exports.archiveContentItem = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const collection = text(request.data?.collection, 40);
  const id = cleanDocId(text(request.data?.id, 120));
  const reason = text(request.data?.reason, 500) || 'أرشفة من لوحة الإدارة';
  if (!VERSIONED_CONTENT_COLLECTIONS.has(collection) || !id) throw new HttpsError('invalid-argument', 'بيانات الأرشفة غير مكتملة.');
  const ref = db.collection(collection).doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'العنصر غير موجود.');
  const cleanupRequested = request.data?.cleanupStorage === true && !!text(snap.data().filePath || snap.data().path, 500);
  await ref.set({
    archived: true,
    active: false,
    published: false,
    lifecycleStatus: 'archived',
    archiveReason: reason,
    archivedBy: staff.email || staff.uid,
    archivedAt: FieldValue.serverTimestamp(),
    storageCleanupEligibleAt: cleanupRequested ? Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000) : FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  await serverActivity(staff, 'أرشفة محتوى', { collection, id, reason, cleanupRequested });
  return { ok: true, collection, id, archived: true, cleanupRequested };
});

exports.getAdminCollectionPage = onCall(CALLABLE_OPTIONS, async request => {
  await requireStaff(request);
  const collection = text(request.data?.collection, 60);
  const allowed = new Set(['students','bookings','assignments','exams','materials','homework_submissions','exam_attempts','grades','attendance','recitations','student_transfer_requests','class_sessions','student_notes']);
  if (!allowed.has(collection)) throw new HttpsError('invalid-argument', 'القائمة المطلوبة غير مدعومة.');
  const pageSize = Math.max(10, Math.min(100, Number(request.data?.pageSize || 50)));
  const orderField = ['students','assignments','exams','materials'].includes(collection) ? 'updatedAt' : collection === 'attendance' || collection === 'grades' || collection === 'recitations' || collection === 'class_sessions' ? 'date' : collection === 'bookings' || collection === 'student_transfer_requests' || collection === 'student_notes' ? 'createdAt' : 'submittedAt';
  let query = db.collection(collection);
  const filters = request.data?.filters && typeof request.data.filters === 'object' ? request.data.filters : {};
  for (const field of ['studentCode','grade','group','status','assignmentId','examId']) {
    const value = text(filters[field], 120);
    if (value) query = query.where(field, '==', field === 'studentCode' ? normalizeCode(value) : value);
  }
  query = query.orderBy(orderField, 'desc').orderBy(FieldPath.documentId(), 'desc');
  const cursor = request.data?.cursor;
  if (cursor?.orderValue !== undefined && cursor?.id) {
    let orderValue;
    try { orderValue=restoreOrderValue(cursor.orderValue,CursorTimestamp); }
    catch (_) { throw new HttpsError('invalid-argument','Invalid pagination cursor.'); }
    query=query.startAfter(orderValue,cursor.id);
  }
  const snap = await query.limit(pageSize).get();
  const rows = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  const last = snap.docs[snap.docs.length - 1];
  return {
    rows,
    nextCursor: last && snap.size === pageSize ? { orderValue: encodeOrderValue(last.get(orderField) || ''), id: last.id } : null,
    orderBy: `${orderField} desc`,
    pageSize
  };
});

const {paymentRows:adminStudentPaymentRows}=require('./lib/admin-student-payment');
exports.getStudentRosterRecordsAdmin = onCall(CALLABLE_OPTIONS,async request=>{
  await requireStaff(request);
  if(!Array.isArray(request.data?.codes)||request.data.codes.length>100)throw new HttpsError('invalid-argument','قائمة غير صالحة.');
  const codes=[...new Set(request.data.codes.map(normalizeCode).filter(Boolean))];
  if(!codes.length)return {rows:[],missing:[]};
  const docs=await db.getAll(...codes.map(code=>db.collection('students').doc(cleanDocId(code))));
  const rows=[],missing=[];
  for(let i=0;i<codes.length;i++){
    let doc=docs[i];
    if(!doc.exists){const match=await db.collection('students').where('studentCode','==',codes[i]).limit(1).get();doc=match.docs[0];}
    if(doc?.exists)rows.push({...doc.data(),id:doc.id});else missing.push(codes[i]);
  }
  return {rows,missing};
});
exports.getStudentPaymentStatusesAdmin = onCall(CALLABLE_OPTIONS,async request=>{
  await requireStaff(request);
  const {academicYear:year,month,students}=request.data||{};
  if(!validPaymentAcademicYear(year)||!PAYMENT_MONTH_NAMES.includes(month)||!Array.isArray(students)||students.length>100)
    throw new HttpsError('invalid-argument','فترة الدفع أو قائمة الطلاب غير صالحة.');
  const ids=[...new Set(students.map(s=>normalizeCode(s.studentCode)).filter(Boolean))];
  if(!ids.length)return {rows:[]};
  const docs=await db.getAll(...ids.map(id=>db.collection('students').doc(cleanDocId(id))));
  const records=[];
  for(let i=0;i<docs.length;i++){
    let doc=docs[i];
    if(!doc.exists){const match=await db.collection('students').where('studentCode','==',ids[i]).limit(1).get();doc=match.docs[0];}
    if(doc?.exists)records.push({...doc.data(),id:doc.id});
  }
  return {rows:await adminStudentPaymentRows({db,students:records,year,month,periodId:paymentPeriodId,canonical:canonicalAcademicLabel})};
});
exports.searchStudentsAdmin = onCall(CALLABLE_OPTIONS, async request => {
  const staff=await requireStaff(request);
  await rateLimit('admin-student-search',staff.uid,180,60000);
  const body=request.data||{},raw=text(body.query,100).trim(),paged=body.paged===true;
  const grade=text(canonicalAcademicLabel(body.grade),80),scheduleId=text(body.scheduleId,100);
  const studentYear=text(body.studentYear,30),term=text(body.term,40);
  const filter=['paid','unpaid','partial'].includes(body.paymentStatus)?body.paymentStatus:'all';
  const year=text(body.academicYear,30),month=text(body.month,40),valid=validPaymentAcademicYear(year)&&PAYMENT_MONTH_NAMES.includes(month);
  if((!paged&&raw.length<2)||(filter!=='all'&&!valid))throw new HttpsError('invalid-argument','اختر البحث وفترة الدفع الصحيحة.');
  const nameKey=studentNameKey(raw),normalized=normalizeCode(raw),phone=digits(raw);
  const scope=hash([raw,grade,scheduleId,filter,year,month,studentYear,term].join('|')).slice(0,24);
  let cursor=null;
  if(body.cursor){
    try{cursor=JSON.parse(Buffer.from(text(body.cursor,1500),'base64url').toString());}catch(_){throw new HttpsError('invalid-argument','صفحة البحث غير صالحة.');}
    if(cursor.scope!==scope||typeof cursor.id!=='string'||cursor.id.includes('/')||cursor.id.length>150)throw new HttpsError('invalid-argument','صفحة البحث غير صالحة.');
  }
  let query=db.collection('students');
  if(raw.length>=2&&nameKey){
    query=query.orderBy('nameKey').orderBy(FieldPath.documentId()).startAt(nameKey).endAt(nameKey+'\uf8ff');
    if(cursor)query=query.startAfter(cursor.nameKey,cursor.id);
  }else{
    query=query.orderBy(FieldPath.documentId());if(cursor)query=query.startAfter(cursor.id);
  }
  const size=50,snap=await query.limit(size+1).get(),docs=snap.docs.slice(0,size),rows=new Map(docs.map(d=>[d.id,{id:d.id,...d.data()}]));
  let incompleteExact=false;
  if(!cursor&&raw.length>=2){
    const exact=[];
    if(validLegacyOrStrongCode(normalized))exact.push(db.collection('students').where('studentCode','==',normalized).limit(101).get());
    if(phone.length>=7)for(const field of ['parentPhone','studentPhone'])exact.push(db.collection('students').where(field,'==',phone).limit(101).get());
    for(const result of await Promise.all(exact)){if(result.size>100)incompleteExact=true;for(const d of result.docs.slice(0,100))rows.set(d.id,{id:d.id,...d.data()});}
  }
  const candidates=[...rows.values()].filter(row=>studentIsEnrolled(row)&&(!grade||sameAcademicValue(row.grade,grade))&&(!scheduleId||String(row.scheduleId||row.groupId||'')===scheduleId)&&
    (!studentYear||studentYear==='all'||row.academicYear===studentYear)&&(!term||term==='all'||row.term===term));
  const statuses=valid?await adminStudentPaymentRows({db,students:candidates,year,month,periodId:paymentPeriodId,canonical:canonicalAcademicLabel}):[];
  const byCode=new Map(statuses.map(r=>[r.studentCode,r]));
  const {matchesPaymentFilter}=require('./lib/student-search-payment');
  const result=candidates.map(row=>{
    const code=text(row.studentCode||row.code||row.id,40),status=byCode.get(code)?.status||null;
    return {studentCode:code,studentName:text(row.studentName||row.name,100),parentPhone:digits(row.parentPhone),studentPhone:digits(row.studentPhone),
      grade:text(canonicalAcademicLabel(row.grade),80),group:text(row.group,100),scheduleId:text(row.scheduleId||row.groupId,100),
      active:row.active!==false,academicYear:text(row.academicYear,30),term:text(row.term,40),paymentStatus:status,_paymentPeriod:valid?year+'|'+month:''};
  }).filter(row=>matchesPaymentFilter(row.paymentStatus,filter));
  const last=docs.at(-1),nextCursor=snap.size>size&&last?Buffer.from(JSON.stringify({scope,id:last.id,nameKey:last.data().nameKey||''})).toString('base64url'):null;
  return paged?{rows:result,nextCursor,incompleteExact}:result.slice(0,50);
});

exports.getStudentAdminProfile = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin']);
  await rateLimit('admin-student-profile', staff.uid, 180, 60 * 1000);
  const studentCode = normalizeCode(request.data?.studentCode), academicYear = text(request.data?.academicYear,30), month = text(request.data?.month,40);
  if (!validLegacyOrStrongCode(studentCode)) throw new HttpsError('invalid-argument','كود الطالب غير صالح.');
  const found = await getStudentPortalByCode(studentCode),periodKey=academicYear&&month?leaderboardPeriod(academicYear,month).monthKey:cairoDateKey().slice(0,7);
  const motivationPeriod=periodFromMonthKey(periodKey);
  const motivationPeriodKey=motivationPeriodId(studentCode,motivationPeriod.academicYear,motivationPeriod.monthName);
  const [source,notesSnap,ranking,motivationTransactionsSnap,reportDeliveriesSnap]=await Promise.all([
    loadStudentMonthlyReportSource(found.data,{monthKeys:[periodKey]}),
    db.collection('student_notes').where('studentCode','==',studentCode).orderBy('createdAt','desc').limit(80).get().catch(()=>null),
    studentReportRanking(found.data,periodKey).catch(()=>null),
    db.collection('motivation_transactions').where('periodId','==',motivationPeriodKey).limit(80).get().catch(()=>null),
    db.collection('parent_report_deliveries').where('studentCode','==',studentCode).limit(80).get().catch(()=>null)
  ]);
  // This callable is Admin-only. Keep the public portal projection safe, then
  // restore the contact/edit fields that the Admin student file is expected to show.
  const student={
    studentCode,
    name:text(found.data.studentName||found.data.name,100),
    studentName:text(found.data.studentName||found.data.name,100),
    grade:text(canonicalAcademicLabel(found.data.grade),80),
    group:text(found.data.group,100),
    scheduleId:text(found.data.scheduleId||found.data.groupId,120),
    groupId:text(found.data.groupId||found.data.scheduleId,120),
    active:found.data.active!==false,
    academicYear:text(found.data.academicYear,30),
    term:text(found.data.term,40),
    studentPhone:digits(found.data.studentPhone),
    parentPhone:digits(found.data.parentPhone),
    notes:text(found.data.notes,3000)
  };
  const monthlyReport=calculateMonthlyReport(monthlyReportInput(found.data,source,periodKey));
  if(ranking)monthlyReport.motivation={...(monthlyReport.motivation||{}),...ranking};
  const motivationTransactions=motivationTransactionsSnap?motivationTransactionsSnap.docs.map(doc=>publicMotivationTransaction(doc.id,doc.data())).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))):[];
  const reportDeliveries=reportDeliveriesSnap?reportDeliveriesSnap.docs.map(doc=>({id:doc.id,...doc.data()})).sort((a,b)=>firestoreMillis(b.createdAt)-firestoreMillis(a.createdAt)):[];
  return { student, period:{academicYear,month,monthKey:periodKey}, monthlyReport, attendance:monthlyReport.attendance.rows, grades:monthlyReport.results.rows, results:monthlyReport.results.rows, examAttempts:monthlyReport.results.rows, homeworks:monthlyReport.homework.rows, lectures:monthlyReport.study.rows, recitations:monthlyReport.practical.rows, monthlyPayments:source.payments, motivationSummaries:source.motivation, motivationTransactions, reportDeliveries, privateNotes:notesSnap?notesSnap.docs.map(doc=>({id:doc.id,...doc.data()})):[] };
});

exports.recordParentReportDeliveryAdmin = onCall(CALLABLE_OPTIONS, async request => {
  const staff=await requireStaff(request,['admin']);
  const studentCode=normalizeCode(request.data?.studentCode),monthKey=text(request.data?.monthKey,7),deliveryMode=text(request.data?.deliveryMode,40),requestId=text(request.data?.requestId,100);
  if(!validLegacyOrStrongCode(studentCode)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)||!['whatsapp-opened','system-share-opened'].includes(deliveryMode)||!/^report-[a-zA-Z0-9.-]{8,100}$/.test(requestId))throw new HttpsError('invalid-argument','بيانات إرسال التقرير غير مكتملة.');
  const found=await getStudentPortalByCode(studentCode),record={studentCode,studentName:text(found.data.studentName||found.data.name,100),monthKey,channel:'whatsapp',deliveryMode,recipientPhone:digits(found.data.parentPhone),createdByUid:staff.uid,createdByEmail:staff.email||'',createdAt:FieldValue.serverTimestamp()};
  const ref=db.collection('parent_report_deliveries').doc(hash(`${studentCode}:${requestId}`).slice(0,48));
  try{await ref.create(record);}catch(error){if(error?.code===6||error?.code==='already-exists')return {ok:true,id:ref.id,duplicate:true};throw error;}
  await serverActivity(staff,'تجهيز تقرير ولي الأمر',{studentCode,monthKey,channel:'whatsapp',deliveryMode});
  return {ok:true,id:ref.id};
});

const REPORT_STUDENT_SOURCES=['attendance','grades','homework_submissions','exam_attempts','exam_sessions','recitations','monthly_payments','motivation_monthly','motivation_transactions','student_transfer_requests','students'];
for(const collection of REPORT_STUDENT_SOURCES){
  exports[`invalidateReport_${collection}`]=onDocumentWritten({document:`${collection}/{id}`,region:'europe-west1'},async event=>{
    const codes=new Set([event.data?.before.data(),event.data?.after.data()].filter(Boolean).map(row=>normalizeCode(row.studentCode||row.code||(collection==='students'?event.params.id:''))).filter(Boolean));
    await Promise.all([...codes].map(code=>db.collection('monthly_report_state').doc(code).set({version:FieldValue.increment(1),updatedAt:FieldValue.serverTimestamp()},{merge:true})));
    if(collection==='student_transfer_requests'){
      // Reuse the existing trigger. Push failure must not interrupt report invalidation.
      await notifyStaffAboutTransferRequest(event).catch(error=>console.warn('staff-transfer-push-failed',error?.code||'unknown'));
    }
    if(collection==='students')await studentDelivery.syncAudience(normalizeCode(event.data?.after.data()?.studentCode||event.data?.before.data()?.studentCode||event.params.id),event.data?.after.data(),event.data?.before.data());
  });
}
for(const collection of ['assignments','exams','class_sessions','materials','groups']){
  exports[`invalidateReport_${collection}`]=onDocumentWritten({document:`${collection}/{id}`,region:'europe-west1'},async event=>{
    await db.doc('_system/report_content').set({version:FieldValue.increment(1),updatedAt:FieldValue.serverTimestamp()},{merge:true});
    if(collection==='class_sessions'||collection==='groups'||collection==='assignments')await markLeaderboardDirty(`${collection}-updated`);
    if(['materials','assignments','exams'].includes(collection))await studentDelivery.publish(collection,event.params.id,event.data?.after.data(),event.data?.before.data());
  });
}

function reportPreviousMonthKey(monthKey) {
  const match=String(monthKey||'').match(/^(\d{4})-(\d{2})$/);
  if(!match)return '';
  const date=new Date(Date.UTC(Number(match[1]),Number(match[2])-2,1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}`;
}

function reportIso(value) {
  if(!value)return '';
  const date=typeof value.toDate==='function'?value.toDate():new Date(value);
  return Number.isFinite(date.getTime())?date.toISOString():text(value,60);
}

function reportMonthForRow(row={},preferredFields=[]) {
  for(const field of [...preferredFields,'date','submittedAt','completedAt','lastOpenedAt','createdAt','updatedAt']){
    const key=cairoDateKey(row[field]).slice(0,7);if(key)return key;
  }
  if(row.academicYear&&row.month){try{return leaderboardPeriod(String(row.academicYear),String(row.month)).monthKey;}catch(_){}}
  return '';
}

async function reportRowsByStudent(collection,studentCode,fields=['studentCode']) {
  const snapshots=await Promise.all(fields.map(field=>db.collection(collection).where(field,'==',studentCode).get()));
  const rows=new Map();
  snapshots.filter(Boolean).forEach(snap=>snap.docs.forEach(doc=>rows.set(doc.id,{id:doc.id,...doc.data()})));
  return [...rows.values()];
}

function reportMonthBounds(monthKeys=[]) {
  const keys=[...new Set(monthKeys.filter(key=>/^\d{4}-(0[1-9]|1[0-2])$/.test(String(key))))].sort();
  if(!keys.length)return null;
  const [startYear,startMonth]=keys[0].split('-').map(Number),[endYear,endMonth]=keys.at(-1).split('-').map(Number);
  const start=new Date(Date.UTC(startYear,startMonth-1,1)),end=new Date(Date.UTC(endYear,endMonth,1));
  return {startKey:keys[0]+'-01',endKey:`${end.getUTCFullYear()}-${String(end.getUTCMonth()+1).padStart(2,'0')}-01`,startTimestamp:Timestamp.fromDate(start),endTimestamp:Timestamp.fromDate(end)};
}

async function successfulReportSnapshots(promises) {
  const settled=await Promise.allSettled(promises),snapshots=settled.filter(item=>item.status==='fulfilled').map(item=>item.value).filter(Boolean);
  if(!snapshots.length){const failure=settled.find(item=>item.status==='rejected');if(failure)throw failure.reason;}
  return snapshots;
}

async function reportRowsForPeriod(collection,studentCode,{studentFields=['studentCode'],dateField,dateType='timestamp',monthKeys=[]}={}) {
  const bounds=reportMonthBounds(monthKeys);
  if(!bounds)return reportRowsByStudent(collection,studentCode,studentFields);
  const ranges=dateType==='string'?[[bounds.startKey,bounds.endKey]]:[[bounds.startTimestamp,bounds.endTimestamp],[bounds.startKey,bounds.endKey]];
  // Query the indexed canonical identity plus every legacy identity. Legacy
  // rows are filtered in memory because adding permanent composite indexes for
  // migration-only field names would increase index cost for every new write.
  const [primaryField,...legacyFields]=studentFields;
  const [snapshots,legacySnapshots]=await Promise.all([
    successfulReportSnapshots(ranges.map(([start,end])=>db.collection(collection).where(primaryField,'==',studentCode).where(dateField,'>=',start).where(dateField,'<',end).get())),
    successfulReportSnapshots(legacyFields.map(field=>db.collection(collection).where(field,'==',studentCode).get()))
  ]);
  const rows=new Map();snapshots.forEach(snap=>snap.docs.forEach(doc=>rows.set(doc.id,{id:doc.id,...doc.data()})));
  legacySnapshots.forEach(snap=>snap.docs.forEach(doc=>{const row={id:doc.id,...doc.data()};if(monthKeys.includes(reportMonthForRow(row,[dateField])))rows.set(doc.id,row);}));
  return [...rows.values()];
}

async function reportRowsForAnyPeriodField(collection,studentCode,{studentFields=['studentCode'],dateFields=[],dateType='timestamp',monthKeys=[]}={}) {
  // A multi-date activity (start, submit, review, update) must match when any
  // field belongs to the requested month. Fetch the student's own bounded
  // history once, then filter it locally. This avoids one composite index and
  // two timestamp/string queries per date field without scanning the collection.
  const rows=await reportRowsByStudent(collection,studentCode,studentFields);
  if(!monthKeys.length)return rows;
  return rows.filter(row=>monthKeys.some(monthKey=>rowMatchesMonth(row,dateFields,monthKey)));
}

async function reportContentForPeriod(collection,dateField,monthKeys=[]) {
  const bounds=reportMonthBounds(monthKeys);if(!bounds)return fetchAllCollectionDocuments(collection);
  const snapshots=await successfulReportSnapshots([[bounds.startTimestamp,bounds.endTimestamp],[bounds.startKey,bounds.endKey]].map(([start,end])=>db.collection(collection).where(dateField,'>=',start).where(dateField,'<',end).get()));
  const rows=new Map();snapshots.filter(Boolean).forEach(snap=>snap.docs.forEach(doc=>rows.set(doc.id,{id:doc.id,...doc.data()})));
  return [...rows.values()];
}

async function reportContentForAnyPeriodField(collection,dateFields=[],monthKeys=[]) {
  const bounds=reportMonthBounds(monthKeys);if(!bounds)return fetchAllCollectionDocuments(collection);
  const queries=dateFields.flatMap(dateField=>[[bounds.startTimestamp,bounds.endTimestamp],[bounds.startKey,bounds.endKey]].map(([start,end])=>db.collection(collection).where(dateField,'>=',start).where(dateField,'<',end).get()));
  const snapshots=await successfulReportSnapshots(queries),rows=new Map();
  snapshots.filter(Boolean).forEach(snap=>snap.docs.forEach(doc=>rows.set(doc.id,{id:doc.id,...doc.data()})));
  return [...rows.values()];
}

async function reportAcademicRowsForPeriods(collection,studentCode,monthKeys=[]) {
  const periods=monthKeys.map(periodFromMonthKey);
  const queries=periods.map(period=>db.collection(collection).where('studentCode','==',studentCode).where('academicYear','==',period.academicYear).where('month','==',period.monthName).get());
  const snapshots=collection==='monthly_payments'?await Promise.all(queries):await successfulReportSnapshots(queries);
  const rows=new Map();snapshots.filter(Boolean).forEach(snap=>snap.docs.forEach(doc=>rows.set(doc.id,{id:doc.id,...doc.data()})));
  return [...rows.values()];
}

async function reportSubcollectionForPeriod(ref,dateField,monthKeys=[]) {
  const bounds=reportMonthBounds(monthKeys);if(!bounds){const snap=await ref.get();return snap.docs.map(doc=>({id:doc.id,...doc.data()}));}
  const snapshots=await successfulReportSnapshots([[bounds.startTimestamp,bounds.endTimestamp],[bounds.startKey,bounds.endKey]].map(([start,end])=>ref.where(dateField,'>=',start).where(dateField,'<',end).get()));
  const rows=new Map();snapshots.filter(Boolean).forEach(snap=>snap.docs.forEach(doc=>rows.set(doc.id,{id:doc.id,...doc.data()})));
  return [...rows.values()];
}

async function reportSubcollectionForAnyPeriodField(ref,dateFields,monthKeys=[]) {
  // This subcollection already belongs to one student, so a single bounded
  // read is cheaper and does not require an index for every activity date.
  const snap=await ref.get(),rows=snap.docs.map(doc=>({id:doc.id,...doc.data()}));
  if(!monthKeys.length)return rows;
  return rows.filter(row=>monthKeys.some(monthKey=>rowMatchesMonth(row,dateFields,monthKey)));
}

async function reportReferencedDocuments(collection,ids,knownRows=[]) {
  const known=new Map(knownRows.map(row=>[String(row.id),row]));
  const missing=[...new Set(ids.map(String).filter(Boolean))].filter(id=>!known.has(id));
  for(let index=0;index<missing.length;index+=100){
    const snapshots=await db.getAll(...missing.slice(index,index+100).map(id=>db.collection(collection).doc(cleanDocId(id))));
    snapshots.filter(snap=>snap.exists).forEach(snap=>known.set(snap.id,{id:snap.id,...snap.data()}));
  }
  return [...known.values()];
}

function reportPublicRows(rows,kind) {
  return (rows||[]).map(row=>{
    if(kind==='attendance')return {id:text(row.id,120),sessionId:text(row.sessionId,120),classSessionId:text(row.classSessionId,120),sessionKey:text(row.sessionKey,160),scheduleId:text(row.scheduleId,120),date:text(row.date,10),time:text(row.time,20),status:text(row.status,30),method:text(row.method,30),group:text(row.group,100)};
    if(kind==='assignment')return {id:text(row.id,120),title:text(row.title,200),lessonTitle:text(row.lessonTitle,200),publishAt:reportIso(row.publishAt),dueDate:text(row.dueDate,40),totalScore:row.totalScore??row.maxScore??null,submissionClosed:row.submissionClosed===true,activityOnly:row.activityOnly===true};
    if(kind==='homework')return {id:text(row.id,120),method:text(row.method,60),type:text(row.type,40),assignmentId:text(row.assignmentId||row.homeworkId||row.assignment?.id||row.assignmentSnapshot?.id,120),title:text(row.homeworkTitle||row.assignmentTitle||row.assignmentSnapshot?.title||row.title,200),submittedAt:reportIso(row.submittedAt||row.date||row.createdAt),reviewedAt:reportIso(row.reviewedAt||row.gradedAt),updatedAt:reportIso(row.updatedAt),score:row.score===null||row.score===undefined?(row.grade===null||row.grade===undefined?(row.earnedScore===null||row.earnedScore===undefined?null:Number(row.earnedScore)):Number(row.grade)):Number(row.score),maxScore:row.maxScore??row.totalScore??row.totalMarks??row.assignmentSnapshot?.totalScore??row.assignmentSnapshot?.maxScore??null,status:text(row.status,50),attemptNumber:Number(row.attemptNumber||1),needsManualReview:row.needsManualReview===true,approved:row.approved===true};
    if(kind==='result')return {id:text(row.id,120),examId:text(row.examId,120),activityName:text(row.activityName||row.examTitle||row.exam||row.title,200),examTitle:text(row.examTitle||row.exam,200),type:text(row.type,40),typeLabel:text(row.typeLabel,80),assessmentMode:row.assessmentMode==='paper'?'paper':'online',date:reportIso(row.date||row.submittedAt),submittedAt:reportIso(row.submittedAt||row.date),score:row.score===null||row.score===undefined?null:Number(row.score),maxScore:Number(row.maxScore||100),status:text(row.status,50),needsManualReview:row.needsManualReview===true,attemptNumber:Number(row.attemptNumber||row.attemptSequence||1),reviewedAt:reportIso(row.reviewedAt),updatedAt:reportIso(row.updatedAt),approved:row.approved===true};
    if(kind==='exam')return {id:text(row.id,120),title:text(row.title||row.examTitle,200),assessmentMode:row.assessmentMode==='paper'?'paper':'online',openAt:reportIso(row.openAt||row.createdAt),closeAt:reportIso(row.closeAt),createdAt:reportIso(row.createdAt),totalScore:Number(row.totalScore||row.maxScore||100),required:row.required!==false,cancelled:row.cancelled===true||row.status==='cancelled',finished:(scheduledTimeMillis(row.closeAt)>0&&scheduledTimeMillis(row.closeAt)<=Date.now()),activityOnly:row.activityOnly===true,submittedElsewhere:row.submittedElsewhere===true};
    if(kind==='practical')return {id:text(row.id,120),title:text(row.title,200),date:reportIso(row.date||row.createdAt),status:text(row.status,60),completed:row.completed===true,approved:row.approved===true};
    if(kind==='progress')return {id:text(row.id,120),lectureId:text(row.lectureId||row.id,120),title:text(row.title,200),percent:Number(row.maxPercent??row.percent??0),viewed:row.viewed===true,completed:row.completed===true||Number(row.maxPercent??row.percent)>=100,lastOpenedAt:reportIso(row.lastOpenedAt||row.updatedAt),completedAt:reportIso(row.completedAt),completionVerified:row.completionVerified===true,completionEvidence:text(row.completionEvidence,40)};
    return row;
  });
}

async function loadStudentMonthlyReportSource(student,options={}) {
  const studentCode=normalizeCode(student.studentCode||student.code||student.id);
  const progressRef=db.collection('student_progress').doc(studentCode);
  const monthKeys=Array.isArray(options.monthKeys)?options.monthKeys:[];
  const transfers=await reportRowsByStudent('student_transfer_requests',studentCode);
  const historicalTarget=(row,allowOpenEnrollment=false)=>{let date=cairoDateKey(row.publishAt||row.openAt||row.createdAt);const joined=firestoreMillis(student.acceptedAt||student.activatedAt||student.enrolledAt||student.createdAt),closeAt=scheduledTimeMillis(row.closeAt);if(allowOpenEnrollment&&joined&&closeAt>joined&&date<cairoDateKey(new Date(joined)))date=cairoDateKey(new Date(joined));const membership=membershipAt(student,transfers,date);return membership&&learningTargetMatchesStudent(row,{...student,...membership,groupId:membership.scheduleId});};
  const [attendance,grades,homeworks,recitations,payments,motivation,attempts,legacyAttempts,progressEvents,progressLectures,assignmentsResult,examsResult,materialsResult,pricingSettings]=await Promise.all([
    reportRowsForPeriod('attendance',studentCode,{studentFields:['studentCode','studentId','code'],dateField:'date',dateType:'string',monthKeys}),reportRowsForAnyPeriodField('grades',studentCode,{studentFields:['studentCode','studentId','code'],dateFields:['date','submittedAt','reviewedAt','updatedAt'],monthKeys}),reportRowsForAnyPeriodField('homework_submissions',studentCode,{studentFields:['studentCode','studentId','code'],dateFields:['submittedAt','date','createdAt','reviewedAt','gradedAt','updatedAt'],monthKeys}),reportRowsForPeriod('recitations',studentCode,{dateField:'date',dateType:'string',monthKeys}),monthKeys.length?reportAcademicRowsForPeriods('monthly_payments',studentCode,monthKeys):reportRowsByStudent('monthly_payments',studentCode),monthKeys.length?reportAcademicRowsForPeriods('motivation_monthly',studentCode,monthKeys):reportRowsByStudent('motivation_monthly',studentCode),reportRowsForAnyPeriodField('exam_attempts',studentCode,{studentFields:['studentCode','studentId','code'],dateFields:['startedAt','submittedAt','reviewedAt','updatedAt'],monthKeys}),reportSubcollectionForAnyPeriodField(db.collection('student_attempts').doc(cleanDocId(studentCode)).collection('attempts'),['startedAt','submittedAt','reviewedAt'],monthKeys),reportSubcollectionForAnyPeriodField(progressRef.collection('monthly_events'),['lastOpenedAt','completedAt'],monthKeys),reportSubcollectionForAnyPeriodField(progressRef.collection('lectures'),['lastOpenedAt','completedAt'],monthKeys),options.sharedAssignments?Promise.resolve(options.sharedAssignments):reportContentForAnyPeriodField('assignments',['publishAt','dueDate','createdAt'],monthKeys),options.sharedExams?Promise.resolve(options.sharedExams):reportContentForAnyPeriodField('exams',['openAt','closeAt','createdAt'],monthKeys),reportContentForAnyPeriodField('materials',['createdAt','publishAt'],monthKeys),db.collection('settings').doc('platform').get()
  ]);
  const scheduleId=String(student.scheduleId||student.groupId||''),historicalScheduleIds=[...new Set([scheduleId,...transfers.flatMap(t=>[t.currentScheduleId,t.targetScheduleId,t.previousScheduleId,t.oldScheduleId,t.newScheduleId]).map(String).filter(Boolean)])];
  const sessionGroups=await Promise.all(historicalScheduleIds.map(id=>reportRowsForPeriod('class_sessions',id,{studentFields:['scheduleId'],dateField:'date',dateType:'string',monthKeys})));
  const groupRows=await reportReferencedDocuments('groups',historicalScheduleIds);
  const groupsBySchedule=new Map(groupRows.map(row=>[String(row.id),row]));
  const sessions=actualSessionsForStudent(student,sessionGroups.flat(),attendance,transfers,groupsBySchedule);
  const started=await reportRowsForPeriod('exam_sessions',studentCode,{dateField:'startedAt',monthKeys});
  const authoritativeExamIds=new Set(attempts.map(row=>String(row.examId||'')).filter(Boolean));
  const examRows=new Map([...started.map(row=>({...row,status:row.status==='submitted'?row.status:'started',examId:row.examId})),...legacyAttempts.filter(row=>!authoritativeExamIds.has(String(row.examId||''))),...attempts].map(row=>[String(row.id),row]));
  const assignmentSeed=(Array.isArray(assignmentsResult)?assignmentsResult:assignmentsResult?.docs||[]).map(doc=>typeof doc.data==='function'?{id:doc.id,...doc.data()}:doc);
  const examSeed=(Array.isArray(examsResult)?examsResult:examsResult?.docs||[]).map(doc=>typeof doc.data==='function'?{id:doc.id,...doc.data()}:doc);
  const materialSeed=(Array.isArray(materialsResult)?materialsResult:materialsResult?.docs||[]).map(doc=>typeof doc.data==='function'?{id:doc.id,...doc.data()}:doc);
  const [assignmentDocs,examDocs,materialDocs]=await Promise.all([
    reportReferencedDocuments('assignments',homeworks.map(row=>row.assignmentId||row.homeworkId||row.assignment?.id||row.assignmentSnapshot?.id),assignmentSeed),
    reportReferencedDocuments('exams',[...grades,...attempts,...legacyAttempts,...started].map(row=>row.examId),examSeed),
    reportReferencedDocuments('materials',[...progressEvents,...progressLectures].map(row=>row.lectureId||row.materialId),materialSeed)
  ]);
  const assignments=assignmentDocs.filter(row=>assignmentIsReleased(row)&&historicalTarget(row)&&contentAvailableAfterStudentJoined(row,student));
  const exams=examDocs.filter(row=>{const closeAt=scheduledTimeMillis(row.closeAt);return examIsPublished(row)&&historicalTarget(row,true)&&contentAvailableAfterStudentJoined(row,student,closeAt?closeAt-1:Date.now());});
  const latestRequestedMonth=monthKeys.slice().sort().at(-1)||'',currentMonth=cairoDateKey(new Date()).slice(0,7);
  const crossMonthClosings=[...new Set(exams.filter(row=>monthKeys.includes(reportMonthForRow(row,['openAt','createdAt','closeAt']))).map(row=>cairoDateKey(row.closeAt).slice(0,7)).filter(key=>key>latestRequestedMonth&&key<=currentMonth))];
  const laterExamAttempts=crossMonthClosings.length?await reportRowsForAnyPeriodField('exam_attempts',studentCode,{studentFields:['studentCode','studentId','code'],dateFields:['submittedAt'],monthKeys:crossMonthClosings}):[];
  const materials=materialDocs.filter(row=>reusableLearningContentIsVisible(row)&&historicalTarget(row));
  const monthlyProgress=[...progressEvents];
  // Older records predate monthly events. They remain usable when their latest
  // activity belongs to the requested month, while all new activity is exact.
  progressLectures.forEach(row=>{if(!monthlyProgress.some(item=>String(item.lectureId)===row.id))monthlyProgress.push({lectureId:row.id,...row});});
  return {pricingSettings:pricingSettings.data()||{},sessions,sessionsComplete:true,groupsBySchedule,transfers,attendance,grades,homeworks,recitations,payments,motivation,examAttempts:[...new Map([...examRows.values(),...laterExamAttempts].map(row=>[String(row.id),row])).values()],progress:monthlyProgress,assignments,exams,materials};
}

function monthlyReportInput(student,source,monthKey) {
  const inMonth=(rows,fields=[])=>rows.filter(row=>rowMatchesMonth(row,fields,monthKey)||(fields.every(field=>!row[field])&&reportMonthForRow(row,fields)===monthKey));
  // A review or edit updates the existing activity; it does not move that
  // activity to the month in which the teacher reviewed it.
  const activityInMonth=(rows,fields)=>rows.filter(row=>reportMonthForRow(row,fields)===monthKey);
  const paymentMonth=row=>{
    if(row.academicYear&&row.month)try{return leaderboardPeriod(String(row.academicYear),String(row.month)).monthKey;}catch(_){}
    return reportMonthForRow(row);
  };
  const period=periodFromMonthKey(monthKey);
  const homeworkPeriod=homeworkRowsForPeriod(source.homeworks,monthKey),monthlyHomeworks=homeworkPeriod.submissions;
  const requiredAssignments=activityInMonth(source.assignments,['publishAt','createdAt','dueDate']),activityAssignmentIds=new Set([...monthlyHomeworks,...homeworkPeriod.grades].map(row=>String(row.assignmentId||row.homeworkId||row.assignment?.id||row.assignmentSnapshot?.id)).filter(Boolean));
  const assignments=[...requiredAssignments,...source.assignments.filter(row=>activityAssignmentIds.has(String(row.id))&&!requiredAssignments.some(item=>String(item.id)===String(row.id))).map(row=>({...row,activityOnly:true}))];
  const monthlyAttempts=activityInMonth(source.examAttempts,['submittedAt','date','startedAt','reviewedAt','createdAt']);
  const canonicalExamIds=new Set(source.examAttempts.map(row=>String(row.examId||'')).filter(Boolean));
  const monthlyGrades=activityInMonth(source.grades,['date','submittedAt','createdAt','reviewedAt']).filter(row=>!row.examId||!canonicalExamIds.has(String(row.examId)));
  const otherMonthSubmittedIds=new Set(source.examAttempts.filter(row=>row.submittedAt&&reportMonthForRow(row,['submittedAt','date','startedAt'])!==monthKey&&row.status!=='started'&&row.status!=='absent').map(row=>String(row.examId||'')).filter(Boolean));
  const requiredExams=activityInMonth(source.exams,['openAt','createdAt','closeAt']).map(row=>({...row,submittedElsewhere:otherMonthSubmittedIds.has(String(row.id))})),activityExamIds=new Set([...monthlyAttempts,...monthlyGrades].map(row=>String(row.examId)).filter(Boolean));
  const exams=[...requiredExams,...source.exams.filter(row=>activityExamIds.has(String(row.id))&&!requiredExams.some(item=>String(item.id)===String(row.id))).map(row=>({...row,activityOnly:true}))];
  const monthlyProgress=inMonth(source.progress,['lastOpenedAt','completedAt']),requiredMaterials=inMonth(source.materials,['createdAt','publishAt']),activityMaterialIds=new Set(monthlyProgress.map(row=>String(row.lectureId||row.materialId||row.id)).filter(Boolean));
  const materials=[...requiredMaterials,...source.materials.filter(row=>activityMaterialIds.has(String(row.id))&&!requiredMaterials.some(item=>String(item.id)===String(row.id)))];
  const payments=source.payments.filter(row=>paymentMonth(row)===monthKey);
  return {
    monthKey,student,sessions:inMonth(source.sessions,['date']),transfers:source.transfers,groupsBySchedule:source.groupsBySchedule,sessionsComplete:source.sessionsComplete===true||student.sessionCalendarCompleteMonths?.includes(monthKey)===true,
    attendance:reportPublicRows(inMonth(source.attendance,['date']),'attendance'),
    grades:reportPublicRows(monthlyGrades,'result'),
    examAttempts:reportPublicRows(monthlyAttempts,'result'),
    homeworks:reportPublicRows(monthlyHomeworks,'homework'),
    homeworkGradeRows:reportPublicRows(homeworkPeriod.grades,'homework'),
    assignments:reportPublicRows(assignments,'assignment'),
    exams:reportPublicRows(exams,'exam'),
    recitations:reportPublicRows(inMonth(source.recitations,['date']),'practical'),lectureMaterials:materials.map(row=>({id:text(row.id,120),title:text(row.title,200),createdAt:reportIso(row.createdAt||row.publishAt),available:row.active!==false})),
    lectureProgress:reportPublicRows(monthlyProgress,'progress'),
    payment:(()=>{
      const currentMonth=monthKey===cairoDateKey().slice(0,7);
      if(!payments.length&&!currentMonth)return null;
      const pricing=source.pricingSettings||{},price=resolveCoursePrice(pricing.coursePrices,pricing.coursePriceModes,student.grade,sameAcademicValue);
      if(!payments.length){
        if(price.amount===undefined)return null;
        const state=resolvePaymentState(null,price.amount);
        if(price.state==='free')state.status='free';
        return state;
      }
      const groups=[];
      for(const row of payments){
        let group=groups.find(g=>sameAcademicValue(g.course,row.course||student.grade));
        if(!group){group={course:row.course||student.grade,rows:[]};groups.push(group);}
        group.rows.push(row);
      }
      return combinePaymentStates(groups.map(group=>{
        const usePrice=currentMonth&&sameAcademicValue(group.course,student.grade);
        const state=resolvePaymentPeriod(payments,group.course,sameAcademicValue,usePrice?price:undefined).state;
        if(usePrice&&price.state==='free'&&!group.rows.some(hasLockedPayment))state.status='free';
        return state;
      }));
    })(),
    motivationSummary:(source.motivation||[]).find(row=>String(row.academicYear||'')===period.academicYear&&String(row.month||'')===period.monthName)||null,
    teacherNotes:student.parentNotesByMonth?.[monthKey]||''
  };
}

function reportAvailableMonths(source,currentMonthKey) {
  const keys=new Set([currentMonthKey,reportPreviousMonthKey(currentMonthKey)]);
  const groups=[[source.attendance,['date']],[source.grades,['date','submittedAt','reviewedAt']],[source.examAttempts,['submittedAt','date','startedAt']],[source.exams,['openAt','createdAt','closeAt']],[source.homeworks,['submittedAt']],[source.assignments,['publishAt','createdAt','dueDate']],[source.recitations,['date']],[source.progress,['lastOpenedAt','completedAt']],[source.payments,[]]];
  groups.forEach(([rows,fields])=>rows.forEach(row=>{
    if(rows===source.grades&&row.examId&&source.examAttempts.some(attempt=>String(attempt.examId||'')===String(row.examId)))return;
    if(rows===source.payments&&row.academicYear&&row.month){
      try{keys.add(leaderboardPeriod(String(row.academicYear),String(row.month)).monthKey);}catch(_){}
      return;
    }
    if(rows===source.homeworks){
      for(const field of ['submittedAt','date','createdAt','reviewedAt','gradedAt']){
        if(!row[field])continue;
        const key=cairoDateKey(row[field]).slice(0,7);if(/^\d{4}-\d{2}$/.test(key))keys.add(key);
      }
      return;
    }
    if(rows===source.grades||rows===source.examAttempts||rows===source.assignments||rows===source.exams){
      const preferred=rows===source.grades?['date','submittedAt','createdAt','reviewedAt']:rows===source.examAttempts?['submittedAt','date','startedAt','createdAt']:rows===source.assignments?['publishAt','createdAt','dueDate']:rows===source.exams?['openAt','createdAt','closeAt']:['submittedAt','date','createdAt','reviewedAt','gradedAt','updatedAt'];
      const key=reportMonthForRow(row,preferred);if(/^\d{4}-\d{2}$/.test(key))keys.add(key);
      return;
    }
    const activityKeys=fields.map(field=>cairoDateKey(row[field]).slice(0,7)).filter(key=>/^\d{4}-\d{2}$/.test(key));
    if(activityKeys.length)activityKeys.forEach(key=>keys.add(key));
    else {const key=reportMonthForRow(row,fields);if(/^\d{4}-\d{2}$/.test(key))keys.add(key);}
  }));
  return [...keys].filter(Boolean).sort().reverse().slice(0,36);
}

async function buildStudentMonthlyReport(student,monthKey,options={}) {
  // Retry a concurrent invalidation once using fresh revisions; never publish stale data.
  for(let attempt=0;attempt<2;attempt+=1){
    try{return await buildStudentMonthlyReportOnce(student,monthKey,options);}
    catch(error){if(error?.code!=='aborted'||attempt===1)throw error;}
  }
}

async function buildStudentMonthlyReportOnce(student,monthKey,options={}) {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey))throw new HttpsError('invalid-argument','اختر شهر التقرير بصورة صحيحة.');
  const studentCode=normalizeCode(student.studentCode||student.code||student.id),ref=db.collection('monthly_reports').doc(cleanDocId(`${studentCode}_${monthKey}`));
  const stateRef=db.collection('monthly_report_state').doc(studentCode),contentRef=db.doc('_system/report_content');
  const [existing,stateSnap,contentSnap]=await Promise.all([ref.get(),stateRef.get(),contentRef.get()]);
  const sourceRevision=Number(stateSnap.data()?.version||0),contentRevision=Number(contentSnap.data()?.version||0),cached=existing.data();
  if(cached?.paymentContractVersion===2&&cached.paymentPricingMonth===cairoDateKey().slice(0,7)&&cached?.report?.schemaVersion===11&&cached.report.policyVersion==='monthly-v12-scheduled-session-attendance'&&cached.report.homeworkGradeContractVersion===2&&!cached.invalidatedAt&&cached.sourceRevision===sourceRevision&&cached.contentRevision===contentRevision&&options.force!==true)return cached.report;
  const previousKey=reportPreviousMonthKey(monthKey),source=await loadStudentMonthlyReportSource(student,{...options,monthKeys:[previousKey,monthKey]});
  const current=calculateMonthlyReport(monthlyReportInput(student,source,monthKey)),previous=calculateMonthlyReport(monthlyReportInput(student,source,previousKey));
  const availableMonths=reportAvailableMonths(source,monthKey);
  const history=availableMonths.slice(0,6).reverse().map(key=>{
    const item=calculateMonthlyReport(monthlyReportInput(student,source,key));
    return {monthKey:key,overallScore:item.overallScore,academicScore:item.academicScore,commitmentScore:item.commitmentScore,attendancePercentage:item.attendance.percentage,homeworkPercentage:item.homework.completionPercentage};
  });
  const report={...attachTrend(current,previous),previousMonth:{monthKey:previousKey,overallScore:previous.overallScore,academicScore:previous.academicScore,commitmentScore:previous.commitmentScore},availableMonths,history,generatedAt:new Date().toISOString(),timeZone:'Africa/Cairo'};
  await db.runTransaction(async tx=>{
    const [currentState,currentContent]=await Promise.all([tx.get(stateRef),tx.get(contentRef)]);
    if(Number(currentState.data()?.version||0)!==sourceRevision||Number(currentContent.data()?.version||0)!==contentRevision)throw new HttpsError('aborted','تغيرت بيانات الطالب أثناء تجهيز التقرير؛ أعد المحاولة.');
    tx.set(ref,{studentCode,monthKey,report,paymentContractVersion:2,paymentPricingMonth:cairoDateKey().slice(0,7),sourceRevision,contentRevision,status:'ready',generatedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),invalidatedAt:FieldValue.delete(),invalidationReason:FieldValue.delete()},{merge:true});
  });
  return report;
}

exports.getStudentMonthlyReportAdmin = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds:60, memory:'512MiB' }, async request => {
  await requireStaff(request,['admin']);
  const studentCode=normalizeCode(request.data?.studentCode),monthKey=text(request.data?.monthKey,7);
  if(!validLegacyOrStrongCode(studentCode))throw new HttpsError('invalid-argument','كود الطالب غير صالح.');
  const found=await getStudentPortalByCode(studentCode);
  const [report,deliverySnap]=await Promise.all([buildStudentMonthlyReport(found.data,monthKey,{force:request.data?.force===true}),request.data?.includeDeliveryState===true?db.collection('parent_report_deliveries').where('studentCode','==',studentCode).limit(1).get():Promise.resolve(null)]);
  const response=deliverySnap?{...report,deliveryState:{firstDelivery:deliverySnap.empty}}:report;
  if(request.data?.includeRanking!==true)return response;
  const ranking=await studentReportRanking(found.data,monthKey).catch(()=>null);
  return ranking?{...response,motivation:{...(report.motivation||{}),...ranking}}:response;
});

exports.getParentMonthlyReport = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds:60, memory:'512MiB' }, async request => {
  const studentCode=normalizeCode(request.data?.studentCode),monthKey=text(request.data?.monthKey,7);
  await requirePortalSession(request,studentCode,['parent']);
  await rateLimitStudentAction('parent-monthly-report',studentCode,request,20,3000,60*1000);
  const found=await getStudentPortalByCode(studentCode);
  const [report,ranking]=await Promise.all([buildStudentMonthlyReport(found.data,monthKey),studentReportRanking(found.data,monthKey).catch(()=>null)]);
  return ranking?{...report,motivation:{...(report.motivation||{}),...ranking}}:report;
});

exports.prepareMonthlyParentReports = onSchedule({schedule:'15 8 1 * *',timeZone:'Africa/Cairo',region:'europe-west1',timeoutSeconds:540,memory:'512MiB'},async()=>{
  const settings=await db.collection('settings').doc('platform').get().catch(()=>null);
  if(settings?.data()?.monthlyReportPreGenerationEnabled!==true)return {ok:true,skipped:true,reason:'on-demand-reports-enabled'};
  const monthKey=reportPreviousMonthKey(cairoDateKey(new Date()).slice(0,7));
  const [studentsResult,assignmentsResult,examsResult]=await Promise.all([fetchAllCollectionDocuments('students',query=>query.where('active','==',true)),fetchAllCollectionDocuments('assignments'),fetchAllCollectionDocuments('exams')]);
  const students=studentsResult.docs.map(doc=>({id:doc.id,...doc.data()})),sharedAssignments=assignmentsResult.docs,sharedExams=examsResult.docs;
  let generated=0,failed=0;
  for(let index=0;index<students.length;index+=4){
    const results=await Promise.allSettled(students.slice(index,index+4).map(student=>buildStudentMonthlyReport(student,monthKey,{lock:true,sharedAssignments,sharedExams})));
    generated+=results.filter(result=>result.status==='fulfilled').length;failed+=results.filter(result=>result.status==='rejected').length;
  }
  await db.collection('settings').doc('monthly_report_job').set({monthKey,generated,failed,finishedAt:FieldValue.serverTimestamp()},{merge:true});
});

exports.saveStudentPrivateNote = onCall(CALLABLE_OPTIONS, async request => {
  const staff=await requireStaff(request,['admin']);
  await rateLimit('admin-student-note',staff.uid,120,60*1000);
  const studentCode=normalizeCode(request.data?.studentCode),note=text(request.data?.note,1200),category=text(request.data?.category,40)||'متابعة';
  if(!validLegacyOrStrongCode(studentCode)||note.length<2)throw new HttpsError('invalid-argument','اكتب ملاحظة صحيحة وحدد الطالب.');
  const studentSnap=await db.collection('students').doc(cleanDocId(studentCode)).get();
  if(!studentSnap.exists||studentSnap.data().active===false)throw new HttpsError('not-found','الطالب غير موجود أو غير نشط.');
  const ref=db.collection('student_notes').doc();
  const payload={id:ref.id,studentCode,studentName:text(studentSnap.data().studentName||studentSnap.data().name,100),category,note,createdByUid:staff.uid,createdByEmail:staff.email||'',createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()};
  await ref.set(payload);await serverActivity(staff,'إضافة ملاحظة خاصة للطالب',{studentCode,category,noteId:ref.id});
  return {...payload,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
});

exports.getAdminOperationsDashboard = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds: 60, memory: '512MiB' }, async request => {
  const staff=await requireStaff(request,['admin']);
  await rateLimit('admin-operations-dashboard',staff.uid,90,60*1000);
  const date=text(request.data?.date,10)||cairoDateKey(new Date());
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new HttpsError('invalid-argument','تاريخ يوم العمل غير صالح.');
  // The classroom panel only needs today's sessions. Avoid reading the
  // financial, correction and monthly attendance datasets for this view.
  if(request.data?.view==='classroom'){
    const sessions=await fetchAllCollectionDocuments('class_sessions',query=>query.where('date','==',date));
    return {date,sessions:sessions.docs.map(doc=>({id:doc.id,...doc.data()}))};
  }
  const monthStart=`${date.slice(0,8)}01`;
  const paymentPeriod=periodFromMonthKey(date.slice(0,7));
  const [studentsSnap,monthAttendanceSnap,homeworkSnap,examSnap,bookingsSnap,transferSnap,monthSessionsSnap,examAbsenceSnap,approvedTransfersSnap,paymentSnap,groupsSnap]=await Promise.all([
    fetchAllCollectionDocuments('students',query=>query.where('active','==',true)),
    fetchAllCollectionDocuments('attendance',query=>query.where('date','>=',monthStart).where('date','<=',date)),
    db.collection('homework_submissions').where('needsManualReview','==',true).limit(120).get().catch(()=>null),
    db.collection('exam_attempts').where('needsManualReview','==',true).limit(120).get().catch(()=>null),
    db.collection('bookings').where('status','==','pending').limit(100).get().catch(()=>null),
    db.collection('student_transfer_requests').where('status','==','pending').limit(100).get().catch(()=>null),
    fetchAllCollectionDocuments('class_sessions',query=>query.where('date','>=',monthStart).where('date','<=',date)),
    db.collection('exam_absences').orderBy('createdAt','desc').limit(300).get().catch(()=>null),
    fetchAllCollectionDocuments('student_transfer_requests',query=>query.where('status','==','approved')),
    fetchAllCollectionDocuments('monthly_payments',query=>query.where('academicYear','==',paymentPeriod.academicYear).where('month','==',paymentPeriod.monthName)),
    fetchAllCollectionDocuments('groups')
  ]);
  const students=studentsSnap.docs.map(doc=>({id:doc.id,...doc.data()}));
  const monthRows=monthAttendanceSnap.docs.map(doc=>({id:doc.id,...doc.data()})),monthSessions=monthSessionsSnap.docs.map(doc=>({id:doc.id,...doc.data()}));
  const transfers=approvedTransfersSnap.docs.map(doc=>({id:doc.id,...doc.data()}));
  const groupsBySchedule=new Map(groupsSnap.docs.map(doc=>[String(doc.id),doc.data()]));
  const paymentByStudent=new Map();
  for(const doc of paymentSnap.docs){const row=doc.data(),code=normalizeCode(row.studentCode);if(!code)continue;const total=paymentByStudent.get(code)||{expectedAmount:0,paidAmount:0};total.expectedAmount+=money(row.expectedAmount);total.paidAmount+=money(row.paidAmount);paymentByStudent.set(code,total);}
  const isPaid=row=>{const total=paymentByStudent.get(normalizeCode(row.studentCode||row.code||row.id));return !!total&&paymentStatus(total.expectedAmount,total.paidAmount)==='paid';};
  const pendingHomework=homeworkSnap?homeworkSnap.docs.map(doc=>({id:doc.id,...doc.data()})):[],pendingExams=examSnap?examSnap.docs.map(doc=>({id:doc.id,...doc.data()})):[],examAbsences=(examAbsenceSnap?.docs||[]).map(doc=>({id:doc.id,...doc.data()})).filter(row=>reportMonthForRow(row,['examDate','createdAt'])===date.slice(0,7));
  const attendanceMetrics=students.map(student=>{
    const studentCode=normalizeCode(student.studentCode||student.code||student.id),history=transfers.filter(row=>normalizeCode(row.studentCode)===studentCode),records=monthRows.filter(row=>normalizeCode(row.studentCode||row.studentId||row.code)===studentCode);
    const scheduleIds=new Set([student.scheduleId||student.groupId,...history.flatMap(row=>[row.currentScheduleId,row.targetScheduleId,row.previousScheduleId,row.oldScheduleId,row.newScheduleId])].filter(Boolean).map(String));
    const sessions=actualSessionsForStudent(student,monthSessions.filter(row=>scheduleIds.has(String(row.scheduleId||row.groupId||''))),records,history,groupsBySchedule);
    const result=calculateMonthlyReport({student,monthKey:date.slice(0,7),now:new Date(`${date}T23:59:59+03:00`),sessions,sessionsComplete:true,attendance:records,transfers:history,groupsBySchedule}).attendance;
    return {student,studentCode,result};
  });
  const atRisk=attendanceMetrics.map(({student,studentCode,result})=>({studentCode,studentName:text(student.studentName||student.name,100),grade:text(canonicalAcademicLabel(student.grade),80),group:text(student.group,100),absenceCount:result.absent})).filter(row=>row.absenceCount>=2).sort((a,b)=>b.absenceCount-a.absenceCount).slice(0,50);
  const unrecordedToday=attendanceMetrics.reduce((sum,{result})=>sum+result.rows.filter(row=>row.date===date&&row.method==='session_without_attendance').length,0);
  const attendance=attendanceMetrics.flatMap(({result})=>result.rows.filter(row=>row.date===date&&row.method!=='session_without_attendance'));
  return {date,students:students.map(row=>({studentCode:text(row.studentCode||row.code||row.id,40),studentName:text(row.studentName||row.name,100),grade:text(canonicalAcademicLabel(row.grade),80),group:text(row.group,100),scheduleId:text(row.scheduleId||row.groupId,100),parentPhone:digits(row.parentPhone),paid:isPaid(row)})),attendance,sessions:monthSessions.filter(row=>row.date===date),corrections:{homework:pendingHomework,exams:pendingExams,total:pendingHomework.length+pendingExams.length},alerts:{pendingBookings:bookingsSnap?.size||0,pendingTransfers:transferSnap?.size||0,unpaidStudents:students.filter(row=>!isPaid(row)).length,unrecordedToday,atRisk,examAbsences}};
});

exports.upsertClassSession = onCall(CALLABLE_OPTIONS, async request => {
  const staff=await requireStaff(request,['admin']);
  await rateLimit('admin-class-session',staff.uid,120,60*1000);
  const date=text(request.data?.date,10)||cairoDateKey(new Date()),scheduleId=cleanDocId(text(request.data?.scheduleId,100)),title=text(request.data?.title,160)||'حصة برمجة';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!scheduleId)throw new HttpsError('invalid-argument','اختر المجموعة وتاريخ الحصة.');
  const groupSnap=await db.collection('groups').doc(scheduleId).get();if(!groupSnap.exists)throw new HttpsError('not-found','المجموعة غير موجودة.');
  const group=groupSnap.data()||{},id=cleanDocId(text(request.data?.id,120)||`${scheduleId}_${date}`),ref=db.collection('class_sessions').doc(id);
  assertAttendanceDay(group.days||group.scheduleDays,date);
  const payload={id,date,title,scheduleId,groupId:scheduleId,group:text(group.name||group.group,100),grade:text(canonicalAcademicLabel(group.grade),80),academicYear:text(request.data?.academicYear,30),term:text(request.data?.term,40),assignmentId:text(request.data?.assignmentId,120),examId:text(request.data?.examId,120),status:['open','closed'].includes(request.data?.status)?request.data.status:'open',updatedByUid:staff.uid,updatedByEmail:staff.email||'',updatedAt:FieldValue.serverTimestamp()};
  await ref.set({...payload,createdAt:FieldValue.serverTimestamp()},{merge:true});await serverActivity(staff,'حفظ جلسة حصة',{sessionId:id,date,scheduleId});return {...payload,updatedAt:new Date().toISOString()};
});

exports.getClassSessionWorkspace = onCall(CALLABLE_OPTIONS, async request => {
  const staff=await requireStaff(request,['admin']);await rateLimit('admin-class-session-read',staff.uid,180,60*1000);
  const sessionId=cleanDocId(text(request.data?.sessionId,120));if(!sessionId)throw new HttpsError('invalid-argument','حدد جلسة الحصة.');
  const sessionSnap=await db.collection('class_sessions').doc(sessionId).get();if(!sessionSnap.exists)throw new HttpsError('not-found','جلسة الحصة غير موجودة.');
  const session={id:sessionSnap.id,...sessionSnap.data()},scheduleId=text(session.scheduleId||session.groupId,100),date=text(session.date,10);
  const [studentsSnap,attendanceSnap,recitationsSnap,transfers]=await Promise.all([db.collection('students').where('active','==',true).limit(251).get(),db.collection('attendance').where('date','==',date).limit(501).get(),db.collection('recitations').where('date','==',date).where('scheduleId','==',scheduleId).limit(1000).get().catch(()=>null),attendanceTransferHistoryBatch()]);
  if(studentsSnap.size>250||attendanceSnap.size>500)throw new HttpsError('resource-exhausted','سجلات الحصة تجاوزت حد العرض الآمن.');
  const attendance=new Map(),recitations=new Map((recitationsSnap?.docs||[]).map(doc=>[normalizeCode(doc.data().studentCode),{id:doc.id,...doc.data()}]));
  for(const doc of attendanceSnap.docs){const row=doc.data(),sessionSpecific=String(row.classSessionId||row.sessionId||'')===sessionId;
    if(!sessionSpecific&&(row.classSessionId||row.sessionId||row.scheduleId&&row.scheduleId!==scheduleId||row.group&&row.group!==session.group))continue;
    const code=normalizeCode(row.studentCode||row.studentId||row.code),previous=attendance.get(code);
    if(!previous||sessionSpecific&&!previous.classSessionId&&!previous.sessionId)attendance.set(code,{id:doc.id,...row});
  }
  return {session,students:studentsSnap.docs.map(doc=>({id:doc.id,...doc.data()})).filter(row=>row.active!==false&&membershipAt(row,transfers.get(normalizeCode(row.studentCode||row.code||row.id))||[],date)?.scheduleId===scheduleId).map(row=>{const studentCode=normalizeCode(row.studentCode||row.code||row.id),membership=membershipAt(row,transfers.get(studentCode)||[],date);return {studentCode,studentName:text(row.studentName||row.name,100),grade:text(canonicalAcademicLabel(row.grade),80),group:text(membership.group,100),attendance:attendance.get(studentCode)||null,recitation:recitations.get(studentCode)||null};})};
});

function studentResourcePayload(doc, kind, progress = {}) {
  const data = doc.data() || {};
  const fileUrl = safePublicUrl(data.fileUrl || data.url);
  const linkUrl = safeGoogleDriveUrl(data.linkUrl);
  const rawLectureCategory = String(data.lectureCategory || data.materialType || '').toLowerCase();
  return {
    id: text(data.id || doc.id, 120),
    kind,
    title: text(data.title, 200),
    desc: text(data.desc || data.description, 1200),
    content: text(data.content, 50000),
    answer: kind === 'question' && !['question_banks','bank_questions'].includes(doc.ref?.parent?.id) ? text(data.answer, 4000) : '',
    grade: text(canonicalAcademicLabel(data.grade), 80),
    group: text(data.group, 100),
    scheduleId: text(data.scheduleId || data.groupId, 100),
    unit: text(data.unit, 120),
    lecture: text(data.lecture, 120),
    lectureId: text(data.lectureId, 120),
    lectureSource: data.lectureId ? text(data.lectureSource || 'lectures', 40) : '',
    lectureTitle: text(data.lectureTitle, 220),
    lectureNumber: Math.max(0, Number(data.lectureNumber || data.order || 0)),
    order: Math.max(0, Number(data.order || data.lectureNumber || 0)),
    lectureCategory: text(['theory', 'practical'].includes(rawLectureCategory) ? rawLectureCategory : 'general', 20),
    resourceType: text(data.resourceType || data.materialType, 40),
    hasSummaryImage: lessonSummary.isSummaryTarget(text(doc.ref?.parent?.id,40),data) && lessonSummary.ownPath(data.summaryImagePath,text(doc.ref?.parent?.id,40),text(doc.id,120)),
    sourceCollection: text(data.sourceCollection || doc.ref?.parent?.id, 40),
    questionBank: data.questionBank === true || doc.ref?.parent?.id === 'question_banks',
    linkedAssignmentId: text(data.linkedAssignmentId || data.assignmentId, 120),
    linkedExamId: text(data.linkedExamId || data.examId, 120),
    linkUrl,
    fileUrl,
    filePath: text(data.filePath || data.path, 500),
    fileName: text(data.fileName, 220),
    fileType: text(data.fileType || data.type, 100),
    createdAt: text(data.createdAt, 60),
    progress: Math.max(0, Math.min(100, Number(progress.percent || 0))),
    viewed: progress.viewed === true,
    completed: progress.completed === true || Number(progress.percent || 0) >= 100,
    lastOpenedAt: reportIso(progress.lastOpenedAt || progress.updatedAt)
  };
}

exports.getStudentResources = onCall(CALLABLE_OPTIONS, async request => {
  const code = normalizeCode(request.data && request.data.code);
  await requirePortalSession(request, code, ['student']);
  await rateLimitStudentAction('student-resources', code, request, 60, 5000, 60 * 1000);
  const found = await getStudentPortalByCode(code);
  requireApprovedStudent(found.data);
  const studentCode = normalizeCode(found.data.studentCode || found.data.code || code);
  const grade = text(canonicalAcademicLabel(found.data.grade), 80);
  if (!grade) throw new HttpsError('failed-precondition', 'مسار الطالب غير محدد. تواصل مع الإدارة لتحديد المسار أولًا.');
  const [materialDocs, questionDocs, questionBankDocs, assignments, examDocs, progressSnap] = await Promise.all([
    targetedLearningDocs('materials', found.data),
    targetedLearningDocs('questions', found.data),
    targetedLearningDocs('question_banks', found.data),
    assignmentsForStudent(found.data),
    targetedLearningDocs('exams', found.data),
    db.collection('student_progress').doc(studentCode).collection('lectures').limit(500).get().catch(() => null)
  ]);
  const progress = new Map((progressSnap?.docs || []).map(doc => [doc.id, doc.data() || {}]));
  // Lists and direct access share a kind-specific policy; assessments retain enrolment checks.
  const visible = (doc, kind) => reusableLearningContentIsVisible(doc.data() || {}) && learningContentAccessAllowed(doc.data() || {}, found.data, kind);
  const banks = await visibleQuestionBanks(questionBankDocs, found.data, materialDocs);
  return {
    ...apiMetadata(),
    student: {
      studentCode,
      name: text(found.data.studentName || found.data.name, 100),
      grade,
      group: text(found.data.group, 100),
      scheduleId: text(found.data.scheduleId || found.data.groupId, 100)
    },
    materials: materialDocs.filter(doc => visible(doc, 'materials')).filter(doc => learningTargetMatchesStudent(doc.data() || {}, found.data)).map(doc => studentResourcePayload(doc, 'material', progress.get(doc.id))),
    questions: [
      ...banks.map(doc => studentResourcePayload(doc, 'question')),
      ...questionDocs.filter(doc => visible(doc, 'questions')).filter(doc => learningTargetMatchesStudent(doc.data() || {}, found.data)).map(doc => studentResourcePayload(doc, 'question'))
    ],
    assignments: assignments.map(row => publicAssignmentPayload(row, row.id)),
    exams: examDocs.map(doc=>({id:doc.id,...doc.data()}))
      .filter(exam=>examIsPublished(exam)&&learningTargetMatchesStudent(exam,found.data)&&contentAvailableAfterStudentJoined(exam,found.data,scheduledTimeMillis(exam.closeAt)?scheduledTimeMillis(exam.closeAt)-1:Date.now()))
      .map(exam=>({id:text(exam.id,120),title:text(exam.title,200),scheduleState:examScheduleState(exam),openAt:text(exam.openAt,60),closeAt:text(exam.closeAt,60),}))
  };
});

exports.submitAssignmentAnswer = onCall(CALLABLE_OPTIONS, async request => {
  const body = request.data || {};
  const studentCode = normalizeCode(body.studentCode);
  const assignmentId = cleanDocId(text(body.assignmentId, 120));
  if (!validLegacyOrStrongCode(studentCode) || !assignmentId) throw new HttpsError('invalid-argument', 'بيانات الواجب غير مكتملة.');
  await requirePortalSession(request, studentCode, ['student']);
  await rateLimitPublic('assignment-answer', `${studentCode}:${assignmentId}`, request, 8, 30, 60 * 60 * 1000);
  const [found, assignmentSnap] = await Promise.all([
    getStudentPortalByCode(studentCode),
    db.collection('assignments').doc(assignmentId).get()
  ]);
  requireApprovedStudent(found.data);
  if (!assignmentSnap.exists) throw new HttpsError('not-found', 'الواجب غير موجود.');
  const assignment = assignmentSnap.data() || {};
  if (assignment.type === 'file') throw new HttpsError('failed-precondition', 'هذا الواجب لا يقبل إجابة نصية.');
  const grade = text(found.data.grade, 80);
  if (!assignmentIsReleased(assignment) || !learningTargetMatchesStudent(assignment, found.data) || !contentAvailableAfterStudentJoined(assignment, found.data)) {
    throw new HttpsError('permission-denied', 'هذا الواجب غير متاح لمسار الطالب.');
  }
  const assignmentClosed = assignmentDueDatePassed(assignment, cairoDateKey(new Date()));
  const multiQuestions = Array.isArray(assignment.questions) ? assignment.questions.slice(0, 100) : [];
  let answerType = 'text';
  let answer = '';
  let selectedOption = null;
  let score = null;
  let autoScore = 0;
  let maxScore = Math.max(0.25, Number(assignment.totalScore || 1));
  let needsManualReview = false;
  let review = [];

  if (multiQuestions.length) {
    const rawAnswers = body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers) ? body.answers : {};
    if (jsonByteSize(rawAnswers) > 96 * 1024) throw new HttpsError('invalid-argument', 'حجم إجابات الواجب أكبر من الحد المسموح.');
    answerType = 'multi';
    review = multiQuestions.map((question, index) => {
      const qType = ['mcq','truefalse','code','text','fill'].includes(question.type) ? question.type : 'text';
      const mark = Math.max(0.25, Math.min(100, Number(question.mark || 1)));
      const raw = rawAnswers[String(index)] ?? rawAnswers[index] ?? '';
      if (qType === 'mcq' || qType === 'truefalse') {
        const choices = Array.isArray(question.choices) ? question.choices.slice(0, 8) : [];
        const selectedOption = objectiveIndex(raw, choices);
        const correctIndex = objectiveIndex(question.correctIndex, choices);
        if (correctIndex === null) throw new HttpsError('failed-precondition', 'إجابة السؤال الصحيحة غير محددة. راجع المدرس.');
        if (!Number.isInteger(selectedOption) || selectedOption < 0 || selectedOption >= choices.length) throw new HttpsError('invalid-argument', `أجب عن السؤال ${index + 1}.`);
        const correct = selectedOption === correctIndex;
        if (correct) autoScore += mark;
        return { question: text(question.question,1500), type:qType, answer:text(choices[selectedOption],700), correct, correctAnswer:text(choices[correctIndex]||'',700), mark, awardedMark:correct?mark:0 };
      }
      const answer = qType === 'code' ? readExamAnswer(question,raw,index) : text(raw,5000);
      if (!answer.trim()) throw new HttpsError('invalid-argument', `أجب عن السؤال ${index + 1}.`);
      if(qType==='fill'){const correct=gradeFillAnswer(answer,question.modelAnswer);if(correct===true)autoScore+=mark;if(correct===null)needsManualReview=true;return {question:text(question.question,1500),type:qType,answer,correct,correctAnswer:text(question.modelAnswer,2000)||'يصححها المدرس',mark,awardedMark:correct===null?null:correct?mark:0};}
      needsManualReview = true;
      return { question:text(question.question,1500), type:qType, answer, correct:null, correctAnswer:text(question.modelAnswer,2000)||'يصححها المدرس', mark, awardedMark:null };
    });
    maxScore = review.reduce((sum, row) => sum + row.mark, 0);
    score = needsManualReview ? null : autoScore;
  } else {
    const type = ['mcq', 'truefalse', 'code', 'text'].includes(assignment.type) ? assignment.type : 'text';
    answerType = type;
    answer = type === 'code' ? readExamAnswer({type:'code'},body.answer,0) : text(body.answer,5000);
    if (type === 'mcq' || type === 'truefalse') {
      const choices = Array.isArray(assignment.choices) ? assignment.choices.slice(0, 8) : [];
      selectedOption = objectiveIndex(body.selectedOption, choices);
      if (objectiveIndex(assignment.correctIndex, choices) === null) throw new HttpsError('failed-precondition', 'إجابة السؤال الصحيحة غير محددة. راجع المدرس.');
      if (!Number.isInteger(selectedOption) || selectedOption < 0 || selectedOption >= choices.length) throw new HttpsError('invalid-argument', 'اختار إجابة من الاختيارات.');
      answer = text(choices[selectedOption], 700);
      const correct = selectedOption === Number(assignment.correctIndex);
      autoScore = correct ? maxScore : 0;
      score = autoScore;
      review = [{ question: text(assignment.question || assignment.title, 1500), type, answer, correct, correctAnswer: text(choices[Number(assignment.correctIndex)] || '', 700), mark: maxScore, awardedMark: autoScore }];
    } else {
      if (!answer.trim()) throw new HttpsError('invalid-argument', type === 'code' ? 'اكتب الكود قبل التسليم.' : 'اكتب إجابة الواجب.');
      needsManualReview = true;
      review = [{ question: text(assignment.question || assignment.title, 1500), type, answer, correct: null, correctAnswer: text(assignment.modelAnswer, 2000) || 'يصححها المدرس', mark: maxScore, awardedMark: null }];
    }
  }

  const lockId = homeworkLockId(assignmentId, studentCode);
  const lockRef = db.collection('homework_submission_locks').doc(lockId);
  const firstSubmissionRef = db.collection('homework_submissions').doc(lockId);
  const submittedAt = new Date().toISOString();
  const assignmentSnapshot = {
    assignmentId,
    title: text(assignment.title, 200),
    version: Math.max(1, Number(assignment.version || 1)),
    publishAt: text(assignment.publishAt, 60),
    dueDate: text(assignment.dueDate, 60),
    closeAt: text(assignment.closeAt, 60),
    totalScore: maxScore,
    questions: multiQuestions.length ? multiQuestions : [{ type: answerType, question: text(assignment.question || assignment.title, 1500), choices: Array.isArray(assignment.choices) ? assignment.choices : [], correctIndex: ['mcq','truefalse'].includes(answerType) ? objectiveIndex(assignment.correctIndex, assignment.choices) : null, modelAnswer: assignment.modelAnswer || '', mark: maxScore }]
  };

  const committed = await db.runTransaction(async tx => {
    const [lockSnap, firstSubmissionSnap] = await Promise.all([tx.get(lockRef), tx.get(firstSubmissionRef)]);
    const lock = lockSnap.exists ? lockSnap.data() : null;
    const submittedAttempts = Math.max(firstSubmissionSnap.exists ? 1 : 0, Number(lock?.submittedAttempts || 0));
    const nextAttempt = submittedAttempts + 1;
    const grantRef = nextAttempt > 1 ? db.collection('homework_attempt_grants').doc(`${lockId}_${nextAttempt}`) : null;
    const grantSnap = grantRef ? await tx.get(grantRef) : null;
    const grant = grantSnap?.exists ? { id: grantSnap.id, ...grantSnap.data() } : null;
    const decision = decideHomeworkAttempt({ lock, legacySubmissionExists: firstSubmissionSnap.exists, grant });
    if (!decision.allowed) {
      const existingId=cleanDocId(text(lock?.latestSubmissionId||firstSubmissionRef.id,120)),existingRef=db.collection('homework_submissions').doc(existingId),existingSnap=existingId===firstSubmissionRef.id?firstSubmissionSnap:await tx.get(existingRef);
      if(existingSnap.exists)return {submissionId:existingSnap.id,submission:existingSnap.data(),duplicate:true};
      throw new HttpsError('already-exists', 'تم تسليم الواجب بالفعل ولا يمكن استبدال الإجابة أو الدرجة.');
    }
    if (assignmentClosed && decision.attemptNumber === 1) throw new HttpsError('deadline-exceeded', 'انتهى موعد تسليم هذا الواجب.');
    const submissionId = submissionIdForAttempt(lockId, decision.attemptNumber);
    const submissionRef = db.collection('homework_submissions').doc(submissionId);
    if (decision.attemptNumber > 1) {
      const existingAttempt = await tx.get(submissionRef);
      if (existingAttempt.exists) throw new HttpsError('already-exists', 'تم استخدام المحاولة الإضافية بالفعل.');
    }
    const submission = {
      id: submissionId,
      lockId,
      assignmentId,
      assignmentVersion: assignmentSnapshot.version,
      assignmentSnapshot,
      homeworkTitle: assignmentSnapshot.title,
      title: assignmentSnapshot.title,
      type: 'homework',
      answerType,
      answer,
      selectedOption,
      answers: review,
      score,
      autoScore,
      maxScore,
      revealCorrectAnswersAfterClose: false,
      revealCorrectAnswersAfterGrading: true,
      needsManualReview,
      status: needsManualReview ? 'بانتظار تصحيح المدرس' : 'تم تصحيح الواجب',
      completed: true,
      approved: !needsManualReview,
      attemptNumber: decision.attemptNumber,
      studentCode,
      studentName: text(found.data.studentName || found.data.name, 100),
      grade,
      group: text(found.data.group, 100),
      method: 'student_assignment_answer',
      submittedAt,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };
    tx.create(submissionRef, submission);
    tx.set(lockRef, {
      lockId,
      assignmentId,
      studentCode,
      submittedAttempts: decision.attemptNumber,
      latestSubmissionId: submissionId,
      latestAttemptNumber: decision.attemptNumber,
      latestSubmittedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: lock?.createdAt || FieldValue.serverTimestamp()
    }, { merge: true });
    if (grantRef) tx.update(grantRef, { status: 'used', usedAt: FieldValue.serverTimestamp(), submissionId, updatedAt: FieldValue.serverTimestamp() });
    return { submissionId, submission, duplicate:false };
  });
  if (!committed.duplicate) {
    // The submission is already committed. Observe both invalidations without
    // turning a report/cache failure into a failed student submission.
    // Existing source triggers invalidate monthly reports; the live leaderboard
    // cache also expires after five minutes. Duplicate retries do not repeat
    // these invalidation writes.
    const invalidations = await Promise.allSettled([
      Promise.resolve().then(() => markLeaderboardDirty('assignment-submitted')),
      Promise.resolve().then(() => markStudentMonthlyReportDirty(studentCode, committed.submission?.submittedAt || submittedAt, 'homework-submitted'))
    ]);
    invalidations.forEach((result, index) => {
      if (result.status === 'rejected') console.warn('homework-submit-post-commit-failed', {
        stage: 'post-commit',
        dependency: index === 0 ? 'leaderboard' : 'monthly-report',
        code: text(result.reason?.code || 'internal', 60),
        committed: true
      });
    });
  }
  const publicSubmission = publicHomeworkProjection(committed.submission);
  return {
    ok: true,
    duplicate: committed.duplicate===true,
    assignmentId,
    submissionId: committed.submissionId,
    attemptNumber: publicSubmission.attemptNumber,
    score: publicSubmission.score,
    maxScore: publicSubmission.maxScore,
    needsManualReview: publicSubmission.needsManualReview,
    status: publicSubmission.status,
    submission: publicSubmission
  };
});

exports.reviewHomeworkSubmission = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const submissionId = cleanDocId(text(request.data?.submissionId, 120));
  const awarded = request.data?.awarded && typeof request.data.awarded === 'object' ? request.data.awarded : {};
  if (!submissionId) throw new HttpsError('invalid-argument', 'رقم تسليم الواجب غير صالح.');
  if (Array.isArray(awarded) || Object.keys(awarded).length > 100 || jsonByteSize(awarded) > 16 * 1024) throw new HttpsError('invalid-argument', 'بيانات التصحيح أكبر من الحد المسموح.');
  const reason = text(request.data?.reason || request.data?.comment, 800);
  const ref = db.collection('homework_submissions').doc(submissionId);
  const result = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'تسليم الواجب غير موجود.');
    const submission = snap.data() || {};
    const answers = Array.isArray(submission.answers) ? submission.answers.map((answer, index) => {
      const mark = Math.max(0.25, Number(answer.mark || 1));
      const value = Math.max(0, Math.min(mark, Number(awarded[String(index)] ?? answer.awardedMark ?? 0) || 0));
      return { ...answer, awardedMark:value, correct:value===mark, teacherReviewed:true };
    }) : [];
    if (!answers.length) throw new HttpsError('failed-precondition', 'لا توجد إجابات قابلة للتصحيح.');
    const maxScore = answers.reduce((sum, answer) => sum + Number(answer.mark || 1), 0);
    const score = answers.reduce((sum, answer) => sum + Number(answer.awardedMark || 0), 0);
    const oldGrade = submission.score !== null && submission.score !== undefined && submission.score !== '' && Number.isFinite(Number(submission.score)) ? Number(submission.score) : null;
    const oldMaxScore = Number.isFinite(Number(submission.maxScore)) ? Number(submission.maxScore) : null;
    const reviewType=submission.reviewedAt||submission.needsManualReview===false?'revision':'manual';
    const studentCode=normalizeCode(submission.studentCode),submittedAt=reportIso(submission.submittedAt||submission.createdAt||new Date());
    const reviewRef = db.collection('homework_review_history').doc();
    tx.set(ref, {answers,score,maxScore,needsManualReview:false,approved:true,status:'تم تصحيح الواجب',reviewedBy:staff.email||staff.uid,reviewerUid:staff.uid,reviewerEmail:staff.email||'',reviewedAt:FieldValue.serverTimestamp(),reviewRevision:FieldValue.increment(1),lastReviewType:reviewType,updatedAt:FieldValue.serverTimestamp()},{merge:true});
    tx.create(reviewRef, {id:reviewRef.id,submissionId,assignmentId:text(submission.assignmentId,120),studentCode,oldGrade,oldMaxScore,newGrade:score,newMaxScore:maxScore,reviewType,reviewerUid:staff.uid,reviewerEmail:staff.email||'',reviewerRole:staff.role||'',comment:reason,createdAt:FieldValue.serverTimestamp()});
    tx.create(db.collection('activityLog').doc(), {action:reviewType==='revision'?'تعديل تصحيح واجب':'تصحيح واجب',actorUid:staff.uid,actorEmail:staff.email||'',actorRole:staff.role||'',metadata:{submissionId,assignmentId:text(submission.assignmentId,120),studentCode,score,maxScore,reviewType},createdAt:FieldValue.serverTimestamp()});
    return { score, maxScore, studentCode, submittedAt };
  });
  const reviewDate=new Date(),reportDates=new Map([result.submittedAt,reviewDate].map(date=>[cairoDateKey(date).slice(0,7),date]));
  await Promise.all([markLeaderboardDirty('homework-reviewed'),...[...reportDates.values()].map(date=>markStudentMonthlyReportDirty(result.studentCode,date,'homework-reviewed'))]);
  return {ok:true,submissionId,score:result.score,maxScore:result.maxScore};
});

exports.reviewExamAttempt = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const attemptId = cleanDocId(text(request.data?.attemptId, 120));
  const awarded = request.data?.awarded && typeof request.data.awarded === 'object' ? request.data.awarded : {};
  const reason = text(request.data?.reason || request.data?.comment, 800);
  if (!attemptId) throw new HttpsError('invalid-argument', 'رقم محاولة الامتحان غير صالح.');
  if (Array.isArray(awarded) || Object.keys(awarded).length > 200 || jsonByteSize(awarded) > 32 * 1024) throw new HttpsError('invalid-argument', 'بيانات التصحيح أكبر من الحد المسموح.');
  const attemptRef = db.collection('exam_attempts').doc(attemptId);
  const result = await db.runTransaction(async tx => {
    const attemptSnap = await tx.get(attemptRef);
    if (!attemptSnap.exists) throw new HttpsError('not-found', 'محاولة الامتحان غير موجودة.');
    const attempt = attemptSnap.data() || {};
    const answers = Array.isArray(attempt.answers) ? attempt.answers.slice(0, 200).map((answer, index) => {
      const mark = Math.max(0.25, Number(answer.mark || 1));
      const value = Math.max(0, Math.min(mark, Number(awarded[String(index)] ?? answer.awardedMark ?? 0) || 0));
      return { ...answer, awardedMark: value, correct: value === mark, adminReviewed: true };
    }) : [];
    if (!answers.length) throw new HttpsError('failed-precondition', 'لا توجد إجابات قابلة للتصحيح.');
    const maxScore = answers.reduce((sum, answer) => sum + Number(answer.mark || 1), 0);
    const score = answers.reduce((sum, answer) => sum + Number(answer.awardedMark || 0), 0);
    const studentCode = normalizeCode(attempt.studentCode);
    const examId = cleanDocId(text(attempt.examId, 120));
    if (!validLegacyOrStrongCode(studentCode) || !examId) throw new HttpsError('failed-precondition', 'بيانات المحاولة غير مكتملة.');
    const parentRef = db.collection('student_attempts').doc(cleanDocId(studentCode));
    const [examSnap, summarySnap, parentSnap] = await Promise.all([
      tx.get(db.collection('exams').doc(examId)),
      tx.get(parentRef.collection('attempts').doc(attemptId)),
      tx.get(parentRef)
    ]);
    const exam = examSnap.exists ? examSnap.data() || {} : {};
    const reveal = exam.revealCorrectAnswersAfterGrading === true;
    const reviewedAt = new Date().toISOString();
    const reviewType=attempt.status==='corrected'||attempt.reviewedAt?'revision':attempt.needsManualReview===true||attempt.status==='pending_manual'?'manual':'automatic_override';
    const publicReview = answers.map(answer => ({
      question: text(answer.question, 1500),
      type: text(answer.type, 30),
      answer: String(answer.answer ?? ''),
      mark: Math.max(0.25, Number(answer.mark || 1)),
      awardedMark: Number(answer.awardedMark || 0),
      correct: answer.correct === true,
      ...(reveal ? { correctAnswer: text(answer.correctAnswer, 4000) } : {})
    }));
    const summary = {
      ...(summarySnap.exists ? summarySnap.data() : {}),
      id: attemptId,
      examId,
      examTitle: text(attempt.examTitle, 200),
      submittedAt: text(attempt.submittedAt, 60),
      attemptNumber: Math.max(1, Number(attempt.attemptNumber || attempt.attemptSequence || 1)),
      score,
      autoScore: attempt.autoScore === null || attempt.autoScore === undefined ? null : Number(attempt.autoScore),
      maxScore,
      review: publicReview,
      answersRevealed: reveal,
      needsManualReview: false,
      status: 'corrected',
      reviewedAt
    };
    tx.set(attemptRef, { answers, score, maxScore, needsManualReview:false, status:'corrected', reviewedByUid:staff.uid, reviewedByEmail:staff.email||'', reviewedAt:FieldValue.serverTimestamp(), reviewRevision:FieldValue.increment(1), lastReviewType:reviewType, updatedAt:FieldValue.serverTimestamp() }, { merge:true });
    // Invalidate before returning the review result; the Firestore trigger can
    // arrive after the next report request (including for an earlier month).
    tx.set(db.collection('monthly_report_state').doc(studentCode),{version:FieldValue.increment(1),updatedAt:FieldValue.serverTimestamp()},{merge:true});
    tx.set(parentRef.collection('attempts').doc(attemptId), summary, { merge:true });
    const existingLast = parentSnap.exists ? parentSnap.data()?.lastAttempt : null;
    const correctedIsLatest = !existingLast || String(existingLast.id || '') === attemptId || String(existingLast.submittedAt || '') <= String(summary.submittedAt || '');
    tx.set(parentRef, { studentCode, ...(correctedIsLatest ? {lastAttempt:summary} : {}), updatedAt:FieldValue.serverTimestamp() }, { merge:true });
    tx.create(db.collection('exam_review_history').doc(), { attemptId, examId, studentCode, oldGrade:attempt.score ?? null, oldMaxScore:attempt.maxScore ?? null, newGrade:score, newMaxScore:maxScore, reviewType, reviewerUid:staff.uid, reviewerEmail:staff.email||'', reviewerRole:staff.role||'', comment:reason, createdAt:FieldValue.serverTimestamp() });
    tx.create(db.collection('activityLog').doc(), { action:reviewType==='automatic_override'?'تعديل التصحيح التلقائي':reviewType==='revision'?'إعادة مراجعة تصحيح امتحان':'تصحيح امتحان', actorUid:staff.uid, actorEmail:staff.email||'', actorRole:staff.role||'', metadata:{attemptId,examId,studentCode,score,maxScore,reviewType}, createdAt:FieldValue.serverTimestamp() });
    return {summary,studentCode,submittedAt:summary.submittedAt};
  });
  await Promise.all([markLeaderboardDirty('exam-reviewed'),markStudentMonthlyReportDirty(result.studentCode,result.submittedAt,'exam-reviewed')]);
  return { ok:true, attempt:result.summary };
});

exports.grantHomeworkRetake = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const assignmentId = cleanDocId(text(request.data?.assignmentId, 120));
  const studentCode = normalizeCode(request.data?.studentCode);
  const reason = text(request.data?.reason, 800);
  if (!assignmentId || !validLegacyOrStrongCode(studentCode)) throw new HttpsError('invalid-argument', 'بيانات الطالب أو الواجب غير مكتملة.');
  if (reason.length < 3) throw new HttpsError('invalid-argument', 'اكتب سبب فتح المحاولة الإضافية.');
  const lockId = homeworkLockId(assignmentId, studentCode);
  const lockRef = db.collection('homework_submission_locks').doc(lockId);
  const firstSubmissionRef = db.collection('homework_submissions').doc(lockId);
  const result = await db.runTransaction(async tx => {
    const [lockSnap, firstSubmissionSnap] = await Promise.all([tx.get(lockRef), tx.get(firstSubmissionRef)]);
    const lock = lockSnap.exists ? lockSnap.data() : {};
    const submittedAttempts = Math.max(firstSubmissionSnap.exists ? 1 : 0, Number(lock.submittedAttempts || 0));
    if (!submittedAttempts) throw new HttpsError('failed-precondition', 'لا يوجد تسليم سابق لفتح محاولة إضافية بعده.');
    const attemptNumber = submittedAttempts + 1;
    const grantRef = db.collection('homework_attempt_grants').doc(`${lockId}_${attemptNumber}`);
    const existingGrant = await tx.get(grantRef);
    if (existingGrant.exists && existingGrant.data().status === 'open') throw new HttpsError('already-exists', 'توجد محاولة إضافية مفتوحة بالفعل لهذا الطالب.');
    if (existingGrant.exists && existingGrant.data().status === 'used') throw new HttpsError('already-exists', 'تم استخدام هذه المحاولة الإضافية بالفعل.');
    tx.create(grantRef, {
      id: grantRef.id,
      lockId,
      assignmentId,
      studentCode,
      attemptNumber,
      reason,
      status: 'open',
      openedBy: staff.email || staff.uid,
      openedByUid: staff.uid,
      openedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.set(lockRef, { lockId, assignmentId, studentCode, submittedAttempts, openAttemptNumber: attemptNumber, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { grantId: grantRef.id, attemptNumber };
  });
  await serverActivity(staff, 'فتح محاولة واجب إضافية', { assignmentId, studentCode, attemptNumber: result.attemptNumber, reason });
  return { ok: true, assignmentId, studentCode, ...result, reason, openedBy: staff.email || staff.uid, openedAt: new Date().toISOString() };
});

exports.migratePlatformV63 = onCall({ region: 'europe-west1', timeoutSeconds: 540, memory: '1GiB', invoker: 'public' }, async request => {
  const staff = await requireStaff(request, ['admin']);
  const apply = request.data?.apply === true;
  if (apply && request.data?.confirmation !== 'MIGRATE-PLATFORM-V63') throw new HttpsError('failed-precondition', 'اكتب رمز تأكيد ترحيل V63.');
  const [studentsSnap, submissionsSnap, groupsSnap, locksSnap] = await Promise.all([
    db.collection('students').get(),
    db.collection('homework_submissions').where('method', '==', 'student_assignment_answer').get(),
    db.collection('groups').get(),
    db.collection('homework_submission_locks').get()
  ]);
  const report = { apply, studentsScanned: studentsSnap.size, attendanceCodesCreated: 0, homeworkLocksCreated: 0, groupsRecounted: groupsSnap.size, backupName: '' };
  if (apply) report.backupName = (await createPlatformBackup('pre-platform-v63-migration', staff)).name;
  const groupCounts = new Map(groupsSnap.docs.map(doc => [doc.id, 0]));
  studentsSnap.docs.forEach(doc => {
    const student = doc.data() || {};
    const scheduleId = text(student.scheduleId || student.groupId, 100);
    if (student.active !== false && scheduleId && groupCounts.has(scheduleId)) groupCounts.set(scheduleId, groupCounts.get(scheduleId) + 1);
  });
  const lockData = new Map(locksSnap.docs.map(doc => [doc.id, doc.data()]));
  const existingLockIds = new Set(locksSnap.docs.map(doc => doc.id));
  submissionsSnap.docs.forEach(doc => {
    const row = doc.data() || {};
    if (!row.assignmentId || !row.studentCode) return;
    const lockId = homeworkLockId(row.assignmentId, normalizeCode(row.studentCode));
    const attemptNumber = Math.max(1, Number(row.attemptNumber || 1));
    const current = lockData.get(lockId) || {};
    if (attemptNumber >= Number(current.submittedAttempts || 0)) lockData.set(lockId, { ...current, lockId, assignmentId: row.assignmentId, studentCode: normalizeCode(row.studentCode), submittedAttempts: attemptNumber, latestAttemptNumber: attemptNumber, latestSubmissionId: doc.id });
  });
  const writes = [];
  studentsSnap.docs.forEach(doc => {
    const student = doc.data() || {};
    if (student.attendanceCode) return;
    report.attendanceCodesCreated += 1;
    const attendanceCode = randomAttendanceCode();
    const studentCode = normalizeCode(student.studentCode || student.code || doc.id);
    const patch = { attendanceCode, securitySchemaVersion: 63, securityMigratedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
    writes.push(batch => batch.set(doc.ref, patch, { merge: true }));
    if (studentCode) {
      writes.push(batch => batch.set(db.collection('student_portal').doc(cleanDocId(studentCode)), patch, { merge: true }));
      writes.push(batch => batch.set(db.collection('parent_portal').doc(cleanDocId(studentCode)), patch, { merge: true }));
    }
  });
  lockData.forEach((row, lockId) => {
    if (!existingLockIds.has(lockId)) report.homeworkLocksCreated += 1;
    writes.push(batch => batch.set(db.collection('homework_submission_locks').doc(lockId), { ...row, updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
  });
  groupCounts.forEach((count, groupId) => writes.push(batch => batch.set(db.collection('groups').doc(groupId), { enrolledCount: count, countUpdatedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true })));
  writes.push(batch => batch.set(db.collection('settings').doc('platform'), {
    schemaVersion: 63,
    gradingWeights: { exam: 40, homework: 25, practical: 15, manual: 20 },
    securityMigrationV63: apply ? 'applied' : 'dry-run',
    securityMigrationV63At: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true }));
  if (apply && writes.length) await commitServerWrites(writes, 380);
  await serverActivity(staff, apply ? 'تنفيذ ترحيل المنصة V63' : 'فحص ترحيل المنصة V63', report);
  return report;
});

const leaderboardStateRef = db.collection('_system').doc('leaderboard');
const leaderboardCacheByPeriod = new Map();
const leaderboardRequests = new Map();

async function markLeaderboardDirty(reason = 'activity') {
  try {
    await leaderboardStateRef.set({
      version: FieldValue.increment(1),
      reason: text(reason, 60),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  } catch (error) {
    console.warn('leaderboard-dirty-marker-failed', error?.message || error);
  }
}

async function markStudentMonthlyReportDirty(studentCode, activityDate, reason = 'assessment-updated') {
  const normalized=normalizeCode(studentCode),monthKey=cairoDateKey(activityDate||new Date()).slice(0,7);
  if(!validLegacyOrStrongCode(normalized)||!/^\d{4}-\d{2}$/.test(monthKey))return;
  try{
    await db.collection('monthly_reports').doc(cleanDocId(`${normalized}_${monthKey}`)).set({
      studentCode:normalized,
      monthKey,
      invalidatedAt:FieldValue.serverTimestamp(),
      invalidationReason:text(reason,80),
      updatedAt:FieldValue.serverTimestamp()
    },{merge:true});
  }catch(error){console.warn('monthly-report-dirty-marker-failed',normalized,monthKey,error?.message||error);}
}

function cairoDateKey(value = new Date()) {
  let date;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value.slice(0, 10);
  if (value && typeof value.toDate === 'function') date = value.toDate();
  else date = value instanceof Date ? value : new Date(value);
  if (!date || Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function leaderboardRecordDate(row = {}) {
  return cairoDateKey(row.submittedAt || row.date || row.examDate || row.createdAt || row.updatedAt || '');
}

async function fetchAllCollectionDocuments(collection, configure = query => query, pageSize = 500) {
  const docs = [];
  let cursor = null;
  do {
    let query = configure(db.collection(collection)).limit(pageSize);
    if (cursor) query = query.startAfter(cursor);
    const snap = await query.get();
    docs.push(...snap.docs);
    cursor = snap.size === pageSize ? snap.docs[snap.docs.length - 1] : null;
  } while (cursor);
  return { docs };
}

const canonicalLeaderboardGrade = value => text(canonicalAcademicLabel(value), 50);
const DEFAULT_MOTIVATION_CONFIG={weights:{exams:30,attendance:25,homeworkCompletion:20,homeworkGrade:10,practical:10,teacherBonus:5},penalties:{absence:2,consecutiveAbsence:5,missedExam:5,missingHomework:2,lateHomework:1}};
function boundedMotivationNumber(value,fallback,min=0,max=100){const parsed=Number(value);return Number.isFinite(parsed)?Math.max(min,Math.min(max,parsed)):fallback;}
function motivationConfigFromSettings(settings={}){const raw=settings.motivationConfig||{},weights=raw.weights||{},penalties=raw.penalties||{};return {weights:{exams:boundedMotivationNumber(weights.exams,30),attendance:boundedMotivationNumber(weights.attendance,25),homeworkCompletion:boundedMotivationNumber(weights.homeworkCompletion,20),homeworkGrade:boundedMotivationNumber(weights.homeworkGrade,10),practical:boundedMotivationNumber(weights.practical,10),teacherBonus:boundedMotivationNumber(weights.teacherBonus,5,0,20)},penalties:{absence:boundedMotivationNumber(penalties.absence,2,0,20),consecutiveAbsence:boundedMotivationNumber(penalties.consecutiveAbsence,5,0,30),missedExam:boundedMotivationNumber(penalties.missedExam,5,0,30),missingHomework:boundedMotivationNumber(penalties.missingHomework,2,0,20),lateHomework:boundedMotivationNumber(penalties.lateHomework,1,0,20)}};}

function leaderboardPeriod(academicYear='',monthName='') {
  if(!academicYear||!monthName){
    const monthKey=cairoDateKey(new Date()).slice(0,7),year=Number(monthKey.slice(0,4)),month=Number(monthKey.slice(5,7));
    return {monthKey,monthName:PAYMENT_MONTH_NAMES[month-1]||'',academicYear:month>=7?`${year}/${year+1}`:`${year-1}/${year}`};
  }
  const startYear=Number(String(academicYear).match(/^\d{4}/)?.[0]),monthIndex=PAYMENT_MONTH_NAMES.indexOf(monthName);
  if(!Number.isInteger(startYear)||monthIndex<0)throw new HttpsError('invalid-argument','اختر عامًا دراسيًا وشهرًا صحيحين.');
  const calendarYear=monthIndex>=6?startYear:startYear+1;
  return {monthKey:`${calendarYear}-${String(monthIndex+1).padStart(2,'0')}`,monthName,academicYear};
}

function previousLeaderboardPeriod(){
  const current=leaderboardPeriod(),[year,month]=current.monthKey.split('-').map(Number),date=new Date(Date.UTC(year,month-2,1));
  const previousYear=date.getUTCFullYear(),previousMonth=date.getUTCMonth()+1;
  return {monthKey:`${previousYear}-${String(previousMonth).padStart(2,'0')}`,monthName:PAYMENT_MONTH_NAMES[previousMonth-1]||'',academicYear:previousMonth>=7?`${previousYear}/${previousYear+1}`:`${previousYear-1}/${previousYear}`};
}

function previousPeriodFor(period){const [year,month]=period.monthKey.split('-').map(Number),date=new Date(Date.UTC(year,month-2,1)),previousYear=date.getUTCFullYear(),previousMonth=date.getUTCMonth()+1;return {monthKey:`${previousYear}-${String(previousMonth).padStart(2,'0')}`,monthName:PAYMENT_MONTH_NAMES[previousMonth-1]||'',academicYear:previousMonth>=7?`${previousYear}/${previousYear+1}`:`${previousYear-1}/${previousYear}`};}
function periodFromMonthKey(monthKey){const match=String(monthKey||'').match(/^(\d{4})-(\d{2})$/);if(!match)return leaderboardPeriod();const year=Number(match[1]),month=Number(match[2]);return {monthKey,monthName:PAYMENT_MONTH_NAMES[month-1]||'',academicYear:month>=7?`${year}/${year+1}`:`${year-1}/${year}`};}

async function leaderboardRowsForPeriod(academicYear='',monthName='',options={}) {
  const stateSnap=await leaderboardStateRef.get().catch(()=>null);
  // An unknown version cannot safely share work with another request.
  if(!stateSnap)return calculateLeaderboardRowsForPeriod(academicYear,monthName,options,stateSnap);
  const version=stateSnap.exists?Number(stateSnap.data()?.version||0):0;
  const key=JSON.stringify([leaderboardPeriod(academicYear,monthName).monthKey,version,options.recalculate===true,options.forceFresh===true,options.includeAll===true,options.frozenOnly===true]);
  if(leaderboardRequests.has(key))return leaderboardRequests.get(key);
  const pending=calculateLeaderboardRowsForPeriod(academicYear,monthName,options,stateSnap);
  leaderboardRequests.set(key,pending);
  try{return await pending;}
  finally{if(leaderboardRequests.get(key)===pending)leaderboardRequests.delete(key);}
}

async function calculateLeaderboardRowsForPeriod(academicYear,monthName,options,stateSnap) {
  const period=leaderboardPeriod(academicYear,monthName);
  const currentPeriod=leaderboardPeriod();
  const stateVersion = stateSnap?.exists ? Number(stateSnap.data()?.version || 0) : 0;
  if(period.monthKey!==currentPeriod.monthKey&&options.frozenOnly===true&&options.recalculate!==true){
    const rankings=await readLockedRankings(db,period,ACADEMIC_GRADES,hash);
    return rankings?rankings.flatMap(group=>group.rows).sort((a,b)=>Number(b.score||0)-Number(a.score||0)):[];
  }
  if(period.monthKey!==currentPeriod.monthKey&&options.recalculate!==true&&options.includeAll!==true){
    // A frozen snapshot is independent of the live source version.
    const archived=await db.collection('leaderboard_archives').where('monthKey','==',period.monthKey).limit(ACADEMIC_GRADES.length).get();
    if(!archived.empty&&(archived.docs.every(doc=>doc.data()?.lockedAt)||archived.docs.every(doc=>Number(doc.data()?.sourceVersion)===stateVersion&&doc.data()?.attendancePolicyVersion==='monthly-v12-scheduled-session-attendance')))
      return archived.docs.flatMap(doc=>Array.isArray(doc.data()?.rows)?doc.data().rows:[]).sort((a,b)=>Number(b.score||0)-Number(a.score||0));
  }
  const cached=leaderboardCacheByPeriod.get(period.monthKey);
  if(stateSnap&&options.forceFresh!==true&&cached&&cached.expiresAt>Date.now()&&cached.version===stateVersion&&(!options.includeAll||cached.allRows))return options.includeAll?cached.allRows:cached.rows;
  const [periodYear,periodMonth]=period.monthKey.split('-').map(Number),nextMonthDate=new Date(Date.UTC(periodYear,periodMonth,1)),nextMonthKey=`${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth()+1).padStart(2,'0')}`,periodStart=`${period.monthKey}-01`,periodEnd=`${nextMonthKey}-01`;
  const [studentsSnap, attendanceSnap, gradesSnap, examAttemptsSnap, homeworkSnap, recitationSnap, assignmentSnap, motivationSnap, examAbsenceSnap,settingsSnap,sessionsSnap,transfersSnap,groupsSnap] = await Promise.all([
    fetchAllCollectionDocuments('students', query => query.where('active', '==', true)),
    fetchAllCollectionDocuments('attendance',query=>query.where('date','>=',periodStart).where('date','<',periodEnd)),
    fetchAllCollectionDocuments('grades',query=>query.where('date','>=',periodStart).where('date','<',periodEnd)),
    fetchAllCollectionDocuments('exam_attempts',query=>query.where('submittedAt','>=',periodStart).where('submittedAt','<',periodEnd)),
    Promise.all([
      fetchAllCollectionDocuments('homework_submissions',query=>query.where('submittedAt','>=',periodStart).where('submittedAt','<',periodEnd)),
      fetchAllCollectionDocuments('homework_submissions',query=>query.where('date','>=',periodStart).where('date','<',periodEnd)),
      ...['submittedAt','createdAt','reviewedAt','gradedAt'].flatMap(field=>[
        fetchAllCollectionDocuments('homework_submissions',query=>query.where(field,'>=',new Date(new Date(periodStart+'T00:00:00Z').getTime()-86400000).toISOString().slice(0,10)).where(field,'<',new Date(new Date(periodEnd+'T00:00:00Z').getTime()+86400000).toISOString().slice(0,10))),
        fetchAllCollectionDocuments('homework_submissions',query=>query.where(field,'>=',new Date(new Date(periodStart+'T00:00:00Z').getTime()-86400000)).where(field,'<',new Date(new Date(periodEnd+'T00:00:00Z').getTime()+86400000)))
      ])
    ]).then(snaps=>({docs:[...new Map(snaps.flatMap(snap=>snap.docs).map(doc=>[doc.id,doc])).values()]})),
    fetchAllCollectionDocuments('recitations',query=>query.where('date','>=',periodStart).where('date','<',periodEnd)),
    Promise.all(['publishAt','createdAt','dueDate'].flatMap(field=>[
      fetchAllCollectionDocuments('assignments',query=>query.where(field,'>=',periodStart).where(field,'<',periodEnd)),
      fetchAllCollectionDocuments('assignments',query=>query.where(field,'>=',new Date(new Date(periodStart+'T00:00:00Z').getTime()-86400000)).where(field,'<',new Date(new Date(periodEnd+'T00:00:00Z').getTime()+86400000)))
    ])).then(snaps=>({docs:[...new Map(snaps.flatMap(snap=>snap.docs).map(doc=>[doc.id,doc])).values()]})),
    fetchAllCollectionDocuments('motivation_monthly',query=>query.where('academicYear','==',period.academicYear).where('month','==',period.monthName)),
    fetchAllCollectionDocuments('exam_absences'),
    db.collection('settings').doc('platform').get().catch(()=>null),
    fetchAllCollectionDocuments('class_sessions',query=>query.where('date','>=',periodStart).where('date','<',periodEnd)),
    fetchAllCollectionDocuments('student_transfer_requests',query=>query.where('status','==','approved')),
    fetchAllCollectionDocuments('groups')
  ]);
  const grouped = snap => { const map = new Map(); snap.docs.forEach(doc => { const row=doc.data()||{},code=normalizeCode(row.studentCode); if(!code)return; if(!map.has(code))map.set(code,[]); map.get(code).push(row); }); return map; };
  const attendance=grouped(attendanceSnap),grades=grouped(gradesSnap),examAttempts=grouped(examAttemptsSnap),homeworks=grouped(homeworkSnap),recitations=grouped(recitationSnap),motivation=grouped(motivationSnap),examAbsences=grouped(examAbsenceSnap),config=motivationConfigFromSettings(settingsSnap?.exists?settingsSnap.data():{});
  const sessionRows=sessionsSnap.docs.map(doc=>({id:doc.id,...doc.data()})),transfers=grouped(transfersSnap);
  const groupsBySchedule=new Map(groupsSnap.docs.map(doc=>[String(doc.id),doc.data()]));
  const complete=row=>row.completed===true||row.approved===true||String(row.status||'').startsWith('تم');
  const currentMonthRows=items=>(items||[]).filter(row=>leaderboardRecordDate(row).slice(0,7)===period.monthKey);
  const recordDate=leaderboardRecordDate;
  const assignmentRows=await reportReferencedDocuments('assignments',
    homeworkSnap.docs.map(doc=>{const row=doc.data();return row.assignmentId||row.homeworkId||row.assignment?.id||row.assignmentSnapshot?.id;}).filter(Boolean),
    assignmentSnap.docs.map(item=>({id:item.id,...item.data()})));
  const calculatedRows=studentsSnap.docs.map(doc=>{
    const st=doc.data()||{},code=normalizeCode(st.studentCode||st.code||doc.id);
    const att=currentMonthRows(attendance.get(code)||[]),studentTransfers=transfers.get(code)||[];
    const scheduleIds=new Set([st.scheduleId||st.groupId,...studentTransfers.flatMap(row=>[row.currentScheduleId,row.targetScheduleId,row.previousScheduleId,row.oldScheduleId,row.newScheduleId])].filter(Boolean).map(String));
    const applicableSessions=sessionRows.filter(row=>scheduleIds.has(String(row.scheduleId||row.groupId||'')));

    const gradeRows=normalizeUnifiedResults({grades:currentMonthRows(grades.get(code)||[]),examAttempts:currentMonthRows(examAttempts.get(code)||[])}).filter(row=>row.type==='exam'&&row.status==='graded'&&Number.isFinite(Number(row.percentage)));
    const allStudentHomework=homeworks.get(code)||[],homeworkPeriod=homeworkRowsForPeriod(allStudentHomework,period.monthKey);
    const hw=[...new Map([...homeworkPeriod.submissions,...homeworkPeriod.grades].filter(complete).map(row=>[String(row.id||row.assignmentId),row])).values()],rec=currentMonthRows(recitations.get(code)||[]).filter(complete);
    const requiredAssignments=assignmentRows.filter(item=>{const membership=membershipAt(st,studentTransfers,cairoDateKey(item.publishAt||item.createdAt||item.dueDate));return membership&&assignmentIsReleased(item)&&learningTargetMatchesStudent(item,{...st,...membership,groupId:membership.scheduleId})&&contentAvailableAfterStudentJoined(item,st)&&cairoDateKey(item.publishAt||item.createdAt||item.dueDate).slice(0,7)===period.monthKey;});
    const activityIds=new Set([...homeworkPeriod.submissions,...homeworkPeriod.grades].map(row=>String(row.assignmentId||row.homeworkId||row.assignment?.id||row.assignmentSnapshot?.id||'')).filter(Boolean));
    const reportAssignments=[...requiredAssignments,...assignmentRows.filter(row=>activityIds.has(String(row.id))&&!requiredAssignments.some(item=>String(item.id)===String(row.id))).map(row=>({...row,activityOnly:true}))];
    const monthlyEvaluation=calculateMonthlyReport({monthKey:period.monthKey,student:st,transfers:studentTransfers,
      sessions:actualSessionsForStudent(st,applicableSessions,att,studentTransfers,groupsBySchedule),sessionsComplete:true,attendance:att,groupsBySchedule,
      grades:currentMonthRows(grades.get(code)||[]),examAttempts:currentMonthRows(examAttempts.get(code)||[]),
      assignments:reportAssignments,homeworks:homeworkPeriod.submissions,homeworkGradeRows:homeworkPeriod.grades,recitations:currentMonthRows(recitations.get(code)||[]),
      motivationSummary:(motivation.get(code)||[]).find(row=>row.academicYear===period.academicYear&&row.month===period.monthName)||null});
    const attendanceResult=monthlyEvaluation.attendance,attendancePct=attendanceResult.percentage,attendancePoints=monthlyEvaluation.motivation.attendancePoints;
    const classDates=new Set(attendanceResult.rows.map(recordDate).filter(Boolean));rec.forEach(row=>{const date=recordDate(row);if(date)classDates.add(date);});
    const sessions=classDates.size,completedDates=items=>new Set(items.map(recordDate).filter(Boolean)).size;
    const gradePct=monthlyEvaluation.results.average,homeworkPct=monthlyEvaluation.homework.completionPercentage,homeworkGradePct=monthlyEvaluation.homework.averageGrade,recitationPct=sessions?Math.min(100,Math.round(completedDates(rec)/sessions*100)):0;
    const manualMotivationPoints=monthlyEvaluation.motivation.manualPoints,motivationPoints=monthlyEvaluation.motivation.totalPoints;
    // Motivation is a visible monthly bonus/penalty in the platform ranking,
    // while academic percentages keep their original meaning. Cap its effect
    // to protect the leaderboard from an accidental oversized admin entry.
    const teacherLimit=config.weights.teacherBonus,motivationBonus=Math.max(-teacherLimit,Math.min(teacherLimit,manualMotivationPoints));
    const weightTotal=(gradePct===null?0:config.weights.exams)+(attendancePct===null?0:config.weights.attendance)+(homeworkPct===null?0:config.weights.homeworkCompletion)+(homeworkGradePct===null?0:config.weights.homeworkGrade)+(rec.length?config.weights.practical:0)||1;
    const baseScore=Math.round(((gradePct??0)*config.weights.exams+attendancePct*config.weights.attendance+(homeworkPct??0)*config.weights.homeworkCompletion+(homeworkGradePct??0)*config.weights.homeworkGrade+recitationPct*config.weights.practical)/weightTotal);
    const sortedAttendance=attendanceResult.rows;let streak=0,maxStreak=0;sortedAttendance.forEach(row=>{if(row.status==='absent'){streak+=1;maxStreak=Math.max(maxStreak,streak);}else streak=0;});
    const submittedExamIds=new Set((examAttempts.get(code)||[]).filter(row=>row.submittedAt&&row.status!=='started'&&row.status!=='absent').map(row=>String(row.examId||'')).filter(Boolean));
    const absenceCount=attendanceResult.absent,missedExamIds=new Set(currentMonthRows(examAbsences.get(code)||[]).filter(row=>!submittedExamIds.has(String(row.examId||''))).map(row=>String(row.examId||row.id||'')));
    currentMonthRows(examAttempts.get(code)||[]).filter(row=>row.assessmentMode==='paper'&&row.status==='absent'&&row.required!==false).forEach(row=>missedExamIds.add(String(row.examId||'')));
    const missedExamCount=missedExamIds.size,missingHomeworkCount=monthlyEvaluation.homework.missing;
    const latestSubmissionByAssignment=new Map();allStudentHomework.forEach(row=>{if(!row.assignmentId)return;const key=String(row.assignmentId),old=latestSubmissionByAssignment.get(key);if(!old||recordDate(row)>recordDate(old))latestSubmissionByAssignment.set(key,row);});
    const lateHomeworkCount=requiredAssignments.filter(item=>{const submission=latestSubmissionByAssignment.get(String(item.id));return submission&&/^\d{4}-\d{2}-\d{2}$/.test(String(item.dueDate||''))&&recordDate(submission)>String(item.dueDate);}).length;
    // Attendance and missing work are already represented by their weighted
    // percentages. Keep their +/-2 points in motivation, not in ranking score.
    const penaltyReasons=[];if(maxStreak>=2)penaltyReasons.push({label:'غياب حصتين متتاليتين',points:-config.penalties.consecutiveAbsence});if(missedExamCount)penaltyReasons.push({label:`غياب ${missedExamCount} امتحان`,points:-(missedExamCount*config.penalties.missedExam)});if(lateHomeworkCount)penaltyReasons.push({label:`${lateHomeworkCount} واجب متأخر`,points:-(lateHomeworkCount*config.penalties.lateHomework)});
    const penaltyTotal=Math.abs(penaltyReasons.reduce((sum,item)=>sum+item.points,0)),score=Math.max(0,Math.min(100,Math.round(baseScore+motivationBonus-penaltyTotal)));
    const achievements=[];if(attendancePct>=90&&attendanceResult.required)achievements.push('ملتزم بالحضور');if(homeworkPct>=100&&requiredAssignments.length)achievements.push('بطل الواجبات');if(gradePct>=90&&gradeRows.length)achievements.push('متفوق في الامتحانات');if(recitationPct>=90&&rec.length)achievements.push('مبرمج الشهر');if(missedExamCount===0&&gradeRows.length)achievements.push('أكمل امتحانات الشهر');
    const metrics=[['الامتحانات',gradePct],['الحضور',attendancePct],['الواجبات',homeworkPct],['درجة الواجب',homeworkGradePct],['التطبيق العملي',rec.length?recitationPct:null]].filter(([,value])=>value!==null).sort((a,b)=>a[1]-b[1]),nextAction=!metrics.length?'لا توجد بيانات كافية لتقييم الشهر':metrics[0][1]<80?`ركّز على ${metrics[0][0]} لرفع تقييمك`:'استمر على نفس مستوى الالتزام';
    return {studentCode:code,name:publicStudentName(st.studentName||st.name),grade:canonicalLeaderboardGrade(st.grade),group:text(st.group,100),scheduleId:text(st.scheduleId||st.groupId,100),score,level:monthlyEvaluation.level,baseScore,motivationPoints,attendancePoints,motivationBonus,penaltyTotal,penaltyReasons,achievements,nextAction,absenceCount,maxAbsenceStreak:streak,activeAbsenceDates:sortedAttendance.slice(-streak).map(row=>row.date),missedExamCount,missingHomeworkCount,lateHomeworkCount,attendancePct,gradePct,homeworkPct,homeworkGradePct,recitationPct,practicalCompleted:monthlyEvaluation.practical.completed,practicalCount:monthlyEvaluation.practical.count,weights:config.weights,activity:attendanceResult.total+gradeRows.length+hw.length+rec.length+Math.abs(motivationPoints)};
  });
  const rows=calculatedRows.filter(x=>x.name&&x.activity>0);
  const rankedCodes=new Set(rows.map(row=>row.studentCode));
  calculatedRows.filter(row=>row.name&&!rankedCodes.has(row.studentCode)&&(row.missedExamCount>0||row.missingHomeworkCount>0||row.maxAbsenceStreak>=2)).forEach(row=>rows.push(row));
  rows.sort((a,b)=>b.score-a.score||b.attendancePct-a.attendancePct||b.gradePct-a.gradePct);
  const previousCache=leaderboardCacheByPeriod.get(period.monthKey);
  if(stateSnap&&(!previousCache||previousCache.version<=stateVersion))leaderboardCacheByPeriod.set(period.monthKey,{expiresAt:Date.now()+5*60*1000,version:stateVersion,rows,allRows:calculatedRows});
  if(leaderboardCacheByPeriod.size>8){const oldest=leaderboardCacheByPeriod.keys().next().value;leaderboardCacheByPeriod.delete(oldest);}
  return options.includeAll?calculatedRows:rows;
}

async function currentLeaderboardRows(){return leaderboardRowsForPeriod();}

exports.getAdminStudentMetricsBatch = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds:60, memory:'512MiB' },async request=>{
  const staff=await requireStaff(request,['admin']);
  await rateLimit('admin-student-metrics',staff.uid,60,60*1000);
  const academicYear=text(request.data?.academicYear,30),month=text(request.data?.month,40);
  if(!validPaymentAcademicYear(academicYear)||!PAYMENT_MONTH_NAMES.includes(month))throw new HttpsError('invalid-argument','فترة العمل غير صالحة.');
  const period=leaderboardPeriod(academicYear,month);
  let rows,snapshotStatus='live';
  if(period.monthKey!==leaderboardPeriod().monthKey){
    const rankings=await readLockedRankings(db,period,ACADEMIC_GRADES,hash);
    snapshotStatus=rankings?'locked':'unavailable';
    rows=rankings?rankings.flatMap(group=>group.rows):[];
  }else rows=await leaderboardRowsForPeriod(academicYear,month,{includeAll:true});
  const metricsByStudent=Object.fromEntries(rows.map(row=>[row.studentCode,{
    attendancePercentage:row.attendancePct,resultsAverage:row.gradePct,
    homeworkCompletionPercentage:row.homeworkPct,
    practicalCompleted:row.practicalCompleted,practicalCount:row.practicalCount
  }]));
  return {monthKey:period.monthKey,metricsByStudent,snapshotStatus};
});

function enrichLeaderboardRows(rows,previousRows=[]){
  const previousByCode=new Map(previousRows.map((row,index)=>[row.studentCode,{...row,rank:index+1}]));
  const groupCounters=new Map();
  const groupTotals=new Map();rows.forEach(row=>{const key=row.scheduleId||row.group||row.grade||'all';groupTotals.set(key,(groupTotals.get(key)||0)+1);});
  return rows.map((row,index)=>{
    const groupKey=row.scheduleId||row.group||row.grade||'all',groupRank=(groupCounters.get(groupKey)||0)+1;groupCounters.set(groupKey,groupRank);
    const previous=previousByCode.get(row.studentCode),rank=index+1,rankDelta=previous?previous.rank-rank:null,scoreDelta=previous?Math.round(Number(row.score||0)-Number(previous.score||0)):null;
    const achievements=[...(row.achievements||[])];if(scoreDelta>=10&&!achievements.includes('الأكثر تحسنًا'))achievements.push('الأكثر تحسنًا');if(previous&&Number(previous.score||0)<60&&Number(row.score||0)>=70)achievements.push('عودة قوية');
    const nextRankGap=index>0?Math.max(0,Number(rows[index-1].score||0)-Number(row.score||0)+1):0;
    return {...row,rank,groupRank,groupTotalStudents:groupTotals.get(groupKey)||0,previousRank:previous?.rank||null,rankDelta,scoreDelta,previousScore:previous?Number(previous.score||0):null,nextRankGap,achievements};
  });
}

async function studentReportRanking(student,monthKey){
  const studentCode=normalizeCode(student.studentCode||student.code||student.id),grade=canonicalLeaderboardGrade(student.grade),period=periodFromMonthKey(monthKey),currentRows=await leaderboardRowsForPeriod(period.academicYear,period.monthName,period.monthKey===leaderboardPeriod().monthKey?{recalculate:true}:{frozenOnly:true});
  const historical=period.monthKey!==leaderboardPeriod().monthKey;
  const savedRow=historical?currentRows.find(row=>row.studentCode===studentCode):null;
  const rankingGrade=savedRow?canonicalLeaderboardGrade(savedRow.grade):grade;
  const sameGrade=row=>canonicalLeaderboardGrade(row.grade)===rankingGrade,rows=enrichLeaderboardRows(currentRows.filter(sameGrade)),index=rows.findIndex(row=>row.studentCode===studentCode);
  if(index<0)return {rank:null,groupRank:null,totalStudents:historical?null:rows.length,score:null,level:'بيانات غير كافية',rankScope:'grade',rankScopeLabel:'المسار',groupRankScope:'group',groupRankScopeLabel:'المجموعة',periodMonth:period.monthName,periodMonthKey:period.monthKey};
  const row=rows[index];
  return {...row,name:undefined,studentCode:undefined,rank:index+1,totalStudents:rows.length,rankScope:'grade',rankScopeLabel:'المسار',groupRankScope:'group',groupRankScopeLabel:'المجموعة',periodMonth:period.monthName,periodMonthKey:period.monthKey};
}

async function leaderboardRowsForGradeWithFallback(grade){
  const normalized=canonicalLeaderboardGrade(grade),current=leaderboardPeriod();
  let rows=(await leaderboardRowsForPeriod()).filter(row=>canonicalLeaderboardGrade(row.grade)===normalized);
  if(rows.length){const previous=previousPeriodFor(current),previousRows=(await leaderboardRowsForPeriod(previous.academicYear,previous.monthName)).filter(row=>canonicalLeaderboardGrade(row.grade)===normalized);return {rows:enrichLeaderboardRows(rows,previousRows),period:current,isPreviousPeriod:false};}
  const previous=previousLeaderboardPeriod();
  rows=(await leaderboardRowsForPeriod(previous.academicYear,previous.monthName)).filter(row=>canonicalLeaderboardGrade(row.grade)===normalized);
  const beforePrevious=previousPeriodFor(previous),beforeRows=(await leaderboardRowsForPeriod(beforePrevious.academicYear,beforePrevious.monthName)).filter(row=>canonicalLeaderboardGrade(row.grade)===normalized);
  return {rows:enrichLeaderboardRows(rows,beforeRows),period:previous,isPreviousPeriod:true};
}

exports.getPublicLeaderboard = onCall(CALLABLE_OPTIONS, async request => {
  // The old shared identity "all" imposed one 30-request limit on the whole
  // website. Limit per visitor IP instead so simultaneous students can load it.
  await rateLimit('public-leaderboard-ip', requestIp(request), 60, 60 * 1000);
  const requestedGrade = canonicalLeaderboardGrade(request.data?.grade);
  if (!ACADEMIC_GRADES.includes(requestedGrade)) throw new HttpsError('invalid-argument', 'اختر مسارًا صحيحًا من المسارات المتاحة.');
  const result=await leaderboardRowsForGradeWithFallback(requestedGrade);
  return result.rows.slice(0,5).map(({studentCode,scheduleId,group,activeAbsenceDates,...row})=>({...row,periodMonth:result.period.monthName,periodMonthKey:result.period.monthKey,isPreviousPeriod:result.isPreviousPeriod}));
});

exports.getStudentLeaderboardPosition = onCall(CALLABLE_OPTIONS, async request => {
  const studentCode = normalizeCode(request.data?.studentCode);
  await requirePortalSession(request, studentCode, ['student']);
  await rateLimitPublic('student-leaderboard-position', studentCode, request, 12, 30, 60 * 60 * 1000);
  const studentSnap = await db.collection('students').doc(cleanDocId(studentCode)).get();
  if (!studentSnap.exists || studentSnap.data().active === false) throw new HttpsError('not-found', 'الطالب غير موجود أو غير نشط.');
  const grade = canonicalLeaderboardGrade(studentSnap.data().grade);
  const leaderboardResult=await leaderboardRowsForGradeWithFallback(grade),gradeRows=leaderboardResult.rows;
  const index = gradeRows.findIndex(row => row.studentCode === studentCode);
  if (index < 0) return { rank: null, groupRank:null,totalStudents: gradeRows.length, score: 0, baseScore: 0, motivationPoints: 0, motivationBonus: 0, grade,periodMonth:leaderboardResult.period.monthName,periodMonthKey:leaderboardResult.period.monthKey,isPreviousPeriod:leaderboardResult.isPreviousPeriod,level:'بيانات غير كافية',achievements:[],penaltyReasons:[],nextAction:'ابدأ بحضور الحصص وتسليم الواجبات المفتوحة' };
  const row = gradeRows[index];
  return { ...row,name:undefined,studentCode:undefined,rank:index+1,totalStudents:gradeRows.length,grade,periodMonth:leaderboardResult.period.monthName,periodMonthKey:leaderboardResult.period.monthKey,isPreviousPeriod:leaderboardResult.isPreviousPeriod };
});

exports.createStudentAccess = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const body = request.data || {};
  const name = text(body.studentName || body.name, 100);
  const nameKey = studentNameKey(name);
  const parentPhone = digits(body.parentPhone);
  const studentGrade = text(canonicalAcademicLabel(body.grade), 80);
  if (name.length < 3) throw new HttpsError('invalid-argument', 'اكتب اسم الطالب كاملًا.');
  if (!validPhone(parentPhone)) throw new HttpsError('invalid-argument', 'اكتب رقم ولي أمر صحيحًا.');
  if (!isSupportedAcademicGrade(studentGrade)) throw new HttpsError('invalid-argument', 'اختر مسار الطالب من القائمة المتاحة.');
  const existing = await registeredStudentForName(name, nameKey, body.studentPhone, parentPhone);
  if (existing.record) {
    const code = existingStudentCode(existing.record);
    throw new HttpsError('already-exists', `الطالب موجود بالفعل — كود الطالب: ${code}`);
  }
  const nameRegistryRef = existing.registryRef;

  for (let attemptNo = 0; attemptNo < 8; attemptNo += 1) {
    const studentCode = await uniqueUnifiedAccessCode(8);
    const parentCode = studentCode;
    const studentRef = db.collection('students').doc(cleanDocId(studentCode));
    const studentPortalRef = db.collection('student_portal').doc(cleanDocId(studentCode));
    const parentPortalRef = db.collection('parent_portal').doc(cleanDocId(parentCode));
    const paymentRef = db.collection('payments').doc(cleanDocId(studentCode));
    const attendanceCode = randomAttendanceCode();
    const student = {
      studentCode,
      code: studentCode,
      parentCode,
      attendanceCode,
      securitySchemaVersion: 63,
      studentName: name,
      name,
      nameKey,
      studentPhone: digits(body.studentPhone),
      parentPhone,
      grade: studentGrade,
      month: text(body.month, 40),
      group: text(body.group, 100),
      groupId: text(body.groupId || body.scheduleId, 100),
      scheduleId: text(body.scheduleId || body.groupId, 100),
      scheduleDays: text(body.scheduleDays, 100),
      scheduleStartTime: text(body.scheduleStartTime, 20),
      scheduleEndTime: text(body.scheduleEndTime, 20),
      academicYear: text(body.academicYear, 20),
      term: text(body.term, 40),
      notes: text(body.notes, 1500),
      paid: body.paid === true,
      paymentDate: text(body.paymentDate, 40),
      active: body.active !== false,
      contentAccessMode: ['full','from_joining','custom'].includes(body.contentAccessMode) ? body.contentAccessMode : 'from_joining',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };
    const portal = portalResponse(student, []);
    const batch = db.batch();
    batch.create(studentRef, student);
    batch.create(studentPortalRef, { ...portal, studentCode, parentCode, active: student.active, updatedAt: FieldValue.serverTimestamp() });
    batch.create(parentPortalRef, { ...portal, studentCode, parentCode, active: student.active, updatedAt: FieldValue.serverTimestamp() });
    if (student.scheduleId) batch.set(db.collection('groups').doc(cleanDocId(student.scheduleId)), { enrolledCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    batch.create(nameRegistryRef, { name, nameKey, studentCode, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    batch.set(paymentRef, {
      studentCode,
      studentName: name,
      grade: student.grade,
      group: student.group,
      scheduleId: student.scheduleId,
      academicYear: student.academicYear,
      term: student.term,
      paid: student.paid,
      paymentDate: student.paymentDate,
      updatedAt: FieldValue.serverTimestamp()
    });
    const logRef = db.collection('activityLog').doc();
    batch.set(logRef, {
      action: 'تم تسجيل طالب جديد',
      meta: { studentCode },
      actorUid: staff.uid,
      actorEmail: staff.email || '',
      actorRole: staff.role || '',
      createdAt: FieldValue.serverTimestamp()
    });
    try {
      await batch.commit();
      return { ...portal, studentCode, code: studentCode, parentCode, active: student.active };
    } catch (error) {
      const concurrent = await registeredStudentForName(name, nameKey, body.studentPhone, parentPhone).catch(() => null);
      if (concurrent?.record) {
        throw new HttpsError('already-exists', `الطالب موجود بالفعل — كود الطالب: ${existingStudentCode(concurrent.record)}`);
      }
      if (attemptNo === 7) throw new HttpsError('aborted', 'تعذر إنشاء أكواد فريدة، حاول مرة أخرى.');
    }
  }
  throw new HttpsError('resource-exhausted', 'تعذر إنشاء أكواد فريدة، حاول مرة أخرى.');
});

exports.migrateStudentCodeSafely = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const oldCode = normalizeCode(request.data?.oldCode);
  const newCode = normalizeCode(request.data?.newCode);
  if (!validLegacyOrStrongCode(oldCode) || !validLegacyOrStrongCode(newCode) || oldCode === newCode) {
    throw new HttpsError('invalid-argument', 'الكود القديم أو الجديد غير صالح.');
  }
  const oldId=cleanDocId(oldCode),newId=cleanDocId(newCode);
  const rootCollections=['attendance','grades','recitations','homework_submissions','exam_attempts','monthly_payments','payment_transactions','monthly_reports','bookings','booking_status','student_transfer_requests','homework_attempt_grants','student_notes','parent_report_deliveries'];
  const result=await db.runTransaction(async tx=>{
    const oldStudentRef=db.collection('students').doc(oldId),newStudentRef=db.collection('students').doc(newId);
    const oldAttemptsRef=db.collection('student_attempts').doc(oldId),newAttemptsRef=db.collection('student_attempts').doc(newId);
    const reads=await Promise.all([
      tx.get(oldStudentRef),tx.get(newStudentRef),tx.get(db.collection('student_portal').doc(oldId)),tx.get(db.collection('parent_portal').doc(oldId)),tx.get(db.collection('payments').doc(oldId)),tx.get(oldAttemptsRef),tx.get(oldAttemptsRef.collection('attempts').limit(200)),
      ...rootCollections.map(collection=>tx.get(db.collection(collection).where('studentCode','==',oldCode).limit(300))),
      tx.get(db.collection('homework_submission_locks').where('studentCode','==',oldCode).limit(200)),
      tx.get(db.collection('exam_locks').where('studentCode','==',oldCode).limit(200)),
      tx.get(db.collection('_portal_sessions').where('studentCode','==',oldCode).limit(50))
    ]);
    const [oldStudent,newStudent,studentPortal,parentPortal,payment,attemptParent,attemptDocs,...remaining]=reads;
    if(!oldStudent.exists)throw new HttpsError('not-found','الطالب بالكود القديم غير موجود.');
    if(newStudent.exists)throw new HttpsError('already-exists','الكود الجديد مستخدم بالفعل.');
    const rootSnaps=remaining.slice(0,rootCollections.length),homeworkLocks=remaining[rootCollections.length],examLocks=remaining[rootCollections.length+1],sessions=remaining[rootCollections.length+2];
    const operationCount=12+attemptDocs.size+rootSnaps.reduce((sum,snap)=>sum+snap.size,0)+(homeworkLocks.size*2)+(examLocks.size*2)+sessions.size;
    if(operationCount>430)throw new HttpsError('resource-exhausted','سجلات الطالب كثيرة وتحتاج Migration مجزأة بعد أخذ نسخة احتياطية. لم يتم تغيير أي بيانات.');
    const raw={...oldStudent.data(),...(request.data?.student&&typeof request.data.student==='object'?request.data.student:{}),id:newCode,code:newCode,studentCode:newCode,parentCode:newCode,updatedAt:FieldValue.serverTimestamp(),codeMigratedAt:FieldValue.serverTimestamp(),codeMigratedFrom:oldCode};
    tx.create(newStudentRef,raw);
    tx.set(db.collection('student_portal').doc(newId),{...raw,parentCode:newCode},{merge:true});
    tx.set(db.collection('parent_portal').doc(newId),{...raw,parentCode:newCode},{merge:true});
    if(payment.exists)tx.set(db.collection('payments').doc(newId),{...payment.data(),studentId:newId,studentCode:newCode,updatedAt:FieldValue.serverTimestamp()},{merge:true});
    if(attemptParent.exists)tx.set(newAttemptsRef,{...attemptParent.data(),studentCode:newCode,updatedAt:FieldValue.serverTimestamp()},{merge:true});
    attemptDocs.docs.forEach(docSnap=>{tx.set(newAttemptsRef.collection('attempts').doc(docSnap.id),{...docSnap.data(),studentCode:newCode},{merge:true});tx.delete(docSnap.ref);});
    rootSnaps.forEach(snap=>snap.docs.forEach(docSnap=>tx.update(docSnap.ref,{studentCode:newCode,updatedAt:FieldValue.serverTimestamp()})));
    homeworkLocks.docs.forEach(docSnap=>{const data=docSnap.data()||{},newRef=db.collection('homework_submission_locks').doc(homeworkLockId(text(data.assignmentId,120),newCode));tx.set(newRef,{...data,lockId:newRef.id,studentCode:newCode,updatedAt:FieldValue.serverTimestamp()},{merge:true});tx.delete(docSnap.ref);});
    examLocks.docs.forEach(docSnap=>{const data=docSnap.data()||{},newRef=db.collection('exam_locks').doc(cleanDocId(`${text(data.examId,120)}_${newCode}`));tx.set(newRef,{...data,studentCode:newCode,updatedAt:FieldValue.serverTimestamp()},{merge:true});tx.delete(docSnap.ref);});
    sessions.docs.forEach(docSnap=>tx.delete(docSnap.ref));
    tx.delete(oldStudentRef);if(studentPortal.exists)tx.delete(studentPortal.ref);if(parentPortal.exists)tx.delete(parentPortal.ref);if(payment.exists)tx.delete(payment.ref);if(attemptParent.exists)tx.delete(attemptParent.ref);
    tx.create(db.collection('student_code_migrations').doc(),{oldCode,newCode,status:'completed',recordCount:operationCount,actorUid:staff.uid,actorEmail:staff.email||'',createdAt:FieldValue.serverTimestamp()});
    tx.create(db.collection('activityLog').doc(),{action:'تغيير كود طالب',actorUid:staff.uid,actorEmail:staff.email||'',actorRole:'admin',metadata:{oldCode,newCode,recordCount:operationCount},createdAt:FieldValue.serverTimestamp()});
    return {ok:true,oldCode,newCode,recordCount:operationCount};
  });
  return result;
});

exports.regenerateParentAccessCode = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const studentCode = normalizeCode(request.data?.studentCode);
  if (!validLegacyOrStrongCode(studentCode)) throw new HttpsError('invalid-argument', 'كود الطالب غير صالح.');
  const studentRef = db.collection('students').doc(cleanDocId(studentCode));
  const studentSnap = await studentRef.get();
  if (!studentSnap.exists || studentSnap.data().active === false) throw new HttpsError('not-found', 'الطالب غير موجود أو غير نشط.');
  const student = studentSnap.data() || {};
  const oldParentCode = normalizeCode(student.parentCode);
  const parentCode = studentCode;
  const portal = portalResponse({ ...student, studentCode, parentCode }, []);
  const batch = db.batch();
  batch.update(studentRef, { parentCode, updatedAt: FieldValue.serverTimestamp() });
  batch.set(db.collection('student_portal').doc(cleanDocId(studentCode)), { ...portal, studentCode, parentCode, active: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  batch.set(db.collection('parent_portal').doc(cleanDocId(parentCode)), { ...portal, studentCode, parentCode, active: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  if (oldParentCode && oldParentCode !== parentCode) batch.delete(db.collection('parent_portal').doc(cleanDocId(oldParentCode)));
  batch.set(db.collection('activityLog').doc(), {
    action: 'تم إصلاح وتوحيد كود الدخول',
    meta: { studentCode },
    actorUid: staff.uid,
    actorEmail: staff.email || '',
    actorRole: staff.role || '',
    createdAt: FieldValue.serverTimestamp()
  });
  await batch.commit();
  return { studentCode, parentCode };
});

async function unifyStudentAccessDocuments(docs = []) {
  let migrated = 0;
  let alreadyUnified = 0;
  for (let offset = 0; offset < docs.length; offset += 100) {
    const batch = db.batch();
    const chunk = docs.slice(offset, offset + 100);
    for (const doc of chunk) {
      const raw = doc.data() || {};
      const studentCode = normalizeCode(raw.studentCode || raw.code || doc.id);
      if (!validLegacyOrStrongCode(studentCode)) continue;
      const oldParentCode = normalizeCode(raw.parentCode);
      const unified = { ...raw, id: studentCode, code: studentCode, studentCode, parentCode: studentCode };
      const portal = portalResponse(unified, []);
      const projection = { ...portal, studentCode, code: studentCode, parentCode: studentCode, active: raw.active !== false, updatedAt: FieldValue.serverTimestamp() };
      batch.set(doc.ref, { studentCode, code: studentCode, parentCode: studentCode, accessCodeVersion: 2, accessUnifiedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      batch.set(db.collection('student_portal').doc(cleanDocId(studentCode)), projection, { merge: true });
      batch.set(db.collection('parent_portal').doc(cleanDocId(studentCode)), projection, { merge: true });
      if (oldParentCode && oldParentCode !== studentCode) batch.delete(db.collection('parent_portal').doc(cleanDocId(oldParentCode)));
      if (oldParentCode === studentCode && Number(raw.accessCodeVersion) === 2) alreadyUnified += 1;
      else migrated += 1;
    }
    await batch.commit();
  }
  return { scanned: docs.length, migrated, alreadyUnified };
}

exports.unifyStudentAccessCodes = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds: 120, memory: '512MiB' }, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const snap = await db.collection('students').limit(3000).get();
  const result = await unifyStudentAccessDocuments(snap.docs);
  await db.collection('activityLog').add({
    action: 'تم توحيد أكواد بوابتي الطالب وولي الأمر',
    meta: result,
    actorUid: staff.uid,
    actorEmail: staff.email || '',
    actorRole: staff.role || '',
    createdAt: FieldValue.serverTimestamp()
  });
  return { ok: true, ...result };
});

exports.unifyLegacyStudentAccess = onSchedule({ schedule: '0 4 * * 0', region: 'europe-west1', timeZone: 'Africa/Cairo', timeoutSeconds: 120, memory: '256MiB' }, async () => {
  const settings=await db.collection('settings').doc('platform').get().catch(()=>null);
  if(settings?.data()?.legacyStudentAccessMigrationEnabled!==true)return {ok:true,skipped:true,reason:'migration-disabled'};
  const stateRef = db.collection('_system').doc('unified_student_access');
  const stateSnap = await stateRef.get();
  const cursor = text(stateSnap.exists ? stateSnap.data().cursor : '', 200);
  let query = db.collection('students').orderBy(FieldPath.documentId()).limit(100);
  if (cursor) query = query.startAfter(cursor);
  let snap = await query.get();
  if (snap.empty && cursor) snap = await db.collection('students').orderBy(FieldPath.documentId()).limit(100).get();
  const result = await unifyStudentAccessDocuments(snap.docs);
  const nextCursor = snap.empty ? '' : snap.docs[snap.docs.length - 1].id;
  await stateRef.set({ ...result, cursor: nextCursor, lastRunAt: FieldValue.serverTimestamp() }, { merge: true });
  return result;
});

exports.createBooking = onCall(CALLABLE_OPTIONS, async request => {
  const body = request.data || {};
  const rawRequestId = text(body.requestId, 80);
  const requestId = /^[A-Za-z0-9_-]{12,80}$/.test(rawRequestId) ? rawRequestId : '';
  const requestRef = requestId ? db.collection('_booking_requests').doc(cleanDocId(requestId)) : null;
  if (requestRef) {
    const previous = await requestRef.get();
    if (previous.exists && previous.data().response) return previous.data().response;
  }
  const identity = `${digits(body.parentPhone)}:${request.rawRequest.ip || ''}`;
  await rateLimitPublic('booking-v2', identity, request, 12, 60, 10 * 60 * 1000);
  const name = text(body.name, 80);
  const nameKey = studentNameKey(name);
  const studentPhone = digits(body.studentPhone);
  const parentPhone = digits(body.parentPhone);
  if (name.length < 3) throw new HttpsError('invalid-argument', 'اكتب اسم الطالب كاملًا.');
  if (!validPhone(studentPhone) || !validPhone(parentPhone)) throw new HttpsError('invalid-argument', 'اكتب أرقام هاتف صحيحة.');
  const existing = await registeredStudentForName(name, nameKey, studentPhone, parentPhone);
  if (existing.record) {
    return returnExistingStudent(existing.record, existing.registryRef, requestRef, requestId, name, nameKey, studentPhone, parentPhone);
  }
  const nameRegistryRef = existing.registryRef;
  const requestedGrade = text(canonicalAcademicLabel(body.grade), 80);
  const requestedGroup = text(body.group, 100);
  const selectedScheduleId = cleanDocId(text(body.scheduleId, 100));
  if (!isSupportedAcademicGrade(requestedGrade)) throw new HttpsError('invalid-argument', 'اختر المسار التعليمي من القائمة المتاحة.');
  let schedule = null;
  let code;
  if (selectedScheduleId) {
    // Keep schedule validation server-side when the visitor chooses a group.
    const results = await Promise.all([
      db.collection('groups').doc(selectedScheduleId).get(),
      uniqueUnifiedAccessCode(8)
    ]);
    const scheduleSnap = results[0];
    code = results[1];
    if (!scheduleSnap.exists || scheduleSnap.data().active === false) {
      throw new HttpsError('failed-precondition', 'هذا الموعد لم يعد متاحًا. حدّث الصفحة واختر موعدًا آخر.');
    }
    schedule = scheduleSnap.data();
    if (!sameAcademicValue(schedule.grade, requestedGrade)) throw new HttpsError('failed-precondition', 'الموعد المختار غير متاح لهذا المسار.');
    if (text(schedule.name, 100) !== requestedGroup) throw new HttpsError('failed-precondition', 'المجموعة المختارة تغيّرت. حدّث الصفحة واخترها من جديد.');
  } else {
    code = await uniqueUnifiedAccessCode(8);
  }
  // All codes shown after booking are digits only and can be typed with Arabic
  // or English numerals. They are issued immediately and never change later.
  const studentCode = code;
  // One numeric code opens the student and parent portals.
  const parentCode = studentCode;
  const attendanceCode = randomAttendanceCode();
  const payload = {
    id: code,
    code,
    name,
    studentName: name,
    nameKey,
    studentPhone,
    parentPhone,
    grade: requestedGrade,
    month: text(body.month, 40),
    group: schedule ? text(schedule.name, 100) : '',
    scheduleId: selectedScheduleId,
    scheduleDays: schedule ? text(schedule.days, 100) : '',
    scheduleStartTime: schedule ? text(schedule.startTime, 20) : '',
    scheduleEndTime: schedule ? text(schedule.endTime, 20) : '',
    groupAssignmentPending: !schedule,
    academicYear: text(body.academicYear, 20),
    term: text(body.term, 40),
    notes: text(body.notes, 1000),
    studentCode,
    parentCode,
    attendanceCode,
    securitySchemaVersion: 63,
    status: 'قيد التسجيل',
    date: new Date().toISOString().slice(0, 10),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  };
  const statusPayload = {
    code,
    name: payload.name,
    grade: payload.grade,
    month: payload.month,
    group: payload.group,
    scheduleId: payload.scheduleId,
    scheduleDays: payload.scheduleDays,
    scheduleStartTime: payload.scheduleStartTime,
    scheduleEndTime: payload.scheduleEndTime,
    academicYear: payload.academicYear,
    term: payload.term,
    status: payload.status,
    studentCode,
    parentCode,
    updatedAt: FieldValue.serverTimestamp()
  };
  const batch = db.batch();
  batch.create(db.collection('bookings').doc(cleanDocId(code)), payload);
  batch.create(db.collection('booking_status').doc(cleanDocId(code)), statusPayload);
  const provisionalStudent = {
    ...payload,
    bookingCode: code,
    code: studentCode,
    id: studentCode,
    studentCode,
    parentCode,
    paid: false,
    paymentDate: '',
    active: false,
    approvalStatus: 'قيد التسجيل'
  };
  const provisionalPortal = portalResponse(provisionalStudent, []);
  batch.create(db.collection('students').doc(studentCode), provisionalStudent);
  batch.create(db.collection('student_portal').doc(studentCode), { ...provisionalPortal, parentCode, active: false, updatedAt: FieldValue.serverTimestamp() });
  batch.create(db.collection('parent_portal').doc(parentCode), { ...provisionalPortal, parentCode, active: false, updatedAt: FieldValue.serverTimestamp() });
  batch.create(nameRegistryRef, { name, nameKey, studentCode, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  const response = { code, bookingCode: code, studentCode, parentCode, status: payload.status };
  if (requestRef) batch.create(requestRef, { requestId, response, createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000) });
  try {
    await batch.commit();
  } catch (error) {
    // A retried browser request can race the original request. The first batch
    // wins; the retry returns the exact same codes instead of creating a second
    // booking or showing a false failure.
    if (requestRef) {
      const previous = await requestRef.get().catch(() => null);
      if (previous?.exists && previous.data().response) return previous.data().response;
    }
    const concurrent = await registeredStudentForName(name, nameKey, studentPhone, parentPhone).catch(() => null);
    if (concurrent?.record) {
      return returnExistingStudent(concurrent.record, concurrent.registryRef, requestRef, requestId, name, nameKey, studentPhone, parentPhone);
    }
    throw error;
  }
  return response;
});

exports.approveBooking = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const bookingCode = normalizeCode(request.data && request.data.code);
  if (!validLegacyOrStrongCode(bookingCode)) throw new HttpsError('invalid-argument', 'كود الحجز غير صالح.');

  // Candidates also let legacy bookings be approved instead of forcing the
  // teacher to delete and recreate them. Existing V55 codes are preserved.
  // Current bookings already use their numeric booking code as the unified
  // access code. Avoid five unnecessary uniqueness reads on every approval;
  // only old alphanumeric bookings need a fresh fallback code.
  const fallbackStudentCode = /^\d{6,12}$/.test(bookingCode) ? bookingCode : await uniqueUnifiedAccessCode(8);

  const bookingRef = db.collection('bookings').doc(cleanDocId(bookingCode));
  const statusRef = db.collection('booking_status').doc(cleanDocId(bookingCode));
  return db.runTransaction(async tx => {
    // The normal path needs one read only. booking_status is consulted only
    // when the teacher taps an already-approved request again.
    const bookingSnap = await tx.get(bookingRef);
    if (!bookingSnap.exists) {
      const statusSnap = await tx.get(statusRef);
      const status = statusSnap.exists ? statusSnap.data() : {};
      if (String(status.status || '').includes('القبول')) return { ...status, bookingCode, code: status.studentCode, alreadyApproved: true };
      throw new HttpsError('not-found', 'الحجز غير موجود أو تم التعامل معه من قبل.');
    }
    const status = {};
    const booking = bookingSnap.data() || {};
    const existingStudentCode = text(booking.studentCode || status.studentCode, 40);
    const oldParentCode = text(booking.parentCode || status.parentCode, 40);
    const studentCode = /^\d{6,12}$/.test(existingStudentCode) ? existingStudentCode : fallbackStudentCode;
    const parentCode = studentCode;
    const name = text(booking.studentName || booking.name, 100);
    const student = {
      ...booking,
      id: studentCode,
      code: studentCode,
      studentCode,
      parentCode,
      bookingCode,
      name,
      studentName: name,
      paid: false,
      paymentDate: '',
      active: true,
      approvalStatus: 'تم القبول والتسجيل كطالب',
      acceptedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };
    const portal = portalResponse(student, []);
    tx.set(db.collection('students').doc(studentCode), student, { merge: true });
    if (student.scheduleId) tx.set(db.collection('groups').doc(cleanDocId(student.scheduleId)), { enrolledCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(db.collection('student_portal').doc(studentCode), { ...portal, parentCode, active: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(db.collection('parent_portal').doc(parentCode), { ...portal, parentCode, active: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (oldParentCode && oldParentCode !== parentCode) tx.delete(db.collection('parent_portal').doc(cleanDocId(oldParentCode)));
    tx.set(db.collection('payments').doc(studentCode), { studentCode, studentName: name, grade: student.grade, group: student.group, scheduleId: student.scheduleId || '', academicYear: student.academicYear, term: student.term, paid: false, paymentDate: '', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(statusRef, { ...status, code: bookingCode, name, studentName: name, studentCode, parentCode, status: 'تم القبول والتسجيل كطالب', acceptedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.delete(bookingRef);
    tx.set(db.collection('activityLog').doc(), { action: 'تم قبول الحجز وتسجيل الطالب', meta: { bookingCode, studentCode }, actorUid: staff.uid, actorEmail: staff.email || '', actorRole: staff.role || '', createdAt: FieldValue.serverTimestamp() });
    return { ...student, bookingCode, code: studentCode };
  });
});

exports.getBookingStatus = onCall(CALLABLE_OPTIONS, async request => {
  const code = normalizeCode(request.data && request.data.code);
  await rateLimitPublic('booking-status', code, request, 10, 40, 60 * 1000);
  if (!validLegacyOrStrongCode(code)) throw new HttpsError('invalid-argument', 'كود الحجز غير صالح.');
  let snap = await db.collection('booking_status').doc(cleanDocId(code)).get();
  if (!snap.exists) snap = await db.collection('bookings').doc(cleanDocId(code)).get();
  if (!snap.exists) throw new HttpsError('not-found', 'لم يتم العثور على الحجز.');
  const data = snap.data();
  return {
    code,
    name: text(data.name || data.studentName, 80),
    grade: text(canonicalAcademicLabel(data.grade), 80),
    month: text(data.month, 40),
    group: text(data.group, 100),
    scheduleId: text(data.scheduleId, 100),
    scheduleDays: text(data.scheduleDays, 100),
    scheduleStartTime: text(data.scheduleStartTime, 20),
    scheduleEndTime: text(data.scheduleEndTime, 20),
    academicYear: text(data.academicYear, 20),
    term: text(data.term, 40),
    status: text(data.status, 100)
  };
});

exports.rejectBooking = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const bookingCode = normalizeCode(request.data && request.data.code);
  if (!validLegacyOrStrongCode(bookingCode)) throw new HttpsError('invalid-argument', 'كود الحجز غير صالح.');
  const bookingRef = db.collection('bookings').doc(cleanDocId(bookingCode));
  const statusRef = db.collection('booking_status').doc(cleanDocId(bookingCode));
  return db.runTransaction(async tx => {
    const [bookingSnap, statusSnap] = await Promise.all([tx.get(bookingRef), tx.get(statusRef)]);
    if(!bookingSnap.exists){
      const status=statusSnap.exists?statusSnap.data():{};
      if(status.status==='تم رفض الحجز')return {code:bookingCode,status:status.status,alreadyRejected:true};
      throw new HttpsError('failed-precondition','الحجز غير متاح للرفض أو تم قبوله بالفعل.');
    }
    const data=bookingSnap.data(),studentCode=text(data.studentCode,40);
    const parentCode=studentCode||text(data.parentCode,40);
    const rejectedNameKey=studentNameKey(data.studentName||data.name);
    const studentRef=studentCode?db.collection('students').doc(cleanDocId(studentCode)):null;
    const studentPortalRef=studentCode?db.collection('student_portal').doc(cleanDocId(studentCode)):null;
    const parentPortalRef=parentCode?db.collection('parent_portal').doc(cleanDocId(parentCode)):null;
    const registryRef=rejectedNameKey?studentNameRegistryRef(rejectedNameKey):null;
    const refs=[studentRef,studentPortalRef,parentPortalRef,registryRef].filter(Boolean);
    const snapshots=refs.length?await tx.getAll(...refs):[];
    const byPath=new Map(snapshots.map(snap=>[snap.ref.path,snap]));
    const studentSnap=studentRef&&byPath.get(studentRef.path);
    if(studentSnap?.exists&&studentIsApproved(studentSnap.data()))
      throw new HttpsError('failed-precondition','الطالب مسجل بالفعل. راجع بياناته قبل رفض الحجز.');
    for(const ref of [studentRef,studentPortalRef,parentPortalRef].filter(Boolean)){
      const snap=byPath.get(ref.path);
      if(snap?.exists&&snap.data().active===true)
        throw new HttpsError('failed-precondition','حساب الطالب مفعل بالفعل. راجع بياناته أولًا.');
    }
    for(const ref of [studentRef,studentPortalRef,parentPortalRef].filter(Boolean)){
      if(byPath.get(ref.path)?.exists)tx.update(ref,{active:false,approvalStatus:'تم رفض الحجز',updatedAt:FieldValue.serverTimestamp()});
    }
    const registry=registryRef&&byPath.get(registryRef.path);
    if(registry?.exists&&text(registry.data().studentCode,40)===studentCode)tx.delete(registryRef);
    tx.set(statusRef, { ...data, status: 'تم رفض الحجز', rejectedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (bookingSnap.exists) tx.delete(bookingRef);
    tx.set(db.collection('activityLog').doc(), { action: 'تم رفض حجز طالب', meta: { bookingCode, studentCode }, actorUid: staff.uid, actorEmail: staff.email || '', actorRole: staff.role || '', createdAt: FieldValue.serverTimestamp() });
    return { code: bookingCode, status: 'تم رفض الحجز' };
  });
});

exports.createReview = onCall(CALLABLE_OPTIONS, async request => {
  const body = request.data || {};
  await rateLimitPublic('review', text(body.name, 60), request, 2, 8, 60 * 60 * 1000);
  const name = text(body.name, 60);
  const reviewText = text(body.text, 600);
  const rating = Math.max(1, Math.min(5, Number(body.rating || 5)));
  if (name.length < 2 || reviewText.length < 5) throw new HttpsError('invalid-argument', 'اكتب اسمًا وتقييمًا واضحًا.');
  const ref = db.collection('reviews').doc();
  await ref.set({
    id: ref.id,
    name,
    role: text(body.role, 30),
    text: reviewText,
    rating: String(rating),
    approved: false,
    date: new Date().toISOString().slice(0, 10),
    createdAt: FieldValue.serverTimestamp()
  });
  return { ok: true };
});

exports.recordClassProgress = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const body = request.data || {};
  const type = body.type === 'recitation' ? 'recitation' : (body.type === 'homework' ? 'homework' : '');
  const studentCode = normalizeCode(body.studentCode);
  const date = text(body.date, 10);
  const completed = body.completed !== false;
  if (!type || !validLegacyOrStrongCode(studentCode) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new HttpsError('invalid-argument', 'بيانات متابعة الحصة غير مكتملة.');
  }
  const studentSnap = await db.collection('students').doc(cleanDocId(studentCode)).get();
  if (!studentSnap.exists || studentSnap.data().active === false) throw new HttpsError('not-found', 'الطالب غير موجود أو غير نشط.');
  const student = studentSnap.data() || {};
  const collection = type === 'recitation' ? 'recitations' : 'homework_submissions';
  const id = cleanDocId(`${studentCode}_${date}_class`);
  const ref = db.collection(collection).doc(id);
  if (!completed) {
    await ref.delete().catch(() => {});
    await Promise.all([markLeaderboardDirty(`${type}-removed`),markStudentMonthlyReportDirty(studentCode,date,`${type}-removed`)]);
    return { id, type, studentCode, date, completed: false, removed: true };
  }
  const payload = {
    id,
    type,
    studentCode,
    studentName: text(student.studentName || student.name, 100),
    grade: text(student.grade, 80),
    group: text(student.group, 100),
    scheduleId: text(student.scheduleId || student.groupId, 100),
    classSessionId: cleanDocId(text(body.classSessionId, 120)),
    academicYear: text(student.academicYear, 20),
    term: text(student.term, 40),
    date,
    time: text(body.time, 30),
    title: type === 'recitation' ? 'تطبيق عملي الحصة' : 'واجب الحصة',
    status: type === 'recitation' ? 'تم التطبيق العملي' : 'تم عمل الواجب',
    completed: true,
    approved: true,
    method: 'teacher_class_check',
    checkedBy: staff.email || staff.uid,
    updatedAt: FieldValue.serverTimestamp()
  };
  await ref.set(payload, { merge: true });
  await Promise.all([markLeaderboardDirty(type),markStudentMonthlyReportDirty(studentCode,date,type)]);
  return { ...payload, updatedAt: new Date().toISOString() };
});

async function attendanceTransferHistory(studentCode){
  const snap=await db.collection('student_transfer_requests').where('studentCode','==',normalizeCode(studentCode)).limit(101).get();
  if(snap.size>100)throw new HttpsError('resource-exhausted','سجل نقل الطالب كبير؛ راجعه قبل تسجيل الحضور التاريخي.');
  return snap.docs.map(doc=>doc.data()).filter(row=>row.status==='approved');
}
async function attendanceTransferHistoryBatch(){
  const snap=await db.collection('student_transfer_requests').where('status','==','approved').limit(501).get();
  if(snap.size>500)throw new HttpsError('resource-exhausted','سجل النقل كبير؛ راجعه قبل إنهاء الحضور.');
  const byStudent=new Map();
  snap.docs.forEach(doc=>{const row=doc.data(),code=normalizeCode(row.studentCode);if(!byStudent.has(code))byStudent.set(code,[]);byStudent.get(code).push(row);});
  return byStudent;
}
async function validateAttendanceSchedule(student, date, transfers) {
  const history=transfers||await attendanceTransferHistory(student.studentCode||student.code||student.id);
  const membership=membershipAt(student,history,date);
  if(!membership)throw new HttpsError('failed-precondition','لا يمكن تسجيل الحضور قبل تاريخ انضمام الطالب.');
  let days = [];
  let resolvedScheduleId = text(membership.scheduleId, 100);
  let groupResolved=false;

  // Current records: resolve the group by scheduleId/groupId.
  if (resolvedScheduleId) {
    const groupSnap = await db.collection('groups').doc(cleanDocId(resolvedScheduleId)).get().catch(() => null);
    if (groupSnap?.exists) {
      groupResolved=true;
      const groupData = groupSnap.data() || {};
      days = configuredScheduleDays(groupData.days || groupData.scheduleDays);
      resolvedScheduleId = groupSnap.id;
    }
  }

  // Legacy records may contain only the readable group name.
  if (!groupResolved && membership.group) {
    const groupName = text(membership.group, 100);
    const candidates = new Map();

    const byName = await db.collection('groups')
      .where('name', '==', groupName)
      .limit(10)
      .get()
      .catch(() => null);
    if (byName) byName.docs.forEach(doc => candidates.set(doc.id, doc));

    const byLegacyGroup = await db.collection('groups')
      .where('group', '==', groupName)
      .limit(10)
      .get()
      .catch(() => null);
    if (byLegacyGroup) byLegacyGroup.docs.forEach(doc => candidates.set(doc.id, doc));

    const matching = [...candidates.values()].find(doc => {
      const groupData = doc.data() || {};
      return !student.grade || !groupData.grade || sameAcademicValue(groupData.grade, student.grade);
    }) || [...candidates.values()][0];

    if (matching) {
      const groupData = matching.data() || {};
      days = configuredScheduleDays(groupData.days || groupData.scheduleDays);
      resolvedScheduleId = matching.id;
    }
  }

  // Student scheduleDays is only a last resort for records with no resolvable group.
  if (!days.length && !resolvedScheduleId && !history.length) days = configuredScheduleDays(student.scheduleDays);
  const decision=assertAttendanceDay(days,date);
  return { days:decision.days, weekday:decision.weekday, scheduleId:resolvedScheduleId, group:membership.group };
}

function assertAttendanceDay(days,date){
  const decision=attendanceDayDecision(days,date);
  if(!decision.allowed)throw new HttpsError('failed-precondition',decision.reason==='missing-schedule'?'مواعيد المجموعة غير محددة؛ حدد أيام المجموعة قبل تسجيل الحضور.':'هذا اليوم خارج مواعيد مجموعة الطالب.');
  return decision;
}

async function findAttendanceStudentSnapshot(studentCodeValue) {
  const studentCode = normalizeCode(studentCodeValue);
  if (!validLegacyOrStrongCode(studentCode)) return null;

  const direct = await db.collection('students').doc(cleanDocId(studentCode)).get().catch(() => null);
  if (direct?.exists) return direct;

  for (const field of ['studentCode', 'code', 'id']) {
    const match = await db.collection('students').where(field, '==', studentCode).limit(1).get().catch(() => null);
    if (match && !match.empty) return match.docs[0];
  }

  return null;
}

function attendanceServerPayload(student, date, status, method, staff, scannedAt='') {
  const studentCode = normalizeCode(student.studentCode || student.code || student.id);
  const scannedDate=scannedAt?new Date(scannedAt):new Date(),safeScannedDate=Number.isFinite(scannedDate.getTime())?scannedDate:new Date();
  return {
    id: cleanDocId(`${studentCode}_${date}`),
    studentId: studentCode,
    studentCode,
    studentName: text(student.studentName || student.name, 100),
    grade: text(canonicalAcademicLabel(student.grade), 80),
    group: text(student.group, 100),
    scheduleId: text(student.scheduleId || student.groupId, 100),
    status,
    date,
    time: status === 'present' ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).format(safeScannedDate) : '',
    timeZone: 'Africa/Cairo',
    method,
    scannedBy: staff.email || staff.uid,
    scannedAtDevice: scannedAt?safeScannedDate.toISOString():'',
    recordedByUid: staff.uid,
    recordedAt: FieldValue.serverTimestamp(),
    syncedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  };
}

exports.recordAttendance = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const body = request.data || {};
  const date = text(body.date, 10) || cairoDateKey(new Date());
  const status = body.status === 'absent' ? 'absent' : 'present';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpsError('invalid-argument', 'تاريخ الحضور غير صالح.');

  let studentSnap = null;
  const attendanceCode = text(body.attendanceCode || body.qrCode, 60).toUpperCase();

  if (attendanceCode) {
    const match = await db.collection('students').where('attendanceCode', '==', attendanceCode).limit(1).get();
    if (!match.empty) studentSnap = match.docs[0];

    if (!studentSnap && validLegacyOrStrongCode(attendanceCode)) {
      const legacy = await findAttendanceStudentSnapshot(attendanceCode);
      if (legacy?.exists && !legacy.data()?.attendanceCode) studentSnap = legacy;
    }
  } else {
    studentSnap = await findAttendanceStudentSnapshot(body.studentCode);
  }

  if (!studentSnap?.exists || studentSnap.data().active === false) {
    throw new HttpsError('not-found', 'الطالب غير موجود أو غير نشط.');
  }

  const student = { id: studentSnap.id, ...studentSnap.data() };
  const attendanceSchedule = await validateAttendanceSchedule(student, date);
  const payload = attendanceServerPayload(student, date, status, attendanceCode ? 'qr_scan' : 'manual_button', staff);
  payload.scheduleId = attendanceSchedule.scheduleId;
  payload.group = attendanceSchedule.group;
  if(!payload.scheduleId)throw new HttpsError('failed-precondition','اربط الطالب بمجموعة لها حصة فعلية أولًا.');
  payload.classSessionId = cleanDocId(text(body.classSessionId, 120));
  let session;
  if(!payload.classSessionId&&payload.scheduleId){const defaultId=`${payload.scheduleId}_${date}`;session=await db.collection('class_sessions').doc(defaultId).get();if(session.exists)payload.classSessionId=defaultId;}
  if(payload.classSessionId){
    session=session?.id===payload.classSessionId?session:await db.collection('class_sessions').doc(payload.classSessionId).get();
    if(!session.exists||session.data().date!==date||session.data().scheduleId!==payload.scheduleId||(session.data().status==='cancelled'||session.data().cancelled===true))throw new HttpsError('failed-precondition','الحصة غير مطابقة أو ملغاة.');
    payload.id=cleanDocId(`${payload.studentCode}_${payload.classSessionId}`);
    const committed=await commitAttendanceOnce(payload,text(body.requestId,100)||crypto.randomUUID(),staff);payload.id=committed.id;payload.duplicate=committed.duplicate===true;
  }else{throw new HttpsError('failed-precondition','أنشئ جلسة حصة فعلية لهذا اليوم قبل تسجيل الحضور.');}
  await markLeaderboardDirty('attendance');

  return {
    ...payload,
    recordedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
});

exports.correctAttendance = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const { recordId, date, expectedStatus, status } = request.data || {};
  if (typeof recordId !== 'string' || !recordId || recordId.length > 300 || /[/]/.test(recordId) ||
      recordId === '.' || recordId === '..' || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !['present', 'absent', 'حاضر', 'غائب'].includes(expectedStatus) || !['present', 'absent'].includes(status) ||
      (expectedStatus === 'حاضر' ? 'present' : expectedStatus === 'غائب' ? 'absent' : expectedStatus) === status) {
    throw new HttpsError('invalid-argument', 'بيانات تصحيح الحضور غير صالحة.');
  }

  const ref = db.collection('attendance').doc(recordId);
  const auditRef = db.collection('activityLog').doc();
  await db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) throw new HttpsError('not-found', 'سجل الحضور غير موجود.');
    const record = snapshot.data();
    if (record.date !== date || record.status !== expectedStatus) {
      throw new HttpsError('failed-precondition', 'السجل اتغير. حدّث الحضور وراجع الحالة قبل التصحيح.');
    }
    tx.update(ref, { status, updatedAt: FieldValue.serverTimestamp(), correctedByUid: staff.uid });
    const legacyCode = normalizeCode(record.studentId);
    if (!normalizeCode(record.studentCode || record.code) && validLegacyOrStrongCode(legacyCode)) {
      tx.set(db.collection('monthly_report_state').doc(legacyCode), {
        version: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    }
    tx.create(auditRef, paymentAudit(staff, 'تم تصحيح حالة الحضور', {
      recordId, date, studentCode: record.studentCode || record.studentId || '',
      classSessionId: record.classSessionId || record.sessionId || '',
      oldStatus: expectedStatus, newStatus: status
    }));
  });
  await markLeaderboardDirty('attendance-correction');
  return { id: recordId, status };
});

exports.prepareOfflineAttendance = onCall({...CALLABLE_OPTIONS,timeoutSeconds:60,memory:'512MiB'},async request=>{
  const staff=await requireStaff(request),scheduleId=cleanDocId(text(request.data?.scheduleId,100)),date=text(request.data?.date,10);
  if(!scheduleId||!attendanceDateInWindow(date))throw new HttpsError('invalid-argument','اختر مجموعة وحصة في حدود أسبوع من اليوم.');
  const groupSnap=await db.collection('groups').doc(scheduleId).get();if(!groupSnap.exists)throw new HttpsError('not-found','المجموعة غير موجودة.');
  const group=groupSnap.data(),sessionId=`${scheduleId}_${date}`,sessionRef=db.collection('class_sessions').doc(sessionId),sessionSnap=await sessionRef.get();
  assertAttendanceDay(group.days||group.scheduleDays,date);
  if(sessionSnap.exists&&(sessionSnap.data().status==='cancelled'||sessionSnap.data().cancelled===true))throw new HttpsError('failed-precondition','الحصة ملغاة.');
  if(!sessionSnap.exists){
    await sessionRef.set({id:sessionId,date,scheduleId,group:group.name||group.group||'',grade:group.grade||'',status:'open',preparedByUid:staff.uid,createdAt:FieldValue.serverTimestamp()});
  }
  const [students,transfers]=await Promise.all([db.collection('students').where('active','==',true).limit(251).get(),attendanceTransferHistoryBatch()]);
  if(students.size>250)throw new HttpsError('resource-exhausted','قائمة الطلاب أكبر من حد التجهيز.');
  const roster=students.docs.map(doc=>({id:doc.id,...doc.data()})).filter(row=>row.active!==false&&row.attendanceCode&&membershipAt(row,transfers.get(normalizeCode(row.studentCode||row.code||row.id))||[],date)?.scheduleId===scheduleId).map(row=>({studentCode:normalizeCode(row.studentCode||row.code||row.id),attendanceCode:row.attendanceCode,name:row.studentName||row.name||'',studentName:row.studentName||row.name||'',grade:row.grade||'',group:group.name||group.group||'',scheduleId,scheduleDays:String(group.days||group.scheduleDays||''),active:true}));
  if(!roster.length)throw new HttpsError('failed-precondition','لا توجد قائمة ذات أكواد حضور مستقلة؛ راجع ترحيل أكواد الحضور وربط المجموعة.');
  const preparation=db.collection('_attendance_preparations').doc(),expiresAt=Date.now()+21*86400000;
  await preparation.set({uid:staff.uid,sessionId,scheduleId,date,studentCodes:roster.map(r=>r.studentCode),expiresAt:Timestamp.fromMillis(expiresAt),createdAt:FieldValue.serverTimestamp()});
  return {preparationId:preparation.id,ownerUid:staff.uid,sessionId,scheduleId,date,roster,expiresAt:new Date(expiresAt).toISOString(),preparedAt:new Date().toISOString()};
});

async function commitAttendanceOnce(payload,requestId,staff){
  const ref=db.collection('attendance').doc(payload.id),dedup=db.collection('_attendance_requests').doc(hash(`${staff.uid}|${requestId}`));
  const fingerprint=hash(JSON.stringify([payload.studentCode,payload.classSessionId,payload.date,payload.status]));
  return db.runTransaction(async tx=>{
    const legacyRef=db.collection('attendance').doc(cleanDocId(`${payload.studentCode}_${payload.date}`));
    const [seen,existing,legacy]=await Promise.all([tx.get(dedup),tx.get(ref),tx.get(legacyRef)]);
    if(seen.exists){if(seen.data().fingerprint!==fingerprint)throw new HttpsError('already-exists','معرّف المزامنة مستخدم لسجل مختلف.');return {id:seen.data().id||ref.id,duplicate:true,status:seen.data().status};}
    if(!existing.exists&&legacy.exists&&!legacy.data().classSessionId&&(!legacy.data().scheduleId||legacy.data().scheduleId===payload.scheduleId)){if(legacy.data().status!==payload.status)throw new HttpsError('failed-precondition','سجل قديم بحالة مختلفة؛ يحتاج مراجعة.');tx.create(dedup,{fingerprint,id:legacy.id,status:payload.status,expiresAt:Timestamp.fromMillis(Date.now()+30*86400000)});return {id:legacy.id,duplicate:true,status:payload.status};}
    const replacesAutomaticAbsence=existing.exists&&existing.data().status==='absent'&&existing.data().method==='bulk_absent'&&!existing.data().correctedByUid&&payload.status==='present';
    if(existing.exists&&existing.data().status!==payload.status&&!replacesAutomaticAbsence)throw new HttpsError('failed-precondition','توجد حالة مختلفة للحصة؛ راجع السجل قبل تعديلها.');
    if(replacesAutomaticAbsence)tx.set(ref,payload,{merge:true});
    if(!existing.exists)tx.create(ref,payload);
    tx.create(dedup,{fingerprint,id:ref.id,status:payload.status,expiresAt:Timestamp.fromMillis(Date.now()+30*86400000)});
    return {id:ref.id,duplicate:existing.exists&&!replacesAutomaticAbsence,status:payload.status};
  });
}

exports.syncOfflineAttendance = onCall({...CALLABLE_OPTIONS,timeoutSeconds:60,memory:'512MiB'},async request=>{
  const staff=await requireStaff(request),events=request.data?.events;
  if(!Array.isArray(events)||!events.length||events.length>60)throw new HttpsError('invalid-argument','أرسل من 1 إلى 60 سجلًا.');
  const results=[],preparations=new Map(),groupDecisions=new Map(),transfers=await attendanceTransferHistoryBatch();
  for(const event of events){
    const requestId=text(event?.requestId,100);
    try{
      if(!requestId||!event.preparationId)throw new HttpsError('failed-precondition','السجل لم يُجهز بجلسة موثقة. احتفظ به للمراجعة اليدوية.');
      let preparation=preparations.get(event.preparationId);
      if(!preparation){const snap=await db.collection('_attendance_preparations').doc(cleanDocId(event.preparationId)).get();preparation=snap.data();if(preparation)preparations.set(event.preparationId,preparation);}
      if(!preparation||preparation.uid!==staff.uid||firestoreMillis(preparation.expiresAt)<Date.now())throw new HttpsError('permission-denied','التجهيز منتهي أو يخص حساب مدرس آخر.');
      const studentCode=normalizeCode(event.studentCode),date=text(event.date,10),attendanceStatus=event.attendanceStatus==='absent'?'absent':'present',scannedMillis=Date.parse(event.scannedAt);
      if(date!==preparation.date||event.classSessionId!==preparation.sessionId||!preparation.studentCodes.includes(studentCode))throw new HttpsError('failed-precondition','الطالب أو الحصة خارج القائمة المجهزة.');
      if(!Number.isFinite(scannedMillis)||scannedMillis>Date.now()+300000||scannedMillis<Date.now()-21*86400000||cairoDateKey(new Date(scannedMillis))!==date)throw new HttpsError('failed-precondition','وقت المسح خارج فترة المزامنة.');
      const [studentSnap,sessionSnap]=await Promise.all([findAttendanceStudentSnapshot(studentCode),db.collection('class_sessions').doc(preparation.sessionId).get()]);
      if(!studentSnap?.exists||studentSnap.data().active===false||!sessionSnap.exists||sessionSnap.data().status==='cancelled'||sessionSnap.data().cancelled===true)throw new HttpsError('failed-precondition','الطالب غير نشط أو الحصة ملغاة.');
      const student={id:studentSnap.id,...studentSnap.data()};
      const membership=membershipAt(student,transfers.get(studentCode)||[],date);
      if(membership?.scheduleId!==preparation.scheduleId||sessionSnap.data().date!==date||String(sessionSnap.data().scheduleId||sessionSnap.data().groupId||'')!==preparation.scheduleId)throw new HttpsError('failed-precondition','الطالب لم يكن في هذه المجموعة بتاريخ الحصة أو الحصة غير مطابقة.');
      if(!groupDecisions.has(preparation.scheduleId)){
        const groupSnap=await db.collection('groups').doc(cleanDocId(preparation.scheduleId)).get();
        groupDecisions.set(preparation.scheduleId,groupSnap.exists?groupSnap.data():null);
      }
      const group=groupDecisions.get(preparation.scheduleId);
      if(!group)throw new HttpsError('failed-precondition','المجموعة غير موجودة.');
      assertAttendanceDay(group.days||group.scheduleDays,date);
      if(!student.attendanceCode||normalizeCode(event.attendanceCode)!==normalizeCode(student.attendanceCode))throw new HttpsError('permission-denied','رمز الحضور غير مطابق.');
      const payload=attendanceServerPayload(student,date,attendanceStatus,attendanceStatus==='absent'?'offline_roster_finalize':'offline_qr_sync',staff,new Date(scannedMillis).toISOString());
      payload.classSessionId=preparation.sessionId;payload.scheduleId=preparation.scheduleId;payload.group=sessionSnap.data().group||payload.group;payload.id=cleanDocId(`${studentCode}_${preparation.sessionId}`);payload.offlineRequestId=requestId;
      const result=await commitAttendanceOnce(payload,requestId,staff);
      results.push({requestId,ok:true,...result});
    }catch(error){results.push({requestId,ok:false,retryable:/unavailable|internal|deadline|aborted|resource-exhausted/i.test(String(error.code||'')),error:text(error.message,300)});}
  }
  return {ok:true,results,saved:results.filter(r=>r.ok&&!r.duplicate).length,syncedAt:new Date().toISOString()};
});

exports.bulkMarkAttendance = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds: 60, memory: '512MiB' }, async request => {
  const staff = await requireStaff(request);
  const body = request.data || {};
  const date = text(body.date, 10) || cairoDateKey(new Date());
  const group = text(body.group, 100);
  const scheduleId = cleanDocId(text(body.scheduleId, 100));
  const grade = text(canonicalAcademicLabel(body.grade), 80);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (!group && !scheduleId)) throw new HttpsError('invalid-argument', 'اختر المجموعة وتاريخ الحضور.');
  if(!scheduleId)throw new HttpsError('failed-precondition','حدد معرّف المجموعة لغياب الحصة.');
  const [studentsSnap,attendanceSnap,transfers,groupSnap]=await Promise.all([
    db.collection('students').where('active','==',true).limit(251).get(),
    db.collection('attendance').where('date','==',date).limit(501).get(),
    attendanceTransferHistoryBatch(),db.collection('groups').doc(scheduleId).get()
  ]);
  if(studentsSnap.size>250||attendanceSnap.size>500)throw new HttpsError('resource-exhausted','سجلات اليوم تجاوزت حد الحضور الجماعي الآمن.');
  if(!groupSnap.exists)throw new HttpsError('not-found','المجموعة غير موجودة.');
  assertAttendanceDay(groupSnap.data().days||groupSnap.data().scheduleDays,date);
  const students=studentsSnap.docs.map(doc=>({id:doc.id,...doc.data()})).filter(student=>student.active!==false&&(!grade||sameAcademicValue(student.grade,grade))&&membershipAt(student,transfers.get(normalizeCode(student.studentCode||student.code||student.id))||[],date)?.scheduleId===scheduleId);
  if (!students.length) throw new HttpsError('not-found', 'لا يوجد طلاب مستحقون في هذه المجموعة بتاريخ الحصة.');
  const sessionId=cleanDocId(text(body.classSessionId,120)||`${scheduleId}_${date}`);
  const sessionSnap=await db.collection('class_sessions').doc(sessionId).get();
  if(!sessionSnap.exists||sessionSnap.data().date!==date||String(sessionSnap.data().scheduleId||sessionSnap.data().groupId||'')!==scheduleId||sessionSnap.data().cancelled===true||sessionSnap.data().status==='cancelled')throw new HttpsError('failed-precondition','أنشئ جلسة حصة فعلية وصحيحة قبل إنهاء الحضور.');
  const eligibleCodes=new Set(students.map(student=>normalizeCode(student.studentCode||student.code||student.id)));
  const existingCodes=new Set();
  for(const doc of attendanceSnap.docs){const row=doc.data(),code=normalizeCode(row.studentCode||row.studentId||row.code);
    if(!eligibleCodes.has(code))continue;
    if(row.classSessionId||row.sessionId){if(String(row.classSessionId||row.sessionId)!==sessionId)continue;}
    else if(row.scheduleId&&row.scheduleId!==scheduleId||!row.scheduleId&&row.group&&row.group!==(sessionSnap.data().group||groupSnap.data().name||group))continue;
    if(!['present','absent','late','excused','حاضر','غائب','متأخر','بعذر'].includes(row.status))throw new HttpsError('failed-precondition',`راجع حالة الحضور القديمة للطالب ${code} قبل إنهاء الحصة.`);
    existingCodes.add(code);
  }
  const missing = students.filter(student => !existingCodes.has(normalizeCode(student.studentCode || student.id)));
  const savedStudentCodes=[];
  // At most 50 writes and 101 point reads per transaction; every retry rechecks server state.
  for(let index=0;index<missing.length;index+=50){
    const chunk=missing.slice(index,index+50),saved=await db.runTransaction(async tx=>{
      const session=await tx.get(db.collection('class_sessions').doc(sessionId));
      if(!session.exists||session.data().cancelled===true||session.data().status==='cancelled')throw new HttpsError('failed-precondition','الحصة ملغاة أو غير موجودة.');
      const records=await Promise.all(chunk.map(async student=>{
        const payload=attendanceServerPayload(student,date,'absent','bulk_absent',staff);payload.classSessionId=sessionId;payload.scheduleId=scheduleId;payload.group=session.data().group||groupSnap.data().name||group;payload.id=cleanDocId(`${payload.studentCode}_${sessionId}`);
        const ref=db.collection('attendance').doc(payload.id),legacyRef=db.collection('attendance').doc(cleanDocId(`${payload.studentCode}_${date}`));
        const [official,legacy]=await Promise.all([tx.get(ref),tx.get(legacyRef)]);
        return {payload,ref,official,legacy};
      }));
      const saved=[];
      for(const {payload,ref,official,legacy} of records){
        if(official.exists)continue;
        if(legacy.exists&&!legacy.data().classSessionId&&!legacy.data().sessionId&&(!legacy.data().scheduleId||legacy.data().scheduleId===scheduleId))continue;
        tx.create(ref,payload);saved.push(payload.studentCode);
      }
      return saved;
    });
    savedStudentCodes.push(...saved);
  }
  if(savedStudentCodes.length)await markLeaderboardDirty('bulk-attendance');
  await serverActivity(staff,'تسجيل غياب جماعي',{date,group,scheduleId,count:savedStudentCodes.length});
  return {ok:true,date,group,totalStudents:students.length,alreadyRecorded:students.length-savedStudentCodes.length,saved:savedStudentCodes.length,savedStudentCodes,timeZone:'Africa/Cairo'};
});

exports.savePaperExamGradesAdmin = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds:120, memory:'512MiB' },async request=>{
  const staff=await requireStaff(request,['admin','teacher']),body=request.data||{};
  const title=text(body.title,200).trim(),examDate=text(body.examDate,10),totalScore=Number(body.totalScore),grade=text(canonicalAcademicLabel(body.grade),80),group=text(body.group,100),scheduleId=text(body.scheduleId,100),academicYear=text(body.academicYear,20),term=text(body.term,40),required=body.required!==false;
  const results=body.results;
  const validDate=/^\d{4}-\d{2}-\d{2}$/.test(examDate)&&Number.isFinite(Date.parse(`${examDate}T12:00:00Z`))&&new Date(`${examDate}T12:00:00Z`).toISOString().slice(0,10)===examDate;
  if(!title||!validDate||!Number.isFinite(totalScore)||totalScore<=0||totalScore>10000||!grade||!validPaymentAcademicYear(academicYear)||!term||!Array.isArray(results)||results.length>100||!group&&!scheduleId)throw new HttpsError('invalid-argument','بيانات الامتحان الورقي غير صالحة.');
  if(leaderboardPeriod(academicYear,PAYMENT_MONTH_NAMES[Number(examDate.slice(5,7))-1]).monthKey!==examDate.slice(0,7))throw new HttpsError('invalid-argument','تاريخ الامتحان لا يطابق العام الدراسي.');
  const examId=body.examId?cleanDocId(text(body.examId,120)):db.collection('exams').doc().id;
  if(!examId)throw new HttpsError('invalid-argument','معرّف الامتحان غير صالح.');
  const studentCodes=results.map(row=>normalizeCode(row?.studentCode));
  if(studentCodes.some(code=>!validLegacyOrStrongCode(code))||new Set(studentCodes).size!==studentCodes.length)throw new HttpsError('invalid-argument','يوجد كود طالب غير صالح أو مكرر.');
  for(const row of results){const score=Number(row?.score);if(!['corrected','absent'].includes(row?.status)||row.status==='corrected'&&(row.score===null||row.score===''||!Number.isFinite(score)||score<0||score>totalScore))throw new HttpsError('invalid-argument','درجة طالب خارج حدود الامتحان.');}
  const examRef=db.collection('exams').doc(examId);
  const [oldSnap,studentsSnap,attemptsSnap,transfers]=await Promise.all([
    examRef.get(),fetchAllCollectionDocuments('students',query=>query.where('active','==',true)),
    results.length||body.examId?db.collection('exam_attempts').where('examId','==',examId).limit(501).get():Promise.resolve(null),
    results.length?attendanceTransferHistoryBatch():Promise.resolve(new Map())
  ]);
  if(oldSnap.exists&&oldSnap.data()?.assessmentMode!=='paper')throw new HttpsError('failed-precondition','هذا المعرّف يخص امتحانًا إلكترونيًا.');
  if((attemptsSnap?.size||0)>500)throw new HttpsError('resource-exhausted','تجاوز الامتحان الحد المسموح للمحاولات.');
  const exam={id:examId,title,assessmentMode:'paper',source:'center-paper',examDate,totalScore,grade,group,scheduleId,groupId:scheduleId,academicYear,term,required,published:true,active:true,
    openAt:`${examDate}T09:00:00+03:00`,closeAt:`${examDate}T23:59:59+03:00`,audienceKeys:academicAudienceKeysForItem({grade,group,scheduleId,academicYear,term})};
  if(oldSnap.exists){const old=oldSnap.data()||{};if((attemptsSnap?.size||0)>0&&['examDate','totalScore','grade','group','scheduleId','academicYear','term','required'].some(field=>String(old[field]??'')!==String(exam[field]??'')))throw new HttpsError('failed-precondition','لا يمكن تغيير فترة الامتحان أو جمهوره أو الدرجة النهائية بعد تسجيل النتائج.');}
  const students=new Map(studentsSnap.docs.map(doc=>{const row=doc.data()||{};return [normalizeCode(row.studentCode||row.code||doc.id),row];}));
  const existing=new Map((attemptsSnap?.docs||[]).map(doc=>[normalizeCode(doc.data()?.studentCode),doc]));
  const month=PAYMENT_MONTH_NAMES[Number(examDate.slice(5,7))-1],entries=[];let revisions=0;
  for(const row of results){
    const code=normalizeCode(row.studentCode),student=students.get(code),attemptId=cleanDocId(`${examId}_${code}_paper`);
    const membership=student&&membershipAt(student,transfers.get(code)||[],examDate);
    if(!membership||!learningTargetMatchesStudent(exam,{...student,...membership,groupId:membership.scheduleId}))throw new HttpsError('permission-denied',`الطالب ${code} غير موجود أو غير مستهدف بالامتحان.`);
    const previous=existing.get(code);
    if(previous&&previous.id!==attemptId)throw new HttpsError('failed-precondition',`يوجد سجل امتحان آخر للطالب ${code}.`);
    if(previous)revisions++;
    entries.push({row,code,student,membership,attemptId,periodId:motivationPeriodId(code,academicYear,month)});
  }
  let changed=false;
  await db.runTransaction(async tx=>{
    changed=false;
    const attemptRefs=entries.map(entry=>db.collection('exam_attempts').doc(entry.attemptId));
    const summaryRefs=entries.map(entry=>db.collection('motivation_monthly').doc(entry.periodId));
    const snaps=await tx.getAll(examRef,...attemptRefs,...summaryRefs);
    const currentExam=snaps[0];
    if(currentExam.exists&&currentExam.data().assessmentMode!=='paper')throw new HttpsError('failed-precondition','هذا المعرّف يخص امتحانًا إلكترونيًا.');
    if(currentExam.exists&&((attemptsSnap?.size||0)>0||snaps.slice(1,1+entries.length).some(snap=>snap.exists))&&['examDate','totalScore','grade','group','scheduleId','academicYear','term','required'].some(field=>String(currentExam.data()[field]??'')!==String(exam[field]??'')))throw new HttpsError('failed-precondition','لا يمكن تغيير بيانات الامتحان بعد تسجيل النتائج.');
    changed=!currentExam.exists||Object.keys(exam).some(field=>String(currentExam.data()?.[field]??'')!==String(exam[field]??''));
    if(changed)tx.set(examRef,{...exam,updatedAt:FieldValue.serverTimestamp(),updatedByUid:staff.uid,...(!currentExam.exists?{createdAt:FieldValue.serverTimestamp()}: {})},{merge:true});
    for(let index=0;index<entries.length;index++){
      const {row,code,student,membership,attemptId,periodId}=entries[index],previous=snaps[1+index],summary=snaps[1+entries.length+index];
      const old=previous.exists?previous.data():{},absent=row.status==='absent',score=absent?null:Number(row.score);
      const contribution=absent?0:score,oldContribution=Number(old.paperMotivationContribution||0),delta=contribution-oldContribution;
      const changedAttempt=!previous.exists||old.status!==row.status||old.score!==score||old.maxScore!==totalScore||String(old.note||'')!==text(row.note,500)||String(old.scheduleId||'')!==String(membership.scheduleId||'')||String(old.group||'')!==String(membership.group||'')||old.paperMotivationContribution===undefined;
      if(!changedAttempt)continue;
      changed=true;
      const revision=Number(old.paperMotivationRevision||0)+(delta!==0?1:0);
      const payload={id:attemptId,examId,examTitle:title,studentCode:code,studentName:text(student.studentName||student.name,100),grade:text(student.grade,80),group:text(membership.group,100),scheduleId:text(membership.scheduleId,100),academicYear,term,assessmentMode:'paper',attemptType:'paper',source:'center-paper',required,submittedAt:`${examDate}T12:00:00+03:00`,examDate,score,maxScore:totalScore,status:row.status,needsManualReview:false,approved:!absent,note:text(row.note,500),paperMotivationContribution:contribution,paperMotivationRevision:revision,updatedAt:FieldValue.serverTimestamp(),reviewedAt:absent?null:FieldValue.serverTimestamp(),reviewedByUid:staff.uid};
      if(!previous.exists)payload.createdAt=FieldValue.serverTimestamp();
      tx.set(attemptRefs[index],payload,{merge:true});
      invalidateStudentReportInTransaction(tx,code,academicYear,month,'paper-exam-grades');
      if(delta===0)continue;
      const current=summary.exists?summary.data():{},totalPoints=motivationTotalOrThrow(summary.exists?current.totalPoints:0,delta),paperExamPoints=Number(current.paperExamPoints||0)+delta;
      const transactionRef=db.collection('motivation_transactions').doc(hash(`paper_exam|${examId}|${code}|${revision}`).slice(0,48));
      tx.create(transactionRef,{studentCode:code,studentName:payload.studentName,grade:payload.grade,group:payload.group,scheduleId:payload.scheduleId,academicYear,month,periodId,points:delta,reason:text(`درجة امتحان ورقي: ${title}`,160),source:'paper_exam',referenceId:examId,paperExamScore:score,paperExamMaxScore:totalScore,totalAfter:totalPoints,recordedByUid:staff.uid,recordedByEmail:staff.email||'',recordedByRole:'system',createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
      tx.set(summaryRefs[index],{periodId,studentCode:code,studentName:payload.studentName,grade:payload.grade,group:payload.group,scheduleId:payload.scheduleId,academicYear,month,totalPoints,paperExamPoints,transactionCount:Number(current.transactionCount||0)+1,lastReason:text(`درجة امتحان ورقي: ${title}`,160),lastPoints:delta,createdAt:current.createdAt||FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});
    }
    if(changed)tx.set(leaderboardStateRef,{version:FieldValue.increment(1),reason:'paper-exam-grades',updatedAt:FieldValue.serverTimestamp()},{merge:true});
  });
  if(changed)await serverActivity(staff,oldSnap.exists?'تعديل درجات امتحان ورقي':'إنشاء امتحان ورقي',{examId,examDate,studentCount:results.length,revisions});
  return {ok:true,examId,saved:results.length,revisions};
});

function examMatchesStudent(exam, student) {
  return learningTargetMatchesStudent(exam, student);
}

function examIsPublished(exam) {
  return exam && exam.active!==false && exam.published!==false && exam.archived!==true && exam.cancelled!==true && !['مسودة','cancelled','archived'].includes(exam.status);
}

function examIsOpen(exam, now = Date.now()) {
  if (!examIsPublished(exam)) return false;
  const openAt = scheduledTimeMillis(exam.openAt);
  const closeAt = scheduledTimeMillis(exam.closeAt);
  if (openAt && Number.isFinite(openAt) && now < openAt) return false;
  if (closeAt && Number.isFinite(closeAt) && now > closeAt) return false;
  return true;
}
function examScheduleState(exam, now = Date.now()) {if(exam.active===false)return 'inactive';const open=scheduledTimeMillis(exam.openAt),close=scheduledTimeMillis(exam.closeAt);if(open&&Number.isFinite(open)&&now<open)return 'upcoming';if(close&&Number.isFinite(close)&&now>close)return 'closed';return 'open';}

exports.getExamDashboard = onCall(EXAM_ENTRY_OPTIONS, async request => {
  const studentCode = normalizeCode(request.data && request.data.studentCode);
  await requirePortalSession(request, studentCode, ['student']);
  await rateLimitStudentAction('exam-dashboard', studentCode, request, 60, 5000, 60 * 1000);
  const found = await getStudentPortalByCode(studentCode);
  requireApprovedStudent(found.data);
  const examDocs = await targetedLearningDocs('exams', found.data);
  const exams = examDocs.map(doc => ({ id: doc.id, ...doc.data() }))
    .filter(exam => exam.assessmentMode!=='paper'&&examIsPublished(exam)&&examMatchesStudent(exam, found.data)&&contentAvailableAfterStudentJoined(exam,found.data,scheduledTimeMillis(exam.closeAt)?scheduledTimeMillis(exam.closeAt)-1:Date.now()))
    .map(exam => ({
      id: text(exam.id, 100),
      title: text(exam.title, 200),
      grade: text(canonicalAcademicLabel(exam.grade), 80),
      group: text(exam.group, 100),
      scheduleId: text(exam.scheduleId || exam.groupId, 100),
      academicYear: text(exam.academicYear, 20),
      term: text(exam.term, 40),
      openAt: text(exam.openAt, 60),
      closeAt: text(exam.closeAt, 60),
      duration: Math.max(1, Math.min(240, Number(exam.duration || 20))),
      instructions: text(exam.instructions, 1500),
      encouragement: text(exam.encouragement, 300),
      pdfUrl: safePublicUrl(exam.pdfUrl || exam.examPdfUrl),
      pdfName: text(exam.pdfName || exam.examPdfName, 220),
      allowRetake: exam.allowRetake === true,
      scheduleState: examScheduleState(exam),
      questionCount: Number(exam.questionCount || parseExamQuestions(exam.text || exam.questionsText).length)
    }));
  const [attempts, records] = await Promise.all([attemptSummaries(studentCode), studentRecords(studentCode, found.data)]);
  return { student: portalResponse(found.data, attempts, records), exams };
});

async function finalizeExamAbsenceRecords(){
  const now=Date.now(),[examResult,studentResult]=await Promise.all([fetchAllCollectionDocuments('exams'),fetchAllCollectionDocuments('students',query=>query.where('active','==',true))]);
  const students=studentResult.docs.map(doc=>({id:doc.id,...doc.data()}));
  const exams=examResult.docs.map(doc=>({...doc.data(),id:doc.id,ref:doc.ref})).filter(exam=>{
    if(!examIsPublished(exam)||exam.assessmentMode==='paper')return false;
    const ended=scheduledTimeMillis(exam.closeAt)||(exam.active===false||exam.archived===true?firestoreMillis(exam.archivedAt||exam.updatedAt):0);
    return ended>0&&ended<=now&&(!exam.absenceFinalizedAt||firestoreMillis(exam.updatedAt)>firestoreMillis(exam.absenceFinalizedAt));
  }).slice(0,80);
  let processedExams=0,absenceRecords=0;
  for(const exam of exams){
    const attempts=await db.collection('exam_attempts').where('examId','==',exam.id).limit(2000).get().catch(()=>null),attempted=new Set();
    attempts?.docs.forEach(doc=>{const row=doc.data()||{};if(row.status!=='started')attempted.add(normalizeCode(row.studentCode));});
    const expected=students.filter(student=>learningTargetMatchesStudent(exam,student)&&contentAvailableAfterStudentJoined(exam,student,scheduledTimeMillis(exam.closeAt)-1));
    const expectedCodes=new Set(expected.map(student=>normalizeCode(student.studentCode||student.code||student.id)).filter(Boolean));
    const attemptedExpected=new Set([...attempted].filter(code=>expectedCodes.has(code)));
    const writes=[];
    expected.forEach(student=>{const studentCode=normalizeCode(student.studentCode||student.code||student.id);if(!studentCode||attempted.has(studentCode))return;const ref=db.collection('exam_absences').doc(cleanDocId(`${exam.id}_${studentCode}`));writes.push(batch=>batch.set(ref,{examId:exam.id,examTitle:text(exam.title,200),studentCode,studentName:text(student.studentName||student.name,100),grade:text(student.grade,80),group:text(student.group,100),scheduleId:text(student.scheduleId||student.groupId,120),examDate:exam.openAt||exam.createdAt||exam.closeAt,status:'absent',reason:'لم يسجل الطالب محاولة في الامتحان',createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true}));absenceRecords+=1;});
    writes.push(batch=>batch.set(exam.ref,{absenceFinalizedAt:FieldValue.serverTimestamp(),expectedStudentCount:expected.length,attemptedStudentCount:attemptedExpected.size,absentStudentCount:Math.max(0,expected.length-attemptedExpected.size),updatedAt:FieldValue.serverTimestamp()},{merge:true}));
    await commitServerWrites(writes);processedExams+=1;
  }
  return {ok:true,processedExams,absenceRecords};
}

exports.finalizeExamAbsencesAdmin = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds:120, memory:'512MiB' },async request=>{const staff=await requireStaff(request,['admin']);const result=await finalizeExamAbsenceRecords();await serverActivity(staff,'تحديث غياب الامتحانات',result);return result;});
exports.finalizeExamAbsences = onSchedule({schedule:'30 23 * * *',timeZone:'Africa/Cairo',region:'europe-west1',timeoutSeconds:300,memory:'512MiB'},finalizeExamAbsenceRecords);

exports.startExam = onCall(EXAM_ENTRY_OPTIONS, async request => {
  const studentCode = normalizeCode(request.data && request.data.studentCode);
  const examId = cleanDocId(request.data && request.data.examId);
  await requirePortalSession(request, studentCode, ['student']);
  const found = await getStudentPortalByCode(studentCode);
  requireApprovedStudent(found.data);
  const examSnap = await db.collection('exams').doc(examId).get();
  if (!examSnap.exists) throw new HttpsError('not-found', 'الامتحان غير موجود.');
  const exam = { id: examSnap.id, ...examSnap.data() };
  if(exam.assessmentMode==='paper')throw new HttpsError('failed-precondition','الامتحان الورقي لا يبدأ من بوابة الطالب.');
  if (!examMatchesStudent(exam, found.data) || !contentAvailableAfterStudentJoined(exam, found.data)) {
    throw new HttpsError('permission-denied', 'هذا الامتحان غير مخصص لمسارك أو مجموعتك أو عامك الدراسي.');
  }
  const questions = parseExamQuestions(exam.text || exam.questionsText || '');
  if (!questions.length) throw new HttpsError('failed-precondition', 'الامتحان لا يحتوي على أسئلة صالحة.');
  if (questions.length > 200) throw new HttpsError('failed-precondition', 'عدد أسئلة الامتحان أكبر من الحد المسموح.');
const durationMinutes = Math.max(1, Math.min(240, Number(exam.duration || 20)));
const now = Date.now();

const examScheduleRevision = Math.max(
  0,
  Number(exam.scheduleRevision || 0)
);

const examScheduleChangedAt = exam.scheduleChangedAt?.toMillis
  ? exam.scheduleChangedAt.toMillis()
  : 0;

const sessionId = cleanDocId(`${examId}_${studentCode}`);
const sessionRef = db.collection('exam_sessions').doc(sessionId);
const lockRef = db.collection('exam_locks').doc(sessionId);

// Reopening a live session is a resume, not a new attempt. A weak connection
// may repeat this idempotent request, so do not let retries lock the student
// out before the transaction can return the existing session.
  const resumableSessionSnap = await sessionRef.get();
  const resumeRoot = resumableSessionSnap.exists ? resumableSessionSnap.data() : null;
  const resumeSnap = resumeRoot?.activeSessionId ? await db.collection('exam_sessions').doc(resumeRoot.activeSessionId).get() : resumableSessionSnap;
  const resumableSession = resumeSnap.exists ? resumeSnap.data() : null;
  const resumableExpiresAt = resumableSession?.expiresAt?.toMillis ? resumableSession.expiresAt.toMillis() : 0;
  const isActiveResume = resumableSession?.status === 'started' && resumableExpiresAt > now;
  if (!isActiveResume) {
    await rateLimitStudentAction('exam-start', `${studentCode}:${examId}`, request, 60, 10000, 10 * 60 * 1000);
  }

  const sessionData = await db.runTransaction(async tx => {
    const [rootSnap, lockSnap, currentExamSnap] = await Promise.all([tx.get(sessionRef), tx.get(lockRef), tx.get(examSnap.ref || db.collection('exams').doc(examId))]);
    if (!currentExamSnap.exists) throw new HttpsError('failed-precondition', 'الامتحان غير متاح في الوقت الحالي.');
    const transactionNow = Date.now();
    if (Number(currentExamSnap.data().scheduleRevision || 0) !== examScheduleRevision) throw new HttpsError('aborted', 'تم تعديل موعد الامتحان. حاول مرة أخرى.');
    const activeRef = rootSnap.exists && rootSnap.data().activeSessionId ? db.collection('exam_sessions').doc(rootSnap.data().activeSessionId) : sessionRef;
    const existingSessionSnap = activeRef === sessionRef ? rootSnap : await tx.get(activeRef);
    if (activeRef !== sessionRef && !existingSessionSnap.exists) throw new HttpsError('failed-precondition', 'تعذر استعادة سجل المحاولة. راجع المدرس.');
    if (lockSnap.exists && exam.allowRetake !== true) {
      throw new HttpsError('already-exists', 'تم تسليم الامتحان بالفعل.');
    }
    if (existingSessionSnap.exists) {
      const existing = existingSessionSnap.data();
      const existingExpiresAt = existing.expiresAt?.toMillis ? existing.expiresAt.toMillis() : 0;
      if (existing.status === 'submitted' && exam.allowRetake !== true) {
        throw new HttpsError('already-exists', 'تم تسليم الامتحان بالفعل.');
      }
      if (existing.status === 'started' && existingExpiresAt > transactionNow) {
        return existing;
      }
      const scheduleReopenedAfterExpiry = existingExpiresAt > 0
        && examScheduleRevision > Math.max(0, Number(existing.scheduleRevision || 0))
        && examScheduleChangedAt > existingExpiresAt;
      const recoveryGrant = currentExamSnap.data().examRecoveryGrants?.[studentCode];
      const teacherAuthorizedRecovery = recoveryGrant?.sessionId === activeRef.id
        && (recoveryGrant.authorizedAt?.toMillis?.() || 0) > existingExpiresAt;
      if (existing.status === 'started' && existingExpiresAt <= transactionNow && exam.allowRetake !== true && !scheduleReopenedAfterExpiry && !teacherAuthorizedRecovery) {
        throw new HttpsError('deadline-exceeded', 'انتهى وقت الامتحان ولا يمكن بدء الوقت من جديد. راجع المدرس.');
      }
    }

    if (!examIsOpen(currentExamSnap.data())) throw new HttpsError('failed-precondition', 'الامتحان غير متاح في الوقت الحالي.');
    if (currentExamSnap.data().allowRetake !== exam.allowRetake || Number(currentExamSnap.data().version || 1) !== Number(exam.version || 1)) throw new HttpsError('aborted', 'تم تعديل الامتحان. حاول مرة أخرى.');
    const attemptSequence = existingSessionSnap.exists
      ? Number(existingSessionSnap.data().attemptSequence || 0) + 1
      : 1;
    // Keep the original document and every attempt immutable in identity.
    const freshRef = rootSnap.exists ? db.collection('exam_sessions').doc() : sessionRef;
    const fresh = {
      sessionId: freshRef.id,
      scheduleRevision: examScheduleRevision,
      examId,
      studentCode,
      studentName: text(found.data.studentName || found.data.name, 100),
      grade: text(found.data.grade, 80),
      group: text(found.data.group, 100),
      academicYear: text(found.data.academicYear, 20),
      term: text(found.data.term, 40),
      examTitle: text(exam.title, 200),
      examVersion: Math.max(1, Number(exam.version || 1)),
      instructions: text(exam.instructions, 1500),
      encouragement: text(exam.encouragement, 300),
      pdfUrl: safePublicUrl(exam.pdfUrl || exam.examPdfUrl),
      pdfName: text(exam.pdfName || exam.examPdfName, 220),
      duration: durationMinutes,
      allowRetake: exam.allowRetake === true,
      attemptSequence,
      status: 'started',
      questions,
      startedAt: Timestamp.fromMillis(transactionNow),
      expiresAt: Timestamp.fromMillis(transactionNow + durationMinutes * 60 * 1000),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };
    if (existingSessionSnap.exists) tx.update(activeRef, { supersededBy: freshRef.id, supersededAt: FieldValue.serverTimestamp(), deleteAt: FieldValue.delete() });
    if (rootSnap.exists) tx.update(sessionRef, { activeSessionId: freshRef.id });
    tx.set(freshRef, fresh);
    return fresh;
  });

  const startedAtMs = sessionData.startedAt?.toMillis ? sessionData.startedAt.toMillis() : now;
  const expiresAtMs = sessionData.expiresAt?.toMillis
    ? sessionData.expiresAt.toMillis()
    : startedAtMs + durationMinutes * 60 * 1000;
  const snapshotQuestions = Array.isArray(sessionData.questions) && sessionData.questions.length
    ? sessionData.questions
    : questions;
  return publicExamSession(sessionData.sessionId || sessionId, {
    id: examId,
    title: sessionData.examTitle || exam.title,
    instructions: sessionData.instructions || exam.instructions,
    encouragement: sessionData.encouragement || exam.encouragement,
    duration: sessionData.duration || durationMinutes,
    pdfUrl: sessionData.pdfUrl || exam.pdfUrl || exam.examPdfUrl,
    pdfName: sessionData.pdfName || exam.pdfName || exam.examPdfName
  }, snapshotQuestions, startedAtMs, expiresAtMs, sessionData);
});

exports.saveExamProgress = onCall(CALLABLE_OPTIONS, async request => {
  const body=request.data||{},sessionId=cleanDocId(body.sessionId),studentCode=normalizeCode(body.studentCode),revision=Math.max(1,Math.min(1000000,Math.trunc(Number(body.revision||1))));
  if(!sessionId||!validLegacyOrStrongCode(studentCode))throw new HttpsError('invalid-argument','بيانات حفظ الامتحان غير مكتملة.');
  await requirePortalSession(request,studentCode,['student']);
  await rateLimitStudentAction('exam-progress',`${studentCode}:${sessionId}`,request,5000,100000,60*60*1000);
  const raw=body.answers&&typeof body.answers==='object'&&!Array.isArray(body.answers)?body.answers:{};
  if(Object.keys(raw).length>205||jsonByteSize(raw)>64*1024)throw new HttpsError('invalid-argument','حجم مسودة الامتحان أكبر من الحد المسموح.');
  const ref=db.collection('exam_sessions').doc(sessionId);
  const result=await db.runTransaction(async tx=>{
    const snap=await tx.get(ref);if(!snap.exists)throw new HttpsError('not-found','جلسة الامتحان غير موجودة.');
    const session=snap.data()||{};if(normalizeCode(session.studentCode)!==studentCode)throw new HttpsError('permission-denied','الجلسة لا تخص هذا الطالب.');
    if(session.supersededBy)throw new HttpsError('failed-precondition','هذه محاولة قديمة. أعد فتح الامتحان.');
    if(session.status==='submitted')return {saved:false,submitted:true,revision:Number(session.draftRevision||0)};
    const questions=Array.isArray(session.questions)?session.questions:[],expiresAt=session.expiresAt?.toMillis?.()||0;
    if(expiresAt&&Date.now()>expiresAt+120000)throw new HttpsError('deadline-exceeded','انتهى وقت الامتحان.');
    if(revision<=Number(session.draftRevision||0))return {saved:false,submitted:false,revision:Number(session.draftRevision||0)};
    const answers={};Object.entries(raw).slice(0,questions.length).forEach(([key,value])=>{const index=Number(key);if(Number.isInteger(index)&&index>=0&&index<questions.length)answers[String(index)]=readExamAnswer(questions[index],value,index);});
    const current=Math.max(0,Math.min(Math.max(0,questions.length-1),Math.trunc(Number(body.current||0))));
    tx.update(ref,{draftAnswers:answers,draftCurrent:current,draftRevision:revision,draftSavedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
    return {saved:true,submitted:false,revision};
  });
  return {...result,serverNow:Date.now()};
});

exports.submitExam = onCall(EXAM_ENTRY_OPTIONS, async request => {
  const incidentRef = crypto.randomBytes(8).toString('hex');
  let stage = 'authentication';
  try {
  const body = request.data || {};
  const sessionId = cleanDocId(body.sessionId);
  const studentCode = normalizeCode(body.studentCode);
  await requirePortalSession(request, studentCode, ['student']);
  const clientAnswers = body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers) ? body.answers : {};
  if (jsonByteSize(clientAnswers) > 64 * 1024) throw new HttpsError('invalid-argument', 'حجم الإجابات أكبر من الحد المسموح.');
  if (!sessionId || !validLegacyOrStrongCode(studentCode)) throw new HttpsError('invalid-argument', 'بيانات المحاولة غير مكتملة.');
  stage = 'session-validation';
  const sessionRef = db.collection('exam_sessions').doc(sessionId);
  const sessionSnap = await sessionRef.get();
  if (!sessionSnap.exists) throw new HttpsError('not-found', 'جلسة الامتحان غير موجودة.');
  let session = sessionSnap.data();
  if (session.studentCode !== studentCode) throw new HttpsError('permission-denied', 'كود الطالب لا يطابق جلسة الامتحان.');
  if (session.status === 'submitted' && session.result) return session.result;
  if (session.supersededBy) throw new HttpsError('failed-precondition', 'هذه محاولة قديمة. أعد فتح الامتحان.');
  // If the browser lost the success response, a repeated submit immediately
  // returns above. Only a genuinely pending submission consumes the limiter.
  await rateLimitStudentAction('exam-submit', `${studentCode}:${sessionId}`, request, 60, 10000, 10 * 60 * 1000);
  const examSnap = await db.collection('exams').doc(session.examId).get();
  const exam = examSnap.exists ? { id: examSnap.id, ...examSnap.data() } : {
    id: session.examId,
    title: session.examTitle || 'امتحان',
    allowRetake: session.allowRetake === true
  };
  stage = 'transaction';
  const committedResult = await db.runTransaction(async tx => {
    const latestSession = await tx.get(sessionRef);
    if (!latestSession.exists) throw new HttpsError('not-found', 'جلسة الامتحان غير موجودة.');
    const latestData = latestSession.data();
    session = latestData;
    if (session.studentCode !== studentCode) throw new HttpsError('permission-denied', 'الجلسة لا تخص هذا الطالب.');
    if (latestData.status === 'submitted' && latestData.result) return latestData.result;
    if (session.supersededBy) throw new HttpsError('failed-precondition', 'هذه محاولة قديمة. أعد فتح الامتحان.');
    const expiresAt = session.expiresAt?.toMillis?.() || 0;
    if (expiresAt && Date.now() > expiresAt + 120000) throw new HttpsError('deadline-exceeded', 'انتهى وقت الامتحان. الإجابات محفوظة للمراجعة مع المدرس.');
    const rawAnswers = { ...(session.draftAnswers || {}), ...clientAnswers };
    if (jsonByteSize(rawAnswers) > 64 * 1024) throw new HttpsError('invalid-argument', 'حجم الإجابات أكبر من الحد المسموح.');
  const questions = Array.isArray(session.questions) && session.questions.length
    ? session.questions
    : parseExamQuestions(exam.text || exam.questionsText || '');
  if (!questions.length) throw new HttpsError('failed-precondition', 'تعذر قراءة أسئلة الامتحان.');
  if (Object.keys(rawAnswers).length > questions.length + 5) throw new HttpsError('invalid-argument', 'عدد الإجابات غير صالح.');

  let correctCount = 0;
  let mcqCount = 0;
  let essayCount = 0;
  let needsManualReview = false;
  const staffAnswers = [];
  questions.forEach((question, index) => {
    const value = rawAnswers[String(index)] ?? rawAnswers[index] ?? '';
    const questionMark = Math.max(0.25, Number(question.mark || 1));
    if (question.type === 'mcq' || question.type === 'truefalse') {
      mcqCount += 1;
      const chosenIndex = Number(value);
      const chosen = Number.isInteger(chosenIndex) ? question.options[chosenIndex] || '' : '';
      const correct = mcqCorrect(question, chosenIndex);
      if (correct === true) correctCount += 1;
      if (correct === null) needsManualReview = true;
      staffAnswers.push({
        question: question.question,
        type: 'mcq',
        answer: text(chosen, 1000),
        answerIndex: Number.isInteger(chosenIndex) ? chosenIndex : null,
        correct,
        correctAnswer: question.answer,
        options: question.options,
        optionLabels: question.optionLabels,
        mark: questionMark,
        awardedMark: correct === true ? questionMark : 0
      });
    } else if(question.type==='fill'){
      const answer=readExamAnswer(question,value,index),correct=gradeFillAnswer(answer,question.modelAnswer);
      if(correct===true)correctCount+=1;if(correct===null)needsManualReview=true;
      staffAnswers.push({question:question.question,type:'fill',answer,correct,correctAnswer:question.modelAnswer||'يصححها المدرس',mark:questionMark,awardedMark:correct===null?null:correct?questionMark:0});
    } else {
      essayCount += 1;
      needsManualReview = true;
      staffAnswers.push({
        question: question.question,
        type: question.type === 'code' ? 'code' : 'essay',
        answer: readExamAnswer(question,value,index),
        correct: null,
        correctAnswer: question.modelAnswer || 'يصححها المدرس',
        mark: questionMark,
        awardedMark: null
      });
    }
  });

  const maxScore = questions.reduce((sum, question) => sum + Math.max(0.25, Number(question.mark || 1)), 0);
  const autoScore = staffAnswers.reduce((sum, answer) => sum + Number(answer.awardedMark || 0), 0);
  const score = needsManualReview ? null : autoScore;
  const attemptRef = db.collection('exam_attempts').doc();
  const submittedAt = new Date().toISOString();
  const attempt = {
    id: attemptRef.id,
    examId: session.examId,
    examTitle: text(exam.title, 200),
    examVersion: Math.max(1, Number(session.examVersion || exam.version || 1)),
    studentCode,
    studentName: text(session.studentName, 100),
    grade: text(session.grade, 80),
    group: text(session.group, 100),
    academicYear: text(session.academicYear, 20),
    term: text(session.term, 40),
    startedAt: session.startedAt && session.startedAt.toDate ? session.startedAt.toDate().toISOString() : submittedAt,
    submittedAt,
    attemptNumber: Math.max(1, Number(session.attemptSequence || 1)),
    score,
    autoScore,
    maxScore,
    mcqCount,
    essayCount,
    questionCount: questions.length,
    correctCount,
    needsManualReview,
    status: needsManualReview ? 'pending_manual' : 'submitted',
    answers: staffAnswers,
    questionsSnapshot: questions,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  };
  const summary = {
    id: attemptRef.id,
    examId: session.examId,
    examTitle: attempt.examTitle,
    submittedAt,
    attemptNumber: attempt.attemptNumber,
    score,
    autoScore,
    maxScore,
    // Public/student projection deliberately excludes correctAnswer. The full
    // correction remains only in exam_attempts for authorized staff.
    review: staffAnswers.map(answer => ({
      question: answer.question,
      type: answer.type,
      answer: answer.answer,
      mark: answer.mark,
      awardedMark: answer.awardedMark,
      correct: answer.correct,
      ...(exam.revealCorrectAnswersAfterGrading === true && !needsManualReview ? { correctAnswer: answer.correctAnswer } : {})
    })),
    answersRevealed: exam.revealCorrectAnswersAfterGrading === true && !needsManualReview,
    needsManualReview,
    status: attempt.status,
    academicYear: attempt.academicYear,
    term: attempt.term
  };
  const lockRef = db.collection('exam_locks').doc(cleanDocId(`${session.examId}_${studentCode}`));
  const absenceRef = db.collection('exam_absences').doc(cleanDocId(`${session.examId}_${studentCode}`));
  const studentAttemptsRef = db.collection('student_attempts').doc(cleanDocId(studentCode));
  const summaryRef = studentAttemptsRef.collection('attempts').doc(attemptRef.id);
    if (session.allowRetake !== true) {
      const existingLock = await tx.get(lockRef);
      if (existingLock.exists) throw new HttpsError('already-exists', 'تم تسليم الامتحان بالفعل.');
    }
    const absenceSnap = await tx.get(absenceRef);
    tx.set(attemptRef, attempt);
    if (absenceSnap.exists) tx.delete(absenceRef);
    tx.set(summaryRef, summary);
    tx.set(studentAttemptsRef, { studentCode, lastAttempt:summary, count:FieldValue.increment(1), updatedAt:FieldValue.serverTimestamp() }, { merge: true });
    if (session.allowRetake !== true) tx.set(lockRef, { examId: session.examId, studentCode, attemptId: attemptRef.id, submittedAt: FieldValue.serverTimestamp() });
    tx.update(sessionRef, { status: 'submitted', result: summary, submittedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), deleteAt: FieldValue.delete() });
    return summary;
  });
  // Exam grades are part of the monthly motivation score. Invalidate the
  // leaderboard cache immediately so the new grade is reflected at once.
  try {
  const examOpeningDate=exam.openAt||exam.createdAt,examOpeningMonth=cairoDateKey(examOpeningDate).slice(0,7);
  await Promise.all([
    markLeaderboardDirty('exam-submitted'),
    markStudentMonthlyReportDirty(studentCode,committedResult.submittedAt,'exam-submitted'),
    ...(examOpeningMonth&&examOpeningMonth!==cairoDateKey(committedResult.submittedAt).slice(0,7)?[markStudentMonthlyReportDirty(studentCode,examOpeningDate,'exam-submitted-after-opening-month')]:[])
  ]);
  } catch (error) {
    console.warn('exam-submit-post-commit-failed', { incidentRef, code: text(error?.code || 'internal', 60), committed: true });
  }
  return committedResult;
  } catch (error) {
    console.warn('exam-submit-failed', { incidentRef, stage, code: text(error?.code || 'internal', 60) });
    if (error instanceof HttpsError) { error.details = { incidentRef, stage }; throw error; }
    throw new HttpsError('internal', 'تعذر تأكيد التسليم. إجاباتك محفوظة؛ أعد المحاولة.', { incidentRef, stage });
  }
});

function requireFileAssignment(assignment, student) {
  if (!assignment || assignment.type !== 'file' || assignment.submissionMode !== 'file'
    || !assignmentIsReleased(assignment) || !learningTargetMatchesStudent(assignment, student)
    || !contentAvailableAfterStudentJoined(assignment, student)) {
    throw new HttpsError('permission-denied', 'هذا الواجب غير متاح لرفع إجابة.');
  }
  const score = Number(assignment.totalScore);
  if (!Number.isFinite(score) || score < 0.25 || score > 10000) throw new HttpsError('failed-precondition', 'درجة الواجب غير صالحة.');
}

async function readFileAssignmentAttempt(tx, assignmentId, studentCode, student) {
  const lockId = homeworkLockId(assignmentId, studentCode);
  const lockRef = db.collection('homework_submission_locks').doc(lockId);
  const firstRef = db.collection('homework_submissions').doc(lockId);
  const [assignmentSnap, lockSnap, firstSnap] = await Promise.all([
    tx.get(db.collection('assignments').doc(assignmentId)), tx.get(lockRef), tx.get(firstRef)
  ]);
  const assignment = assignmentSnap.exists ? assignmentSnap.data() : null;
  requireFileAssignment(assignment, student);
  const lock = lockSnap.exists ? lockSnap.data() : null;
  const next = Math.max(firstSnap.exists ? 1 : 0, Number(lock?.submittedAttempts || 0)) + 1;
  const grantRef = next > 1 ? db.collection('homework_attempt_grants').doc(`${lockId}_${next}`) : null;
  const grantSnap = grantRef ? await tx.get(grantRef) : null;
  const decision = decideHomeworkAttempt({ lock, legacySubmissionExists: firstSnap.exists, grant: grantSnap?.exists ? grantSnap.data() : null });
  if (!decision.allowed) throw new HttpsError('already-exists', 'تم تسليم الواجب بالفعل.');
  if (assignmentDueDatePassed(assignment, cairoDateKey(new Date())) && decision.attemptNumber === 1) throw new HttpsError('deadline-exceeded', 'انتهى موعد تسليم الواجب.');
  return { assignment, lockId, lockRef, lock, grantRef, attemptNumber: decision.attemptNumber };
}

async function finalizeAssignmentFile({body, studentCode, student, uploadId}) {
  const assignmentId = cleanDocId(text(body.assignmentId, 120));
  const attemptNumber = Number(body.attemptNumber);
  if (!assignmentId || !Number.isSafeInteger(attemptNumber) || attemptNumber < 1) throw new HttpsError('invalid-argument', 'بيانات المحاولة غير صالحة.');
  const lockId = homeworkLockId(assignmentId, studentCode);
  const submissionRef = db.collection('homework_submissions').doc(submissionIdForAttempt(lockId, attemptNumber));
  const tokenRef = db.collection('_homework_upload_tokens').doc(uploadId);
  const stagingPath = text(body.path || body.filePath, 500);
  const duplicate = row => {
    if (row.studentCode !== studentCode || row.assignmentId !== assignmentId || row.uploadId !== uploadId || row.stagingPath !== stagingPath) {
      throw new HttpsError('already-exists', 'تم تسليم هذه المحاولة بالفعل.');
    }
    return {id: submissionRef.id, submissionId: submissionRef.id, ok: true, duplicate: true, maxScore:row.maxScore, attemptNumber:row.attemptNumber, needsManualReview:row.needsManualReview, submission:publicHomeworkProjection(row)};
  };
  const [existing, tokenSnap] = await Promise.all([submissionRef.get(), tokenRef.get()]);
  if (existing.exists) return duplicate(existing.data());
  const token = tokenSnap.exists ? tokenSnap.data() : null;
  const validate = current => {
    if (!current || current.studentCode !== studentCode || current.assignmentId !== assignmentId || current.attemptNumber !== attemptNumber
      || (current.expiresAt?.toMillis?.() || 0) <= Date.now()
      || stagingPath !== `homework/${cleanDocId(studentCode)}/${uploadId}/${current.safeName}`
      || !['image/jpeg','image/png','image/webp','application/pdf'].includes(current.contentType)
      || !(Number(current.size) > 0 && Number(current.size) <= 10 * 1024 * 1024)) {
      throw new HttpsError('permission-denied', 'تصريح رفع الملف غير صالح أو انتهت صلاحيته.');
    }
  };
  validate(token);
  const bucket = admin.storage().bucket();
  let metadata;
  try { [metadata] = await bucket.file(stagingPath).getMetadata(); }
  catch (_) { throw new HttpsError('not-found', 'لم يكتمل رفع الملف. أعد المحاولة.'); }
  if (Number(metadata.size) !== Number(token.size) || metadata.contentType !== token.contentType || !metadata.generation || !metadata.md5Hash) {
    throw new HttpsError('permission-denied', 'بيانات الملف لا تطابق تصريح الرفع.');
  }
  const [bytes] = await bucket.file(stagingPath,{generation:String(metadata.generation)}).download();
  const signatures = {
    'application/pdf':bytes.subarray(0,5).toString() === '%PDF-' && bytes.subarray(-1024).includes(Buffer.from('%%EOF')),
    'image/png':bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),
    'image/jpeg':bytes[0]===255 && bytes[1]===216 && bytes[2]===255,
    'image/webp':bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP'
  };
  if (!signatures[token.contentType]) throw new HttpsError('invalid-argument','محتوى الملف لا يطابق نوعه.');
  if (token.contentType.startsWith('image/')) {
    try { await require('sharp')(bytes,{limitInputPixels:40000000}).resize(1,1).toBuffer(); }
    catch (_) { throw new HttpsError('invalid-argument','الصورة غير صالحة أو أبعادها كبيرة جدًا.'); }
  }
  const reservation = crypto.randomUUID();
  const claim = await db.runTransaction(async tx => {
    const [fresh, registered] = await Promise.all([tx.get(tokenRef), tx.get(submissionRef)]);
    if (registered.exists) return { duplicate: duplicate(registered.data()) };
    const current = fresh.exists ? fresh.data() : null;
    validate(current);
    if (current.status !== 'prepared') throw new HttpsError('aborted', 'الملف قيد التسجيل. أعد المحاولة.');
    const attempt = await readFileAssignmentAttempt(tx, assignmentId, studentCode, student);
    if (attempt.attemptNumber !== attemptNumber) throw new HttpsError('already-exists', 'تغيرت المحاولة المتاحة.');
    tx.update(tokenRef, {status:'finalizing', reservation});
    return {};
  });
  if (claim.duplicate) return claim.duplicate;
  const finalPath = `homework-submitted/${cleanDocId(studentCode)}/${uploadId}/${token.safeName}`;
  const finalFile = bucket.file(finalPath);
  try {
    let sealed;
    try { [sealed] = await finalFile.getMetadata(); } catch (error) { if (error.code !== 404) throw error; }
    if (!sealed) {
      await bucket.file(stagingPath, {generation:String(metadata.generation)}).copy(finalFile, {
        preconditionOpts:{ifGenerationMatch:0}, contentType:token.contentType,
        metadata:{studentCode, uploadId, sourceGeneration:String(metadata.generation), sourceMd5:metadata.md5Hash}
      });
      [sealed] = await finalFile.getMetadata();
    }
    if (sealed.metadata?.studentCode !== studentCode || sealed.metadata?.uploadId !== uploadId
      || sealed.metadata?.firebaseStorageDownloadTokens || sealed.md5Hash !== metadata.md5Hash
      || Number(sealed.size) !== Number(token.size) || sealed.contentType !== token.contentType) {
      throw new HttpsError('permission-denied', 'تعذر التحقق من الملف المحفوظ.');
    }
    const result = await db.runTransaction(async tx => {
      const [fresh, registered] = await Promise.all([tx.get(tokenRef), tx.get(submissionRef)]);
      if (registered.exists) return duplicate(registered.data());
      const current = fresh.exists ? fresh.data() : null;
      validate(current);
      if (current.status !== 'finalizing' || current.reservation !== reservation) throw new HttpsError('aborted', 'تغير تصريح الرفع.');
      const attempt = await readFileAssignmentAttempt(tx, assignmentId, studentCode, student);
      if (attempt.attemptNumber !== attemptNumber) throw new HttpsError('already-exists', 'تغيرت المحاولة المتاحة.');
      const assignment = attempt.assignment, maxScore = Number(assignment.totalScore);
      const submittedAt = new Date().toISOString();
      const title = text(assignment.title, 200);
      const snapshot = {assignmentId, title, version:Math.max(1, Number(assignment.version || 1)),
        publishAt:text(assignment.publishAt,60), dueDate:text(assignment.dueDate,60), closeAt:text(assignment.closeAt,60),
        totalScore:maxScore, questions:[{type:'file',question:title,mark:maxScore}]};
      const submission = {id:submissionRef.id, lockId, uploadId, assignmentId, assignmentVersion:snapshot.version,
        assignmentSnapshot:snapshot, homeworkTitle:title, title, type:'homework', answerType:'file', answer:'',
        answers:[{type:'file',question:title,answer:'',correct:null,correctAnswer:'',mark:maxScore,awardedMark:null}],
        score:null, autoScore:0, maxScore, needsManualReview:true, completed:true, approved:false,
        status:'قيد التصحيح', attemptNumber, studentCode, studentName:text(student.studentName||student.name,100),
        grade:text(student.grade,80), group:text(student.group,100), method:'student_assignment_file',
        fileName:text(token.originalFileName||token.safeName.replace(/^\d+-/,''),180), filePath:finalPath, stagingPath, contentType:token.contentType,
        size:Number(token.size), storageGeneration:String(sealed.generation), storageMd5:sealed.md5Hash,
        submittedAt, createdAt:FieldValue.serverTimestamp(), updatedAt:FieldValue.serverTimestamp()};
      tx.create(submissionRef, submission);
      tx.set(attempt.lockRef, {lockId, assignmentId, studentCode, submittedAttempts:attemptNumber,
        latestSubmissionId:submissionRef.id, latestAttemptNumber:attemptNumber,
        latestSubmittedAt:FieldValue.serverTimestamp(), updatedAt:FieldValue.serverTimestamp(),
        createdAt:attempt.lock?.createdAt || FieldValue.serverTimestamp()}, {merge:true});
      if (attempt.grantRef) tx.update(attempt.grantRef, {status:'used',usedAt:FieldValue.serverTimestamp(),submissionId:submissionRef.id,updatedAt:FieldValue.serverTimestamp()});
      tx.delete(tokenRef);
      return {id:submissionRef.id, submissionId:submissionRef.id, ok:true, duplicate:false, submittedAt, maxScore, attemptNumber, needsManualReview:true, submission:publicHomeworkProjection(submission)};
    });
    await bucket.file(stagingPath).delete({ifGenerationMatch:String(metadata.generation)}).catch(()=>{});
    if (!result.duplicate) await Promise.allSettled([markLeaderboardDirty('homework-submitted'), markStudentMonthlyReportDirty(studentCode,result.submittedAt,'homework-submitted')]);
    return result;
  } catch (error) {
    // Only reset our reservation. A retry can reuse the sealed generation.
    await db.runTransaction(async tx => {
      const current = await tx.get(tokenRef);
      if (current.exists && current.data().reservation === reservation) tx.update(tokenRef,{status:'prepared',reservation:FieldValue.delete()});
    }).catch(()=>{});
    throw error;
  }
}

exports.getAssignmentHomeworkFile = onCall(CALLABLE_OPTIONS, async request => {
  const body = request.data || {}, id = cleanDocId(text(body.submissionId,120));
  if (!body.studentCode) await requireStaff(request);
  else {
    const code = normalizeCode(body.studentCode);
    await requirePortalSession(request,code,['student']);
    const found = await getStudentPortalByCode(code);
    requireApprovedStudent(found.data);
  }
  if (!id) throw new HttpsError('invalid-argument','رقم التسليم غير صالح.');
  const snap = await db.collection('homework_submissions').doc(id).get(), row = snap.exists ? snap.data() : null;
  if (!row || row.method !== 'student_assignment_file' || (body.studentCode && row.studentCode !== normalizeCode(body.studentCode))
    || row.filePath !== `homework-submitted/${cleanDocId(row.studentCode)}/${row.uploadId}/${text(row.filePath?.split('/').pop(),220)}`) {
    throw new HttpsError('permission-denied','لا يمكن فتح ملف هذا التسليم.');
  }
  const [url] = await admin.storage().bucket().file(row.filePath).getSignedUrl({action:'read',expires:Date.now()+5*60*1000});
  return {url};
});

exports.prepareHomeworkUpload = onCall(CALLABLE_OPTIONS, async request => {
  const body = request.data || {};
  const studentCode = normalizeCode(body.studentCode);
  await requirePortalSession(request, studentCode, ['student']);
  await rateLimitStudentAction('homework-prepare', studentCode, request, 20, 5000, 60 * 60 * 1000);
  const found = await getStudentPortalByCode(studentCode);
  requireApprovedStudent(found.data);
  const fileName = text(body.fileName, 180).replace(/[\\/#?\[\]]/g, '-');
  const contentType = text(body.contentType, 100);
  const size = Number(body.size || 0);
  if (!fileName || !Number.isFinite(size) || size <= 0 || size > 10 * 1024 * 1024) throw new HttpsError('invalid-argument', 'بيانات ملف الواجب غير صالحة.');
  if (!(['image/jpeg','image/png','image/webp','application/pdf'].includes(contentType))) throw new HttpsError('invalid-argument', 'مسموح بالصور وملفات PDF فقط.');
  const uploadId = crypto.randomBytes(18).toString('hex');
  const safeName = `${Date.now()}-${fileName}`.slice(0, 220);
  const assignmentId = cleanDocId(text(body.assignmentId, 120));
  if (body.assignmentId && !assignmentId) throw new HttpsError('invalid-argument', 'رقم الواجب غير صالح.');
  const attempt = assignmentId ? await db.runTransaction(tx => readFileAssignmentAttempt(tx, assignmentId, studentCode, found.data)) : null;
  await db.collection('_homework_upload_tokens').doc(uploadId).set({
    studentCode,
    ...(attempt ? { assignmentId, attemptNumber: attempt.attemptNumber } : {}),
    ...(attempt ? { cleanupAt:Timestamp.fromMillis(Date.now()+70*60*1000) } : {}),
    safeName,
    originalFileName: fileName,
    contentType,
    size,
    status: 'prepared',
    expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60 * 1000),
    createdAt: FieldValue.serverTimestamp()
  });
  return { uploadId, safeName, path: `homework/${cleanDocId(studentCode)}/${uploadId}/${safeName}`, ...(attempt ? { attemptNumber: attempt.attemptNumber } : {}) };
});

// Serialize replacement against finalization. A live reservation must settle
// before a different file can receive a grant for this attempt.
exports.abandonAssignmentHomeworkUpload = onCall(CALLABLE_OPTIONS, async request => {
  const body=request.data||{},studentCode=normalizeCode(body.studentCode);
  await requirePortalSession(request,studentCode,['student']);
  await rateLimitStudentAction('homework-replace',studentCode,request,20,5000,60*60*1000);
  const found=await getStudentPortalByCode(studentCode);requireApprovedStudent(found.data);
  const assignmentId=cleanDocId(text(body.assignmentId,120)),uploadId=text(body.uploadId,80),attemptNumber=Number(body.attemptNumber);
  const stagingPath=text(body.path,500);
  if(!assignmentId||!/^[a-f0-9-]{36}$/i.test(uploadId)||!Number.isSafeInteger(attemptNumber)||attemptNumber<1)
    throw new HttpsError('invalid-argument','Invalid upload identity.');
  const tokenRef=db.collection('_homework_upload_tokens').doc(uploadId);
  const receiptRef=db.collection('homework_submissions').doc(submissionIdForAttempt(homeworkLockId(assignmentId,studentCode),attemptNumber));
  return db.runTransaction(async tx=>{
    const [receipt,grant]=await Promise.all([tx.get(receiptRef),tx.get(tokenRef)]);
    if(receipt.exists){
      const row=receipt.data();
      if(row.studentCode!==studentCode||row.assignmentId!==assignmentId||row.uploadId!==uploadId||row.stagingPath!==stagingPath)
        throw new HttpsError('already-exists','An accepted submission already exists.');
      return {abandoned:false,fileName:text(row.fileName,180),result:{id:receiptRef.id,submissionId:receiptRef.id,ok:true,duplicate:true,maxScore:row.maxScore,
        attemptNumber:row.attemptNumber,needsManualReview:row.needsManualReview,submission:publicHomeworkProjection(row)}};
    }
    if(!grant.exists)return {abandoned:true};
    const token=grant.data();
    if(token.studentCode!==studentCode||token.assignmentId!==assignmentId||token.attemptNumber!==attemptNumber||
      stagingPath!==`homework/${cleanDocId(studentCode)}/${uploadId}/${token.safeName}`)
      throw new HttpsError('permission-denied','Upload ownership mismatch.');
    if(token.status==='finalizing')throw new HttpsError('aborted','Submission is still being finalized.');
    if(!['prepared','cancelled'].includes(token.status))throw new HttpsError('aborted','Upload cannot be replaced yet.');
    if(token.status==='prepared')tx.update(tokenRef,{status:'cancelled'});
    return {abandoned:true};
  });
});

exports.registerHomeworkSubmission = onCall(CALLABLE_OPTIONS, async request => {
  const body=request.data||{},studentCode=normalizeCode(body.studentCode);
  await requirePortalSession(request,studentCode,['student']);
  await rateLimitStudentAction('homework-submit',studentCode,request,20,5000,60*60*1000);
  const found=await getStudentPortalByCode(studentCode);requireApprovedStudent(found.data);
  const uploadId=text(body.uploadId,80);
  if(!/^[a-f0-9-]{36}$/i.test(uploadId))throw new HttpsError('permission-denied','معرّف الرفع غير صالح.');
  if(body.assignmentId) return finalizeAssignmentFile({body,studentCode,student:found.data,uploadId});
  const tokenRef=db.collection('_homework_upload_tokens').doc(uploadId),ref=db.collection('homework_submissions').doc(uploadId);
  const filePath=text(body.path||body.filePath,500);
  const duplicate=row=>{if(row.studentCode!==studentCode||row.stagingPath!==filePath||String(row.assignmentId||'')!==String(body.assignmentId||'')||Number(row.attemptNumber||0)!==Number(body.attemptNumber||0))throw new HttpsError('permission-denied','الرفع لا يخص هذا الحساب.');return {id:ref.id,ok:true,duplicate:true,fileUrl:row.fileUrl,path:row.filePath};};
  const [tokenSnap,existing]=await Promise.all([tokenRef.get(),ref.get()]);
  if(existing.exists)return duplicate(existing.data());
  const validate=token=>{
    if(!token||token.studentCode!==studentCode||(token.expiresAt?.toMillis?.()||0)<=Date.now())throw new HttpsError('permission-denied','انتهت صلاحية رفع الملف. ابدأ الرفع من جديد.');
    if(filePath!==`homework/${cleanDocId(studentCode)}/${uploadId}/${token.safeName}`)throw new HttpsError('permission-denied','مسار ملف الواجب غير صالح.');
    if(String(token.assignmentId||'')!==String(body.assignmentId||'')||Number(token.attemptNumber||0)!==Number(body.attemptNumber||0))throw new HttpsError('permission-denied','التوكن لا يخص هذا الواجب أو المحاولة.');
    if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(token.contentType)||!(Number(token.size)>0&&Number(token.size)<=10*1024*1024))throw new HttpsError('permission-denied','بيانات تصريح الملف غير صالحة.');
  };
  const token=tokenSnap.exists?tokenSnap.data():null;validate(token);
  const bucket=admin.storage().bucket();let metadata;
  try{[metadata]=await bucket.file(filePath).getMetadata();}catch(_){throw new HttpsError('not-found','ملف الواجب لم يكتمل رفعه. حاول مرة أخرى.');}
  if(Number(metadata.size)!==Number(token.size)||metadata.contentType!==token.contentType||!metadata.generation||!metadata.md5Hash)throw new HttpsError('permission-denied','بيانات الملف المرفوع لا تطابق طلب الرفع.');
  const reservation=crypto.randomUUID();
  const claimed=await db.runTransaction(async tx=>{
    const [fresh,registered]=await Promise.all([tx.get(tokenRef),tx.get(ref)]);
    if(registered.exists)return {duplicate:duplicate(registered.data())};
    const current=fresh.exists?fresh.data():null;validate(current);
    if((current.status||'prepared')!=='prepared')throw new HttpsError('aborted','جارٍ تثبيت الملف؛ أعد المحاولة بعد اكتمال التسجيل.');
    if(current.safeName!==token.safeName||current.size!==token.size||current.contentType!==token.contentType)throw new HttpsError('permission-denied','تغير تصريح الرفع.');
    tx.update(tokenRef,{status:'finalizing',reservation,sourceGeneration:String(metadata.generation),sourceMd5:metadata.md5Hash});
    return {};
  });
  if(claimed.duplicate)return claimed.duplicate;
  // Only Admin SDK can write this immutable accepted object. A late staging
  // upload, or a runtime that mislabels replacement CREATE, cannot touch it.
  const finalPath=`homework-submitted/${cleanDocId(studentCode)}/${uploadId}/${token.safeName}`,finalFile=bucket.file(finalPath);
  try{
    let sealed;
    try{[sealed]=await finalFile.getMetadata();}catch(error){if(error.code!==404)throw error;}
    if(!sealed){
      await bucket.file(filePath,{generation:String(metadata.generation)}).copy(finalFile,{preconditionOpts:{ifGenerationMatch:0},contentType:token.contentType,metadata:{studentCode,uploadId,sourceGeneration:String(metadata.generation),sourceMd5:metadata.md5Hash,firebaseStorageDownloadTokens:crypto.randomUUID()}});
      [sealed]=await finalFile.getMetadata();
    }
    if(sealed.metadata?.studentCode!==studentCode||sealed.metadata?.uploadId!==uploadId||sealed.md5Hash!==metadata.md5Hash||Number(sealed.size)!==Number(token.size)||sealed.contentType!==token.contentType)throw new HttpsError('permission-denied','لا يمكن اعتماد ملف تغير أثناء تثبيت الرفع.');
    const downloadToken=text(sealed.metadata.firebaseStorageDownloadTokens,200);
    if(!downloadToken)throw new HttpsError('internal','تعذر تجهيز رابط ملف الواجب.');
    const fileUrl=`https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(finalPath)}?alt=media&token=${encodeURIComponent(downloadToken)}`;
    const result=await db.runTransaction(async tx=>{
      const [fresh,registered]=await Promise.all([tx.get(tokenRef),tx.get(ref)]);
      if(registered.exists)return duplicate(registered.data());
      const current=fresh.exists?fresh.data():null;validate(current);
      if(current.status!=='finalizing'||current.reservation!==reservation)throw new HttpsError('aborted','تغيرت حالة تثبيت الرفع.');
      tx.create(ref,{id:ref.id,uploadId,studentCode,studentName:text(found.data.studentName||found.data.name,100),grade:text(found.data.grade,80),group:text(found.data.group,100),academicYear:text(found.data.academicYear,20),term:text(found.data.term,40),fileName:text(body.fileName||token.safeName,180),fileUrl,url:fileUrl,filePath:finalPath,path:finalPath,stagingPath:filePath,contentType:token.contentType,size:Number(token.size),storageGeneration:String(sealed.generation),storageMd5:sealed.md5Hash,...(token.assignmentId?{assignmentId:token.assignmentId,attemptNumber:Number(token.attemptNumber)}:{}),status:'بانتظار مراجعة المدرس',completed:false,approved:false,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
      tx.delete(tokenRef);
      return {id:ref.id,ok:true,duplicate:false,fileUrl,path:finalPath};
    });
    await bucket.file(filePath).delete({ifGenerationMatch:String(metadata.generation)}).catch(()=>{});
    return result;
  }catch(error){
    // Never expire a live reservation into another concurrent writer. A failed
    // invocation may retry the sealed object; an interrupted one needs a new grant.
    await db.runTransaction(async tx=>{const current=await tx.get(tokenRef);if(current.exists&&current.data().reservation===reservation)tx.update(tokenRef,{status:'prepared',reservation:FieldValue.delete()});}).catch(()=>{});
    throw error;
  }
});

exports.reportClientError = onCall(CALLABLE_OPTIONS, async request => {
  const row = require('./lib/client-error').safeClientError(request.data);
  await rateLimitPublic('client-error', row.page, request, 5, 15, 60 * 60 * 1000);
  await db.collection('client_errors').add({...row,createdAt:FieldValue.serverTimestamp()});
  return { ok: true };
});


const { createBackupService } = require('./lib/backup');
const { createPlatformBackup, readBackup, applyRestore } = createBackupService({db,admin,project:process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || 'eng-amr-khaled-academy'});

async function pruneBackups(retentionDays = 14) {
  const bucket = admin.storage().bucket();
  const [files] = await bucket.getFiles({ prefix: 'automatic-backups/' });
  const cutoff = Date.now() - Math.max(3, Math.min(90, Number(retentionDays) || 14)) * 24 * 60 * 60 * 1000;
  const datedFiles = files.filter(file => file.name.endsWith('.json.gz') && Number.isFinite(Date.parse(file.metadata.timeCreated)));
  datedFiles.sort((a, b) => Date.parse(b.metadata.timeCreated) - Date.parse(a.metadata.timeCreated));
  // Keep recovery points even after an interruption longer than the retention window.
  if (datedFiles.filter(file => Date.parse(file.metadata.timeCreated) >= cutoff).length < 2) return;
  await Promise.all(datedFiles.slice(3).filter(file => Date.parse(file.metadata.timeCreated) < cutoff).map(file => file.delete().catch(() => null)));
}

exports.scheduledPlatformBackup = onSchedule({ schedule: '30 2 * * 0', timeZone: 'Africa/Cairo', region: 'europe-west1', timeoutSeconds: 900, memory: '512MiB', maxInstances: 1, concurrency: 1 }, async () => {
  const settings = await db.collection('settings').doc('platform').get().catch(() => null);
  const retentionDays = settings?.exists ? Number(settings.data().backupRetentionDays || 14) : 14;
  await createPlatformBackup('scheduled');
  await pruneBackups(retentionDays);
});

exports.cleanupArchivedStorage = onSchedule({ schedule: '20 3 * * 0', timeZone: 'Africa/Cairo', region: 'europe-west1', timeoutSeconds: 300, memory: '512MiB' }, async () => {
  const now = Timestamp.now();
  // Expired assignment uploads have a one-hour grace period beyond the grant
  // and the callable timeout. Keep any object already referenced by a receipt.
  const expiredUploads=await db.collection('_homework_upload_tokens').where('cleanupAt','<=',now).limit(50).get();
  for(const doc of expiredUploads.docs){
    try{
      const token=await db.runTransaction(async tx=>{
        const fresh=await tx.get(doc.ref);if(!fresh.exists)return null;
        const value=fresh.data();
        if(!value.assignmentId||!value.studentCode||!value.safeName||(value.cleanupAt?.toMillis?.()||Infinity)>Date.now())return null;
        const receiptRef=db.collection('homework_submissions').doc(submissionIdForAttempt(homeworkLockId(value.assignmentId,value.studentCode),value.attemptNumber));
        const receipt=await tx.get(receiptRef);
        tx.update(doc.ref,{status:'cleanup'});
        return {...value,referenced:receipt.exists&&receipt.data().uploadId===doc.id};
      });
      if(!token)continue;
      const bucket=admin.storage().bucket(), code=cleanDocId(token.studentCode);
      const paths=[`homework/${code}/${doc.id}/${token.safeName}`];
      if(!token.referenced)paths.push(`homework-submitted/${code}/${doc.id}/${token.safeName}`);
      for(const path of paths){
        const file=bucket.file(path);let meta;
        try{[meta]=await file.getMetadata();}catch(error){if(error.code===404)continue;throw error;}
        await file.delete({ifGenerationMatch:String(meta.generation)});
      }
      await doc.ref.delete();
    }catch(error){console.warn('assignment-upload-cleanup-failed',{code:error.code||'internal'});}
  }
  const summaryJobs=await db.collection('_lesson_summary_cleanup').where('eligibleAt','<=',now).limit(50).get();
  for(const job of summaryJobs.docs){
    try{await cleanLessonSummaryJob(job.ref,job.data());}catch(error){console.warn('lesson-summary-cleanup',error.message);}
  }
  const candidates = [];
  for (const collection of VERSIONED_CONTENT_COLLECTIONS) {
    const snap = await db.collection(collection).where('storageCleanupEligibleAt', '<=', now).limit(40).get().catch(() => null);
    if (snap) snap.docs.forEach(doc => candidates.push({ collection, doc }));
  }
  const bucket = admin.storage().bucket();
  for (const candidate of candidates.slice(0, 100)) {
    const data = candidate.doc.data() || {};
    const filePath = text(data.filePath || data.path, 500);
    if (!data.archived || data.storageCleanedAt || !/^(teacher-uploads|public\/uploads|curriculum|teacher-files)\//.test(filePath)) continue;
    let referenced = false;
    for (const collection of VERSIONED_CONTENT_COLLECTIONS) {
      const refs = await db.collection(collection).where('filePath', '==', filePath).limit(5).get().catch(() => null);
      if (refs?.docs.some(doc => doc.ref.path !== candidate.doc.ref.path && doc.data().archived !== true && doc.data().active !== false)) {
        referenced = true;
        break;
      }
    }
    if (referenced) {
      await candidate.doc.ref.set({ storageCleanupSkipped: 'still-referenced', storageCleanupCheckedAt: FieldValue.serverTimestamp(), storageCleanupEligibleAt: FieldValue.delete() }, { merge: true });
      continue;
    }
    await bucket.file(filePath).delete({ ignoreNotFound: true });
    await candidate.doc.ref.set({ storageCleanedAt: FieldValue.serverTimestamp(), storageCleanupEligibleAt: FieldValue.delete(), fileUrl: FieldValue.delete(), url: FieldValue.delete() }, { merge: true });
  }
});

exports.createBackupNow = onCall({ region: 'europe-west1', timeoutSeconds: 540, memory: '512MiB' }, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const result = await createPlatformBackup('manual', staff);
  await pruneBackups(14);
  return result;
});

exports.migrateLegacyPayments = onCall({ region: 'europe-west1', timeoutSeconds: 540, memory: '512MiB', invoker: 'public' }, async request => {
  const staff = await requireStaff(request, ['admin']);
  const confirmation = text(request.data?.confirmation, 80);
  if (confirmation !== 'MIGRATE-PAYMENTS-V60.6') throw new HttpsError('failed-precondition', 'تأكيد ترحيل المدفوعات غير صحيح.');
  const safetyBackup = await createPlatformBackup('pre-payment-migration', staff);
  const [studentsSnap, legacySnap, settingsSnap] = await Promise.all([
    db.collection('students').limit(5000).get(),
    db.collection('payments').limit(5000).get(),
    db.collection('settings').doc('platform').get().catch(() => null)
  ]);
  const legacyByCode = new Map(legacySnap.docs.map(doc => {
    const row = doc.data() || {};
    return [normalizeCode(row.studentCode || row.studentId || doc.id), row];
  }));
  const coursePrices = settingsSnap?.exists ? (settingsSnap.data().coursePrices || {}) : {};
  const candidates = studentsSnap.docs.map(doc => {
    const student = doc.data() || {};
    const studentCode = normalizeCode(student.studentCode || student.code || doc.id);
    const legacy = legacyByCode.get(studentCode) || {};
    const amount = money(legacy.paymentAmount ?? student.paymentAmount);
    const wasPaid = legacy.paid === true || student.paid === true || amount > 0;
    if (!wasPaid) return null;
    const course = text(legacy.paymentCourse || student.paymentCourse || student.grade, 100);
    const expectedAmount = money(coursePrices[course]) || amount;
    const month = text(legacy.paymentMonth || student.paymentMonth || student.month || PAYMENT_MONTH_NAMES[new Date().getMonth()], 40);
    const academicYear = text(legacy.paymentAcademicYear || student.paymentAcademicYear || student.academicYear || `${new Date().getFullYear()}/${new Date().getFullYear() + 1}`, 30);
    const paymentDate = validPaymentDate(legacy.paymentDate || student.paymentDate) || cairoDateKey(new Date());
    const migratedAmount = amount || expectedAmount;
    if (migratedAmount <= 0) return null;
    return { student, studentCode, amount: migratedAmount, expectedAmount: expectedAmount || migratedAmount, course, month, academicYear, paymentDate };
  }).filter(Boolean);

  let migrated = 0;
  let skipped = 0;
  const migrateOne = async item => {
    const transactionId = `legacy-${hash([item.studentCode, item.academicYear, item.month, item.course, item.amount, item.paymentDate].join('|')).slice(0, 40)}`;
    const transactionRef = db.collection('payment_transactions').doc(transactionId);
    const periodId = paymentPeriodId(item.studentCode, item.academicYear, item.month, item.course);
    const summaryRef = db.collection('monthly_payments').doc(periodId);
    let created = false;
    await db.runTransaction(async tx => {
      const [transactionSnap, summarySnap] = await Promise.all([tx.get(transactionRef), tx.get(summaryRef)]);
      if (transactionSnap.exists) return;
      const current = summarySnap.exists ? summarySnap.data() : {};
      // A monthly ledger entry means this period was already migrated or used
      // by V60.6. Never manufacture a second transaction from the legacy mirror.
      if (summarySnap.exists && (money(current.paidAmount) > 0 || Number(current.transactionCount || 0) > 0)) return;
      const paidAmount = Math.max(money(current.paidAmount), item.amount);
      const totals = paymentTotals({ paidAmount: 0, expectedAmount: item.expectedAmount }, paidAmount, item.expectedAmount);
      const transaction = {
        studentCode: item.studentCode,
        studentName: text(item.student.studentName || item.student.name, 100),
        academicYear: item.academicYear,
        month: item.month,
        course: item.course,
        expectedAmount: item.expectedAmount,
        amount: item.amount,
        paymentDate: item.paymentDate,
        paymentMethod: 'legacy',
        notes: 'تم ترحيلها تلقائيًا من paid/paymentAmount بدون حذف المصدر القديم.',
        status: 'active',
        periodId,
        requestId: transactionId,
        migratedFromLegacy: true,
        recordedByUid: staff.uid,
        recordedByEmail: staff.email || '',
        recordedByRole: staff.role || '',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      };
      const summary = {
        periodId,
        studentCode: item.studentCode,
        studentName: transaction.studentName,
        academicYear: item.academicYear,
        month: item.month,
        course: item.course,
        ...totals,
        active: item.student.active !== false,
        transactionCount: Math.max(1, Number(current.transactionCount || 0)),
        activeTransactionCount: Math.max(1, Number(current.activeTransactionCount || 0)),
        lastPaymentDate: item.paymentDate,
        migratedFromLegacy: true,
        createdAt: current.createdAt || FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      };
      tx.create(transactionRef, transaction);
      tx.set(summaryRef, summary, { merge: true });
      created = true;
    });
    if (created) migrated += 1; else skipped += 1;
  };
  for (let index = 0; index < candidates.length; index += 12) {
    await Promise.all(candidates.slice(index, index + 12).map(migrateOne));
  }
  await db.collection('activityLog').add(paymentAudit(staff, 'تم ترحيل بيانات المدفوعات القديمة', { migrated, skipped, safetyBackup: safetyBackup.name }));
  return { ok: true, migrated, skipped, safetyBackup: safetyBackup.name, legacyRowsPreserved: true };
});

exports.listAutomaticBackups = onCall(CALLABLE_OPTIONS, async request => {
  await requireStaff(request, ['admin', 'teacher']);
  const [files] = await admin.storage().bucket().getFiles({ prefix: 'automatic-backups/' });
  const backups = files.map(file => ({ name: file.name, size: Number(file.metadata.size || 0), createdAt: file.metadata.timeCreated || '' }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 50);
  return { backups };
});

exports.getBackupDownloadUrl = onCall(CALLABLE_OPTIONS, async request => {
  await requireStaff(request, ['admin', 'teacher']);
  const name = text(request.data && request.data.name, 500);
  if (!name.startsWith('automatic-backups/')) throw new HttpsError('invalid-argument', 'مسار النسخة غير صالح.');
  const [url] = await admin.storage().bucket().file(name).getSignedUrl({ action: 'read', expires: Date.now() + 10 * 60 * 1000, version: 'v4' });
  return { url };
});


exports.previewAutomaticBackup = onCall({...CALLABLE_OPTIONS,timeoutSeconds:120,memory:'512MiB'}, async request => {
  await requireStaff(request);
  try { return (await readBackup(text(request.data?.name,500))).plan; }
  catch(error) { throw new HttpsError('failed-precondition',error.message); }
});

exports.restoreAutomaticBackup = onCall({...CALLABLE_OPTIONS,timeoutSeconds:540,memory:'1GiB',maxInstances:1,concurrency:1}, async request => {
  const staff=await requireStaff(request);
  let result;
  try { result=await readBackup(text(request.data?.name,500)); }
  catch(error) { throw new HttpsError('failed-precondition',error.message); }
  if(request.data?.confirmation!=='RESTORE-MERGE' || request.data?.planId!==result.plan.planId) throw new HttpsError('failed-precondition','راجع خطة الاستعادة أولًا؛ لم تتغير أي بيانات.');
  return applyRestore(result,staff);
});

async function queryStudentDocuments(collection, studentCode) {
  const snap = await db.collection(collection).where('studentCode', '==', studentCode).get().catch(() => null);
  return snap ? snap.docs : [];
}

async function commitDeleteRefs(refs) {
  const queue = refs.slice();
  while (queue.length) {
    const batch = db.batch();
    queue.splice(0, 400).forEach(ref => batch.delete(ref));
    await batch.commit();
  }
}

exports.updateStudentSafely = onCall(CALLABLE_OPTIONS, async request => {
  const staff=await requireStaff(request,['admin']);
  const input=request.data?.student&&typeof request.data.student==='object'?request.data.student:(request.data||{});
  const studentCode=normalizeCode(input.studentCode||input.code||input.id);
  if(!validLegacyOrStrongCode(studentCode))throw new HttpsError('invalid-argument','كود الطالب غير صالح.');
  const studentRef=db.collection('students').doc(cleanDocId(studentCode));
  const patch={
    name:text(input.name||input.studentName,100),studentName:text(input.studentName||input.name,100),studentPhone:digits(input.studentPhone),parentPhone:digits(input.parentPhone),grade:text(canonicalAcademicLabel(input.grade),80),group:text(input.group,100),groupId:text(input.groupId||input.scheduleId,120),scheduleId:text(input.scheduleId||input.groupId,120),scheduleDays:text(input.scheduleDays,100),scheduleStartTime:text(input.scheduleStartTime,20),scheduleEndTime:text(input.scheduleEndTime,20),notes:text(input.notes,1200),academicYear:text(input.academicYear,20),term:text(input.term,40),month:text(input.month,40),contentAccessMode:['full','from_joining','custom'].includes(input.contentAccessMode)?input.contentAccessMode:'from_joining',active:input.active!==false,updatedAt:FieldValue.serverTimestamp()
  };
  Object.keys(patch).forEach(key=>{if(patch[key]===''&& !['studentPhone','notes'].includes(key))delete patch[key];});
  await db.runTransaction(async tx=>{
    const snap=await tx.get(studentRef);if(!snap.exists)throw new HttpsError('not-found','الطالب غير موجود.');
    const parentCode=studentCode,portalPatch={...patch,studentCode,code:studentCode,parentCode};
    tx.set(studentRef,{...patch,studentCode,code:studentCode,parentCode},{merge:true});
    tx.set(db.collection('student_portal').doc(cleanDocId(studentCode)),portalPatch,{merge:true});
    tx.set(db.collection('parent_portal').doc(cleanDocId(parentCode)),portalPatch,{merge:true});
  });
  await serverActivity(staff,'تحديث بيانات طالب بأمان',{studentCode});
  return {ok:true,studentCode,...patch,updatedAt:new Date().toISOString()};
});

exports.deleteStudentSafely = onCall({ region: 'europe-west1', timeoutSeconds: 120, memory: '512MiB' }, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const studentCode = normalizeCode(request.data && request.data.studentCode);
  if (!validLegacyOrStrongCode(studentCode)) throw new HttpsError('invalid-argument', 'كود الطالب غير صالح.');
  const studentRef = db.collection('students').doc(cleanDocId(studentCode));
  const studentSnap = await studentRef.get();
  if (!studentSnap.exists) throw new HttpsError('not-found', 'الطالب غير موجود.');
  const student = studentSnap.data();
  const relatedCollections = ['attendance','grades','recitations','homework_submissions','exam_attempts','exam_absences','monthly_payments','payment_transactions','student_notes','parent_report_deliveries'];
  const relatedEntries = {};
  const relatedDocs = [];
  for (const collection of relatedCollections) {
    const docs = await queryStudentDocuments(collection, studentCode);
    relatedEntries[collection] = docs.map(doc => ({ id: doc.id, data: doc.data() }));
    relatedDocs.push(...docs.map(doc => doc.ref));
  }
  const attemptsParent = db.collection('student_attempts').doc(cleanDocId(studentCode));
  const attemptsChildren = await attemptsParent.collection('attempts').get().catch(() => null);
  const deletionSnapshot = {
    schemaVersion: 60,
    deletedAt: new Date().toISOString(),
    deletedBy: { uid: staff.uid, email: staff.email || '', role: staff.role || '' },
    student: { id: studentSnap.id, data: student },
    related: relatedEntries,
    studentAttempts: attemptsChildren ? attemptsChildren.docs.map(doc => ({ id: doc.id, data: doc.data() })) : []
  };
  const archiveName = `deleted-students/${cleanDocId(studentCode)}/${new Date().toISOString().replace(/[:.]/g, '-')}.json.gz`;
  await admin.storage().bucket().file(archiveName).save(zlib.gzipSync(Buffer.from(JSON.stringify(deletionSnapshot), 'utf8')), { resumable: false, contentType: 'application/gzip' });
  const refs = [studentRef, db.collection('student_portal').doc(cleanDocId(studentCode)), db.collection('payments').doc(cleanDocId(studentCode)), attemptsParent, ...relatedDocs];
  const deletedNameKey = studentNameKey(student.studentName || student.name);
  if (deletedNameKey) refs.push(studentNameRegistryRef(deletedNameKey));
  refs.push(db.collection('parent_portal').doc(cleanDocId(studentCode)));
  if (student.parentCode && normalizeCode(student.parentCode) !== studentCode) refs.push(db.collection('parent_portal').doc(cleanDocId(student.parentCode)));
  if (attemptsChildren) refs.push(...attemptsChildren.docs.map(doc => doc.ref));
  await commitDeleteRefs(refs);
  await db.collection('activityLog').add({ action: 'تم حذف طالب مع نسخة استرجاع', meta: { studentCode, archiveName }, actorUid: staff.uid, actorEmail: staff.email || '', actorRole: staff.role || '', createdAt: FieldValue.serverTimestamp() });
  await markLeaderboardDirty('student-deleted');
  return { ok: true, archiveName };
});

const CODE_LANGUAGES = Object.freeze([
  { key: 'python', name: 'Python 3', judge0Id: 71, template: "print('Hello, Techno Minds!')" },
  { key: 'javascript', name: 'JavaScript (Node.js)', judge0Id: 63, template: "console.log('Hello, Techno Minds!');" },
  { key: 'typescript', name: 'TypeScript', judge0Id: 74, template: "const message: string = 'Hello, Techno Minds!';\nconsole.log(message);" },
  { key: 'c', name: 'C', judge0Id: 50, template: '#include <stdio.h>\nint main(void) {\n  printf("Hello, Techno Minds!\\n");\n  return 0;\n}' },
  { key: 'cpp', name: 'C++', judge0Id: 54, template: '#include <iostream>\nint main() {\n  std::cout << "Hello, Techno Minds!\\n";\n  return 0;\n}' },
  { key: 'java', name: 'Java', judge0Id: 62, template: 'class Main {\n  public static void main(String[] args) {\n    System.out.println("Hello, Techno Minds!");\n  }\n}' },
  { key: 'csharp', name: 'C#', judge0Id: 51, template: 'using System;\nclass Program {\n  static void Main() {\n    Console.WriteLine("Hello, Techno Minds!");\n  }\n}' },
  { key: 'go', name: 'Go', judge0Id: 60, template: 'package main\nimport "fmt"\nfunc main() { fmt.Println("Hello, Techno Minds!") }' },
  { key: 'php', name: 'PHP', judge0Id: 68, template: '<?php\necho "Hello, Techno Minds!\\n";' },
  { key: 'ruby', name: 'Ruby', judge0Id: 72, template: "puts 'Hello, Techno Minds!'" },
  { key: 'rust', name: 'Rust', judge0Id: 73, template: 'fn main() {\n  println!("Hello, Techno Minds!");\n}' },
  { key: 'kotlin', name: 'Kotlin', judge0Id: 78, template: 'fun main() {\n  println("Hello, Techno Minds!")\n}' }
]);

const { codeRunnerConfig, validateEndpointAddresses, limitedOutput, boundedJson, statusId, submissionToken: validateSubmissionToken, numericResult, assertProviderCapabilities } = require('./lib/code-runner-policy');
let activeCodeRuns = 0;
let codeProviderCheck = null;
async function ensureCodeProvider(config, headers, signal) {
  const key = hash(`${config.baseUrl}:${config.apiKeyHeader}:${config.apiKey}:${config.rapidHost}:${config.cpuSeconds}:${config.wallSeconds}:${config.memoryKb}:${config.maxProcesses}`);
  if (codeProviderCheck?.key === key && codeProviderCheck.expiresAt > Date.now()) return codeProviderCheck.promise;
  const promise = (async () => {
    const response = await fetch(`${config.baseUrl}/config_info`, { method: 'GET', headers, signal, redirect: 'error' });
    if (!response.ok) throw new Error('judge0-provider-configuration');
    assertProviderCapabilities(await boundedJson(response, 16384), config);
  })();
  codeProviderCheck = { key, promise, expiresAt: Date.now() + 5 * 60 * 1000 };
  try { await promise; } catch (error) { if (codeProviderCheck?.promise === promise) codeProviderCheck = null; throw error; }
}

exports.getCodeLanguages = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds: 15 }, async () => ({
  languages: CODE_LANGUAGES.map(({ key, name, template }) => ({ key, name, template }))
}));

// A public, non-sensitive post-deploy check used by DEPLOY-WINDOWS.cmd. It
// performs real Admin SDK reads so a green response proves that Functions and
// Firestore are connected. Only capability flags are returned; no records or
// configuration values are exposed.
async function platformHealthPayload() {
  await Promise.all([
    db.collection('settings').doc('platform').get(),
    db.collection('groups').limit(1).get()
  ]);
  let runner;
  let codeRunnerConfigured = false;
  try {
    runner = codeRunnerConfig();
    codeRunnerConfigured = CODE_LANGUAGES.length > 0;
  } catch (_) { /* Invalid custom endpoint: report the service as unavailable. */ }
  const customCodeRunner = Boolean(process.env.JUDGE0_BASE_URL || runner?.apiKey);
  return {
    status: 'ok',
    version: PLATFORM_VERSION,
    firestore: true,
    services: {
      booking: true,
      studentPortal: true,
      administration: true,
      codeRunner: codeRunnerConfigured,
      studentResources: true
    },
    configuration: {
      codeRunner: codeRunnerConfigured ? (customCodeRunner ? 'custom-provider-configured' : 'default-provider-configured') : 'invalid-provider-configuration',
      codeRunnerVerification: 'configuration-only',
      journeyVerification:'not-run',
      ipPolicy:process.env.TM_TRUSTED_PROXY_HOPS?'configured-trusted-hops':'socket-peer-conservative'
    }
  };
}

let platformHealthCache=null;
let platformHealthCacheExpiresAt=0;
async function cachedPlatformHealthPayload(){
  const now=Date.now();
  if(platformHealthCache&&now<platformHealthCacheExpiresAt)return platformHealthCache;
  platformHealthCache=await platformHealthPayload();
  platformHealthCacheExpiresAt=now+5*60*1000;
  return platformHealthCache;
}

exports.getPlatformHealth = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds: 15 }, cachedPlatformHealthPayload);

// Browser/Vercel health endpoint. Callable functions require a Firebase POST
// envelope, so a dedicated HTTP function is used for ordinary GET monitoring.
exports.getPlatformHealthHttp = onRequest({ region:'europe-west1', timeoutSeconds:15, memory:'256MiB', invoker:'public' }, async (request,response) => {
  response.set('Cache-Control','public, max-age=300, s-maxage=300');
  response.set('Content-Type','application/json; charset=utf-8');
  if(!['GET','HEAD'].includes(request.method))return response.status(405).json({status:'error',message:'Method Not Allowed'});
  try{return response.status(200).json(await cachedPlatformHealthPayload());}
  catch(error){console.error('platform-health-http',error);return response.status(503).json({status:'error',firestore:false});}
});

// Serialize quota checks for one IP inside this instance. The Firestore transaction
// remains the cross-instance authority; no quota, window or provider limit changes.
const codeQuotaQueues = new Map();
async function withCodeQuota(visitorIdentity, request, ipRuns) {
  const key = requestIp(request), previous = codeQuotaQueues.get(key) || Promise.resolve();
  const operation = previous.catch(() => {}).then(() => rateLimitPublic('code-run-public', visitorIdentity, request, 6, ipRuns, 60 * 1000));
  codeQuotaQueues.set(key, operation);
  try { await operation; }
  catch (error) {
    if (error?.code === 10 || error?.code === 'ABORTED') throw new HttpsError('unavailable', 'خدمة التشغيل مشغولة مؤقتًا. أعد المحاولة بعد لحظات.');
    throw error;
  } finally { if (codeQuotaQueues.get(key) === operation) codeQuotaQueues.delete(key); }
}

exports.submitCodeExecution = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds: 30, memory: '256MiB' }, async request => {
  let config;
  try { config = codeRunnerConfig(); } catch (_) { throw new HttpsError('unavailable', 'خدمة تشغيل الأكواد غير متاحة حاليًا.'); }
  const language = typeof request.data?.language === 'string' && CODE_LANGUAGES.find(item => item.key === request.data.language);
  if (!language) throw new HttpsError('invalid-argument', 'لغة البرمجة غير مدعومة.');
  const sourceCode = String(request.data?.sourceCode || '');
  const stdin = String(request.data?.stdin || '');
  if (!sourceCode.trim()) throw new HttpsError('invalid-argument', 'اكتب الكود قبل التشغيل.');
  if (Buffer.byteLength(sourceCode, 'utf8') > config.codeMax) throw new HttpsError('invalid-argument', 'حجم الكود أكبر من الحد المسموح.');
  if (Buffer.byteLength(stdin, 'utf8') > config.stdinMax) throw new HttpsError('invalid-argument', 'بيانات الإدخال أكبر من الحد المسموح.');
  // The practical lab is public. Abuse is limited per visitor IP while code is
  // still executed in Judge0 without network access and with strict resources.
  const visitorIdentity = `${requestIp(request)}:${text(request.data?.visitorId, 80) || 'anonymous'}`;
  await withCodeQuota(visitorIdentity, request, config.ipRuns);
  if (activeCodeRuns >= 4) throw new HttpsError('resource-exhausted', 'خدمة التشغيل مشغولة. حاول مرة أخرى بعد لحظات.');
  activeCodeRuns += 1;

  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (config.apiKey) headers[config.apiKeyHeader] = config.apiKey;
  if (config.rapidHost) headers['X-RapidAPI-Host'] = config.rapidHost;
  const judge0Base = config.baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  const submissionBody = {
    language_id: language.judge0Id,
    source_code: sourceCode,
    stdin,
    cpu_time_limit: config.cpuSeconds,
    wall_time_limit: config.wallSeconds,
    memory_limit: config.memoryKb,
    enable_network: false,
    max_file_size: 1024,
    max_processes_and_or_threads: config.maxProcesses,
    enable_per_process_and_thread_time_limit: false,
    enable_per_process_and_thread_memory_limit: false
  };
  let response;
  let data;
  try {
    await Promise.race([
      validateEndpointAddresses(config),
      new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(Object.assign(new Error('timeout'), { name: 'AbortError' })), { once: true }))
    ]);
    await ensureCodeProvider(config, headers, controller.signal);
    // Judge0 documents that wait=true is not enabled on every host and does
    // not scale well. Submit asynchronously, then poll the returned token so
    // the lab works with both managed and self-hosted Judge0 deployments.
    response = await fetch(`${judge0Base}/submissions?base64_encoded=false&wait=false`, {
      method: 'POST', headers, signal: controller.signal, redirect: 'error',
      body: JSON.stringify(submissionBody)
    });
    if (!response.ok) throw new Error(`judge0-submit-${response.status}`);
    data = await boundedJson(response, config.outputMax * 4 + 8192);
    const submissionToken = data.token === undefined ? null : validateSubmissionToken(data.token);
    if (data.status) statusId(data);
    if (submissionToken && (!data.status || statusId(data) <= 2)) {
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 450));
        const resultUrl = `${judge0Base}/submissions/${encodeURIComponent(submissionToken)}?base64_encoded=false`;
        let poll = await fetch(`${resultUrl}&fields=stdout,time,memory,stderr,compile_output,message,status,exit_code`, {
          method: 'GET', headers, signal: controller.signal, redirect: 'error'
        });
        // Some Judge0 gateways intermittently return 400 while a new token is
        // propagating, or reject the optional fields list. Retry the plain
        // result route before treating the public lab as unavailable.
        if (poll.status === 400) poll = await fetch(resultUrl, { method: 'GET', headers, signal: controller.signal, redirect: 'error' });
        if (!poll.ok) {
          if ([400, 404, 408, 409, 425, 429, 500, 502, 503, 504].includes(poll.status) && attempt < 8) continue;
          throw new Error(`judge0-poll-${poll.status}`);
        }
        data = await boundedJson(poll, config.outputMax * 4 + 8192);
        if (statusId(data) > 2) break;
      }
    }
    if (!data.status || statusId(data) <= 2) throw new Error('judge0-timeout');
  } catch (error) {
    let message = String(error?.message || 'judge0-provider-failure');
    // One compatibility retry is retained only for an unavailable token route.
    // Never duplicate a submission because of provider throttling/server errors.
    if (error?.name !== 'AbortError' && /judge0-poll-(?:400|404)$/.test(message)) {
      try {
        const fallback = await fetch(`${judge0Base}/submissions?base64_encoded=false&wait=true`, {
          method: 'POST', headers, signal: controller.signal, redirect: 'error', body: JSON.stringify(submissionBody)
        });
        if (!fallback.ok) throw new Error(`judge0-sync-${fallback.status}`);
        data = await boundedJson(fallback, config.outputMax * 4 + 8192);
        if (!data.status || statusId(data) <= 2) throw new Error('judge0-sync-timeout');
        message = '';
      } catch (fallbackError) {
        error = fallbackError;
        message = String(fallbackError?.message || '');
      }
    }
    if (message) {
      throw new HttpsError('unavailable', error?.name === 'AbortError' || /timeout/.test(message) ? 'انتهت مهلة تشغيل الكود.' : `خدمة تشغيل الأكواد غير متاحة حاليًا${/^judge0-(?:submit|poll|sync)-\d{3}$/.test(message) ? ` (${message.replace('judge0-', '')})` : ''}.`);
    }
  } finally { clearTimeout(timeout); activeCodeRuns -= 1; }
  const runId = crypto.randomUUID();
  const resultToken = crypto.randomBytes(32).toString('base64url');
  const publicText = value => typeof value === 'string' ? (config.apiKey ? value.replaceAll(config.apiKey, '[REDACTED]') : value) : '';
  const result = {
    runId,
    resultToken,
    status: text(publicText(data.status?.description) || 'Unknown', 80),
    /* status validated before remote values reach the result */
    stdout: limitedOutput(publicText(data.stdout), config.outputMax),
    stderr: limitedOutput(publicText(data.stderr), config.outputMax),
    compileOutput: limitedOutput(publicText(data.compile_output), config.outputMax),
    message: limitedOutput(publicText(data.message), config.outputMax),
    time: numericResult(data.time, 0, 3600) === null ? '' : String(numericResult(data.time, 0, 3600)),
    memory: numericResult(data.memory, 0, config.memoryKb) ?? 0,
    exitCode: numericResult(data.exit_code, 0, 255, true)
  };
  const { resultToken: _privateCapability, ...storedResult } = result;
  await db.collection('code_execution_runs').doc(runId).set({
    ...storedResult,
    resultTokenHash: hash(resultToken),
    visitorHash: hash(visitorIdentity),
    ipHash: hash(requestIp(request)),
    language: language.key,
    sourceHash: hash(sourceCode),
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + 15 * 60 * 1000)
  });
  return result;
});

exports.getCodeExecutionResult = onCall({ ...CALLABLE_OPTIONS, timeoutSeconds: 15 }, async request => {
  const runId = text(request.data?.runId, 80);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(runId)) throw new HttpsError('invalid-argument', 'رقم عملية التشغيل غير صالح.');
  const snap = await db.collection('code_execution_runs').doc(runId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'نتيجة التشغيل انتهت أو غير موجودة.');
  const data = snap.data();
  const resultToken = typeof request.data?.resultToken === 'string' ? request.data.resultToken : '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(resultToken) || !/^[a-f0-9]{64}$/.test(data.resultTokenHash || '') || !crypto.timingSafeEqual(Buffer.from(hash(resultToken)), Buffer.from(data.resultTokenHash))) throw new HttpsError('permission-denied', 'هذه النتيجة تخص جلسة أخرى.');
  if (!data.expiresAt?.toMillis || data.expiresAt.toMillis() <= Date.now()) throw new HttpsError('not-found', 'نتيجة التشغيل انتهت أو غير موجودة.');
  return {
    runId,
    status: data.status || '', stdout: data.stdout || '', stderr: data.stderr || '',
    compileOutput: data.compileOutput || '', message: data.message || '',
    time: data.time || '', memory: Number(data.memory || 0), exitCode: data.exitCode ?? null
  };
});

// -------------------------------------------------// Curriculum V61: server-owned content, progress and idempotent migration.
// ---------------------------------------------------------------------------
const CURRICULUM_COLLECTIONS = new Set([
  'curriculum', 'units', 'lectures', 'lecture_materials', 'assignments_v2',
  'assignment_questions', 'question_banks', 'bank_questions', 'monthly_exams',
  'exam_questions_v2', 'teacher_files'
]);
const questionBankBrowse=require('./lib/question-bank-browse');
const lessonSummary=require('./lib/lesson-summary-image');

async function cleanLessonSummaryJob(jobRef,job){
  if(!lessonSummary.ownPath(job.path,job.collection,job.id))return;
  const lesson=await db.collection(job.collection).doc(job.id).get();
  if(lesson.exists&&lesson.data().summaryImagePath===job.path){await jobRef.delete();return;}
  await admin.storage().bucket().file(job.path).delete({ignoreNotFound:true});
  await jobRef.delete();
}

exports.setLessonSummaryImage = onCall(CALLABLE_OPTIONS,async request=>{
  const staff=await requireStaff(request,['admin','teacher']);
  const collection=text(request.data?.collection,80),id=curriculumId(request.data?.id);
  if(!['lectures','materials'].includes(collection))throw new HttpsError('invalid-argument','نوع المحتوى غير صالح.');
  const ref=db.collection(collection).doc(id),initial=await ref.get();
  if(!initial.exists||!lessonSummary.isSummaryTarget(collection,initial.data()))throw new HttpsError('not-found','المحتوى غير موجود.');
  const expected=text(request.data?.expectedPath,500),previous=text(initial.data().summaryImagePath,500);
  if(previous!==expected)throw new HttpsError('aborted','الصورة اتغيرت. افتح الدرس من جديد.');
  const remove=request.data?.remove===true;
  let next='',jobRef=null;
  if(!remove){
    let image;
    try{image=await lessonSummary.decodeImage(request.data?.base64,request.data?.contentType);}
    catch(error){throw new HttpsError('invalid-argument',error.message);}
    next='lesson-summaries/'+collection+'/'+id+'/'+crypto.randomUUID()+'.'+image.extension;
    jobRef=db.collection('_lesson_summary_cleanup').doc(hash(next));
    await jobRef.create({collection,id,path:next,eligibleAt:Timestamp.fromMillis(Date.now()+86400000)});
    try{
      await admin.storage().bucket().file(next).save(image.bytes,{resumable:false,preconditionOpts:{ifGenerationMatch:0},metadata:{contentType:request.data.contentType,cacheControl:'private, no-store'}});
    }catch(error){await cleanLessonSummaryJob(jobRef,{collection,id,path:next}).catch(()=>{});throw new HttpsError('internal','تعذر رفع الصورة. الصورة السابقة محفوظة.');}
  }
  let oldJob=null;
  try{
    await db.runTransaction(async tx=>{
      const snap=await tx.get(ref);
      if(!snap.exists||!lessonSummary.isSummaryTarget(collection,snap.data()))throw new HttpsError('not-found','المحتوى غير موجود.');
      if(text(snap.data().summaryImagePath,500)!==expected)throw new HttpsError('aborted','الصورة اتغيرت. افتح الدرس من جديد.');
      if(lessonSummary.ownPath(previous,collection,id)){
        oldJob=db.collection('_lesson_summary_cleanup').doc(hash(previous));
        tx.set(oldJob,{collection,id,path:previous,eligibleAt:Timestamp.now()});
      }
      tx.update(ref,{summaryImagePath:next,summaryImageUpdatedAt:FieldValue.serverTimestamp(),summaryImageUpdatedBy:staff.uid});
      if(jobRef)tx.delete(jobRef);
    });
  }catch(error){if(jobRef)await cleanLessonSummaryJob(jobRef,{collection,id,path:next}).catch(()=>{});throw error;}
  if(oldJob)await cleanLessonSummaryJob(oldJob,{collection,id,path:previous}).catch(error=>console.warn('lesson-summary-cleanup',error.message));
  return {ok:true,hasSummaryImage:!!next,summaryImagePath:next};
});

exports.getLessonSummaryImage = onCall(CALLABLE_OPTIONS,async request=>{
  const staffPreview=request.data?.staffPreview===true;
  if(staffPreview)await requireStaff(request,['admin','teacher']);
  const code=normalizeCode(request.data?.studentCode);
  if(!staffPreview)await requirePortalSession(request,code,['student']);
  const collection=text(request.data?.collection,80),id=curriculumId(request.data?.id);
  if(!['lectures','materials'].includes(collection))throw new HttpsError('invalid-argument','نوع المحتوى غير صالح.');
  let student=null;
  if(!staffPreview){
    await rateLimitPublic('lesson-summary',code+':'+id,request,20,60,60000);
    student=(await getStudentPortalByCode(code)).data;requireApprovedStudent(student);
  }
  const snap=await db.collection(collection).doc(id).get(),lesson=snap.data();
  if(!snap.exists||!lessonSummary.isSummaryTarget(collection,lesson))throw new HttpsError('not-found','المحتوى غير موجود.');
  const visible=staffPreview||(collection==='materials'?reusableLearningContentIsVisible(lesson):contentIsOpen(lesson));
  if(!staffPreview&&(!visible||!learningTargetMatchesStudent(lesson,student)||
    !learningContentAccessAllowed(lesson,student,collection)))throw new HttpsError('permission-denied','الصورة غير متاحة لهذا الطالب.');
  const path=text(lesson.summaryImagePath,500);
  if(staffPreview&&!path)return {url:'',summaryImagePath:''};
  if(!lessonSummary.ownPath(path,collection,id))throw new HttpsError('not-found','لا توجد صورة ملخص.');
  const file=admin.storage().bucket().file(path);
  let url;
  try{url=await lessonSummary.readPrivateImage(file);}
  catch(error){
    if(Number(error.code)===404){
      if(staffPreview)return {url:'',summaryImagePath:path,missing:true};
      throw new HttpsError('not-found','ملف صورة الملخص غير موجود.');
    }
    console.warn('lesson-summary-read-failed',{code:String(error.code||'read-failed')});
    throw new HttpsError('internal','تعذر تحميل صورة الملخص. حاول تاني.');
  }
  return {url,...(staffPreview?{summaryImagePath:path}:{})};
});
const TEACHER_ONLY_COLLECTIONS = new Set(['teacher_files']);
const CONTENT_STATUSES = new Set(['draft', 'published', 'hidden']);

function curriculumId(value) {
  const id = cleanDocId(text(value, 120));
  if (!/^[A-Za-z0-9_-]{3,120}$/.test(id)) throw new HttpsError('invalid-argument', 'معرّف المحتوى غير صالح.');
  return id;
}

function curriculumTimestamp(value) {
  if (!value) return null;
  if (value instanceof Timestamp) return value;
  const millis = scheduledTimeMillis(value);
  if (!millis) throw new HttpsError('invalid-argument', 'صيغة التاريخ غير صحيحة.');
  return Timestamp.fromMillis(millis);
}

function normalizedCurriculumPayload(raw, staff, id) {
  const data = raw || {};
  const status = CONTENT_STATUSES.has(data.status) ? data.status : (data.published === true ? 'published' : 'draft');
  const payload = {
    id,
    grade: text(canonicalAcademicLabel(data.grade), 80), academicYear: text(data.academicYear, 30), term: text(data.term, 40),
    group: text(data.group, 100), groupId: text(data.scheduleId || data.groupId, 120), scheduleId: text(data.scheduleId || data.groupId, 120),
    unitId: text(data.unitId, 120), lectureId: text(data.lectureId, 120),
    lectureSource: data.lectureId ? (data.lectureSource === 'materials' ? 'materials' : 'lectures') : '',
    lectureTitle: text(data.lectureTitle, 220),
    lectureNumber: Math.max(0, Math.min(36, Number(data.lectureNumber || data.order || 0))),
    order: Math.max(0, Math.min(10000, Number(data.order || data.lectureNumber || 0))),
    title: text(data.title, 220), description: text(data.description, 4000),
    content: text(data.content || data.questionsText, 50000),
    learningObjectives: Array.isArray(data.learningObjectives)
      ? data.learningObjectives.slice(0, 30).map(item => text(item, 300)).filter(Boolean)
      : text(data.learningObjectives, 4000).split('\n').map(item => item.trim()).filter(Boolean).slice(0, 30),
    status, active: data.active !== false, published: status === 'published',
    openAt: curriculumTimestamp(data.openAt), closeAt: curriculumTimestamp(data.closeAt),
    allowDownload: data.allowDownload === true,
    filePath: text(data.filePath, 500), coverPath: text(data.coverPath, 500),
    contentType: text(data.contentType, 100), fileName: text(data.fileName, 220),
    questionType: text(data.questionType || data.type, 60), difficulty: text(data.difficulty, 30),
    choices: Array.isArray(data.choices) ? data.choices.slice(0, 12).map(item => text(item, 700)) : [],
    correctAnswer: text(data.correctAnswer, 5000), answerExplanation: text(data.answerExplanation, 8000),
    instructions: text(data.instructions, 4000), durationMinutes: Math.max(0, Math.min(600, Number(data.durationMinutes || 0))),
    maxAttempts: Math.max(1, Math.min(20, Number(data.maxAttempts || 1))),
    shuffleQuestions: data.shuffleQuestions === true, shuffleChoices: data.shuffleChoices === true,
    resultVisibility: ['hidden','after_approval','immediate'].includes(data.resultVisibility) ? data.resultVisibility : 'after_approval',
    keywords: Array.isArray(data.keywords) ? data.keywords.slice(0, 30).map(item => text(item, 80)) : [],
    points: Math.max(0, Math.min(10000, Number(data.points || 0))),
    solutionPolicy: ['never','after_submission','after_deadline','scheduled'].includes(data.solutionPolicy) ? data.solutionPolicy : 'never',
    solutionAt: curriculumTimestamp(data.solutionAt),
    updatedAt: FieldValue.serverTimestamp(), updatedBy: staff.uid
  };
  if (!payload.grade && !['curriculum'].includes(data.kind)) throw new HttpsError('invalid-argument', 'اختر الصف الدراسي.');
  if (!payload.title) throw new HttpsError('invalid-argument', 'اكتب عنوان المحتوى.');
  payload.audienceKeys = academicAudienceKeysForItem(payload);
  return payload;
}

async function serverActivity(staff, action, meta = {}) {
  await db.collection('activityLog').add({
    action: text(action, 300), meta: JSON.parse(JSON.stringify(meta || {})),
    actorUid: staff.uid, actorEmail: staff.email || '', actorRole: staff.role || '',
    createdAt: FieldValue.serverTimestamp()
  });
}

exports.logStaffActivity = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  await rateLimit('staff-activity', staff.uid, 120, 60 * 1000);
  await serverActivity(staff, request.data?.action, request.data?.meta);
  return { ok: true };
});

exports.upsertCurriculumEntity = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const collection = text(request.data?.collection, 80);
  if (!CURRICULUM_COLLECTIONS.has(collection)) throw new HttpsError('invalid-argument', 'قسم المحتوى غير صالح.');
  const id = curriculumId(request.data?.id || crypto.randomUUID());
  const ref = db.collection(collection).doc(id);
  const existing = await ref.get();
  let raw = request.data?.data || {};
  if (collection === 'question_banks') {
    if (existing.exists && existing.data().archived === true) throw new HttpsError('failed-precondition', 'لا يمكن تعديل أو نشر بنك مؤرشف.');
    raw = { ...(existing.exists ? existing.data() : {}), ...raw };
    if (raw.lectureId) {
      const source = raw.lectureSource === 'materials' ? 'materials' : 'lectures';
      const lessonSnap = await db.collection(source).doc(curriculumId(raw.lectureId)).get();
      const lesson = lessonSnap.exists ? lessonSnap.data() : null;
      if (!lesson || lesson.archived === true) throw new HttpsError('not-found', 'الدرس غير موجود أو مؤرشف.');
      if (source === 'materials' && !['theory','class-link','theory-lecture'].some(kind => [lesson.lectureCategory,lesson.materialType,lesson.resourceType].includes(kind))) throw new HttpsError('invalid-argument', 'اختر محاضرة نظري.');
      // The parent lesson owns the audience; a bank cannot widen its visibility.
      raw = { ...raw, lectureSource: source, lectureTitle: lesson.title || '',
        grade: lesson.grade, academicYear: lesson.academicYear || '', term: lesson.term || '',
        group: lesson.group || '', unitId: lesson.unitId || raw.unitId || '',
        groupId: lesson.scheduleId || lesson.groupId || '', scheduleId: lesson.scheduleId || lesson.groupId || '' };
    } else { raw.lectureSource = ''; raw.lectureTitle = ''; }
    if (!String(raw.content || '').trim() && !raw.filePath) throw new HttpsError('invalid-argument', 'اكتب أسئلة أو ارفع ملف PDF.');
    if (raw.filePath && raw.filePath !== existing.data()?.filePath) {
      if (!/^curriculum\/[^/]+\/question_banks\/[^/]+\.pdf$/i.test(raw.filePath)) throw new HttpsError('invalid-argument', 'مسار ملف بنك الأسئلة غير صالح.');
      const pdfFile = admin.storage().bucket().file(raw.filePath);
      const [metadata] = await pdfFile.getMetadata();
      if (metadata.contentType !== 'application/pdf' || Number(metadata.size) <= 0 || Number(metadata.size) > 15 * 1024 * 1024) throw new HttpsError('invalid-argument', 'اختر PDF صحيحًا حتى 15MB.');
      const [signature] = await pdfFile.download({ start: 0, end: 4, validation: false });
      const [tail] = await pdfFile.download({ start: Math.max(0, Number(metadata.size) - 1024), validation: false });
      if (signature.toString('ascii') !== '%PDF-' || !/%%EOF[\x00\t\n\f\r ]*$/.test(tail.toString('latin1'))) throw new HttpsError('invalid-argument', 'محتوى الملف ليس PDF صحيحًا.');
      raw.contentType = 'application/pdf';
    }
  }
  if(collection==='lectures'&&existing.exists){const prior=existing.data();raw={...raw,filePath:raw.filePath??prior.filePath??'',fileName:raw.fileName??prior.fileName??'',contentType:raw.contentType??prior.contentType??''};}
  const payload = normalizedCurriculumPayload(raw, staff, id);
  if(collection==='lectures'){
    const previous=existing.exists?existing.data():{},category=raw.lectureCategory??previous.lectureCategory??'theory',rawLink=String(raw.linkUrl??previous.linkUrl??'').trim(),link=curriculumDriveUrl(rawLink);
    if(!['theory','practical'].includes(category))throw new HttpsError('invalid-argument','اختر محاضرة عملي أو نظري.');
    if(rawLink&&!link)throw new HttpsError('invalid-argument','اكتب رابط Google Drive صحيحًا باستخدام HTTPS.');
    payload.lectureCategory=category;payload.linkUrl=link;
  }
  const writeData = {
    ...payload,
    createdAt: existing.exists ? (existing.data().createdAt || FieldValue.serverTimestamp()) : FieldValue.serverTimestamp(),
    createdBy: existing.exists ? (existing.data().createdBy || staff.uid) : staff.uid
  };
  if (collection === 'question_banks') {
    await db.runTransaction(async transaction => {
      const current = await transaction.get(ref);
      if (current.exists && current.data().archived === true) throw new HttpsError('failed-precondition', 'لا يمكن تعديل أو نشر بنك مؤرشف.');
      transaction.set(ref, writeData, { merge: true });
    });
  } else {
    await ref.set(writeData, { merge: true });
  }
  await serverActivity(staff, existing.exists ? 'تعديل محتوى تعليمي' : 'إنشاء محتوى تعليمي', { collection, id, title: payload.title });
  return { ok: true, id, collection };
});

exports.listCurriculumAdmin = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request);
  const collection = text(request.data?.collection, 80);
  if (!CURRICULUM_COLLECTIONS.has(collection)) throw new HttpsError('invalid-argument', 'قسم المحتوى غير صالح.');
  if (TEACHER_ONLY_COLLECTIONS.has(collection) && staff.role !== 'admin') throw new HttpsError('permission-denied', 'ملفات الإدارة خاصة بحساب الإدارة فقط.');
  const pageSize = Math.max(10, Math.min(50, Number(request.data?.pageSize || 20)));
  const requestedGrade = text(request.data?.grade, 80);
  const direction = request.data?.direction === 'desc' ? 'desc' : 'asc';
  let query = db.collection(collection).orderBy('order', direction).orderBy(FieldPath.documentId(), direction);
  if (requestedGrade && requestedGrade !== 'all') query = query.where('grade', 'in', academicGradeQueryValues(requestedGrade));
  if (request.data?.term) query = query.where('term', '==', text(request.data.term, 40));
  if (request.data?.unitId) query = query.where('unitId', '==', text(request.data.unitId, 120));
  if (request.data?.lectureId) query = query.where('lectureId', '==', curriculumId(request.data.lectureId));
  const cursor = request.data?.cursor;
  if (cursor && typeof cursor === 'object') {
    if (!Number.isFinite(cursor.order) || typeof cursor.id !== 'string' || !cursor.id || cursor.id.includes('/')) throw new HttpsError('invalid-argument', 'مؤشر الصفحة غير صالح.');
    query = query.startAfter(cursor.order, cursor.id);
  } else if (cursor !== null && cursor !== undefined && cursor !== '' && Number.isFinite(Number(cursor))) {
    query = query.startAfter(Number(cursor)); // Compatibility with older clients.
  }
  const snap = await query.limit(pageSize + 1).get(), docs = snap.docs.slice(0, pageSize), last = docs.at(-1);
  const rows = docs.map(doc => ({ ...doc.data(), id: doc.id, grade: canonicalAcademicLabel(doc.data().grade) }));
  const filters = collection === 'question_banks' ? request.data?.bankFilters : null;
  return { rows: filters ? rows.filter(row => questionBankBrowse.matches(row, filters)) : rows,
    scannedCount: rows.length, hasMore: snap.size > pageSize,
    nextCursor: snap.size > pageSize && last ? { order: Number(last.data().order || 0), id: last.id } : null };
});

exports.deleteCurriculumEntity = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const collection = text(request.data?.collection, 80);
  if (!CURRICULUM_COLLECTIONS.has(collection)) throw new HttpsError('invalid-argument', 'قسم المحتوى غير صالح.');
  const id = curriculumId(request.data?.id);
  const ref = db.collection(collection).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return { ok: true, alreadyDeleted: true };
  await ref.set({ archived:true,active:false,published:false,status:'hidden',archivedAt:FieldValue.serverTimestamp(),archivedBy:staff.email||staff.uid,updatedAt:FieldValue.serverTimestamp() },{merge:true});
  await serverActivity(staff, 'أرشفة محتوى تعليمي', { collection, id, title: text(snap.data().title, 220) });
  return { ok: true, archived:true };
});

exports.createMonthlyExamPlan = onCall(CALLABLE_OPTIONS, async request => {
  const staff = await requireStaff(request, ['admin', 'teacher']);
  const grade = text(canonicalAcademicLabel(request.data?.grade), 80), academicYear = text(request.data?.academicYear, 30);
  if (!isSupportedAcademicGrade(grade)) throw new HttpsError('invalid-argument', 'اختر الصف الدراسي من القائمة المتاحة.');
  const batch = db.batch(); let created = 0, skipped = 0;
  for (let month = 1; month <= 12; month += 1) {
    const start = (month - 1) * 3 + 1, end = month * 3;
    const id = `monthly-${hash(`${grade}|${academicYear}|${month}`).slice(0, 24)}`;
    const ref = db.collection('monthly_exams').doc(id), snap = await ref.get();
    if (snap.exists) { skipped += 1; continue; }
    created += 1;
    batch.create(ref, {
      id, title: `الامتحان الشهري ${month}`, month, grade, academicYear,
      term: month <= 6 ? 'الترم الأول' : 'الترم الثاني', lectureFrom: start, lectureTo: end,
      coveredLectures: Array.from({ length: 3 }, (_, index) => start + index),
      lectureId: `lecture-${start}`, unitId: '', order: month, durationMinutes: 45,
      points: 0, maxAttempts: 1, shuffleQuestions: false, shuffleChoices: false,
      resultVisibility: 'after_approval', solutionPolicy: 'never', status: 'draft',
      audienceKeys: academicAudienceKeysForItem({ grade }),
      active: true, published: false, createdBy: staff.uid, updatedBy: staff.uid,
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    });
  }
  if (created) await batch.commit();
  await serverActivity(staff, 'إنشاء خطة الامتحانات الشهرية', { grade, academicYear, created, skipped });
  return { ok: true, created, skipped };
});

function contentIsOpen(data, now = Timestamp.now()) {
  if (data.archived === true || data.active === false || data.published !== true || data.status !== 'published') return false;
  // Migrated legacy records must be reviewed explicitly before students can see
  // them. This keeps old uploads available to staff without publishing them by
  // accident during a migration.
  if (data.legacySource && data.studentVisible !== true) return false;
  if (data.openAt && firestoreMillis(data.openAt) > firestoreMillis(now)) return false;
  if (data.closeAt && firestoreMillis(data.closeAt) && firestoreMillis(data.closeAt) <= firestoreMillis(now)) return false;
  return true;
}

function bankLessonVisible(lesson, source, student) {
  if (!lesson || !learningTargetMatchesStudent(lesson, student) || !learningContentAccessAllowed(lesson, student, source === 'materials' ? 'materials' : 'lectures')) return false;
  if (source !== 'materials') return contentIsOpen(lesson);
  return reusableLearningContentIsVisible(lesson);
}

async function visibleQuestionBanks(documents, student, materialDocs = [], kind = 'question_banks') {
  const candidates = documents.filter(doc => contentIsOpen(doc.data() || {}) && learningTargetMatchesStudent(doc.data() || {}, student) && learningContentAccessAllowed(doc.data() || {}, student, kind));
  const parents = new Map(materialDocs.map(doc => [`materials/${doc.id}`, doc.data()]));
  const missing = new Map();
  const keyOf = row => `${row.lectureSource === 'materials' ? 'materials' : 'lectures'}/${curriculumId(row.lectureId)}`;
  for (const doc of candidates) {
    const row = doc.data();
    if (row.lectureId) { const key = keyOf(row); if (!parents.has(key)) missing.set(key, db.doc(key)); }
  }
  if (missing.size) {
    for (const snap of await db.getAll(...missing.values())) parents.set(snap.ref.path, snap.exists ? snap.data() : null);
  }
  return candidates.filter(doc => {
    const row = doc.data();
    return !row.lectureId || bankLessonVisible(parents.get(keyOf(row)), row.lectureSource || 'lectures', student);
  });
}

function curriculumDriveUrl(value) {
  const raw=String(value||'').trim();if(!raw||raw.length>2048||/[\u0000-\u0020\u007f]/.test(raw))return '';
  try{const url=new URL(raw);return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&['drive.google.com','docs.google.com'].includes(url.hostname)?url.href:'';}catch(_){return '';}
}
function publicLecture(data, id, progress = {}) {
  return {
    id, grade: text(canonicalAcademicLabel(data.grade), 80), term: text(data.term, 40), unitId: text(data.unitId, 120),
    group: text(data.group, 100), scheduleId: text(data.scheduleId || data.groupId, 120),
    lectureNumber: Number(data.lectureNumber || data.order || 0), order: Number(data.order || 0),
    title: text(data.title, 220), description: text(data.description, 1200),
    learningObjectives: Array.isArray(data.learningObjectives) ? data.learningObjectives : [],
    lectureCategory: data.lectureCategory==='practical'?'practical':'theory', linkUrl: curriculumDriveUrl(data.linkUrl),
    hasFile: Boolean(text(data.filePath, 500)), contentType: text(data.fileType || data.contentType, 100),
    hasSummaryImage: lessonSummary.ownPath(data.summaryImagePath,'lectures',id),
    allowDownload: data.allowDownload === true, coverPath: text(data.coverPath, 500),
    openAt: data.openAt || null, closeAt: data.closeAt || null,
    progress: Math.max(0, Math.min(100, Number(progress.percent || 0))),
    lastOpenedAt: progress.lastOpenedAt || null, viewed: progress.viewed === true
  };
}

exports.getStudentCurriculum = onCall(CALLABLE_OPTIONS, async request => {
  const code = normalizeCode(request.data?.studentCode);
  await requirePortalSession(request, code, ['student']);
  await rateLimitPublic('student-curriculum', code, request, 20, 60, 60 * 1000);
  const found = await getStudentPortalByCode(code);
  const student = found.data || {};
  requireApprovedStudent(student);
  const grade = text(canonicalAcademicLabel(student.grade), 80);
  const [lectureDocs, unitDocs, progressSnap] = await Promise.all([
    targetedLearningDocs('lectures', student, 500),
    targetedLearningDocs('units', student, 250),
    db.collection('student_progress').doc(code).collection('lectures').limit(500).get()
  ]);
  const progress = new Map(progressSnap.docs.map(doc => [doc.id, doc.data()]));
  const now = Timestamp.now();
  const lectures = lectureDocs.filter(doc => learningTargetMatchesStudent(doc.data(), student) && contentIsOpen(doc.data(), now) && learningContentAccessAllowed(doc.data(), student, 'lectures')).map(doc => publicLecture(doc.data(), doc.id, progress.get(doc.id))).sort((a,b)=>a.order-b.order);
  const units = unitDocs.filter(doc => learningTargetMatchesStudent(doc.data(), student) && contentIsOpen(doc.data(), now) && learningContentAccessAllowed(doc.data(), student, 'units')).map(doc => ({ id: doc.id, title: text(doc.data().title, 220), term: text(doc.data().term, 40), order: Number(doc.data().order || 0) })).sort((a,b)=>a.order-b.order);
  const completed = lectures.filter(item => item.progress >= 100).length;
  return { student: { code, name: text(student.name || student.studentName, 100), grade, term: text(student.term, 40) }, units, lectures, overallProgress: lectures.length ? Math.round(completed / lectures.length * 100) : 0 };
});

exports.getLectureContent = onCall(CALLABLE_OPTIONS, async request => {
  const code = normalizeCode(request.data?.studentCode);
  await requirePortalSession(request, code, ['student']);
  const lectureId = curriculumId(request.data?.lectureId);
  await rateLimitPublic('lecture-content', `${code}:${lectureId}`, request, 30, 80, 60 * 1000);
  const [found, lectureSnap] = await Promise.all([getStudentPortalByCode(code), db.collection('lectures').doc(lectureId).get()]);
  if (!lectureSnap.exists || !contentIsOpen(lectureSnap.data())) throw new HttpsError('not-found', 'المحاضرة غير متاحة.');
  const student = found.data || {}, lecture = lectureSnap.data();
  requireApprovedStudent(student);
  if (!learningTargetMatchesStudent(lecture, student) || !learningContentAccessAllowed(lecture, student, 'lectures')) throw new HttpsError('permission-denied', 'المحاضرة غير متاحة لهذا الطالب.');
  const queryVisible = async collection => {
    const snap = await db.collection(collection).where('lectureId', '==', lectureId).orderBy('order', 'asc').limit(50).get();
    return snap.docs.filter(doc => contentIsOpen(doc.data()) && learningTargetMatchesStudent(doc.data(), student) && learningContentAccessAllowed(doc.data(), student, collection) && (collection !== 'question_banks' || doc.data().lectureSource !== 'materials')).map(doc => {
      const data = doc.data();
      const safe = { id: doc.id, sourceCollection: collection, title: text(data.title, 220), description: text(data.description, 4000), questionType: text(data.questionType, 60), points: Number(data.points || 0), filePath: text(data.filePath, 500) };
      if (collection === 'question_banks') safe.content = text(data.content, 50000);
      if (Array.isArray(data.choices)) safe.choices = data.choices.slice(0, 10).map(choice => text(choice, 700));
      return safe;
    });
  };
  const [materials, assignments, questions, exams, banks] = await Promise.all([
    queryVisible('lecture_materials'), queryVisible('assignments_v2'), queryVisible('bank_questions'), queryVisible('monthly_exams'), queryVisible('question_banks')
  ]);
  return { lecture: publicLecture(lecture, lectureId), materials, assignments, questions: [...banks,...questions], exams };
});

exports.recordLectureProgress = onCall(CALLABLE_OPTIONS, async request => {
  const code = normalizeCode(request.data?.studentCode), lectureId = curriculumId(request.data?.lectureId);
  await requirePortalSession(request, code, ['student']);
  await rateLimitPublic('lecture-progress', `${code}:${lectureId}`, request, 30, 80, 60 * 1000);
  const requestedSource = request.data?.sourceCollection === 'materials' ? 'materials' : 'lectures';
  const [found, requestedSnap] = await Promise.all([getStudentPortalByCode(code), db.collection(requestedSource).doc(lectureId).get()]);
  requireApprovedStudent(found.data);
  let sourceCollection=requestedSource,lectureSnap=requestedSnap;
  if(!lectureSnap.exists&&requestedSource==='lectures'){sourceCollection='materials';lectureSnap=await db.collection('materials').doc(lectureId).get();}
  const lecture=lectureSnap.exists?lectureSnap.data()||{}:{},visible=(sourceCollection==='lectures'?contentIsOpen(lecture):reusableLearningContentIsVisible(lecture))&&learningContentAccessAllowed(lecture,found.data,sourceCollection);
  if (!lectureSnap.exists || !visible || !learningTargetMatchesStudent(lecture, found.data)) throw new HttpsError('permission-denied', 'المحاضرة غير متاحة لهذا الطالب.');
  const percent = Math.max(0, Math.min(100, Number(request.data?.percent || 0)));
  const progressRef = db.collection('student_progress').doc(code),lectureProgressRef=progressRef.collection('lectures').doc(lectureId),monthKey=cairoDateKey(new Date()).slice(0,7),monthlyEventRef=progressRef.collection('monthly_events').doc(cleanDocId(`${monthKey}_${lectureId}`)),analyticsRef=db.collection('theory_lecture_progress').doc(hash(`${lectureId}|${code}`).slice(0,48));
  const savedPercent=await db.runTransaction(async transaction=>{
    const [currentSnap,eventSnap,analyticsSnap]=await Promise.all([transaction.get(lectureProgressRef),transaction.get(monthlyEventRef),transaction.get(analyticsRef)]);
    const current=currentSnap.exists?currentSnap.data():{},event=eventSnap.exists?eventSnap.data():{},nextPercent=Math.max(Number(current.percent||0),percent),eventPercent=Math.max(Number(event.maxPercent||0),percent);
    transaction.set(progressRef,{studentCode:code,grade:text(found.data.grade,80),updatedAt:FieldValue.serverTimestamp()},{merge:true});
    const shared={studentCode:code,studentName:text(found.data.studentName||found.data.name,100),grade:text(found.data.grade,80),group:text(found.data.group,100),lectureId,lectureTitle:text(lecture.title,220),sourceCollection,percent:nextPercent,viewed:true,completed:nextPercent>=100,lastOpenedAt:FieldValue.serverTimestamp(),...(nextPercent>=100&&!current.completedAt?{completedAt:FieldValue.serverTimestamp()}:{}),updatedAt:FieldValue.serverTimestamp()};
    transaction.set(lectureProgressRef,shared,{merge:true});
    transaction.set(monthlyEventRef,{...shared,monthKey,maxPercent:eventPercent,...(eventPercent>=100&&!event.completedAt?{completedAt:FieldValue.serverTimestamp(),completed:true}:{}),updatedAt:FieldValue.serverTimestamp()},{merge:true});
    transaction.set(analyticsRef,{...shared,id:analyticsRef.id,firstOpenedAt:analyticsSnap.exists?(analyticsSnap.data().firstOpenedAt||FieldValue.serverTimestamp()):FieldValue.serverTimestamp()},{merge:true});
    transaction.set(db.collection('monthly_report_state').doc(code),{version:FieldValue.increment(1),updatedAt:FieldValue.serverTimestamp()},{merge:true});
    return nextPercent;
  });
  return { ok: true, percent:savedPercent };
});

exports.getTheoryLectureAnalytics = onCall(CALLABLE_OPTIONS, async request => {
  await requireStaff(request, ['admin','teacher']);
  const lectureId=curriculumId(request.data?.lectureId);
  const lectureSnap=await db.collection('materials').doc(lectureId).get();
  if(!lectureSnap.exists)throw new HttpsError('not-found','المحاضرة غير موجودة.');
  const lecture=lectureSnap.data()||{};
  const [studentsResult,progressSnap]=await Promise.all([
    fetchAllCollectionDocuments('students'),
    db.collection('theory_lecture_progress').where('lectureId','==',lectureId).limit(1500).get().catch(()=>null)
  ]);
  const progressByCode=new Map((progressSnap?.docs||[]).map(doc=>{const row=doc.data()||{};return [normalizeCode(row.studentCode),row];}));
  const students=studentsResult.docs.map(doc=>({id:doc.id,...doc.data()})).filter(student=>student.active!==false&&learningTargetMatchesStudent(lecture,student)).map(student=>{const studentCode=normalizeCode(student.studentCode||student.code||student.id),progress=progressByCode.get(studentCode)||{};return {studentCode,studentName:text(student.studentName||student.name,100),grade:text(canonicalAcademicLabel(student.grade),80),group:text(student.group,100),percent:Math.max(0,Math.min(100,Number(progress.percent||0))),viewed:progress.viewed===true,completed:progress.completed===true||Number(progress.percent||0)>=100,lastOpenedAt:reportIso(progress.lastOpenedAt)};}).sort((a,b)=>Number(b.percent)-Number(a.percent)||a.studentName.localeCompare(b.studentName,'ar'));
  return {lectureId,title:text(lecture.title,220),targeted:students.length,opened:students.filter(row=>row.viewed).length,completed:students.filter(row=>row.completed).length,notOpened:students.filter(row=>!row.viewed).length,students};
});

exports.getCurriculumFileUrl = onCall(CALLABLE_OPTIONS, async request => {
  const code = normalizeCode(request.data?.studentCode), collection = text(request.data?.collection, 80), id = curriculumId(request.data?.id);
  await requirePortalSession(request, code, ['student']);
  await rateLimitPublic('curriculum-file', `${code}:${collection}:${id}`, request, 20, 50, 60 * 1000);
  if (!['materials','lectures','lecture_materials','assignments_v2','question_banks','bank_questions','monthly_exams'].includes(collection)) throw new HttpsError('invalid-argument', 'نوع الملف غير صالح.');
  const [found, snap] = await Promise.all([getStudentPortalByCode(code), db.collection(collection).doc(id).get()]);
  requireApprovedStudent(found.data);
  if (!snap.exists || !(collection === 'materials' ? reusableLearningContentIsVisible(snap.data()) : contentIsOpen(snap.data())) || !learningTargetMatchesStudent(snap.data(), found.data) || !learningContentAccessAllowed(snap.data(), found.data, collection)) throw new HttpsError('permission-denied', 'الملف غير متاح لهذا الطالب.');
  if (['lecture_materials','assignments_v2','question_banks','bank_questions','monthly_exams'].includes(collection) && !(await visibleQuestionBanks([snap], found.data, [], collection)).length) throw new HttpsError('permission-denied', 'الدرس المرتبط بالملف غير متاح لهذا الطالب.');
  const path = text(snap.data().filePath, 500);
  if (!path) throw new HttpsError('not-found', 'لا يوجد ملف مرتبط.');
  const [url] = await admin.storage().bucket().file(path).getSignedUrl({ action: 'read', expires: Date.now() + 10 * 60 * 1000 });
  return { url, expiresIn: 600, allowDownload: snap.data().allowDownload === true };
});

exports.migrateCurriculumV61 = onCall({ region: 'europe-west1', timeoutSeconds: 540, memory: '1GiB' }, async request => {
  const staff = await requireStaff(request, ['admin']);
  const apply = request.data?.apply === true;
  const sources = [['materials','lecture_materials'],['assignments','assignments_v2'],['questions','bank_questions'],['exams','monthly_exams']];
  const report = { dryRun: !apply, scanned: 0, create: 0, skip: 0, errors: [] };
  if (apply) report.backup = await createPlatformBackup('pre-curriculum-v61-migration', staff);
  for (const [source, target] of sources) {
    const snap = await db.collection(source).limit(2000).get();
    for (const doc of snap.docs) {
      report.scanned += 1;
      const id = `legacy-${source}-${doc.id}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 120);
      const ref = db.collection(target).doc(id), exists = await ref.get();
      if (exists.exists) { report.skip += 1; continue; }
      report.create += 1;
      if (apply) {
        const row = doc.data() || {};
        await ref.set({ ...row, id, legacySource: source, legacyId: doc.id, studentVisible: false, order: Number(row.order || row.lectureNumber || 0), status: 'draft', active: row.active !== false, published: false, createdAt: row.createdAt || FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), createdBy: staff.uid });
      }
    }
  }
  if (apply) await serverActivity(staff, 'ترحيل المحتوى إلى Curriculum V61', report);
  return report;
});


// Account messages use the existing Admin identity and portal session boundaries.
const accountPlatform=require('./lib/account-platform').createAccountPlatform({
  db,FieldValue,Timestamp,documentId:FieldPath.documentId(),HttpsError,
  canonicalAcademicLabel,ACADEMIC_GRADES,studentIsApproved,academicAudienceKeysForStudent,canReadNotice:(notice,student)=>studentDelivery.allowed(notice,student)
});
exports.manageLearningTrackAdmin = onCall(CALLABLE_OPTIONS,async request=>{
  const profile=await requireStaff(request);
  await rateLimit('manage-learning-track',profile.uid,60,60*60*1000);
  return accountPlatform.manageLearningTrackAdmin(request,profile);
});
exports.publishAccountNotificationAdmin = onCall(CALLABLE_OPTIONS,async request=>{
  const profile=await requireStaff(request);
  await rateLimit('publish-account-notification',profile.uid,60,60*60*1000);
  return accountPlatform.publishAccountNotificationAdmin(request,profile);
});
exports.listAccountNotificationsAdmin = onCall(CALLABLE_OPTIONS,async request=>{
  await requireStaff(request);
  return accountPlatform.listAccountNotificationsAdmin(request);
});
exports.getStudentAccountNotifications = onCall(CALLABLE_OPTIONS,async request=>{
  const code=normalizeCode(request.data?.studentCode);
  const session=await requirePortalSession(request,code,['student']);
  await rateLimitPublic('student-account-notifications',code,request,30,120,60*60*1000);
  return accountPlatform.getStudentAccountNotifications(request,session);
});
exports.setStudentAccountNotificationRead = onCall(CALLABLE_OPTIONS,async request=>{
  const code=normalizeCode(request.data?.studentCode);
  const session=await requirePortalSession(request,code,['student']);
  await rateLimitPublic('student-notification-read',code,request,100,300,60*60*1000);
  return accountPlatform.setStudentAccountNotificationRead(request,session);
});



// Student delivery reuses the current portal session and the existing content policies.
const {createStudentDelivery}=require('./lib/student-delivery');
async function canStudentReadNoticeContent(ref,student){
  const supported=['materials','assignments','exams','lectures','lecture_materials','assignments_v2','monthly_exams','question_banks','bank_questions'];
  if(!supported.includes(ref?.collection)||!ref.id||String(ref.id).includes('/'))return false;
  const snap=await db.collection(ref.collection).doc(ref.id).get();if(!snap.exists)return false;const row=snap.data();
  const visible=['materials','assignments','exams'].includes(ref.collection)?reusableLearningContentIsVisible(row):contentIsOpen(row);
  if(!visible||!learningTargetMatchesStudent(row,student)||!learningContentAccessAllowed(row,student,ref.collection))return false;
  if(ref.collection==='assignments'&&ref.requireMissing===true){
    if(!require('./lib/homework-reminders').reminderOpen(row,Date.now()))return false;
    const code=normalizeCode(student.studentCode||student.code||student.id),id=homeworkLockId(ref.id,code);
    const [lock,first]=await db.getAll(db.collection('homework_submission_locks').doc(id),db.collection('homework_submissions').doc(id));
    if(first.exists||Number(lock.data()?.submittedAttempts||0)>0)return false;
  }
  if(row.lectureId&&!['lectures','materials'].includes(ref.collection))return canStudentReadNoticeContent({collection:row.lectureSource==='materials'?'materials':'lectures',id:row.lectureId},student);
  return true;
}
const studentDelivery=createStudentDelivery({db,Timestamp,FieldValue,documentId:FieldPath.documentId(),HttpsError,studentIsApproved,
  canReadContent:canStudentReadNoticeContent,localOnly:String(process.env.GCLOUD_PROJECT||'').startsWith('demo-'),
  enqueue:async(data,date)=>{const {getFunctions}=require('firebase-admin/functions'),id=hash(JSON.stringify(data)+':'+Math.floor(date.getTime()/86400000)).slice(0,48);try{await getFunctions().taskQueue('locations/europe-west1/functions/deliverStudentNotificationPush').enqueue(data,{scheduleTime:date,dispatchDeadlineSeconds:300,id});}catch(e){if(!['functions/task-already-exists','already-exists'].includes(e.code)&&e.code!==6)throw e;}},
  send:messages=>admin.messaging().sendEach(messages)
});
for(const collection of ['lectures','lecture_materials','assignments_v2','monthly_exams','question_banks','bank_questions']){
  exports[`notifyStudent_${collection}`]=onDocumentWritten({document:collection+'/{id}',region:'europe-west1'},event=>studentDelivery.publish(collection,event.params.id,event.data?.after.data(),event.data?.before.data()));
}
exports.queueStudentNotificationPush=onDocumentCreated({document:'account_notifications/{id}',region:'europe-west1',retry:true},async event=>{
  if(!/^[a-f0-9]{48}$/.test(event.params.id))return;
  return studentDelivery.queue({noticeId:event.params.id},Number(event.data?.data()?.availableAt)||Date.now());
});
exports.deliverStudentNotificationPush=onTaskDispatched({region:'europe-west1',timeoutSeconds:300,retryConfig:{maxAttempts:5,minBackoffSeconds:60,maxBackoffSeconds:300},rateLimits:{maxConcurrentDispatches:2,maxDispatchesPerSecond:2}},request=>studentDelivery.dispatch(request.data));
exports.registerStudentPushToken = onCall(CALLABLE_OPTIONS,async request=>{
 const code=normalizeCode(request.data?.studentCode),session=await requirePortalSession(request,code,['student']);await rateLimitPublic('student-push-register',code,request,15,300,60*60*1000);return studentDelivery.register(session,request.data?.token);
});
exports.unregisterStudentPushToken = onCall(CALLABLE_OPTIONS,async request=>{
 const code=normalizeCode(request.data?.studentCode),session=await requirePortalSession(request,code,['student']);await rateLimitPublic('student-push-unregister',code,request,20,300,60*60*1000);return studentDelivery.unregister(session,request.data?.token);
});
