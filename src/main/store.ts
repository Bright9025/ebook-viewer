import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Annotation, AppData, AppSettings, Book, BookGroup, Bookmark, ReadingProgress } from '../shared/types'
import { createDefaultData, mergeSettings } from '../shared/defaults'

type SaveKind = 'books' | 'settings' | 'progress' | 'annotations' | 'bookmarks'
const SAVE_KINDS: SaveKind[] = ['books', 'settings', 'progress', 'annotations', 'bookmarks']

interface BooksFile {
  books: Array<Omit<Book, 'progress' | 'lastOpenedAt'>>
  groups: BookGroup[]
}

interface ProgressEntry extends ReadingProgress {
  lastOpenedAt: number
}

interface ProgressFile {
  lastBookId: string | null
  books: Record<string, ProgressEntry>
}

export class Store {
  readonly dir: string
  readonly legacyFile: string
  readonly legacyBackupFile: string
  readonly booksFile: string
  readonly settingsFile: string
  readonly progressFile: string
  readonly annotationsFile: string
  readonly bookmarksFile: string
  readonly booksDir: string
  data: AppData = createDefaultData()
  private saveTimer: NodeJS.Timeout | null = null
  private scheduled = new Set<SaveKind>()
  private writeChain: Promise<void> = Promise.resolve()

  constructor(dir: string) {
    this.dir = dir
    this.legacyFile = join(dir, 'data.json')
    this.legacyBackupFile = join(dir, 'data.v1.backup.json')
    this.booksFile = join(dir, 'books.json')
    this.settingsFile = join(dir, 'settings.json')
    this.progressFile = join(dir, 'progress.json')
    this.annotationsFile = join(dir, 'annotations.json')
    this.bookmarksFile = join(dir, 'bookmarks.json')
    this.booksDir = join(dir, 'books')
  }

  async load(): Promise<void> {
    await fs.mkdir(this.booksDir, { recursive: true })
    const hasSplitFiles = SAVE_KINDS.some((kind) => existsSync(this.fileFor(kind)))
    if (hasSplitFiles) {
      await this.loadSplitFiles()
      return
    }
    if (existsSync(this.legacyFile)) {
      await this.loadLegacyData()
    }
  }

  private fileFor(kind: SaveKind): string {
    if (kind === 'books') return this.booksFile
    if (kind === 'settings') return this.settingsFile
    if (kind === 'progress') return this.progressFile
    if (kind === 'annotations') return this.annotationsFile
    return this.bookmarksFile
  }

  private async readJsonFile(file: string, label: string): Promise<unknown | null> {
    if (!existsSync(file)) return null
    try {
      return JSON.parse(await fs.readFile(file, 'utf8')) as unknown
    } catch (error) {
      console.error(`[store] failed to read ${label}:`, error)
      try {
        await fs.copyFile(file, `${file}.broken-${Date.now()}`)
      } catch {
        /* ignore backup failure */
      }
      return null
    }
  }

  private async loadSplitFiles(): Promise<void> {
    const defaults = createDefaultData()
    const booksRaw = (await this.readJsonFile(this.booksFile, 'books.json')) as Partial<BooksFile> | null
    const groups = normalizeGroups(booksRaw?.groups)
    const groupIds = new Set(groups.map((group) => group.id))
    const books = Array.isArray(booksRaw?.books)
      ? booksRaw.books.map((book) => normalizeBook(book, groupIds))
      : []

    const settingsRaw = (await this.readJsonFile(this.settingsFile, 'settings.json')) as Partial<AppSettings> | null
    const settings = mergeSettings(defaults.settings, settingsRaw ?? {})

    const progressRaw = (await this.readJsonFile(this.progressFile, 'progress.json')) as Partial<ProgressFile> | null
    if (progressRaw && typeof progressRaw === 'object') {
      const records = progressRaw.books && typeof progressRaw.books === 'object' ? progressRaw.books : {}
      for (const book of books) {
        const entry = records[book.id]
        if (!entry || typeof entry !== 'object') continue
        book.progress = normalizeProgress(entry)
        book.lastOpenedAt = Number(entry.lastOpenedAt ?? book.lastOpenedAt ?? 0)
      }
      if (typeof progressRaw.lastBookId === 'string' || progressRaw.lastBookId === null) {
        settings.lastBookId = progressRaw.lastBookId ?? null
      }
    }

    const annotationsRaw = (await this.readJsonFile(this.annotationsFile, 'annotations.json')) as
      | { annotations?: unknown }
      | unknown[]
      | null
    const annotations = Array.isArray(annotationsRaw)
      ? annotationsRaw.map(normalizeAnnotation)
      : Array.isArray(annotationsRaw?.annotations)
        ? annotationsRaw.annotations.map(normalizeAnnotation)
        : []

    const bookmarksRaw = (await this.readJsonFile(this.bookmarksFile, 'bookmarks.json')) as
      | { bookmarks?: unknown }
      | unknown[]
      | null
    const bookmarks = Array.isArray(bookmarksRaw)
      ? (bookmarksRaw as Bookmark[])
      : Array.isArray(bookmarksRaw?.bookmarks)
        ? (bookmarksRaw.bookmarks as Bookmark[])
        : []

    this.data = { books, groups, settings, bookmarks, annotations }
    if (!this.data.settings.allowMultipleGroups) this.collapseBookGroups()
  }

  private async loadLegacyData(): Promise<void> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.legacyFile, 'utf8')) as Partial<AppData>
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
      if (!this.data.settings.allowMultipleGroups) this.collapseBookGroups()
      await this.persist(...SAVE_KINDS)
      const backup = existsSync(this.legacyBackupFile)
        ? join(this.dir, `data.v1.backup-${Date.now()}.json`)
        : this.legacyBackupFile
      try {
        await fs.rename(this.legacyFile, backup)
      } catch {
        await fs.copyFile(this.legacyFile, backup)
        await fs.rm(this.legacyFile, { force: true })
      }
      console.info('[store] migrated data.json into split data files')
    } catch (error) {
      console.error('[store] failed to migrate legacy data.json:', error)
      try {
        await fs.copyFile(this.legacyFile, `${this.legacyFile}.broken-${Date.now()}`)
      } catch {
        /* ignore */
      }
    }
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
    await this.persist('books')
  }

  async createGroup(name: string): Promise<BookGroup> {
    const clean = cleanGroupName(name)
    this.assertUniqueGroupName(clean)
    const group: BookGroup = { id: randomUUID(), name: clean, createdAt: Date.now() }
    this.data.groups.push(group)
    await this.persist('books')
    return group
  }

  async renameGroup(id: string, name: string): Promise<BookGroup> {
    const group = this.data.groups.find((item) => item.id === id)
    if (!group) throw new Error('分组不存在')
    const clean = cleanGroupName(name)
    this.assertUniqueGroupName(clean, id)
    group.name = clean
    await this.persist('books')
    return group
  }

  async removeGroup(id: string): Promise<void> {
    if (!this.data.groups.some((group) => group.id === id)) return
    this.data.groups = this.data.groups.filter((group) => group.id !== id)
    for (const book of this.data.books) {
      if (book.groupIds.includes(id)) book.groupIds = book.groupIds.filter((groupId) => groupId !== id)
    }
    await this.persist('books')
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
    await this.persist('books')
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
    await this.persist('books')
  }

  private collapseBookGroups(): boolean {
    let changed = false
    for (const book of this.data.books) {
      if (book.groupIds.length > 1) {
        book.groupIds = [book.groupIds[0]]
        changed = true
      }
    }
    return changed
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
    await this.persist('books', 'progress')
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
    await this.persist('books', 'annotations', 'bookmarks', 'progress')
  }

  async touchBook(id: string): Promise<void> {
    const book = this.book(id)
    if (!book) return
    book.lastOpenedAt = Date.now()
    this.data.settings.lastBookId = id
    this.scheduleSave('progress')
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
    this.scheduleSave('progress')
  }

  bookmarksFor(bookId: string): Bookmark[] {
    return this.data.bookmarks
      .filter((bookmark) => bookmark.bookId === bookId)
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  async addBookmark(bookmark: Bookmark): Promise<void> {
    this.data.bookmarks = [bookmark, ...this.data.bookmarks.filter((item) => item.id !== bookmark.id)]
    await this.persist('bookmarks')
  }

  async removeBookmark(id: string): Promise<void> {
    this.data.bookmarks = this.data.bookmarks.filter((item) => item.id !== id)
    await this.persist('bookmarks')
  }

  annotationsFor(bookId: string): Annotation[] {
    return this.data.annotations
      .filter((annotation) => annotation.bookId === bookId)
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  async addAnnotation(annotation: Annotation): Promise<void> {
    this.data.annotations = [annotation, ...this.data.annotations.filter((item) => item.id !== annotation.id)]
    await this.persist('annotations')
  }

  async updateAnnotation(
    id: string,
    patch: Partial<Pick<Annotation, 'note' | 'color' | 'style'>>
  ): Promise<Annotation | null> {
    const annotation = this.data.annotations.find((item) => item.id === id)
    if (!annotation) return null
    if (typeof patch.note === 'string') annotation.note = patch.note
    if (patch.color) annotation.color = patch.color
    if (patch.style) annotation.style = patch.style
    annotation.updatedAt = Date.now()
    await this.persist('annotations')
    return annotation
  }

  async removeAnnotation(id: string): Promise<void> {
    this.data.annotations = this.data.annotations.filter((item) => item.id !== id)
    await this.persist('annotations')
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    this.data.settings = mergeSettings(this.data.settings, patch)
    const booksChanged = !this.data.settings.allowMultipleGroups && this.collapseBookGroups()
    const kinds: SaveKind[] = ['settings']
    if (booksChanged) kinds.push('books')
    if ('lastBookId' in patch) kinds.push('progress')
    await this.persist(...kinds)
    return this.data.settings
  }

  async resetSettings(): Promise<AppSettings> {
    const lastBookId = this.data.settings.lastBookId
    this.data.settings = mergeSettings(createDefaultData().settings, {})
    this.data.settings.lastBookId = lastBookId
    const booksChanged = this.collapseBookGroups()
    const kinds: SaveKind[] = ['settings']
    if (booksChanged) kinds.push('books')
    await this.persist(...kinds)
    return this.data.settings
  }

  /** Debounced settings save (window geometry/stealth settings mutate in place). */
  saveSoon(delay = 250): void {
    this.scheduleSave('settings', delay)
  }

  private scheduleSave(kind: SaveKind, delay = 250): void {
    this.scheduled.add(kind)
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      const kinds = Array.from(this.scheduled)
      this.scheduled.clear()
      void this.persist(...kinds)
    }, delay)
  }

  private serializeBooks(): BooksFile {
    return {
      books: this.data.books.map((book) => ({
        id: book.id,
        title: book.title,
        author: book.author,
        description: book.description,
        cover: book.cover,
        fileName: book.fileName,
        addedAt: book.addedAt,
        groupIds: [...book.groupIds]
      })),
      groups: this.data.groups
    }
  }

  private serializeSettings(): Omit<AppSettings, 'lastBookId'> {
    const { lastBookId: _lastBookId, ...settings } = this.data.settings
    return settings
  }

  private serializeProgress(): ProgressFile {
    const books: Record<string, ProgressEntry> = {}
    for (const book of this.data.books) {
      books[book.id] = { ...book.progress, lastOpenedAt: book.lastOpenedAt }
    }
    return { lastBookId: this.data.settings.lastBookId, books }
  }

  private serializeKind(kind: SaveKind): unknown {
    if (kind === 'books') return this.serializeBooks()
    if (kind === 'settings') return this.serializeSettings()
    if (kind === 'progress') return this.serializeProgress()
    if (kind === 'annotations') return { annotations: this.data.annotations }
    return { bookmarks: this.data.bookmarks }
  }

  private async writeAtomic(file: string, payload: unknown): Promise<void> {
    const tmp = `${file}.tmp`
    await fs.mkdir(this.dir, { recursive: true })
    await fs.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8')
    try {
      await fs.rename(tmp, file)
    } catch {
      await fs.copyFile(tmp, file)
      await fs.rm(tmp, { force: true })
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.writeChain.then(task, task)
    this.writeChain = next.catch(() => undefined)
    return next
  }

  async persist(...kinds: SaveKind[]): Promise<void> {
    for (const kind of kinds) {
      await this.enqueue(async () => {
        await this.writeAtomic(this.fileFor(kind), this.serializeKind(kind))
      })
    }
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    this.scheduled.clear()
    await this.persist(...SAVE_KINDS)
  }

  async saveNow(): Promise<void> {
    await this.flush()
  }
}

function normalizeProgress(value: Partial<ReadingProgress> | undefined): ReadingProgress {
  return {
    cfi: String(value?.cfi ?? ''),
    percent: Number(value?.percent ?? 0),
    chapter: String(value?.chapter ?? ''),
    sentence: String(value?.sentence ?? ''),
    updatedAt: Number(value?.updatedAt ?? 0)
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
    progress: normalizeProgress(book.progress)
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
