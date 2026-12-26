import {it,expect} from 'vitest';
import {reviewWindows} from './review';
it('核听窗口按音高补偿因子选帧，严格排除两端及非连续间隙',()=>{
  const frames=[2200/8.5,270,280,2200/7,300,0].map((frequencyHz,i)=>({
    frequencyHz,midiFloat:frequencyHz ? 69+12*Math.log2(frequencyHz/440):0,timeSec:i*.016,voiced:!!frequencyHz
  }));
  expect(reviewWindows(frames)).toEqual({eligible:5,full:1,selected:3,excluded:1,windows:[
    {start:.016,end:.048,frames:2},{start:.064,end:.08,frames:1},
  ]});
});
