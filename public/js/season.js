/**
 * Crew season registration page (/season). Approved mockup: https://claude.ai/artifact/NX59eSJ9GzfKktWer14Tx3
 * 1) email → 2) events (Yes/No), practice calendar (tap the days you'll come; mandatory days are already in;
 *    at most max_skips practices left out),
 * payment plan + Venmo → "I've sent the payment" saves it → 3) done.
 * The server checks everything again (routes/season.js).
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + Number(n || 0).toLocaleString('en-US');
  const day = (iso, o) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', Object.assign({ timeZone: 'UTC' }, o || { weekday: 'short', month: 'short', day: 'numeric' }));
  const screen = () => $('screen');
  const LOCK = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  let S = null;            // season from /api/season
  const st = { email: '', name: '', events: {}, picked: [], plan: 'full', busy: false, error: '' };

  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  }
  const cfg = () => S.config;
  const isReq = (k) => !!(cfg().events.find((e) => e.key === k) || {}).required;
  const locked = (x) => !!x.mandatory && (isReq(x.mandatory) || !!st.events[x.mandatory]);
  const inSeason = (x) => !x.mandatory || locked(x);
  const maxSkips = () => (Number.isInteger(st.maxSkips) ? st.maxSkips : cfg().max_skips);
  const total = () => cfg().months.reduce((s, m) => s + Number(m.fee), 0);
  const dueNow = () => (st.plan === 'full' ? total() : Number(cfg().months[0].fee));

  // ---------- 1) email ----------
  function emailScreen(msg) {
    screen().innerHTML = `
      <form class="ss-card" id="emailForm">
        <h2>Let's start</h2>
        <label for="em" class="small">Your email (the one you use with GouMo)</label>
        <input class="input" id="em" type="email" autocomplete="email" required value="${esc(st.email)}">
        ${msg ? `<div class="err">${msg}</div>` : ''}
        <button class="btn btn-primary btn-block" type="submit">Continue</button>
      </form>`;
    $('emailForm').onsubmit = (e) => { e.preventDefault(); checkEmail($('em').value.trim()); };
  }
  async function checkEmail(email) {
    {
      st.email = email;
      try { localStorage.setItem('goumo_email', st.email); } catch (_) { /* private mode */ }
      try {
        const r = await post('/api/season/check', { email: st.email });
        if (r.status === 'ok') { st.name = r.first_name || ''; st.maxSkips = Number.isInteger(r.max_skips) ? r.max_skips : cfg().max_skips; formScreen(); return; }
        if (r.status === 'registered') return doneScreen(true);
        if (r.status === 'not_found') return emailScreen("We couldn't find that email. Use the email you registered with GouMo, or reach out to Goutham.");
        if (r.status === 'not_crew') return emailScreen('This registration is for Dreamers Dance Crew members. If you think that\'s a mistake, reach out to Goutham.');
        if (r.status === 'closed') return emailScreen('Registration for this season is closed. Reach out to Goutham.');
      } catch (err) { emailScreen(esc(err.message)); }
    }
  }

  // ---------- 2) the form ----------
  function eventsHtml() {
    return cfg().events.map((e) => `
      <div class="ev">
        <div><b>${esc(e.name)}</b><span class="muted small">${esc(day(e.date))}${e.required ? ' · required for everyone' : e.key === 'wod' ? ' · Yes locks its practice days' : e.note ? ' · ' + esc(e.note) : ''}</span></div>
        ${e.required ? '<span class="req">Yes · required</span>' : `<div class="yn" role="group" aria-label="${esc(e.name)}">
          <button type="button" data-ev="${e.key}" data-v="1" class="${st.events[e.key] === true ? 'on' : ''}" aria-pressed="${st.events[e.key] === true}">Yes</button>
          <button type="button" data-ev="${e.key}" data-v="0" class="${st.events[e.key] === false ? 'on' : ''}" aria-pressed="${st.events[e.key] === false}">No</button></div>`}
      </div>`).join('');
  }
  function calendarHtml() {
    const byDate = {};
    cfg().dates.forEach((x) => { byDate[x.date] = x; });
    return cfg().months.map((m) => {
      const [y, mo] = m.key.split('-').map(Number);
      const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay();
      const len = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      let cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<span class="dow" aria-hidden="true">${d}</span>`).join('');
      for (let i = 0; i < first; i++) cells += '<span></span>';
      for (let n = 1; n <= len; n++) {
        const iso = `${m.key}-${String(n).padStart(2, '0')}`;
        const x = byDate[iso];
        if (!x || !inSeason(x)) { cells += `<button type="button" class="none" disabled aria-label="${esc(day(iso))}, no practice">${n}</button>`; continue; }
        const lock = locked(x), on = !lock && st.picked.includes(iso);
        const v = (S.config.venues[x.venue] || {}).name;
        const label = `${day(iso)}${x.time ? ', ' + x.time : ''}${v ? ', ' + v : ''}, ${lock ? 'mandatory' : on ? 'picked' : 'not picked'}`;
        const dot = x.venue === 'whim' ? 'dot ring' : x.venue ? 'dot' : 'dot no';
        cells += `<button type="button" class="${lock ? 'must' : on ? 'pick' : 'prac'}" data-d="${iso}" ${lock ? 'aria-disabled="true"' : `aria-pressed="${on}"`} aria-label="${esc(label)}"><span>${n}</span>${lock ? LOCK : `<span class="${dot}"></span>`}</button>`;
      }
      return `<div class="mon">${esc(m.label)} ${y}</div><div class="cal">${cells}</div>`;
    }).join('');
  }
  function keyHtml() {
    const v = cfg().venues;
    return `<div class="key">
      <div class="key-row"><span><i class="sw" style="background:#26262D;border:1px solid #45454F"></i>Not picked</span><span><i class="sw" style="background:var(--accent)"></i>You'll be there</span><span><i class="sw" style="background:#B89A00"></i>Mandatory (locked)</span></div>
      <span><i class="dot" style="color:var(--text)"></i>${esc(v.tps.name)}, ${esc(v.tps.address)} · Tue/Thu 6:30–9:30pm, Fri 6:30–10:30pm</span>
      <span><i class="dot ring" style="color:var(--text)"></i>${esc(v.whim.name)}, ${esc(v.whim.address)} · Sundays 11am–1pm, Fri Feb 19 7–9pm</span>
      <span>Tap a day to see its time and place. Days without a dot: time and place to be announced.</span>
    </div>`;
  }
  // Optional practice days in the season (mandatory ones are counted for them)
  const optional = () => cfg().dates.filter((x) => !x.mandatory).map((x) => x.date);
  const skippedNow = () => optional().filter((d) => !st.picked.includes(d));
  function pickText() {
    const all = cfg().dates.filter(inSeason).length, max = maxSkips();
    const chosen = all - skippedNow().length, need = all - max;
    if (chosen >= need) return { ok: true, text: `${chosen} of ${all} practices picked ✓${chosen < all ? ` (missing ${all - chosen})` : ''}` };
    return { ok: false, text: `${chosen} of ${all} picked · pick at least ${need} (you can miss at most ${max})` };
  }
  // In-page pop-up (browser pop-ups can be blocked). Button takes them back to the section to fix.
  function notice(title, text, sectionId) {
    const wrap = document.createElement('div');
    wrap.className = 'ss-modal';
    wrap.innerHTML = `<div class="ss-card" role="alertdialog" aria-modal="true" aria-labelledby="nt" aria-describedby="nd">
      <h2 id="nt">${esc(title)}</h2><p id="nd" style="margin:0">${esc(text)}</p>
      <button class="btn btn-primary btn-block" type="button">OK, take me there</button></div>`;
    document.body.appendChild(wrap);
    const close = () => { wrap.remove(); const el = $(sectionId); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    wrap.querySelector('button').onclick = close;
    wrap.onclick = (e) => { if (e.target === wrap) close(); };
    wrap.querySelector('button').focus();
  }
  function formScreen() {
    const c = cfg();
    const sk = pickText();
    const answered = c.events.every((e) => e.required || typeof st.events[e.key] === 'boolean');
    const later = c.months.slice(1).map((m) => `${money(m.fee)} in ${m.label}`).join(', ');
    screen().innerHTML = `
      <div class="ss-card"><p style="margin:0">Hi ${esc(st.name || 'there')}! Three quick steps and you're in.</p></div>
      <section class="ss-card" aria-labelledby="h1e"><h2 id="h1e">1 · Events</h2>${eventsHtml()}</section>
      <section class="ss-card" aria-labelledby="h2e">
        <h2 id="h2e">2 · Practice days</h2>
        <div><b>Tap the days you'll be there.</b> Mandatory days are already in. You can miss at most ${maxSkips()} practices.</div>
        <div class="skipbox ${sk.ok ? 'good' : 'full'}" aria-live="polite">${esc(sk.text)}</div>
        <button type="button" class="btn btn-ghost" id="pickAll" style="align-self:flex-start">Pick all days</button>
        <div id="calWrap">${calendarHtml()}</div>
        <div class="small muted" id="dayInfo" aria-live="polite"></div>
        ${keyHtml()}
      </section>
      <section class="ss-card" aria-labelledby="h3e">
        <h2 id="h3e">3 · Payment</h2>
        <div class="muted small">Same fee however many practices you pick.</div>
        <button type="button" class="plan ${st.plan === 'full' ? 'on' : ''}" data-plan="full" aria-pressed="${st.plan === 'full'}"><span><b>Pay full season</b><br><span class="muted small">${c.months.map((m) => m.label).join(' + ')}</span></span><b class="amt">${money(total())}</b></button>
        <button type="button" class="plan ${st.plan === 'monthly' ? 'on' : ''}" data-plan="monthly" aria-pressed="${st.plan === 'monthly'}"><span><b>Pay monthly</b><br><span class="muted small">${money(c.months[0].fee)} now · ${esc(later)}</span></span><b class="amt">${money(c.months[0].fee)}</b></button>
        <div class="venmo">
          <div class="muted small">Send on Venmo to</div>
          <div style="font-weight:700;font-size:17px">@${esc(S.venmo_username)}</div>
          <div class="muted small">Amount: <b style="color:var(--text)">${money(dueNow())}</b> · Note: your name + "Crew Season"</div>
          <a class="btn btn-outline btn-block" href="${venmoLink()}">Open Venmo &amp; pay ${money(dueNow())}</a>
        </div>
        <div class="note-warn">Your spot is confirmed only after GouMo verifies your payment.</div>
      </section>
      ${st.error ? `<div class="err" role="alert">${esc(st.error)}</div>` : ''}
      ${st.confirming ? `<div class="ss-card" role="alertdialog" aria-labelledby="cfq" style="border-color:var(--accent)">
        <b id="cfq">Did you send ${money(dueNow())} on Venmo to @${esc(S.venmo_username)}?</b>
        <button class="btn btn-primary btn-block" id="yesPaid" type="button" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Saving…' : "Yes, I've paid"}</button>
        <button class="btn btn-outline btn-block" id="notYet" type="button">Not yet</button>
      </div>` : `<button class="btn btn-primary btn-block" id="submitBtn" type="button">I've sent the payment · Submit</button>`}
      <div class="muted small center">After you submit, only GouMo can change your days or events.</div>`;

    screen().querySelectorAll('[data-ev]').forEach((b) => b.onclick = () => {
      st.events[b.dataset.ev] = b.dataset.v === '1';
      rerender();
    });
    screen().querySelectorAll('.cal [data-d]').forEach((b) => b.onclick = () => {
      const iso = b.dataset.d, x = cfg().dates.find((d) => d.date === iso);
      const v = (cfg().venues[x.venue] || {});
      $('dayInfo').textContent = `${day(iso)} · ${x.time || 'Time TBA'} · ${v.name || 'Place TBA'}${locked(x) ? ' · mandatory' : ''}`;
      if (locked(x)) return;
      const i = st.picked.indexOf(iso);
      if (i >= 0) st.picked.splice(i, 1); else st.picked.push(iso);
      rerender(iso);
    });
    $('pickAll').onclick = () => { st.picked = optional(); rerender(); };
    screen().querySelectorAll('[data-plan]').forEach((b) => b.onclick = () => { st.plan = b.dataset.plan; rerender(); });
    if ($('submitBtn')) $('submitBtn').onclick = () => {
      if (!answered) {
        const left = c.events.filter((e) => !e.required && typeof st.events[e.key] !== 'boolean').map((e) => e.name).join(' and ');
        return notice('One more answer', `Please answer Yes or No for ${left}.`, 'h1e');
      }
      if (!sk.ok) {
        const all = cfg().dates.filter(inSeason).length, out = skippedNow().length;
        return notice(`You can miss only ${maxSkips()} practices`,
          `You've left out ${out} of ${all} practices. Tap the days you'll be there (or "Pick all days"). If you'll miss more than ${maxSkips()} practices, reach out to Goutham before registering.`, 'h2e');
      }
      st.confirming = true; rerender(); $('yesPaid').focus();
    };
    if ($('yesPaid')) { $('yesPaid').onclick = submit; $('notYet').onclick = () => { st.confirming = false; rerender(); }; }
  }
  // Re-draw but keep the scroll position (and the tapped day's info line)
  function rerender(focusDate) {
    const y = window.scrollY, info = $('dayInfo') && $('dayInfo').textContent;
    formScreen();
    window.scrollTo(0, y);
    if (info && $('dayInfo')) $('dayInfo').textContent = info;
    if (focusDate) { const b = screen().querySelector(`[data-d="${focusDate}"]`); if (b) b.focus(); }
  }
  function venmoLink() {
    const note = `${st.name || ''} Crew Season`.trim();
    const amt = dueNow();
    const phone = /iPhone|iPad|Android/i.test(navigator.userAgent);
    return phone
      ? `venmo://paycharge?txn=pay&recipients=${encodeURIComponent(S.venmo_username)}&amount=${amt}&note=${encodeURIComponent(note)}`
      : `https://venmo.com/${encodeURIComponent(S.venmo_username)}?txn=pay&amount=${amt}&note=${encodeURIComponent(note)}`;
  }
  async function submit() {
    st.busy = true; st.error = ''; rerender();
    try {
      // Skips on days that are no longer part of the season (an event switched to No) don't count
      const skipped = skippedNow();
      await post('/api/season/signup', { email: st.email, events: Object.assign({}, st.events, Object.fromEntries(cfg().events.filter((e) => e.required).map((e) => [e.key, true]))), skipped, plan: st.plan });
      doneScreen(false);
    } catch (err) {
      st.busy = false; st.confirming = false; st.error = err.message; rerender();
    }
  }

  // ---------- 3) done ----------
  function doneScreen(already) {
    window.scrollTo(0, 0);
    screen().innerHTML = `
      <div class="ss-card center">
        <h2>${already ? "You're already registered" : "You're all done!"}</h2>
        <p style="margin:0">${already
          ? `We already have your registration for ${esc(cfg().title)}. To change your days or events, reach out to Goutham.`
          : "Thanks! We'll verify your payment and then send you a confirmation email."}</p>
        ${!already && st.plan === 'monthly' ? `<p class="muted small" style="margin:0">Your ${esc(cfg().months.slice(1).map((m) => `${m.label} fee (${money(m.fee)})`).join(', '))} is due later. We'll send you a reminder.</p>` : ''}
        <a class="btn btn-outline btn-block" href="/my">See My classes</a>
      </div>`;
  }

  async function init() {
    try {
      const r = await fetch('/api/season');
      if (!r.ok) throw new Error();
      S = await r.json();
    } catch (_) {
      screen().innerHTML = '<p class="muted center">No crew season is open right now.</p>';
      return;
    }
    $('title').textContent = cfg().title;
    $('subtitle').textContent = `Starts ${cfg().starts} · ${cfg().dates.length} practices · ${cfg().events.length} events`;
    document.title = `${cfg().title} · Dreamers Dance Crew`;
    const q = new URLSearchParams(location.search).get('email');
    try { st.email = q || localStorage.getItem('goumo_email') || ''; } catch (_) { st.email = q || ''; }
    // Link with ?email= (from the email or the /crew card): skip the email step
    if (q) checkEmail(q.trim()); else emailScreen();
  }
  init();
})();
