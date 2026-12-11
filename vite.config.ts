import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies client/public/* (such as logo.png, logo@2x.png, favicon.png) into public/ and dist/,
      // and preserves src/assets copying into dist/.
      {
        name: 'sync-client-public-assets',
        buildStart(): void {
          const clientPublic = path.resolve(__dirname, 'client/public');
          const rootPublic = path.resolve(__dirname, 'public');
          if (fs.existsSync(clientPublic)) {
            fs.cpSync(clientPublic, rootPublic, { recursive: true, force: true });
          }
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const clientPublic = path.resolve(__dirname, 'client/public');
          if (fs.existsSync(distDir) && fs.existsSync(clientPublic)) {
            fs.cpSync(clientPublic, distDir, { recursive: true, force: true });
          }
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/pdfjs-dist')) {
              return 'lazy-pdfjs';
            }
            if (id.includes('node_modules/mermaid')) {
              return 'lazy-mermaid';
            }
            if (id.includes('node_modules/chart.js')) {
              return 'lazy-chartjs';
            }
            if (id.includes('node_modules/katex')) {
              return 'lazy-katex';
            }
            if (id.includes('node_modules/xlsx')) {
              return 'lazy-xlsx';
            }
            if (id.includes('node_modules/docx') || id.includes('node_modules/pptxgenjs') || id.includes('node_modules/mammoth')) {
              return 'lazy-office';
            }
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
