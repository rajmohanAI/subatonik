# Subatonik

Subatonik is a progress dashboard and voice assistant for all Wefton Copper projects. It runs on your Windows laptop and starts when you sign in. It keeps two-way sync with Google Sheets and sends reminders to your phone and watch.

```
 Google Sheet  ⇄  Subatonik server (your laptop, localhost:8080)  ⇄  Browser dashboard (laptop + any device on the Wi-Fi)
 (weftoncopper)        │  reminders engine · voice commands             ⇄  Android app  →  Wear OS watch (mirrored notifications)
                       └─ Windows startup task (opens the app + speaks the briefing)
```

| Folder | What it is |
|---|---|
| `server/` | Node.js server. It provides the REST API and WebSocket alerts, syncs with Google Sheets, runs the reminder engine and answers voice/text commands. |
| `web/` | The dashboard. It has six themes, a voice assistant, interface sounds and full CRUD for projects and tasks. |
| `android/app` | Phone app (APK). It runs the dashboard, a native mic for voice and a background connection that shows alerts as notifications. |
| `android/wear` | Wear OS app. It shows the briefing, overdue tasks and tasks due today; you can tap a task to complete it or speak a command. |
| `scripts/windows` | Install, start-at-sign-in, stop and uninstall scripts. |
| `sheets/` | The script that built the Google Sheet template. |

---

## 1. Install on the laptop

1. Install [Git](https://git-scm.com/download/win), then clone the repo (or unzip the project).
2. Double-click **`Install-Subatonik.cmd`**. The installer does six things:
   - installs Node.js LTS (with winget) if it's missing
   - installs the server packages
   - creates `server\.env` (it already points to your sheet)
   - registers a **"Subatonik" task that runs every time you sign in to Windows**
   - adds a firewall rule for ports 8080/8443 on **private** networks only (it asks for admin once)
   - starts Subatonik
3. In Windows Settings → Network, set your Wi-Fi to **Private**. Otherwise other devices can't connect.

At every sign-in, Subatonik starts in the background and opens as an app window (Edge or Chrome, with no tabs). It plays a short start-up sequence and speaks your briefing. Example: "Good morning, Raja. 2 tasks are overdue…".

Manual control: double-click `Start-Subatonik.cmd`, `Stop-Subatonik.cmd` or `Restart-Subatonik.cmd`. To uninstall, run `powershell -ExecutionPolicy Bypass -File scripts\windows\uninstall.ps1`.

## 2. Connect Google Sheets (one-time, about 5 minutes)

**The sheet is already created:** [Subatonik — Projects & Tasks](https://docs.google.com/spreadsheets/d/1vDZkeXqWEKzrvtPAT7kP_KVisV5HAJmBZD-sfcvo7FY/edit) in weftoncopper@gmail.com's Drive. It has these tabs:

- **Projects**: all 17 projects with their categories. Columns: ID, Project, Category, Description, Status, Priority, Start/Target Date, Owner, Color, Tab.
- **Reminder Rules**: one row per severity. Lead times (for example `3d,1d,4h,1h`), how often to repeat when a task is overdue, channels and sound.
- **Settings**: your name, briefing time, quiet hours, default due time, the weekly due day and the monthly due day.
- **One tab per project**: ID, Task, Description, Frequency (Daily / Weekly / Monthly / Quarterly / One-time), Severity, Status, Progress %, Start Date, Due Date, Last Done, Reminder, Owner, Notes.

The laptop needs a key before it can read and write this sheet:

1. Open <https://console.cloud.google.com/> while signed in as **weftoncopper@gmail.com** → create a project named "Subatonik".
2. Go to **APIs & Services → Library → Google Sheets API** and click **Enable**.
3. Go to **IAM & Admin → Service accounts → Create service account** (name it "subatonik"). It needs no roles.
4. Open the new account → **Keys → Add key → JSON**. Save the downloaded file as
   `server\credentials\service-account.json`.
5. Copy the service account's email (`subatonik@….iam.gserviceaccount.com`). Then **Share** the Google Sheet with that email as **Editor**.
6. Restart Subatonik (run `stop.ps1`, then `Start-Subatonik.cmd`). The chip at the top changes from *Local only* to *Sheets synced*.

How sync works:
- Changes you make in the app reach the sheet in about 2 seconds.
- Changes you make in the sheet reach the app within 20 seconds (set by `SYNC_INTERVAL_SEC`).
- A row you type into a project tab gets an ID written back automatically. A row you delete in the sheet is deleted in the app.
- When you add a project in the app or in the Projects tab, Subatonik creates its task tab.
- When you delete a project in the app, its task tab stays in the sheet. That way nothing is lost; you can delete the tab yourself.
- Until the key is in place, or whenever the internet is down, everything still works from the local database. Changes are queued and sent to the sheet when the connection returns.

### Local database (SQLite)
- All data lives on the laptop in **`server\data\subatonik.db`**. This is a SQLite file: open source, with no database server to run. It uses the SQLite built into Node.js 22.13+, so there's nothing extra to install.
- The database is the working copy, and Google Sheets is kept in step with it in both directions. Subatonik works fully offline.
- Tables: `projects`, `tasks`, `rules`, `settings`, `alerts`, `completions` (every task completion ever logged; it drives the charts and future streaks) and `kv` (the reminder log, snoozes and the queue of pending sheet writes).
- **Backups:** Subatonik makes one copy per day in `server\data\backups` and keeps the last 7. To restore, stop Subatonik, copy a backup over `subatonik.db`, and start it again.
- If you used an earlier version, your data is moved from `db.json` into SQLite automatically the first time it starts.
- You can browse the data with the free [DB Browser for SQLite](https://sqlitebrowser.org/).

## 3. Use it from other devices

The dashboard lists the laptop's addresses under **Alerts & rules → Connect devices**. Examples:

- `http://192.168.1.20:8080`: any phone, tablet or PC on the same Wi-Fi
- `https://192.168.1.20:8443`: the same page over https. **Browser voice needs this address.** Chrome and Edge only allow the microphone on https pages. The certificate is self-signed, so the first time, choose *Advanced → Continue*.
- If you want a friendly name, add a DNS record on your router (for example `subatonik.lan`) that points to the laptop. Also give the laptop a fixed IP (a DHCP reservation) so the address never changes.
- Optional: set `ACCESS_PIN=1234` in `server\.env` to require a PIN on every device.

## 4. Android phone + watch

**Build the APKs.** You can't download them yet; they have to be built first. Push this repo to GitHub, open **Actions → Build Android APKs → Run workflow**, and download `subatonik-apks` (it contains `subatonik-phone.apk` and `subatonik-watch.apk`). Or open the `android` folder in Android Studio and choose *Build → Build APK(s)*.

**Phone:**
1. Install `subatonik-phone.apk` (allow "install unknown apps").
2. Enter the laptop address, for example `192.168.1.20:8080`.
3. Allow notifications.

The app keeps a light background connection to the laptop. Every alert becomes a notification with **Mark done** and **Snooze 1h** buttons. Each severity has its own notification channel; Critical alerts use the alarm sound. The orange mic button is the voice assistant and replies out loud. Long-press the mic to change the address.

**Watch (Wear OS):**
- Phone notifications, including their action buttons, **mirror to the paired watch automatically**.
- For the on-watch glance app, install `subatonik-watch.apk` with `adb -s <watch> install subatonik-watch.apk` (turn on Wi-Fi debugging on the watch). Enter the laptop address on the watch.
- The watch shows the briefing and your overdue, due-today and this-week tasks. Tap a task to complete it, or press **Speak** to give a command.

## 5. Voice assistant ("JARVIS mode")

Click the mic (or press `/` to type). To have the dashboard listen all the time for the wake word **"Subatonik …"**, turn on *Always listen* in the palette menu.

| Say | Does |
|---|---|
| "Subatonik, briefing" / "what's due today" | Speaks the summary of overdue and due-today tasks |
| "What's overdue" | Lists overdue tasks |
| "Add task design new tags to WeftonCopper, high, due tomorrow" | Creates the task (it also understands daily/weekly/monthly/quarterly and "in 3 days") |
| "Mark design new tags done" | Completes the task; a recurring task rolls over to its next cycle |
| "How is Camoron going" | Progress, done/total, overdue count |
| "Open Saarm" / "Open alerts" | Navigates |
| "Switch theme to clay" | Changes the theme |
| "Switch to female voice" / "Use your male voice" / "Change voice" | Switches the assistant's voice |
| "Sync now" | Forces a Google Sheets sync |

**Two voices.** The assistant has a young male voice (the default) and a female voice. You can switch with the Male/Female toggle on the assistant card, in the palette menu, by voice, or by setting `assistant_voice` to `male` or `female` in the sheet's Settings tab. The choice is shared by the laptop, other browsers and the phone app.
- On Windows (Edge), it uses the Indian-English natural voices *Prabhat* (male) and *Neerja* (female) when available. Otherwise it falls back to *Ravi*/*Heera*, then *David*/*Zira*.
- On Android, it uses Google's speech voices (for example en-IN "end" for male, "ene" for female). If the voices are missing, install them in Settings → Text-to-speech → Google → Install voice data → English (India).

## 6. Reminders

- **One-time tasks** are due at their Due Date. A date with no time uses the default due time (18:00).
- **Daily / Weekly / Monthly / Quarterly tasks** fall due every cycle; the default day and time come from *Settings*. Marking one done records *Last Done* and opens the next cycle.
- Before the due time, alerts fire at each lead time in **Reminder Rules** for the task's severity. You can override this per task in the *Reminder* column, for example `1d,30m`. After the due time, the alert repeats at the overdue interval.
- **Quiet hours** mute everything except Critical alerts. The **daily briefing** goes to every device at the time you set.
- Alerts appear as an in-app toast with sound (and spoken aloud for Critical), a desktop notification, a phone notification and a watch notification.

## 7. Themes, sounds and design add-ons

The six themes are in the palette menu: **Glassmorphism** (default; copper and verdigris on deep ink), **Minimalism**, **Skeuomorphism**, **Claymorphism**, **Flat** and **Material**. Every theme uses the same layout and only changes its design tokens, so you can switch instantly. Interface sounds are synthesised in the browser: click, done, chime, alert, alarm, listen and boot. No audio files need licensing.

You asked which add-ons would let me push the motion and visuals further. These would help:
- **Claude Design** (the Design artifact type in Claude). I can mock up alternative screens or a watch-face design for you to compare before I change the code.
- **Canva connector** (already connected in your account). It can produce a branded app icon, splash screen and Play-Store-style graphics.
- If you want richer motion in a later version: **Lottie** (`lottie-web`) for animated icons and the wake animation, and **GSAP** for orchestrated transitions. Both can be added to `web/` without a build step.

## 8. AI features later (optional, free)

A vector database **isn't needed yet**. The data is small and structured (numbers, dates, short text). A local model can answer questions like "what slipped this month?" more accurately by running SQL against `subatonik.db` than by searching vectors.

If you later want Subatonik to search long notes or documents (meeting notes, briefs, chapters):
- **LLM:** [Ollama](https://ollama.com) running a small free model such as Llama 3.2 3B or Qwen 2.5 3B on the laptop. It's offline and costs nothing.
- **Embeddings:** `nomic-embed-text`, also through Ollama.
- **Vector search:** [sqlite-vec](https://github.com/asg017/sqlite-vec), an open-source SQLite extension (MIT/Apache). The vectors go into the same `subatonik.db`, so there's no second database to run or keep in sync.

## 9. Development

```bash
cd server && npm install && npm start     # http://localhost:8080
npm test                                  # two-way sync tests against an in-memory Sheets fake
```

API overview: `GET /api/state`, `GET /api/agenda`, `POST /api/projects`, `PUT|DELETE /api/projects/:id`, `POST /api/projects/:id/tasks`, `PUT|DELETE /api/tasks/:id`, `POST /api/tasks/:id/done`, `POST /api/tasks/:id/snooze`, `PUT /api/rules`, `PUT /api/settings`, `POST /api/assistant {text}`, `POST /api/sync`. Alerts and state changes are pushed over `ws://host:8080/ws`.
