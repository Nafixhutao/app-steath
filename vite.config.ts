import inertia from '@inertiajs/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import laravel from 'laravel-vite-plugin';
import { defineConfig, lazyPlugins } from 'vite-plus';

export default defineConfig({
    // The repo root is the app, so `vp check` would otherwise lint and format the
    // platform side too: docs, Compose, CI, vendored skills, and the other crates.
    lint: {
        ignorePatterns: [
            'public/**',
            'bootstrap/ssr/**',
            'storage/**',
            'target/**',
            '.agents/**',
            '.claude/**',
            '.cursor/**',
            '.github/**',
            '.scratch/**',
            'agent-rs/**',
            'agent-runtime/**',
            'contracts/**',
            'docs/**',
            'infra/**',
            'docker-compose*.yml',
        ],
        options: { denyWarnings: true, typeAware: true, typeCheck: true },
    },
    fmt: {
        printWidth: 120,
        tabWidth: 4,
        singleQuote: true,
        ignorePatterns: [
            '**/*.md',
            'resources/views/**',
            '.agents/**',
            '.claude/**',
            '.cursor/**',
            '.github/**',
            '.scratch/**',
            'agent-rs/**',
            'agent-runtime/**',
            'contracts/**',
            'docs/**',
            'infra/**',
            'docker-compose*.yml',
        ],
    },
    plugins: lazyPlugins(() => [
        laravel({
            input: 'resources/js/app.tsx',
            refresh: ['resources/views/**'],
            // The Rust server uses HTTP by default.
            detectTls: false,
        }),
        inertia(),
        react(),
        tailwindcss(),
    ]),
    build: {
        rollupOptions: {
            output: {
                // One stable framework chunk: React, ReactDOM and Inertia change
                // only when dependencies are upgraded, so deploys that touch
                // application code keep this file's hash (and the browser cache).
                manualChunks: (id) => {
                    if (!id.includes('/node_modules/')) {
                        return;
                    }

                    if (/\/node_modules\/(react|react-dom|scheduler|@inertiajs)\//.test(id)) {
                        return 'vendor';
                    }
                },
            },
        },
    },
    server: {
        host: 'localhost',
        // The app writes to storage/ and Cargo to target/: neither is a change to the frontend.
        watch: { ignored: ['**/storage/**', '**/target/**'] },
    },
});
