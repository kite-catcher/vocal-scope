import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { CaptureStatus, ScreenState } from '../audio/captureStatus';

const screenText: Record<ScreenState,string> = {
  pending:'正在申请', active:'屏幕将保持常亮', released:'系统已释放，重新打开开关可重试',
  hidden:'返回前台后重新申请', denied:'系统未允许，检查省电模式后重试', unsupported:'此环境不支持保持亮屏',
};
const flag = (value?: boolean) => value === undefined ? '未报告' : value ? '开' : '关';

export interface CaptureProps {
  input: CaptureStatus | null;
  awake: boolean;
  screen: ScreenState;
  onToggle: () => void;
}

export function ScreenSwitch({input,awake,screen,onToggle}:CaptureProps) {
  return <div className="pro-row">
      <div className="pro-label">
        <span>检测时保持亮屏</span>
        <small role="status">{!awake ? '仅在本次使用期间生效' : !input ? '开始检测后申请' : screenText[screen]}</small>
      </div>
      <button type="button" role="switch" aria-checked={awake} aria-label="检测时保持亮屏"
        onClick={onToggle} className="ios-switch">
        <span className="ios-switch-track" aria-hidden="true"><span className="ios-switch-thumb" /></span>
      </button>
    </div>;
}

export function CapturePanel({input,lowRate}:{input:CaptureStatus|null; lowRate:boolean}) {
  const [expanded,setExpanded] = useState(lowRate);
  const summary = !input ? '开始检测后显示' : [
    input.rate ? input.rate / 1000 + ' kHz' : '采样率未报告',
    input.latencyMs === undefined ? '延迟未报告' : input.latencyMs + ' ms',
  ].join(' · ');
  return <section className="capture-info" aria-label="采音诊断">
    <button type="button" aria-expanded={expanded} aria-controls="capture-details"
      className="capture-summary" onClick={()=>setExpanded(v=>!v)}>
      <span className="text-sm font-medium">采音诊断</span>
      <span className={lowRate ? 'text-[#854100]' : 'text-muted'}>{summary}</span>
      <ChevronDown size={16} aria-hidden="true" className="text-brand" />
    </button>
    <div id="capture-details" hidden={!expanded}>
      {input ? <>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-bg p-3 text-xs tabular-nums sm:grid-cols-3 lg:grid-cols-6">
          {[
            ['输入采样率',input.rate ? input.rate+' Hz' : '未报告'],
            ['处理采样率',input.contextRate+' Hz'],
            ['输入延迟',input.latencyMs === undefined ? '未报告' : input.latencyMs+' ms'],
            ['自动增益',flag(input.gain)], ['降噪',flag(input.noise)], ['回声消除',flag(input.echo)],
          ].map(([label,value])=><div key={label}>
            <dt className="text-muted">{label}</dt><dd className="font-semibold">{value}</dd>
          </div>)}
        </dl>
        <p className="text-xs leading-relaxed text-muted">输入延迟只含采音环节。系统可能另行处理声音。</p>
        {lowRate && <p role="alert" className="text-xs text-[#854100]">输入采样率较低，高频细节可能丢失。可断开蓝牙耳机，用内置麦克风复测。</p>}
      </> : <p className="text-xs text-muted">开启检测后，可查看系统报告的输入采样率、延迟和音频处理选项。</p>}
    </div>
  </section>;
}
