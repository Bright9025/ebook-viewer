<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { errorMessage, toast } from '../lib/toast'
import { useAppStore } from '../stores/app'

const props = defineProps<{
  open: boolean
  bookIds: string[]
  title?: string
}>()

const emit = defineEmits<{
  close: []
  manage: []
}>()

const store = useAppStore()
const saving = ref(false)
const multiple = computed(() => store.settings.allowMultipleGroups)
const selectedBooks = computed(() =>
  props.bookIds.map((id) => store.books.find((book) => book.id === id)).filter((book): book is NonNullable<typeof book> => Boolean(book))
)

const uniformGroupId = computed<string | null | undefined>(() => {
  if (!props.bookIds.length) return null
  const first = selectedBooks.value[0]?.groupIds[0] ?? null
  return selectedBooks.value.every((book) => (book.groupIds[0] ?? null) === first) ? first : undefined
})

const noneSelected = computed(() => selectedBooks.value.length > 0 && selectedBooks.value.every((book) => book.groupIds.length === 0))
const nonePartial = computed(() => {
  const empty = selectedBooks.value.filter((book) => book.groupIds.length === 0).length
  return empty > 0 && empty < selectedBooks.value.length
})

function isSelected(groupId: string): boolean {
  return selectedBooks.value.length > 0 && selectedBooks.value.every((book) => book.groupIds.includes(groupId))
}

function isPartial(groupId: string): boolean {
  const count = selectedBooks.value.filter((book) => book.groupIds.includes(groupId)).length
  return count > 0 && count < selectedBooks.value.length
}

function countFor(groupId: string | null): number {
  return store.books.filter((book) =>
    groupId === null ? book.groupIds.length === 0 : book.groupIds.includes(groupId)
  ).length
}

function cleanError(error: unknown): string {
  return errorMessage(error)
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
}

async function choose(groupId: string | null): Promise<void> {
  if (saving.value || !props.bookIds.length) return
  saving.value = true
  try {
    const ids = [...props.bookIds]
    const count = ids.length
    if (multiple.value) {
      if (groupId === null) {
        await store.setBookGroups(ids, [])
        toast(count > 1 ? `已将 ${count} 本书移出全部分组` : '已移出全部分组', 'success')
        emit('close')
      } else {
        const included = !isSelected(groupId)
        await store.setBookMembership(ids, groupId, included)
        const groupName = store.groups.find((group) => group.id === groupId)?.name ?? ''
        if (included) {
          toast(count > 1 ? `已将 ${count} 本书加入「${groupName}」` : `已加入「${groupName}」`, 'success')
        } else {
          toast(count > 1 ? `已将 ${count} 本书移出「${groupName}」` : `已移出「${groupName}」`, 'success')
        }
      }
      return
    }
    await store.setBookGroups(ids, groupId ? [groupId] : [])
    const groupName = groupId ? store.groups.find((group) => group.id === groupId)?.name : '未分组'
    toast(count > 1 ? `已将 ${count} 本书移到「${groupName}」` : `已移到「${groupName}」`, 'success')
    emit('close')
  } catch (error) {
    toast(cleanError(error), 'error')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Transition name="fade">
    <div v-if="open" class="picker-backdrop" @click.self="emit('close')">
      <section class="picker-dialog" :class="{ multiple }" role="dialog" aria-modal="true" aria-label="移动到分组">
        <header class="picker-head">
          <div>
            <p class="picker-eyebrow">{{ multiple ? 'CHOOSE GROUPS' : 'MOVE TO GROUP' }}</p>
            <h2>{{ multiple ? '选择分组' : '移动到分组' }}</h2>
          </div>
          <button class="picker-close" type="button" title="关闭" @click="emit('close')">
            <AppIcon name="close" :size="16" />
          </button>
        </header>
        <p class="picker-desc">
          {{
            multiple
              ? `可同时加入多个分组，点击勾选，修改即时生效。${title ? ` ${title}` : ''}`
              : title || `将 ${bookIds.length} 本书移动到一个分组。`
          }}
        </p>

        <div class="picker-options">
          <button
            class="picker-option"
            :class="{
              active: multiple ? noneSelected : uniformGroupId === null,
              partial: multiple && nonePartial
            }"
            type="button"
            :disabled="saving"
            :title="multiple ? '清空全部分组' : '未分组'"
            @click="choose(null)"
          >
            <span class="picker-radio">
              <AppIcon v-if="multiple ? nonePartial : uniformGroupId === null" :name="multiple && nonePartial ? 'minus' : 'check'" :size="11" />
            </span>
            <span class="picker-option-name">{{ multiple ? '移出全部分组' : '未分组' }}</span>
            <small>{{ countFor(null) }} 本</small>
          </button>
          <button
            v-for="group in store.groups"
            :key="group.id"
            class="picker-option"
            :class="{
              active: multiple ? isSelected(group.id) : uniformGroupId === group.id,
              partial: multiple && isPartial(group.id)
            }"
            type="button"
            :disabled="saving"
            :aria-pressed="multiple ? isSelected(group.id) : undefined"
            @click="choose(group.id)"
          >
            <span class="picker-radio">
              <AppIcon v-if="multiple ? isSelected(group.id) || isPartial(group.id) : uniformGroupId === group.id" :name="multiple && isPartial(group.id) && !isSelected(group.id) ? 'minus' : 'check'" :size="11" />
            </span>
            <span class="picker-option-name">{{ group.name }}</span>
            <small>{{ countFor(group.id) }} 本</small>
          </button>
        </div>

        <footer class="picker-foot">
          <button class="picker-manage" type="button" @click="emit('manage')">
            <AppIcon name="settings" :size="13" />
            管理分组
          </button>
          <button class="picker-cancel" type="button" @click="emit('close')">{{ multiple ? '完成' : '取消' }}</button>
        </footer>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.picker-backdrop {
  position: fixed;
  inset: 0;
  z-index: 360;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(20, 18, 14, 0.34);
  backdrop-filter: blur(7px);
}

.picker-dialog {
  width: min(420px, 94vw);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  padding: 26px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  box-shadow: var(--shadow-lg);
}

.picker-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
}

.picker-eyebrow {
  margin: 0 0 7px;
  color: var(--accent);
  font-size: 9px;
  letter-spacing: 0.18em;
}

.picker-head h2 {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-display, Georgia, serif);
  font-size: 24px;
  font-weight: 600;
}

.picker-close {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  color: var(--muted);
}

.picker-close:hover {
  background: var(--accent-soft);
  color: var(--ink);
}

.picker-desc {
  margin: 9px 0 16px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.65;
}

.picker-options {
  overflow-y: auto;
  max-height: 280px;
  display: grid;
  gap: 5px;
}

.picker-option {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 40px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  color: var(--ink-soft);
  font-size: 12px;
  text-align: left;
}

.picker-option:hover {
  background: var(--accent-soft);
}

.picker-option.active {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.picker-radio {
  width: 17px;
  height: 17px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--line-strong);
  border-radius: 50%;
  color: var(--accent-ink, #fff);
}

.picker-option.active .picker-radio {
  border-color: var(--accent);
  background: var(--accent);
}

.picker-dialog.multiple .picker-radio {
  border-radius: 4px;
}

.picker-option.partial .picker-radio {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}

.picker-option-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker-option small {
  color: var(--muted);
  font-size: 10px;
}

.picker-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 16px;
}

.picker-manage {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 8px;
  border-radius: 7px;
  color: var(--muted);
  font-size: 10.5px;
}

.picker-manage:hover {
  background: var(--accent-soft);
  color: var(--ink);
}

.picker-cancel {
  height: 31px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--ink-soft);
  font-size: 11px;
}

.picker-cancel:hover {
  border-color: var(--accent);
}
</style>
