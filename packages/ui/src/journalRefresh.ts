/**
 * Runs `fire` at once, then at most once per span however often it is asked: a last ask that came
 * too soon still runs once the span is over, so nothing that moved is left unseen for long.
 */
export function createThrottle(spanMs: number, fire: () => void): () => void {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return () => {
    const wait = spanMs - (Date.now() - last);
    if (wait <= 0) {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      last = Date.now();
      fire();
      return;
    }
    if (timer === null) {
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        fire();
      }, wait);
    }
  };
}
