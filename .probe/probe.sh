export PATH=/usr/local/bin:/usr/bin:/bin:$PATH
/opt/rea/node srv.mjs & sleep 3
now() { date +%s%3N; }
cap() { sed "s#EXE#$2#" in.json > in-$1.json; s=$(now)
  timeout -k 5 ${3:-150} rea capture-browser-scenario in-$1.json --format json > out-$1.json 2> err-$1.txt; c=$?
  echo "== REA $1: exit $c in $(($(now)-s))ms"; tail -c 300 err-$1.txt; [ $c = 0 ] || head -c 900 out-$1.json; echo
  echo "left: $(ps -eo args | grep -c '[c]hromium/chromium')"; ps -eo pid,ppid,pgid,etimes,args | grep '[c]hromium/chromium' | cut -c1-1200 | head -1; pkill -9 chromium; sleep 1; }
direct() { l=$1; shift; d=$(mktemp -d); s=$(now); "$@" --user-data-dir=$d --remote-debugging-port=0 about:blank > dl-$l.txt 2>&1 &
 s=$(now); for i in $(seq 1 60); do ls $TMPDIR/*/DevToolsActivePort >/dev/null 2>&1 && break; sleep 1; done
 echo "== DIRECT $l: $(ls $TMPDIR/*/DevToolsActivePort 2>/dev/null | wc -l) $(($(now)-s))ms"; tail -4 dl-$l.txt; pkill -9 chromium; sleep 1; rm -rf $TMPDIR/*; }
free -m | head -2
cap wrapper /usr/bin/chromium
direct plain chromium --headless=new --no-sandbox
DBUS_SESSION_BUS_ADDRESS=disabled: direct nodbus chromium --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage
printf '#!/bin/sh\nexport DBUS_SESSION_BUS_ADDRESS=disabled:\nexec /usr/lib/chromium/chromium "$@" --disable-gpu --disable-dev-shm-usage\n' > w.sh; chmod +x w.sh
cap wrapped $PWD/w.sh
