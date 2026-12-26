import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const blocks = source('app/content-blocks.tsx');
const app = source('app/study-app.tsx');
const blogs = JSON.parse(source('content/blogs.json'));
const typeKeys = (name) => {
  const body = new RegExp(`export type ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(blocks)?.[1];
  assert(body, `type ${name} not found`);
  return new Set([...body.matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1]));
};

test('the blog reader takes its shared blocks from content-blocks, defined once', () => {
  for (const name of ['MarkdownInline', 'MarkdownBlock', 'ScrollableBlogCode', 'BlogCode']) {
    assert.match(blocks, new RegExp(`^export function ${name}\\(`, 'm'));
    assert.doesNotMatch(app, new RegExp(`^function ${name}\\(`, 'm'));
  }
  assert.match(app, /from '\.\/content-blocks';/);
  assert.doesNotMatch(blocks, /from '\.\/study-app'/);
});

test('every field in the blog content is one the reader renders', () => {
  const blogKeys = typeKeys('Blog');
  const sectionKeys = typeKeys('BlogSection');
  for (const blog of blogs) {
    for (const key of Object.keys(blog)) assert(blogKeys.has(key), `${blog.id}: ${key}`);
    for (const section of blog.sections) {
      for (const key of Object.keys(section)) assert(sectionKeys.has(key), `${blog.id}/${section.id}: ${key}`);
    }
  }
});
