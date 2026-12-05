# Ask: follow-up context — plan

Status: steps 1, 2 and 4 built; step 3 tried twice and not shipped (see each
step). Last updated 2026-12-04.

## The problem, from the real conversations

`ask_messages` holds 18 conversations with more than one question: 58
follow-up questions in all. They fail in four ways. The failures are not the
model forgetting the thread: the planner already receives the earlier turns
(`conversationTurnsFromMessages`) and the previous plan
(`previousPlanFromMessages`), and two server checks send it back when a
follow-up drops the previous measures (`followUpShrank`) or player
(`droppedPlayerFilter`). The gaps are in what happens around that.

1. **The same answer comes back (8 turns).** A new question gets the
   previous answer word for word: "How is Rudy playing versus Emon" after a
   question about Rudy; "Show me all the stats"; "Can I see all of Rudy's aces
   in video"; "What are his best patterns of play for short rallies?". The
   follow-up rules (`ASK_FOLLOW_UP_KEEPS_COLUMNS`, the previous-scope
   fallback) are built to _keep_ the previous plan, and nothing notices when
   keeping it means answering nothing new.
2. **Corrections are read as new questions (8 turns).** "No I meant for only
   rallies that went up to 4 shots", "I meant patterns of play like placement
   and direction", "bad answer", "Make sure to show the placement". The
   planner plans the correction on its own words, so "I meant patterns of
   play" lands on a generic comparison. One conversation corrects three times
   in a row.
3. **A new view of the same answer loses the answer.** "Can I see it by first
   and second", "Can I see a table of all the plays compared?", "can I see
   both side by side?", "How about on average for each full set?". These ask
   to reshape the previous result, and are planned as fresh questions — most
   end on the team-vs-opponents comparison.
4. **Plays answers cannot be refined.** Winning and losing plays and serve
   plus one come from the server's own query (`plays.ts`), which takes a
   subject and nothing else. "…for short rallies", "…specifically what stroke
   and the placement in a table", "…winning and losing" cannot be expressed,
   so the answer repeats or drops to "The highest total points came from the
   overall group."

## The plan

Four steps, each its own PR, in this order. Step 1 is the eval every later
step is measured on.

### 1. A follow-up eval from these conversations

- Turn the 58 follow-ups into fixtures: the earlier turns, the saved
  previous plan, the question, and what a right answer must keep or change
  (scope, measures, shape), written by hand.
- A script replays each through the real planner against the eyes-on
  account's data (read-only, `ask_reader`), and grades the plan against the
  fixture: no model judge needed, since every check is on the plan.
- Baseline it on today's code. Each later step reports the before and after.
- Cost: one plan call per fixture, about 60 calls per run on Gemini Flash —
  cents.

**Built (2026-11-25).** It reuses `scripts/ask-eval.ts` rather than a new
script: `scripts/ask-eval-follow-ups.json` (personal, 24 questions, 17
follow-ups) and `scripts/ask-eval-follow-ups-team.json` (team, 52 questions,
41 follow-ups), each follow-up noting how it went live. Two harness changes:
`after` now sends the whole thread, as the route does, not only the exchange
before; and a `differs` check fails a follow-up whose headline is the
previous answer's. The fixtures run against the verifier's data with the
names swapped, so they grade the plan's behaviour, not the live figures.

Team run:

```
npx tsx scripts/ask-eval.ts --out team.md --program <ZZ Test Program id> \
  --questions scripts/ask-eval-follow-ups-team.json \
  --sub "Sokolov=Avery Zzseed" --sub "Reyes=Casey Zzseed" \
  --sub "Okafor=Jordan Hale" --sub "Lindqvist=Sam Ortiz"
```

The test program has analysed matches for Avery Zzseed only, so a turn
about Reyes is checked for not repeating, not for answering.

**Baseline, one run each on today's planner (Gemini): 46 of 58 follow-ups
pass.** Personal 22 of 24 questions, team 42 of 52; every failure is a
follow-up. The twelve:

| Failure                           | Turns                                                                                                                                                                                                                | Step that targets it                                |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| The previous answer again         | 5 — "bad answer", "How did Avery beat him", "Can I see this player's losing patterns?", a playlist request, "what did I do to win this match?"                                                                       | 2                                                   |
| A reshape or correction lost      | 4 — "throughout the match" (a match total), "on average for each full set" (per match), "return points comparison" after a ranking (no_data), "No I want to see his serve plus 1's all patterns…" (asked to clarify) | 3                                                   |
| Serve plus one refinements        | 2 — both no_data, partly because the test matches lack shot positions                                                                                                                                                | 4                                                   |
| "Your best play" in a team answer | 1                                                                                                                                                                                                                    | not in this plan; a wording bug in the plays answer |

The planner is not deterministic (see `--retries` in the script), so a
step's gain counts when it holds over two runs.

### 2. Never answer a follow-up with the previous answer

- When a follow-up's plan is the previous plan (same `scope_sql` and `sql`,
  or the same plays or compare request) and the question is not a repeat of
  the previous question, send the planner back once with that said — the
  same pattern as `followUpShrank`.
- If it plans the same again, answer with a short line saying the data
  answers only what was already shown, and the suggestion chips, instead of
  the identical answer.
- Server-only: `ask.ts`. No prompt change beyond the feedback sentence.

### 3. Rewrite corrections and reshapes into one standalone question

- The planner's reply gains a `standalone_question`: the follow-up rewritten
  to stand on its own ("I meant patterns of play like placement and
  direction" after "What am I doing right" → "Which serve and shot
  placements and directions won me the most points?").
- A correction ("no", "I meant", "not that", "bad answer", "make sure…")
  rewrites the _previous_ question with the correction applied, rather than
  planning the correction's words.
- The rewrite is what the examples search reads and what the run logs, so
  the audit sees what was answered.
- Prompt and schema change in `prompts.ts` / `ask.ts`; measured on the eval
  before it ships. Gemini and the Claude path both.

**Tried and not shipped (2026-11-25).** The rewrite went in as a
`question` field inside the planner's `state` (saved, and shown to the next
turn), with a prompt rule for corrections and reshapes. Three variants, two
follow-up eval runs each, against step 2's 46 and 43 of 58:

| Variant                                                        | Follow-ups passing |
| -------------------------------------------------------------- | ------------------ |
| `state` first in the schema, keyword routing reads the rewrite | 41, 38             |
| `state` first, routing reads the question as asked             | 41, 41             |
| `state` last as before, routing as asked (field and rule only) | 40, 39             |

Every variant lost four or five. Routing by the rewrite sent corrections
like "I meant patterns of play like placement and direction" to the fixed
winning-plays answer, which cannot split by placement, so they came back as
the same answer; without the routing, the field and the rule alone still
cost as much on Gemini Flash Lite. It did fix the one turn it was aimed at
("No I meant for only rallies that went up to 4 shots" reached the
rally-length plays query). The code was not kept.

Worth trying again on the Claude planner, where the extra instruction may
not crowd out the rest, and after step 4 gives the plays answers the splits
a rewritten correction would route to. The season list's one failure ("What
are my strengths this season?" drawn as a tree, not a table) fails on step
2's code too, in both runs: it is not from this step.

**Retried for Claude (2026-12-04).** The rewrite is back
as its own top-level field, `standalone_question`, first in the plan
schema so it is written before the plan, with `ASK_STANDALONE_QUESTION_RULE`
in the fixed prefix. It is on only when the plan stage runs on Claude
(`askRewritesStandaloneQuestion()`); on Gemini the prompt and schema are
unchanged. `ASK_STANDALONE_QUESTION=1|0` forces it either way for the eval.
Agent mode never rewrites (its finish tool has no field for it).

Routing reads the question as asked (variant B above), with one exception:
a correction (`correctsPreviousAnswer()`) whose rewrite asks for winning or
losing plays narrowed to a rally length or a side, the filters step 4
added, is routed by the rewrite (`routingQuestion()`). That is the "No I
meant for only rallies that went up to 4 shots" turn; a placement
correction stays the planner's. The rewrite is saved on the answer
(`AskSavedAnswer.standaloneQuestion`) for the audit; ask_runs is unchanged.
The examples search still reads the question as asked: it runs before the
plan, and reading the rewrite would cost a second plan call.

To measure, on a Claude plan model, both lists with the switch off and on,
two runs each:

```
LLM_PROVIDER=anthropic ASK_PLAN_MODEL=claude-opus-5-5 ASK_STANDALONE_QUESTION=0 \
  npx tsx scripts/ask-eval.ts --out team-off.md --program <ZZ Test Program id> \
  --questions scripts/ask-eval-follow-ups-team.json --sub … (as above)
# then ASK_STANDALONE_QUESTION=1 --out team-on.md, and the personal list
```

Claude Opus 5.5 as the plan model:

|                  | Off    | On     |
| ---------------- | ------ | ------ |
| Team (of 52)     | 42, 43 | 44, 44 |
| Personal (of 24) | 22     | 22     |

On fixes "bad answer" and "Show me all the stats" in both runs (both
repeated the previous answer with it off, in both runs) and loses nothing;
the personal list fails the same two turns either way. Unlike Gemini,
Claude already gets the personal list's "I meant…" corrections right with
the rule off. "No I meant for only rallies that went up to 4 shots" reaches
the plays query narrowed to rallies of 1 to 4 shots with it on, and failed
only `differs`: the previous turn's "short rallies" is the same band
(`ASK_SHORT_RALLY`), so the right answer is the same one. Its fixture no
longer checks `differs`; it still checks `rally_length`. With that, on is
45 of 52 in both runs.

**Measured again on the merged code (2026-12-05), Sonnet 5.5 as the plan
model.** The first Claude runs of this step, with it off, were read two
ways: this section's Opus runs found it fixed two repeats, and step 4's
Sonnet runs found the planner needed no rewrite. Both used the eval before
it carried each answer's rows key forward, so the repeat check of step 2
never ran in either. With the key carried, and step 4's plays and video
answers in, two runs each:

|                  | Off    | On     |
| ---------------- | ------ | ------ |
| Team (of 52)     | 43, 43 | 43, 44 |
| Personal (of 24) | 24, 23 | 23, 23 |

On fixes "Show me all the stats" in both runs: off, the planner names every
measure group and the comparison comes back as the same answer. "bad
answer" passes either way now that the repeat check runs. On lost "And
against first serves?" in one run of two (`cannot_answer`), which off
passed twice; the personal list fails the same one turn either way. The
median answer took no longer (4.9 s on, 5.4 s off, team list). So the
rewrite is worth one turn on Claude and costs none that held over two
runs: it stays, on for a Claude planner only. The corrections that still
fail do so after planning — the test program's matches have no
serve-plus-one shots, or the serve-plus-one answer asks which player — and
a rewrite changes none of them.

The eval's gap itself is fixed in `scripts/ask-eval.ts`: it carries the
saved answer's `rowsKey` and `state` to the next turn, as the route does.

### 4. Let plays answers take filters

- `plays.ts`'s query takes the follow-up's filters: rally length, first or
  second serve, court side, opponent, and winning and losing together.
- "In a table" returns the rows behind the headline as the answer's table.
- Data change: the plays SQL runs through `ask_run_query` as today, so no
  new grants, but `rls-boundary-reviewer` and the Postgres skill run on it.

**Built (2026-11-26), in part.** Both plays queries now take a rally length
and one side (`p.rally_length`, `p.court` on `ask.point_plays`; the losing
plays narrow their per-shot miss rates to the same points), read back from
their sql (`rallyLengthOfPlaysSql`, `courtOfPlaysSql`) so the server still
knows them as its own, and say the filter in the headline ("…on the ad
side"). A question naming one side or a rally length now reaches the plays
answer instead of the planner; a split by side ("deuce and ad") stays the
planner's. A tree narrowed to a side draws no Video links — the Video filter
has no side — and one narrowed to a rally length links only where a rally
band holds exactly those rallies. A team's plays over several players speak
of "the team", never "you".

Not built: first or second serve (whose serve, the point's or the shot's,
is its own question), winning and losing in one answer (two trees in one
answer), and "in a table".

Two runs each against step 2:

|                     | Step 2 | Step 4 |
| ------------------- | ------ | ------ |
| Team (of 52)        | 42, 40 | 45, 45 |
| Personal (of 24)    | 22, 21 | 14, 17 |
| Season list (of 21) | 20, 20 | 20, 20 |

The team gain is the voice: the four "Your best play" failures are gone in
both runs. The personal drop is not this step's: no question in the three
lists routes differently under it (checked against the routing predicates
before and after), and the failing personal turns are planner-written
queries that came out differently this time — the personal list has swung
by as much before (see step 3's variant C). The eval's own turns do not
name a side or a rally length for the losing plays, so the filters
themselves are pinned by unit tests, not by it.

**The rest, built (2026-12-04).**

- **A serve.** "Best plays on second serves", "losing plays behind my first
  serve": the points that serve started (`p.serve_type`), whoever served.
  That settles "whose serve": the point's. Naming both ("by first and
  second serve") is a split and stays the planner's. A serve-narrowed tree
  draws no Video links, as a side-narrowed one draws none.
- **Winning and losing in one answer.** An answer holds one block
  (`MAX_ASK_VISUALS`), so it is not two trees: it is the table block, a row
  per stroke and direction — points won with it, points lost on it (the
  subject's own miss that ended the point), and the difference
  (`bothPlaysSql`, `buildBothPlaysAnswer`). Asked for by "winning and
  losing plays", "best and worst shots", "strengths and weaknesses".
- **"In a table."** The same rows as the table block instead of the tree.
- **Follow-ups.** A follow-up to a plays answer that only narrows or redraws
  it ("for short rallies", "and on second serves?", "in a table") is the
  same plays with every filter it does not name, over the previous scope
  (`playsRequestOfSql`, `continuesPlays`). A follow-up that names a figure
  of its own ("first serve percentage in short rallies") or the filter the
  answer already has ("No I meant rallies up to 4 shots") is the planner's.

On the Claude planner, two runs each, before and after:

|                     | Before | After  |
| ------------------- | ------ | ------ |
| Team (of 52)        | 42, 41 | 43, 44 |
| Personal (of 24)    | 22, 22 | 22, 23 |
| Season list (of 21) | 20     | 21     |

The lists hardly ask for what was built, so the new answers were checked on
their own against the verifier's season: the both-ends table, second-serve
plays, "and in short rallies?" keeping the serve, and "in a table". The
season list's one failure was a stale pin: "What are my strengths" has been
the winning-plays tree since 6511a5f44, and is now pinned as one.

Still failing on Claude, in both runs, and why:

| Turns                                                                     | Why                                                                           |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 3 — serve plus one refinements                                            | The test matches have no serve-plus-one shots; one is asked "which player"    |
| 3 — "How did Avery beat him", "losing patterns?", "Show me all the stats" | The server's own answer over the same matches: the same data is the answer    |
| 1 — "the best plays and a playlist for each"                              | A video request (below)                                                       |
| 1 — "can I see return points in? comparison?"                             | The comparison narrowed to the return finds no statistics in the test program |

The both-ends query runs in the time the other two plays queries do (3 to 7
seconds for the whole answer in team scope). With five eval runs against
the database at once it hit the 8-second statement limit, as the winning
plays nearly do; a server-chosen query that times out is retried unchanged
three times before the refusal, which is worth its own fix.

## Video requests — built (2026-12-04)

"Give me videos of his aces", "a playlist of my double faults": Ask refused
these. Video plays one match at a time, so the answer is not a playlist but
the table block with a row per match in scope that has video
(`source = 'video'`) — the count asked for, each row opening that match's
Video tab on the tab's own filter for those points, through the source's
`watch` link as a pattern answer's are (`video-request.ts`). No new part of
the answer; `/design/ask/plays` draws it with the shipped component.

- **What can be asked for** is what the Video tab filters to: aces, double
  faults, service winners, winners (and forehand, backhand, volley),
  errors, break points, set points, net points, first and second serves.
  A request naming none of them ("a playlist for each") stays where it was.
- **Whose** is the plays' rule; "my opponent's winners" is the opponent's
  (it read as mine, for the plays too).
- **The count is the match's statistic and the film is the tab's filter**:
  two readings of the same points. They were not compared match by match,
  so a row can say 6 and its film hold 5 or 7 where the two draw a line
  differently.
- A match the page seats differently than Ask gets no link, as for a
  pattern (`linkableMatches`).

Checked on the verifier's data: one match with video, so the row-per-match
shape was seen with one row. The test program has no match with video.

## Decisions for you

- **Does a correction cost a question?** Step 3 makes "No I meant…" a
  re-ask of the previous question. Charging for it charges the player for
  Ask's misreading. Suggestion: free when it corrects the turn right before
  it, as the cache already makes repeats free.
- **What shows when step 2 gives up?** Suggestion: one line — "That's
  everything these matches show on it" — and the suggestion chips, never the
  same answer again.

## Not in this plan

- Video and clip requests ("give me a playlist", "aces in video") — the
  audit's item 6, its own feature.
- "This match is updating" and the switch-workspace link — the leftovers of
  the quick-fixes batch.
- Switching the planner to Claude. Steps 2–4 help on either model; the eval
  in step 1 is how the switch would be judged.
