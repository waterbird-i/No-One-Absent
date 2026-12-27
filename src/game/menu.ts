import type { StringTable } from '../core';
import { verdict } from '../core/rollCall';
import type { ExamController } from './examController';

const el = (id: string) => document.getElementById(id)!;

export function prepareMenu(table: StringTable): HTMLDialogElement {
  const t = (key: string) => table.get('ui.menu.' + key);
  document.title = t('title') + ' · ' + t('english_title');
  el('title').textContent = t('title');
  el('english-title').textContent = t('english_title');
  el('hook').textContent = t('hook') + '\n' + t('question');
  el('school').textContent = t('school');
  el('case').textContent = t('case');
  const prologue = el('prologue') as HTMLDialogElement;
  for (const key of ['stamp', 'heading', 'found', 'night', 'roll', 'voice', 'back']) {
    el('case-' + key).textContent = table.get('ui.prologue.' + key);
  }
  el('case').onclick = () => prologue.showModal();
  return prologue;
}

export function showMenu(game: ExamController, table: StringTable, started: boolean, trained: boolean): void {
  const t = (key: string) => table.get('ui.menu.' + key);
  const { session, run, runComplete } = game;
  const total = session.questions.length;
  const marks = session.gaze.timesRecorded;
  const ending = verdict(session.score, total, run.heldBackCount > 0, session.calledBack);
  const answered = session.questions.filter(q => q.selected >= 0).length;
  el('candidate').textContent = t('candidate') + '  /  ' + run.candidateNumber;
  const home = !started && !runComplete;
  el('identity').hidden = !home;
  el('grade').hidden = !runComplete || ending === 'lost' || session.score !== total;
  el('gate-bar').classList.toggle('results', runComplete);
  el('headphones').textContent = t('audio');
  const pausedDrill = !!game.practice;
  const first = !trained && home;
  el('warning').textContent = game.gentle ? t('gentle') : t('warning');
  el('alternate').hidden = started && !runComplete && !pausedDrill;
  el('alternate').textContent = first ? t('direct') : pausedDrill ? t('skip') : t('train');
  el('gate').textContent = first ? t('train') : runComplete ? t('retry') : started ? table.get('ui.pause.resume') : t('start');
  el('verdict').textContent = pausedDrill ? t('practice_pause') : runComplete ? table.get('ui.ending.' + ending) : started ? t('paused') : '';
  el('story').textContent = pausedDrill ? t('intro') : runComplete ? table.get('ui.ending.' + ending + '_story') : t('rule');
  el('marks').textContent = (!started && !runComplete) || pausedDrill ? '' : [
    t('attempt') + ' ' + run.attempt,
    (runComplete ? t('score') + ' ' + session.score : t('answered') + ' ' + answered) + '/' + total,
    t('marks') + ' ' + marks + '/3',
  ].join('    ');
}
