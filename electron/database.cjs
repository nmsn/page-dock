const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const Database = require("better-sqlite3");

const FORMAT_BY_EXTENSION = new Map([
  [".pdf", "PDF"],
  [".epub", "EPUB"],
]);
const isMissingFile = (error) => error.code === "ENOENT" || error.code === "ENOTDIR";

const parseLocator = (locatorJson) => {
  try {
    return locatorJson ? JSON.parse(locatorJson) : null;
  } catch {
    return null;
  }
};

const getReadingProgress = (locator, format) => {
  if (format === "PDF" && locator?.format === "pdf" && Number.isSafeInteger(locator.page) && locator.page > 0) {
    const totalPages = Number.isSafeInteger(locator.totalPages) && locator.totalPages >= locator.page
      ? locator.totalPages : undefined;
    return { format: "pdf", page: locator.page, totalPages };
  }
  if (format === "EPUB" && locator?.format === "epub" && Number.isFinite(locator.fraction)
    && locator.fraction >= 0 && locator.fraction <= 1) {
    return { format: "epub", fraction: locator.fraction };
  }
  return null;
};

const isWithinRoot = (filePath, rootPath) => {
  const relative = path.relative(rootPath, filePath);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

class LibraryDatabase {
  constructor(databasePath) {
    this.db = new Database(databasePath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS library_roots (
        path TEXT PRIMARY KEY,
        addedAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS books (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        rootPath TEXT,
        format TEXT NOT NULL CHECK (format IN ('PDF', 'EPUB')),
        title TEXT NOT NULL,
        size INTEGER NOT NULL,
        modifiedAt INTEGER NOT NULL,
        availability TEXT NOT NULL DEFAULT 'available'
          CHECK (availability IN ('available', 'missing')),
        addedAt INTEGER NOT NULL,
        lastReadAt INTEGER
      );
      CREATE INDEX IF NOT EXISTS books_last_read_idx ON books(lastReadAt DESC);
      CREATE TABLE IF NOT EXISTS reading_positions (
        bookId TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
        locatorJson TEXT NOT NULL,
        updatedAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ocr_page_cache (
        bookId TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        page INTEGER NOT NULL,
        language TEXT NOT NULL,
        fileVersion TEXT NOT NULL,
        engineVersion TEXT NOT NULL,
        text TEXT NOT NULL,
        linesJson TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        PRIMARY KEY (bookId, page, language, fileVersion, engineVersion)
      );
      CREATE TABLE IF NOT EXISTS epub_locations_cache (
        bookId TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
        fileVersion TEXT NOT NULL,
        locationsJson TEXT NOT NULL
      );
    `);

    this.upsertBook = this.db.prepare(`
      INSERT INTO books (id, path, rootPath, format, title, size, modifiedAt, availability, addedAt)
      VALUES (@id, @path, @rootPath, @format, @title, @size, @modifiedAt, 'available', @addedAt)
      ON CONFLICT(path) DO UPDATE SET
        rootPath = COALESCE(excluded.rootPath, books.rootPath),
        format = excluded.format,
        title = excluded.title,
        size = excluded.size,
        modifiedAt = excluded.modifiedAt,
        availability = 'available'
    `);
  }

  listBooks() {
    return this.db.prepare(`
      SELECT books.*, reading_positions.locatorJson
      FROM books LEFT JOIN reading_positions ON reading_positions.bookId = books.id
      ORDER BY COALESCE(books.lastReadAt, 0) DESC, books.title COLLATE NOCASE ASC
    `).all().map(({ locatorJson, ...book }) => ({
      ...book,
      readingProgress: getReadingProgress(parseLocator(locatorJson), book.format),
    }));
  }

  listRoots() {
    return this.db.prepare("SELECT path, addedAt FROM library_roots ORDER BY path COLLATE NOCASE").all();
  }

  getBook(id) {
    return this.db.prepare(`
      SELECT id, path, rootPath, format, title, size, modifiedAt, availability, addedAt, lastReadAt
      FROM books WHERE id = ?
    `).get(id);
  }

  markRead(id) {
    this.db.prepare("UPDATE books SET lastReadAt = ? WHERE id = ?").run(Date.now(), id);
  }

  markMissing(id) {
    this.db.prepare("UPDATE books SET availability = 'missing' WHERE id = ?").run(id);
  }

  removeBook(id) {
    return this.db.prepare("DELETE FROM books WHERE id = ?").run(id).changes > 0;
  }

  async relocateBook(id, filePath) {
    const existing = this.getBook(id);
    if (!existing) throw new Error("Book not found in the library.");
    const realPath = await fs.realpath(filePath);
    const extension = path.extname(realPath).toLowerCase();
    const format = FORMAT_BY_EXTENSION.get(extension);
    if (!format || format !== existing.format) {
      throw new Error("Select a file with the same format as the missing book.");
    }
    const stat = await fs.stat(realPath);
    if (!stat.isFile()) throw new Error("The selected path is not a file.");
    const rootPath = existing.rootPath && isWithinRoot(realPath, existing.rootPath)
      ? existing.rootPath
      : null;
    this.db.prepare(`
      UPDATE books
      SET path = ?, rootPath = ?, title = ?, size = ?, modifiedAt = ?, availability = 'available'
      WHERE id = ?
    `).run(
      realPath,
      rootPath,
      path.basename(realPath, extension),
      stat.size,
      Math.floor(stat.mtimeMs),
      id,
    );
    return this.getBook(id);
  }

  async addFiles(filePaths) {
    const records = [];
    for (const filePath of filePaths) {
      const record = await this.readBookRecord(filePath, null);
      if (record) records.push(record);
    }
    const add = this.db.transaction((items) => {
      for (const item of items) this.upsertBook.run(item);
    });
    add(records);
    return { addedOrUpdated: records.length, books: this.listBooks() };
  }

  async addRoots(rootPaths) {
    const selectedRoots = new Set();
    for (const rootPath of rootPaths) {
      const realPath = await fs.realpath(rootPath);
      const stat = await fs.stat(realPath);
      if (!stat.isDirectory()) throw new Error("Selected library root is not a directory.");
      selectedRoots.add(realPath);
    }
    const roots = [...selectedRoots];
    const records = new Map();
    const errors = [];
    for (const root of roots) await this.scanDirectory(root, root, records, errors);

    // A selected folder can contain previously imported paths that are now missing.
    const existing = this.db.prepare("SELECT id, path FROM books").all()
      .filter((book) => !records.has(book.path) && roots.some((root) => isWithinRoot(book.path, root)));
    const { states } = await this.checkFiles(existing);
    const insertRoot = this.db.prepare(
      "INSERT INTO library_roots (path, addedAt) VALUES (?, ?) ON CONFLICT(path) DO NOTHING",
    );
    this.db.transaction(() => {
      for (const root of roots) insertRoot.run(root, Date.now());
      for (const record of records.values()) this.upsertBook.run(record);
      this.updateFileStates(states);
    })();
    return { scannedFiles: records.size, unavailableRoots: errors.length, books: this.listBooks() };
  }

  async checkFiles(books) {
    const states = [];
    let unavailableFiles = 0;
    for (const book of books) {
      try {
        const stat = await fs.stat(book.path);
        states.push({ ...book, stat: stat.isFile() ? stat : null });
      } catch (error) {
        if (isMissingFile(error)) states.push({ ...book, stat: null });
        else unavailableFiles += 1;
      }
    }
    return { states, unavailableFiles };
  }

  updateFileStates(states) {
    const update = this.db.prepare(`
      UPDATE books SET availability = 'available', size = ?, modifiedAt = ? WHERE id = ? AND path = ?
    `);
    const markMissing = this.db.prepare("UPDATE books SET availability = 'missing' WHERE id = ? AND path = ?");
    let missingFiles = 0;
    for (const { id, path: filePath, stat } of states) {
      if (stat) update.run(stat.size, Math.floor(stat.mtimeMs), id, filePath);
      else missingFiles += markMissing.run(id, filePath).changes;
    }
    return missingFiles;
  }

  async refreshBooks() {
    const books = this.db.prepare("SELECT id, path FROM books").all();
    const { states, unavailableFiles } = await this.checkFiles(books);
    const missingFiles = this.db.transaction(() => this.updateFileStates(states))();
    return { checkedFiles: books.length, missingFiles, unavailableFiles, books: this.listBooks() };
  }

  async scanDirectory(directory, libraryRoot, records, errors) {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      errors.push({ path: directory, message: error.message });
      return;
    }

    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await this.scanDirectory(entryPath, libraryRoot, records, errors);
      } else if (entry.isFile()) {
        try {
          const record = await this.readBookRecord(entryPath, libraryRoot);
          if (record && !records.has(record.path)) records.set(record.path, record);
        } catch (error) {
          if (!isMissingFile(error)) errors.push({ path: entryPath, message: error.message });
        }
      }
    }
  }

  async readBookRecord(filePath, rootPath) {
    const extension = path.extname(filePath).toLowerCase();
    const format = FORMAT_BY_EXTENSION.get(extension);
    if (!format) return null;

    const realPath = await fs.realpath(filePath);
    const stat = await fs.stat(realPath);
    if (!stat.isFile()) return null;
    const existing = this.db.prepare("SELECT id, addedAt, lastReadAt FROM books WHERE path = ?").get(realPath);
    return {
      id: existing?.id || randomUUID(),
      path: realPath,
      rootPath,
      format,
      title: path.basename(realPath, extension),
      size: stat.size,
      modifiedAt: Math.floor(stat.mtimeMs),
      addedAt: existing?.addedAt || Date.now(),
      lastReadAt: existing?.lastReadAt || null,
    };
  }

  savePosition(bookId, locator) {
    const save = this.db.prepare(`
      INSERT INTO reading_positions (bookId, locatorJson, updatedAt)
      VALUES (?, ?, ?)
      ON CONFLICT(bookId) DO UPDATE SET locatorJson = excluded.locatorJson, updatedAt = excluded.updatedAt
    `);
    save.run(bookId, JSON.stringify(locator), Date.now());
  }

  getPosition(bookId) {
    const row = this.db.prepare("SELECT locatorJson FROM reading_positions WHERE bookId = ?").get(bookId);
    return parseLocator(row?.locatorJson);
  }

  getEpubLocations(bookId, fileVersion) {
    return this.db.prepare("SELECT locationsJson FROM epub_locations_cache WHERE bookId = ? AND fileVersion = ?")
      .get(bookId, fileVersion)?.locationsJson ?? null;
  }

  saveEpubLocations(bookId, fileVersion, locationsJson) {
    this.db.prepare(`
      INSERT INTO epub_locations_cache (bookId, fileVersion, locationsJson) VALUES (?, ?, ?)
      ON CONFLICT(bookId) DO UPDATE SET fileVersion = excluded.fileVersion, locationsJson = excluded.locationsJson
    `).run(bookId, fileVersion, locationsJson);
  }

  getOcrPageCache(bookId, page, language, fileVersion, engineVersion) {
    const row = this.db.prepare(`
      SELECT text, linesJson FROM ocr_page_cache
      WHERE bookId = ? AND page = ? AND language = ? AND fileVersion = ? AND engineVersion = ?
    `).get(bookId, page, language, fileVersion, engineVersion);
    if (!row) return null;
    try {
      return { text: row.text, lines: JSON.parse(row.linesJson) };
    } catch {
      return null;
    }
  }

  saveOcrPageCache(bookId, page, language, fileVersion, engineVersion, result) {
    this.db.prepare(`
      INSERT INTO ocr_page_cache (bookId, page, language, fileVersion, engineVersion, text, linesJson, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bookId, page, language, fileVersion, engineVersion)
      DO UPDATE SET text = excluded.text, linesJson = excluded.linesJson, createdAt = excluded.createdAt
    `).run(
      bookId,
      page,
      language,
      fileVersion,
      engineVersion,
      result.text,
      JSON.stringify(result.lines),
      Date.now(),
    );
  }

  close() {
    this.db.close();
  }
}

module.exports = LibraryDatabase;
