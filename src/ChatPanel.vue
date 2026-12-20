<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Loader2, Menu, PanelLeftOpen } from 'lucide-vue-next'
import ChatSidebar from './components/ChatSidebar.vue'
import MessageList from './components/MessageList.vue'
import ChatInput from './components/ChatInput.vue'
import { useTheme } from './composables/useTheme'
import { useChatStore } from './stores/chat'

const store = useChatStore()
const { theme, toggleTheme } = useTheme()
const mobileSidebarOpen = ref(false)
const desktopSidebarCollapsed = ref(false)

const activeTitle = computed(() => store.activeConversation?.title ?? '新对话')
const streamingBadge = computed(() => {
  const active = store.isStreaming
  const background = store.backgroundStreamCount

  if (active && background > 0) return `生成中 · ${background} 个后台任务`
  if (active) return '生成中'
  if (background > 0) return `${background} 个后台任务`
  return ''
})
const streamingTitle = computed(() => {
  if (store.isStreaming) {
    return store.backgroundStreamCount > 0
      ? `当前会话正在生成，另有 ${store.backgroundStreamCount} 个会话在后台生成`
      : '当前会话正在生成'
  }
  return store.backgroundStreamCount > 0
    ? `${store.backgroundStreamCount} 个其他会话正在后台生成`
    : ''
})

function closeMobileSidebar() {
  mobileSidebarOpen.value = false
}

function handleNewChat() {
  store.openNewConversation()
  closeMobileSidebar()
}

function handleSelectConversation(id: string) {
  store.selectConversation(id)
  closeMobileSidebar()
}

function handleDeleteConversation(id: string) {
  store.deleteConversation(id)
}

function handleSuggest(text: string) {
  store.sendMessage(text, { consumeDraft: false })
}

function handleRegenerate() {
  store.regenerateLast()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    closeMobileSidebar()
  }
}

function handlePageHide() {
  store.flushPersistence()
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('pagehide', handlePageHide)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('pagehide', handlePageHide)
  store.stopAllGenerations()
  store.flushPersistence()
  store.clearDraft()
})
</script>

<template>
  <div class="flex h-dvh overflow-hidden bg-canvas text-ink">
    <!-- 移动端遮罩 -->
    <div
      v-if="mobileSidebarOpen"
      class="sidebar-backdrop fixed inset-0 z-30 bg-black/25 lg:hidden"
      aria-hidden="true"
      @click="closeMobileSidebar"
    />

    <!-- 会话侧栏：桌面端常驻，移动端抽屉 -->
    <div
      class="fixed inset-y-0 left-0 z-40 w-[272px] max-w-[85vw] shrink-0 border-r border-line bg-sidebar shadow-lg transition-transform duration-150 ease-out lg:static lg:z-auto lg:translate-x-0 lg:shadow-none"
      :class="[
        mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full',
        desktopSidebarCollapsed ? 'lg:hidden' : 'lg:block',
      ]"
    >
      <ChatSidebar
        :conversations="store.sortedConversations"
        :active-id="store.activeConversationId"
        :streaming-ids="store.streamingConversationIds"
        :theme="theme"
        @close="closeMobileSidebar"
        @new-chat="handleNewChat"
        @select="handleSelectConversation"
        @delete="handleDeleteConversation"
        @toggle-theme="toggleTheme"
        @collapse="desktopSidebarCollapsed = true"
      />
    </div>

    <!-- 聊天主区域 -->
    <main class="flex min-w-0 flex-1 flex-col bg-canvas">
      <header
        class="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-canvas px-3 sm:px-5"
      >
        <button
          type="button"
          class="inline-flex size-10 items-center justify-center rounded-control text-muted transition-colors hover:bg-hover hover:text-ink lg:hidden"
          aria-label="打开会话列表"
          @click="mobileSidebarOpen = true"
        >
          <Menu class="size-5" />
        </button>

        <button
          v-if="desktopSidebarCollapsed"
          type="button"
          class="hidden size-10 items-center justify-center rounded-control text-muted transition-colors hover:bg-hover hover:text-ink lg:inline-flex"
          aria-label="展开会话列表"
          @click="desktopSidebarCollapsed = false"
        >
          <PanelLeftOpen class="size-5" />
        </button>

        <h1 class="min-w-0 flex-1 truncate text-[13.5px] font-medium tracking-[-0.005em]">
          {{ activeTitle }}
        </h1>

        <span
          v-if="store.persistenceStatus === 'saving'"
          class="shrink-0 text-[10.5px] text-muted"
          role="status"
        >
          保存中
        </span>
        <span
          v-else-if="store.persistenceStatus === 'error'"
          class="shrink-0 rounded-full border border-danger-border bg-danger-soft px-2 py-1 text-[10.5px] leading-none text-danger"
          role="alert"
          :title="store.persistenceError ?? '本地存储不可用，刷新后可能无法恢复聊天记录'"
        >
          存储异常
        </span>
        <span
          v-else-if="store.persistenceWarning"
          class="shrink-0 rounded-full border border-line bg-hover px-2 py-1 text-[10.5px] leading-none text-muted"
          role="status"
          :title="store.persistenceWarning"
        >
          部分恢复
        </span>

        <button
          v-if="store.persistenceProtected"
          type="button"
          class="shrink-0 rounded-full px-2 py-1 text-[10.5px] text-danger underline-offset-2 hover:bg-danger-soft hover:underline"
          title="原始数据不会自动覆盖。点击后将放弃无法读取的旧数据，并用当前聊天状态重新保存。"
          aria-label="放弃无法读取的旧数据并用当前聊天状态重新保存"
          @click="store.resetPersistenceProtection()"
        >
          重置
        </button>

        <span
          v-if="store.isStreaming || store.backgroundStreamCount > 0"
          class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[10.5px] text-muted"
          :title="streamingTitle"
        >
          <Loader2 class="size-3 animate-spin" aria-hidden="true" />
          {{ streamingBadge }}
        </span>
      </header>

      <MessageList
        :messages="store.activeMessages"
        :is-streaming="store.isStreaming"
        :can-regenerate="store.canRegenerate"
        @suggest="handleSuggest"
        @regenerate="handleRegenerate"
      />
      <ChatInput />
    </main>
  </div>
</template>
