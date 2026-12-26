import {expect,it} from 'vitest';
import {resolveSeal, verifySeal} from './audit';

it('留出集只有在开发者与盲测歌手都可确认时才能锁定，标注或音频变化使旧锁失效', () => {
  const list = [
    {split:'dev', singer:'p1',source:'personal',digest:'a', f0Digest:'x'},
    {split:'holdout',singer:'p2',source:'personal',digest:'b',f0Digest:'y'},
  ];
  const seal = resolveSeal(list);
  expect(() => verifySeal(list, seal)).not.toThrow();
  expect(()=>resolveSeal([list[0], {...list[1],singer:'Ｐ１'}])).toThrow(/歌手/);
  expect(resolveSeal([...list, {...list[0],singer:'Ｐ１'}]).devSingers).toBe(1);
  expect(() => verifySeal([list[0],{...list[1],f0Digest:'z'}],seal)).toThrow();
  expect(() => verifySeal([list[0],{...list[1],digest:'c'}],seal)).toThrow();
  expect(() => resolveSeal([list[1]])).toThrow();
  expect(() => resolveSeal([{...list[0],source:'synthetic'},list[1]])).toThrow();
});
