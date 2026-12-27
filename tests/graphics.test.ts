import { describe, expect, it } from 'vitest';
import { resolutionScale } from '../src/game/graphics';

describe('resolution scaling', () => {
  it('keeps small screens at their native resolution', () => {
    for (const mode of ['fast', 'auto', 'high'] as const) {
      expect(resolutionScale(800,600,mode)).toBe(1);
    }
  });
  it('keeps auto at full HD on a 4K screen', () => {
    expect(resolutionScale(3840,2160,'auto')).toBe(2);
    expect(resolutionScale(2160,3840,'auto')).toBe(2);
  });
  it('uses the selected pixel budget', () => {
    expect(resolutionScale(1920,1080,'high')).toBe(1);
    expect(resolutionScale(3840,2160,'high')).toBeCloseTo(Math.SQRT2);
    expect(resolutionScale(1920,1080,'fast')).toBeCloseTo(Math.SQRT2);
  });
  it('allows the frame rate controller to back off within limits', () => {
    expect(resolutionScale(1920,1080,'auto',1.18)).toBeCloseTo(1.18);
    expect(resolutionScale(3840,2160,'auto',1.55)).toBe(3);
  });
});
