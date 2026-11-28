import type { PageServerLoad } from './$types';
import { createPocketBase } from '#lib/server/pocketbase.ts';
import type { ShippingRate, Urgency } from '#lib/shipping.ts';
import { zurichToday } from '#lib/datetime.ts';

// The cart itself is client-only (localStorage), but the shipping rate table is
// public config, so it's loaded once here on page load and handed to the cart
// page. The page recomputes the shipping cost client-side as the customer toggles
// urgency / changes quantities — no round-trip per change. `createPocketBase` is
// the public (non-admin) client; `shipping_rates` is publicly listable.
export const load: PageServerLoad = async () => {
	const pb = createPocketBase();
	const [rows, settings] = await Promise.all([
		pb
			.collection('shipping_rates')
			.getFullList<{ max_weight: number; cost_in_chf: number; urgency: Urgency }>({
				sort: 'urgency,max_weight'
			}),
		// Single-row store settings. A missing row/collection must never break the
		// cart — it just means "no settings", i.e. normal delivery.
		pb
			.collection('settings')
			.getFirstListItem<{ debounce_deliveries: string }>('')
			.catch(() => null)
	]);

	const shippingRates: ShippingRate[] = rows.map((r) => ({
		maxWeight: r.max_weight,
		cost: r.cost_in_chf,
		urgency: r.urgency
	}));

	// Deliveries paused until this Zurich civil day (`YYYY-MM-DD`), or `null`. A
	// date already in the past is treated as unset, so a forgotten value doesn't
	// keep warning customers after the store has reopened.
	const day = settings?.debounce_deliveries?.slice(0, 10) ?? '';
	const deliveriesPausedUntil =
		/^\d{4}-\d{2}-\d{2}$/.test(day) && day >= zurichToday() ? day : null;

	return { shippingRates, deliveriesPausedUntil };
};
