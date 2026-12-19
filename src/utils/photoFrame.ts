/**
 * 写真の見せ方の計算
 *
 * - 日記の「今日の1枚」: 切り取らずに全体を見せる。縦長は高さに上限をつけ、幅を細くして中央に置く
 * - 叶えたいことの表紙: 決まった形の枠に切り取って見せる。どこを見せるかは本人が選べる（写真そのものは切らない）
 */

/** 写真の中の位置。左上が (0, 0)、右下が (1, 1) */
export interface PhotoFocus {
  x: number;
  y: number;
}

interface Size {
  width: number;
  height: number;
}

export const CENTER_FOCUS: PhotoFocus = { x: 0.5, y: 0.5 };

/** 叶えたいことの表紙の枠の縦横比 */
export const COVER_ASPECT = 16 / 9;

/** 日記の写真を幅いっぱいに出す、いちばん縦長の比率。これより縦長なら幅を細くして高さをそろえる */
const FULL_WIDTH_MIN_ASPECT = 3 / 4;
/** 枠の比率の限度。超える写真（長いスクリーンショット・パノラマ）は、枠の中に余白を残して全体を見せる */
const FRAME_MIN_ASPECT = 1 / 3;
const FRAME_MAX_ASPECT = 4;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const getAspect = ({ width, height }: Size): number => (width > 0 && height > 0 ? width / height : 1);

/** 日記の写真の枠。width は欄の幅に対する割合（%） */
export const getDiaryPhotoFrame = (photo: Size): { width: `${number}%`; aspectRatio: number } => {
  const aspectRatio = clamp(getAspect(photo), FRAME_MIN_ASPECT, FRAME_MAX_ASPECT);
  return { width: `${Math.min(1, aspectRatio / FULL_WIDTH_MIN_ASPECT) * 100}%`, aspectRatio };
};

/** 枠いっぱいに切り取ったとき、写真の縦・横それぞれどれだけの割合が見えるか（1=すべて） */
const getVisible = (photo: Size, frameAspect: number): PhotoFocus => {
  const aspect = getAspect(photo);
  return aspect > frameAspect ? { x: frameAspect / aspect, y: 1 } : { x: 1, y: aspect / frameAspect };
};

/** 見せる中心を、枠に空きができない範囲に収める */
const clampFocus = (focus: PhotoFocus | undefined, visible: PhotoFocus): PhotoFocus => {
  const axis = (value: number | undefined, part: number) =>
    clamp(Number.isFinite(value) ? (value as number) : 0.5, part / 2, 1 - part / 2);
  return { x: axis(focus?.x, visible.x), y: axis(focus?.y, visible.y) };
};

/** 位置をずらせるか（枠とほぼ同じ形の写真は、ずらす余地がない） */
export const canAdjustFocus = (photo: Size, frameAspect: number): boolean => {
  const visible = getVisible(photo, frameAspect);
  return Math.min(visible.x, visible.y) < 0.98;
};

/** 見せる中心を、expo-image の contentPosition（はみ出した分に対する割合）にする */
export const getFocusPosition = (
  photo: Size & { focus?: PhotoFocus },
  frameAspect: number
): { left: `${number}%`; top: `${number}%` } => {
  const visible = getVisible(photo, frameAspect);
  const focus = clampFocus(photo.focus, visible);
  const axis = (value: number, part: number): `${number}%` =>
    `${part >= 1 ? 50 : Math.round(((value - part / 2) / (1 - part)) * 10000) / 100}%`;
  return { left: axis(focus.x, visible.x), top: axis(focus.y, visible.y) };
};

/** 枠の中で写真を指で (dx, dy) だけ動かしたあとの、見せる中心 */
export const moveFocus = (
  photo: Size,
  start: PhotoFocus | undefined,
  delta: { dx: number; dy: number },
  frame: Size
): PhotoFocus => {
  const visible = getVisible(photo, getAspect(frame));
  const from = clampFocus(start, visible);
  if (frame.width <= 0 || frame.height <= 0) return from;
  return clampFocus(
    { x: from.x - (delta.dx * visible.x) / frame.width, y: from.y - (delta.dy * visible.y) / frame.height },
    visible
  );
};
