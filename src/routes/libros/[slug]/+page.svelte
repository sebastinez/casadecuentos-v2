<script lang="ts">
	import type { PageData } from './$types';
	import { t, localizedField } from '#lib/i18n/index.ts';
	import { cart } from '#lib/cart/cart.svelte.ts';
	import AddToCartButton from '#lib/components/AddToCartButton.svelte';

	let { data }: { data: PageData } = $props();

	const locale = $derived(data.locale);
	const priceFmt = new Intl.NumberFormat('de-CH', { style: 'currency', currency: 'CHF' });

	const book = $derived(data.book);
	const description = $derived(localizedField(book, 'description', locale));

	// How many more can still be added: catalog stock minus what's already in the
	// cart. Drives the stepper's ceiling so a shopper can't queue more than exists
	// across repeated adds; the button itself disables when this hits 0.
	const remaining = $derived(Math.max(0, book.stock - cart.qtyOf(book.id)));

	// Chosen quantity to add (this many *more*). Kept within `remaining` so the
	// stepper and the add button never disagree about what's addable.
	let qty = $state(1);
	$effect(() => {
		if (qty > remaining) qty = Math.max(1, remaining);
	});

	// Plain-text excerpt of the HTML blurb for the <meta>/OG description.
	const metaDescription = $derived(
		description
			.replace(/<[^>]*>/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 200)
	);

	// Bibliographic rows; only those with a value render. Genre/publisher/
	// language come from the expanded relations.
	const details = $derived(
		[
			{ label: t('book.author', locale), value: book.author },
			{ label: t('book.illustrator', locale), value: book.illustrator },
			{ label: t('book.publisher', locale), value: book.expand?.publisher?.name },
			{ label: t('book.year', locale), value: book.publication_year || '' },
			{
				label: t('book.language', locale),
				value: book.expand?.language ? localizedField(book.expand.language, 'name', locale) : ''
			},
			{
				label: t('book.genre', locale),
				value: book.expand?.genre ? localizedField(book.expand.genre, 'name', locale) : ''
			},
			{
				label: t('book.ageBand', locale),
				value: book.age_band ? t(`age.${book.age_band}`, locale) : ''
			},
			{ label: t('book.format', locale), value: localizedField(book, 'format', locale) },
			{ label: t('book.pages', locale), value: book.page_count || '' },
			{ label: t('book.size', locale), value: book.book_size },
			{ label: t('book.isbn', locale), value: book.ISBN }
		].filter((row) => row.value !== '' && row.value != null)
	);
</script>

<svelte:head>
	<title>{book.title} — {t('site.name', locale)}</title>
	<meta name="description" content={metaDescription} />
	<link rel="canonical" href={data.canonicalUrl} />
	{#each data.alternates as alt (alt.locale)}
		<link rel="alternate" hreflang={alt.locale} href={alt.url} />
	{/each}
	<meta property="og:type" content="product" />
	<meta property="og:title" content={book.title} />
	<meta property="og:description" content={metaDescription} />
	<meta property="og:url" content={data.canonicalUrl} />
	{#if data.ogImageUrl}
		<meta property="og:image" content={data.ogImageUrl} />
	{/if}
	<meta name="twitter:card" content={data.ogImageUrl ? 'summary_large_image' : 'summary'} />
	<meta name="twitter:title" content={book.title} />
	<meta name="twitter:description" content={metaDescription} />
	{#if data.ogImageUrl}
		<meta name="twitter:image" content={data.ogImageUrl} />
	{/if}
</svelte:head>

<article class="grid grid-cols-1 gap-8 md:grid-cols-2">
	<div>
		{#if data.coverUrl}
			<img
				src={data.coverUrl}
				alt="{t('book.coverAlt', locale)} {book.title}"
				fetchpriority="high"
				decoding="async"
				class="w-full rounded-lg border border-gray-200 object-contain"
			/>
		{:else}
			<div
				class="flex aspect-3/4 w-full items-center justify-center rounded-lg border border-dashed border-gray-300 bg-gray-50 text-sm text-gray-400"
			>
				{t('site.name', locale)}
			</div>
		{/if}
	</div>

	<div class="flex flex-col">
		<h1 class="text-2xl font-semibold">{book.title}</h1>
		{#if book.author}
			<p class="mt-1 text-gray-600">{book.author}</p>
		{/if}

		<p class="mt-4 text-xl font-semibold text-terracotta-700">{priceFmt.format(book.price)}</p>

		<div class="mt-4 flex items-center gap-3">
			{#if remaining > 0}
				<div class="flex items-center gap-1" role="group" aria-label={t('cart.quantity', locale)}>
					<button
						type="button"
						onclick={() => (qty = Math.max(1, qty - 1))}
						disabled={qty <= 1}
						aria-label={t('cart.decrease', locale)}
						class="h-10 w-10 rounded-md border border-gray-300 text-lg leading-none hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
					>
						−
					</button>
					<span class="w-8 text-center text-sm tabular-nums">{qty}</span>
					<button
						type="button"
						onclick={() => (qty = Math.min(remaining, qty + 1))}
						disabled={qty >= remaining}
						aria-label={t('cart.increase', locale)}
						class="h-10 w-10 rounded-md border border-gray-300 text-lg leading-none hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
					>
						+
					</button>
				</div>
			{/if}
			<AddToCartButton book={{ id: book.id, stock: book.stock }} {qty} />
		</div>

		{#if description}
			<section class="mt-8">
				<h2 class="mb-2 text-lg font-medium">{t('book.description', locale)}</h2>
				<!-- Owner-authored blurb from the PocketBase `editor` field. Writes are
				     superuser-only (no public create/update rule on `books`), so this is
				     trusted content, not user input — {@html} is safe here. -->
				<!-- eslint-disable-next-line svelte/no-at-html-tags -->
				<div class="prose prose-sm max-w-none">{@html description}</div>
			</section>
		{/if}

		{#if details.length > 0}
			<section class="mt-8">
				<h2 class="mb-2 text-lg font-medium">{t('book.details', locale)}</h2>
				<dl class="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
					{#each details as row (row.label)}
						<div class="flex justify-between gap-4 border-b border-gray-100 py-1">
							<dt class="text-gray-500">{row.label}</dt>
							<dd class="text-right font-medium">{row.value}</dd>
						</div>
					{/each}
				</dl>
			</section>
		{/if}
	</div>
</article>
