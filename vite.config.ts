import {sveltekit} from '@sveltejs/kit/vite';
import {defineConfig} from 'vite';
export default defineConfig(({mode})=>({define:{'import.meta.env.VITE_CONSOLE_MODE':JSON.stringify(mode==='server'?'server':'demo')},plugins:[sveltekit()],server:{host:'0.0.0.0'},build:{chunkSizeWarningLimit:1800}}));
