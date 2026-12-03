import type BetterSqlite3 from 'better-sqlite3';
import type { Sku, SkuInput, SkuStatus } from '../../../shared/types';

export interface SkuRepository {
  list(): Sku[];
  getById(id: number): Sku | null;
  getByCode(code: string): Sku | null;
  create(input: SkuInput): Sku;
  update(id: number, input: SkuInput): Sku;
}

interface SkuRow {
  id: number;
  code: string;
  name: string;
  status: SkuStatus;
  note: string;
  created_at: string;
  updated_at: string;
}

function toSku(row: SkuRow): Sku {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    status: row.status,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createSkuRepository(db: BetterSqlite3.Database): SkuRepository {
  const selectAll = db.prepare('SELECT * FROM skus ORDER BY id ASC');
  const selectById = db.prepare('SELECT * FROM skus WHERE id = ?');
  // `code` is declared COLLATE NOCASE, so this lookup is case-insensitive.
  const selectByCode = db.prepare('SELECT * FROM skus WHERE code = ?');
  const insert = db.prepare(
    `INSERT INTO skus (code, name, status, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const updateById = db.prepare(
    `UPDATE skus SET code = ?, name = ?, status = ?, note = ?, updated_at = ?
     WHERE id = ?`,
  );

  function getById(id: number): Sku | null {
    const row = selectById.get(id) as SkuRow | undefined;
    return row ? toSku(row) : null;
  }

  return {
    list() {
      return (selectAll.all() as SkuRow[]).map(toSku);
    },
    getById,
    getByCode(code: string) {
      const row = selectByCode.get(code) as SkuRow | undefined;
      return row ? toSku(row) : null;
    },
    create(input: SkuInput) {
      const now = new Date().toISOString();
      const result = insert.run(input.code.trim(), input.name, input.status, input.note, now, now);
      return getById(Number(result.lastInsertRowid))!;
    },
    update(id: number, input: SkuInput) {
      const now = new Date().toISOString();
      const result = updateById.run(
        input.code.trim(),
        input.name,
        input.status,
        input.note,
        now,
        id,
      );
      if (result.changes === 0) {
        throw new Error(`SKU 不存在：${id}`);
      }
      return getById(id)!;
    },
  };
}
