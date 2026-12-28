import { expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { staticHandler } from './serve.mjs';

it('本机静态服务拒绝异常请求、相似目录和跨目录链接，后续请求正常', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'static-'));
  const root = path.join(temp,'dist');
  const sibling = path.join(temp,'dist-other');
  fs.mkdirSync(root);
  fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(root,'index.html'),'site');
  fs.writeFileSync(path.join(sibling,'index.html'),'other');
  fs.symlinkSync(sibling,path.join(root,'outside'),'junction');
  const server = http.createServer(staticHandler(root));
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const get = url => new Promise((resolve,reject)=>{
      http.get({host:'127.0.0.1',port:server.address().port,path:url},response=>{
        let body='';
        response.on('data',b=>body+=b);
        response.on('end',()=>resolve([response.statusCode,body]));
      }).on('error',reject);
    });
    for (const url of ['/%','/%E0%A4','/%00','/%5Cbad']) expect((await get(url))[0]).toBe(400);
    for (const url of ['/../dist-other/index.html','/%2e%2e%2fdist-other/index.html','/outside/index.html']) {
      expect((await get(url))[0]).toBe(403);
    }
    expect((await get('/missing.png'))[0]).toBe(404);
    expect(await get('/review?track=1')).toEqual([200,'site']);
    expect(await get('/healthz')).toEqual([200,'ok']);
  } finally {
    server.close();
    await once(server,'close');
    fs.unlinkSync(path.join(root,'outside'));
    for (const folder of [root,sibling]) {
      fs.unlinkSync(path.join(folder,'index.html'));
      fs.rmdirSync(folder);
    }
    fs.rmdirSync(temp);
  }
});
