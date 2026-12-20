<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Loader2,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-vue-next'
import type { Conversation } from '../types/chat'

const props = defineProps<{
  conversations: Conversation[]
  activeId: string | null
  streamingIds: string[]
  theme: 'light' | 'dark'
}>()

const emit = defineEmits<{
  close: []
  newChat: []
  select: [id: string]
  delete: [id: string]
  toggleTheme: []
  collapse: []
}>()

const pendingDeleteId = ref<string | null>(null)
const query = ref('')
const streamingIdSet = computed(() => new Set(props.streamingIds))

const normalizedQuery = computed(() => query.value.trim().toLowerCase())
const filteredConversations = computed(() => {
  if (!normalizedQuery.value) return props.conversations
  return props.conversations.filter((conversation) =>
    conversation.title.toLowerCase().includes(normalizedQuery.value),
  )
})

watch(query, () => {
  pendingDeleteId.value = null
})

function clearSearch() {
  query.value = ''
}

function handleNewChat() {
  query.value = ''
  pendingDeleteId.value = null
  emit('newChat')
}

function requestDelete(id: string) {
  pendingDeleteId.value = id
}

function cancelDelete() {
  pendingDeleteId.value = null
}

function confirmDelete(id: string) {
  pendingDeleteId.value = null
  emit('delete', id)
}
</script>

<template>
  <aside class="flex h-full flex-col">
    <!-- 品牌区 -->
    <div class="flex h-14 shrink-0 items-center gap-2.5 px-3.5">
      <div
        class="flex size-8 shrink-0 items-center justify-center rounded-control bg-accent text-accent-contrast shadow-[0_1px_2px_rgba(16,163,127,0.25)]"
      >
        <Sparkles class="size-4" aria-hidden="true" />
      </div>
      <p class="min-w-0 flex-1 truncate text-sm font-semibold tracking-[-0.01em]">
        StreamChat UI
      </p>

      <button
        type="button"
        class="hidden size-9 items-center justify-center rounded-control text-muted transition-colors hover:bg-hover hover:text-ink lg:inline-flex"
        aria-label="收起会话列表"
        title="收起会话列表"
        @click="emit('collapse')"
      >
        <PanelLeftClose class="size-[18px]" />
      </button>

      <button
        data-sidebar-close
        type="button"
        class="inline-flex size-11 items-center justify-center rounded-control text-muted transition-colors hover:bg-hover hover:text-ink lg:hidden"
        aria-label="关闭会话列表"
        @click="emit('close')"
      >
        <X class="size-[18px]" />
      </button>
    </div>

    <!-- 新建与搜索入口 -->
    <div class="px-2.5 pb-2">
      <button
        type="button"
        class="flex h-10 w-full items-center gap-2.5 rounded-control px-2.5 text-[13px] font-medium text-ink transition-colors hover:bg-hover active:bg-hover/80"
        @click="handleNewChat"
      >
        <span
          class="flex size-6 shrink-0 items-center justify-center rounded-md border border-line/80 bg-canvas"
        >
          <Plus class="size-3.5" aria-hidden="true" />
        </span>
        新建对话
      </button>

      <div class="relative mt-1" role="search">
        <Search
          class="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted/80"
          aria-hidden="true"
        />
        <input
          v-model="query"
          type="text"
          inputmode="search"
          autocomplete="off"
          spellcheck="false"
          placeholder="搜索对话"
          aria-label="搜索对话"
          class="h-10 w-full rounded-control border border-line/80 bg-canvas pl-9 pr-10 text-[13px] text-ink outline-none transition-colors placeholder:text-muted focus:border-accent/45 focus:ring-2 focus:ring-accent/10"
        />
        <button
          v-if="query"
          type="button"
          class="absolute right-0.5 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-ink"
          aria-label="清除搜索"
          title="清除搜索"
          @click="clearSearch"
        >
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- 最近对话 -->
    <nav class="scroll-area min-h-0 flex-1 overflow-y-auto px-2.5 py-2" aria-label="会话列表">
      <p
        class="px-2 pb-2 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted"
        aria-live="polite"
      >
        {{ normalizedQuery ? `搜索结果 · ${filteredConversations.length}` : '最近对话' }}
      </p>

      <ul class="space-y-0.5">
        <li v-for="conversation in filteredConversations" :key="conversation.id">
          <div
            v-if="pendingDeleteId === conversation.id"
            class="rounded-control border border-danger-border bg-danger-soft px-2.5 py-2.5"
          >
            <p class="truncate text-xs text-danger" :title="conversation.title">
              删除「{{ conversation.title }}」？
            </p>
            <div class="mt-2 flex gap-2">
              <button
                type="button"
                class="flex-1 rounded-md bg-danger-solid px-2 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 active:opacity-80"
                @click="confirmDelete(conversation.id)"
              >
                删除
              </button>
              <button
                type="button"
                class="flex-1 rounded-md border border-line px-2 py-1.5 text-xs text-ink transition-colors hover:bg-hover"
                @click="cancelDelete"
              >
                取消
              </button>
            </div>
          </div>

          <div v-else class="group flex items-center gap-1">
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-[13px] transition-colors"
              :class="
                conversation.id === activeId
                  ? 'bg-hover font-medium text-ink'
                  : 'text-muted hover:bg-hover hover:text-ink'
              "
              :aria-current="conversation.id === activeId ? 'page' : undefined"
              @click="emit('select', conversation.id)"
            >
              <MessagesSquare class="size-4 shrink-0 opacity-60" aria-hidden="true" />
              <span class="truncate">{{ conversation.title }}</span>
              <Loader2
                v-if="streamingIdSet.has(conversation.id)"
                class="ml-auto size-3.5 shrink-0 animate-spin text-accent"
                aria-hidden="true"
              />
              <span v-if="streamingIdSet.has(conversation.id)" class="sr-only">
                正在生成
              </span>
            </button>

            <button
              type="button"
              class="inline-flex size-10 shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-hover hover:text-danger lg:size-8 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
              :aria-label="`删除会话：${conversation.title}`"
              :title="`删除会话：${conversation.title}`"
              @click="requestDelete(conversation.id)"
            >
              <Trash2 class="size-[15px]" aria-hidden="true" />
            </button>
          </div>
        </li>
      </ul>

      <div
        v-if="conversations.length === 0"
        class="mx-1 mt-1 rounded-control border border-dashed border-line px-3 py-4 text-center"
      >
        <p class="text-xs font-medium text-muted">还没有对话</p>
        <p class="mt-1 text-[11px] leading-4 text-muted">点击上方「新建对话」开始</p>
      </div>

      <div
        v-else-if="filteredConversations.length === 0"
        class="mx-1 mt-1 rounded-control border border-dashed border-line px-3 py-5 text-center"
      >
        <p class="text-xs font-medium text-muted">没有找到相关对话</p>
        <p class="mt-1 text-[11px] leading-4 text-muted">试试其他关键词</p>
        <button
          type="button"
          class="mt-2 text-[11px] font-medium text-accent-text underline-offset-2 hover:underline"
          @click="clearSearch"
        >
          清除搜索
        </button>
      </div>
    </nav>

    <!-- 主题切换与用户信息 -->
    <div class="shrink-0 border-t border-line px-2.5 py-2.5">
      <button
        type="button"
        class="flex h-10 w-full items-center gap-2.5 rounded-control px-2.5 text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink"
        :title="theme === 'light' ? '切换到深色模式' : '切换到浅色模式'"
        :aria-label="theme === 'light' ? '切换到深色模式' : '切换到浅色模式'"
        @click="emit('toggleTheme')"
      >
        <Moon v-if="theme === 'light'" class="size-4 shrink-0" aria-hidden="true" />
        <Sun v-else class="size-4 shrink-0" aria-hidden="true" />
        <span>{{ theme === 'light' ? '深色模式' : '浅色模式' }}</span>
      </button>

      <div
        class="mt-1 flex items-center gap-2.5 rounded-control px-2.5 py-2"
        aria-label="当前用户：林知远，演示账号"
      >
        <div
          class="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-contrast"
          aria-hidden="true"
        >
          林
        </div>
        <div class="min-w-0 flex-1">
          <p class="truncate text-[13px] font-medium text-ink">林知远</p>
          <p class="truncate text-[11px] text-muted">演示账号</p>
        </div>
      </div>
    </div>
  </aside>
</template>
