import { describe, it, expect } from 'vitest';
import { RollCall, verdict } from '../src/core/rollCall';
import { ExamSession, GazeState, InvigilatorProfile, RunState, SessionConfig, SessionEvents, SessionPhase } from '../src/core';
import { testData, testTable } from './support';

describe('night exam', () => {
  it('distinguishes a breath that can just finish from one started too late', () => {
    const call = new RollCall();
    call.tick(0, 2, false);
    call.tick(4.7, 2, false);
    expect(call.warning?.canFinishBreath).toBe(true);
    call.tick(1.5, 2, true);
    expect(call.warning?.canFinishBreath).toBe(true);
    expect(call.tick(.4, 2, true)).toBe('safe');
    call.tick(0, 5, false);
    call.tick(3.96, 5, false);
    expect(call.warning?.canFinishBreath).toBe(false);
    call.tick(1.5, 5, true);
    expect(call.warning?.canFinishBreath).toBe(false);
    expect(call.tick(.4, 5, true)).toBe('marked');
  });

  it('queues calls at 2, 5 and 8 distinct rows and waits for the last one before the ninth-row choice', () => {
    const cfg = new SessionConfig();
    cfg.rollCalls = cfg.useLetters = true;
    const s = new ExamSession(testData(), testTable(), new RunState(1), InvigilatorProfile.patrol(), cfg);
    s.begin();
    const events = new SessionEvents();
    const tick = (dt: number) => { events.clear(); s.tick(dt, events); };
    for (let row = 0; row < 9; row++) {
      s.setGaze(GazeState.Phone, row);
      s.letters.tick(2.5);
      s.setGaze(GazeState.Paper);
    }
    for (const count of [2, 5, 9]) {
      const before = s.rollCall.resolved;
      while (s.filled < count) {
        const row = s.filled;
        expect(s.select(row, 0)).toBe(true);
        expect(s.select(row, 1)).toBe(true);
        expect(s.filled).toBe(row + 1);
      }
      tick(.01);
      if (before) {
        expect(s.warning).toBeNull();
        expect(s.finalChoice).toBe(false);
        if (count === 9) {
          s.submit();
          expect(s.phase).toBe(SessionPhase.Running);
        }
        tick(1.25);
      }
      expect(events.call).toBe('knock');
      expect(s.warning?.remaining).toBeCloseTo(6.5 - before*.75);
      s.breathingHeld = true;
      tick(1.8);
      s.breathingHeld = false;
      expect(s.rollCall.escaped).toBe(before + 1);
    }
    expect(s.finalChoice).toBe(true);
    const time = s.clock.gameSeconds;
    tick(30);
    expect(s.clock.gameSeconds).toBe(time);
    expect(s.select(0, 3)).toBe(true);
    s.submit();
    expect(s.phase).toBe(SessionPhase.Submitted);
  });

  it('cannot keep a partial breath after lifting your head', () => {
    const c = new RollCall();
    expect(c.tick(24, 0, false)).toBe('knock');
    c.tick(1.6, 0, true);
    c.tick(.1, 0, false);
    expect(c.breath).toBe(0);
    expect(c.tick(1, 0, true)).toBeNull();
    expect(c.tick(.81, 0, true)).toBe('safe');
    expect(c.escaped).toBe(1);
  });

  it('counts distinct answers, and stops after the third call', () => {
    const c = new RollCall();
    for (const n of [2, 5, 8]) {
      expect(c.tick(.01, n - 1, false)).toBeNull();
      expect(c.tick(.01, n, false)).toBe('knock');
      expect(c.tick(8, n, false)).toBe('marked');
    }
    expect(c.tick(90, 9, false)).toBeNull();
  });

  it('turns three failed calls into a death and rolls back the year', () => {
    const run = new RunState(4242);
    const config = new SessionConfig();
    config.rollCalls = true;
    const exam = new ExamSession(testData(), testTable(), run, InvigilatorProfile.patrol(), config);
    const events = new SessionEvents();
    exam.begin();
    exam.setGaze(GazeState.Paper);
    for (let i = 0; i < 9; i++) exam.select(i, 0);
    for (let i = 0; i < 280 && !exam.gaze.isDead; i++) {
      events.clear();
      exam.tick(.1, events);
    }
    expect(exam.phase).toBe(SessionPhase.Died);
    expect(exam.gaze.timesRecorded).toBe(3);
    exam.finish();
    expect(run.totalDeaths).toBe(1);
    expect(run.year).toBeLessThan(run.startYear);
  });

  it('requires a deliberate return call for the rescue and prioritizes permanent detention', () => {
    expect(verdict(0, 9, false, false)).toBe('repeat');
    expect(verdict(5, 9, false, true)).toBe('repeat');
    expect(verdict(6, 9, false, false)).toBe('escape');
    expect(verdict(9, 9, false, false)).toBe('escape');
    expect(verdict(6, 9, false, true)).toBe('perfect');
    expect(verdict(9, 9, true, true)).toBe('lost');
  });
});
