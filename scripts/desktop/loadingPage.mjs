/** 게임을 준비하는 동안 보이는 화면. 게임 서버가 같은 주소를 이어받으면 새로고침해서 게임으로 넘어간다. */
export const loadingPage = `<!doctype html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<title>브레이크라인</title>
<style>
  html, body { margin: 0; height: 100%; background: #1b1838; color: #fff7e8; }
  main { height: 100%; display: grid; place-content: center; justify-items: center; gap: 18px; font: 700 16px/1.6 system-ui, 'Malgun Gothic', sans-serif; text-align: center; }
  b { font-size: clamp(30px, 7vw, 54px); font-style: italic; color: #ffd35c; }
  i { display: block; width: min(300px, 68vw); height: 10px; border-radius: 5px; background: #2a2552; overflow: hidden; }
  i::after { content: ''; display: block; height: 100%; width: 40%; background: #ffd35c; animation: load 1.1s ease-in-out infinite alternate; }
  p { margin: 0; white-space: pre-line; max-width: 80vw; overflow-wrap: anywhere; }
  .error i { display: none; }
  @keyframes load { from { transform: translateX(-10%); } to { transform: translateX(160%); } }
</style>
</head>
<body>
<main><b>브레이크라인</b><i></i><p>시동 거는 중</p></main>
<script>
  const text = document.querySelector('p')
  async function check() {
    try {
      const response = await fetch('/launch-status', { cache: 'no-store' })
      if (response.status === 404) { location.reload(); return }
      const status = await response.json()
      if (status.message) text.textContent = status.message
      if (status.state === 'error') { document.querySelector('main').className = 'error'; return }
    } catch {}
    setTimeout(check, 400)
  }
  check()
</script>
</body>
</html>`
