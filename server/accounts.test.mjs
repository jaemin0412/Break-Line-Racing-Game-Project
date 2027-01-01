// 실제 MySQL로 회원 API를 검사한다. TEST_DB_USER가 없으면 DB가 필요한 검사는 건너뛴다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import mysql from 'mysql2/promise';
import { Accounts, hashPassword, readGuestWallet, readSignup, verifyPassword } from './accounts.mjs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { createMailer } from './mail.mjs';
import { Database, databaseConfig } from './db.mjs';

const { TEST_DB_USER = '', TEST_DB_PASSWORD = '', TEST_DB_HOST = '127.0.0.1', TEST_DB_PORT = '3306' } = process.env;
const PRIVACY = JSON.parse(readFileSync(new URL('../shared/account.json', import.meta.url), 'utf8')).privacyVersion;
const SHOP = JSON.parse(readFileSync(new URL('../shared/shop.json', import.meta.url), 'utf8'));
const VEHICLES = [SHOP.starter, ...SHOP.vehicles.map(vehicle => vehicle.id)];
const NO_MAIL = { mail: false, mailProvider: '', operator: '', contact: '' };
const DB_NAME = `break_line_test_${process.pid}`;

async function startServer(env) {
  const child = spawn(process.execPath, ['authoritative_server.mjs'], {
    cwd: import.meta.dirname,
    env: { ...process.env, SMTP_HOST: '', MAIL_TO_CONSOLE: '', OPERATOR_NAME: '', OPERATOR_CONTACT: '', HOST: '127.0.0.1', PORT: '0', ALLOWED_ORIGINS: '', ...env },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const mails = [];
  const port = await new Promise((resolve, reject) => {
    child.once('exit', code => reject(new Error(`server exit ${code}`)));
    let output = '';
    child.stdout.on('data', chunk => {
      output += chunk;
      const lines = output.split('\n');
      output = lines.pop();
      for (const line of lines) {
        const message = JSON.parse(line);
        if (message.status === 'mail') mails.push(message);
        if (message.port) resolve(message.port);
      }
    });
  });
  const origin = `http://127.0.0.1:${port}`;
  /** 쿠키를 기억하는 브라우저 한 개. */
  const browser = () => {
    let cookie = '';
    return async (method, path, body, headers = {}) => {
      const response = await fetch(`${origin}${path}`, {
        method, headers: { origin, ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return { status: response.status, body: await response.json(), setCookie, cookie };
    };
  };
  /** `to`에게 마지막으로 보낸 메일의 코드. */
  const code = async to => {
    for (let i = 0; i < 50; i += 1) {
      const mail = mails.findLast(item => item.to === to);
      if (mail) { mails.splice(mails.indexOf(mail), 1); return /코드: (\d{6})/.exec(mail.text)[1]; }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`no mail for ${to}`);
  };
  return { origin, browser, code, mails, stop: () => new Promise(resolve => { child.once('exit', resolve); child.kill(); }) };
}

test('password hashes are salted and verifiable', async () => {
  const [a, b] = await Promise.all([hashPassword('correct horse'), hashPassword('correct horse')]);
  assert.notEqual(a, b);
  assert.equal(await verifyPassword('correct horse', a), true);
  assert.equal(await verifyPassword('wrong horse', a), false);
});

test('signup input names the first invalid field', () => {
  const valid = { username: ' Racer_1 ', nickname: '번개', password: 'race-day-7', privacy: PRIVACY };
  assert.deepEqual(readSignup(valid), { username: 'racer_1', nickname: '번개', password: 'race-day-7', email: null });
  assert.equal(readSignup({ ...valid, email: ' Me@Example.com ' }).email, 'me@example.com');
  for (const [patch, field] of [[{ username: 'abc' }, 'username'], [{ username: '한글아이디' }, 'username'], [{ nickname: '<b>x' }, 'nickname'], [{ nickname: 1 }, 'nickname'], [{ password: 'short' }, 'password'], [{ password: 'Password1' }, 'password'], [{ password: 'aaaaaaaa' }, 'password'], [{ username: 'racer_long', password: 'racer_long' }, 'password'], [{ email: 'me@localhost' }, 'email'], [{ email: 'a@example.com, b@example.com' }, 'email'], [{ privacy: undefined }, 'consent']]) {
    assert.throws(() => readSignup({ ...valid, ...patch }), error => error.status === 400 && error.field === field);
  }
});

test('a guest wallet keeps only vehicles bought in order and a bounded amount of coins', () => {
  const total = SHOP.vehicles.reduce((sum, vehicle) => sum + vehicle.price, 0);
  assert.deepEqual(readGuestWallet({}), { coins: 0, vehicles: ['kart'] });
  assert.deepEqual(readGuestWallet({ coins: 250, vehicles: VEHICLES.slice(0, 3) }), { coins: 250, vehicles: VEHICLES.slice(0, 3) });
  assert.deepEqual(readGuestWallet({ coins: 1e9, vehicles: ['car', 'tank'] }), { coins: total, vehicles: ['kart'] });
  for (const coins of [-5, 1.5, '300', null]) assert.equal(readGuestWallet({ coins }).coins, 0);
  assert.deepEqual(readGuestWallet({ vehicles: VEHICLES }).vehicles, VEHICLES);
});

test('without a database the game still serves guests', async () => {
  const server = await startServer({ DB_USER: '' });
  try {
    const request = server.browser();
    const me = await request('GET', '/api/me');
    assert.deepEqual([me.status, me.body], [200, { available: false, user: null, service: NO_MAIL }]);
    assert.equal((await request('POST', '/api/login', { username: 'racer', password: 'race-day-7' })).status, 503);
    assert.equal((await request('GET', '/healthz')).status, 200);
  } finally { await server.stop(); }
});

test('accounts on MySQL', { skip: TEST_DB_USER ? false : 'TEST_DB_USER is not set' }, async t => {
  const env = { DB_HOST: TEST_DB_HOST, DB_PORT: TEST_DB_PORT, DB_USER: TEST_DB_USER, DB_PASSWORD: TEST_DB_PASSWORD, DB_NAME, MAIL_TO_CONSOLE: '1' };
  const { database: _, ...connection } = databaseConfig(env);
  const sql = await mysql.createConnection(connection);
  let server = await startServer(env);
  try {
    const owner = server.browser();
    const member = { username: 'Racer_1', nickname: '번개', password: 'race-day-7', privacy: PRIVACY, vehicle: 'bike', vehicles: VEHICLES, coins: 40, paints: { bike: '#2376ff', car: 'red', tank: '#000000' } };

    await t.test('signup creates the schema, grants vehicles and logs in', async () => {
      const result = await owner('POST', '/api/signup', member);
      assert.equal(result.status, 201);
      assert.deepEqual(result.body.user, { username: 'racer_1', nickname: '번개', selectedVehicle: 'bike', selectedDriver: 'racer', coins: 40, vehicles: VEHICLES, paints: { bike: '#2376ff' }, email: null, pendingEmail: null });
      assert.match(result.setCookie, /HttpOnly; SameSite=Lax/);
      const [[row]] = await sql.query(`SELECT password_hash FROM ${DB_NAME}.users`);
      assert.match(row.password_hash, /^scrypt\$/);
      const [[session]] = await sql.query(`SELECT HEX(token_hash) AS hash FROM ${DB_NAME}.user_sessions`);
      assert.ok(!result.setCookie.includes(session.hash));
    });

    await t.test('duplicate username and nickname are rejected by field', async () => {
      const guest = server.browser();
      const username = await guest('POST', '/api/signup', { ...member, nickname: '다른이름' });
      assert.deepEqual([username.status, username.body], [409, { error: 'username_taken', field: 'username' }]);
      const nickname = await guest('POST', '/api/signup', { ...member, username: 'racer_2' });
      assert.deepEqual([nickname.status, nickname.body], [409, { error: 'nickname_taken', field: 'nickname' }]);
      const [[{ count }]] = await sql.query(`SELECT COUNT(*) AS count FROM ${DB_NAME}.users`);
      assert.equal(count, 1);
    });

    await t.test('the selected vehicle is saved and restored on another device', async () => {
      assert.equal((await owner('PUT', '/api/garage/vehicle', { vehicle: 'car' })).body.user.selectedVehicle, 'car');
      const other = server.browser();
      const login = await other('POST', '/api/login', { username: 'RACER_1', password: 'race-day-7' });
      assert.deepEqual([login.status, login.body.user.selectedVehicle], [200, 'car']);
    });

    await t.test('paint is saved per vehicle and can be reset', async () => {
      assert.deepEqual((await owner('PUT', '/api/garage/paint', { vehicle: 'car', paint: '#16181c' })).body.user.paints, { bike: '#2376ff', car: '#16181c' });
      assert.deepEqual((await owner('PUT', '/api/garage/paint', { vehicle: 'bike', paint: null })).body.user.paints, { car: '#16181c' });
      assert.deepEqual((await owner('GET', '/api/me')).body.user.paints, { car: '#16181c' });
      for (const paint of ['red', '#FFF', undefined, 1]) assert.equal((await owner('PUT', '/api/garage/paint', { vehicle: 'car', paint })).status, 400);
      assert.equal((await owner('PUT', '/api/garage/paint', { vehicle: 'tank', paint: null })).status, 403);
      assert.equal((await server.browser()('PUT', '/api/garage/paint', { vehicle: 'car', paint: null })).status, 401);
    });

    await t.test('the driver is saved and only known drivers are accepted', async () => {
      assert.equal((await owner('PUT', '/api/garage/driver', { driver: 'robot' })).body.user.selectedDriver, 'robot');
      assert.equal((await owner('GET', '/api/me')).body.user.selectedDriver, 'robot');
      assert.equal((await owner('PUT', '/api/garage/driver', { driver: 'ghost' })).status, 400);
      assert.equal((await server.browser()('PUT', '/api/garage/driver', { driver: 'racer' })).status, 401);
    });

    await t.test('only owned vehicles can be selected, and only by members', async () => {
      assert.equal((await owner('PUT', '/api/garage/vehicle', { vehicle: 'tank' })).body.error, 'vehicle_not_owned');
      assert.equal((await server.browser()('PUT', '/api/garage/vehicle', { vehicle: 'kart' })).status, 401);
    });

    await t.test('vehicles granted before the shop existed are locked but keep their paint', async () => {
      await sql.query(`UPDATE ${DB_NAME}.user_vehicles SET owned = 0`);
      const { user } = (await owner('GET', '/api/me')).body;
      assert.deepEqual([user.vehicles, user.selectedVehicle, user.paints], [['kart'], 'kart', { car: '#16181c' }]);
      assert.equal((await owner('PUT', '/api/garage/vehicle', { vehicle: 'car' })).status, 403);
      await sql.query(`UPDATE ${DB_NAME}.user_vehicles SET owned = 1`);
    });

    await t.test('vehicles are bought in order, once, and only with enough coins', async () => {
      const buyer = server.browser();
      const [first, second] = SHOP.vehicles;
      const buy = vehicle => buyer('POST', '/api/garage/buy', { vehicle });
      assert.equal((await buy(first.id)).status, 401);
      const joined = await buyer('POST', '/api/signup', { username: 'buyer_1', nickname: '손님', password: 'race-day-7', privacy: PRIVACY, coins: first.price - 1, paints: { [first.id]: '#2376ff' } });
      assert.deepEqual([joined.body.user.coins, joined.body.user.vehicles], [first.price - 1, ['kart']]);
      assert.equal((await buy(first.id)).body.error, 'not_enough_coins');
      await sql.query(`UPDATE ${DB_NAME}.users SET coins = ? WHERE username = 'buyer_1'`, [first.price + second.price + 7]);
      for (const vehicle of [second.id, 'kart', 'tank', undefined]) assert.equal((await buy(vehicle)).body.error, 'not_next_vehicle');
      // 동시에 눌러도 한 번만 산다.
      const results = await Promise.all([buy(first.id), buy(first.id), buy(first.id)]);
      assert.deepEqual(results.map(result => result.status).sort(), [200, 409, 409]);
      const { user } = (await buy(second.id)).body;
      assert.deepEqual([user.coins, user.vehicles, user.paints], [7, ['kart', first.id, second.id], { [first.id]: '#2376ff' }]);
      assert.equal((await buyer('PUT', '/api/garage/vehicle', { vehicle: second.id })).body.user.selectedVehicle, second.id);
      await buyer('POST', '/api/account/delete', { password: 'race-day-7' });
    });

    await t.test('an admin account owns every vehicle and its password is only written to a file', async () => {
      const folder = mkdtempSync(join(tmpdir(), 'admin-'));
      const create = (...args) => promisify(execFile)(process.execPath, ['create_admin.mjs', ...args], { cwd: import.meta.dirname, env: { ...process.env, ...env, ADMIN_FILE_DIR: folder } });
      const password = () => /비밀번호: (\S+)/.exec(readFileSync(join(folder, 'admin-account.txt'), 'utf8'))[1];
      try {
        const { stdout } = await create();
        const first = password();
        assert.ok(!stdout.includes(first));
        const admin = server.browser();
        const { user } = (await admin('POST', '/api/login', { username: 'admin', password: first })).body;
        assert.deepEqual([user.vehicles, user.coins], [VEHICLES, 0]);
        assert.equal((await admin('PUT', '/api/garage/vehicle', { vehicle: 'car' })).body.user.selectedVehicle, 'car');
        await admin('PUT', '/api/garage/paint', { vehicle: 'car', paint: '#16181c' });
        assert.deepEqual((await admin('GET', '/api/me')).body.user.paints, { car: '#16181c' });
        // 다시 실행하면 비밀번호가 바뀌고 예전 로그인은 끊긴다.
        await create();
        assert.equal((await admin('GET', '/api/me')).body.user, null);
        assert.equal((await admin('POST', '/api/login', { username: 'admin', password: first })).status, 401);
        assert.equal((await admin('POST', '/api/login', { username: 'admin', password: password() })).status, 200);

        // 일반 회원의 아이디는 빼앗지 않고, 가입 요청으로는 관리자가 될 수 없다.
        const plain = server.browser();
        const joined = await plain('POST', '/api/signup', { username: 'plain_1', nickname: '일반', password: 'race-day-7', privacy: PRIVACY, is_admin: 1 });
        assert.deepEqual(joined.body.user.vehicles, ['kart']);
        await assert.rejects(create('plain_1', '다른이름'));
        await create('plain_1', '--promote');
        assert.deepEqual((await plain('GET', '/api/me')).body.user.vehicles, VEHICLES);
        await sql.query(`DELETE FROM ${DB_NAME}.users WHERE username IN ('admin', 'plain_1')`);
      } finally { rmSync(folder, { recursive: true }); }
    });

    await t.test('requests from another site are refused', async () => {
      assert.equal((await owner('PUT', '/api/garage/vehicle', { vehicle: 'kart' }, { origin: 'https://evil.example' })).status, 403);
      assert.equal((await owner('POST', '/api/logout', { a: 1 }, { 'content-type': 'text/plain' })).status, 415);
      assert.equal((await owner('POST', '/api/login', { username: 'x'.repeat(5000) })).status, 413);
      assert.equal((await owner('GET', '/api/me')).body.user.selectedVehicle, 'car');
    });

    await t.test('the login survives a server restart and expires', async () => {
      const { cookie } = await owner('GET', '/api/me');
      await server.stop();
      server = await startServer(env);
      const restored = server.browser();
      assert.equal((await restored('GET', '/api/me', null, { cookie })).body.user.username, 'racer_1');
      await sql.query(`UPDATE ${DB_NAME}.user_sessions SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 SECOND`);
      assert.equal((await restored('GET', '/api/me', null, { cookie })).body.user, null);
    });

    await t.test('logout removes the session and repeated wrong passwords are limited', async () => {
      const browser = server.browser();
      const { cookie } = await browser('POST', '/api/login', { username: 'racer_1', password: 'race-day-7' });
      await browser('POST', '/api/logout', { all: false });
      assert.equal((await browser('GET', '/api/me', null, { cookie })).body.user, null);
      const statuses = await Promise.all(Array.from({ length: 12 }, () => browser('POST', '/api/login', { username: 'racer_1', password: 'wrong-password' }).then(result => result.status)));
      assert.deepEqual([statuses.filter(status => status === 401).length, statuses.filter(status => status === 429).length], [10, 2]);
      assert.equal((await browser('POST', '/api/login', { username: 'nobody_here', password: 'race-day-7' })).body.error, 'bad_credentials');
    });

    await t.test('only a confirmed email is registered, and changing it needs the password', async () => {
      const browser = server.browser();
      const joined = await browser('POST', '/api/signup', { username: 'mail_user', nickname: '우체부', password: 'race-day-7', privacy: PRIVACY, email: 'Typo@example.com' });
      assert.deepEqual([joined.body.user.email, joined.body.user.pendingEmail], [null, 'typo@example.com']);
      const old = await server.code('typo@example.com');
      assert.equal((await browser('POST', '/api/account/email', { email: 'me@example.com', password: 'nope' })).body.error, 'wrong_password');
      assert.equal((await browser('POST', '/api/account/email', { email: 'me@example.com', password: 'race-day-7' })).body.user.pendingEmail, 'me@example.com');
      const code = await server.code('me@example.com');
      if (old !== code) assert.equal((await browser('POST', '/api/account/email/confirm', { code: old })).body.error, 'invalid_code');
      const confirmed = await browser('POST', '/api/account/email/confirm', { code });
      assert.deepEqual([confirmed.body.user.email, confirmed.body.user.pendingEmail], ['me@example.com', null]);
      assert.equal((await browser('POST', '/api/account/email/confirm', { code })).body.error, 'invalid_code');

      const thief = server.browser();
      await thief('POST', '/api/signup', { username: 'mail_thief', nickname: '도둑', password: 'race-day-7', privacy: PRIVACY, email: 'me@example.com' });
      assert.equal((await thief('POST', '/api/account/email/confirm', { code: await server.code('me@example.com') })).body.error, 'email_taken');
    });

    await t.test('a reset code sets a new password once and ends other logins', async () => {
      const lost = server.browser();
      const old = server.browser();
      await old('POST', '/api/login', { username: 'mail_user', password: 'race-day-7' });
      const unknown = await lost('POST', '/api/password/forgot', { email: 'nobody@example.com' });
      const known = await lost('POST', '/api/password/forgot', { email: 'ME@example.com' });
      assert.deepEqual([known.status, known.body], [unknown.status, unknown.body]);
      const code = await server.code('me@example.com');
      assert.equal(server.mails.some(mail => mail.to === 'nobody@example.com'), false);
      const reset = body => lost('POST', '/api/password/reset', { email: 'me@example.com', code, password: 'new-race-8', ...body });
      assert.equal((await reset({ email: 'nobody@example.com' })).body.error, 'invalid_code');
      assert.equal((await reset({ password: 'password1' })).body.error, 'weak_password');
      assert.equal((await reset({ password: 'mail_user' })).body.error, 'weak_password');
      const results = await Promise.all([reset(), reset()]);
      assert.deepEqual(results.map(result => result.status).sort(), [200, 400]);
      assert.equal((await old('GET', '/api/me')).body.user, null);
      assert.equal((await lost('POST', '/api/login', { username: 'mail_user', password: 'race-day-7' })).status, 401);
      assert.equal((await lost('POST', '/api/login', { username: 'mail_user', password: 'new-race-8' })).body.user.email, 'me@example.com');
    });

    await t.test('five wrong or late guesses use up a reset code', async () => {
      const browser = server.browser();
      await sql.query(`UPDATE ${DB_NAME}.users SET email = 'guess@example.com' WHERE username = 'mail_user'`);
      await browser('POST', '/api/password/forgot', { email: 'guess@example.com' });
      const code = await server.code('guess@example.com');
      const reset = value => browser('POST', '/api/password/reset', { email: 'guess@example.com', code: value, password: 'new-race-9' });
      const wrong = code === '000000' ? '000001' : '000000';
      await Promise.all(Array.from({ length: 5 }, () => reset(wrong)));
      assert.equal((await reset(code)).body.error, 'invalid_code');
      await browser('POST', '/api/password/forgot', { email: 'guess@example.com' });
      const late = await server.code('guess@example.com');
      await sql.query(`UPDATE ${DB_NAME}.email_codes SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 SECOND`);
      assert.equal((await reset(late)).body.error, 'invalid_code');
      assert.equal((await browser('POST', '/api/password/forgot', { email: 'guess@example.com' })).status, 200);
      assert.equal((await browser('POST', '/api/password/forgot', { email: 'guess@example.com' })).body.error, 'too_many_attempts');
    });

    await t.test('leaving deletes everything about the member and frees the name', async () => {
      const browser = server.browser();
      assert.equal((await browser('POST', '/api/account/delete', { password: 'new-race-8' })).body.error, 'login_required');
      await browser('POST', '/api/login', { username: 'mail_user', password: 'new-race-8' });
      const [[{ id }]] = await sql.query(`SELECT id FROM ${DB_NAME}.users WHERE username = 'mail_user'`);
      assert.equal((await browser('POST', '/api/account/delete', { password: 'wrong' })).body.error, 'wrong_password');
      const left = await browser('POST', '/api/account/delete', { password: 'new-race-8' });
      assert.deepEqual([left.status, left.body.user], [200, null]);
      assert.match(left.setCookie, /Max-Age=0/);
      const [[{ count }]] = await sql.query(`SELECT (SELECT COUNT(*) FROM ${DB_NAME}.users WHERE id = ${id}) + ${['user_vehicles', 'user_sessions', 'email_codes'].map(table => `(SELECT COUNT(*) FROM ${DB_NAME}.${table} WHERE user_id = ${id})`).join(' + ')} AS count`);
      assert.equal(count, 0);
      assert.equal((await browser('POST', '/api/signup', { username: 'mail_user', nickname: '우체부', password: 'race-day-7', privacy: PRIVACY })).status, 201);
    });

    await t.test('without mail settings accounts still work', async () => {
      const plain = await startServer({ ...env, MAIL_TO_CONSOLE: '', OPERATOR_NAME: '운영자' });
      try {
        const browser = plain.browser();
        const joined = await browser('POST', '/api/signup', { username: 'no_mail', nickname: '편지없음', password: 'race-day-7', privacy: PRIVACY, email: 'x@example.com' });
        assert.deepEqual([joined.status, joined.body.user.pendingEmail, joined.body.service], [201, null, { ...NO_MAIL, operator: '운영자' }]);
        assert.equal((await browser('POST', '/api/password/forgot', { email: 'x@example.com' })).body.error, 'mail_off');
      } finally { await plain.stop(); }
    });
  } finally {
    await server.stop();
    await sql.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
    await sql.end();
  }
});

test('mail goes out over SMTP with the configured sender', async () => {
  assert.equal(createMailer({}), null);
  const commands = [];
  let data = false;
  const smtp = createTcpServer(socket => {
    socket.write('220 test\r\n');
    let buffer = '';
    socket.on('data', chunk => {
      buffer += chunk;
      const lines = buffer.split('\r\n');
      buffer = lines.pop();
      for (const line of lines) {
        commands.push(line);
        if (data) { if (line === '.') { data = false; socket.write('250 ok\r\n'); } continue; }
        if (line === 'DATA') { data = true; socket.write('354 go\r\n'); } else if (line.startsWith('EHLO')) socket.write('250-test\r\n250 AUTH PLAIN\r\n'); else if (line.startsWith('AUTH')) socket.write('235 ok\r\n'); else if (line === 'QUIT') socket.end('221 bye\r\n'); else socket.write('250 ok\r\n');
      }
    });
    socket.on('error', () => {});
  });
  await new Promise(resolve => smtp.listen(0, '127.0.0.1', resolve));
  try {
    const mailer = createMailer({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_USER: 'login', SMTP_PASSWORD: 'secret', MAIL_FROM: 'game@example.com' });
    await mailer.send('me@example.com', '제목', '코드: 123456');
    assert.ok(commands.some(line => line.startsWith('MAIL FROM:<game@example.com>')));
    assert.ok(commands.some(line => line.startsWith('RCPT TO:<me@example.com>')));
  } finally { smtp.close(); }
});

test('a member races under the nickname, and a guest cannot borrow it', { skip: !TEST_DB_USER }, async () => {
  const database = `${DB_NAME}_race`;
  const admin = await mysql.createConnection({ host: TEST_DB_HOST, port: Number(TEST_DB_PORT), user: TEST_DB_USER, password: TEST_DB_PASSWORD });
  const server = await startServer({ DB_HOST: TEST_DB_HOST, DB_PORT: TEST_DB_PORT, DB_USER: TEST_DB_USER, DB_PASSWORD: TEST_DB_PASSWORD, DB_NAME: database });
  const sockets = [];
  try {
    const member = server.browser(), guest = server.browser();
    assert.equal((await member('POST', '/api/signup', { username: 'racer_1', nickname: '번개', password: 'race-day-7', privacy: PRIVACY })).status, 201);
    assert.equal((await guest('POST', '/api/race-name', {})).status, 401);
    const join = async () => {
      const ws = new WebSocket(`${server.origin.replace('http', 'ws')}/ws?room=NAMES`);
      const messages = [];
      ws.on('message', data => messages.push(JSON.parse(data)));
      await once(ws, 'open');
      sockets.push(ws);
      const until = async predicate => {
        for (let i = 0; i < 100; i += 1) {
          const found = messages.findLast(predicate);
          if (found) return found;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        throw new Error('no message');
      };
      const marker = (await until(value => value.type === 'welcome')).marker;
      return { until, name: ticket => ws.send(JSON.stringify({ type: 'room:name', marker, room: 'NAMES', ticket })) };
    };
    const first = await join(), second = await join();
    const { ticket } = (await member('POST', '/api/race-name', {})).body;
    first.name(ticket);
    const state = await second.until(value => value.type === 'room' && value.seats.p1.name);
    assert.equal(state.seats.p1.name, '번개');
    // 한 번 쓴 표와 지어낸 이름은 통하지 않는다.
    second.name(ticket);
    second.name('번개');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await second.until(value => value.type === 'room')).seats.p2.name, null);
  } finally {
    for (const ws of sockets) ws.close();
    await server.stop();
    await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
    await admin.end();
  }
});

test('기록은 검사를 통과한 것만 순위표에 오르고, 더 빠른 기록만 남는다', { skip: !TEST_DB_USER && 'TEST_DB_USER is not set' }, async () => {
  const { course, fast, slow } = JSON.parse(readFileSync(new URL('./fixtures/runs.json', import.meta.url), 'utf8'));
  const name = `${DB_NAME}_records`;
  const admin = await mysql.createConnection({ host: TEST_DB_HOST, port: Number(TEST_DB_PORT), user: TEST_DB_USER, password: TEST_DB_PASSWORD, allowPublicKeyRetrieval: true });
  const database = new Database(databaseConfig({ DB_HOST: TEST_DB_HOST, DB_PORT: TEST_DB_PORT, DB_USER: TEST_DB_USER, DB_PASSWORD: TEST_DB_PASSWORD, DB_NAME: name }));
  // 몇 분을 기다리지 않도록 시계를 손으로 돌린다.
  let clock = 1_000_000;
  const accounts = new Accounts(database, { allowOrigin: () => true, now: () => clock });
  const http = createHttpServer((request, response) => void accounts.handle(request, response, new URL(request.url, 'http://localhost').pathname));
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const browser = () => {
    let cookie = '';
    return async (method, path, body) => {
      const response = await fetch(`http://127.0.0.1:${http.address().port}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return { status: response.status, body: await response.json() };
    };
  };
  const splits = totalMs => Array.from({ length: 36 }, (_, i) => Math.round(totalMs * (i + 1) / 36));
  const run = async (user, ghost, waited = ghost.totalMs + 3000) => {
    const { ticket } = (await user('POST', '/api/records/start', { course })).body;
    clock += waited;
    return user('POST', '/api/records', { ticket, ...ghost, splits: splits(ghost.totalMs) });
  };
  try {
    const member = browser(), rival = browser(), guest = browser();
    await member('POST', '/api/signup', { username: 'racer_1', nickname: '번개', password: 'race-day-7', privacy: PRIVACY });
    await rival('POST', '/api/signup', { username: 'racer_2', nickname: '천둥', password: 'race-day-7', privacy: PRIVACY });

    assert.equal((await guest('POST', '/api/records/start', { course })).status, 401);
    assert.equal((await guest('GET', '/api/records?course=nowhere')).status, 404);
    assert.deepEqual((await guest('GET', `/api/records?course=${course}`)).body.top, []);

    // 출발한 지 10초 만에 낸 3랩 기록, 꾸며 낸 자취, 이미 쓴 표는 받지 않는다.
    assert.deepEqual([(await run(member, slow, 10_000)).status, (await run(member, { ...slow, totalMs: slow.totalMs - 9000 })).status, (await run(member, { ...slow, vehicle: 'constructor' })).status], [422, 422, 422]);
    assert.equal((await member('POST', '/api/records', { ticket: 'x', ...slow, splits: [] })).status, 409);
    assert.deepEqual((await guest('GET', `/api/records?course=${course}`)).body.top, []);

    // 사지 않은 차로 달린 기록도 받지 않는다.
    assert.equal((await run(member, { ...slow, vehicle: 'car' })).status, 422);

    // 코인은 실제로 흐른 시간까지만 받고, 오래 쉬어도 한 번에 받는 양에는 한도가 있다.
    const play = async (user, seconds) => { const { status, body } = await user('POST', '/api/play', { seconds }); return status === 200 ? body.coins : status; };
    assert.equal(await play(guest, 30), 401);
    for (const seconds of [0, -3, 1.5, '30']) assert.equal(await play(member, seconds), 400);
    assert.equal(await play(member, 30), 30);
    assert.equal(await play(member, 9999), SHOP.maxReportSeconds);
    assert.equal(await play(member, 30), SHOP.maxReportSeconds);
    clock += 29_990;
    assert.equal(await play(member, 30), SHOP.maxReportSeconds + 29);
    clock += 30_000;
    assert.equal(await play(member, 30), SHOP.maxReportSeconds + 59);
    clock += 10_000;
    assert.equal((await Promise.all([play(member, 10), play(member, 10), play(member, 10)])).reduce((a, b) => Math.max(a, b)), SHOP.maxReportSeconds + 69);
    assert.equal((await member('GET', '/api/me')).body.user.coins, SHOP.maxReportSeconds + 69);

    const first = await run(member, slow);
    assert.deepEqual([first.status, first.body.mine.rank, first.body.mine.totalMs], [200, 1, slow.totalMs]);
    const second = await run(rival, fast);
    assert.deepEqual(second.body.top.map(row => [row.rank, row.nickname, row.totalMs, row.own]), [[1, '천둥', fast.totalMs, true], [2, '번개', slow.totalMs, false]]);
    // 느린 기록은 최고 기록을 덮지 않는다.
    assert.equal((await run(rival, slow)).body.mine.totalMs, fast.totalMs);
    assert.equal((await rival('GET', `/api/records/ghost?course=${course}`)).body.ghost.path, fast.path);
    assert.equal((await run(member, fast)).body.mine.rank, 2);
    assert.deepEqual((await member('GET', '/api/records')).body.records, [{ course, totalMs: fast.totalMs, splits: splits(fast.totalMs) }]);

    // 10위 밖이어도 내 순위는 알려 준다.
    for (let i = 0; i < 12; i += 1) {
      await admin.query(`INSERT INTO ${name}.users (username, nickname, password_hash, selected_vehicle, created_at) VALUES (?, ?, 'x', 'kart', NOW())`, [`bot_${i}`, `봇${i}`]);
      await admin.query(`INSERT INTO ${name}.course_records SELECT LAST_INSERT_ID(), course_id, layout, ?, vehicle_id, paint, splits, path, set_at FROM ${name}.course_records LIMIT 1`, [50_000 + i]);
    }
    const board = (await member('GET', `/api/records?course=${course}`)).body;
    assert.deepEqual([board.top.length, board.mine.rank, board.mine.own], [10, 14, true]);
    // 탈퇴하면 기록도 사라진다.
    await rival('POST', '/api/account/delete', { password: 'race-day-7' });
    assert.equal((await member('GET', `/api/records?course=${course}`)).body.mine.rank, 13);
  } finally {
    await new Promise(resolve => http.close(resolve));
    await database.close();
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.end();
  }
});
