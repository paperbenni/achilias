# Achilias

A calmer frontend for ILIAS, built with **Bun, Next.js App Router, React, Tailwind CSS, and shadcn/ui (Radix Nova)**. Freiburg’s ILIAS is the default instance. This is an independent project, not a university service.

## Quick start

### Run locally with npx

```sh
npx achilias
```

This runs the production build included in the published package, not a development server. It starts Achilias on your computer, opens the local URL (**http://127.0.0.1:3000** by default), and keeps encrypted sessions in your user data directory. Requires Node.js 22.19+ or Bun. Use `--port`, `--data-dir`, or `--no-open` to change the defaults. `bunx achilias` works too. Nothing is sent to a hosted Achilias server.

### Docker Compose

The published image is `ghcr.io/paperbenni/achilias:latest` (currently `linux/amd64`). With Docker and Compose v2 installed:

```sh
docker compose up -d
```

Open **http://127.0.0.1:3000**. To update later:

```sh
docker compose pull
docker compose up -d
```

Sessions and the encryption key persist in the `achilias-data` volume. Compose reads variables from a `.env` file next to `docker-compose.yml`; `.env.example` lists the available options. The example Compose file binds to `127.0.0.1`; password sign-in is always available, so do not expose it publicly unless the server may receive university credentials. Put HTTPS and a reverse proxy in front for anything public, and run exactly one replica. See [Configuration](#configuration) and the [deployment guide](docs/deployment.md).

On a non-amd64 machine, build the image locally and point Compose at it:

```sh
docker build -t achilias:local .
ACHILIAS_IMAGE=achilias:local docker compose up -d
```

### From source (development)

Use this when working on Achilias. For a local production build, use `npx achilias` above.

```sh
bun install
bun run dev --hostname 127.0.0.1
```

Open **http://127.0.0.1:3000**. Sign in on the homepage and pick a method; local use defaults to the password form. See [Sign-in methods](#sign-in-methods) for requirements and security notes.

Try **http://127.0.0.1:3000/?demo=1** without an account. Example courses, activities, and PDFs are explicitly marked as demo content. Demo bookmarks are isolated from connected accounts.

## Before connecting a real account

Live changes are **disabled by default**. Browse locally first and compare the parsed data with the original. ILIAS can still record visits, downloads, or read status while browsing. Follow the [real-instance testing guide](docs/live-testing.md) before enabling any grade, deadline, feedback, or explicit mark-as-read changes. Authenticated Freiburg compatibility still needs a controlled real-account test.

## Multiple users and instances

One server process supports separate user sessions and user-entered public HTTPS ILIAS base URLs. Users can sign in with the university password form, the laptop helper, or an existing ILIAS cookie; see [Sign-in methods](#sign-in-methods). See the [multi-user deployment guide](docs/deployment.md) for HTTPS/proxy configuration, account isolation, supported instance policy, and the single-process limit.

## Screenshots

The course and forum screens below use the demo workspace. All course names, materials, discussions, and saved items are examples. The connection screenshot shows the default username/password form.

![Achilias welcome screen with university sign-in and a link to explore the demo](docs/screenshots/welcome.png)

<details>
<summary>Courses at a glance</summary>

![Demo overview showing four course cards, search, and bookmarks](docs/screenshots/overview.png)

</details>

<details>
<summary>Dark mode</summary>

![Dark demo overview with readable course cards and navigation](docs/screenshots/overview-dark.png)

Choose **Light**, **Dark**, or **System** from the account menu at the bottom of the sidebar. Before connecting, use the appearance button at the top of the sign-in page. The preference stays on this browser and follows the operating system when set to System.

</details>

<details>
<summary>Materials and activities in one place</summary>

![Demo course showing folders, a downloadable file, and activities labeled as available in ILIAS](docs/screenshots/course.png)

</details>

<details>
<summary>Discussions without the maze</summary>

![Demo forum with searchable topics, unread counts, and pinned and closed discussions](docs/screenshots/forum.png)

</details>

<details>
<summary>Unread-only forum view</summary>

![Demo forum filtered to its two unread discussions, with the HTML-based feature notice and original ILIAS button](docs/screenshots/forum-unread.png)

</details>

<details>
<summary>A conversation you can follow</summary>

![Demo thread reader with formatted posts, reply context, unread navigation, and individual post links](docs/screenshots/thread.png)

</details>

<details>
<summary>Mobile course view</summary>

<img src="docs/screenshots/mobile-course.png" alt="Mobile demo course view with responsive navigation and learning materials" width="390" />

</details>

<details>
<summary>Mobile forum view</summary>

<img src="docs/screenshots/mobile-forum.png" alt="Mobile demo forum with unread filtering and readable discussion rows" width="390" />

</details>

<details>
<summary>Mobile thread reader</summary>

<img src="docs/screenshots/mobile-thread.png" alt="Mobile demo thread with unread navigation, formatted replies, reply context, and original-post links" width="390" />

</details>

<details>
<summary>Saved folders, files, and forums</summary>

![Saved demo items showing a folder, downloadable file, and forum together](docs/screenshots/saved.png)

</details>

<details>
<summary>Feature support and HTML-based integration labels</summary>

![Connection and feature settings distinguishing available features, HTML-based integrations, and activities that open in ILIAS](docs/screenshots/settings.png)

</details>

<details>
<summary>Sign-in dialog</summary>

<img src="docs/screenshots/connection.png" alt="Connection dialog with the default university username/password form and a link to the original ILIAS page" width="512" />

</details>

<details>
<summary>Exercise units and tutor submission review</summary>

![Demo exercise units with deadlines and links to review submissions](docs/screenshots/exercises.png)

![Tutor review of demo submissions with assessment, missing/late filters, downloads, marks, and separate private and learner feedback](docs/screenshots/submissions.png)

</details>

<details>
<summary>Assessment and unit deadline editing</summary>

<img src="docs/screenshots/assessment.png" alt="Demo assessment editor separating pass/fail, marks, and private tutor notes, with an original ILIAS fallback" width="560" />

![Exercise unit editor showing instructions, opening time, fixed deadline, late-submission deadline, and completion requirement](docs/screenshots/unit-settings.png)

</details>

<details>
<summary>Team submission review on mobile</summary>

<img src="docs/screenshots/mobile-submissions.png" alt="Mobile tutor view showing team submissions, review filters, and scoped assessment actions" width="390" />

</details>

## Sign-in methods

The sign-in form offers three tabs:

| Method | Default | What it needs | Notes |
| --- | --- | --- | --- |
| **Password** | Always available | Your university username and password | Achilias submits the real myLogin form over HTTPS, uses the password once, and keeps only ILIAS cookies. The password is never stored. Only use this on a server you control; accounts with MFA must use the helper. |
| **Helper** | Always available | Node.js 22.19+ or Bun on your laptop; Chromium downloads on first use | Opens the real university sign-in in a browser on your laptop and transfers only the resulting ILIAS cookies. No Achilias checkout is needed: run it with `npx achilias connect` or `bunx achilias connect`. The server needs no display or browser. |
| **Cookies** | Always available | An existing ILIAS session | Paste the `Cookie` header, just the session value, or a Playwright storageState/cookie JSON export. Achilias keeps only cookies for the exact ILIAS host and verifies the dashboard before connecting. |

Password sign-in accepts any public HTTPS ILIAS instance the user selects. It cannot be disabled. Do **not** deploy on a shared or public server: the server sees your university password, which may unlock more than ILIAS, and myLogin/SSO terms may prohibit credential proxying.

Cookies are bearer credentials: remove any export file after use and log out when finished. A server that cannot reach the same ILIAS network as your browser may reject the session.

The helper’s temporary connection code lasts ten minutes. Cancel and retry from the form if needed. On Freiburg’s real ILIAS page, select **Anmelden / Login**, complete **myLogin**, and wait until you reach ILIAS. The helper connects automatically.

## What works

- Server-rendered dashboard content, course/group browsing, nested folders and categories.
- Course and group pages distinguish guest access from membership, offer the ILIAS join action when available, and show an unavailable state instead of an unrelated redirect.
- Authenticated, streamed file downloads (range-capable, so seeking works), with native in-browser playback pages for video and audio files. Errors stay in the interface rather than opening a JSON error page.
- Course introduction text and original course-tool links.
- Native exercise/tutor workspace: Übungseinheiten, submission review and downloads, assessment status and marks, private tutor notes, learner feedback, and unit creation/fixed-deadline editing.
- Native forum browsing and reading: topic cards with discussion-text previews, thread search, unread filtering, pin/closed indicators, formatted posts, reply context, post links, chronological views, and thread/post pagination. Search and sorting apply to the loaded page.
- Native object readers for tests, surveys, learning modules (including page-by-page reading), wikis, blogs, glossaries, sessions, polls, bookings, media casts, and course work: ILIAS information screens, contents, and child items in Achilias, with every action that changes state kept as a deliberate **in ILIAS** handoff. Opening a test or survey here never starts an attempt. Live object pages are never prefetched.
- Account pages in the sidebar: **Calendar** (agenda list), **Mail** (inbox list with unread markers), and **Results & grades** (every test, survey, and exercise found across your courses). Creating appointments or sending mail stays in ILIAS.
- Explicit **Mark thread read** updates ILIAS using its currently offered action. Demo read status stays in this browser tab. Fresh live discussion links disable background data prefetch so unread/read requests happen when opened. Demo links may be prefetched.
- Course filtering, grid/list views, a dedicated **My courses** overview, and a keyboard-operated **Ctrl/Cmd+K** search palette. Search automatically includes enrolled courses and groups, even when they were never visited or bookmarked, alongside the current page, bookmarks, and recent history. Title matches rank first; accents and punctuation are ignored. After a short typing pause, search widens automatically into the current course or folder and its descendants, then across the **ILIAS repository**. Results show their paths and group current-container and enrolled-course matches ahead of other matches. Coverage depends on ILIAS' search index and your access permissions. Run `bun run test:search` for browser regression checks.
- Browser-local saved items and recently opened content, isolated per connection. These do not modify ILIAS favorites. Reconnecting creates a fresh connection and a separate saved-item namespace.
- Responsive navigation, loading/error/empty states, and explicit session-expiry handling.
- Unsupported objects remain visible with their original type and an **In ILIAS** handoff. Restricted objects retain their restrictions. The feature-status page explains the current coverage.

## What still opens in ILIAS

Advanced exercise workflows, custom/plugin objects, overall grade averages, embedded media, and administration use the original interface. Tests, surveys, wikis, learning modules, blogs, sessions, polls, bookings, media casts, course work, and glossaries are readable natively (see above), but starting attempts, answering, voting, booking, and editing remain in ILIAS on purpose. Interactive activity controls and rich course-page layouts are not reproduced. Plain text is extracted from course introductions; links, embedded media, and formatting require the original page. Course listings paginate natively when ILIAS exposes readable page links for that listing (the requested page must be one ILIAS offered; the URL is rebuilt server-side from ILIAS' own first page), with a visible notice and original-page link otherwise. Forum thread and post pages have native pagination when ILIAS exposes readable page controls, with an original-page fallback otherwise.

The dashboard adapter reads the courses and groups ILIAS exposes on your dashboard. If a course is missing, add it to the dashboard in ILIAS. This first version does not crawl every enrollment or invent deadlines/progress from incomplete data. New or custom themes may require selector changes. A course always retains an **Open in ILIAS** link.

The helper’s sign-in browser and your normal browser have separate cookie stores. Opening original ILIAS links in your normal browser can require another university sign-in.

## Reading forums

Open a forum from a course or a saved item. Try [the example forum](http://127.0.0.1:3000/forums/402?demo=1) and [an example discussion](http://127.0.0.1:3000/forums/402/threads/902?demo=1) locally.

- Find a topic or author, filter unread discussions, or sort the current page. Pinned threads stay at the top when sorting locally.
- Each topic card shows a preview of the discussion text. Long previews are clamped; open the card to read the complete discussion. Live previews load on demand as cards become visible, without ILIAS’s mark-read action.
- Follow the reply tree in **Conversation** view, or switch to **Oldest first** / **Newest first**. Parent links are shown only when the loaded tree establishes the relationship.
- Use **Jump to unread**, search the current posts, or copy a link to a specific post. Unread badges reflect the loaded ILIAS page, rather than inferred browser history.
- Choose **Mark thread read** when finished. This is an explicit upstream change, protected by a same-origin POST; simply opening a thread does not trigger that action from Achilias. ILIAS may still record normal visits/read events according to its settings.
- **Reply** posts directly when ILIAS offers a recognised post form on the loaded page and read-only mode is off: Achilias rediscovers the form, submits your plain text, and verifies the saved post by re-reading the thread. If verification fails it tells you to check ILIAS before posting again instead of retrying. The small arrow beside Reply always opens the original editor. Drafts are not presented as published posts. Closed threads retain ILIAS’s restrictions. New topics work the same way from the forum overview.

Moderators (and owners, where ILIAS allows) can also activate posts awaiting approval, delete posts, mark posts unread, and censor/uncensor posts with a moderator comment — each behind a confirmation dialog and verified by re-reading the thread. Post attachments upload with your reply or topic when ILIAS offers the file-wizard form (verified on the saved post) and download through your Achilias session (rediscovered from the thread each time, so a changed attachment list cannot download the wrong file). Post formatting includes paragraphs, lists, code, quotes, links, and tables. Bodies are sanitized before rendering; scripts, event handlers, remote images, and embeds are excluded. Posts with embedded content show a visible original-page handoff. Author aliases, moderation notices, and approval status are preserved from ILIAS. An unsupported layout or selected subtree produces a visible notice.

## Tutoring: Übungseinheiten and Abgaben

Open an **Exercise / Übung** from your course or saved items. The [example tutor workspace](http://127.0.0.1:3000/exercises/401?demo=1) and [example submissions](http://127.0.0.1:3000/exercises/401/units/501?demo=1) work without an account.

- Browse exercise units, instructions, opening times, deadlines, and completion requirements.
- Review the participant/team rows exposed to your account. Filter for unassessed, missing, or late submissions, or search the loaded names/logins/marks. Counts cover the loaded rows and any ILIAS-side filters; absent columns remain unknown. Further pagination and upstream filters remain available through the original-page button.
- Download a participant or team’s submission through the authenticated proxy. The server rediscovers the authorized download link instead of accepting arbitrary upstream URLs.
- Save **Not assessed / Passed / Failed**, a mark or points string, and a **private tutor note**. An individual edit is scoped to one upstream `listed_part_ids` row so it cannot accidentally save the whole table. ILIAS applies a team assessment to its members; the editor calls this out explicitly.
- Write **learner-visible feedback** separately. ILIAS may notify the learner or team on save. The adapter supports recognized feedback forms, including standard async modal URLs and opaque field names; unsupported forms keep their original-page fallback.
- Create file-submission units and edit supported units’ title, instructions, start, fixed deadline, late-submission deadline, and required/optional setting. Times use the ILIAS profile’s timezone. Editing instructions uses plain text; leaving them unchanged preserves existing rich formatting.

Tutor actions are bound to the displayed account connection, so changing accounts invalidates an open tutor form. Every live write reloads the current authorized form, checks for stale edits, and verifies the saved values. A failed or ambiguous verification asks you to check ILIAS before retrying. ILIAS retains its permission checks.

Learners additionally get a native submission panel (own delivered files, last submission, late flags, own-file downloads, their team members, and peer-review status) and can upload files natively when ILIAS offers the recognised two-step submission form; the upload is verified by re-reading the delivered-files list and never retried when the outcome is ambiguous. Deleting your own submitted file follows the same two-step confirmation and verification, as does ZIP upload when ILIAS offers the ZIP form (extraction is confirmed by re-reading the submission list). Tutors can also delete a unit natively through ILIAS two-step confirmation, verified against the editor catalog; deleting a unit also deletes its submissions, files, teams, and marks. Tutors also see a native peer-review overview (giver, recipient, validity) when ILIAS offers it. Learners can give peer feedback natively for text and yes/no criteria (saved through the recognised form and verified by re-reading); file criteria upload with the form (multipart) including delete-existing, and rating criteria save through the recognised per-criterion AJAX endpoint; both are verified by re-reading the form. Tutors can request a bulk ZIP of all submissions for a unit natively behind a confirmation dialog; ILIAS creates the archive in the background and the ZIP is downloaded from ILIAS (Notification Centre), which the result message states. Relative/individual/locked deadlines, protected requirements, instruction/feedback files, creating a team, removing members, deleting your team, and adding members via the recognised user search are native with confirmation and re-read verification with visible handoffs. These integrations are **HTML-based**, not an official ILIAS API. **Live tutor permissions and writes still need verification against an authenticated Freiburg account.** Stateful fixture tests and the demo do not establish that compatibility. Demo changes stay in the current browser tab and never grade or notify real learners.

## Navigation speed and freshness

Achilias uses Next.js client-side navigation and production prefetching. Settings and Bookmarks can be prepared in the background without calling ILIAS. Recently visited pages can be reused for **30 seconds** in the current browser, making return visits quick; filters and post search stay local.

Live course, folder, and exercise links prefetch their page in the background once visible, so a click usually reuses an already-loaded page. Forum links stay unprefetched because an upstream GET can record read state or change view preferences. Forum topic previews are a separate case: they load only while the overview is open, for cards near the viewport, and are cached briefly so returning to the overview stays fast. Demo content can be prefetched freely. Use **Refresh** to fetch current content and invalidate recent pages. The forum UI’s mark-read action invalidates the cache too. Sign-in and disconnect clear the client router state so another account does not inherit it.

A production demo run with 120 ms of simulated browser network latency improved Settings navigation from **344 ms to 43 ms**, and repeat course/thread navigation from approximately **147 ms to 47 ms**. This compares Achilias before and after optimization; **it is not a benchmark against authenticated Freiburg ILIAS**. The figures are a historical snapshot; later navigation changes were not re-measured. First-time live content still depends on ILIAS responding.

See the [measurements, limitations, and reproduction steps](docs/performance/README.md). Test prefetching with a production build; development mode does not represent its final performance.

## Running on a headless server

The server can run without a display, Xvfb, VNC, or Chromium. You complete Freiburg’s interactive myLogin step on your laptop, then the helper transfers only the resulting ILIAS cookies to the server. University passwords and identity-provider cookies are not transferred. The server validates the dashboard from its own network before connecting your account.

On the server, run the container from the [quick start](#quick-start) or install dependencies, build, and start the app from source. The server never needs a display or Chromium. When serving over HTTPS, set these in `.env` (Docker Compose) or `.env.local` (source):

```dotenv
ACHILIAS_ORIGIN=https://your-achilias.example
```

Bind the server to loopback behind your reverse proxy and keep the private data directory persistent.

1. Open Achilias in your normal browser, sign in on the homepage, open **Helper**, and select **Get a connection code**.
2. On your laptop, run the helper command shown in the form. No checkout or manual browser install is needed; the first run downloads Chromium:

   ```sh
   npx achilias connect --server https://your-achilias.example
   ```

   Bun users can run the same command with `bunx achilias connect --server https://your-achilias.example`.

3. Paste the code into the helper’s terminal prompt. It is read from stdin, rather than a shell argument or URL. Complete myLogin in the local browser window. Achilias connects automatically when the server verifies the transferred session.

No shared filesystem or cookie-export file is needed. The code is bound to the browser connection that requested it, expires after ten minutes, and cannot be reused after success. Cancelling the connection or generating a new code invalidates the old code. The helper sends codes in an Authorization header, refuses redirects, and accepts only HTTPS or loopback HTTP. You need to repeat sign-in after the ILIAS/Achilias session expires; the helper flow is not unattended password-based login. (The local password form is a separate method; see [Sign-in methods](#sign-in-methods).)

### Using SSH, including IP-bound sessions

You can keep the app private and avoid setting up public HTTPS by forwarding it over SSH. From your laptop:

```sh
ssh -N -L 3000:127.0.0.1:3000 -D 1080 user@your-server
```

Open **http://127.0.0.1:3000** in your normal browser. Set `ACHILIAS_ORIGIN=http://127.0.0.1:3000` if you configure an origin explicitly. The external connection is protected by SSH.

If ILIAS rejects a transferred session because login and server requests originate from different IPs, use the same SSH tunnel as a SOCKS proxy for the helper’s university browser:

```sh
npx achilias connect --server http://127.0.0.1:3000 --proxy socks5://127.0.0.1:1080
```

The login browser’s university traffic then exits through your server, while its window remains on your laptop. This accommodates address-bound sessions without a server display. It still depends on the installation’s authentication policy and needs verification with an actual Freiburg account. [Shibboleth supports session address checks](https://shibboleth.atlassian.net/wiki/spaces/SHIB2/pages/2577072330); the exact Freiburg configuration is not known.

If you already have a cookie export, `--server` also accepts `--cookies /absolute/path/to/cookies.json`. The server still verifies it. Using `--proxy` cannot change the source IP of a session that was already created elsewhere; sign in again through the helper if necessary.

## Connection command and session import

You can also initiate sign-in from the terminal, while the app is running. From a checkout, use `bun run connect`. The helper (`--server`) is available without a checkout as `npx achilias connect` or `bunx achilias connect`.

```sh
bun run connect
```

Complete university sign-in in the opened browser. Open the **single-use connection link** printed by the command within five minutes. The secret travels in a URL fragment, is removed from browser history immediately, and is claimed with a same-origin POST. Treat that link as private.

As an alternative, the same-machine command can import an existing **Playwright storageState JSON** or an exported cookie array:

```sh
bun run connect --cookies /absolute/path/to/cookies.json
```

Only cookies whose domain exactly matches the ILIAS instance are imported. The command checks the authenticated dashboard before creating a connection link. Do not commit cookie exports. Remove the export after importing it. Some ILIAS installations bind a session to its source IP; a remotely imported session may need the same network egress as its browser.

Without `--server`, run this command from the same checkout/data directory as the app. With `--server`, run it on your laptop; no shared data directory is used. `--instance https://your-instance.example/ilias/` and `--app http://127.0.0.1:3000` are supported. `npx achilias connect --help` describes the options.

## Configuration

Copy `.env.example` to `.env.local` when running from source; Bun loads `.env.local` for the connection command too. For Docker Compose, use `.env` instead.

| Variable                      | Purpose                                                                                                                                                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ACHILIAS_TRUST_PROXY`        | Set `true` only behind a proxy that overwrites `X-Forwarded-For` and prevents direct app access. Enables per-client sign-in limits.                                                                                          |
| `ACHILIAS_DATA_DIR`           | Directory for encrypted sessions and the encryption key. Default: `.local/` in the checkout.                                                                                                                                 |
| `ACHILIAS_ORIGIN`             | Exact browser-visible **Achilias app** origin for mutation origin checks, especially behind a reverse proxy. This is not the ILIAS instance; users choose that in the dialog. Defaults to the local browser-visible host.      |

Read-only mode is a browser preference in **Features & connection → Preferences**. It is on by default and enforced by the server for explicit changes; ILIAS permissions still apply.

Restart the server after configuration changes. Users choose the ILIAS instance in the sign-in form; its specific theme/authentication may differ.

### Data and hosting

This version supports **multiple users on one persistent Node server process**, locally or behind an HTTPS reverse proxy. It needs a writable private data directory. Serverless hosting, multiple workers and multiple replicas are not supported. Follow the [deployment guide](docs/deployment.md) for public hosting, proxy trust and sign-in limits.

ILIAS session jars stay server-side, encrypted at rest. The key and files have owner-only permissions; the directory is ignored by Git. The app browser gets an opaque HttpOnly, SameSite=Strict cookie. Achilias sessions expire after 12 hours, or earlier when ILIAS invalidates its session. Disconnect removes the active server-side session; it does not log out other university services. To remove all retained session data, stop the server and delete the `.local/` directory (or your configured data directory).

University identity-provider cookies are not copied into the ILIAS adapter. Remote session uploads are limited to 256 KiB, filtered to the exact ILIAS host, verified server-side, and discarded if the connection expires or is cancelled during verification. Server requests use an explicit instance boundary, validate each redirect, and never forward ILIAS cookies to an external identity provider. Personal pages and downloads use private/no-store responses. Downloaded content is served as an attachment with `nosniff` and sandbox headers. Saved titles and URLs remain in browser localStorage until cleared under **Features & connection**.

## Install Achilias as an app

Achilias is an installable PWA. Open **Features & connection → Achilias on your device** for installation options. Chrome and Edge can show an **Install Achilias** button; browser menus also offer installation. On iPhone/iPad, use the browser's **Share → Add to Home Screen** menu and enable **Open as Web App** if offered. Desktop Safari uses **File → Add to Dock**.

The installed app has its own window, the Achilles-heel home-screen icon, launch colors, device safe-area spacing, and course/bookmark shortcuts where supported. Updates offer **Reload to update** and **Later**, so an update does not interrupt a form automatically.

**Your phone needs a reachable HTTPS deployment of Achilias.** The default `http://127.0.0.1:3000` server is local to the computer running it; that address on a phone refers to the phone itself. Plain HTTP over a LAN is not sufficient for service workers. Use the [HTTPS deployment setup](docs/deployment.md) for phone access. Localhost works for development and installation on the same computer.

Courses, discussions, files, and saving changes still require a connection to Achilias and ILIAS. Offline launches show a cached reconnect screen with a retry button. The service worker caches only that public screen, its styles/script, and app icons; authenticated pages, API responses, and downloaded files are not added to its cache. Failed writes are not queued or replayed. Existing bookmarks remain in browser storage. Push notifications are not enabled: they would require a reliable background ILIAS event source and a notification service.

The manifest and icons work in development, but worker registration is enabled only in production builds. To test offline behavior without disturbing `next dev`:

```sh
ACHILIAS_BUILD_DIR=.next-build bun run build
ACHILIAS_BUILD_DIR=.next-build bun run start --port 3001
# In another terminal:
bun run test:pwa
```

`test:pwa` checks browser installability, icon sizes, the public-only cache, offline recovery, API failures, and explicit update activation. It uses no live account. Set `ACHILIAS_TEST_URL` to target a different production preview. Regenerate PNG app icons from `src/app/icon.svg` with `bun run icons:generate` after changing the logo.

## HTML-based features

Sign-in/session verification, course listings, materials and availability, course information/tool links, forum content/actions, and exercise/tutor tools depend on parsing ILIAS HTML. These screens and their feature entries are marked **HTML-based**: ILIAS or theme updates can make them incomplete or incorrect. Each screen keeps an **Open original in ILIAS** button beside the notice, including on load errors. Item detail dialogs also label parsed metadata and link to the original object. Demo notices explain that the displayed content is an example and link to the real instance.

File downloads use the authenticated download endpoint; local bookmarks and instant filtering operate on browser/current-page data. Their item details can still originate from parsed HTML. Repository-wide search submits ILIAS' read-only main-menu search form and renders the returned results, so deep results follow the same **HTML-based** limits as the listings above.

## Development and verification

```sh
bun run lint
bun run typecheck
bun run test
# Start the dev server first, then:
bun run test:e2e
bun run test:search
bun run test:mobile
# Production build:
bun run build
bun run start --hostname 127.0.0.1
# Production-only checks (start a preview on port 3001 first):
bun run test:navigation
bun run benchmark:navigation
bun run test:search-prefetch
```

`bun run test` runs the unit and fixture suite. `bun run test:e2e` covers the demo flows in Chromium. `bun run test:mobile` checks 320px and 390px phones, a 768px tablet, touch targets, navigation, and dialogs in short viewports. Focused browser scripts for forums, headless pairing, exercises, forms, search, PDF/theme, cards, and multi-user isolation are listed in `package.json`. Production-only navigation and search-prefetch checks run against a preview on port 3001. Set `ACHILIAS_TEST_URL` to test another local port. The browser checks use demo data or a deliberately credential-free session; they do not sign in to a real account.

The published package is `achilias`: `npx achilias` starts the production standalone build included in the package, and `npx achilias connect --server ...` runs the helper without a checkout. The CLI is built as native ESM so dependency imports and package-relative paths retain their runtime semantics.

To prepare a release, bump `package.json` to an unpublished version and run `bun run release:prepare`. This builds the server and CLI, packs them, installs the tarball outside the checkout with production dependencies only, and checks version/help output, default startup, HTTP responses, JS/CSS assets, the session API, and shutdown under both Node and Bun. Only a passing tarball is copied to `release/`. Run `bun run test:package <package.tgz>` to check an existing archive.

The `Publish npm package` workflow runs this process on the `release` branch and publishes the exact verified tarball when `NPM_TOKEN` is configured. For a manual release, use `npm publish release/achilias-<version>.tgz --ignore-scripts --access public` after preparation; `--ignore-scripts` preserves the tested artifact. Publishing directly from the checkout also runs release preparation through `prepublishOnly`.

Stop `next dev` before running `bun run build`; both use the `.next` directory.

### Visual feedback during development

[Agentation](https://www.agentation.com/install) is available in the bottom-right corner on desktop when running `bun run dev`. Activate it, click an element, add a note, then copy the feedback and paste it into your coding agent. This uses the simple local setup with no MCP server or endpoint; the toolbar is excluded from production.

### Refreshing screenshots

With the app running, run `bun run screenshots` to refresh the images in `docs/screenshots/`. Each capture uses a fresh browser context and example content. The script also captures unread filtering, mobile thread reading, seeded demo bookmarks, feature support, the headless sign-in dialog without creating a connection code, and exercise units, submission review, assessment, and deadline settings. Set `ACHILIAS_SCREENSHOT_URL` to capture from another local address, such as `http://127.0.0.1:3001` for a separate production preview.

### Integration status

The public Freiburg login/repository pages and upstream ILIAS templates were inspected during development. Automated integration fixtures are based on the upstream list-item, repository-card, standard-item, and ILIAS 10 forum structures. **Authenticated access, remote session portability, SOCKS-assisted sign-in, forum permissions, the upstream mark-read action, and exercise/tutor permissions and write actions still need verification with a real Freiburg account.** Demo success does not establish account-specific compatibility.

Reference sources:

- [Freiburg ILIAS](https://ilias.uni-freiburg.de/)
- [Upstream ILIAS source](https://github.com/ILIAS-eLearning/ILIAS), especially `components/ILIAS/Container/templates/default/tpl.container_list_item.html`, `components/ILIAS/UI/src/templates/default/Card/tpl.card.html`, and `components/ILIAS/File/classes/class.ilObjFileAccess.php`.
- [shadcn/ui components](https://ui.shadcn.com/docs/components)

### Code map

Achilias uses **ILIAS 10 as its development reference**, not a verified compatibility guarantee. It detects the version from standard footers on authenticated pages it already loads and retains the last detected version for the connection. Features & connection shows that version, or “Unknown” when none has been exposed. Other major versions and prereleases receive a dismissible compatibility notice, once per connection and version in each browser tab. Detection adds no requests; customized themes and page changes can still affect any version. Existing page/form checks and write restrictions remain in force.

See [code organization and feature development](docs/architecture.md) for the module map, shared object capabilities, browser-state rules, and verification guidance. Version-sensitive ILIAS source assumptions are collected in [upstream ILIAS assumptions](docs/architecture.md#upstream-ilias-assumptions). Upstream ILIAS code is reference material, not vendored into the app.

PDF titles open a new browser tab through the authenticated file proxy, including from saved items and quick search. The proxy checks the actual PDF signature before allowing inline display; other content remains an attachment. No custom PDF viewer or PDF parsing service is used. Browser PDF settings can still choose downloading instead of previewing. `bun run test:pdf-theme` checks native Chromium preview plus theme persistence, system preference, cross-tab updates and mobile access.

Quick search reuses encrypted, per-login listing responses in the private data directory: 30 seconds for navigation, 10 minutes for discovering items. Nearby folders stream into search independently of the slower global ILIAS query. Refresh and disconnect clear the current login’s cached listings. See [listing memoization and progressive search](docs/architecture.md#listing-memoization-and-progressive-search) for storage, bounds, and freshness.
