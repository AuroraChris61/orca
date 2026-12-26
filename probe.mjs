import * as L from './lib.mjs'; import http from 'node:http'
L.seed(L.DATA); globalThis.L=L; await L.launch('probe')
http.createServer(async(q,s)=>{let b='';for await(const c of q)b+=c;try{const r=await (new (Object.getPrototypeOf(async()=>{}).constructor)('L',b))(L);s.end(typeof r==='string'?r:JSON.stringify(r,null,1)??'undefined')}catch(e){s.end('ERR '+e.stack)}}).listen(9555,'127.0.0.1')
