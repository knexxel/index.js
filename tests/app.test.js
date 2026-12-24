const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const app = require('../app');

const startServer = () => new Promise((resolve) => {
  const server = app.listen(0, () => {
    const { port } = server.address();
    resolve({ server, port });
  });
});

test('home page renders successfully', async () => {
  const { server, port } = await startServer();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Blog/i);
    assert.match(html, /Hi there/i);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});

test('blog index renders posts', async () => {
  const { server, port } = await startServer();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/blog`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /hello world/i);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});

test('markdown post route renders formatted content', async () => {
  const { server, port } = await startServer();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/blog/hello-world`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<h1[^>]*>Hello World/i);
    assert.match(html, /This is my first post/i);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});

test('sample markdown file renders all supported elements', async () => {
  const { server, port } = await startServer();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/blog/rendering-showcase`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<h1[^>]*>Rendering Showcase/i);
    assert.match(html, /<blockquote/i);
    assert.match(html, /<table/i);
    assert.match(html, /<code/i);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});

test('blog post route rejects traversal attempts', async () => {
  const { server, port } = await startServer();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/blog/%2E%2E%2Freadme`);
    assert.equal(response.status, 404);
    const html = await response.text();
    assert.match(html, /404 - Not Found/i);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});

test('api entry starts a local server', async () => {
  const child = spawn(process.execPath, ['api/index.js'], {
    cwd: __dirname + '/..',
    env: { ...process.env, PORT: '34567' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let output = '';
  const timeout = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('Timed out waiting for local server to start')), 5000);
  });

  await Promise.race([
    new Promise((resolve, reject) => {
      child.stdout.on('data', (chunk) => {
        output += chunk.toString();
        if (output.includes('Server running at http://localhost:34567')) {
          child.kill('SIGINT');
          resolve();
        }
      });
      child.stderr.on('data', (chunk) => {
        output += chunk.toString();
      });
      child.on('exit', (code) => {
        if (code !== 0 && !output.includes('Server running at http://localhost:34567')) {
          reject(new Error(`Process exited before starting server: code ${code}\n${output}`));
        }
      });
    }),
    timeout
  ]);

  assert.match(output, /Server running at http:\/\/localhost:34567/i);
});

const fs = require('node:fs');
const path = require('node:path');

const withPosts = async (files, run) => {
  const paths = Object.keys(files).map((name) => path.join(__dirname, '..', 'posts', name));
  Object.values(files).forEach((body, i) => fs.writeFileSync(paths[i], body, { flag: 'wx' }));
  const { server, port } = await startServer();
  try {
    await run(async (url) => {
      const response = await fetch(`http://127.0.0.1:${port}${url}`);
      return { status: response.status, html: await response.text() };
    });
  } finally {
    paths.forEach((file) => fs.rmSync(file, { force: true }));
    await new Promise((resolve) => server.close(resolve));
  }
};

const post = (title, body = 'text') => `---\ntitle: ${title}\n---\n${body}\n`;

test('code indentation, task lists and nesting are preserved', async () => {
  const body = '```py\ndef f():\n    return 1\n```\n\n```md\n- [x] literal\n```\n\n- [x] done\n- [ ] open\n  - child\n\n<input type="text">';
  await withPosts({ 'zz-markdown.md': post('markdown', body) }, async (get) => {
    const { html } = await get('/blog/zz-markdown');
    assert.match(html, /\n    return 1/);
    assert.match(html, /- \[x\] literal/);
    assert.equal(html.match(/type="checkbox"/g).length, 2);
    assert.equal(html.match(/checked/g).length, 1);
    assert.equal(html.match(/<ul>/g).length, 2);
    assert.doesNotMatch(html, /type="text"/);
  });
});

test('listed posts open, including unusual filenames', async () => {
  await withPosts({ 'zz my post.md': post('spaced'), 'zz-upper.MD': post('upper'), 'zz-v1.2.md': post('dotted') }, async (get) => {
    for (const url of ['/blog/zz%20my%20post', '/blog/zz-upper', '/blog/zz-v1.2']) {
      assert.equal((await get(url)).status, 200, url);
    }
    const list = await get('/blog');
    assert.match(list.html, /href="\/blog\/zz%20my%20post"/);
    assert.doesNotMatch(list.html, /1970/);
  });
});

test('unlisted and broken posts are not served', async () => {
  await withPosts({ 'zz-broken.md': post('bad: yaml: here') }, async (get) => {
    for (const url of ['/blog/do-not-render', '/blog/zz-broken', '/blog/zz-broken']) {
      assert.equal((await get(url)).status, 404, url);
    }
  });
});

test('malformed URL gives a clean 400 with one body tag', async () => {
  await withPosts({}, async (get) => {
    const { status, html } = await get('/blog/%E0%A4%A');
    assert.equal(status, 400);
    assert.doesNotMatch(html, /node_modules/);
    assert.equal(html.match(/<body/g).length, 1);
  });
});

test('home page links to this site\'s own post list', async () => {
  await withPosts({}, async (get) => {
    const { html } = await get('/');
    assert.match(html, /href="\/blog"/);
    assert.match(html, /<title>\s*皇帝 \| Emperor\s*<\/title>/);
  });
});
