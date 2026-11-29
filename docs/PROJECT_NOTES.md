# Project notes: decisions, links, setup and to-do

Read this with `CLAUDE.md` at the start of every session. `CLAUDE.md` says how the
code works; this file says **why** things are the way they are, where things live
outside the code, and what is still open. Keep it current: update it in the same
PR as any change that adds a decision, a link or a to-do.

## Links

| What | Where |
|---|---|
| Live site (students) | https://dance-registration-portal-production.up.railway.app |
| Admin portal | https://dance-registration-portal-production.up.railway.app/admin (also installed on the owner's iPhone as the "GouMo Admin" home-screen app) |
| Lite admin for helpers (approved emails only) | https://dance-registration-portal-production.up.railway.app/admin-lite (installs as "GouMo Admin Lite") |
| Lite admin design mockup (approved) | https://claude.ai/artifact/TYfQ9yje3k3wcwXz3XTz5K |
| Student "My classes" page | https://dance-registration-portal-production.up.railway.app/my |
| Privacy page (needed by Google) | https://dance-registration-portal-production.up.railway.app/privacy |
| Code | https://github.com/gouthamseattle/dance-registration-portal (currently public) |
| Hosting | Railway, Hobby (free-tier) plan; pushing to `main` deploys |
| Student-site design mockup (approved) | https://claude.ai/artifact/78KRwxMGmMVV5zsRJ6x7Wj |
| Admin design mockup (approved) | https://claude.ai/artifact/DYwNsw2zEddnwLra5CVEmQ |
| Instagram | https://instagram.com/goumo_dancechronicles |

## About GouMo (for copy and design)

- GouMo Dance Chronicles, Seattle. Founders of Dreamers Dance Crew (DDC); hosts of the
  annual DDC × GouMo Dance Competition & Showcase.
- Goutham: head instructor and choreographer. Monica: co-founder and instructor.
  Rudie (7+ years professional) and Supriya (3+ years) also teach.
- Styles: Locking, House, Hip-hop, plus choreography. Students are mostly from Seattle's
  Indian community; links are shared on WhatsApp, so the student side is phone-first.
- Tagline: "Train like you mean it." Line: "Led by a professional choreographer and
  dancers with multiple championships across India, now teaching in Seattle."

## Brand rules

- "Night Studio" look: dark background (#0B0B0D), GouMo yellow accent #FFD60A,
  Anton (headings) and Inter (body). Tokens live in `public/css/site.css`.
- The GouMo logo is the centrepiece of the home page; no big caption or photo hero.
- Copy must never sound harsh, and must never knock Bollywood or other dance classes.

## Decisions (and why)

- **Payments are confirmed by hand.** Automatic Venmo/Zelle detection was explored and
  dropped: the owners freelance, so no PayPal/Venmo business account; the Venmo
  account's Gmail is different from the GouMo Gmail; reading forwarded emails felt too
  complicated. Students see "We'll verify your payment and then send a confirmation email."
- **A registration is saved only when the student taps "I've sent the payment"**, so
  abandoned checkouts leave no records.
- **Email goes through the Gmail API over HTTPS**, because Railway blocks SMTP below the
  Pro plan and $20/month for Pro is too much for how rarely the portal is used.
- **Students sign in with email only** (no password or code). An emailed 6-digit code was
  offered and declined for now. The student page never shows admin notes or payment details.
- **Students are hidden, never deleted** (`archived_at`), so payment history stays intact.
- **Only the admin can cancel registrations.** Cancelling a paid one offers the spot to
  the waitlist automatically, in order, held for the "waitlist hold" time (default 24h).
- **"Classes taken" = paid registrations.** Old attendance records from before Oct 2026 show on
  profiles as "Attended (old records)". Since Nov 2026 attendance is "mark no shows only" (see below).
- **Crew members' crew practices are counted separately** from regular classes.
- **Crew practice can have several dates** at a fee per practice; students pick 1, 2 or all dates and the server works out the amount. No spot limit is needed for crew practice (set a large capacity).
- **Crew-only classes are hidden from the public home page.** Crew members register through the `/crew` link, shared only in the crew WhatsApp group; it opens the register page listing only crew-only classes.
- **The student "My classes" page stays minimal:** totals plus a list of class names
  and statuses. The admin profile has the full detail.
- **Levels are separate classes**; classes taken together are sold as **combos**.
- **gouthamseattle@gmail.com is the owner's test account** (mark it "test account" in
  admin): its registrations don't count in numbers, and it can register for full,
  closed or crew-only classes.

## Setup outside the code

- **Google Cloud project "GouMo Email"** (signed in with the GouMo Gmail): Gmail API
  enabled; Google Auth Platform app "GouMo" **published to production** (in "Testing" the
  sign-in expires after 7 days); OAuth client of type Web application with redirect URI
  `https://developers.google.com/oauthplayground`. The refresh token was made in the
  OAuth Playground with scope `https://www.googleapis.com/auth/gmail.send`.
  The Client ID, secret and refresh token are stored only in Railway variables
  (`GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`). Never put them in the code.
- **Admin → Settings → Test email** shows which email method is active and the exact
  error if sending fails.

## Payments: Venmo only (Oct 2026)

- Zelle is switched off with Admin → Settings → "Accept Zelle payments" (setting
  `zelle_enabled`, off by default). Checkout then goes straight to Venmo. The Zelle code stays,
  so it can be switched back on without a developer. Past Zelle payments keep their label.
- The Venmo username comes from Settings on every checkout; changing it there is enough.
  After a change, check both Venmo accounts for a few days before accepting pending payments.
- Checkout (approved mockup https://claude.ai/artifact/1L1Xer2J16pou6G3RmZGuG): payment
  screen → "Did you send the payment?" sheet (Yes, I've paid / Not yet) → "You're all done!"
  screen that tells the student they've done their part. "Your spot is confirmed once we
  receive your payment" sits under the button. The old PayPal "You're in!" screen is gone.

## Attendance (Nov 2026)

- Approved mockup: https://claude.ai/artifact/2g72cAojccNxHbZBuzb6ux
- Everyone registered for a class date (not cancelled, not a test account) counts as **Attended**. In Admin →
  Attendance (and the lite admin's Attendance tab) you pick the class (one list, newest class date first), and tap
  **No show** on anyone who didn't come; each tap saves. **Done** marks the class date as checked
  ("Checked" / "Not checked" on the list). Helpers can mark the last 7 days; the admin any past date.
- Tables `attendance_no_shows` (registration + date, who marked) and `attendance_checks` (class date checked, by whom).
- Progress on My classes counts **attended** dates only ("Attended 6 of 9"); rank reads "Your rank · 4th of 20 students".
  A missed date shows a small "No show" tag in the student's history. Students never see counts or money.
- Main admin only (no refunds, so these are just for the owner): student profile Attended / No shows / Attendance %,
  dashboard turnout per class and "Attendance to check: N class dates" (last 14 days, not checked).

## Waitlist offers and "Can't make it" (Nov 2026)

- Mockup (approved): https://claude.ai/artifact/AwBPYvAm9LLT2UKJHRGpCC
- **Free classes:** students tap "Can't make it?" on My classes (confirm sheet, no undo). The spot frees up straight
  away and the next person on the waitlist is emailed. Students can't give up paid classes (no refunds).
- **Every waitlist offer** (free give-up, or the admin cancelling a paid spot) is held for the "Waitlist hold" time
  (Settings, default 3 hours) but never past **30 minutes before class**; no new offers inside those 30 minutes.
- When an offer runs out: if they **opened the link** they keep their place (first in line); if they **never opened it**
  they move to the end of the waitlist and get a short "you missed it" email. Then the next person is offered it.
  The server checks every 10 minutes (Railway; no laptop needed) and also the moment a link is tapped.
- Admin → Waitlists: each card counts only people still in line (**Waiting**, **Spot offered** = offer still running,
  **Got a spot** = registered from the waitlist). Finished classes show **Class is over**; **Clear waitlist** removes
  everyone left on a class's list. The dashboard "On waitlists" counts only classes that aren't over.
- Tapping the link late counts as trying: they go to the front of the line and see "Sorry, this offer expired… still
  first in line", or "Register now" if the spot is still open and nobody else is waiting, or "Registration has closed"
  inside the 30-minute cutoff. Column `waitlist.link_opened_at`.
- Next (designed, not built): paid "Offer my spot", where the taker pays the giver directly on Venmo, the giver
  confirms (or it finishes after 1 hour), claim hold 3 hours, offers only when someone is on the waitlist.

## Free classes (Nov 2026)

- A class is free when its fee is set to $0 in the class form (every saved price is $0). The fee box can't be
  left blank any more; type 0 for free.
- Students see "Free" on the card, no payment screen, and one "Confirm my spot" button. The registration is
  confirmed straight away (payment method "Free") and the normal confirmation email goes out (worded
  "Your spot is confirmed", "Fee: Free"). The server decides "free" from the saved prices, never from the phone,
  so paid classes behave exactly as before (a $0 amount for a paid class is still rejected).

## My classes page and progress (Nov 2026)

- Page order: highlighted "Your progress" card → next class (Add to calendar, Directions) →
  "Coming up" dates by week → History (5 shown, "Show all") → Browse classes, details. No waitlists.
- "Your progress" has two panels: **Crew practices** (crew members only) and **GouMo classes**
  (everyone; = every class that isn't a crew practice). Each shows a % ring, "x of y" and rank.
- Counting: every registration that isn't cancelled (payment status ignored), one per class date.
  Total for % = all class dates of that kind from the person's first one to today. Hidden classes
  count. Settings "Count crew practices from" (`crew_progress_start`, empty = all) applies to crew practices; "Count GouMo classes from" (`goumo_progress_start`, empty = Jan 1, 2026) to GouMo classes. Each panel shows a small "Since <date>" tag. Classes with no real registrations (e.g. "Test class") don't count as held. Classes running at the same time still count separately (owner chose not to change this yet). For "Teaches as" to work, the class's Instructor field must name the person (many older classes have it blank).
- "Teaches as" on a student's admin profile (e.g. Rudie for Rudhresh, Supriya): classes whose
  instructor matches are left out of that person's counts and totals.
- Rank: crew practices among current crew members, GouMo classes among all students (not hidden,
  not test accounts); 5+ held; by number of classes attended, then % (changed Nov 2026 so regulars rank above short perfect records); ties share a rank.
- Badges are switched OFF (owner: too early for new members); `SHOW_BADGES` in my.js.
- Calculated in `studentProgress()` in server.js, returned as `progress` by `/api/my/profile`.
- Mockup (approved): https://claude.ai/artifact/JBEr2UNNxFhLxjMz8VRcV9

## Instructor bios (home page)

- Cards show role, years and style tags (styles each person *teaches*): Goutham Locking,
  Hip-hop, House, Choreography; Monica Locking, Choreography; Rudie and Supriya Choreography.
- Tapping a card opens a bio sheet with highlights and "Classes with <name>" (open classes whose
  `instructor` field contains that name). Bio text lives in `INSTRUCTORS` in `public/js/home.js`.
- Sources: Goutham's and Monica's bio posters (Documents/Posters/goumo-posters/assets/instructors),
  Rudie's and Supriya's text from the owner. Monica is "Founder · Locking specialist"; no names
  of the lockers she trained with. No "teaching vibe" lines.
- Mockup (approved): https://claude.ai/artifact/S3QjJsmgqdAtbmThGS39b4

## Dashboard student tiles (Nov 2026)

- **Students** = unique people with at least one paid (confirmed) registration, ever. **Active students** = unique
  people with a paid registration made in the last 6 months (by registration date). Test accounts and hidden students
  are left out; free classes count (confirmed at $0). They replaced the "Registered" tile. `/api/admin/student-metrics`.

## Admin Students table (Nov 2026)

- Mockup (approved): https://claude.ai/artifact/WR39A7dwhYV3zxBhJfF5zR
- Columns: Student, Type, Rank ("3rd of 42" / "Not ranked yet"), Attended, Held, Attendance %, No shows, Joined (first class),
  Last class. Switch **GouMo classes | Crew practices** (crew = crew members only). Tap a header to sort (default Rank).
- Same calculation as My classes (`/api/admin/students-progress`, mirrors `studentProgress`). Main admin only.
  Instagram, experience and classes paid moved to the profile; type changes via the bulk bar.

## Lite admin for helpers (`/admin-lite`)

- Replaces the parked payment checker. The owner approves emails in Admin → Settings →
  Other admins; approving (or "Resend invite") emails them the link, first sign-in and
  iPhone home-screen steps, even when student confirmation emails are off.
- Each helper sets their own password on first sign-in. Accepted risk: someone who knows an
  approved email could set it first, so helpers sign in soon after approval. Reset = remove
  and approve again (a fresh invite goes out).
- Helpers see classes with registration open, or closed in the last 7 days
  (`courses.registration_closed_at`), crew practices included, test registrations hidden.
  They can accept, cancel ("Are you sure?" only, no reason) and download a class CSV.
  Accept/cancel behave exactly like the full admin; only the owner can undo a cancel.
  `registrations.handled_by` records who acted.
- The invite email uses the black/yellow GouMo look; student emails are still the older
  pink design (possible later update).

## Crew Season 2027 (Nov 2026)

- Mockup (approved): https://claude.ai/artifact/NX59eSJ9GzfKktWer14Tx3 (registration page, announcement email, Season Planner).
- Registration link: `/season`. The announcement email gives each dancer `/season?email=<their email>`, which skips the
  email step. The `/crew` link also shows a "Crew Season 2027 · Register for the season" card at the top for crew
  members while season registration is open (its button skips the email step too). Events: No Flex Zone Feb 20 (required: can't submit
  without it), World of Dance Feb 28, NDDL Regional Mar 6 (Yes/No only, no Maybe). 22 practices Jan 5 – Feb 26.
- Dancers tap the days they'll be there (picked days turn yellow; mandatory days are already in, darker and locked)
  and can leave out at most 2 practices; Submit stays off until enough are picked (emergencies: reach out to Goutham).
  Changed from "start in, tap the days you can't make" after the owner found that confusing.
  Submit always responds: a pop-up says what's missing ("If you'll miss more than 2 practices, reach out to Goutham").
  **Exceptions:** Season Planner → Exceptions lets the owner allow one dancer to miss more (`config.exceptions`, student id → number).
  Mandatory: Feb 16, 18, 19, 20 for everyone; Feb 23, 25, 26 only for World of Dance dancers (times TBA).
  Sundays at Whim W'Him are optional. NDDL practice days come later (Admin → Crew Season → Edit practice dates;
  a new month, e.g. March, needs a code change).
- Venues: Theatre Puget Sound (Armory, 305 Harrison St, Seattle 98109): Tue/Thu 6:30–9:30pm, Fri 6:30–10:30pm.
  Whim W'Him (1716 2nd Ave N, Seattle 98109): Sundays 11am–1pm, Fri Feb 19 7–9pm.
- Fee: $200 January, $250 February (more sessions), however many practices. Pay $450 upfront or monthly. No partial
  seasons. Competition registration fees (if any) and costumes are announced in January. No refunds.
- Venmo flow as for classes ("I've sent the payment", the owner verifies, confirmation email). Helpers can Mark paid in the
  lite admin. February reminder is a button (reminder only), not automatic, because scheduled jobs are less reliable on
  the free plan.
- After submitting, only the owner can change a dancer's days or events (Season Planner → tap the name).
- Announcement email text is fixed in `routes/season.js` (ask Claude to change wording). The owner previews it, sends a
  test, then sends to the ticked crew members (each gets their own email); sending again asks first.
- The commitment checkbox from the first mockup was dropped by the owner.

## How we work

- The owner is a data engineer, not a front-end developer: explain web things simply,
  and keep token cost low.
- **New features: design first, then a mockup, and build only after the owner approves.**
- Every change: a branch, a PR, GitHub Actions runs the smoke tests, **the owner merges
  on GitHub**, Railway deploys `main`.
- `npm install` doesn't work in Claude's cloud sandbox, so screens are checked with a
  small mock server plus Playwright and sample data; the real server is tested in CI.
- `gh pr create` is blocked there (GraphQL); open PRs with `gh api repos/.../pulls`.
- Pages are served with `Cache-Control: no-cache`; scripts and styles use `?v=` numbers.
  Phones that cached an old version before that change may need one hard refresh.

## To-do / parked

- [ ] Set `ADMIN_PASSWORD` and `SESSION_SECRET` in Railway (deferred by the owner).
- [ ] Consider making the GitHub repo private.
- [ ] Remove unused npm packages, debug endpoints and PayPal leftovers.
- [ ] Open each older class in the new class form and save it once (fills dates, instructor, fees).
- [ ] Run Admin → Students → Data check on live data and fix what it finds.
- [ ] Ideas, not yet requested: emailed sign-in code for students, class reminder emails,
      a "you joined the waitlist" email.

## Crew link and sign-in (Nov 2026)

- The crew link (`/crew`) shows crew members every class they can take: crew practices first, then
  all GouMo classes (owner: crew members should have access to all classes). The home page still
  hides crew-only classes.
- The registration page skips the email step when the phone already remembers an email (also after
  pressing Back from checkout). "Use a different email" switches accounts.
- Class list cards (approved mockup https://claude.ai/artifact/4mgSPm2XSMeec2PMP1rgiR): one card for every
  class type: kicker + price like the home page, instructor photo(s) (`/images/<name>.jpg`, matched from the
  Instructor field), Dates/Time/Location/Spots grid, full-width yellow Register button; green bar when
  registered. No logo watermark (owner tried it and declined). The home page (classes and combos) uses the
  same card; styles live in `site.css` (`.class-card-v2`, `.cc-*`), the photo helper in `class-info.js`.
- Pressing Back from checkout on iPhone restores the page from memory; the class list clears its loading
  screen on `pageshow` so it isn't stuck on "Loading".
