"""Run the chat bench and the issue bench against a model served on this Mac
(LM Studio), through the metering gateway, without editing the shared runners.

    python run_local_bench.py chat   --study xhigh --variant glimmer-xhigh --reps 0 [--tasks F1,F2]
    python run_local_bench.py issues --study xhigh --variant glimmer-xhigh --reps 0 [--tasks FX1,HF1]

Both runners (case-studies/chat/bench/run_chat.py, run_issues.py) build the
agent from the settings the app sends; only the LLM block is patched: base_url
points at the gateway with a per-run tag (<study>__<task>-r<rep>) so every
model call in data/gateway/calls.jsonl can be tied to its run. The gateway
applies the study's sampling and reasoning-strength settings (studies.json).

Runs are appended one JSON line each; finished (task, rep) pairs are skipped
on a re-run, so the script can be restarted.
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path

os.environ.setdefault("OPENHANDS_SUPPRESS_BANNER", "1")

ROOT = Path(__file__).resolve().parents[2]
BENCH = ROOT / "chat/bench"
GATEWAY = os.environ.get("GATEWAY_URL", "http://127.0.0.1:18900")
MODEL = os.environ.get("BENCH_MODEL", "openai/muse-glimmer")
CURRENT = {"tag": "unset"}

from openhands.sdk import OpenHandsAgentSettings  # noqa: E402

_original_validate = OpenHandsAgentSettings.model_validate


def _patched_validate(obj, *args, **kwargs):
    if isinstance(obj, dict) and isinstance(obj.get("llm"), dict):
        obj["llm"].update({
            "model": MODEL,
            "base_url": f"{GATEWAY}/{CURRENT['tag']}/v1",
            "api_key": "local",
            "caching_prompt": False,
            "reasoning_effort": None,
            "extended_thinking_budget": None,
            "drop_params": True,
            "timeout": 7200,
            "num_retries": 2,
            # 64k context served; keep litellm from guessing a smaller window.
            "max_input_tokens": 60000,
            "max_output_tokens": 16384,
        })
    return _original_validate(obj, *args, **kwargs)


OpenHandsAgentSettings.model_validate = staticmethod(_patched_validate)


def done_pairs(out: Path):
    if not out.exists():
        return set()
    return {(r["task"], r["rep"]) for r in map(json.loads, filter(str.strip, out.read_text().splitlines()))}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("bench", choices=["chat", "issues"])
    p.add_argument("--study", required=True)
    p.add_argument("--variant", required=True)
    p.add_argument("--reps", default="0")
    p.add_argument("--tasks", default="")
    p.add_argument("--settings", default="")
    p.add_argument("--out", default="")
    args = p.parse_args()
    sys.path.insert(0, str(BENCH))
    os.chdir(BENCH)
    templates = Path(os.environ["CHAT_BENCH_TEMPLATES"])

    if args.bench == "chat":
        import run_chat as mod
        tasks = args.tasks.split(",") if args.tasks else [t["id"] for t in mod.TASKS["tasks"]]
        by_id = {t["id"]: t for t in mod.TASKS["tasks"]}
        settings = Path(args.settings or BENCH / "out/settings-rules-v5.json")
        out = Path(args.out or BENCH / f"out/neodevex-{args.variant}-runs.jsonl")
    else:
        import run_issues as mod
        tasks = args.tasks.split(",") if args.tasks else [t["id"] for t in mod.ISSUES]
        settings = Path(args.settings or BENCH / "out/settings-issues-v8.json")
        out = Path(args.out or BENCH / f"out/issues-{args.variant}-runs.jsonl")

    done = done_pairs(out)
    for rep in [int(x) for x in args.reps.split(",")]:
        for task in tasks:
            if (task, rep) in done:
                continue
            CURRENT["tag"] = f"{args.study}__{task}-r{rep}"
            t0 = time.time()
            if args.bench == "chat":
                record = mod.run_one(by_id[task], MODEL, args.variant, rep, "local", templates, settings)
                record.update(variant=args.variant, study=args.study, gateway_tag=CURRENT["tag"],
                              started_epoch=round(t0, 1), ended_epoch=round(time.time(), 1))
                with out.open("a") as fh:
                    fh.write(json.dumps(record) + "\n")
            else:
                sys.argv = ["run_issues.py", "--tasks", task, "--rep-start", str(rep), "--reps", "1",
                            "--model", MODEL, "--variant", args.variant, "--settings", str(settings),
                            "--out", str(out)]
                mod.main()
            print(f"{task} {args.variant} rep{rep} done in {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
