import { renderInlineMarkdown, renderMarkdown } from './markdown';

describe('Markdown rendering', () => {
  it('keeps lesson formatting and relative image links', () => {
    expect(renderMarkdown('## Practice\n\n**Say it.** ![Example](/images/example.png)')).toContain(
      '<strong>Say it.</strong> <img src="/images/example.png" alt="Example" />',
    );
  });

  it('removes active markup and unsafe link schemes', () => {
    const html = renderInlineMarkdown(
      '<script>void 0</script> <img src="/safe.png" onload="void 0"> [label](javascript:invalid)',
    );
    expect(html).toContain('<img src="/safe.png" />');
    expect(html).toContain('<a>label</a>');
    expect(html).not.toContain('script');
    expect(html).not.toContain('onload');
  });
});
