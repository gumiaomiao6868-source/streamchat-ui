<script setup lang="ts">
import { computed } from 'vue'
import {
  AlertCircle,
  CircleStop,
  FileText,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-vue-next'
import { useMarkdown } from '../composables/useMarkdown'
import { useStreamingBuffer } from '../composables/useStreamingBuffer'
import { formatFileSize } from '../types/chat'
import type { ChatAttachment, ChatMessage } from '../types/chat'

const props = defineProps<{
  message: ChatMessage
  canRegenerate: boolean
}>()

const emit = defineEmits<{
  regenerate: []
}>()

const { renderMarkdown } = useMarkdown()

const isUser = computed(() => props.message.role === 'user')

const {
  value: displayContent,
  isStreaming,
} = useStreamingBuffer(
  () => props.message.content,
  () => props.message.status === 'streaming',
)

const isThinking = computed(
  () =>
    !isUser.value &&
    props.message.status === 'pending' &&
    displayContent.value.length === 0,
)

const renderedMarkdown = computed(() => {
  if (isUser.value) return ''
  return renderMarkdown(displayContent.value, {
    highlight: !isStreaming.value,
  })
})

const imageAttachments = computed(() =>
  props.message.attachments.filter((attachment) => attachment.type === 'image'),
)
const fileAttachments = computed(() =>
  props.message.attachments.filter((attachment) => attachment.type === 'file'),
)

function fileTypeLabel(attachment: ChatAttachment): string {
  const dot = attachment.name.lastIndexOf('.')
  const extension =
    dot === -1 ? '' : attachment.name.slice(dot + 1).toUpperCase()
  return extension
    ? `${extension} · ${formatFileSize(attachment.size)}`
    : formatFileSize(attachment.size)
}
</script>

<template>
  <article
    class="flex gap-3 sm:gap-3.5"
    :class="isUser ? 'justify-end' : ''"
    :aria-label="isUser ? '你的消息' : 'StreamChat 的回复'"
  >
    <div
      v-if="!isUser"
      class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-accent-contrast shadow-sm"
    >
      <Sparkles class="size-4" aria-hidden="true" />
    </div>

    <div
      class="min-w-0"
      :class="
        isUser ? 'flex max-w-[min(40rem,100%)] flex-col items-end' : 'flex-1'
      "
    >
      <p v-if="!isUser" class="mb-1 text-[13px] font-semibold tracking-[-0.005em] text-ink">
        StreamChat
      </p>

      <div
        class="min-w-0 max-w-full"
        :class="isUser ? 'rounded-bubble rounded-tr-md bg-user-bubble px-4 py-2.5' : ''"
      >
        <!-- 附件 -->
        <div v-if="message.attachments.length > 0" class="mb-2.5 space-y-2">
          <div
            v-if="imageAttachments.length > 0"
            class="grid min-w-0 gap-2"
            :class="imageAttachments.length > 1 ? 'grid-cols-2' : 'grid-cols-1'"
          >
            <template v-for="attachment in imageAttachments" :key="attachment.id">
              <a
                v-if="attachment.url"
                :href="attachment.url"
                target="_blank"
                rel="noopener noreferrer"
                class="block min-w-0 overflow-hidden rounded-xl border border-line bg-canvas"
                :title="attachment.name"
                :aria-label="`查看图片 ${attachment.name}`"
              >
                <img
                  :src="attachment.url"
                  :alt="attachment.name"
                  class="h-36 w-full max-w-full object-cover"
                  loading="lazy"
                />
              </a>
              <div
                v-else
                class="flex h-36 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line bg-canvas text-muted"
              >
                <ImageIcon class="size-5" aria-hidden="true" />
                <span class="max-w-full truncate px-3 text-xs">{{ attachment.name }}</span>
                <span class="text-[10px]">刷新后不可预览</span>
              </div>
            </template>
          </div>

          <div v-if="fileAttachments.length > 0" class="space-y-2">
            <div
              v-for="attachment in fileAttachments"
              :key="attachment.id"
              class="flex min-w-0 items-center gap-2.5 rounded-control border border-line bg-canvas px-3 py-2"
            >
              <FileText class="size-4 shrink-0 text-muted" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-medium text-ink" :title="attachment.name">
                  {{ attachment.name }}
                </p>
                <p class="truncate text-xs text-muted" :title="attachment.mimeType">
                  {{ fileTypeLabel(attachment) }}
                </p>
              </div>
            </div>
          </div>
        </div>

        <!-- 思考中 -->
        <div
          v-if="isThinking"
          class="flex items-center gap-2 py-0.5 text-sm text-muted"
        >
          <Loader2 class="size-4 animate-spin" aria-hidden="true" />
          正在思考…
        </div>

        <!-- 正文：用户输入保持纯文本；AI 回复来自受控 Markdown 渲染器 -->
        <div
          v-if="isUser && message.content"
          class="whitespace-pre-wrap break-words text-[15px] leading-7 text-ink"
        >
          {{ message.content }}
        </div>
        <!-- html:false、代码转义、链接协议白名单，避免不可信内容进入 v-html -->
        <div
          v-else-if="displayContent"
          class="markdown-body min-w-0 max-w-full"
          :class="{ 'is-streaming': isStreaming }"
          v-html="renderedMarkdown"
        />

        <template v-if="!isUser">
          <p
            v-if="message.status === 'stopped'"
            class="mt-2 flex items-center gap-1.5 text-xs text-muted"
          >
            <CircleStop class="size-3.5" aria-hidden="true" />
            已停止生成
          </p>

          <div
            v-if="message.status === 'error'"
            class="mt-2 flex items-start gap-2 rounded-control border border-danger-border bg-danger-soft px-3 py-2 text-xs leading-5 text-danger"
            role="alert"
          >
            <AlertCircle class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span class="min-w-0 break-words">
              生成失败：{{ message.errorMessage || '请稍后重试。' }}
            </span>
          </div>

          <button
            v-if="canRegenerate"
            type="button"
            class="mt-2 inline-flex items-center gap-1.5 rounded-control px-2 py-1.5 text-xs text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            @click="emit('regenerate')"
          >
            <RefreshCw class="size-3.5" aria-hidden="true" />
            重新生成
          </button>
        </template>
      </div>
    </div>
  </article>
</template>
