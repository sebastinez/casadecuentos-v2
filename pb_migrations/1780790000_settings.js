/// <reference path="../pb_data/types.d.ts" />

// Store-wide settings — the `settings` collection.
// A single-row collection: each setting is a typed field on that one row (rather
// than generic key/value rows), so the admin gets a proper date picker etc. and
// the app reads it with one `getFirstListItem`. Add new settings as new fields.
//
// - `debounce_deliveries` (date, optional): while set to a future date, the cart
//   warns that new orders won't ship until that day (holidays, store closed).
//   Leave empty for normal delivery.
//
// Read is PUBLIC (listRule/viewRule = ""): the cart page reads it via the public
// PocketBase. Writes are admin-only — the owner edits the one row in the admin.
// Create/delete are also admin-only so the "single row" stays single.
migrate(
	(app) => {
		const collection = new Collection({
			type: 'base',
			name: 'settings',
			listRule: '',
			viewRule: '',
			createRule: null,
			updateRule: null,
			deleteRule: null,
			fields: [
				{ name: 'debounce_deliveries', type: 'date' },
				{ name: 'created', type: 'autodate', onCreate: true },
				{ name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
			]
		});

		app.save(collection);

		// Seed the single settings row, everything unset.
		app.save(new Record(collection, {}));
	},
	(app) => {
		const collection = app.findCollectionByNameOrId('settings');
		app.delete(collection);
	}
);
