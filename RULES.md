# Where the rules live

A map, not a specification. Every line points at the code that **owns** a rule and the test that
**enforces** it — it does not restate what the rule does.

That restraint is the whole design. Every rule-shaped bug this project has had was a rule that
existed in two places and drifted, and in each case the rule was already written down correctly in
a comment next to the code:

- `remindDays` was written by the editor, parsed by the shell, and never put on the wire between them
- visibility was stored on the habit while behaving as though it were per-person
- `goals.js` carried a comment explaining precisely the bug introduced twenty lines away in `editor.js`
- `PauseSource` carried a comment explaining why reporting zero was safe, and it was wrong

None of those was caused by nobody knowing the rule. They were caused by prose not executing. A
document that described behaviour would be one more copy to drift, and unlike a test it cannot fail
to tell you so. So this file answers one question only: **where does this rule live, and is there
another copy of it?**

Two repos. `Habit/` is the engine and owns every verdict; `PauseApp/` is the Android shell and only
ever observes. Paths below are relative to each repo's root.

---

## The day

| Rule | Owned by | Enforced by |
|---|---|---|
| A day is worth exactly 100, split 40 / 30 / 15 / 15 | `js/score.js` — `CATEGORY_WEIGHT` | `test/score.test.mjs` |
| A category with nothing eligible is dropped, and the rest regrow to fill the hundred | `js/score.js` — `dayScore` | `test/optout.test.mjs` |
| Habits inside a category share it equally | `js/score.js` — `categoryScores` | `test/score.test.mjs` |
| Bonus is a separate currency, capped at 1.15, and never crosses categories | `js/score.js` — `BONUS_CAP` | `test/bonus.test.mjs` |
| Four states: HIT, MISS, NO_DATA, EXEMPT | `js/habits.js` — `rawDayStatus` | `test/habits.test.mjs` |
| A day starts at 04:00 in the habit's pinned zone, not the device's | `js/habits.js` — `dayKey` | `test/habits.test.mjs`, `app/src/test/.../HabitDayTest.kt` |

## Which habits count

| Rule | Owned by | Enforced by |
|---|---|---|
| Only six metrics score on the board | `js/schema.js` — `SCORED_METRICS` | `test/onboard.test.mjs` |
| A custom habit tracks and streaks but never scores | `js/habits.js` — `h.scored` | `test/onboard.test.mjs` |
| Declining a habit costs nothing, in points or on the board | `js/habits.js` — `isTracking` | `test/optout.test.mjs` |
| A habit is not judged before the day it was created | `js/score.js` — `habitScore` | `test/retroactive.test.mjs` |
| A retired metric becomes the one that replaced it | `js/schema.js` — `LEGACY_METRIC` | `test/legacy.test.mjs` |
| A retired preset name is renamed only where nobody typed over it | `js/schema.js` — `LEGACY_NAME` | `test/legacy.test.mjs` |
| Deleting a habit retires it (kept in `state.retired`), it does not drop it; the logs never move | `js/habits.js` — `HABIT_DELETE` reducer | `test/habits.test.mjs` |
| Restoring re-emits `habit_def` under the same id, so entries reattach and the birthday (taper/streak start) is unchanged | `js/habits.js` — `HABIT_DEF` (prev falls back to the retired def), `js/store.js` — `restoreHabit`, `js/ui/editor.js` — the restore offer (`matchRetired`) | `test/habits.test.mjs` |
| Adding a habit that matches a retired one by name+metric offers to restore it (reuse the id) instead of forking a new one | `js/ui/editor.js` — save() retired-match guard | browser-verified |

## Yours versus the group's

The line this app is built on: **the group agrees on WHAT is tracked; everything about how it
applies to one person is theirs.** Four things sit on the personal side, and three of them started
on the wrong one.

| Rule | Owned by | Enforced by |
|---|---|---|
| Your target is yours | `js/habits.js` — `targetFor` | `test/goals.test.mjs`, `test/personal.test.mjs` |
| Your reminder is yours | `js/schema.js` — `ev.goal` | `test/personal.test.mjs` |
| What the group sees of your number is yours | `js/habits.js` — `visibilityFor` | `test/personal.test.mjs` |
| Which source feeds your habit is yours | `js/habits.js` — `sourceFor` | `test/goals.test.mjs` |
| A habit's own target is a SEED, written only at birth | `js/edits.js` — `habitFields` | `test/edits.test.mjs` |
| The weekly pace comes from your target (your goal and any taper), read as the score reads it, on every screen | `js/score.js` — `expectedBy`; `js/workoutv2.js` — `weeklyTarget` | `test/score.test.mjs`, `test/today.test.mjs`, `test/phase8.test.mjs` |
| An edit screen shows what you last SET, not what is in force | `js/edits.js` — `goalToShow` | `test/edits.test.mjs` |
| Settings is about you: it does not add a group's habit, list retired ones, or edit a shared one (which led to retiring it), by row or by search | `js/settings.js` — `settingsModel`, `insideRows` | `test/settings.test.mjs`, `test/settings-edge.test.mjs`, `e2e/settings-edge.spec.mjs` |
| No screen retires or deletes a group's habit: the shared-habit editor has no Retire or Delete on either set of screens. The engine still replays a retire event, and a habit an older phone retired is still offered back when one like it is added | `js/ui/editor.js` (no `remove`); `js/habits.js` — `HABIT_DELETE`; `js/edits.js` — `matchRetired` | `test/noretire.test.mjs`, `e2e/noretire.spec.mjs` |

## The past is closed

| Rule | Owned by | Enforced by |
|---|---|---|
| A goal change counts from tomorrow; a first goal counts from today | `js/habits.js` — `T.GOAL` replay | `test/retro.test.mjs` |
| A weekly goal is read at the START of its week, so a mid-week change lands on Monday | `js/habits.js` — `targetFor` (`goalDay`) | `test/edits.test.mjs` |
| A goal set but not yet counting is announced with the day it lands | `js/edits.js` — `pendingGoal` | `test/edits.test.mjs` |
| A vape is a meter: the counter is typed, the day's puffs are the difference from the last reading; a gap spreads, a lower reading is a new device, a re-save replaces | `js/habits.js` — `lastReading`, `meterEntry`; `js/store.js` — `logMeter` | `test/meter.test.mjs` |
| A log more than 2 days late is refused | `js/schema.js` — `MAX_BACKFILL_DAYS` | `test/retro.test.mjs` |
| The shell re-reads today and MAX_BACKFILL_DAYS back, so late sensor writes still land | `habit/HabitSyncWorker.kt` — `daysFor` | `.../BackfillWindowTest.kt` |
| Steps and calories are judged on the calendar day, the day their provider uses; sleep keeps 04:00 — decided on replay, not on the form | `js/schema.js` — `PROVIDER_DAY_METRICS`; `js/habits.js` — `normalizeHabit` | `test/habits.test.mjs` |
| The group's day comes from a hand-kept habit, never from a provider-day one | `js/habits.js` — `groupDayHabit` | `test/habits.test.mjs` |
| …except steps kept by hand — bound to manual, or to a sensor that has never reported — which may be entered for an earlier day of the same week; never across a Monday | `js/habits.js` — `withinBackfill`, `byHand`, `keptByHandAllWeek` | `test/retro.test.mjs` |
| Travel cannot be backdated at all — zero days, not two | `js/habits.js` — `T.EXEMPT` replay | `test/travel.test.mjs` |
| Ending travel may only bring the last day forward | `js/habits.js` — `T.EXEMPT` replay | `test/travel.test.mjs` |
| Nothing done today may re-score a finished week | `js/score.js` | `test/retroactive.test.mjs` |
| A short week is held to the pace of the day asked about, with a shared memo or without one | `js/score.js` — `habitScore` | `test/awards.test.mjs` |
| Lifetime XP and the streak medals keep what they showed for the days before `DAY_PACE_FROM` | `js/score.js` — `DAY_PACE_FROM`, `bankedPaceDay`; asked by `js/levels.js` and `js/awards.js` | `test/levels.test.mjs`, `test/awards.test.mjs` |
| A guard reads `min(claim, server arrival)`, never the device clock alone | `js/habits.js` — `authoredAt` | `test/clock.test.mjs` |

## Streaks, taper, grace

| Rule | Owned by | Enforced by |
|---|---|---|
| EXEMPT preserves a streak; MISS breaks it | `js/habits.js` — `walk` | `test/habits.test.mjs`, `test/travel.test.mjs` |
| A ceiling comes down on its own, and holds when you stop | `js/habits.js` — `taperedTarget` | `test/taper.test.mjs` |
| Grace scales with the period | `js/schema.js` — `GRACE_BY_PERIOD` | `test/habits.test.mjs` |
| Badges count CROSSINGS, so one can be won twice | `js/awards.js` | `test/awards.test.mjs` |
| A badge also keeps WHEN: the day (streak medals) or period (a habit's) of every crossing, in order, never in the future, and its count is how many are kept | `js/awards.js` — `crossings` | `test/awarddetail.test.mjs` |
| Every medal in the case opens a popup, the big one included. One you have won says what it was, when it was won, and where your run stands; one you have not says what it takes and how far your run has come (an empty place with the ring only on the one the run is walking towards, in a neutral glow, never a medal that looks earned). It opens once however fast it is tapped, and is a dialog: focus goes in, Escape closes it, focus comes back | `js/awardsv2.js` — `streakDetail`, `habitDetail`; `js/ui/awardsv2sheet.js` — `openAwardDetail` | `test/awarddetail.test.mjs`, `e2e/awarddetail.spec.mjs` |
| A habit's own medal is called by how long it took ("Two months"), never by a streak medal's metal, and is never said to be announced; a streak medal not held now is never described as held | `js/awardsv2.js` — `habitDetail`, `streakDetail` | `test/awarddetail.test.mjs` |
| The popup fits a 365x627 page without scrolling (the medal is drawn for the page's height), and on a smaller one its button is whole and uncovered at the end of the scroll, with nothing sideways | `js/ui/awardsv2sheet.js`; `css/app.css` — `.v2-award-*` | `e2e/awarddetail.spec.mjs` |
| A day with no data keeps a run where it is and never wins a badge again: a badge is won on the day a run reaches its number, and no other | `js/awards.js` — `habitAwards` | `test/achievements-audit.test.mjs` |
| A ceiling of ZERO is a ceiling: any puff is over it, none at all is the full bonus, and a hand-kept day with nothing logged is a miss. The score and the status of a day agree, for every limit. Days before `ZERO_CEILING_FROM` keep what they showed | `js/score.js` — `habitScore`, `ZERO_CEILING_FROM` | `test/achievements-audit.test.mjs` |
| A streak notice is keyed on the day its run began, so a run that stands still through days with nothing recorded, or a trip, is announced once | `js/summary.js` — `onGoalRun`; `js/habits.js` — `walk` (`runStart`); `js/notices.js` | `test/achievements-audit.test.mjs`, `test/notices.test.mjs` |
| Open, waiting on a decision: a limit habit's day counts before it closes; deleting a habit re-scores the past; a late entry can lower XP | — | `test/achievements-open.test.mjs` |
| Four group tiers at 7 / 20 / 50 / 100 days | `js/milestones.js` — `TIERS` | `test/milestones.test.mjs` |
| Per-habit levels are counted in the habit's own period | `js/milestones.js` — `HABIT_TIERS` | `test/milestones.test.mjs` |
| A habit's history is its own periods, and the open one is never scored | `js/history.js` — `habitHistory` | `test/history.test.mjs` |
| Which direction counts as better is the habit's, never the arrow's | `js/history.js` — `trend` | `test/history.test.mjs` |
| A weekday pattern is named only when it is real | `js/history.js` — `worstWeekday` | `test/history.test.mjs` |
| A comparison shows only what each person chose to share | `js/history.js` — `groupHistory` | `test/history.test.mjs` |
| Progress is measured against THEIR target, not the seed | `js/habits.js` — `publicValue` | `test/history.test.mjs` |
| A rolled-up period (a week of days, a month of weeks) never counts the running period's shortfall as a miss — the active-day guard reaches the rollup | `js/history.js` — `rollup` | `test/history.test.mjs` |
| Whether a goal moved is judged on the habit's own periods, never on rolled-up bars — five Thursdays in July is not a lowered goal | `js/history.js` — `targetDrift`; `js/ui/habitdetail.js` reads it off `base` | `test/history.test.mjs` |

## The season

| Rule | Owned by | Enforced by |
|---|---|---|
| A season is derived from the rule trail in meta, never a stored tally | `js/season.js` — `seasonWindows` | `test/season-reset.test.mjs`, `test/season-cycle.test.mjs` |
| A scheduled season starts on the same day every month, on its own, on every device | `js/season.js` — `nextCycleDay`, `seasonWindows` | `test/season-cycle.test.mjs` |
| The newest rule wins from its first day; the one before is cut off the day before | `js/season.js` — `seasonWindows` | `test/season-cycle.test.mjs` |
| A finished season stops counting | `js/season.js` — `seasonTally` | `test/season-lifecycle.test.mjs` |
| A week is the total of its days out of 700; the average is shown, never ranked | `js/score.js` — `scoreOver` | `test/habits.test.mjs` |
| Silence is only silence once the period has closed; an empty weekly habit is behind pace, not unreported | `js/score.js` — `leaderboard` (per-habit bookkeeping) | `test/habits.test.mjs` |
| A month is one number, judged once from its first day: 0 of its share until logged, then every day of the month wears the amount — before and after the log; never a pace | `js/score.js` — `habitScore` (monthly branch) | `test/score.test.mjs`, `test/periods.test.mjs` |
| A monthly habit's month runs with the season: from the schedule's cycle day to the day before the next; the calendar month when seasons are by hand | `js/habits.js` — `monthStartOf` on replay, `periodKey/Start/End(…, monthStart)` | `test/habits.test.mjs`, `test/periods.test.mjs` |
| A weekly or monthly period with nothing reported is a MISS whoever was to report it; only a daily sensor day is excused | `js/habits.js` — `rawPeriodStatus` | `test/habits.test.mjs` |
| A record stands from the day it was first set; matching it later does not move it | `js/workout.js` — `exerciseLog`; `js/ui/habitdetail.js` (the lit bar) | `test/workout.test.mjs` |
| A session cut short is listed and has no trend and no minus; a stopped day is not a weaker one | `js/workout.js` — `exerciseHistory` (`full`, `trend`) | `test/workout.test.mjs` |
| A workout carries the sets it held (`setsOf`) and is `short` when fewer were banked; a row says "1 of 15 sets", never a reps total across exercises | `js/workout.js` — `workoutLog` (`setsOf`, `short`), `exerciseLog` (`series[].short`) | `test/workout.test.mjs` |
| A habit's name and unit are effective-dated in `history`; the read-model uses the unit in force per day and never reduces across a unit change | `js/habits.js` — HABIT_DEF `history`, `unitOn`/`nameOn`, `js/dailyfacts.js` — `forHabit` unit-scoping | `test/change-events.test.mjs` |
| `habit_exclude` flags a member/habit out of ANALYSIS (latest wins, follows merges); the read-model honours it, the board/history do not | `js/habits.js` — EXCLUDE reducer + `isExcluded`, `js/store.js` — `setExcluded`, `js/dailyfacts.js` filter | `test/change-events.test.mjs` |
| Every log carries provenance (`entryMethod`: typed/sensor/meter), stamped at the write boundary and derived for old events; the read-model weights it by confidence | `js/schema.js` — `ENTRY_METHOD`/`ev.log`, `js/habits.js` — `methodOn` + LOG reducer, `js/dailyfacts.js` — `method`/`confidence` | `test/provenance.test.mjs` |
| A malformed event is refused at the write boundary and skipped on replay (poison-event defence) | `js/schema.js` — `validate`, `js/store.js` — `commit`/`commitAll`, `js/habits.js` — replay skip | `test/provenance.test.mjs` |
| Insights facts 'Worth noticing' and 'A day to watch' are drawn from the read-model (any habit pair, per-habit weekday), floored so they appear only with enough data | `js/facts.js` — `correlation`/`weekdayWatch` over `js/dailyfacts.js` | `test/facts-patterns.test.mjs` |
| A `habit_member_merge` folds one member id into another; replay resolves it (union-find) at the single memberId read, so logs/streaks/board/read-model unify at once | `js/habits.js` — pre-scan + `canonicalMember`/`aliasesOf`, `js/store.js` — `mergeMember`, `js/ui/habitsheet.js` — merge control | `test/merge.test.mjs` |
| Analytics never reads raw events; the daily-fact read-model projects replay-correct rows and patterns reduce over it | `js/dailyfacts.js` — `dailyFacts`, `byWeekday`, `correlate`, `topCorrelations`, `consistency` | `test/dailyfacts.test.mjs` |
| The log is one component (`historyList`) under the landing's Historic workouts button and whole in the hub's sheet; a workout opens standalone over the landing, an exercise stacks over the workout, back goes one step | `js/ui/workouthistory.js`, `js/ui/habitdetail.js` — `programSection`, `js/app.js` — `onOpenWorkout` | walked in the browser |
| Ranked on points; crowns break a tie | `js/season.js` — `seasonTally` | `test/season.test.mjs` |
| Every closed day in a season counts for XP; only WHOLE weeks can be won | `js/season.js` — `weeksIn`, `seasonTally` | `test/season-lifecycle.test.mjs`, `test/season-cycle.test.mjs` |
| A chosen length always delivers that many WHOLE weeks | `js/season.js` — `endFor` | `test/season-lifecycle.test.mjs` |
| A booked season does not erase the one it replaces | `js/season.js` — `seasonStart` | `test/season-lifecycle.test.mjs` |
| Every season run is readable afterwards, by its own window | `js/season.js` — `seasonHistory` | `test/season-lifecycle.test.mjs` |
| A schedule's day of the month is 1–28, validated once, on replay | `js/habits.js` — `seasonRule` | `test/season-cycle.test.mjs` |

## Workouts

| Rule | Owned by | Enforced by |
|---|---|---|
| The schedule suggests; any session can be started on any day and is logged on that day | `js/workout.js` — `planFor`, `sessionsOf` | `test/workout.test.mjs` |
| Finishing a session writes ONE workout for that day and session, so finishing twice corrects rather than doubles | `js/store.js` — `finishWorkout` | `test/workout.test.mjs` |
| A set prefills from the last time THAT session was done, whatever day that was | `js/workout.js` — `prefill`, `lastSession` | `test/workout.test.mjs` |
| A personal best is strictly greater than the record; matching is not beating | `js/workout.js` — `beatsBest` | `test/workout.test.mjs` |
| Favourites and patterns are claimed only after three sessions, and no least favourite is invented | `js/workout.js` — `MIN_INSIGHT_SESSIONS`, `workoutInsights` | `test/workout.test.mjs` |
| Sets banked in an unfinished session survive until Finish, and both screens say so | `js/ui/workoutdraft.js` | — (UI; verified by hand) |
| Rope intervals step up by the week of the program, counted from its start day | `js/workout.js` — `intervalsFor`, `progressionWeek` | `test/workout.test.mjs` |
| A class keeps minutes and how it felt, is one history row, and has no personal best | `js/workout.js` — `exerciseHistory`, `personalBests`, `workoutInsights` (`classes`) | `test/workout.test.mjs` |
| A video never loads inside the bridged WebView; the shell plays it in a bridge-less player of its own | `js/ui/workoutsheet.js` — `player`; `habit/VideoPlayer.kt` | `.../VideoPlayerTest.kt` |
| A sleep reading may carry when the night ran; the window shown follows valueOn's precedence (typed wins, then the fuller sensor) | `js/habits.js` — `windowOn`; `habit/HabitModel.kt` — `Sample.from/to` | `test/habits.test.mjs`, `.../HabitModelTest.kt` |
| A finished workout carries a clock: Go, each set's start and end, Done; a guided set's span is its work alone, an unguided one owns the minutes since the one before | `js/ui/workoutsheet.js` — `go`, `startSet`, `sessionClock`; `js/workout.js` — `spansOf` | `test/workout.test.mjs` |
| The next set begins when the rest clock runs out; Start moves it later; Done during the rest means no rest | `js/ui/workoutsheet.js` — `startRest`, `bank` | — (UI; verified by hand) |
| The screen stays on from Go to Finish, Back or close, and a freshly loaded page always lets it go | `js/bridge.js` — `keepScreenOn`; `habit/HabitBridge.kt` — `keepScreenOn`, `announceReady` | — (verified by hand) |
| Rest heart rate is what lies between the sets; recovery is the drop a minute after one, never negative, never from a sample far from the mark | `habit/VitalsSync.kt` — `summarise`, `RECOVERY_MS` | `.../VitalsSyncTest.kt` |
| The log names everything and marks a record only against what stood BEFORE that day; a first time beats nothing | `js/workout.js` — `workoutLog`, `bestsBefore` | `test/workout.test.mjs` |
| An exercise's own log spans every session and program it was in; the chart draws session totals, not best sets | `js/workout.js` — `exerciseLog`; `js/ui/exercisesheet.js` | `test/workout.test.mjs` |
| A workout done is a workout kept: there is no removal, the log is append-only, and a finish that was a test is shown for what it was | `js/habits.js` — `T.WORKOUT` replay; `js/workout.js` — `exerciseHistory` (zero sets are skipped sets) | `test/workout.test.mjs` |
| Vitals lie on the workout with the same session and day, whichever arrived first; the latest read wins | `js/habits.js` — `T.VITALS` replay | `test/vitals.test.mjs` |
| The phone reads the watch for the timed workouts of the last two days and pushes only when the figures changed | `habit/VitalsSync.kt` — `pass`, `signature` | `.../VitalsSyncTest.kt` |
| A calorie record straddling two sets is split by overlap; heart rate is averaged over each exercise's own minutes | `habit/VitalsSync.kt` — `summarise` | `.../VitalsSyncTest.kt` |
| Nothing is claimed without a watch, and no ranking from fewer than three workouts with one | `js/vitals.js` — `vitalsInsights`, `MIN_VITALS_SESSIONS` | `test/vitals.test.mjs` |
| Heart rate is an optional permission; a sync is whole without it | `habit/HealthConnectSource.kt` — `REQUESTED` vs `PERMISSIONS` | — (verified by hand) |

## Levels

| Rule | Owned by | Enforced by |
|---|---|---|
| Lifetime XP is every closed day's score plus bonus, since the day you joined | `js/levels.js` — `lifetime` | `test/levels.test.mjs` |
| Today is shown but not banked; a level cannot be reached and lost in one day | `js/levels.js` — `lifetime` (`today`, `levelUpToday`) | `test/levels.test.mjs` |
| Each level asks 25 more than the last, from 300; Level 100 is the top | `js/levels.js` — `gapTo`, `thresholdFor`, `LEVEL_MAX` | `test/levels.test.mjs` |
| A level begins ON its threshold | `js/levels.js` — `levelFor` | `test/levels.test.mjs` |
| The join day is on the member and a rename does not move it | `js/habits.js` — `T.MEMBER` replay (`since`) | `test/levels.test.mjs` |
| A level-up is celebrated once, and never on the first sight of a level | `js/ui/levelsheet.js` — `levelUpDue` | — (UI; verified by hand) |
| The day a level was reached is remembered by the walk, so "yesterday" is true | `js/levels.js` — `lifetime` (`reached`) | `test/levels.test.mjs` |
| A level reached overnight is a notice for the morning after (and two more), once per level, your own only | `js/notices.js` — `levelNotice` | `test/levels.test.mjs` |
| A headless page celebrates nothing and marks nothing seen | `js/app.js` — `celebrateLevelUp`, `caps().headless` | — (UI; verified by hand) |
| Levels rank nobody; the board still orders on the week | `js/ui/dashboard.js` — `rowLevel` | `test/habits.test.mjs` (ranking) |
| The bar and ring draw THIS level and start again at every level; the total is its own number | `js/levels.js` — `levelFor` (`pct`) | `test/levels.test.mjs` |
| A fact about you has a floor below which it is absent, and is worded once, for you only | `js/facts.js` — `factsAbout` | `test/facts.test.mjs` |

## The log itself

| Rule | Owned by | Enforced by |
|---|---|---|
| Append-only; every device replays the same events to the same state | `js/habits.js` — `replay` | `test/convergence.test.mjs` |
| Order is `min(claim, arrival)`, then `seq`, then id | `js/habits.js` — `orderKey` | `test/sync.test.mjs`, `test/clock.test.mjs` |
| Duplicates are idempotent | `js/habits.js` — `replay` | `test/convergence.test.mjs` |
| An unknown event type is inert, never fatal | `js/schema.js` — `isKnown` | `test/legacy.test.mjs` |
| A reading is sent once and not again | `js/ingest.js` | `test/ingest.test.mjs`, `app/src/test/.../PushThrottleTest.kt` |

## The shell, which only observes

| Rule | Owned by | Enforced by |
|---|---|---|
| Native emits observations, never verdicts | `habit/PauseSource.kt` | `app/src/test/.../PauseMetricsTest.kt` |
| A day Pause did not witness reports nothing, not zero | `data/Prefs.kt` — `observedOn` | `.../UnwitnessedDayTest.kt` |
| A streak day must be witnessed before it can be won | `data/Streak.kt` | `.../StreakTest.kt` |
| Sleep is the longest quiet gap, ended by the first UNLOCK | `data/QuietGap.kt` | `.../QuietGapTest.kt` |
| A gap is a night only if it covers 03:00 and runs 3–14 hours | `data/SleepEstimate.kt` | `.../SleepEstimateTest.kt` |
| A window appearing is not an app being opened | `service/Arrival.kt` | `.../ArrivalTest.kt` |
| A split screen keeps the clock running | `service/ScreenShare.kt` | `.../VisitTest.kt` |
| A slider drag is one decision, not forty | `data/Deferred.kt` | `.../SliderCommitTest.kt`, `.../DeferredTest.kt` |
| `service/` may never import `habit/` — `ForegroundPulse` is the seam | `data/ForegroundPulse.kt` | `.../LayeringTest.kt` |

## Notifications

| Rule | Owned by | Enforced by |
|---|---|---|
| Everything daily is nudged together at 8pm, pinned | `habit/HabitReminder.kt` — `DEFAULT_MINUTE_OF_DAY` | `.../DailyNudgeTest.kt` |
| Weekly and monthly carry their own time and days | `js/ui/goals.js`, `habit/HabitReminder.kt` | `test/personal.test.mjs`, `.../DailyNudgeTest.kt` |
| A monthly reminder lands at month end | `habit/HabitReminder.kt` — `nextMonthEndAt` | `.../DailyNudgeTest.kt` |
| Travel silences reminders by MOVING them, never cancelling | `habit/HabitReminder.kt` — `notBefore` | `.../DailyNudgeTest.kt` |
| Minor streaks batch into one notice; only major badges get a solo | `js/notices.js` | `test/notices.test.mjs` |
| A notice is posted exactly once | `habit/HabitNotices.kt` | `.../HabitNoticesTest.kt` |
| A level notice has its own channel, and its tap opens the app at the celebration | `habit/HabitNotices.kt` — `channelFor`, `tapFor`; `habit/HabitReminder.kt` — `openPendingIntent` | `.../HabitNoticesTest.kt` |
| The engine is read once a morning, after eight, with no window — three tries, then tomorrow | `habit/MorningPass.kt` — `due`, `HeadlessSummary` | `.../MorningPassTest.kt` |
| A notification's ask survives a cold start: parked until the page can hear it | `habit/HabitBridge.kt` — `ShellOpen`, `announceReady` | — (verified by hand) |

## Sheets

| Rule | Owned by | Enforced by |
|---|---|---|
| A scrolling sheet's "more below" fade shows only while real content is below the fold (more than its own bottom padding), so it is never over the last control, at rest or at the end of the scroll | `js/ui/sheetfade.js` — `moreBelow`; `js/ui/sheet.js` — `markScrollable`; `css/app.css` — `.sheet.has-more::after` | `test/sheetfade.test.mjs`, `e2e/sheetfade.spec.mjs` |
| A celebration's medal and gaps give way to the page's height, so its button is on screen on a small phone | `css/app.css` — `.v2-cele-*` (`--shell-vh`) | `e2e/sheetfade.spec.mjs` |
| Nothing on a habit's page is wider than the page: the grain toggle and the date range wrap | `css/app.css` — `.hd-controls` | `e2e/fit.spec.mjs` |
| "How scoring works" is short and plain: a word budget on the page, each section and each sentence, no builders' words ("currency", "pot", "judged", "pace"), rules without their reasons, and every number taken from the engine (weights, bonus cap, taper limit, season month) | `js/scoringv2.js` — `scoringWords`, `todayLine`; `js/ui/scoringsheet.js` | `test/scoringv2.test.mjs`, `e2e/scoring.spec.mjs` |
| On the new screens the page draws the day the way the dial does: a bar slice and a dot in each habit's own colour, in the dial's order, never the four category colours; the whole answer (claim, split, every category) is on the first screen | `js/scoringv2.js` — `barParts`, `legendRows`; `js/ui/scoringsheet.js`; `css/app.css` — `.v2-scoring-*` | `test/scoringv2.test.mjs`, `e2e/scoring.spec.mjs` |

## The seam between the two halves

Both directions have a drift guard, and both exist because a field once crossed in one direction
only. These are the tests to add to when either side gains a field.

| Rule | Owned by | Enforced by |
|---|---|---|
| Every capability the shell announces is read by the page | `js/bridge.js` — `installBridge` | `test/bridge.test.mjs` |
| Every field the shell parses is one the page sends | `js/bridge.js` — `setSyncConfig` | `test/personal.test.mjs` |
| The summary the shell draws from carries everything it reads | `js/summary.js` | `test/summary.test.mjs` |
| The training record crosses already worded — "12 reps", "Tue, Sep 8" — never as a value and a unit | `js/summary.js` — `trainingSummary` | `test/summary.test.mjs`, `.../HabitSummaryTrainingTest.kt` |
| The week crosses as XP with the bonus beside it; an older summary falls back to the average | `js/summary.js` — `board` | `test/summary.test.mjs`, `.../HabitSummaryBonusTest.kt` |
| The level crosses as the sentence and the two bar numbers; the shell never learns the curve | `js/summary.js` — `lifetimeSummary` | `test/summary.test.mjs`, `.../HabitSummaryLifetimeTest.kt` |
| What the sync read is repeated back in lines a person can read | `habit/HabitSyncWorker.kt` — `syncReport`, `readValue` | `.../SyncReportTest.kt` |
| A row from the shell survives the web engine unchanged | `js/ingest.js` | `test/wire.test.mjs` |
| A setup code means the same thing in both languages | `js/setup-code.js` | `test/setup-code.test.mjs`, `.../SetupCodeTest.kt` |

---

## Decisions this file deliberately does not explain

Rationale belongs next to the code it justifies, in the header comment of the module that owns the
rule. If you want to know *why* rather than *where*, those comments are the source — they are long
on purpose and they sit where a person changing the rule will read them.

The four worth knowing before changing anything:

- **Why 40 / 30 / 15 / 15** — `js/score.js`
- **Why travel cannot be backdated when a log can** — `js/habits.js`, the `T.EXEMPT` case
- **Why an automatic source going quiet is NO_DATA and a manual one is a MISS** — `js/habits.js`
- **Why the shell may never decide anything** — `habit/PauseSource.kt`

## Adding a rule

1. Put it in a module that owns it, with the reasoning in the header.
2. Give it a test that drives the real thing, not a copy of the rule.
3. Add one line here.

If you find yourself writing a rule that already exists somewhere else, extract it instead — that
is what `js/edits.js`, `data/QuietGap.kt` and `service/Arrival.kt` all are. Two copies is how every
bug in the list at the top of this file happened.
