import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// Standalone Vite app for eyeballing components in a real browser. It imports
// the console's own CSS and components, so what renders here is the same markup
// and the same tokens as the app — without touching resources/js or deploying.
export default defineConfig({
    root: import.meta.dirname,
    base: './',
    plugins: [react(), tailwindcss()],
    resolve: {
        // `@/lib/utils` no longer exists in HEAD (removed with e3ed0fe), so the
        // vendored copy of `deployment-process` resolves it to a one-line shim
        // instead. This must come before the generic `@` alias.
        alias: [
            { find: '@/lib/utils', replacement: import.meta.dirname + '/vendor/lib-utils.ts' },
            { find: '@', replacement: import.meta.dirname + '/../../resources/js' },
        ],
    },
    build: {
        outDir: import.meta.dirname + '/dist',
        emptyOutDir: true,
    },
});
