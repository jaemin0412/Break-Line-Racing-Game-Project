-- 회원이 고른 드라이버. 목록은 shared/drivers.json에 있다.
ALTER TABLE users
  ADD COLUMN selected_driver VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'racer' COMMENT '고른 드라이버 ID' AFTER selected_vehicle;
