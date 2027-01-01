#!/usr/bin/env node
// 모든 차량을 쓸 수 있는 관리자 계정을 만든다. 이미 관리자면 비밀번호를 새로 정한다.
// 비밀번호는 화면에 출력하지 않고 저장소에 올라가지 않는 .desktop/admin-account.txt에만 적는다.
//   pnpm admin [아이디] [닉네임]     새 관리자 계정 (기본: admin 관리자)
//   pnpm admin 아이디 --promote     이미 있는 회원을 관리자로 바꾼다. 비밀번호는 그대로다.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { hashPassword, readSignup } from './accounts.mjs';
import { databaseConfig, migrate } from './db.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fail = message => { console.error(message); process.exit(1); };
try { process.loadEnvFile(join(here, '.env')); } catch (error) { if (error.code !== 'ENOENT') throw error; }

const promote = process.argv.includes('--promote');
const [id = 'admin', name = '관리자'] = process.argv.slice(2).filter(value => value !== '--' && value !== '--promote');
const config = databaseConfig();
if (!config) fail('server/.env의 DB_USER가 비어 있습니다.');
const password = randomBytes(12).toString('base64url');
let account;
try {
  const { privacyVersion: privacy } = JSON.parse(readFileSync(join(here, '../shared/account.json'), 'utf8'));
  account = readSignup({ username: id, nickname: name, password, privacy });
} catch (error) { fail(`쓸 수 없는 값입니다: ${error.field}`); }
const { username, nickname } = account;

await migrate(config);
const db = await mysql.createConnection(config);
try {
  const [[user]] = await db.execute('SELECT id, is_admin FROM users WHERE username = ?', [username]);
  if (promote) {
    if (!user) fail(`${username} 회원이 없습니다.`);
    await db.execute('UPDATE users SET is_admin = 1 WHERE id = ?', [user.id]);
    console.log(`${username} 계정을 관리자로 바꿨습니다.`);
  } else {
    // 다른 사람이 먼저 가입한 아이디를 빼앗지 않는다.
    if (user && !user.is_admin) fail(`${username}은(는) 이미 있는 일반 회원입니다. 다른 아이디를 쓰거나 --promote를 붙이세요.`);
    const hash = await hashPassword(password);
    if (user) {
      await db.execute('UPDATE users SET password_hash = ? WHERE id = ?', [hash, user.id]);
      await db.execute('DELETE FROM user_sessions WHERE user_id = ?', [user.id]);
    } else {
      await db.execute("INSERT INTO users (username, nickname, is_admin, password_hash, selected_vehicle, created_at) VALUES (?, ?, 1, ?, 'kart', UTC_TIMESTAMP())", [username, nickname, hash]);
    }
    const folder = process.env.ADMIN_FILE_DIR || join(here, '../.desktop');
    const file = join(folder, 'admin-account.txt');
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, `아이디: ${username}\n비밀번호: ${password}\n`, { mode: 0o600 });
    console.log(`${user ? '비밀번호를 새로 정했습니다' : '관리자 계정을 만들었습니다'}: ${username}\n비밀번호는 이 파일에 있습니다: ${file}`);
  }
} catch (error) {
  if (error.code !== 'ER_DUP_ENTRY') throw error;
  console.error(`닉네임 ${nickname}은(는) 이미 쓰고 있습니다. 다른 닉네임을 뒤에 적으세요.`);
  process.exitCode = 1;
} finally {
  await db.end();
}
