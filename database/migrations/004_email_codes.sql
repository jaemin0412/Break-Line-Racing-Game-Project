-- 메일로 보낸 6자리 코드. 회원과 용도마다 마지막 코드 하나만 유효하다.
CREATE TABLE IF NOT EXISTS email_codes (
  user_id    BIGINT UNSIGNED NOT NULL,
  purpose    ENUM('verify', 'reset') NOT NULL,
  email      VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  code_hash  BINARY(32) NOT NULL,
  attempts   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expires_at DATETIME NOT NULL COMMENT 'UTC',
  PRIMARY KEY (user_id, purpose),
  KEY ix_email_codes_expires (expires_at),
  CONSTRAINT fk_email_codes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
