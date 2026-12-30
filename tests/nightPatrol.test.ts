import { describe, expect, it } from 'vitest';
import {
  ClassroomLayout, ExamSession, GazeKind, GazeState, GazeStateMachine, InvigilatorPatrol, InvigilatorProfile,
  PatrolEventKind, PatrolState, PhoneEventKind, RunState, SessionConfig, SessionEvents, SessionPhase, TickResult, quietInput,
} from '../src/core';
import { Practice } from '../src/game/practice';
import { testData, testTable } from './support';

function exam(seed = 4242) {
  const cfg = new SessionConfig();
  cfg.useLetters = cfg.rollCalls = true;
  const s = new ExamSession(testData(), testTable(), new RunState(seed), InvigilatorProfile.patrol(), cfg);
  s.begin();
  const e = new SessionEvents();
  const tick = (dt = .05) => { e.clear(); s.tick(dt, e); };
  const until = (condition: () => boolean) => {
    for (let i = 0; i < 2000 && !condition(); i++) tick();
    expect(condition()).toBe(true);
  };
  return { s, p: s.patrol!, e, tick, until };
}

function walk(seed = 713) {
  const l = new ClassroomLayout();
  const p = new InvigilatorPatrol(l, null, seed);
  p.startNight();
  const g = new GazeStateMachine();
  const e = new SessionEvents();
  const step = (dt = .05, gaze: GazeState = GazeState.Paper) => p.tick(dt, quietInput(gaze), g, e.patrol, e.gaze);
  const reach = (test: () => boolean) => {
    for (let i = 0; i < 1600 && !test(); i++) step();
    expect(test()).toBe(true);
  };
  return { l, p, g, e, step, reach };
}

describe('night exam patrol', () => {
  it('varies walking pace reproducibly without changing the inspection clocks', () => {
    const speeds = (seed: number) => {
      const { p, step } = walk(seed);
      const values = new Set<number>();
      for (let i = 0; i < 2400; i++) {
        const z = p.z;
        step();
        if (p.inHall && p.state === PatrolState.Walking && Math.abs(p.z - z) > .03) {
          values.add(Math.round(100 * p.speed / p.profile.walkSpeed));
        }
      }
      expect(p.profile.roomCheckSeconds).toBe(2.5);
      expect(p.profile.hallCheckSeconds).toBe(4.5);
      return [...values];
    };
    const sample = speeds(713);
    expect(speeds(713)).toEqual(sample);
    const all = new Set([...sample, ...speeds(4242), ...speeds(1229)]);
    expect(all.has(84)).toBe(true);
    expect(all.has(116)).toBe(true);
  });

  it.each(['watch', 'glance', 'ignore', 'look down'] as const)('only saves a partial delivery after watching the white page (%s)', mode => {
    const { s, p, tick, until } = exam(1229);
    until(() => p.openingBook >= .9);
    s.setGaze(GazeState.Phone, 3);
    s.setLookingAround(mode !== 'look down');
    s.setLookingAtTeacher(mode !== 'ignore');
    tick(.12);
    if (mode === 'glance') s.setLookingAtTeacher(false);
    tick(.12);
    s.setLookingAtTeacher(false);
    s.setLookingAround(false);
    tick(.3);
    const saved = mode === 'watch';
    expect(s.canKeepLetter).toBe(saved);
    s.setGaze(GazeState.Paper);
    tick(.5);
    expect(s.letters.count).toBe(0);
    expect(s.letters.storyNumber).toBe(0);
    s.setGaze(GazeState.Phone, 3);
    expect(s.letters.resuming).toBe(saved);
    expect(s.letters.progress).toBeCloseTo(saved ? .54 / 1.8 : 0);
    tick(.1);
    expect(s.canKeepLetter).toBe(false);
    s.setGaze(GazeState.Paper);
    s.setGaze(GazeState.Phone, 3);
    expect(s.letters.progress).toBe(0);
  });

  it.each([true, false])('keeps unfinished mail through a red book check only after observing it (%s)', watching => {
    const { s, p, tick, until } = exam();
    until(() => p.loweringBook >= .9);
    s.setGaze(GazeState.Phone, 2);
    s.setLookingAround(true);
    s.setLookingAtTeacher(watching);
    tick(.1);
    expect(s.canKeepLetter).toBe(false);
    tick(.15);
    expect(s.canKeepLetter).toBe(watching);
    s.setGaze(GazeState.Paper);
    until(() => !p.inspecting);
    expect(s.gaze.timesRecorded).toBe(0);
    s.setGaze(GazeState.Phone, 2);
    expect(s.letters.resuming).toBe(watching);
    expect(s.letters.progress).toBeCloseTo(watching ? .25 / 1.8 : 0);
  });

  it('excludes the opening gesture and clears the benefit once the white page closes', () => {
    const { s, p, tick, until } = exam(1229);
    until(() => p.openingBook > 0 && p.openingBook < .9);
    s.setGaze(GazeState.Phone, 1);
    s.setLookingAround(true);
    s.setLookingAtTeacher(true);
    tick(.5);
    expect(p.whitePageOpen).toBe(true);
    expect(s.canKeepLetter).toBe(false);
    tick(.2);
    expect(s.canKeepLetter).toBe(true);
    until(() => !p.whitePageOpen);
    s.pressPhoneKey('down');
    tick(.2);
    expect(s.canKeepLetter).toBe(false);
    s.setGaze(GazeState.Paper);
    expect(s.letters.pausedRow).toBeNull();
  });

  it('seeds short and long register openings and a moving corridor entrance before any phone input', () => {
    const openings = new Set<string>();
    for (const seed of [4242, 713, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 40, 291]) {
      const start = (withPhone: boolean) => {
        const { s, p, e, tick } = exam(seed);
        const hall = p.inHall;
        if (withPhone) s.setGaze(GazeState.Phone);
        let t = 0, pages = 0;
        while (!p.inspecting && t < 10) {
          tick(.02);
          if (!t) expect(e.patrol[0]?.kind).toBe(hall ? PatrolEventKind.Footstep : PatrolEventKind.PageTurn);
          pages += e.patrol.filter(x => x.kind === PatrolEventKind.PageTurn).length;
          t += .02;
        }
        expect(p.inspecting).toBe(true);
        if (hall) {
          expect(p.z).toBeGreaterThan(s.layout.hallDoors[0]);
          expect(pages).toBe(0);
          openings.add('hall');
        } else if (pages === 1) {
          expect(t).toBeGreaterThanOrEqual(1.8);
          expect(t).toBeLessThan(2.121);
          openings.add('short');
        } else {
          expect(pages).toBe(2);
          expect(t).toBeGreaterThanOrEqual(3.5);
          expect(t).toBeLessThan(5.021);
          openings.add('long');
        }
        tick(hall ? 3.4 : 1.4);
        return [t, p.x, p.z, p.bodyYaw, p.loweringBook, pages];
      };
      expect(start(true)).toEqual(start(false));
    }
    expect(openings).toEqual(new Set(['short','long','hall']));
  });

  it('uses the same cues for two targets, then gives a readable shoulder and book before detection', () => {
    const check = (seed: number) => {
      const { p, e, g, step, reach } = walk(seed);
      reach(() => p.checkingWindow);
      e.clear();
      step(1.5); step(1.5);
      const yaw = p.bodyYaw;
      expect(p.loweringBook).toBe(0);
      expect(p.openingBook).toBe(0);
      expect(p.bracing).toBe(1);
      step(.4, GazeState.Phone);
      const book = p.loweringBook, pages = p.openingBook, shoulder = Math.abs(p.bodyYaw - yaw);
      const cues = e.patrol.map(x => x.kind);
      step(1.09, GazeState.Phone);
      expect(g.timesRecorded).toBe(0);
      step(.02);
      const watched = p.watchingPlayer;
      step(1.76, watched ? GazeState.Paper : GazeState.Phone);
      expect(p.inspecting).toBe(true);
      expect(g.timesRecorded).toBe(0);
      step(.04);
      expect(p.inspecting).toBe(false);
      return { cues, book, pages, shoulder, watched };
    };
    const other = check(713), player = check(4242);
    expect(other.cues).toEqual(player.cues);
    expect(other.cues).toEqual([PatrolEventKind.Footstep, PatrolEventKind.Sleeve, PatrolEventKind.Window]);
    expect(other.book).toBe(0);
    expect(other.pages).toBeGreaterThan(.9);
    expect(other.shoulder).toBeCloseTo(0);
    expect(other.watched).toBe(false);
    expect(player.book).toBeGreaterThan(.9);
    expect(player.pages).toBe(0);
    expect(player.shoulder).toBeGreaterThan(.5);
    expect(player.watched).toBe(true);
  });

  it.each([[1229, -1.55, 0], [12, -.35, 1.2]])('shifts both first aisle stops together in run %i', (seed, first, second) => {
    const { p, tick, until } = exam(seed);
    for (const stop of [first, second]) {
      until(() => p.inspecting && !p.inHall && !p.onPlatform);
      expect(p.x).toBeCloseTo(-1.6);
      expect(p.z).toBeCloseTo(stop);
      tick(1);
      expect(p.loweringBook + p.openingBook).toBeCloseTo(0);
      until(() => p.loweringBook + p.openingBook === 1);
      expect(p.stateTime).toBeLessThan(3.2);
      expect(stop === first ? p.openingBook : p.loweringBook).toBeCloseTo(1);
      until(() => !p.inspecting);
    }
  });

  it('substitutes a nearby reactive turn for its scheduled stop while keeping the full warning', () => {
    const { s, p, e } = exam(12);
    const stops: number[] = [];
    for (let frame = 0; frame < 26 * 60; frame++) {
      const phone = p.state === PatrolState.Walking && frame % 170 < 90;
      const checking = p.inspecting;
      p.tick(1 / 60, quietInput(phone ? GazeState.Phone : GazeState.Paper), s.gaze, e.patrol, e.gaze);
      if (!checking && p.inspecting && p.z > -1) stops.push(p.z);
      if (p.watchingPlayer) expect(p.stateTime).toBeGreaterThanOrEqual(p.profile.roomCheckSeconds);
    }
    expect(stops).toHaveLength(2);
    expect(stops[0]).toBeCloseTo(-.87, 2);
    expect(stops[1]).toBeCloseTo(1.2);
  });

  it('sees only through clear glass, never through the sill, jamb, wall, doors or rain window', () => {
    const l = new ClassroomLayout();
    for (const z of [-.4, 1.55, 2.12, l.hallPlayerStop]) expect(l.canSeePhone(l.hallX, 1.59, z)).toBe(true);
    for (const z of [1, .8, ...l.hallDoors]) expect(l.canSeePhone(l.hallX, 1.59, z)).toBe(false);
    expect(l.canSeePhone(l.hallX, 1.18, 1.55)).toBe(false);
    expect(l.canSeePhone(l.hallX, 2.7, 1.55)).toBe(false);
    expect(l.canSeePhone(l.hallWallX - .1, 1.59, 1.55)).toBe(false);
    expect(l.canSeePhone(l.hallWallX, 1.59, 1.55)).toBe(false);
    expect(l.canSeePhone(l.outerWindow.x, 1.59, l.outerWindow.z)).toBe(false);
    expect(l.canSeePhone(0, 1.69, l.depth / 2)).toBe(false);
  });

  it('intersects the actual desktop edge between the eye and a lowered screen', () => {
    const l = new ClassroomLayout();
    const desk = l.playerDesk;
    l.phoneScreen.y = l.deskSurface.y - .1;
    l.phoneScreen.z = desk.z + l.deskSurface.depth / 2 + .05;
    expect(l.canSeePhone(desk.x, 1.69, desk.z - 1)).toBe(false);
    expect(l.canSeePhone(desk.x, 1.69, desk.z + 1)).toBe(true);
    expect(l.canSeePhone(desk.x - 1, 1.69, desk.z + .26)).toBe(true);
  });

  it('visits both doors and the indoor aisles without passing through any desk', () => {
    const { l, p, e, step } = walk();
    const doors: number[] = [];
    let walkedInside = false;
    for (let i = 0; i < 2500; i++) {
      const hall = p.inHall;
      step();
      if (hall !== p.inHall) doors.push(p.z);
      if (p.z > -2.8 && p.z < 3.35 && !p.inHall) {
        if (l.cols.some(x => Math.abs(p.x - x) < .45)) throw Error('off the aisle at ' + [p.x, p.z]);
        walkedInside ||= p.inspecting;
      }
      if (Math.abs(p.x) < .72 && Math.abs(p.z - l.lectern.z) < .31) throw Error('inside lectern');
    }
    expect(doors.slice(0, 2)).toEqual([...l.hallDoors]);
    expect(walkedInside).toBe(true);
    expect(e.patrol.filter(x => x.kind === PatrolEventKind.Door)).toHaveLength(doors.length);
  });

  it('turns for 2.5 s in the room, with no timer, and allows the player to put the phone away just in time', () => {
    const { s, p, tick, until } = exam();
    until(() => p.inspecting);
    s.setGaze(GazeState.Phone);
    s.setLookingAround(true);
    tick(2.49);
    expect(p.turning).toBeGreaterThan(.99);
    expect(s.warning).toBeNull();
    expect(s.gaze.timesRecorded).toBe(0);
    s.setGaze(GazeState.LookingAround);
    tick(.02);
    expect(p.watchingPlayer).toBe(true);
    s.setLookingAtTeacher(true);
    tick(1);
    expect(s.gaze.timesRecorded).toBe(0);
    expect(s.warning).toBeNull();
  });

  it.each([1 / 75, .05, .1, .35])('keeps sight and route consistent with %f s steps', dt => {
    for (const seed of [0, 713, 4242, 50123]) {
      const l = new ClassroomLayout();
      const p = new InvigilatorPatrol(l, null, seed);
      p.startNight();
      const g = new GazeStateMachine(), events = new SessionEvents();
      const input = quietInput(GazeState.LookingAround);
      let hall = false, aisle = false, others = 0, watched = false;
      // 某些路线头两趟的走廊停点都在查空座，跑完更多轮再核对两种地点。
      for (let time = 0; time < 520; time += dt) {
        const before = p.inHall;
        const checking = p.inspecting;
        input.lookingAtTeacher = time % 17 < 2;
        p.tick(dt, input, g, events.patrol, events.gaze);
        if (p.inHall !== before && !l.hallDoors.some(z => Math.abs(p.z - z) < .01)) throw Error('crossed wall');
        if (checking && !p.inspecting) {
          others = watched ? 0 : others + 1;
          expect(others).toBeLessThanOrEqual(2);
          watched = false;
        }
        if (!p.watchingPlayer) continue;
        watched = true;
        if (p.stateTime < (p.inHall ? p.profile.hallCheckSeconds : p.profile.roomCheckSeconds)) throw Error('early detection');
        if (p.inHall && !l.canSeePhone(p.x, 1.69, p.z)) throw Error('blocked window');
        hall ||= p.inHall;
        aisle ||= !p.inHall && !p.onPlatform;
      }
      expect(hall && aisle).toBe(true);
      expect(g.timesRecorded).toBe(0);
    }
  });

  it('keeps a passing teacher and the first, decoy window safe, then gives 4.5 s with one friction cue', () => {
    const { p, g, e, step, reach, l } = walk();
    reach(() => p.inHall);
    for (let i = 0; i < 500 && p.z < 2; i++) step(.05, GazeState.Phone);
    expect(g.timesRecorded).toBe(0);
    expect(e.patrol.filter(x => x.kind === PatrolEventKind.Window)).toHaveLength(1);
    reach(() => p.checkingWindow);
    e.clear();
    step(1.51, GazeState.Phone);
    expect(p.speed).toBeLessThan(.5);
    expect(p.z).toBeCloseTo(l.hallPlayerStop);
    step(1.49);
    expect(p.bracing).toBe(1);
    step(1.49, GazeState.Phone);
    expect(p.watchingPlayer).toBe(false);
    expect(e.patrol.filter(x => x.kind === PatrolEventKind.Window)).toHaveLength(1);
    expect(e.patrol.filter(x => x.kind === PatrolEventKind.Sleeve)).toHaveLength(1);
    step(.02, GazeState.Phone);
    expect(g.timesRecorded).toBe(1);
    expect(p.catches).toBe(1);
    expect([p.x, p.z]).toEqual([l.besidePlayer.x, l.besidePlayer.z]);
    expect(e.patrol.filter(x => x.kind === PatrolEventKind.Caught)).toHaveLength(1);
  });

  it('does not grant fresh reaction time for reopening or looking away under a confirmed gaze', () => {
    const { s, p, e, tick, until } = exam();
    until(() => p.watchingPlayer);
    s.setGaze(GazeState.Phone);
    s.setLookingAround(true);
    expect(s.phoneOut).toBe(true);
    s.setGaze(GazeState.LookingAround);
    s.breathingHeld = true;
    tick();
    expect(e.caught).toBe(true);
    expect(s.gaze.timesRecorded).toBe(1);
    expect(s.phoneOut).toBe(false);
    expect(s.warning).toBeNull();
    s.breathingHeld = false;
    until(() => p.state === PatrolState.Glaring);
    s.setGaze(GazeState.LookingAround);
    tick(1.5);
    expect(s.gaze.timesRecorded).toBe(1);
    expect(s.warning).toBeNull();
    s.setGaze(GazeState.Phone);
    tick();
    expect(s.gaze.timesRecorded).toBe(2);
  });

  it('queues the third letter anomaly behind a pending call and never advances it twice', () => {
    const { s, tick, until } = exam(1);
    for (let i = 0; i < 2; i++) {
      s.letters.open(i);
      s.letters.tick(2);
      s.letters.close();
      s.select(i,0);
    }
    s.setGaze(GazeState.Phone,2);
    until(() => s.letters.count === 3);
    expect(s.warning?.kind).toBe('call');
    expect(s.director.secondsToNext).toBeLessThanOrEqual(s.profile.cueLeadSeconds);
    s.setGaze(GazeState.Paper);
    s.breathingHeld = true;
    until(() => !s.warning);
    s.breathingHeld = false;
    tick(.5);
    expect(s.warning).toBeNull();
    until(() => !!s.warning);
    expect(s.warning?.kind).toBe('anomaly');
    const next = s.director.secondsToNext;
    s.director.cueFirstAnomaly();
    expect(s.director.secondsToNext).toBe(next);
  });

  it('gives a full turn after feigning departure on the second mark', () => {
    const { s, p, tick, until } = exam();
    s.gaze.recordViolation();
    until(() => p.watchingPlayer);
    s.setGaze(GazeState.Phone);
    tick();
    until(() => p.state === PatrolState.Leaving);
    until(() => p.inspecting);
    expect(p.watchingPlayer).toBe(false);
    s.setGaze(GazeState.Phone);
    for (let i = 0; i < 48; i++) tick();
    expect(s.gaze.timesRecorded).toBe(2);
    until(() => s.gaze.isDead);
    expect(s.phase).toBe(SessionPhase.Died);
  });

  it('plays death alone on mark three and never opens an extra defense', () => {
    const { s, p, e, tick, until } = exam();
    s.gaze.recordViolation();
    s.gaze.recordViolation();
    until(() => p.watchingPlayer);
    s.setGaze(GazeState.Phone);
    s.setLookingAround(true);
    tick();
    expect(s.phase).toBe(SessionPhase.Died);
    expect(e.gaze).toEqual([TickResult.Died]);
    expect(e.died).toBe(true);
    expect(e.caught).toBe(false);
    expect(s.warning).toBeNull();
    expect(s.phoneOut).toBe(false);
  });

  it('reserves the closing sound for departure and writes while the gaze is still dangerous', () => {
    const { s, p, e, tick, until } = exam();
    until(() => p.watchingPlayer);
    s.setGaze(GazeState.Phone);
    tick();
    until(() => p.state === PatrolState.Glaring);
    tick(p.profile.glareSeconds - .66);
    expect(e.patrol).toHaveLength(0);
    tick(.02);
    expect(e.patrol.map(x => x.kind)).toEqual([PatrolEventKind.WriteName]);
    expect(p.watchingPlayer).toBe(true);
    tick(.65);
    expect(e.patrol.map(x => x.kind)).toEqual([PatrolEventKind.GlareEnd]);
    expect(p.watchingPlayer).toBe(false);
    s.setGaze(GazeState.Phone);
    tick();
    expect(e.patrol[0]?.kind).toBe(PatrolEventKind.Footstep);
    expect(s.gaze.timesRecorded).toBe(1);
  });

  it('keeps a confirmed sighting across a zero-time frame, the last answer and a submit attempt', () => {
    const { s, p, e, tick, until } = exam();
    s.rollCall.resolved = 3;
    for (let i = 0; i < s.questions.length; i++) {
      s.setGaze(GazeState.Phone, i);
      s.letters.tick(2.5);
      s.setGaze(GazeState.Paper);
      if (i < 8) expect(s.select(i, 0)).toBe(true);
    }
    until(() => p.watchingPlayer);
    expect(s.select(2, 1)).toBe(true);
    s.setGaze(GazeState.Phone, 8);
    s.setGaze(GazeState.Paper);
    tick(0);
    expect(s.select(8, 0)).toBe(false);
    s.submit();
    expect(s.phase).toBe(SessionPhase.Running);
    tick();
    expect(e.caught).toBe(true);
    expect(s.gaze.timesRecorded).toBe(1);
  });

  it('restores the teacher from the rain window before freezing for the last choice', () => {
    const { s, p, tick, until } = exam();
    s.rollCall.resolved = 3;
    for (let i = 0; i < s.questions.length; i++) {
      s.setGaze(GazeState.Phone, i);
      s.letters.tick(2.5);
      s.setGaze(GazeState.Paper);
      if (i < 8) s.select(i, 0);
    }
    p.cueRainWindow();
    until(() => p.atRainWindow);
    expect(p.outOfSight).toBe(true);
    expect(s.select(8, 0)).toBe(true);
    const time = s.clock.gameSeconds;
    tick();
    s.setGaze(GazeState.Phone);
    tick(10);
    expect(s.finalChoice).toBe(true);
    expect(s.clock.gameSeconds).toBe(time);
    expect(p.atRainWindow || p.inspecting || p.watchingPlayer).toBe(false);
    expect(p.x).toBe(s.layout.teacherPost.x);
    expect(s.gaze.timesRecorded).toBe(0);
  });

  it('defers a due call through the turn, then requires a closed phone and the paper to hold breath', () => {
    const { s, p, tick, until } = exam();
    until(() => p.inspecting);
    s.rollCall.elapse(24);
    tick(.1);
    expect(s.warning).toBeNull();
    until(() => !!s.warning);
    expect(s.warning?.kind).toBe('call');
    expect(p.inspecting).toBe(false);
    s.setGaze(GazeState.Phone);
    s.setLookingAround(true);
    s.breathingHeld = true;
    tick(2);
    expect(s.warning?.progress).toBe(0);
    expect(s.phoneOut).toBe(true);
    s.setGaze(GazeState.LookingAround);
    tick(2);
    expect(s.warning?.progress).toBe(0);
    s.setLookingAround(false);
    tick(2);
    expect(s.rollCall.escaped).toBe(1);
    expect(s.gaze.timesRecorded).toBe(0);
  });

  it('defers the anomaly during an inspection without discarding it', () => {
    const { s, p, tick, until } = exam();
    until(() => p.inspecting);
    s.director.tick(80, s.gaze, true);
    tick(.1);
    expect(s.gaze.activeGaze).toBe(GazeKind.None);
    until(() => !!s.warning);
    expect(s.warning?.kind).toBe('anomaly');
    expect(p.inspecting).toBe(false);
  });

  it('counts the lead-in during a call, keeps patrolling in view and waits for the camera to leave', () => {
    const { s, p, tick } = exam(1);
    s.rollCall.elapse(24);
    tick();
    expect(s.warning?.kind).toBe('call');
    p.cueRainWindow();
    s.breathingHeld = true;
    tick(1.8);
    expect(p.atRainWindow).toBe(false);
    s.breathingHeld = false;
    s.teacherInView = true;
    tick(.1);
    expect(p.atRainWindow).toBe(false);
    expect(p.stateTime).toBeCloseTo(.1);
    s.teacherInView = false;
    tick();
    expect(p.atRainWindow).toBe(true);
    expect(s.warning).toBeNull();
  });

  it.each(['submit','timeout','death'])('clears the rain window on %s before its four seconds expire', mode => {
    const { s, p, e, tick } = exam(1);
    s.rollCall.resolved = 3;
    for (let i = 0; i < 6; i++) {
      s.setGaze(GazeState.Phone, i);
      s.letters.tick(2.5);
      s.setGaze(GazeState.Paper);
      expect(s.select(i, 0)).toBe(true);
    }
    p.cueRainWindow();
    tick(1.06);
    tick(2);
    expect(p.atRainWindow && !p.outOfSight).toBe(true);
    if (mode === 'submit') s.submit();
    if (mode === 'timeout') s.clock.durationGameSeconds = s.clock.gameSeconds + .01;
    if (mode === 'death') for (let i = 0; i < 3; i++) s.gaze.recordViolation();
    tick();
    expect(s.phase).toBe(mode === 'death' ? SessionPhase.Died : SessionPhase.Submitted);
    expect(e.timeUp).toBe(mode === 'timeout');
    expect(p.atRainWindow || p.outOfSight || p.watchingPlayer).toBe(false);
    expect(p.x).toBe(s.layout.teacherPost.x);
    expect(p.rainCurtain + p.rainPrint).toBe(0);
  });

  it.each(['ignore','glance','watch'])('borrows the teacher for exactly four seconds on letter six (%s)', mode => {
    const { s, p, e, tick } = exam(1);
    for (let i = 0; i < 5; i++) {
      s.setGaze(GazeState.Phone, i);
      s.letters.tick(2.5);
      s.setGaze(GazeState.Paper);
    }
    s.setGaze(GazeState.Phone, 8);
    tick(2.11);
    expect(s.letters.storyNumber).toBe(6);
    tick(.14);
    expect(p.atRainWindow).toBe(false);
    tick(.011);
    expect(p.atRainWindow).toBe(true);
    expect(e.patrol.map(x => x.kind)).toEqual([PatrolEventKind.Footstep]);
    expect(p.outOfSight).toBe(true);
    expect(p.x).toBe(s.layout.outerWindow.x);
    tick(.42);
    expect(e.patrol.map(x => x.kind)).toEqual([PatrolEventKind.Footstep]);
    tick(.37);
    expect(p.outOfSight).toBe(true);
    tick(.02);
    expect(e.patrol.map(x => x.kind)).toContain(PatrolEventKind.Glass);
    s.setLookingAtTeacher(mode !== 'ignore');
    tick(1.1);
    expect(s.gaze.timesRecorded).toBe(0);
    expect(p.watchingPlayer).toBe(false);
    s.setLookingAtTeacher(mode === 'watch');
    tick(2.08);
    expect(p.atRainWindow).toBe(true);
    expect(p.outOfSight).toBe(mode === 'glance');
    expect(p.rainCurtain).toBe(1);
    tick(.011);
    expect(p.atRainWindow).toBe(false);
    expect(p.rainPrint).toBe(mode === 'ignore' ? 1 : 0);
    expect(p.x).toBe(s.layout.teacherPost.x);
    s.setGaze(GazeState.Paper);
    s.setGaze(GazeState.Phone, 8);
    tick(1.5);
    expect(p.atRainWindow).toBe(false);
    if (mode === 'ignore') expect(p.rainPrint).toBeLessThan(1);
    s.setGaze(GazeState.Paper);
    tick(5);
    expect(p.rainPrint).toBe(0);
    s.begin();
    expect(s.patrol!.atRainWindow).toBe(false);
  });

  it.each(['watch', 'turn'] as const)('coaches only after lingering in view without aiming during %s', step => {
    const { s, p, e } = exam();
    const practice = new Practice();
    practice.step = step;
    p.startNight(true);
    s.setLookingAround(true);
    const tick = (dt: number) => practice.tick(dt, s, 0, e);
    tick(1);
    expect(practice.needsDirection).toBe(false);
    s.teacherInView = true;
    tick(.7);
    expect(practice.needsDirection).toBe(false);
    tick(.11);
    expect(practice.needsDirection).toBe(true);
    expect(practice.step).toBe(step);
    s.setLookingAtTeacher(true);
    tick(.1);
    expect(practice.needsDirection).toBe(false);
    expect(practice.step).toBe(step);
  });

  it.each(['early', 'on cue', 'late'])('shows both gestures after an %s close and replays only the missed half', mode => {
    const { s, p, e } = exam();
    const practice = new Practice();
    const step = (dt = .1) => practice.tick(dt, s, 0, e);
    const until = (state: Practice['step']) => {
      for (let i = 0; i < 120 && practice.step !== state; i++) step(.05);
      expect(practice.step).toBe(state);
    };
    practice.lookingAtBoard = false;
    s.setLookingAround(true); step();
    expect(practice.step).toBe('raise');
    practice.lookingAtBoard = true;
    step();
    s.setLookingAround(false); step();
    s.setGaze(GazeState.Phone); step(); step(.4);
    expect(e.phone).toHaveLength(0);
    s.setGaze(GazeState.Paper); step();
    expect(practice.step).toBe('open');
    s.setGaze(GazeState.Phone); step(); step(1.9);
    expect(e.phone.map(x => x.kind)).toEqual([PhoneEventKind.SilentArrival]);
    expect(practice.step).toBe('watch');
    expect(p.bracing).toBe(1);
    if (mode === 'early') s.setGaze(GazeState.Paper);
    step(3);
    expect(practice.step).toBe('watch');
    expect(p.openingBook).toBe(0);
    s.setLookingAround(true);
    s.setLookingAtTeacher(true); step(.19);
    expect(p.openingBook).toBe(0);
    step(.1);
    expect(p.openingBook).toBeGreaterThan(0);
    s.setLookingAtTeacher(false); step();
    expect(p.openingBook).toBe(0);
    s.setLookingAtTeacher(true);
    until('pages');
    expect(p.openingBook).toBeGreaterThanOrEqual(.98);
    const beginSecond = () => {
      if (!s.phoneOut) s.setGaze(GazeState.Phone);
      s.letters.move(1);
      s.setLookingAround(true);
      until('pause');
      expect(s.canKeepLetter).toBe(true);
      s.setGaze(GazeState.LookingAround);
      until('resume');
      expect(s.letters.pausedRow).toBe(1);
    };
    beginSecond();
    if (mode === 'late') {
      step(4);
      expect(practice.expired).toBe(true);
      expect(s.letters.pausedRow).toBeNull();
      until('pages');
      beginSecond();
    }
    s.setGaze(GazeState.Phone, 1);
    s.setLookingAround(true);
    until('receive');
    expect(s.letters.resuming).toBe(true);
    until('turn');
    expect(s.letters.count).toBe(2);
    if (mode === 'early') s.setGaze(GazeState.LookingAround);
    step(.25);
    s.setLookingAtTeacher(false); step(); step(3);
    expect(p.stateTime).toBe(0);
    const windows = () => e.patrol.filter(cue => cue.kind === PatrolEventKind.Window).length;
    const first = windows();
    s.setLookingAtTeacher(true);
    if (mode !== 'early') {
      until('close');
      expect(p.demonstratingTurn).toBe(true);
      if (mode === 'late') {
        until('turn');
        expect(practice.late).toBe(true);
        expect(s.phoneOut).toBe(false);
        expect(s.gaze.state).toBe(GazeState.LookingAround);
      } else s.setGaze(GazeState.LookingAround);
    }
    until('return');
    expect(windows() - first).toBe(mode === 'late' ? 2 : 1);
    expect(p.loweringBook).toBeGreaterThan(.8);
    expect(practice.step).toBe('return');
    s.setLookingAround(false); step();
    expect(practice.step).toBe('answer');
    expect(practice.canToggle).toBe(true);
    expect(s.gaze.timesRecorded).toBe(0);
    for (let i = 0; i < 400; i++) step();
    expect(e.patrol.filter(cue => cue.kind === PatrolEventKind.Door)).toHaveLength(1);
    expect(e.phone).toHaveLength(2);
    expect(p.state).toBe(PatrolState.Podium);
    expect(s.clock.gameSeconds).toBe(0);
  });
});
