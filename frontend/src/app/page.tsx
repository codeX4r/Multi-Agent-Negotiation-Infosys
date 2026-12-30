import { ScreenRouter } from './ScreenRouter';

export default function Page() {
  return (
    <ScreenRouter>
      <div className="eyebrow">
        AI negotiation simulator
      </div>
      <h1 className="heading">What would you <span>offer?</span></h1>
      <p className="sub">
        Take a seat across from AI negotiators or watch them bargain.
        Each has a personality, a goal and a private walk-away point.
      </p>
    </ScreenRouter>
  );
}