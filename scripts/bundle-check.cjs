const { execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const cliRoot = path.resolve(fs.realpathSync(execSync('which forge').toString().trim()), '../../..');
const bundlerRoot = path.join(cliRoot, 'node_modules/@forge/bundler');
const { getCommonWebpackConfig } = require(path.join(bundlerRoot, 'out/config/common.js'));
const webpack = require(require.resolve('webpack', { paths: [bundlerRoot] }));

const appDirectory = path.resolve(__dirname, '..');
const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-bundle-'));
const config = getCommonWebpackConfig({ appDirectory, entryPoints: [{ name: 'index', path: path.join(appDirectory, 'src/index') }] });
config.target = 'node18';
config.output.filename = '[name].cjs';
config.output.path = outputDir;
config.module.rules.push({ test: /\.m?js$/, resolve: { fullySpecified: false } });

webpack(config, (error, stats) => {
  if (error) throw error;
  const info = stats.toJson({ all: false, errors: true, warnings: true });
  for (const w of info.warnings) console.warn(`WARNING: ${w.message}`);
  for (const e of info.errors) console.error(`ERROR: ${e.message}`);
  if (stats.hasErrors()) process.exit(1);
  // @forge/llm reads global.__forge_runtime__ when it is imported; the Forge runtime sets it, plain node does not.
  global.__forge_runtime__ = { tracing: {} };
  const exported = Object.keys(require(path.join(outputDir, 'index.cjs'))).sort();
  console.log(`bundle ok: ${path.join(outputDir, 'index.cjs')}`);
  console.log(`exports: ${exported.join(', ')}`);
  const expected = process.argv.slice(2);
  const missing = expected.filter((name) => !exported.includes(name));
  if (missing.length > 0) {
    console.error(`missing handler exports: ${missing.join(', ')}`);
    process.exit(1);
  }
});
