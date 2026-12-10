/** Exact Figma Web-auth mark variants; credential-free navigation only. */
import { FocurveSymbol } from "./UiLayout";

export default function AuthBrand() {
  return (
    <span className="auth-current-brand">
      <span className="auth-current-brand-symbol"><FocurveSymbol/></span>
      <span>FoCurve</span>
    </span>
  );
}
