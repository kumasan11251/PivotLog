import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, doc, getDocsFromServer, getFirestore, setDoc } from '@react-native-firebase/firestore';
import { getCurrentUser } from '../services/firebase/auth';
import { COLLECTIONS } from '../services/firebase/config';
import { emptyWeeklyGoals, type WeeklyGoals } from '../types/weeklyGoal';

interface CachedWeek {
  value: WeeklyGoals;
  mutationId: string;
  pending: boolean;
}
type Cache = Record<string, CachedWeek>;
const PREFIX = '@pivot_log_weekly_goals_v1_';
const keyFor = (uid: string | null) => `${PREFIX}${uid ?? 'guest'}`;
const locks = new Map<string, Promise<unknown>>();
const syncing = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const epochs = new Map<string, number>();
const notify = () => listeners.forEach((listener) => listener());

export const subscribeWeeklyGoals = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** ネットワーク待ちを含めず、ローカルの read-modify-write だけを直列化する。 */
const serial = <T>(uid: string | null, task: () => Promise<T>): Promise<T> => {
  const key = keyFor(uid);
  const next = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(task);
  locks.set(key, next);
  void next.finally(() => { if (locks.get(key) === next) locks.delete(key); }).catch(() => {});
  return next;
};

const read = async (uid: string | null): Promise<Cache> => {
  const raw = await AsyncStorage.getItem(keyFor(uid));
  return raw ? JSON.parse(raw) as Cache : {};
};

export const loadWeeklyGoals = (uid: string | null, week: string): Promise<WeeklyGoals> =>
  serial(uid, async () => (await read(uid))[week]?.value ?? emptyWeeklyGoals());

export const hasPendingWeeklyGoals = (uid: string | null): Promise<boolean> =>
  serial(uid, async () => Object.values(await read(uid)).some((entry) => entry.pending));

/** 保存完了とは端末への永続化完了を指す。未送信フラグも同じ書き込みで保存する。 */
export const updateWeeklyGoals = (
  uid: string | null,
  week: string,
  update: (current: WeeklyGoals) => WeeklyGoals | null
): Promise<boolean> => serial(uid, async () => {
  if ((getCurrentUser()?.uid ?? null) !== uid) throw new Error('アカウントが切り替わりました');
  const cache = await read(uid);
  const value = update(cache[week]?.value ?? emptyWeeklyGoals());
  if (!value) return false;
  cache[week] = {
    value,
    mutationId: `${Date.now()}_${Math.random().toString(36).slice(2)}`,
    pending: uid !== null,
  };
  await AsyncStorage.setItem(keyFor(uid), JSON.stringify(cache));
  notify();
  return true;
});

/** UIDを開始時に固定し、最新の未送信内容だけを順番に送る。空の週も削除状態として保持。 */
export const syncWeeklyGoals = (uid: string | null = getCurrentUser()?.uid ?? null): Promise<void> => {
  if (!uid || getCurrentUser()?.uid !== uid) return Promise.resolve();
  const existing = syncing.get(uid);
  if (existing) return existing;
  const epoch = epochs.get(uid) ?? 0;
  const active = () => getCurrentUser()?.uid === uid && (epochs.get(uid) ?? 0) === epoch;
  const goalsRef = collection(getFirestore(), COLLECTIONS.USERS, uid, COLLECTIONS.WEEKLY_GOALS);
  const work = async () => {
    while (active()) {
      const pending = await serial(uid, async () => Object.entries(await read(uid)).find(([, entry]) => entry.pending));
      if (!pending || !active()) break;
      const [week, entry] = pending;
      await setDoc(doc(goalsRef, week), { ...entry.value, mutationId: entry.mutationId });
      if (!active()) return;
      await serial(uid, async () => {
        if (!active()) return;
        const cache = await read(uid);
        if (cache[week]?.mutationId === entry.mutationId) {
          cache[week].pending = false;
          await AsyncStorage.setItem(keyFor(uid), JSON.stringify(cache));
        }
      });
      notify();
    }
    if (!active()) return;
    // 取得中のローカル編集や、まだサーバーへ届いていない内容は上書きしない。
    const before = await serial(uid, () => read(uid));
    const remote = await getDocsFromServer(goalsRef);
    if (!active()) return;
    await serial(uid, async () => {
      if (!active()) return;
      const cache = await read(uid);
      for (const docSnap of remote.docs) {
        const data = docSnap.data();
        if (cache[docSnap.id]?.pending || cache[docSnap.id]?.mutationId !== before[docSnap.id]?.mutationId) continue;
        if (!Array.isArray(data.goals) || !data.resolutions || typeof data.mutationId !== 'string') continue;
        cache[docSnap.id] = { value: { goals: data.goals, resolutions: data.resolutions }, mutationId: data.mutationId, pending: false };
      }
      await AsyncStorage.setItem(keyFor(uid), JSON.stringify(cache));
    });
    notify();
  };
  const promise = work().then(async () => {
    syncing.delete(uid);
    // サーバー取得中に保存された変更も、次の画面復帰を待たずに送信する。
    if (active() && await hasPendingWeeklyGoals(uid)) await syncWeeklyGoals(uid);
  }, (error: unknown) => {
    syncing.delete(uid);
    throw error;
  });
  syncing.set(uid, promise);
  return promise;
};

/** アカウント削除前に呼び出し、進行中の同期によるキャッシュ復活を防ぐ。 */
export const clearWeeklyGoals = async (): Promise<void> => {
  const uid = getCurrentUser()?.uid ?? null;
  if (uid) epochs.set(uid, (epochs.get(uid) ?? 0) + 1);
  await serial(uid, () => AsyncStorage.removeItem(keyFor(uid)));
  if (uid) await serial(null, () => AsyncStorage.removeItem(keyFor(null)));
  notify();
};
