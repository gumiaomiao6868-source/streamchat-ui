import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const CHAT_STORAGE_KEY = 'streamchat-ui:chat-state'

async function openFreshApp(page: Page) {
  await page.goto('/')
  await page.evaluate(() => window.localStorage.clear())
  await page.reload()
  await expect(page.getByLabel('消息输入框')).toBeVisible()
}

async function sendPrompt(page: Page, text: string) {
  const input = page.getByLabel('消息输入框')
  await input.fill(text)
  await input.press('Enter')
}

async function readStoredState(page: Page) {
  return page.evaluate((storageKey) => {
    const raw = window.localStorage.getItem(storageKey)
    return raw ? JSON.parse(raw) : null
  }, CHAT_STORAGE_KEY)
}

test('不同会话可以并发生成，停止操作只影响当前会话', async ({ page }) => {
  await openFreshApp(page)

  await sendPrompt(page, '请解释 Vue 3 响应式原理')
  await expect(
    page.getByRole('button', { name: '停止生成' }),
  ).toBeVisible()

  await page.getByRole('button', { name: '新建对话' }).click()
  await expect(page.getByLabel('消息输入框')).toBeEnabled()
  await sendPrompt(page, '用 JavaScript 写一个防抖函数')

  await expect(page.getByText('生成中 · 1 个后台任务')).toBeVisible()
  await page.getByRole('button', { name: '停止生成' }).click()

  await expect(page.getByText('1 个后台任务')).toBeVisible()
  await expect(page.getByText('已停止生成', { exact: true })).toBeVisible()

  await expect
    .poll(
      async () => {
        const state = await readStoredState(page)
        return state?.conversations.find(
          (conversation: { title: string }) =>
            conversation.title.includes('Vue 3'),
        )?.messages.at(-1)?.status
      },
      { timeout: 15_000 },
    )
    .toBe('done')

  const state = await readStoredState(page)
  const vueConversation = state.conversations.find(
    (conversation: { title: string }) =>
      conversation.title.includes('Vue 3'),
  )
  const jsConversation = state.conversations.find(
    (conversation: { title: string }) =>
      conversation.title.includes('JavaScript'),
  )

  expect(vueConversation.messages.at(-1).status).toBe('done')
  expect(vueConversation.messages.at(-1).content.length).toBeGreaterThan(100)
  expect(jsConversation.messages.at(-1).status).toBe('stopped')

  await page
    .getByRole('navigation', { name: '会话列表' })
    .getByRole('button', { name: /^请解释 Vue 3 响应式原理/ })
    .click()
  await expect(page.locator('.markdown-body')).toContainText('Vue 3 响应式原理')
  await expect(page.locator('.code-block')).toBeVisible()

  await page
    .getByRole('navigation', { name: '会话列表' })
    .getByRole('button', { name: /^用 JavaScript 写一个防抖函数/ })
    .click()
  await expect(page.getByText('已停止生成', { exact: true })).toBeVisible()
})

test('推荐问题保留用户草稿，不误发草稿附件', async ({ page }) => {
  await openFreshApp(page)

  const input = page.getByLabel('消息输入框')
  await input.fill('稍后继续发送的内容')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('draft file'),
  })
  await expect(page.getByText('notes.txt')).toBeVisible()

  await page
    .getByRole('button', { name: /Vue 响应式原理/ })
    .click()
  await expect(
    page.getByRole('button', { name: '停止生成' }),
  ).toBeVisible()

  const state = await readStoredState(page)
  const userMessage = state.conversations[0].messages[0]
  expect(userMessage.content).toContain('请解释 Vue 3 的响应式原理')
  expect(userMessage.attachments).toEqual([])
  await expect(input).toHaveValue('稍后继续发送的内容')
  await expect(page.getByText('notes.txt')).toBeVisible()

  await page.getByRole('button', { name: '停止生成' }).click()
})

test('显式主题选择跨刷新保留，并优先于系统深色偏好', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await openFreshApp(page)

  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  await page
    .getByRole('button', { name: '切换到浅色模式' })
    .click()
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)

  const savedTheme = await page.evaluate(() =>
    window.localStorage.getItem('streamchat-ui:theme'),
  )
  expect(savedTheme).toBe('light')

  await page.reload()
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  await expect(
    page.getByRole('button', { name: '切换到深色模式' }),
  ).toBeVisible()
})

test('切换会话会恢复各自未发送的文字与附件草稿', async ({ page }) => {
  await openFreshApp(page)

  await sendPrompt(page, '请解释 Vue 3 响应式原理')
  await expect(
    page.getByRole('button', { name: '停止生成' }),
  ).toBeVisible()
  await page.getByRole('button', { name: '停止生成' }).click()

  await page.getByRole('button', { name: '新建对话' }).click()
  const input = page.getByLabel('消息输入框')
  await input.fill('第二个会话的草稿')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'draft-second.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('second draft'),
  })
  await expect(page.getByText('draft-second.txt')).toBeVisible()

  const conversationList = page.getByRole('navigation', { name: '会话列表' })
  await conversationList
    .getByRole('button', { name: '请解释 Vue 3 响应式原理', exact: true })
    .click()
  await expect(input).toHaveValue('')
  await expect(page.getByText('draft-second.txt')).toHaveCount(0)

  await conversationList
    .getByRole('button', { name: '新对话', exact: true })
    .click()
  await expect(input).toHaveValue('第二个会话的草稿')
  await expect(page.getByText('draft-second.txt')).toBeVisible()
})

test('移动端抽屉正确管理焦点、背景隔离与 Escape 关闭', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openFreshApp(page)

  const menuButton = page.getByRole('button', { name: '打开会话列表' })
  const panel = page.locator('#chat-sidebar')
  const main = page.locator('main')

  await expect(menuButton).toHaveAttribute('aria-expanded', 'false')
  await expect
    .poll(() => panel.evaluate((element) => (element as HTMLElement).inert))
    .toBe(true)
  await expect(panel).toHaveAttribute('aria-hidden', 'true')

  await menuButton.focus()
  await menuButton.click()

  await expect(menuButton).toHaveAttribute('aria-expanded', 'true')
  await expect(panel).toHaveAttribute('role', 'dialog')
  await expect(panel).toHaveAttribute('aria-modal', 'true')
  await expect(panel).not.toHaveAttribute('aria-hidden', 'true')
  await expect
    .poll(() => main.evaluate((element) => (element as HTMLElement).inert))
    .toBe(true)
  await expect(
    page.getByRole('button', { name: '关闭会话列表' }),
  ).toBeFocused()

  await page.keyboard.press('Shift+Tab')
  expect(
    await panel.evaluate((element) =>
      element.contains(document.activeElement),
    ),
  ).toBe(true)

  await page.keyboard.press('Escape')
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false')
  await expect(menuButton).toBeFocused()
  await expect
    .poll(() => panel.evaluate((element) => (element as HTMLElement).inert))
    .toBe(true)
})
