// DOM 生成の小さな道具。HTML 文字列は組み立てない(テキストは textContent で入れる)。

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...children);
  return el;
}

export function $(sel: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el;
}

/** tag と sel に合う要素を、そのタグの型で返す。タグをセレクターに含めるので、型と実際の要素が食い違わない */
export function $of<K extends keyof HTMLElementTagNameMap>(tag: K, sel: string): HTMLElementTagNameMap[K] {
  const el = document.querySelector<HTMLElementTagNameMap[K]>(`${tag}${sel}`);
  if (!el) throw new Error(`missing ${tag}${sel}`);
  return el;
}
