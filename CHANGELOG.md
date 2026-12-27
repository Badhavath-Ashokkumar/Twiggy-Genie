# Changelog

## Twiggy Genie — enhanced demo build

- Added a profile-aware food discovery API using the existing dietary and allergen safety rules.
- Added browser discovery cards, search, vegetarian and under-₹200 filters, illustrative food imagery, and quick add-to-cart.
- Added a direct cart-add endpoint that still uses the existing cart validation and budget checks.
- Added a non-secret runtime status endpoint and clearer AI configuration/provider error messages.
- Added fictional sample restaurant and dish JSON files matching the existing dataset loader.
- Improved responsive layout, accessibility labels, empty/loading states, and Windows npm script invocation.
- Expanded documentation of demo boundaries and dataset activation.

## Limitations retained intentionally

- The catalogue data and images are illustrative; no real restaurant integrations are included.
- Order placement, delivery progression and tracking remain simulated.
- No payment gateway, live delivery partner, GPS tracking, or production deployment secrets are bundled.
