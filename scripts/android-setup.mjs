// `npx cap add android` 로 만든 android/ 폴더에 이 앱에 필요한 설정을 넣는다. 여러 번 돌려도 한 번만 들어간다.
//  - 화면이 꺼져도 살아 있게 하는 알림 작업(종류: 연결된 기기)과 그 권한
//  - 알림에 쓰는 작은 그림
import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const file = new URL('android/app/src/main/AndroidManifest.xml', root);
let xml;
try { xml = await readFile(file, 'utf8'); }
catch { console.error('android/ 폴더가 없습니다. 먼저 npx cap add android 를 실행해 주세요.'); process.exit(1); }

const PKG = 'io.capawesome.capacitorjs.plugins.foregroundservice';
const permissions = ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_CONNECTED_DEVICE', 'WAKE_LOCK']
  .filter((p) => !xml.includes(`android.permission.${p}"`))
  .map((p) => `    <uses-permission android:name="android.permission.${p}" />`);
const parts = [
  !xml.includes(`${PKG}.NotificationActionBroadcastReceiver`) && `        <receiver android:name="${PKG}.NotificationActionBroadcastReceiver" />`,
  !xml.includes(`${PKG}.AndroidForegroundService`) && `        <service android:name="${PKG}.AndroidForegroundService" android:foregroundServiceType="connectedDevice" />`,
].filter(Boolean);
if (parts.length) xml = xml.replace('</application>', parts.join('\n') + '\n    </application>');
if (permissions.length) xml = xml.replace('</manifest>', permissions.join('\n') + '\n</manifest>');
await writeFile(file, xml);
await mkdir(new URL('android/app/src/main/res/drawable/', root), { recursive: true });
await copyFile(new URL('app/res/ic_stat_keyring.xml', root), new URL('android/app/src/main/res/drawable/ic_stat_keyring.xml', root));
console.log(`android 설정 완료 · 권한 ${permissions.length}개, 부품 ${parts.length}개 추가`);
