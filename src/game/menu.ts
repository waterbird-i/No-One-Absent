import type { StringTable } from '../core';
import { verdict } from '../core/rollCall';
import type { ExamController } from './examController';

const el = (id: string) => document.getElementById(id)!;

export function showMenu(game: ExamController, table: StringTable, started: boolean): void {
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
  el('warning').textContent = t('warning');
  el('gate').textContent = runComplete ? t('retry') : started ? table.get('ui.pause.resume') : t('start');
  el('verdict').textContent = runComplete ? table.get('ui.ending.' + ending) : started ? t('paused') : '';
  el('story').textContent = runComplete ? table.get('ui.ending.' + ending + '_story') : t('rule');
  el('marks').textContent = !started && !runComplete ? '' : [
    t('attempt') + ' ' + run.attempt,
    (runComplete ? t('score') + ' ' + session.score : t('answered') + ' ' + answered) + '/' + total,
    t('marks') + ' ' + marks + '/3',
  ].join('    ');
}
