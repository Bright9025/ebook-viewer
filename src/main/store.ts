import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Annotation, AppData, AppSettings, Book, BookGroup, Bookmark, ReadingProgress } from '../shared/types'
import { createDefaultData, mergeSettings } from '../shared/defaults'

export class Store {
  readonly dir: string
  readonly file: string
  readonly booksDir: string
  data: AppData = createDefaultData()
  private saveTimer: NodeJS.Timeout | null = null
  private saving: Promise<void> | null = null

  constructor(dir: string) {
    this.dir = dir
    this.file = join(dir, 'data.json')
    this.booksDir = join(dir, 'books')
  }

  async load(): Promise<void> {
    await fs.mkdir(this.booksDir, { recursive: true })
    if (!existsSync(this.file)) return
    try {
      const raw = await fs.readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw) as Partial<AppData>
      const defaults = createDefaultData()
      const groups = normalizeGroups(parsed.groups)
      const groupIds = new Set(groups.map((group) => group.id))
      this.data = {
        books: Array.isArray(parsed.books) ? parsed.books.map((book) => normalizeBook(book, groupIds)) : [],
        groups,
        settings: mergeSettings(defaults.settings, parsed.settings ?? {}),
        bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
        annotations: Array.isArray(parsed.annotations) ? parsed.annotations.map(normalizeAnnotation) : []
      }
    } catch (error) {
      console.error('[store] failed to read data.json:', error)
      try {
        await fs.copyFile(this.file, `${this.file}.broken-${Date.now()}`)
      } catch {
        /* ignore */
      }
    }
    if (!this.data.settings.allowMultipleGroups) this.collapseBookGroups()
  }

  get settings(): AppSettings {
    return this.data.settings
  }

  get books(): Book[] {
    return this.data.books
  }

  get groups(): BookGroup[] {
    return this.data.groups
  }

  async reorderBooks(ids: string[]): Promise<void> {
    const byId = new Map(this.data.books.map((book) => [book.id, book]))
    const ordered: Book[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      const book = byId.get(id)
      if (!book || seen.has(id)) continue
      seen.add(id)
      ordered.push(book)
    }
    for (const book of this.data.books) {
      if (!seen.has(book.id)) ordered.push(book)
    }
    this.data.books = ordered
    await this.saveNow()
  }

  async createGroup(name: string): Promise<BookGroup> {
    const clean = cleanGroupName(name)
    this.assertUniqueGroupName(clean)
    const group: BookGroup = { id: randomUUID(), name: clean, createdAt: Date.now() }
    this.data.groups.push(group)
    await this.saveNow()
    return group
  }

  async renameGroup(id: string, name: string): Promise<BookGroup> {
    const group = this.data.groups.find((item) => item.id === id)
    if (!group) throw new Error('分组不存在')
    const clean = cleanGroupName(name)
    this.assertUniqueGroupName(clean, id)
    group.name = clean
    await this.saveNow()
    return group
  }

  async removeGroup(id: string): Promise<void> {
    if (!this.data.groups.some((group) => group.id === id)) return
    this.data.groups = this.data.groups.filter((group) => group.id !== id)
    for (const book of this.data.books) {
      if (book.groupIds.includes(id)) book.groupIds = book.groupIds.filter((groupId) => groupId !== id)
    }
    await this.saveNow()
  }

  async setBookGroups(ids: string[], groupIds: string[]): Promise<void> {
    const wantedGroups = Array.from(new Set(groupIds))
    for (const groupId of wantedGroups) {
      if (!this.data.groups.some((group) => group.id === groupId)) throw new Error('分组不存在')
    }
    if (!this.data.settings.allowMultipleGroups && wantedGroups.length > 1) {
      throw new Error('当前设置为每本书只能加入一个分组')
    }
    const wanted = new Set(ids)
    for (const book of this.data.books) {
      if (wanted.has(book.id)) book.groupIds = [...wantedGroups]
    }
    await this.saveNow()
  }

  async setBookMembership(ids: string[], groupId: string, included: boolean): Promise<void> {
    if (!this.data.groups.some((group) => group.id === groupId)) throw new Error('分组不存在')
    const wanted = new Set(ids)
    for (const book of this.data.books) {
      if (!wanted.has(book.id)) continue
      if (!included) {
        book.groupIds = book.groupIds.filter((id) => id !== groupId)
      } else if (!this.data.settings.allowMultipleGroups) {
        book.groupIds = [groupId]
      } else if (!book.groupIds.includes(groupId)) {
        book.groupIds = [...book.groupIds, groupId]
      }
    }
    await this.saveNow()
  }

  private collapseBookGroups(): void {
    for (const book of this.data.books) {
      if (book.groupIds.length > 1) book.groupIds = [book.groupIds[0]]
    }
  }

  private assertUniqueGroupName(name: string, exceptId?: string): void {
    const duplicate = this.data.groups.some(
      (group) => group.id !== exceptId && group.name.localeCompare(name, 'zh-Hans-CN', { sensitivity: 'accent' }) === 0
    )
    if (duplicate) throw new Error('已经存在同名分组')
  }

  book(id: string): Book | undefined {
    return this.data.books.find((book) => book.id === id)
  }

  async addBook(book: Book): Promise<void> {
    this.data.books = [book, ...this.data.books.filter((item) => item.id !== book.id)]
    await this.saveNow()
  }

  async removeBook(id: string): Promise<void> {
    const book = this.book(id)
    if (!book) return
    this.data.books = this.data.books.filter((item) => item.id !== id)
    this.data.bookmarks = this.data.bookmarks.filter((item) => item.bookId !== id)
    this.data.annotations = this.data.annotations.filter((item) => item.bookId !== id)
    if (this.data.settings.lastBookId === id) this.data.settings.lastBookId = null
    try {
      await fs.rm(join(this.booksDir, book.fileName), { force: true })
    } catch (error) {
      console.warn('[store] failed to remove book file:', error)
    }
    await this.saveNow()
  }

  async touchBook(id: string): Promise<void> {
    const book = this.book(id)
    if (!book) return
    book.lastOpenedAt = Date.now()
    this.data.settings.lastBookId = id
    this.saveSoon()
  }

  updateProgress(id: string, progress: Partial<ReadingProgress>): void {
    const book = this.book(id)
    if (!book) return
    book.progress = {
      ...book.progress,
      ...progress,
      updatedAt: Date.now()
    }
    book.lastOpenedAt = Date.now()
    this.data.settings.lastBookId = id
    this.saveSoon()
  }

  bookmarksFor(bookId: string): Bookmark[] {
    return this.data.bookmarks
      .filter((bookmark) => bookmark.bookId === bookId)
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  async addBookmark(bookmark: Bookmark): Promise<void> {
    this.data.bookmarks = [bookmark, ...this.data.bookmarks.filter((item) => item.id !== bookmark.id)]
    await this.saveNow()
  }

  async removeBookmark(id: string): Promise<void> {
    this.data.bookmarks = this.data.bookmarks.filter((item) => item.id !== id)
    await this.saveNow()
  }

  annotationsFor(bookId: string): Annotation[] {
    return this.data.annotations
      .filter((annotation) => annotation.bookId === bookId)
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  async addAnnotation(annotation: Annotation): Promise<void> {
    this.data.annotations = [annotation, ...this.data.annotations.filter((item) => item.id !== annotation.id)]
    await this.saveNow()
  }

  async updateAnnotation(id: string, patch: Partial<Pick<Annotation, 'note' | 'color' | 'style'>>): Promise<Annotation | null> {
    const annotation = this.data.annotations.find((item) => item.id === id)
    if (!annotation) return null
    if (typeof patch.note === 'string') annotation.note = patch.note
    if (patch.color) annotation.color = patch.color
    if (patch.style) annotation.style = patch.style
    annotation.updatedAt = Date.now()
    await this.saveNow()
    return annotation
  }

  async removeAnnotation(id: string): Promise<void> {
    this.data.annotations = this.data.annotations.filter((item) => item.id !== id)
    await this.saveNow()
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    this.data.settings = mergeSettings(this.data.settings, patch)
    if (!this.data.settings.allowMultipleGroups) this.collapseBookGroups()
    await this.saveNow()
    return this.data.settings
  }

  async resetSettings(): Promise<AppSettings> {
    this.data.settings = mergeSettings(createDefaultData().settings, {})
    await this.saveNow()
    return this.data.settings
  }

  saveSoon(delay = 250): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.saveNow()
    }, delay)
  }

  async saveNow(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (this.saving) await this.saving.catch(() => undefined)
    this.saving = (async () => {
      const tmp = `${this.file}.tmp`
      await fs.mkdir(this.dir, { recursive: true })
      await fs.writeFile(tmp, JSON.stringify(this.data, null, 2), 'utf8')
      try {
        await fs.rename(tmp, this.file)
      } catch {
        await fs.copyFile(tmp, this.file)
        await fs.rm(tmp, { force: true })
      }
    })()
    try {
      await this.saving
    } finally {
      this.saving = null
    }
  }

  async flush(): Promise<void> {
    await this.saveNow()
  }
}

function normalizeAnnotation(value: unknown): Annotation {
  const annotation = value as Partial<Annotation>
  const legacyColors = ['yellow', 'green', 'blue', 'pink', 'black']
  const color =
    typeof annotation.color === 'string' &&
    (legacyColors.includes(annotation.color) || /^#[0-9a-f]{6}$/i.test(annotation.color))
      ? annotation.color
      : 'yellow'
  const styles = ['highlight', 'underline', 'wavy', 'none'] as const
  const style = styles.includes(annotation.style as (typeof styles)[number]) ? annotation.style! : 'highlight'
  return {
    id: String(annotation.id ?? ''),
    bookId: String(annotation.bookId ?? ''),
    cfi: String(annotation.cfi ?? ''),
    text: String(annotation.text ?? ''),
    note: String(annotation.note ?? ''),
    color,
    style,
    chapter: String(annotation.chapter ?? ''),
    percent: Number(annotation.percent ?? 0),
    createdAt: Number(annotation.createdAt ?? Date.now()),
    updatedAt: Number(annotation.updatedAt ?? annotation.createdAt ?? Date.now())
  }
}

function cleanGroupName(name: string): string {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ')
  if (!clean) throw new Error('分组名称不能为空')
  if (clean.length > 24) throw new Error('分组名称不能超过 24 个字')
  return clean
}

function normalizeGroups(value: unknown): BookGroup[] {
  if (!Array.isArray(value)) return []
  const groups: BookGroup[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const candidate = item as Partial<BookGroup>
    const id = typeof candidate.id === 'string' ? candidate.id : ''
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : ''
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    groups.push({ id, name: name.slice(0, 24), createdAt: Number(candidate.createdAt ?? Date.now()) })
  }
  return groups
}

function normalizeBook(value: unknown, validGroupIds?: Set<string>): Book {
  const book = value as Partial<Book> & { groupId?: unknown }
  const legacyGroupId = typeof book.groupId === 'string' ? book.groupId : ''
  const rawGroupIds = Array.isArray(book.groupIds)
    ? book.groupIds
    : legacyGroupId
      ? [legacyGroupId]
      : []
  const groupIds = Array.from(
    new Set(
      rawGroupIds.filter(
        (id): id is string => typeof id === 'string' && Boolean(id) && (!validGroupIds || validGroupIds.has(id))
      )
    )
  )
  return {
    id: String(book.id ?? ''),
    title: String(book.title ?? '未命名'),
    author: String(book.author ?? ''),
    description: String(book.description ?? ''),
    cover: typeof book.cover === 'string' ? book.cover : '',
    fileName: String(book.fileName ?? ''),
    addedAt: Number(book.addedAt ?? Date.now()),
    lastOpenedAt: Number(book.lastOpenedAt ?? 0),
    groupIds,
    progress: {
      cfi: String(book.progress?.cfi ?? ''),
      percent: Number(book.progress?.percent ?? 0),
      chapter: String(book.progress?.chapter ?? ''),
      sentence: String(book.progress?.sentence ?? ''),
      updatedAt: Number(book.progress?.updatedAt ?? 0)
    }
  }
}

let instance: Store | null = null

export function initStore(dir: string): Store {
  instance = new Store(dir)
  return instance
}

export function getStore(): Store {
  if (!instance) throw new Error('store not initialized')
  return instance
}
