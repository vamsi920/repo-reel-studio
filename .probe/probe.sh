/opt/rea/node srv.mjs & sleep 1
cap() { # label exe
  sed "s#EXE#$2#" in.json > in-$1.json
  s=$(date +%s.%N)
  timeout -k 5 90 rea capture-browser-scenario in-$1.json --format json > out-$1.json 2> err-$1.txt; c=$?
  echo "== REA $1: exit $c in $(echo "$(date +%s.%N)-$s"|bc 2>/dev/null || date +%s)s"; tail -c 400 err-$1.txt; head -c 500 out-$1.json; echo; ps -eo pid,ppid,pgid,etimes,args | grep -c '[c]hromium'
  ps -eo pid,ppid,pgid,etimes,args | grep '[c]hromium' | cut -c1-900 | head -3
  pkill -9 chromium; sleep 1
}
chromium --version
cap wrapper /usr/bin/chromium
cap binary /usr/lib/chromium/chromium
direct() { l=$1; shift; d=$(mktemp -d); s=$(date +%s%N); "$@" --user-data-dir=$d --remote-debugging-port=0 about:blank > dl-$l.txt 2>&1 & 
 for i in $(seq 1 450); do [ -f $d/DevToolsActivePort ] && break; sleep 0.1; done
 echo "== DIRECT $l: $([ -f $d/DevToolsActivePort ] && echo up || echo NEVER) $((($(date +%s%N)-s)/1000000))ms"; tail -5 dl-$l.txt; pkill -9 chromium; sleep 1; }
direct plain chromium --headless=new --no-sandbox
direct binary /usr/lib/chromium/chromium --headless=new --no-sandbox
direct flags chromium --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage
DBUS_SESSION_BUS_ADDRESS=disabled: direct nodbus chromium --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage
cap wrapper2 /usr/bin/chromium
