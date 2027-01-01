import { createTransport } from 'nodemailer';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * 환경 변수의 메일 설정. 설정하지 않으면 null이고 이메일 등록과 비밀번호 찾기가 꺼진다.
 * 어느 회사의 SMTP든 쓸 수 있다. `send(to, subject, text)`는 실패하면 예외를 던진다.
 */
export function createMailer(env = process.env) {
  // 내 PC에서 메일 서비스 없이 시험할 때만 쓴다. 코드가 서버 로그에 그대로 남는다.
  if (env.MAIL_TO_CONSOLE === '1') {
    return { provider: '', send: async (to, subject, text) => { console.log(JSON.stringify({ status: 'mail', to, subject, text })); } };
  }
  if (!env.SMTP_HOST) return null;
  const port = Number(env.SMTP_PORT || 465);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMTP_PORT');
  const from = env.MAIL_FROM || env.SMTP_USER;
  if (!from) throw new Error('MAIL_FROM or SMTP_USER is required');
  const local = LOOPBACK.has(env.SMTP_HOST);
  const transport = createTransport({
    host: env.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465 && !local, ignoreTLS: local && port !== 465,
    // Google은 앱 비밀번호를 네 글자씩 띄워 보여 주므로 그대로 붙여 넣어도 되게 한다.
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_HOST === 'smtp.gmail.com' ? (env.SMTP_PASSWORD || '').replace(/\s/g, '') : env.SMTP_PASSWORD || '' } } : {}),
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 8000,
  });
  return {
    provider: env.SMTP_HOST,
    send: (to, subject, text) => transport.sendMail({ from: { name: '브레이크라인', address: from }, to: { name: '', address: to }, subject, text }),
  };
}
