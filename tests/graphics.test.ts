import { describe, expect, it } from 'vitest';
import { FrameBudget, resolutionScale } from '../src/game/graphics';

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
    expect(resolutionScale(3840,2160,'auto',1.55)).toBeCloseTo(3.1);
    expect(resolutionScale(3840,2160,'auto',2)).toBe(4);
    expect(resolutionScale(800,600,'auto',2)).toBe(1);
  });
});

describe('frame budget', () => {
  it('ignores an isolated hitch and keeps high fixed', () => {
    const budget = new FrameBudget();
    expect(budget.observe('auto', 49, .02)).toBe(false);
    expect(budget.observe('auto', 60, 0)).toBe(false);
    expect(budget.observe('auto', 49, .02)).toBe(false);
    expect(budget.observe('high', 15, .8)).toBe(false);
    expect(budget.penalty).toBe(1);
  });
  it('responds to persistent hitches even with a high average', () => {
    const budget = new FrameBudget();
    expect(budget.observe('auto', 64, .18)).toBe(false);
    expect(budget.observe('auto', 64, .18)).toBe(true);
    for (let i=0;i<11;i++) expect(budget.observe('auto',60,0)).toBe(false);
    expect(budget.observe('auto',60,0)).toBe(true);
    expect(budget.penalty).toBe(1);
  });
  it('backs off on weak devices without exceeding the readability floor', () => {
    for(const mode of ['fast','auto'] as const){
      const budget = new FrameBudget();
      expect(budget.observe(mode, 25, .95)).toBe(true);
      for (let i=0;i<9;i++) budget.observe(mode, 25, .95);
      expect(resolutionScale(1920,1080,mode,budget.penalty)).toBe(2);
    }
  });
});
