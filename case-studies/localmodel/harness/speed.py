import json,time,urllib.request,sys
def run(prompt,max_tokens):
    body=json.dumps({"model":"muse-glimmer","messages":[{"role":"user","content":prompt}],"max_tokens":max_tokens,"stream":True,"stream_options":{"include_usage":True}}).encode()
    t0=time.time();first=None;n=0;usage=None
    with urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:18900/smoke/v1/chat/completions",body,{"content-type":"application/json"}),timeout=3600) as r:
        for line in r:
            line=line.decode().strip()
            if not line.startswith("data:") or line.endswith("[DONE]"): continue
            d=json.loads(line[5:])
            if d.get("usage"): usage=d["usage"]
            for c in d.get("choices",[]):
                dl=c.get("delta",{})
                if dl.get("content") or dl.get("reasoning_content") or dl.get("reasoning"):
                    if first is None: first=time.time()
                    n+=1
    t1=time.time()
    print(f"prompt={usage['prompt_tokens']} out={usage['completion_tokens']} ttft={first-t0:.1f}s prefill={usage['prompt_tokens']/(first-t0):.0f}tok/s decode={usage['completion_tokens']/(t1-first):.1f}tok/s",flush=True)
code=open(sys.argv[1]).read()
run("Write a haiku about tea.",200)
run("Summarize this file in 3 bullets:\n"+code[:48000],300)
