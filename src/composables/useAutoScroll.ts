import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const NEAR_BOTTOM_THRESHOLD = 80
const UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])
const DOWN_KEYS = new Set(['ArrowDown', 'PageDown', 'End'])

/**
 * 只负责滚动容器、跟随状态与 ResizeObserver 生命周期。
 * 不依赖 Pinia，不修改消息数据，不参与 Markdown 渲染。
 */
export function useAutoScroll() {
  const scrollContainerRef = ref<HTMLElement | null>(null)
  const contentRef = ref<HTMLElement | null>(null)

  const isNearBottom = ref(true)
  const isAutoFollow = ref(true)
  const showScrollToBottom = computed(() => !isNearBottom.value)

  let resizeObserver: ResizeObserver | null = null
  let mutationObserver: MutationObserver | null = null
  let observedContent: HTMLElement | null = null
  let observedContainer: HTMLElement | null = null
  let programmaticScroll = false
  let lastScrollTop = 0
  let touchStartY = 0

  function isAtBottom(element: HTMLElement): boolean {
    return (
      element.scrollHeight - element.scrollTop - element.clientHeight <=
      NEAR_BOTTOM_THRESHOLD
    )
  }

  function syncScrollState() {
    const element = scrollContainerRef.value
    if (!element) return

    const nearBottom = isAtBottom(element)
    isNearBottom.value = nearBottom
    isAutoFollow.value = nearBottom
  }

  /**
   * 用户输入打断平滑滚动时，用一次无位移的 auto 滚动取消浏览器动画。
   * 不依赖固定时间窗口；同位置的 scroll 事件会被 handleScroll 忽略。
   */
  function cancelProgrammaticScroll() {
    if (!programmaticScroll) return
    programmaticScroll = false

    const element = scrollContainerRef.value
    if (!element || typeof element.scrollTo !== 'function') return

    element.scrollTo({ top: element.scrollTop, behavior: 'auto' })
  }

  function markUserScroll(upward: boolean) {
    cancelProgrammaticScroll()

    if (upward) {
      isAutoFollow.value = false
      isNearBottom.value = false
    }
  }

  function handleScroll() {
    const element = scrollContainerRef.value
    if (!element) return

    const scrollTop = element.scrollTop
    if (scrollTop === lastScrollTop) return

    const movedUp = scrollTop < lastScrollTop
    lastScrollTop = scrollTop

    if (programmaticScroll) {
      if (movedUp) {
        // 鼠标拖动滚动条或用户滚动打断程序滚动，立即恢复普通判断。
        programmaticScroll = false
      } else {
        const maxScrollTop = Math.max(
          0,
          element.scrollHeight - element.clientHeight,
        )
        if (maxScrollTop - scrollTop > 1) return

        // 程序滚动已经到达底部，之后的滚动事件按用户行为处理。
        programmaticScroll = false
      }
    }

    syncScrollState()
  }

  function scrollToBottom(behavior: ScrollBehavior = 'auto') {
    const element = scrollContainerRef.value
    if (!element) return

    isNearBottom.value = true
    isAutoFollow.value = true
    lastScrollTop = element.scrollTop
    programmaticScroll = behavior === 'smooth'

    if (typeof element.scrollTo === 'function') {
      element.scrollTo({ top: element.scrollHeight, behavior })
    } else {
      element.scrollTop = element.scrollHeight
      programmaticScroll = false
    }
  }

  function handleContentResize() {
    if (isAutoFollow.value) {
      scrollToBottom('auto')
      return
    }

    syncScrollState()
  }

  function handleWheel(event: WheelEvent) {
    if (event.deltaY === 0) return
    markUserScroll(event.deltaY < 0)
  }

  function handleTouchStart(event: TouchEvent) {
    const touch = event.touches[0]
    if (touch) touchStartY = touch.clientY
  }

  function handleTouchMove(event: TouchEvent) {
    const touch = event.touches[0]
    if (!touch) return

    const upward = touch.clientY > touchStartY
    touchStartY = touch.clientY
    markUserScroll(upward)
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return

    const key = event.key
    if (!UP_KEYS.has(key) && !DOWN_KEYS.has(key)) return

    markUserScroll(UP_KEYS.has(key))
  }

  function detachUserInputListeners() {
    const element = observedContainer
    if (!element) return

    element.removeEventListener('wheel', handleWheel)
    element.removeEventListener('touchstart', handleTouchStart)
    element.removeEventListener('touchmove', handleTouchMove)
    element.removeEventListener('keydown', handleKeydown)
    observedContainer = null
  }

  function attachUserInputListeners() {
    const element = scrollContainerRef.value
    if (!element) {
      detachUserInputListeners()
      return
    }
    if (element === observedContainer) return

    detachUserInputListeners()
    observedContainer = element
    programmaticScroll = false
    lastScrollTop = element.scrollTop

    element.addEventListener('wheel', handleWheel, { passive: true })
    element.addEventListener('touchstart', handleTouchStart, { passive: true })
    element.addEventListener('touchmove', handleTouchMove, { passive: true })
    element.addEventListener('keydown', handleKeydown)
  }

  function disconnectObservers() {
    resizeObserver?.disconnect()
    resizeObserver = null
    mutationObserver?.disconnect()
    mutationObserver = null
    observedContent = null
  }

  function observeCurrentContent() {
    const element = contentRef.value
    if (!element) {
      if (resizeObserver && observedContent) {
        resizeObserver.unobserve(observedContent)
      }
      mutationObserver?.disconnect()
      observedContent = null
      return
    }
    if (element === observedContent) return

    if (resizeObserver) {
      if (observedContent) resizeObserver.unobserve(observedContent)
      observedContent = element
      resizeObserver.observe(element)
      return
    }

    if (mutationObserver) {
      mutationObserver.disconnect()
      observedContent = element
      mutationObserver.observe(element, {
        childList: true,
        subtree: true,
        characterData: true,
      })
    }
  }

  function ensureObservers() {
    if (!resizeObserver && !mutationObserver) {
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(handleContentResize)
      } else if (typeof MutationObserver !== 'undefined') {
        mutationObserver = new MutationObserver(handleContentResize)
      }
    }

    observeCurrentContent()
  }

  watch(contentRef, ensureObservers, { flush: 'post' })
  watch(scrollContainerRef, attachUserInputListeners, { flush: 'post' })

  onMounted(() => {
    attachUserInputListeners()
    ensureObservers()
    void nextTick(() => {
      scrollToBottom('auto')
    })
  })

  onBeforeUnmount(() => {
    detachUserInputListeners()
    disconnectObservers()
    programmaticScroll = false
  })

  return {
    scrollContainerRef,
    contentRef,
    showScrollToBottom,
    scrollToBottom,
    handleScroll,
  }
}
