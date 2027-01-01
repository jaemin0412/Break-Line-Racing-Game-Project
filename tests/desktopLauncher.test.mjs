import { describe, expect, it } from 'vitest'
import { commandFor, executableOf } from '../scripts/desktop/browser.mjs'

const url = 'http://127.0.0.1:3000/'

describe('바탕화면 아이콘의 브라우저 선택', () => {
  it('레지스트리 명령에서 실행 파일 경로만 꺼낸다', () => {
    expect(executableOf('"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --single-argument %1')).toBe('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
    expect(executableOf('C:\\Apps\\whale.exe %1')).toBe('C:\\Apps\\whale.exe')
    expect(executableOf('')).toBe('')
  })
  it('앱 창을 지원하면 주소창 없이 열고, 아니면 기본 방식으로 연다', () => {
    expect(commandFor('C:\\X\\msedge.exe', url)).toEqual(['C:\\X\\msedge.exe', [`--app=${url}`]])
    expect(commandFor('C:\\X\\firefox.exe', url)).toEqual(['explorer.exe', [url]])
    expect(commandFor('', url)).toEqual(['explorer.exe', [url]])
  })
})
