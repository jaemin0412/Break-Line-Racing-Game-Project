-- 코인으로 구입한 차량. 구입 기능이 생기기 전에 모두에게 준 행은 0으로 두어 색만 남긴다. 기본 차량은 이 값과 관계없이 쓸 수 있다.
ALTER TABLE user_vehicles
  ADD COLUMN owned TINYINT(1) NOT NULL DEFAULT 0 COMMENT '구입했으면 1' AFTER vehicle_id;
