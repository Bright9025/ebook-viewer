<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { BookGroup } from '@shared/types'
import AppIcon from './AppIcon.vue'
import { errorMessage, toast } from '../lib/toast'
import { useAppStore } from '../stores/app'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const store = useAppStore()
const newName = ref('')
const creating = ref(false)
const newNameError = ref('')
const newInput = ref<HTMLInputElement | null>(null)
const editingId = ref('')
const editingName = ref('')
const pendingDelete = ref('')

function cleanError(error: unknown): string {
  return errorMessage(error)
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
}

function countFor(groupId: string): number {
  return store.books.filter((book) => book.groupIds.includes(groupId)).length
}

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    newName.value = ''
    newNameError.value = ''
    editingId.value = ''
    pendingDelete.value = ''
    await nextTick()
    newInput.value?.focus()
  }
)

async function createGroup(): Promise<void> {
  const name = newName.value.trim()
  if (!name || creating.value) return
  creating.value = true
  newNameError.value = ''
  try {
    const group = await store.createGroup(name)
    newName.value = ''
    toast(`已创建分组「${group.name}」`, 'success')
    await nextTick()
    newInput.value?.focus()
  } catch (error) {
    newNameError.value = cleanError(error)
  } finally {
    creating.value = false
  }
}

async function startEdit(group: BookGroup): Promise<void> {
  pendingDelete.value = ''
  editingId.value = group.id
  editingName.value = group.name
  await nextTick()
  const input = document.querySelector<HTMLInputElement>('.group-edit-input input')
  input?.focus()
  input?.select()
}

async function saveEdit(group: BookGroup): Promise<void> {
  if (editingId.value !== group.id) return
  const name = editingName.value.trim()
  if (!name || name === group.name) {
    editingId.value = ''
    return
  }
  try {
    await store.renameGroup(group.id, name)
    editingId.value = ''
    toast(`分组已改名为「${name}」`, 'success')
  } catch (error) {
    toast(cleanError(error), 'error')
  }
}

async function removeGroup(group: BookGroup): Promise<void> {
  try {
    await store.removeGroup(group.id)
    pendingDelete.value = ''
    toast(`已删除分组「${group.name}」，书籍已移回未分组`)
  } catch (error) {
    toast(cleanError(error), 'error')
  }
}
</script>

<template>
  <Transition name="fade">
    <div v-if="open" class="group-backdrop" @click.self="emit('close')">
      <section class="group-dialog" role="dialog" aria-modal="true" aria-label="管理分组">
        <header class="group-head">
          <div>
            <p class="group-eyebrow">BOOKSHELF GROUPS</p>
            <h2>管理分组</h2>
          </div>
          <button class="group-close" type="button" title="关闭" @click="emit('close')">
            <AppIcon name="close" :size="16" />
          </button>
        </header>
        <p class="group-desc">给书分类整理。删除分组只会把书移回「未分组」，不会删除任何书籍。</p>

        <form class="group-create" @submit.prevent="createGroup">
          <div class="group-input-wrap">
            <AppIcon name="folder" :size="15" />
            <input
              ref="newInput"
              v-model="newName"
              type="text"
              maxlength="24"
              placeholder="新建分组，例如：读书计划"
              spellcheck="false"
              @input="newNameError = ''"
            />
          </div>
          <button class="group-create-button" type="submit" :disabled="!newName.trim() || creating">
            <AppIcon name="plus" :size="14" />
            {{ creating ? '创建中…' : '创建' }}
          </button>
        </form>
        <p v-if="newNameError" class="group-error">{{ newNameError }}</p>

        <div class="group-list">
          <div v-if="!store.groups.length" class="group-empty">
            <span class="group-empty-icon"><AppIcon name="folder" :size="24" :stroke="1.3" /></span>
            <strong>还没有分组</strong>
            <span>先创建一个分组，再到书的「···」菜单里把书移进去。</span>
          </div>
          <div v-for="group in store.groups" :key="group.id" class="group-row">
            <template v-if="editingId === group.id">
              <div class="group-input-wrap group-edit-input">
                <input
                  v-model="editingName"
                  type="text"
                  maxlength="24"
                  aria-label="分组名称"
                  @keydown.enter.prevent="saveEdit(group)"
                  @keydown.esc.prevent="editingId = ''"
                />
              </div>
              <div class="group-row-actions">
                <button class="group-save" type="button" title="保存名称" @click="saveEdit(group)">
                  <AppIcon name="check" :size="14" />
                </button>
                <button type="button" title="取消改名" @click="editingId = ''">
                  <AppIcon name="close" :size="14" />
                </button>
              </div>
            </template>
            <template v-else>
              <span class="group-row-icon"><AppIcon name="folder" :size="15" /></span>
              <div class="group-row-copy">
                <strong>{{ group.name }}</strong>
                <small>{{ countFor(group.id) }} 本书</small>
              </div>
              <div class="group-row-actions">
                <template v-if="pendingDelete === group.id">
                  <span class="group-confirm-text">删除？</span>
                  <button class="group-danger" type="button" @click="removeGroup(group)">确认</button>
                  <button type="button" @click="pendingDelete = ''">取消</button>
                </template>
                <template v-else>
                  <button type="button" title="重命名" @click="startEdit(group)">
                    <AppIcon name="note" :size="14" />
                  </button>
                  <button class="group-delete" type="button" title="删除分组" @click="pendingDelete = group.id">
                    <AppIcon name="trash" :size="14" />
                  </button>
                </template>
              </div>
            </template>
          </div>
        </div>

        <footer class="group-foot">
          <button class="group-done" type="button" @click="emit('close')">完成</button>
        </footer>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.group-backdrop {
  position: fixed;
  inset: 0;
  z-index: 360;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(20, 18, 14, 0.34);
  backdrop-filter: blur(7px);
}

.group-dialog {
  width: min(500px, 94vw);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  padding: 26px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  box-shadow: var(--shadow-lg);
}

.group-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
}

.group-eyebrow {
  margin: 0 0 7px;
  color: var(--accent);
  font-size: 9px;
  letter-spacing: 0.18em;
}

.group-head h2 {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-display, Georgia, serif);
  font-size: 25px;
  font-weight: 600;
}

.group-close {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  color: var(--muted);
}

.group-close:hover {
  background: var(--accent-soft);
  color: var(--ink);
}

.group-desc {
  margin: 10px 0 16px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.7;
}

.group-create {
  display: flex;
  gap: 8px;
}

.group-input-wrap {
  flex: 1;
  min-width: 0;
  height: 36px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 11px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg-deep);
  color: var(--muted);
}

.group-input-wrap:focus-within {
  border-color: var(--accent);
}

.group-input-wrap input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ink);
  font-size: 12px;
}

.group-input-wrap input::placeholder {
  color: var(--muted);
}

.group-create-button {
  height: 36px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 13px;
  border-radius: 8px;
  background: var(--accent);
  color: var(--accent-ink, #fffaf2);
  font-size: 11.5px;
}

.group-create-button:disabled {
  opacity: 0.55;
}

.group-error {
  margin: 7px 0 0;
  color: var(--danger, #a14f45);
  font-size: 10.5px;
}

.group-list {
  margin-top: 16px;
  overflow-y: auto;
  max-height: 310px;
}

.group-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 26px 12px;
  color: var(--muted);
  font-size: 11px;
  text-align: center;
}

.group-empty strong {
  color: var(--ink-soft);
  font-size: 12px;
}

.group-empty-icon {
  width: 46px;
  height: 46px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent);
}

.group-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--line);
}

.group-row:last-child {
  border-bottom: 0;
}

.group-row-icon {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent);
}

.group-row-copy {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}

.group-row-copy strong {
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.group-row-copy small {
  color: var(--muted);
  font-size: 10px;
}

.group-row-actions {
  display: flex;
  align-items: center;
  gap: 3px;
  flex: none;
}

.group-row-actions button {
  min-width: 28px;
  height: 28px;
  display: inline-grid;
  place-items: center;
  padding: 0 6px;
  border-radius: 7px;
  color: var(--muted);
  font-size: 10.5px;
}

.group-row-actions button:hover {
  background: var(--accent-soft);
  color: var(--ink);
}

.group-row-actions .group-delete:hover,
.group-row-actions .group-danger {
  color: var(--danger, #a14f45);
}

.group-confirm-text {
  color: var(--muted);
  font-size: 10px;
}

.group-row-actions .group-danger {
  background: var(--accent-soft);
}

.group-edit-input {
  height: 32px;
  background: var(--surface);
}

.group-foot {
  display: flex;
  justify-content: flex-end;
  margin-top: 18px;
}

.group-done {
  height: 32px;
  padding: 0 16px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--ink-soft);
  font-size: 11px;
}

.group-done:hover {
  border-color: var(--accent);
  color: var(--ink);
}
</style>
