import { onMounted, onUnmounted, ref, watch } from 'vue'

export type Theme = 'light' | 'dark'

type ThemeStorage = Pick<Storage, 'getItem' | 'setItem'>

export const THEME_STORAGE_KEY = 'streamchat-ui:theme'
export const THEME_COLORS: Record<Theme, string> = {
  light: '#ffffff',
  dark: '#212121',
}

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)'

function getStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function readStoredTheme(
  storage: ThemeStorage | null = getStorage(),
): Theme | null {
  if (!storage) return null

  try {
    const value = storage.getItem(THEME_STORAGE_KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}

export function getSystemTheme(): Theme {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return 'light'
  }

  return window.matchMedia(DARK_MEDIA_QUERY).matches ? 'dark' : 'light'
}

export function resolveInitialTheme(
  storage: ThemeStorage | null = getStorage(),
): Theme {
  return readStoredTheme(storage) ?? getSystemTheme()
}

export function persistTheme(
  theme: Theme,
  storage: ThemeStorage | null = getStorage(),
) {
  if (!storage) return

  try {
    storage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // 主题仍可在当前会话生效；存储失败不应阻断界面交互。
  }
}

export function applyTheme(
  theme: Theme,
  targetDocument: Document = document,
) {
  targetDocument.documentElement.classList.toggle('dark', theme === 'dark')
  targetDocument
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[theme])
}

export function useTheme() {
  const theme = ref<Theme>(resolveInitialTheme())
  let mediaQuery: MediaQueryList | null = null

  const handleSystemThemeChange = (event: MediaQueryListEvent) => {
    if (readStoredTheme() !== null) return
    theme.value = event.matches ? 'dark' : 'light'
  }

  watch(theme, (value) => applyTheme(value), { immediate: true })

  function toggleTheme() {
    const nextTheme: Theme = theme.value === 'light' ? 'dark' : 'light'
    theme.value = nextTheme
    persistTheme(nextTheme)
  }

  onMounted(() => {
    if (typeof window.matchMedia !== 'function') return

    mediaQuery = window.matchMedia(DARK_MEDIA_QUERY)
    mediaQuery.addEventListener('change', handleSystemThemeChange)
  })

  onUnmounted(() => {
    mediaQuery?.removeEventListener('change', handleSystemThemeChange)
  })

  return { theme, toggleTheme }
}
