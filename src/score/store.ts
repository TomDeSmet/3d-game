/** Scoreboard persisted in IndexedDB, so it survives page reloads and sessions. */

export interface ScoreEntry {
  name: string;
  score: number;
  seconds: number;
  steps: number;
  /** Epoch milliseconds. */
  date: number;
}

const DB_NAME = 'hex-diorama';
const STORE = 'scores';

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function addScore(entry: ScoreEntry): Promise<void> {
  const db = await open();
  await request(db.transaction(STORE, 'readwrite').objectStore(STORE).add(entry));
}

/** All scores, best first. */
export async function allScores(): Promise<ScoreEntry[]> {
  const db = await open();
  const list = await request(db.transaction(STORE, 'readonly').objectStore(STORE).getAll() as IDBRequest<ScoreEntry[]>);
  return list.sort((a, b) => b.score - a.score || a.date - b.date);
}
