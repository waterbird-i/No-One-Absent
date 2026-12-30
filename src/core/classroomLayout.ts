/** 平面上的一个点（米）：x 横向（+X 是窗户那侧，也就是坐着的你的左手边），z 纵向（黑板在 -Z）。 */
export interface Point2 {
  x: number;
  z: number;
}

/**
 * 教室的平面布局。呈现层按它摆桌椅，巡考按它走路 —— 两边读同一份数，
 * 老师才不会穿过课桌，「她闪现到你身边」也才真的是你身边。
 *
 * 考场排法：4 列 × 5 排单人单桌，列与列之间、两侧靠墙各一条过道。
 * 玩家坐第 3 列第 4 排；第 2 列第 2 排是空座位（6.3）。
 */
export class ClassroomLayout {
  readonly width = 8;
  readonly depth = 9;
  readonly height = 3.2;

  readonly cols: readonly number[] = [-2.4, -0.8, 0.8, 2.4];
  readonly rows: readonly number[] = [-2.2, -1.0, 0.2, 1.4, 2.6];
  readonly playerCol = 2;
  readonly playerRow = 3;
  readonly emptyCol = 1;
  readonly emptyRow = 1;

  readonly deskTopY = 0.75;
  readonly deskSurface = { y: this.deskTopY + .016, width: .6, depth: .42 };
  /** 桌心到椅心。 */
  readonly seatBehind = 0.45;
  /** 玩家坐着、身子前倾：眼睛在桌心后 0.32 m、离地 1.15 m。 */
  readonly eyeBehind = 0.32;
  readonly eyeHeight = 1.15;

  /** 讲台：黑板前抬高的一条台子；老师平时站在讲桌后面。 */
  readonly platformDepth = 1.2;
  readonly platformHeight = 0.18;
  readonly lectern: Point2 = { x: 0, z: -3.72 };
  readonly teacherPost: Point2 = { x: 0, z: -4.08 };

  /** 过道两端：第一排之前 / 最后一排之后，老师在这里换过道。 */
  readonly aisleFrontZ = -3.0;
  readonly aisleBackZ = 3.75;

  /** 门窗、巡考路线和视线遮挡共用同一段右墙。 */
  readonly hallWallX = -this.width / 2;
  readonly wallThickness = .2;
  readonly hallX = this.hallWallX - .84;
  readonly hallDoors = [-3.75, 3.7] as const;
  readonly hallWindows = [-2.12, 0, 2.12] as const;
  /** 第四排右侧同学的马尾会遮住内窗中线。靠后停，让脸和扶窗的手露在空隙里。 */
  readonly hallPlayerStop = this.hallWindows[2] + .66;
  readonly hallWindowWidth = 1.8;
  readonly hallSill = .9;
  readonly hallTransom = 2.5;
  readonly hallClearBottom = 1.18;
  readonly hallClearTop = 2.18;
  readonly hallDoorWidth = 1;
  readonly hallDoorHeight = 2.16;
  readonly outerWindow = { x: this.width / 2 + .42, z: 2.36 };
  readonly phoneScreen = { x: this.cols[this.playerCol], y: this.eyeHeight - .16, z: this.rows[this.playerRow] + .17 };

  /** 不透明的右墙分块，结构和表面旧漆必须同时留出门窗洞。 */
  get hallPanels() {
    const panels: { z: number; width: number; bottom: number; top: number }[] = [];
    let edge = -this.depth / 2;
    const opening = (z: number, width: number, bottom: number, top: number) => {
      const start = z - width / 2;
      panels.push({ z: (edge + start) / 2, width: start - edge, bottom: 0, top: this.height });
      if (bottom) panels.push({ z, width, bottom: 0, top: bottom });
      panels.push({ z, width, bottom: top, top: this.height });
      edge = z + width / 2;
    };
    opening(this.hallDoors[0], this.hallDoorWidth, 0, this.hallDoorHeight);
    for (const z of this.hallWindows) opening(z, this.hallWindowWidth, this.hallSill, this.hallTransom);
    opening(this.hallDoors[1], this.hallDoorWidth, 0, this.hallDoorHeight);
    panels.push({ z: (edge + this.depth / 2) / 2, width: this.depth / 2 - edge, bottom: 0, top: this.height });
    return panels;
  }

  /** 穿过墙的内外两面时都须经过同一块清玻璃。门口行走时不隔门抓人。 */
  canSeePhone(x: number, y: number, z: number): boolean {
    const phone = this.phoneScreen;
    if (Math.abs(z) >= this.depth / 2 || x >= this.width / 2) return false;
    // 视线穿过桌面高度时，只检查实际落在这张桌板内的交点。
    const surface = this.deskSurface;
    if ((y > surface.y) !== (phone.y > surface.y)) {
      const u = (surface.y - y) / (phone.y - y);
      const desk = this.playerDesk;
      if (Math.abs(x + (phone.x - x) * u - desk.x) <= surface.width / 2 &&
        Math.abs(z + (phone.z - z) * u - desk.z) <= surface.depth / 2) return false;
    }
    if (x > this.hallWallX) return true;
    if (x >= this.hallWallX - this.wallThickness) return false;
    const dz = phone.z - z;
    const near = (this.hallWallX - this.wallThickness - x) / (phone.x - x);
    const far = (this.hallWallX - x) / (phone.x - x);
    const half = this.hallWindowWidth / 2 - .045;
    return y + (phone.y - y) * near < this.hallClearTop &&
      y + (phone.y - y) * far > this.hallClearBottom &&
      this.hallWindows.some(center => Math.abs(z + dz * near - center) < half &&
        Math.abs(z + dz * far - center) < half);
  }

  /** 过道中线：两侧靠墙各一条，列与列之间各一条。 */
  get aisles(): number[] {
    const out = [-(this.width / 2 - 0.7)];
    for (let i = 0; i + 1 < this.cols.length; i++) out.push((this.cols[i] + this.cols[i + 1]) / 2);
    out.push(this.width / 2 - 0.7);
    return out;
  }

  desk(col: number, row: number): Point2 {
    return { x: this.cols[col], z: this.rows[row] };
  }

  seat(col: number, row: number): Point2 {
    return { x: this.cols[col], z: this.rows[row] + this.seatBehind };
  }

  get playerDesk(): Point2 { return this.desk(this.playerCol, this.playerRow); }
  get playerSeat(): Point2 { return this.seat(this.playerCol, this.playerRow); }
  get playerEye(): Point2 {
    const d = this.playerDesk;
    return { x: d.x, z: d.z + this.eyeBehind };
  }

  /** 离 x 最近的那条过道。 */
  nearestAisle(x: number): number {
    let best = this.aisles[0];
    for (const a of this.aisles) if (Math.abs(a - x) < Math.abs(best - x)) best = a;
    return best;
  }

  /**
   * 她闪现时站的位置：你左前方（窗户那侧）那条过道里，跟你前桌并排。
   * 得站这么远，她整个上身折过你的桌角时脸才正好落在你眼前；窗户在她身后 ⇒ 逆光。
   */
  get besidePlayer(): Point2 {
    const eye = this.playerEye;
    const aisle = this.aisles.find((a) => a > eye.x) ?? this.nearestAisle(eye.x);
    return { x: aisle - 0.15, z: eye.z - 0.95 };
  }

  isOnPlatform(z: number): boolean {
    return z < -this.depth / 2 + this.platformDepth;
  }

  isEmptySeat(col: number, row: number): boolean {
    return col === this.emptyCol && row === this.emptyRow;
  }

  isPlayerSeat(col: number, row: number): boolean {
    return col === this.playerCol && row === this.playerRow;
  }
}
