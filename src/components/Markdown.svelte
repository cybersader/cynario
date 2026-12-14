<script lang="ts">
  import { renderMarkdownSafe, sanitizeHtml } from '@/lib/sanitize';

  interface Props {
    /** Raw markdown — rendered here via marked → DOMPurify. */
    content?: string;
    /**
     * Pre-rendered, already-sanitized HTML (e.g. from the markup-parser seam,
     * src/lib/markup). When provided it is used instead of `content` and passed
     * through the DOMPurify sink again (idempotent, never re-marked) so the sink
     * is still the final step — same prose styling either way.
     */
    html?: string;
    class?: string;
  }

  let { content = '', html: htmlProp, class: className = '' }: Props = $props();

  // Render markdown to SANITIZED HTML. Scenario content may come from an
  // untrusted peer (P2P), so it must pass through the sanitizer before {@html}.
  const html = $derived(
    htmlProp !== undefined ? sanitizeHtml(htmlProp) : renderMarkdownSafe(content)
  );
</script>

<div class="markdown-content prose dark:prose-invert max-w-none {className}">
  {@html html}
</div>

<style>
  .markdown-content :global(h1) {
    @apply text-2xl font-bold mb-4 mt-6;
  }

  .markdown-content :global(h2) {
    @apply text-xl font-bold mb-3 mt-5;
  }

  .markdown-content :global(h3) {
    @apply text-lg font-semibold mb-2 mt-4;
  }

  .markdown-content :global(p) {
    @apply mb-4 leading-relaxed;
  }

  .markdown-content :global(ul),
  .markdown-content :global(ol) {
    @apply mb-4 pl-6;
  }

  .markdown-content :global(ul) {
    @apply list-disc;
  }

  .markdown-content :global(ol) {
    @apply list-decimal;
  }

  .markdown-content :global(li) {
    @apply mb-1;
  }

  .markdown-content :global(code) {
    @apply bg-gray-100 dark:bg-gray-700 px-1.5 py-0.5 rounded text-sm font-mono;
  }

  .markdown-content :global(pre) {
    @apply bg-gray-100 dark:bg-gray-800 p-4 rounded-lg overflow-x-auto mb-4;
  }

  .markdown-content :global(pre code) {
    @apply bg-transparent p-0;
  }

  .markdown-content :global(blockquote) {
    @apply border-l-4 border-gray-300 dark:border-gray-600 pl-4 italic my-4;
  }

  .markdown-content :global(a) {
    @apply text-cynario-600 dark:text-cynario-400 hover:underline;
  }

  .markdown-content :global(strong) {
    @apply font-bold;
  }

  .markdown-content :global(em) {
    @apply italic;
  }

  .markdown-content :global(hr) {
    @apply my-6 border-gray-200 dark:border-gray-700;
  }

  .markdown-content :global(table) {
    @apply w-full mb-4 border-collapse;
  }

  .markdown-content :global(th),
  .markdown-content :global(td) {
    @apply border border-gray-200 dark:border-gray-700 px-3 py-2 text-left;
  }

  .markdown-content :global(th) {
    @apply bg-gray-50 dark:bg-gray-800 font-semibold;
  }

  /* GFM pipe-table column alignment. The markdoc renderer cannot emit
     `style="text-align:…"` — the sanitizer drops `style` on untrusted content,
     correctly — so it carries alignment as a class instead. These three rules
     are what make that class mean something; the class selector out-specifies
     the blanket `text-left` above without needing `!important`. */
  .markdown-content :global(th.align-left),
  .markdown-content :global(td.align-left) {
    @apply text-left;
  }
  .markdown-content :global(th.align-center),
  .markdown-content :global(td.align-center) {
    @apply text-center;
  }
  .markdown-content :global(th.align-right),
  .markdown-content :global(td.align-right) {
    @apply text-right;
  }

  .markdown-content :global(img) {
    @apply max-w-full h-auto rounded-lg my-4;
  }

  /* Markdoc callouts — the render the toolbar's WYSIWYG menu rows promise.
     Tinted box + solid left bar, toned per type (note→info, warning→warning,
     success→success, error→failure); unknown/future types get the neutral base
     (extensibility seam: CALLOUT_TYPES stays the single type registry). */
  .markdown-content :global(.callout) {
    border-left: 3px solid rgb(var(--fg) / 0.35);
    background: rgb(var(--fg) / 0.05);
    border-radius: 0.5rem;
    padding: 0.625rem 0.875rem;
    margin: 1rem 0;
  }
  .markdown-content :global(.callout > :last-child) {
    margin-bottom: 0;
  }
  .markdown-content :global(.callout-note) {
    border-left-color: rgb(var(--info));
    background: rgb(var(--info) / 0.08);
  }
  .markdown-content :global(.callout-warning) {
    border-left-color: rgb(var(--warning));
    background: rgb(var(--warning) / 0.08);
  }
  .markdown-content :global(.callout-success) {
    border-left-color: rgb(var(--success));
    background: rgb(var(--success) / 0.08);
  }
  .markdown-content :global(.callout-error) {
    border-left-color: rgb(var(--failure));
    background: rgb(var(--failure) / 0.08);
  }

  /* Static `card` construct — a bordered surface container (markup-first
     constructs C1). Token-based + theme-aware (a raised surface on a hairline
     border, both light + dark). `tone` is a v1 hook: `plain` is the neutral base,
     and any unknown/future tone falls back to it (extensibility seam: the render
     registry constructs.ts stays the single tag source). */
  .markdown-content :global(.card) {
    border: 1px solid rgb(var(--border));
    background: rgb(var(--surface-2));
    border-radius: 0.5rem;
    padding: 0.875rem 1rem;
    margin: 1rem 0;
  }
  .markdown-content :global(.card > :last-child) {
    margin-bottom: 0;
  }
  .markdown-content :global(.card-plain) {
    /* neutral base — the default tone; explicit so the fallback reads intentionally */
  }
</style>
