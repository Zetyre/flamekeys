/**
 * A splicing XML reader. The source text is kept; every node remembers its span in it, and edits are text splices.
 * Nothing is ever re-serialised, so what Flamekeys does not touch is written back byte for byte (promise 1).
 *
 * Files are handled as "binary strings" (one char per byte, see bytesToBinary) so that even a file with
 * invalid UTF-8 survives a round trip. Use decodeUtf8() on anything shown to the user.
 */

export interface XNode {
  tag: string;
  /** Attribute values, entity-decoded, still as binary strings. */
  attrs: Record<string, string>;
  /** Outer span [start, end) in the source. */
  start: number;
  end: number;
  /** Inner span [innerStart, innerEnd): between the tags. Empty and equal to `end` for a self-closing node. */
  innerStart: number;
  innerEnd: number;
  selfClosing: boolean;
  children: XNode[];
  parent: XNode | null;
}

export interface XDoc {
  src: string;
  root: XNode;
  /** The newline the file uses ("\r\n" or "\n"). */
  newline: string;
}

export class XmlError extends Error {
  constructor(message: string, public pos: number) {
    super(`${message} (at offset ${pos})`);
    this.name = 'XmlError';
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return Object.hasOwn(ENTITIES, e) ? ENTITIES[e] : m;
  });
}

export function encodeEntities(s: string): string {
  return s.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
}

const isNameChar = (c: number) =>
  (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 45 || c === 46 || c === 58 || c >= 128;
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;

export function parseXml(src: string): XDoc {
  const n = src.length;
  let i = 0;
  let root: XNode | null = null;
  const stack: XNode[] = [];

  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    i = lt;
    const c1 = src.charCodeAt(i + 1);
    if (c1 === 63 /* ? */) {
      const e = src.indexOf('?>', i + 2);
      if (e < 0) throw new XmlError('Unterminated processing instruction', i);
      i = e + 2;
    } else if (c1 === 33 /* ! */) {
      if (src.startsWith('<!--', i)) {
        const e = src.indexOf('-->', i + 4);
        if (e < 0) throw new XmlError('Unterminated comment', i);
        i = e + 3;
      } else if (src.startsWith('<![CDATA[', i)) {
        const e = src.indexOf(']]>', i + 9);
        if (e < 0) throw new XmlError('Unterminated CDATA section', i);
        i = e + 3;
      } else {
        // DOCTYPE and friends: skip to the matching '>' (internal subsets in [] are honoured).
        let depth = 0;
        let j = i + 2;
        for (; j < n; j++) {
          const ch = src.charCodeAt(j);
          if (ch === 91) depth++;
          else if (ch === 93) depth--;
          else if (ch === 62 && depth <= 0) break;
        }
        if (j >= n) throw new XmlError('Unterminated declaration', i);
        i = j + 1;
      }
    } else if (c1 === 47 /* / */) {
      let j = i + 2;
      while (j < n && isNameChar(src.charCodeAt(j))) j++;
      const tag = src.slice(i + 2, j);
      while (j < n && isSpace(src.charCodeAt(j))) j++;
      if (src.charCodeAt(j) !== 62) throw new XmlError(`Malformed closing tag </${tag}`, i);
      const open = stack.pop();
      if (!open) throw new XmlError(`Closing tag </${tag}> without an opening tag`, i);
      if (open.tag !== tag) throw new XmlError(`Closing tag </${tag}> does not match <${open.tag}>`, i);
      open.innerEnd = i;
      open.end = j + 1;
      i = j + 1;
    } else {
      let j = i + 1;
      while (j < n && isNameChar(src.charCodeAt(j))) j++;
      if (j === i + 1) throw new XmlError('Unexpected "<"', i);
      const tag = src.slice(i + 1, j);
      const attrs: Record<string, string> = {};
      let selfClosing = false;
      for (;;) {
        while (j < n && isSpace(src.charCodeAt(j))) j++;
        if (j >= n) throw new XmlError(`Unterminated tag <${tag}`, i);
        const ch = src.charCodeAt(j);
        if (ch === 62) { j++; break; }
        if (ch === 47) {
          if (src.charCodeAt(j + 1) !== 62) throw new XmlError(`Malformed tag <${tag}`, j);
          selfClosing = true;
          j += 2;
          break;
        }
        const ns = j;
        while (j < n && isNameChar(src.charCodeAt(j))) j++;
        if (j === ns) throw new XmlError(`Malformed attribute in <${tag}>`, j);
        const an = src.slice(ns, j);
        while (j < n && isSpace(src.charCodeAt(j))) j++;
        if (src.charCodeAt(j) !== 61) throw new XmlError(`Attribute ${an} without a value in <${tag}>`, j);
        j++;
        while (j < n && isSpace(src.charCodeAt(j))) j++;
        const q = src.charCodeAt(j);
        if (q !== 34 && q !== 39) throw new XmlError(`Attribute ${an} is not quoted in <${tag}>`, j);
        const qe = src.indexOf(q === 34 ? '"' : "'", j + 1);
        if (qe < 0) throw new XmlError(`Unterminated attribute ${an} in <${tag}>`, j);
        attrs[an] = decodeEntities(src.slice(j + 1, qe));
        j = qe + 1;
      }
      const parent = stack.length ? stack[stack.length - 1] : null;
      const node: XNode = {
        tag, attrs, start: i, end: j, innerStart: j, innerEnd: j, selfClosing, children: [], parent,
      };
      if (parent) parent.children.push(node);
      else if (!root) root = node;
      else throw new XmlError('More than one root element', i);
      if (!selfClosing) stack.push(node);
      i = j;
    }
  }
  if (stack.length) throw new XmlError(`<${stack[stack.length - 1].tag}> is never closed`, stack[stack.length - 1].start);
  if (!root) throw new XmlError('No root element', 0);
  const firstNl = src.indexOf('\n');
  const newline = firstNl > 0 && src.charCodeAt(firstNl - 1) === 13 ? '\r\n' : '\n';
  return { src, root, newline };
}

/** The text of a leaf node: entity-decoded, CDATA unwrapped, not trimmed. */
export function nodeText(doc: XDoc, node: XNode): string {
  const raw = doc.src.slice(node.innerStart, node.innerEnd);
  if (raw.indexOf('<![CDATA[') >= 0) {
    return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, body: string) => body.replace(/&/g, '&amp;'))
      .replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m) => decodeEntities(m));
  }
  return decodeEntities(raw);
}

export function child(node: XNode, tag: string, name?: string): XNode | null {
  for (const c of node.children) if (c.tag === tag && (name === undefined || c.attrs.name === name)) return c;
  return null;
}

export function childrenOf(node: XNode, tag: string): XNode[] {
  return node.children.filter((c) => c.tag === tag);
}

/** The whitespace that precedes a node on its own line ("" when the node does not start a line). */
export function indentOf(doc: XDoc, node: XNode): string {
  let s = node.start;
  while (s > 0) {
    const c = doc.src.charCodeAt(s - 1);
    if (c === 32 || c === 9) s--;
    else break;
  }
  if (s === 0 || doc.src.charCodeAt(s - 1) === 10) return doc.src.slice(s, node.start);
  return '';
}

/** True when the node is the first thing on its line. */
export function startsLine(doc: XDoc, node: XNode): boolean {
  let s = node.start;
  while (s > 0) {
    const c = doc.src.charCodeAt(s - 1);
    if (c === 32 || c === 9) s--;
    else break;
  }
  return s === 0 || doc.src.charCodeAt(s - 1) === 10;
}

export interface Splice {
  start: number;
  end: number;
  text: string;
}

/** Apply non-overlapping splices to a text. Splices that touch the same offset are applied in the order given. */
export function applySplices(src: string, splices: Splice[]): string {
  if (!splices.length) return src;
  const order = splices.map((s, k) => ({ s, k })).sort((a, b) => a.s.start - b.s.start || a.k - b.k);
  const out: string[] = [];
  let pos = 0;
  for (const { s } of order) {
    if (s.start < pos) throw new Error(`Overlapping edits at offset ${s.start}`);
    if (s.end < s.start) throw new Error('Edit with a negative length');
    out.push(src.slice(pos, s.start), s.text);
    pos = s.end;
  }
  out.push(src.slice(pos));
  return out.join('');
}

// ---------------------------------------------------------------- bytes <-> binary strings

export function bytesToBinary(bytes: Uint8Array): string {
  const parts: string[] = [];
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CH) as unknown as number[]));
  }
  return parts.join('');
}

export function binaryToBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

/** For display: read a binary string as UTF-8 (falls back to the string itself when it is not valid UTF-8). */
export function decodeUtf8(binary: string): string {
  let ascii = true;
  for (let i = 0; i < binary.length; i++) if (binary.charCodeAt(i) > 127) { ascii = false; break; }
  if (ascii) return binary;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(binaryToBytes(binary));
  } catch {
    return binary;
  }
}

/** For text typed by the user that must go into a file: UTF-8 bytes as a binary string. */
export function encodeUtf8(text: string): string {
  return bytesToBinary(new TextEncoder().encode(text));
}
