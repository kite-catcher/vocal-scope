import fs from 'node:fs';
import { androidCode } from './android-version.mjs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const manifestPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  console.error('[patch-android] 未找到 AndroidManifest.xml，请先运行 npx cap add android');
  process.exit(1);
}

// 仅改显示名。保留包名、URI 和本地自定义资源。
const stringsPath = path.join(path.dirname(manifestPath), 'res/values/strings.xml');
const strings = fs.readFileSync(stringsPath, 'utf8');
let labels = strings;
for (const key of ['app_name', 'title_activity_main']) {
  const entry = new RegExp(`(<string\\s+name=["']${key}["']\\s*>)([^<]*)(</string>)`, 'g');
  const matches = [...strings.matchAll(entry)];
  if (matches.length !== 1 || !['声域视界 VocalScope', '声鸢 VocalKite'].includes(matches[0][2].trim())) {
    throw Error(`请核对 Android 自定义名称 ${key}，未覆盖 strings.xml。`);
  }
  labels = labels.replace(entry, '$1声鸢 VocalKite$3');
}
if (labels !== strings) fs.writeFileSync(stringsPath, labels);

let manifest = fs.readFileSync(manifestPath, 'utf8');
const perms = [
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
];

for (const perm of perms) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '<application',
      `<uses-permission android:name="${perm}" />\n\n    <application`
    );
    console.log(`[patch-android] 已注入权限: ${perm}`);
  }
}
fs.writeFileSync(manifestPath, manifest, 'utf8');

// 只更新 Capacitor 生成的默认版本或本项目之前写入的版本，保留更高的本地版本号。
const gradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
const { version } = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const code = androidCode(version);
const gradle = fs.readFileSync(gradlePath, 'utf8');
const existing = gradle.match(/versionCode\s+(\d+)/);
const versionLine = /versionName\s+"[\d.]+(?:-alpha\.\d+)?"/;
if (!existing || Number(existing[1]) > code || !versionLine.test(gradle)) {
  throw Error('本机 Gradle 版本较高或格式未知，已保留原文件，请先核对包版本。');
}
if (Number(existing[1]) < code || !gradle.includes('versionName "' + version + '"')) {
  fs.writeFileSync(gradlePath, gradle.replace(existing[0], 'versionCode ' + code)
    .replace(versionLine, 'versionName "' + version + '"'), 'utf8');
}

// Android 15 的系统栏透明，使用与 WebView 一致的浅色底和深色图标。
const stylesPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'res', 'values', 'styles.xml');
const styles = fs.readFileSync(stylesPath, 'utf8');
const marker = '<item name="android:background">@null</item>';
if (styles.includes(marker)) {
  const theme = [
    ['windowBackground', '#F5F5F7'],
    ['windowLightStatusBar', 'true'],
    ['windowLightNavigationBar', 'true'],
  ];
  let next = styles;
  for (const [key, value] of theme) {
    const pattern = new RegExp('<item name="android:' + key + '">[^<]*</item>');
    const xml = '<item name="android:' + key + '">' + value + '</item>';
    next = pattern.test(next) ? next.replace(pattern, xml) : next.replace(marker, marker + '\n        ' + xml);
  }
  if (next !== styles) fs.writeFileSync(stylesPath, next, 'utf8');
}

execFileSync(process.execPath, [path.join(__dirname, 'generate-icons.mjs'), '--android']);

// 保留 Capacitor 的 BridgeWebChromeClient，由它处理录音权限和音频文件选择。

// 新建 Android 平台和本地增量构建使用同一份原生 WAV 导出插件。
const javaDir = path.join(rootDir, 'android/app/src/main/java/com/vocalscope/app');
const activityPath = path.join(javaDir, 'MainActivity.java');
const activity = fs.readFileSync(activityPath, 'utf8');
if (!activity.includes('registerPlugin(WavWriterPlugin.class)')) {
  const updated = activity.replace(/extends BridgeActivity\s*\{\s*\}/, `extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle state) {
        registerPlugin(WavWriterPlugin.class);
        super.onCreate(state);
    }
}`);
  if (updated === activity) throw new Error('请在自定义 MainActivity 中注册 WavWriterPlugin');
  fs.writeFileSync(activityPath, updated);
}
fs.copyFileSync(path.join(__dirname, 'WavWriterPlugin.java'), path.join(javaDir, 'WavWriterPlugin.java'));
