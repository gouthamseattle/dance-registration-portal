/**
 * Admin → Crew Season (Season Planner). Approved mockup: https://claude.ai/artifact/NX59eSJ9GzfKktWer14Tx3
 * Event lineups, who's at each practice (filter by event), payments (Mark paid uses the normal
 * confirm route, so the confirmation email goes out), announcement email, monthly reminders,
 * date editing and CSV. API: /api/admin/season* (routes/season.js). Styles: .sp-* in admin.css.
 *
 *   GouMoSeason.mount(element)
 */
(function () {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + Number(n || 0).toLocaleString('en-US');
  const day = (iso, o) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', Object.assign({ timeZone: 'UTC' }, o || { month: 'short', day: 'numeric' }));
  const LOW = 5;
  async function api(method, url, body) {
    const r = await fetch(url, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || `Error ${r.status}`); e.data = data; throw e; }
    return data;
  }

  function mount(root) {
    let D = null, filter = 'all';
    const live = () => D.signups.filter((s) => !s.cancelled);
    const counted = () => live().filter((s) => !s.is_test);

    async function load() {
      root.innerHTML = '<p class="text-muted">Loading…</p>';
      try { D = await api('GET', '/api/admin/season'); draw(); }
      catch (e) { root.innerHTML = `<p class="text-danger">${esc(e.message)}</p>`; }
    }
    function dialog(html, wide) {
      const d = document.createElement('dialog');
      d.className = 'sp-dialog' + (wide ? ' wide' : '');
      d.innerHTML = html;
      document.body.appendChild(d);
      d.addEventListener('close', () => d.remove());
      d.querySelectorAll('[data-close]').forEach((b) => b.onclick = () => d.close());
      d.showModal();
      return d;
    }

    function draw() {
      const c = D.config, people = live();
      const shown = people.filter((s) => filter === 'all' || s.events[filter]);
      const dates = c.dates;
      const lineups = c.events.map((e) => {
        const yes = counted().filter((s) => s.events[e.key]);
        return `<div class="sp-card"><div class="sp-line"><div><b>${esc(e.name)}</b><div class="sp-muted">${esc(day(e.date, { weekday: 'short', month: 'short', day: 'numeric' }))}</div></div><div class="sp-big">${yes.length}</div></div>
          <div class="sp-muted sp-small">${yes.length ? esc(yes.map((s) => s.name).join(', ')) : 'Nobody yet'}</div></div>`;
      }).join('');
      const pills = [['all', 'All dancers'], ...c.events.map((e) => [e.key, e.name])].map(([k, l]) =>
        `<button type="button" class="sp-pill ${filter === k ? 'on' : ''}" data-f="${k}" aria-pressed="${filter === k}">${esc(l)}</button>`).join('');
      const head = dates.map((x) => `<th class="${x.mandatory ? 'must' : ''}" title="${esc((x.time || 'TBA') + ' · ' + ((c.venues[x.venue] || {}).name || 'TBA'))}">${esc(day(x.date, { month: 'short' }))}<br>${Number(x.date.slice(8))}</th>`).join('');
      const rows = shown.map((s) => {
        const on = new Set(s.attending);
        return `<tr><th scope="row"><button type="button" class="sp-name" data-edit="${s.id}">${esc(s.name)}${s.is_test ? ' <span class="sp-tag">test</span>' : ''}</button></th>
          ${dates.map((x) => `<td class="${x.mandatory ? 'must' : ''} ${on.has(x.date) ? 'yes' : ''}">${on.has(x.date) ? '✓' : '·'}</td>`).join('')}
          <td class="tot">${s.attending.length}</td></tr>`;
      }).join('');
      const counts = dates.map((x) => {
        const n = shown.filter((s) => !s.is_test && s.attending.includes(x.date)).length;
        return `<td class="${n < LOW ? 'low' : ''}">${n}</td>`;
      }).join('');
      const months = c.months;
      const pay = people.map((s) => {
        const cells = months.map((m) => {
          const p = s.payments[m.key];
          if (!p) return '<td>–</td>';
          const paid = p.status === 'completed';
          return `<td><span class="sp-status ${paid ? 'paid' : p.status === 'canceled' ? 'off' : 'due'}">${paid ? 'Paid' : p.status === 'canceled' ? 'Cancelled' : 'Pending'}</span></td>`;
        }).join('');
        const pending = months.map((m) => s.payments[m.key]).filter((p) => p && p.status === 'pending');
        const btn = !pending.length ? '' : s.plan === 'full'
          ? `<button type="button" class="btn btn-sm btn-outline-warning" data-pay="${pending[0].registration_id}" data-label="${esc(s.name)}: full season ${money(pending.reduce((t, p) => t + p.amount, 0))}">Mark paid (${money(pending.reduce((t, p) => t + p.amount, 0))})</button>`
          : `<button type="button" class="btn btn-sm btn-outline-warning" data-pay="${pending[0].registration_id}" data-label="${esc(s.name)}: ${esc(months.find((m) => s.payments[m.key] === pending[0]).label)} ${money(pending[0].amount)}">Mark ${esc(months.find((m) => s.payments[m.key] === pending[0]).label)} paid</button>`;
        return `<tr><td><b>${esc(s.name)}</b>${s.is_test ? ' <span class="sp-tag">test</span>' : ''}<div class="sp-muted sp-small">${esc(s.email)}</div></td><td class="sp-muted">${s.plan === 'full' ? 'Full season · ' + money(months.reduce((t, m) => t + Number(m.fee), 0)) : 'Monthly'}</td>${cells}<td class="text-end">${btn}</td></tr>`;
      }).join('');
      const sent = D.announcement_sent_at ? `Sent ${esc(new Date(D.announcement_sent_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))} to ${D.announcement_count}` : 'Send announcement';
      const later = months[1];

      root.innerHTML = `
        <div class="sp-actions">
          <button type="button" class="btn btn-outline-light" id="spAnnounce">${sent}</button>
          ${later ? `<button type="button" class="btn btn-outline-light" id="spRemind" ${D.reminder_count ? '' : 'disabled'}>Send ${esc(later.label)} reminders (${D.reminder_count})</button>` : ''}
          <button type="button" class="btn btn-outline-light" id="spDates">Edit practice dates</button>
          <a class="btn btn-warning" href="/api/admin/season/export">Download CSV</a>
        </div>
        <p class="sp-muted sp-small">Registration link: <a href="${esc(D.link)}" target="_blank" rel="noopener">${esc(D.link)}</a> · ${counted().length} of ${D.crew_count} crew members registered${D.open ? '' : ' · <b>registration is closed</b> (turn it on for the January class in Classes)'}</p>
        <div class="sp-grid3">${lineups}</div>
        <section class="sp-card">
          <div class="sp-line wrap"><h3 class="sp-h">Who's at each practice</h3><div class="sp-pills">${pills}</div></div>
          <div class="sp-muted sp-small">Headcounts under ${LOW} are highlighted. Gold columns are mandatory days. Tap a name to change their events or days.</div>
          ${shown.length ? `<div class="sp-scroll"><table class="sp-table"><thead><tr><th scope="col">Dancer</th>${head}<th scope="col">Total</th></tr></thead>
            <tbody>${rows}<tr class="sp-count"><th scope="row">Headcount</th>${counts}<td></td></tr></tbody></table></div>` : '<p class="sp-muted">No registrations yet.</p>'}
        </section>
        <section class="sp-card">
          <h3 class="sp-h">Exceptions</h3>
          <div class="sp-muted sp-small">Everyone can miss at most ${c.max_skips} practices. Let a dancer miss more here before they register.</div>
          ${(D.exceptions || []).length ? `<table class="sp-table sp-pay"><tbody>${D.exceptions.map((x) => `<tr><td><b>${esc(x.name)}</b></td><td>Can miss ${x.max_skips}</td><td class="text-end"><button type="button" class="btn btn-sm btn-outline-light" data-unex="${x.student_id}">Remove</button></td></tr>`).join('')}</tbody></table>` : ''}
          <div class="sp-line wrap" style="justify-content:flex-start">
            <label class="visually-hidden" for="spExWho">Dancer</label>
            <select id="spExWho" class="form-select" style="max-width:260px"><option value="">Choose a crew member…</option>${(D.crew || []).map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>
            <label for="spExN" class="sp-small">Can miss</label>
            <input id="spExN" type="number" min="0" max="${c.dates.length}" value="${c.max_skips + 1}" class="form-control" style="width:90px">
            <button type="button" class="btn btn-warning" id="spExAdd">Allow</button>
          </div>
        </section>
        <section class="sp-card">
          <h3 class="sp-h">Payments</h3>
          ${people.length ? `<div class="sp-scroll"><table class="sp-table sp-pay"><thead><tr><th>Dancer</th><th>Plan</th>${months.map((m) => `<th>${esc(m.label)} · ${money(m.fee)}</th>`).join('')}<th></th></tr></thead><tbody>${pay}</tbody></table></div>` : '<p class="sp-muted">No payments yet.</p>'}
          <div class="sp-muted sp-small">To cancel a registration, use Registrations (or the lite admin) as for any class.</div>
        </section>`;

      root.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { filter = b.dataset.f; draw(); });
      root.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => editDancer(D.signups.find((s) => s.id === Number(b.dataset.edit))));
      root.querySelectorAll('[data-pay]').forEach((b) => b.onclick = async () => {
        if (!window.confirm(`Mark paid? ${b.dataset.label}\nA confirmation email goes to the dancer.`)) return;
        b.disabled = true;
        try { await api('PUT', `/api/admin/registrations/${b.dataset.pay}/confirm-payment`, {}); await load(); }
        catch (e) { alert(e.message); b.disabled = false; }
      });
      root.querySelector('#spAnnounce').onclick = announce;
      if (root.querySelector('#spRemind')) root.querySelector('#spRemind').onclick = remind;
      root.querySelector('#spDates').onclick = editDates;
      const setEx = async (student_id, max_skips) => {
        try { await api('PUT', '/api/admin/season/exceptions', { student_id, max_skips }); load(); } catch (e) { alert(e.message); }
      };
      root.querySelector('#spExAdd').onclick = () => {
        const who = Number(root.querySelector('#spExWho').value);
        if (!who) return alert('Choose a crew member.');
        setEx(who, Number(root.querySelector('#spExN').value));
      };
      root.querySelectorAll('[data-unex]').forEach((b) => b.onclick = () => setEx(Number(b.dataset.unex), null));
    }

    function editDancer(s) {
      const c = D.config;
      const ev = Object.assign({}, s.events);
      const skip = new Set(s.skipped);
      const d = dialog(`<form method="dialog" class="sp-form">
        <h3 class="sp-h">${esc(s.name)}</h3>
        ${c.events.map((e) => `<label class="sp-check"><input type="checkbox" data-ev="${e.key}" ${ev[e.key] ? 'checked' : ''} ${e.required ? 'disabled' : ''}> ${esc(e.name)}${e.required ? ' (required)' : ''}</label>`).join('')}
        <div class="sp-muted sp-small">Practice days they're coming to (mandatory days follow their events):</div>
        <div class="sp-days">${c.dates.filter((x) => !x.mandatory).map((x) => `<label class="sp-check"><input type="checkbox" data-day="${x.date}" ${skip.has(x.date) ? '' : 'checked'}> ${esc(day(x.date, { weekday: 'short', month: 'short', day: 'numeric' }))}</label>`).join('')}</div>
        <div class="sp-line"><button type="button" class="btn btn-outline-light" data-close>Cancel</button><button type="button" class="btn btn-warning" id="spSave">Save</button></div>
      </form>`);
      d.querySelector('#spSave').onclick = async () => {
        const events = {}; d.querySelectorAll('[data-ev]').forEach((i) => { events[i.dataset.ev] = i.checked; });
        const skipped = [...d.querySelectorAll('[data-day]')].filter((i) => !i.checked).map((i) => i.dataset.day);
        try { await api('PUT', `/api/admin/season/signups/${s.id}`, { events, skipped }); d.close(); load(); }
        catch (e) { alert(e.message); }
      };
    }

    async function announce() {
      let A;
      try { A = await api('GET', '/api/admin/season/announcement'); } catch (e) { return alert(e.message); }
      const d = dialog(`<div class="sp-form">
        <h3 class="sp-h">Send announcement</h3>
        <div class="sp-muted sp-small">Subject: ${esc(A.subject)}. Each dancer gets their own email with their name.</div>
        <iframe class="sp-preview" sandbox title="Email preview"></iframe>
        <div class="sp-line"><input type="email" class="form-control" id="spTestTo" placeholder="Test address (blank = the GouMo Gmail)"><button type="button" class="btn btn-outline-light" id="spTest">Send a test to me</button></div>
        <div class="sp-line"><b>Crew members (${A.recipients.length})</b><span><button type="button" class="btn btn-link btn-sm" id="spAll">All</button><button type="button" class="btn btn-link btn-sm" id="spNone">None</button></span></div>
        <div class="sp-days">${A.recipients.map((r) => `<label class="sp-check"><input type="checkbox" data-r="${r.id}" checked> ${esc(r.name)} <span class="sp-muted sp-small">${esc(r.email)}</span></label>`).join('')}</div>
        ${A.sent_at ? `<div class="sp-warn">Already sent on ${esc(new Date(A.sent_at).toLocaleString())} to ${A.sent_count}. Sending again emails everyone ticked a second time.</div>` : ''}
        <div class="sp-line"><button type="button" class="btn btn-outline-light" data-close>Close</button><button type="button" class="btn btn-warning" id="spSend">Send</button></div>
      </div>`, true);
      d.querySelector('.sp-preview').srcdoc = A.html;
      const boxes = () => [...d.querySelectorAll('[data-r]')];
      const label = () => { d.querySelector('#spSend').textContent = `Send to ${boxes().filter((b) => b.checked).length} crew members`; };
      boxes().forEach((b) => b.onchange = label); label();
      d.querySelector('#spAll').onclick = () => { boxes().forEach((b) => { b.checked = true; }); label(); };
      d.querySelector('#spNone').onclick = () => { boxes().forEach((b) => { b.checked = false; }); label(); };
      d.querySelector('#spTest').onclick = async (e) => {
        e.target.disabled = true;
        try { const r = await api('POST', '/api/admin/season/announcement', { test: true, to: d.querySelector('#spTestTo').value.trim() }); alert(`Test sent to ${r.test_sent_to}`); }
        catch (err) { alert(err.message); }
        e.target.disabled = false;
      };
      d.querySelector('#spSend').onclick = async (e) => {
        const ids = boxes().filter((b) => b.checked).map((b) => Number(b.dataset.r));
        if (!ids.length) return alert('Tick at least one crew member.');
        if (!window.confirm(`Send the announcement to ${ids.length} crew members now?`)) return;
        e.target.disabled = true; e.target.textContent = 'Sending…';
        try {
          const r = await api('POST', '/api/admin/season/announcement', { student_ids: ids, resend: !!A.sent_at });
          alert(`Sent to ${r.sent}${r.failed.length ? `. Failed: ${r.failed.map((f) => f.email).join(', ')}` : ''}`);
          d.close(); load();
        } catch (err) { alert(err.message); e.target.disabled = false; label(); }
      };
    }

    async function remind() {
      const m = D.config.months[1];
      if (!window.confirm(`Email a ${m.label} fee reminder (${money(m.fee)}) to the ${D.reminder_count} monthly payers who haven't paid ${m.label} yet?`)) return;
      try { const r = await api('POST', '/api/admin/season/reminders', { month: m.key }); alert(`Reminders sent: ${r.sent}${r.failed.length ? `. Failed: ${r.failed.map((f) => f.email).join(', ')}` : ''}`); }
      catch (e) { alert(e.message); }
    }

    function editDates() {
      const c = D.config;
      const venueOpts = (v) => `<option value="">TBA</option>${Object.entries(c.venues).map(([k, x]) => `<option value="${k}" ${v === k ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}`;
      const mustOpts = (v) => `<option value="">Optional</option>${c.events.map((e) => `<option value="${e.key}" ${v === e.key ? 'selected' : ''}>Mandatory · ${esc(e.name)}</option>`).join('')}`;
      const row = (x, isNew) => `<tr><td>${isNew ? `<input type="date" class="form-control form-control-sm" data-k="date">` : `<span data-k="date" data-v="${x.date}">${esc(day(x.date, { weekday: 'short', month: 'short', day: 'numeric' }))}</span>`}</td>
        <td><input class="form-control form-control-sm" data-k="time" value="${esc(x.time || '')}" placeholder="TBA"></td>
        <td><select class="form-select form-select-sm" data-k="venue">${venueOpts(x.venue)}</select></td>
        <td><select class="form-select form-select-sm" data-k="mandatory">${mustOpts(x.mandatory)}</select></td></tr>`;
      const d = dialog(`<div class="sp-form">
        <h3 class="sp-h">Practice dates</h3>
        <div class="sp-muted sp-small">Change times and places, or add a date in ${esc(c.months.map((m) => m.label).join(' or '))}. New dates are added to every dancer's days. Dates can't be removed here.</div>
        <div class="sp-scroll"><table class="sp-table sp-dates"><thead><tr><th>Date</th><th>Time</th><th>Place</th><th>Type</th></tr></thead><tbody>${c.dates.map((x) => row(x)).join('')}</tbody></table></div>
        <div class="sp-line"><button type="button" class="btn btn-outline-light" id="spAdd">Add a date</button><span><button type="button" class="btn btn-outline-light" data-close>Cancel</button> <button type="button" class="btn btn-warning" id="spSaveDates">Save</button></span></div>
      </div>`, true);
      d.querySelector('#spAdd').onclick = () => d.querySelector('tbody').insertAdjacentHTML('beforeend', row({}, true));
      d.querySelector('#spSaveDates').onclick = async () => {
        const dates = [...d.querySelectorAll('tbody tr')].map((tr) => {
          const g = (k) => tr.querySelector(`[data-k="${k}"]`);
          return { date: g('date').dataset.v || g('date').value, time: g('time').value.trim(), venue: g('venue').value || null, mandatory: g('mandatory').value || null };
        }).filter((x) => x.date);
        try { await api('PUT', '/api/admin/season/dates', { dates }); d.close(); load(); }
        catch (e) { alert(e.message); }
      };
    }

    load();
    return { refresh: load };
  }
  window.GouMoSeason = { mount };
})();
