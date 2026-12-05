# Frontend — Next.js App

Auth UI with server actions, passkeys, MFA, OAuth (Google), and push notifications.

## Quick Start

```bash
cp .env.example .env.local  # edit client IDs
npm install
npm run dev                  # :3000
```

Backend must be running on `:5000`.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Dev server |
| `npm test` | Run tests (vitest) |
| `npm run lint` | Biome lint |
| `npm run build` | Production build |

## Stack

- **Next.js 16** (canary) — App Router, Server Actions, RSC
- **React 19** — `useActionState`, `use`
- **Tailwind CSS v4** — utility-first styling
- **shadcn/ui** — primitives (radix-lyra style)
- **Framer Motion** — page transitions
- **SimpleWebAuthn** — passkey registration/login
- **Google OAuth**

## Project Structure

```
app/           App Router pages and layouts
actions/       Server actions (auth, billing, etc.)
components/    Client components
  auth/        Login and MFA forms
  dashboard/   Settings, security, billing
  ui/          shadcn primitives
lib/           shared utilities
providers/     React context providers
```

## Actions Pattern

All mutations follow: `UI → useActionState → Server Action → Data Layer`

```js
const [state, formAction, isPending] = useActionState(myAction, null);
```
