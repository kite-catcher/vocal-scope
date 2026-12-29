// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { exportRecordingCsv, exportRecordingWav, summarizeFrames } from './recordingStore';

const state = vi.hoisted(() => ({ platform: 'android' }));
const plugin = vi.hoisted(()=>({
  choose:vi.fn(async()=>({canceled:false})),append:vi.fn(),close:vi.fn(),
}));
vi.mock('@capacitor/core',()=>({
  Capacitor:{getPlatform:()=> state.platform},registerPlugin:()=>plugin,
}));

const take={id:'one',title:'A/B',createdAt:0,note:'',sampleRate:48000,frames:[],
  ...summarizeFrames([]),audioBlob:new Blob([new Uint8Array(192*1024+1)])};

afterEach(()=>{ state.platform = 'android'; vi.clearAllMocks(); vi.restoreAllMocks(); });

it('Android CSV 使用系统文件选择器，保留 BOM 和列名，并返回已保存',async()=>{
  expect(await exportRecordingCsv(take)).toBe('saved');
  expect(plugin.choose).toHaveBeenCalledWith({filename:'A_B.csv',mimeType:'text/csv'});
  expect(atob(plugin.append.mock.calls[0][0].data)).toMatch(/^\xef\xbb\xbftime_sec,frequency_hz/);
  expect(plugin.close).toHaveBeenCalledOnce();
});

it('分块导出原声，写入失败也会关闭，随后可继续导出',async()=>{
  plugin.append.mockRejectedValueOnce(new Error('full'));
  await expect(exportRecordingWav(take)).rejects.toThrow('full');
  expect(plugin.close).toHaveBeenCalledOnce();
  expect(await exportRecordingWav(take)).toBe('saved');
  expect(plugin.choose).toHaveBeenLastCalledWith({filename:'A_B.wav',mimeType:'audio/wav'});
  expect(plugin.append).toHaveBeenCalledTimes(3);
  expect(atob(plugin.append.mock.calls[2][0].data)).toHaveLength(1);
  expect(plugin.close).toHaveBeenCalledTimes(2);
});

it('取消不写文件并返回 canceled，选择期间不允许另一个导出抢占',async()=>{
  plugin.choose.mockResolvedValueOnce({canceled:true});
  const pending=exportRecordingWav(take);
  await expect(exportRecordingCsv(take)).rejects.toThrow('请先完成当前导出');
  expect(await pending).toBe('canceled');
  expect(plugin.choose).toHaveBeenCalledOnce();
  expect(plugin.append).not.toHaveBeenCalled();
  expect(plugin.close).not.toHaveBeenCalled();
});

it('Web 浏览器触发下载只返回 requested，不伪造已落盘，失败后可重试',async()=>{
  state.platform = 'web';
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const createUrl = vi.fn(() => 'blob:mock');
  const revokeUrl = vi.fn();
  URL.createObjectURL = createUrl;
  URL.revokeObjectURL = revokeUrl;
  const downloads: string[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
  try {
    expect(await exportRecordingWav(take)).toBe('requested');
    expect(await exportRecordingCsv(take)).toBe('requested');
    expect(downloads).toEqual(['A_B.wav', 'A_B.csv']);
    expect(createUrl).toHaveBeenCalledTimes(2);
    expect(plugin.choose).not.toHaveBeenCalled();

    click.mockImplementationOnce(() => { throw new Error('blocked'); });
    await expect(exportRecordingWav(take)).rejects.toThrow('blocked');
    expect(document.querySelectorAll('a')).toHaveLength(0);
    expect(await exportRecordingWav(take)).toBe('requested');
    expect(downloads).toEqual(['A_B.wav', 'A_B.csv', 'A_B.wav']);
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  }
});
