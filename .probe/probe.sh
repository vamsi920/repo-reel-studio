export PATH=/usr/local/bin:/usr/bin:/bin:$PATH
[ -n "$TMPDIR" ] || export TMPDIR=$LONG
echo "TMPDIR=$TMPDIR"
mkdir -p parity/browser
cat > app.mjs <<'X'
import http from 'node:http';
http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<title>x</title><h1>hello '+q.url+'</h1><form action="/b"><input name=a><input type=submit></form>')}).listen(process.env.PORT,'127.0.0.1');
X
echo '{"rea":{},"legacy":{"start":"/opt/rea/node app.mjs","url":"http://127.0.0.1:5911"},"target":{"start":"/opt/rea/node app.mjs","url":"http://127.0.0.1:5912"}}' > parity/apps.json
echo '{"name":"form","start_url":{"url":"{{BASE}}/"},"actions":[{"step_id":"f","action":"fill","locator":{"kind":"css","selector":"input[name=a]"},"value":{"source":"literal","value":"z"}},{"step_id":"s","action":"click","locator":{"kind":"css","selector":"input[type=submit]"}},{"step_id":"h","action":"goto","destination":{"url":"{{BASE}}/b"},"wait_until":"load"}]}' > parity/browser/a.json
s=$(date +%s); /opt/rea/node replay.mjs --rea --characterize; echo "== HARNESS exit $? in $(($(date +%s)-s))s"
grep -A12 '"blocked"\|"results"' .neome/rea-characterize-report.json | head -30
echo "left: $(ps -eo args | grep -c '[c]hromium/chromium')"; ls $TMPDIR /tmp
sed "s#EXE#/usr/bin/chromium#" in.json > i.json; /opt/rea/node srv.mjs & sleep 2
s=$(date +%s); timeout -k 5 100 rea capture-browser-scenario i.json --format json | head -c 120; echo "== REA direct (own TMPDIR) ${PIPESTATUS[0]} in $(($(date +%s)-s))s"
