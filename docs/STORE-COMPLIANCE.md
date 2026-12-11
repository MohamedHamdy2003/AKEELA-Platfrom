# App Store & Google Play Compliance Guide

Ready-to-paste URLs and exact disclosure answers matching AKEELA's real backend implementation and published Arabic policies (`Feature 19`).

## 1. Public Store URLs (Live & Synced with Admin Portal)

| Store Field                                    | Live Production URL                                        | Notes                                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Privacy Policy URL (Google Play & Apple)       | `https://api.akeelaonline.tech/legal/privacy-policy`       | Direct alias `https://api.akeelaonline.tech/privacy-policy` also returns `200`.                   |
| Terms & Conditions URL                         | `https://api.akeelaonline.tech/legal/terms-and-conditions` | Direct alias `https://api.akeelaonline.tech/terms` also returns `200`.                            |
| Account Deletion URL (Google Play Data Safety) | `https://api.akeelaonline.tech/account-deletion`           | Public bilingual page supporting unauthenticated deletion via `POST /api/v1/auth/delete-account`. |
| All Policies Directory                         | `https://api.akeelaonline.tech/legal`                      | Lists all active legal and operational policies.                                                  |

Any edits saved by the Admin in `admin.akeelaonline.tech/policies` update both the Mobile API (`/api/v1/policies`) and the public `/legal/*` web pages immediately.

## 2. Google Play Console — Data Safety Declaration

Answer **Yes** to collecting/sharing required user data, **Yes** to encrypting all data in transit (`HTTPS/TLS`), and **Yes** to providing a way for users to request account & data deletion (both in-app `DELETE /api/v1/me` and web URL `https://api.akeelaonline.tech/account-deletion`).

| Data Category       | Data Type                                     | Collected                                                           | Shared (with restaurants / delivery / FCM)                | Required or Optional                | Purpose                                                            |
| ------------------- | --------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------ |
| Personal info       | Name (`full_name`)                            | Yes                                                                 | Yes (Order fulfillment / delivery)                        | Required                            | App functionality, Account management                              |
| Personal info       | Email address (`email`)                       | Yes                                                                 | No (Sent via Resend/Brevo SMTP as processor for OTP only) | Required                            | App functionality, Account management, Fraud prevention & security |
| Personal info       | Phone number (`phone`)                        | Yes                                                                 | Yes (Delivery company / driver to deliver orders)         | Required                            | App functionality, Account management                              |
| Personal info       | Address (`address_line`)                      | Yes                                                                 | Yes (Delivery company / driver)                           | Required to place orders            | App functionality                                                  |
| Personal info       | User IDs (`user_id`)                          | Yes                                                                 | No                                                        | Required                            | App functionality, Account management                              |
| Location            | Precise location (`latitude`, `longitude`)    | Yes (Only when user picks/saves delivery address; never background) | Yes (Delivery company / driver for delivery)              | Required to place orders            | App functionality                                                  |
| Photos and videos   | Photos (`cus_avatar_url`)                     | Yes (Optional avatar upload via `PUT /customer/avatar`)             | No                                                        | Optional                            | App functionality, Account management                              |
| Financial info      | Purchase history (Order history & EGP totals) | Yes                                                                 | Yes (Owning restaurant & assigned delivery company)       | Generated on order                  | App functionality, Fraud prevention & accounting                   |
| Device or other IDs | Device push token (`fcm_token`)               | Yes                                                                 | No (Delivered via Google FCM as processor)                | Optional (Notifications permission) | App functionality                                                  |

- **Financial payment info (Credit card / bank):** **No** — current payment method is Cash on Delivery (`EGP`) only.
- **Advertising / Tracking:** **No** — AKEELA does not sell user data, does not use ad networks, and does not collect advertising IDs (`GAID`/`IDFA`).

## 3. Apple App Store Connect — App Privacy Details

- **Data Used to Track You:** **None** (no cross-app tracking, no IDFA, no App Tracking Transparency prompt required).
- **Data Linked to You (App Functionality):**
  - **Contact Info:** Physical Address, Email Address, Name, Phone Number.
  - **Location:** Precise Location (used only for delivery addresses).
  - **User Content:** Photos or Videos (optional profile avatar only).
  - **Purchases:** Purchase History (order records).
  - **Identifiers:** User ID, Device ID (FCM push notification token).
- **In-App Account Deletion (Guideline 5.1.1(v)):** Implemented via `DELETE /api/v1/me` (requires password confirmation; blocks only if an active order is in progress).

## 4. Required iOS `Info.plist` Permission Descriptions (For Mobile Developer)

Include clear, truthful Arabic usage strings matching the Privacy Policy:

- **`NSLocationWhenInUseUsageDescription`**: `"يحتاج تطبيق أكيلة للوصول إلى موقعك أثناء استخدام التطبيق فقط لتحديد عنوان توصيل طلباتك بدقة على الخريطة."`
  - _(Do **NOT** request `NSLocationAlwaysAndWhenInUseUsageDescription` — AKEELA does not track location in the background.)_
- **`NSPhotoLibraryUsageDescription`**: `"يحتاج تطبيق أكيلة للوصول إلى مكتبة الصور فقط عندما تختار رفع أو تغيير صورتك الشخصية."`
- **`NSCameraUsageDescription`** _(only if camera capture is offered for avatar)_: `"يحتاج تطبيق أكيلة لاستخدام الكاميرا فقط عند رغبتك في التقاط صورة شخصية لحسابك."`

## 5. Mobile Developer Policy API Integration

- **Settings → القواعد والسياسات:** `GET /api/v1/policies` (returns all active policies grouped by `category`: `legal` / `operational`, ordered by `display_order`).
- **Single Policy Screen / Signup Links / Checkout Links:** `GET /api/v1/policies/{slug}` using stable slugs:
  - `privacy-policy`
  - `terms-and-conditions`
  - `account-deletion-policy`
  - `cancellation-refund-policy`
  - `delivery-policy`
  - `payment-policy`
- **Offline/Batch option:** `GET /api/v1/policies?include_sections=true` returns all active policies with their ordered `sections[]` in a single request.
