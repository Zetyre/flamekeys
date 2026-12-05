import { describe, expect, it } from 'vitest';
import { applySplices, binaryToBytes, bytesToBinary, child, decodeUtf8, encodeUtf8, nodeText, parseXml, XmlError } from '../src/core/xml';
import { formatNumber, formatTime, parseNumbers } from '../src/core/num';

describe('xml', () => {
  const src = `<?xml version="1.0" encoding="utf-8"?>\r\n<!-- c <x> -->\r\n<world name="W &amp; &quot;co&quot;">\r\n\t<int name='v'>2</int>\r\n\t<real name="a"/>\r\n\t<s><![CDATA[ if a < b then 1 else 2 ]]></s>\r\n</world>\r\n`;
  it('keeps spans', () => {
    const d = parseXml(src);
    expect(d.newline).toBe('\r\n');
    expect(d.root.tag).toBe('world');
    expect(d.root.attrs.name).toBe('W & "co"');
    expect(d.root.children.map((c) => c.tag)).toEqual(['int', 'real', 's']);
    const int = child(d.root, 'int', 'v')!;
    expect(src.slice(int.start, int.end)).toBe(`<int name='v'>2</int>`);
    expect(nodeText(d, int)).toBe('2');
    expect(d.root.children[1].selfClosing).toBe(true);
    expect(nodeText(d, d.root.children[2])).toBe(' if a < b then 1 else 2 ');
  });
  it('splices', () => {
    const d = parseXml(src);
    const int = child(d.root, 'int', 'v')!;
    const out = applySplices(src, [{ start: int.innerStart, end: int.innerEnd, text: '3' }]);
    expect(out).toBe(src.replace('>2<', '>3<'));
    expect(applySplices(src, [])).toBe(src);
    expect(() => applySplices(src, [{ start: 5, end: 9, text: '' }, { start: 7, end: 8, text: '' }])).toThrow();
  });
  it('rejects broken files', () => {
    expect(() => parseXml('<a><b></a>')).toThrow(XmlError);
    expect(() => parseXml('<a>')).toThrow(XmlError);
    expect(() => parseXml('nothing')).toThrow(XmlError);
  });
  it('keeps every byte', () => {
    const bytes = new Uint8Array(256).map((_, i) => i);
    expect(Array.from(binaryToBytes(bytesToBinary(bytes)))).toEqual(Array.from(bytes));
    expect(decodeUtf8(encodeUtf8('Niño ✦'))).toBe('Niño ✦');
    expect(decodeUtf8('\xff\xfe')).toBe('\xff\xfe');
  });
});

describe('numbers', () => {
  it('writes the shortest text that round-trips, without exponents', () => {
    for (const x of [0, 1, -1, 0.1, 1 / 3, 1e-7, -2.5e-10, 1e21, 123456789.125, 5e-324, 1.7976931348623157e308, 0.000001, 1e-6 / 3]) {
      const s = formatNumber(x);
      expect(s).not.toMatch(/e/i);
      expect(Number(s)).toBe(x);
    }
    expect(formatNumber(1e-7)).toBe('0.0000001');
    expect(formatNumber(-0)).toBe('0');
    expect(() => formatNumber(NaN)).toThrow();
  });
  it('writes knot times with at most 9 decimals', () => {
    expect(formatTime(1 / 3)).toBe('0.333333333');
    expect(formatTime(2)).toBe('2');
    expect(formatTime(0.1 + 0.2)).toBe('0.3');
  });
  it('parses tables', () => {
    expect(parseNumbers(' 0 2.5\r\n 5 -1e-3 ')).toEqual([0, 2.5, 5, -0.001]);
  });
});
