import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {nfcFixture} from './nfc-fixture.mjs';
import {pushFixture} from './push-fixture.mjs';

async function runProbe(t, f, uid) {
  let posts = 0;
  const server = http.createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.ok(['/api/nfc/poll', '/api/nfc/tag'].includes(req.url));
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      if (req.url === '/api/nfc/tag') posts++;
      const result = await f.callTenant('', Number(req.headers['x-kiosk-store']), req.url, body);
      res.writeHead(result.status, {'Content-Type': 'application/json'});
      res.end(JSON.stringify(result.data));
    } catch {
      res.writeHead(500); res.end('{}');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const config = {api_origin: `http://127.0.0.1:${server.address().port}`, store_id: 1,
                  terminal_id: f.terminals.get(1), token: f.tokens.get(1)};
  const child = spawn(process.env.KIOSK_TEST_PYTHON || 'python',
    ['-X', 'utf8', 'tests/rc522_terminal_probe.py'], {windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let out = '', err = '';
  child.stdout.on('data', b => out += b.toString());
  child.stderr.on('data', b => err += b.toString());
  const completed = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error(`Python probe failed (${code}): ${err}`)));
  });
  child.stdin.end(JSON.stringify({config, uid}));
  await completed;
  const result = JSON.parse(out);
  assert.equal(result.events, 1);
  assert.equal(posts, 1);
  assert.equal(result.closed, true);
  assert.equal(result.pending, false);
  assert.equal(result.framesLeft, 0);
  return result;
}

test('RC522 SPI replay reaches Python HTTP client, one order and store-specific push', {timeout: 20000}, async t => {
  const f = await nfcFixture(t), push = pushFixture(f);
  await push.register(f.a, 1); await push.register(f.b, 2);
  f.sqlite.exec('INSERT INTO inventory(menu_id,enabled,quantity) VALUES(1,1,10)');
  await f.enroll('04112233445566');
  const order = await f.start();
  const result = await runProbe(t, f, '04112233445566');
  assert.equal(result.messages.filter(s => s.startsWith('APPROVED')).length, 1);
  assert.equal(f.sqlite.prepare('SELECT number FROM orders WHERE id=?').get(order.id).number, 1);
  assert.equal(f.sqlite.prepare('SELECT quantity FROM inventory WHERE menu_id=1').get().quantity, 9);
  assert.equal(push.sent.length, 1);
  assert.equal(push.sent[0].message.store_id, 1);
  assert.equal(push.sent[0].message.number, 1);
  assert.equal(f.pg.calls.length, 0);
});

test('RC522 decline replay keeps order unnumbered, stock and notifications unchanged', {timeout: 20000}, async t => {
  const f = await nfcFixture(t), push = pushFixture(f);
  await push.register(f.a, 1);
  await f.enroll('09090909', 'DECLINED');
  f.sqlite.exec('INSERT INTO inventory(menu_id,enabled,quantity) VALUES(1,1,10)');
  const order = await f.start();
  const result = await runProbe(t, f, '09090909');
  assert.equal(result.messages.filter(s => s.startsWith('APPROVED')).length, 0);
  assert.equal(result.messages.filter(s => s.startsWith('DECLINED')).length, 1);
  assert.equal(f.sqlite.prepare('SELECT number FROM orders WHERE id=?').get(order.id).number, null);
  assert.equal(f.sqlite.prepare('SELECT quantity FROM inventory WHERE menu_id=1').get().quantity, 10);
  assert.equal(push.sent.length, 0);
  assert.equal(f.pg.calls.length, 0);
});
