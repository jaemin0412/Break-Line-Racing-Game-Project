-- 구입하지 않아도 모든 차량을 쓰는 관리자 계정. server/create_admin.mjs로만 지정한다.
ALTER TABLE users
  ADD COLUMN is_admin TINYINT(1) NOT NULL DEFAULT 0 COMMENT '관리자면 1' AFTER nickname;
