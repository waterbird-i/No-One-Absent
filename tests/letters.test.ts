import { describe, expect, it } from 'vitest';
import { ExamSession, GazeState, InvigilatorProfile, PhoneKey, RunState, SessionConfig, SessionEvents, SessionPhase } from '../src/core';
import { Practice } from '../src/game/practice';
import { testData, testTable } from './support';

function night() {
  const config = new SessionConfig();
  config.rollCalls = true;
  config.useLetters = true;
  const s = new ExamSession(testData(), testTable(), new RunState(713), null, config);
  s.begin();
  return s;
}

function receive(s: ExamSession, row: number) {
  s.setGaze(GazeState.Phone, row);
  s.letters.tick(2.2);
  const choice = 'ABCD'.indexOf(s.letters.answer);
  s.setGaze(GazeState.Paper);
  return choice;
}

describe('night exam inbox', () => {
  it('requires reading before writing, forgets partial deliveries, and remembers completed mail', () => {
    const s = night();
    expect(s.select(0, 1)).toBe(false);
    s.setGaze(GazeState.Phone);
    s.tick(1, new SessionEvents());
    expect(s.letters.answer).toBe('');
    s.setGaze(GazeState.Paper);
    expect(s.select(0, 1)).toBe(false);
    s.setGaze(GazeState.Phone);
    s.letters.tick(.5);
    expect(s.letters.answer).toBe('');
    s.letters.tick(.71);
    const letter = s.letters.answer;
    expect(letter).toBe('ABCD'[s.questions[0].correctIndex]);
    expect(s.letters.storyNumber).toBe(0);
    s.letters.tick(.8);
    expect(s.letters.storyNumber).toBe(1);
    expect(s.select(0, 1)).toBe(false);
    s.setGaze(GazeState.Paper);
    expect(s.letters.answer).toBe('');
    expect(s.select(0, 1)).toBe(true);
    expect(s.select(1, 1)).toBe(false);
    s.setGaze(GazeState.Phone);
    expect(s.letters.answer).toBe(letter);
    expect(s.letters.count).toBe(1);
    expect(s.letters.storyNumber).toBe(1);
  });

  it('assigns the next story beat even after jumping rows and never strands a low battery', () => {
    const s = night();
    s.setGaze(GazeState.Phone, 8);
    s.letters.tick(40);
    expect(s.letters.storyNumber).toBe(1);
    expect(s.pressPhoneKey(PhoneKey.Down)).toBe(true);
    expect(s.letters.row).toBe(0);
    s.letters.tick(1.3);
    expect(s.letters.answer).toBe('');
    s.letters.tick(1.3);
    expect(s.letters.storyNumber).toBe(2);
    s.pressPhoneKey(PhoneKey.Up);
    expect(s.letters.storyNumber).toBe(1);
    s.setGaze(GazeState.Paper);
    s.letters.tick(30);
    expect(s.letters.battery).toBe(1);
    expect(s.clock.cues.some(c => c.key.startsWith('broadcast.listening'))).toBe(false);
  });

  it('accepts an ordinary submission after six entries', () => {
    const s = night();
    for (let i = 0; i < 5; i++) s.select(i, receive(s, i));
    s.submit();
    expect(s.phase).toBe(SessionPhase.Running);
    s.select(5, receive(s, 5));
    s.setGaze(GazeState.Phone);
    expect(s.pressPhoneKey(PhoneKey.Ok)).toBe(false);
    s.setGaze(GazeState.Paper);
    s.submit();
    expect(s.phase).toBe(SessionPhase.Submitted);
    expect(s.score).toBe(6);
    expect(s.calledBack).toBe(false);
  });

  it('waits for the decision, allowing changes and a call only from an open phone', () => {
    const s = night();
    for (let i = 0; i < 9; i++) s.select(i, receive(s, i));
    expect(s.finalChoice).toBe(true);
    s.tick(9999, new SessionEvents());
    expect(s.clock.gameSeconds).toBe(0);
    expect(s.score).toBe(9);
    expect(s.pressPhoneKey(PhoneKey.Ok)).toBe(false);
    s.setGaze(GazeState.Phone);
    expect(s.pressPhoneKey(PhoneKey.Ok)).toBe(true);
    expect(s.phase).toBe(SessionPhase.Submitted);
    expect(s.calledBack).toBe(true);
    s.begin();
    expect(s.calledBack).toBe(false);
    expect(s.letters.count).toBe(0);
  });

  it('supports all nine live deliveries under patrol and defends every scheduled call', () => {
    const config = new SessionConfig();
    config.rollCalls = config.useLetters = true;
    const s = new ExamSession(testData(), testTable(), new RunState(4242), InvigilatorProfile.patrol(), config);
    s.begin();
    const events = new SessionEvents();
    const step = () => {
      events.clear();
      s.tick(.05, events);
      expect(s.gaze.timesRecorded).toBe(0);
    };
    for (let i = 0; i < 2000 && !s.finalChoice; i++) {
      if (s.warning) {
        s.setGaze(GazeState.Paper);
        s.breathingHeld = true;
      } else {
        s.breathingHeld = false;
        if (s.letters.answer) {
          const choice = 'ABCD'.indexOf(s.letters.answer);
          s.setGaze(GazeState.Paper);
          expect(s.select(s.filled, choice)).toBe(true);
        } else s.setGaze(GazeState.Phone, s.filled);
      }
      step();
    }
    expect(s.filled).toBe(9);
    expect(s.score).toBe(9);
    expect(s.rollCall.escaped).toBe(3);
    expect(s.letters.count).toBe(9);
    s.setGaze(GazeState.Phone);
    expect(s.pressPhoneKey(PhoneKey.Ok)).toBe(true);
  });

  it('rehearses opening the message before the first mark with the clock stopped', () => {
    const s = night();
    const practice = new Practice();
    const step = (seconds = .1, row = 0) => practice.tick(seconds, s, row, new SessionEvents());
    s.setGaze(GazeState.LookingAround);
    step();
    s.setGaze(GazeState.Paper);
    step();
    expect(practice.step).toBe('open');
    s.setGaze(GazeState.Phone);
    step();
    step(1.3);
    expect(practice.step).toBe('close');
    s.setGaze(GazeState.Paper);
    step();
    expect(s.select(0, 1)).toBe(true);
    step();
    step(.1, 1);
    expect(practice.step).toBe('defend');
    s.breathingHeld = true;
    step(2, 1);
    expect(practice.step).toBe('submit');
    expect(s.clock.gameSeconds).toBe(0);
  });
});
