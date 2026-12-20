# Landing page

A stand-alone marketing landing page — separate from the dashboard (`lukas-ui`) and API server.

## Starting

```bash
npm run dev:landing      # Development server at http://localhost:5174
npm run build:landing    # Production build in artifacts/landing-page/dist
```

`PORT` and `BASE_PATH` are read from the environment if set. The result is a purely static page — `dist/` can be on any static host (Netlify, Vercel, Cloudflare Pages, Nginx).

## Share as a single file

```bash
npm run bundle --workspace=@workspace/landing-page
```

Writes `dist/landingpage.html`: the complete page in a file, with embedded JS and CSS. Opens, sends or uploads with double click — without servers and without side files.

## Change content

**All text is in `src/content/site.ts`.** The components do not contain any content. Brand name, navigation, services, projects, FAQ and contact details are maintained there.

To be replaced before live:

- `brand.email`, `brand.phone`, `brand.socials` — Current wildcards
- `about.stats` — Check and vouch for numbers
- `testimonials.items` — Continuous placeholders, use real references
- Link imprint and data protection in the footer (currently `#` )

## Design

The tokens (colors, fonts, radii, animations) are bundled in the `@theme` block in `src/index.css`, where another color scheme is created with three changed values (`--color-glow-*`), without any interference with components.

## Construction

| File | Content |
| --- | --- |
| `src/App.tsx` | Order of sections |
| `src/content/site.ts` | All texts |
| `src/index.css` | Design Tokens and Base Utilities |
| `src/components/NeuralWave.tsx` | Animated point cloud in the Hero (Canvas) |
| `src/components/MockScreen.tsx` | Abstract interface previews of the maps |
| `src/components/*.tsx` | One file per section |

No external images are loaded. The previews are built with markup; once real project images are available, an `<img>` in `MockScreen.tsx` replaces the respective mockup. The only external resource is the Google Fonts in the `index.html` — locally embed if necessary.

## Accessibility and performance

- Jump mark ‘jump to content’, visible focus, labelled controls
- `prefers-reduced-motion` Turns Off Animations, Including Canvas
- Canvas pauses as soon as it scrolls out of view
