// 失敗しても動く保存先。プライベートモード等で localStorage を取り出せない・読めない・書けないときも例外を投げない。

export interface SafeStorage {
  /** 読めなければ null */
  getItem(key: string): string | null;
  /** 書けなければ何もしない */
  setItem(key: string, value: string): void;
}

/** get() で取り出した Storage を包み、取り出し・読み書きの例外を握りつぶす */
export function createSafeStorage(get: () => Storage | null): SafeStorage {
  return {
    getItem(key) {
      try {
        return get()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        get()?.setItem(key, value);
      } catch {
        /* プライベートモード等では保存しない */
      }
    },
  };
}
