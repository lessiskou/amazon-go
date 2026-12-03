import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';

function makeRepo() {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return { db, repo: createSkuRepository(db) };
}

describe('sku repository', () => {
  it('creates, lists and finds SKUs case-insensitively', () => {
    const { repo } = makeRepo();
    const sku = repo.create({ code: 'ABC-01', name: '测试产品', status: 'active', note: '' });
    expect(repo.getByCode('abc-01')?.id).toBe(sku.id);
    expect(repo.list()).toHaveLength(1);
  });

  it('rejects duplicate codes and persists status changes', () => {
    const { db, repo } = makeRepo();
    const sku = repo.create({ code: 'ABC-01', name: '测试产品', status: 'active', note: '' });
    expect(() => repo.create({ code: 'abc-01', name: '重复', status: 'active', note: '' }))
      .toThrow();
    const updated = repo.update(sku.id, { code: 'ABC-01', name: '改名', status: 'paused', note: 'n' });
    expect(updated.status).toBe('paused');
    expect(updated.name).toBe('改名');
    db.close();
  });
});
