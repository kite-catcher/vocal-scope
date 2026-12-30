import {expect, it} from 'vitest';
import {androidCode} from './android-version.mjs';

it('已发布版本号保持原值，alpha 可连续覆盖安装并升级到正式版',()=>{
  const versions=['1.5.3','1.6.0-alpha.1','1.6.0-alpha.2','1.6.0-alpha.6','1.6.0-alpha.7','1.6.0-alpha.8','1.6.0-alpha.9','1.6.0','1.6.1-alpha.1','1.6.1'];
  const codes = versions.map(androidCode);
  expect(androidCode('1.6.0-alpha.6')).toBe(1060006);
  expect(androidCode('1.6.0-alpha.7')).toBe(1060007);
  expect(androidCode('1.6.0-alpha.8')).toBe(1060008);
  expect(androidCode('1.6.0-alpha.9')).toBe(1060009);
  expect(codes[0]).toBe(10503);
  expect(codes.every((code,i)=>i===0 || code>codes[i-1])).toBe(true);
});
it.each(['1.6.0-alpha','1.6.0-alpha.99','1.6.0-alpha.0','1.6.0-a1','1.6.100'])('拒绝不能唯一映射的版本号 %s',version=>{
  expect(()=>androidCode(version)).toThrow();
});
