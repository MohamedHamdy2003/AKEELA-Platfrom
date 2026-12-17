# AKEELA — API Features

Build features in the order below. Routes use the `/api/v1` prefix, omitted from the tables.

## Implementation Status

Features 01-17 are implemented. Docker/Caddy and CI/CD are deployed on Hostinger; public HTTPS is verified. See [STATUS](docs/STATUS.md) for deployment evidence and remaining setup. Backups, OpenAPI, image cleanup and the future Admin delivery-fee API are not implemented.

## Common Rules

- Roles: `Customer`, `Restaurant`, `Delivery_Company`, `Admin`.
- Require an active, email-verified login except for public auth, public menu and health routes. Refresh uses a valid refresh token, not an access JWT.
- Check role and record ownership on the server. Never trust an owner ID sent by the client.
- `/customer/*` routes are for the signed-in Customer; get the customer ID from the verified JWT, not a route parameter. `/me` and `/me/password` are shared account routes for all roles.
- Validate input. Use pagination for lists and one clear response/error format.
- Use `is_active` to disable catalog records. Keep order history unchanged.
- Follow the keys, checks, and transactions in `AKEELA-DB-Design.md`.
- This plan covers the current database scope. Payments, reviews, notifications, and driver login are outside this version.

## 01. Authentication and My Profile

**Rules**

- All BIGINT IDs are returned and accepted as decimal strings. Registration requires `full_name`, `email`, `password`, and `phone`. Map `phone` to `Users.phone_number`.
- Customer registration creates a Customer and its profile. Restaurant registration creates a Restaurant and its profile with `activation_status = Pending`. Create both in one transaction. Email and phone must be unique. Public registration cannot create Admin or Delivery_Company accounts.
- Passwords are 8–128 characters with at least one letter and one digit; phones use international `+` format. Restaurant registration requires title, address, coordinates, and opening/closing times; description and image URL are optional.
- Login uses email and password. Verify only the email by OTP; no phone OTP is required.
- Send the email OTP after registration. Keep `email_verified_at` NULL until verification succeeds. Do not issue login tokens before email verification.
- Use short-lived JWT access tokens and rotating refresh tokens. Check token signature, expiry, issuer, audience, account activity, verified email, and session revocation on protected requests.
- Logout revokes the current session; password changes and resets revoke all sessions. Never return password hashes or saved token/OTP hashes.
- Approved defaults: access JWT 15 minutes, refresh session 30 days, OTP 6 digits for 10 minutes with 5 attempts and a 60-second resend cooldown. Limits and lifetimes are configurable. SMTP is configured through environment variables; local development uses Mailpit.
- Email verification and password reset use separate OTP purposes. Codes expire, work once, and have attempt limits. Resending replaces the previous code and has a cooldown; rate-limit requests by account and IP.
- Store only protected OTP hashes and refresh-token hashes. Do not put codes in logs or API responses.
- Forgot-password sends a password-reset OTP to the account email. Reset-password requires `email`, `otp`, and `new_password`; verify and consume the OTP in the same transaction as the password update.
- Forgot-password and resend endpoints return a general response whether the email exists or not.
- Profile updates (`PATCH /me`) update only `full_name` and `phone` and cannot change role, account activity, restaurant activation status, email, or verification fields. Email changes need a separate verified flow later. Phone updates require uniqueness, not OTP. Customer avatars are managed via `PUT /customer/avatar` and `DELETE /customer/avatar`.
- `PATCH /me/password` returns `401 INVALID_CURRENT_PASSWORD` when `current_password` is incorrect (leaving the active session intact).
- Customer account deletion is available both authenticated (`DELETE /me`) and via public credentials (`POST /auth/delete-account`, used by `/account-deletion` and supporting unverified accounts without creating a session). Both block with `409 ACTIVE_ORDER_EXISTS` if any order is `Pending`, `Accepted`, or `Picked_Up`.

| Method | Route | Purpose |
|---|---|---|
| POST | `/auth/register` | Create an unverified customer with full name, email, password, and phone; send an email OTP. |
| POST | `/auth/register/restaurant` | Create an unverified restaurant owner and Pending restaurant profile; send an email OTP. |
| POST | `/auth/verify-email` | Verify `email` and `otp`, then set `email_verified_at`. The user can log in afterward. |
| POST | `/auth/resend-verification` | Send a new email-verification OTP, subject to cooldown and limits. |
| POST | `/auth/login` | Check email and password; issue tokens only for an active, verified account. |
| POST | `/auth/refresh` | Rotate a valid refresh token and issue a new JWT access token. |
| POST | `/auth/logout` | Revoke the current login session and its refresh token. |
| POST | `/auth/forgot-password` | Request a password-reset OTP by email. |
| POST | `/auth/reset-password` | Check email and reset OTP, save the new password hash, consume the code, and revoke all sessions. |
| GET | `/me` | Return shared account data and the matching role profile. |
| PATCH | `/me` | Update allowed account fields (`full_name` and `phone`). |
| PATCH | `/me/password` | Check the current password, save the new password hash, and revoke all sessions. |
| DELETE | `/me` | Permanently delete the signed-in Customer account after confirming the current password (blocks if active orders exist; hard-deletes accounts with no orders or anonymizes PII while preserving historical order snapshots). |
| POST | `/auth/delete-account` | Permanently delete a Customer account using `email` and `password` credentials without a login token (supports unverified Customer accounts; backs `/account-deletion`). |

## 02. Admin — Accounts

**Rules**

- Admin only. Create the only Admin through the CLI, not public registration.
- Create each account and matching profile in one transaction. Email is required for all roles; restaurant and company accounts verify email before login. The trusted Admin CLI provisions a verified account by default; ADMIN_VERIFIED=false requires normal OTP verification.
- Do not allow direct role changes. Keep existing orders when disabling an account. In the current single-company version, Delivery_Company accounts cannot be disabled.
- Allow exactly one Admin, created through the CLI only. Do not disable it or create Admin accounts through the API.
- Restaurants register themselves. Admin reviews Pending restaurants and may set their activation status to Active or Suspended; a Suspended restaurant may be reactivated.
- Activation is separate from email verification and account login activity. Activation never bypasses those checks.

| Method | Route | Purpose |
|---|---|---|
| GET | `/admin/users` | List accounts; filter by role or activity. |
| GET | `/admin/users/{user_id}` | Read an account and its profile. |
| POST | `/admin/users` | Create a Delivery_Company account and profile. |
| PATCH | `/admin/users/{user_id}/activity` | Enable or disable login for an account. |
| GET | `/admin/restaurants` | List restaurant owners and profiles; filter by activation status for review. |
| PATCH | `/admin/restaurants/{rest_id}/activation` | Activate, suspend, or reactivate a restaurant. |
| GET | `/admin/restaurants/{rest_id}/password` | Reveal the AES-256-GCM encrypted portal password for a restaurant account (Admin only, `Cache-Control: no-store`). |

## 03. Customer Addresses

**Rules**

- Customer only; read and change only the customer's own addresses.
- Each customer may save at most 2 addresses. Allow at most one default address.
- Validate full address and coordinates. Changing the default is one transaction. Address changes never change old orders.
- During cart quote and order checkout, customers can select one of their saved addresses or provide a one-time delivery address and coordinates without saving it into customer addresses.

| Method | Route | Purpose |
|---|---|---|
| GET | `/customer/addresses` | List saved addresses. |
| POST | `/customer/addresses` | Save an address. |
| PATCH | `/customer/addresses/{address_id}` | Update an owned address. |
| PUT | `/customer/addresses/{address_id}/default` | Make an owned address the default. |
| DELETE | `/customer/addresses/{address_id}` | Remove an owned saved address. |

## 04. Restaurant Profile

**Rules**

- Restaurant only; manage the restaurant linked to the signed-in account.
- After email verification, Pending and Suspended owners may authenticate and read `/me`, `/restaurant/profile`, and `/restaurant/dashboard`. Block all edits, including restaurant profile and shared account edits, until Active. Password security flows remain available. Dashboard shows activation status and `can_manage`.
- Block all operational restaurant business APIs until activation is Active, including catalog reads/writes and order handling. Return `403 RESTAURANT_NOT_ACTIVE`. Authentication, logout, and password flows remain available. Shared profile edits (`PATCH /me`) are blocked too while the restaurant is not Active.
- Only Admin can change `activation_status`; restaurant profile updates cannot change it. Check the current database value on every business request, including existing JWT sessions.
- Suspension immediately hides the restaurant and its menu and blocks new cart additions, quotes, checkout, and restaurant order handling. Existing orders stay saved; assigned delivery companies can finish delivery and Admin can handle eligible failures. No automatic cancellation or refund is assumed.
- Allow updates to title, description, mobile image URL, pickup address, coordinates, opening hours, and `is_active`.
- Apply the opening-hour and coordinate rules in the database design.

| Method | Route | Purpose |
|---|---|---|
| GET | `/restaurant/profile` | Read the restaurant's own profile, including activation status. |
| GET | `/restaurant/dashboard` | Read account activation status and whether restaurant management is allowed. |
| PATCH | `/restaurant/profile` | Update restaurant details and service activity. |

## 05. Categories

**Rules**

- Restaurant only; manage only its own categories.
- Category titles must be unique within the restaurant. Creating a category automatically assigns the next sequential `display_order` (`1..N`).
- Editing `display_order` atomically swaps positions with the existing owned category at that target position (rejecting non-existent target orders).
- Categories may be deleted only when they contain zero products (`409 CONFLICT` otherwise); deleting compacts remaining orders to `1..N`.

| Method | Route | Purpose |
|---|---|---|
| GET | `/restaurant/categories` | List owned categories, including inactive ones and product counts. |
| POST | `/restaurant/categories` | Create a menu category with automatic sequential display order. |
| PATCH | `/restaurant/categories/{cat_id}` | Update title, activity, or swap display order with an existing category. |
| DELETE | `/restaurant/categories/{cat_id}` | Delete an empty owned category and compact display orders. |

## 06. Products

**Rules**

- Restaurant only; the product and optional category must belong to its restaurant.
- Product names must be unique within the same restaurant and category (normalized for case, extra whitespace, and Arabic letter/diacritic variants); creating, renaming, moving, or linking a product with a conflicting name in that category returns `409 CONFLICT`. The same product name is allowed in different categories or different restaurants.
- Products may be unlinked (`cat_id: null`), placing them in the unlinked/inactive pool (`is_active = false`). Unlinked products cannot be activated until linked to a category; linking an unlinked product auto-activates it unless `is_active: false` is explicitly supplied.
- Only unlinked products (`cat_id: null`) may be permanently deleted (`409 CONFLICT` while linked). Deleting cascades cart items and product-addon links, auto-deactivates any addon left with zero active links, and preserves historical order snapshots (`order_items.prod_id` set to `NULL`).
- Validate price. Price and name edits must not change saved order snapshots.

| Method | Route | Purpose |
|---|---|---|
| GET | `/restaurant/products` | List owned products; optionally filter by category, unlinked status, or product name search. |
| GET | `/restaurant/products/{prod_id}` | Read product details for editing. |
| POST | `/restaurant/products` | Create a product in an owned category or as an unlinked inactive product. |
| PATCH | `/restaurant/products/{prod_id}` | Update product details, price, category link (or unlink with null), or activity. |
| DELETE | `/restaurant/products/{prod_id}` | Permanently delete an unlinked owned product. |

## 07. Addons and Product Links

**Rules**

- Only the owning Restaurant user manages addons, addon scopes, and links.
- Addons support three smart scopes:
  - `all`: applies automatically to every active categorized product in the restaurant.
  - `categories`: applies to all current and future products inside the owned categories supplied via `category_ids`.
  - `products` (default when `scope` is omitted): applies only to specific owned products linked via `product_ids` or `PUT /restaurant/products/{prod_id}/addons/{addon_id}`.
- Addons created with an active scope (`all`, or `categories`/`products` with at least one owned target) default to `is_active = true`; unscoped addons start `is_active = false` and cannot be activated until linked, auto-activating when given their first target and auto-deactivating if their last linked category/product is removed.
- Owned addons may be permanently deleted directly (`DELETE /restaurant/addons/{addon_id}`), cleaning open cart items that selected them, cascading scope links, and preserving historical order item addon snapshots (`order_item_addons.addon_id` set to `NULL`). Customers transparently receive all eligible active addons on `GET /restaurants/{rest_id}/products/{prod_id}` and can only select eligible active addons in the cart.

| Method | Route | Purpose |
|---|---|---|
| GET | `/restaurant/addons` | List owned addons; optionally filter by scope or link readiness. |
| POST | `/restaurant/addons` | Create an addon with smart scope (all products, selected categories, or specific products). |
| PATCH | `/restaurant/addons/{addon_id}` | Update addon name, price, scope/targets, or activity. |
| GET | `/restaurant/products/{prod_id}/addons` | List the product's addon links, including inactive links. |
| PUT | `/restaurant/products/{prod_id}/addons/{addon_id}` | Create a link or enable/disable an existing link. |
| DELETE | `/restaurant/addons/{addon_id}` | Permanently delete an owned addon while preserving historical order snapshots. |

## 08. Offers

**Rules**

- Restaurant only; manage only its own offers.
- Validate prices and calendar dates. Require Z or an explicit offset in offer timestamps. Sell only active offers within their sale window.
- Offers are separate sale items. They have no addons in this version.

| Method | Route | Purpose |
|---|---|---|
| GET | `/restaurant/offers` | List owned offers, including inactive and expired ones. |
| POST | `/restaurant/offers` | Create an offer. |
| PATCH | `/restaurant/offers/{offer_id}` | Update offer details, prices, dates, or activity. |
| DELETE | `/restaurant/offers/{offer_id}` | Permanently delete an owned offer while preserving historical order snapshots. |

## 09. Public Restaurant Menu

**Rules**

- No login required. Return public menu data only, never account credentials or private profile data.
- Hide restaurants whose activation status is not Active. Hide inactive restaurants/accounts, categories, products, addons, and links. Show offers only within their sale window.
- Return restaurant opening status. Being closed does not have to hide its menu.

| Method | Route | Purpose |
|---|---|---|
| GET | `/restaurants` | Browse active restaurants ranked by open status, menu availability, demand, reliability, loyalty, active offers, and freshness. |
| GET | `/restaurants/{rest_id}` | Read public restaurant details and opening hours. |
| GET | `/restaurants/{rest_id}/categories` | Read categories in display order. |
| GET | `/restaurants/{rest_id}/products` | Browse products; optionally filter by category. |
| GET | `/restaurants/{rest_id}/products/{prod_id}` | Read a product and its allowed active addons. |
| GET | `/restaurants/{rest_id}/offers` | Browse offers available for sale. |
| GET | `/restaurants/{rest_id}/offers/{offer_id}` | Read an available offer. |
| GET | `/search` | Search active restaurants, products, current offers, and categories. |
| GET | `/offers` | Browse active offers across all active restaurants ranked by demand, discount, freshness, urgency, and restaurant diversity. |

## 10. Delivery Company and Drivers

**Rules**

- Delivery_Company only; manage its own profile and drivers.
- Drivers have no login accounts. Use `is_active` to disable drivers. Delivery company service must remain active in this single-company version; reject creation or updates with `is_active=false`.
- Do not move a driver record linked to past orders to another company.

| Method | Route | Purpose |
|---|---|---|
| GET | `/delivery-company/profile` | Read the company's own profile. |
| PATCH | `/delivery-company/profile` | Update company contact details and service activity. |
| GET | `/delivery-company/drivers` | List the company's drivers. |
| POST | `/delivery-company/drivers` | Add a driver to the company. |
| PATCH | `/delivery-company/drivers/{driver_id}` | Update driver details or activity. |

## 11. Customer Cart

**Rules**

- Customer only; additions and edits require an Active restaurant activation status. Existing unavailable selections may still be viewed or removed. One cart for one restaurant. Confirm clearing it before switching restaurants.
- Do not add business caps on cart rows, addon count, or quantities. Validate PostgreSQL integer range and money overflow.
- Each item is one product or one offer. Keep separate rows for different addon choices.
- Addon quantity means total addon units for the item, not quantity per product.
- Set the full desired addon selection when updating an item; validate all links and quantities together.
- Read current prices from the catalog. Lock the parent cart during each write transaction.
- Removing cart data must not remove orders or history.

| Method | Route | Purpose |
|---|---|---|
| GET | `/customer/cart` | Read the cart, selected addons, and current calculated prices. Return an empty cart if none exists. |
| POST | `/customer/cart/items` | Add a product or offer, quantity, and chosen addons; create the cart if needed. |
| PATCH | `/customer/cart/items/{cart_item_id}` | Update quantity and addon choices for an owned item. |
| DELETE | `/customer/cart/items/{cart_item_id}` | Remove an item and its selected addons. |
| DELETE | `/customer/cart` | Clear the cart and its items. |
| POST | `/customer/cart/quote` | Validate the cart and selected address; return current item prices, addon prices, and delivery fee for review. |

## 12. Checkout and Customer Orders

**Rules**

- Customer only. Reject empty carts, invalid addresses, closed restaurants, restaurants without Active activation status, and unavailable choices. Customers may choose a saved address or provide a one-time delivery address without saving it.
- Do not accept checkout keys or store checkout request hashes. Successful checkout clears the cart atomically; no idempotent replay guarantee is provided.
- Calculate the current prices and EGP 30.00 general delivery fee at checkout and create the order directly. No quote token or previously reviewed total is required or compared. The quote endpoint is informational and does not reserve prices. Never trust client prices.
- Create the order, item/addon snapshots, and total, then clear the cart in one transaction.
- Customers may access only their own orders. History shows final states; active orders show the other states.
- Allow customer cancellation only while `Pending`; lock/check the current state so it cannot race with acceptance.

| Method | Route | Purpose |
|---|---|---|
| POST | `/customer/orders` | Checkout the cart using the address, current server prices, and optional notes. |
| GET | `/customer/orders` | List own orders; filter by active/history or status. |
| GET | `/customer/orders/{order_id}` | Read an owned order with saved items, addons, address, total, and current status. |
| POST | `/customer/orders/{order_id}/cancel` | Cancel an owned Pending order. |

## 13. Restaurant Order Handling

**Rules**

- Restaurant only; access orders for its own restaurant.
- Accept or reject only `Pending` orders. Acceptance also assigns the delivery company automatically in the same transaction; apply Feature 14 rules.
- All status changes must check the current state inside a transaction.
- Restaurant `is_active=false` stops new sales but does not block reading or handling existing orders when activation remains Active. Pending/Suspended activation still blocks restaurant order APIs.
- Do not edit customer choices or saved prices after checkout.

| Method | Route | Purpose |
|---|---|---|
| GET | `/restaurant/orders` | List restaurant orders; filter by status or date. |
| GET | `/restaurant/orders/{order_id}` | Read order details for preparation. |
| POST | `/restaurant/orders/{order_id}/accept` | Change Pending to Accepted and automatically assign the delivery company in one transaction. |
| POST | `/restaurant/orders/{order_id}/reject` | Change Pending to Rejected. |
| GET | `/restaurant/analytics` | Return restaurant-scoped revenue, order quality, repeat-customer, peak-hour, menu-performance, category, addon, and live alert analytics. |

## 14. Order Assignment and Delivery

**Rules**

- When the restaurant accepts a Pending order, the server automatically assigns the delivery company. Admin does not assign companies.
- For this version, use one configured `DEFAULT_DELIVERY_COMPANY_ID` from environment settings (the company profile ID, not its user ID). Do not hard-code an ID or choose the first company in the database.
- Check that the configured company and its account exist, are active, and the account email is verified. If not, reject acceptance and keep the order Pending; return a clear error.
- Lock the order, change its status to Accepted, and save `company_id` in one transaction. Leave `driver_id` NULL until the assigned company selects an active driver.
- Retrying acceptance of an already Accepted order returns its current result without changing the company. Reject acceptance from any other state.
- When more companies are added, replace the company-selection rule with routing rules. Keep the same accept API and preserve the company already saved on existing orders.
- Driver assignment, pickup, and delivery require an active owned driver. Assigning a driver immediately transitions the order to `Picked_Up`; if a driver is disabled, reactivate it or select another active driver while the order is `Accepted` or `Picked_Up`.
- Driver and company must match. Only the assigned company may report pickup or delivery; drivers have no login.
- Explicit pickup (`POST /delivery-company/orders/{order_id}/pickup`) is idempotent across `Accepted` and `Picked_Up` and requires an assigned active driver. `Picked_Up → Delivered` completes delivery, and `Picked_Up` orders not delivered within 90 minutes are automatically marked `Delivered`.
- Admin may mark an Accepted or Picked_Up order as Failed. Final states cannot be changed.
- For the first version, do not reassign an order to another company after company assignment. A company may change its driver while `Accepted` or `Picked_Up`.
- Lock the order for assignment and status changes. No generic client-controlled status update route.

| Method | Route | Purpose |
|---|---|---|
| GET | `/admin/orders` | Monitor orders across restaurants and delivery companies. |
| GET | `/admin/orders/{order_id}` | Read an order for support and monitoring. |
| POST | `/admin/orders/{order_id}/fail` | Mark an eligible order as Failed. |
| GET | `/delivery-company/orders` | List orders assigned to the company. |
| GET | `/delivery-company/orders/{order_id}` | Read assigned order details, pickup location, and delivery address. |
| PUT | `/delivery-company/orders/{order_id}/driver` | Assign or reassign an owned active driver while Accepted or Picked_Up (transitions Accepted to Picked_Up). |
| POST | `/delivery-company/orders/{order_id}/pickup` | Confirm pickup of an assigned Accepted or Picked_Up order (idempotent). |
| POST | `/delivery-company/orders/{order_id}/deliver` | Mark a Picked_Up order as Delivered. |
| GET | `/admin/orders/counts` | Return order counts grouped by status across the platform. |
| GET | `/delivery-company/orders/counts` | Return assigned order counts grouped by status for the company. |
| GET | `/admin/analytics` | Return platform KPIs, trends, peak hours, restaurant rankings, top items, alerts, and totals for a Cairo time window. |
| GET | `/delivery-company/analytics` | Return company-scoped dispatch KPIs, live queue alerts, fleet utilization, driver leaderboard, trends, peak hours, and top pickup restaurants. |
| GET | `/admin/restaurants/{rest_id}/analytics` | Return restaurant-scoped earnings, order quality, daily series, peak hours, menu performance, and alerts for Admin review over a preset or custom Cairo date range. |

## 15. Image Uploads

**Rules**

- Customer uploads or deletes an avatar; an Active restaurant owner uploads restaurant/product/offer images. Check resource ownership. Pending/Suspended owners cannot upload.
- One multipart file field named `file`; JPEG/PNG/WebP up to 5MB. Validate bytes, reject animation, re-encode to WebP and remove metadata. Technical encoding/rate limits: `docs/IMAGES.md`.
- Save files in persistent image storage and update the existing image URL field. Return an absolute public URL. Replaced or deleted managed images are unlinked immediately when unreferenced. No new image table.
- Public files use `/images/<filename>` outside the API prefix. Unreferenced `.webp` files older than 24 hours are cleaned up automatically.

| Method | Route | Purpose |
|---|---|---|
| PUT | `/customer/avatar` | Upload or replace the signed-in Customer avatar. |
| PUT | `/restaurant/profile/image` | Upload the owner's restaurant mobile image. |
| PUT | `/restaurant/products/{prod_id}/image` | Upload an owned product image. |
| PUT | `/restaurant/offers/{offer_id}/image` | Upload an owned offer image. |
| DELETE | `/customer/avatar` | Remove the signed-in Customer avatar and clear `cus_avatar_url` to `null`. |

## 16. Health Checks

**Rules**

- Public probes; return no secrets or infrastructure details. Readiness requires PostgreSQL and returns 503 when unavailable.

| Method | Route | Purpose |
|---|---|---|
| GET | `/health/live` | Check that the API process responds. |
| GET | `/health/ready` | Check API and database readiness. |

## Start Here

- Features 01-16 below are implemented. Check `docs/STATUS.md` for verification and deployment state.
- For each feature: build its routes, role/ownership checks, validation, and database rules; verify its main success and failure cases before moving on.
- Quote responses are informational; checkout uses current server prices without tokens or price comparisons. Auth settings and setup are documented in `docs/AUTH.md`. Auth uses `Auth_Challenges` and `Auth_Sessions` from the database design; rate limits may also use a cache.

## 17. Realtime Order Notifications

Implemented with Socket.IO in the existing API process. See [realtime contract](docs/REALTIME.md) for the connection example, payload and recovery rules. No HTTP route or database table is added.

| Event | Purpose | Allowed clients |
| --- | --- | --- |
| `order.created` | Re-fetch a new order after checkout commits. | Owning Customer, Restaurant, Admin |
| `order.updated` | Re-fetch after a committed status/driver change. | Owning Customer, Restaurant, assigned Delivery_Company, Admin |

JWT goes in handshake auth.token; namespace /orders, transport websocket, path /socket.io. Payload: order_id, status, company_id, driver_id, updated_at only. Re-fetch REST on every connection/event; no replay or delivery guarantee. Expired/revoked sessions cannot receive new updates. Browser apps are integrated; mobile must add the Socket.IO client.

## 18. Push Notifications (FCM)

**Rules**

- Any authenticated active verified user (`Customer`, `Restaurant`, `Delivery_Company`, `Admin`) can register, list, and remove their own FCM device tokens (`android`, `ios`, `web`).
- Upserting an existing `fcm_token` atomically reassigns it to the signed-in user and current `session_id`. Up to 15 tokens per account; oldest excess tokens are pruned automatically.
- Tokens bound to a revoked or expired session are excluded from delivery and deleted when sessions are cleaned up. Permanent FCM delivery errors (`UNREGISTERED`, `SENDER_ID_MISMATCH`) automatically prune dead tokens.
- Order lifecycle commits automatically send best-effort Arabic push notifications via Firebase Cloud Messaging HTTP v1 to relevant active recipients without rolling back or delaying order mutations. See `docs/NOTIFICATIONS.md` for Firebase setup.
- Admin can send a custom or test push notification targeting either one `user_id` or one `role`.

| Method | Route | Purpose |
|---|---|---|
| GET | `/me/device-tokens` | List active registered FCM device tokens for the signed-in account. |
| PUT | `/me/device-tokens` | Register or refresh an FCM device token for the signed-in account and session. |
| DELETE | `/me/device-tokens/{token_id}` | Remove an owned registered FCM device token. |
| POST | `/admin/notifications/send` | Send a custom or test FCM push notification to a target user or role. |

## 19. Policies and Legal Documents

**Rules**

- Public policy routes (`GET /policies`, `GET /policies/{slug}`) require no authentication so mobile apps can display Privacy Policy, Terms & Conditions, Account Deletion Policy, Cancellation & Refund Policy, Delivery Policy, and Payment Policy before signup and in Settings.
- Live public web pages are also served outside `/api/v1` at `/legal`, `/legal/{slug}`, `/privacy-policy`, and `/terms` (CSP-hardened, rate-limited, live-synced with PostgreSQL) for Google Play Console and Apple App Store Connect compliance.
- Six Arabic default policies (`privacy-policy`, `terms-and-conditions`, `account-deletion-policy`, `cancellation-refund-policy`, `delivery-policy`, `payment-policy`) with structured clauses are seeded by migration `1795600000000-CreatePoliciesAndSections`.
- Admin routes (`/admin/policies*`) require an active verified `Admin` account to list drafts and published policies, create custom policies, edit metadata/order/publish state, delete non-system policies, and add/edit/reorder/delete individual clauses (`policy_sections`).
- Store-required system policies (`is_system = true`: `privacy-policy`, `terms-and-conditions`, `account-deletion-policy`) cannot be deactivated or deleted (`409 SYSTEM_POLICY_PROTECTED`) and must retain at least one clause (`409 POLICY_REQUIRES_SECTION`), while all of their clauses remain fully editable.
- Every content mutation atomically increments `version`, updates `updated_at`, and invalidates the short public cache immediately.

| Method | Route | Purpose |
|---|---|---|
| GET | `/policies` | List published legal and operational policies (optional `category`, `include_sections`). |
| GET | `/policies/{slug}` | Read one published policy by `slug` including all ordered clauses (`sections`). |
| GET | `/admin/policies` | List all policies (published and drafts) for Admin management. |
| GET | `/admin/policies/{policy_id}` | Read one policy with all ordered clauses for Admin editing. |
| POST | `/admin/policies` | Create a new policy document with optional initial clauses. |
| PATCH | `/admin/policies/{policy_id}` | Update policy metadata, display order, or publish status. |
| DELETE | `/admin/policies/{policy_id}` | Delete a non-system policy and its clauses. |
| POST | `/admin/policies/{policy_id}/sections` | Add a new ordered clause to a policy. |
| PATCH | `/admin/policies/{policy_id}/sections/{section_id}` | Update or reorder an existing policy clause. |
| DELETE | `/admin/policies/{policy_id}/sections/{section_id}` | Delete a clause from a policy. |

## 20. Customer Support Phones

**Rules**

- `GET /support/phones` is public (no JWT required) so customers can reach support before login, during password recovery, or from in-app help screens. Returns active support phone numbers ordered by `display_order ASC, phone_id ASC`.
- Supports local or international phone numbers (4–15 digits, optional leading `+`, e.g. `01001234567`, `+2010...`, or `19123`). Spaces, dashes, and Arabic/Persian numerals are normalized on input.
- `has_whatsapp = true` requires an 8–15 digit phone number (with or without `+`; `422 VALIDATION_ERROR` otherwise). Duplicate phone numbers return `409 CONFLICT`.
- Admin routes (`/admin/support/phones*`) require an active verified `Admin` account to list (all or filtered by `is_active`), create, edit, reorder (`display_order` normalized `1..N`), toggle visibility, and delete support numbers. Every Admin mutation invalidates the short public cache immediately.

| Method | Route | Purpose |
|---|---|---|
| GET | `/support/phones` | List active customer support phone numbers for mobile and web clients. |
| GET | `/admin/support/phones` | List all customer support phone numbers (active and hidden) for Admin management. |
| POST | `/admin/support/phones` | Add a new customer support phone number. |
| PATCH | `/admin/support/phones/{phone_id}` | Update a support phone label, number, WhatsApp flag, working hours, order, or visibility. |
| DELETE | `/admin/support/phones/{phone_id}` | Delete a customer support phone number permanently. |
