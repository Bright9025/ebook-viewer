<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { Book, ExportMode } from '@shared/types'
import TitleBar from '../components/TitleBar.vue'
import AppIcon from '../components/AppIcon.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import BookDetailDialog from '../components/BookDetailDialog.vue'
import ExportModeDialog from '../components/ExportModeDialog.vue'
import GroupManagerDialog from '../components/GroupManagerDialog.vue'
import GroupPickerDialog from '../components/GroupPickerDialog.vue'
import SettingsDialog from '../components/SettingsDialog.vue'
import { inspectEpub, toArrayBuffer } from '../lib/epub'
import { errorMessage, toast } from '../lib/toast'
import { useAppStore } from '../stores/app'

const router = useRouter()
const store = useAppStore()

type SortMode = 'manual' | 'recent' | 'added' | 'title'
const ALL_GROUP = 'all'
const UNGROUPED = '__ungrouped__'

const query = ref('')
const sort = ref<SortMode>('recent')
const activeGroup = ref(ALL_GROUP)
const groupManagerOpen = ref(false)
const groupPicker = ref<{ ids: string[]; title?: string } | null>(null)
const draggingBookId = ref('')
const dragOverBookId = ref('')
let suppressClickUntil = 0
const importing = ref(false)
const exporting = ref('')
const dragDepth = ref(0)
const dragging = computed(() => dragDepth.value > 0)
const pendingDelete = ref<Book | null>(null)
const selecting = ref(false)
const selectedIds = ref<string[]>([])
const bulkDeleteOpen = ref(false)
const exportingMany = ref(false)
const detailBook = ref<Book | null>(null)
const cardMenu = ref<{ book: Book; x: number; y: number } | null>(null)
const exportModeOpen = ref(false)
const exportTarget = ref<{ kind: 'single'; book: Book } | { kind: 'bulk' } | null>(null)
const settingsOpen = ref(false)

const selectedBooks = computed(() => store.books.filter((book) => selectedIds.value.includes(book.id)))

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  const list = store.books
    .filter((book) => {
      if (activeGroup.value === UNGROUPED) return book.groupIds.length === 0
      if (activeGroup.value !== ALL_GROUP) return book.groupIds.includes(activeGroup.value)
      return true
    })
    .filter(
      (book) =>
        !keyword || book.title.toLowerCase().includes(keyword) || book.author.toLowerCase().includes(keyword)
    )
  if (sort.value === 'manual') return [...list]
  return list.sort((a, b) => {
    if (sort.value === 'title') return a.title.localeCompare(b.title, 'zh-Hans-CN')
    if (sort.value === 'added') return b.addedAt - a.addedAt
    return (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt)
  })
})

const ungroupedCount = computed(() => store.books.filter((book) => book.groupIds.length === 0).length)
const activeGroupName = computed(() => {
  if (activeGroup.value === UNGROUPED) return '未分组'
  if (activeGroup.value === ALL_GROUP) return ''
  return store.groups.find((group) => group.id === activeGroup.value)?.name ?? ''
})

watch(
  () => store.groups.map((group) => group.id),
  (ids) => {
    if (activeGroup.value !== ALL_GROUP && activeGroup.value !== UNGROUPED && !ids.includes(activeGroup.value)) {
      activeGroup.value = ALL_GROUP
    }
  }
)

const allFilteredSelected = computed(
  () => filtered.value.length > 0 && filtered.value.every((book) => selectedIds.value.includes(book.id))
)

const readingCount = computed(() => store.books.filter((book) => book.progress.percent > 0).length)

onMounted(() => {
  window.__ebookTest = {
    importBook: (path: string) => importFiles([path]),
    listBooks: () => store.books.map((book) => ({ id: book.id, title: book.title })),
    openBook: (id: string) => router.push(`/reader/${id}`)
  }
})

onBeforeUnmount(() => {
  delete window.__ebookTest
})

async function pickAndImport(): Promise<void> {
  if (importing.value) return
  try {
    const paths = await window.api.library.pick()
    if (paths.length) await importFiles(paths)
  } catch (error) {
    toast(`无法打开文件选择器：${errorMessage(error)}`, 'error')
  }
}

async function importFiles(paths: string[]): Promise<Book[]> {
  const list = paths.filter((path) => path.toLowerCase().endsWith('.epub'))
  if (!list.length) {
    toast('只支持 .epub 格式的电子书', 'error')
    return []
  }
  if (importing.value) return []
  importing.value = true
  const added: Book[] = []
  for (const path of list) {
    const name = path.split(/[\\/]/).pop() ?? '电子书'
    try {
      const bytes = await window.api.library.readPath(path)
      const meta = await inspectEpub(toArrayBuffer(bytes))
      const book = await window.api.library.add({
        sourcePath: path,
        title: meta.title || name.replace(/\.epub$/i, ''),
        author: meta.author,
        description: meta.description,
        cover: meta.cover
      })
      store.addBookLocal(book)
      added.push(book)
    } catch (error) {
      console.error('[library] import failed', path, error)
      toast(`《${name}》导入失败：${errorMessage(error)}`, 'error', 5000)
    }
  }
  importing.value = false
  if (added.length) {
    try {
      await store.refreshReadingData()
    } catch (error) {
      console.warn('[library] failed to refresh reading data', error)
    }
    toast(added.length === 1 ? `已导入《${added[0].title}》` : `已导入 ${added.length} 本书`, 'success')
  }
  return added
}

async function openBook(book: Book): Promise<void> {
  try {
    await window.api.library.touch(book.id)
    store.touchLocal(book.id)
    await router.push(`/reader/${book.id}`)
  } catch (error) {
    toast(`无法打开这本书：${errorMessage(error)}`, 'error')
  }
}

async function exportBook(book: Book, mode: ExportMode): Promise<void> {
  if (exporting.value) return
  exporting.value = book.id
  try {
    const path = await window.api.library.export(book.id, undefined, mode)
    if (path) toast(`已导出 EPUB：${path}`, 'success')
  } catch (error) {
    toast(`导出失败：${errorMessage(error)}`, 'error')
  } finally {
    exporting.value = ''
  }
}

function requestExport(book: Book): void {
  cardMenu.value = null
  exportTarget.value = { kind: 'single', book }
  exportModeOpen.value = true
}

function requestBulkExport(): void {
  if (!selectedIds.value.length || exportingMany.value) return
  exportTarget.value = { kind: 'bulk' }
  exportModeOpen.value = true
}

async function chooseExportMode(mode: ExportMode): Promise<void> {
  const target = exportTarget.value
  exportModeOpen.value = false
  exportTarget.value = null
  if (!target) return
  if (target.kind === 'single') {
    await exportBook(target.book, mode)
  } else {
    await performBulkExport(mode)
  }
}

function onCardClick(book: Book): void {
  if (Date.now() < suppressClickUntil) return
  if (selecting.value) toggleSelected(book)
  else void openBook(book)
}

function toggleSelecting(): void {
  selecting.value = !selecting.value
  selectedIds.value = []
  cardMenu.value = null
}

function toggleSelected(book: Book): void {
  selectedIds.value = selectedIds.value.includes(book.id)
    ? selectedIds.value.filter((id) => id !== book.id)
    : [...selectedIds.value, book.id]
}

function toggleSelectAll(): void {
  if (allFilteredSelected.value) {
    const ids = new Set(filtered.value.map((book) => book.id))
    selectedIds.value = selectedIds.value.filter((id) => !ids.has(id))
  } else {
    selectedIds.value = [...new Set([...selectedIds.value, ...filtered.value.map((book) => book.id)])]
  }
}

function selectGroup(groupId: string): void {
  activeGroup.value = groupId
  cardMenu.value = null
}

function groupCount(groupId: string): number {
  return store.books.filter((book) => book.groupIds.includes(groupId)).length
}

function requestMoveToGroup(book: Book): void {
  cardMenu.value = null
  groupPicker.value = {
    ids: [book.id],
    title: `将《${book.title}》移动到一个分组。`
  }
}

function requestBulkMoveGroup(): void {
  if (!selectedIds.value.length) return
  groupPicker.value = {
    ids: [...selectedIds.value],
    title: `将选中的 ${selectedIds.value.length} 本书移动到一个分组。`
  }
}

function openGroupManagerFromPicker(): void {
  groupPicker.value = null
  groupManagerOpen.value = true
}

function onBookDragStart(event: DragEvent, book: Book): void {
  if (sort.value !== 'manual' || selecting.value) {
    event.preventDefault()
    return
  }
  draggingBookId.value = book.id
  dragOverBookId.value = ''
  cardMenu.value = null
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-ebook-book', book.id)
  }
}

function onBookDragOver(event: DragEvent, book: Book): void {
  if (!draggingBookId.value || draggingBookId.value === book.id) return
  event.preventDefault()
  event.stopPropagation()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dragOverBookId.value = book.id
}

function onBookDrop(event: DragEvent, book: Book): void {
  if (!draggingBookId.value) return
  event.preventDefault()
  event.stopPropagation()
  const dragId = draggingBookId.value
  draggingBookId.value = ''
  dragOverBookId.value = ''
  suppressClickUntil = Date.now() + 220
  if (dragId !== book.id) void reorderManual(dragId, book.id)
}

function onBookDragEnd(): void {
  draggingBookId.value = ''
  dragOverBookId.value = ''
  suppressClickUntil = Date.now() + 220
}

async function reorderManual(dragId: string, targetId: string): Promise<void> {
  const visibleIds = filtered.value.map((book) => book.id)
  const from = visibleIds.indexOf(dragId)
  const to = visibleIds.indexOf(targetId)
  if (from < 0 || to < 0 || from === to) return
  const [moved] = visibleIds.splice(from, 1)
  visibleIds.splice(to, 0, moved)
  const visibleSet = new Set(visibleIds)
  let cursor = 0
  const nextIds = store.books.map((book) => (visibleSet.has(book.id) ? visibleIds[cursor++] : book.id))
  try {
    await store.reorderBooks(nextIds)
  } catch (error) {
    toast(`保存排序失败：${errorMessage(error)}`, 'error')
  }
}

function openCardMenu(book: Book, event: MouseEvent): void {
  if (selecting.value) return
  const target = event.currentTarget as HTMLElement | null
  const rect = target?.getBoundingClientRect()
  const x = rect ? rect.right - 4 : event.clientX
  const y = rect ? rect.bottom + 6 : event.clientY
  setCardMenuPosition(book, x, y)
}

function openCardMenuAt(book: Book, event: MouseEvent): void {
  if (selecting.value) return
  event.preventDefault()
  setCardMenuPosition(book, event.clientX, event.clientY)
}

function setCardMenuPosition(book: Book, x: number, y: number): void {
  cardMenu.value = {
    book,
    x: Math.max(8, Math.min(x, window.innerWidth - 176)),
    y: Math.max(8, Math.min(y, window.innerHeight - 196))
  }
}

function closeCardMenu(): void {
  cardMenu.value = null
}

function openDetails(book: Book): void {
  cardMenu.value = null
  detailBook.value = book
}

function menuExport(book: Book): void {
  requestExport(book)
}

function menuDelete(book: Book): void {
  cardMenu.value = null
  confirmDelete(book)
}

async function performBulkExport(mode: ExportMode): Promise<void> {
  if (!selectedIds.value.length || exportingMany.value) return
  exportingMany.value = true
  try {
    const paths = await window.api.library.exportMany(selectedIds.value, mode)
    if (paths.length) {
      toast(`已导出 ${paths.length} 本书`, 'success')
      selecting.value = false
      selectedIds.value = []
    }
  } catch (error) {
    toast(`导出失败：${errorMessage(error)}`, 'error')
  } finally {
    exportingMany.value = false
  }
}

function requestBulkDelete(): void {
  if (selectedIds.value.length) bulkDeleteOpen.value = true
}

async function doBulkDelete(): Promise<void> {
  bulkDeleteOpen.value = false
  const books = selectedBooks.value
  if (!books.length) return
  try {
    for (const book of books) {
      await window.api.library.remove(book.id)
    }
    await store.refreshReadingData()
    selecting.value = false
    selectedIds.value = []
    toast(`已移除 ${books.length} 本书`)
  } catch (error) {
    toast(`删除失败：${errorMessage(error)}`, 'error')
  }
}

function confirmDelete(book: Book): void {
  pendingDelete.value = book
}

async function doDelete(): Promise<void> {
  const book = pendingDelete.value
  pendingDelete.value = null
  if (!book) return
  try {
    await window.api.library.remove(book.id)
    store.removeBookLocal(book.id)
    toast(`已移除《${book.title}》`)
  } catch (error) {
    toast(`删除失败：${errorMessage(error)}`, 'error')
  }
}

async function toggleTheme(): Promise<void> {
  await store.cycleTheme()
}

function onDragEnter(event: DragEvent): void {
  event.preventDefault()
  if (!event.dataTransfer?.types.includes('Files')) return
  dragDepth.value++
}

function onDragLeave(event: DragEvent): void {
  event.preventDefault()
  dragDepth.value = Math.max(0, dragDepth.value - 1)
}

async function onDrop(event: DragEvent): Promise<void> {
  event.preventDefault()
  dragDepth.value = 0
  const files = Array.from(event.dataTransfer?.files ?? [])
  const paths = files.map((file) => window.api.pathForFile(file)).filter(Boolean)
  if (paths.length) await importFiles(paths)
}

function progressPercent(book: Book): number {
  return Math.max(0, Math.min(100, Math.round((book.progress.percent ?? 0) * 100)))
}

function initial(book: Book): string {
  return (book.title || '书').trim().slice(0, 1)
}

function relativeTime(book: Book): string {
  const stamp = book.lastOpenedAt || book.addedAt
  if (!stamp) return '刚刚加入'
  const diff = Date.now() - stamp
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (diff < minute) return '刚刚'
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`
  if (diff < day * 7) return `${Math.floor(diff / day)} 天前`
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(stamp)
}
</script>

<template>
  <div
    class="window-shell library-shell"
    @dragenter="onDragEnter"
    @dragover.prevent
    @dragleave="onDragLeave"
    @drop.prevent="onDrop"
  >
    <TitleBar subtitle="书库">
      <template #center>
        <label class="search-box no-drag">
          <AppIcon name="search" :size="15" />
          <input v-model="query" type="text" placeholder="搜索书名或作者" spellcheck="false" />
          <button v-if="query" class="search-clear" type="button" title="清空" @click="query = ''">
            <AppIcon name="close" :size="13" />
          </button>
        </label>
      </template>
      <template #actions>
        <button class="icon-btn" type="button" title="设置" @click="settingsOpen = true">
          <AppIcon name="settings" :size="17" />
        </button>
        <button
          class="icon-btn theme-toggle"
          type="button"
          :title="store.settings.theme === 'auto' ? '自动模式：根据日出日落切换' : store.theme === 'dark' ? '切换明亮模式' : '切换暗黑模式'"
          @click="toggleTheme"
        >
          <AppIcon :name="store.theme === 'dark' ? 'sun' : 'moon'" :size="17" />
          <span v-if="store.settings.theme === 'auto'" class="auto-badge">A</span>
        </button>
        <button class="pill-button import-button" type="button" :disabled="importing" @click="pickAndImport">
          <AppIcon name="plus" :size="16" />
          {{ importing ? '导入中…' : '导入' }}
        </button>
      </template>
    </TitleBar>

    <main class="library-main">
      <div class="library-glow" aria-hidden="true" />

      <header class="library-hero">
        <div class="hero-copy">
          <p class="eyebrow">YOUR PRIVATE LIBRARY</p>
          <h1>我的书架</h1>
          <p class="hero-sub">把想读的书放在这里，安静地读。</p>
        </div>
        <div class="hero-side">
          <div class="stats">
            <div class="stat">
              <strong>{{ store.books.length }}</strong>
              <span>本藏书</span>
            </div>
            <div class="stat">
              <strong>{{ readingCount }}</strong>
              <span>本在读</span>
            </div>
          </div>
          <div class="sort-group" role="group" aria-label="排序">
            <button :class="{ active: sort === 'recent' }" type="button" @click="sort = 'recent'">最近阅读</button>
            <button :class="{ active: sort === 'added' }" type="button" @click="sort = 'added'">最近加入</button>
            <button :class="{ active: sort === 'title' }" type="button" @click="sort = 'title'">书名</button>
            <button :class="{ active: sort === 'manual' }" type="button" @click="sort = 'manual'">手动</button>
          </div>
        </div>
      </header>

      <div v-if="store.books.length || store.groups.length" class="shelf-bar">
        <nav class="group-tabs" aria-label="书籍分组">
          <button
            class="group-tab"
            :class="{ active: activeGroup === ALL_GROUP }"
            type="button"
            @click="selectGroup(ALL_GROUP)"
          >
            <span>全部</span>
            <small>{{ store.books.length }}</small>
          </button>
          <button
            v-for="group in store.groups"
            :key="group.id"
            class="group-tab"
            :class="{ active: activeGroup === group.id }"
            type="button"
            :title="group.name"
            @click="selectGroup(group.id)"
          >
            <AppIcon name="folder" :size="12" />
            <span>{{ group.name }}</span>
            <small>{{ groupCount(group.id) }}</small>
          </button>
          <button
            v-if="store.groups.length"
            class="group-tab"
            :class="{ active: activeGroup === UNGROUPED }"
            type="button"
            @click="selectGroup(UNGROUPED)"
          >
            <span>未分组</span>
            <small>{{ ungroupedCount }}</small>
          </button>
        </nav>
        <div class="shelf-tools">
          <template v-if="store.books.length">
            <span class="shelf-summary">
              {{ filtered.length }} 本<template v-if="query"> · 筛选 “{{ query }}”</template
              ><template v-if="activeGroup !== ALL_GROUP"> · {{ activeGroupName }}</template>
            </span>
            <span class="shelf-tip">
              {{ sort === 'manual' ? '拖动书封调整顺序，松手后自动保存' : '拖动窗口边缘可自由调整阅读界面大小' }}
            </span>
            <button class="select-mode-button" :class="{ active: selecting }" type="button" @click="toggleSelecting">
              <AppIcon v-if="!selecting" name="check" :size="13" />
              {{ selecting ? '完成' : '选择' }}
            </button>
          </template>
          <button class="group-manage-button" type="button" @click="groupManagerOpen = true">
            <AppIcon name="settings" :size="13" />
            管理分组
          </button>
        </div>
      </div>

      <section v-if="!store.books.length" class="empty-state">
        <div class="empty-art">
          <AppIcon name="book-open" :size="44" :stroke="1.2" />
        </div>
        <h2>书架还是空的</h2>
        <p>导入一本 EPUB，开始你的第一段阅读。<br />也可以直接把文件拖进这个窗口。</p>
        <button class="pill-button" type="button" @click="pickAndImport">
          <AppIcon name="plus" :size="16" />
          选择 EPUB 文件
        </button>
        <span class="empty-hint">支持 .epub · 本地保存 · 不上传</span>
      </section>

      <template v-else>
        <div v-if="selecting" class="bulk-bar">
          <button class="bulk-select-all" type="button" @click="toggleSelectAll">
            <span class="bulk-check" :class="{ checked: allFilteredSelected }">
              <AppIcon v-if="allFilteredSelected" name="check" :size="11" />
            </span>
            {{ allFilteredSelected ? '取消全选' : '全选' }}
          </button>
          <span class="bulk-count">已选 {{ selectedIds.length }} 本</span>
          <div class="bulk-actions">
            <button class="ghost-button" type="button" :disabled="!selectedIds.length" @click="requestBulkMoveGroup">
              <AppIcon name="folder" :size="14" />
              分组
            </button>
            <button class="ghost-button" type="button" :disabled="!selectedIds.length || exportingMany" @click="requestBulkExport">
              <AppIcon name="download" :size="14" />
              {{ exportingMany ? '导出中…' : '导出' }}
            </button>
            <button class="ghost-button danger-text" type="button" :disabled="!selectedIds.length" @click="requestBulkDelete">
              <AppIcon name="trash" :size="14" />
              删除
            </button>
            <button class="ghost-button" type="button" @click="toggleSelecting">取消</button>
          </div>
        </div>

        <div class="book-grid">
          <article
            v-for="(book, index) in filtered"
            :key="book.id"
            class="book-card"
            :class="{
              selected: selectedIds.includes(book.id),
              selecting,
              dragging: draggingBookId === book.id,
              'drag-over': dragOverBookId === book.id
            }"
            :draggable="sort === 'manual' && !selecting"
            :style="{ animationDelay: `${Math.min(index, 12) * 35}ms` }"
            @click="onCardClick(book)"
            @contextmenu.prevent.stop="openCardMenuAt(book, $event)"
            @dragstart="onBookDragStart($event, book)"
            @dragover="onBookDragOver($event, book)"
            @drop="onBookDrop($event, book)"
            @dragend="onBookDragEnd"
          >
            <div class="cover">
              <img v-if="book.cover" :src="book.cover" :alt="book.title" loading="lazy" draggable="false" />
              <div v-else class="cover-fallback">
                <span class="fallback-mark">{{ initial(book) }}</span>
                <em>{{ book.title }}</em>
              </div>
              <div class="cover-stroke" />
              <span v-if="sort === 'manual' && !selecting" class="drag-handle" aria-hidden="true">
                <AppIcon name="grip" :size="14" />
              </span>
              <button
                v-if="selecting"
                class="select-check"
                :class="{ checked: selectedIds.includes(book.id) }"
                type="button"
                :title="selectedIds.includes(book.id) ? '取消选择' : '选择这本书'"
                @click.stop="toggleSelected(book)"
              >
                <AppIcon v-if="selectedIds.includes(book.id)" name="check" :size="14" />
              </button>
              <button
                v-else
                class="more-button"
                type="button"
                title="更多操作"
                @click.stop="openCardMenu(book, $event)"
              >
                <AppIcon name="more" :size="17" />
              </button>
              <div class="cover-action">
                <span>{{ selecting ? (selectedIds.includes(book.id) ? '已选择' : '选择') : progressPercent(book) > 0 ? '继续阅读' : '开始阅读' }}</span>
                <AppIcon :name="selecting ? 'check' : 'arrow-right'" :size="13" />
              </div>
            </div>

            <div class="book-meta">
              <h3 :title="book.title">{{ book.title }}</h3>
              <p>{{ book.author || '未知作者' }}</p>
              <div class="progress-track"><span :style="{ width: `${progressPercent(book)}%` }" /></div>
              <div class="book-foot">
                <span>{{ progressPercent(book) ? `${progressPercent(book)}%` : '未开始' }}</span>
                <span>{{ relativeTime(book) }}</span>
              </div>
            </div>
          </article>

          <button class="add-card" type="button" @click="pickAndImport">
            <span class="add-circle"><AppIcon name="plus" :size="20" /></span>
            <span>导入 EPUB</span>
            <small>或拖入窗口</small>
          </button>
        </div>
      </template>
    </main>

    <Transition name="fade">
      <div v-if="dragging" class="drop-overlay">
        <div class="drop-inner">
          <AppIcon name="book-open" :size="38" :stroke="1.3" />
          <strong>松手导入 EPUB</strong>
          <span>文件会复制到本地书架，不会改动原文件</span>
        </div>
      </div>
    </Transition>

    <Transition name="fade">
      <div v-if="cardMenu" class="menu-backdrop" @mousedown="closeCardMenu" @contextmenu.prevent="closeCardMenu" />
    </Transition>
    <Transition name="fade">
      <div
        v-if="cardMenu"
        class="card-menu"
        :style="{ left: `${cardMenu.x}px`, top: `${cardMenu.y}px` }"
        @mousedown.stop
      >
        <button type="button" @click="openDetails(cardMenu.book)">
          <AppIcon name="info" :size="14" />
          详情
        </button>
        <button type="button" @click="requestMoveToGroup(cardMenu.book)">
          <AppIcon name="folder" :size="14" />
          移动到分组
        </button>
        <button type="button" :disabled="Boolean(exporting)" @click="menuExport(cardMenu.book)">
          <AppIcon name="download" :size="14" />
          导出
        </button>
        <button class="menu-danger" type="button" @click="menuDelete(cardMenu.book)">
          <AppIcon name="trash" :size="14" />
          删除
        </button>
      </div>
    </Transition>

    <BookDetailDialog :open="Boolean(detailBook)" :book="detailBook" @close="detailBook = null" />
    <SettingsDialog :open="settingsOpen" @close="settingsOpen = false" />
    <GroupManagerDialog :open="groupManagerOpen" @close="groupManagerOpen = false" />
    <GroupPickerDialog
      :open="Boolean(groupPicker)"
      :book-ids="groupPicker?.ids ?? []"
      :title="groupPicker?.title"
      @close="groupPicker = null"
      @manage="openGroupManagerFromPicker"
    />
    <ExportModeDialog
      :open="exportModeOpen"
      :count="exportTarget?.kind === 'bulk' ? selectedIds.length : 1"
      @select="chooseExportMode"
      @close="exportModeOpen = false; exportTarget = null"
    />

    <ConfirmDialog
      :open="Boolean(pendingDelete)"
      title="从书架移除？"
      :message="pendingDelete ? `《${pendingDelete.title}》会从书架和本地存储中移除，原始文件不受影响。` : ''"
      confirm-text="移除"
      @confirm="doDelete"
      @cancel="pendingDelete = null"
    />

    <ConfirmDialog
      :open="bulkDeleteOpen"
      title="移除选中的书？"
      :message="`将移除 ${selectedIds.length} 本书。原始 EPUB 文件不受影响。`"
      confirm-text="移除"
      @confirm="doBulkDelete"
      @cancel="bulkDeleteOpen = false"
    />
  </div>
</template>

<style scoped>
.library-shell {
  position: relative;
}

.library-main {
  position: relative;
  flex: 1;
  overflow-y: auto;
  padding: 38px clamp(28px, 5vw, 72px) 64px;
}

.library-glow {
  position: fixed;
  top: -160px;
  right: -80px;
  width: 520px;
  height: 520px;
  border-radius: 50%;
  background: radial-gradient(circle, var(--accent-soft), transparent 68%);
  pointer-events: none;
  filter: blur(10px);
}

.library-hero {
  position: relative;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 32px;
  padding-bottom: 30px;
  border-bottom: 1px solid var(--line);
}

.eyebrow {
  font-size: 10px;
  letter-spacing: 0.24em;
  color: var(--muted);
  margin-bottom: 12px;
}

.hero-copy h1 {
  font-family: var(--font-headline);
  font-size: clamp(56px, 6.25vw, 80px);
  line-height: 1.08;
  font-weight: 400;
  letter-spacing: 0.01em;
}

.hero-sub {
  margin-top: 12px;
  color: var(--ink-soft);
  font-size: 13.5px;
  letter-spacing: 0.03em;
}

.hero-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 18px;
}

.stats {
  display: flex;
  gap: 30px;
}

.stat {
  display: flex;
  align-items: baseline;
  gap: 7px;
}

.stat strong {
  font-family: var(--font-display);
  font-size: 26px;
  font-weight: 600;
}

.stat span {
  color: var(--muted);
  font-size: 12px;
}

.sort-group {
  display: flex;
  gap: 2px;
  padding: 3px;
  border-radius: 999px;
  background: var(--bg-deep);
  border: 1px solid var(--line);
}

.sort-group button {
  height: 27px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 12px;
  color: var(--muted);
  transition: background 0.18s var(--ease), color 0.18s var(--ease);
}

.sort-group button:hover {
  color: var(--ink);
}

.sort-group button.active {
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-sm);
}

.shelf-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 0 18px;
}

.group-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.group-tabs::-webkit-scrollbar {
  display: none;
}

.group-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  flex: none;
  max-width: 200px;
  padding: 0 11px;
  border: 1px solid var(--line);
  border-radius: 999px;
  color: var(--muted);
  font-size: 11.5px;
  transition: border-color 0.18s var(--ease), background 0.18s var(--ease), color 0.18s var(--ease);
}

.group-tab span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.group-tab small {
  color: inherit;
  opacity: 0.65;
  font-size: 10px;
}

.group-tab:hover {
  border-color: var(--line-strong);
  color: var(--ink);
}

.group-tab.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}

.group-manage-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  color: var(--muted);
  font-size: 11px;
}

.group-manage-button:hover {
  color: var(--accent);
  background: var(--accent-soft);
}

.shelf-tip {
  opacity: 0.7;
  white-space: nowrap;
}

.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(158px, 1fr));
  gap: 30px 24px;
}

.book-card {
  min-width: 0;
  cursor: pointer;
  animation: card-in 0.5s var(--ease) both;
}

.book-card[draggable='true'] {
  cursor: grab;
}

.book-card.dragging {
  opacity: 0.4;
}

.book-card.drag-over .cover {
  outline: 2px dashed var(--accent);
  outline-offset: 5px;
}

.drag-handle {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 2;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: rgba(12, 12, 10, 0.52);
  color: #fff;
  pointer-events: none;
  backdrop-filter: blur(8px);
}

@keyframes card-in {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.cover {
  position: relative;
  aspect-ratio: 2 / 3;
  border-radius: 4px 10px 10px 4px;
  overflow: hidden;
  background: var(--bg-deep);
  box-shadow: 0 10px 30px -18px rgba(0, 0, 0, 0.55), 0 2px 6px -3px rgba(0, 0, 0, 0.25);
  transition: transform 0.3s var(--ease), box-shadow 0.3s var(--ease);
}

.book-card:hover .cover {
  transform: translateY(-5px);
  box-shadow: 0 22px 44px -24px rgba(0, 0, 0, 0.6), 0 4px 10px -4px rgba(0, 0, 0, 0.3);
}

.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.cover-fallback {
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 18px 16px;
  background:
    linear-gradient(150deg, rgba(255, 255, 255, 0.2), transparent 42%),
    linear-gradient(160deg, var(--accent), var(--accent-soft) 72%, var(--bg-deep));
  color: var(--accent-ink);
}

.fallback-mark {
  font-family: var(--font-display);
  font-size: 44px;
  line-height: 1;
  opacity: 0.9;
}

.cover-fallback em {
  font-family: var(--font-display);
  font-style: normal;
  font-size: 13px;
  line-height: 1.5;
  max-height: 4.5em;
  overflow: hidden;
  opacity: 0.92;
}

.cover-stroke {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 4px 0 10px -6px rgba(0, 0, 0, 0.5), inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  pointer-events: none;
}

.more-button,
.select-check {
  position: absolute;
  top: 8px;
  z-index: 2;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  color: #fff;
  background: rgba(12, 12, 10, 0.52);
  backdrop-filter: blur(8px);
}

.more-button {
  right: 8px;
  opacity: 0;
  transform: translateY(-3px);
  transition: opacity 0.2s var(--ease), transform 0.2s var(--ease), background 0.2s var(--ease);
}

.book-card:hover .more-button {
  opacity: 1;
  transform: none;
}

.more-button:hover {
  background: var(--accent);
}

.select-check {
  left: 8px;
  border: 1px solid rgba(255, 255, 255, 0.65);
  background: rgba(12, 12, 10, 0.38);
}

.select-check.checked {
  border-color: var(--accent);
  background: var(--accent);
}

.book-card.selected .cover {
  outline: 3px solid var(--accent);
  outline-offset: 3px;
}

.book-card.selecting .cover {
  transition: transform 0.2s var(--ease), box-shadow 0.2s var(--ease);
}

.shelf-tools {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: none;
  color: var(--muted);
  font-size: 12px;
  letter-spacing: 0.02em;
}

.shelf-summary {
  display: inline-block;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
  white-space: nowrap;
}

@media (max-width: 760px) {
  .shelf-tip {
    display: none;
  }

  .shelf-summary {
    max-width: 150px;
  }
}

.select-mode-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 11px;
  border: 1px solid var(--line);
  border-radius: 999px;
  color: var(--ink-soft);
  font-size: 11px;
}

.theme-toggle {
  position: relative;
}

.auto-badge {
  position: absolute;
  right: 3px;
  bottom: 2px;
  width: 10px;
  height: 10px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 7px;
  font-weight: 700;
  line-height: 1;
}

.select-mode-button:hover,
.select-mode-button.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}

.bulk-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 18px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface) 58%, transparent);
  box-shadow: var(--shadow-sm);
  color: var(--muted);
  font-size: 11px;
  backdrop-filter: blur(10px);
}

.bulk-select-all {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--ink-soft);
}

.bulk-check {
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 4px;
}

.bulk-check.checked {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}

.bulk-count {
  flex: 1;
}

.bulk-actions {
  display: flex;
  gap: 6px;
}

.bulk-actions .ghost-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  font-size: 11px;
}

.danger-text {
  color: var(--danger);
}

.menu-backdrop {
  position: fixed;
  inset: 0;
  z-index: 330;
}

.card-menu {
  position: fixed;
  z-index: 331;
  width: 160px;
  padding: 5px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: var(--shadow-lg);
}

.card-menu button {
  width: 100%;
  height: 34px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 10px;
  border-radius: 6px;
  color: var(--ink-soft);
  font-size: 12px;
  text-align: left;
}

.card-menu button:hover {
  background: var(--accent-soft);
  color: var(--ink);
}

.card-menu .menu-danger {
  color: var(--danger);
}

.card-menu .menu-danger:hover {
  background: rgba(180, 70, 60, 0.1);
}

.cover-action {
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: 10px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  border-radius: 8px;
  background: rgba(12, 12, 10, 0.55);
  color: #fff;
  font-size: 12px;
  letter-spacing: 0.04em;
  backdrop-filter: blur(8px);
  opacity: 0;
  transform: translateY(6px);
  transition: opacity 0.22s var(--ease), transform 0.22s var(--ease);
}

.book-card:hover .cover-action {
  opacity: 1;
  transform: none;
}

.book-meta {
  padding: 12px 2px 0;
}

.book-meta h3 {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 2.9em;
}

.book-meta p {
  margin-top: 3px;
  color: var(--muted);
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.progress-track {
  margin-top: 10px;
  height: 2px;
  border-radius: 2px;
  background: var(--line);
  overflow: hidden;
}

.progress-track span {
  display: block;
  height: 100%;
  background: var(--accent);
  border-radius: inherit;
  transition: width 0.3s var(--ease);
}

.book-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 7px;
  color: var(--muted);
  font-size: 10.5px;
  letter-spacing: 0.02em;
}

.add-card {
  aspect-ratio: 2 / 3;
  align-self: start;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 4px 10px 10px 4px;
  border: 1px dashed var(--line-strong);
  color: var(--muted);
  transition: border-color 0.2s var(--ease), color 0.2s var(--ease), background 0.2s var(--ease);
}

.add-card:hover {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-soft);
}

.add-card span:not(.add-circle) {
  font-size: 12.5px;
}

.add-card small {
  font-size: 10.5px;
  opacity: 0.7;
}

.add-circle {
  width: 42px;
  height: 42px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 1px solid var(--line);
  margin-bottom: 2px;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 80px 20px 40px;
}

.empty-art {
  width: 96px;
  height: 96px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--accent);
  background: var(--accent-soft);
  margin-bottom: 24px;
}

.empty-state h2 {
  font-family: var(--font-display);
  font-size: 27px;
  font-weight: 600;
}

.empty-state p {
  margin: 12px 0 24px;
  color: var(--ink-soft);
  line-height: 1.8;
  font-size: 13px;
}

.empty-hint {
  margin-top: 16px;
  font-size: 11px;
  color: var(--muted);
  letter-spacing: 0.06em;
}

.search-box {
  width: min(360px, 42vw);
  height: 32px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  border-radius: 999px;
  background: var(--bg-deep);
  color: var(--muted);
  border: 1px solid transparent;
  transition: border-color 0.18s var(--ease), background 0.18s var(--ease);
}

.search-box:focus-within {
  border-color: var(--line-strong);
  background: var(--surface);
}

.search-box input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  outline: none;
  font-size: 12.5px;
}

.search-box input::placeholder {
  color: var(--muted);
}

.search-clear {
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--muted);
}

.search-clear:hover {
  background: var(--line);
  color: var(--ink);
}

.import-button {
  height: 32px;
  padding: 0 14px;
  font-size: 12.5px;
  margin-left: 6px;
}

.import-button:disabled {
  opacity: 0.6;
  cursor: default;
}

.drop-overlay {
  position: fixed;
  inset: 0;
  z-index: 500;
  padding: 18px;
  background: rgba(10, 10, 9, 0.28);
  backdrop-filter: blur(2px);
}

.drop-inner {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  border: 1.5px dashed var(--accent);
  border-radius: 18px;
  color: var(--ink);
  background: var(--surface-glass);
}

.drop-inner strong {
  font-family: var(--font-display);
  font-size: 22px;
}

.drop-inner span {
  color: var(--muted);
  font-size: 12px;
}
</style>
