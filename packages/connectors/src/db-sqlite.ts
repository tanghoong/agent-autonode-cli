import Database from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';
import { WorkflowContext, StepResult } from '@autonode/shared';

const IN_MEMORY = ':memory:';

interface DbSqliteConfig {
  /** Path to a .db file (relative to the working directory), or ':memory:'. */
  path: string;
  /** SQL statement to run. Use `params` for values — never string-interpolate untrusted input into `query`. */
  query: string;
  /** Positional parameters bound to `?` placeholders in `query`. */
  params?: unknown[];
}

/**
 * Resolves and validates a database file path to prevent directory traversal,
 * mirroring file.read / file.write. ':memory:' bypasses filesystem checks
 * entirely — it never touches disk.
 */
function safeResolvePath(dbPath: string): string {
  if (dbPath === IN_MEMORY) return dbPath;

  if (dbPath.includes('\0')) {
    throw new Error('db.sqlite: path must not contain null bytes');
  }
  if (path.isAbsolute(dbPath)) {
    throw new Error('db.sqlite: absolute paths are not allowed');
  }

  const allowedRoot = path.resolve(process.cwd());
  const resolvedPath = path.resolve(allowedRoot, dbPath);
  const relativePath = path.relative(allowedRoot, resolvedPath);

  if (relativePath.startsWith('..')) {
    throw new Error('db.sqlite: path must stay within the working directory');
  }

  return resolvedPath;
}

/**
 * Runs a single SQL statement against a SQLite database file (or an in-memory
 * database) and returns its result. A fresh connection is opened and closed
 * per call — this is a one-shot step, not a pooled/long-lived connection.
 *
 * SELECT-like statements return `{ output: <rows> }`; statements that don't
 * produce rows (INSERT/UPDATE/DELETE/DDL) return
 * `{ output: { changes, lastInsertRowid } }`.
 */
export async function dbSqlite(
  config: Record<string, unknown>,
  _context: WorkflowContext
): Promise<StepResult> {
  const { path: dbPath, query, params = [] } = config as unknown as DbSqliteConfig;

  if (!dbPath) throw new Error('db.sqlite: path is required');
  if (!query) throw new Error('db.sqlite: query is required');

  const resolvedPath = safeResolvePath(dbPath);

  if (resolvedPath !== IN_MEMORY) {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(resolvedPath);
  try {
    const stmt = db.prepare(query);
    if (stmt.reader) {
      const rows = stmt.all(...params);
      return { output: rows };
    }
    const info = stmt.run(...params);
    return { output: { changes: info.changes, lastInsertRowid: info.lastInsertRowid } };
  } catch (err) {
    throw new Error(`db.sqlite: ${(err as Error).message}`);
  } finally {
    db.close();
  }
}
