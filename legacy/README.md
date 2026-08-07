# RedAssistance · Modul Anvelope — pachet complet

Sistem de service roți (anvelope) în stil RED ASSISTANCE, cu backend Symfony.

```
frontend/
  rpw-login-red.html      Ecran de autentificare (poartă JWT)
  rpw-anvelope-red.html   Modulul Anvelope (UI RED, shim SB → Symfony)
backend/                  API Symfony 7 + Doctrine + PostgreSQL + JWT
  README.md               ← pași de instalare
docs/
  HANDOFF-symfony-backend.html   Specificația tehnică (deschide în browser / print PDF)
```

## Un singur pas de configurare

Setează domeniul backend-ului în **ambele** fișiere frontend — constanta `RA_API`:

- `frontend/rpw-login-red.html`
- `frontend/rpw-anvelope-red.html`

Gol sau indisponibil → ambele rulează în **mod demo standalone** (fără backend),
cu întreaga logică de business intactă.

## Pornire rapidă

1. **Backend** — vezi `backend/README.md` (composer install → migrate → JWT → seed).
2. **Frontend** — găzduiește folderul `frontend/` pe orice static hosting
   (Netlify / Cloudflare Pages) sau servit direct de Symfony.
3. Login demo (după `app:seed-demo`): `admin@atelier.ro` / `demo`.

Regula de aur: logica JS din frontend e neschimbată — doar clientul de date
(Supabase → shim REST Symfony) a fost înlocuit.
