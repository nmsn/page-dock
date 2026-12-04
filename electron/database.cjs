const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const Database = require("better-sqlite3");

const FORMAT_BY_EXTENSION = new Map([
  [".pdf", "PDF"],
  [".epub", "EPUB"],
]);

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
      SELECT id, path, rootPath, format, title, size, modifiedAt, availability, addedAt, lastReadAt
      FROM books
      ORDER BY COALESCE(lastReadAt, 0) DESC, title COLLATE NOCASE ASC
    `).all();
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
    const relative = existing.rootPath ? path.relative(existing.rootPath, realPath) : "..";
    const rootPath = existing.rootPath &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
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
    const roots = [];
    for (const rootPath of rootPaths) {
      const realPath = await fs.realpath(rootPath);
      const stat = await fs.stat(realPath);
      if (!stat.isDirectory()) throw new Error("Selected library root is not a directory.");
      roots.push(realPath);
    }
    const insertRoot = this.db.prepare(
      "INSERT INTO library_roots (path, addedAt) VALUES (?, ?) ON CONFLICT(path) DO NOTHING",
    );
    const add = this.db.transaction((items) => {
      for (const root of items) insertRoot.run(root, Date.now());
    });
    add(roots);
    return this.refreshRoots();
  }

  async refreshRoots() {
    const roots = this.listRoots().map((root) => root.path);
    const records = [];
    const errors = [];
    for (const root of roots) {
      try {
        await this.scanDirectory(root, root, records, errors);
      } catch (error) {
        errors.push({ path: root, message: error.message });
      }
    }

    const refresh = this.db.transaction((items) => {
      this.db.prepare("UPDATE books SET availability = 'missing' WHERE rootPath IS NOT NULL").run();
      for (const item of items) this.upsertBook.run(item);
    });
    refresh(records);
    return {
      scannedFiles: records.length,
      unavailableRoots: errors.length,
      books: this.listBooks(),
    };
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
        const record = await this.readBookRecord(entryPath, libraryRoot);
        if (record) records.push(record);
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
    const root = rootPath ? await fs.realpath(rootPath) : null;
    const existing = this.db.prepare("SELECT id, addedAt, lastReadAt FROM books WHERE path = ?").get(realPath);
    return {
      id: existing?.id || randomUUID(),
      path: realPath,
      rootPath: root,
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
    if (!row) return null;
    try {
      return JSON.parse(row.locatorJson);
    } catch {
      return null;
    }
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
