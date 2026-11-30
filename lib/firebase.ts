import { initializeApp, getApps, getApp } from 'firebase/app';
import { getDatabase, ref, onValue, set, update, remove, get, child } from 'firebase/database';

export const FIREBASE_DATABASE_URL = "https://docugen-676bf-default-rtdb.asia-southeast1.firebasedatabase.app";

const firebaseConfig = {
  projectId: "docugen-676bf",
  databaseURL: FIREBASE_DATABASE_URL,
};

// Initialize Firebase App
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const database = getDatabase(app);

export { app, database, ref, onValue, set, update, remove, get, child };

// Root node name for project:
// - Nếu có biến môi trường NEXT_PUBLIC_FIREBASE_DB_NODE -> ưu tiên dùng biến đó.
// - Khi chạy local (NODE_ENV === 'development' hoặc localhost) -> tự động dùng 'gmm-task-test' để không ảnh hưởng data thật.
// - Khi deploy production -> tự động dùng 'gmm-task'.
const getDbRootNode = (): string => {
  if (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_FIREBASE_DB_NODE) {
    return process.env.NEXT_PUBLIC_FIREBASE_DB_NODE.trim();
  }
  if (typeof process !== 'undefined' && process.env.NODE_ENV === 'development') {
    return 'gmm-task-test';
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') {
      return 'gmm-task-test';
    }
  }
  return 'gmm-task';
};

export const PROD_DB_ROOT_NODE = 'gmm-task';
export const DB_ROOT_NODE = getDbRootNode();
export const IS_TEST_DB = DB_ROOT_NODE !== PROD_DB_ROOT_NODE;

/**
 * Strictly true ONLY when running locally (localhost / 127.0.0.1) AND connected to a test DB node
 * (never true on Vercel production/preview deployments or when pointing directly at 'gmm-task').
 */
export const isLocalTestDbEnvironment = (): boolean => {
  if (!IS_TEST_DB || DB_ROOT_NODE === PROD_DB_ROOT_NODE) return false;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
  }
  return typeof process !== 'undefined' && process.env.NODE_ENV === 'development';
};

export interface SyncProdToTestResult {
  tasksCount: number;
  usersCount: number;
  milestonesCount: number;
  ticketsCount: number;
  archivesCount: number;
  syncedAt: string;
}

const countCollectionEntries = (val: unknown): number => {
  if (!val) return 0;
  if (Array.isArray(val)) return val.filter(Boolean).length;
  if (typeof val === 'object') return Object.keys(val as Record<string, unknown>).length;
  return 0;
};

/**
 * Clones the entire production root node (`gmm-task`) into the local test root node (`gmm-task-test`).
 * Strictly READ-ONLY on `gmm-task` and blocked outside local test environments.
 */
export const syncProdToTestDatabase = async (): Promise<SyncProdToTestResult> => {
  if (!isLocalTestDbEnvironment() || DB_ROOT_NODE === PROD_DB_ROOT_NODE) {
    throw new Error('Thao tác Sync Data chỉ được phép chạy ở môi trường Local Test DB.');
  }

  const prodSnap = await get(ref(database, PROD_DB_ROOT_NODE));
  if (!prodSnap.exists()) {
    throw new Error(`Không tìm thấy dữ liệu nguồn tại node "${PROD_DB_ROOT_NODE}".`);
  }

  const prodData = prodSnap.val();
  if (!prodData || typeof prodData !== 'object' || Object.keys(prodData).length === 0) {
    throw new Error(`Dữ liệu nguồn tại "${PROD_DB_ROOT_NODE}" đang rỗng, đã hủy đồng bộ để bảo vệ Test DB.`);
  }

  const syncedAt = new Date().toISOString();
  const payload = {
    ...(prodData as Record<string, unknown>),
    _syncedFromProdAt: syncedAt,
  };

  await set(ref(database, DB_ROOT_NODE), payload);

  const dataRecord = prodData as Record<string, unknown>;
  return {
    tasksCount: countCollectionEntries(dataRecord.tasks),
    usersCount: countCollectionEntries(dataRecord.users),
    milestonesCount: countCollectionEntries(dataRecord.milestones),
    ticketsCount: countCollectionEntries(dataRecord.tickets),
    archivesCount: countCollectionEntries(dataRecord.weeklyArchives),
    syncedAt,
  };
};

