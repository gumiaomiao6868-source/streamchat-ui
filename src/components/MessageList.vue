<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import {
  ArrowDown,
  Code2,
  FileText,
  Layers,
  Lightbulb,
  Sparkles,
} from 'lucide-vue-next'
import { useAutoScroll } from '../composables/useAutoScroll'
import type { ChatMessage } from '../types/chat'
import MessageItem from './MessageItem.vue'

const props = defineProps<{
  messages: ChatMessage[]
  isStreaming: boolean
  canRegenerate: boolean
}>()

const emit = defineEmits<{
  suggest: [text: string]
  regenerate: []
}>()

const liveAnnouncement = ref('')

const {
  scrollContainerRef,
  contentRef,
  showScrollToBottom,
  scrollToBottom,
  handleScroll,
} = useAutoScroll()

const suggestions = [
  {
    icon: Layers,
    title: 'Vue 响应式原理',
    hint: '解释 Proxy 依赖收集与触发过程',
    prompt: '请解释 Vue 3 的响应式原理，并给出一个简单示例。',
  },
  {
    icon: Code2,
    title: 'JavaScript 防抖',
    hint: '手写一个带类型说明的防抖函数',
    prompt: '用 JavaScript 写一个防抖函数，并解释实现思路。',
  },
  {
    icon: Lightbulb,
    title: 'CSS Grid 布局',
    hint: '实现一个响应式卡片网格',
    prompt: '用 CSS Grid 实现一个响应式卡片布局。',
  },
  {
    icon: FileText,
    title: '状态管理对比',
    hint: 'Pinia、Vuex 与 composable 怎么选',
    prompt: '对比 Pinia、Vuex 和纯 composable 的适用场景。',
  },
]

type CopyFeedbackState = 'success' | 'error'

function setContentRef(element: Element | ComponentPublicInstance | null) {
  contentRef.value = element instanceof HTMLElement ? element : null
}

const copyFeedbackTimers = new Map<HTMLButtonElement, number>()

function setCopyFeedback(
  button: HTMLButtonElement,
  text: string,
  state: CopyFeedbackState,
) {
  const label = button.querySelector<HTMLElement>('.code-copy-label')
  if (!label) return

  const existingTimer = copyFeedbackTimers.get(button)
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer)
  }

  label.textContent = text
  button.dataset.copyState = state
  button.setAttribute('aria-label', text)

  const timer = window.setTimeout(() => {
    label.textContent = '复制'
    button.removeAttribute('data-copy-state')
    button.setAttribute('aria-label', '复制代码')
    copyFeedbackTimers.delete(button)
  }, state === 'success' ? 1600 : 2200)

  copyFeedbackTimers.set(button, timer)
}

async function handleContentClick(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Element)) return

  const button = target.closest<HTMLButtonElement>('[data-code-copy]')
  if (!button || !scrollContainerRef.value?.contains(button)) return

  event.preventDefault()

  const codeElement = button.closest('.code-block')?.querySelector('code')
  if (!codeElement) return

  const code = codeElement.textContent ?? ''

  try {
    if (!navigator.clipboard?.writeText) {
      throw new Error('Clipboard API is unavailable.')
    }

    await navigator.clipboard.writeText(code)
    setCopyFeedback(button, '已复制', 'success')
  } catch {
    setCopyFeedback(button, '复制失败', 'error')
  }
}

watch(
  () => [props.messages, props.messages.length, props.messages.at(-1)?.id] as const,
  () => {
    void nextTick(() => {
      scrollToBottom('auto')
    })
  },
  { flush: 'post' },
)

watch(
  () => {
    const lastMessage = props.messages.at(-1)
    return lastMessage
      ? {
          id: lastMessage.id,
          role: lastMessage.role,
          status: lastMessage.status,
        }
      : null
  },
  (current, previous) => {
    if (
      !current ||
      !previous ||
      current.id !== previous.id ||
      current.role !== 'assistant' ||
      current.status === previous.status
    ) {
      return
    }

    if (current.status === 'done') liveAnnouncement.value = 'StreamChat 回复完成'
    else if (current.status === 'stopped')
      liveAnnouncement.value = 'StreamChat 已停止生成'
    else if (current.status === 'error')
      liveAnnouncement.value = 'StreamChat 生成失败'
  },
  { flush: 'post' },
)

onBeforeUnmount(() => {
  for (const timer of copyFeedbackTimers.values()) {
    window.clearTimeout(timer)
  }
  copyFeedbackTimers.clear()
})
</script>

<template>
  <div class="relative min-h-0 flex-1">
    <p class="sr-only" aria-live="polite" aria-atomic="true">
      {{ liveAnnouncement }}
    </p>
    <div
      ref="scrollContainerRef"
      class="scroll-area h-full overflow-y-auto"
      role="region"
      aria-label="聊天记录"
      tabindex="0"
      @scroll="handleScroll"
      @click="handleContentClick"
    >
      <div :ref="setContentRef" class="flex min-h-full flex-col">
        <!-- 空会话：欢迎界面 + 可发送的推荐问题 -->
        <section
          v-if="messages.length === 0"
          class="flex flex-1 flex-col items-center justify-center px-4 py-8 text-center sm:py-14"
          aria-labelledby="welcome-title"
        >
          <div class="flex w-full max-w-2xl flex-col items-center">
            <div
              class="flex size-14 items-center justify-center rounded-2xl bg-accent/10 text-accent ring-1 ring-accent/15"
            >
              <Sparkles class="size-7" aria-hidden="true" />
            </div>

            <h2
              id="welcome-title"
              class="mt-6 text-[26px] font-semibold leading-tight tracking-[-0.02em] sm:text-[30px]"
            >
              你有什么想了解的？
            </h2>
            <p class="mt-2.5 max-w-[30rem] text-sm leading-6 text-muted sm:text-[15px] sm:leading-7">
              我可以解释代码、梳理概念、分析问题。下面是一些常见的提问方向。
            </p>

            <div class="mt-8 grid w-full gap-3 sm:mt-9 sm:grid-cols-2">
              <button
                v-for="suggestion in suggestions"
                :key="suggestion.title"
                type="button"
                class="group flex h-full items-start gap-3 rounded-card border border-line bg-canvas px-4 py-4 text-left transition-colors duration-150 hover:border-accent/25 hover:bg-hover/70 active:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="isStreaming"
                @click="emit('suggest', suggestion.prompt)"
              >
                <span
                  class="flex size-9 shrink-0 items-center justify-center rounded-control border border-line/80 bg-canvas text-muted transition-colors duration-150 group-hover:border-accent/20 group-hover:bg-accent/5 group-hover:text-accent"
                >
                  <component :is="suggestion.icon" class="size-4" aria-hidden="true" />
                </span>
                <div class="min-w-0 pt-0.5">
                  <p class="text-[13.5px] font-medium tracking-[-0.005em]">{{ suggestion.title }}</p>
                  <p class="mt-1 text-xs leading-5 text-muted">{{ suggestion.hint }}</p>
                </div>
              </button>
            </div>
          </div>
        </section>

        <!-- 会话消息 -->
        <div v-else class="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:space-y-8 sm:px-6 sm:py-8">
          <MessageItem
            v-for="(message, index) in messages"
            :key="message.id"
            :message="message"
            :can-regenerate="canRegenerate && index === messages.length - 1"
            @regenerate="emit('regenerate')"
          />
        </div>
      </div>
    </div>

    <button
      v-if="showScrollToBottom"
      type="button"
      class="absolute bottom-4 right-4 z-10 inline-flex size-10 items-center justify-center rounded-full border border-line bg-canvas/95 text-ink shadow-md backdrop-blur-sm transition-colors hover:bg-hover active:bg-hover/80"
      aria-label="回到底部"
      title="回到底部"
      @click="scrollToBottom('smooth')"
    >
      <ArrowDown class="size-4" aria-hidden="true" />
    </button>
  </div>
</template>
