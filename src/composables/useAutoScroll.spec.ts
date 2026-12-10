import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import type { App } from 'vue'
import { useAutoScroll } from './useAutoScroll'

class MockResizeObserver {
  static instances: MockResizeObserver[] = []

  readonly observe = vi.fn()
  readonly unobserve = vi.fn()
  readonly disconnect = vi.fn()

  private readonly callback: ResizeObserverCallback

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    MockResizeObserver.instances.push(this)
  }

  trigger() {
    this.callback([], this as unknown as ResizeObserver)
  }
}

interface Harness {
  app: App
  scrollElement: HTMLElement
  scrollTo: ReturnType<typeof vi.fn>
  auto: ReturnType<typeof useAutoScroll>
}

const apps: App[] = []
let harness: Harness

function mountHarness(): Harness {
  let auto!: ReturnType<typeof useAutoScroll>
  const root = document.createElement('div')
  document.body.appendChild(root)

  const app = createApp({
    setup() {
      auto = useAutoScroll()

      return () =>
        h(
          'div',
          {
            ref: auto.scrollContainerRef,
            onScroll: auto.handleScroll,
          },
          [h('div', { ref: auto.contentRef }, [h('div')])],
        )
    },
  })

  app.mount(root)
  apps.push(app)

  const scrollElement = auto.scrollContainerRef.value
  if (!scrollElement) throw new Error('scroll container was not mounted')

  Object.defineProperty(scrollElement, 'scrollHeight', {
    configurable: true,
    value: 1000,
  })
  Object.defineProperty(scrollElement, 'clientHeight', {
    configurable: true,
    value: 400,
  })

  const scrollTo = vi.fn((options: ScrollToOptions) => {
    scrollElement.scrollTop = options.top ?? 0
    scrollElement.dispatchEvent(new Event('scroll'))
  })
  Object.defineProperty(scrollElement, 'scrollTo', {
    configurable: true,
    value: scrollTo,
  })

  scrollElement.scrollTop = 600

  return { app, scrollElement, scrollTo, auto }
}

function unmountHarness(current: Harness) {
  const index = apps.indexOf(current.app)
  if (index !== -1) apps.splice(index, 1)
  current.app.unmount()
}

function lastObserver(): MockResizeObserver {
  const observer = MockResizeObserver.instances.at(-1)
  if (!observer) throw new Error('ResizeObserver was not created')
  return observer
}

function stubSmoothScroll(firstFrameTop: number) {
  harness.scrollTo.mockImplementation((options: ScrollToOptions) => {
    if (options.behavior === 'smooth') {
      harness.scrollElement.scrollTop = firstFrameTop
      return
    }

    harness.scrollElement.scrollTop = options.top ?? 0
    harness.scrollElement.dispatchEvent(new Event('scroll'))
  })
}

beforeEach(async () => {
  MockResizeObserver.instances = []
  vi.stubGlobal('ResizeObserver', MockResizeObserver)
  harness = mountHarness()
  await nextTick()
})

afterEach(() => {
  for (const app of apps.splice(0)) {
    app.unmount()
  }
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('useAutoScroll', () => {
  it('位于底部时允许自动跟随内容高度变化', () => {
    expect(harness.auto.showScrollToBottom.value).toBe(false)

    harness.scrollElement.scrollTop = 600
    harness.auto.handleScroll()

    const callsBefore = harness.scrollTo.mock.calls.length
    lastObserver().trigger()

    expect(harness.scrollTo.mock.calls.length).toBe(callsBefore + 1)
    expect(harness.scrollTo).toHaveBeenLastCalledWith({
      top: 1000,
      behavior: 'auto',
    })
  })

  it('用户向上滚动后暂停自动跟随', () => {
    harness.scrollElement.scrollTop = 0
    harness.auto.handleScroll()

    expect(harness.auto.showScrollToBottom.value).toBe(true)

    const callsBefore = harness.scrollTo.mock.calls.length
    lastObserver().trigger()

    expect(harness.scrollTo.mock.calls.length).toBe(callsBefore)
    expect(harness.scrollElement.scrollTop).toBe(0)
  })

  it('用户回到底部后恢复自动跟随', () => {
    harness.scrollElement.scrollTop = 0
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(true)

    harness.scrollElement.scrollTop = 600
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(false)

    const callsBefore = harness.scrollTo.mock.calls.length
    lastObserver().trigger()

    expect(harness.scrollTo.mock.calls.length).toBe(callsBefore + 1)
  })

  it('点击回到底部使用平滑滚动并隐藏按钮', () => {
    harness.scrollElement.scrollTop = 0
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(true)

    harness.auto.scrollToBottom('smooth')

    expect(harness.auto.showScrollToBottom.value).toBe(false)
    expect(harness.scrollTo).toHaveBeenLastCalledWith({
      top: 1000,
      behavior: 'smooth',
    })
  })

  it('程序平滑滚动期间的中途 scroll 不会触发手动暂停', () => {
    harness.scrollElement.scrollTop = 200
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(true)

    stubSmoothScroll(300)
    harness.auto.scrollToBottom('smooth')
    expect(harness.auto.showScrollToBottom.value).toBe(false)

    harness.scrollElement.scrollTop = 400
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(false)

    harness.scrollElement.scrollTop = 600
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(false)

    const callsBefore = harness.scrollTo.mock.calls.length
    lastObserver().trigger()
    expect(harness.scrollTo.mock.calls.length).toBe(callsBefore + 1)
  })

  it('平滑滚动期间用户滚轮向上滚动会立即暂停', () => {
    harness.scrollElement.scrollTop = 200
    harness.auto.handleScroll()

    stubSmoothScroll(300)
    harness.auto.scrollToBottom('smooth')
    harness.scrollElement.scrollTop = 400
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(false)

    harness.scrollElement.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -120 }),
    )
    expect(harness.auto.showScrollToBottom.value).toBe(true)

    harness.scrollElement.scrollTop = 300
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(true)

    const callsAfterPause = harness.scrollTo.mock.calls.length
    lastObserver().trigger()
    expect(harness.scrollTo.mock.calls.length).toBe(callsAfterPause)
  })

  it('平滑滚动期间键盘向上滚动会立即暂停', () => {
    harness.scrollElement.scrollTop = 200
    harness.auto.handleScroll()

    stubSmoothScroll(300)
    harness.auto.scrollToBottom('smooth')
    expect(harness.auto.showScrollToBottom.value).toBe(false)

    harness.scrollElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }),
    )
    expect(harness.auto.showScrollToBottom.value).toBe(true)
  })

  it('向上拖动滚动条方向也能打断程序滚动', () => {
    harness.scrollElement.scrollTop = 200
    harness.auto.handleScroll()

    stubSmoothScroll(300)
    harness.auto.scrollToBottom('smooth')

    harness.scrollElement.scrollTop = 400
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(false)

    harness.scrollElement.scrollTop = 350
    harness.auto.handleScroll()
    expect(harness.auto.showScrollToBottom.value).toBe(true)
  })

  it('组件卸载时断开观察器并移除输入监听器', () => {
    const observer = lastObserver()
    expect(observer.disconnect).not.toHaveBeenCalled()

    const removeListenerSpy = vi.spyOn(
      harness.scrollElement,
      'removeEventListener',
    )

    unmountHarness(harness)

    expect(observer.disconnect).toHaveBeenCalledTimes(1)
    for (const eventName of ['wheel', 'touchstart', 'touchmove', 'keydown']) {
      expect(removeListenerSpy).toHaveBeenCalledWith(
        eventName,
        expect.any(Function),
      )
    }
  })
})
