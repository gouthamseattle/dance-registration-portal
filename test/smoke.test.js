/**
 * Smoke tests: start the real server against a throwaway database and walk
 * through the main flows over HTTP, the same way the browser does.
 *
 * Run with: npm test
 * Needs a database the tests are allowed to wipe:
 *   - CI (GitHub Actions): a temporary Postgres, configured in .github/workflows/test.yml
 *   - Locally: DATABASE_URL pointing at a throwaway Postgres, with DATABASE_SSL=false
 * NEVER point DATABASE_URL at production when running tests.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-password';
const unique = Date.now();

let server;
let serverLog = '';
let adminCookie = '';

// --- small helpers -------------------------------------------------------

async function api(method, url, body, { admin = false } = {}) {
    const res = await fetch(BASE + url, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(admin && adminCookie ? { Cookie: adminCookie } : {})
        },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
}

async function waitForServer(timeoutMs = 60000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const res = await fetch(`${BASE}/api/settings`);
            if (res.ok) return;
        } catch { /* not up yet */ }
        await new Promise(r => setTimeout(r, 500));
    }
    throw new Error(`Server did not start in time. Log:\n${serverLog}`);
}

// --- start / stop the server ---------------------------------------------

before(async () => {
    if (process.env.DATABASE_URL && /railway|rlwy/i.test(process.env.DATABASE_URL)) {
        throw new Error('Refusing to run tests against a Railway database.');
    }
    server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
        env: { ...process.env, PORT: String(PORT), ADMIN_PASSWORD },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    server.stdout.on('data', d => { serverLog += d; });
    server.stderr.on('data', d => { serverLog += d; });
    await waitForServer();
});

after(() => {
    if (server) server.kill();
    if (process.env.SHOW_SERVER_LOG) console.log(serverLog);
});

// --- tests ---------------------------------------------------------------

test('pages load', async () => {
    for (const page of ['/', '/admin', '/admin-lite', '/email-profile.html', '/index-registration.html']) {
        const res = await fetch(BASE + page);
        assert.equal(res.status, 200, `${page} should load`);
    }
});

test('home page is the new GouMo landing page with its assets', async () => {
    const html = await fetch(BASE + '/').then((r) => r.text());
    assert.match(html, /Train like you mean it/);
    assert.match(html, /og:image/);
    for (const asset of ['/css/site.css', '/js/home.js', '/images/goumo-logo.png', '/images/og-preview.jpg', '/images/goutham.jpg']) {
        const res = await fetch(BASE + asset);
        assert.equal(res.status, 200, `${asset} should exist`);
    }
});

test('public settings include payment details', async () => {
    const res = await api('GET', '/api/settings');
    assert.equal(res.status, 200);
    assert.ok(res.body.venmo_username, 'venmo username present');
});

test('admin login rejects a wrong password', async () => {
    const res = await api('POST', '/api/admin/login', { username: 'admin', password: 'wrong' });
    assert.equal(res.status, 401);
});

test('admin login works with ADMIN_PASSWORD', async () => {
    const res = await api('POST', '/api/admin/login', { username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    adminCookie = (res.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(adminCookie, 'session cookie returned');
});

test('sensitive endpoints require admin login', async () => {
    const cases = [
        ['PUT', '/api/registrations/1/payment', { payment_status: 'completed' }],
        ['GET', '/api/admin/registrations'],
        ['PUT', '/api/settings', { registration_open: 'false' }]
    ];
    const open = [];
    for (const [method, url, body] of cases) {
        const res = await api(method, url, body);
        if (res.status !== 401) open.push(`${method} ${url} returned ${res.status}`);
    }
    assert.deepEqual(open, [], `These should require login: ${open.join('; ')}`);
});

// Shared state for the class registration flow
let courseId;
let registrationId;
const studentEmail = `student.${unique}@example.com`;

test('admin creates a course with a slot', async () => {
    await api('PUT', '/api/settings', { registration_open: 'true' }, { admin: true });
    const res = await api('POST', '/api/courses', {
        name: `Smoke Test Course ${unique}`,
        description: 'Created by automated tests',
        course_type: 'multi-week',
        duration_weeks: 4,
        start_date: '2030-01-05',
        end_date: '2030-01-26',
        slots: [{
            slot_name: 'Main Session',
            difficulty_level: 'All Levels',
            capacity: 2,
            day_of_week: 'Saturday',
            start_time: '10:00',
            end_time: '11:30',
            location: 'Test Studio',
            pricing: { full_package: 100 }
        }]
    }, { admin: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    courseId = res.body.id || res.body.courseId || res.body.course?.id;
    assert.ok(courseId, `course id returned: ${JSON.stringify(res.body)}`);
});

test('new student creates a profile', async () => {
    const check = await api('POST', '/api/check-student-profile', { email: studentEmail });
    assert.equal(check.status, 200, JSON.stringify(check.body));

    const res = await api('POST', '/api/create-student-profile', {
        email: studentEmail, first_name: 'Smoke', last_name: 'Tester'
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const dup = await api('POST', '/api/create-student-profile', {
        email: studentEmail, first_name: 'Smoke'
    });
    assert.equal(dup.status, 400, 'duplicate email rejected');
});

test('student registers; registration starts as pending', async () => {
    const res = await api('POST', '/api/register', {
        first_name: 'Smoke', last_name: 'Tester', email: studentEmail,
        course_id: courseId, payment_amount: 100
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    registrationId = res.body.registrationId;
    assert.ok(registrationId);

    // Registering again returns the same pending registration, not a duplicate
    const again = await api('POST', '/api/register', {
        first_name: 'Smoke', last_name: 'Tester', email: studentEmail,
        course_id: courseId, payment_amount: 100
    });
    assert.equal(again.body.registrationId, registrationId);
});

test('admin confirms payment; registration becomes completed', async () => {
    const res = await api('PUT', `/api/admin/registrations/${registrationId}/confirm-payment`, {}, { admin: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const list = await api('GET', '/api/admin/registrations', null, { admin: true });
    assert.equal(list.status, 200);
    const rows = Array.isArray(list.body) ? list.body : (list.body.registrations || []);
    const reg = rows.find(r => Number(r.id) === Number(registrationId));
    assert.ok(reg, 'registration listed for admin');
    assert.equal(reg.payment_status, 'completed');
});

test('paid student cannot register twice for the same course', async () => {
    const res = await api('POST', '/api/register', {
        first_name: 'Smoke', last_name: 'Tester', email: studentEmail,
        course_id: courseId, payment_amount: 100
    });
    assert.equal(res.status, 400);
});

test('free ($0) class: registration is confirmed straight away; paid classes still need an amount', async () => {
    const free = await api('POST', '/api/courses', {
        name: `Smoke Free Class ${unique}`, course_type: 'drop_in', session_dates: ['2030-03-01'],
        slots: [{ slot_name: 'Main', difficulty_level: 'All Levels', capacity: 10, start_time: '10:00', end_time: '11:00', location: 'Test Studio',
            practice_date: '2030-03-01', pricing: { drop_in: 0, full_package: 0 } }]
    }, { admin: true });
    assert.equal(free.status, 200, JSON.stringify(free.body));
    const freeId = free.body.id || free.body.courseId || free.body.course?.id;
    const email = `free.${unique}@example.com`;

    const check = await api('POST', '/api/register', { first_name: 'Free', email, course_id: freeId, payment_amount: 0, dry_run: true });
    assert.equal(check.status, 200, JSON.stringify(check.body));
    assert.equal(check.body.free, true);
    assert.equal(check.body.payment_amount, 0);

    const reg = await api('POST', '/api/register', { first_name: 'Free', email, course_id: freeId, payment_amount: 0 });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    const list = await api('GET', '/api/admin/registrations', null, { admin: true });
    const rows = Array.isArray(list.body) ? list.body : (list.body.registrations || []);
    const row = rows.find(r => Number(r.id) === Number(reg.body.registrationId));
    assert.equal(row.payment_status, 'completed', 'confirmed without payment');
    assert.equal(row.payment_method, 'Free');

    // A paid class is unchanged: $0 from the phone is still rejected, nothing auto-confirms
    const paid = await api('POST', '/api/register', { first_name: 'Sneaky', email: `zero.${unique}@example.com`, course_id: courseId, payment_amount: 0 });
    assert.equal(paid.status, 400, 'paid class rejects $0');
    const paidCheck = await api('POST', '/api/register', { first_name: 'P', email: `p.${unique}@example.com`, course_id: courseId, payment_amount: 100, dry_run: true });
    assert.equal(paidCheck.body.free, false);

    // Free class full: joining the waitlist works with a $0 amount; a paid class still needs one
    const wl = await api('POST', '/api/waitlist', { first_name: 'Wait', email: `wait.${unique}@example.com`, course_id: freeId, payment_amount: 0 });
    assert.equal(wl.status, 200, JSON.stringify(wl.body));
    const wlPaid = await api('POST', '/api/waitlist', { first_name: 'Wait', email: `waitp.${unique}@example.com`, course_id: courseId, payment_amount: 0 });
    assert.equal(wlPaid.status, 400, 'paid class waitlist still needs an amount');
});

test('free class checkout never opens the Venmo screen', async () => {
    const js = await (await fetch(`${BASE}/js/registration.js`)).text();
    assert.ok(js.includes('if (this.registrationData.free) { this.showFreeConfirm(); return; }'), 'free skips Venmo');
    assert.ok(js.includes("free ? 'Free'"), 'form shows Free instead of $0');
});

test('waitlist screen is rebuilt for each person and hidden when switching email', async () => {
    const js = await (await fetch(`${BASE}/js/email-profile-registration.js`)).text();
    assert.ok(js.includes("'courseSelection',\n            'waitlistSuccessSection'"), 'hidden with the other screens');
    assert.ok(js.includes('Built fresh every time'), 'not reused with old details');
});

test('closed registration is enforced', async () => {
    await api('PUT', '/api/settings', { registration_open: 'false' }, { admin: true });
    const res = await api('POST', '/api/register', {
        first_name: 'Late', email: `late.${unique}@example.com`,
        course_id: courseId, payment_amount: 100
    });
    assert.equal(res.status, 400);
    await api('PUT', '/api/settings', { registration_open: 'true' }, { admin: true });
});

test('admin creates a drop-in with two classes and a crew practice', async () => {
    const slot = (name, date) => ({
        slot_name: name, difficulty_level: 'All Levels', capacity: 20,
        practice_date: date, start_time: '18:00', end_time: '19:30',
        location: 'Test Studio', pricing: { drop_in: 25 }
    });
    const dropIn = await api('POST', '/api/courses', {
        name: `Smoke Drop-in ${unique}`, course_type: 'drop_in',
        slots: [slot('Class 1', '2030-02-01'), slot('Class 2', '2030-02-08')]
    }, { admin: true });
    assert.equal(dropIn.status, 200, JSON.stringify(dropIn.body));

    const crew = await api('POST', '/api/courses', {
        name: `Smoke Crew Practice ${unique}`, course_type: 'crew_practice',
        slots: [slot('Practice', '2030-02-02')]
    }, { admin: true });
    assert.equal(crew.status, 200, JSON.stringify(crew.body));

    const crewTwoSlots = await api('POST', '/api/courses', {
        name: `Smoke Crew Practice Bad ${unique}`, course_type: 'crew_practice',
        slots: [slot('A', '2030-02-02'), slot('B', '2030-02-09')]
    }, { admin: true });
    assert.equal(crewTwoSlots.status, 400, 'crew practice limited to one class');
});

test('crew practice with several dates: student picks practices and pays per practice', async () => {
    const dates = ['2030-04-04', '2030-04-11', '2030-04-18'];
    const created = await api('POST', '/api/courses', {
        name: `Smoke Crew Multi ${unique}`, course_type: 'crew_practice', required_student_type: 'any',
        session_dates: dates,
        slots: [{ slot_name: 'Practice', difficulty_level: 'All Levels', capacity: 100, practice_date: dates[0],
                  start_time: '19:00', end_time: '21:00', location: 'Test Studio', pricing: { drop_in: 30, full_package: 90 } }]
    }, { admin: true });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const id = created.body.courseId;

    const course = (await api('GET', '/api/courses?active_only=true&include_crew=true')).body.find((c) => Number(c.id) === Number(id));
    assert.deepEqual(JSON.parse(course.session_dates), dates, 'all 3 practice dates stored');

    const two = await api('POST', '/api/register', {
        first_name: 'Crew', last_name: 'Two', email: `crew2.${unique}@example.com`, course_id: id,
        payment_amount: 1, registration_type: 'per-date', selected_dates: [dates[0], dates[2]]
    });
    assert.equal(two.status, 200, JSON.stringify(two.body));
    assert.equal(two.body.payment_amount, 60, '2 practices x $30');

    const one = await api('POST', '/api/register', {
        first_name: 'Crew', last_name: 'One', email: `crew1.${unique}@example.com`, course_id: id,
        payment_amount: 1, registration_type: 'per-date', selected_dates: [dates[1]]
    });
    assert.equal(one.status, 200, JSON.stringify(one.body));
    assert.equal(one.body.payment_amount, 30, '1 practice x $30');
});

test('crew-only classes stay off the home page; /crew link opens the crew register page', async () => {
    const home = await (await fetch(`${BASE}/js/home.js`)).text();
    assert.ok(!home.includes('include_crew=true'), 'home page asks only for classes open to all');
    const crew = await fetch(`${BASE}/crew`);
    assert.equal(crew.status, 200);
    const crewHtml = await crew.text();
    assert.match(crewHtml, /og:title" content="Dreamers Dance Crew/, 'crew link has its own WhatsApp preview');
    assert.match(crewHtml, /email-profile\.html\?crew=1/, 'page switches to crew mode');
    const reg = await (await fetch(`${BASE}/js/email-profile-registration.js`)).text();
    assert.ok(reg.includes('crewMode'), 'register page knows the crew link');
    const pay = await (await fetch(`${BASE}/js/registration.js`)).text();
    assert.ok(pay.includes('student_email='), 'payment page asks for the student\'s own class list, so crew classes are found');
});

test('class fields: dates, instructor, style, crew-only and per-date fees', async () => {
    const dates = ['2030-03-05', '2030-03-12', '2030-03-19', '2030-03-26'];
    const created = await api('POST', '/api/courses', {
        name: `Smoke Series ${unique}`, course_type: 'multi-week',
        song_name: 'House', instructor: 'Goutham', required_student_type: 'any',
        session_dates: [dates[2], dates[0], dates[1], dates[3], dates[0]],   // unsorted + duplicate on purpose
        slots: [{ slot_name: 'Main Session', difficulty_level: 'All Levels', capacity: 20, day_of_week: 'Tuesday',
                  start_time: '18:15', end_time: '19:30', location: 'Test Studio', pricing: { full_package: 80, drop_in: 30 } }]
    }, { admin: true });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const id = created.body.courseId;

    const list = await api('GET', '/api/courses?active_only=true&include_crew=true');
    const course = list.body.find((c) => Number(c.id) === Number(id));
    assert.ok(course, 'new class listed');
    assert.deepEqual(JSON.parse(course.session_dates), dates, 'dates stored sorted and de-duplicated');
    assert.equal(course.instructor, 'Goutham');
    assert.equal(course.song_name, 'House');
    assert.equal(Number(course.full_course_price), 80);
    assert.equal(Number(course.per_class_price), 30);

    // Student picks 2 of the 4 dates: server works out 2 x $30 regardless of what the browser says
    const email = `dates.${unique}@example.com`;
    const reg = await api('POST', '/api/register', {
        first_name: 'Date', last_name: 'Picker', email, course_id: id,
        payment_amount: 1, registration_type: 'per-date', selected_dates: [dates[0], dates[2]]
    });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    assert.equal(reg.body.payment_amount, 60);

    const bad = await api('POST', '/api/register', {
        first_name: 'Date', email: `bad.${unique}@example.com`, course_id: id,
        payment_amount: 30, selected_dates: ['2031-01-01']
    });
    assert.equal(bad.status, 400, 'a date outside the class is rejected');

    const regs = await api('GET', '/api/admin/registrations', null, { admin: true });
    const rows = Array.isArray(regs.body) ? regs.body : (regs.body.registrations || []);
    const mine = rows.find((r) => Number(r.id) === Number(reg.body.registrationId));
    assert.deepEqual(JSON.parse(mine.selected_dates), [dates[0], dates[2]]);
    assert.equal(Number(mine.payment_amount), 60);

    // Edit: mark crew-only and drop a date
    const upd = await api('PUT', `/api/courses/${id}`, { required_student_type: 'crew_member', session_dates: dates.slice(0, 3) }, { admin: true });
    assert.equal(upd.status, 200, JSON.stringify(upd.body));
    const general = await api('GET', '/api/courses?active_only=true');
    assert.ok(!general.body.some((c) => Number(c.id) === Number(id)), 'crew-only class hidden from the general list');
    const all = await api('GET', '/api/courses?active_only=true&include_crew=true');
    const edited = all.body.find((c) => Number(c.id) === Number(id));
    assert.equal(edited.required_student_type, 'crew_member');
    assert.equal(JSON.parse(edited.session_dates).length, 3);
});

test('combos: admin bundles classes; one checkout registers and confirms all of them', async () => {
    const mk = async (name, start, fee) => {
        const r = await api('POST', '/api/courses', {
            name: `${name} ${unique}`, course_type: 'multi-week', song_name: 'House', instructor: 'Goutham',
            session_dates: ['2030-05-07', '2030-05-14', '2030-05-21'],
            slots: [{ slot_name: 'Main Session', difficulty_level: 'All Levels', capacity: 10, day_of_week: 'Tuesday',
                      start_time: start, end_time: '21:00', location: 'Test Studio', pricing: { full_package: fee } }]
        }, { admin: true });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        return r.body.courseId;
    };
    const l1 = await mk('Combo L1', '18:15', 80);
    const l2 = await mk('Combo L2', '19:30', 100);

    assert.equal((await api('POST', '/api/combos', { name: 'x', price: 150, course_ids: [l1] })).status, 401, 'admin only');
    const bad = await api('POST', '/api/combos', { name: 'Too small', price: 150, course_ids: [l1] }, { admin: true });
    assert.equal(bad.status, 400, 'needs at least 2 classes');

    const created = await api('POST', '/api/combos', { name: `Level 1 + 2 ${unique}`, price: 150, course_ids: [l1, l2] }, { admin: true });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const combo = created.body;
    assert.equal(combo.regular_total, 180);
    assert.equal(combo.savings, 30);

    const pub = await api('GET', '/api/combos');
    const listed = pub.body.find((c) => c.id === combo.id);
    assert.ok(listed, 'combo listed for students');
    assert.equal(listed.classes.length, 2);
    assert.ok(listed.classes[0].slots[0].start_time, 'class details included');

    // Student checks out once: a registration in each class, price split, same group
    const email = `combo.${unique}@example.com`;
    const reg = await api('POST', '/api/register-combo', { email, first_name: 'Combo', last_name: 'Student', combo_id: combo.id });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    assert.equal(reg.body.payment_amount, 150);
    assert.equal(reg.body.registrationIds.length, 2);

    // Trying again replaces the unpaid registrations instead of duplicating them
    const again = await api('POST', '/api/register-combo', { email, first_name: 'Combo', combo_id: combo.id });
    assert.equal(again.status, 200, JSON.stringify(again.body));

    const mineNow = async () => {
        const regs = await api('GET', '/api/admin/registrations', null, { admin: true });
        return regs.body.filter((r) => r.email === email);
    };
    let mine = await mineNow();
    assert.equal(mine.length, 2, 'one registration per class, no duplicates');
    assert.equal(mine.reduce((sum, r) => sum + Number(r.payment_amount), 0), 150, 'combo price split across classes');
    assert.ok(mine.every((r) => r.combo_name === combo.name));

    // Confirming one confirms the whole combo; cancelling one cancels both
    const confirm = await api('PUT', `/api/admin/registrations/${again.body.registrationId}/confirm-payment`, {}, { admin: true });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
    mine = await mineNow();
    assert.ok(mine.every((r) => r.payment_status === 'completed'), 'both classes paid');

    const cancel = await api('PUT', `/api/admin/registrations/${again.body.registrationIds[1]}/cancel`, { reason: 'test' }, { admin: true });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    mine = await mineNow();
    assert.ok(mine.every((r) => r.payment_status === 'canceled'), 'both classes canceled');

    // Turned off: hidden from students; can't be deleted once used
    await api('PUT', `/api/combos/${combo.id}`, { is_active: false }, { admin: true });
    assert.ok(!(await api('GET', '/api/combos')).body.some((c) => c.id === combo.id), 'turned-off combo hidden');
    assert.equal((await api('DELETE', `/api/combos/${combo.id}`, null, { admin: true })).status, 400);
});

test('registration pages use the GouMo design system', async () => {
    for (const page of ['/email-profile.html?course=1', '/index-registration.html']) {
        const html = await fetch(BASE + page).then((r) => r.text());
        assert.match(html, /\/css\/site\.css/, `${page} links site.css`);
        assert.match(html, /\/css\/registration\.css/, `${page} links registration.css`);
        assert.doesNotMatch(html, /css\/styles\.css/, `${page} no longer uses the old stylesheet`);
    }
    const css = await fetch(BASE + '/css/registration.css');
    assert.equal(css.status, 200);
});

test('public class list can include crew-only classes', async () => {
    const all = await api('GET', '/api/courses?active_only=true&include_crew=true');
    assert.equal(all.status, 200);
    assert.ok(Array.isArray(all.body));
    const general = await api('GET', '/api/courses?active_only=true');
    assert.ok(all.body.length >= general.body.length, 'include_crew lists at least as many classes');
});

test('waitlist: student joins and admin sees them', async () => {
    const email = `waitlist.${unique}@example.com`;
    const join = await api('POST', '/api/waitlist', {
        first_name: 'Wait', last_name: 'Lister', email, course_id: courseId, payment_amount: 100
    });
    assert.equal(join.status, 200, JSON.stringify(join.body));

    const list = await api('GET', `/api/admin/waitlists?course_id=${courseId}`, null, { admin: true });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const rows = Array.isArray(list.body) ? list.body : [];
    assert.ok(rows.length >= 1, 'waitlist entry listed for admin');
});

test('admin can save payment settings', async () => {
    const res = await api('PUT', '/api/settings', {
        venmo_username: 'test-venmo', zelle_recipient_name: 'Test Name', zelle_phone: '5555550199'
    }, { admin: true });
    assert.equal(res.status, 200);
    const settings = await api('GET', '/api/settings');
    assert.equal(settings.body.venmo_username, 'test-venmo');
    assert.equal(settings.body.zelle_phone, '5555550199');
});

test('admin students list, crew toggle and payment method', async () => {
    assert.equal((await api('GET', '/api/admin/students')).status, 401, 'admin only');

    const cls = await api('POST', '/api/courses', {
        name: `Students Test ${unique}`, course_type: 'multi-week', session_dates: ['2030-06-02', '2030-06-09', '2030-06-16'],
        slots: [{ slot_name: 'Main Session', difficulty_level: 'All Levels', capacity: 10, day_of_week: 'Tuesday',
                  start_time: '18:00', end_time: '19:00', location: 'Test Studio', pricing: { full_package: 100 } }]
    }, { admin: true });
    assert.equal(cls.status, 200, JSON.stringify(cls.body));
    const email = `asha.${unique}@example.com`;
    const reg = await api('POST', '/api/register', {
        first_name: 'Asha', last_name: 'Student', email, course_id: cls.body.courseId, payment_amount: 100, payment_method: 'zelle'
    });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));

    let list = await api('GET', '/api/admin/students', null, { admin: true });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    let me = list.body.find((s) => s.email === email);
    assert.ok(me, 'student listed');
    assert.equal(me.pending_classes, 1);
    assert.equal(me.paid_classes, 0);

    const regs = await api('GET', '/api/registrations', null, { admin: true });
    assert.equal(regs.body.find((r) => Number(r.id) === Number(reg.body.registrationId)).payment_method, 'Zelle', 'chosen payment method recorded');

    const confirm = await api('PUT', `/api/admin/registrations/${reg.body.registrationId}/confirm-payment`, {}, { admin: true });
    assert.equal(confirm.status, 200);
    const after = await api('GET', '/api/registrations', null, { admin: true });
    assert.equal(after.body.find((r) => Number(r.id) === Number(reg.body.registrationId)).payment_method, 'Zelle', 'confirming keeps Zelle');

    const crew = await api('PUT', `/api/admin/students/${me.id}/classify`, { student_type: 'crew_member' }, { admin: true });
    assert.equal(crew.status, 200, JSON.stringify(crew.body));
    list = await api('GET', '/api/admin/students', null, { admin: true });
    me = list.body.find((s) => s.email === email);
    assert.equal(me.student_type, 'crew_member');
    assert.equal(me.paid_classes, 1);
});

test('admin page uses the GouMo design system', async () => {
    const res = await fetch(`${BASE}/admin`);
    const html = await res.text();
    assert.ok(html.includes('/css/admin.css'), 'new admin stylesheet');
    assert.ok(!html.includes('admin-styles.css'), 'old stylesheet gone');
    assert.ok(!html.includes('reportsSection'), 'reports merged into the dashboard');
    for (const id of ['classReport', 'pendingList', 'studentsList', 'registrationsTable']) {
        assert.ok(html.includes(`id="${id}"`), `${id} present`);
    }
});

test('checkout saves nothing until "I\'ve sent the payment"; per-class registration switch', async () => {
    const cls = await api('POST', '/api/courses', {
        name: `Switch Test ${unique}`, course_type: 'multi-week', session_dates: ['2030-07-07', '2030-07-14', '2030-07-21'],
        slots: [{ slot_name: 'Main Session', difficulty_level: 'All Levels', capacity: 10, day_of_week: 'Tuesday',
                  start_time: '18:00', end_time: '19:00', location: 'Test Studio', pricing: { full_package: 90 } }]
    }, { admin: true });
    assert.equal(cls.status, 200, JSON.stringify(cls.body));
    const id = cls.body.courseId;
    const email = `checkout.${unique}@example.com`;
    const body = { first_name: 'Check', last_name: 'Out', email, course_id: id, payment_amount: 90, payment_method: 'venmo' };

    // Check only: amount comes back, nothing is saved
    const check = await api('POST', '/api/register', { ...body, dry_run: true });
    assert.equal(check.status, 200, JSON.stringify(check.body));
    assert.equal(check.body.payment_amount, 90);
    assert.ok(!check.body.registrationId);
    const before = await api('GET', '/api/registrations', null, { admin: true });
    assert.ok(!before.body.some((r) => r.email === email), 'no registration saved by the check');

    // Payment details work without a registration number
    const venmo = await api('POST', '/api/generate-venmo-link', { amount: 90, courseId: id, studentName: 'Check Out' });
    assert.equal(venmo.status, 200, JSON.stringify(venmo.body));
    assert.ok(venmo.body.paymentNote.includes(`Switch Test ${unique}`) && venmo.body.paymentNote.includes('Check Out'));
    const zelle = await api('POST', '/api/generate-zelle-payment', { amount: 90, courseId: id, studentName: 'Check Out' });
    assert.equal(zelle.status, 200, JSON.stringify(zelle.body));

    // Tapping "I've sent the payment" saves it
    const saved = await api('POST', '/api/register', body);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.ok(saved.body.registrationId);

    // Admin closes registration for just this class
    assert.equal((await api('PUT', `/api/courses/${id}/registration-open`, { open: false })).status, 401, 'admin only');
    const close = await api('PUT', `/api/courses/${id}/registration-open`, { open: false }, { admin: true });
    assert.equal(close.status, 200, JSON.stringify(close.body));
    const list = await api('GET', '/api/courses?active_only=true&include_crew=true');
    const listed = list.body.find((c) => Number(c.id) === Number(id));
    assert.ok(listed, 'closed class still listed');
    assert.ok(listed.registration_open === false || listed.registration_open === 0, 'listed as closed');
    const blocked = await api('POST', '/api/register', { ...body, email: `late2.${unique}@example.com`, dry_run: true });
    assert.equal(blocked.status, 400);
    assert.ok(blocked.body.registration_closed);

    // A combo containing a closed class is hidden and can't be booked
    const other = await api('POST', '/api/courses', {
        name: `Switch Other ${unique}`, course_type: 'multi-week', session_dates: ['2030-07-08', '2030-07-15', '2030-07-22'],
        slots: [{ slot_name: 'Main Session', difficulty_level: 'All Levels', capacity: 10, day_of_week: 'Wednesday',
                  start_time: '18:00', end_time: '19:00', location: 'Test Studio', pricing: { full_package: 90 } }]
    }, { admin: true });
    const combo = await api('POST', '/api/combos', { name: `Switch Combo ${unique}`, price: 150, course_ids: [id, other.body.courseId] }, { admin: true });
    assert.equal(combo.status, 200, JSON.stringify(combo.body));
    assert.ok(!(await api('GET', '/api/combos')).body.some((c) => c.id === combo.body.id), 'combo hidden while a class is closed');
    const comboTry = await api('POST', '/api/register-combo', { email: `combo2.${unique}@example.com`, combo_id: combo.body.id, dry_run: true });
    assert.equal(comboTry.status, 400);

    // Reopen
    await api('PUT', `/api/courses/${id}/registration-open`, { open: true }, { admin: true });
    assert.ok((await api('GET', '/api/combos')).body.some((c) => c.id === combo.body.id), 'combo back once reopened');
});

test('admin email status and test email report clearly', async () => {
    assert.equal((await api('GET', '/api/admin/email-status')).status, 401, 'admin only');
    const st = await api('GET', '/api/admin/email-status', null, { admin: true });
    assert.equal(st.status, 200, JSON.stringify(st.body));
    assert.ok(['Gmail API', 'Gmail SMTP', 'not configured'].includes(st.body.method), st.body.method);
    const sent = await api('POST', '/api/admin/send-test-email', { to: 'nobody@example.com' }, { admin: true });
    assert.equal(sent.status, 200);
    if (st.body.method === 'not configured') assert.equal(sent.body.success, false, 'no email set up in CI, so it reports why');
    assert.ok(sent.body.method, 'reports which method it tried');
});

test('privacy page is served', async () => {
    const res = await fetch(`${BASE}/privacy`);
    assert.equal(res.status, 200);
    assert.ok((await res.text()).includes('Privacy'));
});

test('student profiles: admin history and notes; student "My classes" page', async () => {
    const cls = await api('POST', '/api/courses', {
        name: `Profile Test ${unique}`, course_type: 'multi-week', session_dates: ['2030-08-04', '2030-08-11', '2030-08-18'],
        slots: [{ slot_name: 'Main Session', difficulty_level: 'All Levels', capacity: 10, day_of_week: 'Tuesday',
                  start_time: '18:00', end_time: '19:00', location: 'Profile Studio', pricing: { full_package: 70 } }]
    }, { admin: true });
    assert.equal(cls.status, 200, JSON.stringify(cls.body));
    const email = `profile.${unique}@example.com`;
    const reg = await api('POST', '/api/register', { first_name: 'Pro', last_name: 'File', email, course_id: cls.body.courseId, payment_amount: 70 });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    await api('PUT', `/api/admin/registrations/${reg.body.registrationId}/confirm-payment`, {}, { admin: true });

    const students = await api('GET', '/api/admin/students', null, { admin: true });
    const me = students.body.find((s) => s.email === email);
    assert.equal((await api('GET', `/api/admin/students/${me.id}`)).status, 401, 'admin only');
    const prof = await api('GET', `/api/admin/students/${me.id}`, null, { admin: true });
    assert.equal(prof.status, 200, JSON.stringify(prof.body));
    assert.equal(prof.body.totals.classes_paid, 1);
    assert.equal(prof.body.totals.amount_paid, 70);
    assert.equal(prof.body.registrations[0].slots[0].location, 'Profile Studio');

    assert.equal((await api('PUT', `/api/admin/students/${me.id}/notes`, { notes: 'x' })).status, 401);
    const notes = await api('PUT', `/api/admin/students/${me.id}/notes`, { notes: 'Strong footwork' }, { admin: true });
    assert.equal(notes.status, 200);
    assert.equal((await api('GET', `/api/admin/students/${me.id}`, null, { admin: true })).body.student.admin_notes, 'Strong footwork');

    // Student page: own classes, never the admin notes
    const mine = await api('POST', '/api/my/profile', { email: email.toUpperCase() });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.registrations.length, 1);
    assert.equal(mine.body.registrations[0].payment_status, 'completed');
    assert.ok(!('admin_notes' in mine.body.student), 'notes stay private');
    assert.equal((await api('POST', '/api/my/profile', { email: `nobody.${unique}@example.com` })).status, 404);

    const upd = await api('PUT', '/api/my/profile', { email, first_name: 'Prof', last_name: 'Ile', instagram_handle: '@prof.dances', dance_experience: 'advanced' });
    assert.equal(upd.status, 200, JSON.stringify(upd.body));
    const after = await api('POST', '/api/my/profile', { email });
    assert.equal(after.body.student.first_name, 'Prof');
    assert.equal(after.body.student.instagram_handle, 'prof.dances');

    const page = await fetch(`${BASE}/my`);
    assert.equal(page.status, 200);

    // Crew member: crew practice is counted apart from regular classes
    await api('PUT', `/api/admin/students/${me.id}/classify`, { student_type: 'crew_member' }, { admin: true });
    const crew = await api('POST', '/api/courses', {
        name: `Profile Crew ${unique}`, course_type: 'crew_practice', required_student_type: 'crew_member', session_dates: ['2030-08-09'],
        slots: [{ slot_name: 'Main Session', difficulty_level: 'All Levels', capacity: 15, day_of_week: 'Sunday', practice_date: '2030-08-09',
                  start_time: '17:00', end_time: '19:00', location: 'Profile Studio', pricing: { full_package: 15, drop_in: 15 } }]
    }, { admin: true });
    assert.equal(crew.status, 200, JSON.stringify(crew.body));
    const creg = await api('POST', '/api/register', { first_name: 'Prof', email, course_id: crew.body.courseId, payment_amount: 15 });
    assert.equal(creg.status, 200, JSON.stringify(creg.body));
    await api('PUT', `/api/admin/registrations/${creg.body.registrationId}/confirm-payment`, {}, { admin: true });
    const totals = (await api('POST', '/api/my/profile', { email })).body.totals;
    assert.equal(totals.crew_practices, 1);
    assert.equal(totals.regular_classes, 1);
    assert.equal(totals.classes_paid, 2);
});

test('student navigation: back to classes and old account links', async () => {
    const checkout = await (await fetch(`${BASE}/index-registration.html`)).text();
    assert.ok(checkout.includes("'/#classes'"), 'Back to classes goes to the home class list');
    const signIn = await (await fetch(`${BASE}/email-profile.html`)).text();
    assert.ok(signIn.includes("replace('/my')"), 'old My registrations link goes to /my');
});

test('pages are never served from an old cached copy', async () => {
    for (const url of ['/', '/my', '/email-profile.html', '/index-registration.html', '/admin']) {
        const res = await fetch(`${BASE}${url}`);
        assert.match(res.headers.get('cache-control') || '', /no-cache/, `${url} should not be cached`);
    }
});

test('student cleanup: bulk hide/restore/type, test accounts, data check', async () => {
    const mkClass = async (name, capacity) => {
        const r = await api('POST', '/api/courses', {
            name: `${name} ${unique}`, course_type: 'multi-week', session_dates: ['2030-09-01', '2030-09-08', '2030-09-15'],
            slots: [{ slot_name: 'Main Session', difficulty_level: 'All Levels', capacity, day_of_week: 'Tuesday',
                      start_time: '18:00', end_time: '19:00', location: 'Cleanup Studio', pricing: { full_package: 50 } }]
        }, { admin: true });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        return r.body.courseId;
    };
    const tiny = await mkClass('Cleanup Tiny', 1);
    const findStudent = async (email) => (await api('GET', '/api/admin/students', null, { admin: true })).body.find((s) => s.email === email);

    // A normal student fills the only spot
    const a = `clean.a.${unique}@example.com`;
    const ra = await api('POST', '/api/register', { first_name: 'Ann', email: a, course_id: tiny, payment_amount: 50 });
    await api('PUT', `/api/admin/registrations/${ra.body.registrationId}/confirm-payment`, {}, { admin: true });
    const sa = await findStudent(a);

    // Bulk: make crew, hide, restore
    assert.equal((await api('POST', '/api/admin/students/bulk', { ids: [sa.id], action: 'make_crew' })).status, 401, 'admin only');
    assert.equal((await api('POST', '/api/admin/students/bulk', { ids: [sa.id], action: 'make_crew' }, { admin: true })).status, 200);
    assert.equal((await findStudent(a)).student_type, 'crew_member');
    await api('POST', '/api/admin/students/bulk', { ids: [sa.id], action: 'archive' }, { admin: true });
    assert.ok((await findStudent(a)).archived_at, 'hidden');
    const stillPaid = (await api('GET', '/api/registrations', null, { admin: true })).body.find((r) => Number(r.id) === Number(ra.body.registrationId));
    assert.equal(stillPaid.payment_status, 'completed', 'hiding keeps registrations');
    await api('POST', '/api/admin/students/bulk', { ids: [sa.id], action: 'restore' }, { admin: true });
    assert.ok(!(await findStudent(a)).archived_at, 'restored');

    // Test account: can register when full and closed; doesn't use up spots
    const t = `clean.tester.${unique}@example.com`;
    const blocked = await api('POST', '/api/register', { first_name: 'Tess', email: t, course_id: tiny, payment_amount: 50 });
    assert.equal(blocked.status, 400, 'class is full for a normal account');
    const other = await mkClass('Cleanup Other', 5);
    await api('POST', '/api/register', { first_name: 'Tess', email: t, course_id: other, payment_amount: 50 });
    const st = await findStudent(t);
    assert.equal((await api('PUT', `/api/admin/students/${st.id}/tester`, { is_tester: true }, { admin: true })).status, 200);
    await api('PUT', `/api/courses/${tiny}/registration-open`, { open: false }, { admin: true });
    const testerReg = await api('POST', '/api/register', { first_name: 'Tess', email: t, course_id: tiny, payment_amount: 50 });
    assert.equal(testerReg.status, 200, JSON.stringify(testerReg.body));
    await api('PUT', `/api/admin/registrations/${testerReg.body.registrationId}/confirm-payment`, {}, { admin: true });
    const regs = (await api('GET', '/api/registrations', null, { admin: true })).body.filter((r) => r.email === t);
    assert.ok(regs.length >= 2 && regs.every((r) => r.is_test === true || r.is_test === 1), 'all tester registrations flagged');
    await api('PUT', `/api/courses/${tiny}/registration-open`, { open: true }, { admin: true });

    // Tester can switch its own type; others can't
    assert.equal((await api('PUT', '/api/my/tester-type', { email: t, student_type: 'crew_member' })).status, 200);
    assert.equal((await api('PUT', '/api/my/tester-type', { email: a, student_type: 'general' })).status, 403);
    const mine = await api('POST', '/api/my/profile', { email: t });
    assert.ok(mine.body.student.is_tester === true || mine.body.student.is_tester === 1);

    // Reset test data
    const reset = await api('DELETE', `/api/admin/students/${st.id}/test-data`, null, { admin: true });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.ok(reset.body.removed >= 2);
    assert.equal((await api('DELETE', `/api/admin/students/${sa.id}/test-data`, null, { admin: true })).status, 400, 'only test accounts');

    // Data check: the same person saved twice (email case differs) gets merged
    const dupLower = `clean.dup.${unique}@example.com`;
    await api('POST', '/api/register', { first_name: 'Dup', email: dupLower, course_id: other, payment_amount: 50 });
    const third = await mkClass('Cleanup Third', 5);
    const dupReg = await api('POST', '/api/register', { first_name: 'Dup', email: dupLower.toUpperCase(), course_id: third, payment_amount: 50 });
    assert.equal(dupReg.status, 200, JSON.stringify(dupReg.body));
    const check = await api('GET', '/api/admin/data-check', null, { admin: true });
    assert.equal(check.status, 200, JSON.stringify(check.body));
    assert.ok(check.body.duplicate_students.some((g) => g.email === dupLower), 'duplicate found');
    const merge = await api('POST', '/api/admin/data-check/merge-duplicates', {}, { admin: true });
    assert.equal(merge.status, 200);
    const after = await api('GET', '/api/admin/data-check', null, { admin: true });
    assert.ok(!after.body.duplicate_students.some((g) => g.email === dupLower), 'merged');
    const keeper = (await api('GET', '/api/admin/students', null, { admin: true })).body.find((s) => s.email === dupLower && !s.archived_at);
    assert.equal((await api('GET', `/api/admin/students/${keeper.id}`, null, { admin: true })).body.registrations.length, 2, 'classes moved to one profile');
});

test('admin works as a home-screen app and stays signed in', async () => {
    const manifest = await fetch(`${BASE}/admin-manifest.webmanifest`);
    assert.equal(manifest.status, 200);
    const m = JSON.parse(await manifest.text());
    assert.equal(m.start_url, '/admin');
    assert.equal(m.display, 'standalone');
    const html = await (await fetch(`${BASE}/admin`)).text();
    assert.ok(html.includes('apple-touch-icon') && html.includes('apple-mobile-web-app-capable'));
    assert.equal((await fetch(`${BASE}/images/admin-icon-180.png`)).status, 200);
    // The signed-in session (from the login at the start) is kept in the database
    const status = await api('GET', '/api/admin/status', null, { admin: true });
    assert.equal(status.status, 200);
    assert.ok(status.body.authenticated, 'still signed in through the database session store');
});

test('waitlist: admin cancels a paid spot, next student is offered it and can claim it', async () => {
    const cls = await api('POST', '/api/courses', {
        name: `Waitlist Flow ${unique}`, course_type: 'multi-week', session_dates: ['2030-10-06', '2030-10-13', '2030-10-20'],
        slots: [{ slot_name: 'Main Session', difficulty_level: 'All Levels', capacity: 1, day_of_week: 'Tuesday',
                  start_time: '18:00', end_time: '19:00', location: 'Waitlist Studio', pricing: { full_package: 60 } }]
    }, { admin: true });
    assert.equal(cls.status, 200, JSON.stringify(cls.body));
    const id = cls.body.courseId;
    const a = `wl.a.${unique}@example.com`, b = `wl.b.${unique}@example.com`, c = `wl.c.${unique}@example.com`;

    const ra = await api('POST', '/api/register', { first_name: 'Ava', email: a, course_id: id, payment_amount: 60 });
    await api('PUT', `/api/admin/registrations/${ra.body.registrationId}/confirm-payment`, {}, { admin: true });
    const full = await api('POST', '/api/register', { first_name: 'Ben', email: b, course_id: id, payment_amount: 60 });
    assert.equal(full.status, 400);
    assert.ok(full.body.course_full, 'class is full');
    const join = await api('POST', '/api/waitlist', { first_name: 'Ben', email: b, course_id: id, payment_amount: 60 });
    assert.equal(join.status, 200, JSON.stringify(join.body));
    await api('POST', '/api/waitlist', { first_name: 'Cat', email: c, course_id: id, payment_amount: 60 });

    // Admin cancels the paid registration: Ben (first in line) is offered the spot
    const cancel = await api('PUT', `/api/admin/registrations/${ra.body.registrationId}/cancel`, { reason: 'test' }, { admin: true });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    assert.equal(cancel.body.waitlist_offers.length, 1);
    assert.equal(cancel.body.waitlist_offers[0].email, b, 'offered in order');
    const token = cancel.body.waitlist_offers[0].registration_url.split('/waitlist-register/')[1];

    // The spot is held: Cat can't take it
    const held = await api('POST', '/api/register', { first_name: 'Cat', email: c, course_id: id, payment_amount: 60, dry_run: true });
    assert.equal(held.status, 400, 'held spot is not free');

    // The email link opens registration for that class
    const link = await fetch(`${BASE}/waitlist-register/${token}`, { redirect: 'manual' });
    assert.equal(link.status, 302);
    assert.ok(link.headers.get('location').includes(`course=${id}`));
    assert.ok(link.headers.get('location').includes(`for=${encodeURIComponent(b)}`), 'link signs in as the person the spot is held for');
    assert.equal((await fetch(`${BASE}/waitlist-register/not-a-real-token`)).status, 410, 'bad or expired links get a friendly page');

    // Ben claims it with the link; someone else can't use his link
    assert.equal((await api('POST', '/api/register', { first_name: 'Cat', email: c, course_id: id, payment_amount: 60, waitlist_token: token })).status, 400);
    const claim = await api('POST', '/api/register', { first_name: 'Ben', email: b, course_id: id, payment_amount: 60, waitlist_token: token });
    assert.equal(claim.status, 200, JSON.stringify(claim.body));

    const lists = await api('GET', `/api/admin/waitlists?course_id=${id}`, null, { admin: true });
    const entries = Array.isArray(lists.body) ? lists.body : (lists.body.waitlists || []);
    const ben = entries.find((e) => e.email === b);
    assert.equal(ben.status, 'registered', 'admin sees Ben registered from the waitlist');
    assert.equal(entries.find((e) => e.email === c).status, 'active', 'Cat still waiting');
});

test('lite admin: approved helpers sign in, see recent classes, accept/cancel, download CSV', async () => {
    const helper = `Helper.${unique}@Example.com`;
    let cookie = '';
    const as = async (method, url, body) => {
        const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
        const text = await res.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
        const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
        return { status: res.status, body: json, text };
    };

    assert.equal((await fetch(`${BASE}/admin-lite`)).status, 200, 'page loads');

    // Only approved emails get in
    assert.equal((await as('POST', '/api/lite/check-email', { email: helper })).status, 403);
    assert.equal((await api('POST', '/api/admin/team-members', { email: helper })).status, 401, 'approving needs the admin');
    const approve = await api('POST', '/api/admin/team-members', { email: helper }, { admin: true });
    assert.equal(approve.status, 200);
    assert.equal(typeof approve.body.invite_sent, 'boolean', 'says whether the invite email went out');
    assert.equal((await api('POST', '/api/admin/team-members', { email: helper.toLowerCase() }, { admin: true })).status, 409);
    const check = await as('POST', '/api/lite/check-email', { email: helper.toLowerCase() });
    assert.equal(check.status, 200); assert.equal(check.body.needs_password, true);

    // First time: choose a password (once)
    assert.equal((await as('POST', '/api/lite/set-password', { email: helper, password: 'short' })).status, 400);
    assert.equal((await as('POST', '/api/lite/set-password', { email: helper, password: 'helper-pass-1' })).status, 200);
    assert.equal((await as('POST', '/api/lite/set-password', { email: helper, password: 'someone-else' })).status, 409, 'cannot be set twice');
    await as('POST', '/api/lite/logout'); cookie = '';
    assert.equal((await as('GET', '/api/lite/status')).status, 401);
    assert.equal((await as('POST', '/api/lite/login', { email: helper, password: 'wrong-password' })).status, 401);
    assert.equal((await as('POST', '/api/lite/login', { email: helper, password: 'helper-pass-1' })).status, 200);

    // Classes: open, crew practice, closed just now, closed 10 days ago
    const mk = async (name, extra = {}) => (await api('POST', '/api/courses', {
        name: `${name} ${unique}`, course_type: 'multi-week', session_dates: ['2030-11-03', '2030-11-10', '2030-11-17'],
        slots: [{ slot_name: 'Main', difficulty_level: 'All Levels', capacity: 10, start_time: '18:00', end_time: '19:00', location: 'Lite Studio', pricing: { full_package: 60 } }],
        ...extra
    }, { admin: true })).body.courseId;
    const openId = await mk('Lite Open');
    const crewId = await mk('Lite Crew', { course_type: 'crew_practice', required_student_type: 'crew_member', session_dates: ['2030-11-04'],
        slots: [{ slot_name: 'Practice', difficulty_level: 'All Levels', capacity: 50, start_time: '18:00', end_time: '20:00', location: 'Lite Studio', pricing: { drop_in: 30 } }] });
    const recentId = await mk('Lite Recent');
    const oldId = await mk('Lite Old');
    for (const id of [recentId, oldId]) await api('PUT', `/api/courses/${id}/registration-open`, { open: false }, { admin: true });
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false } });
    await pool.query("UPDATE courses SET registration_closed_at = NOW() - INTERVAL '10 days' WHERE id = $1", [oldId]);
    await pool.end();

    const classes = (await as('GET', '/api/lite/classes')).body;
    const ids = classes.map(c => Number(c.id));
    assert.ok(ids.includes(openId) && ids.includes(crewId) && ids.includes(recentId), 'open, crew practice and recently closed classes listed');
    assert.ok(!ids.includes(oldId), 'class closed 10 days ago hidden');
    assert.equal(classes.find(c => Number(c.id) === recentId).is_closed, true);
    assert.equal((await as('GET', `/api/admin/registrations?course_id=${oldId}`)).status, 403, 'old class blocked');
    assert.equal((await as('GET', '/api/admin/registrations')).status, 403, 'a class must be chosen');

    // Accept and cancel work like the full admin, and record who did it
    const s1 = `lite.a.${unique}@example.com`, s2 = `lite.b.${unique}@example.com`;
    const r1 = (await api('POST', '/api/register', { first_name: 'Lia', email: s1, course_id: openId, payment_amount: 60 })).body.registrationId;
    const r2 = (await api('POST', '/api/register', { first_name: 'Max', email: s2, course_id: openId, payment_amount: 60 })).body.registrationId;
    assert.equal((await as('PUT', `/api/admin/registrations/${r1}/confirm-payment`, {})).status, 200);
    assert.equal((await as('PUT', `/api/admin/registrations/${r2}/cancel`, {})).status, 200);
    const regs = (await as('GET', `/api/admin/registrations?course_id=${openId}`)).body;
    const a = regs.find(r => Number(r.id) === r1), b = regs.find(r => Number(r.id) === r2);
    assert.equal(a.payment_status, 'completed'); assert.equal(a.handled_by, helper.toLowerCase());
    assert.equal(b.payment_status, 'canceled');

    const csv = await as('GET', `/api/admin/registrations/export?course_id=${openId}`);
    assert.equal(csv.status, 200);
    assert.ok(csv.text.startsWith('Registration ID,Name,Email') && csv.text.includes(s1), 'CSV has the class registrations');

    // Nothing else in the admin is open to helpers
    for (const [m, u] of [['GET', '/api/admin/students'], ['PUT', '/api/settings'], ['GET', '/api/admin/team-members'], ['PUT', `/api/admin/registrations/${r2}/uncancel`]]) {
        assert.equal((await as(m, u, m === 'PUT' ? {} : undefined)).status, 401, `${m} ${u} stays admin-only`);
    }

    // Removing the helper ends access right away
    const member = (await api('GET', '/api/admin/team-members', null, { admin: true })).body.find(m => m.email === helper.toLowerCase());
    assert.ok(member.has_password);
    assert.equal((await api('POST', `/api/admin/team-members/${member.id}/invite`)).status, 401, 'resend needs the admin');
    const resend = await api('POST', `/api/admin/team-members/${member.id}/invite`, null, { admin: true });
    assert.equal(resend.status, 200); assert.equal(typeof resend.body.invite_sent, 'boolean');
    await api('DELETE', `/api/admin/team-members/${member.id}`, null, { admin: true });
    assert.equal((await as('GET', '/api/lite/classes')).status, 401);
});

test('payments: Zelle is off by default and can be switched on; Venmo ID comes from settings', async () => {
    let settings = (await api('GET', '/api/settings')).body;
    assert.equal(settings.zelle_enabled, 'false', 'checkout is Venmo only by default');
    assert.equal((await api('PUT', '/api/settings', { zelle_enabled: 'true' })).status, 401, 'needs the admin');
    await api('PUT', '/api/settings', { zelle_enabled: 'true', venmo_username: 'goumo-test-venmo' }, { admin: true });
    settings = (await api('GET', '/api/settings')).body;
    assert.equal(settings.zelle_enabled, 'true');
    const link = await api('POST', '/api/generate-venmo-link', { amount: 60, course_name: 'Test' });
    assert.equal(link.status, 200);
    assert.equal(link.body.venmoUsername, 'goumo-test-venmo', 'checkout uses the Venmo ID from Settings');
    await api('PUT', '/api/settings', { zelle_enabled: 'false' }, { admin: true });
    assert.equal((await api('GET', '/api/settings')).body.zelle_enabled, 'false');

    // Checkout page has the new confirm-before-saving flow and no old "You're in!" screen
    const js = await (await fetch(`${BASE}/js/registration.js`)).text();
    assert.ok(js.includes('paySentCheck') && js.includes("You're all done!"), 'tick box before saving, then done screen');
    assert.ok(!js.includes('askPaymentSent') && !js.includes('Payment Instructions'), 'no pop-up and no old long Zelle screen');
    assert.ok(js.includes('Pay with Zelle') && js.includes('Name shown in your bank'), 'short Zelle screen');
    const page = await (await fetch(`${BASE}/index-registration.html`)).text();
    assert.ok(!page.includes("You're in!"), 'old confirmation screen removed');
    assert.ok(page.includes('class="student-nav"') && page.includes('href="/my"') && page.includes('id="backToEmailProfile"'), 'checkout has Back to classes and My classes');
    const list = await (await fetch(`${BASE}/email-profile.html`)).text();
    assert.ok(list.includes('id="navAllClasses"') && list.includes('href="/my"') && list.includes('id="seriesSection"'), 'class list has nav and a hideable Series section');
    const listJs = await (await fetch(`${BASE}/js/email-profile-registration.js`)).text();
    assert.ok(listJs.includes("allLink.href = '/crew'") && listJs.includes('seriesSection.style.display'), 'crew link goes back to /crew; empty Series heading hidden');
});

test('home page: instructor cards have style tags and open a bio', async () => {
    const html = await (await fetch(`${BASE}/`)).text();
    for (const who of ['goutham', 'monica', 'rudie', 'supriya']) assert.ok(html.includes(`data-person="${who}"`), `${who} card`);
    assert.ok(html.includes('Locking specialist') && html.includes('id="bioSheet"'), 'tags, roles and bio sheet');
    const js = await (await fetch(`${BASE}/js/home.js`)).text();
    assert.ok(js.includes('first student turned instructor') && js.includes('classesWith'), 'bios and classes per instructor');
});

test('My classes: crew members get crew progress (attendance %, rank); others do not', async () => {
    const email = `crewprog.${unique}@example.com`;
    await api('POST', '/api/create-student-profile', { email, first_name: 'Crew', last_name: 'Prog' });
    let prof = await api('POST', '/api/my/profile', { email });
    assert.equal(prof.status, 200);
    assert.equal(prof.body.progress.crew, null, 'no crew panel for GouMo students');
    assert.ok(prof.body.progress.goumo, 'GouMo classes panel for everyone');
    await api('POST', '/api/admin/students/bulk', { action: 'make_crew', ids: [prof.body.student.id] }, { admin: true });
    prof = await api('POST', '/api/my/profile', { email });
    const p = prof.body.progress.crew;
    assert.ok(p, 'crew progress for crew members');
    for (const k of ['attended', 'held', 'pct', 'rank', 'ranked_count']) assert.ok(k in p && k in prof.body.progress.goumo, `has ${k}`);
    assert.equal(p.attended, 0); assert.equal(p.pct, null, 'no % before the first practice');
    const page = await (await fetch(`${BASE}/my`)).text();
    assert.ok(page.includes('id="crewBox"') && page.includes('id="levelsSheet"'), 'new My classes layout');
});

test('crew progress: Settings start date leaves earlier practices out', async () => {
    const email = `crewstart.${unique}@example.com`;
    await api('POST', '/api/create-student-profile', { email, first_name: 'Crew', last_name: 'Start' });
    const id = (await api('POST', '/api/my/profile', { email })).body.student.id;
    await api('POST', '/api/admin/students/bulk', { action: 'make_crew', ids: [id] }, { admin: true });
    const crew = await api('POST', '/api/courses', {
        name: `Start Crew ${unique}`, course_type: 'crew_practice', required_student_type: 'crew_member', session_dates: ['2030-02-01'],
        slots: [{ slot_name: 'Practice', difficulty_level: 'All Levels', capacity: 50, start_time: '18:00', end_time: '20:00', location: 'Start Studio', pricing: { drop_in: 15 } }]
    }, { admin: true });
    const reg = await api('POST', '/api/register', { first_name: 'Crew', email, course_id: crew.body.courseId, payment_amount: 15 });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    // Move the practice into the past: two dates, one before and one after the start date
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false } });
    await pool.query(`UPDATE courses SET session_dates = '["2020-01-03","2020-01-10"]' WHERE id = $1`, [crew.body.courseId]);
    await pool.end();
    let p = (await api('POST', '/api/my/profile', { email })).body.progress.crew;
    assert.equal(p.attended, 2, 'both past practices count with no start date');
    await api('PUT', '/api/settings', { crew_progress_start: '2020-01-05' }, { admin: true });
    assert.equal((await api('GET', '/api/settings')).body.crew_progress_start, '2020-01-05');
    p = (await api('POST', '/api/my/profile', { email })).body.progress.crew;
    assert.equal(p.attended, 1, 'practice before the start date is left out');
    assert.equal(p.since, '2020-01-10');
    await api('PUT', '/api/settings', { crew_progress_start: '' }, { admin: true });
});

test('progress: GouMo classes count per date; "Teaches as" leaves out classes they taught', async () => {
    const email = `goumoprog.${unique}@example.com`;
    await api('POST', '/api/create-student-profile', { email, first_name: 'Go', last_name: 'Prog' });
    const id = (await api('POST', '/api/my/profile', { email })).body.student.id;
    const mk = async (name, instructor) => (await api('POST', '/api/courses', {
        name: `${name} ${unique}`, course_type: 'multi-week', instructor, session_dates: ['2030-03-01', '2030-03-08'],
        slots: [{ slot_name: 'Main', difficulty_level: 'All Levels', capacity: 50, start_time: '10:00', end_time: '11:00', location: 'Prog Studio', pricing: { full_package: 40 } }]
    }, { admin: true })).body.courseId;
    const a = await mk('Prog A', 'Monica'), b = await mk('Prog B', `Teacher${unique}`);
    for (const c of [a, b]) assert.equal((await api('POST', '/api/register', { first_name: 'Go', email, course_id: c, payment_amount: 40 })).status, 200);
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false } });
    await pool.query(`UPDATE courses SET session_dates = '["2021-03-01","2021-03-08"]' WHERE id = ANY($1)`, [[a, b]]);
    await pool.end();
    let g = (await api('POST', '/api/my/profile', { email })).body.progress.goumo;
    assert.equal(g.attended, 0, 'classes before the GouMo start date (default Jan 1, 2026) are left out');
    await api('PUT', '/api/settings', { goumo_progress_start: '2000-01-01' }, { admin: true });
    g = (await api('POST', '/api/my/profile', { email })).body.progress.goumo;
    assert.equal(g.attended, 4, 'two classes × two dates');
    assert.ok(g.held >= 4 && g.pct > 0);
    assert.equal((await api('PUT', `/api/admin/students/${id}/teaches-as`, { teaches_as: `Teacher${unique}` })).status, 401, 'admin only');
    await api('PUT', `/api/admin/students/${id}/teaches-as`, { teaches_as: `Teacher${unique}` }, { admin: true });
    g = (await api('POST', '/api/my/profile', { email })).body.progress.goumo;
    assert.equal(g.attended, 2, 'class they taught is left out');
    await api('PUT', '/api/settings', { crew_progress_start: '2029-01-01' }, { admin: true });
    g = (await api('POST', '/api/my/profile', { email })).body.progress.goumo;
    assert.equal(g.attended, 2, 'crew start date does not affect GouMo classes');
    await api('PUT', '/api/settings', { crew_progress_start: '', goumo_progress_start: '' }, { admin: true });
});

test('admin class list includes crew-only classes; public list does not', async () => {
    const res = await api('POST', '/api/courses', {
        name: `Admin Sees Crew ${unique}`, course_type: 'crew_practice', required_student_type: 'crew_member', session_dates: ['2030-05-01'],
        slots: [{ slot_name: 'Practice', difficulty_level: 'All Levels', capacity: 50, start_time: '18:00', end_time: '20:00', location: 'Crew Studio', pricing: { drop_in: 30 } }]
    }, { admin: true });
    const id = Number(res.body.courseId);
    const adminList = (await api('GET', '/api/courses', null, { admin: true })).body;
    assert.ok(adminList.some(c => Number(c.id) === id), 'admin sees the crew-only class');
    const publicList = (await api('GET', '/api/courses')).body;
    assert.ok(!publicList.some(c => Number(c.id) === id), 'public list still hides it');
});

test('crew link shows all classes; saved email skips the email step', async () => {
    const js = await (await fetch(`${BASE}/js/email-profile-registration.js`)).text();
    assert.ok(!js.includes("filter(c => c.required_student_type === 'crew_member')"), 'crew link no longer hides GouMo classes');
    assert.ok(js.includes('Remembered on this phone: carry on to the classes'), 'remembered email continues straight to classes');
});

test('checkout "Back to classes" returns to the list the student came from', async () => {
    const page = await (await fetch(`${BASE}/index-registration.html`)).text();
    assert.ok(page.includes('cameFromList') && page.includes('window.history.back()'), 'goes back to the crew/sign-in list');
});

test('class list clears its loading overlay when shown again after Back', async () => {
    const js = await (await fetch(`${BASE}/js/email-profile-registration.js`)).text();
    assert.ok(js.includes("addEventListener('pageshow'") && js.includes('e.persisted'), 'handles the frozen page on Back');
});

test('class list uses the new cards with a clear Register button and instructor photos', async () => {
    const js = await (await fetch(`${BASE}/js/email-profile-registration.js`)).text();
    assert.ok(js.includes('class-card-v2') && js.includes('class="cc-btn"'), 'new card and button');
    assert.ok(!js.includes('createDropInCard'), 'one card for every class type');
    const info = await (await fetch(`${BASE}/js/class-info.js`)).text();
    assert.ok(info.includes('/images/${k}.jpg'), 'instructor photos');
    for (const name of ['goutham', 'monica', 'rudie', 'supriya']) {
        const res = await fetch(`${BASE}/images/${name}.jpg`);
        assert.equal(res.status, 200, `${name} photo is served`);
    }
    const css = await (await fetch(`${BASE}/css/site.css`)).text();
    assert.ok(css.includes('.cc-btn'), 'card styles are in the design system');
});

test('home page uses the same class cards', async () => {
    const js = await (await fetch(`${BASE}/js/home.js`)).text();
    assert.ok(js.includes('class-card-v2') && js.includes('class="cc-btn"') && js.includes('C.instructorPics'), 'same card, button and photos');
    assert.ok(js.includes('cc-combo'), 'combos use it too');
});

test('attendance: mark No show, progress counts attended only, helpers limited to 7 days', async () => {
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const created = await api('POST', '/api/courses', {
        name: `Attendance Class ${unique}`, course_type: 'multi-week', session_dates: [day(-12), day(-4), day(-2), day(7)],
        slots: [{ slot_name: 'Main', difficulty_level: 'All Levels', capacity: 10, start_time: '18:00', end_time: '19:00', location: 'Att Studio', pricing: { full_package: 40 } }]
    }, { admin: true });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const cid = created.body.courseId || created.body.id;
    const email = `att.${unique}@example.com`;
    const reg = await api('POST', '/api/register', { first_name: 'Atte', last_name: 'Ndance', email, course_id: cid, payment_amount: 40 });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    const regId = reg.body.registrationId;

    // Needs a sign-in
    assert.equal((await api('GET', '/api/attendance/classes')).status, 401);
    const list = await api('GET', '/api/attendance/classes', null, { admin: true });
    const row = list.body.classes.find(c => Number(c.course_id) === Number(cid));
    assert.ok(row, 'class listed');
    assert.equal(row.date, day(-2), 'latest past date');
    assert.equal(row.registered, 1);
    assert.equal(row.checked, null);

    const sess = await api('GET', `/api/attendance/course/${cid}?date=${day(-4)}`, null, { admin: true });
    assert.equal(sess.status, 200, JSON.stringify(sess.body));
    assert.deepEqual(sess.body.dates.map(d => d.date), [day(-12), day(-4), day(-2)], 'admin sees every past date');
    assert.equal(sess.body.people.length, 1);
    assert.equal(sess.body.people[0].no_show, false, 'everyone starts as attended');

    const before = (await api('POST', '/api/my/profile', { email })).body.progress.goumo.attended;
    const mark = await api('PUT', `/api/attendance/course/${cid}/mark`, { date: day(-4), registration_id: regId, no_show: true }, { admin: true });
    assert.equal(mark.status, 200, JSON.stringify(mark.body));
    const mine = (await api('POST', '/api/my/profile', { email })).body;
    assert.equal(mine.progress.goumo.attended, before - 1, 'a No show does not count as attended');
    assert.deepEqual(mine.registrations.find(r => Number(r.id) === Number(regId)).no_show_dates, [day(-4)], 'tagged on My classes');
    assert.equal(mine.attendance, undefined, 'students never get the admin numbers');

    const prof = await api('GET', `/api/admin/students/${mine.student.id}`, null, { admin: true });
    assert.deepEqual(prof.body.attendance, { attended: 2, no_shows: 1, pct: 67 });
    const sum = await api('GET', '/api/attendance/summary', null, { admin: true });
    assert.equal(sum.body.courses[cid].no_shows, 1);

    // Future dates can't be marked; "Done" records the check
    assert.equal((await api('PUT', `/api/attendance/course/${cid}/mark`, { date: day(7), registration_id: regId, no_show: true }, { admin: true })).status, 403);
    assert.equal((await api('POST', `/api/attendance/course/${cid}/check`, { date: day(-2) }, { admin: true })).status, 200);
    const after = (await api('GET', '/api/attendance/classes', null, { admin: true })).body.classes.find(c => Number(c.course_id) === Number(cid));
    assert.ok(after.checked && after.checked.by === 'admin', 'checked by admin');

    // Helpers: last 7 days only, and no numbers
    const helper = `att.helper.${unique}@example.com`;
    let cookie = '';
    const as = async (method, url, body) => {
        const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
        const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
        const text = await res.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
        return { status: res.status, body: json };
    };
    await api('POST', '/api/admin/team-members', { email: helper }, { admin: true });
    await as('POST', '/api/lite/check-email', { email: helper });
    assert.equal((await as('POST', '/api/lite/set-password', { email: helper, password: 'helper-pass-2' })).status, 200);
    const hs = await as('GET', `/api/attendance/course/${cid}`);
    assert.equal(hs.status, 200, JSON.stringify(hs.body));
    assert.deepEqual(hs.body.dates.map(d => d.date), [day(-4), day(-2)], 'helper sees the last 7 days');
    assert.equal((await as('PUT', `/api/attendance/course/${cid}/mark`, { date: day(-12), registration_id: regId, no_show: true })).status, 403, 'too old for helpers');
    assert.equal((await as('PUT', `/api/attendance/course/${cid}/mark`, { date: day(-4), registration_id: regId, no_show: false })).status, 200, 'helper can undo');
    assert.equal((await as('GET', '/api/attendance/summary')).status, 401, 'numbers are main admin only');
    const back = (await api('POST', '/api/my/profile', { email })).body.progress.goumo.attended;
    assert.equal(back, before, 'undo counts it again');

    const page = await (await fetch(`${BASE}/js/attendance.js`)).text();
    assert.ok(page.includes('>Attended</button>') && page.includes('>No show</button>'), 'Attended / No show buttons');
});

test('waitlist cards: View all shows every name, a one-class filter shows everyone', async () => {
    const js = await (await fetch(`${BASE}/js/admin.js`)).text();
    assert.ok(js.includes('const shown = showAll ? entries : entries.slice(0, 5);'), 'cards expand');
    assert.ok(js.includes('this.waitlistExpanded.add(key)'), 'View all expands the card instead of re-filtering');
});

test("free class: Can't make it frees the spot; offers keep or lose place; late taps", async () => {
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const cls = await api('POST', '/api/courses', {
        name: `Free Cant ${unique}`, course_type: 'drop_in', session_dates: [day(5)],
        slots: [{ slot_name: 'Main', difficulty_level: 'All Levels', capacity: 1, start_time: '18:00', end_time: '19:00', location: 'Free Studio',
            practice_date: day(5), pricing: { drop_in: 0, full_package: 0 } }]
    }, { admin: true });
    assert.equal(cls.status, 200, JSON.stringify(cls.body));
    const id = cls.body.courseId || cls.body.id;
    const a = `fc.a.${unique}@example.com`, b = `fc.b.${unique}@example.com`, c = `fc.c.${unique}@example.com`;
    const ra = await api('POST', '/api/register', { first_name: 'Ana', email: a, course_id: id, payment_amount: 0 });
    assert.equal(ra.status, 200, JSON.stringify(ra.body));
    assert.equal((await api('POST', '/api/waitlist', { first_name: 'Bo', email: b, course_id: id, payment_amount: 0 })).status, 200);
    assert.equal((await api('POST', '/api/waitlist', { first_name: 'Cy', email: c, course_id: id, payment_amount: 0 })).status, 200);

    // Only the owner of the registration, and only for free classes
    assert.equal((await api('POST', '/api/my/cant-make-it', { email: b, registration_id: ra.body.registrationId })).status, 404);
    const paid = await api('POST', '/api/register', { first_name: 'Pay', email: `fc.p.${unique}@example.com`, course_id: courseId, payment_amount: 100 });
    assert.equal((await api('POST', '/api/my/cant-make-it', { email: `fc.p.${unique}@example.com`, registration_id: paid.body.registrationId })).status, 400, 'paid classes cannot be given up');

    // Ana can't make it: Bo (first in line) is offered the spot
    const give = await api('POST', '/api/my/cant-make-it', { email: a, registration_id: ra.body.registrationId });
    assert.equal(give.status, 200, JSON.stringify(give.body));
    assert.equal(give.body.offered, 1);
    const list = async () => {
        const r = await api('GET', `/api/admin/waitlists?course_id=${id}`, null, { admin: true });
        return (Array.isArray(r.body) ? r.body : r.body.waitlists || []);
    };
    let w = await list();
    assert.equal(w.find(e => e.email === b).status, 'notified');

    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false } });
    const tokenOf = async (email) => (await pool.query('SELECT w.payment_link_token AS t FROM waitlist w JOIN students s ON s.id = w.student_id WHERE w.course_id = $1 AND s.email = $2', [id, email])).rows[0].t;
    const expire = (email) => pool.query("UPDATE waitlist w SET notification_expires_at = NOW() - INTERVAL '1 minute' FROM students s WHERE s.id = w.student_id AND w.course_id = $1 AND s.email = $2", [id, email]);
    try {
        // The hold is 3 hours by default, never past 30 minutes before class
        const holdRow = (await pool.query("SELECT w.notification_expires_at - w.notification_sent_at AS h FROM waitlist w JOIN students s ON s.id = w.student_id WHERE w.course_id = $1 AND s.email = $2", [id, b])).rows[0];
        assert.ok(holdRow.h.hours === 3 || (holdRow.h.hours === 2 && holdRow.h.minutes >= 59), 'held 3 hours: ' + JSON.stringify(holdRow.h));

        // Bo taps his link after it ran out: he tried, so he stays first in line; Cy is offered the spot
        const bTok = await tokenOf(b);
        await expire(b);
        const late = await fetch(`${BASE}/waitlist-register/${bTok}`, { redirect: 'manual' });
        assert.equal(late.status, 410);
        assert.ok((await late.text()).includes('first in line'));
        w = await list();
        assert.equal(w.find(e => e.email === b).status, 'active');
        assert.equal(w.find(e => e.email === b).position, 1, 'Bo keeps his place');
        assert.equal(w.find(e => e.email === c).status, 'notified', 'next person offered');

        // Cy never opens hers: when it runs out she moves to the back, and Bo (tapping again) gets the spot
        await expire(c);
        const again = await fetch(`${BASE}/waitlist-register/${bTok}`, { redirect: 'manual' });
        assert.equal(again.status, 302, 'Bo is sent straight to his new offer');
        w = await list();
        assert.equal(w.find(e => e.email === c).status, 'active');
        assert.equal(w.find(e => e.email === c).position, 2, 'Cy moved to the end');
        assert.equal(w.find(e => e.email === b).status, 'notified');
    } finally {
        await pool.end();
    }
    const js = await (await fetch(`${BASE}/js/my.js`)).text();
    assert.ok(js.includes("Can't make it?") && js.includes('/api/my/cant-make-it'), "Can't make it on My classes");
    const list2 = await (await fetch(`${BASE}/js/email-profile-registration.js`)).text();
    assert.ok(list2.includes("get('for')"), 'waitlist link overrides the email this phone remembers');
    assert.ok(list2.includes('data-cant-yes') && list2.includes('/api/my/cant-make-it'), "Can't make it on the class list cards too");
});

test('waitlists: honest counts, renumbering after removal, Class is over, Clear waitlist', async () => {
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const cls = await api('POST', '/api/courses', {
        name: `Clear WL ${unique}`, course_type: 'drop_in', session_dates: [day(4)],
        slots: [{ slot_name: 'Main', difficulty_level: 'All Levels', capacity: 1, start_time: '18:00', end_time: '19:00', location: 'WL Studio',
            practice_date: day(4), pricing: { drop_in: 30, full_package: 30 } }]
    }, { admin: true });
    const id = cls.body.courseId || cls.body.id;
    assert.equal((await api('POST', '/api/register', { first_name: 'Full', email: `wl.a.${unique}@example.com`, course_id: id, payment_amount: 30 })).status, 200);
    for (const n of ['b', 'c', 'd']) {
        assert.equal((await api('POST', '/api/waitlist', { first_name: n.toUpperCase(), email: `wl.${n}.${unique}@example.com`, course_id: id, payment_amount: 30 })).status, 200);
    }
    const list = async () => (await api('GET', `/api/admin/waitlists?course_id=${id}`, null, { admin: true })).body;
    let w = await list();
    assert.equal(w.length, 3);
    assert.ok(w.every(e => e.class_over === false && e.offer_live === false));

    // Remove #2: the rest renumber 1, 2 and the count is real
    const second = w.find(e => e.position === 2);
    const rm = await api('POST', '/api/admin/waitlists/remove', { waitlist_ids: [second.id, 999999] }, { admin: true });
    assert.equal(rm.body.removed_count, 1, 'only real removals are counted');
    w = await list();
    assert.deepEqual(w.map(e => e.position).sort(), [1, 2]);

    // Once the class date has passed it shows as over; Clear waitlist empties it
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false } });
    try { await pool.query('UPDATE courses SET session_dates = $1 WHERE id = $2', [JSON.stringify([day(-2)]), id]); } finally { await pool.end(); }
    w = await list();
    assert.ok(w.every(e => e.class_over === true), 'Class is over');
    assert.equal((await api('POST', '/api/admin/waitlists/clear', { course_id: id })).status, 401, 'admin only');
    const cl = await api('POST', '/api/admin/waitlists/clear', { course_id: id }, { admin: true });
    assert.equal(cl.status, 200, JSON.stringify(cl.body));
    assert.equal(cl.body.removed_count, 2);
    assert.equal((await list()).length, 0);
});

test('dashboard student metrics: unique students with a confirmed registration', async () => {
    const m = async () => (await api('GET', '/api/admin/student-metrics', null, { admin: true })).body;
    assert.equal((await api('GET', '/api/admin/student-metrics')).status, 401);
    const before = await m();
    const cls = await api('POST', '/api/courses', {
        name: `Metrics ${unique}`, course_type: 'drop_in', session_dates: [new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10)],
        slots: [{ slot_name: 'Main', difficulty_level: 'All Levels', capacity: 10, start_time: '18:00', end_time: '19:00', location: 'M', pricing: { drop_in: 20, full_package: 20 } }]
    }, { admin: true });
    const id = cls.body.courseId || cls.body.id;
    const paid = await api('POST', '/api/register', { first_name: 'Paid', email: `met.p.${unique}@example.com`, course_id: id, payment_amount: 20 });
    await api('POST', '/api/register', { first_name: 'Pend', email: `met.q.${unique}@example.com`, course_id: id, payment_amount: 20 });
    assert.deepEqual([(await m()).students, (await m()).active_students], [before.students, before.active_students], 'pending does not count');
    await api('PUT', `/api/admin/registrations/${paid.body.registrationId}/confirm-payment`, {}, { admin: true });
    const after = await m();
    assert.equal(after.students, before.students + 1);
    assert.equal(after.active_students, before.active_students + 1);
});

test('admin Students table: same ranks as My classes, no shows, joined, last class', async () => {
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const dates = [day(-12), day(-10), day(-8), day(-6), day(-4)];
    const cls = await api('POST', '/api/courses', {
        name: `Progress Table ${unique}`, course_type: 'multi-week', session_dates: dates,
        slots: [{ slot_name: 'Main', difficulty_level: 'All Levels', capacity: 20, start_time: '18:00', end_time: '19:00', location: 'P', pricing: { full_package: 50 } }]
    }, { admin: true });
    const id = cls.body.courseId || cls.body.id;
    const x = `pt.x.${unique}@example.com`, y = `pt.y.${unique}@example.com`;
    const rx = await api('POST', '/api/register', { first_name: 'Xena', email: x, course_id: id, payment_amount: 50 });
    const ry = await api('POST', '/api/register', { first_name: 'Yuri', email: y, course_id: id, payment_amount: 50 });
    assert.equal((await api('PUT', `/api/attendance/course/${id}/mark`, { date: dates[1], registration_id: ry.body.registrationId, no_show: true }, { admin: true })).status, 200);

    assert.equal((await api('GET', '/api/admin/students-progress?kind=goumo')).status, 401);
    const t = (await api('GET', '/api/admin/students-progress?kind=goumo', null, { admin: true })).body;
    const px = (await api('POST', '/api/my/profile', { email: x })).body;
    const py = (await api('POST', '/api/my/profile', { email: y })).body;
    const tx = t.students[px.student.id], ty = t.students[py.student.id];
    assert.equal(tx.rank, px.progress.goumo.rank, 'same rank as My classes');
    assert.equal(ty.rank, py.progress.goumo.rank);
    assert.equal(tx.attended, px.progress.goumo.attended);
    assert.ok(tx.rank < ty.rank, 'more classes attended ranks higher');
    assert.equal(ty.no_shows, 1);
    assert.equal(tx.no_shows, 0);
    assert.equal(tx.joined, dates[0]);
    assert.equal(tx.last_class, dates[4]);
    const crew = (await api('GET', '/api/admin/students-progress?kind=crew', null, { admin: true })).body;
    assert.equal(crew.students[px.student.id], undefined, 'crew view lists crew members only');
});

test('removed features are gone', async () => {
    for (const [method, url] of [
        ['POST', '/api/competition/register'],
        ['GET', '/api/dance-series'],
        ['GET', '/competition']
    ]) {
        const res = await api(method, url, method === 'POST' ? {} : undefined);
        assert.equal(res.status, 404, `${method} ${url} should no longer exist`);
    }
});

test('crew season: register with events and skipped days, pay monthly or full, planner, dates', async () => {
    const pub = await api('GET', '/api/season');
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    const cfg = pub.body.config;
    assert.equal(cfg.dates.length, 22);
    assert.deepEqual(cfg.months.map(m => m.fee), [200, 250]);
    assert.equal(pub.body.open, true);

    const mk = async (tag, crew) => {
        const email = `season-${tag}-${unique}@example.com`;
        assert.equal((await api('POST', '/api/create-student-profile', { email, first_name: `Season${tag}`, last_name: 'Dancer' })).status, 200);
        const id = (await api('POST', '/api/my/profile', { email })).body.student.id;
        if (crew) assert.equal((await api('PUT', `/api/admin/students/${id}/classify`, { student_type: 'crew_member' }, { admin: true })).status, 200);
        return { email, id };
    };
    const outsider = await mk('out', false);
    const a = await mk('a', true);
    const b = await mk('b', true);
    assert.equal((await api('POST', '/api/season/check', { email: outsider.email })).body.status, 'not_crew');
    assert.equal((await api('POST', '/api/season/check', { email: a.email })).body.status, 'ok');

    const free = cfg.dates.filter(x => !x.mandatory).map(x => x.date);
    const must = cfg.dates.find(x => x.mandatory === 'nfz').date;
    const sign = (who, body) => api('POST', '/api/season/signup', { email: who.email, events: { nfz: true, wod: false, nddl: true }, skipped: [], plan: 'monthly', ...body });
    assert.equal((await sign(a, { events: { nfz: false } })).status, 400, 'No Flex Zone is required');
    assert.equal((await sign(a, { skipped: free.slice(0, 3) })).status, 400, 'at most 2 skips');
    // Exception from the owner: this dancer may miss 3
    assert.equal((await api('PUT', '/api/admin/season/exceptions', { student_id: b.id, max_skips: 3 })).status, 401);
    assert.equal((await api('PUT', '/api/admin/season/exceptions', { student_id: b.id, max_skips: 3 }, { admin: true })).status, 200);
    assert.equal((await api('POST', '/api/season/check', { email: b.email })).body.max_skips, 3);
    assert.equal((await api('POST', '/api/season/check', { email: a.email })).body.max_skips, 2);
    assert.equal((await sign(a, { skipped: [must] })).status, 400, "mandatory days can't be skipped");
    assert.equal((await sign(outsider, {})).status, 403, 'crew members only');
    const ok = await sign(a, { skipped: [free[0]] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.amount_due, 200);
    assert.equal((await sign(a, {})).status, 409, 'only once');
    assert.equal((await api('POST', '/api/season/check', { email: a.email })).body.status, 'registered');
    const full = await sign(b, { events: { nfz: true, wod: true }, plan: 'full', skipped: free.slice(0, 3) });
    assert.equal(full.status, 200, JSON.stringify(full.body));
    assert.equal(full.body.amount_due, 450);

    // Month classes are hidden from the class list and can't be registered directly
    assert.equal((await api('GET', '/api/admin/season')).status, 401);
    let P = (await api('GET', '/api/admin/season', null, { admin: true })).body;
    const janId = P.config.months[0].course_id;
    const list = (await api('GET', '/api/courses?active_only=true&include_crew=true')).body;
    assert.ok(!list.some(c => Number(c.id) === Number(janId)), 'season classes not in the public list');
    const adminList = (await api('GET', '/api/courses?active_only=true&include_crew=true', null, { admin: true })).body;
    assert.ok(!adminList.some(c => Number(c.id) === Number(janId)), 'not in the student list even when signed in as admin');
    const prof = (await api('POST', '/api/check-student-profile', { email: a.email })).body;
    assert.ok(!(prof.eligible_courses || []).some(c => Number(c.id) === Number(janId)), 'not in the crew class list either');
    assert.equal((await api('POST', '/api/register', { email: a.email, first_name: 'X', course_id: janId, payment_amount: 30 })).status, 400);

    let sa = P.signups.find(s => s.student_id === a.id);
    let sb = P.signups.find(s => s.student_id === b.id);
    assert.equal(sa.attending.length, 22 - 3 - 1, 'no WoD days, one skip');
    assert.equal(sb.attending.length, 22 - 3, 'exception: missed 3');
    assert.equal(P.exceptions.find(x => x.student_id === b.id).max_skips, 3);
    assert.equal(P.reminder_count, 1);
    assert.equal(sa.payments['2027-01'].amount, 200);
    assert.equal(sa.payments['2027-02'].amount, 250);

    // Monthly: Mark January paid, February stays pending. Full: one Mark paid confirms both months.
    assert.equal((await api('PUT', `/api/admin/registrations/${sa.payments['2027-01'].registration_id}/confirm-payment`, {}, { admin: true })).status, 200);
    assert.equal((await api('PUT', `/api/admin/registrations/${sb.payments['2027-01'].registration_id}/confirm-payment`, {}, { admin: true })).status, 200);
    P = (await api('GET', '/api/admin/season', null, { admin: true })).body;
    sa = P.signups.find(s => s.student_id === a.id);
    sb = P.signups.find(s => s.student_id === b.id);
    assert.equal(sa.payments['2027-01'].status, 'completed');
    assert.equal(sa.payments['2027-02'].status, 'pending');
    assert.equal(sb.payments['2027-02'].status, 'completed');

    // Owner edits: WoD Yes adds its days; a new date is added for everyone; dates can't be removed
    assert.equal((await api('PUT', `/api/admin/season/signups/${sa.id}`, { events: { wod: true }, skipped: [] }, { admin: true })).status, 200);
    const dates = P.config.dates.concat([{ date: '2027-02-14', time: '11am–1pm', venue: 'whim', mandatory: null }]);
    assert.equal((await api('PUT', '/api/admin/season/dates', { dates }, { admin: true })).status, 200);
    assert.equal((await api('PUT', '/api/admin/season/dates', { dates: dates.slice(1) }, { admin: true })).status, 400);
    assert.equal((await api('PUT', '/api/admin/season/dates', { dates: dates.concat([{ date: '2027-04-01' }]) }, { admin: true })).status, 400);
    P = (await api('GET', '/api/admin/season', null, { admin: true })).body;
    sa = P.signups.find(s => s.student_id === a.id);
    assert.equal(sa.attending.length, 23);
    const regs = (await api('GET', '/api/registrations', null, { admin: true })).body;
    const feb = regs.find(r => Number(r.id) === Number(sa.payments['2027-02'].registration_id));
    assert.ok(JSON.parse(feb.selected_dates).includes('2027-02-14'), 'registration dates follow the season');

    const csv = await api('GET', '/api/admin/season/export', null, { admin: true });
    assert.equal(csv.status, 200);
    assert.ok(String(csv.body).includes(a.email));
    const ann = await api('GET', '/api/admin/season/announcement', null, { admin: true });
    assert.equal(ann.status, 200);
    assert.ok(ann.body.recipients.some(r => r.email === a.email));
    assert.ok(ann.body.html.includes('Event Schedule'));
    assert.ok(ann.body.html.includes('Dreamers Dance Crew 2.0'));
    assert.equal((await api('POST', '/api/admin/season/announcement', { student_ids: [] }, { admin: true })).status, 400);
});
