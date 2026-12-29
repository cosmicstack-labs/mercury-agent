/**
 * A temporary call to action. While `active` is true the site shows it in
 * the announcement bar (every page, docs included) and as a ballot ticket on
 * the home page. Set `active: false` to take it down everywhere; the README
 * block sits between `<!-- campaign:arena -->` markers.
 *
 * The arena: the community vote on the Harness Leaderboard on Hugging Face.
 * Signed-in Hugging Face accounts at least 30 days old get one vote per UTC
 * day; the vote held at midnight UTC counts, and the ranking is each
 * harness's share of the last 30 days.
 */
export const ARENA = {
  active: true,
  /** Changing the id brings the announcement back for people who closed it. */
  id: 'hf-arena-2026-12',
  url: 'https://harness-hub-harness-leaderboard.hf.space/arena',
  /** Read by the ticket for Mercury's live place; the Space allows mercuryagent.sh. */
  api: 'https://harness-hub-harness-leaderboard.hf.space/api/arena',
  harnessId: 'mercury-agent',
  blog: '/blog/vote-for-mercury-in-the-harness-arena',
} as const;
