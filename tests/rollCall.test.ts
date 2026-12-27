import { describe, it, expect } from 'vitest';
import { RollCall, verdict } from '../src/core/rollCall';
import { ExamSession, GazeState, InvigilatorProfile, RunState, SessionConfig, SessionEvents, SessionPhase } from '../src/core';
import { testData, testTable } from './support';

describe('night exam', () => {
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
