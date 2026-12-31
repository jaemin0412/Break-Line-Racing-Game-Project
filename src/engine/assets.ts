/**
 * public/ 파일의 URL을 페이지 위치 기준으로 만든다. 하위 경로에 배포해도 동작하며,
 * 미리보기 경로 처리는 `bootstrapUrl`과 같다.
 */
export function assetUrl(path: string, href: string = location.href): string {
  const page = new URL(href)
  const marker = page.pathname.indexOf('/__manus__/game-preview/')
  if (marker >= 0) page.pathname = page.pathname.slice(0, marker + 1)
  page.search = ''
  page.hash = ''
  return new URL(path, page).href
}
