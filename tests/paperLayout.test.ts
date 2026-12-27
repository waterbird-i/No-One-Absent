import { describe, expect, it } from 'vitest';
import { bubbleX, hitOnCard, lineY, PAPER_TEX_H, PAPER_TEX_W, RADIUS, ROWS } from '../src/game/paperLayout';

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
