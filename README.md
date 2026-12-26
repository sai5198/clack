# Clack

A typewriter-style writing website. It works offline in the browser and can sync drafts across devices with a free Supabase account.

## Modes and features

- **Six modes:** Story, Script, Journal, Letter, Poem, Note.
- **Typewriter feel:** old-typewriter key sounds (strike, return and bell), margin bell, and a vintage on-screen typewriter machine. The sheet sits in the machine and slides with the carriage. While you type, the keys fold away and only the carriage bar stays; the sheet moves up. The machine has a platen roller with knobs, a moving carriage, round keys, ribbon spools, a type guide, a ringing bell and a name plate. A short soft paper feed sound plays when a finished sheet leaves the platen and a new sheet rolls in; it follows the Sound on/off and Volume settings. Ink colours, paper styles, night mode, focus mode, no-backspace mode.
- **Writing tools:** word goal, multiple drafts, search, copy, download as TXT, Word or PDF (scripts print with screenplay layout).
- **Undo delete:** after you delete a draft, the message shows an **Undo** button for 8 seconds. Undo brings the draft back with its text, chapters, tools and lock state. No backup file is needed. At delete, the text is removed from storage, so after 8 seconds or a reload the delete is final; use Backup and Restore to recover an older copy.
- **Story:** chapters (add, switch, rename, delete), character cards, plot cards.
- **Script:** Tab cycles Action → Character → Dialogue → Parenthetical → Transition. The Tools panel lists scenes and characters. Click a character name to insert it as a cue.
- **Journal:** mood, daily prompt, calendar, writing streak. A passcode lock encrypts the entry (AES-GCM via Web Crypto). Unlock opens it read-only; Remove lock makes it editable again. Locked entries stay out of search and are stored as `enc:v1:...` text.
- **Letter:** four templates, envelope preview (from, to, address), wax seal. The seal prints on the PDF.
- **Poem:** live syllable count per line in the Tools panel and on the page, plus a rhyme finder (Datamuse API, with an offline message).
- **Phones and tablets:** buttons and fields are at least 44px tall so they are easy to tap. The editor and other text fields use 16px text, so Android browsers do not zoom the page when you type. On small screens the welcome sheet is shorter, so the whole machine fits without scrolling.
- **Pages:** the sheet is one page tall, like a Word page. When a page is full, it pulls straight up out of the typewriter like an old sheet, then flies to the **Pages** tab on the right side. A new sheet rolls up from the platen for the next text. Click the tab to see every page and bring any page back into the machine. All text stays in the draft, so copy, download, search and backup still see every page.
- **Saving:** local first (`localStorage`), then sync. Old drafts from the first version (`clack.drafts`) are imported on first load.
- **Backup and restore:** the **Backup** button in the sidebar saves all drafts to one JSON file (`clack-backup-YYYY-MM-DD.json`). The **Restore** button loads that file back. Restore keeps drafts on this device, adds missing drafts, and updates a draft only when the backup copy is newer. Locked journal entries stay encrypted in the backup and still need their passcode.

## Stack

- Static HTML, CSS and plain JavaScript. No build step.
- Local storage via `localStorage`.
- Cloud sync via Supabase free tier, using raw REST `fetch`.
- Only two values are public: the Supabase project URL and the anon key, in `js/config.js`.

## Run locally

Open `index.html` in a browser, or serve the folder:

```
python -m http.server 5173
```

Then open `http://127.0.0.1:5173`.

## Turn on accounts and sync (optional)

1. Create a free project at supabase.com.
2. In the SQL Editor, run `supabase/schema.sql`. It creates the `drafts` table and privacy rules so each user sees only their own drafts.
3. Under Authentication, turn on Email sign-in.
4. Open Project Settings → API. Copy the Project URL and the `anon public` key into `js/config.js`:

```js
window.CLACK_CONFIG = {
  SUPABASE_URL: 'https://your-project.supabase.co',
  SUPABASE_ANON_KEY: 'your-anon-key'
};
```

Never put the `service_role` key in `js/config.js`.

Drafts save on the device first. On sign-in, local drafts merge with the account, and the newer copy wins for each draft. Deletes sync as tombstones.

## Free hosting

Upload the folder to any static host, for example Netlify, Cloudflare Pages or GitHub Pages. No server code is needed.

## Tests

```
npm install
npm run test:unit     # pure logic tests, node --test
npm run test:e2e      # browser tests, Playwright with installed Chrome
npm run test:samples  # every feature with a real sample for each mode
npm run test:live     # main features on the deployed site
```

- Unit tests: `tests/unit.test.js`.
- Browser tests: `tests/e2e.mjs`. It starts a local static server and a mock Supabase, then runs real Chrome headless against `http://127.0.0.1`. The mock accounts use `@test.dev` emails.
- Sample tests: `tests/samples.mjs`. It uses one sample note, story, script, journal entry, letter, poem and cloud sync, and checks the typewriter keyboard motion and sounds.
- Live check: `tests/live.mjs`. It runs real Chrome headless against the deployed site `https://clack-fawn.vercel.app` and checks typing, local save after reload, the old-typewriter machine, copy, TXT, Word and PDF export, undo delete, and backup and restore in a new browser. Check another deploy with `npm run test:live -- https://your-site.example`.
- All browser runners share their helpers from `tests/harness.mjs`.
- Set `TEST_ONLY="part of a test name"` to run one browser test.
- Screenshots for a visual check: `node tests/screenshots.mjs` (saved to `tests/artifacts`, not committed).

Storage keys: `clack.v2.drafts`, `clack.v2.prefs`, `clack.v2.auth`.

## Ideas for more features

- Version history per draft.
- Find and replace inside a draft.
- Export the whole journal as one file.
- Markdown or Fountain import for scripts.
- Share a read-only poem or letter link.
- Writing timer and daily word-count chart.
