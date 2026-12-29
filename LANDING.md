# Negotiation Arena: immersive 3D landing page

## Goal
The visitor watches a negotiation from the Buyer's seat.
Smooth scrolling alone plays the whole story.

## Stack
Existing Next.js app, GSAP, Lenis, Framer Motion, three,
@react-three/fiber, drei. No other new packages.

## Keep
Routes, copy, Start new negotiation, Quick demo, Saved sessions,
header controls, light/dark themes, motion and sound settings.
Do not touch the negotiation engine or APIs.

## Most important rule: nothing manual in the story
- No price or delivery sliders, no Offer button, no "try a different
  price" hint. Remove them if already built.
- Scroll position drives every offer, number, face, speech bubble,
  chart, card and camera move. Scrolling up reverses it.
- No clicks, timers or separate autoplay.

## Phase 1: the table
- Full-screen 3D table seen from the visitor's seat.
- Vendor opposite, Finance to one side. Stylised figures made from
  primitives: neutral, thinking, pleased, annoyed.
- Price and delivery shown on the table as read-only values.
- Spotlight on the table. Scroll moves the camera from a wide view
  into the seat.

## Phase 2: scroll story on the same pinned table
1. Vendor asks ₹12L, delivery 30 days.
2. You offer ₹11.2L, 22 days. Finance wants 45 days to pay.
3. Vendor offers ₹10.8L plus 1-year warranty, 25 days.

At each step an offer card slides from the speaker to the centre,
the numbers count to the new values, faces react, a speech bubble
appears and the price chart draws.

## Phase 3: finish
1. Walk-away cards flip (demo values).
2. The table fades into "Explore the arena" with no blank gap.
3. Keep ALL 9 cards with their current titles, text, icons and order.
   Vertical scroll moves them sideways.
4. Light 3D: perspective 1200px, centre card flat and in front, side
   cards rotateY up to 18deg, slightly back and faded.
5. First and last cards can reach the centre, never clipped.
6. End on "Your turn at the table." with Start new negotiation.

## Motion rules
- One pinned, scrubbed GSAP timeline for the table, a label per step,
  about one screen of scroll each. A second pinned trigger for cards.
- One Lenis instance driven by gsap.ticker (autoRaf off),
  ScrollTrigger.update on Lenis scroll, lagSmoothing(0), scrub: 1.
- Framer Motion only for hover and tap, never on GSAP-animated elements.
- No React state updates per frame; use refs.
- Keyboard focus on a feature card scrolls it to the centre.

## Mobile and accessibility
- Mobile: same scroll-driven flow, simpler scene, very little tilt.
- Reduced motion: no pinning. Show the same content in page order,
  with the cards in a simple grid.

## Performance
- Client-only dynamic import for Canvas, with a static fallback
  (also used if WebGL is unavailable).
- dpr [1, 1.5], no postprocessing, at most one shadow light.
- Stop rendering when the table is offscreen. Target 60fps on a laptop.

## Work rules (save tokens)
- Read only package.json and landing page files. Skip node_modules,
  .next and the engine.
- Plan in 8 lines or fewer, then code. Don't print whole files.
- Do only what I ask for, then stop.
- Run build and lint. Check scrolling down and up on desktop and
  390px, and fix what is broken once.
- Final reply: 5 lines or fewer.