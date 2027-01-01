import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../database/migrations');
const RETRY_MS = 5000;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/** 환경 변수의 MySQL 접속 정보. DB_USER가 없으면 회원 기능을 끈다. */
export function databaseConfig(env = process.env) {
  if (!env.DB_USER) return null;
  const port = Number(env.DB_PORT || 3306);
  const database = env.DB_NAME || 'break_line';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid DB_PORT');
  if (!/^\w{1,64}$/.test(database)) throw new Error('Invalid DB_NAME');
  const host = env.DB_HOST || '127.0.0.1';
  // MySQL 8의 기본 인증은 암호화된 연결이나 서버 공개키가 있어야 한다. 같은 컴퓨터 안에서는 키를 바꿔치기할 수 없어 바로 받아 온다.
  const security = env.DB_SSL === '1' ? { ssl: {} } : LOOPBACK.has(host) ? { allowPublicKeyRetrieval: true } : {};
  return { ...security, host, port, user: env.DB_USER, password: env.DB_PASSWORD || '', database, charset: 'utf8mb4', connectTimeout: 5000 };
}

async function connectForMigration(config) {
  try {
    return await mysql.createConnection({ ...config, multipleStatements: true });
  } catch (error) {
    if (error.code !== 'ER_BAD_DB_ERROR') throw error;
  }
  const { database, ...serverConfig } = config;
  const connection = await mysql.createConnection({ ...serverConfig, multipleStatements: true });
  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await connection.changeUser({ database });
    return connection;
  } catch (error) {
    await connection.end();
    throw error;
  }
}

/** 아직 적용하지 않은 database/migrations/*.sql을 이름순으로 적용한다. DB가 없으면 만든다. */
export async function migrate(config) {
  const connection = await connectForMigration(config);
  const lock = `${config.database}.migrate`.slice(0, 64);
  try {
    const [[{ locked }]] = await connection.query('SELECT GET_LOCK(?, 30) AS locked', [lock]);
    if (locked !== 1) throw new Error('another process is migrating the database');
    await connection.query('CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) NOT NULL PRIMARY KEY, applied_at DATETIME NOT NULL)');
    const [rows] = await connection.query('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map(row => row.version));
    const added = [];
    for (const file of readdirSync(MIGRATIONS_DIR).filter(name => name.endsWith('.sql')).sort()) {
      if (applied.has(file)) continue;
      await connection.query(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
      await connection.query('INSERT INTO schema_migrations (version, applied_at) VALUES (?, UTC_TIMESTAMP())', [file]);
      added.push(file);
    }
    return added;
  } finally {
    // 연결을 끊으면 잠금도 함께 풀린다.
    await connection.end();
  }
}

/** 처음 쓸 때 마이그레이션까지 끝낸 커넥션 풀. DB가 늦게 떠도 게임 서버를 다시 켤 필요가 없게 재시도한다. */
export class Database {
  constructor(config) {
    this.config = config;
    this.pool = null;
    this.opening = null;
    this.retryAt = 0;
  }
  /** 쓸 수 없으면 null. */
  async open() {
    if (!this.config || this.pool) return this.pool;
    if (!this.opening) {
      if (Date.now() < this.retryAt) return null;
      this.opening = migrate(this.config)
        .then(added => {
          this.pool = mysql.createPool({ ...this.config, connectionLimit: 8, queueLimit: 64 });
          console.log(JSON.stringify({ status: 'accounts-ready', database: this.config.database, migrated: added }));
        })
        .catch(error => {
          this.retryAt = Date.now() + RETRY_MS;
          console.error(`회원 DB에 연결하지 못했습니다 (${error.code || error.message}). 게임은 비회원으로 계속 쓸 수 있습니다.`);
        })
        .finally(() => { this.opening = null; });
    }
    await this.opening;
    return this.pool;
  }
  async close() { await this.pool?.end(); }
}
