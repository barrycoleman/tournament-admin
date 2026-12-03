import { FitText } from "./FitText";

/** The big count-in number laid over a clock screen: a match's countdown
 * phases and a skills run's count-in share it. */
export function CountInOverlay({ seconds }: { seconds: number }) {
  return (
    <div className="count-in-overlay" data-testid="count-in">
      <FitText className="count-in-overlay__number">{seconds}</FitText>
    </div>
  );
}
