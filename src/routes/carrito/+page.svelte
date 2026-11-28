<script lang="ts">
	import { onMount } from 'svelte';
	import { cart } from '#lib/cart/cart.svelte.ts';
	import type { CartBook } from '#lib/server/catalog.ts';
	import { shippingCost, totalWeightGrams, type Urgency } from '#lib/shipping.ts';
	import {
		emptyShippingAddress,
		validateShippingAddress,
		MAX_ADDRESS_FIELD_LENGTH,
		type ShippingAddressField
	} from '#lib/shipping-address.ts';
	import { t, localizeHref } from '#lib/i18n/index.ts';
	import { formatPublishedDate } from '#lib/datetime.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const locale = $derived(data.locale);
	const priceFmt = new Intl.NumberFormat('de-CH', { style: 'currency', currency: 'CHF' });

	// The cart is client-only (localStorage), so the server renders no contents;
	// we mirror that until mount, then reveal the real cart — avoiding a hydration
	// mismatch between the empty server render and the populated client render.
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	// Per-id display detail, fetched fresh from the server (the cart stores only
	// id + qty). `requested` tracks ids we've already asked for so the effect
	// neither refetches nor loops on ids that resolve to nothing. Deliberately a
	// plain (non-reactive) array — it's a fetch-dedupe guard, not UI state, and
	// must not itself re-trigger the effect.
	let details = $state<Record<string, CartBook>>({});
	let loadError = $state(false);
	const requested: string[] = [];

	$effect(() => {
		const missing = cart.items.map((item) => item.id).filter((id) => !requested.includes(id));
		if (missing.length === 0) return;
		requested.push(...missing);

		fetch(`/api/carrito?ids=${missing.map(encodeURIComponent).join(',')}`)
			.then((res) => {
				if (!res.ok) throw new Error(String(res.status));
				return res.json() as Promise<CartBook[]>;
			})
			.then((books) => {
				const next = { ...details };
				for (const book of books) next[book.id] = book;
				details = next;
				// Ids that resolved to no book are stale (deleted in the catalog) —
				// drop them from the cart so the view and the count stay honest.
				const resolved = new Set(books.map((b) => b.id));
				for (const id of missing) {
					if (!resolved.has(id)) cart.remove(id);
				}
			})
			.catch(() => {
				loadError = true;
			});
	});

	// Render order + quantities come from the cart; detail is looked up by id.
	// Lines whose detail hasn't resolved yet are held back until it arrives.
	const lines = $derived(
		cart.items
			.map((item) => ({ item, book: details[item.id] }))
			.filter((line): line is { item: (typeof cart.items)[number]; book: CartBook } => !!line.book)
	);

	const subtotal = $derived(lines.reduce((sum, { item, book }) => sum + book.price * item.qty, 0));

	// Chosen delivery speed (cheapest tier by default). The customer picks it here;
	// checkout recomputes the cost server-side from the authoritative rate table.
	let urgency = $state<Urgency>('economy');

	// Total shipping weight of the cart, in grams (a book with no weight set adds
	// 0). Drives the tiered shipping cost below.
	const weightGrams = $derived(
		totalWeightGrams(
			lines.map(({ item, book }) => ({ weightGrams: book.weightGrams, qty: item.qty }))
		)
	);

	// Shipping cost for the current weight + urgency, resolved against the rate
	// table loaded on the server. `null` when the table is empty/misconfigured —
	// the UI then shows "calculated at checkout" instead of a wrong 0.
	const shipping = $derived.by(() => {
		try {
			return shippingCost(weightGrams, data.shippingRates, urgency);
		} catch {
			return null;
		}
	});

	const grandTotal = $derived(subtotal + (shipping ?? 0));

	// Delivery address, collected here rather than on Stripe's hosted page: an
	// order is never created without an address we can ship to, and the customer
	// fixes problems before paying, not after.
	let address = $state(emptyShippingAddress());

	// The same pure rules the BFF enforces (`#lib/shipping-address.ts`) — this is only
	// the live feedback; the server re-validates and has the last word.
	const addressErrors = $derived(validateShippingAddress(address));

	// Which errors are *shown*: a field's own once the customer has left it, and
	// all of them once they've tried to pay. Nobody gets scolded for a field they
	// haven't reached yet.
	let touched = $state<Partial<Record<ShippingAddressField, boolean>>>({});
	let attemptedCheckout = $state(false);
	const shownErrors = $derived(
		addressErrors.filter((field) => attemptedCheckout || touched[field])
	);

	// The form's inputs, in render order. Driven from data so all five share one
	// set of behaviours (autofill token, error wiring, length cap) instead of five
	// near-identical blocks. `country` isn't here: v1 ships inside Switzerland only.
	const ADDRESS_INPUTS: {
		key: ShippingAddressField;
		// The DOM autofill token type, so a typo can't silently disable autofill.
		autocomplete: AutoFill;
		wide: boolean;
		numeric?: boolean;
	}[] = [
		{ key: 'name', autocomplete: 'name', wide: true },
		{ key: 'line1', autocomplete: 'address-line1', wide: true },
		{ key: 'line2', autocomplete: 'address-line2', wide: true },
		{ key: 'postalCode', autocomplete: 'postal-code', wide: false, numeric: true },
		{ key: 'city', autocomplete: 'address-level2', wide: false }
	];

	// Checkout initiation. Posts the cart's ids + quantities + delivery address to
	// the BFF, which builds a server-authoritative order + Stripe session and
	// returns the hosted Checkout URL to redirect to. Prices are never sent — the
	// server reads them.
	let checkingOut = $state(false);
	let checkoutError = $state('');

	async function checkout() {
		// Gate on the address before anything else: reveal every outstanding error
		// and put the cursor in the first one, rather than bouncing off the server.
		attemptedCheckout = true;
		if (addressErrors.length > 0) {
			checkoutError = t('cart.address.incomplete', locale);
			document.getElementById(`addr-${addressErrors[0]}`)?.focus();
			return;
		}

		checkingOut = true;
		checkoutError = '';
		try {
			const res = await fetch('/api/checkout', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ items: cart.items, urgency, address })
			});
			if (!res.ok) {
				const data = await res.json().catch(() => ({}));
				// `invalid_address` means our own validation and the server's disagreed
				// (a stale page, or a tampered body) — show the address message so the
				// customer is pointed at the form, not at a generic failure.
				checkoutError =
					data?.message === 'out_of_stock'
						? t('cart.outOfStockError', locale)
						: data?.message === 'invalid_address'
							? t('cart.address.incomplete', locale)
							: t('cart.checkoutError', locale);
				return;
			}
			const { url } = (await res.json()) as { url: string };
			window.location.href = url;
		} catch {
			checkoutError = t('cart.checkoutError', locale);
		} finally {
			checkingOut = false;
		}
	}
</script>

<svelte:head>
	<title>{t('cart.heading', locale)} — {t('site.name', locale)}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<h1 class="mb-6 text-2xl font-semibold">{t('cart.heading', locale)}</h1>

{#if !mounted}
	<p class="text-gray-500">{t('cart.loading', locale)}</p>
{:else if loadError}
	<p class="text-red-600">{t('cart.error', locale)}</p>
{:else if cart.items.length === 0}
	<p class="text-gray-600">{t('cart.empty', locale)}</p>
	<a
		href={localizeHref('/libros', locale)}
		class="mt-3 inline-block text-sm text-gray-700 hover:underline"
	>
		{t('cart.browse', locale)}
	</a>
{:else}
	<ul class="divide-y divide-gray-100 border-y border-gray-100">
		{#each lines as { item, book } (item.id)}
			<li class="flex items-center gap-4 py-4">
				<a href={localizeHref(`/libros/${book.slug}`, locale)} class="shrink-0">
					{#if book.cover}
						<img
							src={book.cover}
							alt=""
							width="56"
							height="56"
							class="h-14 w-14 rounded object-cover"
						/>
					{:else}
						<span class="block h-14 w-14 rounded bg-gray-100"></span>
					{/if}
				</a>

				<div class="min-w-0 flex-1">
					<a
						href={localizeHref(`/libros/${book.slug}`, locale)}
						class="block truncate font-medium hover:underline"
					>
						{book.title}
					</a>
					<p class="text-sm text-gray-500">{priceFmt.format(book.price)}</p>
				</div>

				<div class="flex items-center gap-1" role="group" aria-label={t('cart.quantity', locale)}>
					<button
						type="button"
						onclick={() => cart.setQty(item.id, item.qty - 1)}
						aria-label={t('cart.decrease', locale)}
						class="h-8 w-8 rounded-md border border-gray-300 text-lg leading-none hover:bg-gray-50"
					>
						−
					</button>
					<span class="w-8 text-center text-sm tabular-nums">{item.qty}</span>
					<button
						type="button"
						onclick={() => cart.setQty(item.id, Math.min(book.stock, item.qty + 1))}
						disabled={item.qty >= book.stock}
						aria-label={t('cart.increase', locale)}
						class="h-8 w-8 rounded-md border border-gray-300 text-lg leading-none hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
					>
						+
					</button>
				</div>

				<div class="w-20 text-right text-sm font-medium tabular-nums">
					{priceFmt.format(book.price * item.qty)}
				</div>

				<button
					type="button"
					onclick={() => cart.remove(item.id)}
					class="text-sm text-gray-500 hover:text-red-600 hover:underline"
				>
					{t('cart.remove', locale)}
				</button>
			</li>
		{/each}
	</ul>

	<div class="mt-6 flex justify-end">
		<button
			type="button"
			onclick={() => cart.clear()}
			class="text-sm text-gray-600 hover:text-red-600 hover:underline"
		>
			{t('cart.clear', locale)}
		</button>
	</div>

	<!-- Delivery address: validated here, before payment. -->
	<fieldset class="mt-6 border-t border-gray-100 pt-4">
		<legend class="text-sm font-medium text-gray-700">{t('cart.address.heading', locale)}</legend>
		<p class="mt-1 mb-3 text-xs text-gray-500">{t('cart.address.intro', locale)}</p>

		<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
			{#each ADDRESS_INPUTS as field (field.key)}
				{@const invalid = shownErrors.includes(field.key)}
				<label class="flex flex-col gap-1 text-sm {field.wide ? 'sm:col-span-2' : ''}">
					<span class="text-gray-500">{t(`cart.address.${field.key}`, locale)}</span>
					<input
						id={`addr-${field.key}`}
						type="text"
						bind:value={address[field.key]}
						autocomplete={field.autocomplete}
						inputmode={field.numeric ? 'numeric' : undefined}
						maxlength={MAX_ADDRESS_FIELD_LENGTH}
						aria-invalid={invalid ? 'true' : undefined}
						aria-describedby={invalid ? `addr-${field.key}-error` : undefined}
						onblur={() => (touched = { ...touched, [field.key]: true })}
						class="rounded-md border px-3 py-2 {invalid ? 'border-red-400' : 'border-gray-300'}"
					/>
					{#if invalid}
						<p id={`addr-${field.key}-error`} class="text-xs text-red-600">
							{t(`cart.address.invalid.${field.key}`, locale)}
						</p>
					{/if}
				</label>
			{/each}

			<!-- Country is fixed (Swiss Post rate table), so it is shown, not asked. -->
			<div class="flex flex-col gap-1 text-sm sm:col-span-2">
				<span class="text-gray-500">{t('cart.address.country', locale)}</span>
				<p class="rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-gray-600">
					{t('cart.address.countryValue', locale)}
				</p>
			</div>
		</div>
	</fieldset>

	<!-- Delivery speed: the customer picks a tier; shipping recomputes live. -->
	<fieldset class="mt-6 border-t border-gray-100 pt-4">
		<legend class="mb-2 text-sm font-medium text-gray-700">
			{t('cart.deliverySpeed', locale)}
		</legend>
		{#if data.deliveriesPausedUntil}
			<!-- Owner-set pause (settings.debounce_deliveries): orders still go through,
			     but won't ship before this date — say so before the customer pays. -->
			<p
				role="note"
				class="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
			>
				{t('cart.delivery.paused', locale).replace(
					'{date}',
					formatPublishedDate(data.deliveriesPausedUntil, locale)
				)}
			</p>
		{/if}
		<div class="flex flex-col gap-2">
			<label class="flex items-center gap-2 text-sm">
				<input
					type="radio"
					name="urgency"
					value="economy"
					bind:group={urgency}
					class="accent-terracotta-600"
				/>
				{t('cart.delivery.economy', locale)}
			</label>
			<label class="flex items-center gap-2 text-sm">
				<input
					type="radio"
					name="urgency"
					value="priority"
					bind:group={urgency}
					class="accent-terracotta-600"
				/>
				{t('cart.delivery.priority', locale)}
			</label>
		</div>
	</fieldset>

	<!-- Order summary: subtotal + shipping = total. -->
	<dl class="mt-6 ml-auto max-w-xs space-y-1 text-sm">
		<div class="flex justify-between">
			<dt class="text-gray-600">{t('cart.subtotal', locale)}</dt>
			<dd class="tabular-nums">{priceFmt.format(subtotal)}</dd>
		</div>
		<div class="flex justify-between">
			<dt class="text-gray-600">{t('cart.shipping', locale)}</dt>
			<dd class="tabular-nums">
				{#if shipping === null}
					<span class="text-gray-500">{t('cart.shippingUnavailable', locale)}</span>
				{:else}
					{priceFmt.format(shipping)}
				{/if}
			</dd>
		</div>
		<div class="flex justify-between border-t border-gray-100 pt-1 text-base font-semibold">
			<dt>{t('cart.total', locale)}</dt>
			<dd class="tabular-nums">{priceFmt.format(grandTotal)}</dd>
		</div>
	</dl>

	<div class="mt-6 flex flex-col items-end gap-1">
		<button
			type="button"
			onclick={checkout}
			disabled={checkingOut}
			class="rounded-md bg-terracotta-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-terracotta-700 disabled:cursor-not-allowed disabled:bg-terracotta-200"
		>
			{checkingOut ? t('cart.checkingOut', locale) : t('cart.checkout', locale)}
		</button>
		{#if checkoutError}
			<p class="text-sm text-red-600">{checkoutError}</p>
		{/if}
	</div>
{/if}
