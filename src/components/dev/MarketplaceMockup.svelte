<script lang="ts">
  /**
   * DEV MOCKUP — marketplace storefront decisions, experienceable.
   *
   * NOT wired to any store, schema, catalog, or API: fake listings and every
   * control value live in local state. Owner reactions feed the real design;
   * this file ships nothing and renders only on the dev route.
   */

  type ShelfOrder = 'featured' | 'browse' | 'popular';
  type Density = 'compact' | 'rich';
  type PopularTreatment = 'curated' | 'ranked' | 'none';
  type SourceMode = 'merged' | 'sectioned' | 'scope';
  type Source = 'Cynario Community' | 'Acme Corp LMS';

  interface Listing {
    id: string;
    title: string;
    description: string;
    topics: string[];
    published: string;
    updated: string;
    publisher: string;
    source: Source;
    protected?: boolean;
    ending?: string;
    featured?: boolean;
    popularity: number;
  }

  const LISTINGS: Listing[] = [
    {
      id: 'mailroom-mirage',
      title: 'The Mailroom Mirage',
      description: 'Trace a convincing supplier-invoice phish before finance releases the payment.',
      topics: ['Phishing', 'Incident Response'],
      published: '2026-08-08',
      updated: '2026-08-08',
      publisher: 'Mara Voss',
      source: 'Cynario Community',
      featured: true,
      popularity: 98,
    },
    {
      id: 'midnight-handoff',
      title: 'Midnight SOC Handoff',
      description: 'Prioritize three conflicting alerts while the overnight analyst signs off.',
      topics: ['Incident Response', 'Tabletop'],
      published: '2026-07-21',
      updated: '2026-08-09',
      publisher: 'Jon Bell',
      source: 'Cynario Community',
      featured: true,
      popularity: 94,
    },
    {
      id: 'first-week',
      title: 'First Week, First Click',
      description:
        'Help a new starter recognize risky requests without turning onboarding into a lecture.',
      topics: ['Onboarding', 'Phishing'],
      published: '2026-08-06',
      updated: '2026-08-06',
      publisher: 'People Security Lab',
      source: 'Cynario Community',
      popularity: 83,
    },
    {
      id: 'ransomware-room',
      title: 'Ransomware War Room',
      description:
        'Coordinate legal, operations, communications, and recovery through an unfolding outage.',
      topics: ['Tabletop', 'Incident Response'],
      published: '2026-05-14',
      updated: '2026-08-07',
      publisher: 'Northstar Exercises',
      source: 'Cynario Community',
      protected: true,
      featured: true,
      popularity: 97,
    },
    {
      id: 'lost-laptop',
      title: 'The Lost Laptop',
      description:
        'Work through the first thirty minutes after a device disappears on a business trip.',
      topics: ['Onboarding', 'Incident Response'],
      published: '2026-07-02',
      updated: '2026-08-09',
      publisher: 'Acme Security Enablement',
      source: 'Acme Corp LMS',
      featured: true,
      popularity: 92,
    },
    {
      id: 'quarterly-access',
      title: 'Quarterly Access Review',
      description:
        'Challenge stale privileges and exception requests without blocking critical work.',
      topics: ['Access Control', 'Compliance'],
      published: '2026-06-18',
      updated: '2026-07-30',
      publisher: 'Acme GRC Team',
      source: 'Acme Corp LMS',
      ending: '5 possible endings',
      popularity: 68,
    },
    {
      id: 'deepfake-director',
      title: 'The Director Is Calling',
      description:
        'Respond to a voice-cloned executive request arriving minutes before a deadline.',
      topics: ['Social Engineering', 'Phishing'],
      published: '2026-08-01',
      updated: '2026-08-05',
      publisher: 'Kite & Key',
      source: 'Cynario Community',
      featured: true,
      popularity: 91,
    },
    {
      id: 'vendor-door',
      title: 'The Vendor at the Door',
      description:
        'Balance hospitality and verification when an expected technician arrives without notice.',
      topics: ['Physical Security', 'Social Engineering'],
      published: '2026-07-28',
      updated: '2026-07-28',
      publisher: 'Samira Cole',
      source: 'Cynario Community',
      popularity: 79,
    },
    {
      id: 'cloud-key',
      title: 'Cloud Key in the Wild',
      description:
        'Contain an exposed credential while preserving evidence and service continuity.',
      topics: ['Cloud Security', 'Incident Response'],
      published: '2026-06-27',
      updated: '2026-08-10',
      publisher: 'Field Notes Collective',
      source: 'Cynario Community',
      featured: true,
      popularity: 88,
    },
    {
      id: 'board-briefing',
      title: 'The Ten-Minute Board Briefing',
      description:
        'Turn incomplete incident facts into a clear, candid update for senior leadership.',
      topics: ['Tabletop', 'Communication'],
      published: '2026-07-11',
      updated: '2026-07-26',
      publisher: 'Northstar Exercises',
      source: 'Cynario Community',
      popularity: 86,
    },
    {
      id: 'usb-lobby',
      title: 'USB in the Lobby',
      description:
        'Explore curiosity, reporting culture, and safe handling through a short branching story.',
      topics: ['Onboarding', 'Physical Security'],
      published: '2026-08-04',
      updated: '2026-08-04',
      publisher: 'People Security Lab',
      source: 'Cynario Community',
      popularity: 73,
    },
    {
      id: 'data-export',
      title: 'One Last Data Export',
      description:
        'Investigate unusual downloads during an employee offboarding without jumping to conclusions.',
      topics: ['Insider Risk', 'Access Control'],
      published: '2026-06-09',
      updated: '2026-08-02',
      publisher: 'D. Okafor',
      source: 'Cynario Community',
      popularity: 81,
    },
    {
      id: 'press-line',
      title: 'The Press Line Is Ringing',
      description:
        'Choose what to confirm, defer, and escalate while a breach story gathers momentum.',
      topics: ['Communication', 'Tabletop'],
      published: '2026-07-16',
      updated: '2026-07-31',
      publisher: 'Crisis Comms Guild',
      source: 'Cynario Community',
      popularity: 75,
    },
    {
      id: 'mfa-fatigue',
      title: 'Approve, Approve, Approve',
      description:
        'Recognize an MFA-fatigue attack and practice the reporting path under pressure.',
      topics: ['Phishing', 'Access Control'],
      published: '2026-07-24',
      updated: '2026-08-01',
      publisher: 'Kite & Key',
      source: 'Cynario Community',
      popularity: 89,
    },
  ];

  const TOPICS = [
    'Phishing',
    'Incident Response',
    'Tabletop',
    'Onboarding',
    'Access Control',
    'Social Engineering',
    'Communication',
    'Physical Security',
    'Cloud Security',
    'Compliance',
    'Insider Risk',
  ];

  // Stroke icon paths (24×24) per topic for the sidebar variant.
  const TOPIC_ICONS: Record<string, string[]> = {
    Phishing: [
      'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
      'm3 7 9 6 9-6',
    ],
    'Incident Response': [
      'M12 3l8 3v6c0 4.5-3.5 7.5-8 9-4.5-1.5-8-4.5-8-9V6Z',
      'M12 8v4',
      'M12 15h.01',
    ],
    Tabletop: [
      'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
      'M2 20c0-3 3-5 6-5s6 2 6 5',
      'M16 11a3 3 0 1 0-2-5.2',
      'M17 15c2.5.4 5 2 5 5',
    ],
    Onboarding: ['M5 21V4', 'M5 4h11l-2 4 2 4H5'],
    'Access Control': [
      'M21 8a4.5 4.5 0 1 1-9.3 1.5L3 18v3h3v-2h2v-2h2l2.2-2.2A4.5 4.5 0 0 1 21 8Z',
      'M16.5 7.5h.01',
    ],
    'Social Engineering': ['M21 11.5a8.5 8.5 0 0 1-12.8 7.4L3 21l2.1-5.2A8.5 8.5 0 1 1 21 11.5Z'],
    Communication: ['M3 11v3l4 1 11 5V4L7 9l-4 2Z', 'M7 15v4'],
    'Physical Security': [
      'M4 21V5a1 1 0 0 1 1-1h9v17',
      'M14 9h5a1 1 0 0 1 1 1v11',
      'M21 21H3',
      'M8 8h.01',
      'M8 12h.01',
      'M8 16h.01',
    ],
    'Cloud Security': ['M6.5 19a4.5 4.5 0 1 1 .8-8.9A6 6 0 0 1 19 12.2 3.5 3.5 0 0 1 18 19Z'],
    Compliance: [
      'M9 4h6v3H9z',
      'M15 5h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h3',
      'm9 14 2 2 4-4',
    ],
    'Insider Risk': [
      'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z',
      'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
    ],
  };

  // Tier two of the owner's two-tier taxonomy: freeform publisher tags,
  // rendered as quiet #hashtags so they read as a different species from the
  // curated Category pills.
  const LISTING_TAGS: Record<string, string[]> = {
    'The Mailroom Mirage': ['email', 'invoice-fraud', 'finance-team'],
    'Midnight SOC Handoff': ['triage', 'shift-handoff'],
    'Ransomware War Room': ['crisis-comms', 'executive'],
    'The Lost Laptop': ['travel', 'device-loss'],
    'The Director Is Calling': ['deepfake', 'voice-clone', 'urgency'],
    'Cloud Key in the Wild': ['aws', 'secrets', 'rotation'],
    'First Week, First Click': ['new-hires', 'reporting-culture'],
    'USB in the Lobby': ['removable-media', 'curiosity'],
  };

  // The REAL marketplace's facet dimensions today are tags, source, scene
  // mode, trust (see MarketplaceBrowse facetCounts). Mode + Trust here mirror
  // those; Duration is a RESEARCH-PROPOSED facet, labelled as such.
  const LISTING_META: Record<string, { mode: string; minutes: number }> = {
    'The Mailroom Mirage': { mode: 'Decision', minutes: 12 },
    'Midnight SOC Handoff': { mode: 'Decision', minutes: 35 },
    'First Week, First Click': { mode: 'Quiz', minutes: 8 },
    'Ransomware War Room': { mode: 'Tabletop', minutes: 60 },
    'The Lost Laptop': { mode: 'Decision', minutes: 15 },
    'Quarterly Access Review': { mode: 'Quiz', minutes: 20 },
    'The Director Is Calling': { mode: 'Video', minutes: 10 },
    'The Vendor at the Door': { mode: 'Decision', minutes: 12 },
    'Cloud Key in the Wild': { mode: 'Decision', minutes: 40 },
    'The Ten-Minute Board Briefing': { mode: 'Slides', minutes: 10 },
    'USB in the Lobby': { mode: 'Video', minutes: 8 },
    'One Last Data Export': { mode: 'Decision', minutes: 25 },
    'The Press Line Is Ringing': { mode: 'Tabletop', minutes: 45 },
    'Approve, Approve, Approve': { mode: 'Quiz', minutes: 6 },
  };
  const OPEN_PUBLISHERS = new Set(['Field Notes Collective', 'Samira Cole']);
  const trustOf = (l: Listing): string =>
    l.protected ? 'Protected' : OPEN_PUBLISHERS.has(l.publisher) ? 'Open' : 'Signed';
  const MODES = ['Decision', 'Slides', 'Quiz', 'Video', 'Tabletop'];
  const TRUSTS = ['Signed', 'Protected', 'Open'];
  const DURATIONS = ['Under 15 min', '15 to 45 min', '45+ min'];
  const durationOf = (l: Listing): string => {
    const m = LISTING_META[l.title]?.minutes ?? 15;
    return m < 15 ? 'Under 15 min' : m <= 45 ? '15 to 45 min' : '45+ min';
  };

  const SOURCES: Source[] = ['Cynario Community', 'Acme Corp LMS'];

  let shelfOrder = $state<ShelfOrder>('featured');
  let density = $state<Density>('rich');
  let popularTreatment = $state<PopularTreatment>('curated');
  let sourceMode = $state<SourceMode>('merged');
  let sourceScope = $state<'All' | Source>('All');
  let query = $state('');
  let selectedTopic = $state<string | null>(null);
  // Owner iteration (live, 2026-08-10): Obsidian-community-style category
  // SIDEBAR with icons + counts, as an alternative to the chip row. Falls back
  // to chips under 768px (Obsidian's mobile behaviour, per the owner's nudge).
  let categoryPlacement = $state<'chips' | 'sidebar'>('sidebar');
  let filterMode = $state<string | null>(null);
  let filterTrust = $state<string | null>(null);
  let filterDuration = $state<string | null>(null);

  const searchMatches = $derived(
    LISTINGS.filter((listing) => {
      const needle = query.trim().toLowerCase();
      if (!needle) return true;
      return [
        listing.title,
        listing.description,
        listing.publisher,
        listing.source,
        ...listing.topics,
      ]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    })
  );

  const scopedMatches = $derived(
    (sourceMode === 'scope' && sourceScope !== 'All'
      ? searchMatches.filter((listing) => listing.source === sourceScope)
      : searchMatches
    ).filter(
      (listing) =>
        (!filterMode || (LISTING_META[listing.title]?.mode ?? 'Decision') === filterMode) &&
        (!filterTrust || trustOf(listing) === filterTrust) &&
        (!filterDuration || durationOf(listing) === filterDuration)
    )
  );

  const filteredListings = $derived(
    selectedTopic
      ? scopedMatches.filter((listing) => listing.topics.includes(selectedTopic))
      : scopedMatches
  );

  const topicCounts = $derived(
    Object.fromEntries(
      TOPICS.map((topic) => [
        topic,
        scopedMatches.filter((item) => item.topics.includes(topic)).length,
      ])
    ) as Record<string, number>
  );

  const popularSubtitle = $derived(
    popularTreatment === 'curated'
      ? 'Picked by Cynario'
      : popularTreatment === 'ranked'
        ? 'Ranked by Cynario Community'
        : ''
  );

  interface Shelf {
    key: 'featured' | 'new' | 'updated' | 'popular' | 'browse';
    title: string;
    subtitle: string;
    items: Listing[];
  }

  function newest(items: Listing[], field: 'published' | 'updated'): Listing[] {
    return [...items].sort((a, b) => b[field].localeCompare(a[field]));
  }

  const shelves = $derived.by(() => {
    const featured: Shelf = {
      key: 'featured',
      title: 'Featured',
      subtitle: 'A small editorial selection from across the marketplace',
      items: filteredListings.filter((item) => item.featured).slice(0, 6),
    };
    const recent: Shelf = {
      key: 'new',
      title: 'New',
      subtitle: 'Recently published scenarios',
      items: newest(filteredListings, 'published').slice(0, 6),
    };
    const updated: Shelf = {
      key: 'updated',
      title: 'Updated',
      subtitle: 'Scenarios with fresh revisions',
      items: newest(filteredListings, 'updated').slice(0, 6),
    };
    const popular: Shelf = {
      key: 'popular',
      title: 'Popular',
      subtitle: popularSubtitle,
      items: [...filteredListings].sort((a, b) => b.popularity - a.popularity).slice(0, 6),
    };
    const browse: Shelf = {
      key: 'browse',
      title: 'Browse all',
      subtitle: `${filteredListings.length} scenario${filteredListings.length === 1 ? '' : 's'} in this view`,
      items: [...filteredListings].sort((a, b) => a.title.localeCompare(b.title)),
    };

    if (shelfOrder === 'featured') return [featured, recent, updated];
    if (shelfOrder === 'browse') return [recent, updated, browse];
    return popularTreatment === 'none' ? [recent, updated] : [popular, recent, updated];
  });

  function formatDate(value: string): string {
    const [year, month, day] = value.split('-');
    return `${day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(month) - 1]} ${year}`;
  }

  function chooseTopic(topic: string | null) {
    selectedTopic = selectedTopic === topic ? null : topic;
  }
</script>

{#snippet FilterGroup(
  title: string,
  options: string[],
  selected: string | null,
  choose: (v: string | null) => void,
  proposed = false
)}
  <div>
    <h4
      class="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-faint"
    >
      {title}
      {#if proposed}<span
          class="rounded border border-warning/40 bg-warning/10 px-1 py-px text-[8.5px] font-medium normal-case tracking-normal text-warning"
          >proposed</span
        >{/if}
    </h4>
    <div class="flex flex-wrap gap-1">
      {#each options as option (option)}
        <button
          type="button"
          class="rounded-full border px-2 py-0.5 text-[10px] transition-colors {selected === option
            ? 'border-accent/50 bg-accent/15 font-medium text-fg'
            : 'border-border-strong text-fg-muted hover:bg-surface-2 hover:text-fg'}"
          onclick={() => choose(selected === option ? null : option)}>{option}</button
        >
      {/each}
    </div>
  </div>
{/snippet}

{#snippet SegmentedButton(label: string, active: boolean, action: () => void, divided = false)}
  <button
    type="button"
    class="px-2.5 py-1.5 transition-colors {divided ? 'border-l border-border-strong' : ''} {active
      ? 'bg-accent/15 font-medium text-fg'
      : 'text-fg-faint hover:bg-surface-2 hover:text-fg-muted'}"
    aria-pressed={active}
    onclick={action}>{label}</button
  >
{/snippet}

{#snippet ScenarioCard(listing: Listing)}
  <article
    class="group min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-sm transition-colors hover:border-border-strong hover:bg-surface-2/40"
  >
    {#if density === 'rich'}
      <div
        class="relative flex h-24 items-end overflow-hidden border-b border-border bg-inset p-3"
        aria-hidden="true"
      >
        <div
          class="absolute -right-6 -top-10 h-24 w-24 rotate-12 rounded-2xl border border-accent/20 bg-accent/10"
        ></div>
        <div
          class="absolute -right-1 -top-3 h-16 w-16 rotate-12 rounded-xl border border-accent/30 bg-accent/10"
        ></div>
        <span class="relative text-[10px] font-semibold uppercase tracking-[0.16em] text-fg-faint"
          >Interactive scenario</span
        >
      </div>
    {/if}

    <div class={density === 'rich' ? 'space-y-3 p-4' : 'space-y-2.5 p-3.5'}>
      <div class="flex items-start gap-2">
        <h3 class="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug text-fg">
          {listing.title}
        </h3>
        {#if listing.protected}
          <span
            class="shrink-0 rounded-md border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-[10px] font-medium text-warning"
            title="Protected listing">🔒 Protected</span
          >
        {/if}
      </div>

      {#if density === 'rich'}
        <p class="line-clamp-2 text-[11.5px] leading-relaxed text-fg-muted">
          {listing.description}
        </p>
      {/if}

      <div class="flex flex-wrap gap-1.5">
        {#each listing.topics.slice(0, density === 'rich' ? 2 : 1) as topic (topic)}
          <span class="rounded-full border border-border px-2 py-0.5 text-[9.5px] text-fg-muted"
            >{topic}</span
          >
        {/each}
        {#if listing.ending}
          <span
            class="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-[9.5px] font-medium text-success"
            >{listing.ending}</span
          >
        {/if}
      </div>

      {#if density === 'rich' && LISTING_TAGS[listing.title]}
        <!-- Tier two: publisher tags — quiet hashtags, deliberately NOT pills. -->
        <div class="flex flex-wrap gap-x-2 gap-y-0.5">
          {#each LISTING_TAGS[listing.title] as tag (tag)}
            <span class="text-[10px] text-fg-faint">#{tag}</span>
          {/each}
        </div>
      {/if}

      <div class="flex items-end justify-between gap-2 border-t border-border pt-2.5">
        <div class="min-w-0">
          {#if density === 'rich'}
            <p class="truncate text-[10.5px] text-fg-muted">{listing.publisher}</p>
          {/if}
          <p class="text-[9.5px] text-fg-faint">
            {listing.published === listing.updated ? 'Published' : 'Updated'}
            {formatDate(
              listing.published === listing.updated ? listing.published : listing.updated
            )}
          </p>
        </div>
        {#if density === 'rich' || sourceMode === 'merged'}
          <span
            class="max-w-[8.5rem] shrink-0 truncate rounded-md bg-inset px-1.5 py-1 text-[9px] text-fg-faint"
            title={listing.source}>{listing.source}</span
          >
        {/if}
      </div>
    </div>
  </article>
{/snippet}

{#snippet CardGrid(items: Listing[], shelfKey: Shelf['key'])}
  <div
    class="grid gap-3 {density === 'rich'
      ? 'grid-cols-[repeat(auto-fit,minmax(min(100%,21rem),1fr))]'
      : 'grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))]'}"
    data-shelf={shelfKey}
  >
    {#each items as listing (listing.id)}
      {@render ScenarioCard(listing)}
    {/each}
  </div>
{/snippet}

<!-- ── MOCKUP HARNESS — controls the mockup itself, NOT part of the design ── -->
<div class="mb-3 rounded-lg border border-dashed border-warning/60 bg-warning/5 px-3 py-2.5">
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
    <span class="text-[10px] font-bold uppercase tracking-wider text-warning">Mockup control</span>
    <span class="text-[10.5px] text-fg-faint"
      >Everything below is the design under review; this strip is not.</span
    >
  </div>

  <div class="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2.5 text-[10.5px]">
    <label class="grid gap-1 text-fg-muted">
      <span class="font-medium text-fg-faint">Shelf order</span>
      <select
        class="h-[29px] rounded-md border border-border-strong bg-inset px-2 text-[10.5px] text-fg"
        bind:value={shelfOrder}
      >
        <option value="featured">Featured, New, Updated</option>
        <option value="browse">New, Updated, Browse all</option>
        <option value="popular">Popular, New, Updated</option>
      </select>
    </label>

    <div class="grid gap-1">
      <span class="font-medium text-fg-faint">Taxonomy</span>
      <span class="rounded-md border border-border-strong px-2.5 py-1.5 leading-none text-fg-muted"
        >Two-tier (decided): curated Categories + publisher #tags</span
      >
    </div>

    <div class="grid gap-1">
      <span class="font-medium text-fg-faint">Card density</span>
      <div class="flex overflow-hidden rounded-md border border-border-strong leading-none">
        {@render SegmentedButton('Compact', density === 'compact', () => (density = 'compact'))}
        {@render SegmentedButton('Rich', density === 'rich', () => (density = 'rich'), true)}
      </div>
    </div>

    <div class="grid gap-1">
      <span class="font-medium text-fg-faint">Popular treatment</span>
      <div class="flex overflow-hidden rounded-md border border-border-strong leading-none">
        {@render SegmentedButton(
          'Curated',
          popularTreatment === 'curated',
          () => (popularTreatment = 'curated')
        )}
        {@render SegmentedButton(
          'Source-ranked',
          popularTreatment === 'ranked',
          () => (popularTreatment = 'ranked'),
          true
        )}
        {@render SegmentedButton(
          'No shelf',
          popularTreatment === 'none',
          () => (popularTreatment = 'none'),
          true
        )}
      </div>
    </div>

    <div class="grid gap-1">
      <span class="font-medium text-fg-faint">Source interleaving</span>
      <div class="flex overflow-hidden rounded-md border border-border-strong leading-none">
        {@render SegmentedButton('Merged', sourceMode === 'merged', () => (sourceMode = 'merged'))}
        {@render SegmentedButton(
          'Sectioned',
          sourceMode === 'sectioned',
          () => (sourceMode = 'sectioned'),
          true
        )}
        {@render SegmentedButton(
          'Scope chips',
          sourceMode === 'scope',
          () => (sourceMode = 'scope'),
          true
        )}
      </div>
    </div>
    <div class="grid gap-1">
      <span class="font-medium text-fg-faint">Category placement</span>
      <div class="flex overflow-hidden rounded-md border border-border-strong leading-none">
        {@render SegmentedButton(
          'Chip row',
          categoryPlacement === 'chips',
          () => (categoryPlacement = 'chips')
        )}
        {@render SegmentedButton(
          'Sidebar',
          categoryPlacement === 'sidebar',
          () => (categoryPlacement = 'sidebar'),
          true
        )}
      </div>
      <span class="text-[9.5px] text-fg-faint">Sidebar falls back to chips under 768px</span>
    </div>
  </div>
</div>

<!-- ── The storefront design under review ─────────────────────────────── -->
<section
  class="min-h-[42rem] overflow-hidden rounded-2xl border border-border bg-inset shadow-sm"
  aria-label="Marketplace storefront mockup"
>
  <header class="border-b border-border bg-surface px-5 py-5 sm:px-7 sm:py-6">
    <div class="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
      <div class="max-w-2xl">
        <div class="mb-2 flex items-center gap-2">
          <span
            class="rounded-md bg-accent/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-accent"
            >Marketplace</span
          >
          <span class="text-[10.5px] text-fg-faint">14 fake scenarios, 2 sources</span>
        </div>
        <h2 class="text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
          Find your next scenario
        </h2>
        <p class="mt-1.5 text-[12.5px] leading-relaxed text-fg-muted">
          Explore practical exercises shared by your organization and the wider community.
        </p>
      </div>

      <label class="relative block w-full lg:w-[23rem]">
        <span class="sr-only">Search scenarios</span>
        <svg
          class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7"></circle>
          <path d="m20 20-3.5-3.5"></path>
        </svg>
        <input
          type="search"
          bind:value={query}
          placeholder="Search titles, topics, publishers…"
          class="w-full rounded-xl border border-border-strong bg-inset py-2.5 pl-10 pr-3 text-[12px] text-fg outline-none placeholder:text-fg-faint focus:border-accent"
        />
      </label>
    </div>

    <div
      class="mt-5 border-t border-border pt-4 {categoryPlacement === 'sidebar' ? 'md:hidden' : ''}"
    >
      <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-[10.5px] font-semibold uppercase tracking-wider text-fg-faint">
          Categories
        </h3>
        <span class="text-[10px] text-fg-faint">Counts react to search and source scope</span>
      </div>
      <div class="flex flex-wrap gap-1.5">
        <button
          type="button"
          class="rounded-full border px-2.5 py-1 text-[10.5px] transition-colors {selectedTopic ===
          null
            ? 'border-accent/50 bg-accent/15 font-medium text-fg'
            : 'border-border-strong text-fg-muted hover:bg-surface-2 hover:text-fg'}"
          onclick={() => chooseTopic(null)}
          >All <span class="text-fg-faint">{scopedMatches.length}</span></button
        >
        {#each TOPICS as topic (topic)}
          <button
            type="button"
            disabled={topicCounts[topic] === 0}
            class="rounded-full border px-2.5 py-1 text-[10.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 {selectedTopic ===
            topic
              ? 'border-accent/50 bg-accent/15 font-medium text-fg'
              : 'border-border-strong text-fg-muted hover:bg-surface-2 hover:text-fg'}"
            onclick={() => chooseTopic(topic)}
            >{topic} <span class="text-fg-faint">{topicCounts[topic]}</span></button
          >
        {/each}
      </div>
      <div class="mt-3.5 flex flex-wrap gap-x-6 gap-y-3">
        {@render FilterGroup('Mode', MODES, filterMode, (v) => (filterMode = v))}
        {@render FilterGroup('Trust', TRUSTS, filterTrust, (v) => (filterTrust = v))}
        {@render FilterGroup(
          'Duration',
          DURATIONS,
          filterDuration,
          (v) => (filterDuration = v),
          true
        )}
      </div>
    </div>

    {#if sourceMode === 'scope'}
      <div class="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <span class="mr-1 text-[10.5px] font-semibold uppercase tracking-wider text-fg-faint"
          >Source</span
        >
        {#each ['All', ...SOURCES] as source (source)}
          <button
            type="button"
            class="rounded-full border px-2.5 py-1 text-[10.5px] transition-colors {sourceScope ===
            source
              ? 'border-accent/50 bg-accent/15 font-medium text-fg'
              : 'border-border-strong text-fg-muted hover:bg-surface-2 hover:text-fg'}"
            onclick={() => (sourceScope = source as 'All' | Source)}>{source}</button
          >
        {/each}
      </div>
    {/if}
  </header>

  <div class="flex items-stretch">
    {#if categoryPlacement === 'sidebar'}
      <aside
        class="hidden w-60 shrink-0 border-r border-border bg-surface px-3 py-5 md:block"
        aria-label="Categories sidebar"
      >
        <h3 class="mb-2 px-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-faint">
          Categories
        </h3>
        <nav class="grid gap-0.5">
          <button
            type="button"
            class="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] transition-colors {selectedTopic ===
            null
              ? 'bg-accent/15 font-medium text-fg'
              : 'text-fg-muted hover:bg-surface-2 hover:text-fg'}"
            onclick={() => chooseTopic(null)}
          >
            <svg
              class="h-4 w-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              aria-hidden="true"
            >
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
            <span class="min-w-0 flex-1 truncate text-left">All</span>
            <span class="text-[10.5px] text-fg-faint">{scopedMatches.length}</span>
          </button>
          {#each TOPICS as topic (topic)}
            <button
              type="button"
              disabled={topicCounts[topic] === 0}
              class="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 {selectedTopic ===
              topic
                ? 'bg-accent/15 font-medium text-fg'
                : 'text-fg-muted hover:bg-surface-2 hover:text-fg'}"
              onclick={() => chooseTopic(topic)}
            >
              <svg
                class="h-4 w-4 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                {#each TOPIC_ICONS[topic] ?? [] as d (d)}<path {d} />{/each}
              </svg>
              <span class="min-w-0 flex-1 truncate text-left">{topic}</span>
              <span class="text-[10.5px] text-fg-faint">{topicCounts[topic]}</span>
            </button>
          {/each}
        </nav>
        <!-- The real marketplace's other facet dimensions (mode, trust), plus
             the research-proposed Duration facet, all live so counts react. -->
        <div class="mt-5 grid gap-4 border-t border-border pt-4">
          <h3 class="px-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-faint">
            Filters
          </h3>
          <div class="grid gap-3.5 px-2">
            {@render FilterGroup('Mode', MODES, filterMode, (v) => (filterMode = v))}
            {@render FilterGroup('Trust', TRUSTS, filterTrust, (v) => (filterTrust = v))}
            {@render FilterGroup(
              'Duration',
              DURATIONS,
              filterDuration,
              (v) => (filterDuration = v),
              true
            )}
          </div>
        </div>
      </aside>
    {/if}
    <div class="min-w-0 flex-1 space-y-9 px-5 py-7 sm:px-7">
      {#if filteredListings.length === 0}
        <div
          class="rounded-xl border border-dashed border-border-strong bg-surface px-5 py-14 text-center"
        >
          <h3 class="text-sm font-semibold text-fg">No scenarios match this view</h3>
          <p class="mt-1 text-[11.5px] text-fg-muted">Try another search, topic, or source.</p>
          <button
            type="button"
            class="mt-4 rounded-md border border-border-strong px-3 py-1.5 text-[11px] font-medium text-fg-muted hover:bg-surface-2 hover:text-fg"
            onclick={() => {
              query = '';
              selectedTopic = null;
              sourceScope = 'All';
            }}>Clear filters</button
          >
        </div>
      {:else}
        {#each shelves as shelf (shelf.key)}
          {#if shelf.items.length > 0}
            <section aria-labelledby={`shelf-${shelf.key}`}>
              <div class="mb-3 flex items-end justify-between gap-3">
                <div>
                  <h3 id={`shelf-${shelf.key}`} class="text-[15px] font-semibold text-fg">
                    {shelf.title}
                  </h3>
                  <p class="mt-0.5 text-[10.5px] text-fg-faint">{shelf.subtitle}</p>
                </div>
                <span class="shrink-0 text-[10px] text-fg-faint">{shelf.items.length} shown</span>
              </div>

              {#if sourceMode === 'sectioned'}
                <div class="space-y-5">
                  {#each SOURCES as source (source)}
                    {@const sourceItems = shelf.items.filter((item) => item.source === source)}
                    {#if sourceItems.length > 0}
                      <div>
                        <div class="mb-2 flex items-center gap-2">
                          <span class="text-[10.5px] font-medium text-fg-muted">{source}</span>
                          <span class="h-px flex-1 bg-border"></span>
                          <span class="text-[9.5px] text-fg-faint">{sourceItems.length}</span>
                        </div>
                        {@render CardGrid(sourceItems, shelf.key)}
                      </div>
                    {/if}
                  {/each}
                </div>
              {:else}
                {@render CardGrid(shelf.items, shelf.key)}
              {/if}
            </section>
          {/if}
        {/each}
      {/if}
    </div>
  </div>
</section>
