import "./Logo.css";

export default function Logo({ size = 64 }) {
  return (
    <div
      className="agridex-logo"
      style={{ width: size, height: size }}
    >
      <svg
        className="agridex-logo-leaf"
        viewBox="0 0 64 64"
        role="img"
        aria-label="AGRIDEX leaf logo"
      >
        <path
          fillRule="evenodd"
          d="
            M53 5
            C48 15 36 14 24 21
            C11 28 7 40 13 49
            C15 52 17 54 16 57
            L14 61
            C13.5 63 16.5 64 18 61
            C20 54 21 53 28 53
            C48 52 57 35 53 5
            Z

            M18 52
            C21 39 35 30 47 17
            C40 31 27 39 18 52
            Z
          "
        />
      </svg>
    </div>
  );
}