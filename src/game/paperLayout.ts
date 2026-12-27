export const PAPER_TEX_W = 1024;
export const PAPER_TEX_H = 1448;
export const PAPER_W = .297;
export const PAPER_H = .42;
export const ROWS = 9;
export const RADIUS = 43;
export const lineY = (row: number) => 153 + row * 143;
export const bubbleX = (choice: number) => 297 + choice * 181;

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
