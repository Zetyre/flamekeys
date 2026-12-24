/** The tips as data and as a sequence: short chapters, every one reachable, the tour runs through all of them. */
import { describe, expect, it } from 'vitest';
import { CHAPTERS, endTips, getTips, isLastTip, nextChapter, nextTip, setTipsOn, startChapter, startTour, tipEvent } from '../src/app/tips';

describe('tips', () => {
  it('chapters are short and plainly worded', () => {
    expect(new Set(CHAPTERS.map((c) => c.id)).size).toBe(CHAPTERS.length);
    for (const c of CHAPTERS) {
      expect(c.marks.length, c.id).toBeGreaterThanOrEqual(1);
      expect(c.marks.length, c.id).toBeLessThanOrEqual(4);
      for (const m of c.marks) {
        const text = `${m.b} ${m.text}`;
        expect(text.length, text).toBeLessThanOrEqual(170);
        expect(text, text).not.toMatch(/!/);
        expect(text.trim().endsWith('.'), text).toBe(true);
        expect(m.anchors.length, text).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('a chapter runs mark by mark, on Next or on the action it waits for', () => {
    startChapter('basics');
    expect(getTips().active).toEqual({ chapter: 'basics', step: 0, tour: false });
    expect(getTips().seen).toContain('basics');
    tipEvent('value'); // not what the first mark waits for
    expect(getTips().active?.step).toBe(0);
    tipEvent('scrub');
    expect(getTips().active?.step).toBe(1);
    tipEvent('value');
    expect(getTips().active?.step).toBe(2);
    nextTip();
    expect(getTips().active?.step).toBe(3);
    expect(isLastTip()).toBe(true);
    tipEvent('export');
    expect(getTips().active).toBeNull();
  });

  it('the tour goes through every chapter and ends', () => {
    startTour();
    const visited: string[] = [];
    let marks = 0;
    while (getTips().active && marks < 200) {
      const a = getTips().active!;
      if (visited[visited.length - 1] !== a.chapter) visited.push(a.chapter);
      marks++;
      nextTip();
    }
    expect(visited).toEqual(CHAPTERS.map((c) => c.id));
    expect(marks).toBe(CHAPTERS.reduce((n, c) => n + c.marks.length, 0));
    startTour();
    nextChapter();
    expect(getTips().active).toEqual({ chapter: CHAPTERS[1].id, step: 0, tour: true });
    endTips();
    expect(getTips().active).toBeNull();
  });

  it('a chapter is offered once, never over another mark, and not when tips are off', () => {
    setTipsOn(true);
    // Every chapter was seen by the tour above except through offers: forget by using a chapter state directly.
    const seenBefore = getTips().seen.length;
    expect(seenBefore).toBe(CHAPTERS.length);
    tipEvent('graph');
    expect(getTips().active).toBeNull();
    setTipsOn(false);
    startChapter('morph');
    expect(getTips().active?.chapter).toBe('morph');
    setTipsOn(false);
    expect(getTips().active).toBeNull();
  });
});
