import type { StringTable } from '../core';
import { verdict } from '../core/rollCall';
import type { ExamController } from './examController';

const el = (id: string) => document.getElementById(id)!;

export function showMenu(game: ExamController, table: StringTable, started: boolean, trained: boolean): void {
  const t = (key: string) => table.get('ui.menu.' + key);
  const { session, run, runComplete } = game;
  const total = session.questions.length;
  const marks = session.gaze.timesRecorded;
  const ending = verdict(session.score, total, run.heldBackCount > 0, run.totalDeaths, marks);
  const answered = session.questions.filter(q => q.selected >= 0).length;
  el('school').textContent = t('school');
  el('candidate').textContent = t('candidate') + '  /  ' + run.candidateNumber;
  el('identity').hidden = started || runComplete;
  el('subtitle').textContent = t('subtitle');
  el('headphones').textContent = t('audio');
  const pausedDrill = !!game.practice;
  const first = !trained && !started;
  el('warning').textContent = game.gentle ? t('gentle') : t('warning');
  el('alternate').hidden = started && !runComplete && !pausedDrill;
  el('alternate').textContent = first ? t('direct') : pausedDrill ? t('skip') : t('train');
  el('gate').textContent = first ? t('train') : runComplete ? t('retry') : started ? table.get('ui.pause.resume') : t('start');
  el('verdict').textContent = pausedDrill ? t('practice_pause') : runComplete ? table.get('ui.ending.' + ending) : started ? t('paused') : '';
  el('story').textContent = first || pausedDrill ? t('rule') + '\n' + t('intro') : runComplete ? table.get('ui.ending.' + ending + '_story') : t('rule');
  el('marks').textContent = (!started && !runComplete) || pausedDrill ? '' : [
    t('attempt') + ' ' + run.attempt,
    (runComplete ? t('score') + ' ' + session.score : t('answered') + ' ' + answered) + '/' + total,
    t('marks') + ' ' + marks + '/3',
  ].join('    ');
}
