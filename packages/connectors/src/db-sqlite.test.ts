import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { dbSqlite } from './db-sqlite';
import { WorkflowContext } from '@autonode/shared';

const emptyContext: WorkflowContext = {
  trigger: { body: {}, headers: {}, query: {} },
  steps: {},
  env: {},
  secrets: {},
};

describe('db.sqlite connector', () => {
  let originalCwd: string;
  let workDir: string;

  // path is restricted to the working directory, so run from a throwaway dir.
  beforeEach(() => {
    originalCwd = process.cwd();
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'autonode-db-sqlite-'));
    process.chdir(workDir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it('throws when path is missing', async () => {
    await expect(dbSqlite({ query: 'SELECT 1' }, emptyContext)).rejects.toThrow(/path is required/);
  });

  it('throws when query is missing', async () => {
    await expect(dbSqlite({ path: ':memory:' }, emptyContext)).rejects.toThrow(/query is required/);
  });

  it('throws on an absolute path', async () => {
    await expect(
      dbSqlite({ path: '/etc/passwd.db', query: 'SELECT 1' }, emptyContext)
    ).rejects.toThrow(/absolute paths are not allowed/);
  });

  it('throws on a path that escapes the working directory', async () => {
    await expect(
      dbSqlite({ path: '../escape.db', query: 'SELECT 1' }, emptyContext)
    ).rejects.toThrow(/stay within the working directory/);
  });

  it('creates a table and inserts a row across separate calls against a file-backed database', async () => {
    const create = await dbSqlite(
      { path: 'app.db', query: 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)' },
      emptyContext
    );
    expect(create.output).toEqual({ changes: 0, lastInsertRowid: 0 });

    const insert = await dbSqlite(
      { path: 'app.db', query: 'INSERT INTO users (name) VALUES (?)', params: ['Ada'] },
      emptyContext
    );
    expect((insert.output as { changes: number; lastInsertRowid: number }).changes).toBe(1);
    expect((insert.output as { changes: number; lastInsertRowid: number }).lastInsertRowid).toBe(1);

    const select = await dbSqlite({ path: 'app.db', query: 'SELECT * FROM users' }, emptyContext);
    expect(select.output).toEqual([{ id: 1, name: 'Ada' }]);
  });

  it('binds params positionally, avoiding string interpolation', async () => {
    await dbSqlite(
      { path: 'app.db', query: 'CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT)' },
      emptyContext
    );
    await dbSqlite(
      { path: 'app.db', query: 'INSERT INTO items (label) VALUES (?)', params: ["Robert'); DROP TABLE items;--"] },
      emptyContext
    );
    const select = await dbSqlite({ path: 'app.db', query: 'SELECT * FROM items' }, emptyContext);
    // the malicious-looking string is stored as literal data, not executed as SQL
    expect(select.output).toEqual([{ id: 1, label: "Robert'); DROP TABLE items;--" }]);
  });

  it('creates parent directories for a nested db path', async () => {
    await dbSqlite({ path: 'nested/dir/app.db', query: 'CREATE TABLE t (x INTEGER)' }, emptyContext);
    expect(fs.existsSync(path.join(workDir, 'nested/dir/app.db'))).toBe(true);
  });

  it('supports a fully in-memory database for a single call', async () => {
    const result = await dbSqlite({ path: ':memory:', query: 'SELECT 1 + 1 AS sum' }, emptyContext);
    expect(result.output).toEqual([{ sum: 2 }]);
  });

  it('does not persist state across separate :memory: calls (each opens a fresh connection)', async () => {
    await dbSqlite({ path: ':memory:', query: 'CREATE TABLE t (x INTEGER)' }, emptyContext);
    // A second call gets its own fresh in-memory database — the table above is gone.
    await expect(
      dbSqlite({ path: ':memory:', query: 'SELECT * FROM t' }, emptyContext)
    ).rejects.toThrow(/no such table/);
  });

  it('wraps invalid SQL with a db.sqlite-prefixed error', async () => {
    await expect(
      dbSqlite({ path: ':memory:', query: 'NOT VALID SQL' }, emptyContext)
    ).rejects.toThrow(/^db\.sqlite:/);
  });
});
