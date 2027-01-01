-- 회원, 로그인 세션, 보유 차량.
-- 차량의 성능과 이름은 shared/rules.json이 원본이라 DB에는 차량 ID만 저장한다.

CREATE TABLE IF NOT EXISTS users (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username         VARCHAR(20)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '로그인 아이디(소문자)',
  nickname         VARCHAR(12)  NOT NULL COMMENT '화면에 보이는 이름',
  password_hash    VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'scrypt$N$r$p$salt$hash',
  selected_vehicle VARCHAR(20)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '지금 타는 차량 ID',
  created_at       DATETIME NOT NULL COMMENT 'UTC',
  last_login_at    DATETIME NULL COMMENT 'UTC',
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_nickname (nickname)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_vehicles (
  user_id     BIGINT UNSIGNED NOT NULL,
  vehicle_id  VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  acquired_at DATETIME NOT NULL COMMENT 'UTC',
  PRIMARY KEY (user_id, vehicle_id),
  CONSTRAINT fk_user_vehicles_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 쿠키에는 원본 토큰을, DB에는 해시만 둔다. DB가 유출돼도 로그인 상태를 훔칠 수 없다.
CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash BINARY(32) NOT NULL COMMENT '세션 토큰의 SHA-256',
  user_id    BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL COMMENT 'UTC',
  expires_at DATETIME NOT NULL COMMENT 'UTC',
  PRIMARY KEY (token_hash),
  KEY ix_user_sessions_user (user_id),
  KEY ix_user_sessions_expires (expires_at),
  CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
