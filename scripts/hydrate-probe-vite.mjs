import {createServer} from 'vite';
import * as sveltePkg from '@sveltejs/vite-plugin-svelte';
const svelte = sveltePkg.default || sveltePkg.svelte;
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const server = await createServer({
 configFile: false, root, logLevel: 'error',
 plugins: [svelte({compilerOptions: {dev: false}})],
 resolve: {alias: {$lib: root + 'src/lib'}, conditions: ['browser']},
 server: {hmr: false, watch: {ignored: ['**/release/**', '**/build/**', '**/node_modules/**']}}
});
const mod = await server.ssrLoadModule('/scripts/hydrate-probe-body.mjs');
await mod.run();
await server.close();
