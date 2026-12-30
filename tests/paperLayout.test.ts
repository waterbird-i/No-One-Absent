import { describe, expect, it } from 'vitest';
import { answerKey, bubbleX, hitOnCard, lineY, PAPER_TEX_H, PAPER_TEX_W, RADIUS, ROWS, RowWheel } from '../src/game/paperLayout';

describe('row wheel', () => {
  const input = { deltaX: 0, deltaY: 10, deltaMode: 0, ctrlKey: false, timeStamp: 0 };
  it('ignores sideways and pinch input, then turns once for four small vertical events', () => {
    const wheel = new RowWheel();
    expect(wheel.turn({ ...input, deltaX: 48, deltaY: 0 }, false)).toBe(0);
    expect(wheel.turn({ ...input, deltaX: -90, deltaY: 55 }, false)).toBe(0);
    expect(wheel.turn({ ...input, ctrlKey: true, deltaY: 80 }, false)).toBe(0);
    for (const phone of [false, true]) {
      expect([0, 30, 60, 90].map(timeStamp => wheel.turn({ ...input, timeStamp }, phone))).toEqual([0, 0, 0, 1]);
    }
  });
  it('keeps notches discrete and drops residual pixels on a reversal, idle gap, pause or phone change', () => {
    const wheel = new RowWheel();
    const turn = (deltaY: number, timeStamp = 0, phone = false, deltaMode = 0) =>
      wheel.turn({ ...input, deltaY, timeStamp, deltaMode }, phone);
    expect([turn(120), turn(-100), turn(-3,0,false,1), turn(1,0,false,2)]).toEqual([1,-1,-1,1]);
    expect([turn(25), turn(-20), turn(-20, 200), turn(-20, 210, true)]).toEqual([0,0,0,0]);
    wheel.reset();
    expect([turn(-20, 220, true), turn(-20, 230, true)]).toEqual([0,-1]);
  });
  it('ignores the tail of a small gesture even if the browser doubles each pixel delta', () => {
    const wheel = new RowWheel();
    const turn = (timeStamp: number, deltaY = 20) => wheel.turn({ ...input, deltaY, timeStamp }, false);
    expect([0, 36, 91, 140].map(t => turn(t))).toEqual([0, 1, 0, 0]);
    expect([turn(150, -20), turn(166, -20)]).toEqual([0, -1]);
    expect([turn(420, -20), turn(440, -20)]).toEqual([0, -1]);
    expect([turn(450, -100), turn(470, -100)]).toEqual([-1, -1]);
  });
});

describe('keyboard answers', () => {
  const event = { code: 'KeyA', key: 'a', repeat: false, isComposing: false, ctrlKey: false, metaKey: false, altKey: false };
  it('maps both letter cases, top-row numbers and the numeric keypad to the same four bubbles', () => {
    for (const [index, key] of [...'ABCD'].entries()) {
      const code = 'Key' + key;
      expect(answerKey({ ...event, key, code })).toBe(index);
      expect(answerKey({ ...event, key: key.toLowerCase(), code })).toBe(index);
      for (const prefix of ['Digit', 'Numpad']) {
        expect(answerKey({ ...event, key: String(index + 1), code: prefix + (index + 1) })).toBe(index);
      }
    }
  });
  it('ignores shortcuts, long presses, navigation and composition', () => {
    for (const flag of ['repeat', 'isComposing', 'metaKey', 'altKey', 'ctrlKey']) {
      expect(answerKey({ ...event, [flag]: true })).toBeNull();
    }
    expect(answerKey({ ...event, key: 's', code: 'KeyS' })).toBeNull();
    expect(answerKey({ ...event, key: '5', code: 'Digit5' })).toBeNull();
  });
});

describe('single sheet answer bubbles', () => {
  it('keeps all nine rows and four bubbles within the printed area and separately pickable', () => {
    expect(ROWS).toBe(9);
    for (let row = 0; row < ROWS; row++) {
      const y = lineY(row);
      expect(y - RADIUS).toBeGreaterThan(0);
      expect(y + RADIUS).toBeLessThan(PAPER_TEX_H);
      expect(hitOnCard(144, y)).toEqual({ row, choice: null });
      for (let choice = 0; choice < 4; choice++) {
        const x = bubbleX(choice);
        expect(x - RADIUS * 1.17).toBeGreaterThan(0);
        expect(x + RADIUS * 1.17).toBeLessThan(PAPER_TEX_W);
        expect(hitOnCard(x, y)).toEqual({ row, choice });
        expect(hitOnCard(x + RADIUS * 1.17, y)).toEqual({ row, choice });
      }
    }
  });

  it('does not mark the paper when aiming between rows or columns', () => {
    expect(hitOnCard(bubbleX(1), lineY(1.5))).toBeNull();
    expect(hitOnCard(bubbleX(1.5), lineY(2))).toBeNull();
    expect(hitOnCard(0, 0)).toBeNull();
  });
});
