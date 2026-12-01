/* Tiny DOM helpers. Text always goes in as text nodes, never as HTML. */

type Child = Node | string | null | undefined | false;

export interface Props {
  class?: string;
  id?: string;
  type?: string;
  text?: string;
  attrs?: Record<string, string>;
  on?: Partial<Record<keyof HTMLElementEventMap, (e: Event) => void>>;
}

export interface Dom {
  h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props?: Props,
    ...children: Child[]
  ): HTMLElementTagNameMap[K];
  button(
    label: string,
    onClick: () => void,
    opts?: { class?: string; attrs?: Record<string, string> },
  ): HTMLButtonElement;
}

/** Element factory whose listeners all hang off one AbortSignal. */
export function createDom(signal: AbortSignal): Dom {
  const h = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Props = {},
    ...children: Child[]
  ): HTMLElementTagNameMap[K] => {
    return build(signal, tag, props, children);
  };
  return {
    h,
    button: (label, onClick, opts = {}) =>
      h('button', {
        type: 'button',
        class: `cth-btn ${opts.class ?? ''}`.trim(),
        text: label,
        attrs: opts.attrs,
        on: { click: onClick },
      }),
  };
}

function build<K extends keyof HTMLElementTagNameMap>(
  signal: AbortSignal,
  tag: K,
  props: Props,
  children: Child[],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.id) el.id = props.id;
  if (props.type) el.setAttribute('type', props.type);
  if (props.text !== undefined) el.textContent = props.text;
  if (props.attrs)
    for (const k of Object.keys(props.attrs))
      el.setAttribute(k, props.attrs[k]);
  if (props.on) {
    for (const k of Object.keys(props.on) as (keyof HTMLElementEventMap)[]) {
      const fn = props.on[k];
      if (fn) el.addEventListener(k, fn, { signal });
    }
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c);
  }
  return el;
}

let uid = 0;
export const nextId = (prefix: string) => `${prefix}-${++uid}`;

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.closest('[inert]') && el.getClientRects().length > 0,
  );
}
