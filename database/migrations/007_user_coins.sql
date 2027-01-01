-- 달린 시간으로 얻는 코인. play_clock_ms는 이미 코인으로 바꾼 시각이라, 실제로 흐른 시간보다 많이 받을 수 없다.
ALTER TABLE users
  ADD COLUMN coins INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '보유 코인' AFTER selected_driver,
  ADD COLUMN play_clock_ms BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '코인으로 바꾼 마지막 시각(유닉스 ms)' AFTER coins;
