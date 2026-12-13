// 안드로이드 앱에 넣을 화면을 만든다: web/live.html + shared/live.js + app/native.js → dist/app/index.html
// 앱 안의 화면은 폰 속 파일이라, 도착 정보를 받아 올 창구 주소를 여기서 적어 넣는다(열쇠가 아니라 주소만).
//   KRT_API_URL=https://내주소.workers.dev npm run app:build
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

const api = (process.env.KRT_API_URL || '').trim().replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(api)) {
  console.error('KRT_API_URL 에 인터넷에 올린 주소를 넣어 주세요. 예: KRT_API_URL=https://krt-keyring.내이름.workers.dev npm run app:build');
  process.exit(1);
}
const root = new URL('../', import.meta.url);
const [html, live] = await Promise.all([readFile(new URL('web/live.html', root), 'utf8'), readFile(new URL('shared/live.js', root), 'utf8')]);
const native = await build({ entryPoints: [new URL('app/native.js', root).pathname], bundle: true, format: 'iife', minify: true, write: false, target: 'es2020' });
const script = (code) => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>';
const head = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>';
await mkdir(new URL('dist/app/', root), { recursive: true });
await writeFile(new URL('dist/app/index.html', root),
  head + script('globalThis.KRT_API=' + JSON.stringify(api + '/')) + script(native.outputFiles[0].text) + html.replace('/*__LIVE__*/', () => live) + '</body></html>');
console.log('dist/app/index.html · 창구 ' + api);
