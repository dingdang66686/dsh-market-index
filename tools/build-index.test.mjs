import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const build = fileURLToPath(new URL('./build-index.mjs', import.meta.url));
const url = 'https://github.com/example/widget';

async function buildPlugin(t, fields) {
  const dir = await mkdtemp(path.join(tmpdir(), 'dsh-market-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = { npm: '@example/widget', version: '1.0.0', url, owner: 'example', capabilities: ['network'] };
  const manifest = { name: entry.npm, dsh: {}, repository: { url: 'git+' + url + '.git' }, ...fields };
  const doc = {
    versions: {
      '1.0.0': { ...manifest, homepage: 'https://old.example.org/' },
      '1.1.0': manifest,
      '1.2.0': { ...manifest, deprecated: 'obsolete', homepage: 'https://other.example.org/' },
    },
    time: { '1.0.0': '2026-01-01', '1.1.0': '2026-02-01', '1.2.0': '2026-03-01' },
  };
  await writeFile(path.join(dir, '@example__widget.json.gz'), gzipSync(JSON.stringify(doc)));
  await writeFile(path.join(dir, 'catalog.json'), JSON.stringify({ plugins: [entry] }));
  execFileSync(process.execPath, [build, '--out-dir=.', '--cache-dir=.', '--catalog-file=catalog.json'], { cwd: dir });
  const { plugins } = JSON.parse(await readFile(path.join(dir, 'index.json'), 'utf8'));
  assert.equal(plugins.length, 1);
  assert.equal(plugins[0].repository.url, url);
  assert.deepEqual(plugins[0].versions.map(v => v.version), ['1.1.0', '1.0.0']);
  assert.deepEqual(plugins[0].metadata.labels, ['network']);
  return plugins[0];
}

test('use the newest included manifest for project links and search terms', async t => {
  const plugin = await buildPlugin(t, {
    homepage: 'https://example.org/demo',
    keywords: ['network', ' chart ', 'chart', '可视化', false, '', 'x'.repeat(100)],
  });
  assert.equal(plugin.homepage, 'https://example.org/demo');
  assert.deepEqual(plugin.metadata.keywords, ['network', 'chart', '可视化']);
});

test('keep the catalog link and capabilities when package identity disagrees', async t => {
  for (const mismatch of [{ name: 'other' }, { repository: url + '-other' }, { repository: null }]) {
    const plugin = await buildPlugin(t, { ...mismatch, homepage: 'https://example.org/', keywords: ['chart'] });
    assert.equal(plugin.homepage, url);
    assert.deepEqual(plugin.metadata.keywords, ['network']);
  }
});

test('ignore malformed metadata without dropping the plugin', async t => {
  for (const homepage of [null, 'not a URL', 'javascript:alert(1)', 'https://someone@example.org', 'https://localhost',
    'https://127.0.0.1', 'https://example.org/?key=test', 'https://example.org/#readme']) {
    const plugin = await buildPlugin(t, { homepage, keywords: {} });
    assert.equal(plugin.homepage, url);
    assert.deepEqual(plugin.metadata.keywords, ['network']);
  }
});

test('bound optional terms and preserve the capability prefix', async t => {
  const keywords = Array.from({ length: 32 }, (_, i) => 'term' + i);
  const plugin = await buildPlugin(t, { repository: url, keywords });
  assert.deepEqual(plugin.metadata.keywords, ['network', ...keywords.slice(0, 24)]);
  assert.equal(plugin.homepage, url);
});
