const express = require('express');
const fs = require('fs');
const path = require('path');
const matter = require('gray-matter');
const sanitizeHtml = require('sanitize-html');

let markedPromise;
const getMarked = () => (markedPromise ??= import('marked'));

const app = express();
const PORT = process.env.PORT || 8080;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));

const sanitizeMarkdown = async (markdown) => {
  const { marked } = await getMarked();
  const rawHtml = marked.parse(markdown, {
    breaks: true,
    gfm: true,
  });

  return sanitizeHtml(rawHtml, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'img', 'span', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'hr', 's', 'del', 'input'
    ]),
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'alt', 'title'],
      input: ['type', 'checked', 'disabled'],
      '*': ['class']
    },
    allowedSchemes: ['http', 'https', 'mailto', 'data'],
    transformTags: {
      a: (_tagName, attribs) => ({
        tagName: 'a',
        attribs: {
          ...attribs,
          target: '_blank',
          rel: 'noopener noreferrer'
        }
      }),
      // task list checkboxes are read-only
      input: (tagName, attribs) => ({ tagName, attribs: { ...attribs, disabled: '' } })
    },
    exclusiveFilter: (frame) => frame.tag === 'input' && frame.attribs.type !== 'checkbox'
  });
};

const getPosts = () => {
  const contentDir = path.join(__dirname, "posts");

  if (!fs.existsSync(contentDir)) {
    return [];
  }

  const files = fs
    .readdirSync(contentDir)
    .filter((f) => path.extname(f).toLowerCase() === ".md");

  const posts = files
    .map((filename) => {
      const slug = path.basename(filename, path.extname(filename));
      const filePath = path.join(contentDir, filename);

      try {
        const markdown = fs.readFileSync(filePath, "utf8");
        // passing options turns off gray-matter's cache, which would
        // otherwise hide a parse error on the second read
        const parsed = matter(markdown, {});

        if (!parsed.data || Object.keys(parsed.data).length === 0) {
          return null;
        }

        const metadata = parsed.data;
        const parsedDate = metadata.date ? new Date(metadata.date) : null;
        const date = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null;

        return {
          slug,
          content: parsed.content,
          metadata: {
            ...metadata,
            title: metadata.title || slug,
            date,
          },
        };
      } catch (err) {
        console.error("Failed to read post file:", filename, err);
        return null;
      }
    })
    .filter(Boolean); 

  // undated posts go last
  posts.sort((a, b) => Number(b.metadata.date ?? 0) - Number(a.metadata.date ?? 0));
  return posts;
};


app.get('/', (req, res) => {
  try {
    const allPosts = getPosts();
    const recentPosts = allPosts.slice(0, 4);

    const baseUrl = `${req.protocol}://${req.get('host')}`;

    const recentWithUrls = recentPosts.map(p => ({
      ...p,
      url: `${baseUrl}/blog/${p.slug}`
    }));

    res.render('index', {
      title: 'index',
      url: baseUrl.replace(`${req.protocol}://`, ''),
      posts: recentWithUrls
    });
  } catch (err) {
    console.error('Error rendering index.ejs', err);
    res.status(500).send('500: Internal Server Error');
  }
});

app.get('/blog', (req, res) => {
  try {
    const allPosts = getPosts();
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const allWithUrls = allPosts.map(p => ({ ...p, url: `${baseUrl}/blog/${p.slug}` }));

    res.render('blogs', {
      title: 'blog',
      posts: allWithUrls
    });
  } catch (err) {
    console.error('Error rendering blogs.ejs', err);
    res.status(500).send('500: Internal Server Error');
  }
});

const renderError = (req, res, status, message) => {
  const titles = { 400: 'Bad Request', 404: 'Not Found', 500: 'Internal Server Error' };
  res.status(status).render('error', {
    title: `${status} - ${titles[status] || 'Error'}`,
    status,
    message,
    url: req.originalUrl
  });
};

app.get('/blog/:slug', async (req, res, next) => {
  try {
    // only posts that appear in the list can be opened
    const post = getPosts().find((p) => p.slug === req.params.slug);
    if (!post) return next();

    res.render('post', {
      metadata: post.metadata,
      title: post.metadata.title,
      content: await sanitizeMarkdown(post.content)
    });
  } catch (err) {
    next(err);
  }
});

app.use((req, res) => {
  renderError(req, res, 404, 'The page you are looking for does not exist.');
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status === 400 ? 400 : 500;
  if (status === 500) console.error('Request failed', req.originalUrl, err);
  renderError(req, res, status, status === 400 ? 'That address is not valid.' : 'Something went wrong.');
});

module.exports = app;

// local node server start
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });
}