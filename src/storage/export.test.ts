// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { exportRecordingCsv, exportRecordingWav, summarizeFrames } from './recordingStore';

const plugin = vi.hoisted(()=>({
  choose:vi.fn(async()=>({canceled:false})),append:vi.fn(),close:vi.fn(),
}));
vi.mock('@capacitor/core',()=>({
  Capacitor:{getPlatform:()=> 'android'},registerPlugin:()=>plugin,
}));

const take={id:'one',title:'A/B',createdAt:0,note:'',sampleRate:48000,frames:[],
  ...summarizeFrames([]),audioBlob:new Blob([new Uint8Array(192*1024+1)])};

afterEach(()=>vi.clearAllMocks());

it('Android CSV 使用系统文件选择器，保留 BOM 和列名',async()=>{
  await exportRecordingCsv(take);
  expect(plugin.choose).toHaveBeenCalledWith({filename:'A_B.csv',mimeType:'text/csv'});
  expect(atob(plugin.append.mock.calls[0][0].data)).toMatch(/^\xef\xbb\xbftime_sec,frequency_hz/);
  expect(plugin.close).toHaveBeenCalledOnce();
});

it('分块导出原声，写入失败也会关闭，随后可继续导出',async()=>{
  plugin.append.mockRejectedValueOnce(new Error('full'));
  await expect(exportRecordingWav(take)).rejects.toThrow('full');
  expect(plugin.close).toHaveBeenCalledOnce();
  await exportRecordingWav(take);
  expect(plugin.choose).toHaveBeenLastCalledWith({filename:'A_B.wav',mimeType:'audio/wav'});
  expect(plugin.append).toHaveBeenCalledTimes(3);
  expect(atob(plugin.append.mock.calls[2][0].data)).toHaveLength(1);
  expect(plugin.close).toHaveBeenCalledTimes(2);
});

it('取消不写文件，选择期间不允许另一个导出抢占',async()=>{
  plugin.choose.mockResolvedValueOnce({canceled:true});
  const pending=exportRecordingWav(take);
  await expect(exportRecordingCsv(take)).rejects.toThrow('请先完成当前导出');
  await pending;
  expect(plugin.choose).toHaveBeenCalledOnce();
  expect(plugin.append).not.toHaveBeenCalled();
  expect(plugin.close).not.toHaveBeenCalled();
});
