// web/live.html + shared/live.js → dist/live/index.html (Cloudflare Workers 가 내주는 화면)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const [html, live] = await Promise.all([readFile(new URL('web/live.html', root), 'utf8'), readFile(new URL('shared/live.js', root), 'utf8')]);
await mkdir(new URL('dist/live/', root), { recursive: true });
const head = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>';
await writeFile(new URL('dist/live/index.html', root), head + html.replace('/*__LIVE__*/', () => live) + '</body></html>');
console.log('dist/live/index.html');
