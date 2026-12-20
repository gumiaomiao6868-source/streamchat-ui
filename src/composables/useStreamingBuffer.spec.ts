import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStreamingBuffer } from './useStreamingBuffer'

describe('useStreamingBuffer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('首字立即展示，连续增量按间隔合并为一次更新', async () => {
    const content = ref('')
    const streaming = ref(true)
    const scope = effectScope()
    const buffer = scope.run(() =>
      useStreamingBuffer(
        () => content.value,
        () => streaming.value,
        { intervalMs: 48 },
      ),
    )!

    content.value = 'a'
    await nextTick()
    expect(buffer.value.value).toBe('a')

    vi.setSystemTime(1_010)
    content.value = 'ab'
    await nextTick()
    content.value = 'abc'
    await nextTick()
    expect(buffer.value.value).toBe('a')
    expect(vi.getTimerCount()).toBe(1)

    await vi.advanceTimersByTimeAsync(38)
    expect(buffer.value.value).toBe('abc')
    expect(vi.getTimerCount()).toBe(0)

    scope.stop()
  })

  it('流结束时立即展示最终内容并关闭流式状态', async () => {
    const content = ref('')
    const streaming = ref(true)
    const scope = effectScope()
    const buffer = scope.run(() =>
      useStreamingBuffer(
        () => content.value,
        () => streaming.value,
        { intervalMs: 48 },
      ),
    )!

    content.value = '首字'
    await nextTick()

    vi.setSystemTime(1_010)
    content.value = '首字与后续内容'
    await nextTick()
    expect(buffer.value.value).toBe('首字')
    expect(vi.getTimerCount()).toBe(1)

    streaming.value = false
    await nextTick()

    expect(buffer.value.value).toBe('首字与后续内容')
    expect(buffer.isStreaming.value).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    scope.stop()
  })

  it('作用域销毁时清理尚未触发的缓冲定时器', async () => {
    const content = ref('')
    const streaming = ref(true)
    const scope = effectScope()
    const buffer = scope.run(() =>
      useStreamingBuffer(
        () => content.value,
        () => streaming.value,
        { intervalMs: 48 },
      ),
    )!

    content.value = '首字'
    await nextTick()

    vi.setSystemTime(1_010)
    content.value = '首字更新'
    await nextTick()
    expect(vi.getTimerCount()).toBe(1)

    scope.stop()

    expect(vi.getTimerCount()).toBe(0)
    expect(buffer.value.value).toBe('首字')
  })
})
