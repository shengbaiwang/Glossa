import { sanitizeWarichuHTML } from '../services/transformers/warichu';

/**
 * Keep one source element per note. Fixed-size inline slots wrap naturally.
 * Their inline parent's fragments give all physical line breaks in one read.
 * The first slot of each line hosts its two text rows in source order.
 */
const layouts = new WeakMap<
  HTMLElement,
  {
    formatted?: (start: number, end: number) => DocumentFragment;
    track: HTMLElement;
    slots: HTMLElement[];
    boundaries: string;
    offsets: number[];
  }
>();

const layoutSpan = (doc: Document, className: string) => {
  const el = doc.createElementNS('http://www.w3.org/1999/xhtml', 'span');
  el.className = className;
  el.setAttribute('cfi-skip', '');
  return el;
};

// Resolve formatting once in an inert template. Offsets are UTF-16, as in
// DOM Range and CFI. Cloning the common ancestor chain retains nested styling
// even when both ends of a row fall inside the same formatted word.
function formattedRows(doc: Document, text: string, html?: string) {
  if (!html || html === text) return;
  const template = doc.createElementNS(
    'http://www.w3.org/1999/xhtml',
    'template',
  ) as HTMLTemplateElement;
  template.innerHTML = sanitizeWarichuHTML(html).html;
  const root = template.content;
  if (root.textContent !== text) return;
  for (const el of root.querySelectorAll('*')) {
    el.removeAttribute('id');
    el.setAttribute('cfi-skip', '');
  }
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { text: Text; start: number; end: number }[] = [];
  let end = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const run = node as Text;
    if (run.length) nodes.push({ text: run, start: end, end: (end += run.length) });
  }
  const at = (offset: number) => {
    let lo = 0,
      hi = nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (nodes[mid]!.end <= offset) lo = mid + 1;
      else hi = mid;
    }
    return nodes[lo]!;
  };
  return (start: number, end: number) => {
    const fragment = doc.createDocumentFragment();
    if (start === end) return fragment;
    const first = at(start),
      last = at(end - 1);
    const range = doc.createRange();
    range.setStart(first.text, start - first.start);
    range.setEnd(last.text, end - last.start);
    let result: Node = range.cloneContents();
    let ancestor: Node | null = range.commonAncestorContainer;
    if (ancestor.nodeType === Node.TEXT_NODE) ancestor = ancestor.parentNode;
    while (ancestor && ancestor !== root) {
      const wrapper = ancestor.cloneNode(false);
      wrapper.appendChild(result);
      result = wrapper;
      ancestor = ancestor.parentNode;
    }
    fragment.append(result);
    return fragment;
  };
}

export function layoutWarichu(doc: Document): void {
  for (const note of doc.querySelectorAll<HTMLElement>('.warichu-pending')) {
    const text = note.dataset['text'];
    if (!text) continue;
    const offsets = [0];
    for (const char of text) offsets.push(offsets[offsets.length - 1]! + char.length);
    const track = layoutSpan(doc, 'warichu-track');
    const slots = Array.from({ length: Math.ceil((offsets.length - 1) / 4) }, () =>
      layoutSpan(doc, 'warichu-slot'),
    );
    for (const slot of slots) track.append(slot);
    const paren = (key: 'open' | 'close') => {
      const el = layoutSpan(doc, 'warichu-' + key);
      el.textContent = note.dataset[key] || '';
      return el;
    };
    note.classList.replace('warichu-pending', 'warichu-head');
    note.replaceChildren(paren('open'), track, paren('close'));
    layouts.set(note, {
      track,
      slots,
      boundaries: '',
      offsets,
      formatted: formattedRows(doc, text, note.dataset['html']),
    });
  }
  relayoutWarichu(doc);
}

const noStart = /^[，。、）」』】〕］！？：；．‥…・]/u;

export function relayoutWarichu(doc: Document): void {
  // Finish every geometry read before changing any note. Text rows are out
  // of flow so redistributing them cannot change these measured boundaries.
  const changes = [];
  for (const note of doc.querySelectorAll<HTMLElement>('.warichu-head')) {
    const layout = layouts.get(note);
    if (!layout) continue;
    const { track, slots } = layout;
    const vertical = doc.defaultView?.getComputedStyle(track).writingMode.startsWith('vertical');
    const axis = vertical ? 'height' : 'width';
    const unit = slots[0]!.getBoundingClientRect()[axis];
    let counts = unit
      ? Array.from(track.getClientRects(), (rect) => Math.round(rect[axis] / unit)).filter(
          (count) => count > 0,
        )
      : [];
    // A bidi isolate keeps each physical fragment contiguous. A hidden or
    // partially laid out document will be retried on the next stabilization.
    if (counts.reduce((sum, n) => sum + n, 0) !== slots.length) {
      if (layout.boundaries) continue;
      counts = slots.map(() => 1);
    }
    const boundaries = counts.join(',');
    if (boundaries !== layout.boundaries) changes.push({ note, layout, counts, boundaries });
  }

  for (const { note, layout, counts, boundaries } of changes) {
    const { slots, offsets } = layout;
    const text = note.dataset['text']!;
    const makeRow = (start: number, end: number) => {
      const row = layoutSpan(doc, 'warichu-line');
      if (layout.formatted) row.append(layout.formatted(start, end));
      else row.textContent = text.slice(start, end);
      return row;
    };
    for (const slot of slots) if (slot.firstChild) slot.replaceChildren();
    let first = 0;
    for (const count of counts) {
      const start = first * 4;
      const end = Math.min((first + count) * 4, offsets.length - 1);
      let mid = start + Math.ceil((end - start) / 2);
      if (mid > start + 1 && noStart.test(text.slice(offsets[mid], offsets[end]))) mid--;
      const rows = layoutSpan(doc, 'warichu-rows');
      rows.style.inlineSize = count * 2 + 'em';
      rows.append(makeRow(offsets[start]!, offsets[mid]!), makeRow(offsets[mid]!, offsets[end]!));
      slots[first]!.append(rows);
      first += count;
    }
    layout.boundaries = boundaries;
  }
  if (changes.length) doc.dispatchEvent(new Event('warichu-layout'));
}

// ── HTML slicing helpers ──────────────────────────────────────────────

/**
 * Slice an HTML string by visible character positions [start, end).
 * Tags are preserved and properly opened/closed. Tags that were already open
 * before `start` are re-emitted at the beginning of the slice so the result
 * stays well-formed. HTML entities (e.g. `&amp;`) are treated as one visible
 * character.
 */
export function sliceHtml(html: string, start: number, end: number): string {
  let visibleIdx = 0;
  let i = 0;
  let result = '';
  const openTags: string[] = [];
  let entered = false;

  const enterSlice = () => {
    if (entered) return;
    entered = true;
    for (const t of openTags) result += `<${t}>`;
  };

  while (i < html.length && visibleIdx < end) {
    if (html[i] === '<') {
      const tagEnd = html.indexOf('>', i);
      if (tagEnd === -1) break;
      const tag = html.slice(i, tagEnd + 1);
      const isClosing = tag.startsWith('</');
      const isSelfClosing = tag.endsWith('/>');
      if (visibleIdx >= start) {
        enterSlice();
        result += tag;
      }
      if (!isClosing && !isSelfClosing) {
        const tagName = tag.match(/^<(\w+)/)?.[1] || '';
        if (tagName) openTags.push(tagName);
      } else if (isClosing) {
        const tagName = tag.match(/^<\/(\w+)/)?.[1] || '';
        const lastOpen = openTags.lastIndexOf(tagName);
        if (lastOpen !== -1) openTags.splice(lastOpen, 1);
      }
      i = tagEnd + 1;
    } else {
      const charLen = entityLengthAt(html, i);
      if (visibleIdx >= start && visibleIdx < end) {
        enterSlice();
        result += html.slice(i, i + charLen);
      }
      visibleIdx++;
      i += charLen;
    }
  }

  // Close any unclosed tags
  for (let t = openTags.length - 1; t >= 0; t--) {
    result += `</${openTags[t]}>`;
  }

  return result;
}

/**
 * Length of the visible character starting at `i` — 1 for normal chars,
 * or the entity length (e.g. 5 for `&amp;`) when an entity starts here.
 */
function entityLengthAt(html: string, i: number): number {
  if (html[i] !== '&') return 1;
  const semi = html.indexOf(';', i + 1);
  if (semi === -1 || semi - i >= 10) return 1;
  // Validate entity body to avoid swallowing arbitrary `&...;` text
  const body = html.slice(i + 1, semi);
  return /^#?[a-zA-Z0-9]+$/.test(body) ? semi - i + 1 : 1;
}

/**
 * Remove the first visible (non-tag) character from an HTML string.
 * HTML entities (e.g. `&amp;`) are treated as one visible character and
 * removed in their entirety.
 */
export function removeFirstVisibleChar(html: string): string {
  let i = 0;
  while (i < html.length) {
    if (html[i] === '<') {
      const end = html.indexOf('>', i);
      if (end === -1) break;
      i = end + 1;
    } else {
      // Found first visible char — remove it (full entity if applicable)
      const charLen = entityLengthAt(html, i);
      return html.slice(0, i) + html.slice(i + charLen);
    }
  }
  return html;
}

/**
 * Remove the last visible (non-tag) character from an HTML string.
 * HTML entities (e.g. `&amp;`) are treated as one visible character and
 * removed in their entirety.
 */
export function removeLastVisibleChar(html: string): string {
  let i = html.length - 1;
  while (i >= 0) {
    if (html[i] === '>') {
      const start = html.lastIndexOf('<', i);
      if (start === -1) break;
      i = start - 1;
    } else if (html[i] === ';') {
      // Possible entity end — look back for `&` and validate the body.
      const amp = html.lastIndexOf('&', i);
      if (amp !== -1 && i - amp < 10) {
        const body = html.slice(amp + 1, i);
        if (/^#?[a-zA-Z0-9]+$/.test(body)) {
          return html.slice(0, amp) + html.slice(i + 1);
        }
      }
      return html.slice(0, i) + html.slice(i + 1);
    } else {
      // Found last visible char — remove it
      return html.slice(0, i) + html.slice(i + 1);
    }
  }
  return html;
}
