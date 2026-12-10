import { kvs, WhereConditions } from '@forge/kvs';

export async function listByPrefix<T>(prefix: string): Promise<T[]> {
  const values: T[] = [];
  let cursor: string | undefined;
  do {
    const query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(50);
    const page = await (cursor ? query.cursor(cursor) : query).getMany<T>();
    values.push(...page.results.map(({ value }) => value));
    cursor = page.nextCursor;
  } while (cursor);
  return values;
}

export async function putOnce<T>(key: string, value: T): Promise<T> {
  try {
    await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
    return value;
  } catch (error) {
    const existing = await kvs.get<T>(key);
    if (existing !== undefined) return existing;
    throw error;
  }
}

export async function withStorageLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  try {
    await kvs.set(key, true, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 2, unit: 'MINUTES' } });
  } catch (error) {
    if (await kvs.get(key)) throw new Error('This operation is already in progress. Try again shortly.');
    throw error;
  }
  try {
    return await operation();
  } finally {
    await kvs.delete(key);
  }
}
