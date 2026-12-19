// Run with the frontend's locked dependencies. No Amplify entry point or .env.
import { build } from '../frontend/node_modules/vite/dist/node/index.js';
import { fileURLToPath } from 'node:url';
const path = name => fileURLToPath(new URL(name, import.meta.url));
await build({
  configFile: false,
  envDir: false,
  publicDir: path('../frontend/public'),
  root: path('./ui'),
  resolve: {alias: [
    {find: /^\.\/api$/, replacement: path('./ui/api.js')},
    {find: /^react(-dom)?(\/.*)?$/, replacement: path('../frontend/node_modules/')+'react$1$2'},
  ]},
  build: {outDir: path('./dist'),emptyOutDir:true},
});
