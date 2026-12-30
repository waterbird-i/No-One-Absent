import { describe, expect, it } from 'vitest';
import { ExamSession, GazeKind, GazeState, InvigilatorProfile, PhoneEventKind, PhoneKey, RunState, SessionConfig, SessionEvents, SessionPhase } from '../src/core';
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
  s.letters.tick(2.5);
  const choice = 'ABCD'.indexOf(s.letters.answer);
  s.setGaze(GazeState.Paper);
  return choice;
}

describe('night exam inbox', () => {
  it('resumes only the original letter at its original rate and delivers exactly once', () => {
    const inbox = night().letters;
    inbox.battery = .24;
    inbox.open(4);
    inbox.tick(.7);
    inbox.pauseDelivery();
    expect(inbox.tick(3.99)).toBe(false);
    expect(inbox.pausedRow).toBe(4);
    expect(inbox.battery).toBeGreaterThan(.25);
    expect(inbox.answer).toBe('');
    inbox.open(4);
    expect(inbox.pausedRow).toBeNull();
    expect(inbox.storyNumber).toBe(1);
    expect(inbox.tick(1.69)).toBe(false);
    expect(inbox.tick(.02)).toBe(true);
    expect(inbox.resuming).toBe(false);
    expect(inbox.tick(1)).toBe(false);
    expect(inbox.count).toBe(1);
  });

  it.each(['timeout', 'switch', 'forced', 'restart'])('discards a saved preview on %s', mode => {
    const s = night();
    const inbox = s.letters;
    inbox.open(4);
    inbox.tick(.7);
    inbox.pauseDelivery();
    if (mode === 'timeout') for (let i = 0; i < 80; i++) inbox.tick(.05);
    if (mode === 'switch') { inbox.open(3); inbox.move(1); }
    if (mode === 'forced') inbox.close();
    if (mode === 'restart') s.begin();
    expect(s.letters.pausedRow).toBeNull();
    if (mode !== 'switch') s.letters.open(4);
    expect(s.letters.resuming).toBe(false);
    expect(s.letters.progress).toBe(0);
    expect(s.letters.storyNumber).toBe(0);
    expect(s.letters.count).toBe(0);
  });

  it('keeps the sixth story in two LCD lines even on a skipped row', () => {
    const s = night();
    for (let i = 0; i < 5; i++) receive(s, i);
    s.setGaze(GazeState.Phone, 8);
    s.tick(.4, new SessionEvents());
    expect(s.letters.count).toBe(5);
    expect(s.letters.storyNumber).toBe(6);
    const lines = testTable().get('ui.phone.sms' + s.letters.storyNumber).split(/\r?\n/);
    expect(lines.map(line => Array.from(line).length)).toEqual([8, 5]);
    expect(s.letters.answer).toBe('');
  });

  it.each([true, false])('keeps incoming mail only if defending with eye contact (%s)', stare => {
    const s = night(), e = new SessionEvents();
    s.gaze.injectGaze(GazeKind.Anomaly);
    s.tick(.01, e);
    expect(s.warning?.kind).toBe('anomaly');
    s.setGaze(GazeState.Phone);
    s.setLookingAround(true);
    s.tick(.25, e);
    if (stare) s.gaze.setAimingAtAnomaly(true);
    else {
      s.setGaze(GazeState.Paper);
      s.breathingHeld = true;
    }
    for (let i = 0; i < 40 && s.warning; i++) s.tick(.05, e);
    expect(e.defended).toBe('anomaly');
    expect(s.gaze.timesRecorded).toBe(0);
    expect(s.phoneOut).toBe(stare);
    s.setLookingAround(false);
    expect(s.letters.answer).toBe(stare ? 'ABCD'[s.questions[0].correctIndex] : '');
    expect(s.letters.count).toBe(Number(stare));
  });

  it.each([[1, 1.8], [.24, 2.4]])('previews without advancing the story at battery %f', (battery, delay) => {
    const s = night(), e = new SessionEvents();
    const inbox = s.letters;
    inbox.battery = battery;
    s.setGaze(GazeState.Phone, 8);
    s.tick(.39, e);
    expect(inbox.storyNumber).toBe(0);
    s.tick(.01, e);
    expect(inbox.storyNumber).toBe(1);
    expect(inbox.answer).toBe('');
    expect(inbox.count).toBe(0);
    s.setGaze(GazeState.Paper);
    expect(inbox.storyNumber).toBe(0);
    expect(s.select(8, 0)).toBe(false);
    s.setGaze(GazeState.Phone, 3);
    s.tick(.41, e);
    expect(inbox.storyNumber).toBe(1);
    s.pressPhoneKey(PhoneKey.Down);
    expect(inbox.storyNumber).toBe(0);
    s.tick(delay - .01, e);
    expect(inbox.storyNumber).toBe(1);
    expect(inbox.hasRead(4)).toBe(false);
    expect(e.phone.some(p => p.kind === PhoneEventKind.SilentArrival)).toBe(false);
    s.tick(.011, e);
    expect(inbox.answer).toBe('ABCD'[s.questions[4].correctIndex]);
    expect(inbox.count).toBe(1);
    s.pressPhoneKey(PhoneKey.Up);
    expect(inbox.answer).toBe('');
    s.tick(.41, e);
    expect(inbox.storyNumber).toBe(2);
    s.pressPhoneKey(PhoneKey.Down);
    expect(inbox.storyNumber).toBe(1);
    expect(inbox.answer).not.toBe('');
    s.tick(2, e);
    expect(e.phone.filter(p => p.kind === PhoneEventKind.SilentArrival)).toHaveLength(1);
    expect(inbox.count).toBe(1);
  });

  it('receives a message while looking around and closes without lowering the camera', () => {
    const s = night();
    const events = new SessionEvents();
    s.setGaze(GazeState.Phone, 3);
    s.tick(.5, events);
    s.setLookingAround(true);
    s.tick(1.31, events);
    expect(s.phoneOut).toBe(true);
    expect(s.gaze.state).toBe(GazeState.LookingAround);
    expect(s.letters.hasRead(3)).toBe(true);
    expect(s.select(3, 1)).toBe(false);
    s.setLookingAround(false);
    expect(s.gaze.state).toBe(GazeState.Phone);
    expect(s.letters.answer).toBe('ABCD'[s.questions[3].correctIndex]);
    expect(s.select(3, 1)).toBe(false);
    s.setLookingAround(true);
    s.setGaze(GazeState.LookingAround);
    expect(s.phoneOut).toBe(false);
    expect(s.select(3, 1)).toBe(false);
    s.setLookingAround(false);
    expect(s.select(3, 1)).toBe(true);
  });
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
    s.letters.tick(1.31);
    const letter = s.letters.answer;
    expect(letter).toBe('ABCD'[s.questions[0].correctIndex]);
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
        } else if (s.patrol?.inspecting || s.patrol?.watchingPlayer || s.filled === s.questions.length) {
          s.setGaze(GazeState.Paper);
        } else s.setGaze(GazeState.Phone, s.filled);
      }
      step();
    }
    expect(s.filled).toBe(9);
    expect(s.score).toBe(9);
    expect(s.rollCall.escaped).toBe(3);
    expect(s.letters.count).toBe(9);
    s.breathingHeld = false;
    s.setGaze(GazeState.Phone);
    expect(s.pressPhoneKey(PhoneKey.Ok)).toBe(true);
  });

  it('allows re-reading and correcting a practice response, then waits on row two without forcing W/S', () => {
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
    step(1.9);
    expect(practice.step).toBe('close');
    const correct = 'ABCD'.indexOf(s.letters.answer);
    s.setGaze(GazeState.Paper);
    step();
    const wrong = (correct + 1) % 4;
    expect(s.select(0, wrong)).toBe(true);
    expect(practice.onAnswer(s)).toBe(false);
    expect(s.questions[0].selected).toBe(wrong);
    expect(practice.step).toBe('answer');
    s.setGaze(GazeState.Phone);
    step();
    expect(s.letters.answer).toBe('ABCD'[correct]);
    expect(s.letters.count).toBe(1);
    s.setGaze(GazeState.Paper);
    expect(s.select(0, correct)).toBe(true);
    expect(practice.onAnswer(s)).toBe(true);
    step(2, 1);
    step(.1, 0);
    step(2.9, 1);
    expect(practice.step).toBe('flip');
    step(.11, 1);
    expect(practice.step).toBe('defend');
    s.breathingHeld = true;
    step(2, 1);
    expect(practice.step).toBe('submit');
    expect(s.clock.gameSeconds).toBe(0);
  });
});
