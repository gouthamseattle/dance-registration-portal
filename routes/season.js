/**
 * Crew season registration (Nov 2026). Approved mockup: https://claude.ai/artifact/NX59eSJ9GzfKktWer14Tx3
 *
 * One registration covers a whole season of crew practices. Dancers answer Yes/No per event
 * (events marked required must be Yes), start "in" for every practice and tap at most
 * `max_skips` days they can't make. Mandatory days can't be skipped; `mandatory: 'wod'`
 * days only apply to dancers who said Yes to that event. Fee is per month, whatever the
 * number of practices; plan 'full' pays every month now, 'monthly' pays month by month.
 *
 * Storage: crew_seasons.config (JSON) + season_signups, and each month is a normal
 * crew_practice course (courses.season_id) with one registration per dancer
 * (registrations.season_signup_id, selected_dates = days they come). A 'full' plan's
 * registrations share combo_group, so one "Mark paid" confirms them all.
 *
 *   require('./routes/season')(app, deps)  // see server.js
 */
const SLUG = 'crew-2027';

const TPS = 'tps', WHIM = 'whim';
const T_TUE = '6:30–9:30pm', T_FRI = '6:30–10:30pm', T_SUN = '11am–1pm';
function d(date, time, venue, mandatory) { return { date, time, venue, mandatory: mandatory || null }; }

const DEFAULT_CONFIG = {
    title: 'Crew Season 2027',
    starts: 'Tue, Jan 5',
    max_skips: 2,
    events: [
        { key: 'nfz', name: 'No Flex Zone', date: '2027-02-20', required: true },
        { key: 'wod', name: 'World of Dance', date: '2027-02-28' },
        { key: 'nddl', name: 'NDDL Regional Comp', date: '2027-03-06', note: 'practice days added later' }
    ],
    venues: {
        tps: { name: 'Theatre Puget Sound', address: 'Armory, 305 Harrison St, Seattle, WA 98109' },
        whim: { name: "Whim W'Him", address: '1716 2nd Ave N, Seattle, WA 98109' }
    },
    months: [
        { key: '2027-01', label: 'January', fee: 200 },
        { key: '2027-02', label: 'February', fee: 250 }
    ],
    dates: [
        d('2027-01-05', T_TUE, TPS), d('2027-01-08', T_FRI, TPS), d('2027-01-10', T_SUN, WHIM),
        d('2027-01-12', T_TUE, TPS), d('2027-01-15', T_FRI, TPS), d('2027-01-19', T_TUE, TPS),
        d('2027-01-22', T_FRI, TPS), d('2027-01-24', T_SUN, WHIM), d('2027-01-26', T_TUE, TPS),
        d('2027-01-29', T_FRI, TPS),
        d('2027-02-02', T_TUE, TPS), d('2027-02-05', T_FRI, TPS), d('2027-02-07', T_SUN, WHIM),
        d('2027-02-09', T_TUE, TPS), d('2027-02-12', T_FRI, TPS),
        d('2027-02-16', T_TUE, TPS, 'nfz'), d('2027-02-18', T_TUE, TPS, 'nfz'),
        d('2027-02-19', '7–9pm', WHIM, 'nfz'), d('2027-02-20', '11am–1pm', TPS, 'nfz'),
        d('2027-02-23', '', null, 'wod'), d('2027-02-25', '', null, 'wod'), d('2027-02-26', '', null, 'wod')
    ],
    // For the announcement email
    practice_summary: [
        { when: 'Tuesdays & Fridays', time: 'from 6:30 PM', venue: TPS },
        { when: 'Some Sundays', time: '11 AM – 1 PM', venue: WHIM }
    ],
    mandatory_summary: ['Feb 16 – 20, the week of No Flex Zone', "Feb 23 – 26, if you're performing at World of Dance"]
};

module.exports = function mountSeason(app, deps) {
    const { dbConfig, requireAuth, asyncHandler, siteUrl, isTrue, mailer } = deps;
    const P = dbConfig.isProduction;
    const dbBool = (v) => (P ? !!v : (v ? 1 : 0));
    const newId = (r) => (P ? r[0]?.id : r.lastID);
    const parse = (s, fb) => { try { return s ? JSON.parse(s) : fb; } catch { return fb; } };
    const esc = mailer.escapeHtml;
    const money = (n) => `$${Number(n || 0).toLocaleString('en-US')}`;
    const dayLabel = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

    // ---------- data helpers ----------
    async function loadSeason(slug) {
        const row = slug
            ? await dbConfig.get('SELECT * FROM crew_seasons WHERE slug = $1', [slug])
            : await dbConfig.get('SELECT * FROM crew_seasons ORDER BY id DESC LIMIT 1');
        if (!row) return null;
        return { ...row, config: parse(row.config, {}) };
    }
    async function saveConfig(season) {
        await dbConfig.run('UPDATE crew_seasons SET config = $1 WHERE id = $2', [JSON.stringify(season.config), season.id]);
    }
    // Days this dancer comes to: every date except skipped ones and event days for events they said No to
    function attending(cfg, events, skipped) {
        const skip = new Set(skipped || []);
        return cfg.dates.filter(x => (x.mandatory ? (isRequired(cfg, x.mandatory) || !!events[x.mandatory]) : !skip.has(x.date))).map(x => x.date);
    }
    // Practices this dancer may miss: the season's limit, or an exception the owner set (Season Planner)
    function allowedSkips(cfg, studentId) {
        const x = (cfg.exceptions || {})[String(studentId)];
        return Number.isInteger(x) ? x : cfg.max_skips;
    }
    function isRequired(cfg, key) { return !!(cfg.events.find(e => e.key === key) || {}).required; }
    function cleanEvents(cfg, raw) {
        const out = {};
        for (const e of cfg.events) out[e.key] = e.required ? true : !!(raw || {})[e.key];
        return out;
    }
    async function syncSignupDates(cfg, signup) {
        const events = parse(signup.events, {});
        const days = attending(cfg, events, parse(signup.skipped, []));
        for (const m of cfg.months) {
            if (!m.course_id) continue;
            const mine = days.filter(x => x.startsWith(m.key));
            await dbConfig.run('UPDATE registrations SET selected_dates = $1, updated_at = CURRENT_TIMESTAMP WHERE season_signup_id = $2 AND course_id = $3',
                [JSON.stringify(mine), signup.id, m.course_id]);
        }
    }
    async function seasonOpen(season) {
        const g = await dbConfig.get("SELECT setting_value FROM system_settings WHERE setting_key = 'registration_open'");
        if (g && g.setting_value === 'false') return false;
        const first = season.config.months[0];
        if (!first || !first.course_id) return false;
        const c = await dbConfig.get('SELECT is_active, registration_open FROM courses WHERE id = $1', [first.course_id]);
        if (!c) return false;
        const no = (v) => v === false || v === 0 || v === '0' || v === 'f' || v === 'false';
        return !no(c.is_active) && !no(c.registration_open);
    }
    async function setting(key) {
        const r = await dbConfig.get('SELECT setting_value FROM system_settings WHERE setting_key = $1', [key]);
        return r ? r.setting_value : null;
    }
    const venmoName = async () => (await setting('venmo_username')) || 'monicaradd';
    const venmoWeb = (user, amount, note) => `https://venmo.com/${encodeURIComponent(user)}?txn=pay&amount=${amount}&note=${encodeURIComponent(note)}`;

    // A month course per season month (created once)
    async function ensureMonthCourse(season, m) {
        if (m.course_id) {
            const ok = await dbConfig.get('SELECT id FROM courses WHERE id = $1', [m.course_id]);
            if (ok) return false;
        }
        const dates = season.config.dates.filter(x => x.date.startsWith(m.key)).map(x => x.date).sort();
        const r = await dbConfig.run(`
            INSERT INTO courses (name, description, course_type, duration_weeks, start_date, end_date, instructor,
                schedule_info, session_dates, required_student_type, season_id)
            VALUES ($1, $2, 'crew_practice', $3, $4, $5, $6, $7, $8, 'crew_member', $9) ${P ? 'RETURNING id' : ''}`,
            [`${season.name} · ${m.label}`, `Crew season practices in ${m.label}. Register at /season.`, dates.length || 1,
                dates[0] || null, dates[dates.length - 1] || null, 'Goutham & Monica',
                'Tue 6:30–9:30pm, Fri 6:30–10:30pm at Theatre Puget Sound; some Sundays 11am–1pm at Whim W\'Him',
                JSON.stringify(dates), season.id]);
        const courseId = newId(r);
        const s = await dbConfig.run(`
            INSERT INTO course_slots (course_id, slot_name, difficulty_level, capacity, start_time, end_time, location)
            VALUES ($1, 'Main Session', 'All Levels', 999, '18:30', '21:30', $2) ${P ? 'RETURNING id' : ''}`,
            [courseId, 'Theatre Puget Sound / Whim W\'Him']);
        await dbConfig.run("INSERT INTO course_pricing (course_slot_id, pricing_type, price) VALUES ($1, 'full_package', $2)", [newId(s), m.fee]);
        m.course_id = Number(courseId);
        return true;
    }
    async function ensureSeason() {
        let season = await loadSeason(SLUG);
        if (!season) {
            await dbConfig.run('INSERT INTO crew_seasons (slug, name, config) VALUES ($1, $2, $3)', [SLUG, DEFAULT_CONFIG.title, JSON.stringify(DEFAULT_CONFIG)]);
            season = await loadSeason(SLUG);
        }
        let changed = false;
        // Email wording lives in the code: keep the saved copy in step with it
        if (season.slug === SLUG) {
            for (const k of ['practice_summary', 'mandatory_summary']) {
                if (JSON.stringify(season.config[k]) !== JSON.stringify(DEFAULT_CONFIG[k])) { season.config[k] = DEFAULT_CONFIG[k]; changed = true; }
            }
        }
        for (const m of season.config.months) changed = (await ensureMonthCourse(season, m)) || changed;
        if (changed) await saveConfig(season);
        return season;
    }

    // ---------- emails ----------
    function shell(title, inner) {
        return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f2f2f0;font-family:Arial,Helvetica,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f2f2f0;padding:20px 0;"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;color:#1a1a1a;">
${inner}
</table></td></tr></table></body></html>`;
    }
    const H2 = (t) => `<div style="font-family:Impact,'Arial Black',sans-serif;font-size:20px;letter-spacing:.3px;color:#1a1a1a;margin:0 0 10px;text-transform:uppercase;">${t}</div>`;
    const ROW = (inner, pad = '0 32px 24px') => `<tr><td style="padding:${pad};font-size:15px;line-height:1.55;color:#1a1a1a;">${inner}</td></tr>`;

    function announcement(season, name, link) {
        const c = season.config;
        const events = c.events.map((e, i) => `<tr><td style="padding:8px 0;${i < c.events.length - 1 ? 'border-bottom:1px solid #e2e2de;' : ''}font-weight:bold;color:#1a1a1a;">${esc(e.name)}</td><td align="right" style="padding:8px 0;${i < c.events.length - 1 ? 'border-bottom:1px solid #e2e2de;' : ''}color:#555555;">${esc(dayLabel(e.date).replace(/^\w+, /, ''))}</td></tr>`).join('');
        const venues = c.practice_summary.map(p => {
            const v = c.venues[p.venue] || {};
            return `<td width="50%" valign="top" style="padding:4px;"><div style="background:#f4f4f2;border-radius:12px;padding:14px;color:#1a1a1a;">
<div style="font-weight:bold;color:#1a1a1a;">${esc(p.when)}</div><div style="color:#555555;font-size:13px;">${esc(p.time)}</div>
<div style="margin-top:8px;font-size:13px;color:#1a1a1a;">${esc(v.name || '')}<br><span style="color:#555555;">${esc(v.address || '').replace(', Seattle', '<br>Seattle')}</span></div></div></td>`;
        }).join('');
        const fees = c.months.map(m => `<b>${money(m.fee)}</b> ${esc(m.label)}`).join(' · ');
        const action = `Please register using the button below. Confirm which events you can perform at, and pick the practice days you'll attend. You can miss at most ${c.max_skips} practices. If you'll miss more, reach out to me before registering.`;
        const inner = `
<tr><td style="padding:30px 32px 28px;text-align:center;background:#0b0b0d;">
  <div style="font-family:Impact,'Arial Black',sans-serif;color:#ffd60a;font-size:26px;text-transform:uppercase;letter-spacing:.5px;">Dreamers Dance Crew 2.0</div>
  <div style="font-family:Impact,'Arial Black',sans-serif;font-size:30px;line-height:1.15;margin:16px 0 6px;text-transform:uppercase;color:#ffffff;">${esc(c.title)}</div>
  <div style="color:#d4d4d8;font-size:14px;">Practices start ${esc(c.starts)}</div>
</td></tr>
${ROW(`<p style="margin:0 0 14px;">Hi ${esc(name || 'there')},</p><p style="margin:0;">Our first competition season as Dreamers 2.0 is here, and I'm excited to get started with you!</p>`, '26px 32px 24px')}
${ROW(`${H2('Event Schedule')}<table width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:15px;">${events}</table>`)}
${ROW(`${H2('Where we practice')}<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${venues}</tr></table>`)}
${ROW(`<div style="background:#fff4c2;border-radius:12px;padding:16px;"><div style="font-weight:bold;color:#6b5300;margin-bottom:6px;">Mandatory days</div>${c.mandatory_summary.map(t => `<div style="font-size:14px;color:#1a1a1a;">${esc(t)}</div>`).join('')}</div>`)}
${ROW(`${H2('Season fee')}<div>${fees}, however many practices you attend. You can pay it all at once or month by month.</div>
<div style="color:#555555;font-size:13px;margin-top:6px;">Competition registration fees (if any) and payment for costumes will be announced in January. No refunds.</div>`)}
${ROW(`<div><b>Action Required:</b> ${esc(action)}</div>`)}
${ROW(`<a href="${esc(link)}" style="display:block;text-align:center;background:#ffd60a;color:#0b0b0d;text-decoration:none;font-weight:bold;font-size:16px;border-radius:12px;padding:16px;">Register for the season</a>`)}
${ROW("<p style=\"margin:0;\">I'm excited for this season together!<br>Goutham &amp; Monica</p>", '0 32px 32px')}`;
        const subject = `Dreamers 2.0: ${c.title} registration`;
        const text = `Hi ${name || 'there'},

Our first competition season as Dreamers 2.0 is here, and I'm excited to get started with you!

EVENT SCHEDULE
${c.events.map(e => `- ${e.name}: ${dayLabel(e.date)}`).join('\n')}

WHERE WE PRACTICE
${c.practice_summary.map(p => `- ${p.when}, ${p.time}: ${c.venues[p.venue].name}, ${c.venues[p.venue].address}`).join('\n')}

MANDATORY DAYS
${c.mandatory_summary.map(t => `- ${t}`).join('\n')}

SEASON FEE
${c.months.map(m => `${money(m.fee)} ${m.label}`).join(', ')}, however many practices you attend. You can pay it all at once or month by month.
Competition registration fees (if any) and payment for costumes will be announced in January. No refunds.

ACTION REQUIRED: ${action}

Register for the season: ${link}

I'm excited for this season together!
Goutham & Monica`;
        return { subject, html: shell(subject, inner), text };
    }

    function simpleEmail(subject, name, paras, button) {
        const body = paras.map(p => `<p style="margin:0 0 14px;">${p}</p>`).join('');
        const btn = button ? `<a href="${esc(button.url)}" style="display:block;text-align:center;background:#ffd60a;color:#0b0b0d;text-decoration:none;font-weight:bold;font-size:16px;border-radius:12px;padding:15px;margin-top:8px;">${esc(button.label)}</a>` : '';
        const inner = `<tr><td style="padding:22px 32px;text-align:center;background:#0b0b0d;font-family:Impact,'Arial Black',sans-serif;color:#ffd60a;font-size:26px;text-transform:uppercase;">Dreamers Dance Crew</td></tr>
${ROW(`<p style="margin:0 0 14px;">Hi ${esc(name || 'there')},</p>${body}${btn}<p style="margin:18px 0 0;">Goutham &amp; Monica</p>`, '24px 32px 30px')}`;
        const strip = (s) => String(s).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
        const text = `Hi ${name || 'there'},\n\n${paras.map(strip).join('\n\n')}${button ? `\n\n${button.label}: ${button.url}` : ''}\n\nGoutham & Monica`;
        return { subject, html: shell(subject, inner), text };
    }

    // ---------- public: the registration page (/season) ----------
    app.get('/season', (req, res) => res.sendFile(require('path').join(__dirname, '..', 'public', 'season.html')));

    app.get('/api/season', asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const c = season.config;
        res.json({
            name: season.name, slug: season.slug, open: await seasonOpen(season), venmo_username: await venmoName(),
            config: { title: c.title, starts: c.starts, max_skips: c.max_skips, events: c.events, venues: c.venues,
                months: c.months.map(m => ({ key: m.key, label: m.label, fee: m.fee })), dates: c.dates }
        });
    }));

    async function findDancer(email) {
        return dbConfig.get('SELECT id, first_name, last_name, email, student_type, is_tester, archived_at FROM students WHERE LOWER(email) = LOWER($1)', [String(email || '').trim()]);
    }
    async function activeSignup(seasonId, studentId) {
        const s = await dbConfig.get('SELECT * FROM season_signups WHERE season_id = $1 AND student_id = $2', [seasonId, studentId]);
        if (!s) return null;
        const live = await dbConfig.get("SELECT COUNT(*) AS n FROM registrations WHERE season_signup_id = $1 AND payment_status <> 'canceled'", [s.id]);
        return { ...s, active: Number(live?.n) > 0 };
    }

    app.post('/api/season/check', asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const st = await findDancer((req.body || {}).email);
        if (!st || st.archived_at) return res.json({ status: 'not_found' });
        const tester = isTrue(st.is_tester);
        if (st.student_type !== 'crew_member' && !tester) return res.json({ status: 'not_crew', first_name: st.first_name });
        const existing = await activeSignup(season.id, st.id);
        if (existing && existing.active) return res.json({ status: 'registered', first_name: st.first_name, plan: existing.plan });
        if (!tester && !(await seasonOpen(season))) return res.json({ status: 'closed', first_name: st.first_name });
        res.json({ status: 'ok', first_name: st.first_name, last_name: st.last_name, max_skips: allowedSkips(season.config, st.id) });
    }));

    app.post('/api/season/signup', asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const cfg = season.config;
        const { email, events: rawEvents, skipped: rawSkipped, plan } = req.body || {};
        const st = await findDancer(email);
        if (!st || st.archived_at) return res.status(404).json({ error: "We couldn't find that email." });
        const tester = isTrue(st.is_tester);
        if (st.student_type !== 'crew_member' && !tester) return res.status(403).json({ error: 'This registration is for crew members only.' });
        if (!tester && !(await seasonOpen(season))) return res.status(400).json({ error: 'Registration is closed.' });
        for (const e of cfg.events) {
            if (e.required && !(rawEvents || {})[e.key]) return res.status(400).json({ error: `${e.name} is required for everyone this season.` });
        }
        if (plan !== 'full' && plan !== 'monthly') return res.status(400).json({ error: 'Choose how you want to pay.' });
        const events = cleanEvents(cfg, rawEvents);
        const skippable = new Set(cfg.dates.filter(x => !x.mandatory).map(x => x.date));
        const skipped = [...new Set(Array.isArray(rawSkipped) ? rawSkipped.map(String) : [])];
        if (skipped.some(x => !skippable.has(x))) return res.status(400).json({ error: "Mandatory days can't be skipped." });
        const maxSkips = allowedSkips(cfg, st.id);
        if (skipped.length > maxSkips) return res.status(400).json({ error: `You can miss at most ${maxSkips} practices. If you'll miss more, reach out to Goutham.` });

        const existing = await activeSignup(season.id, st.id);
        if (existing && existing.active) return res.status(409).json({ error: "You're already registered for this season." });
        if (existing) {
            await dbConfig.run('DELETE FROM registrations WHERE season_signup_id = $1', [existing.id]);
            await dbConfig.run('DELETE FROM season_signups WHERE id = $1', [existing.id]);
        }
        const r = await dbConfig.run(`INSERT INTO season_signups (season_id, student_id, events, skipped, plan) VALUES ($1, $2, $3, $4, $5) ${P ? 'RETURNING id' : ''}`,
            [season.id, st.id, JSON.stringify(events), JSON.stringify(skipped), plan]);
        const signupId = newId(r);
        const days = attending(cfg, events, skipped);
        const group = plan === 'full' ? `season-${season.id}-${signupId}` : null;
        for (const m of cfg.months) {
            await dbConfig.run(`
                INSERT INTO registrations (student_id, course_id, payment_amount, payment_status, registration_type, selected_dates,
                    payment_method, is_test, combo_group, season_signup_id)
                VALUES ($1, $2, $3, 'pending', 'season', $4, 'Venmo', $5, $6, $7)`,
                [st.id, m.course_id, m.fee, JSON.stringify(days.filter(x => x.startsWith(m.key))), dbBool(tester), group, signupId]);
        }
        const dueNow = plan === 'full' ? cfg.months.reduce((s, m) => s + Number(m.fee), 0) : Number(cfg.months[0].fee);

        // "We got your registration" (only when student emails are switched on, like other student emails)
        if ((await setting('email_notifications_enabled')) === 'true') {
            const yes = cfg.events.filter(e => events[e.key]).map(e => e.name).join(', ');
            const later = cfg.months.slice(1).map(m => `${money(m.fee)} in ${m.label}`).join(', ');
            const mail = simpleEmail(`We got your ${cfg.title} registration`, st.first_name, [
                `Thanks for signing up for <b>${esc(cfg.title)}</b>.`,
                `<b>Events:</b> ${esc(yes)}<br><b>Practices:</b> ${days.length}${skipped.length ? ` (can't make ${esc(skipped.map(dayLabel).join(', '))})` : ' (every practice)'}<br><b>Payment:</b> ${money(dueNow)} now${plan === 'monthly' && later ? `, then ${esc(later)}` : ''}`,
                "We'll verify your payment and then send you a confirmation email. To change your days or events, reach out to Goutham."
            ]);
            mailer.sendCustomEmail(st.email, mail).catch(err => console.error('❌ season received email:', err.message));
        }
        res.json({ success: true, signup_id: signupId, amount_due: dueNow });
    }));

    // ---------- admin: Season Planner ----------
    async function plannerData(season) {
        const cfg = season.config;
        const rows = await dbConfig.all(`
            SELECT ss.*, s.first_name, s.last_name, s.email, s.is_tester
            FROM season_signups ss JOIN students s ON s.id = ss.student_id
            WHERE ss.season_id = $1 ORDER BY LOWER(s.first_name), LOWER(s.last_name)`, [season.id]);
        const regs = rows.length ? await dbConfig.all(`SELECT id, course_id, payment_status, payment_amount, season_signup_id FROM registrations
            WHERE season_signup_id IN (${rows.map((_, i) => '$' + (i + 1)).join(',')})`, rows.map(r => r.id)) : [];
        const monthOf = {};
        for (const m of cfg.months) monthOf[m.course_id] = m.key;
        return rows.map(r => {
            const events = parse(r.events, {});
            const skipped = parse(r.skipped, []);
            const mine = regs.filter(x => Number(x.season_signup_id) === Number(r.id));
            const payments = {};
            for (const x of mine) payments[monthOf[x.course_id]] = { registration_id: Number(x.id), status: x.payment_status, amount: Number(x.payment_amount) };
            return {
                id: Number(r.id), student_id: Number(r.student_id), name: [r.first_name, r.last_name].filter(Boolean).join(' '), email: r.email,
                is_test: isTrue(r.is_tester), plan: r.plan, events, skipped, attending: attending(cfg, events, skipped), payments,
                cancelled: mine.length > 0 && mine.every(x => x.payment_status === 'canceled'), created_at: r.created_at
            };
        });
    }
    async function crewMembers() {
        return dbConfig.all(`SELECT id, first_name, last_name, email FROM students
            WHERE student_type = 'crew_member' AND archived_at IS NULL AND ${P ? '(is_tester IS NOT TRUE)' : '(is_tester IS NULL OR is_tester = 0)'}
            ORDER BY LOWER(first_name), LOWER(last_name)`);
    }

    app.get('/api/admin/season', requireAuth, asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const signups = await plannerData(season);
        const crew = await crewMembers();
        const feb = season.config.months[1];
        const reminderCount = feb ? signups.filter(s => !s.is_test && !s.cancelled && s.plan === 'monthly' && s.payments[feb.key] && s.payments[feb.key].status === 'pending').length : 0;
        res.json({
            id: season.id, name: season.name, config: season.config, open: await seasonOpen(season),
            link: `${siteUrl(req)}/season`, announcement_sent_at: season.announcement_sent_at, announcement_count: season.announcement_count,
            crew_count: crew.length, reminder_count: reminderCount, signups,
            crew: crew.map(c => ({ id: Number(c.id), name: [c.first_name, c.last_name].filter(Boolean).join(' ') })),
            exceptions: Object.entries(season.config.exceptions || {}).map(([id, n]) => {
                const c = crew.find(x => String(x.id) === id);
                return { student_id: Number(id), name: c ? [c.first_name, c.last_name].filter(Boolean).join(' ') : `Student #${id}`, max_skips: n };
            })
        });
    }));

    // Exception: let one dancer miss more practices than the season's limit (max_skips null/'' removes it)
    app.put('/api/admin/season/exceptions', requireAuth, asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const { student_id, max_skips } = req.body || {};
        const st = await dbConfig.get('SELECT id FROM students WHERE id = $1', [student_id]);
        if (!st) return res.status(404).json({ error: 'Student not found' });
        const ex = season.config.exceptions || {};
        if (max_skips === null || max_skips === '' || max_skips === undefined) delete ex[String(st.id)];
        else {
            const n = Number(max_skips);
            if (!Number.isInteger(n) || n < 0 || n > season.config.dates.length) return res.status(400).json({ error: 'Enter how many practices they may miss' });
            ex[String(st.id)] = n;
        }
        season.config.exceptions = ex;
        await saveConfig(season);
        res.json({ success: true, exceptions: ex });
    }));

    // Change a dancer's events or days (owner only)
    app.put('/api/admin/season/signups/:id', requireAuth, asyncHandler(async (req, res) => {
        const season = await loadSeason();
        const s = await dbConfig.get('SELECT * FROM season_signups WHERE id = $1 AND season_id = $2', [req.params.id, season && season.id]);
        if (!s) return res.status(404).json({ error: 'Signup not found' });
        const cfg = season.config;
        const body = req.body || {};
        const events = body.events ? cleanEvents(cfg, body.events) : parse(s.events, {});
        const skippable = new Set(cfg.dates.filter(x => !x.mandatory).map(x => x.date));
        const skipped = Array.isArray(body.skipped) ? [...new Set(body.skipped.map(String))].filter(x => skippable.has(x)) : parse(s.skipped, []);
        await dbConfig.run('UPDATE season_signups SET events = $1, skipped = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3', [JSON.stringify(events), JSON.stringify(skipped), s.id]);
        await syncSignupDates(cfg, { ...s, events: JSON.stringify(events), skipped: JSON.stringify(skipped) });
        res.json({ success: true });
    }));

    // Edit practice dates (time, venue, mandatory) and add new ones in a season month
    app.put('/api/admin/season/dates', requireAuth, asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const cfg = season.config;
        const list = Array.isArray((req.body || {}).dates) ? req.body.dates : null;
        if (!list) return res.status(400).json({ error: 'dates is required' });
        const months = new Set(cfg.months.map(m => m.key));
        const keys = new Set(cfg.events.map(e => e.key));
        const clean = [];
        for (const x of list) {
            const date = String(x.date || '');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: `Bad date: ${date}` });
            if (!months.has(date.slice(0, 7))) return res.status(400).json({ error: `${date} isn't in a season month (${[...months].join(', ')}). Ask Claude to add a new month.` });
            clean.push({ date, time: String(x.time || '').slice(0, 40), venue: cfg.venues[x.venue] ? x.venue : null, mandatory: keys.has(x.mandatory) ? x.mandatory : null });
        }
        const had = new Set(cfg.dates.map(x => x.date));
        const now = new Set(clean.map(x => x.date));
        if ([...had].some(x => !now.has(x))) return res.status(400).json({ error: "Practice dates can't be removed here (dancers may have picked them)." });
        if (now.size !== clean.length) return res.status(400).json({ error: 'A date is listed twice.' });
        cfg.dates = clean.sort((a, b) => a.date.localeCompare(b.date));
        await saveConfig(season);
        for (const m of cfg.months) {
            const ds = cfg.dates.filter(x => x.date.startsWith(m.key)).map(x => x.date);
            await dbConfig.run('UPDATE courses SET session_dates = $1, start_date = $2, end_date = $3, duration_weeks = $4 WHERE id = $5',
                [JSON.stringify(ds), ds[0] || null, ds[ds.length - 1] || null, ds.length || 1, m.course_id]);
        }
        const signups = await dbConfig.all('SELECT * FROM season_signups WHERE season_id = $1', [season.id]);
        for (const s of signups) await syncSignupDates(cfg, s);
        res.json({ success: true, dates: cfg.dates });
    }));

    app.get('/api/admin/season/export', requireAuth, asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const cfg = season.config;
        const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
        const head = ['Name', 'Email', ...cfg.events.map(e => e.name), 'Plan', ...cfg.months.map(m => `${m.label} payment`), 'Practices', "Can't make", ...cfg.dates.map(x => x.date)];
        const lines = [head.map(q).join(',')];
        for (const s of (await plannerData(season)).filter(x => !x.cancelled && !x.is_test)) {
            const set = new Set(s.attending);
            lines.push([s.name, s.email, ...cfg.events.map(e => (s.events[e.key] ? 'Yes' : 'No')), s.plan === 'full' ? 'Full season' : 'Monthly',
                ...cfg.months.map(m => { const p = s.payments[m.key]; return p ? (p.status === 'completed' ? 'Paid' : p.status === 'canceled' ? 'Cancelled' : 'Pending') : ''; }),
                s.attending.length, s.skipped.join(' '), ...cfg.dates.map(x => (set.has(x.date) ? 'Yes' : ''))].map(q).join(','));
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${season.slug}.csv"`);
        res.send(lines.join('\n'));
    }));

    // Announcement: preview (recipients + email), send a test, then send to the chosen crew members
    app.get('/api/admin/season/announcement', requireAuth, asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const mail = announcement(season, '[Name]', `${siteUrl(req)}/season`);
        const crew = await crewMembers();
        res.json({ subject: mail.subject, html: mail.html, sent_at: season.announcement_sent_at, sent_count: season.announcement_count,
            recipients: crew.map(c => ({ id: Number(c.id), name: [c.first_name, c.last_name].filter(Boolean).join(' '), email: c.email })) });
    }));

    app.post('/api/admin/season/announcement', requireAuth, asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const link = `${siteUrl(req)}/season`;
        const body = req.body || {};
        if (body.test) {
            const to = String(body.to || process.env.GMAIL_USER || '').trim();
            if (!to) return res.status(400).json({ error: 'No email address for the test' });
            await mailer.sendCustomEmail(to, announcement(season, 'Goutham', link));
            return res.json({ success: true, test_sent_to: to });
        }
        if (season.announcement_sent_at && !body.resend) return res.status(409).json({ error: 'Already sent. Send again?', already_sent: true });
        const ids = new Set((Array.isArray(body.student_ids) ? body.student_ids : []).map(Number));
        const crew = (await crewMembers()).filter(c => ids.has(Number(c.id)));
        if (!crew.length) return res.status(400).json({ error: 'Pick at least one crew member' });
        let sent = 0; const failed = [];
        for (const c of crew) {
            try { await mailer.sendCustomEmail(c.email, announcement(season, c.first_name, `${link}?email=${encodeURIComponent(c.email)}`)); sent++; }
            catch (e) { failed.push({ email: c.email, error: e.message }); }
        }
        if (sent) await dbConfig.run('UPDATE crew_seasons SET announcement_sent_at = CURRENT_TIMESTAMP, announcement_count = $1 WHERE id = $2', [sent, season.id]);
        res.json({ success: sent > 0, sent, failed });
    }));

    // Reminder for monthly payers whose next month is still unpaid (the owner presses the button)
    app.post('/api/admin/season/reminders', requireAuth, asyncHandler(async (req, res) => {
        const season = await loadSeason();
        if (!season) return res.status(404).json({ error: 'No crew season yet' });
        const cfg = season.config;
        const m = cfg.months.find(x => x.key === (req.body || {}).month) || cfg.months[1];
        if (!m) return res.status(400).json({ error: 'No month to remind about' });
        const user = await venmoName();
        const due = (await plannerData(season)).filter(s => !s.is_test && !s.cancelled && s.plan === 'monthly' && s.payments[m.key] && s.payments[m.key].status === 'pending');
        let sent = 0; const failed = [];
        for (const s of due) {
            const first = s.name.split(' ')[0];
            const mail = simpleEmail(`${cfg.title}: ${m.label} fee (${money(m.fee)})`, first, [
                `A quick reminder: your <b>${esc(m.label)}</b> fee for ${esc(cfg.title)} is <b>${money(m.fee)}</b>.`,
                `Please send it on Venmo to <b>@${esc(user)}</b>. We'll confirm by email once we've seen it.`
            ], { label: `Pay ${money(m.fee)} on Venmo`, url: venmoWeb(user, m.fee, `${first} ${cfg.title} ${m.label}`) });
            try { await mailer.sendCustomEmail(s.email, mail); sent++; } catch (e) { failed.push({ email: s.email, error: e.message }); }
        }
        res.json({ success: true, sent, failed, month: m.label });
    }));

    return { ensureSeason, loadSeason };
};

module.exports.DEFAULT_CONFIG = DEFAULT_CONFIG;
