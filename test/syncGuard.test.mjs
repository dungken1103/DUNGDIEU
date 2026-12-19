// Bài thử frontend/src/lib/invoice/syncGuard.ts (canh chừng đồng bộ hóa đơn). Chạy: cd frontend && npm test
// (= node --experimental-strip-types --test --test-force-exit "test/*.test.mjs"). Biến GUARD_TS = đường dẫn bản .ts khác (dùng khi thử đột biến).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
const target = process.env.GUARD_TS || fileURLToPath(new URL('../src/lib/invoice/syncGuard.ts', import.meta.url));
const g = await import(pathToFileURL(target).href);
const { SYNC_LIMITS, backoffSeconds, RETRY_WAITS_S, isNoRetry, isStall, stepKey, createProgressWatch, raceStop, withTimeout, createBatchBreaker, nextRunStep, isLoginTrouble, isCutWarning, MAX_IDLE_RETRIES, isLoginLost, retryPlan } = g;

const MIN = 60_000;
const T0 = 1_000_000;

// ---------- canh chừng tiến triển ----------
test('không nhận lệnh 15 giây → accept (thuộc NO_RETRY)', () => {
  const w = createProgressWatch(T0);
  assert.equal(w.check(T0 + 15_000), null);
  const v = w.check(T0 + 15_001);
  assert.equal(v.reason, 'accept');
  assert.ok(isNoRetry(v.message));
});

test('đã nhận, im lặng quá 2 phút → silent, nêu bước cuối', () => {
  const w = createProgressWatch(T0);
  w.note({ type: 'progress', text: 'Đang đăng nhập (lần 1)…' }, T0 + 1000);
  assert.equal(w.check(T0 + 1000 + 120_000), null);
  const v = w.check(T0 + 1000 + 120_001);
  assert.equal(v.reason, 'silent');
  assert.match(v.message, /Đang đăng nhập/);
  assert.ok(isStall(v.message));
  assert.ok(!isNoRetry(v.message));
});

test('có tin đều nhưng lặp lại các bước cũ (đếm ngược / cùng hóa đơn) 10 phút → stall, nói bước + số phút', () => {
  const w = createProgressWatch(T0);
  w.note({ type: 'progress', text: 'XML: Trang 2/5 · hóa đơn 7/50 — nghỉ (còn 60 giây)' }, T0);
  let t = T0;
  for (let i = 0; i < 40; i += 1) {
    t += 15_000; // 15 giây 1 tin → không bao giờ "im lặng"
    w.note({ type: 'progress', text: `XML: Trang 2/5 · hóa đơn 7/50 — nghỉ (còn ${60 - (i % 4) * 15} giây)` }, t);
    if (t - T0 <= SYNC_LIMITS.STALL_MS) assert.equal(w.check(t), null, `chưa đủ 10 phút mà đã cắt ở ${t - T0}`);
  }
  const v = w.check(T0 + SYNC_LIMITS.STALL_MS + 1);
  assert.equal(v.reason, 'stall');
  assert.match(v.message, /^Kẹt ở bước "XML: Trang 2\/5 · hóa đơn 7\/50/);
  assert.match(v.message, /10 phút không có tiến triển/);
  assert.ok(isStall(v.message) && !isNoRetry(v.message));
});

test('vòng lật trang quay lại các trang đã đi qua → không tính là tiến triển → stall', () => {
  const w = createProgressWatch(T0);
  let t = T0;
  const seq = ['XML: Đang sang trang 2/3…', 'XML: Trang 2/3 · hóa đơn 1/50 (đã có từ lần trước, bỏ qua)', 'XML: Đang sang trang 3/3…', 'XML: Trang 3/3 · hóa đơn 1/50 (đã có từ lần trước, bỏ qua)'];
  for (let i = 0; i < 200; i += 1) { t += 5000; w.note({ type: 'progress', text: seq[i % seq.length] }, t); }
  assert.equal(w.check(t).reason, 'stall');
});

test('đi sang hóa đơn mới / có XML mới / dòng mới là tiến triển → không cắt', () => {
  const w = createProgressWatch(T0);
  let t = T0;
  for (let i = 1; i <= 100; i += 1) { t += 30_000; w.note({ type: 'progress', text: `XML: Trang 1/1 · hóa đơn ${i}/100` }, t); assert.equal(w.check(t), null); }
  const w2 = createProgressWatch(T0);
  t = T0;
  for (let i = 1; i <= 50; i += 1) { t += 60_000; w2.note({ type: 'progress', text: 'XML: cùng một dòng' }, t); w2.note({ type: 'partial', rows: [{ nbmst: '1', khhdon: 'C', shdon: i }], xmls: [] }, t); assert.equal(w2.check(t), null); }
  const w3 = createProgressWatch(T0);
  t = T0;
  for (let i = 1; i <= 50; i += 1) { t += 60_000; w3.note({ type: 'progress', text: 'XML: cùng một dòng' }, t); w3.note({ type: 'partial', rows: [], xmls: [{}] }, t); assert.equal(w3.check(t), null); }
});

test('dòng partial lặp lại đúng hóa đơn cũ không phải tiến triển', () => {
  const w = createProgressWatch(T0);
  let t = T0;
  for (let i = 0; i < 30; i += 1) { t += 30_000; w.note({ type: 'partial', rows: [{ nbmst: '1', khhdon: 'C', shdon: 1 }], xmls: [] }, t); }
  assert.equal(w.check(t).reason, 'stall');
});

test('quá RUN_MAX_MS (2 giờ) dù vẫn tiến triển → overtime (là kẹt)', () => {
  assert.equal(SYNC_LIMITS.RUN_MAX_MS, 2 * 60 * MIN);
  assert.equal(SYNC_LIMITS.RUN_TOTAL_MAX_MS, 4 * 60 * MIN);
  assert.equal(SYNC_LIMITS.MAX_ATTEMPTS_HARD, 20);
  const w = createProgressWatch(T0);
  let t = T0, i = 0;
  while (t - T0 <= SYNC_LIMITS.RUN_MAX_MS) { t += 60_000; i += 1; w.note({ type: 'progress', text: `XML: Trang 1/1 · hóa đơn ${i}/9999` }, t); }
  const v = w.check(t);
  assert.equal(v.reason, 'overtime');
  assert.ok(isStall(v.message));
});

test('stepKey: bỏ đếm ngược, số thành #, giữ vị trí trang / hóa đơn', () => {
  assert.equal(stepKey('nghỉ (còn 45 giây) lần 2'), stepKey('nghỉ (còn 30 giây) lần 3'));
  assert.notEqual(stepKey('Trang 1/3 · hóa đơn 4/50'), stepKey('Trang 1/3 · hóa đơn 5/50'));
  assert.notEqual(stepKey('Trang 1/3 · hóa đơn 4/50'), stepKey('Trang 2/3 · hóa đơn 4/50'));
  assert.equal(stepKey('trung bình 3.2 giây'), stepKey('trung bình 4.75 giây'));
});

// ---------- nghỉ giãn dần có trần ----------
test('backoffSeconds: giãn dần 3 → 10 giây và không vượt trần 10 giây', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(backoffSeconds), [3, 5, 10, 10, 10, 10]);
  for (const n of [6, 7, 50, 1e9]) assert.equal(backoffSeconds(n), 10);
  assert.equal(backoffSeconds(-3), 3);
  assert.equal(backoffSeconds(NaN), 3);
  for (let i = 1; i < RETRY_WAITS_S.length; i += 1) assert.ok(RETRY_WAITS_S[i] > RETRY_WAITS_S[i - 1]);
});

test('giới hạn số lần chạy lại hữu hạn', () => {
  assert.ok(SYNC_LIMITS.MAX_ATTEMPTS_PER_RUN >= 2 && SYNC_LIMITS.MAX_ATTEMPTS_PER_RUN <= 10);
  assert.equal(SYNC_LIMITS.STALL_RETRIES_PER_RUN, 1);
});

// ---------- lỗi không chạy lại ----------
test('isNoRetry: sai mật khẩu / khóa / bảo trì / tiện ích hỏng / Dừng → không chạy lại', () => {
  for (const m of [
    'Đăng nhập cổng thuế không thành công: Tên đăng nhập hoặc mật khẩu không đúng',
    'Đăng nhập cổng thuế không thành công: Tài khoản đã bị khóa',
    'Cổng thuế đang bảo trì: Hệ thống đang bảo trì',
    'Tiện ích không nhận lệnh. Vào chrome://extensions',
    'Tiện ích vừa được cập nhật / tải lại.',
    'Không gọi được tiện ích (x).',
    'Không mở được cửa sổ cổng thuế: x',
    'Thiếu bộ xuất XML (xml-export.js).',
    'Đã dừng.',
  ]) assert.ok(isNoRetry(m), m);
});

test('isNoRetry: lỗi tạm → được chạy lại (cổng không trả lời khi đăng nhập, mất phiên, kẹt, captcha)', () => {
  for (const m of [
    'Cổng thuế không trả lời khi đăng nhập (không thấy phản hồi) — lỗi tạm, sẽ thử lại sau.',
    'Sai captcha 3 lần liền — dừng.',
    'Trang cổng thuế bị tải lại nên đã mất đăng nhập. Bấm Đồng bộ lại.',
    'Kẹt ở bước "x": 10 phút không có tiến triển',
    'Tiện ích không báo tiến độ 2 phút',
    'Bộ xuất XML dừng giữa chừng: Đã dừng ở trang 2',
    'Còn 1 lượt chưa xong (đã bỏ qua để chạy lại sau): Mua vào — Đã dừng ở trang 2',
  ]) assert.ok(!isNoRetry(m), m);
});

// ---------- Dừng / hạn chờ ----------
test('raceStop: bấm Dừng là thôi chờ lời hứa không bao giờ xong', { timeout: 3000 }, async () => {
  let stopped = false;
  const never = new Promise(() => {});
  const p = raceStop(never, () => stopped, 20);
  setTimeout(() => { stopped = true; }, 50);
  await assert.rejects(p, /Đã dừng/);
  assert.equal(await raceStop(Promise.resolve(7), () => false, 20), 7);
});

test('withTimeout: quá hạn thì báo lỗi, xong sớm thì trả giá trị', { timeout: 3000 }, async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 30, 'quá hạn'), /quá hạn/);
  assert.equal(await withTimeout(Promise.resolve(1), 1000, 'x'), 1);
});

// ---------- tin "failed" / "diagnostic" KHÔNG phải dấu hiệu tiện ích đã nhận lệnh ----------
test('chỉ có tin failed / diagnostic → vẫn coi là tiện ích không nhận lệnh sau 15 giây', () => {
  for (const type of ['failed', 'diagnostic', 'result']) {
    const w = createProgressWatch(T0);
    w.note({ type, text: 'x' }, T0 + 5000);
    const v = w.check(T0 + 15_001);
    assert.ok(v && v.reason === 'accept', `${type} không được tính là đã nhận lệnh`);
  }
  for (const type of ['accepted', 'progress', 'partial']) {
    const w = createProgressWatch(T0);
    w.note({ type, text: 'x', rows: [], xmls: [] }, T0 + 5000);
    assert.equal(w.check(T0 + 15_001), null, `${type} là đã nhận lệnh`);
  }
});

// ---------- LỖI 1: cổng không trả lời lúc đăng nhập → dừng CẢ ĐỢT, không đăng nhập hàng trăm lần ----------
const LOGIN_DOWN = 'Cổng thuế không trả lời khi đăng nhập (không thấy phản hồi) — lỗi tạm, sẽ thử lại sau.';
const CAPTCHA_3 = 'Sai captcha 3 lần liền — dừng.';

test('isLoginTrouble: nhận lỗi đăng nhập tạm và sai captcha liền; không nhận lỗi khác', () => {
  assert.ok(isLoginTrouble(LOGIN_DOWN));
  assert.ok(isLoginTrouble(CAPTCHA_3));
  assert.ok(!isLoginTrouble('Kẹt ở bước "x"'));
  assert.ok(!isLoginTrouble('Bộ xuất XML dừng giữa chừng: …'));
});

test('breaker: 3 lần liền không đăng nhập được → "Dừng cả đợt" (thuộc NO_RETRY), nêu lỗi cuối', () => {
  const b = createBatchBreaker();
  assert.equal(b.fail(LOGIN_DOWN), null);
  assert.equal(b.fail(CAPTCHA_3), null);
  const stop = b.fail(LOGIN_DOWN);
  assert.match(stop, /^Dừng cả đợt: 3 lần liền không đăng nhập được/);
  assert.match(stop, /Cổng thuế không trả lời khi đăng nhập/);
  assert.ok(isNoRetry(stop));
  assert.ok(!isStall(stop));
});

test('breaker: đăng nhập được xen giữa → đếm liền về 0, nhưng 6 lần trong cả đợt thì vẫn dừng', () => {
  const b = createBatchBreaker();
  const seen = [];
  for (let i = 0; i < 3; i += 1) { seen.push(b.fail(LOGIN_DOWN)); seen.push(b.fail(LOGIN_DOWN)); b.ok(); }
  assert.deepEqual(seen.slice(0, 5), [null, null, null, null, null]);
  assert.match(seen[5], /^Dừng cả đợt: 6 lần trong đợt này/);
});

test('breaker: lỗi không phải đăng nhập không tính', () => {
  const b = createBatchBreaker();
  for (let i = 0; i < 20; i += 1) assert.equal(b.fail('Kẹt ở bước "x": 10 phút không có tiến triển'), null);
});

/**
 * Mô phỏng vòng chạy của PortalSyncBar (runLane + runMonths) cho LỖI 1: 12 tháng × 4 lượt, lần đăng nhập nào cũng
 * "Cổng thuế không trả lời". Đếm số lần đăng nhập + tổng thời gian nghỉ trước khi cả đợt dừng.
 */
function simulateLoginDown({ months = 12, runs = 4 } = {}) {
  const breaker = createBatchBreaker();
  let logins = 0, waited = 0, stoppedAll = '';
  outer: for (let m = 0; m < months; m += 1) {
    for (let r = 0; r < runs; r += 1) {
      let idle = 0;
      for (let attempt = 0; ; attempt += 1) {
        logins += 1; // mỗi lần chạy = 1 lần đăng nhập (đều hỏng)
        const stop = breaker.fail(LOGIN_DOWN);
        if (stop) { stoppedAll = stop; break outer; }
        idle += 1;
        const step = nextRunStep({ hasResult: false, cut: true, attempt, idle, stalls: 0, elapsedMs: waited * 1000 });
        if (step.action !== 'retry') break;
        waited += backoffSeconds(idle);
      }
    }
  }
  return { logins, waited, stoppedAll };
}

test('LỖI 1: 12 tháng × 4 lượt cổng không trả lời đăng nhập → dừng sau 3 lần đăng nhập, nghỉ < 5 phút', () => {
  const r = simulateLoginDown();
  assert.equal(r.logins, SYNC_LIMITS.LOGIN_FAIL_STREAK);
  assert.ok(r.waited < 5 * 60, `nghỉ ${r.waited} giây`);
  assert.ok(isNoRetry(r.stoppedAll));
});

// ---------- LỖI 2: lượt bị cắt dở mà hết trần → KHÔNG được tính là xong ----------
const base = { hasResult: true, cut: true, attempt: 0, idle: 0, stalls: 0, elapsedMs: 0 };

test('nextRunStep: có kết quả không cắt → xong; có kết quả cắt dở → chạy lại', () => {
  assert.equal(nextRunStep({ ...base, cut: false }).action, 'done');
  assert.equal(nextRunStep(base).action, 'retry');
});

test('LỖI 2: kết quả cắt dở mà đụng trần (số lần / không tiến triển / kẹt / thời gian) → skip, KHÔNG phải done', () => {
  const cases = [
    { ...base, attempt: SYNC_LIMITS.MAX_ATTEMPTS_PER_RUN - 1, idle: 1 }, // lần thứ 8, lần cuối không lấy thêm được
    { ...base, idle: MAX_IDLE_RETRIES },
    { ...base, stalls: SYNC_LIMITS.STALL_RETRIES_PER_RUN + 1 },
    { ...base, attempt: SYNC_LIMITS.MAX_ATTEMPTS_HARD - 1 },
    { ...base, elapsedMs: SYNC_LIMITS.RUN_TOTAL_MAX_MS + 1 },
  ];
  for (const c of cases) {
    const step = nextRunStep(c);
    assert.equal(step.action, 'skip', JSON.stringify(c));
    assert.ok(step.why.length > 0);
  }
});

test('lượt đang tiến triển (lần vừa rồi lấy thêm được XML) không bị cắt chỉ vì đã chạy 8 lần', () => {
  assert.equal(nextRunStep({ ...base, attempt: 7, idle: 0 }).action, 'retry');
  assert.equal(nextRunStep({ ...base, attempt: SYNC_LIMITS.MAX_ATTEMPTS_HARD - 2, idle: 0 }).action, 'retry'); // lần thứ 19 còn chạy
  assert.equal(nextRunStep({ ...base, attempt: SYNC_LIMITS.MAX_ATTEMPTS_HARD - 1, idle: 0 }).action, 'skip'); // tới trần cứng thì dừng dù còn tiến triển
  assert.equal(nextRunStep({ ...base, attempt: 7, idle: 1 }).action, 'skip');
});

test('lỗi không có kết quả: chạy lại tới trần rồi skip; kẹt lần 1 thì còn chạy lại 1 lần', () => {
  const none = { ...base, hasResult: false };
  assert.equal(nextRunStep({ ...none, idle: 1 }).action, 'retry');
  assert.equal(nextRunStep({ ...none, idle: 1, stalls: 1 }).action, 'retry');
  assert.equal(nextRunStep({ ...none, idle: 2, stalls: 2 }).action, 'skip');
});

/** Mô phỏng LỖI 2: tháng lớn, lần nào cũng bị cắt (hết phiên) nhưng lấy thêm được 50 hóa đơn; tổng 1.000 hóa đơn. */
test('LỖI 2: tháng lớn bị cắt mỗi lần nhưng vẫn tiến triển → chạy tiếp tới khi lấy đủ (không dừng ở lần 8 rồi coi là xong)', () => {
  const total = 1000, perAttempt = 50;
  let have = 0, idle = 0, outcome = '';
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    have = Math.min(total, have + perAttempt);
    const cut = have < total;
    idle = 0; // lần nào cũng lấy thêm được
    const step = nextRunStep({ hasResult: true, cut, attempt, idle, stalls: 0, elapsedMs: attempt * 10 * 60_000 });
    if (step.action !== 'retry') { outcome = step.action; break; }
  }
  assert.equal(outcome, 'done');
  assert.equal(have, total);
});

test('isCutWarning: nhận các cảnh báo bị cắt dở', () => {
  assert.ok(isCutWarning('Bộ xuất XML dừng giữa chừng: Đã lật 1000 trang trong 1 lượt'));
  assert.ok(isCutWarning('Cổng báo 257 hóa đơn nhưng chỉ lấy được 50'));
  assert.ok(isCutWarning('CHƯA lấy được hóa đơn bán ra từ máy tính tiền: x'));
  assert.ok(!isCutWarning('Hóa đơn không có XML'));
});

// ---------- cổng đăng xuất giữa chừng: đăng nhập lại ngay, làm tiếp ----------
const LOST = 'Mất đăng nhập: cổng đã đăng xuất giữa chừng (hết phiên, hoặc có nơi khác đăng nhập cùng tài khoản) — đăng nhập lại và làm tiếp phần còn lại.';
const LOST_WRAPPED = `Bộ xuất XML dừng giữa chừng: ${LOST}`; // đúng dạng portal.mjs ghi vào warnings

test('isLoginLost: nhận câu mất đăng nhập (kể cả khi bọc trong cảnh báo), không nhận lỗi khác', () => {
  assert.ok(isLoginLost(LOST));
  assert.ok(isLoginLost(LOST_WRAPPED));
  assert.ok(!isLoginLost('Cổng từ chối khi xuất XML (403). Có thể phiên đăng nhập đã hết hạn — đăng nhập và tra cứu lại.'));
  assert.ok(!isLoginLost('Đăng nhập cổng thuế không thành công: sai mật khẩu'));
  assert.ok(!isLoginLost('Cổng thuế không trả lời khi đăng nhập (mã 503) — lỗi tạm, sẽ thử lại sau.'));
  assert.ok(!isLoginLost(''));
});

test('câu mất đăng nhập là cảnh báo bị cắt (được chạy lại) và KHÔNG thuộc NO_RETRY', () => {
  assert.ok(isCutWarning(LOST_WRAPPED));
  assert.ok(!isNoRetry(LOST_WRAPPED));
  assert.ok(!isNoRetry(LOST));
});

test('retryPlan: mất đăng nhập → đăng nhập lại ngay (3 giây), tối đa QUICK_RELOGINS_PER_RUN lần rồi nghỉ giãn dần', () => {
  assert.deepEqual(retryPlan(LOST_WRAPPED, 0, 0), { waitS: SYNC_LIMITS.QUICK_RELOGIN_WAIT_S, quick: true });
  assert.deepEqual(retryPlan(LOST_WRAPPED, 3, 1), { waitS: SYNC_LIMITS.QUICK_RELOGIN_WAIT_S, quick: true }); // idle cao cũng vẫn nhanh khi còn hạn
  const over = retryPlan(LOST_WRAPPED, 2, SYNC_LIMITS.QUICK_RELOGINS_PER_RUN);
  assert.equal(over.quick, false);
  assert.equal(over.waitS, backoffSeconds(2));
});

test('retryPlan: lỗi khác luôn nghỉ giãn dần, không đăng nhập lại nhanh', () => {
  for (const idle of [0, 1, 3, 9]) {
    const plan = retryPlan('Cổng im lặng, tiện ích không báo tiến độ', idle, 0);
    assert.equal(plan.quick, false);
    assert.equal(plan.waitS, backoffSeconds(idle));
  }
  assert.equal(retryPlan('Cổng từ chối khi xuất XML (403). Có thể…', 0, 0).quick, false);
});

test('mô phỏng: cổng đăng xuất liên tục (người khác đăng nhập đá nhau) → 2 lần nhanh rồi giãn dần, vẫn có trần dừng', () => {
  let idle = 0, quick = 0, total = 0, attempt = 0, step;
  for (; attempt < 100; attempt += 1) {
    idle += 1; // lần nào cũng không lấy thêm được gì
    step = nextRunStep({ hasResult: true, cut: true, attempt, idle, stalls: 0, elapsedMs: total * 1000 });
    if (step.action !== 'retry') break;
    const plan = retryPlan(LOST_WRAPPED, idle, quick);
    if (plan.quick) quick += 1;
    total += plan.waitS;
  }
  assert.equal(step.action, 'skip');
  assert.equal(quick, SYNC_LIMITS.QUICK_RELOGINS_PER_RUN);
  assert.ok(attempt <= MAX_IDLE_RETRIES, `dừng sau ${attempt} lần`);
});
