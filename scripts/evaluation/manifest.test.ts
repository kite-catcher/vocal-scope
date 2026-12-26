import { expect, it } from 'vitest';
import { validate, checkIsolation } from './manifest';
const sample = {id:'partA', source:'personal', permission:'local-evaluation', split:'dev', singer:'Singer01',
  device:'usb', audio:'sample.wav', preset:'female', segments:[{start:0,end:.1,register:'chest'}]};
const other = {...sample, id:'partB', singer:'Singer02', split:'holdout', audio:'b.wav'};
it('未见说话人必须有独立标识，歌手编号在所有来源间统一', () => {
  expect(() => validate([sample,other])).not.toThrow();
  expect(() => validate([sample,{...other, singer:'singer01'}])).toThrow(/跨/);
  expect(() => validate([{...other, singer:'unknown'}])).toThrow(/歌手/);
  expect(() => validate([sample, {...other, singer:'Singer01',source:'vocadito',segments:undefined,f0:'b.csv'}])).toThrow(/跨/);
  expect(() => checkIsolation([{id:'a',digest:'x'},{id:'b',digest:'x'}])).toThrow(/重复/);
});
it('历史对照保留跨原始 test 和 validation 的重复条目，严禁流入其他分组', () => {
  const old = {id:'a',digest:'x',split:'history'};
  expect(checkIsolation([old,{...old,id:'b'}])).toBe(1);
  expect(()=>checkIsolation([old,{...old,id:'b',split:'dev'}])).toThrow(/重复/);
});
it.each([
  {permission:''},{audio:'../out.wav'},{audio:'C:\\a.wav'},{split:'train'},{segments:[{start:0,end:-1}]},
  {source:'ccmusic'},{source:'synthetic'},{source:'vocalset'},{source:'vocadito'},
  {segments:[{start:0,end:1,breathy:'false'}]}, {segments:[{start:0,end:1,register:'head'}]},
  {segments:[{start:0,end:1,register:'chest'},{start:.9,end:2,breathy:true}]},
])('清单不接受越界输入、历史或合成音冒充盲测、错误声区标签 %j', change => {
  expect(() => validate([{...other,...change}])).toThrow();
});
