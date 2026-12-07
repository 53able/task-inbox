// 通知の状態の唯一の持ち主。一覧・新着・タスク化済みをここだけで更新する。
// 単一スレッド(ブラウザのメインスレッド)で同期的に更新するので、排他は不要。

import type { Notice } from "./notice";

export interface NoticeItem {
  notice: Notice;
  /** 起動後に届いた通知か */
  arrived: boolean;
  converted: boolean;
  /** 届いたがまだタスク化していない */
  unread: boolean;
}

export class NotificationInbox {
  private notices: Array<Notice> = [];
  private readonly arrived = new Set<string>();
  private readonly converted = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(convertedIds: Iterable<string> = []) {
    for (const id of convertedIds) this.converted.add(id);
  }

  /** 既にある通知を取り込む。新着扱いにはしない。取り込みより先に届いた通知は先頭に残す */
  load(notices: Array<Notice>): void {
    const arrived = this.notices.filter((n) => this.arrived.has(n.id));
    const ids = new Set(arrived.map((n) => n.id));
    this.notices = [...arrived, ...notices.filter((n) => !ids.has(n.id))];
    this.emit();
  }

  /** 届いた通知を先頭に足す。同じ id は二重に足さない */
  receive(notice: Notice): void {
    if (this.has(notice.id)) return;
    this.notices.unshift(notice);
    this.arrived.add(notice.id);
    this.emit();
  }

  has(id: string): boolean {
    return this.notices.some((n) => n.id === id);
  }

  isConverted(id: string): boolean {
    return this.converted.has(id);
  }

  markConverted(id: string): void {
    if (this.converted.has(id)) return;
    this.converted.add(id);
    this.emit();
  }

  items(): Array<NoticeItem> {
    return this.notices.map((notice) => {
      const arrived = this.arrived.has(notice.id);
      const converted = this.converted.has(notice.id);
      return { notice, arrived, converted, unread: arrived && !converted };
    });
  }

  unreadCount(): number {
    return this.items().filter((i) => i.unread).length;
  }

  convertedIds(): Array<string> {
    return [...this.converted];
  }

  /** 一覧・新着・タスク化済みをすべて消す(「初期データに戻す」)。既にある通知は load で入れ直す */
  reset(): void {
    this.notices = [];
    this.arrived.clear();
    this.converted.clear();
    this.emit();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
