// web/app.html + shared/core.js → dist/demo.html (서버 없이 열리는 가상 경로 체험판)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const [html, core] = await Promise.all([readFile(new URL('web/app.html', root), 'utf8'), readFile(new URL('shared/core.js', root), 'utf8')]);
await mkdir(new URL('dist/', root), { recursive: true });
await writeFile(new URL('dist/demo.html', root), html.replace('/*__CORE__*/', () => core));
console.log('dist/demo.html');
