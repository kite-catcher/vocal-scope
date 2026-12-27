# 真机配合指南

这次要回答两个问题。手机是否保留了弱音的周期信息，房间或麦距改变后男声假声是否更容易显示为胸声。只用自己的练声和环境声即可，不需要唱完整歌曲。

## 先录最有价值的四条

用安静房间、内置麦、固定音量和朝向。关闭伴奏和蓝牙。先用系统录音机的无增强 PCM16 WAV 模式，能选时用 44.1 或 48 kHz。也可用已安装的 VocalScope alpha.1，选择原始人声模式，停止保存后从存档导出原声 WAV。**实验算法在电脑上离线运行**，手机只负责采音，旧版界面不会显示本轮补检。

| 建议文件名 | 怎么录 | 要观察什么 |
| --- | --- | --- |
| `01-room.wav` | 保持安静 10 秒，再开风扇或空调 10 秒，不说话 | 是否把环境声补成有声 |
| `02-soft.wav` | 距离约 30 cm，先安静 2 秒。选轻松的音高，用“呜”轻唱 3 秒、停 2 秒，重复 3 次 | 轻声能否检出，停顿是否误触发 |
| `03-change.wav` | 同距离、同音高。正常音量 3 秒，逐渐减弱 3 秒，轻声保持 3 秒，最后恢复正常 3 秒 | 文件里有强音时能否补回弱音 |
| `04-register.wav` | 在自己能舒适切换的同一音高上，以同一元音交替唱胸声、假声各 3 秒，中间停 2 秒，重复两轮 | 重点看假声是否误判为胸声，同时检查胸声是否变差 |

不确定声区时标“未知”，可跳过。有把握再尝试第二个音高和“啊”“衣”两个元音。不要为了测试硬挤高音或压低声音。

## 如果方便，再补两组对照

- 同一房间把距离改为约 1 米，重录第 2、3、4 条。再去另一间混响不同的房间，恢复 30 cm 重录。每次只改一个条件。文件名加 `far-` 或 `room2-`。
- 用系统录音机和 App 分别重复，文件名加 `system-` 或 `app-`。在 App 专业模式的采音诊断里记下系统报告的采样率、增益、降噪、回声消除和麦克风路由。未知项留空。两次演唱只比较现象和整段频谱。需要逐帧对照时，让电脑麦或另一台设备同时录同一次发声，开头拍手一次用于后续对齐，不要把两次不同演唱直接相减。

记录机型、Android 版本、录音方式、房间、距离、是否蓝牙、预设和实际发声的大致时间。例如“04-register 第 2 至 5 秒胸声，7 至 10 秒假声，第二轮不确定”。尽量避免把姓名、旁人对话和定位信息录进去。保留原始电平，不降噪、不归一化，不经聊天软件压缩。若系统只支持有损格式，请保留原文件并说明，优先使用 App 导出的 WAV。

## 把文件交给本机复核

将原始文件放到仓库外数据目录的 `phone-inbox` 子目录。记录采集条件和实际发声时间段。录音、报告和标注仅在本机保存。USB 拷贝文件即可，无需开启 USB 调试。

不必为了本轮覆盖安装。确需升级时，先在应用外保存 `.vsbackup` 和重要原声。当前调试包与稳定版共用包名，不能直接降级覆盖。禁止为试验卸载旧应用或清空存储。需要在实体手机上代为安装时须先单独确认设备和范围。

## 开发者复核命令

先在项目根目录设置 `VOCALSCOPE_DATA`，指向上文的外部数据根目录。

PowerShell 7，假设一个目录放同一位男声歌手的 PCM16 WAV。女声改 `female`，多人分目录。拒绝覆盖已有报告。这里使用正式文件门限和两个独立的离线复核流程。

```powershell
$data = $env:VOCALSCOPE_DATA
$inbox = Join-Path $data 'phone-inbox'
$batch = Join-Path $data ('alpha2\handset-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff'))
$files = @(Get-ChildItem -LiteralPath $inbox -Filter '*.wav' -File)
if (!$files.Count) { throw '没有待复核的 WAV' }
New-Item -ItemType Directory -Path $batch | Out-Null
foreach ($f in $files) {
    $report = Join-Path $batch ($f.BaseName + '.json')
    node.exe node_modules/vite-node/vite-node.mjs scripts/evaluation/review-phone.ts "$data" ("phone-inbox/" + $f.Name) male "$report"
    if ($LASTEXITCODE) { throw "复核失败 $($f.Name)" }
}
```

`base` 是正式离线基线，`whole` 是 R1 整段补检，`segment` 是新增局部补检。`originalRoomRule`、`maleRule` 和 `conservative` 分别是 R1、直接男声复核和保守复核。`changes` 按秒标出保守声区改票或新增音高。`source` 为 `whole`、`local` 或 `register`。补帧结果不会自动送入声区复核。单条文件的多数票不能评价交替发声，需对照实际区间逐段检查。

先核听安静段新增触发，再逐个核对弱音起止和八度错误，最后在人工确认的声区段上记录两个方向的误判。另有双录文件时可用 `npm.cmd run evaluate -- pair "$inbox\system-02-soft.wav" "$inbox\app-02-soft.wav" "$batch\pair.json"` 比较信号。该命令不负责时间对齐。

### 按人工标记复核半秒单音

先在原声中听准起止，记录每段实际声区，再看分析。挑选稳定段内部的半秒，避开起音、换声和尾音。以下秒数只演示格式，运行时换成实测值。沿用上面的目录变量，输出文件必须不存在。

```powershell
node.exe node_modules/vite-node/vite-node.mjs scripts/evaluation/review-phone.ts "$data" "phone-inbox/04-register.wav" male "$batch/notes.json" --note-starts 0.8 5.8
if ($LASTEXITCODE) { throw '单音复核失败' }
```

起点以秒为单位，递增且不重叠，每段至少剩余半秒。支持 16、22.05、44.1 和 48 kHz。额外的 `notes` 采用固定 −60 dB 门限，每段独立分析。`base.pred` 是原判，`pred` 是复核票，`features=null` 表示不满足复核条件。未传参数时沿用旧报告。若误选过渡或静音，请记录为无效，不要为得到期待结论移动窗口。见[实验边界](register-review.md)。
