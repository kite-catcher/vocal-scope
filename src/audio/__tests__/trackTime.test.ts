import { expect, it } from 'vitest';
import { backingAt, takeAt, audiblePosition } from '../trackTime';
const a={takeSec:.2,backingSec:12,rate:1};
it('counts lead-in and manual correction exactly once',()=>{
  expect(backingAt(2.2,a)).toBe(14);
  expect(audiblePosition(2.2,a,20,.125)).toBe(13.875);
  for(const rate of [1,.75,1.05]) for(const sec of [0,2.2,90,180]){
    const anchor={...a,rate};
    expect(Math.abs(takeAt(backingAt(sec,anchor),anchor)-sec)).toBeLessThan(.000001);
  }
});
it('does not stretch the beginning or end into silence',()=>{
  expect(audiblePosition(.1,{...a,backingSec:0},10)).toBeNull();
  expect(audiblePosition(2.2,a,14)).toBeNull();
  expect(audiblePosition(.2,a,14)).toBe(12);
  for(const rate of [0,-1,NaN,Infinity]) expect(()=>takeAt(1,{...a,rate})).toThrow();
});
