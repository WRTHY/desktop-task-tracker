# Nudge

[![CI](https://github.com/WRTHY/desktop-task-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/WRTHY/desktop-task-tracker/actions/workflows/ci.yml) [![E2E tests](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FWRTHY%2Fdesktop-task-tracker%2Fhealth%2Fbadges%2Fe2e.json)](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md) [![E2E mutation score](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FWRTHY%2Fdesktop-task-tracker%2Fhealth%2Fbadges%2Fmutation.json)](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md) [![Test health](https://img.shields.io/badge/test%20health-dashboard-8b5cf6)](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md)

A small desktop app for Windows and Mac that helps you *start*. It's built around how ADHD brains work: time is hard to feel, starting is the hardest step, and rewards that are weeks away barely register. Nudge keeps one next thing in view, makes the first step tiny, and makes progress feel good the same minute.

It's also a plain task and project tracker. Add things as they come up, grouped into sections you name (Work, Personal, Music…). It tracks how long since you last touched each one and suggests what to pick up next, so the projects you care about don't quietly slip out of mind.

Everything is stored offline in a local SQLite database on your machine. No account, no server.

## How it decides what's next

Each item gets a score:

- **Days since you last touched it** (or since you added it, if you haven't started).
- **Plus 0.6 × days since anything in its section was touched**, capped at 30. This is what stops a whole area of your life (say, Music) going quiet while work keeps you busy.
- **Plus 4** if you marked it as a priority (add `!` to the end when you type it).
- **Plus 50** while it's inside its **if-then cue** window (from the cue time to three hours after), so "After dinner, open the session" really does come first after dinner.
- **Plus 15** for this week's **focus projects** (up to three, picked in the weekly review). A Sunday review's picks apply from that evening.
- **Energy** (only while the Energy check is on in Settings) changes the mix. On a **Low** day, items with a ready first step get +6 and small one-offs +3, and big projects with no first step count half. On a **High** day, priority projects get another +4.

Anything you've already touched today, or hidden with **Not today**, is left out until tomorrow. **Not now** hides a suggestion for three hours and shows the next one; its toast offers **Not today** for the rest of the day. **Parked** projects are never suggested. Finished one-off tasks drop off the list.

The weights live in [`src/renderer/scoring.mjs`](src/renderer/scoring.mjs) if you want to tune them.

## Using it

- **First-run setup:** a fresh install opens a four-step setup: name your sections, type your projects (one per line), optionally import the Year Calendar, and pick up to three focus projects. Nothing is saved until **Start using Nudge**, and **Skip setup** leaves things as they are. An install that already has projects never sees it. Run it again from Settings → Data.
- **The week:** a bar across the top of Today shows Monday to Sunday (‹ › for other weeks, **This week** to come back; ← → move a day). Each day has a dot for each thing on it. The panel under Up next shows the picked day: routines due that weekday (with their time), cards due that day, soonest first, and on today anything whose due date has passed. Start works from there too, and clicking a title opens its card.
- **Repeating cards** (Mix Monday, anything with repeat days) are the same simple card: when it comes round sits where a due date would ("Every Mon · 6 AM", or "from Mon" once it's late), with a tick for this time and the square Start, which opens its link without ticking it off. Open it for title, description, the days and time, what Start opens, its steps (they reopen every time it comes round), **Delete** and **Stop repeating**.
- **Up next follows due dates:** a card carried over from an earlier due date comes first ("Carried over from yesterday 3 PM. Still here when you're ready."), then whatever is due within a day (sooner ranks higher), then within three days; after that the usual stalest-first order. The strip follows the same order.
- **Due reminders** (Settings → General): a quiet notification 10, 30 (default) or 60 minutes before a card is due, once per due time. Never during a focus session: it waits until the session ends.
- **Goal** on a card: once you have goals, a card's panel has a **Goal** picker, so cards made on Today can count toward one too.
- **The body log** sits on that panel for today and past days of the week: the **weigh-in** on Mondays, the workout's lift and a **run**. The first three workout days of the week are bench, deadlift and squat, in that order (a lift you skipped is still owed next time); any day with a lift or a run logged is a workout day. The first log creates Weight, Run and the lifts if they don't exist yet.
- **Mix Monday** (*Record a MM*) goes out at 6:00 AM Monday. Its steps are Download music, Record mix, Edit mix, Render and upload video, and they reopen every week.
- **Goals** (the page between Today and Progress): north stars like *Release a 4-song EP*, each with an optional target date and notes. **Break it down** adds a card to the goal (it lands in the section most of its cards are in, Music by default) and shows up on Today like any other card; the goal fills in as its cards finish. Click a card to open it on Today. The **Brainstorm** holds half-formed ideas; **Make it a goal** promotes one. Goals and ideas sync like everything else.
- **Progress is a bento:** cards pack snugly with no holes, and on a wide window the year runs down its own column on the right. Number-to-date goals (run 500 miles, the 1000 lb club) are called **Targets** there, to tell them apart from the Goals page.
- **A task card** is deliberately small. Collapsed it shows the **title**, the **due** date and time (violet within a day; once it has passed it reads "from yesterday 3 PM" in calm grey, never red), its **status** (New / Ongoing / Finished) and a square **Start** button. Start opens the card's link, file or folder and moves it to Ongoing (it counts as moving it today; Undo is on the toast). Click the title to open it: **Title**, **Description**, **Due** (date and time), **Start opens** (paste a link or path, or **Choose…**) and **Delete**. That's all, on purpose: the card grows from here only as features earn their place. Older fields (priority, cue, playlist, steps) are kept in the data but no longer shown on cards.
- **Repeats** items (like *Record a MM*, every Monday) are checkboxes. On the days they're due they show up under the Up next card. Anything left open stays there, marked "from Mon", until you tick it or it comes round again. Ticking it on Tuesday still counts for Monday. They're left out of Up next, and Progress shows your streak and hit rate. A fresh database starts with *Record a MM* every Monday in Music, with the mix steps (Record, Mix down, Master, Release). A routine's steps reopen each time it's due, so every Monday starts again at Record.
- Click a routine's name to edit it: title and first step up front, with type, repeat days and when under **More**.
- The pin button keeps the window on top of other windows.
- **Smarter adder:** type and it works things out. `#music` (or any section's first letters) files it, and Tab finishes the tag. Otherwise it guesses the section from what's already in each one. `every Mon`, `every mon/thu`, `on Thursdays`, `daily`, `weekdays` and `weekends` switch on Repeats with those days. A trailing `!` marks priority. A line under the box shows what it understood. As you type, a list offers things already on your list (Enter opens that row instead of adding a duplicate) and one-offs you've done before (add again). With the box empty, the **Ideas** chips suggest one-offs you keep repeating, a section that's gone quiet, and a tiny first step for your stalest project.
- **New, Ongoing, Finished:** every card has a small three-step meter, and one click on it sets where the card stands without opening it (Undo is on the toast). Working on something moves it to Ongoing by itself, including a card you set back to New. Ongoing cards sit above New ones. **Finished** finishes a project or a one-off. Routines keep their tick and have no meter. Finished things fold into a **Done** list at the bottom of the section (the last 30 days), where **Reopen** brings them back. Finished projects are never suggested.
- **Drag and drop:** grab a row by its ⠿ handle to reorder it, or drag it onto another section to move it. A gray gap shows where it will land and the other rows slide out of the way; Esc puts it back. Inbox items can be dragged straight into a section, and the handle on a section's header reorders sections. Focus a handle and press ↑ or ↓ to move it one place from the keyboard. Sections stay stalest first (within Ongoing and New) until you drag inside them; the ⇣ button next to a section's name puts it back. Every drop can be undone from the toast.
- Closing the window hides it to the system tray. Right-click the tray icon for **Keep on top**, **Start with Windows**, **Open data folder** and **Quit**.
- `Ctrl+N` jumps to the add box.
- **Log from the add box:** right after the gym, type `ran 3 mi`, `squat 315` or `weight 182.4` and the button becomes **Log**: it logs to that measurement for today, with undo. Only words that name a measurement you track count, so ordinary tasks stay tasks. **Bench**, **deadlift** (`dl`) and **squat** work before they exist: the first log creates them (best weight, lb) in a **Lifts** group.
- **Paste a list** into the add box and every line is saved, the same as a brain dump.
- **Quick capture from anywhere:** press `Ctrl+Shift+Space` in any app to get a one-line box. Enter saves it to an **Inbox** at the top of Today, where one click files each item into a section. Start with `#music` (or the start of any section name) to file it straight away, and end with `!` for priority. If that shortcut is taken, the app falls back to `Ctrl+Alt+Space`, then `Ctrl+Alt+N`. The tray menu shows which one is active, and you can set your own with `captureShortcut` in `settings.json` in the data folder.
- **Templates:** type a template's word in the add box to make something you make often. `review QA-1423` makes the one-off "Review QA-1423" in Work, and a bare ticket number like `QA-1423` does the same. Several at once work too: `QA-1, QA-2 QA-3` makes a review for each (Undo takes them all back), and pasting a column of tickets does the same line by line. Quick capture understands the same words and ticket numbers. The box shows what it will make before you press Add. Give a template repeat days and it makes its project by itself on those days, once. Make one in **Settings → General → Templates**, where `{}` in a title is what you type after the word and `{date}` is the day. Progress shows how many reviews you finished this week and how many are still open.
- **Start opens the work:** give a card a file, folder or web link (**Start opens**: paste a path, a link, or **Choose…**) and both the card's square Start and Up next's Start open it for you, like your DAW session or the doc you're writing. Up next shows what it will open. A file that has moved is skipped quietly.
- **Start** on the suggestion starts a short focus timer and counts as working on the project today. The length (**5**, **10** or **25** minutes) is **Focus length** in Settings → General; on a Low energy day it starts at 5. When time's up, a quiet notification tells you it counts, and you can keep going (+10 min) or stop.
- **Pomodoro**: pick *10 min* or *Pomodoro* right next to Start on Up next (or in Settings → General). 25 minute rounds, with four dots for the set. A finished round offers a 5 minute break (15 after every fourth), and the break shows how much focus is left today before the big reward; when the break ends, the next round is one click. Start on a card opens its link and then offers a round right away, or *No timer*.
- **Focus screen**: while a session runs, the app steps back and a public-domain painting comes into focus as the time runs down (it starts as a soft wash and ends sharp, and its name is shown when you finish). Paintings come from the [Art Institute of Chicago's open API](https://api.artic.edu/docs/) (free, no key, CC0 images); a pool of 12 is downloaded in the background and kept in the data folder, so it works offline. With nothing cached yet, Nudge paints a colour study of its own. Esc or *Show app* steps back to the app; the controls appear when you move the mouse. Switch it off in Settings → General.
- **Next-up strip:** a slim bar that stays on top of every window (top-right of your main screen by default, drag it anywhere). It shows only the one thing to pick up next, or its first tiny step, with ▶ to start a focus session, ✓ for done, and ⏭ for Not now (it rests for a few hours and the next pick slides in). While a timer runs it shows the countdown. Click the text to open the app. × hides it; turn it back on from Settings → General or the tray (**Show next-up strip**).
- Each project can have a **next tiny step**, shown as "Start with …" on the suggestion.
- **Settings → Data → Export backup** saves everything as JSON.

## Sync between PCs

**Settings → Data → Choose sync folder…** keeps Nudge the same on each of your PCs through a folder they all share: OneDrive (Windows' default), Dropbox, Google Drive, a network drive. It's free; nothing goes to any server of ours. Pick the same folder on each PC. A fresh install takes the synced copy straight away; a PC that already has its own history asks whether to **merge both** or **use the synced copy** (a backup of the PC's database goes to `backups\` in the data folder first).

- Nudge keeps a `Nudge Sync` folder inside the one you pick, with one file per PC in `devices\`. Each PC only ever writes its own file, so the cloud drive never sees two PCs writing the same file and never makes "conflicted copy" files.
- It works offline. Changes go out a couple of seconds after you make them and come in when the cloud drive drops another PC's file in (and at least once a minute, and when you open the window).
- Edits made on two PCs while apart are merged field by field: rename a project on one and tick it done on the other and both stick. If the same field changed on both, the later change wins. Deleting wins over editing. Two PCs that both made a section with the same name end up with one, holding both PCs' projects. A template's project made on two PCs the same day becomes one.
- Window size, theme and other per-PC settings don't sync; projects, steps, touches, sessions, rewards, measurements, goals, the journal and templates do.
- The files are plain JSON keyed by ids that are the same on every PC, so a phone app can join the same folder later. The engine is [`src/main/sync.js`](src/main/sync.js).

Your data lives in `%APPDATA%\desktop-task-tracker\tracker.sqlite`. The folder keeps its original name from when the app was called Task Tracker, so renaming never moved anyone's data.

## Help with starting

Starting is the hardest part, so the Up next card is built around the first two minutes.

- **Energy** (off by default; Settings → General → Energy check): a Low / OK / High switch above Up next. It changes what gets suggested (see above) and how long a session starts at. It resets each day.
- **A first step is required:** if a project has no next tiny step, Up next asks for one before showing Start ("What's the first two-minute move?"). Music projects get a ready answer: *Open the session. That's it.*
- **Guess, then see** (off by default; Settings → General → Time guesses): before you start, tap how long you think it'll take (15m, 30m, 1h, 2h+). When you stop, the card shows "You worked X min. You guessed Y." Over time that makes time a little easier to feel.
- **Next step on stop:** when a session ends, the card asks what the next tiny step is, so tomorrow's start is already written.
- **If-then cue:** in a project's edit panel, add a cue ("After dinner") and a time. At that time you get one quiet notification (never during a focus session), and the project goes to the top for three hours.
- **Not now:** shows the next suggestion instead, with undo. Skips are counted, so a project you keep passing on can be spotted later.
- **Starting streak:** days in a row you pressed Start on something outside work (a card's square Start, or a focus session from Up next, the evening launch or the strip). Starting is the hard part, so that's what counts, and the first personal Start of the day pays off on the click: a burst and "Day 5 of starting. The hard part's done." It shows in Today's date line, on the strip (lit once today counts) and as a tile on Progress. Work starts and the Inbox never count, so a busy work week can't hide a quiet music one. Past focus sessions fill in its history.
- **Streak freezes:** every 7 days in a row earns a freeze, up to 2. A missed day spends one instead of breaking the streak. Frozen days show as striped segments in the streak bar. The starting streak has its own freezes, earned the same way.
- **How it felt, played back:** when Up next or a card's Start offers a personal project, it shows the last line you wrote about how a session on it felt, so the good part is in view before the hard part.
- **Done today:** a row of chips under Routines for everything you moved today.
- **Quiet rows stay calm:** a project's age shows in the colored bar at the start of its row (green when touched today, violet, then amber, then red as it goes quiet) and in the colour of the section header's status, with the day count in its tooltip rather than on screen. No glow, no counters that read like a score.
- **Brain dump** (`Ctrl+D`, or paste a list into the add box): type or paste everything on your mind, one thing per line, and `Ctrl+Enter` sends it all to the Inbox. Bullets and numbering are stripped.

### AI helper (optional)

**Break it down for me** on the Up next card asks Claude for one first move you could do in under two minutes, plus up to four small next steps. **Use as first step** saves it as the project's next tiny step.

It's off until you add your own Anthropic API key under **Settings → General → AI helper**. The key is encrypted with Windows' data protection (Electron `safeStorage`) and stored as `ai-key.bin` in the data folder, never in `settings.json` or the backup. Only the project's title, its section name and its current first step are sent; nothing else leaves your machine. The evening check-in (below) sends a little more, listed there. The code is in [`src/main/ai.js`](src/main/ai.js).

## Evenings, rewards and the week

The daily and weekly loop around the work. Times, nudges and the reward menu are under **Settings → Evenings & rewards**. Evenings run late, so everything here treats 1 am as still the same evening; a new day starts at 4 am.

- **Evening launch:** at project time (9 pm unless you change it) a card takes Up next's place: "How's the tank?" (Low, OK, Charged), one personal project with its two-minute first step, and **Start**. Sections whose name starts with "Work" are left out. If you wrote how a session on that project (or its section) felt, the card shows it back to you. **Something else** offers the next one, **Not tonight** puts Up next back.
- **Reward menu:** a list you fill in, sized to the effort. A **small** reward for 10 minutes of focus, a **medium** one for a 25-minute session, and a **big** one the first time a day's focus passes an hour. What a session earned shows when it ends, and under Done today until you tick it off as enjoyed. It starts with a few placeholders; rename them to your own.
- **How did it feel?** When a session ends you can leave one line about it. That line comes back at the next evening launch, as a reminder that starting is worth it.
- **Wind-down** (11:30 pm, optional): what moved today, one line for the week's journal (it lands on **Progress**), and tomorrow's first step for the last project you worked on. It never shows during a focus session.
- **Weekly review** (Sunday evening, or Monday): a prompt on Up next, or **Weekly review** in the sidebar any time. **Look back** at the last 7 days, **clear** the Inbox and park projects that have been quiet three weeks or more, then **look ahead**: pick up to three focus projects and give each a first step and a time. Monday is framed as a fresh start, whatever last week looked like.
- **Stuck:** after you pass on something three times in two weeks, Up next asks once what's in the way. **Too big** or **Not sure what's next** asks the AI helper for a smaller first move (or opens the first step to shrink it), **Boring** turns it into a 5-minute race, and **Not now** rests it for three days with no penalty. It won't ask about the same thing again for two weeks.
- **Welcome back:** a project you dropped two weeks or more ago comes back as a **fresh start**, with no day count, and asks for the smallest way back in.
- **Warming tray dot:** the tray icon gets a dot that turns amber, orange, then red as your quietest personal project goes 3, 7 and 14 days untouched. Hover the icon to see which one.
- **Nudges:** quiet notifications at project time, wind-down and your if-then cues. The evening ones wait until you're at the PC, and none are sent during a focus session. Choose **Off**, **Gentle**, **Firm** or **Compare both**, which alternates by day and logs whether a session started within the hour. After two weeks the weekly review says which style gets you started more.

## Momentum: steps, badges and patterns

The things that keep a project moving once it has started. Themes, badges, the playlist and the switches for this section are under **Settings → General → Look & badges**.

- **Steps and milestones:** open a project to split it into small steps, and star the big moments as milestones. The row and Up next show a progress bar, and Up next names the next milestone. The first open step becomes the project's "Start with" step, and ticking it (from the edit panel, or **Done** next to it on Up next) moves on to the next one. Ticking a step counts as working on the project that day. A milestone goes into the week's journal, so it shows up in **This week** and on the Progress timeline.
- **Celebrations:** a short burst of colour when you tick something, finish a session or reach a milestone. No sounds. It follows Windows' reduce-motion setting.
- **Badges and themes:** eleven badges for things like your first focus session, a 7-day streak, five milestones or an hour of focus in a day, each with its progress. A new one is announced once. Some unlock a colour theme (Sunset, Ocean, Forest, Midnight) to swap the violet for.
- **Music for dull tasks:** paste a playlist link (Spotify, Apple Music, YouTube). Mark a project **Play my playlist when I start this** and the playlist opens when its session starts. Answering **Boring** on the stuck card marks it for you.
- **Evening check-in** (needs the AI helper): after project time, a session starts with one line from Claude built on your first step (and how last time felt), plus a box for what you want done by the bell. When it ends, a line on what you did and a suggested next step you can use. It sends the project's title, section and first step, today's energy, the session length, your aim for it and your last "how did it feel" line.
- **Learning:** Nudge looks at the last three months: when each section usually moves, on which energy levels, and what you pass on at this time of day. A section with a clear pattern gets a nudge up at its usual time ("Music usually moves after 10 pm"), and something you keep passing on at this hour drops. It needs at least eight moves in a section before it counts. Turn it off under **Extras**.
- **Insights:** on Progress, a few plain findings, like when each section moves, your busiest weekday, whether you keep going past the timer, and how your guesses compare with how long things take.
- **Daily variety:** the Up next label, the word shown while focusing, the focus timer's look (ring, bar or big digits) and the hero card's texture rotate from day to day, so the app doesn't go stale. The layout and buttons stay where they are. Turn it off under **Extras**.

## Two pages: Today and Progress

**Today** holds Up next, the add box and your sections; each section header says how long it has been quiet. Under the add box, **This week** is a glance at momentum: bars for what moved each day Monday to Sunday (with the total against last week by the same day), and a small 8-week spark per section showing how many days it moved each week, so a quiet passion project shows up before it slips. On review days (Sunday and Monday by default) a small card on Today offers the weekly review. **Progress** covers the week and the long view:

- **This week** (the top of Progress, where the Review page used to be): **Weekly review** opens the review any time. Below it, log numbers for anything you track (miles, weight, lifts, minutes practised). Each measurement counts in one of three ways: it **adds up over the week**, the **latest value counts**, or it's a **personal best**. It can have a goal, and it can be linked to a project, so logging a run also marks your half marathon project as worked on that day. Below that is a weekly **journal**: what happened, plus a milestone.
- **The long view**: the momentum chart, the year (see Horizon below), and one card per measurement for the chosen year, with a weekly chart, last year drawn behind it, and a comparison with the same point last year. Measurements can share a group with a group goal (for example Bench, Squat and Deadlift in the "1000 lb club" with a goal of 1000), and the group card adds up the year's bests. There's also a heat strip of how many days you worked on each section over the last 26 weeks, and a timeline of the year's milestones. A measurement with nothing logged this year shows when you last did it.

### Importing a Year Calendar spreadsheet

**Settings → Data → Import Year Calendar (.xlsx)** reads a workbook with one sheet per year (named `2025`, `2026`…) and one row per week:

| Column header contains | Becomes |
| --- | --- |
| `Monday` … `Sunday` | **Running** (mi). A number, or text that starts with one like `2.5 miles, 50/50/10`, is read as distance. Other text is skipped. |
| `weigh` | **Weight** (lb) on that weekday, latest value counts. A `Weight goal is` cell next to a number sets the goal. |
| `1000` | **Bench**, **Squat** and **Deadlift** bests, from `185/225/295` or lines like `185 - Bench`. Variations like `(5x5)` or `(front)` are skipped, `(1rm)` counts. |
| `Life events`, `Milestones`, `Cover` | The weekly journal. |
| `Mix monday`, `Practice singing` | A session for each `x`. |

The first column must hold the week's start date as `Jan.5` or `Jan.1 - Jan.4`. Running the import again replaces what the last import brought in for those years, and keeps anything you typed into the app.

## Horizon: goals, the year and the weekly AI review

The long view. Everything here lives on **Progress**, including social stats (under This week) and, apart from that, the AI review (inside the weekly review).

- **Life goals:** tie a measurement, a group of measurements or a project to a date: run 500 miles this year, the 1000 lb club by December, get down to a weight, finish the EP by June. Each goal shows a progress bar with a marker for where an even pace would have you, and says whether you're **ahead**, **on pace** or **behind**, with the time left. A running total also says how much a week gets you there. A group adds up each lift's best, keeping an older best for a lift you haven't re-tested. A project goal follows its steps. Mark a goal achieved yourself, or it happens when you reach the target.
- **Year view:** the whole year as a calendar, one row per week, in place of the spreadsheet. Each day shows the first thing logged (`3mi`, `182lb`) or a dot for each project that moved, and is shaded by how full it was. The week's milestone or first journal line sits at the end of its row. Click a day to see everything logged and moved, log a value for that day, remove an entry, or write the week's journal. Pick an earlier year from the menu at the top.
- **Social stats:** under **This week** on Progress, add an account (Instagram, TikTok, YouTube, X, Spotify, SoundCloud or other) and log today's number now and then, or **Import CSV** with a date column and a number column (most analytics exports). Each account shows its latest number and its change over 30 days. They're measurements with the source `social:<platform>`, so they also appear on Progress and can be goals. Re-importing replaces the last import and never touches numbers you typed. No platform is connected live; that would need each platform's API and sign-in, and can come later.
- **AI weekly review** (needs the AI helper): **Talk it through with AI** in the weekly review's look-ahead. Claude reads the week and suggests up to three focus projects, each with a two-minute first step. You can reply ("work is slammed, keep it to music") and it adjusts. **Use these** fills in the picks and steps, which you can still change before **Start the week**. It sends the last 7 days' counts, the quiet sections, the week's first journal line, your open goals (title, status, progress), what you've passed on a lot, and your projects' titles, sections, days since touched and first steps.

## Running it from source

Needs [Node.js](https://nodejs.org) 22 or newer.

```powershell
npm install
npm start
```

## Building a Windows installer

```powershell
npm run dist
```

This writes an installer and a portable `.exe` to `dist/`. GitHub Actions also builds both on every push to `main`; download them from the run's **Artifacts**. The builds aren't code-signed, so Windows SmartScreen will warn the first time you run one ("More info → Run anyway").

## Building the Mac app

```sh
npm run dist:mac
```

On a Mac this writes `Nudge-X-mac.dmg` and a `.zip` to `dist/`: one universal app for Apple silicon and Intel. The **Mac build** workflow builds it on GitHub's free macOS runner on every push to `main` and checks it launches; if the macOS queue is busy, re-run it from the Actions tab (it can use the Intel runner too). It's ad-hoc signed but not notarized (that needs a paid Apple developer account), so the first time, right-click Nudge in Applications and choose **Open** (or System Settings → Privacy & Security → **Open Anyway**). After that it opens normally. The Mac app checks for new versions and links to the download, like the portable `.exe`; it can't replace itself without a paid signature.

On a Mac the data folder is `~/Library/Application Support/desktop-task-tracker`, quick capture is `Cmd+Shift+Space`, and **Open at login** is in the menu bar icon's menu. To keep it in step with a Windows PC, use [Sync between PCs](#sync-between-pcs) with a folder both can reach: OneDrive, Dropbox and Google Drive all work on both (on the Mac they live under `~/Library/CloudStorage`). iCloud Drive works too if it's installed on the Windows PC.

## Releases

The latest installer and portable `.exe` are always on the repo's **Releases** page. To publish a new one, push a tag like `v0.3.0`, or run the **Release** workflow from the Actions tab with a tag name. It runs the tests, builds on Windows and attaches both `.exe` files to a release marked as latest, then builds the Mac app on macOS and adds the `.dmg` and `.zip` to the same release.

Bump `version` in `package.json` before releasing, since that number is what the app shows and what the updater compares.

## Updates

- The version you're running is at the bottom of Settings → General and in the tray menu and tooltip.
- **Installed app:** checks GitHub Releases 15 seconds after starting and every 4 hours, and downloads a new version in the background. When it's ready, a banner and a notification offer **Restart to update**. If you ignore them, the update installs the next time you quit. Your data folder is never touched.
- **Portable app:** it can't replace itself. It checks the same way, and shows a **Download** banner that opens the Releases page.
- **Only one copy runs at a time.** Opening the app again brings back the running window. If the copy you open is a newer version than the one hiding in the tray, the old one quits and the new one takes over, so you never end up looking at a stale build.
- **Start with Windows** always points at the copy you ran most recently.

## Tests

[![CI](https://github.com/WRTHY/desktop-task-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/WRTHY/desktop-task-tracker/actions/workflows/ci.yml)
[![Unit tests](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FWRTHY%2Fdesktop-task-tracker%2Fhealth%2Fbadges%2Funit.json)](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md)
[![Unit coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FWRTHY%2Fdesktop-task-tracker%2Fhealth%2Fbadges%2Fcoverage.json)](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md)
[![E2E tests](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FWRTHY%2Fdesktop-task-tracker%2Fhealth%2Fbadges%2Fe2e.json)](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md)
[![Flaky](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FWRTHY%2Fdesktop-task-tracker%2Fhealth%2Fbadges%2Fflaky.json)](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md)
[![E2E mutation score](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FWRTHY%2Fdesktop-task-tracker%2Fhealth%2Fbadges%2Fmutation.json)](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md)
[![Intents achieved](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FWRTHY%2Fdesktop-task-tracker%2Fhealth%2Fbadges%2Fintents.json)](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md)

There are four layers: fast unit tests for the logic, end-to-end tests that drive the real app, mutation testing that checks the end-to-end tests would actually catch a bug, and intent tests where Claude is given a goal in plain words and has to reach it in the real app. Trends for all of them (pass counts, coverage, suite time, flaky tests, mutation score and intents achieved) are on the **[test health dashboard](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md)**.

### Unit tests

```powershell
npm test
```

Covers the suggestion logic (energy, cues, Not now, streak freezes, focus projects, parking), the evening and weekly rhythm (time windows past midnight, the weekly review, stuck and welcome back, the nudge experiment, the tray dot), the AI request and response handling (with a stand-in client, no network), the measurement maths, the spreadsheet import (on a small made-up workbook) and the database layer (migrations and upgrades, touches, undo, delete and restore, linked measurements, rewards, nudges).

### End-to-end tests (Playwright + Electron)

```powershell
npm install
npm run test:e2e            # run the whole suite (each test opens its own Nudge window)
npx playwright test up-next # run one spec file
npx playwright test -g "Not now"   # run tests whose name matches
npm run test:e2e:report     # open the HTML report from the last run
npx playwright show-trace test-results/<test>/trace-run1.zip   # step through a failure
```

No browser download is needed: Playwright launches Electron itself (`_electron.launch`). On Linux, run it under a virtual display: `xvfb-run -a npm run test:e2e`.

**What it covers:** projects and the smart adder, Up next (Start and the focus timer, Not now and Not today, the energy switch, the tiny-step prompt, the focus length, Pomodoro rounds and breaks), Settings, quick logging from the add box, quick capture and the Inbox, brain dump, drag and drop (rows, sections, Inbox items, with undo), the theme, streaks and freezes, the pulse dashboard, the two pages (Today and Progress), the New / Ongoing / Finished meter, the next-up strip, the AI breakdown, and each roadmap phase's features (rhythm, momentum, and horizon: goals, the year view, social stats and the AI weekly review).

**How it's built** (all in [`e2e/`](e2e)):

- **A fresh data folder per test.** The app reads `NUDGE_DATA_DIR`, and every test gets its own temp folder, so tests never share state, never touch your real data, and run in parallel.
- **Seeded data with time travel.** [`support/seed.ts`](e2e/support/seed.ts) builds the database with the app's own data layer before launch, and can log work "3 days ago", so streaks, freezes and stale projects are tested without waiting or faking the clock inside the app:
  ```ts
  test.use(withData((s) => s.touchOn(s.item('Run'), [7, 6, 5, 4, 3, 2, 1])));
  ```
- **Page objects.** [`e2e/pages`](e2e/pages) has one class per area of the screen (`UpNextCard`, `Sections`, `BrainDump`, `QuickCapture`, `Strip`…), composed into `NudgePage`, so specs read like what a person does: `await nudge.upNext.start()`.
- **The AI is never called for real.** The app's Anthropic client honours `ANTHROPIC_BASE_URL`, and every test points it at a local mock server ([`support/mock-anthropic.ts`](e2e/support/mock-anthropic.ts)) that returns canned replies and records what was sent, so a test can check that only the project's name, section and step leave the machine. The key used is a fake.
- **Restarts.** A `relaunch()` fixture quits and reopens the app on the same data, to prove settings and orderings persist.
- **Evidence on failure.** Each run records a Playwright trace (DOM snapshots, screenshots, actions). It's kept when a test fails, together with a screenshot of every open window. `E2E_TRACE=on` keeps traces for passing tests too.
- **CI.** The `e2e` job in [`ci.yml`](.github/workflows/ci.yml) runs the suite on `windows-latest` on every push and pull request, with one retry, and uploads the HTML report and (on failure) the traces as build artifacts. The Windows build only runs once both test jobs pass.

Locator and `data-testid` conventions for new features are in [`e2e/README.md`](e2e/README.md).

### Mutation testing (are the e2e tests really checking?)

```powershell
npm run test:mutation              # Stryker breaks the app on purpose and checks the specs notice
npm run test:mutation -- windows   # one area: the strip, quick capture and the focus timer
```

[Stryker](https://stryker-mutator.io/) plants hundreds of small bugs in the app, one at a time, and runs only the specs that reach each one. A bug the specs miss points at a test that passes without really checking. Stryker has no Playwright + Electron runner, so [`e2e/mutation/`](e2e/mutation) has a small one: it switches mutants on in the main process and in every window, and records per-test coverage from each app the fixture launches. The first run found a paste test that could never fail and several strip and capture paths no test took. Details: [`e2e/mutation/README.md`](e2e/mutation/README.md).

In CI ([`mutation.yml`](.github/workflows/mutation.yml)) it runs nightly on `main`, picking up from the night before so only changed code is re-tested. It doesn't run on pull requests, so they never wait on it.

### Intent tests (Claude + Playwright MCP)

```powershell
npm run test:intents                     # needs ANTHROPIC_API_KEY; without it only the harness self-tests run
npm run test:intents -- -g weekly-review # one intent
```

The scripted suite checks that each control does what it should. Intent tests ask a different question: given only what the person wants ("Just back from the gym. I squatted 315 for the first time! Log it, then show me it on my progress."), can someone who has never seen the app get there? Claude drives the real app through the [Playwright MCP server](https://github.com/microsoft/playwright-mcp), attached to Electron over the DevTools protocol, with a person's toolset only (no URLs, no JavaScript). It never sees a selector or a step. Code decides whether it worked, by checking the saved data and the final screen against plain-language outcomes the agent never sees, so a confident "done" from Claude can't pass a test on its own. Claude also reports *friction*: anything that slowed it down, which is a cheap usability signal. Five intents cover the core flows of Today, Review and Progress, and each ships with a scripted reference path, so the harness can prove every intent can both pass and fail without calling a model.

They run nightly and on demand ([`intents.yml`](.github/workflows/intents.yml)), never on pull requests. Details, design choices and how to add one: [`e2e/intents/README.md`](e2e/intents/README.md).

### Test health

After each CI, Mutation or Intents run on `main`, the [Health workflow](.github/workflows/health.yml) adds the results to `history.json` on the `health` branch and redraws the [dashboard](https://github.com/WRTHY/desktop-task-tracker/blob/health/README.md): current numbers, trend charts, mutation score by area, each intent's result, cost and friction, the slowest tests and anything flaky. The badges above read from the same branch. [`scripts/health/record.mjs`](scripts/health/record.mjs) does the work and has no dependencies.

## Restyling

All colours, fonts and corner radii are tokens in [`src/renderer/theme.css`](src/renderer/theme.css). It follows the Windows light or dark setting unless you pick **Light** or **Dark** under **Theme** in Settings → General (or the tray menu). The palette is the "Cream & Violet" theme from the [portfolio](https://github.com/WRTHY/portfolio-usher): cream and violet in light mode, slate and soft violet in dark. Text uses General Sans when it's installed (it isn't bundled), otherwise Segoe UI.

The layout layer is [`src/renderer/zones.css`](src/renderer/zones.css). It puts a soft gradient wash behind everything and a big greeting headline at the top. **Up next** is a violet gradient hero card with a dot texture and a cream pill button, and while a focus session runs it shows a ring timer. Under it is a small dashboard ([`pulse.mjs`](src/renderer/pulse.mjs)): your **streak** as a 7-day segmented bar, a **This week** ring for the share of projects you moved, and a **Momentum** area chart of moves over the last 14 days at the top of Progress. Routines, the adder and each section are frosted cards. The layout fills the whole window at every size, from a narrow side panel to an ultrawide monitor ([`layout.css`](src/renderer/layout.css)). From 640px the dashboard tiles pair up and sections flow into columns. From 900px the tabs turn into a left sidebar, Up next and the dashboard sit in a left column, and sections fill the rest of the width in as many columns as fit (five on a 2560px screen). Progress lays its cards out in columns too. The e2e suite checks this at five window widths.

## Project layout

```
src/main/main.js        Electron main process: window, tray, IPC
src/main/updater.js     Update checks (electron-updater for the installer, a release check for portable)
src/main/ai.js          Optional AI helper: request, response parsing, encrypted key storage
src/main/preload.js     The bridge exposed to the window as window.tracker
src/main/db.js          SQLite (sql.js) database, schema and migrations
src/main/sync.js        Sync between PCs through a shared folder (per-field newest-wins merge)
src/renderer/           The UI: index.html, theme.css, styles.css, app.mjs
src/main/importer.js    Year Calendar .xlsx import (exceljs)
src/renderer/templates.mjs  Templates in the add box: matching "review QA-1423", filling titles
src/renderer/templates-ui.mjs  Settings → Templates, Save as template
src/renderer/life.mjs   This week (logging, journal) and trends, both on Progress
src/renderer/scoring.mjs  Pure "what's next" logic
src/renderer/pulse.mjs  Streaks, freezes, done today and the dashboard tiles
src/renderer/start.css  Styles for the Phase 1 "help with starting" features
src/renderer/rhythm.mjs Pure logic for evenings, rewards, the weekly review, stuck, nudges and the tray dot
src/renderer/rhythm-ui.mjs  The evening cards, weekly review and Evenings & rewards panels
src/renderer/rhythm.css Styles for the Phase 2 "rhythm" features
src/renderer/momentum.mjs  Pure logic for steps, badges and themes, learning, insights and daily variety
src/renderer/momentum-ui.mjs  Steps editor, celebrations, Look & badges settings, evening check-in, insights card
src/renderer/glance.css  Styles for the This week glance on Today
src/renderer/momentum.css  Styles for the Phase 3 "momentum" features and the colour themes
src/renderer/horizon.mjs   Pure logic for goals and pace, the year grid, social stats and the AI review's context
src/renderer/horizon-ui.mjs  The year on Progress (goals, year grid, day editor), Social under This week, the AI review chat
src/renderer/horizon.css   Styles for the Phase 4 "horizon" features
src/renderer/layout.css Responsive page layout
src/renderer/settings.css  The Settings page, the nav's Weekly review and + New section, loaded last
src/main/traydot.js     Paints the warmth dot on the tray icon
src/renderer/stats.mjs  Pure maths for measurements and trends
test/                   node:test unit suites
e2e/specs/              Playwright end-to-end specs, one file per feature
e2e/pages/              Page objects for the main window, the strip and the capture box
e2e/support/            Database seeding, the Anthropic API mock, drag and drop
e2e/fixtures.ts         Launches Nudge per test with its own data folder, traces, relaunch
playwright.config.ts    Playwright settings (parallelism, retries, reporters)
```
