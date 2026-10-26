import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readingMinutes, codePresentation } from '../lib/blog-reading.mjs';
const blogs = JSON.parse(readFileSync(new URL('../content/blogs.json', import.meta.url)));
test('both articles provide a skimmable overview and stable section destinations', () => {
  for (const blog of blogs) {
    assert(blog.takeaways.length >= 3 && blog.takeaways.length <= 4);
    assert.equal(new Set(blog.sections.map((s) => s.id)).size, blog.sections.length);
    for (const section of blog.sections) {
      assert.match(section.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      assert(section.summary.length > 20);
      if (section.code) {
        const shown = codePresentation(section.code, section.codePreview);
        assert.equal(shown.full, section.code);
        if (shown.collapsible) assert(shown.preview.split('\n').length <= 12);
        assert(section.codeNote.length > 20);
      }
    }
    assert(readingMinutes(blog) > 1);
  }
});
test('code previews never discard the original example or collapse short examples', () => {
  const source = Array.from({ length: 18 }, (_, i) => `line ${i}`).join('\n');
  assert.deepEqual(codePresentation('select 1;'), { full:'select 1;', preview:'select 1;', collapsible:false });
  const view = codePresentation(source);
  assert.equal(view.full, source);
  assert.equal(view.preview, source.split('\n').slice(0, 8).join('\n'));
  assert.equal(view.collapsible, true);
  assert.equal(codePresentation(source, 'line 7').preview, 'line 7');
});
test('reading estimate includes all article prose, bullets and code with a minimum of one minute', () => {
  assert.equal(readingMinutes({ sections: [] }), 1);
  assert.equal(readingMinutes({ sections: [{ paragraphs: ['word '.repeat(400)], bullets: ['word '.repeat(100)], code: 'line\n'.repeat(20) }] }), 4);
});
