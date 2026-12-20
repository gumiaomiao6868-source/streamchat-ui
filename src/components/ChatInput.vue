<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  AlertCircle,
  ArrowUp,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Square,
  X,
} from 'lucide-vue-next'
import { useChatStore } from '../stores/chat'
import { formatFileSize } from '../types/chat'

const MAX_TEXTAREA_HEIGHT = 200
const FILE_ACCEPT =
  'image/png,image/jpeg,image/webp,image/gif,.pdf,.txt,.md,.json,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip'

const store = useChatStore()
const text = computed({
  get: () => store.draftText,
  set: (value: string) => {
    store.draftText = value
  },
})
const textarea = ref<HTMLTextAreaElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const isComposing = ref(false)

const canSend = computed(
  () => text.value.trim().length > 0 || store.draftAttachments.length > 0,
)

function resize() {
  const element = textarea.value
  if (!element) return
  element.style.height = 'auto'
  element.style.height = `${Math.min(element.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
}

watch(text, resize, { flush: 'post' })

function submit() {
  if (store.isStreaming || !canSend.value) return
  store.sendMessage(text.value)
}

function handlePrimaryAction() {
  if (store.isStreaming) {
    store.stopGeneration()
    return
  }
  submit()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey) return
  if (isComposing.value || event.isComposing || event.keyCode === 229) return
  if (store.isStreaming || !canSend.value) return

  event.preventDefault()
  submit()
}

function handleCompositionStart() {
  isComposing.value = true
}

function handleCompositionEnd() {
  isComposing.value = false
}

function openFilePicker() {
  fileInput.value?.click()
}

function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])

  if (files.length > 0) {
    store.addDraftAttachments(files)
  }
  input.value = ''
}
</script>

<template>
  <div
    class="shrink-0 px-4 pt-3 sm:px-6"
    style="padding-bottom: calc(0.75rem + env(safe-area-inset-bottom))"
  >
    <div class="mx-auto w-full max-w-3xl">
      <div
        class="composer rounded-bubble border border-line bg-input shadow-sm transition-colors"
      >
        <!-- 草稿附件预览 -->
        <div
          v-if="store.draftAttachments.length > 0"
          class="flex flex-wrap gap-2.5 px-4 pt-3.5"
        >
          <div
            v-for="attachment in store.draftAttachments"
            :key="attachment.id"
            class="relative"
          >
            <a
              v-if="attachment.type === 'image' && attachment.url"
              :href="attachment.url"
              target="_blank"
              rel="noopener noreferrer"
              class="block"
              :title="attachment.name"
              :aria-label="`查看图片 ${attachment.name}`"
            >
              <img
                :src="attachment.url"
                :alt="attachment.name"
                class="size-16 rounded-control border border-line object-cover shadow-sm"
              />
            </a>
            <div
              v-else
              class="flex h-16 max-w-[220px] items-center gap-2 rounded-control border border-line bg-canvas px-2.5"
            >
              <ImageIcon
                v-if="attachment.type === 'image'"
                class="size-4 shrink-0 text-muted"
                aria-hidden="true"
              />
              <FileText
                v-else
                class="size-4 shrink-0 text-muted"
                aria-hidden="true"
              />
              <div class="min-w-0">
                <p class="truncate text-xs font-medium text-ink" :title="attachment.name">
                  {{ attachment.name }}
                </p>
                <p class="text-[10px] text-muted">{{ formatFileSize(attachment.size) }}</p>
              </div>
            </div>

            <button
              type="button"
              class="absolute -right-2.5 -top-2.5 inline-flex size-10 items-center justify-center rounded-full border border-line bg-canvas text-muted shadow-sm transition-colors hover:bg-hover hover:text-ink active:bg-hover/80"
              :aria-label="`移除附件 ${attachment.name}`"
              :title="`移除附件 ${attachment.name}`"
              @click="store.removeDraftAttachment(attachment.id)"
            >
              <X class="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <textarea
          ref="textarea"
          v-model="text"
          rows="1"
          placeholder="给 StreamChat 发送消息…"
          class="block max-h-[200px] w-full resize-none overflow-y-auto bg-transparent px-4 pb-0.5 pt-3.5 text-base leading-6 text-ink placeholder:text-muted focus:outline-none"
          aria-label="消息输入框"
          @keydown="handleKeydown"
          @compositionstart="handleCompositionStart"
          @compositionend="handleCompositionEnd"
        />

        <div class="flex items-center justify-between px-2.5 pb-2.5 pt-1.5">
          <button
            type="button"
            class="inline-flex size-11 items-center justify-center rounded-control text-muted transition-colors hover:bg-hover hover:text-ink active:bg-hover/80 sm:size-9"
            aria-label="添加附件"
            title="添加图片或文件"
            @click="openFilePicker"
          >
            <Paperclip class="size-5" aria-hidden="true" />
          </button>

          <input
            ref="fileInput"
            type="file"
            class="hidden"
            multiple
            :accept="FILE_ACCEPT"
            @change="handleFileChange"
          />

          <button
            type="button"
            class="inline-flex size-11 items-center justify-center rounded-full bg-accent text-accent-contrast shadow-sm transition-opacity hover:opacity-90 active:opacity-80 disabled:bg-hover disabled:text-muted disabled:shadow-none"
            :disabled="!store.isStreaming && !canSend"
            :aria-label="store.isStreaming ? '停止生成' : '发送消息'"
            :title="store.isStreaming ? '停止生成' : '发送消息'"
            @click="handlePrimaryAction"
          >
            <Square
              v-if="store.isStreaming"
              class="size-4 fill-current"
              aria-hidden="true"
            />
            <ArrowUp v-else class="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <!-- 附件校验错误 -->
      <ul
        v-if="store.attachmentRejections.length > 0"
        class="mt-2 space-y-1 rounded-control border border-danger-border bg-danger-soft px-3 py-2 text-xs leading-5 text-danger"
        role="alert"
      >
        <li
          v-for="(rejection, index) in store.attachmentRejections"
          :key="`${rejection.fileName}-${index}`"
          class="flex items-start gap-1.5"
        >
          <AlertCircle class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span class="min-w-0 break-words">
            {{ rejection.fileName }}：{{ rejection.reason }}
          </span>
        </li>
        <li class="flex justify-end">
          <button
            type="button"
            class="rounded px-2 py-1 text-[11px] font-medium underline-offset-2 hover:underline"
            @click="store.clearAttachmentRejections()"
          >
            关闭提示
          </button>
        </li>
      </ul>

      <p class="mt-2 min-h-4 text-center text-[11px] leading-4 text-muted">
        本地 Mock 演示 · Enter 发送，Shift + Enter 换行
      </p>
    </div>
  </div>
</template>
