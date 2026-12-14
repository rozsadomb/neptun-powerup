// The "auto-újrapróba" of the two planners (subjects, exams): after a refused
// signup, ask again every ten seconds.
//
// There is deliberately NO attempt cap. It used to stop after 30 tries (about
// five minutes), silently and with the box still ticked, which made it useless
// for the thing students want it for: waiting until a place frees up (issue
// #32). It now runs until the student unticks the box or the signup succeeds.
// It also ends when it cannot succeed any more: the panel is gone, or the
// login is lost.

export const RETRY_INTERVAL_MS = 10_000;

export interface RetryState {
  retryEnabled: boolean;
  status: "idle" | "signing" | "done";
}

/**
 * Arms the retry timer of one card and returns it, so the caller can clear it.
 * `gone` says the retry can never succeed (panel destroyed, session lost);
 * `onStop` must clear the timer.
 */
export function armRetry(card: RetryState, gone: () => boolean, attempt: () => void, onStop: () => void): number {
  return window.setInterval(() => {
    if (gone() || !card.retryEnabled || card.status === "done") {
      onStop();
      return;
    }
    if (card.status === "signing") {
      return; // the previous attempt is still in flight
    }
    attempt();
  }, RETRY_INTERVAL_MS);
}
