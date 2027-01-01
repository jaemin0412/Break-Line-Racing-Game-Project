-- 비밀번호 찾기용 이메일(선택, 인증한 주소만 저장)과 개인정보 안내를 확인한 기록.
ALTER TABLE users
  ADD COLUMN email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '인증을 마친 주소(소문자)' AFTER password_hash,
  ADD COLUMN privacy_version VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '가입할 때 확인한 개인정보 안내의 시행일' AFTER selected_vehicle,
  ADD COLUMN privacy_confirmed_at DATETIME NULL COMMENT 'UTC' AFTER privacy_version,
  ADD UNIQUE KEY uq_users_email (email);
