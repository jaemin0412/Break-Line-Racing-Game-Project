-- 회원이 차량마다 고른 차체 색. NULL이면 기본색(온라인에서는 좌석 색)이다.
ALTER TABLE user_vehicles
  ADD COLUMN paint_color CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '#rrggbb' AFTER acquired_at;
