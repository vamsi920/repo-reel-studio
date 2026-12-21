import http from 'node:http';
http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<title>x</title><h1>hello</h1><a href="/b">b</a><form><input name=a></form>')}).listen(5987,'127.0.0.1');
