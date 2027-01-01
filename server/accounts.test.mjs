// 실제 MySQL로 회원 API를 검사한다. TEST_DB_USER가 없으면 DB가 필요한 검사는 건너뛴다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import mysql from 'mysql2/promise';
import { hashPassword, readSignup, verifyPassword } from './accounts.mjs';
import { databaseConfig } from './db.mjs';

const { TEST_DB_USER = '', TEST_DB_PASSWORD = '', TEST_DB_HOST = '127.0.0.1', TEST_DB_PORT = '3306' } = process.env;
const DB_NAME = `break_line_test_${process.pid}`;

async function startServer(env) {
  const child = spawn(process.execPath, ['authoritative_server.mjs'], {
    cwd: import.meta.dirname,
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ALLOWED_ORIGINS: '', ...env },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const port = await new Promise((resolve, reject) => {
    child.once('exit', code => reject(new Error(`server exit ${code}`)));
    let output = '';
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('\n')) resolve(JSON.parse(output.split('\n')[0]).port);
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
  return { browser, stop: () => new Promise(resolve => { child.once('exit', resolve); child.kill(); }) };
}

test('password hashes are salted and verifiable', async () => {
  const [a, b] = await Promise.all([hashPassword('correct horse'), hashPassword('correct horse')]);
  assert.notEqual(a, b);
  assert.equal(await verifyPassword('correct horse', a), true);
  assert.equal(await verifyPassword('wrong horse', a), false);
});

test('signup input names the first invalid field', () => {
  const valid = { username: ' Racer_1 ', nickname: '번개', password: 'race-day-7' };
  assert.deepEqual(readSignup(valid), { username: 'racer_1', nickname: '번개', password: 'race-day-7' });
  for (const [patch, field] of [[{ username: 'abc' }, 'username'], [{ username: '한글아이디' }, 'username'], [{ nickname: '<b>x' }, 'nickname'], [{ nickname: 1 }, 'nickname'], [{ password: 'short' }, 'password'], [{ password: 'Password1' }, 'password'], [{ password: 'aaaaaaaa' }, 'password'], [{ username: 'racer_long', password: 'racer_long' }, 'password']]) {
    assert.throws(() => readSignup({ ...valid, ...patch }), error => error.status === 400 && error.field === field);
  }
});

test('without a database the game still serves guests', async () => {
  const server = await startServer({ DB_USER: '' });
  try {
    const request = server.browser();
    const me = await request('GET', '/api/me');
    assert.deepEqual([me.status, me.body], [200, { available: false, user: null }]);
    assert.equal((await request('POST', '/api/login', { username: 'racer', password: 'race-day-7' })).status, 503);
    assert.equal((await request('GET', '/healthz')).status, 200);
  } finally { await server.stop(); }
});

test('accounts on MySQL', { skip: TEST_DB_USER ? false : 'TEST_DB_USER is not set' }, async t => {
  const env = { DB_HOST: TEST_DB_HOST, DB_PORT: TEST_DB_PORT, DB_USER: TEST_DB_USER, DB_PASSWORD: TEST_DB_PASSWORD, DB_NAME };
  const { database: _, ...connection } = databaseConfig(env);
  const sql = await mysql.createConnection(connection);
  let server = await startServer(env);
  try {
    const owner = server.browser();
    const member = { username: 'Racer_1', nickname: '번개', password: 'race-day-7', vehicle: 'bike', paints: { bike: '#2376ff', car: 'red', tank: '#000000' } };

    await t.test('signup creates the schema, grants vehicles and logs in', async () => {
      const result = await owner('POST', '/api/signup', member);
      assert.equal(result.status, 201);
      assert.deepEqual(result.body.user, { username: 'racer_1', nickname: '번개', selectedVehicle: 'bike', vehicles: ['kart', 'bike', 'atv', 'car'], paints: { bike: '#2376ff' } });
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

    await t.test('only owned vehicles can be selected, and only by members', async () => {
      assert.equal((await owner('PUT', '/api/garage/vehicle', { vehicle: 'tank' })).body.error, 'vehicle_not_owned');
      assert.equal((await server.browser()('PUT', '/api/garage/vehicle', { vehicle: 'kart' })).status, 401);
    });

    await t.test('existing members receive starter vehicles added later', async () => {
      await sql.query(`DELETE FROM ${DB_NAME}.user_vehicles WHERE vehicle_id = 'atv'`);
      assert.ok((await owner('GET', '/api/me')).body.user.vehicles.includes('atv'));
      const [[{ count }]] = await sql.query(`SELECT COUNT(*) AS count FROM ${DB_NAME}.user_vehicles`);
      assert.equal(count, 4);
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
  } finally {
    await server.stop();
    await sql.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
    await sql.end();
  }
});
