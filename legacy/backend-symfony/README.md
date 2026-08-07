# RedAssistance — Backend Symfony · Modul Anvelope

Backend REST pentru modulul de service roți (anvelope). Înlocuiește Supabase
păstrând **frontend-ul RED neschimbat**: un shim `SB` de ~40 de linii traduce
apelurile existente către acest API.

## Stack

- **Symfony 7.1** + API attribute-routing
- **Doctrine ORM 3** + PostgreSQL 16 (payload-uri JSONB)
- **LexikJWTAuthenticationBundle** — autentificare stateless
- **Symfony Security Voters** — invariantele OVERRIDE / DELIVER / STORE, server-side
- **NelmioCorsBundle** — acces cross-origin din frontend-ul static

## Structură

```
config/          bundles, security, doctrine, lexik, cors, rute
src/
  Entity/        Tenant · User · TireSet · ServiceMeta · StorageTransaction
  Repository/    query per tenant
  Controller/    SetsController · MetaController · LogController
  Security/      InvariantVoter (regulile nedezactivabile)
  EventListener/ JwtCreatedListener (pune tenant+rol în token)
  Command/       SeedDemoCommand
migrations/      schema inițială
```

## Instalare

```bash
cd backend
composer install

# 1. Bază de date
#    editează DATABASE_URL în .env.local
php bin/console doctrine:database:create
php bin/console doctrine:migrations:migrate -n

# 2. Chei JWT
php bin/console lexik:jwt:generate-keypair

# 3. Date demo (1 service + 4 utilizatori, parola „demo")
php bin/console app:seed-demo

# 4. Pornire
symfony serve         # sau: php -S 127.0.0.1:8000 -t public
```

## Contract API

Toate rutele `/api/*` (mai puțin login) cer `Authorization: Bearer <JWT>`.

| Metodă | Rută | Rol |
|---|---|---|
| POST | `/api/login_check` | public → `{ token }` |
| GET  | `/api/sets` | listă seturi (tenant) |
| PUT  | `/api/sets/{id}` | upsert set (impune invariantele) |
| GET  | `/api/meta` | configurația tenantului |
| PUT  | `/api/meta` | upsert VEHICLES/PARAMS/PROG/SIDC |
| POST | `/api/log` | append StorageTransaction (insert-only) |
| GET  | `/api/log?set_id=` | istoricul unui set |

Răspunsurile păstrează forma Supabase `{ data, error }` — de aceea shim-ul din
frontend funcționează fără să atingă logica de business.

## Invariante (impuse în `InvariantVoter`, nu doar în UI)

- **OVERRIDE** — `detail` (motivul) obligatoriu, altfel 403.
- **DELIVER** — tranziția `→ DELIVERED` cere `signature` în payload.
- **STORE** — tranziția `→ STORED` cere dublu scan (`raft` + `set`).
- **rol snapshot** — fiecare `gum_log` salvează rolul din JWT, imutabil.

## Izolare per tenant

`tenant_id` vine din JWT (nu din client). Fiecare query filtrează după el —
un service nu vede niciodată datele altuia.

## Conectarea frontend-ului

În `rpw-anvelope-red.html`, blocul Supabase e înlocuit cu shim-ul `SB`
(vezi `RA_API` la începutul scriptului). Setează `RA_API` la domeniul acestui
backend și login-ul (`rpw-login-red.html`) salvează JWT-ul în
`localStorage.rpw_jwt`.
