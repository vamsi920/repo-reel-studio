# Muse Glimmer 1.5 (30B, INT4 GGUF) inside Neo: run log, 2026-12-19

Serving: llama.cpp master 5ceda6d, Meta's flags plus the DFlash-2 drafter, 4 slots x 64k context,
on one RunPod A40 48 GB (Secure Cloud, $0.59/h). Reasoning "xhigh" unless noted. Neo app on the Mac
(agent-server 1.42.1); the model never ran on the Mac.

## Benchmarks (same tasks as case-studies/chat)
- Issue bench (hidden tests + regression tests): 14/14 resolved over 7 tasks x 2 reps (xhigh).
  At "medium" reasoning: 4/4 resolved before the run was stopped (FX1 56 s, FX2 113 s, FF1 137 s, HX1 107 s).
- Explain tasks (F1/H1/K1 x2), blind checklist judge (Claude Sonnet 5.5): 99% mean.
  The same judge scores the published Gemini 4 Argon answers 94% (the Gemini judge gave them 98%).
- Test-writing tasks (F2/H2/K2 x2), mutation grading: 6/6 runs pass on real code and kill 3/3 mutants.
  Grader fix: grade_tests.py did not rewrite the flask .venv's editable-install paths, so every
  mutant ran unmutated code (0/3 for everyone). Fixed the same way as run_issues.clone.
- Speed (single stream, through the RunPod proxy): prefill ~800 tok/s on a 10k prompt, decode
  ~60-110 tok/s with DFlash; median decode under 4-6 concurrent agents ~46 tok/s, median TTFT 5.5 s.

## Neo modules, end to end in the app
- Neo Test (glimmer-shop, 4 planted bugs + 3 a11y issues): 18 tests across 8 kinds, caught and fixed
  3/4 bugs and 2/3 a11y issues, mutation proof 7/7, gate passed. It fixed the app before answering its
  own triage card (the studio could not stop it).
- Red vs Blue arena: Red landed 10 real bugs in 2 rounds (incl. the missed qty-0 bug), Blue fixed all 10.
- Neo Synth (clinic schema): 4 entities, 5 rules, 634 rows, 76/76 checks, verified by loading into
  SQLite. It reported honestly that the engine cannot express the cross-entity pediatrics-under-18 rule.
  Engine gap: clinic names came out as product names.
- Neo Brain: conversation 2 read BRAIN.md, used node --test, kept integer cents, and pushed to
  feature/tax instead of main (the gate). Verified on the bare remote.
- Automations: created from chat correctly (cron 0 9 * * 1-5, browser time zone). The unattended run
  failed before any model call: the runner's venv lacks `authlib`, and the run stayed RUNNING (Neo bug).
- Bots (Sentinel): uses bot_control correctly and refuses to invent numbers, but stalls whenever a
  client-tool receipt arrives while the model is still replying (no auto-continue in Bots, unlike
  Test/Synth/ME). Slow models hit this every turn.
- Context lesson: a conversation without a workspace opened this repo, whose AGENTS.md is ~65k
  tokens, filling the 64k slot and truncating every tool call.
- Not tested: Neo ME (needs >64k context with REA tools), KT and RAG (hosted model routes).
