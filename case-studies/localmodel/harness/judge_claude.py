"""Blind checklist judge for this study's explain answers, with Claude as the
judge (Neo moved off Gemini). Same prompt, checklists and scoring as
case-studies/chat/bench/judge.py; only the judge model differs. To check the
judge, it also re-grades the published Gemini 4 Argon answers (variant
argon-v5) so its scores can be compared with the published Gemini-judged ones.

    python judge_claude.py glimmer-xhigh [argon-v5 ...]
Writes data/judge-claude.jsonl.
"""

import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BENCH = HERE.parents[1] / "chat/bench"
sys.path.insert(0, str(BENCH))
import judge  # noqa: E402
import litellm  # noqa: E402

OUT = HERE.parent / "data/judge-claude.jsonl"
MODEL = os.environ.get("JUDGE_MODEL", "anthropic/claude-sonnet-5-5")


def anthropic_key() -> str:
    for line in (judge.REPO_ROOT / ".env").read_text().splitlines():
        if line.startswith("ANTHROPIC_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise SystemExit("ANTHROPIC_API_KEY missing")


def main() -> None:
    wanted = set(sys.argv[1:])
    done = set()
    if OUT.exists():
        for line in OUT.read_text().splitlines():
            g = json.loads(line)
            done.add((g["task"], g["variant"], g["rep"]))
    key = anthropic_key()
    for task_id, agent, variant, rep, answer, task in judge.answers():
        if variant not in wanted or (task_id, variant, rep) in done:
            continue
        check = judge.CHECK[task_id]
        prompt = judge.PROMPT.format(
            question=task["prompt"],
            facts="\n".join(f"{i + 1}. {f}" for i, f in enumerate(check["facts"])),
            wrong="\n".join(f"- {w}" for w in check["wrong_claims"]),
            answer=answer or "(empty answer)",
        )
        response = litellm.completion(
            model=MODEL, api_key=key, max_tokens=4000,
            messages=[{"role": "user", "content": prompt}],
        )
        text = response.choices[0].message.content
        data = json.loads(text[text.index("{"): text.rindex("}") + 1])
        facts = sum(float(x) for x in data["facts"])
        wrong = len(data["wrong_claims"])
        total = len(check["facts"])
        record = {
            "task": task_id, "agent": agent, "variant": variant, "rep": rep, "judge": MODEL,
            "facts": facts, "wrong": wrong, "total": total,
            "score": max(0.0, facts - wrong) / total,
            "per_fact": data["facts"], "wrong_claims": data["wrong_claims"],
        }
        with OUT.open("a") as fh:
            fh.write(json.dumps(record) + "\n")
        print(task_id, variant, rep, f"{record['score']:.2f}", data["wrong_claims"][:2], flush=True)


if __name__ == "__main__":
    main()
