import type { StringTable } from '../core';

/**
 * 「怎么玩」教学 —— 它自己占一屏，平时不出现。
 *
 * 以前这块提示是挂在游玩里的：开局弹、开考后淡出、一暂停又回来，等于一直在打扰玩家。
 * 现在它只在玩家自己要的时候出现：开始按钮旁边那颗「怎么玩」，或游玩中按 H。
 * 游玩中按 H 会顺带退出鼠标锁定（= 暂停），所以它永远不会盖在正在进行的考试上。
 *
 * 文案全部来自 String Table（硬规则 2：源码里一个中文字面量都不留），这里只按顺序点 key。
 */
const sections = {
  exam: ['hint.goal','hint.paper','hint.flip','hint.answer'],
  safety: ['manual.defend','hint.call','manual.danger','manual.anomaly'],
  phone: ['hint.phone','hint.search','hint.ask','hint.keys'],
  controls: ['hint.look','manual.listening','manual.settings','manual.scare'],
};

export class HintOverlay {
  readonly fullAnomalyHints = document.createElement('input');
  private readonly el: HTMLDivElement;
  private readonly onChange: ((visible: boolean) => void) | null;
  visible = false;

  constructor(parent: HTMLElement, table: StringTable, closeKey: string, onChange?: (visible: boolean) => void) {
    this.onChange = onChange ?? null;

    this.el = document.createElement('div');
    this.el.id = 'hint';

    const panel = document.createElement('div');
    panel.className = 'hint-panel';

    const title = document.createElement('div');
    title.className = 'hint-title';
    title.textContent = table.get('ui.hint.title');
    panel.appendChild(title);

    panel.setAttribute('role','dialog');
    panel.setAttribute('aria-modal','true');
    panel.setAttribute('aria-label',title.textContent);
    const columns = document.createElement('div');
    columns.className = 'hint-sections';
    for (const [section,keys] of Object.entries(sections)) {
      const block = document.createElement('section');
      const head = document.createElement('h3');
      head.textContent = table.get('ui.manual.'+section);
      const list = document.createElement('ul');
      for (const key of keys) {
        const li = document.createElement('li');
        li.textContent = table.get('ui.'+key);
        list.appendChild(li);
      }
      block.append(head,list);
      if (section === 'safety') {
        const label = document.createElement('label');
        this.fullAnomalyHints.type = 'checkbox';
        this.fullAnomalyHints.id = 'always-anomaly-help';
        label.append(this.fullAnomalyHints, table.get('ui.manual.full'));
        block.appendChild(label);
      }
      columns.appendChild(block);
    }
    panel.appendChild(columns);

    const close = document.createElement('button');
    close.type = 'button';
    close.id = 'hint-close';
    close.textContent = table.get(closeKey);
    close.addEventListener('click', () => this.hide());
    panel.appendChild(close);

    this.el.appendChild(panel);
    // 点面板外面那圈暗背景也算关掉。
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.hide(); });

    parent.appendChild(this.el);
  }

  show(): void {
    if (this.visible) return;
    this.visible = true;
    this.el.classList.add('open');
    this.el.querySelector('.hint-panel')!.scrollTop=0;
    this.onChange?.(true);
  }

  hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.el.classList.remove('open');
    this.onChange?.(false);
  }

  toggle(): void {
    if (this.visible) this.hide();
    else this.show();
  }
}
