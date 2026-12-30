export const PAPER_TEX_W = 1024;
export const PAPER_TEX_H = 1448;
export const PAPER_W = .297;
export const PAPER_H = .42;
export const ROWS = 9;
export const RADIUS = 43;
export const lineY = (row: number) => 153 + row * 143;
export const bubbleX = (choice: number) => 297 + choice * 181;

const ROW_PIXELS = 40;

/** 像素滚动需积满一格。离散滚轮每次只翻一行，卷面和短信分别计算。 */
export class RowWheel {
  private pending = 0;
  private last = 0;
  private phone = false;

  reset(): void { this.pending = 0; }

  turn(e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'timeStamp'>, phone: boolean): number {
    const { deltaX, deltaY, deltaMode, ctrlKey, timeStamp } = e;
    if (ctrlKey || !deltaY || Math.abs(deltaX) >= Math.abs(deltaY)) {
      this.reset();
      return 0;
    }
    if (phone !== this.phone || timeStamp - this.last > 160 || this.pending * deltaY < 0) this.reset();
    this.phone = phone;
    this.last = timeStamp;
    if (deltaMode !== 0 || Math.abs(deltaY) >= ROW_PIXELS) {
      this.reset();
      return Math.sign(deltaY);
    }
    // 小幅连续滑动只翻一次，忽略同一手势的惯性尾段。反向或停顿后重新累计。
    if (Math.abs(this.pending) >= ROW_PIXELS) return 0;
    this.pending += deltaY;
    if (Math.abs(this.pending) < ROW_PIXELS) return 0;
    return Math.sign(deltaY);
  }
}

/** 按字符识别大小写，保留主键区和小键盘的物理数字键。 */
export function answerKey(e: Pick<KeyboardEvent, 'code' | 'key' | 'repeat' | 'isComposing' | 'metaKey' | 'ctrlKey' | 'altKey'>): number | null {
  if (e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return null;
  const digit = /^(?:Digit|Numpad)([1-4])$/.exec(e.code);
  if (digit) return Number(digit[1]) - 1;
  const letter = e.key && e.key !== 'Unidentified' ? e.key : e.code.replace(/^Key/, '');
  return /^[a-d]$/i.test(letter) ? 'ABCD'.indexOf(letter.toUpperCase()) : null;
}

/** Use the same centers as the printed card. The row number selects without filling. */
export function hitOnCard(x: number, y: number): { row: number; choice: number | null } | null {
  for (let row = 0; row < ROWS; row++) {
    const dy = y - lineY(row);
    if (Math.abs(dy) > 62) continue;
    if (x >= 52 && x <= 224) return { row, choice: null };
    for (let choice = 0; choice < 4; choice++) {
      if (Math.hypot(x - bubbleX(choice), dy) <= RADIUS + 16) return { row, choice };
    }
  }
  return null;
}
