import { describe, expect, it } from 'vitest';
import {
  DefenseWindow, ExamSession, GazeKind, GazeState, InvigilatorProfile, PatrolEventKind,
  PatrolState, RunState, SessionConfig, SessionEvents, SessionPhase, TickResult, type ThreatKind,
} from '../src/core';
import { testData, testTable } from './support';

function night(letters = false, seed = 4242) {
  const config = new SessionConfig();
  config.rollCalls = true;
  config.useLetters = letters;
  const session = new ExamSession(testData(), testTable(), new RunState(seed), InvigilatorProfile.patrol(), config);
  session.begin();
  const events = new SessionEvents();
  const step = (dt: number) => {
    events.clear();
    session.tick(dt, events);
    return events;
  };
  const hold = () => {
    session.setGaze(GazeState.Paper);
    session.breathingHeld = true;
  };
  return { session, events, step, hold };
}

function warn(kind: ThreatKind) {
  const run = night();
  const { session, step } = run;
  switch (kind) {
    case 'teacher':
      session.setGaze(GazeState.Phone);
      session.patrol!.suspicion = 1;
      break;
    case 'listening':
      session.clock.listeningStartGameSecond = 0;
      session.setGaze(GazeState.LookingAround);
      step(.59);
      expect(session.warning).toBeNull();
      break;
    case 'call':
      session.select(0, 2);
      session.select(1, 1);
      break;
    case 'anomaly':
      session.gaze.injectGaze(GazeKind.Anomaly);
      break;
    case 'glare':
      session.gaze.injectGaze(GazeKind.Teacher, 1);
      session.setGaze(GazeState.Phone);
      break;
  }
  step(.1);
  return run;
}

describe('night exam defenses', () => {
  it('leaves a writing interval after a successful call and queues a full anomaly ahead of the next stop', () => {
    const { session: s, step, hold } = night(true, 713);
    const p = s.patrol!;
    s.setGaze(GazeState.Phone);
    s.letters.tick(1.9);
    s.setGaze(GazeState.Paper);
    s.rollCall.elapse(24);
    s.director.tick(60, s.gaze, true);
    p.cueRainWindow();
    expect(step(.1).call).toBe('knock');
    expect(s.warning?.remaining).toBe(6.5);
    expect(s.gaze.activeGaze).toBe(GazeKind.None);
    hold();
    expect(step(1.8).defended).toBe('call');
    s.breathingHeld = false;
    const start = p.z, time = s.clock.gameSeconds;
    expect(s.select(0, 2)).toBe(true);
    for (let i = 0; i < 12; i++) step(.1);
    expect(s.clock.gameSeconds).toBeGreaterThan(time);
    expect(p.z).toBeGreaterThan(start);
    expect(p.inspecting || p.atRainWindow).toBe(false);
    expect(s.warning).toBeNull();
    step(.051);
    expect(s.warning?.kind).toBe('anomaly');
    expect(s.warning?.remaining).toBe(4);
    s.setGaze(GazeState.Phone, 1);
    step(1.81);
    expect(s.letters.hasRead(1)).toBe(true);
    expect(s.gaze.timesRecorded).toBe(0);
    hold();
    expect(step(1.8).defended).toBe('anomaly');
    expect(p.atRainWindow).toBe(false);
    s.breathingHeld = false;
    step(1.26);
    expect(p.atRainWindow).toBe(true);
  });

  it('continues normal checks during the writing interval when no defense is due', () => {
    const { session: s, step, hold } = night(true, 713);
    s.rollCall.elapse(24);
    step(.1);
    hold();
    step(1.8);
    s.breathingHeld = false;
    s.setGaze(GazeState.Phone);
    for (let i = 0; i < 10; i++) step(.1);
    expect(s.patrol?.checkingWindow).toBe(true);
    expect(s.patrol!.stateTime).toBeGreaterThan(.5);
    s.rollCall.elapse(55);
    s.director.tick(65, s.gaze, true);
    for (let i = 0; i < 45 && !s.inputLocked; i++) step(.1);
    expect(s.inputLocked).toBe(true);
    expect(s.warning).toBeNull();
    expect(s.gaze.timesRecorded).toBe(1);
    for (let i = 0; i < 65 && !s.warning; i++) step(.1);
    expect(s.warning?.kind).toBe('call');
    expect(s.warning?.remaining).toBeCloseTo(5.75);
  });

  const kinds = ['teacher', 'call', 'anomaly', 'listening', 'glare'] as const;
  it.each(kinds)('gives a full warning and allows a 1.8 second defense against %s', (kind) => {
    const { session, step, hold } = warn(kind);
    const w = session.warning!;
    expect(w.kind).toBe(kind);
    expect(w.remaining).toBe(w.duration);
    expect(w.duration).toBeGreaterThanOrEqual(4);
    expect(session.inputLocked).toBe(false);
    session.submit();
    expect(session.phase).toBe(SessionPhase.Running);
    step(1.8);
    expect(session.gaze.timesRecorded).toBe(0);
    hold();
    expect(session.select(2, 1)).toBe(false);
    step(.9);
    expect(w.progress).toBeCloseTo(.5);
    expect(step(.9).defended).toBe(kind);
    expect(session.gaze.activeGaze).toBe(GazeKind.None);
    expect(session.gaze.timesRecorded).toBe(0);
    expect(session.patrol!.catches).toBe(0);
    expect(session.warning).toBeNull();
    session.breathingHeld = false;
    expect(step(.1).defended).toBeNull();
  });

  it.each(kinds)('penalizes one missed %s window only at the deadline', kind => {
    const { session, events, step } = warn(kind);
    session.setGaze(GazeState.Paper);
    step(session.warning!.remaining - .01);
    expect(session.warning!.remaining).toBeCloseTo(.01);
    expect(session.inputLocked).toBe(false);
    expect(session.gaze.timesRecorded).toBe(0);
    step(.01);
    expect(events.failed).toBe(kind);
    expect(events.gaze).toEqual([TickResult.Recorded]);
    expect(events.caught).toBe(kind === 'teacher');
    expect(session.gaze.timesRecorded).toBe(1);
    expect(session.warning).toBeNull();
    expect(session.gaze.isDead).toBe(false);
    expect(step(.5).failed).toBeNull();
    expect(session.gaze.timesRecorded).toBe(1);
  });

  it('honors exact ties and does not count a late part of a frame', () => {
    const inTime = new DefenseWindow('teacher');
    inTime.tick(2.2, false);
    expect(inTime.tick(2, true)).toBe('safe');
    const tooLate = new DefenseWindow('teacher');
    tooLate.tick(2.21, false);
    expect(tooLate.tick(2, true)).toBe('marked');
  });

  it('resets partial progress on release, including between animation frames', () => {
    const { session, step, hold } = warn('teacher');
    hold();
    step(1.75);
    session.breathingHeld = false;
    hold();
    expect(session.warning!.progress).toBe(0);
    expect(step(.1).defended).toBeNull();
    expect(step(1.7).defended).toBe('teacher');
    expect(session.patrol!.suspicion).toBe(0);
  });

  it('allows looking straight at the anomaly instead of holding breath', () => {
    const { session, step, events } = warn('anomaly');
    session.setGaze(GazeState.LookingAround);
    session.gaze.setAimingAtAnomaly(true);
    step(1.5);
    expect(events.gaze).toContain(TickResult.Repelled);
    expect(events.defended).toBe('anomaly');
    expect(session.warning).toBeNull();
  });

  it('leaves a complete window for a new mistake during the post-capture glare', () => {
    const { session, step, hold } = warn('teacher');
    expect(step(4).caught).toBe(true);
    expect(session.inputLocked).toBe(true);
    step(1.41);
    expect(session.patrol!.state).toBe(PatrolState.Glaring);
    session.setGaze(GazeState.Phone);
    step(.1);
    expect(session.warning!.kind).toBe('glare');
    step(2);
    expect(session.gaze.timesRecorded).toBe(1);
    hold();
    expect(step(1.8).defended).toBe('glare');
    expect(session.gaze.timesRecorded).toBe(1);
  });

  it('does not stack roll calls, a sighting, or a listening mark', () => {
    const { session, step, events, hold } = warn('call');
    session.clock.listeningStartGameSecond = 0;
    session.patrol!.suspicion = .95;
    session.setGaze(GazeState.Phone);
    for (let i = 0; i < 35; i++) {
      step(.1);
      expect(events.caught).toBe(false);
      expect(session.warning!.kind).toBe('call');
      expect(session.gaze.timesRecorded).toBe(0);
    }
    hold();
    expect(step(1.8).defended).toBe('call');
    expect(session.patrol!.suspicion).toBe(0);
  });

  it('never doubles a capture and a death, even during an unusually long frame', () => {
    const { session, step, events } = warn('teacher');
    session.gaze.recordViolation();
    session.gaze.recordViolation();
    step(10);
    expect(events.died).toBe(true);
    expect(events.caught).toBe(false);
    expect(events.patrol.some(e => e.kind === PatrolEventKind.Caught)).toBe(false);
    expect(events.gaze).toEqual([TickResult.Died]);
    expect(session.phase).toBe(SessionPhase.Died);
    session.begin();
    expect(session.warning).toBeNull();
    expect(session.breathingHeld).toBe(false);
  });

  it('warns when a phone is actually detected on patrol and leaves the camera unlocked', () => {
    const { session, step, hold, events } = night();
    session.setGaze(GazeState.Phone);
    for (let i = 0; i < 240 && !session.warning; i++) step(.1);
    expect(session.warning?.kind).toBe('teacher');
    expect(session.patrol!.state).toBe(PatrolState.Alert);
    expect(session.gaze.state).toBe(GazeState.Phone);
    expect(session.inputLocked).toBe(false);
    hold();
    step(1.8);
    expect(events.defended).toBe('teacher');
    expect(session.patrol!.rage).toBe(0);
    expect(session.patrol!.catches).toBe(0);
    expect(session.gaze.timesRecorded).toBe(0);
  });

  it('prevents surprise records throughout a full exam under irregular frame times', () => {
    const { session, step, hold } = night();
    const warnings = new Set<ThreatKind>();
    const defended = new Set<ThreatKind>();
    for (let i = 0; i < 20000 && session.phase === SessionPhase.Running; i++) {
      if (session.warning) {
        warnings.add(session.warning.kind);
        if (session.warning.elapsed >= 1.2) hold();
      } else {
        session.breathingHeld = false;
        session.setGaze(session.clock.inListening ? GazeState.LookingAround : GazeState.Phone);
      }
      const events = step([.06, .016, .033, .1][i % 4]);
      if (events.defended) defended.add(events.defended);
      if (events.failed || events.caught || events.died || session.gaze.timesRecorded) {
        throw new Error('unexpected consequence at ' + session.clock.gameSeconds);
      }
    }
    expect(session.phase).toBe(SessionPhase.Submitted);
    expect(session.rollCall.escaped).toBe(3);
    expect(warnings).toEqual(new Set(['anomaly','teacher','call','listening']));
    expect(defended).toEqual(warnings);
  });

  it('keeps the official time limit while defending', () => {
    const { session, step, hold } = warn('call');
    hold();
    session.clock.durationGameSeconds = 1;
    expect(step(.5).timeUp).toBe(true);
    expect(session.phase).toBe(SessionPhase.Submitted);
    expect(session.warning).toBeNull();
  });
});
