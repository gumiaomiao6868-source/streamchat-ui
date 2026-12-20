import { beforeEach, describe, expect, it } from 'vitest'
import {
  THEME_COLORS,
  THEME_STORAGE_KEY,
  applyTheme,
  persistTheme,
  readStoredTheme,
  resolveInitialTheme,
} from './useTheme'

function createStorage(value: string | null) {
  return {
    getItem: () => value,
    setItem: () => {},
  }
}

describe('useTheme helpers', () => {
  beforeEach(() => {
    window.localStorage.clear()
    document.documentElement.classList.remove('dark')
    document.head.innerHTML =
      '<meta name="theme-color" content="#ffffff" />'
  })

  it('只读取受支持的已保存主题', () => {
    expect(readStoredTheme(createStorage('dark'))).toBe('dark')
    expect(readStoredTheme(createStorage('light'))).toBe('light')
    expect(readStoredTheme(createStorage('system'))).toBeNull()
    expect(readStoredTheme(createStorage(null))).toBeNull()
  })

  it('已保存主题优先于系统主题', () => {
    expect(resolveInitialTheme(createStorage('dark'))).toBe('dark')
    expect(resolveInitialTheme(createStorage('light'))).toBe('light')
  })

  it('应用主题时同步根节点类名与 theme-color', () => {
    applyTheme('dark')

    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe(THEME_COLORS.dark)

    applyTheme('light')

    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe(THEME_COLORS.light)
  })

  it('持久化主题，并在存储异常时安全降级', () => {
    persistTheme('dark')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')

    expect(() =>
      persistTheme('light', {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota exceeded')
        },
      }),
    ).not.toThrow()
  })
})
