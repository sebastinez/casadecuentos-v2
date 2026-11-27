import { defineEnvVars } from '@sveltejs/kit/env';

// All optional at startup on purpose: local dev runs without Stripe/Resend/PB-admin
// credentials, and each consumer throws a clear "X is not set" error (or falls back
// to a dev stub) at the point of use.
export const variables = defineEnvVars({
	RESEND_FULL_API_KEY: { schema: (input) => input },
	RESEND_AUDIENCE_ID: { schema: (input) => input },
	POCKETBASE_URL: { schema: (input) => input },
	POCKETBASE_ADMIN_EMAIL: { schema: (input) => input },
	POCKETBASE_ADMIN_PASSWORD: { schema: (input) => input },
	RESEND_API_KEY: { schema: (input) => input },
	MAIL_FROM: { schema: (input) => input },
	STRIPE_SECRET_KEY: { schema: (input) => input },
	STRIPE_WEBHOOK_SECRET: { schema: (input) => input }
});
