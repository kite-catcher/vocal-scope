import { expect, it } from 'vitest';
import { fitLiveKeyboard, followKeyboard, keyAtPosition, keyBounds, timeGridStep } from './pianoKeys';
import { isBlackKey } from '../audio/musicTheory';

it('黑键可点击，右端露出的上下白键各自试听正确音高', () => {
  expect(keyAtPosition(15, 61.35, 9)).toBe(61);
  expect(keyAtPosition(50, 61.35, 9)).toBe(62);
  expect(keyAtPosition(50, 60.85, 9)).toBe(60);
  expect(keyAtPosition(15, 60.05, 9)).toBe(60);
});

it.each([5, 8.4, 12, 30])('键高变化时黑键外形与点按区域一致，每半音 %s px', (rowHeight) => {
  for (let m = 29; m < 96; m++) {
    const { lower, upper } = keyBounds(m, rowHeight);
    expect(keyAtPosition(15, m, rowHeight)).toBe(m);
    if (isBlackKey(m)) {
      expect(keyAtPosition(15, upper - .001, rowHeight)).toBe(m);
      expect(keyAtPosition(15, lower + .001, rowHeight)).toBe(m);
      expect(keyAtPosition(15, upper + .001, rowHeight)).toBe(m + 1);
      expect(keyAtPosition(15, lower - .001, rowHeight)).toBe(m - 1);
    } else {
      const nextWhite = m + (isBlackKey(m + 1) ? 2 : 1);
      expect(upper).toBe(keyBounds(nextWhite, rowHeight).lower);
    }
  }
});

it('三分钟录音总览在小屏上也保持足够的时间标签间距', () => {
  for (const span of [2.5, 10, 60, 180, 1200]) {
    for (const width of [215, 1080]) {
      expect(timeGridStep(span, width) / span * width).toBeGreaterThanOrEqual(42);
    }
  }
});

it('手机上一次至少显示两个完整八度且琴键可读，桌面保留档案跨度', () => {
  const compact = fitLiveKeyboard(43, 76, 280);
  const mobile = fitLiveKeyboard(43, 76, 360);
  const desktop = fitLiveKeyboard(43, 76, 522);
  expect(compact.max - compact.min).toBeGreaterThanOrEqual(24);
  expect(280 / (compact.max - compact.min)).toBeGreaterThanOrEqual(10);
  expect(mobile.max - mobile.min).toBeGreaterThanOrEqual(30);
  expect(360 / (mobile.max - mobile.min)).toBeGreaterThanOrEqual(10);
  expect(desktop.min).toBeLessThanOrEqual(40);
  expect(desktop.max).toBeGreaterThanOrEqual(79);
});

it('跟随超出边界的演唱音高只平移，不改变用户的缩放跨度', () => {
  expect(followKeyboard(48, 60, 55)).toBe(48);
  expect(followKeyboard(48, 60, 66)).toBeGreaterThan(54);
  expect(followKeyboard(48, 60, 47)).toBeLessThan(47);
  expect(followKeyboard(48, 60, 20)).toBe(28);
  expect(followKeyboard(48, 60, 105)).toBe(84);
});
