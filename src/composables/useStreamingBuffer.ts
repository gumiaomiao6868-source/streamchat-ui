import { onScopeDispose, ref, watch } from 'vue'

export const STREAM_RENDER_INTERVAL_MS = 48

export interface StreamingBufferOptions {
  intervalMs?: number
}

/**
 * 流式文本的渲染缓冲。
 * - 首字立即展示，避免额外等待；
 * - 连续增量按固定间隔合并，降低整段 Markdown 重解析次数；
 * - 流结束或组件销毁时立即收尾/清理定时器。
 */
export function useStreamingBuffer(
  source: () => string,
  isStreaming: () => boolean,
  options: StreamingBufferOptions = {},
) {
  const intervalMs = Math.max(
    0,
    options.intervalMs ?? STREAM_RENDER_INTERVAL_MS,
  )
  const value = ref(source())
  const streamingSnapshot = ref(isStreaming())

  let timer: number | null = null
  let lastAppliedAt: number | null = null
  let hasPendingUpdate = false

  function cancelScheduled() {
    if (timer === null) return
    window.clearTimeout(timer)
    timer = null
  }

  function applyLatest() {
    cancelScheduled()
    value.value = source()
    streamingSnapshot.value = isStreaming()
    lastAppliedAt = Date.now()
    hasPendingUpdate = false
  }

  function scheduleLatest() {
    hasPendingUpdate = true

    if (!isStreaming() || lastAppliedAt === null) {
      applyLatest()
      return
    }

    const elapsed = Date.now() - lastAppliedAt
    if (elapsed >= intervalMs) {
      applyLatest()
      return
    }

    if (timer !== null) return

    timer = window.setTimeout(
      () => {
        timer = null
        if (hasPendingUpdate) applyLatest()
      },
      Math.max(0, intervalMs - elapsed),
    )
  }

  watch([source, isStreaming], scheduleLatest)
  onScopeDispose(cancelScheduled)

  function flush() {
    if (
      hasPendingUpdate ||
      value.value !== source() ||
      streamingSnapshot.value !== isStreaming()
    ) {
      applyLatest()
    }
  }

  return {
    value,
    isStreaming: streamingSnapshot,
    flush,
  }
}
