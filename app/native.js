// 안드로이드 앱(Capacitor) 안에서만 쓰는 부분. 크롬에서는 이 파일이 실리지 않는다.
// 폰 화면(web/live.html)이 window.KeyringNative 가 있으면 크롬 블루투스 대신 이것을 쓴다.
import { Capacitor } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';
import { ForegroundService } from '@capawesome-team/capacitor-android-foreground-service';

const CONNECTED_DEVICE = 16;   // 안드로이드의 「연결된 기기」 작업 종류 번호(FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)

if (Capacitor.isNativePlatform()) {
  let deviceId = null, onDrop = () => {};
  const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const attach = () => BleClient.connect(deviceId, () => onDrop());

  // 화면이 꺼져도 앱이 살아 있도록 위쪽 알림을 띄운다. 알림을 거절해도 연결은 된다.
  async function keepAlive() {
    try {
      await ForegroundService.requestPermissions();
      await ForegroundService.startForegroundService({ id: 1, title: '도착 키링', body: '키링에 도착 정보를 보내는 중', smallIcon: 'ic_stat_keyring', serviceType: CONNECTED_DEVICE, silent: true });
    } catch {}
  }

  globalThis.KeyringNative = {
    // 주변 기기 창을 띄워 키링을 고르고 붙는다.
    async connect(service, dropped) {
      onDrop = dropped;
      await BleClient.initialize();
      const device = await BleClient.requestDevice({ namePrefix: 'KRT', optionalServices: [service] });
      deviceId = device.deviceId;
      await attach();
      await keepAlive();
    },
    reconnect: () => attach(),
    write: (service, characteristic, bytes) => BleClient.write(deviceId, service, characteristic, view(bytes)),
    async disconnect() {
      const id = deviceId; deviceId = null;
      try { await ForegroundService.stopForegroundService(); } catch {}
      if (id) await BleClient.disconnect(id);
    },
  };
}
