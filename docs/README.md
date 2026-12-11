# Documentation Index

Read [root AGENTS.md](../AGENTS.md) first, then the target app instructions below. Use this index to find needed references, not as a requirement to read all documentation.

Monorepo work: read [MONOREPO.md](MONOREPO.md) for app directories, workspace commands, local environment migration and independent build/release boundaries.

## Scoped agent entry points

| App              | Instructions                                              |
| ---------------- | --------------------------------------------------------- |
| Restaurant       | [apps/restaurant/AGENTS.md](../apps/restaurant/AGENTS.md) |
| Admin            | [apps/admin/AGENTS.md](../apps/admin/AGENTS.md)           |
| Delivery company | [apps/delivery/AGENTS.md](../apps/delivery/AGENTS.md)     |
| API              | [apps/api/AGENTS.md](../apps/api/AGENTS.md)               |

App instructions point to the relevant feature sections and controller/DTO locations. Read extra architecture, schema or infrastructure details only when the task needs them.

## Foundation documentation

| Document                           | Read for                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------- |
| [STATUS.md](STATUS.md)             | Current implementation, approval gate, unresolved questions, verification |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Structure, runtime, boundaries, transaction design                        |
| [MODULES.md](MODULES.md)           | Feature ownership, table ownership, dependency direction                  |
| [CONVENTIONS.md](CONVENTIONS.md)   | Coding, HTTP, database, security, testing conventions                     |
| [DEVELOPMENT.md](DEVELOPMENT.md)   | Setup, commands, environment, migrations, checks                          |
| [DECISIONS.md](DECISIONS.md)       | Architectural decisions and items deferred to feature work                |

Git operations: read [GITHUB-FLOW.md](GITHUB-FLOW.md) for feature branches, PR targets, and owner-approved releases.

Deployment and image-storage work: read [DEPLOYMENT.md](DEPLOYMENT.md) for the approved Hostinger VPS, Docker, Caddy, persistence and CI/CD; backups are deferred. Image work also requires [IMAGES.md](IMAGES.md).

API testing: [BRUNO.md](BRUNO.md) explains the collection inside this repository and private test values. Email setup: [GMAIL.md](GMAIL.md) explains Gmail App Passwords and the real SMTP connectivity check.

Interactive API reference: [SWAGGER.md](SWAGGER.md) explains UI/OpenAPI JSON, mobile usage and keeping every endpoint documented.

Features 10, 13–14: [ORDER-DELIVERY.md](ORDER-DELIVERY.md). Features 11–12: [CART-ORDERS.md](CART-ORDERS.md).

## Canonical business specifications

Authentication implementation: read [AUTH.md](AUTH.md) for approved settings, setup, test safety, and the implemented Feature 01 scope.

These four existing files are included by reference, not duplicated or moved. Edit only when an authorized change requires it.

| Document                                                        | Authority                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------- |
| [AKEELA-DB-Design.md](../AKEELA-DB-Design.md)                   | Logical schema, relationships, constraints; not generated SQL |
| [AKEELA-Features.md](../AKEELA-Features.md)                     | Feature order, endpoint inventory, access and business rules  |
| [AKEELA-Responses-Requests.md](../AKEELA-Responses-Requests.md) | Draft request/response examples and payload names             |
| [AKEELA-Flows.md](../AKEELA-Flows.md)                           | Short role journeys and order state transitions               |

The legacy `Rico` title inside the database document refers to AKEELA; it does not name a second product. Payload examples are drafts, not permission to add requirements. Architecture documents describe technical implementation, not new product features.

## Frontend application guides

All three web dashboards (Restaurant, Admin, and Delivery Company) are implemented and live on `*.akeelaonline.tech`. See the [Restaurant run guide](../apps/restaurant/README.md), [design system](DESIGN-SYSTEM.md), and [portal design](PORTAL-DESIGN.md). The four root specifications remain authoritative for API contracts.

| Application      | Production origin                      | Design guide                                                |
| ---------------- | -------------------------------------- | ----------------------------------------------------------- |
| Restaurant       | `https://restaurant.akeelaonline.tech` | [Restaurant application](frontend/AKEELA-Restaurant-App.md) |
| Admin            | `https://admin.akeelaonline.tech`      | [Admin application](frontend/AKEELA-Admin-App.md)           |
| Delivery company | `https://delivery.akeelaonline.tech`   | [Delivery application](frontend/AKEELA-Delivery-App.md)     |

The repository layout is `apps/restaurant`, `apps/admin`, `apps/delivery`, and `apps/api`, plus shared `packages/brand` and `packages/portal`. All three dashboards use React/Vite/TypeScript, Arabic RTL, HTML5 path routing, and tab-scoped `sessionStorage` sessions.

## Resolving changes

1. Identify the owning module and the relevant specification sections.
2. If rules and examples conflict, record the conflict in `STATUS.md`; ask before implementing affected behavior. Do not silently choose a document to override the others.
3. Update the relevant source document and architecture/conventions when an approved decision changes them.
4. Update implementation status and checks. All unimplemented features must remain labeled as planned.
5. Run `npm run docs:check`; keep endpoint method/path inventories aligned in the two API documents.

- [Global mobile search](SEARCH.md): `GET /api/v1/search` parameters, all response/error examples, Arabic normalization, and mobile integration tips.
- [Home page restaurants feed](RESTAURANTS-FEED.md): `GET /api/v1/restaurants` smart composite ranking algorithm, automatic `active_offers_count`, pagination, and `open_only` filter.
- [Global home offers feed](OFFERS-FEED.md): `GET /api/v1/offers` pagination, smart composite ranking algorithm, restaurant diversity, and response examples.
- [Push notifications (FCM)](NOTIFICATIONS.md): Firebase HTTP v1 configuration, device token registration, and order push triggers.
- [Realtime orders](REALTIME.md): Socket.IO connection, permissions, payload and REST recovery.
- [Admin/Delivery design](PORTAL-DESIGN.md): identity, shared components and checks.

- [Store compliance (Google Play & App Store)](STORE-COMPLIANCE.md): live legal URLs, Google Play Data Safety answers, Apple App Privacy details, iOS permission strings, and mobile policies APIs.
- [Security maintenance](SECURITY.md): runtime dependency audit and application-level protections.
