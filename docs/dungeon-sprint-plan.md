# Dungeon Sprint — production design and Nexus monetization plan

Status: planning + solo prototype; multiplayer and monetization are NOT implemented.

## Product objective
A fast top-down dungeon race playable by keyboard and touch. Each run has three procedural floors, treasures, upgrades, and a finish portal. Optimize completion time, with treasure collection as a separate ranking/tiebreaker only when rules explicitly specify. Never sell gameplay advantages.

## Race modes
- **Solo:** One player on a deterministic seed; personal results can be stored locally. Official rankings require authenticated, server-verified completions.
- **1v1:** Two competitors receive independently generated dungeon variants using a shared competition seed, same floor count, room count, route-distance band, treasure/upgrades availability and hazard budget. Both start together. Lowest validated elapsed time wins; a DNF never outranks a completed run.
- **Co-op (2 players):** Both run in the same shared dungeon, can revive/help each other if added later. The team completes when both members touch the exit per floor; time is measured from server start to the second player's final exit. Team category only, separate from solo.
- **2v2:** Two separate co-op teams each get equivalent but visually distinct generated variants; both team members must complete. Fastest team wins. A private match only starts with four participants.

## Procedural generation
Each run uses server-selected cryptographic seed, an algorithm version and a mode. Separate layouts via seed derivation by lane/team while keeping comparable objective difficulty. Validate paths with breadth-first search and regenerate if out of bounds. Shared daily challenge uses same seed for fair direct global comparison. For a random mode, leaderboard grouping must include seed + generation version + difficulty/mode; do NOT mix inherently unequal random seeds on a single speed leaderboard without normalization or a standard fixed daily seed.

## Multiplayer architecture (implementation roadmap)
- Namespaced Socket.IO events: dungeon:create, dungeon:join, dungeon:ready, dungeon:start, dungeon:input, dungeon:snapshot, dungeon:finish.
- Server owns authoritative clock, map seed, room membership, positions, tile collisions, pickups, upgrades and completion. Never trust a browser-supplied finish time.
- Matchmaking by 6-digit codes and quick-play queue. Reconnect with expiring session tokens and leave grace window; disconnect rules must be specified before ranked play.
- Send compact snapshots at bounded tick rate; client interpolates. Reject implausible input frequency and movement. Re-simulate or validate path where feasible.
- Persist only verified final runs in PostgreSQL with account id/pseudonymous display name, mode, seed, algorithm version, elapsed ms, team and rank, created timestamp.
- Distinguish solo daily, solo random (per seed), 1v1, co-op, and 2v2 leaderboards. Separate all-time, daily and friends where supported; no unverified local records in official tables.
- Scope room memory to one server instance until a shared pub/sub adapter and durable state exist. Serverless functions are not a substitute for a long-lived Socket.IO room service.

## Features for later release
- Movement: responsive WASD/touch; smooth animated movement with reliable collisions.
- Upgrades: speed boosts, map reveal, temporary shields for hazards, shortcut detection; balanced with deterministic availability.
- Treasures: optional collectibles; no randomness affecting paid access or leaderboard fairness.
- Rooms: distinct themes, traps, gates, keys, secrets, bosses only if they don't undermine time-trial readability.
- Accessibility: reduced motion, colorblind-safe iconography, keyboard focus, audio controls, mobile layout.
- Leaderboard integrity: authoritative score submission, rate limits, moderation, anti-cheat, deletion tools, retention limits.

## Nexus monetization: phased
1. **Now:** free games; existing optional supporter link only if its use is eligible under account terms. Clearly mark voluntary support, no in-game rewards. No payment processing integration or unverified payout claims.
2. **After eligibility confirmed:** a clearly labelled cosmetic supporter pack, optional avatar themes, profile decorations and noncompetitive effects. No paid speed, power, extra attempts or advantages. Do not promise purchases before tested checkout, refunds, terms and customer support.
3. **If sufficient traffic and adult-run eligible ad account:** restrained context-appropriate ad placements outside active races, with privacy and child-audience compliance. No surprise ads during time trials.
4. **Potential later:** optional premium cosmetics or game licensing, subject to appropriate contracts and payment eligibility.

## Age, privacy and legal release gates
- Under-18 creator must satisfy age and payment-provider terms; never bypass identity checks. Google AdSense requires an adult account holder; Stripe requires an adult representative if the account holder is under 18. Sponsor-managed Cash App is not automatically an eligible ecommerce processor.
- Audit Nexus privacy policy, consent, data retention, user-generated names, children's privacy requirements, taxes, refunds and customer support before commercial launch.
- Avoid personalized advertising to children, manipulative offers and paid competitive advantage.
- Verify database persistence, production deployment, server stability and multiplayer matchmaking before promoting ranked matches.

## Release checks
- Deterministic seed generates a fully reachable exit on every floor.
- No inaccessible pickups; race always completable.
- Inputs work on keyboard and mobile, and pause on window blur.
- Gameplay works without authentication for local unranked runs.
- Browser refresh cannot forge official leaderboard result.
- 1v1 race is paired at equal difficulty, time from server clock.
- Co-op and 2v2 correctly validate all players finishing.
- Existing Nexus games, APIs and routes remain functional.
