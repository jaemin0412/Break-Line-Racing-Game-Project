-- 회원의 코스별 타임어택 최고 기록. 코스 모양이 바뀌면 layout(shared/records.json의 version)이 달라져 예전 기록과 섞이지 않는다.
CREATE TABLE IF NOT EXISTS course_records (
  user_id    BIGINT UNSIGNED NOT NULL,
  course_id  VARCHAR(40)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  layout     SMALLINT UNSIGNED NOT NULL,
  total_ms   INT UNSIGNED NOT NULL,
  vehicle_id VARCHAR(20)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  paint      CHAR(7)      CHARACTER SET ascii COLLATE ascii_bin NULL,
  splits     JSON         NOT NULL COMMENT '체크포인트마다 지난 시간(ms)',
  path       MEDIUMBLOB   NOT NULL COMMENT '고스트 자취. 형식은 src/game/ghost.ts',
  set_at     DATETIME(3)  NOT NULL COMMENT 'UTC',
  PRIMARY KEY (user_id, course_id, layout),
  KEY ix_course_records_rank (course_id, layout, total_ms, set_at),
  CONSTRAINT fk_course_records_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
